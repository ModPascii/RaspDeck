"""Weather for the deck widget from Open-Meteo (free, no API key)."""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import aiohttp

log = logging.getLogger(__name__)

GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
REFRESH = 15 * 60
RETRY = 2 * 60

# WMO weather code → (German, English, icon by day, icon by night)
CODES: dict[int, tuple[str, str, str, str]] = {
    0: ("Klar", "Clear", "weather-sunny", "weather-night"),
    1: ("Überwiegend klar", "Mainly clear", "weather-partly-cloudy", "weather-night-partly-cloudy"),
    2: ("Teilweise bewölkt", "Partly cloudy", "weather-partly-cloudy", "weather-night-partly-cloudy"),
    3: ("Bedeckt", "Overcast", "weather-cloudy", "weather-cloudy"),
    45: ("Nebel", "Fog", "weather-fog", "weather-fog"),
    48: ("Reifnebel", "Rime fog", "weather-fog", "weather-fog"),
    51: ("Leichter Niesel", "Light drizzle", "weather-partly-rainy", "weather-rainy"),
    53: ("Nieselregen", "Drizzle", "weather-rainy", "weather-rainy"),
    55: ("Starker Niesel", "Dense drizzle", "weather-rainy", "weather-rainy"),
    56: ("Gefrierender Niesel", "Freezing drizzle", "weather-snowy-rainy", "weather-snowy-rainy"),
    57: ("Gefrierender Niesel", "Freezing drizzle", "weather-snowy-rainy", "weather-snowy-rainy"),
    61: ("Leichter Regen", "Light rain", "weather-partly-rainy", "weather-rainy"),
    63: ("Regen", "Rain", "weather-rainy", "weather-rainy"),
    65: ("Starker Regen", "Heavy rain", "weather-pouring", "weather-pouring"),
    66: ("Gefrierender Regen", "Freezing rain", "weather-snowy-rainy", "weather-snowy-rainy"),
    67: ("Gefrierender Regen", "Freezing rain", "weather-snowy-rainy", "weather-snowy-rainy"),
    71: ("Leichter Schnee", "Light snow", "weather-partly-snowy", "weather-snowy"),
    73: ("Schneefall", "Snow", "weather-snowy", "weather-snowy"),
    75: ("Starker Schneefall", "Heavy snow", "weather-snowy-heavy", "weather-snowy-heavy"),
    77: ("Schneegriesel", "Snow grains", "weather-snowy", "weather-snowy"),
    80: ("Regenschauer", "Rain showers", "weather-partly-rainy", "weather-rainy"),
    81: ("Regenschauer", "Rain showers", "weather-rainy", "weather-rainy"),
    82: ("Heftige Schauer", "Violent showers", "weather-pouring", "weather-pouring"),
    85: ("Schneeschauer", "Snow showers", "weather-partly-snowy", "weather-snowy"),
    86: ("Starke Schneeschauer", "Heavy snow showers", "weather-snowy-heavy", "weather-snowy-heavy"),
    95: ("Gewitter", "Thunderstorm", "weather-lightning", "weather-lightning"),
    96: ("Gewitter mit Hagel", "Thunderstorm, hail", "weather-lightning-rainy", "weather-lightning-rainy"),
    99: ("Gewitter mit Hagel", "Thunderstorm, hail", "weather-hail", "weather-hail"),
}


def describe(code: Any, is_day: bool = True, lang: str = "de") -> tuple[str, str]:
    try:
        entry = CODES.get(int(code))
    except (TypeError, ValueError):
        entry = None
    if not entry:
        return ("–", "weather-cloudy")
    de, en, day, night = entry
    return (en if lang == "en" else de), (day if is_day else night)


def _r(v: Any) -> int | None:
    try:
        return int(round(float(v)))
    except (TypeError, ValueError):
        return None


