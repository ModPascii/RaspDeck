"""Version 0.2 features: PC state + auto profile, sliders, toggle buttons, PIN, weather, calendar."""
import asyncio
import datetime as dt
from zoneinfo import ZoneInfo

import pytest
from aiohttp import web

from raspdeck import ical, weather
from raspdeck.app import RaspDeck, create_app
from raspdeck.controls import status_key
from raspdeck.hue import HueClient

from .mocks import HA_TOKEN, FakeHomeAssistant, FakeHueBridge
from .test_server import pair, wait_for

BERLIN = ZoneInfo("Europe/Berlin")


@pytest.fixture
def rd(tmp_path):
    return RaspDeck(data_dir=tmp_path, trust_local=False, enable_network=False)


@pytest.fixture
async def client(aiohttp_client, rd):
    return await aiohttp_client(create_app(rd))


def add_buttons(rd, *buttons, profile=None):
    prof = rd.store.profile(profile)
    page = prof["pages"][0]
    page["buttons"] = list(buttons)
    rd.store.patch({"profiles": rd.store.data["profiles"]})
    return prof


def btn(bid, x, **extra):
    return {"id": bid, "x": x, "y": 2, "w": 1, "h": 1, "label": bid, **extra}


async def next_msg(ws, mtype, timeout=3.0):
    async def loop():
        while True:
            msg = await ws.receive_json()
            if msg.get("type") == mtype:
                return msg
    return await asyncio.wait_for(loop(), timeout)


# ------------------------------------------------------------- state keys
def test_status_key_mirrors_the_deck():
    assert status_key({"action": {"type": "pc", "op": "media", "media": "playpause"}}) == "pc:media"
    assert status_key({"action": {"type": "pc", "op": "media", "media": "next"}}) is None
    assert status_key({"action": {"type": "pc", "op": "mute", "target": "mic"}}) == "pc:mic"
    assert status_key({"action": {"type": "pc", "op": "volume", "mode": "up"}}) == "pc:volume"
    assert status_key({"action": {"type": "deck", "op": "brightness_up"}}) == "deck:brightness"
    assert status_key({"widget": {"type": "slider", "source": "ha", "entity": "cover.x"}}) == "ha:cover.x"
    assert status_key({"widget": {"type": "weather"}}) == "weather"
    assert status_key({"id": "b1", "mode": "toggle", "action": {"type": "http"}}) == "toggle:b1"
    assert status_key({"id": "b1", "mode": "toggle", "status": {"source": "pc", "key": "mic"}}) == "pc:mic"
    assert status_key({"id": "b1", "mode": "toggle", "status": {"source": "none"}}) is None


# --------------------------------------------------------------------- PIN
async def test_pin_protects_deck_presses(client, rd):
    token = await pair(client, rd)
    auth = {"Authorization": f"Bearer {token}"}
    set_30 = {"type": "multi", "steps": [{"action": {"type": "deck", "op": "brightness_set", "value": 30}}]}
    add_buttons(rd, btn("safe", 0, action=set_30, confirm="pin"))
    res = await client.put("/api/deck/pin", headers=auth, json={"pin": "12a"})
    assert res.status == 400
    res = await client.put("/api/deck/pin", headers=auth, json={"pin": "4711"})
    assert (await res.json())["hasPin"] is True
    pub = (await (await client.get("/api/config", headers=auth)).json())["config"]
    assert pub["deck"]["hasPin"] is True and "pin" not in pub["deck"]
    # an editor patch of the deck section must not drop the PIN
    await client.patch("/api/config", headers=auth, json={"deck": {**pub["deck"], "name": "Neu"}})
    assert rd.pin.configured

    ws = await client.ws_connect(f"/ws?role=deck&token={token}")
    await ws.receive_json()
    await ws.send_json({"type": "press", "button": "safe", "pin": "0000"})
    fb = await next_msg(ws, "feedback")
    assert fb["ok"] is False and fb["pin"] is True and "Falsche PIN" in fb["error"]
    assert rd.store.data["deck"]["brightness"] != 30
    await ws.send_json({"type": "press", "button": "safe", "pin": "4711"})
    fb = await next_msg(ws, "feedback")
    assert fb["ok"] is True and rd.store.data["deck"]["brightness"] == 30
    for _ in range(5):
        await ws.send_json({"type": "press", "button": "safe", "pin": "1"})
        fb = await next_msg(ws, "feedback")
    assert "gesperrt" in fb["error"]
    await ws.send_json({"type": "press", "button": "safe", "pin": "4711"})
    assert "warten" in (await next_msg(ws, "feedback"))["error"]
    await ws.close()
    # removing the PIN
    res = await client.put("/api/deck/pin", headers=auth, json={"pin": ""})
    assert (await res.json())["hasPin"] is False


