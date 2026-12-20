import asyncio
import json

import pytest
from aiohttp import web

from raspdeck.app import RaspDeck, create_app
from raspdeck.hue import HueClient, hex_to_xy
from raspdeck.store import normalize_profiles

from .mocks import HA_TOKEN, FakeHomeAssistant, FakeHueBridge


@pytest.fixture
def rd(tmp_path):
    return RaspDeck(data_dir=tmp_path, trust_local=False, enable_network=False)


@pytest.fixture
async def client(aiohttp_client, rd):
    return await aiohttp_client(create_app(rd))


async def pair(client, rd, name="Test-PC"):
    res = await client.post("/api/pair/start", json={"name": name})
    rid = (await res.json())["requestId"]
    code = rd.pairing.requests[rid]["code"]
    res = await client.post("/api/pair/finish", json={"requestId": rid, "code": code})
    assert res.status == 200
    return (await res.json())["token"]


async def wait_for(cond, timeout=3.0):
    for _ in range(int(timeout / 0.02)):
        if cond():
            return True
        await asyncio.sleep(0.02)
    return False


# ------------------------------------------------------------------ store
def test_normalize_drops_overlaps_and_clamps():
    profs = normalize_profiles([{"id": "p", "grid": {"cols": 99, "rows": 2},
                                 "pages": [{"id": "a", "buttons": [
                                     {"id": "1", "x": 0, "y": 0, "w": 2, "h": 1},
                                     {"id": "2", "x": 1, "y": 0},          # overlaps #1
                                     {"id": "3", "x": 50, "y": 9, "w": 5},  # clamped into grid
                                 ]}]}])
    grid = profs[0]["grid"]
    assert grid["cols"] == 12 and grid["rows"] == 2
    ids = [b["id"] for b in profs[0]["pages"][0]["buttons"]]
    assert ids == ["1", "3"]
    b3 = profs[0]["pages"][0]["buttons"][1]
    assert (b3["x"], b3["y"], b3["w"]) == (11, 1, 1)


def test_public_config_hides_secrets(rd):
    rd.store.data["integrations"]["homeassistant"]["token"] = "secret"
    rd.store.data["integrations"]["hue"]["bridge"] = {"ip": "1.2.3.4", "appKey": "key"}
    pub = rd.store.public()
    assert "token" not in pub["integrations"]["homeassistant"]
    assert pub["integrations"]["homeassistant"]["hasToken"] is True
    assert "appKey" not in pub["integrations"]["hue"]["bridge"]
    assert pub["builtinThemes"]


def test_hex_to_xy():
    x, y = hex_to_xy("#FF0000")
    assert 0.6 < x < 0.75 and 0.25 < y < 0.35


# ------------------------------------------------------------ auth/pairing
async def test_api_requires_pairing(client, rd):
    assert (await client.get("/api/info")).status == 200
    assert (await client.get("/api/config")).status == 401
    token = await pair(client, rd)
    res = await client.get("/api/config", headers={"Authorization": f"Bearer {token}"})
    assert res.status == 200
    body = await res.json()
    assert body["config"]["devices"][0]["name"] == "Test-PC"
    assert "tokenHash" not in body["config"]["devices"][0]


async def test_wrong_pair_code_is_rejected(client, rd):
    rid = (await (await client.post("/api/pair/start", json={"name": "x"})).json())["requestId"]
    for _ in range(4):
        res = await client.post("/api/pair/finish", json={"requestId": rid, "code": "000000x"})
        assert res.status in (403, 410)
    res = await client.post("/api/pair/finish", json={"requestId": rid, "code": "nope"})
    assert res.status == 410  # locked after 5 attempts


async def test_config_patch_whitelist(client, rd):
    token = await pair(client, rd)
    h = {"Authorization": f"Bearer {token}"}
    res = await client.patch("/api/config", headers=h, json={
        "deck": {"name": "Schreibtisch", "brightness": 500},
        "devices": [], "integrations": {"homeassistant": {"token": "evil"}}})
    assert res.status == 200
    assert rd.store.data["deck"]["name"] == "Schreibtisch"
    assert rd.store.data["deck"]["brightness"] == 100
    assert rd.store.data["devices"]  # not writable via patch
    assert rd.store.data["integrations"]["homeassistant"]["token"] == ""


# --------------------------------------------------------------- websocket
async def test_deck_press_runs_action_and_reports(client, rd):
    token = await pair(client, rd)
    ws = await client.ws_connect(f"/ws?role=deck&token={token}")
    hello = await ws.receive_json()
    assert hello["type"] == "hello" and hello["config"]["profiles"]
    page = rd.store.profile()["pages"][0]
    btn = next(b for b in page["buttons"] if b["action"].get("op") == "brightness_up")
    before = rd.store.data["deck"]["brightness"]
    await ws.send_json({"type": "press", "button": btn["id"]})
    feedback = None
    for _ in range(10):
        msg = await ws.receive_json(timeout=2)
        if msg["type"] == "feedback":
            feedback = msg
            break
    assert feedback and feedback["ok"] is True
    assert rd.store.data["deck"]["brightness"] == min(100, before + 15)
    await ws.close()


