"""OBS Studio: reports of the desktop app → button states, actions → the right PC."""
import asyncio

import pytest

from raspdeck.app import RaspDeck, create_app
from raspdeck.controls import status_key

from .test_features import add_buttons, btn, next_msg
from .test_server import pair, wait_for

REPORT = {"type": "obs", "status": "connected", "scenes": ["Kamera", "Spiel"], "scene": "Spiel",
          "record": {"active": True, "paused": False, "seconds": 3725}, "stream": {"active": False}}


@pytest.fixture
def rd(tmp_path):
    return RaspDeck(data_dir=tmp_path, trust_local=False, enable_network=False)


@pytest.fixture
async def client(aiohttp_client, rd):
    return await aiohttp_client(create_app(rd))


async def agent_ws(client, rd, name="PC"):
    token = await pair(client, rd, name)
    ws = await client.ws_connect(f"/ws?role=agent&token={token}")
    await next_msg(ws, "hello")
    await ws.send_json({"type": "hello", "name": name, "features": ["pcstate", "obs"]})
    return ws


def test_status_keys():
    def key(**a):
        return status_key({"action": {"type": "obs", **a}})
    assert key(op="scene", scene="Spiel") == "obs:scene:Spiel"
    assert key(op="scene", index=2) == "obs:scene#2"
    assert key(op="scene") is None
    assert key(op="record", mode="start") == "obs:record"
    assert key(op="pause") == "obs:pause"
    assert status_key({"status": {"source": "obs", "key": "stream"}}) == "obs:stream"


async def test_reports_become_states(client, rd):
    ws = await agent_ws(client, rd)
    await ws.send_json(REPORT)
    st = rd.hub.states
    assert await wait_for(lambda: "obs:record" in st)
    assert st["obs:record"] == {"on": True, "onair": True, "paused": False, "text": "1:02:05"}
    assert st["obs:stream"]["on"] is False
    assert st["obs:scene:Spiel"]["on"] is True and st["obs:scene:Kamera"]["on"] is False
    assert st["obs:scene#2"] == {"on": True, "text": "Spiel"}
    assert st["obs:scene"]["text"] == "Spiel"
    assert rd.runtime()["obs"] == {"status": "connected", "scenes": ["Kamera", "Spiel"], "pc": "PC"}
    # renamed scene: the old key disappears
    await ws.send_json({**REPORT, "scenes": ["Kamera", "Game"], "scene": "Game"})
    assert await wait_for(lambda: "obs:scene:Game" in st)
    assert "obs:scene:Spiel" not in st
    # OBS closed, then the PC gone
    await ws.send_json({"type": "obs", "status": "closed"})
    assert await wait_for(lambda: not any(k.startswith("obs:") for k in st))
    await ws.close()
    assert await wait_for(lambda: rd.runtime()["obs"]["status"] is None)


async def test_actions_reach_the_pc_with_obs(client, rd):
    token = await pair(client, rd, "Deck")
    add_buttons(rd, btn("rec", 0, action={"type": "obs", "op": "record", "mode": "toggle"}))
    deck = await client.ws_connect(f"/ws?role=deck&token={token}")

    async def press():
        await deck.send_json({"type": "press", "button": "rec"})
        return await next_msg(deck, "feedback")

    assert "Kein PC verbunden" in (await press())["error"]
    other, pc = await agent_ws(client, rd, "Büro"), await agent_ws(client, rd, "Studio")
    assert "aktualisieren" in (await press())["error"]
    await other.send_json({"type": "obs", "status": "missing"})
    await pc.send_json({"type": "obs", "status": "closed"})
    assert await wait_for(lambda: len(rd.obs.reports) == 2)
    assert "nicht geöffnet" in (await press())["error"]
    await pc.send_json(REPORT)
    assert await wait_for(lambda: rd.obs.summary()["status"] == "connected")
    pressed = asyncio.ensure_future(press())
    msg = await next_msg(pc, "obs")
    assert msg["action"] == {"type": "obs", "op": "record", "mode": "toggle"}
    await pc.send_json({"type": "result", "id": msg["id"], "ok": True})
    assert (await pressed)["ok"] is True
