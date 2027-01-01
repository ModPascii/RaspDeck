"""Executes button actions: Hue, Home Assistant, PC (via desktop app), webhooks, …"""
from __future__ import annotations

import asyncio
import json
import logging

import aiohttp

from . import system
from .i18n import t

log = logging.getLogger(__name__)


class ActionError(Exception):
    pass


class ActionRunner:
    def __init__(self, ctx):
        self.ctx = ctx  # the App (store, hub, hue, ha, session)

    async def run(self, action: dict | None, depth: int = 0):
        if not action or action.get("type") in (None, "none"):
            return
        if depth > 5:
            raise ActionError(t("Zu tief verschachtelte Multi-Aktion"))
        handler = getattr(self, f"_do_{action['type']}", None)
        if handler is None:
            raise ActionError(t("Unbekannter Aktionstyp: {type}", type=action["type"]))
        try:
            await handler(action, depth)
        except ActionError:
            raise
        except asyncio.TimeoutError as exc:
            raise ActionError(t("Zeitüberschreitung")) from exc
        except Exception as exc:  # noqa: BLE001 – report everything to the deck
            raise ActionError(str(exc) or exc.__class__.__name__) from exc

    # ------------------------------------------------------- navigation
    async def _do_page(self, action, depth):
        await self.ctx.hub.broadcast({"type": "nav", "page": action.get("page")}, roles=("deck",))

    async def _do_profile(self, action, depth):
        await self.ctx.hub.broadcast({"type": "nav", "profile": action.get("profile")}, roles=("deck",))

    # ---------------------------------------------------- integrations
    async def _do_hue(self, action, depth):
        await self.ctx.hue.command(action)

    async def _do_ha(self, action, depth):
        await self.ctx.ha.command(action)

    async def _do_obs(self, action, depth):
        await self.ctx.obs.action(action)

    async def _do_pc(self, action, depth):
        if action.get("op") == "display":
            await self.ctx.display.action(action)
            return
        hub = self.ctx.hub
        agents = hub.agents(action.get("device"))
        if not agents:
            raise ActionError(t("Kein PC verbunden – läuft die RaspDeck-App?"))
        if action.get("target") == "app" or action.get("op") == "output":
            # an older app would change the volume of the whole PC instead
            agents = [a for a in agents if "mixer" in (a.info.get("features") or [])]
            if not agents:
                raise ActionError(t("Dafür bitte die RaspDeck-App am PC aktualisieren"))
        results = await asyncio.gather(
            *(hub.request_agent(a, {"type": "pc", "action": action}) for a in agents),
            return_exceptions=True)
        errors = [r for r in results if isinstance(r, BaseException)]
        if errors and len(errors) == len(results):
            raise ActionError(str(errors[0]) or t("Fehler auf dem PC"))

    async def _do_http(self, action, depth):
        url = (action.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            raise ActionError(t("Webhook-URL muss mit http:// oder https:// beginnen"))
        method = (action.get("method") or "GET").upper()
        headers = action.get("headers") or {}
        if isinstance(headers, str):
            try:
                headers = json.loads(headers) if headers.strip() else {}
            except json.JSONDecodeError as exc:
                raise ActionError(t("Header sind kein gültiges JSON: {error}", error=exc)) from exc
        body = action.get("body") or None
        kwargs = {"headers": headers, "timeout": aiohttp.ClientTimeout(total=10)}
        if body and method not in ("GET", "HEAD"):
            kwargs["data"] = body.encode() if isinstance(body, str) else json.dumps(body).encode()
            if isinstance(body, str) and body.strip()[:1] in ("{", "[") and "Content-Type" not in headers:
                headers["Content-Type"] = "application/json"
        async with self.ctx.session().request(method, url, **kwargs) as resp:
            if resp.status >= 400:
                raise ActionError(t("Webhook antwortet mit HTTP {status}", status=resp.status))

    async def _do_multi(self, action, depth):
        for step in action.get("steps") or []:
            delay = int(step.get("delay") or 0)
            if delay > 0:
                await asyncio.sleep(min(delay, 60000) / 1000)
            try:
                await self.run(step.get("action"), depth + 1)
            except ActionError:
                if action.get("stopOnError"):
                    raise
                log.info("multi-action step failed, continuing", exc_info=True)

    async def _do_delay(self, action, depth):
        await asyncio.sleep(min(int(action.get("ms") or 0), 60000) / 1000)

    # ------------------------------------------------------------ deck
    async def _do_deck(self, action, depth):
        store, hub = self.ctx.store, self.ctx.hub
        op = action.get("op")
        if op in ("brightness_up", "brightness_down", "brightness_set"):
            cur = self.ctx.schedule.brightness()
            if op == "brightness_set":
                new = int(action.get("value", 80))
            else:
                step = int(action.get("value") or 15)
                new = cur + step if op == "brightness_up" else cur - step
            if self.ctx.schedule.night:
                await self.ctx.set_brightness(new)
                return
            new = max(5, min(100, new))
            store.patch({"deck": {"brightness": new}})
            system.set_backlight(new)
        elif op in ("sleep", "info", "reload"):
            await hub.broadcast({"type": op}, roles=("deck",))
        else:
            raise ActionError(t("Unbekannte Deck-Aktion: {op}", op=op))
