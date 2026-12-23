"""Calendar widget: reads iCal feeds (Google, Outlook, iCloud, Nextcloud …) and expands the
upcoming events, including the common recurrence rules."""
from __future__ import annotations

import asyncio
import calendar as _cal
import datetime as dt
import logging
import re
import secrets
import time
from typing import Any, Iterator
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import aiohttp

from .i18n import t

log = logging.getLogger(__name__)

REFRESH = 15 * 60
RETRY = 3 * 60
WINDOW_DAYS = 14
MAX_EVENTS = 40
MAX_BYTES = 8 * 1024 * 1024
WEEKDAYS = {"MO": 0, "TU": 1, "WE": 2, "TH": 3, "FR": 4, "SA": 5, "SU": 6}

# Outlook/Exchange use Windows zone names.
WINDOWS_ZONES = {
    "W. Europe Standard Time": "Europe/Berlin", "Central Europe Standard Time": "Europe/Budapest",
    "Central European Standard Time": "Europe/Warsaw", "Romance Standard Time": "Europe/Paris",
    "GMT Standard Time": "Europe/London", "Greenwich Standard Time": "Atlantic/Reykjavik",
    "E. Europe Standard Time": "Europe/Chisinau", "FLE Standard Time": "Europe/Kiev",
    "GTB Standard Time": "Europe/Bucharest", "Russian Standard Time": "Europe/Moscow",
    "Eastern Standard Time": "America/New_York", "Central Standard Time": "America/Chicago",
    "Mountain Standard Time": "America/Denver", "Pacific Standard Time": "America/Los_Angeles",
    "UTC": "UTC", "Coordinated Universal Time": "UTC",
}


class CalendarError(Exception):
    pass


# --------------------------------------------------------------- parsing
def _unfold(text: str) -> list[str]:
    lines: list[str] = []
    for raw in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        if raw[:1] in (" ", "\t") and lines:
            lines[-1] += raw[1:]
        elif raw:
            lines.append(raw)
    return lines


def _split_prop(line: str) -> tuple[str, dict[str, str], str]:
    # NAME;PARAM=a;PARAM2="b:c":value – colons inside quotes belong to the params
    in_q = False
    for i, ch in enumerate(line):
        if ch == '"':
            in_q = not in_q
        elif ch == ":" and not in_q:
            head, value = line[:i], line[i + 1:]
            break
    else:
        return line.upper(), {}, ""
    parts = head.split(";")
    params = {}
    for p in parts[1:]:
        if "=" in p:
            k, v = p.split("=", 1)
            params[k.upper()] = v.strip('"')
    return parts[0].upper(), params, value


def _unescape(v: str) -> str:
    return re.sub(r"\\([nN,;\\])", lambda m: "\n" if m.group(1) in "nN" else m.group(1), v)


def _zone(tzid: str | None, local: dt.tzinfo) -> dt.tzinfo:
    if not tzid:
        return local
    tzid = tzid.strip().strip('"')
    name = WINDOWS_ZONES.get(tzid, tzid)
    # some exporters prefix the zone (e.g. "/mozilla.org/20050126_1/Europe/Berlin")
    for candidate in (name, "/".join(name.split("/")[-2:])):
        try:
            return ZoneInfo(candidate)
        except (ZoneInfoNotFoundError, ValueError):
            continue
    return local


def _parse_dt(value: str, params: dict, local: dt.tzinfo) -> dt.datetime | dt.date | None:
    value = value.strip()
    try:
        if params.get("VALUE") == "DATE" or re.fullmatch(r"\d{8}", value):
            return dt.date(int(value[:4]), int(value[4:6]), int(value[6:8]))
        m = re.fullmatch(r"(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?", value)
        if not m:
            return None
        y, mo, d, h, mi, s, z = m.groups()
        naive = dt.datetime(int(y), int(mo), int(d), int(h), int(mi), int(s or 0))
        if z:
            return naive.replace(tzinfo=dt.timezone.utc)
        return naive.replace(tzinfo=_zone(params.get("TZID"), local))
    except ValueError:
        return None


def _parse_duration(v: str) -> dt.timedelta | None:
    m = re.fullmatch(r"([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?", v.strip())
    if not m:
        return None
    sign, w, d, h, mi, s = m.groups()
    td = dt.timedelta(weeks=int(w or 0), days=int(d or 0), hours=int(h or 0), minutes=int(mi or 0), seconds=int(s or 0))
    return -td if sign == "-" else td


