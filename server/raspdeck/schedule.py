"""Schedules: night brightness and actions that run at fixed times (local time of the Pi)."""
from __future__ import annotations

import asyncio
import datetime as dt
import logging
import time
from typing import Any, Awaitable, Callable

from .controls import is_action

log = logging.getLogger(__name__)

# Minutes that are made up for when the loop was held up. A larger gap means that the clock was
# set (a Pi without RTC gets the time from the network after booting) – nothing is made up for then.
MAX_CATCH_UP = 5
POLL_SECONDS = 15


def _time(value: str) -> dt.time:
    return dt.time.fromisoformat(value)


def is_night(night: dict, now: dt.time) -> bool:
    if not night.get("enabled"):
        return False
    start, end = _time(night["start"]), _time(night["end"])
    if start <= end:
        return start <= now < end
    return now >= start or now < end


def due_at(entry: dict, after: dt.datetime, until: dt.datetime) -> dt.datetime | None:
    """The time at which the entry is due within (after, until], if any."""
    for day in sorted({after.date(), until.date()}):
        at = dt.datetime.combine(day, _time(entry["time"]))
        if after < at <= until and at.weekday() in entry["days"]:
            return at
    return None


class Scheduler:
    def __init__(self, store, run: Callable[[dict], Awaitable], on_night: Callable[[], Any],
                 on_status: Callable[[], Any]):
        self.store = store
        self.run = run
        self.on_night = on_night
        self.on_status = on_status
        self.tz: dt.tzinfo | None = None  # None = time zone of the system
        self.night = False
        self.override: int | None = None  # brightness changed by hand, until the night begins or ends
        self.results: dict[str, dict] = {}
        self._night_conf: dict | None = None
        self._minute: int | None = None
        self._ran: dict[str, dt.datetime] = {}
        self._loop_task: asyncio.Task | None = None
        self._tasks: set[asyncio.Task] = set()

    # --------------------------------------------------------- lifecycle
    def start(self):
        self._minute = int(time.time() // 60)
        self._update_night(self._local(time.time()))
        self._loop_task = asyncio.ensure_future(self._loop())

    def stop(self):
        for task in [self._loop_task, *self._tasks]:
            if task:
                task.cancel()

    async def _loop(self):
        while True:
            await asyncio.sleep(min(60 - time.time() % 60 + 0.05, POLL_SECONDS))
            try:
                if hasattr(time, "tzset"):
                    time.tzset()  # notices a changed time zone without a restart
                self.tick(time.time())
            except Exception:  # noqa: BLE001 – the clock must keep running
                log.exception("schedule tick failed")

    def _local(self, ts: float) -> dt.datetime:
        return dt.datetime.fromtimestamp(ts, self.tz).replace(tzinfo=None)

    # -------------------------------------------------------------- clock
    def tick(self, ts: float):
        # night first: an action at the same minute may set its own brightness
        if self._update_night(self._local(ts)):
            self.on_night()
            self.on_status()
        minute = int(ts // 60)
        last, self._minute = self._minute, minute
        if last is None or minute == last:
            return
        if 0 < minute - last <= MAX_CATCH_UP:
            # local time may skip an hour between two minutes (daylight saving)
            spans = [(self._local((m - 1) * 60), self._local(m * 60)) for m in range(last + 1, minute + 1)]
        else:
            now = self._local(minute * 60)
            spans = [(now - dt.timedelta(minutes=1), now)]
        for after, until in spans:
            for entry in self.store.data["schedules"]:
                if not entry["enabled"] or not is_action(entry["action"]):
                    continue
                at = due_at(entry, after, until)
                # the hour repeated in autumn must not run an entry twice
                if at and self._ran.get(entry["id"]) != at:
                    self._ran[entry["id"]] = at
                    task = asyncio.ensure_future(self._execute(entry))
                    self._tasks.add(task)
                    task.add_done_callback(self._tasks.discard)

    async def _execute(self, entry: dict):
        log.info("schedule %s (%s) runs", entry["id"], entry["time"])
        error = None
        try:
            await self.run(entry)
        except Exception as exc:  # noqa: BLE001 – shown in the editor
            error = str(exc) or exc.__class__.__name__
            log.warning("schedule %s failed: %s", entry["id"], error)
        self.results[entry["id"]] = {"ts": int(time.time()), "ok": error is None, "error": error}
        self.on_status()

    # -------------------------------------------------------------- night
    def _update_night(self, now: dt.datetime) -> bool:
        conf = self.store.data["deck"]["night"]
        night = is_night(conf, now.time())
        changed = night != self.night
        if changed or conf != self._night_conf:
            self.override = None
        self.night, self._night_conf = night, dict(conf)
        return changed

    def config_changed(self):
        if self._update_night(self._local(time.time())):
            self.on_status()
        ids = {e["id"] for e in self.store.data["schedules"]}
        self.results = {k: v for k, v in self.results.items() if k in ids}
        self._ran = {k: v for k, v in self._ran.items() if k in ids}

    def brightness(self) -> int:
        """The brightness that applies right now while the display is awake."""
        deck = self.store.data["deck"]
        if self.night:
            return self.override if self.override is not None else deck["night"]["brightness"]
        return int(deck.get("brightness", 80))

    def summary(self) -> dict:
        now = dt.datetime.now(self.tz).astimezone(self.tz)
        return {"night": self.night, "utcOffset": int(now.utcoffset().total_seconds() // 60),
                "results": self.results}
