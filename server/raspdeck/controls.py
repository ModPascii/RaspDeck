"""Button behaviour beyond plain actions: live state keys, toggle buttons, sliders and the PIN."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import pathlib
import secrets
import time
from typing import Any, Awaitable, Callable

from .i18n import t
from .pc import app_id

log = logging.getLogger(__name__)

PC_KEYS = ("volume", "mute", "mic", "media", "load", "display", "output")
WIDGET_KEYS = {"media": "pc:media", "pcload": "pc:load", "display": "pc:display", "weather": "weather", "calendar": "calendar"}
OBS_KEYS = ("record", "stream", "pause", "scene")
MEDIA_KEYS = {"playpause": "pc:media", "mute": "pc:mute", "volup": "pc:volume", "voldown": "pc:volume"}


def sound_key(a: dict, speaker: str) -> str | None:
    """Volume and mute: microphone, a single program or the speakers."""
    if a.get("target") == "app":
        return f"pc:app:{app_id(a['app'])}" if a.get("app") else None
    return "pc:mic" if a.get("target") == "mic" else speaker


# ------------------------------------------------------------- state keys
# Mirror of statusKey() in web/shared/js/core.js – keep both in sync.
def action_key(action: dict | None) -> str | None:
    a = action or {}
    kind, op = a.get("type"), a.get("op")
    if kind == "ha" and a.get("entity") and op != "service":
        return f"ha:{a['entity']}"
    if kind == "hue" and op != "scene" and (a.get("target") or {}).get("id"):
        tgt = a["target"]
        return f"hue:{tgt.get('type') or 'grouped_light'}:{tgt['id']}"
    if kind == "pc":
        if op == "media":
            return MEDIA_KEYS.get(a.get("media") or "playpause")
        if op == "volume":
            return sound_key(a, "pc:volume")
        if op == "mute":
            return sound_key(a, "pc:mute")
        if op == "output":  # a button for one output lights up while it is in use
            outputs = a.get("outputs") or []
            return f"pc:output:{outputs[0].get('id')}" if len(outputs) == 1 else "pc:output"
        if op == "display":
            return "pc:display"
    if kind == "obs":
        if op == "scene":
            if a.get("index"):
                return f"obs:scene#{a['index']}"
            return f"obs:scene:{a['scene']}" if a.get("scene") else None
        return f"obs:{op}" if op in OBS_KEYS else None
    if kind == "deck" and str(op or "").startswith("brightness"):
        return "deck:brightness"
    return None


def slider_key(widget: dict) -> str | None:
    src = widget.get("source")
    if src == "hue" and (widget.get("target") or {}).get("id"):
        return f"hue:{widget['target'].get('type') or 'grouped_light'}:{widget['target']['id']}"
    if src == "ha" and widget.get("entity"):
        return f"ha:{widget['entity']}"
    if src == "pc":
        return sound_key(widget, "pc:volume")
    if src == "deck":
        return "deck:brightness"
    return None


def status_key(button: dict) -> str | None:
    st = button.get("status") or {}
    src = st.get("source")
    if src == "none":
        return None
    if src == "ha" and st.get("entity"):
        return f"ha:{st['entity']}"
    if src == "hue" and (st.get("target") or {}).get("id"):
        return f"hue:{st['target'].get('type') or 'grouped_light'}:{st['target']['id']}"
    if src == "pc" and st.get("key") in PC_KEYS:
        return f"pc:{st['key']}"
    if src == "obs" and st.get("key") in OBS_KEYS:
        return f"obs:{st['key']}"
    w = button.get("widget") or {}
    wt = w.get("type")
    if wt == "sensor" and w.get("entity"):
        return f"ha:{w['entity']}"
    if wt == "slider":
        return slider_key(w)
    if wt in WIDGET_KEYS:
        return WIDGET_KEYS[wt]
    key = action_key(button.get("action"))
    if key:
        return key
    if button.get("mode") == "toggle":
        return f"toggle:{button.get('id')}"
    return None


def is_action(action: dict | None) -> bool:
    return bool(action) and action.get("type") not in (None, "none")


# ---------------------------------------------------------------- toggles
class Toggles:
    """On/off memory of toggle buttons that have no live state of their own (toggles.json)."""

    def __init__(self, data_dir: pathlib.Path, hub):
        self.path = data_dir / "toggles.json"
        self.hub = hub
        self.on: dict[str, bool] = {}
        try:
            raw = json.loads(self.path.read_text("utf-8"))
            self.on = {str(k): True for k, v in raw.items() if v}
        except (OSError, ValueError, AttributeError):
            self.on = {}

    def publish(self):
        for bid in self.on:
            self.hub.set_state(f"toggle:{bid}", {"on": True})

    def get(self, button_id: str) -> bool:
        return self.on.get(button_id, False)

    def set(self, button_id: str, on: bool):
        if on:
            self.on[button_id] = True
            self.hub.set_state(f"toggle:{button_id}", {"on": True})
        else:
            self.on.pop(button_id, None)
            self.hub.set_state(f"toggle:{button_id}", None)
        self._save()

    def prune(self, existing_ids: set[str]):
        gone = [bid for bid in self.on if bid not in existing_ids]
        for bid in gone:
            self.on.pop(bid)
            self.hub.set_state(f"toggle:{bid}", None)
        if gone:
            self._save()

    def _save(self):
        try:
            tmp = self.path.with_suffix(".tmp")
            tmp.write_text(json.dumps(self.on), "utf-8")
            tmp.replace(self.path)
        except OSError as exc:
            log.warning("could not save toggles: %s", exc)


# ---------------------------------------------------------------- sliders
class Throttle:
    """Rate-limits slider updates per target; the last value is always delivered."""

    def __init__(self):
        self._pending: dict[str, tuple[Callable[[Any], Awaitable], Any]] = {}
        self._tasks: dict[str, asyncio.Task] = {}
        self.on_error: Callable[[str, Exception], Any] | None = None

    def submit(self, key: str, fn: Callable[[Any], Awaitable], value: Any, interval: float):
        self._pending[key] = (fn, value)
        task = self._tasks.get(key)
        if task is None or task.done():
            self._tasks[key] = asyncio.ensure_future(self._run(key, interval))

    async def _run(self, key: str, interval: float):
        while key in self._pending:
            fn, value = self._pending.pop(key)
            try:
                await fn(value)
            except Exception as exc:  # noqa: BLE001 – reported to the deck
                log.info("slider %s failed: %s", key, exc)
                if self.on_error:
                    self.on_error(key, exc)
            await asyncio.sleep(interval)

    async def idle(self):
        """Waits until every queued value has been sent (tests)."""
        while any(not t.done() for t in self._tasks.values()):
            await asyncio.sleep(0.01)


SLIDER_INTERVAL = {"hue": 0.35, "ha": 0.2, "pc": 0.05, "deck": 0.1}


def slider_range(widget: dict, state: dict | None) -> tuple[float, float, float]:
    st = state or {}
    lo = st.get("min", widget.get("min", 0))
    hi = st.get("max", widget.get("max", 100))
    step = st.get("step", widget.get("step", 1))
    try:
        lo, hi, step = float(lo), float(hi), float(step) or 1.0
    except (TypeError, ValueError):
        lo, hi, step = 0.0, 100.0, 1.0
    if hi <= lo:
        hi = lo + 100
    return lo, hi, step


# --------------------------------------------------------------------- PIN
PIN_ITERATIONS = 120_000
PIN_MAX_FAILS = 5
PIN_LOCK_SECONDS = 60


def _pin_hash(pin: str, salt: str, iterations: int) -> str:
    return hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), iterations).hex()


class PinGuard:
    """PIN for critical buttons. Stored salted in deck.pin, never sent to clients."""

    def __init__(self, store):
        self.store = store
        self.fails = 0
        self.locked_until = 0.0

    @property
    def configured(self) -> bool:
        return bool(self.store.data["deck"].get("pin"))

    def set(self, pin: str | None):
        pin = (pin or "").strip()
        deck = self.store.data["deck"]
        if not pin:
            deck.pop("pin", None)
        else:
            if not pin.isdigit() or not 4 <= len(pin) <= 8:
                raise ValueError(t("Die PIN muss aus 4 bis 8 Ziffern bestehen"))
            salt = secrets.token_hex(16)
            deck["pin"] = {"salt": salt, "iter": PIN_ITERATIONS, "hash": _pin_hash(pin, salt, PIN_ITERATIONS)}
        self.fails = 0
        self.locked_until = 0
        self.store.changed()

    async def check(self, pin: str | None) -> tuple[bool, str | None]:
        stored = self.store.data["deck"].get("pin")
        if not stored:
            return True, None
        now = time.monotonic()
        if now < self.locked_until:
            return False, t("Zu viele Fehlversuche – bitte {s} s warten", s=int(self.locked_until - now) + 1)
        if not pin:
            return False, t("PIN erforderlich")
        digest = await asyncio.to_thread(_pin_hash, str(pin), stored["salt"], int(stored.get("iter", PIN_ITERATIONS)))
        if secrets.compare_digest(digest, stored["hash"]):
            self.fails = 0
            return True, None
        self.fails += 1
        if self.fails >= PIN_MAX_FAILS:
            self.fails = 0
            self.locked_until = now + PIN_LOCK_SECONDS
            return False, t("Falsche PIN – für {s} s gesperrt", s=PIN_LOCK_SECONDS)
        return False, t("Falsche PIN")
