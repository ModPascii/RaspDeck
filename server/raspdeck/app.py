"""HTTP/WebSocket server: serves the touch deck + editor and the JSON API."""
from __future__ import annotations

import asyncio
import gzip
import hashlib
import json
import logging
import os
import secrets
import time

import aiohttp
from aiohttp import web

from . import APP_ROOT, DATA_DIR, __version__, system
from .actions import ActionError, ActionRunner
from .discovery import Announcer
from .homeassistant import HomeAssistantClient
from .hub import Client, Hub
from .hue import HueClient
from .store import ConfigStore
from .updater import Updater

log = logging.getLogger(__name__)

WEB = APP_ROOT / "web"
PUBLIC_API = {"/api/info", "/api/pair/start", "/api/pair/finish"}
UPLOAD_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif",
                "image/webp": ".webp", "image/svg+xml": ".svg"}
MAX_UPLOAD = 5 * 1024 * 1024
PAIR_TTL = 180
LOCAL_ADDRS = {"127.0.0.1", "::1", "::ffff:127.0.0.1"}

APP_KEY = web.AppKey("raspdeck", object)


class Pairing:
    """Short numeric codes shown on the deck, entered on the PC."""

    def __init__(self, hub: Hub):
        self.hub = hub
        self.requests: dict[str, dict] = {}

    def _cleanup(self):
        now = time.time()
        for rid in [r for r, v in self.requests.items() if v["expires"] < now]:
            self.requests.pop(rid)

    def active(self) -> dict | None:
        self._cleanup()
        if not self.requests:
            return None
        rid, req = max(self.requests.items(), key=lambda kv: kv[1]["expires"])
        return {"requestId": rid, "code": req["code"], "name": req["name"],
                "expires": int(req["expires"])}

    async def _announce(self):
        await self.hub.broadcast({"type": "pair", "pair": self.active()}, roles=("deck",))

    async def start(self, name: str, kind: str) -> str:
        self._cleanup()
        if len(self.requests) >= 5:
            raise web.HTTPTooManyRequests(text="Zu viele offene Kopplungsanfragen")
        rid = secrets.token_urlsafe(12)
        self.requests[rid] = {"code": f"{secrets.randbelow(1_000_000):06d}", "name": name[:60],
                              "kind": kind, "expires": time.time() + PAIR_TTL, "attempts": 0}
        await self._announce()
        return rid

    async def finish(self, rid: str, code: str) -> dict:
        self._cleanup()
        req = self.requests.get(rid)
        if not req:
            raise web.HTTPGone(text="Kopplungsanfrage abgelaufen – bitte neu starten")
        if not secrets.compare_digest(req["code"], "".join(c for c in code if c.isdigit())):
            req["attempts"] += 1
            if req["attempts"] >= 5:
                self.requests.pop(rid, None)
                await self._announce()
                raise web.HTTPGone(text="Zu viele Fehlversuche – bitte neu starten")
            raise web.HTTPForbidden(text="Falscher Code")
        self.requests.pop(rid, None)
        await self._announce()
        return req

    async def cancel(self, rid: str | None = None):
        if rid:
            self.requests.pop(rid, None)
        else:
            self.requests.clear()
        await self._announce()


