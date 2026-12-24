"""Built-in themes and the factory default configuration."""
from __future__ import annotations

import copy
import secrets

from .i18n import get_lang, t

SCHEMA_VERSION = 1


def _theme(id_, name, *, bg, button, accent, active_bg=None, active_fg="#FFFFFF",
           font="Inter", weight=600, label_size=15, icon_scale=1.0,
           label_position="bottom", press="scale"):
    return {
        "id": id_,
        "name": name,
        "builtin": True,
        "background": bg,
        "button": button,
        "accent": accent,
        "activeBg": active_bg or accent,
        "activeFg": active_fg,
        "font": font,
        "fontWeight": weight,
        "labelSize": label_size,
        "iconScale": icon_scale,
        "labelPosition": label_position,
        "press": press,
    }


BUILTIN_THEMES = [
    _theme("midnight", "Midnight",
           bg={"type": "gradient", "color": "#10121C", "color2": "#1D2133", "angle": 160},
           button={"style": "raised", "bg": "#262A3F", "fg": "#F3F4FA",
                   "border": "#FFFFFF12", "borderWidth": 1, "radius": 18, "shadow": "soft"},
           accent="#FF3D7F"),
    _theme("raspberry", "Raspberry",
           bg={"type": "gradient", "color": "#3A0A22", "color2": "#8E1446", "angle": 145},
           button={"style": "glass", "bg": "#FFFFFF1F", "fg": "#FFFFFF",
                   "border": "#FFFFFF33", "borderWidth": 1, "radius": 22, "shadow": "soft"},
           accent="#FFD166", active_bg="#FFFFFF", active_fg="#8E1446"),
    _theme("oled", "OLED Schwarz",
           bg={"type": "solid", "color": "#000000"},
           button={"style": "outline", "bg": "#000000", "fg": "#E8E8E8",
                   "border": "#3A3A3A", "borderWidth": 2, "radius": 14, "shadow": "none"},
           accent="#4BE38F", active_bg="#0F2A1B", active_fg="#4BE38F", weight=500),
    _theme("paper", "Paper",
           bg={"type": "solid", "color": "#EEF0F4"},
           button={"style": "raised", "bg": "#FFFFFF", "fg": "#1D2030",
                   "border": "#00000010", "borderWidth": 1, "radius": 16, "shadow": "soft"},
           accent="#3D6BFF", active_bg="#3D6BFF"),
    _theme("neon", "Neon",
           bg={"type": "gradient", "color": "#07040F", "color2": "#140A2A", "angle": 180},
           button={"style": "neon", "bg": "#0D0A1A", "fg": "#E9FDFF",
                   "border": "#00E5FF", "borderWidth": 2, "radius": 12, "shadow": "glow"},
           accent="#FF2BD6", active_bg="#FF2BD6", press="glow"),
    _theme("terminal", "Terminal",
           bg={"type": "solid", "color": "#050A06"},
           button={"style": "outline", "bg": "#07120A", "fg": "#46FF7A",
                   "border": "#1F6B33", "borderWidth": 1, "radius": 4, "shadow": "none"},
           accent="#46FF7A", active_bg="#46FF7A", active_fg="#050A06",
           font="Mono", weight=500, label_size=14, press="flash"),
    _theme("sunset", "Sunset",
           bg={"type": "gradient", "color": "#FF7A59", "color2": "#6A2C91", "angle": 155},
           button={"style": "glass", "bg": "#1A0B2A55", "fg": "#FFF6EE",
                   "border": "#FFFFFF30", "borderWidth": 1, "radius": 24, "shadow": "soft"},
           accent="#FFD166", active_bg="#FFD166", active_fg="#3A1550"),
    _theme("ocean", "Ocean",
           bg={"type": "gradient", "color": "#031A2B", "color2": "#0B4F6C", "angle": 170},
           button={"style": "flat", "bg": "#0E3A55", "fg": "#E6F7FF",
                   "border": "#5CC8FF33", "borderWidth": 1, "radius": 20, "shadow": "none"},
           accent="#5CC8FF", active_bg="#5CC8FF", active_fg="#04263B"),
]

BUILTIN_THEME_IDS = {t["id"] for t in BUILTIN_THEMES}


def new_id(prefix: str = "") -> str:
    return prefix + secrets.token_hex(4)


def _btn(x, y, label, icon, action, w=1, h=1, **extra):
    b = {"id": new_id("b"), "x": x, "y": y, "w": w, "h": h, "label": label,
         "icon": icon, "style": {}, "action": action}
    b.update(extra)
    return b


def default_config() -> dict:
    start_id, more_id = new_id("p"), new_id("p")
    start = {
        "id": start_id,
        "name": t("Start"),
        "buttons": [
            _btn(0, 0, "", None, {"type": "none"}, w=2, widget={"type": "clock"}),
            _btn(2, 0, t("Heller"), {"type": "mdi", "value": "brightness-7"},
                 {"type": "deck", "op": "brightness_up"}),
            _btn(3, 0, t("Dunkler"), {"type": "mdi", "value": "brightness-5"},
                 {"type": "deck", "op": "brightness_down"}),
            _btn(4, 0, t("Schlafen"), {"type": "mdi", "value": "power-sleep"},
                 {"type": "deck", "op": "sleep"}),
            _btn(0, 1, t("Willkommen"), {"type": "emoji", "value": "👋"},
                 {"type": "deck", "op": "info"}),
            _btn(1, 1, t("Mehr"), {"type": "mdi", "value": "folder-outline"},
                 {"type": "page", "page": more_id}),
            _btn(4, 2, "Info", {"type": "mdi", "value": "information-outline"},
                 {"type": "deck", "op": "info"}),
        ],
    }
    more = {
        "id": more_id,
        "name": t("Mehr"),
        "buttons": [
            _btn(0, 0, t("Zurück"), {"type": "mdi", "value": "arrow-left"},
                 {"type": "page", "page": "__back"}),
            _btn(1, 0, "", None, {"type": "none"}, w=2, widget={"type": "date"}),
        ],
    }
    return {
        "schema": SCHEMA_VERSION,
        "rev": 1,
        "deck": {
            "id": new_id("deck-"),
            "name": "RaspDeck",
            "language": get_lang(),
            "brightness": 80,
            "dimBrightness": 10,
            "night": {"enabled": False, "start": "22:00", "end": "07:00", "brightness": 15},
            "screensaver": {"enabled": True, "timeout": 300, "mode": "clock"},
            "statusBar": True,
            "activeProfile": "default",
            "longPressMs": 550,
            "autoProfile": True,
            "weather": None,
        },
        "updates": {"auto": False, "checkIntervalHours": 6, "prerelease": False},
        "profiles": [
            {
                "id": "default",
                "name": t("Standard"),
                "theme": "midnight",
                "grid": {"cols": 5, "rows": 3, "gap": 12, "padding": 14},
                "pages": [start, more],
            }
        ],
        "themes": [],
        "schedules": [],
        "integrations": {
            "hue": {"bridge": None},
            "homeassistant": {"url": "", "token": ""},
            "calendar": {"feeds": []},
        },
        "devices": [],
    }


def copy_theme(theme_id: str) -> dict | None:
    for t in BUILTIN_THEMES:
        if t["id"] == theme_id:
            return copy.deepcopy(t)
    return None
