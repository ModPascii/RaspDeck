"""Night brightness and actions at fixed times."""
import asyncio
import datetime as dt
from zoneinfo import ZoneInfo

import pytest

from raspdeck import system
from raspdeck.app import RaspDeck, create_app
from raspdeck.schedule import is_night

from .test_server import pair, wait_for

BERLIN = ZoneInfo("Europe/Berlin")


@pytest.fixture
def light(monkeypatch):
    values = []
    monkeypatch.setattr(system, "set_backlight", lambda v: values.append(v) or True)
    return values


@pytest.fixture
def rd(tmp_path, light):
    rd = RaspDeck(data_dir=tmp_path, trust_local=False, enable_network=False)
    rd.schedule.tz = BERLIN
    return rd


@pytest.fixture
async def client(aiohttp_client, rd):
    return await aiohttp_client(create_app(rd))


def at(day, clock, fold=0):
    """Unix time of a local time in Berlin. 2026-12-23 is a Wednesday."""
    return dt.datetime.fromisoformat(f"{day}T{clock}").replace(tzinfo=BERLIN, fold=fold).timestamp()


def recorder(rd):
    ran = []

    async def run(entry):
        ran.append(entry["id"])
    rd.schedule.run = run
    return ran


def entry(sid, clock, **extra):
    return {"id": sid, "time": clock, "action": {"type": "deck", "op": "info"}, **extra}


async def ticks(rd, *times):
    for ts in times:
        rd.schedule.tick(ts)
    await asyncio.sleep(0)
    await asyncio.sleep(0)


def test_is_night():
    over = {"enabled": True, "start": "22:00", "end": "07:00"}
    assert [is_night(over, dt.time(h, m)) for h, m in ((21, 59), (22, 0), (0, 0), (6, 59), (7, 0))] \
        == [False, True, True, True, False]
    day = {"enabled": True, "start": "01:00", "end": "05:00"}
    assert not is_night(day, dt.time(0, 59)) and is_night(day, dt.time(1)) and not is_night(day, dt.time(5))
    assert not is_night({**over, "end": "22:00"}, dt.time(22))
    assert not is_night({**over, "enabled": False}, dt.time(23))


async def test_normalize(rd):
    rd.store.patch({"schedules": [entry("a", "7:05", days=[6, 1, 1, 9, "2", True]), entry("a", "25:00"), "x",
                                  {"action": "x"}],
                    "deck": {"night": {"enabled": True, "start": "abc", "brightness": 0}}})
    a, b, c = rd.store.data["schedules"]
    assert (a["time"], a["days"], a["enabled"]) == ("07:05", [1, 6], True)
    assert b["id"] != "a" and b["time"] == "22:00" and b["days"] == list(range(7))
    assert c["action"] == {"type": "none"}
    assert rd.store.data["deck"]["night"] == {"enabled": True, "start": "22:00", "end": "07:00", "brightness": 1}


def test_old_config_gets_defaults(tmp_path, rd):
    del rd.store.data["schedules"]
    del rd.store.data["deck"]["night"]
    rd.store.save_now()
    data = RaspDeck(data_dir=tmp_path, enable_network=False).store.data
    assert data["schedules"] == [] and data["deck"]["night"]["enabled"] is False


async def test_runs_once_on_selected_days(rd):
    ran = recorder(rd)
    rd.store.patch({"schedules": [entry("wed", "22:00", days=[2]), entry("thu", "22:00", days=[3]),
                                  entry("off", "22:00", enabled=False),
                                  entry("none", "22:00", action={"type": "none"})]})
    await ticks(rd, at("2026-12-23", "21:59:50"))
    assert ran == []
    await ticks(rd, at("2026-12-23", "22:00:00"), at("2026-12-23", "22:00:15"), at("2026-12-23", "22:01"))
    assert ran == ["wed"]
    await ticks(rd, at("2026-12-24", "21:59"), at("2026-12-24", "22:00"))
    assert ran == ["wed", "thu"]