class RaspDeck:
    def __init__(self, data_dir=DATA_DIR, trust_local: bool = True, enable_network: bool = True):
        self.store = ConfigStore(data_dir)
        self.store.load()
        self.data_dir = data_dir
        self.uploads = data_dir / "uploads"
        self.uploads.mkdir(parents=True, exist_ok=True)
        self.trust_local = trust_local
        self.enable_network = enable_network
        self.hub = Hub()
        self._session: aiohttp.ClientSession | None = None
        self.hue = HueClient(self.store, self.hub, self.session)
        self.ha = HomeAssistantClient(self.store, self.hub, self.session)
        self.updater = Updater(self.store, self.hub, self.session, __version__)
        self.runner = ActionRunner(self)
        self.pairing = Pairing(self.hub)
        self.announcer: Announcer | None = None
        self._runtime_handle: asyncio.TimerHandle | None = None
        self._icons_gz: bytes | None = None
        self.hub.on_runtime_change = self.runtime_changed
        self.hue.on_status = self.runtime_changed
        self.ha.on_status = self.runtime_changed
        self.store.on_change(self._config_changed)

    # ------------------------------------------------------------ basics
    def session(self) -> aiohttp.ClientSession:
        if self._session is None or self._session.closed:
            self._session = aiohttp.ClientSession(headers={"User-Agent": f"RaspDeck/{__version__}"})
        return self._session

    def runtime(self) -> dict:
        return {
            "version": __version__,
            "hue": self.hue.summary(),
            "ha": self.ha.summary(),
            "agents": [c.describe() for c in self.hub.agents()],
            "update": self.updater.status,
            "deckView": self.hub.deck_view,
            "decksOnline": sum(1 for c in self.hub.clients if c.role == "deck"),
            "pairing": bool(self.pairing.active()),
        }

    def runtime_changed(self):
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        if self._runtime_handle:
            self._runtime_handle.cancel()
        self._runtime_handle = loop.call_later(
            0.1, lambda: self.hub.broadcast_soon({"type": "runtime", "runtime": self.runtime()}))

    def _config_changed(self, _data):
        self.hub.broadcast_soon({"type": "config", "config": self.store.public()})

    def is_local(self, request: web.Request) -> bool:
        return self.trust_local and (request.remote or "") in LOCAL_ADDRS

    def device_for(self, request: web.Request) -> dict | None:
        auth = request.headers.get("Authorization", "")
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else request.query.get("token")
        return self.store.device_for_token(token)

    # --------------------------------------------------------- lifecycle
    async def on_startup(self, app):
        system.set_backlight(int(self.store.data["deck"].get("brightness", 80)))
        self.hue.start()
        self.ha.start()
        if self.enable_network:
            self.updater.start()
            port = int(os.environ.get("RASPDECK_PORT", "8080"))
            deck = self.store.data["deck"]
            self.announcer = Announcer(port, deck["id"], deck.get("name", "RaspDeck"), __version__)
            await self.announcer.start()

    async def on_shutdown(self, app):
        for c in list(self.hub.clients):
            await c.ws.close(code=1001, message=b"server shutdown")

    async def on_cleanup(self, app):
        self.hue.stop()
        self.ha.stop()
        self.updater.stop()
        if self.announcer:
            await self.announcer.stop()
        self.store.save_now()
        if self._session:
            await self._session.close()

    # ----------------------------------------------------------- actions
    async def press(self, button_id: str, profile_id: str | None, long: bool, origin: Client | None):
        _prof, _page, button = self.store.find_button(button_id, profile_id)
        if not button:
            return
        action = button.get("longAction") if long else button.get("action")
        if long and not action:
            return
        ok, error = True, None
        try:
            await self.runner.run(action)
        except ActionError as exc:
            ok, error = False, str(exc)
            log.info("action of %s failed: %s", button_id, exc)
        await self.hub.broadcast({"type": "feedback", "button": button_id, "ok": ok, "error": error},
                                 roles=("deck", "editor"))

    async def screen(self, state: str):
        deck = self.store.data["deck"]
        if state == "off":
            system.set_backlight(0)
        elif state == "dim":
            system.set_backlight(int(deck.get("dimBrightness", 10)))
        else:
            system.set_backlight(int(deck.get("brightness", 80)))


# ======================================================================
# HTTP handlers
# ======================================================================

def _rd(request: web.Request) -> RaspDeck:
    return request.app[APP_KEY]  # type: ignore[return-value]


async def _json(request: web.Request) -> dict:
    try:
        data = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise web.HTTPBadRequest(text="Ungültiges JSON") from exc
    if not isinstance(data, dict):
        raise web.HTTPBadRequest(text="JSON-Objekt erwartet")
    return data


@web.middleware
async def auth_middleware(request: web.Request, handler):
    rd = _rd(request)
    if request.path.startswith("/api/") and request.path not in PUBLIC_API:
        if not rd.is_local(request):
            device = rd.device_for(request)
            if not device:
                return web.json_response({"error": "Nicht gekoppelt"}, status=401)
            now = int(time.time())
            if (device.get("lastSeen") or 0) < now - 300:
                device["lastSeen"] = now
                rd.store.save_soon()
    return await handler(request)


@web.middleware
async def error_middleware(request: web.Request, handler):
    try:
        resp = await handler(request)
    except web.HTTPException as exc:
        if request.path.startswith("/api/") and exc.status >= 400:
            return web.json_response({"error": exc.text or exc.reason}, status=exc.status)
        raise
    except (ValueError, RuntimeError, ActionError) as exc:
        if request.path.startswith("/api/"):
            return web.json_response({"error": str(exc)}, status=400)
        raise
    if request.path.startswith(("/deck", "/editor", "/shared/vendor", "/shared/js", "/shared/css")):
        resp.headers.setdefault("Cache-Control", "no-cache")
    return resp


async def index(request):
    rd = _rd(request)
    raise web.HTTPFound("/deck/" if rd.is_local(request) else "/editor/")


