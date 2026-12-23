#!/usr/bin/env python3
"""Fills a (development) RaspDeck with a demo layout – used for screenshots.

    python tools/seed_demo.py http://localhost:8080
Run it on the Pi itself (localhost is trusted) or pass --token.
"""
import argparse
import json
import pathlib
import sys
import urllib.request


def b(id_, x, y, label, icon, action, w=1, h=1, **kw):
    d = {"id": id_, "x": x, "y": y, "w": w, "h": h, "label": label, "icon": icon, "style": {}, "action": action}
    d.update(kw)
    return d


def mdi(v):
    return {"type": "mdi", "value": v}


HOME = [
    b("h1", 0, 0, "", None, {"type": "none"}, w=2, widget={"type": "clock"}),
    b("h2", 2, 0, "Wohnzimmer", mdi("sofa-outline"),
      {"type": "hue", "op": "toggle", "target": {"type": "grouped_light", "id": "g1", "name": "Wohnzimmer"}},
      style={"showState": True}),
    b("h3", 3, 0, "Küche", mdi("countertop-outline"),
      {"type": "hue", "op": "toggle", "target": {"type": "grouped_light", "id": "g2", "name": "Küche"}},
      style={"showState": True}),
    b("h4", 4, 0, "Entspannen", {"type": "emoji", "value": "🌅"}, {"type": "hue", "op": "scene", "scene": "s1"}),
    b("h5", 0, 1, "Temperatur", mdi("thermometer"), {"type": "none"},
      widget={"type": "sensor", "entity": "sensor.temperatur_wohnzimmer"}),
    b("h6", 1, 1, "Kaffee", {"type": "emoji", "value": "☕"},
      {"type": "ha", "op": "toggle", "entity": "switch.kaffeemaschine"}),
    b("h7", 2, 1, "Haustür", mdi("lock-outline"), {"type": "ha", "op": "toggle", "entity": "lock.haustuer"},
      style={"showState": True}),
    b("h8", 3, 1, "Filmabend", mdi("movie-open-outline"),
      {"type": "ha", "op": "service", "service": "scene.turn_on", "entity": "scene.filmabend"}),
    b("h9", 4, 1, "Musik", mdi("play-pause"), {"type": "ha", "op": "toggle", "entity": "media_player.wohnzimmer"}),
    b("h10", 0, 2, "PC", mdi("monitor"), {"type": "page", "page": "pc"}),
    b("h11", 1, 2, "Gute Nacht", mdi("weather-night"),
      {"type": "multi", "steps": [
          {"delay": 0, "action": {"type": "hue", "op": "off", "target": {"type": "grouped_light", "id": "g0"}}},
          {"delay": 300, "action": {"type": "ha", "op": "service", "service": "script.turn_on", "entity": "script.gute_nacht"}},
          {"delay": 500, "action": {"type": "deck", "op": "sleep"}}]}),
    b("h12", 2, 2, "Luftfeuchte", mdi("water-percent"), {"type": "none"},
      widget={"type": "sensor", "entity": "sensor.luftfeuchte"}),
    b("h13", 3, 2, "Heller", mdi("brightness-7"), {"type": "deck", "op": "brightness_up"}),
    b("h14", 4, 2, "Info", mdi("information-outline"), {"type": "deck", "op": "info"}),
]
PC = [
    b("p1", 0, 0, "Zurück", mdi("arrow-left"), {"type": "page", "page": "__back"}),
    b("p2", 1, 0, "Stumm", mdi("microphone-off"), {"type": "pc", "op": "hotkey", "keys": ["ctrl", "shift", "m"]}),
    b("p3", 2, 0, "Play/Pause", mdi("play-pause"), {"type": "pc", "op": "media", "media": "playpause"}),
    b("p4", 3, 0, "Leiser", mdi("volume-minus"), {"type": "pc", "op": "media", "media": "voldown"}),
    b("p5", 4, 0, "Lauter", mdi("volume-plus"), {"type": "pc", "op": "media", "media": "volup"}),
    b("p6", 0, 1, "Screenshot", mdi("monitor-screenshot"), {"type": "pc", "op": "hotkey", "keys": ["win", "shift", "s"]}),
    b("p7", 1, 1, "Rechner", mdi("calculator"), {"type": "pc", "op": "launch", "path": "calc.exe"}),
    b("p8", 2, 1, "GitHub", mdi("github"), {"type": "pc", "op": "url", "url": "https://github.com/ModPascii/RaspDeck"}),
    b("p9", 3, 1, "Sperren", mdi("lock"), {"type": "pc", "op": "hotkey", "keys": ["win", "l"]}),
    b("p10", 4, 1, "Kopieren", mdi("content-copy"), {"type": "pc", "op": "hotkey", "keys": ["ctrl", "c"]}),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("url", nargs="?", default="http://localhost:8080")
    ap.add_argument("--token")
    ap.add_argument("--theme", default="midnight")
    ap.add_argument("--lang", choices=["de", "en"], default="de")
    a = ap.parse_args()
    profiles = [{"id": "default", "name": "Zuhause", "theme": a.theme,
                 "grid": {"cols": 5, "rows": 3, "gap": 12, "padding": 14},
                 "pages": [{"id": "home", "name": "Smart Home", "buttons": HOME},
                           {"id": "pc", "name": "PC & Medien", "buttons": PC}]}]
    config = {"profiles": profiles, "deck": {"name": "Wohnzimmer-Deck", "activeProfile": "default", "language": a.lang}}
    if a.lang == "en":
        sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "server" / "tests"))
        from mocks import english
        config = english(config)
    body = json.dumps(config).encode()
    req = urllib.request.Request(a.url.rstrip("/") + "/api/config", data=body, method="PATCH",
                                 headers={"Content-Type": "application/json",
                                          **({"Authorization": f"Bearer {a.token}"} if a.token else {})})
    print(urllib.request.urlopen(req).read().decode())


if __name__ == "__main__":
    main()
