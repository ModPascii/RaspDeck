"""PC state reported by the desktop app (volume, microphone, now playing, load) and the
automatic profile switch that follows the program in the foreground."""
from __future__ import annotations

import logging
import time
from typing import Any

from .i18n import t

log = logging.getLogger(__name__)

FOCUS = "__focus"    # app id for "the program in the foreground"
MAX_COVER = 400_000  # bytes of the data URL – the helper sends ~15 kB


def app_id(name: str) -> str:
    """'C:\\…\\OBS64.EXE' / 'obs64.exe' / 'obs64' → 'obs64'."""
    n = str(name or "").strip().replace("\\", "/").rsplit("/", 1)[-1].lower()
    return n[:-4] if n.endswith(".exe") else n


def _num(v, lo=0, hi=100) -> int | None:
    try:
        return max(lo, min(hi, int(round(float(v)))))
    except (TypeError, ValueError):
        return None


def short_names(names: list[str]) -> list[str]:
    """'Kopfhörer (Arctis 7)' → 'Kopfhörer', unless two outputs would then look the same."""
    parts = [(n.partition(" (")[0], n.partition(" (")[2].removesuffix(")")) for n in names]
    heads = [head for head, _ in parts]
    return [head if heads.count(head) == 1 else (rest or head) for head, rest in parts]