async def deck_page(request):
    return web.FileResponse(WEB / "deck" / "index.html", headers={"Cache-Control": "no-cache"})


async def editor_page(request):
    return web.FileResponse(WEB / "editor" / "index.html", headers={"Cache-Control": "no-cache"})


async def icons_json(request):
    rd = _rd(request)
    if rd._icons_gz is None:
        rd._icons_gz = gzip.compress((WEB / "shared" / "icons" / "mdi.json").read_bytes(), 6)
    headers = {"Content-Type": "application/json", "Cache-Control": "public, max-age=86400"}
    if "gzip" in request.headers.get("Accept-Encoding", ""):
        return web.Response(body=rd._icons_gz, headers={**headers, "Content-Encoding": "gzip"})
    return web.Response(body=gzip.decompress(rd._icons_gz), headers=headers)


async def api_info(request):
    rd = _rd(request)
    deck = rd.store.data["deck"]
    return web.json_response({
        "app": "raspdeck", "id": deck["id"], "name": deck.get("name", "RaspDeck"),
        "version": __version__, "hostname": system.info()["hostname"],
        "paired": rd.is_local(request) or rd.device_for(request) is not None,
    })


async def api_pair_start(request):
    rd = _rd(request)
    data = await _json(request)
    rid = await rd.pairing.start(str(data.get("name") or "PC"), str(data.get("kind") or "desktop"))
    rd.runtime_changed()
    return web.json_response({"requestId": rid, "ttl": PAIR_TTL})


async def api_pair_finish(request):
    rd = _rd(request)
    data = await _json(request)
    req = await rd.pairing.finish(str(data.get("requestId", "")), str(data.get("code", "")))
    token = secrets.token_urlsafe(32)
    dev = rd.store.add_device(req["name"], req["kind"], token)
    await rd.hub.broadcast({"type": "toast", "level": "ok", "text": f"{dev['name']} gekoppelt"},
                           roles=("deck",))
    rd.runtime_changed()
    deck = rd.store.data["deck"]
    return web.json_response({"token": token, "deviceId": dev["id"], "deckId": deck["id"],
                              "deckName": deck.get("name", "RaspDeck")})


async def api_config(request):
    rd = _rd(request)
    return web.json_response({"config": rd.store.public(), "runtime": rd.runtime(),
                              "states": rd.hub.states})


async def api_config_patch(request):
    rd = _rd(request)
    data = await _json(request)
    base_rev = data.pop("baseRev", None)
    rd.store.patch(data)
    if "deck" in data and "brightness" in data["deck"]:
        system.set_backlight(int(rd.store.data["deck"]["brightness"]))
    return web.json_response({"ok": True, "rev": rd.store.data["rev"], "baseRev": base_rev})


async def api_press(request):
    rd = _rd(request)
    data = await _json(request)
    await rd.press(str(data.get("button", "")), data.get("profile"), bool(data.get("long")), None)
    return web.json_response({"ok": True})


async def api_action(request):
    """Runs an action directly – used by the editor's "Testen" button."""
    rd = _rd(request)
    data = await _json(request)
    try:
        await rd.runner.run(data.get("action"))
    except ActionError as exc:
        return web.json_response({"ok": False, "error": str(exc)})
    return web.json_response({"ok": True})


# -- uploads ------------------------------------------------------------
async def api_uploads(request):
    rd = _rd(request)
    files = sorted(rd.uploads.iterdir(), key=lambda p: p.stat().st_mtime, reverse=True)
    return web.json_response({"files": [{"name": f.name, "url": f"/uploads/{f.name}",
                                         "size": f.stat().st_size} for f in files if f.is_file()]})


async def api_upload(request):
    rd = _rd(request)
    reader = await request.multipart()
    part = await reader.next()
    if part is None or part.name != "file":
        raise web.HTTPBadRequest(text="Feld 'file' fehlt")
    ctype = (part.headers.get("Content-Type") or "").split(";")[0].strip().lower()
    if ctype not in UPLOAD_TYPES:
        raise web.HTTPUnsupportedMediaType(text="Nur PNG, JPG, GIF, WEBP oder SVG")
    data = bytearray()
    while chunk := await part.read_chunk(64 * 1024):
        data += chunk
        if len(data) > MAX_UPLOAD:
            raise web.HTTPRequestEntityTooLarge(max_size=MAX_UPLOAD, actual_size=len(data))
    name = hashlib.sha1(data).hexdigest()[:16] + UPLOAD_TYPES[ctype]
    (rd.uploads / name).write_bytes(data)
    return web.json_response({"name": name, "url": f"/uploads/{name}"})


