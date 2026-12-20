"""Announces the deck on the LAN (mDNS/Bonjour: _raspdeck._tcp) for the desktop app."""
from __future__ import annotations

import logging
import socket

from . import system

log = logging.getLogger(__name__)
SERVICE_TYPE = "_raspdeck._tcp.local."


class Announcer:
    def __init__(self, port: int, deck_id: str, name: str, version: str):
        self.port, self.deck_id, self.name, self.version = port, deck_id, name, version
        self._azc = None
        self._info = None

    async def start(self):
        try:
            from zeroconf import ServiceInfo
            from zeroconf.asyncio import AsyncZeroconf
        except ImportError:
            log.warning("zeroconf not installed – LAN discovery disabled")
            return
        ips = [ip for ip in system.ip_addresses() if not ip.startswith("127.")]
        if not ips:
            log.warning("no LAN address – LAN discovery disabled")
            return
        host = socket.gethostname()
        instance = f"{self.name} ({host})"[:60]
        self._info = ServiceInfo(
            SERVICE_TYPE,
            f"{instance}.{SERVICE_TYPE}",
            addresses=[socket.inet_aton(ip) for ip in ips],
            port=self.port,
            properties={"id": self.deck_id, "version": self.version, "name": self.name, "host": host},
            server=f"{host}.local.",
        )
        try:
            self._azc = AsyncZeroconf()
            await self._azc.async_register_service(self._info, allow_name_change=True)
            log.info("announced %s on %s:%s", instance, ips[0], self.port)
        except Exception as exc:  # noqa: BLE001
            log.warning("mDNS announcement failed: %s", exc)
            self._azc = None

    async def stop(self):
        if self._azc and self._info:
            try:
                await self._azc.async_unregister_service(self._info)
            finally:
                await self._azc.async_close()
