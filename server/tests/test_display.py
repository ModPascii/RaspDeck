"""Second PC screen: who streams to whom, relaying, and what happens when somebody disappears."""
import asyncio

import pytest

from raspdeck import display
from raspdeck.app import RaspDeck, create_app

from .test_features import next_msg
from .test_server import pair, wait_for


@pytest.fixture
def rd(tmp_path):
    return RaspDeck(data_dir=tmp_path, trust_local=True, enable_network=False)


@pytest.fixture
async def client(aiohttp_client, rd):
    return await aiohttp_client(create_app(rd))


async def agent_ws(client, rd, features=("pcstate", "display"), status="ready"):
    token = await pair(client, rd)
    ws = await client.ws_connect(f"/ws?role=agent&token={token}")
    await ws.send_json({"type": "hello", "name": "PC", "features": list(features)})
    if status:
        await ws.send_json({"type": "display", "op": "status", "status": status})
        await wait_for(lambda: any(a.info.get("display") == status for a in rd.hub.agents()))
    else:
        await wait_for(lambda: any(a.info.get("features") for a in rd.hub.agents()))
    return ws


async def start(client, rd):
    agent = await agent_ws(client, rd)
    deck = await client.ws_connect("/ws?role=deck")
    await deck.send_json({"type": "display", "op": "start", "aspect": 1.0, "space": "large"})
    req = await next_msg(agent, "display")
    assert (req["op"], req["aspect"], req["space"]) == ("start", 1.0, "large")
    await agent.send_json({"type": "result", "id": req["id"], "ok": True, "result": {"width": 960, "height": 960}})
    opened = await next_msg(deck, "display")
    assert opened["op"] == "open" and opened["width"] == 960
    return agent, deck, opened["session"]


async def test_start_signal_input_stop(client, rd):
    agent, deck, sid = await start(client, rd)
    assert rd.hub.states["pc:display"]["live"]
    await deck.send_json({"type": "display", "op": "signal", "session": sid, "data": {"ready": True}})
    assert (await next_msg(agent, "display"))["data"] == {"ready": True}
    await agent.send_json({"type": "display", "op": "signal", "session": sid, "data": {"sdp": {"type": "offer"}}})
    assert (await next_msg(deck, "display"))["data"]["sdp"]["type"] == "offer"
    # a stale session is ignored, the right one passes
    await deck.send_json({"type": "display", "op": "input", "session": "old", "kind": "down", "x": 0, "y": 0})
    await deck.send_json({"type": "display", "op": "input", "session": sid, "kind": "down", "x": 0.5, "y": 0.25})
    msg = await next_msg(agent, "display")
    assert (msg["kind"], msg["x"], msg["y"]) == ("down", 0.5, 0.25)
    await deck.send_json({"type": "display", "op": "stop", "session": sid})
    assert (await next_msg(agent, "display"))["op"] == "stop"
    assert "pc:display" not in rd.hub.states


async def test_hidden_address_is_replaced(client, rd):
    agent, deck, sid = await start(client, rd)
    cand = "candidate:1 1 udp 2113937151 3f2a-uuid.local 50123 typ host generation 0"
    await deck.send_json({"type": "display", "op": "signal", "session": sid,
                          "data": {"candidate": {"candidate": cand, "sdpMid": "0"}}})
    got = (await next_msg(agent, "display"))["data"]["candidate"]
    assert got["candidate"] == cand.replace("3f2a-uuid.local", "127.0.0.1") and got["sdpMid"] == "0"


async def test_error_from_pc_reaches_the_deck(client, rd):
    agent = await agent_ws(client, rd, status="missing")
    deck = await client.ws_connect("/ws?role=deck")
    await deck.send_json({"type": "display", "op": "start"})
    req = await next_msg(agent, "display")
    await agent.send_json({"type": "result", "id": req["id"], "ok": False, "error": "Treiber fehlt"})
    msg = await next_msg(deck, "display")
    assert (msg["op"], msg["error"]) == ("error", "Treiber fehlt")
    assert rd.display.session is None


async def test_button_action(client, rd):
    show = {"action": {"type": "pc", "op": "display", "mode": "show", "space": "large"}}
    res = await (await client.post("/api/action", json=show)).json()
    assert not res["ok"] and "Kein PC" in res["error"]
    old = await agent_ws(client, rd, features=("pcstate",), status=None)
    res = await (await client.post("/api/action", json=show)).json()
    assert not res["ok"] and "aktualisieren" in res["error"]
    await old.close()
    await wait_for(lambda: not rd.hub.agents())
    agent, deck, sid = await start(client, rd)
    assert (await (await client.post("/api/action", json=show)).json())["ok"]
    msg = await next_msg(deck, "display")
    assert (msg["op"], msg["space"]) == ("show", "large")
    await client.post("/api/action", json={"action": {"type": "pc", "op": "display", "mode": "stop"}})
    assert (await next_msg(deck, "display"))["op"] == "closed"
    assert (await next_msg(agent, "display"))["op"] == "stop"


async def test_pc_gone_and_ended(client, rd):
    agent, deck, sid = await start(client, rd)
    await agent.send_json({"type": "display", "op": "ended", "session": sid, "error": "getrennt"})
    assert (await next_msg(deck, "display"))["error"] == "getrennt"
    await agent.close()
    await wait_for(lambda: not rd.hub.agents())
    agent, deck, sid = await start(client, rd)
    await agent.close()
    assert "PC" in (await next_msg(deck, "display"))["error"]


async def test_reload_keeps_the_screen_and_absence_ends_it(client, rd, monkeypatch):
    agent, deck, sid = await start(client, rd)
    await deck.close()
    deck = await client.ws_connect("/ws?role=deck")
    msg = await next_msg(deck, "display")
    assert (msg["op"], msg["session"]) == ("open", sid)
    monkeypatch.setattr(display, "DECK_GRACE", 0.05)
    await deck.close()
    assert (await next_msg(agent, "display"))["op"] == "stop"
    assert await wait_for(lambda: rd.display.session is None)


async def test_restart_with_new_shape(client, rd):
    agent, deck, sid = await start(client, rd)
    await deck.send_json({"type": "display", "op": "start", "aspect": 1.6667})
    req = await next_msg(agent, "display")
    assert req["op"] == "start" and req["session"] != sid
    await asyncio.sleep(0)