async def api_upload_delete(request):
    rd = _rd(request)
    name = request.match_info["name"]
    path = (rd.uploads / name).resolve()
    if path.parent != rd.uploads.resolve() or not path.exists():
        raise web.HTTPNotFound()
    path.unlink()
    return web.json_response({"ok": True})


# -- hue ----------------------------------------------------------------
async def api_hue_discover(request):
    return web.json_response({"bridges": await _rd(request).hue.discover()})


async def api_hue_pair(request):
    data = await _json(request)
    return web.json_response(await _rd(request).hue.pair(str(data.get("ip", ""))))


async def api_hue_resources(request):
    return web.json_response(_rd(request).hue.resources())


async def api_hue_delete(request):
    _rd(request).hue.unpair()
    return web.json_response({"ok": True})


# -- home assistant -----------------------------------------------------
async def api_ha_save(request):
    rd = _rd(request)
    data = await _json(request)
    conf = rd.store.data["integrations"]["homeassistant"]
    url = str(data.get("url", conf.get("url", ""))).strip().rstrip("/")
    token = data.get("token")
    token = conf.get("token", "") if token in (None, "") else str(token).strip()
    if data.get("test", True) and url and token:
        res = await rd.ha.test(url, token)
        if not res["ok"]:
            return web.json_response(res, status=400)
    conf.update(url=url, token=token)
    rd.store.changed()
    rd.ha.start()
    return web.json_response({"ok": True})


async def api_ha_test(request):
    rd = _rd(request)
    data = await _json(request)
    conf = rd.store.data["integrations"]["homeassistant"]
    token = data.get("token") or conf.get("token", "")
    return web.json_response(await rd.ha.test(str(data.get("url") or conf.get("url", "")), token))


async def api_ha_entities(request):
    rd = _rd(request)
    return web.json_response({"entities": rd.ha.entities(), "services": rd.ha.service_list()})


async def api_ha_delete(request):
    rd = _rd(request)
    rd.store.data["integrations"]["homeassistant"] = {"url": "", "token": ""}
    rd.store.changed()
    rd.ha.start()
    return web.json_response({"ok": True})


# -- system / devices / updates ------------------------------------------
async def api_system(request):
    return web.json_response(system.info())


async def api_system_restart(request):
    rd = _rd(request)
    await rd.hub.broadcast({"type": "toast", "level": "info", "text": "RaspDeck startet neu …"})
    asyncio.get_running_loop().call_later(1.0, lambda: os.kill(os.getpid(), 15))
    return web.json_response({"ok": True})


async def api_devices(request):
    return web.json_response({"devices": _rd(request).store.public()["devices"]})


async def api_device_delete(request):
    rd = _rd(request)
    dev_id = request.match_info["id"]
    if not rd.store.remove_device(dev_id):
        raise web.HTTPNotFound(text="Gerät nicht gefunden")
    for c in list(rd.hub.clients):
        if c.device and c.device["id"] == dev_id:
            await c.ws.close(code=4001, message=b"unpaired")
    return web.json_response({"ok": True})


async def api_update(request):
    return web.json_response(_rd(request).updater.status)


async def api_update_check(request):
    return web.json_response(await _rd(request).updater.check())


async def api_update_install(request):
    rd = _rd(request)
    asyncio.ensure_future(_safe_install(rd))
    return web.json_response({"ok": True, "started": True})


async def _safe_install(rd: RaspDeck):
    try:
        await rd.updater.install()
    except Exception as exc:  # noqa: BLE001 – status carries the error
        log.warning("install failed: %s", exc)
        rd.updater._set(state="error", error=str(exc))


# ======================================================================
# WebSocket
# ======================================================================

async def ws_handler(request):
    rd = _rd(request)
    role = request.query.get("role", "editor")
    if role not in ("deck", "editor", "agent"):
        raise web.HTTPBadRequest(text="unknown role")
    local = rd.is_local(request)
    device = rd.device_for(request)
    if not local and not device:
        raise web.HTTPUnauthorized(text="Nicht gekoppelt")

    ws = web.WebSocketResponse(heartbeat=25, max_msg_size=8 * 1024 * 1024)
    await ws.prepare(request)
    client = Client(ws, role, device)
    rd.hub.add(client)
    hello = {"type": "hello", "version": __version__, "config": rd.store.public(),
             "runtime": rd.runtime(), "states": rd.hub.states, "clientId": client.id}
    if role == "deck":
        hello["pair"] = rd.pairing.active()
    await rd.hub.send(client, hello)
    try:
        async for msg in ws:
            if msg.type != aiohttp.WSMsgType.TEXT:
                continue
            try:
                data = json.loads(msg.data)
            except json.JSONDecodeError:
                continue
            await _ws_message(rd, client, data)
    finally:
        rd.hub.remove(client)
        if role == "deck":
            rd.runtime_changed()
    return ws


