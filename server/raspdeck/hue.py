"""Philips Hue integration (local bridge, CLIP API v2 with live event stream)."""
from __future__ import annotations

import asyncio
import json
import logging
import socket
from typing import Any

import aiohttp

from .i18n import t

log = logging.getLogger(__name__)

DISCOVERY_URL = "https://discovery.meethue.com/"
RESOURCE_TYPES = ("light", "grouped_light", "room", "zone", "scene")


class HueError(Exception):
    pass


def hex_to_xy(hex_color: str) -> tuple[float, float]:
    """RGB hex → CIE xy (Philips' recommended conversion, wide gamut D65)."""
    h = hex_color.lstrip("#")
    if len(h) == 3:
        h = "".join(c * 2 for c in h)
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))

    def gamma(c):
        return ((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92

    r, g, b = gamma(r), gamma(g), gamma(b)
    X = r * 0.649926 + g * 0.103455 + b * 0.197109
    Y = r * 0.234327 + g * 0.743075 + b * 0.022598
    Z = r * 0.000000 + g * 0.053077 + b * 1.035763
    s = X + Y + Z
    if s == 0:
        return 0.3127, 0.3290
    return round(X / s, 4), round(Y / s, 4)


class HueClient:
    scheme = "https"  # bridges only speak HTTPS for CLIP v2; tests use http

    def __init__(self, store, hub, session_factory):
        self.store = store
        self.hub = hub
        self._session_factory = session_factory
        self.status = "unconfigured"
        self.error: str | None = None
        self.res: dict[str, dict[str, dict]] = {t: {} for t in RESOURCE_TYPES}
        self._task: asyncio.Task | None = None
        self.on_status = None

    # ------------------------------------------------------------ helpers
    @property
    def bridge(self) -> dict | None:
        return self.store.data["integrations"]["hue"].get("bridge")

    def _set_status(self, status: str, error: str | None = None):
        if (status, error) != (self.status, self.error):
            self.status, self.error = status, error
            if self.on_status:
                self.on_status()

    def summary(self) -> dict:
        b = self.bridge
        return {
            "status": self.status,
            "error": self.error,
            "bridge": {"name": b.get("name"), "ip": b.get("ip"), "id": b.get("id")} if b else None,
            "counts": {t: len(v) for t, v in self.res.items()},
        }

    def _headers(self) -> dict:
        return {"hue-application-key": self.bridge["appKey"]}

    def _url(self, path: str, ip: str | None = None) -> str:
        return f"{self.scheme}://{ip or self.bridge['ip']}{path}"

    # ---------------------------------------------------------- lifecycle
    def start(self):
        self.stop()
        self.res = {t: {} for t in RESOURCE_TYPES}
        self.hub.clear_states("hue:")
        if self.bridge and self.bridge.get("appKey"):
            self._task = asyncio.ensure_future(self._run())
        else:
            self._set_status("unconfigured")

    def stop(self):
        if self._task:
            self._task.cancel()
            self._task = None

    async def _run(self):
        backoff = 2
        while True:
            try:
                self._set_status("connecting")
                await self.refresh()
                self._set_status("connected")
                backoff = 2
                await self._eventstream()
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 – keep the loop alive
                log.warning("Hue connection problem: %s", exc)
                self._set_status("error", str(exc) or exc.__class__.__name__)
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 60)

    async def refresh(self):
        session = self._session_factory()
        for rtype in RESOURCE_TYPES:
            async with session.get(self._url(f"/clip/v2/resource/{rtype}"), headers=self._headers(),
                                   ssl=False, timeout=aiohttp.ClientTimeout(total=10)) as resp:
                if resp.status == 403 or resp.status == 401:
                    raise HueError(t("Bridge hat den Zugriff verweigert – bitte neu koppeln"))
                resp.raise_for_status()
                body = await resp.json(content_type=None)
            self.res[rtype] = {item["id"]: item for item in body.get("data", [])}
        self.publish_all()

    def publish_all(self):
        for rtype in ("light", "grouped_light"):
            for item in self.res[rtype].values():
                self._publish(item)

    async def _eventstream(self):
        session = self._session_factory()
        headers = {**self._headers(), "Accept": "text/event-stream"}
        timeout = aiohttp.ClientTimeout(total=None, sock_connect=10, sock_read=None)
        async with session.get(self._url("/eventstream/clip/v2"), headers=headers, ssl=False,
                               timeout=timeout) as resp:
            resp.raise_for_status()
            async for raw in resp.content:
                line = raw.decode("utf-8", "replace").strip()
                if not line.startswith("data:"):
                    continue
                try:
                    events = json.loads(line[5:].strip())
                except json.JSONDecodeError:
                    continue
                for event in events:
                    self._handle_event(event)
        raise HueError(t("Event-Stream beendet"))

    def _handle_event(self, event: dict):
        etype = event.get("type")
        for item in event.get("data", []):
            rtype, rid = item.get("type"), item.get("id")
            if rtype not in self.res or not rid:
                continue
            if etype == "delete":
                self.res[rtype].pop(rid, None)
                self.hub.set_state(f"hue:{rtype}:{rid}", None)
                continue
            current = self.res[rtype].setdefault(rid, {"id": rid, "type": rtype})
            _deep_merge(current, item)
            if rtype in ("light", "grouped_light"):
                self._publish(current)

    def _publish(self, item: dict):
        on = bool(item.get("on", {}).get("on"))
        bri = item.get("dimming", {}).get("brightness")
        state: dict[str, Any] = {"on": on}
        if bri is not None:
            state["brightness"] = round(bri)
            state["text"] = f"{round(bri)} %" if on else t("Aus")
            state["value"] = round(bri) if on else 0
        else:
            state["text"] = t("An") if on else t("Aus")
            state["value"] = 100 if on else 0
        self.hub.set_state(f"hue:{item['type']}:{item['id']}", state)

    # ----------------------------------------------------- discovery/pair
    async def discover(self) -> list[dict]:
        found: dict[str, dict] = {}
        session = self._session_factory()
        try:
            async with session.get(DISCOVERY_URL, timeout=aiohttp.ClientTimeout(total=6)) as resp:
                if resp.status == 200:
                    for b in await resp.json(content_type=None):
                        ip = b.get("internalipaddress")
                        if ip:
                            found[ip] = {"id": b.get("id", ""), "ip": ip, "name": "Hue Bridge"}
        except Exception as exc:  # noqa: BLE001
            log.info("Hue cloud discovery failed: %s", exc)
        try:
            for ip in await _mdns_browse("_hue._tcp.local.", 3.0):
                found.setdefault(ip, {"id": "", "ip": ip, "name": "Hue Bridge"})
        except Exception as exc:  # noqa: BLE001
            log.info("Hue mDNS discovery failed: %s", exc)
        for ip, b in found.items():
            try:
                cfg = await self._bridge_config(ip)
                b["name"] = cfg.get("name") or b["name"]
                b["id"] = cfg.get("bridgeid") or b["id"]
                b["model"] = cfg.get("modelid")
            except Exception:  # noqa: BLE001
                pass
        return list(found.values())

    async def _bridge_config(self, ip: str) -> dict:
        session = self._session_factory()
        async with session.get(self._url("/api/0/config", ip), ssl=False,
                               timeout=aiohttp.ClientTimeout(total=4)) as resp:
            return await resp.json(content_type=None)

    async def pair(self, ip: str) -> dict:
        """Tries to create an app key. Requires the bridge's link button to be pressed."""
        ip = ip.strip()
        session = self._session_factory()
        devicetype = f"raspdeck#{socket.gethostname()[:19]}"
        try:
            async with session.post(self._url("/api", ip), ssl=False,
                                    json={"devicetype": devicetype, "generateclientkey": True},
                                    timeout=aiohttp.ClientTimeout(total=6)) as resp:
                body = await resp.json(content_type=None)
        except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
            return {"status": "error", "error": t("Bridge nicht erreichbar ({error})", error=exc.__class__.__name__)}
        entry = body[0] if isinstance(body, list) and body else {}
        if "success" in entry:
            cfg = {}
            try:
                cfg = await self._bridge_config(ip)
            except Exception:  # noqa: BLE001
                pass
            self.store.data["integrations"]["hue"]["bridge"] = {
                "ip": ip,
                "id": cfg.get("bridgeid", ""),
                "name": cfg.get("name", "Hue Bridge"),
                "appKey": entry["success"]["username"],
                "clientKey": entry["success"].get("clientkey"),
            }
            self.store.changed()
            self.start()
            return {"status": "ok"}
        err = entry.get("error", {})
        if err.get("type") == 101:
            return {"status": "link_button"}
        return {"status": "error", "error": err.get("description", t("Unbekannte Antwort"))}

    def unpair(self):
        self.stop()
        self.store.data["integrations"]["hue"]["bridge"] = None
        self.store.changed()
        self.res = {t: {} for t in RESOURCE_TYPES}
        self.hub.clear_states("hue:")
        self._set_status("unconfigured")

    # ----------------------------------------------------------- editor
    def resources(self) -> dict:
        def name(item):
            return item.get("metadata", {}).get("name", item["id"][:8])

        groups = []
        for rtype in ("room", "zone"):
            for item in self.res[rtype].values():
                gl = next((s["rid"] for s in item.get("services", []) if s.get("rtype") == "grouped_light"), None)
                if gl:
                    groups.append({"id": gl, "name": name(item), "kind": rtype, "groupId": item["id"]})
        for gl in self.res["grouped_light"].values():
            if gl.get("owner", {}).get("rtype") == "bridge_home":
                groups.insert(0, {"id": gl["id"], "name": t("Alle Lampen"), "kind": "home", "groupId": None})
        lights = [{"id": i["id"], "name": name(i), "color": "color" in i, "dimmable": "dimming" in i}
                  for i in self.res["light"].values()]
        group_names = {g["groupId"]: g["name"] for g in groups if g["groupId"]}
        scenes = [{"id": s["id"], "name": name(s),
                   "group": group_names.get(s.get("group", {}).get("rid"), "")}
                  for s in self.res["scene"].values()]
        key = lambda x: x["name"].lower()  # noqa: E731
        return {"groups": groups, "lights": sorted(lights, key=key),
                "scenes": sorted(scenes, key=lambda s: (s["group"].lower(), s["name"].lower()))}

    # ---------------------------------------------------------- commands
    async def _put(self, rtype: str, rid: str, body: dict):
        if not self.bridge:
            raise HueError(t("Keine Hue Bridge gekoppelt"))
        session = self._session_factory()
        async with session.put(self._url(f"/clip/v2/resource/{rtype}/{rid}"), headers=self._headers(),
                               json=body, ssl=False, timeout=aiohttp.ClientTimeout(total=8)) as resp:
            data = await resp.json(content_type=None)
            if resp.status >= 400 or data.get("errors"):
                msg = "; ".join(e.get("description", "") for e in data.get("errors", [])) or resp.reason
                raise HueError(f"Hue: {msg}")

    async def set_brightness(self, target: dict, value: float):
        """Slider: 0 switches off, everything else sets the brightness."""
        rtype, rid = (target or {}).get("type", "grouped_light"), (target or {}).get("id")
        if rtype not in ("light", "grouped_light") or not rid:
            raise HueError(t("Kein Hue-Ziel gewählt"))
        if value <= 0:
            body: dict = {"on": {"on": False}}
        else:
            body = {"on": {"on": True}, "dimming": {"brightness": max(1.0, min(100.0, float(value)))}}
        await self._put(rtype, rid, body)

    async def command(self, action: dict):
        op = action.get("op", "toggle")
        if op == "scene":
            scene = action.get("scene")
            if not scene:
                raise HueError(t("Keine Szene gewählt"))
            await self._put("scene", scene, {"recall": {"action": "active"}})
            return
        target = action.get("target") or {}
        rtype, rid = target.get("type", "grouped_light"), target.get("id")
        if rtype not in ("light", "grouped_light") or not rid:
            raise HueError(t("Kein Hue-Ziel gewählt"))
        current = self.res[rtype].get(rid, {})
        if op == "toggle":
            body = {"on": {"on": not current.get("on", {}).get("on", False)}}
        elif op == "on":
            body = {"on": {"on": True}}
        elif op == "off":
            body = {"on": {"on": False}}
        elif op == "brightness":
            body = {"on": {"on": True}, "dimming": {"brightness": max(1, min(100, float(action.get("value", 100))))}}
        elif op in ("brighter", "darker"):
            step = float(action.get("value", 15))
            body = {"dimming_delta": {"action": "up" if op == "brighter" else "down", "brightness_delta": step}}
            if op == "brighter":
                body["on"] = {"on": True}
        elif op == "color":
            x, y = hex_to_xy(action.get("color", "#FFFFFF"))
            body = {"on": {"on": True}, "color": {"xy": {"x": x, "y": y}}}
        elif op == "temperature":
            mirek = int(max(153, min(500, int(action.get("value", 366)))))
            body = {"on": {"on": True}, "color_temperature": {"mirek": mirek}}
        else:
            raise HueError(t("Unbekannte Hue-Aktion: {op}", op=op))
        await self._put(rtype, rid, body)


def _deep_merge(dst: dict, src: dict):
    for k, v in src.items():
        if isinstance(v, dict) and isinstance(dst.get(k), dict):
            _deep_merge(dst[k], v)
        else:
            dst[k] = v


async def _mdns_browse(service_type: str, seconds: float) -> list[str]:
    from zeroconf import ServiceStateChange
    from zeroconf.asyncio import AsyncServiceBrowser, AsyncServiceInfo, AsyncZeroconf

    azc = AsyncZeroconf()
    names: set[str] = set()

    def handler(zeroconf, service_type, name, state_change):
        if state_change is ServiceStateChange.Added:
            names.add(name)

    browser = AsyncServiceBrowser(azc.zeroconf, [service_type], handlers=[handler])
    await asyncio.sleep(seconds)
    ips: list[str] = []
    for name in names:
        info = AsyncServiceInfo(service_type, name)
        if await info.async_request(azc.zeroconf, 1500):
            ips.extend(info.parsed_addresses())
    await browser.async_cancel()
    await azc.async_close()
    return [ip for ip in ips if ":" not in ip]  # IPv4 only