# ----------------------------------------------------------------- toggles
async def test_toggle_button_without_live_state(client, rd):
    token = await pair(client, rd)
    on_action = {"type": "multi", "steps": [{"action": {"type": "deck", "op": "brightness_set", "value": 30}}]}
    off_action = {"type": "multi", "steps": [{"action": {"type": "deck", "op": "brightness_set", "value": 70}}]}
    add_buttons(rd, btn("t", 0, mode="toggle", action=on_action, action2=off_action))
    ws = await client.ws_connect(f"/ws?role=deck&token={token}")
    await ws.receive_json()
    await ws.send_json({"type": "press", "button": "t"})
    await next_msg(ws, "feedback")
    assert rd.store.data["deck"]["brightness"] == 30
    assert rd.hub.states["toggle:t"]["on"] is True
    await ws.send_json({"type": "press", "button": "t"})
    await next_msg(ws, "feedback")
    assert rd.store.data["deck"]["brightness"] == 70
    assert "toggle:t" not in rd.hub.states
    await ws.send_json({"type": "press", "button": "t"})
    await next_msg(ws, "feedback")
    await ws.close()
    # remembered across restarts
    rd2 = RaspDeck(data_dir=rd.data_dir, trust_local=False, enable_network=False)
    assert rd2.toggles.get("t") is True
    # deleting the button forgets its state
    add_buttons(rd)
    assert rd.toggles.get("t") is False


async def test_toggle_follows_home_assistant(aiohttp_server, rd):
    ha = FakeHomeAssistant()
    server = await aiohttp_server(ha.app())
    rd.store.data["integrations"]["homeassistant"].update(url=f"http://127.0.0.1:{server.port}", token=HA_TOKEN)
    add_buttons(rd, btn("k", 0, mode="toggle",
                        action={"type": "ha", "op": "turn_on", "entity": "switch.kaffeemaschine"},
                        action2={"type": "ha", "op": "turn_off", "entity": "switch.kaffeemaschine"}))
    try:
        rd.ha.start()
        assert await wait_for(lambda: rd.ha.status == "connected")
        await rd.press("k", None, False, None)
        assert ha.calls[-1]["service"] == "turn_on"
        assert await wait_for(lambda: rd.hub.states["ha:switch.kaffeemaschine"]["on"] is True)
        await rd.press("k", None, False, None)
        assert ha.calls[-1]["service"] == "turn_off"
    finally:
        rd.ha.stop()
        await rd.session().close()


