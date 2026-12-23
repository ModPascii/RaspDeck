#!/usr/bin/env python3
"""Richtet dein RaspDeck automatisch mit einer sinnvollen Belegung ein.

Auf dem Pi ausführen (per SSH), am einfachsten so:

    curl -fsSL https://raw.githubusercontent.com/ModPascii/RaspDeck/main/tools/auto_layout.py | python3 -

Das Skript schaut nach, was verbunden ist (Philips Hue, Home Assistant), und legt
das Profil „Alltag“ mit diesen Seiten an:

    Start · Licht · Smart Home · PC · Medien

Ab Version 0.2 mit Wiedergabe-Anzeige, Lautstärke- und Helligkeitsreglern,
Mikro-Umschalter, PC-Auslastung, Timer und (falls ein Ort gewählt ist) Wetter.

In English: sets up your deck with a ready-made layout for the devices that are connected.
Texts and labels follow the language set on the deck.

Seiten ohne passende Geräte werden weggelassen. Deine bisherigen Profile bleiben
erhalten, vorher wird eine Sicherung gespeichert (~/raspdeck-backup-….json).

Optionen:
    --dry-run           nur anzeigen, nichts ändern
    --restore DATEI     eine Sicherung wiederherstellen
    --url URL           anderes Deck (Standard: http://localhost:<Port>)
    --token TOKEN       nötig, wenn das Skript nicht auf dem Pi selbst läuft
"""
from __future__ import annotations

import argparse
import datetime
import json
import os
import pathlib
import sys
import urllib.error
import urllib.request

PROFILE_ID = "alltag"
PROFILE_NAME = "Alltag"
COLS, ROWS = 5, 3

# Win+L cannot be injected with SendInput – Windows only locks via this API call.
LOCK_PC = "rundll32.exe user32.dll,LockWorkStation"

PALETTE = {"light": "#FFD166", "home": "#7BD389", "pc": "#6CB4FF", "media": "#FF7AA8", "deck": "#B9A7FF"}

ROOM_ICONS = [
    (("wohn", "living", "lounge"), "sofa-outline"),
    (("küche", "kueche", "kuche", "kitchen"), "countertop-outline"),
    (("schlaf", "bed", "gäste", "gaeste", "guest"), "bed-outline"),
    (("bad", "bath", "dusch", "wc", "toilet"), "shower"),
    (("büro", "buero", "office", "arbeit", "studio", "gaming"), "desk"),
    (("flur", "gang", "diele", "eingang", "hall", "treppe"), "door"),
    (("kind", "kids", "baby"), "teddy-bear"),
    (("ess", "dining"), "silverware-fork-knife"),
    (("garten", "terrasse", "balkon", "garden", "outdoor", "außen", "aussen"), "flower-outline"),
    (("keller", "basement"), "stairs-down"),
    (("garage", "carport"), "garage"),
]
SCENE_ICONS = [
    (("entspann", "relax"), "weather-sunset"),
    (("lesen", "read"), "book-open-variant"),
    (("konzentr", "concentr", "focus"), "head-lightbulb-outline"),
    (("energie", "energize"), "lightning-bolt"),
    (("nacht", "night"), "weather-night"),
    (("gedimmt", "dimm", "dimmed"), "brightness-5"),
    (("hell", "bright"), "white-balance-sunny"),
    (("koch", "cook"), "silverware-fork-knife"),
    (("film", "kino", "movie", "tv"), "movie-open-outline"),
    (("party",), "party-popper"),
]
HA_ICONS = {
    "light": "lightbulb-outline", "switch": "power-socket-eu", "cover": "window-shutter", "lock": "lock-outline",
    "fan": "fan", "input_boolean": "toggle-switch-outline", "media_player": "speaker", "scene": "palette-outline",
    "script": "script-text-play-outline",
}
HA_PRIORITY = ["light", "cover", "lock", "switch", "fan", "input_boolean", "media_player", "scene", "script"]
HA_SKIP = ("batter", "akku", "signal", "rssi", "linkquality", "firmware", "update", "identify", "_led", "led_",
           "child_lock", "kindersicherung", "restart", "neustart", "do_not_disturb", "power_on", "uptime",
           "voltage", "spannung", "auto_update")


