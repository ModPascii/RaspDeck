"""Persistent configuration (config.json) with atomic writes."""
from __future__ import annotations

import asyncio
import copy
import hashlib
import json
import logging
import os
import pathlib
import re
import time
from typing import Any, Callable

from .defaults import BUILTIN_THEME_IDS, BUILTIN_THEMES, SCHEMA_VERSION, default_config, new_id
from .i18n import set_lang, t

log = logging.getLogger(__name__)

GRID_LIMITS = {"cols": (1, 12), "rows": (1, 8), "gap": (0, 48), "padding": (0, 64)}
PATCHABLE = ("deck", "profiles", "themes", "updates", "schedules")


def _clamp(v, lo, hi, default):
    try:
        v = int(v)
    except (TypeError, ValueError):
        return default
    return max(lo, min(hi, v))


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class ConfigStore:
    def __init__(self, data_dir: pathlib.Path):
        self.data_dir = data_dir
        self.path = data_dir / "config.json"
        self.data: dict[str, Any] = {}
        self._listeners: list[Callable[[dict], Any]] = []
        self._save_handle: asyncio.TimerHandle | None = None

    # ------------------------------------------------------------------ io
    def load(self) -> dict:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        # language of a new deck, chosen by install.sh; afterwards it is a setting (deck.language)
        set_lang(os.environ.get("RASPDECK_LANG"))
        if self.path.exists():
            try:
                self.data = json.loads(self.path.read_text("utf-8"))
                set_lang((self.data.get("deck") or {}).get("language"))
            except (OSError, json.JSONDecodeError) as exc:
                backup = self.path.with_suffix(f".broken-{int(time.time())}.json")
                log.error("config.json unreadable (%s) – saved as %s, starting fresh", exc, backup)
                self.path.rename(backup)
                self.data = default_config()
        else:
            self.data = default_config()
        self._migrate()
        self.save_now()
        return self.data

    def _migrate(self):
        base = default_config()
        d = self.data
        d.setdefault("schema", SCHEMA_VERSION)
        d.setdefault("rev", 1)
        for key in ("deck", "updates", "integrations"):
            merged = copy.deepcopy(base[key])
            merged.update(d.get(key) or {})
            d[key] = merged
        for key in ("hue", "homeassistant", "calendar"):
            d["integrations"].setdefault(key, base["integrations"][key])
        d["deck"].setdefault("screensaver", base["deck"]["screensaver"])
        d.setdefault("themes", [])
        d.setdefault("devices", [])
        if not d.get("profiles"):
            d["profiles"] = base["profiles"]
        d["profiles"] = normalize_profiles(d["profiles"])
        d["themes"] = normalize_themes(d["themes"])
        d["deck"]["night"] = _night(d["deck"].get("night"))
        d["schedules"] = normalize_schedules(d.get("schedules"))
        ids = {p["id"] for p in d["profiles"]}
        if d["deck"].get("activeProfile") not in ids:
            d["deck"]["activeProfile"] = d["profiles"][0]["id"]

    def save_now(self):
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, indent=2, ensure_ascii=False), "utf-8")
        os.replace(tmp, self.path)

    def save_soon(self, delay: float = 0.4):
        """Debounced save – the editor may send many small changes."""
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            self.save_now()
            return
        if self._save_handle:
            self._save_handle.cancel()
        self._save_handle = loop.call_later(delay, self.save_now)

    # ------------------------------------------------------------ changes
    def on_change(self, fn: Callable[[dict], Any]):
        self._listeners.append(fn)

    def changed(self, persist: bool = True):
        set_lang(self.data["deck"].get("language"))
        self.data["rev"] = int(self.data.get("rev", 0)) + 1
        if persist:
            self.save_soon()
        for fn in self._listeners:
            res = fn(self.data)
            if asyncio.iscoroutine(res):
                asyncio.ensure_future(res)

    def patch(self, patch: dict) -> dict:
        """Applies an editor patch. Only whitelisted top-level keys are writable."""
        for key, value in patch.items():
            if key not in PATCHABLE:
                continue
            if key == "profiles":
                value = normalize_profiles(value)
                if not value:
                    raise ValueError("at least one profile is required")
            elif key == "themes":
                value = normalize_themes(value)
            elif key == "schedules":
                value = normalize_schedules(value)
            elif key in ("deck", "updates"):
                merged = copy.deepcopy(self.data.get(key, {}))
                merged.update(value or {})
                if key == "deck":
                    merged["id"] = self.data["deck"]["id"]  # immutable
                    merged["brightness"] = _clamp(merged.get("brightness"), 1, 100, 80)
                    merged["dimBrightness"] = _clamp(merged.get("dimBrightness"), 0, 100, 10)
                    # the PIN only changes through PUT /api/deck/pin
                    merged.pop("hasPin", None)
                    merged.pop("pin", None)
                    if self.data["deck"].get("pin"):
                        merged["pin"] = self.data["deck"]["pin"]
                    merged["weather"] = _weather(merged.get("weather"))
                    merged["night"] = _night(merged.get("night"))
                value = merged
            self.data[key] = value
        ids = {p["id"] for p in self.data["profiles"]}
        if self.data["deck"].get("activeProfile") not in ids:
            self.data["deck"]["activeProfile"] = self.data["profiles"][0]["id"]
        self.changed()
        return self.data

    # -------------------------------------------------------------- views
    def public(self) -> dict:
        """Config without secrets – safe to send to any authenticated client."""
        d = copy.deepcopy(self.data)
        d["deck"]["hasPin"] = bool(d["deck"].pop("pin", None))
        ha = d["integrations"]["homeassistant"]
        ha["hasToken"] = bool(ha.pop("token", ""))
        cal = d["integrations"].get("calendar") or {}
        cal["feeds"] = [{"id": f.get("id"), "name": f.get("name"), "color": f.get("color"), "hasUrl": bool(f.get("url"))}
                        for f in cal.get("feeds") or []]
        bridge = d["integrations"]["hue"].get("bridge")
        if bridge:
            bridge.pop("appKey", None)
            bridge.pop("clientKey", None)
        d["devices"] = [{k: v for k, v in dev.items() if k != "tokenHash"} for dev in d["devices"]]
        d["builtinThemes"] = [{**theme, "name": t(theme["name"])} for theme in BUILTIN_THEMES]
        return d

    def theme(self, theme_id: str) -> dict:
        for theme in self.data.get("themes", []) + BUILTIN_THEMES:
            if theme["id"] == theme_id:
                return theme
        return BUILTIN_THEMES[0]

    def profile(self, profile_id: str | None = None) -> dict:
        pid = profile_id or self.data["deck"]["activeProfile"]
        for p in self.data["profiles"]:
            if p["id"] == pid:
                return p
        return self.data["profiles"][0]

    def find_button(self, button_id: str, profile_id: str | None = None):
        profiles = [self.profile(profile_id)] if profile_id else self.data["profiles"]
        for prof in profiles:
            for page in prof["pages"]:
                for b in page["buttons"]:
                    if b["id"] == button_id:
                        return prof, page, b
        return None, None, None

    # ------------------------------------------------------------ devices
    def add_device(self, name: str, kind: str, token: str) -> dict:
        dev = {"id": new_id("dev-"), "name": name[:60] or t("Gerät"), "kind": kind,
               "tokenHash": hash_token(token), "created": int(time.time()), "lastSeen": None}
        self.data["devices"].append(dev)
        self.changed()
        return dev

    def device_for_token(self, token: str | None) -> dict | None:
        if not token:
            return None
        h = hash_token(token)
        for dev in self.data["devices"]:
            if dev.get("tokenHash") == h:
                return dev
        return None

    def remove_device(self, device_id: str) -> bool:
        before = len(self.data["devices"])
        self.data["devices"] = [d for d in self.data["devices"] if d["id"] != device_id]
        if len(self.data["devices"]) != before:
            self.changed()
            return True
        return False


