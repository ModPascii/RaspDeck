"""Self-update from GitHub Releases with automatic rollback.

Managed layout (created by pi/install.sh):

    /opt/raspdeck/releases/<version>/   unpacked release
    /opt/raspdeck/current -> releases/<version>
    /opt/raspdeck/venv/                 shared virtualenv
    /opt/raspdeck/bin/raspdeck-launch   systemd entry point (handles rollback)
    $RASPDECK_DATA/update-state.json    trial marker written before a switch
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import pathlib
import re
import shutil
import signal
import tarfile
import tempfile
import time

import aiohttp

from . import DATA_DIR, GITHUB_REPO, INSTALL_HOME
from .i18n import t

log = logging.getLogger(__name__)
API = os.environ.get("RASPDECK_UPDATE_API", "https://api.github.com") + "/repos/{repo}/releases?per_page=10"


def parse_version(v: str) -> tuple:
    """'1.2.3-beta.4' → (1, 2, 3, 0, 'beta', 4); final releases sort after pre-releases."""
    v = v.strip().lstrip("vV")
    m = re.match(r"^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.]+))?", v)
    if not m:
        return (0, 0, 0, 0)
    major, minor, patch, pre = int(m[1]), int(m[2]), int(m[3]), m[4]
    if not pre:
        return (major, minor, patch, 1)
    parts = tuple(int(p) if p.isdigit() else p for p in pre.split("."))
    return (major, minor, patch, 0) + parts


def is_newer(candidate: str, current: str) -> bool:
    try:
        return parse_version(candidate) > parse_version(current)
    except TypeError:
        return candidate != current


def _safe_extract(tar: tarfile.TarFile, dest: pathlib.Path):
    dest = dest.resolve()
    for member in tar.getmembers():
        target = (dest / member.name).resolve()
        if not str(target).startswith(str(dest) + os.sep) and target != dest:
            raise RuntimeError(t("Unsicherer Pfad im Archiv: {name}", name=member.name))
        if member.issym() or member.islnk():
            link = (target.parent / member.linkname).resolve()
            if not str(link).startswith(str(dest)):
                raise RuntimeError(t("Unsicherer Link im Archiv: {name}", name=member.name))
    if hasattr(tarfile, "data_filter"):
        tar.extractall(dest, filter="data")
    else:  # Python < 3.11.4 – members validated above
        tar.extractall(dest)  # noqa: S202


class Updater:
    def __init__(self, store, hub, session_factory, version: str):
        self.store = store
        self.hub = hub
        self._session_factory = session_factory
        self.version = version
        self.home = pathlib.Path(INSTALL_HOME) if INSTALL_HOME else None
        self.state_file = DATA_DIR / "update-state.json"
        self.status: dict = {
            "current": version,
            "latest": None,
            "available": False,
            "notes": "",
            "publishedAt": None,
            "state": "idle",
            "progress": 0,
            "error": None,
            "lastCheck": None,
            "managed": self.managed,
            "rolledBack": self.rolled_back_from(),
        }
        self._release: dict | None = None
        self._lock = asyncio.Lock()
        self._task: asyncio.Task | None = None

    @property
    def managed(self) -> bool:
        return bool(self.home and (self.home / "releases").is_dir() and (self.home / "venv").is_dir())

    def _set(self, **kw):
        self.status.update(kw)
        self.hub.broadcast_soon({"type": "update", "update": self.status})

    # -------------------------------------------------------------- check
    async def check(self) -> dict:
        prefs = self.store.data.get("updates", {})
        self._set(state="checking", error=None)
        try:
            session = self._session_factory()
            headers = {"Accept": "application/vnd.github+json", "User-Agent": "RaspDeck-Updater"}
            async with session.get(API.format(repo=GITHUB_REPO), headers=headers,
                                   timeout=aiohttp.ClientTimeout(total=15)) as resp:
                if resp.status != 200:
                    raise RuntimeError(t("GitHub antwortet mit {status}", status=resp.status))
                releases = await resp.json()
            best = None
            for rel in releases:
                if rel.get("draft") or (rel.get("prerelease") and not prefs.get("prerelease")):
                    continue
                ver = rel["tag_name"].lstrip("vV")
                asset = next((a for a in rel.get("assets", [])
                              if a["name"] == f"raspdeck-pi-{ver}.tar.gz"), None)
                if not asset:
                    continue
                if best is None or is_newer(ver, best[0]):
                    best = (ver, rel, asset)
            if best is None:
                self._release = None
                self._set(state="idle", latest=None, available=False, lastCheck=int(time.time()))
            else:
                ver, rel, asset = best
                sha_asset = next((a for a in rel.get("assets", [])
                                  if a["name"] == asset["name"] + ".sha256"), None)
                self._release = {"version": ver, "url": asset["browser_download_url"],
                                 "size": asset.get("size", 0),
                                 "sha_url": sha_asset["browser_download_url"] if sha_asset else None}
                self._set(state="idle", latest=ver, available=is_newer(ver, self.version),
                          notes=(rel.get("body") or "")[:4000], publishedAt=rel.get("published_at"),
                          lastCheck=int(time.time()))
        except Exception as exc:  # noqa: BLE001
            log.warning("update check failed: %s", exc)
            self._set(state="error", error=t("Prüfung fehlgeschlagen: {error}", error=exc), lastCheck=int(time.time()))
        return self.status

    # ------------------------------------------------------------ install
    async def install(self) -> dict:
        if not self.managed:
            raise RuntimeError(t("Updates sind nur in einer mit install.sh installierten Version möglich"))
        async with self._lock:
            if not self._release:
                await self.check()
            rel = self._release
            if not rel or not is_newer(rel["version"], self.version):
                raise RuntimeError(t("Kein neueres Update verfügbar"))
            try:
                await self._install(rel)
            except Exception as exc:  # noqa: BLE001
                log.exception("update failed")
                self._set(state="error", error=t("Update fehlgeschlagen: {error}", error=exc), progress=0)
                raise
        return self.status

    async def _install(self, rel: dict):
        assert self.home
        ver = rel["version"]
        releases = self.home / "releases"
        self._set(state="downloading", progress=0, error=None)
        session = self._session_factory()
        tmpdir = pathlib.Path(tempfile.mkdtemp(prefix="raspdeck-update-"))
        archive = tmpdir / f"raspdeck-pi-{ver}.tar.gz"
        try:
            sha = hashlib.sha256()
            async with session.get(rel["url"], timeout=aiohttp.ClientTimeout(total=600)) as resp:
                resp.raise_for_status()
                total = int(resp.headers.get("Content-Length") or rel.get("size") or 0)
                done = 0
                last_pct = -1
                with archive.open("wb") as fh:
                    async for chunk in resp.content.iter_chunked(64 * 1024):
                        fh.write(chunk)
                        sha.update(chunk)
                        done += len(chunk)
                        pct = int(done * 100 / total) if total else 0
                        if pct != last_pct and pct % 5 == 0:
                            last_pct = pct
                            self._set(progress=pct)
            if rel.get("sha_url"):
                async with session.get(rel["sha_url"], timeout=aiohttp.ClientTimeout(total=30)) as resp:
                    expected = (await resp.text()).split()[0].strip().lower()
                if expected != sha.hexdigest():
                    raise RuntimeError(t("Prüfsumme stimmt nicht – Download beschädigt"))

            self._set(state="installing", progress=100)
            target = releases / ver
            partial = releases / f"{ver}.partial"
            shutil.rmtree(partial, ignore_errors=True)
            partial.mkdir(parents=True)

            def extract():
                with tarfile.open(archive, "r:gz") as tar:
                    _safe_extract(tar, partial)
            await asyncio.get_running_loop().run_in_executor(None, extract)
            if not (partial / "server" / "raspdeck").is_dir():
                raise RuntimeError(t("Archiv enthält keinen RaspDeck-Server"))

            pip = self.home / "venv" / "bin" / "pip"
            proc = await asyncio.create_subprocess_exec(
                str(pip), "install", "--disable-pip-version-check", "-q", "-r",
                str(partial / "server" / "requirements.txt"),
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
            out, _ = await proc.communicate()
            if proc.returncode != 0:
                raise RuntimeError(t("Abhängigkeiten konnten nicht installiert werden: {error}",
                                     error=out.decode(errors="replace")[-400:]))

            shutil.rmtree(target, ignore_errors=True)
            partial.rename(target)
            bin_dir = self.home / "bin"
            bin_dir.mkdir(exist_ok=True)
            for script in ("raspdeck-launch", "raspdeck-kiosk"):
                src = target / "pi" / script
                if src.exists():
                    tmp = bin_dir / f".{script}.new"
                    shutil.copy2(src, tmp)
                    os.chmod(tmp, 0o755)
                    os.replace(tmp, bin_dir / script)

            current = self.home / "current"
            previous = os.readlink(current) if current.is_symlink() else None
            self.state_file.write_text(json.dumps({
                "previous": previous, "target": str(target), "version": ver,
                "from": self.version, "attempts": 0, "time": int(time.time())}))
            link_tmp = self.home / ".current.new"
            if link_tmp.is_symlink() or link_tmp.exists():
                link_tmp.unlink()
            os.symlink(target, link_tmp)
            os.replace(link_tmp, current)
            (DATA_DIR / "update-rollback.json").unlink(missing_ok=True)
            self._prune(keep={target.name, pathlib.Path(previous).name if previous else ""})
        finally:
            shutil.rmtree(tmpdir, ignore_errors=True)

        self._set(state="restarting")
        log.info("update to %s installed – restarting", ver)
        asyncio.get_running_loop().call_later(1.5, self.restart)

    @staticmethod
    def restart():
        """systemd (Restart=always) brings the service back up with the new version."""
        os.kill(os.getpid(), signal.SIGTERM)

    def _prune(self, keep: set[str]):
        assert self.home
        for d in (self.home / "releases").iterdir():
            if d.is_dir() and d.name not in keep and not d.name.endswith(".partial"):
                shutil.rmtree(d, ignore_errors=True)

    # --------------------------------------------------------------- boot
    def confirm_boot(self):
        """Called after the server ran stable for a while: the update is final."""
        if self.state_file.exists():
            try:
                state = json.loads(self.state_file.read_text())
                log.info("update to %s confirmed", state.get("version"))
            except (OSError, json.JSONDecodeError):
                pass
            self.state_file.unlink(missing_ok=True)

    def rolled_back_from(self) -> str | None:
        marker = DATA_DIR / "update-rollback.json"
        if marker.exists():
            try:
                return json.loads(marker.read_text()).get("version")
            except (OSError, json.JSONDecodeError):
                return None
        return None

    # --------------------------------------------------------------- loop
    def start(self):
        self._task = asyncio.ensure_future(self._loop())

    def stop(self):
        if self._task:
            self._task.cancel()

    async def _loop(self):
        await asyncio.sleep(30)
        self.confirm_boot()
        while True:
            prefs = self.store.data.get("updates", {})
            await self.check()
            # never auto-install a version that already failed to start (manual install still works)
            failed = self.status.get("rolledBack")
            if (prefs.get("auto") and self.status.get("available") and self.managed
                    and self.status.get("latest") != failed):
                try:
                    await self.install()
                except Exception:  # noqa: BLE001
                    pass
            hours = max(1, int(prefs.get("checkIntervalHours") or 6))
            await asyncio.sleep(hours * 3600)