# English texts, used when the deck is set to English. German is the source language.
EN = {
    "Lautstärke": "Volume",
    "Helligkeit": "Brightness",
    "Mikro aus": "Mic off",
    "Mikro an": "Mic on",
    "Stumm": "Muted",
    "Ton an": "Sound on",
    "Start": "Home",
    "Gute Nacht": "Good night",
    "Display aus": "Display off",
    "Alles aus": "All off",
    "Rechner": "Calculator",
    "PC sperren": "Lock PC",
    "Weiter": "Next",
    "Licht": "Lights",
    "Licht 2": "Lights 2",
    "Warmweiß": "Warm white",
    "Tageslicht": "Daylight",
    "Task-Manager": "Task Manager",
    "Einstellungen": "Settings",
    "Zwischenablage": "Clipboard",
    "Fenster links": "Window left",
    "Fenster rechts": "Window right",
    "Maximieren": "Maximize",
    "Medien": "Media",
    "Zurück": "Previous",
    "Alltag": "Everyday",
    "{name}: {n} Knöpfe": "{name}: {n} buttons",
    "[Uhr]": "[Clock]",
    "[Datum]": "[Date]",
    "[Wiedergabe]": "[Now playing]",
    "[Wetter]": "[Weather]",
    "[PC-Last]": "[PC load]",
    "[Regler]": "[Slider]",
    "verbunden": "connected",
    "nicht verbunden": "not connected",
    "RaspDeck „{name}“ – Hue: {hue}, Home Assistant: {ha}, PC-App: {pc}":
        "RaspDeck “{name}” – Hue: {hue}, Home Assistant: {ha}, PC app: {pc}",
    "Probelauf – nichts geändert.": "Dry run – nothing changed.",
    "✓ Profil „{name}“ eingerichtet und aktiviert ({pages}).": "✓ Profile “{name}” created and activated ({pages}).",
    "  Sicherung der alten Belegung: {file}": "  Backup of the old layout: {file}",
    "  Rückgängig: denselben Befehl mit „--restore {file}“ ausführen": "  Undo: run the same command with “--restore {file}”",
    "  oder im Editor oben links wieder dein altes Profil auswählen.":
        "  or choose your old profile again at the top left of the editor.",
    "✓ Sicherung {file} wiederhergestellt.": "✓ Backup {file} restored.",
    "Nicht gekoppelt – auf dem Pi selbst ausführen oder --token angeben.":
        "Not paired – run this on the Pi itself or pass --token.",
    "Fehler {code} bei {path}: {error}": "Error {code} at {path}: {error}",
    "RaspDeck ist unter {url} nicht erreichbar ({error}). Läuft der Dienst? → sudo systemctl status raspdeck":
        "RaspDeck is not reachable at {url} ({error}). Is the service running? → sudo systemctl status raspdeck",
}
lang = "de"


def tr(text, **values):
    text = EN[text] if lang == "en" else text
    return text.format(**values) if values else text


# ---------------------------------------------------------------- helpers
def mdi(name):
    return {"type": "mdi", "value": name}


def icon_for(name, table, default):
    low = name.lower()
    for words, icon in table:
        if any(w in low for w in words):
            return icon
    return default


def short(text, n=22):
    text = " ".join(str(text).split())
    return text if len(text) <= n else text[: n - 1].rstrip() + "…"