def _weather(w: Any) -> dict | None:
    if not isinstance(w, dict):
        return None
    try:
        lat, lon = float(w["lat"]), float(w["lon"])
    except (KeyError, TypeError, ValueError):
        return None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return None
    return {"name": str(w.get("name") or "")[:60], "admin": str(w.get("admin") or "")[:60],
            "country": str(w.get("country") or "")[:60], "lat": round(lat, 4), "lon": round(lon, 4)}


def _hhmm(value: Any, default: str) -> str:
    m = re.fullmatch(r"(\d{1,2}):(\d{2})", str(value or ""))
    if not m or int(m[1]) > 23 or int(m[2]) > 59:
        return default
    return f"{int(m[1]):02d}:{m[2]}"


def _night(n: Any) -> dict:
    n = n if isinstance(n, dict) else {}
    return {"enabled": bool(n.get("enabled")), "start": _hhmm(n.get("start"), "22:00"),
            "end": _hhmm(n.get("end"), "07:00"), "brightness": _clamp(n.get("brightness"), 1, 100, 15)}


def normalize_schedules(schedules: Any) -> list[dict]:
    """Actions at fixed times. days: 0 = Monday … 6 = Sunday."""
    out: list[dict] = []
    seen: set[str] = set()
    for s in schedules if isinstance(schedules, list) else []:
        if not isinstance(s, dict):
            continue
        sid = str(s.get("id") or new_id("s"))
        if sid in seen:
            sid = new_id("s")
        seen.add(sid)
        days = s.get("days") if isinstance(s.get("days"), list) else range(7)
        action = s.get("action")
        out.append({"id": sid, "name": str(s.get("name") or "")[:40], "enabled": bool(s.get("enabled", True)),
                    "time": _hhmm(s.get("time"), "22:00"),
                    "days": sorted({d for d in days if type(d) is int and 0 <= d <= 6}),
                    "action": action if isinstance(action, dict) and action.get("type") else {"type": "none"}})
    return out[:50]


