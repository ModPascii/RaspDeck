"""Fake Philips Hue bridge (CLIP v2) and fake Home Assistant (WebSocket API).

Used by the tests – and handy for UI development without real hardware:

    python tests/mocks.py --hue-port 8091 --ha-port 8092
    # Hue bridge IP for pairing:  127.0.0.1:8091   (press "link" via POST /link)
    # Home Assistant URL: http://127.0.0.1:8092   token: test-token
"""
from __future__ import annotations

import argparse
import asyncio
import copy
import json
import time

from aiohttp import web

HUE_KEY = "mock-app-key"
HA_TOKEN = "test-token"


# Demo home in English, for screenshots (--lang en, also used by tools/seed_demo.py). Order matters.
DEMO_EN = [
    ("Temperatur Wohnzimmer", "Living room temp"), ("temperatur_wohnzimmer", "living_room_temperature"),
    ("Sonos Wohnzimmer", "Living room Sonos"), ("Wohnzimmer Licht", "Living room light"),
    ("Wohnzimmer-Deck", "Living room deck"), ("Wohnzimmer", "Living room"), ("wohnzimmer", "living_room"),
    ("Küchenzeile", "Counter lights"), ("Küche", "Kitchen"), ("Stehlampe", "Floor lamp"),
    ("Deckenlicht", "Ceiling light"), ("Entspannen", "Relax"), ("Hell\"", "Bright\""), ("Kochen", "Cooking"),
    ("Flur", "Hallway"), ("flur", "hallway"), ("Kaffeemaschine", "Coffee maker"), ("kaffeemaschine", "coffee_maker"),
    ("Luftfeuchte", "Humidity"), ("luftfeuchte", "humidity"), ("Heizung Soll", "Heating target"),
    ("heizung_soll", "heating_target"), ("Filmabend", "Movie night"), ("filmabend", "movie_night"),
    ("Gute Nacht", "Good night"), ("gute_nacht", "good_night"), ("Haustür", "Front door"), ("haustuer", "front_door"),
    ("Rollladen", "Blinds"), ("rollladen", "blinds"), ("Temperatur", "Temperature"), ("Kaffee", "Coffee"),
    ("Musik", "Music"), ("Heller", "Brighter"), ("Zurück", "Back"), ("Stumm", "Mute"), ("Leiser", "Quieter"),
    ("Lauter", "Louder"), ("Rechner", "Calculator"), ("Sperren", "Lock"), ("Kopieren", "Copy"), ("Zuhause", "Home"),
    ("PC & Medien", "PC & media"),
]


def english(data):
    text = json.dumps(data, ensure_ascii=False)
    for de, en in DEMO_EN:
        text = text.replace(de, en)
    return json.loads(text)


# ---------------------------------------------------------------- Hue
def _light(lid, name, on, bri, color=True):
    item = {"id": lid, "type": "light", "metadata": {"name": name, "archetype": "sultan_bulb"},
            "on": {"on": on}, "dimming": {"brightness": bri}}
    if color:
        item["color"] = {"xy": {"x": 0.45, "y": 0.41}}
    return item