class PcStates:
    def __init__(self, store, hub, runtime_changed):
        self.store = store
        self.hub = hub
        self.runtime_changed = runtime_changed
        self.primary = None          # the agent whose state is shown
        self.cover: str | None = None
        self.recent_apps: list[dict] = []
        self.auto: dict | None = None  # {"profile", "return": (profile, page)}
        self.focus: dict | None = None
        self.apps: list[dict] = []     # programs with sound: {"id", "name", "volume", "muted"}
        self.outputs: list[dict] = []  # audio outputs: {"id", "name"}
        self._audio_lists: tuple = ()

    # ------------------------------------------------------------ agents
    def resync(self):
        if self.primary is not None:
            self.hub.send_soon(self.primary, {"type": "resync"})

    def agent_hello(self, client):
        if self.primary is None and "pcstate" in (client.info.get("features") or []):
            self.primary = client

    def agent_gone(self, client):
        if client is not self.primary:
            return
        self.primary = None
        self.cover = None
        for key in ("volume", "mute", "mic", "media", "load"):  # "display" may belong to another PC
            self.hub.set_state(f"pc:{key}", None)
        self.focus = None
        self._update_mixer({})
        for c in sorted(self.hub.agents(), key=lambda c: c.id):
            if c is not client and "pcstate" in (c.info.get("features") or []):
                self.primary = c
                self.hub.send_soon(c, {"type": "resync"})
                break

    # ------------------------------------------------------------- state
    def update(self, client, msg: dict):
        if self.primary is None and "pcstate" in (client.info.get("features") or []):
            self.primary = client
        if client is not self.primary:
            return
        state = msg.get("state") if isinstance(msg.get("state"), dict) else {}
        if "cover" in msg:
            cover = msg.get("cover")
            self.cover = cover if isinstance(cover, str) and cover.startswith("data:image/") and len(cover) < MAX_COVER else None
        audio = state.get("audio")
        if isinstance(audio, dict) and _num(audio.get("volume")) is not None:
            vol, muted = _num(audio["volume"]), bool(audio.get("muted"))
            self.hub.set_state("pc:volume", {"on": False, "value": vol, "bar": 0 if muted else vol,
                                             "muted": muted, "text": t("Stumm") if muted else f"{vol} %"})
            self.hub.set_state("pc:mute", {"on": muted, "text": t("Stumm") if muted else t("Ton an")})
        else:
            self.hub.set_state("pc:volume", None)
            self.hub.set_state("pc:mute", None)
        mic = state.get("mic")
        if isinstance(mic, dict) and _num(mic.get("volume")) is not None:
            muted = bool(mic.get("muted"))
            self.hub.set_state("pc:mic", {"on": muted, "value": _num(mic["volume"]), "muted": muted,
                                          "text": t("Mikro aus") if muted else t("Mikro an")})
        else:
            self.hub.set_state("pc:mic", None)
        self._update_mixer(state)
        media = state.get("media")
        if isinstance(media, dict) and (media.get("title") or media.get("artist")):
            playing = bool(media.get("playing"))
            m: dict[str, Any] = {"on": playing, "playing": playing,
                                 "text": str(media.get("title") or media.get("artist"))[:120]}
            for k in ("title", "artist", "album", "app", "status"):
                m[k] = str(media.get(k) or "")[:120]
            if self.cover:
                m["cover"] = self.cover
            self.hub.set_state("pc:media", m)
        else:
            self.hub.set_state("pc:media", {"on": False, "idle": True, "text": t("Nichts läuft")})
        load = state.get("load")
        if isinstance(load, dict):
            out: dict[str, Any] = {"on": False}
            for k in ("cpu", "ram", "gpu"):
                v = _num(load.get(k))
                if v is not None:
                    out[k] = v
            for k in ("ramUsedGb", "ramTotalGb"):
                if isinstance(load.get(k), (int, float)):
                    out[k] = round(float(load[k]), 1)
            if "cpu" in out:
                out["value"] = out["bar"] = out["cpu"]
                out["text"] = f"CPU {out['cpu']} %"
            self.hub.set_state("pc:load", out)

    # ------------------------------------- single programs, audio outputs
    def _update_mixer(self, state: dict):
        apps = state.get("apps") if isinstance(state.get("apps"), list) else []
        self.apps = []
        for a in apps[:40]:
            if isinstance(a, dict) and app_id(a.get("exe")) and _num(a.get("volume")) is not None:
                self.apps.append({"id": app_id(a["exe"])[:80], "name": str(a.get("desc") or a["exe"])[:80],
                                  "volume": _num(a["volume"]), "muted": bool(a.get("muted"))})
        self.apps.sort(key=lambda a: a["name"].lower())
        self._publish_apps()

        out = state.get("output") if isinstance(state.get("output"), dict) else {}
        devices = out.get("devices") if isinstance(out.get("devices"), list) else []
        self.outputs = [{"id": str(d["id"])[:200], "name": str(d.get("name") or d["id"])[:120]}
                        for d in devices[:30] if isinstance(d, dict) and d.get("id")]
        states = {}
        for dev, short in zip(self.outputs, short_names([d["name"] for d in self.outputs])):
            on = dev["id"] == out.get("current")
            states[f"pc:output:{dev['id']}"] = {"on": on, "text": short}
            if on:
                # "showText": the button shows the text by itself, see DeckButton in web/shared/js/core.js
                states["pc:output"] = {"on": False, "text": short, "showText": True}
        self._publish("pc:output", states)

        lists = ([(a["id"], a["name"]) for a in self.apps], [(d["id"], d["name"]) for d in self.outputs])
        if lists != self._audio_lists:
            self._audio_lists = lists
            self.runtime_changed()

    def _publish_apps(self):
        states = {}
        for a in self.apps:
            states[f"pc:app:{a['id']}"] = {
                "on": a["muted"], "value": a["volume"], "bar": 0 if a["muted"] else a["volume"],
                "muted": a["muted"], "text": t("Stumm") if a["muted"] else f"{a['volume']} %"}
        front = states.get(f"pc:app:{app_id(self.focus['exe'])}") if self.focus else None
        if front:
            states[f"pc:app:{FOCUS}"] = front
        self._publish("pc:app:", states)

    def _publish(self, prefix: str, states: dict):
        for key in [k for k in self.hub.states if k.startswith(prefix) and k not in states]:
            self.hub.set_state(key, None)
        for key, value in states.items():
            self.hub.set_state(key, value)

    # ------------------------------------------------------ auto profile
    def profile_for(self, exe: str) -> str | None:
        target = app_id(exe)
        if not target:
            return None
        for prof in self.store.data["profiles"]:
            if any(app_id(a) == target for a in prof.get("apps") or []):
                return prof["id"]
        return None

    def _current_view(self) -> tuple[str, str | None]:
        view = self.hub.deck_view or {}
        return view.get("profile") or self.store.data["deck"]["activeProfile"], view.get("page")

    async def on_focus(self, client, msg: dict):
        if self.primary is None and "pcstate" in (client.info.get("features") or []):
            self.primary = client
        if client is not self.primary:
            return
        exe = str(msg.get("exe") or "")[:80]
        if not exe:
            return
        desc = str(msg.get("desc") or "")[:80]
        self.focus = {"exe": exe, "title": str(msg.get("title") or "")[:120], "desc": desc, "time": int(time.time())}
        self._publish_apps()
        key = app_id(exe)
        before = [a["id"] for a in self.recent_apps]
        self.recent_apps = [a for a in self.recent_apps if a["id"] != key]
        self.recent_apps.insert(0, {"id": key, "exe": exe, "desc": desc})
        del self.recent_apps[20:]
        if [a["id"] for a in self.recent_apps] != before:
            self.runtime_changed()
        if self.store.data["deck"].get("autoProfile", True) is False:
            return
        await self.apply_focus(key)

    async def apply_focus(self, key: str):
        target = self.profile_for(key)
        cur_profile, cur_page = self._current_view()
        if target:
            if target == cur_profile:
                if self.auto:
                    self.auto["profile"] = target
                return
            if self.auto is None:
                self.auto = {"return": (cur_profile, cur_page)}
            self.auto["profile"] = target
            await self._nav(target, None)
        elif self.auto:
            ret_profile, ret_page = self.auto["return"]
            showing_auto = cur_profile == self.auto.get("profile")
            self.auto = None
            if showing_auto and any(p["id"] == ret_profile for p in self.store.data["profiles"]):
                await self._nav(ret_profile, ret_page)

    async def _nav(self, profile: str, page: str | None):
        msg = {"type": "nav", "profile": profile, "auto": True}
        if page:
            msg["page"] = page
        await self.hub.broadcast(msg, roles=("deck",))

    def on_view(self, profile: str | None):
        """The deck changed what it shows – if the user left the auto profile, forget the way back."""
        if self.auto and profile and profile != self.auto.get("profile"):
            self.auto = None

    def summary(self) -> dict:
        return {"recentApps": self.recent_apps, "focus": self.focus,
                "audioApps": [{"id": a["id"], "name": a["name"]} for a in self.apps], "outputs": self.outputs,
                "autoProfile": self.auto.get("profile") if self.auto else None}