def _apps(apps: Any) -> list[str]:
    out: list[str] = []
    for a in apps if isinstance(apps, list) else []:
        name = str(a or "").strip().replace("\\", "/").rsplit("/", 1)[-1][:60]
        if name.lower().endswith(".exe"):
            name = name[:-4]
        if name and name.lower() not in {x.lower() for x in out}:
            out.append(name)
    return out[:30]


def normalize_profiles(profiles: Any) -> list[dict]:
    out = []
    seen_profiles: set[str] = set()
    for prof in profiles if isinstance(profiles, list) else []:
        if not isinstance(prof, dict):
            continue
        pid = str(prof.get("id") or new_id("prof-"))
        if pid in seen_profiles:
            pid = new_id("prof-")
        seen_profiles.add(pid)
        grid_in = prof.get("grid") or {}
        grid = {
            key: _clamp(grid_in.get(key), lo, hi, default)
            for (key, (lo, hi)), default in zip(GRID_LIMITS.items(), (5, 3, 12, 14))
        }
        pages = []
        for page in prof.get("pages") or []:
            if not isinstance(page, dict):
                continue
            buttons = []
            occupied: set[tuple[int, int]] = set()
            for b in page.get("buttons") or []:
                if not isinstance(b, dict):
                    continue
                x = _clamp(b.get("x"), 0, grid["cols"] - 1, 0)
                y = _clamp(b.get("y"), 0, grid["rows"] - 1, 0)
                w = _clamp(b.get("w"), 1, grid["cols"] - x, 1)
                h = _clamp(b.get("h"), 1, grid["rows"] - y, 1)
                cells = {(cx, cy) for cx in range(x, x + w) for cy in range(y, y + h)}
                if cells & occupied:
                    # overlapping buttons (e.g. after shrinking the grid) are dropped
                    continue
                occupied |= cells
                nb = dict(b)
                nb.update(id=str(b.get("id") or new_id("b")), x=x, y=y, w=w, h=h)
                nb.setdefault("label", "")
                nb.setdefault("style", {})
                nb.setdefault("action", {"type": "none"})
                buttons.append(nb)
            pages.append({**page, "id": str(page.get("id") or new_id("p")),
                          "name": str(page.get("name") or t("Seite"))[:40], "buttons": buttons})
        if not pages:
            pages = [{"id": new_id("p"), "name": t("Start"), "buttons": []}]
        out.append({**prof, "id": pid, "name": str(prof.get("name") or t("Profil"))[:40],
                    "theme": str(prof.get("theme") or "midnight"), "grid": grid, "pages": pages,
                    "apps": _apps(prof.get("apps"))})
    return out


def normalize_themes(themes: Any) -> list[dict]:
    out = []
    for theme in themes if isinstance(themes, list) else []:
        if not isinstance(theme, dict) or theme.get("id") in BUILTIN_THEME_IDS:
            continue
        base = copy.deepcopy(BUILTIN_THEMES[0])
        base.update(theme)
        base["builtin"] = False
        base["id"] = str(theme.get("id") or new_id("theme-"))
        out.append(base)
    return out