# ----------------------------------------------------------------- sliders
async def test_sliders_home_assistant(aiohttp_server, rd):
    ha = FakeHomeAssistant()
    server = await aiohttp_server(ha.app())
    rd.store.data["integrations"]["homeassistant"].update(url=f"http://127.0.0.1:{server.port}", token=HA_TOKEN)
    add_buttons(rd,
                btn("s1", 0, widget={"type": "slider", "source": "ha", "entity": "light.flur"}),
                btn("s2", 1, widget={"type": "slider", "source": "ha", "entity": "cover.rollladen"}),
                btn("s3", 2, widget={"type": "slider", "source": "ha", "entity": "input_number.heizung_soll"}),
                btn("s4", 3, widget={"type": "slider", "source": "ha", "entity": "media_player.wohnzimmer"}))
    try:
        rd.ha.start()
        assert await wait_for(lambda: rd.ha.status == "connected")
        assert rd.hub.states["ha:light.flur"]["value"] == 0
        assert rd.hub.states["ha:light.wohnzimmer"]["value"] == 71
        assert rd.hub.states["ha:media_player.wohnzimmer"]["value"] == 30
        assert rd.hub.states["ha:input_number.heizung_soll"]["max"] == 28
        for v in (10, 20, 40):  # a drag: only the last value has to arrive
            await rd.slide("s1", None, v)
        await rd.sliders.idle()
        assert ha.calls[-1]["data"] == {"brightness_pct": 40}
        assert await wait_for(lambda: rd.hub.states["ha:light.flur"]["value"] == 40)
        await rd.slide("s2", None, 35)
        await rd.slide("s3", None, 99.7)       # clamped to max 28
        await rd.slide("s4", None, 55)
        await rd.sliders.idle()
        services = {c["service"]: c["data"] for c in ha.calls}
        assert services["set_cover_position"] == {"position": 35}
        assert services["set_value"] == {"value": 28.0}
        assert services["volume_set"] == {"volume_level": 0.55}
        await rd.slide("s3", None, 21.37)      # snapped to step 0.5
        await rd.sliders.idle()
        assert ha.calls[-1]["data"] == {"value": 21.5}
        await rd.slide("s1", None, 0)          # 0 = off
        await rd.sliders.idle()
        assert ha.calls[-1]["service"] == "turn_off"
    finally:
        rd.ha.stop()
        await rd.session().close()


async def test_slider_hue(aiohttp_server, rd, monkeypatch):
    monkeypatch.setattr(HueClient, "scheme", "http")
    bridge = FakeHueBridge()
    bridge.link_pressed = True
    server = await aiohttp_server(bridge.app())
    try:
        await rd.hue.pair(f"127.0.0.1:{server.port}")
        assert await wait_for(lambda: rd.hue.status == "connected")
        add_buttons(rd, btn("h", 0, widget={"type": "slider", "source": "hue",
                                            "target": {"type": "light", "id": "l1"}}))
        assert rd.hub.states["hue:light:l1"]["value"] == 80
        await rd.slide("h", None, 33)
        await rd.sliders.idle()
        assert await wait_for(lambda: rd.hub.states["hue:light:l1"]["value"] == 33)
        await rd.slide("h", None, 0)
        await rd.sliders.idle()
        assert await wait_for(lambda: rd.hub.states["hue:light:l1"]["on"] is False)
        assert rd.hub.states["hue:light:l1"]["value"] == 0
    finally:
        rd.hue.stop()
        await rd.session().close()


async def test_slider_deck_brightness(client, rd):
    token = await pair(client, rd)
    add_buttons(rd, btn("d", 0, widget={"type": "slider", "source": "deck"}))
    ws = await client.ws_connect(f"/ws?role=deck&token={token}")
    await ws.receive_json()
    await ws.send_json({"type": "slide", "button": "d", "value": 42})
    assert await wait_for(lambda: rd.store.data["deck"]["brightness"] == 42)
    assert rd.hub.states["deck:brightness"]["value"] == 42
    await ws.send_json({"type": "slide", "button": "d", "value": 1})  # minimum 5
    assert await wait_for(lambda: rd.store.data["deck"]["brightness"] == 5)
    await ws.close()


