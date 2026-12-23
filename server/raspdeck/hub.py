"""WebSocket hub: connected decks, editors and PC agents, plus live button states."""
from __future__ import annotations

import asyncio
import itertools
import json
import logging
from dataclasses import dataclass, field
from typing import Any

from aiohttp import web

from .i18n import t

log = logging.getLogger(__name__)
_ids = itertools.count(1)


@dataclass(eq=False)
class Client:
    ws: web.WebSocketResponse
    role: str                      # deck | editor | agent
    device: dict | None = None     # paired device (None for the local deck)
    info: dict = field(default_factory=dict)
    id: int = field(default_factory=lambda: next(_ids))

    def describe(self) -> dict:
        return {
            "id": self.id,
            "role": self.role,
            "deviceId": self.device["id"] if self.device else None,
            "name": self.info.get("name") or (self.device or {}).get("name") or self.role,
            "platform": self.info.get("platform"),
            "version": self.info.get("version"),
            "display": self.info.get("display"),  # second screen: ready | missing | unsupported
        }


class Hub:
    def __init__(self):
        self.clients: set[Client] = set()
        self.states: dict[str, dict] = {}
        self._dirty_states: dict[str, dict] = {}
        self._flush_task: asyncio.Task | None = None
        self._pending: dict[str, asyncio.Future] = {}
        self.deck_view: dict = {}
        self.on_runtime_change = None  # set by the app

    # ------------------------------------------------------------ clients
    def add(self, client: Client):
        self.clients.add(client)
        if client.role == "agent":
            self._runtime_changed()

    def remove(self, client: Client):
        self.clients.discard(client)
        if client.role == "agent":
            self._runtime_changed()

    def _runtime_changed(self):
        if self.on_runtime_change:
            self.on_runtime_change()

    def agents(self, device_id: str | None = None) -> list[Client]:
        out = [c for c in self.clients if c.role == "agent"]
        if device_id and device_id != "any":
            out = [c for c in out if c.device and c.device["id"] == device_id]
        return out

    async def send(self, client: Client, msg: dict):
        if client.ws.closed:
            return
        try:
            await client.ws.send_str(json.dumps(msg, ensure_ascii=False))
        except (ConnectionResetError, RuntimeError) as exc:
            log.debug("send to %s failed: %s", client.id, exc)

    async def broadcast(self, msg: dict, roles: tuple[str, ...] | None = None,
                        exclude: Client | None = None):
        data = json.dumps(msg, ensure_ascii=False)
        targets = [c for c in list(self.clients)
                   if (roles is None or c.role in roles) and c is not exclude and not c.ws.closed]
        for c in targets:
            try:
                await c.ws.send_str(data)
            except (ConnectionResetError, RuntimeError):
                pass

    def broadcast_soon(self, msg: dict, roles: tuple[str, ...] | None = None):
        asyncio.ensure_future(self.broadcast(msg, roles))

    def send_soon(self, client: Client, msg: dict):
        asyncio.ensure_future(self.send(client, msg))

    # ---------------------------------------------------- live state cache
    def set_state(self, key: str, value: dict | None):
        if value is None:
            if key in self.states:
                del self.states[key]
                self._dirty_states[key] = None  # type: ignore[assignment]
        else:
            if self.states.get(key) == value:
                return
            self.states[key] = value
            self._dirty_states[key] = value
        if self._flush_task is None or self._flush_task.done():
            self._flush_task = asyncio.ensure_future(self._flush_states())

    def clear_states(self, prefix: str):
        for key in [k for k in self.states if k.startswith(prefix)]:
            self.set_state(key, None)

    async def _flush_states(self):
        await asyncio.sleep(0.05)  # coalesce bursts (e.g. HA startup)
        batch, self._dirty_states = self._dirty_states, {}
        if batch:
            await self.broadcast({"type": "states", "states": batch}, roles=("deck", "editor"))

    # ------------------------------------------------ agent request/response
    async def request_agent(self, agent: Client, payload: dict, timeout: float = 10.0) -> Any:
        req_id = f"r{next(_ids)}"
        fut: asyncio.Future = asyncio.get_running_loop().create_future()
        self._pending[req_id] = fut
        try:
            await self.send(agent, {**payload, "id": req_id})
            return await asyncio.wait_for(fut, timeout)
        finally:
            self._pending.pop(req_id, None)

    def resolve(self, req_id: str, ok: bool, result: Any = None, error: str | None = None):
        fut = self._pending.get(req_id)
        if fut and not fut.done():
            if ok:
                fut.set_result(result)
            else:
                fut.set_exception(RuntimeError(error or t("Fehler auf dem PC")))