def parse_ics(text: str, local: dt.tzinfo) -> list[dict]:
    events: list[dict] = []
    cur: dict | None = None
    depth = 0  # VALARM etc. inside VEVENT
    for line in _unfold(text):
        name, params, value = _split_prop(line)
        if name == "BEGIN":
            if value.upper() == "VEVENT" and cur is None:
                cur = {"exdates": set()}
            elif cur is not None:
                depth += 1
            continue
        if name == "END":
            if cur is not None and depth:
                depth -= 1
            elif cur is not None and value.upper() == "VEVENT":
                if cur.get("start") is not None:
                    events.append(cur)
                cur = None
            continue
        if cur is None or depth:
            continue
        if name == "SUMMARY":
            cur["title"] = _unescape(value)
        elif name == "LOCATION":
            cur["location"] = _unescape(value)
        elif name == "UID":
            cur["uid"] = value
        elif name == "STATUS":
            cur["status"] = value.upper()
        elif name == "DTSTART":
            cur["start"] = _parse_dt(value, params, local)
        elif name == "DTEND":
            cur["end"] = _parse_dt(value, params, local)
        elif name == "DURATION":
            cur["duration"] = _parse_duration(value)
        elif name == "RRULE":
            cur["rrule"] = {k.upper(): v for k, v in (p.split("=", 1) for p in value.split(";") if "=" in p)}
        elif name == "EXDATE":
            for part in value.split(","):
                d = _parse_dt(part, params, local)
                if d is not None:
                    cur["exdates"].add(_instant_key(d))
        elif name == "RECURRENCE-ID":
            cur["recurrence_id"] = _parse_dt(value, params, local)
    return events


def _instant_key(d: dt.date | dt.datetime) -> Any:
    if isinstance(d, dt.datetime):
        return d.astimezone(dt.timezone.utc).replace(tzinfo=None)
    return d


# ------------------------------------------------------------- recurrence
def _add_months(d: dt.date, months: int) -> tuple[int, int]:
    idx = d.year * 12 + d.month - 1 + months
    return idx // 12, idx % 12 + 1


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> int | None:
    days = [d for d in range(1, _cal.monthrange(year, month)[1] + 1) if dt.date(year, month, d).weekday() == weekday]
    if not days:
        return None
    try:
        return days[n - 1] if n > 0 else days[n]
    except IndexError:
        return None


def _byday(rule: dict) -> list[tuple[int, int]]:
    out = []
    for part in (rule.get("BYDAY") or "").split(","):
        m = re.fullmatch(r"([+-]?\d+)?(MO|TU|WE|TH|FR|SA|SU)", part.strip().upper())
        if m:
            out.append((int(m.group(1) or 0), WEEKDAYS[m.group(2)]))
    return out