class Page:
    def __init__(self, pid, name):
        self.id, self.name = pid, name
        self.cells = [[None] * COLS for _ in range(ROWS)]
        self.buttons = []

    def free(self):
        return sum(1 for row in self.cells for c in row if c is None)

    def put(self, x, y, button, w=1, h=1):
        for dy in range(h):
            for dx in range(w):
                if self.cells[y + dy][x + dx] is not None:
                    raise ValueError(f"{self.name}: Feld {x + dx},{y + dy} ist belegt")
                self.cells[y + dy][x + dx] = button
        button.update(x=x, y=y, w=w, h=h)
        self.buttons.append(button)

    def add(self, button):
        for y in range(ROWS):
            for x in range(COLS):
                if self.cells[y][x] is None:
                    self.put(x, y, button)
                    return True
        return False

    def to_dict(self):
        return {"id": self.id, "name": self.name, "buttons": self.buttons}


class Builder:
    def __init__(self, colors=True):
        self.n = 0
        self.colors = colors

    def btn(self, label, icon, action, cat=None, **extra):
        self.n += 1
        if action.get("type") == "hue" and action.get("op") not in ("toggle", "scene"):
            extra.setdefault("status", {"source": "none"})  # e.g. "Alles aus" must not light up
        style = dict(extra.pop("style", {}))
        if self.colors and cat and isinstance(icon, dict) and icon.get("type") == "mdi":
            style.setdefault("iconColor", PALETTE[cat])
        b = {"id": f"al-{self.n}", "label": label, "icon": icon, "style": style, "action": action}
        b.update(extra)
        return b

    # -- building blocks ---------------------------------------------------
    def pc(self, label, icon, **action):
        return self.btn(label, mdi(icon), {"type": "pc", **action}, "pc")

    def media(self, label, icon, what, steps=None):
        a = {"type": "pc", "op": "media", "media": what}
        if steps:
            a["steps"] = steps
        return self.btn(label, mdi(icon), a, "media")

    def deck(self, label, icon, op):
        return self.btn(label, mdi(icon), {"type": "deck", "op": op}, "deck")

    def hue_group(self, g, icon=None):
        target = {"type": "grouped_light", "id": g["id"], "name": g["name"]}
        icon = icon or icon_for(g["name"], ROOM_ICONS, "lightbulb-group-outline" if g.get("kind") == "zone"
                                else "lightbulb-outline")
        return self.btn(short(g["name"], 18), mdi(icon), {"type": "hue", "op": "toggle", "target": target}, "light",
                        style={"showState": True},
                        longAction={"type": "hue", "op": "brightness", "value": 100, "target": target})

    def hue_light(self, light):
        target = {"type": "light", "id": light["id"], "name": light["name"]}
        return self.btn(short(light["name"], 18), mdi("lightbulb-outline"),
                        {"type": "hue", "op": "toggle", "target": target}, "light", style={"showState": True})

    def hue_scene(self, s, with_room=False):
        label = f"{s['group']} {s['name']}" if with_room and s.get("group") else s["name"]
        return self.btn(short(label, 30), mdi(icon_for(s["name"], SCENE_ICONS, "palette-outline")),
                        {"type": "hue", "op": "scene", "scene": s["id"]}, "light")

    def ha_entity(self, e):
        domain = e["domain"]
        icon = (e.get("icon") or "").removeprefix("mdi:") or HA_ICONS.get(domain, "home-automation")
        if domain in ("scene", "script"):
            action = {"type": "ha", "op": "service", "service": f"{domain}.turn_on", "entity": e["id"]}
            return self.btn(short(e["name"]), mdi(icon), action, "home")
        return self.btn(short(e["name"]), mdi(icon), {"type": "ha", "op": "toggle", "entity": e["id"]}, "home",
                        style={"showState": True})

    # -- 0.2 widgets ----------------------------------------------------------
    def widget(self, wtype, label="", action=None, **widget):
        return self.btn(label, None, action or {"type": "none"}, None, widget={"type": wtype, **widget})

    def volume_slider(self):
        # tap without dragging = mute on/off
        return self.btn(tr("Lautstärke"), None, {"type": "pc", "op": "mute", "target": "speaker", "mode": "toggle"}, None,
                        widget={"type": "slider", "source": "pc", "target": "speaker"},
                        style={"activeBg": PALETTE["media"]})

    def hue_slider(self, g):
        target = {"type": "grouped_light", "id": g["id"], "name": g["name"]}
        return self.btn(tr("Helligkeit"), mdi("brightness-6"), {"type": "hue", "op": "toggle", "target": target}, None,
                        widget={"type": "slider", "source": "hue", "target": target},
                        style={"activeBg": PALETTE["light"]})

    def mute_toggle(self, target):
        mic = target == "mic"
        return self.btn(tr("Mikro an") if mic else tr("Ton an"), mdi("microphone" if mic else "volume-high"),
                        {"type": "pc", "op": "mute", "target": target, "mode": "toggle"}, "media",
                        mode="toggle", label2=tr("Mikro aus") if mic else tr("Stumm"),
                        icon2=mdi("microphone-off" if mic else "volume-off"), style={"activeBg": "#E5484D"})

    def ha_sensor(self, e):
        return self.btn(short(e["name"]), mdi("thermometer" if "°" in e["state"] else "water-percent"),
                        {"type": "none"}, None, widget={"type": "sensor", "entity": e["id"]})