async def test_midnight_and_short_delay(rd):
    ran = recorder(rd)
    rd.store.patch({"schedules": [entry("mid", "00:00", days=[3])]})
    await ticks(rd, at("2026-12-23", "23:58"), at("2026-12-24", "00:01:30"))
    assert ran == ["mid"]


async def test_clock_set_after_boot_does_not_make_up(rd):
    ran = recorder(rd)
    rd.store.patch({"schedules": [entry("a", "22:00"), entry("now", "08:30")]})
    await ticks(rd, at("2026-12-23", "21:30"), at("2026-12-24", "08:30:20"))
    assert ran == ["now"]
    await ticks(rd, at("2026-12-24", "08:20"), at("2026-12-24", "08:29"), at("2026-12-24", "08:30"))
    assert ran == ["now"]


async def test_daylight_saving(rd):
    ran = recorder(rd)
    rd.store.patch({"schedules": [entry("a", "02:30")]})
    # 29 March 2026: 02:00 → 03:00, so 02:30 does not exist
    await ticks(rd, at("2026-03-29", "01:59"), at("2026-03-29", "03:00"), at("2026-03-29", "03:01"))
    assert ran == ["a"]
    # 25 October 2026: 02:30 happens twice
    for fold in (0, 1):
        await ticks(rd, at("2026-10-25", "02:29", fold), at("2026-10-25", "02:30", fold))
    assert ran == ["a", "a"]


async def test_night_brightness(rd, light, monkeypatch):
    now = [at("2026-12-23", "21:59")]
    monkeypatch.setattr("raspdeck.schedule.time.time", lambda: now[0])

    def go(day, clock):
        now[0] = at(day, clock)
        rd.schedule.tick(now[0])

    rd.store.patch({"deck": {"brightness": 80, "night": {"enabled": True, "start": "22:00", "end": "07:00",
                                                         "brightness": 6}}})
    go("2026-12-23", "21:59")
    assert light == []
    go("2026-12-23", "22:00")
    assert light == [6] and rd.hub.states["deck:brightness"]["value"] == 6
    # changed by hand: only for this night, the daytime value stays
    await rd.runner.run({"type": "deck", "op": "brightness_up", "value": 20})
    assert light[-1] == 26 and rd.store.data["deck"]["brightness"] == 80
    # the screensaver is never brighter than the night
    await rd.set_brightness(6)
    await rd.screen("dim")
    assert light[-1] == 6
    # morning while the display sleeps: it stays dim and wakes up bright
    go("2026-12-24", "07:00")
    assert light[-1] == 10 and rd.schedule.brightness() == 80
    await rd.screen("on")
    assert light[-1] == 80
    go("2026-12-24", "22:00")
    assert light[-1] == 6
    await rd.screen("off")
    go("2026-12-25", "07:00")
    assert light[-1] == 0


async def test_api_and_errors(client, rd, light):
    token = await pair(client, rd)
    auth = {"Authorization": f"Bearer {token}"}
    now = dt.datetime.now(BERLIN)
    night = {"enabled": True, "start": (now - dt.timedelta(hours=1)).strftime("%H:%M"),
             "end": (now + dt.timedelta(hours=1)).strftime("%H:%M"), "brightness": 9}
    await client.patch("/api/config", headers=auth, json={"deck": {"night": night}})
    assert light[-1] == 9
    # unrelated changes leave the display alone
    count = len(light)
    await client.patch("/api/config", headers=auth, json={"deck": {"name": "Neu"}})
    assert len(light) == count
    pc = {"type": "pc", "op": "media"}
    await client.patch("/api/config", headers=auth, json={"schedules": [entry("p", "22:00", action=pc)]})
    rd.schedule.tick(at("2027-01-01", "21:59"))
    rd.schedule.tick(at("2027-01-01", "22:00"))
    assert await wait_for(lambda: "p" in rd.schedule.results)
    body = await (await client.get("/api/config", headers=auth)).json()
    assert body["config"]["schedules"][0]["id"] == "p"
    result = body["runtime"]["schedule"]["results"]["p"]
    assert result["ok"] is False and "Kein PC verbunden" in result["error"]
