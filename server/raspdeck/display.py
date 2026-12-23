"""The deck as second PC screen: decides which PC streams to which deck and relays the WebRTC
signalling and touches between them. The picture itself goes directly from PC to deck."""
from __future__ import annotations

import asyncio
import logging
import secrets
from dataclasses import dataclass, field

from .i18n import t

log = logging.getLogger(__name__)

START_TIMEOUT = 30.0
DECK_GRACE = 20.0   # seconds the PC keeps the screen after the deck disappeared (reload, network)
SPACES = ("normal", "large")


@dataclass
class Session:
    id: str
    agent: object
    deck: object | None
    live: bool = False
    info: dict = field(default_factory=dict)


class DisplayRelay:
    def __init__(self, hub, runtime_changed):
        self.hub = hub
        self.runtime_changed = runtime_changed
        self.session: Session | None = None
        self._grace: asyncio.TimerHandle | None = None

    # ------------------------------------------------------------ helpers
    @staticmethod
    def _capable(agent) -> bool:
        return "display" in (agent.info.get("features") or [])

    def agent_for(self, device: str | None = None):
        """The PC to use. Raises RuntimeError with a readable reason if there is none."""
        agents = self.hub.agents(device)
        if not agents:
            raise RuntimeError(t("Kein PC verbunden – läuft die RaspDeck-App?"))
        capable = sorted((a for a in agents if self._capable(a)), key=lambda a: a.id)
        if not capable:
            raise RuntimeError(t("Für den zweiten Bildschirm bitte die RaspDeck-App am PC aktualisieren"))
        return next((a for a in capable if a.info.get("display") == "ready"), capable[0])

    def _deck_for_action(self):
        """Buttons may be pressed on any deck or in the editor: prefer the deck on the Pi itself."""
        decks = [c for c in self.hub.clients if c.role == "deck" and not c.ws.closed]
        return max(decks, key=lambda c: (c.device is None, c.id), default=None)

    def publish(self):
        s = self.session
        self.hub.set_state("pc:display", {"on": True, "live": s.live, "text": t("Aktiv")} if s else None)

    def _clear(self):
        self.session = None
        if self._grace:
            self._grace.cancel()
            self._grace = None
        self.publish()

    async def _to_deck(self, s: Session, msg: dict):
        if s.deck is not None:
            await self.hub.send(s.deck, {"type": "display", "session": s.id, **msg})

    # ------------------------------------------------------------- action
    async def action(self, action: dict):
        """Button action {"type": "pc", "op": "display", "mode": "show" | "stop"}."""
        if action.get("mode") == "stop":
            await self.stop()
            return
        self.agent_for(action.get("device"))
        deck = self._deck_for_action()
        if deck is None:
            raise RuntimeError(t("Kein Deck verbunden"))
        # The deck knows the size of the picture (full screen or a field), so it starts the session.
        await self.hub.send(deck, {"type": "display", "op": "show", "device": action.get("device") or "any",
                                   "space": action.get("space") if action.get("space") in SPACES else "normal"})

    # ---------------------------------------------------------- lifecycle
    async def start(self, deck, msg: dict):
        try:
            agent = self.agent_for(msg.get("device"))
        except RuntimeError as exc:
            await self.hub.send(deck, {"type": "display", "op": "error", "error": str(exc)})
            return
        old = self.session
        if old and (old.agent is not agent or old.deck is not deck):
            await self.stop()
        try:
            aspect = max(0.2, min(5.0, float(msg.get("aspect") or 0)))
        except (TypeError, ValueError):
            aspect = 5 / 3
        s = Session(secrets.token_hex(6), agent, deck)
        self._clear()
        self.session = s
        self.publish()
        try:
            res = await self.hub.request_agent(agent, {
                "type": "display", "op": "start", "session": s.id, "aspect": round(aspect, 4),
                "space": msg.get("space") if msg.get("space") in SPACES else "normal"}, timeout=START_TIMEOUT)
        except (RuntimeError, asyncio.TimeoutError) as exc:
            if self.session is s:
                text = str(exc) or t("Der PC antwortet nicht")
                self._clear()
                await self.hub.send(agent, {"type": "display", "op": "stop", "session": s.id})
                await self._to_deck(s, {"op": "error", "error": text})
            return
        if self.session is not s:  # stopped or restarted meanwhile
            return
        s.live = True
        s.info = {k: res.get(k) for k in ("width", "height")} if isinstance(res, dict) else {}
        self.publish()
        await self._to_deck(s, {"op": "open", **s.info})

    async def stop(self, error: str | None = None):
        s = self.session
        if not s:
            return
        self._clear()
        await self.hub.send(s.agent, {"type": "display", "op": "stop", "session": s.id})
        await self._to_deck(s, {"op": "closed", "error": error})

    # ------------------------------------------------- connection changes
    async def deck_connected(self, deck):
        """The page was reloaded while the screen was on: carry on."""
        s = self.session
        if not s or s.deck is not None:
            return
        s.deck = deck
        if self._grace:
            self._grace.cancel()
            self._grace = None
        if s.live:
            await self._to_deck(s, {"op": "open", **s.info})

    def client_gone(self, client):
        s = self.session
        if not s:
            return
        if client is s.agent:
            self._clear()
            asyncio.ensure_future(self._to_deck(s, {"op": "closed", "error": t("Verbindung zum PC getrennt")}))
        elif client is s.deck:
            s.deck = None
            self._grace = asyncio.get_running_loop().call_later(
                DECK_GRACE, lambda: asyncio.ensure_future(self.stop()))

    # ----------------------------------------------------------- messages
    async def from_deck(self, deck, msg: dict):
        op, s = msg.get("op"), self.session
        if op == "start":
            await self.start(deck, msg)
            return
        if not s or s.deck is not deck or msg.get("session") != s.id:
            return
        if op == "stop":
            await self.stop()
        elif op == "signal" and isinstance(msg.get("data"), dict):
            data = self._reachable(s, deck, msg["data"])
            await self.hub.send(s.agent, {"type": "display", "op": "signal", "session": s.id, "data": data})
        elif op == "input":
            await self.hub.send(s.agent, {"type": "display", "op": "input", "session": s.id,
                                          **{k: msg.get(k) for k in ("kind", "x", "y", "dy")}})

    async def from_agent(self, agent, msg: dict):
        op, s = msg.get("op"), self.session
        if op == "status":
            agent.info["display"] = str(msg.get("status"))[:20]
            self.runtime_changed()
            return
        if not s or s.agent is not agent or msg.get("session") != s.id:
            return
        if op == "signal" and isinstance(msg.get("data"), dict):
            await self._to_deck(s, {"op": "signal", "data": msg["data"]})
        elif op == "ended":
            self._clear()
            await self._to_deck(s, {"op": "closed", "error": str(msg.get("error") or "")[:200] or None})

    @staticmethod
    def _reachable(s: Session, deck, data: dict) -> dict:
        """Chromium hides the Pi's address behind a random .local name that Windows often cannot
        resolve. If the deck runs on the Pi, use the address the PC is connected to anyway."""
        cand = data.get("candidate")
        ip = s.agent.info.get("serverIp")
        if not ip or not deck.info.get("local") or not isinstance(cand, dict):
            return data
        parts = str(cand.get("candidate") or "").split(" ")
        if len(parts) > 5 and parts[4].endswith(".local"):
            parts[4] = ip
            return {**data, "candidate": {**cand, "candidate": " ".join(parts)}}
        return data
