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
from .controls import SLIDER_INTERVAL, PinGuard, Throttle, Toggles, is_action, slider_key, slider_range, status_key
from .discovery import Announcer
from .display import DisplayRelay
from .homeassistant import HomeAssistantClient
from .hub import Client, Hub
from .hue import HueClient
from .i18n import get_lang, t
from .ical import Calendars
from .obs import ObsStates
from .pc import PcStates
from .schedule import Scheduler
from .store import ConfigStore
from .updater import Updater
from .weather import Weather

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
            raise web.HTTPTooManyRequests(text=t("Zu viele offene Kopplungsanfragen"))
        rid = secrets.token_urlsafe(12)
        self.requests[rid] = {"code": f"{secrets.randbelow(1_000_000):06d}", "name": name[:60],
                              "kind": kind, "expires": time.time() + PAIR_TTL, "attempts": 0}
        await self._announce()
        return rid

    async def finish(self, rid: str, code: str) -> dict:
        self._cleanup()
        req = self.requests.get(rid)
        if not req:
            raise web.HTTPGone(text=t("Kopplungsanfrage abgelaufen – bitte neu starten"))
        if not secrets.compare_digest(req["code"], "".join(c for c in code if c.isdigit())):
            req["attempts"] += 1
            if req["attempts"] >= 5:
                self.requests.pop(rid, None)
                await self._announce()
                raise web.HTTPGone(text=t("Zu viele Fehlversuche – bitte neu starten"))
            raise web.HTTPForbidden(text=t("Falscher Code"))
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
        self.toggles = Toggles(data_dir, self.hub)
        self.pin = PinGuard(self.store)
        self.sliders = Throttle()
        self.sliders.on_error = self._slider_error
        self.pc = PcStates(self.store, self.hub, self.runtime_changed)
        self.obs = ObsStates(self.store, self.hub, self.runtime_changed)
        self.display = DisplayRelay(self.hub, self.runtime_changed)
        self.weather = Weather(self.store, self.hub, self.session, on_status=self.runtime_changed)
        self.weather.enabled = enable_network
        self.calendars = Calendars(self.store, self.hub, self.session, on_status=self.runtime_changed)
        self.schedule = Scheduler(self.store, self._run_scheduled, self._night_changed, self.runtime_changed)
        self.screen_state = "on"  # on | dim | off, reported by the deck
        self._brightness_handle: asyncio.TimerHandle | None = None
        self.announcer: Announcer | None = None
        self._runtime_handle: asyncio.TimerHandle | None = None
        self._icons_gz: bytes | None = None
        self.hub.on_runtime_change = self.runtime_changed
        self.hue.on_status = self.runtime_changed
        self.ha.on_status = self.runtime_changed
        self._lang = get_lang()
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
            "pc": self.pc.summary(),
            "obs": self.obs.summary(),
            "calendar": self.calendars.summary(),
            "weather": {"error": self.weather.error},
            "schedule": self.schedule.summary(),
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

    def _language_changed(self):
        """Live states carry finished texts ("Aus"/"Off") – publish them again."""
        self.hue.publish_all()
        self.ha.publish_all()
        self.pc.resync()
        self.obs.publish()
        self.display.publish()
        if self.weather.enabled:
            self.weather.start()

    def _config_changed(self, _data):
        if get_lang() != self._lang:
            self._lang = get_lang()
            self._language_changed()
        self.hub.broadcast_soon({"type": "config", "config": self.store.public()})
        self.schedule.config_changed()
        self._publish_brightness()
        self.weather.config_changed()
        self.toggles.prune({b["id"] for prof in self.store.data["profiles"]
                            for page in prof["pages"] for b in page["buttons"]})

    def _publish_brightness(self):
        v = self.schedule.brightness()
        self.hub.set_state("deck:brightness", {"on": False, "value": v, "bar": v, "text": f"{v} %"})

    def is_local(self, request: web.Request) -> bool:
        return self.trust_local and (request.remote or "") in LOCAL_ADDRS

    def device_for(self, request: web.Request) -> dict | None:
        auth = request.headers.get("Authorization", "")
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else request.query.get("token")
        return self.store.device_for_token(token)

    # --------------------------------------------------------- lifecycle
    async def on_startup(self, app):
        self.schedule.start()
        system.set_backlight(self.schedule.brightness())
        self._publish_brightness()
        self.toggles.publish()
        self.hue.start()
        self.ha.start()
        if self.enable_network:
            self.weather.start()
            self.calendars.start()
            self.updater.start()
            port = int(os.environ.get("RASPDECK_PORT", "8080"))
            deck = self.store.data["deck"]
            self.announcer = Announcer(port, deck["id"], deck.get("name", "RaspDeck"), __version__)
            await self.announcer.start()

    async def on_shutdown(self, app):
        for c in list(self.hub.clients):
            await c.ws.close(code=1001, message=b"server shutdown")

    async def on_cleanup(self, app):
        self.schedule.stop()
        self.hue.stop()
        self.ha.stop()
        self.weather.stop()
        self.calendars.stop()
        self.updater.stop()
        if self.announcer:
            await self.announcer.stop()
        self.store.save_now()
        if self._session:
            await self._session.close()

    # ----------------------------------------------------------- actions
    async def press(self, button_id: str, profile_id: str | None, long: bool, origin: Client | None,
                    pin: str | None = None):
        _prof, _page, button = self.store.find_button(button_id, profile_id)
        if not button:
            return
        # The PIN protects against people at the deck; the editor on a paired PC may test freely.
        if origin is not None and origin.role == "deck" and button.get("confirm") == "pin":
            ok, error = await self.pin.check(pin)
            if not ok:
                await self.hub.send(origin, {"type": "feedback", "button": button_id, "ok": False,
                                             "error": error, "pin": True})
                return
        flip = None
        if long:
            action = button.get("longAction")
            if not is_action(action):
                return
        else:
            action = button.get("action")
            if button.get("mode") == "toggle":
                key = status_key(button)
                on = bool((self.hub.states.get(key) or {}).get("on")) if key else False
                if on and is_action(button.get("action2")):
                    action = button["action2"]
                if key and key.startswith("toggle:"):
                    flip = not on
        ok, error = True, None
        try:
            await self.runner.run(action)
        except ActionError as exc:
            ok, error = False, str(exc)
            log.info("action of %s failed: %s", button_id, exc)
        if ok and flip is not None:
            self.toggles.set(button_id, flip)
        await self.hub.broadcast({"type": "feedback", "button": button_id, "ok": ok, "error": error},
                                 roles=("deck", "editor"))

    # ----------------------------------------------------------- sliders
    async def slide(self, button_id: str, profile_id: str | None, value):
        _prof, _page, button = self.store.find_button(button_id, profile_id)
        widget = (button or {}).get("widget") or {}
        if widget.get("type") != "slider":
            return
        key = slider_key(widget)
        try:
            value = float(value)
        except (TypeError, ValueError):
            return
        if not key or value != value:  # NaN
            return
        lo, hi, step = slider_range(widget, self.hub.states.get(key))
        value = max(lo, min(hi, value))
        value = round(round((value - lo) / step) * step + lo, 4)
        src = widget.get("source")
        if src == "hue":
            async def fn(v):
                await self.hue.set_brightness(widget.get("target"), v)
        elif src == "ha":
            async def fn(v):
                await self.ha.set_value(widget["entity"], v)
        elif src == "pc":
            async def fn(v):
                await self.runner.run({"type": "pc", "op": "volume", "mode": "set", "value": int(round(v)),
                                       "target": widget["target"] if widget.get("target") in ("mic", "app") else "speaker",
                                       **({"app": widget["app"], "appName": widget.get("appName") or button.get("label")}
                                          if widget.get("target") == "app" else {}),
                                       "device": widget.get("device") or "any"})
        elif src == "deck":
            fn = self.set_brightness
        else:
            return
        self.sliders.submit(key, fn, value, SLIDER_INTERVAL.get(src, 0.2))

    def _slider_error(self, key: str, exc: Exception):
        self.hub.broadcast_soon({"type": "toast", "level": "error", "text": str(exc) or t("Regler: Fehler")},
                                roles=("deck",))

    async def set_brightness(self, value: float):
        """Deck brightness from a slider: instant on the display, saved and broadcast a moment later.

        At night the change only lasts until the night is over; the daytime value stays as it is."""
        v = int(max(1 if self.schedule.night else 5, min(100, round(value))))
        system.set_backlight(v)
        if self.schedule.night:
            self.schedule.override = v
            self._publish_brightness()
            return
        self.store.data["deck"]["brightness"] = v
        self._publish_brightness()
        if self._brightness_handle:
            self._brightness_handle.cancel()
        self._brightness_handle = asyncio.get_running_loop().call_later(0.8, self.store.changed)

    async def screen(self, state: str):
        self.screen_state = state if state in ("dim", "off") else "on"
        self._apply_screen()

    def _apply_screen(self):
        if self.screen_state == "off":
            system.set_backlight(0)
        elif self.screen_state == "dim":
            dim = int(self.store.data["deck"].get("dimBrightness", 10))
            system.set_backlight(min(dim, self.schedule.brightness()) if self.schedule.night else dim)
        else:
            system.set_backlight(self.schedule.brightness())

    # --------------------------------------------------------- schedules
    def _night_changed(self):
        self._apply_screen()  # a sleeping display stays asleep
        self._publish_brightness()

    async def _run_scheduled(self, entry: dict):
        try:
            await self.runner.run(entry["action"])
        except ActionError as exc:
            name = entry["name"] or entry["time"]
            await self.hub.broadcast({"type": "toast", "level": "error", "text": t("Zeitplan „{name}“: {error}", name=name, error=exc)},
                                     roles=("deck",))
            raise


