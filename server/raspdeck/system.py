"""Raspberry Pi specifics: display backlight and system information."""
from __future__ import annotations

import logging
import os
import pathlib
import platform
import socket
import time

log = logging.getLogger(__name__)
BACKLIGHT_ROOT = pathlib.Path(os.environ.get("RASPDECK_BACKLIGHT", "/sys/class/backlight"))
_BOOT = time.time()


def _backlight_dir() -> pathlib.Path | None:
    try:
        dirs = sorted(p for p in BACKLIGHT_ROOT.iterdir() if (p / "brightness").exists())
    except OSError:
        return None
    return dirs[0] if dirs else None


def backlight_available() -> bool:
    return _backlight_dir() is not None


def set_backlight(percent: int) -> bool:
    """Sets the display backlight (0–100 %). Returns False if not supported."""
    d = _backlight_dir()
    if not d:
        return False
    try:
        max_b = int((d / "max_brightness").read_text().strip() or 255)
        value = round(max_b * max(0, min(100, percent)) / 100)
        if percent > 0:
            value = max(1, value)
        (d / "brightness").write_text(str(value))
        bl_power = d / "bl_power"
        if bl_power.exists():
            bl_power.write_text("4" if percent == 0 else "0")
        return True
    except OSError as exc:
        log.warning("Backlight not writable (%s) – is the udev rule installed?", exc)
        return False


def _read(path: str) -> str | None:
    try:
        return pathlib.Path(path).read_text(errors="ignore").strip().strip("\x00")
    except OSError:
        return None


def ip_addresses() -> list[str]:
    ips: list[str] = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ips.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in ips and not ip.startswith("127."):
                ips.append(ip)
    except OSError:
        pass
    return ips


def info() -> dict:
    temp = _read("/sys/class/thermal/thermal_zone0/temp")
    mem_total = mem_avail = None
    meminfo = _read("/proc/meminfo") or ""
    for line in meminfo.splitlines():
        if line.startswith("MemTotal:"):
            mem_total = int(line.split()[1]) // 1024
        elif line.startswith("MemAvailable:"):
            mem_avail = int(line.split()[1]) // 1024
    uptime = _read("/proc/uptime")
    try:
        load = os.getloadavg()[0]
    except OSError:
        load = None
    return {
        "hostname": socket.gethostname(),
        "ips": ip_addresses(),
        "model": _read("/proc/device-tree/model") or platform.machine(),
        "os": _os_name(),
        "python": platform.python_version(),
        "cpuTemp": round(int(temp) / 1000, 1) if temp and temp.isdigit() else None,
        "memTotalMb": mem_total,
        "memAvailMb": mem_avail,
        "load": round(load, 2) if load is not None else None,
        "uptime": int(float(uptime.split()[0])) if uptime else int(time.time() - _BOOT),
        "backlight": backlight_available(),
    }


def _os_name() -> str:
    txt = _read("/etc/os-release") or ""
    for line in txt.splitlines():
        if line.startswith("PRETTY_NAME="):
            return line.split("=", 1)[1].strip('"')
    return platform.platform()