class FakeHueBridge:
    def __init__(self):
        self.link_pressed = False
        self.res = {
            "light": {
                "l1": _light("l1", "Stehlampe", True, 80.0),
                "l2": _light("l2", "Deckenlicht", True, 60.0),
                "l3": _light("l3", "Küchenzeile", False, 100.0, color=False),
            },
            "room": {
                "r1": {"id": "r1", "type": "room", "metadata": {"name": "Wohnzimmer"},
                       "children": [], "services": [{"rid": "g1", "rtype": "grouped_light"}]},
                "r2": {"id": "r2", "type": "room", "metadata": {"name": "Küche"},
                       "children": [], "services": [{"rid": "g2", "rtype": "grouped_light"}]},
            },
            "zone": {},
            "grouped_light": {
                "g0": {"id": "g0", "type": "grouped_light", "owner": {"rid": "home", "rtype": "bridge_home"},
                       "on": {"on": True}},
                "g1": {"id": "g1", "type": "grouped_light", "owner": {"rid": "r1", "rtype": "room"},
                       "on": {"on": True}, "dimming": {"brightness": 70.0}},
                "g2": {"id": "g2", "type": "grouped_light", "owner": {"rid": "r2", "rtype": "room"},
                       "on": {"on": False}, "dimming": {"brightness": 100.0}},
            },
            "scene": {
                "s1": {"id": "s1", "type": "scene", "metadata": {"name": "Entspannen"}, "group": {"rid": "r1"}},
                "s2": {"id": "s2", "type": "scene", "metadata": {"name": "Hell"}, "group": {"rid": "r1"}},
                "s3": {"id": "s3", "type": "scene", "metadata": {"name": "Kochen"}, "group": {"rid": "r2"}},
            },
        }
        self.members = {"g1": ["l1", "l2"], "g2": ["l3"], "g0": ["l1", "l2", "l3"]}
        self.puts: list[tuple[str, str, dict]] = []
        self._streams: list[asyncio.Queue] = []

    def app(self) -> web.Application:
        app = web.Application()
        app.router.add_post("/api", self.pair)
        app.router.add_post("/link", self.press_link)
        app.router.add_get("/api/0/config", self.config)
        app.router.add_get("/clip/v2/resource/{type}", self.get_resource)
        app.router.add_put("/clip/v2/resource/{type}/{id}", self.put_resource)
        app.router.add_get("/eventstream/clip/v2", self.eventstream)
        return app

    async def press_link(self, request):
        self.link_pressed = True
        return web.json_response({"ok": True})

    async def pair(self, request):
        if not self.link_pressed:
            return web.json_response([{"error": {"type": 101, "address": "",
                                                 "description": "link button not pressed"}}])
        return web.json_response([{"success": {"username": HUE_KEY, "clientkey": "CAFE"}}])

    async def config(self, request):
        return web.json_response({"name": "Hue Bridge (Mock)", "bridgeid": "001788FFFE00CAFE",
                                  "modelid": "BSB002"})

    def _auth(self, request):
        if request.headers.get("hue-application-key") != HUE_KEY:
            raise web.HTTPForbidden()

    async def get_resource(self, request):
        self._auth(request)
        rtype = request.match_info["type"]
        return web.json_response({"errors": [], "data": list(self.res.get(rtype, {}).values())})

    def _apply(self, item: dict, body: dict):
        if "on" in body:
            item["on"] = {"on": body["on"]["on"]}
        if "dimming" in body and "dimming" in item:
            item["dimming"]["brightness"] = float(body["dimming"]["brightness"])
        if "dimming_delta" in body and "dimming" in item:
            d = body["dimming_delta"]
            sign = 1 if d["action"] == "up" else -1
            item["dimming"]["brightness"] = max(1.0, min(100.0, item["dimming"]["brightness"]
                                                         + sign * d["brightness_delta"]))
        if "color" in body and "color" in item:
            item["color"] = body["color"]

    async def put_resource(self, request):
        self._auth(request)
        rtype, rid = request.match_info["type"], request.match_info["id"]
        body = await request.json()
        self.puts.append((rtype, rid, body))
        if rid not in self.res.get(rtype, {}):
            return web.json_response({"errors": [{"description": "not found"}], "data": []}, status=404)
        changed = []
        if rtype == "scene":
            for lid in self.members.get(self.res["scene"][rid]["group"]["rid"].replace("r", "g"), []):
                self._apply(self.res["light"][lid], {"on": {"on": True}})
                changed.append(self.res["light"][lid])
        else:
            item = self.res[rtype][rid]
            self._apply(item, body)
            changed.append(item)
            if rtype == "grouped_light":
                for lid in self.members.get(rid, []):
                    self._apply(self.res["light"][lid], body)
                    changed.append(self.res["light"][lid])
        await self.emit([{"id": c["id"], "type": c["type"], "on": c["on"],
                          **({"dimming": c["dimming"]} if "dimming" in c else {})} for c in changed])
        return web.json_response({"errors": [], "data": [{"rid": rid, "rtype": rtype}]})

    async def emit(self, data: list[dict]):
        event = [{"creationtime": time.strftime("%Y-%m-%dT%H:%M:%SZ"), "id": "e", "type": "update",
                  "data": data}]
        for q in self._streams:
            await q.put(event)

    async def eventstream(self, request):
        self._auth(request)
        resp = web.StreamResponse(headers={"Content-Type": "text/event-stream"})
        await resp.prepare(request)
        q: asyncio.Queue = asyncio.Queue()
        self._streams.append(q)
        try:
            await resp.write(b": hi\n\n")
            while True:
                event = await q.get()
                await resp.write(f"id: 1\ndata: {json.dumps(event)}\n\n".encode())
        except (asyncio.CancelledError, ConnectionResetError):
            pass
        finally:
            self._streams.remove(q)
        return resp


# -------------------------------------------------------- Home Assistant
def _st(eid, state, **attrs):
    return {"entity_id": eid, "state": state, "attributes": attrs,
            "last_changed": "2026-12-20T10:00:00+00:00"}