# ------------------------------------------------------ PC state + profile
async def test_pc_state_volume_slider_and_auto_profile(client, rd):
    token = await pair(client, rd, "Gaming-PC")
    # second profile for OBS
    profiles = rd.store.data["profiles"]
    obs = {"id": "obs", "name": "Streaming", "apps": ["OBS64.exe"], "pages": [{"id": "o1", "name": "OBS", "buttons": []}]}
    rd.store.patch({"profiles": profiles + [obs]})
    add_buttons(rd, btn("vol", 0, widget={"type": "slider", "source": "pc"}))
    home = rd.store.data["deck"]["activeProfile"]

    deck = await client.ws_connect(f"/ws?role=deck&token={token}")
    await deck.receive_json()
    await deck.send_json({"type": "view", "profile": home, "page": rd.store.profile(home)["pages"][1]["id"]})
    agent = await client.ws_connect(f"/ws?role=agent&token={token}")
    await agent.receive_json()
    await agent.send_json({"type": "hello", "name": "Gaming-PC", "platform": "win32", "features": ["pcstate", "focus"]})
    await agent.send_json({"type": "pcstate", "cover": "data:image/jpeg;base64,AAAA", "state": {
        "audio": {"volume": 35, "muted": False}, "mic": {"volume": 80, "muted": True},
        "media": {"title": "Song", "artist": "Band", "app": "Spotify", "playing": True},
        "load": {"cpu": 12, "ram": 48, "gpu": 3, "ramUsedGb": 7.7, "ramTotalGb": 16}}})
    assert await wait_for(lambda: "pc:media" in rd.hub.states)
    st = rd.hub.states
    assert st["pc:volume"] == {"on": False, "value": 35, "bar": 35, "muted": False, "text": "35 %"}
    assert st["pc:mic"]["on"] is True and st["pc:mic"]["text"] == "Mikro aus"
    assert st["pc:media"]["cover"].startswith("data:image/jpeg") and st["pc:media"]["on"] is True
    assert st["pc:load"]["gpu"] == 3 and st["pc:load"]["text"] == "CPU 12 %"
    # nothing playing any more → widget shows "Nichts läuft", cover kept for the next track
    await agent.send_json({"type": "pcstate", "state": {"audio": {"volume": 35, "muted": True}, "media": None}})
    assert await wait_for(lambda: rd.hub.states["pc:media"].get("idle") is True)
    assert rd.hub.states["pc:mute"]["on"] is True and rd.hub.states["pc:volume"]["text"] == "Stumm"

    # volume slider → PC action
    await deck.send_json({"type": "slide", "button": "vol", "value": 64})
    msg = await next_msg(agent, "pc")
    assert msg["action"] == {"type": "pc", "op": "volume", "mode": "set", "value": 64, "target": "speaker", "device": "any"}
    await agent.send_json({"type": "result", "id": msg["id"], "ok": True})

    # foreground program → profile and back to the page the deck showed before
    await agent.send_json({"type": "focus", "exe": "obs64", "title": "OBS 31", "desc": "OBS Studio"})
    nav = await next_msg(deck, "nav")
    assert nav == {"type": "nav", "profile": "obs", "auto": True}
    await deck.send_json({"type": "view", "profile": "obs", "page": "o1"})
    await agent.send_json({"type": "focus", "exe": "chrome", "desc": "Google Chrome"})
    nav = await next_msg(deck, "nav")
    assert nav["profile"] == home and nav["page"] == rd.store.profile(home)["pages"][1]["id"]
    assert [a["id"] for a in rd.runtime()["pc"]["recentApps"]][:2] == ["chrome", "obs64"]
    await deck.send_json({"type": "view", "profile": home, "page": nav["page"]})

    # the user leaves the auto profile by hand → no way back is forced
    await agent.send_json({"type": "focus", "exe": "obs64"})
    assert (await next_msg(deck, "nav"))["profile"] == "obs"
    await deck.send_json({"type": "view", "profile": "obs", "page": "o1"})
    await deck.send_json({"type": "view", "profile": home, "page": None})
    await asyncio.sleep(0.05)
    assert rd.pc.auto is None

    await agent.close()
    assert await wait_for(lambda: not any(k.startswith("pc:") for k in rd.hub.states))
    await deck.close()


# ----------------------------------------------------------------- weather
FORECAST = {
    "current": {"temperature_2m": 7.6, "apparent_temperature": 4.1, "relative_humidity_2m": 81,
                "weather_code": 61, "is_day": 1, "wind_speed_10m": 14.2},
    "daily": {"time": ["2026-12-21", "2026-12-22"], "weather_code": [61, 3],
              "temperature_2m_max": [8.2, 6.0], "temperature_2m_min": [2.1, -1.4],
              "precipitation_probability_max": [80, 10]},
}