def _occurrence_dates(start: dt.date, rule: dict, horizon: dt.date,
                      skip_to: dt.date | None = None) -> Iterator[dt.date]:
    """Dates of a recurring event in order up to the horizon. Without COUNT the caller may
    pass skip_to: whole periods before it are jumped over (old daily events)."""
    freq = (rule.get("FREQ") or "").upper()
    try:
        interval = max(1, int(rule.get("INTERVAL") or 1))
    except ValueError:
        interval = 1
    byday = _byday(rule)
    bymonthday = [int(x) for x in (rule.get("BYMONTHDAY") or "").split(",") if re.fullmatch(r"-?\d+", x.strip())]
    gap_days = (skip_to - start).days if skip_to and skip_to > start else 0
    if freq == "DAILY":
        d = start + dt.timedelta(days=(gap_days // interval) * interval)
        while d <= horizon:
            if not byday or d.weekday() in {w for _, w in byday}:
                yield d
            d += dt.timedelta(days=interval)
    elif freq == "WEEKLY":
        weekdays = sorted({w for _, w in byday}) or [start.weekday()]
        week = start - dt.timedelta(days=start.weekday())
        week += dt.timedelta(weeks=max(0, gap_days // 7 // interval - 1) * interval)
        while week <= horizon:
            for wd in weekdays:
                d = week + dt.timedelta(days=wd)
                if start <= d <= horizon:
                    yield d
            week += dt.timedelta(weeks=interval)
    elif freq == "MONTHLY":
        k = max(0, gap_days // 31 // interval - 1)
        while True:
            y, m = _add_months(start, k * interval)
            if dt.date(y, m, 1) > horizon:
                break
            last = _cal.monthrange(y, m)[1]
            days: list[int] = []
            if byday:
                for n, wd in byday:
                    if n:
                        day = _nth_weekday(y, m, wd, n)
                        if day:
                            days.append(day)
                    else:
                        days += [d for d in range(1, last + 1) if dt.date(y, m, d).weekday() == wd]
            elif bymonthday:
                days = [d if d > 0 else last + 1 + d for d in bymonthday]
            else:
                days = [start.day]
            for day in sorted(set(days)):
                if 1 <= day <= last:
                    d = dt.date(y, m, day)
                    if start <= d <= horizon:
                        yield d
            k += 1
    elif freq == "YEARLY":
        k = max(0, gap_days // 366 // interval - 1)
        while True:
            y = start.year + k * interval
            if y > horizon.year:
                break
            try:
                d = dt.date(y, start.month, start.day)
            except ValueError:  # 29 February
                d = None
            if d and start <= d <= horizon:
                yield d
            k += 1
    else:
        yield start


def expand(ev: dict, win_start: dt.datetime, win_end: dt.datetime, local: dt.tzinfo) -> Iterator[dict]:
    start = ev["start"]
    all_day = not isinstance(start, dt.datetime)
    end = ev.get("end")
    if end is None or type(end) is not type(start):
        dur = ev.get("duration") or (dt.timedelta(days=1) if all_day else dt.timedelta(0))
    else:
        dur = end - start
    rule = ev.get("rrule")
    if not rule:
        candidates: Iterator[dt.date] = iter([start if all_day else start.date()])
        count, until = None, None
    else:
        horizon = win_end.astimezone(local).date() + dt.timedelta(days=1)
        count = int(rule["COUNT"]) if str(rule.get("COUNT", "")).isdigit() else None
        until = _parse_dt(rule["UNTIL"], {}, start.tzinfo if not all_day else local) if rule.get("UNTIL") else None
        skip_to = None if count is not None else (win_start.astimezone(local).date() - dt.timedelta(days=7))
        candidates = _occurrence_dates(start if all_day else start.date(), rule, horizon, skip_to)
    n = 0
    for i, day in enumerate(candidates):
        if i > 5000:
            break
        if all_day:
            occ: dt.date | dt.datetime = day
        else:
            occ = dt.datetime.combine(day, start.timetz().replace(tzinfo=None)).replace(tzinfo=start.tzinfo)
        if until is not None:
            if isinstance(until, dt.datetime) and isinstance(occ, dt.datetime) and occ > until:
                break
            if not isinstance(until, dt.datetime) and (occ if all_day else occ.date()) > until:
                break
            if isinstance(until, dt.datetime) and all_day and occ > until.date():
                break
        n += 1
        if count is not None and n > count:
            break
        if _instant_key(occ) in ev["exdates"]:
            continue
        if all_day:
            s = dt.datetime.combine(occ, dt.time(), local)
            e = s + (dur if dur.total_seconds() > 0 else dt.timedelta(days=1))
        else:
            s = occ
            e = occ + dur
        if e <= win_start and not (s >= win_start):
            continue
        if s >= win_end:
            if rule:
                break
            continue
        yield {"start": s, "end": e, "allDay": all_day, "date": occ.isoformat() if all_day else None, "occ": occ}


def upcoming(events: list[dict], now: dt.datetime, local: dt.tzinfo, days: int = WINDOW_DAYS) -> list[dict]:
    today = dt.datetime.combine(now.astimezone(local).date(), dt.time(), local)
    win_start, win_end = max(today, now - dt.timedelta(hours=12)), today + dt.timedelta(days=days)
    overrides = {(e.get("uid"), _instant_key(e["recurrence_id"])) for e in events if e.get("recurrence_id") is not None}
    out = []
    for ev in events:
        if ev.get("status") == "CANCELLED" and not ev.get("recurrence_id"):
            continue
        for inst in expand(ev, win_start, win_end, local):
            if inst["end"] <= now and not inst["allDay"]:
                continue
            if inst["allDay"] and inst["end"] <= today:
                continue
            if not ev.get("recurrence_id") and ev.get("rrule") and (ev.get("uid"), _instant_key(inst["occ"])) in overrides:
                continue
            if ev.get("status") == "CANCELLED":
                continue
            out.append({"title": (ev.get("title") or t("(ohne Titel)"))[:120], "location": (ev.get("location") or "")[:120],
                        "start": int(inst["start"].timestamp() * 1000), "end": int(inst["end"].timestamp() * 1000),
                        "allDay": inst["allDay"], "date": inst["date"]})
    out.sort(key=lambda e: (e["start"], not e["allDay"], e["title"]))
    return out


# ---------------------------------------------------------------- service
class Calendars:
    """integrations.calendar = {"feeds": [{"id", "name", "url", "color"}]} – URLs are secret."""

    def __init__(self, store, hub, session_factory, on_status=None):
        self.store = store
        self.hub = hub
        self._session_factory = session_factory
        self._task: asyncio.Task | None = None
        self.status: dict[str, dict] = {}
        self.on_status = on_status or (lambda: None)  # editor shows per-feed status live

    @property
    def feeds(self) -> list[dict]:
        conf = self.store.data["integrations"].setdefault("calendar", {"feeds": []})
        return [f for f in conf.get("feeds") or [] if isinstance(f, dict) and f.get("url")]

    def start(self):
        self.stop()
        if self.feeds:
            self._task = asyncio.ensure_future(self._run())
        else:
            self.hub.set_state("calendar", None)

    def stop(self):
        if self._task:
            self._task.cancel()
            self._task = None

    def summary(self) -> dict:
        return {"feeds": self.status}

    @staticmethod
    def _local() -> dt.tzinfo:
        return dt.datetime.now().astimezone().tzinfo or dt.timezone.utc

    async def fetch(self, url: str) -> str:
        url = url.strip()
        if url.lower().startswith("webcal://"):
            url = "https://" + url[9:]
        if not url.lower().startswith(("http://", "https://")):
            raise CalendarError(t("Die Kalender-Adresse muss mit https:// oder webcal:// beginnen"))
        async with self._session_factory().get(url, timeout=aiohttp.ClientTimeout(total=20)) as resp:
            if resp.status != 200:
                raise CalendarError(t("Kalender antwortet mit HTTP {status}", status=resp.status))
            body = await resp.content.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise CalendarError(t("Kalender ist zu groß"))
        text = body.decode("utf-8", errors="replace")
        if "BEGIN:VCALENDAR" not in text[:2000].upper():
            raise CalendarError(t("Das ist keine iCal-Adresse (BEGIN:VCALENDAR fehlt)"))
        return text

    async def test(self, url: str) -> dict:
        try:
            text = await self.fetch(url)
        except (CalendarError, aiohttp.ClientError, asyncio.TimeoutError, OSError) as exc:
            return {"ok": False, "error": str(exc) or exc.__class__.__name__}
        local = self._local()
        events = parse_ics(text, local)
        return {"ok": True, "events": len(events),
                "upcoming": len(upcoming(events, dt.datetime.now(local), local))}

    async def _run(self):
        while True:
            ok = await self.refresh()
            await asyncio.sleep(REFRESH if ok else RETRY)

    async def refresh(self) -> bool:
        local = self._local()
        now = dt.datetime.now(local)
        items: list[dict] = []
        all_ok = True
        for feed in self.feeds:
            fid = feed.get("id") or ""
            try:
                text = await self.fetch(feed["url"])
                found = upcoming(parse_ics(text, local), now, local)
                for e in found:
                    e["calendar"] = str(feed.get("name") or "")[:40]
                    e["color"] = feed.get("color") or ""
                items += found
                self.status[fid] = {"ok": True, "count": len(found), "time": int(time.time())}
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 – one broken feed must not hide the others
                all_ok = False
                self.status[fid] = {"ok": False, "error": str(exc) or exc.__class__.__name__, "time": int(time.time())}
                log.info("calendar %s failed: %s", feed.get("name"), exc)
        items.sort(key=lambda e: (e["start"], not e["allDay"], e["title"]))
        self.hub.set_state("calendar", {"on": False, "events": items[:MAX_EVENTS], "updated": int(time.time()),
                                        "text": items[0]["title"] if items else "–"})
        self.on_status()
        return all_ok

    def save(self, feeds_in: list) -> list[dict]:
        """Replaces the feed list. A feed without "url" keeps its stored URL."""
        old = {f.get("id"): f for f in self.store.data["integrations"].get("calendar", {}).get("feeds") or []}
        feeds = []
        for f in feeds_in if isinstance(feeds_in, list) else []:
            if not isinstance(f, dict):
                continue
            fid = str(f.get("id") or secrets.token_hex(4))[:20]
            url = str(f.get("url") or old.get(fid, {}).get("url") or "").strip()
            if not url:
                continue
            feeds.append({"id": fid, "name": str(f.get("name") or t("Kalender"))[:40], "url": url,
                          "color": str(f.get("color") or "")[:9]})
        self.store.data["integrations"]["calendar"] = {"feeds": feeds[:10]}
        self.status = {k: v for k, v in self.status.items() if k in {f["id"] for f in feeds}}
        self.on_status()
        self.store.changed()
        self.start()
        return feeds
