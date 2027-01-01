"""Volume of single programs and switching the audio output."""
import pytest

from raspdeck.app import RaspDeck, create_app
from raspdeck.controls import slider_key, status_key
from raspdeck.pc import short_names

from .test_features import add_buttons, btn, next_msg
from .test_server import pair, wait_for

HEADSET, SPEAKERS = {"id": "{0.0.0}.{a}", "name": "Kopfhörer (Arctis 7)"}, {"id": "{0.0.0}.{b}", "name": "Lautsprecher (Realtek)"}
STATE = {"audio": {"volume": 50, "muted": False},
         "apps": [{"exe": "Spotify", "desc": "Spotify", "volume": 40, "muted": False},
                  {"exe": "Discord", "desc": "Discord", "volume": 80, "muted": True},
                  {"exe": "", "volume": 10}, "x"],
         "output": {"devices": [HEADSET, SPEAKERS], "current": HEADSET["id"]}}


@pytest.fixture
def rd(tmp_path):
    return RaspDeck(data_dir=tmp_path, trust_local=False, enable_network=False)


@pytest.fixture
async def client(aiohttp_client, rd):
    return await aiohttp_client(create_app(rd))


def test_keys():
    app = {"type": "pc", "target": "app", "app": "Discord.exe"}
    assert status_key({"action": {**app, "op": "mute"}}) == "pc:app:discord"
    assert status_key({"action": {**app, "op": "volume", "mode": "up"}}) == "pc:app:discord"
    assert slider_key({"source": "pc", "target": "app", "app": "__focus"}) == "pc:app:__focus"
    assert slider_key({"source": "pc", "target": "app"}) is None
    out = {"type": "pc", "op": "output"}
    assert status_key({"action": out}) == "pc:output"
    assert status_key({"action": {**out, "outputs": [HEADSET]}}) == f"pc:output:{HEADSET['id']}"
    assert status_key({"action": {**out, "outputs": [HEADSET, SPEAKERS]}}) == "pc:output"


def test_short_names():
    assert short_names(["Kopfhörer (Arctis 7)", "Lautsprecher (Realtek(R) Audio)"]) == ["Kopfhörer", "Lautsprecher"]
    assert short_names(["Lautsprecher (A)", "Lautsprecher (Realtek(R) Audio)", "TV"]) == ["A", "Realtek(R) Audio", "TV"]


async def test_programs_and_outputs(client, rd):
    token = await pair(client, rd, "PC")
    add_buttons(rd, btn("game", 0, widget={"type": "slider", "source": "pc", "target": "app", "app": "__focus"}),
                btn("out", 1, action={"type": "pc", "op": "output", "outputs": [HEADSET, SPEAKERS]}))
    deck = await client.ws_connect(f"/ws?role=deck&token={token}")
    old = await client.ws_connect(f"/ws?role=agent&token={token}")
    await old.send_json({"type": "hello", "name": "Alt", "features": ["focus"]})
    assert await wait_for(lambda: any(a.info.get("features") for a in rd.hub.agents()))

    # an app without this feature must not change the volume of the whole PC
    await deck.send_json({"type": "press", "button": "out"})
    fb = await next_msg(deck, "feedback")
    assert fb["ok"] is False and "aktualisieren" in fb["error"]

    pc = await client.ws_connect(f"/ws?role=agent&token={token}")
    await pc.send_json({"type": "hello", "name": "PC", "features": ["pcstate", "focus", "mixer"]})
    await pc.send_json({"type": "pcstate", "state": STATE})
    st = rd.hub.states
    assert await wait_for(lambda: "pc:app:spotify" in st)
    assert st["pc:app:spotify"] == {"on": False, "value": 40, "bar": 40, "muted": False, "text": "40 %"}
    assert st["pc:app:discord"]["on"] is True and st["pc:app:discord"]["text"] == "Stumm"
    assert "pc:app:__focus" not in st
    assert st["pc:output"]["text"] == "Kopfhörer" and st["pc:output"]["showText"] is True
    assert st[f"pc:output:{HEADSET['id']}"]["on"] is True and st[f"pc:output:{SPEAKERS['id']}"]["on"] is False
    summary = rd.runtime()["pc"]
    assert [a["id"] for a in summary["audioApps"]] == ["discord", "spotify"] and summary["outputs"] == [HEADSET, SPEAKERS]

    # "the program in front" follows the focus
    await pc.send_json({"type": "focus", "exe": "Spotify"})
    assert await wait_for(lambda: st.get("pc:app:__focus", {}).get("value") == 40)
    await pc.send_json({"type": "focus", "exe": "explorer"})
    assert await wait_for(lambda: "pc:app:__focus" not in st)

    await deck.send_json({"type": "slide", "button": "game", "value": 25})
    msg = await next_msg(pc, "pc")
    assert {k: msg["action"][k] for k in ("op", "mode", "value", "target", "app")} == {
        "op": "volume", "mode": "set", "value": 25, "target": "app", "app": "__focus"}
    await pc.send_json({"type": "result", "id": msg["id"], "ok": True})
    await deck.send_json({"type": "press", "button": "out"})
    msg = await next_msg(pc, "pc")
    assert msg["action"]["outputs"] == [HEADSET, SPEAKERS]
    await pc.send_json({"type": "result", "id": msg["id"], "ok": True})

    # closed program, unplugged headset
    await pc.send_json({"type": "pcstate", "state": {**STATE, "apps": [], "output": {"devices": [SPEAKERS], "current": SPEAKERS["id"]}}})
    assert await wait_for(lambda: "pc:app:spotify" not in st and st["pc:output"]["text"] == "Lautsprecher")
    assert f"pc:output:{HEADSET['id']}" not in st
    await pc.close()
    assert await wait_for(lambda: not any(k.startswith("pc:") for k in st))
    assert rd.runtime()["pc"]["outputs"] == []
    await deck.close()
    await old.close()