# ======================================================================
# HTTP handlers
# ======================================================================

def _rd(request: web.Request) -> RaspDeck:
    return request.app[APP_KEY]  # type: ignore[return-value]


async def _json(request: web.Request) -> dict:
    try:
        data = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise web.HTTPBadRequest(text=t("Ungültiges JSON")) from exc
    if not isinstance(data, dict):
        raise web.HTTPBadRequest(text=t("JSON-Objekt erwartet"))
    return data


@web.middleware
async def auth_middleware(request: web.Request, handler):
    rd = _rd(request)
    if request.path.startswith("/api/") and request.path not in PUBLIC_API:
        if not rd.is_local(request):
            device = rd.device_for(request)
            if not device:
                return web.json_response({"error": t("Nicht gekoppelt")}, status=401)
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
        "version": __version__, "hostname": system.info()["hostname"], "language": get_lang(),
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
    await rd.hub.broadcast({"type": "toast", "level": "ok", "text": t("{name} gekoppelt", name=dev["name"])},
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
    before = {k: rd.store.data["deck"].get(k) for k in ("brightness", "night")}
    rd.store.patch(data)
    if any(rd.store.data["deck"].get(k) != v for k, v in before.items()):
        system.set_backlight(rd.schedule.brightness())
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
        raise web.HTTPBadRequest(text=t("Feld 'file' fehlt"))
    ctype = (part.headers.get("Content-Type") or "").split(";")[0].strip().lower()
    if ctype not in UPLOAD_TYPES:
        raise web.HTTPUnsupportedMediaType(text=t("Nur PNG, JPG, GIF, WEBP oder SVG"))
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


# -- PIN, weather, calendar ----------------------------------------------
async def api_deck_pin(request):
    rd = _rd(request)
    data = await _json(request)
    try:
        rd.pin.set(str(data.get("pin") or ""))
    except ValueError as exc:
        raise web.HTTPBadRequest(text=str(exc)) from exc
    return web.json_response({"ok": True, "hasPin": rd.pin.configured})


async def api_weather_search(request):
    rd = _rd(request)
    try:
        results = await rd.weather.search(request.query.get("q", ""))
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as exc:
        raise web.HTTPBadGateway(text=t("Ortssuche nicht erreichbar: {error}", error=exc.__class__.__name__)) from exc
    return web.json_response({"results": results})


async def api_weather_refresh(request):
    rd = _rd(request)
    try:
        await rd.weather.refresh()
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as exc:
        rd.weather.error = t("Open-Meteo nicht erreichbar: {error}", error=exc.__class__.__name__)
        return web.json_response({"ok": False, "error": rd.weather.error})
    except RuntimeError as exc:
        return web.json_response({"ok": False, "error": str(exc)})
    rd.runtime_changed()
    return web.json_response({"ok": True, "weather": rd.hub.states.get("weather")})


async def api_calendar_save(request):
    rd = _rd(request)
    data = await _json(request)
    feeds = rd.calendars.save(data.get("feeds"))
    return web.json_response({"ok": True, "count": len(feeds)})


async def api_calendar_test(request):
    rd = _rd(request)
    data = await _json(request)
    url = str(data.get("url") or "")
    if not url and data.get("id"):
        url = next((f["url"] for f in rd.calendars.feeds if f.get("id") == data["id"]), "")
    return web.json_response(await rd.calendars.test(url))


async def api_calendar_refresh(request):
    rd = _rd(request)
    await rd.calendars.refresh()
    rd.runtime_changed()
    return web.json_response({"ok": True, "status": rd.calendars.status})


# -- system / devices / updates ------------------------------------------
async def api_system(request):
    return web.json_response(system.info())


async def api_system_restart(request):
    rd = _rd(request)
    await rd.hub.broadcast({"type": "toast", "level": "info", "text": t("RaspDeck startet neu …")})
    asyncio.get_running_loop().call_later(1.0, lambda: os.kill(os.getpid(), 15))
    return web.json_response({"ok": True})


async def api_devices(request):
    return web.json_response({"devices": _rd(request).store.public()["devices"]})


async def api_device_delete(request):
    rd = _rd(request)
    dev_id = request.match_info["id"]
    if not rd.store.remove_device(dev_id):
        raise web.HTTPNotFound(text=t("Gerät nicht gefunden"))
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
        raise web.HTTPUnauthorized(text=t("Nicht gekoppelt"))

    ws = web.WebSocketResponse(heartbeat=25, max_msg_size=8 * 1024 * 1024)
    await ws.prepare(request)
    client = Client(ws, role, device)
    client.info["local"] = local
    sock = request.transport.get_extra_info("sockname") if request.transport else None
    if role == "agent" and sock:
        client.info["serverIp"] = str(sock[0]).removeprefix("::ffff:")
    rd.hub.add(client)
    hello = {"type": "hello", "version": __version__, "config": rd.store.public(),
             "runtime": rd.runtime(), "states": rd.hub.states, "clientId": client.id}
    if role == "deck":
        hello["pair"] = rd.pairing.active()
    await rd.hub.send(client, hello)
    if role == "deck":
        await rd.display.deck_connected(client)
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
        rd.display.client_gone(client)
        if role == "deck":
            rd.runtime_changed()
        elif role == "agent":
            rd.pc.agent_gone(client)
            rd.obs.agent_gone(client)
    return ws


async def _ws_message(rd: RaspDeck, client: Client, data: dict):
    mtype = data.get("type")
    if mtype == "ping":
        await rd.hub.send(client, {"type": "pong", "t": data.get("t")})
    elif mtype == "press" and client.role in ("deck", "editor"):
        pin = data.get("pin")
        asyncio.ensure_future(rd.press(str(data.get("button", "")), data.get("profile"),
                                       bool(data.get("long")), client, str(pin)[:12] if pin else None))
    elif mtype == "slide" and client.role in ("deck", "editor"):
        await rd.slide(str(data.get("button", "")), data.get("profile"), data.get("value"))
    elif mtype == "view" and client.role == "deck":
        vp = data.get("viewport") if isinstance(data.get("viewport"), dict) else None
        rd.hub.deck_view = {"profile": data.get("profile"), "page": data.get("page"),
                            "viewport": {"w": int(vp.get("w", 800)), "h": int(vp.get("h", 480))} if vp else None}
        rd.pc.on_view(data.get("profile"))
        if data.get("profile") and data["profile"] != rd.store.data["deck"].get("activeProfile"):
            if any(p["id"] == data["profile"] for p in rd.store.data["profiles"]):
                rd.store.data["deck"]["activeProfile"] = data["profile"]
                rd.store.save_soon()
        rd.runtime_changed()
    elif mtype == "display" and client.role == "deck":
        # starting takes a few seconds – keep reading messages meanwhile
        if data.get("op") == "start":
            asyncio.ensure_future(rd.display.from_deck(client, data))
        else:
            await rd.display.from_deck(client, data)
    elif mtype == "display" and client.role == "agent":
        await rd.display.from_agent(client, data)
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
        feats = data.get("features")
        client.info["features"] = [str(f)[:20] for f in feats[:10]] if isinstance(feats, list) else []
        rd.pc.agent_hello(client)
        rd.runtime_changed()
    elif mtype == "result" and client.role == "agent":
        rd.hub.resolve(str(data.get("id")), bool(data.get("ok")), data.get("result"), data.get("error"))
    elif mtype == "pcstate" and client.role == "agent":
        rd.pc.update(client, data)
    elif mtype == "obs" and client.role == "agent":
        rd.obs.update(client, data)
    elif mtype == "focus" and client.role == "agent":
        await rd.pc.on_focus(client, data)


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
    r.add_put("/api/deck/pin", api_deck_pin)
    r.add_get("/api/weather/search", api_weather_search)
    r.add_post("/api/weather/refresh", api_weather_refresh)
    r.add_put("/api/calendar", api_calendar_save)
    r.add_post("/api/calendar/test", api_calendar_test)
    r.add_post("/api/calendar/refresh", api_calendar_refresh)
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