# ---------------------------------------------------------------- selection
def pick_ha(entities, skip_lights):
    sensors, actors = [], []
    for e in entities:
        low = (e["id"] + " " + e["name"]).lower()
        if e.get("state") in ("–", "?", "unavailable", "unknown") or any(w in low for w in HA_SKIP):
            continue
        if e["domain"] == "sensor":
            st = e.get("state", "")
            if st.endswith("°C") or st.endswith("°F") or (st.endswith("%") and any(
                    w in low for w in ("feucht", "humid"))):
                sensors.append(e)
        elif e["domain"] in HA_PRIORITY and not (skip_lights and e["domain"] == "light"):
            actors.append(e)
    sensors.sort(key=lambda e: (0 if "°" in e["state"] else 1, e["name"].lower()))
    actors.sort(key=lambda e: (HA_PRIORITY.index(e["domain"]), e["name"].lower()))
    return sensors, actors


def build(config: dict, hue: dict, ha_entities: list) -> dict:
    """Returns {"profile": …, "summary": [...]} for the given deck state."""
    global lang
    lang = config["deck"].get("language", "de")
    active = next((p for p in config.get("profiles", []) if p["id"] == config["deck"].get("activeProfile")),
                  (config.get("profiles") or [{}])[0])
    theme = active.get("theme") or "midnight"
    grid = {"cols": COLS, "rows": ROWS, "gap": (active.get("grid") or {}).get("gap", 12),
            "padding": (active.get("grid") or {}).get("padding", 14)}
    B = Builder(colors=theme not in ("paper",))

    groups = hue.get("groups") or []
    home = next((g for g in groups if g.get("kind") == "home"), None)
    rooms = [g for g in groups if g.get("kind") == "room"] + [g for g in groups if g.get("kind") == "zone"]
    lights = hue.get("lights") or []
    scenes = hue.get("scenes") or []
    has_hue = bool(groups or lights)
    sensors, actors = pick_ha(ha_entities, skip_lights=has_hue)
    ha_lights = [e for e in actors if e["domain"] in ("light", "switch")]
    pages = []

    # ------------------------------------------------------------ Start
    start = Page("al-start", tr("Start"))
    start.put(0, 0, B.btn("", None, {"type": "none"}, widget={"type": "clock"}), w=2)
    if config["deck"].get("weather"):
        start.put(2, 0, B.widget("weather"))
    elif sensors:
        start.put(2, 0, B.ha_sensor(sensors[0]))
    else:
        start.put(2, 0, B.widget("date"))
    night_steps = [{"delay": 0, "action": {"type": "pc", "op": "command", "command": LOCK_PC}}]
    if home:
        night_steps.append({"delay": 200, "action": {"type": "hue", "op": "off", "target": {
            "type": "grouped_light", "id": home["id"], "name": home["name"]}}})
    night_steps.append({"delay": 400, "action": {"type": "deck", "op": "sleep"}})
    start.put(3, 0, B.btn(tr("Gute Nacht"), mdi("weather-night"), {"type": "multi", "steps": night_steps}, "deck"))
    start.put(4, 0, B.deck(tr("Display aus"), "power-sleep", "sleep"))
    row1 = []
    if has_hue:
        row1 += [B.hue_group(g) for g in rooms[:4]]
        if not rooms:
            row1 += [B.hue_light(light) for light in lights[:4]]
        if home:
            row1.append(B.btn(tr("Alles aus"), mdi("lightbulb-multiple-off-outline"), {"type": "hue", "op": "off", "target": {
                "type": "grouped_light", "id": home["id"], "name": home["name"]}}, "light"))
        row1 += [B.hue_scene(s, with_room=len(rooms) > 1) for s in scenes[: max(0, 5 - len(row1))]]
    else:
        row1 += [B.ha_entity(e) for e in ha_lights[:5]]
    quick = [B.pc("Explorer", "folder-outline", op="command", command='start "" explorer'),
             B.pc("Screenshot", "monitor-screenshot", op="hotkey", keys=["win", "shift", "s"]),
             B.pc("Desktop", "monitor", op="hotkey", keys=["win", "d"]),
             B.pc(tr("Rechner"), "calculator", op="url", url="calculator:"),
             B.pc(tr("PC sperren"), "lock", op="command", command=LOCK_PC)]
    row1 += quick[: max(0, 5 - len(row1))]
    for i, b in enumerate(row1[:5]):
        start.put(i, 1, b)
    # now playing (tap = play/pause) · next track · volume slider
    start.put(0, 2, B.widget("media", action={"type": "pc", "op": "media", "media": "playpause"}), w=2)
    start.put(2, 2, B.media(tr("Weiter"), "skip-next", "next"))
    start.put(3, 2, B.volume_slider(), w=2)
    pages.append(start)

    # ------------------------------------------------------------ Licht
    if has_hue:
        light = Page("al-licht", tr("Licht"))
        all_target = home or (rooms[0] if rooms else None)
        if all_target:
            t = {"type": "grouped_light", "id": all_target["id"], "name": all_target["name"]}
            light.put(0, 0, B.hue_group(all_target, icon="home-lightbulb-outline"))
            light.put(1, 0, B.hue_slider(all_target), w=2)
            light.put(3, 0, B.btn(tr("Warmweiß"), mdi("white-balance-incandescent"),
                                  {"type": "hue", "op": "temperature", "value": 454, "target": t}, "light"))
            light.put(4, 0, B.btn(tr("Tageslicht"), mdi("white-balance-sunny"),
                                  {"type": "hue", "op": "temperature", "value": 200, "target": t}, "light"))
        items = [B.hue_group(g) for g in rooms] if rooms else [B.hue_light(x) for x in lights]
        items += [B.hue_scene(s, with_room=len(rooms) > 1) for s in scenes]
        overflow = [b for b in items if not light.add(b)]
        pages.append(light)
        if overflow:
            more = Page("al-licht-2", tr("Licht 2"))
            for b in overflow[: COLS * ROWS]:
                more.add(b)
            pages.append(more)

    # ------------------------------------------------------- Smart Home
    if sensors or actors:
        items = [B.ha_sensor(e) for e in sensors[:3]] + [B.ha_entity(e) for e in actors]
        for idx in range(2):
            chunk = items[idx * COLS * ROWS:(idx + 1) * COLS * ROWS]
            if not chunk:
                break
            page = Page(f"al-home-{idx + 1}", "Smart Home" if idx == 0 else "Smart Home 2")
            for b in chunk:
                page.add(b)
            pages.append(page)

    # --------------------------------------------------------------- PC
    pc = Page("al-pc", "PC")
    for b in [
        B.pc("Explorer", "folder-outline", op="command", command='start "" explorer'),
        B.pc(tr("Rechner"), "calculator", op="url", url="calculator:"),
        B.pc(tr("Task-Manager"), "monitor-dashboard", op="command", command='start "" taskmgr'),
        B.pc(tr("Einstellungen"), "cog-outline", op="url", url="ms-settings:"),
        B.pc("Browser", "web", op="url", url="https://www.google.com"),
        B.pc("Desktop", "monitor", op="hotkey", keys=["win", "d"]),
        B.pc("Screenshot", "monitor-screenshot", op="hotkey", keys=["win", "shift", "s"]),
        B.pc(tr("Zwischenablage"), "clipboard-text-outline", op="hotkey", keys=["win", "v"]),
        B.widget("pcload"),
        B.pc(tr("PC sperren"), "lock", op="command", command=LOCK_PC),
        B.pc(tr("Fenster links"), "dock-left", op="hotkey", keys=["win", "left"]),
        B.pc(tr("Fenster rechts"), "dock-right", op="hotkey", keys=["win", "right"]),
        B.pc(tr("Maximieren"), "window-maximize", op="hotkey", keys=["win", "up"]),
        B.pc("Desktop ←", "arrow-left-bold-box-outline", op="hotkey", keys=["ctrl", "win", "left"]),
        B.pc("Desktop →", "arrow-right-bold-box-outline", op="hotkey", keys=["ctrl", "win", "right"]),
    ]:
        pc.add(b)
    pages.append(pc)

    # ----------------------------------------------------------- Medien
    media = Page("al-medien", tr("Medien"))
    media.put(0, 0, B.widget("media", action={"type": "pc", "op": "media", "media": "playpause"}), w=2)
    media.put(2, 0, B.media(tr("Zurück"), "skip-previous", "prev"))
    media.put(3, 0, B.media(tr("Weiter"), "skip-next", "next"))
    media.put(4, 0, B.volume_slider(), h=3)
    for b in [
        B.mute_toggle("mic"), B.mute_toggle("speaker"),
        B.btn("Mixer", mdi("tune-vertical"), {"type": "pc", "op": "command", "command": 'start "" sndvol'}, "media"),
        B.btn("Sound", mdi("speaker"), {"type": "pc", "op": "url", "url": "ms-settings:sound"}, "media"),
        B.btn("YouTube", mdi("youtube"), {"type": "pc", "op": "url", "url": "https://www.youtube.com"}, "media"),
        B.btn("Spotify", mdi("spotify"), {"type": "pc", "op": "url", "url": "https://open.spotify.com"}, "media"),
        B.btn("Display", None, {"type": "none"}, None, widget={"type": "slider", "source": "deck"},
              style={"activeBg": PALETTE["deck"]}),
        B.widget("timer", "Timer", mode="countdown", seconds=600),
    ]:
        media.add(b)
    pages.append(media)

    profile = {"id": PROFILE_ID, "name": tr(PROFILE_NAME), "theme": theme, "grid": grid,
               "pages": [p.to_dict() for p in pages]}
    summary = [tr("{name}: {n} Knöpfe", name=p.name, n=len(p.buttons)) for p in pages]
    return {"profile": profile, "summary": summary, "pages": pages}