async def test_pc_action_roundtrip(client, rd):
    token = await pair(client, rd, "Gaming-PC")
    agent = await client.ws_connect(f"/ws?role=agent&token={token}")
    await agent.receive_json()  # hello
    await agent.send_json({"type": "hello", "name": "Gaming-PC", "platform": "win32"})
    assert await wait_for(lambda: len(rd.hub.agents()) == 1)

    async def agent_loop():
        while True:
            msg = await agent.receive_json()
            if msg["type"] == "pc":
                assert msg["action"]["op"] == "hotkey"
                await agent.send_json({"type": "result", "id": msg["id"], "ok": True})
                return

    task = asyncio.ensure_future(agent_loop())
    res = await client.post("/api/action", headers={"Authorization": f"Bearer {token}"},
                            json={"action": {"type": "pc", "op": "hotkey", "keys": ["ctrl", "c"]}})
    assert (await res.json()) == {"ok": True}
    await task
    await agent.close()
    assert await wait_for(lambda: not rd.hub.agents())
    res = await client.post("/api/action", headers={"Authorization": f"Bearer {token}"},
                            json={"action": {"type": "pc", "op": "url", "url": "https://x"}})
    body = await res.json()
    assert body["ok"] is False and "Kein PC" in body["error"]


async def test_unpaired_ws_rejected(client):
    with pytest.raises(Exception):
        await client.ws_connect("/ws?role=editor")


# ------------------------------------------------------------- integrations
async def test_hue_pair_and_control(aiohttp_server, rd, monkeypatch):
    monkeypatch.setattr(HueClient, "scheme", "http")
    bridge = FakeHueBridge()
    server = await aiohttp_server(bridge.app())
    ip = f"127.0.0.1:{server.port}"
    try:
        assert (await rd.hue.pair(ip))["status"] == "link_button"
        bridge.link_pressed = True
        assert (await rd.hue.pair(ip))["status"] == "ok"
        assert rd.store.data["integrations"]["hue"]["bridge"]["name"] == "Hue Bridge (Mock)"
        assert await wait_for(lambda: rd.hue.status == "connected")
        res = rd.hue.resources()
        assert {g["name"] for g in res["groups"]} >= {"Wohnzimmer", "Küche", "Alle Lampen"}
        assert rd.hub.states["hue:grouped_light:g2"]["on"] is False
        await rd.hue.command({"op": "toggle", "target": {"type": "grouped_light", "id": "g2"}})
        assert await wait_for(lambda: rd.hub.states["hue:grouped_light:g2"]["on"] is True)
        assert rd.hub.states["hue:light:l3"]["on"] is True  # event stream updated member light
        await rd.hue.command({"op": "brightness", "value": 25,
                              "target": {"type": "light", "id": "l1"}})
        assert await wait_for(lambda: rd.hub.states["hue:light:l1"]["brightness"] == 25)
        await rd.hue.command({"op": "scene", "scene": "s3"})
        assert bridge.puts[-1][:2] == ("scene", "s3")
    finally:
        rd.hue.stop()
        await rd.session().close()


async def test_home_assistant(aiohttp_server, rd):
    ha = FakeHomeAssistant()
    server = await aiohttp_server(ha.app())
    url = f"http://127.0.0.1:{server.port}"
    try:
        bad = await rd.ha.test(url, "wrong")
        assert bad["ok"] is False and "Token" in bad["error"]
        assert (await rd.ha.test(url, HA_TOKEN))["ok"] is True
        rd.store.data["integrations"]["homeassistant"].update(url=url, token=HA_TOKEN)
        rd.ha.start()
        assert await wait_for(lambda: rd.ha.status == "connected")
        assert rd.hub.states["ha:sensor.temperatur_wohnzimmer"]["text"] == "21,4 °C"
        assert rd.hub.states["ha:switch.kaffeemaschine"]["on"] is False
        await rd.ha.command({"op": "toggle", "entity": "switch.kaffeemaschine"})
        assert await wait_for(lambda: rd.hub.states["ha:switch.kaffeemaschine"]["on"] is True)
        await rd.ha.command({"op": "toggle", "entity": "lock.haustuer"})
        assert ha.calls[-1]["service"] == "unlock"
        await rd.ha.command({"op": "service", "service": "light.turn_on", "entity": "light.flur",
                             "data": json.dumps({"brightness_pct": 40})})
        assert ha.calls[-1]["data"] == {"brightness_pct": 40}
        assert any(e["id"] == "scene.filmabend" for e in rd.ha.entities())
    finally:
        rd.ha.stop()
        await rd.session().close()


async def test_http_action(aiohttp_server, rd):
    hits = []

    async def hook(request):
        hits.append(await request.text())
        return web.Response(text="ok")

    app = web.Application()
    app.router.add_post("/hook", hook)
    server = await aiohttp_server(app)
    try:
        await rd.runner.run({"type": "http", "method": "POST",
                             "url": f"http://127.0.0.1:{server.port}/hook", "body": '{"a":1}'})
        assert hits == ['{"a":1}']
    finally:
        await rd.session().close()