async def test_weather(aiohttp_server, client, rd, monkeypatch):
    app = web.Application()
    seen = {}

    async def forecast(request):
        seen.update(request.query)
        return web.json_response(FORECAST)

    async def geocode(request):
        return web.json_response({"results": [{"name": "Zürich", "admin1": "Zürich", "country": "Schweiz",
                                               "latitude": 47.36667, "longitude": 8.55}]})
    app.router.add_get("/forecast", forecast)
    app.router.add_get("/search", geocode)
    server = await aiohttp_server(app)
    monkeypatch.setattr(weather, "FORECAST_URL", f"http://127.0.0.1:{server.port}/forecast")
    monkeypatch.setattr(weather, "GEOCODE_URL", f"http://127.0.0.1:{server.port}/search")
    token = await pair(client, rd)
    auth = {"Authorization": f"Bearer {token}"}
    res = await client.get("/api/weather/search?q=Zürich", headers=auth)
    place = (await res.json())["results"][0]
    assert place["lat"] == 47.36667 and place["country"] == "Schweiz"
    await client.patch("/api/config", headers=auth, json={"deck": {"weather": place}})
    assert rd.store.data["deck"]["weather"]["lat"] == 47.3667
    body = await (await client.post("/api/weather/refresh", headers=auth)).json()
    assert body["ok"] is True
    w = rd.hub.states["weather"]
    assert seen["latitude"] == "47.3667" and w["place"] == "Zürich"
    assert w["temp"] == 8 and w["desc"] == "Leichter Regen" and w["icon"] == "weather-partly-rainy"
    assert w["days"][1] == {"date": "2026-12-22", "icon": "weather-cloudy", "desc": "Bedeckt", "max": 6,
                            "min": -1, "rain": 10}
    assert weather.describe(0, False)[1] == "weather-night"


# ---------------------------------------------------------------- calendar
ICS = """BEGIN:VCALENDAR\r
VERSION:2.0\r
BEGIN:VTIMEZONE\r
TZID:Europe/Berlin\r
END:VTIMEZONE\r
BEGIN:VEVENT\r
UID:weekly@x\r
SUMMARY:Training\\, Halle 2\r
DTSTART;TZID=Europe/Berlin:20261201T190000\r
DTEND;TZID=Europe/Berlin:20261201T203000\r
RRULE:FREQ=WEEKLY;BYDAY=TU,TH\r
EXDATE;TZID=Europe/Berlin:20261224T190000\r
BEGIN:VALARM\r
SUMMARY:not the title\r
END:VALARM\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:weekly@x\r
RECURRENCE-ID;TZID=Europe/Berlin:20261229T190000\r
SUMMARY:Training (verschoben)\r
DTSTART;TZID=Europe/Berlin:20261230T180000\r
DTEND;TZID=Europe/Berlin:20261230T193000\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:holiday@x\r
SUMMARY:Weihnachten\r
DTSTART;VALUE=DATE:20261225\r
DTEND;VALUE=DATE:20261227\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:utc@x\r
SUMMARY:Call mit\r
 \u0020Team\r
DTSTART:20261222T080000Z\r
DURATION:PT30M\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:monthly@x\r
SUMMARY:Stammtisch\r
DTSTART;TZID=W. Europe Standard Time:20250114T200000\r
RRULE:FREQ=MONTHLY;BYDAY=2TU\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:daily@x\r
SUMMARY:Tabletten\r
DTSTART;TZID=Europe/Berlin:20100101T080000\r
RRULE:FREQ=DAILY\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:count@x\r
SUMMARY:Kurs\r
DTSTART;TZID=Europe/Berlin:20261215T100000\r
RRULE:FREQ=WEEKLY;COUNT=2\r
END:VEVENT\r
BEGIN:VEVENT\r
UID:gone@x\r
SUMMARY:Abgesagt\r
STATUS:CANCELLED\r
DTSTART;TZID=Europe/Berlin:20261223T100000\r
END:VEVENT\r
END:VCALENDAR\r
"""


def _titles_on(events, day):
    out = []
    for e in events:
        if e["allDay"]:
            if e["date"] == day:
                out.append(e["title"])
        elif dt.datetime.fromtimestamp(e["start"] / 1000, BERLIN).date().isoformat() == day:
            out.append(e["title"])
    return out