# ------------------------------------------------------------------- I/O
def default_url():
    try:
        port = pathlib.Path("/opt/raspdeck/port").read_text().strip() or "8080"
    except OSError:
        port = "8080"
    return f"http://localhost:{port}"


def call(base, method, path, body=None, token=None):
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base.rstrip("/") + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode() or "null")
    except urllib.error.HTTPError as exc:
        if exc.code == 401:
            sys.exit(tr("Nicht gekoppelt – auf dem Pi selbst ausführen oder --token angeben."))
        sys.exit(tr("Fehler {code} bei {path}: {error}", code=exc.code, path=path,
                    error=exc.read().decode(errors="replace")[:300]))
    except urllib.error.URLError as exc:
        sys.exit(tr("RaspDeck ist unter {url} nicht erreichbar ({error}). Läuft der Dienst? → sudo systemctl status raspdeck",
                    url=base, error=exc.reason))


def preview(pages):
    for p in pages:
        print(f"\n  {p.name}")
        for y in range(ROWS):
            row = []
            for x in range(COLS):
                b = p.cells[y][x]
                if b is None:
                    row.append("·")
                elif b["x"] != x:
                    continue
                elif b["y"] != y:
                    row.append("  ↑")
                else:
                    w = (b.get("widget") or {}).get("type")
                    names = {"clock": "[Uhr]", "date": "[Datum]", "media": "[Wiedergabe]", "weather": "[Wetter]",
                             "pcload": "[PC-Last]", "slider": "[Regler]"}
                    row.append(b["label"] or (tr(names[w]) if w in names else "?"))
            print("   " + " | ".join(f"{c[:14]:<14}" for c in row))


