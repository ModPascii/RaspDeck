"""Home Assistant integration via the WebSocket API (live states + service calls)."""
from __future__ import annotations

import asyncio
import itertools
import logging
from typing import Any

import aiohttp

from .i18n import get_lang, t

log = logging.getLogger(__name__)

ON_STATES = {"on", "open", "opening", "playing", "home", "unlocked", "unlocking", "active",
             "heat", "cool", "heat_cool", "auto", "dry", "fan_only", "armed_home",
             "armed_away", "armed_night", "cleaning", "mowing", "buffering"}

TOGGLE_SERVICES = {
    "scene": ("scene", "turn_on"),
    "script": ("script", "turn_on"),
    "button": ("button", "press"),
    "input_button": ("input_button", "press"),
    "automation": ("automation", "toggle"),
    "cover": ("cover", "toggle"),
    "media_player": ("media_player", "media_play_pause"),
    "vacuum": ("vacuum", "start_pause"),
}


class HAError(Exception):
    pass


def ws_url(base: str) -> str:
    base = base.strip().rstrip("/")
    if base.startswith("https://"):
        return "wss://" + base[8:] + "/api/websocket"
    if base.startswith("http://"):
        return "ws://" + base[7:] + "/api/websocket"
    if base.startswith(("ws://", "wss://")):
        return base if base.endswith("/api/websocket") else base + "/api/websocket"
    return "ws://" + base + "/api/websocket"


def format_state(st: dict) -> str:
    state = st.get("state", "")
    attrs = st.get("attributes", {})
    unit = attrs.get("unit_of_measurement")
    if unit:
        try:
            num = float(state)
            txt = f"{num:.1f}".rstrip("0").rstrip(".") if abs(num) < 1000 else f"{num:.0f}"
            if get_lang() == "de":
                txt = txt.replace(".", ",")
            return f"{txt} {unit}".strip()
        except ValueError:
            return f"{state} {unit}"
    translate = {"on": "An", "off": "Aus", "open": "Offen", "closed": "Zu", "locked": "Verriegelt",
                 "unlocked": "Offen" if get_lang() == "de" else "Unlocked", "playing": "Spielt", "paused": "Pause", "idle": "Bereit",
                 "unavailable": "–", "unknown": "?", "home": "Zuhause", "not_home": "Weg"}
    return t(translate[state]) if state in translate else state


def _float(v) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def slider_value(st: dict) -> dict:
    """value/min/max/step for the deck's slider, depending on the kind of entity."""
    eid = st.get("entity_id", "")
    domain = eid.split(".", 1)[0]
    attrs = st.get("attributes", {})
    state = st.get("state")
    if domain == "light":
        bri = attrs.get("brightness")
        return {"value": round(bri / 2.55) if state == "on" and bri is not None else (100 if state == "on" else 0)}
    if domain == "cover" and attrs.get("current_position") is not None:
        return {"value": attrs["current_position"]}
    if domain == "media_player" and attrs.get("volume_level") is not None:
        return {"value": round(float(attrs["volume_level"]) * 100)}
    if domain == "fan" and "percentage" in attrs:
        return {"value": attrs.get("percentage") or 0}
    if domain in ("input_number", "number"):
        v = _float(state)
        if v is None:
            return {}
        return {"value": v, "min": _float(attrs.get("min")) or 0, "max": _float(attrs.get("max")) or 100,
                "step": _float(attrs.get("step")) or 1, "unit": attrs.get("unit_of_measurement") or ""}
    if domain == "climate" and _float(attrs.get("temperature")) is not None:
        return {"value": _float(attrs["temperature"]), "min": _float(attrs.get("min_temp")) or 7,
                "max": _float(attrs.get("max_temp")) or 35, "step": _float(attrs.get("target_temp_step")) or 0.5,
                "unit": "°"}
    return {}


SLIDER_DOMAINS = ("light", "cover", "media_player", "fan", "input_number", "number", "climate")


