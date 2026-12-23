"""tools/auto_layout.py builds valid, overlap-free layouts for any combination of integrations."""
import importlib.util
import json
import pathlib

import pytest

from raspdeck.defaults import default_config
from raspdeck.store import normalize_profiles

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("auto_layout", ROOT / "tools" / "auto_layout.py")
auto_layout = importlib.util.module_from_spec(spec)
spec.loader.exec_module(auto_layout)
ICONS = json.loads((ROOT / "web" / "shared" / "icons" / "mdi.json").read_text())

HUE = {
    "groups": [{"id": "g0", "name": "Alle Lampen", "kind": "home", "groupId": None}]
    + [{"id": f"g{i}", "name": n, "kind": "room", "groupId": f"r{i}"}
       for i, n in enumerate(["Wohnzimmer", "Küche", "Schlafzimmer", "Bad", "Büro", "Flur", "Kinderzimmer"], 1)],
    "lights": [{"id": f"l{i}", "name": f"Lampe {i}", "color": True, "dimmable": True} for i in range(12)],
    "scenes": [{"id": f"s{i}", "name": n, "group": "Wohnzimmer"}
               for i, n in enumerate(["Entspannen", "Lesen", "Hell", "Nachtlicht", "Konzentrieren", "Party"] * 2)],
}
HA = ([{"id": f"switch.dose_{i}", "name": f"Steckdose {i}", "domain": "switch", "state": "Aus", "icon": None}
       for i in range(25)]
      + [{"id": "sensor.temp", "name": "Temperatur", "domain": "sensor", "state": "21,4 °C", "icon": None},
         {"id": "sensor.handy_battery", "name": "Handy Batterie", "domain": "sensor", "state": "80 %", "icon": None},
         {"id": "light.flur", "name": "Flur", "domain": "light", "state": "Aus", "icon": "mdi:ceiling-light"},
         {"id": "scene.kino", "name": "Kino", "domain": "scene", "state": "scening", "icon": None},
         {"id": "update.core", "name": "Core Update", "domain": "update", "state": "Aus", "icon": None}])


@pytest.mark.parametrize("hue,ha", [({}, []), (HUE, []), ({}, HA), (HUE, HA)])
def test_layout_is_valid(hue, ha):
    result = auto_layout.build(default_config(), hue, ha)
    profile = result["profile"]
    names = [p["name"] for p in profile["pages"]]
    assert names[0] == "Start" and "PC" in names and "Medien" in names
    assert ("Licht" in names) == bool(hue)
    assert ("Smart Home" in names) == bool(ha)

    ids = [b["id"] for p in profile["pages"] for b in p["buttons"]]
    assert len(ids) == len(set(ids))
    for page in profile["pages"]:
        for b in page["buttons"]:
            assert 0 <= b["x"] and b["x"] + b["w"] <= 5 and 0 <= b["y"] and b["y"] + b["h"] <= 3
            if b["icon"] and b["icon"]["type"] == "mdi":
                assert b["icon"]["value"] in ICONS, b["icon"]["value"]

    # the server keeps every button (it drops overlapping or out-of-grid ones)
    normalized = normalize_profiles([profile])[0]
    assert sum(len(p["buttons"]) for p in normalized["pages"]) == len(ids)


def test_ha_filtering():
    sensors, actors = auto_layout.pick_ha(HA, skip_lights=True)
    assert [s["id"] for s in sensors] == ["sensor.temp"]          # battery sensor skipped
    assert "light.flur" not in [a["id"] for a in actors]          # Hue handles lights
    assert "update.core" not in [a["id"] for a in actors]
    _, actors = auto_layout.pick_ha(HA, skip_lights=False)
    assert actors[0]["id"] == "light.flur"


def test_one_way_hue_buttons_do_not_light_up():
    profile = auto_layout.build(default_config(), HUE, [])["profile"]
    buttons = {b["label"]: b for p in profile["pages"] for b in p["buttons"]}
    assert buttons["Alles aus"]["status"] == {"source": "none"}
    assert "status" not in buttons["Wohnzimmer"]


def test_new_widgets():
    config = default_config()
    config["deck"]["weather"] = {"name": "Zürich", "lat": 47.37, "lon": 8.54}
    profile = auto_layout.build(config, HUE, [])["profile"]
    pages = {p["name"]: p for p in profile["pages"]}
    widgets = {(b.get("widget") or {}).get("type") for p in profile["pages"] for b in p["buttons"]}
    assert {"media", "slider", "pcload", "weather", "timer"} <= widgets
    medien = {b["label"]: b for b in pages["Medien"]["buttons"]}
    mic = medien["Mikro an"]
    assert mic["mode"] == "toggle" and mic["label2"] == "Mikro aus"
    assert mic["action"] == {"type": "pc", "op": "mute", "target": "mic", "mode": "toggle"}
    vol = next(b for b in pages["Medien"]["buttons"] if (b.get("widget") or {}).get("source") == "pc")
    assert (vol["x"], vol["h"]) == (4, 3)
    hue_slider = next(b for b in pages["Licht"]["buttons"] if (b.get("widget") or {}).get("type") == "slider")
    assert hue_slider["widget"]["target"]["id"] == "g0"


def test_layout_in_english():
    config = default_config()
    config["deck"]["language"] = "en"
    try:
        result = auto_layout.build(config, HUE, HA)
    finally:
        auto_layout.lang = "de"
    assert result["profile"]["name"] == "Everyday"
    assert [p["name"] for p in result["profile"]["pages"]][:2] == ["Home", "Lights"]
    labels = {b["label"] for p in result["profile"]["pages"] for b in p["buttons"]}
    assert {"Good night", "Volume", "Lock PC", "Mic on"} <= labels
    assert not labels & set(auto_layout.EN)
    assert result["summary"][0].endswith("buttons")