def main():
    ap = argparse.ArgumentParser(description="Richtet dein RaspDeck automatisch ein. / Sets up your RaspDeck automatically.")
    ap.add_argument("--url", default=default_url())
    ap.add_argument("--token", default=os.environ.get("RASPDECK_TOKEN"))
    ap.add_argument("--dry-run", action="store_true", help="nur anzeigen, nichts ändern / only show the layout")
    ap.add_argument("--restore", metavar="DATEI", help="Sicherung wiederherstellen / restore a backup")
    a = ap.parse_args()

    global lang
    state = call(a.url, "GET", "/api/config", token=a.token)
    config, runtime = state["config"], state["runtime"]
    lang = config["deck"].get("language", "de")
    if a.restore:
        backup = json.loads(pathlib.Path(a.restore).read_text())
        call(a.url, "PATCH", "/api/config", {"profiles": backup["profiles"], "deck": backup["deck"]}, a.token)
        print(tr("✓ Sicherung {file} wiederhergestellt.", file=a.restore))
        return

    hue = call(a.url, "GET", "/api/hue/resources", token=a.token) if runtime["hue"]["status"] == "connected" else {}
    ha = (call(a.url, "GET", "/api/ha/entities", token=a.token)["entities"]
          if runtime["ha"]["status"] == "connected" else [])
    print(tr("RaspDeck „{name}“ – Hue: {hue}, Home Assistant: {ha}, PC-App: {pc}",
             name=config["deck"].get("name", "RaspDeck"), hue=runtime["hue"]["status"], ha=runtime["ha"]["status"],
             pc=tr("verbunden" if runtime.get("agents") else "nicht verbunden")))

    result = build(config, hue or {}, ha)
    preview(result["pages"])
    print()
    if a.dry_run:
        print(tr("Probelauf – nichts geändert."))
        return

    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    backup_file = pathlib.Path.home() / f"raspdeck-backup-{stamp}.json"
    backup_file.write_text(json.dumps({"profiles": config["profiles"],
                                       "deck": {"activeProfile": config["deck"].get("activeProfile")}},
                                      ensure_ascii=False, indent=1))
    # first in the list: decks up to 0.1.1 fall back to the first profile when swiping
    profiles = [result["profile"]] + [p for p in config["profiles"] if p["id"] != PROFILE_ID]
    call(a.url, "PATCH", "/api/config", {"profiles": profiles, "deck": {"activeProfile": PROFILE_ID}}, a.token)
    call(a.url, "POST", "/api/action", {"action": {"type": "deck", "op": "reload"}}, a.token)
    print(tr("✓ Profil „{name}“ eingerichtet und aktiviert ({pages}).",
             name=result["profile"]["name"], pages=", ".join(result["summary"])))
    print(tr("  Sicherung der alten Belegung: {file}", file=backup_file))
    print(tr("  Rückgängig: denselben Befehl mit „--restore {file}“ ausführen", file=backup_file))
    print(tr("  oder im Editor oben links wieder dein altes Profil auswählen."))


if __name__ == "__main__":
    main()