def test_ical_expansion():
    now = dt.datetime(2026, 12, 21, 9, 0, tzinfo=BERLIN)
    events = ical.upcoming(ical.parse_ics(ICS, BERLIN), now, BERLIN, days=30)
    assert _titles_on(events, "2026-12-22") == ["Tabletten", "Call mit Team", "Kurs", "Training, Halle 2"]
    assert "Training, Halle 2" not in _titles_on(events, "2026-12-24")       # EXDATE
    assert "Training, Halle 2" not in _titles_on(events, "2026-12-29")       # moved …
    assert "Training (verschoben)" in _titles_on(events, "2026-12-30")       # … here
    assert "Weihnachten" in _titles_on(events, "2026-12-25") and "Weihnachten" not in _titles_on(events, "2026-12-27")
    assert "Stammtisch" in _titles_on(events, "2027-01-12")                  # 2nd Tuesday
    assert "Kurs" not in _titles_on(events, "2026-12-29")                    # COUNT=2: 15th + 22nd
    assert "Kurs" in _titles_on(events, "2026-12-22")
    assert not any(e["title"] == "Abgesagt" for e in events)
    call = next(e for e in events if e["title"] == "Call mit Team")
    assert dt.datetime.fromtimestamp(call["start"] / 1000, BERLIN).hour == 9   # 08:00 UTC = 09:00 Berlin
    assert call["end"] - call["start"] == 30 * 60 * 1000
    training = next(e for e in events if e["title"] == "Training, Halle 2")
    assert dt.datetime.fromtimestamp(training["start"] / 1000, BERLIN).hour == 19
    assert events == sorted(events, key=lambda e: (e["start"], not e["allDay"], e["title"]))


def test_ical_until_and_running_event():
    ics = ("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:a\nSUMMARY:Urlaub\nDTSTART;VALUE=DATE:20261219\n"
           "DTEND;VALUE=DATE:20261228\nEND:VEVENT\nBEGIN:VEVENT\nUID:b\nSUMMARY:Daily\n"
           "DTSTART:20261218T120000Z\nDTEND:20261218T130000Z\nRRULE:FREQ=DAILY;UNTIL=20261222T120000Z\n"
           "END:VEVENT\nEND:VCALENDAR\n")
    now = dt.datetime(2026, 12, 21, 14, 0, tzinfo=BERLIN)
    events = ical.upcoming(ical.parse_ics(ics, BERLIN), now, BERLIN)
    titles = [e["title"] for e in events]
    assert titles.count("Urlaub") == 1          # running all-day event is still shown
    assert titles.count("Daily") == 1           # today's is over, 22nd is the last one


async def test_calendar_api(aiohttp_server, client, rd):
    app = web.Application()

    async def feed(request):
        return web.Response(text=ICS, content_type="text/calendar")
    app.router.add_get("/private/basic.ics", feed)
    async def not_ics(request):
        return web.Response(text="<html>")
    app.router.add_get("/not-ics", not_ics)
    server = await aiohttp_server(app)
    base = f"http://127.0.0.1:{server.port}"
    token = await pair(client, rd)
    auth = {"Authorization": f"Bearer {token}"}
    bad = await (await client.post("/api/calendar/test", headers=auth, json={"url": f"{base}/not-ics"})).json()
    assert bad["ok"] is False and "iCal" in bad["error"]
    good = await (await client.post("/api/calendar/test", headers=auth, json={"url": f"{base}/private/basic.ics"})).json()
    assert good["ok"] is True and good["events"] == 8
    await client.put("/api/calendar", headers=auth, json={"feeds": [
        {"id": "fam", "name": "Familie", "color": "#ff3d7f", "url": f"{base}/private/basic.ics"}]})
    pub = (await (await client.get("/api/config", headers=auth)).json())["config"]
    assert pub["integrations"]["calendar"]["feeds"] == [{"id": "fam", "name": "Familie", "color": "#ff3d7f", "hasUrl": True}]
    # renaming without sending the URL again keeps it
    await client.put("/api/calendar", headers=auth, json={"feeds": [{"id": "fam", "name": "Familie 2"}]})
    assert rd.store.data["integrations"]["calendar"]["feeds"][0]["url"].endswith("/private/basic.ics")
    body = await (await client.post("/api/calendar/refresh", headers=auth)).json()
    assert body["status"]["fam"]["ok"] is True
    cal = rd.hub.states["calendar"]
    assert cal["events"] and cal["events"][0]["calendar"] == "Familie 2"
    rd.calendars.stop()