class FakeHomeAssistant:
    def __init__(self):
        self.states = {s["entity_id"]: s for s in [
            _st("light.wohnzimmer", "on", friendly_name="Wohnzimmer Licht", brightness=180),
            _st("light.flur", "off", friendly_name="Flur"),
            _st("switch.kaffeemaschine", "off", friendly_name="Kaffeemaschine"),
            _st("sensor.temperatur_wohnzimmer", "21.4", friendly_name="Temperatur Wohnzimmer",
                unit_of_measurement="°C"),
            _st("sensor.luftfeuchte", "48", friendly_name="Luftfeuchte", unit_of_measurement="%"),
            _st("media_player.wohnzimmer", "playing", friendly_name="Sonos Wohnzimmer",
                media_title="Lo-Fi Beats", volume_level=0.3),
            _st("input_number.heizung_soll", "21.5", friendly_name="Heizung Soll", min=15, max=28, step=0.5),
            _st("scene.filmabend", "scening", friendly_name="Filmabend"),
            _st("script.gute_nacht", "off", friendly_name="Gute Nacht"),
            _st("lock.haustuer", "locked", friendly_name="Haustür"),
            _st("cover.rollladen", "open", friendly_name="Rollladen", current_position=100),
        ]}
        self.calls: list[dict] = []
        self._subs: list[tuple[web.WebSocketResponse, int]] = []

    def app(self) -> web.Application:
        app = web.Application()
        app.router.add_get("/api/websocket", self.ws)
        return app

    async def set_state(self, eid, state, **attrs):
        old = self.states.get(eid)
        new = copy.deepcopy(old) if old else _st(eid, state)
        new["state"] = state
        new["attributes"].update(attrs)
        self.states[eid] = new
        for ws, sid in list(self._subs):
            if not ws.closed:
                await ws.send_json({"id": sid, "type": "event", "event": {
                    "event_type": "state_changed",
                    "data": {"entity_id": eid, "old_state": old, "new_state": new}}})

    async def _service(self, domain, service, data, target):
        self.calls.append({"domain": domain, "service": service, "data": data, "target": target})
        for eid in (target or {}).get("entity_id", []) if isinstance((target or {}).get("entity_id"), list) \
                else [(target or {}).get("entity_id")]:
            if not eid or eid not in self.states:
                continue
            cur = self.states[eid]["state"]
            if service == "toggle":
                await self.set_state(eid, "off" if cur == "on" else "on")
            elif service == "turn_on":
                extra = {}
                if (data or {}).get("brightness_pct") is not None:
                    extra["brightness"] = round(data["brightness_pct"] * 2.55)
                await self.set_state(eid, "on", **extra)
            elif service == "set_cover_position":
                pos = int(data["position"])
                await self.set_state(eid, "closed" if pos == 0 else "open", current_position=pos)
            elif service == "volume_set":
                await self.set_state(eid, cur, volume_level=data["volume_level"])
            elif service == "set_value":
                await self.set_state(eid, str(data["value"]))
            elif service == "turn_off":
                await self.set_state(eid, "off")
            elif service == "lock":
                await self.set_state(eid, "locked")
            elif service == "unlock":
                await self.set_state(eid, "unlocked")

    async def ws(self, request):
        ws = web.WebSocketResponse()
        await ws.prepare(request)
        await ws.send_json({"type": "auth_required", "ha_version": "2026.12.0"})
        msg = await ws.receive_json()
        if msg.get("access_token") != HA_TOKEN:
            await ws.send_json({"type": "auth_invalid", "message": "Invalid access token"})
            await ws.close()
            return ws
        await ws.send_json({"type": "auth_ok", "ha_version": "2026.12.0"})
        async for raw in ws:
            msg = json.loads(raw.data)
            mid, mtype = msg.get("id"), msg.get("type")
            if mtype == "get_states":
                await ws.send_json({"id": mid, "type": "result", "success": True,
                                    "result": list(self.states.values())})
            elif mtype == "subscribe_events":
                self._subs.append((ws, mid))
                await ws.send_json({"id": mid, "type": "result", "success": True, "result": None})
            elif mtype == "get_services":
                await ws.send_json({"id": mid, "type": "result", "success": True, "result": {
                    "light": {"turn_on": {}, "turn_off": {}, "toggle": {}},
                    "switch": {"turn_on": {}, "turn_off": {}, "toggle": {}},
                    "scene": {"turn_on": {}}, "script": {"turn_on": {}},
                    "homeassistant": {"toggle": {}}}})
            elif mtype == "call_service":
                await self._service(msg["domain"], msg["service"], msg.get("service_data"), msg.get("target"))
                await ws.send_json({"id": mid, "type": "result", "success": True, "result": {}})
            else:
                await ws.send_json({"id": mid, "type": "result", "success": False,
                                    "error": {"code": "unknown_command", "message": "Unknown command."}})
        self._subs = [(w, s) for w, s in self._subs if w is not ws]
        return ws


async def _serve(hue_port: int, ha_port: int, lang: str = "de"):
    hue, ha = FakeHueBridge(), FakeHomeAssistant()
    sensor = "sensor.temperatur_wohnzimmer"
    if lang == "en":
        hue.res, ha.states, sensor = english(hue.res), english(ha.states), english(sensor)
    for app, port in ((hue.app(), hue_port), (ha.app(), ha_port)):
        runner = web.AppRunner(app)
        await runner.setup()
        await web.TCPSite(runner, "127.0.0.1", port).start()
    print(f"Fake Hue bridge: 127.0.0.1:{hue_port} (POST /link to press the button)")
    print(f"Fake Home Assistant: http://127.0.0.1:{ha_port} token={HA_TOKEN}")

    async def wander():  # make the sensor values move a little
        t = 21.4
        while True:
            await asyncio.sleep(5)
            t = round(t + 0.1 if t < 22.5 else 20.8, 1)
            await ha.set_state(sensor, str(t))

    await wander()


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--hue-port", type=int, default=8091)
    ap.add_argument("--ha-port", type=int, default=8092)
    ap.add_argument("--lang", choices=["de", "en"], default="de")
    a = ap.parse_args()
    asyncio.run(_serve(a.hue_port, a.ha_port, a.lang))