class HomeAssistantClient:
    def __init__(self, store, hub, session_factory):
        self.store = store
        self.hub = hub
        self._session_factory = session_factory
        self.status = "unconfigured"
        self.error: str | None = None
        self.version: str | None = None
        self.states: dict[str, dict] = {}
        self.services: dict = {}
        self._ws: aiohttp.ClientWebSocketResponse | None = None
        self._ids = itertools.count(1)
        self._pending: dict[int, asyncio.Future] = {}
        self._task: asyncio.Task | None = None
        self.on_status = None

    @property
    def conf(self) -> dict:
        return self.store.data["integrations"]["homeassistant"]

    def _set_status(self, status: str, error: str | None = None):
        if (status, error) != (self.status, self.error):
            self.status, self.error = status, error
            if self.on_status:
                self.on_status()

    def summary(self) -> dict:
        return {"status": self.status, "error": self.error, "url": self.conf.get("url", ""),
                "version": self.version, "entityCount": len(self.states)}

    # ---------------------------------------------------------- lifecycle
    def start(self):
        self.stop()
        self.states.clear()
        self.hub.clear_states("ha:")
        if self.conf.get("url") and self.conf.get("token"):
            self._task = asyncio.ensure_future(self._run())
        else:
            self._set_status("unconfigured")

    def stop(self):
        if self._task:
            self._task.cancel()
            self._task = None
        for fut in self._pending.values():
            if not fut.done():
                fut.set_exception(HAError(t("Verbindung getrennt")))
        self._pending.clear()

    async def _run(self):
        backoff = 2
        while True:
            try:
                self._set_status("connecting")
                await self._session(self.conf["url"], self.conf["token"])
            except asyncio.CancelledError:
                raise
            except HAError as exc:
                self._set_status("error", str(exc))
                if "Token" in str(exc):
                    backoff = 60
            except Exception as exc:  # noqa: BLE001
                log.warning("Home Assistant connection problem: %s", exc)
                self._set_status("error", str(exc) or exc.__class__.__name__)
            self._ws = None
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 60)

    async def _authenticate(self, ws, token: str) -> str:
        first = await ws.receive_json(timeout=10)
        if first.get("type") != "auth_required":
            raise HAError(t("Unerwartete Antwort – ist das wirklich Home Assistant?"))
        await ws.send_json({"type": "auth", "access_token": token})
        res = await ws.receive_json(timeout=10)
        if res.get("type") != "auth_ok":
            raise HAError(t("Token ungültig – bitte neuen Long-Lived Access Token erstellen"))
        return res.get("ha_version", "")

    async def _session(self, url: str, token: str):
        session = self._session_factory()
        async with session.ws_connect(ws_url(url), heartbeat=30, max_msg_size=0,
                                      timeout=aiohttp.ClientWSTimeout(ws_close=10)) as ws:
            self.version = await self._authenticate(ws, token)
            self._ws = ws
            reader = asyncio.ensure_future(self._reader(ws))
            try:
                states = await self.call({"type": "get_states"})
                self.states = {s["entity_id"]: s for s in states}
                self.publish_all()
                await self.call({"type": "subscribe_events", "event_type": "state_changed"})
                self.services = await self.call({"type": "get_services"})
                self._set_status("connected")
                await reader
            finally:
                reader.cancel()
                self._ws = None

    async def _reader(self, ws):
        async for msg in ws:
            if msg.type != aiohttp.WSMsgType.TEXT:
                continue
            data = msg.json()
            for item in data if isinstance(data, list) else [data]:
                self._dispatch(item)
        raise HAError(t("Verbindung zu Home Assistant getrennt"))

    def _dispatch(self, msg: dict):
        mtype = msg.get("type")
        if mtype == "result":
            fut = self._pending.pop(msg.get("id"), None)
            if fut and not fut.done():
                if msg.get("success"):
                    fut.set_result(msg.get("result"))
                else:
                    err = msg.get("error", {})
                    fut.set_exception(HAError(err.get("message") or err.get("code") or t("Fehler")))
        elif mtype == "event":
            ev = msg.get("event", {})
            if ev.get("event_type") == "state_changed":
                d = ev.get("data", {})
                eid, new = d.get("entity_id"), d.get("new_state")
                if not eid:
                    return
                if new is None:
                    self.states.pop(eid, None)
                    self.hub.set_state(f"ha:{eid}", None)
                else:
                    self.states[eid] = new
                    self._publish(new)

    def publish_all(self):
        for st in self.states.values():
            self._publish(st)

    def _publish(self, st: dict):
        attrs = st.get("attributes", {})
        state: dict[str, Any] = {
            "on": st.get("state") in ON_STATES,
            "state": st.get("state"),
            "text": format_state(st),
        }
        if "brightness" in attrs and attrs["brightness"] is not None:
            state["brightness"] = round(attrs["brightness"] / 2.55)
        if attrs.get("media_title"):
            state["media"] = attrs.get("media_title")
        state.update(slider_value(st))
        self.hub.set_state(f"ha:{st['entity_id']}", state)

    async def call(self, msg: dict, timeout: float = 15) -> Any:
        if not self._ws or self._ws.closed:
            raise HAError(t("Home Assistant ist nicht verbunden"))
        mid = next(self._ids)
        fut = asyncio.get_running_loop().create_future()
        self._pending[mid] = fut
        await self._ws.send_json({**msg, "id": mid})
        try:
            return await asyncio.wait_for(fut, timeout)
        finally:
            self._pending.pop(mid, None)

    # ----------------------------------------------------------- actions
    async def call_service(self, domain: str, service: str, data: dict | None = None,
                           entity_id: str | None = None):
        msg: dict[str, Any] = {"type": "call_service", "domain": domain, "service": service,
                               "service_data": data or {}}
        if entity_id:
            msg["target"] = {"entity_id": entity_id}
        await self.call(msg)

    async def command(self, action: dict):
        op = action.get("op", "toggle")
        entity = (action.get("entity") or "").strip()
        if op == "service":
            svc = (action.get("service") or "").strip()
            if "." not in svc:
                raise HAError(t("Dienst im Format domain.service angeben, z. B. light.turn_on"))
            domain, service = svc.split(".", 1)
            data = action.get("data") or {}
            if isinstance(data, str):
                import json
                try:
                    data = json.loads(data) if data.strip() else {}
                except json.JSONDecodeError as exc:
                    raise HAError(t("Service-Daten sind kein gültiges JSON: {error}", error=exc)) from exc
            await self.call_service(domain, service, data, entity or None)
            return
        if not entity:
            raise HAError(t("Keine Entität gewählt"))
        domain = entity.split(".", 1)[0]
        if op == "toggle":
            if domain == "lock":
                locked = self.states.get(entity, {}).get("state") == "locked"
                await self.call_service("lock", "unlock" if locked else "lock", None, entity)
            elif domain in TOGGLE_SERVICES:
                d, s = TOGGLE_SERVICES[domain]
                await self.call_service(d, s, None, entity)
            else:
                await self.call_service("homeassistant", "toggle", None, entity)
        elif op in ("turn_on", "turn_off"):
            target_domain = domain if domain in ("light", "switch", "fan", "climate", "media_player",
                                                 "input_boolean", "siren", "humidifier") else "homeassistant"
            data = {}
            if op == "turn_on" and domain == "light" and action.get("brightness") not in (None, ""):
                data["brightness_pct"] = int(action["brightness"])
            await self.call_service(target_domain, op, data, entity)
        else:
            raise HAError(t("Unbekannte Home-Assistant-Aktion: {op}", op=op))

    async def set_value(self, entity: str, value: float):
        """Slider: brightness, position, volume, fan speed, number or target temperature."""
        domain = entity.split(".", 1)[0]
        if domain == "light":
            if value <= 0:
                await self.call_service("light", "turn_off", None, entity)
            else:
                await self.call_service("light", "turn_on", {"brightness_pct": int(round(value))}, entity)
        elif domain == "cover":
            await self.call_service("cover", "set_cover_position", {"position": int(round(value))}, entity)
        elif domain == "media_player":
            await self.call_service("media_player", "volume_set", {"volume_level": round(value / 100, 3)}, entity)
        elif domain == "fan":
            await self.call_service("fan", "set_percentage", {"percentage": int(round(value))}, entity)
        elif domain in ("input_number", "number"):
            await self.call_service(domain, "set_value", {"value": value}, entity)
        elif domain == "climate":
            await self.call_service("climate", "set_temperature", {"temperature": value}, entity)
        else:
            raise HAError(t("Diese Entität lässt sich nicht mit einem Regler steuern"))

    # ------------------------------------------------------------ editor
    def entities(self) -> list[dict]:
        out = []
        for eid, st in self.states.items():
            attrs = st.get("attributes", {})
            out.append({"id": eid, "name": attrs.get("friendly_name") or eid,
                        "domain": eid.split(".", 1)[0], "state": format_state(st),
                        "icon": attrs.get("icon")})
        return sorted(out, key=lambda e: (e["domain"], e["name"].lower()))

    def service_list(self) -> list[str]:
        return sorted(f"{d}.{s}" for d, svcs in (self.services or {}).items() for s in svcs)

    async def test(self, url: str, token: str) -> dict:
        session = self._session_factory()
        try:
            async with session.ws_connect(ws_url(url), timeout=aiohttp.ClientWSTimeout(ws_close=5)) as ws:
                version = await self._authenticate(ws, token)
                return {"ok": True, "version": version}
        except HAError as exc:
            return {"ok": False, "error": str(exc)}
        except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as exc:
            return {"ok": False, "error": t("Nicht erreichbar: {error}", error=f"{exc.__class__.__name__} {exc}".strip())}