def build_state(data: dict, place: str, lang: str = "de") -> dict:
    cur = data.get("current") or {}
    is_day = bool(cur.get("is_day", 1))
    text, icon = describe(cur.get("weather_code"), is_day, lang)
    temp = _r(cur.get("temperature_2m"))
    state: dict[str, Any] = {
        "on": False,
        "place": place,
        "temp": temp,
        "feels": _r(cur.get("apparent_temperature")),
        "humidity": _r(cur.get("relative_humidity_2m")),
        "wind": _r(cur.get("wind_speed_10m")),
        "code": cur.get("weather_code"),
        "desc": text,
        "icon": icon,
        "text": f"{temp} °" if temp is not None else "–",
        "updated": int(time.time()),
        "days": [],
    }
    daily = data.get("daily") or {}
    for i, day in enumerate(daily.get("time") or []):
        dtext, dicon = describe((daily.get("weather_code") or [None])[i], True, lang)

        def pick(key, i=i):
            values = daily.get(key) or []
            return _r(values[i]) if i < len(values) else None

        state["days"].append({"date": day, "icon": dicon, "desc": dtext, "max": pick("temperature_2m_max"),
                              "min": pick("temperature_2m_min"), "rain": pick("precipitation_probability_max")})
    return state


class Weather:
    def __init__(self, store, hub, session_factory, on_status=None):
        self.store = store
        self.hub = hub
        self._session_factory = session_factory
        self._task: asyncio.Task | None = None
        self._loc: tuple | None = None
        self._error: str | None = None
        self.on_status = on_status or (lambda: None)
        self.enabled = True  # False in tests without network

    @property
    def error(self) -> str | None:
        return self._error

    @error.setter
    def error(self, value: str | None):
        if value != self._error:
            self._error = value
            self.on_status()

    @property
    def location(self) -> dict | None:
        w = self.store.data["deck"].get("weather") or {}
        if isinstance(w, dict) and w.get("lat") is not None and w.get("lon") is not None:
            return w
        return None

    def _loc_key(self) -> tuple | None:
        loc = self.location
        return (round(float(loc["lat"]), 3), round(float(loc["lon"]), 3)) if loc else None

    def start(self):
        self.stop()
        self._loc = self._loc_key()
        if self._loc:
            self._task = asyncio.ensure_future(self._run())
        else:
            self.hub.set_state("weather", None)

    def stop(self):
        if self._task:
            self._task.cancel()
            self._task = None

    def config_changed(self):
        if self.enabled and self._loc_key() != self._loc:
            self.start()

    async def _run(self):
        while True:
            try:
                await self.refresh()
                await asyncio.sleep(REFRESH)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 – keep trying, show nothing new meanwhile
                self.error = str(exc) or exc.__class__.__name__
                log.info("weather update failed: %s", self.error)
                await asyncio.sleep(RETRY)

    async def refresh(self):
        loc = self.location
        if not loc:
            return
        params = {
            "latitude": loc["lat"], "longitude": loc["lon"], "timezone": "auto", "forecast_days": 4,
            "current": "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m",
            "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
        }
        async with self._session_factory().get(FORECAST_URL, params=params,
                                               timeout=aiohttp.ClientTimeout(total=15)) as resp:
            if resp.status != 200:
                raise RuntimeError(f"Open-Meteo antwortet mit HTTP {resp.status}")
            data = await resp.json(content_type=None)
        self.error = None
        lang = self.store.data["deck"].get("language", "de")
        self.hub.set_state("weather", build_state(data, str(loc.get("name") or ""), lang))

    async def search(self, query: str) -> list[dict]:
        query = query.strip()
        if len(query) < 2:
            return []
        lang = self.store.data["deck"].get("language", "de")
        params = {"name": query[:80], "count": 8, "language": lang, "format": "json"}
        async with self._session_factory().get(GEOCODE_URL, params=params,
                                               timeout=aiohttp.ClientTimeout(total=10)) as resp:
            if resp.status != 200:
                raise RuntimeError(f"Ortssuche antwortet mit HTTP {resp.status}")
            data = await resp.json(content_type=None)
        out = []
        for r in data.get("results") or []:
            out.append({"name": r.get("name"), "admin": r.get("admin1") or "", "country": r.get("country") or "",
                        "lat": r.get("latitude"), "lon": r.get("longitude")})
        return out
