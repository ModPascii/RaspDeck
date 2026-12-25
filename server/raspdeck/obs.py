"""OBS Studio: the desktop app on the PC talks to OBS, this module turns its reports into live
button states and sends the OBS actions to the right PC."""
from __future__ import annotations

TEXTS = {
    "de": {"off": "Aus", "live": "Live", "paused": "Pause", "reconnecting": "Verbinde …"},
    "en": {"off": "Off", "live": "Live", "paused": "Paused", "reconnecting": "Reconnecting …"},
}
ERRORS = {
    "missing": "OBS wurde auf dem PC nicht gefunden",
    "disabled": "In OBS ist der WebSocket-Server ausgeschaltet – siehe Integrationen",
    "closed": "OBS ist nicht geöffnet",
    "auth": "OBS lehnt das Passwort ab – bitte OBS neu starten",
}
# Several PCs: show the one that is closest to working.
ORDER = ("connected", "auth", "disabled", "closed", "missing")
MAX_SCENES = 200


def _clock(seconds) -> str:
    s = max(0, int(seconds)) if isinstance(seconds, (int, float)) else 0
    return f"{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}"


def _dict(v) -> dict:
    return v if isinstance(v, dict) else {}


class ObsStates:
    def __init__(self, store, hub, runtime_changed):
        self.store = store
        self.hub = hub
        self.runtime_changed = runtime_changed
        self.reports: dict = {}  # agent → last report
        self._summary = self.summary()

    # ------------------------------------------------------------ agents
    def _best(self):
        """(agent, report) of the PC whose OBS is shown and controlled."""
        return min(self.reports.items(), key=lambda kv: (ORDER.index(kv[1]["status"]), kv[0].id),
                   default=(None, {}))

    def update(self, client, msg: dict):
        status = msg.get("status")
        if status not in ORDER:
            return
        scenes = msg.get("scenes") if isinstance(msg.get("scenes"), list) else []
        self.reports[client] = {
            "status": status,
            "scenes": [str(s)[:200] for s in scenes[:MAX_SCENES]],
            "scene": str(msg.get("scene") or "")[:200],
            "record": _dict(msg.get("record")),
            "stream": _dict(msg.get("stream")),
        }
        self._changed()

    def agent_gone(self, client):
        if self.reports.pop(client, None):
            self._changed()

    def _changed(self):
        self._publish()
        summary = self.summary()
        if summary != self._summary:
            self._summary = summary
            self.runtime_changed()

    # ------------------------------------------------------------- state
    def _publish(self):
        _agent, rep = self._best()
        states = self._states(rep) if rep.get("status") == "connected" else {}
        for key in [k for k in self.hub.states if k.startswith("obs:") and k not in states]:
            self.hub.set_state(key, None)
        for key, value in states.items():
            self.hub.set_state(key, value)

    def _states(self, rep: dict) -> dict[str, dict]:
        t = TEXTS.get(self.store.data["deck"].get("language", "de"), TEXTS["de"])
        rec, stream, scene = rep["record"], rep["stream"], rep["scene"]
        recording, paused, live = bool(rec.get("active")), bool(rec.get("paused")), bool(stream.get("active"))
        time = _clock(rec.get("seconds"))
        out = {
            # "onair": red button with the running time, see DeckButton in web/shared/js/core.js
            "obs:record": {"on": recording, "onair": recording, "paused": paused,
                           "text": (f"{t['paused']} {time}" if paused else time) if recording else t["off"]},
            "obs:pause": {"on": paused, "text": t["paused"] if paused else t["off"]},
            "obs:stream": {"on": live, "onair": live,
                           "text": (t["reconnecting"] if stream.get("reconnecting") else _clock(stream.get("seconds")))
                           if live else t["off"]},
            "obs:scene": {"on": False, "text": scene},
        }
        for i, name in enumerate(rep["scenes"], 1):
            on = name == scene
            out[f"obs:scene:{name}"] = {"on": on, "text": t["live"] if on else ""}
            out[f"obs:scene#{i}"] = {"on": on, "text": name}
        return out

    def summary(self) -> dict:
        agent, rep = self._best()
        return {"status": rep.get("status"), "scenes": rep.get("scenes", []),
                "pc": agent.info.get("name") if agent else None}

    # ----------------------------------------------------------- actions
    async def action(self, action: dict):
        agent, rep = self._best()
        if agent is None:
            if self.hub.agents():
                raise RuntimeError("Für OBS bitte die RaspDeck-App am PC aktualisieren")
            raise RuntimeError("Kein PC verbunden – läuft die RaspDeck-App?")
        if rep["status"] != "connected":
            raise RuntimeError(ERRORS[rep["status"]])
        await self.hub.request_agent(agent, {"type": "obs", "action": action})