async def _ws_message(rd: RaspDeck, client: Client, data: dict):
    mtype = data.get("type")
    if mtype == "ping":
        await rd.hub.send(client, {"type": "pong", "t": data.get("t")})
    elif mtype == "press" and client.role in ("deck", "editor"):
        asyncio.ensure_future(rd.press(str(data.get("button", "")), data.get("profile"),
                                       bool(data.get("long")), client))
    elif mtype == "view" and client.role == "deck":
        vp = data.get("viewport") if isinstance(data.get("viewport"), dict) else None
        rd.hub.deck_view = {"profile": data.get("profile"), "page": data.get("page"),
                            "viewport": {"w": int(vp.get("w", 800)), "h": int(vp.get("h", 480))} if vp else None}
        if data.get("profile") and data["profile"] != rd.store.data["deck"].get("activeProfile"):
            if any(p["id"] == data["profile"] for p in rd.store.data["profiles"]):
                rd.store.data["deck"]["activeProfile"] = data["profile"]
                rd.store.save_soon()
        rd.runtime_changed()
    elif mtype == "screen" and client.role == "deck":
        await rd.screen(str(data.get("state", "on")))
    elif mtype == "pairCancel" and client.role == "deck":
        await rd.pairing.cancel(data.get("requestId"))
        rd.runtime_changed()
    elif mtype == "nav" and client.role == "editor":
        await rd.hub.broadcast({"type": "nav", "profile": data.get("profile"), "page": data.get("page")},
                               roles=("deck",))
    elif mtype == "hello" and client.role == "agent":
        client.info.update({k: str(data.get(k, ""))[:80] for k in ("name", "platform", "version")})
        rd.runtime_changed()
    elif mtype == "result" and client.role == "agent":
        rd.hub.resolve(str(data.get("id")), bool(data.get("ok")), data.get("result"), data.get("error"))


# ======================================================================

def _redirect(location: str):
    async def handler(request):
        raise web.HTTPFound(location)
    return handler


def create_app(rd: RaspDeck | None = None) -> web.Application:
    rd = rd or RaspDeck()
    app = web.Application(middlewares=[error_middleware, auth_middleware],
                          client_max_size=MAX_UPLOAD + 1024 * 64)
    app[APP_KEY] = rd
    app.on_startup.append(rd.on_startup)
    app.on_shutdown.append(rd.on_shutdown)
    app.on_cleanup.append(rd.on_cleanup)
    r = app.router
    r.add_get("/", index)
    r.add_get("/deck", _redirect("/deck/"))
    r.add_get("/deck/", deck_page)
    r.add_get("/editor", _redirect("/editor/"))
    r.add_get("/editor/", editor_page)
    r.add_get("/shared/icons/mdi.json", icons_json)
    r.add_get("/ws", ws_handler)

    r.add_get("/api/info", api_info)
    r.add_post("/api/pair/start", api_pair_start)
    r.add_post("/api/pair/finish", api_pair_finish)
    r.add_get("/api/config", api_config)
    r.add_patch("/api/config", api_config_patch)
    r.add_post("/api/press", api_press)
    r.add_post("/api/action", api_action)
    r.add_get("/api/uploads", api_uploads)
    r.add_post("/api/uploads", api_upload)
    r.add_delete("/api/uploads/{name}", api_upload_delete)
    r.add_get("/api/hue/discover", api_hue_discover)
    r.add_post("/api/hue/pair", api_hue_pair)
    r.add_get("/api/hue/resources", api_hue_resources)
    r.add_delete("/api/hue", api_hue_delete)
    r.add_put("/api/ha", api_ha_save)
    r.add_post("/api/ha/test", api_ha_test)
    r.add_get("/api/ha/entities", api_ha_entities)
    r.add_delete("/api/ha", api_ha_delete)
    r.add_get("/api/system", api_system)
    r.add_post("/api/system/restart", api_system_restart)
    r.add_get("/api/devices", api_devices)
    r.add_delete("/api/devices/{id}", api_device_delete)
    r.add_get("/api/update", api_update)
    r.add_post("/api/update/check", api_update_check)
    r.add_post("/api/update/install", api_update_install)

    r.add_static("/deck/", WEB / "deck")
    r.add_static("/editor/", WEB / "editor")
    r.add_static("/shared/", WEB / "shared")
    r.add_static("/brand/", APP_ROOT / "assets" / "logo")
    r.add_static("/uploads/", rd.uploads)
    return app
