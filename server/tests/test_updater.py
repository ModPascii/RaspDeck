import hashlib
import io
import json
import os
import pathlib
import tarfile

import pytest
from aiohttp import web

from raspdeck import updater as upd
from raspdeck.app import RaspDeck
from raspdeck.updater import Updater, is_newer, parse_version


def test_version_ordering():
    assert is_newer("0.2.0", "0.1.9")
    assert is_newer("1.0.0", "1.0.0-beta.2")
    assert is_newer("1.0.0-beta.10", "1.0.0-beta.2")
    assert not is_newer("0.1.0", "0.1.0")
    assert parse_version("v1.2.3") == (1, 2, 3, 1)


def make_release_tar(version: str) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        def add(name, content: bytes, mode=0o644):
            info = tarfile.TarInfo(name)
            info.size = len(content)
            info.mode = mode
            tar.addfile(info, io.BytesIO(content))
        add("VERSION", f"{version}\n".encode())
        add("server/raspdeck/__init__.py", b"")
        add("server/requirements.txt", b"")
        add("pi/raspdeck-launch", b"#!/bin/sh\n", 0o755)
    return buf.getvalue()


@pytest.fixture
def managed(tmp_path, monkeypatch):
    home = tmp_path / "opt"
    (home / "releases" / "0.1.0").mkdir(parents=True)
    venv_bin = home / "venv" / "bin"
    venv_bin.mkdir(parents=True)
    pip = venv_bin / "pip"
    pip.write_text("#!/bin/sh\nexit 0\n")
    pip.chmod(0o755)
    os.symlink(home / "releases" / "0.1.0", home / "current")
    monkeypatch.setattr(upd, "INSTALL_HOME", str(home))
    monkeypatch.setattr(upd, "DATA_DIR", tmp_path / "data")
    (tmp_path / "data").mkdir()
    return home


async def test_update_install_switches_release(aiohttp_server, tmp_path, managed, monkeypatch):
    tar = make_release_tar("0.2.0")
    digest = hashlib.sha256(tar).hexdigest()

    async def releases(request):
        base = f"http://127.0.0.1:{request.url.port}"
        return web.json_response([{
            "tag_name": "v0.2.0", "draft": False, "prerelease": False, "body": "Neu!",
            "published_at": "2026-12-20T00:00:00Z",
            "assets": [
                {"name": "raspdeck-pi-0.2.0.tar.gz", "size": len(tar),
                 "browser_download_url": f"{base}/dl/pkg"},
                {"name": "raspdeck-pi-0.2.0.tar.gz.sha256", "browser_download_url": f"{base}/dl/sha"},
            ]}])

    app = web.Application()
    app.router.add_get("/repos/{owner}/{repo}/releases", releases)
    app.router.add_get("/dl/pkg", lambda r: _resp(tar))
    app.router.add_get("/dl/sha", lambda r: _resp(f"{digest}  raspdeck-pi-0.2.0.tar.gz\n".encode()))
    server = await aiohttp_server(app)
    monkeypatch.setattr(upd, "API", f"http://127.0.0.1:{server.port}" + "/repos/{repo}/releases")

    rd = RaspDeck(data_dir=tmp_path / "data", trust_local=False, enable_network=False)
    u = Updater(rd.store, rd.hub, rd.session, "0.1.0")
    restarted = []
    monkeypatch.setattr(u, "restart", lambda: restarted.append(True))
    try:
        status = await u.check()
        assert status["available"] and status["latest"] == "0.2.0" and status["notes"] == "Neu!"
        await u.install()
        current = pathlib.Path(os.readlink(managed / "current"))
        assert current.name == "0.2.0"
        assert (current / "VERSION").read_text().strip() == "0.2.0"
        assert (managed / "bin" / "raspdeck-launch").exists()
        state = json.loads(u.state_file.read_text())
        assert state["version"] == "0.2.0" and state["previous"].endswith("0.1.0")
        u.confirm_boot()
        assert not u.state_file.exists()
    finally:
        await rd.session().close()


async def test_update_rejects_bad_checksum(aiohttp_server, tmp_path, managed, monkeypatch):
    tar = make_release_tar("0.3.0")

    async def releases(request):
        base = f"http://127.0.0.1:{request.url.port}"
        return web.json_response([{"tag_name": "v0.3.0", "draft": False, "prerelease": False, "assets": [
            {"name": "raspdeck-pi-0.3.0.tar.gz", "browser_download_url": f"{base}/dl/pkg"},
            {"name": "raspdeck-pi-0.3.0.tar.gz.sha256", "browser_download_url": f"{base}/dl/sha"}]}])

    app = web.Application()
    app.router.add_get("/repos/{owner}/{repo}/releases", releases)
    app.router.add_get("/dl/pkg", lambda r: _resp(tar))
    app.router.add_get("/dl/sha", lambda r: _resp(b"0" * 64))
    server = await aiohttp_server(app)
    monkeypatch.setattr(upd, "API", f"http://127.0.0.1:{server.port}" + "/repos/{repo}/releases")
    rd = RaspDeck(data_dir=tmp_path / "data", trust_local=False, enable_network=False)
    u = Updater(rd.store, rd.hub, rd.session, "0.1.0")
    try:
        with pytest.raises(Exception, match="Prüfsumme"):
            await u.install()
        assert os.readlink(managed / "current").endswith("0.1.0")
    finally:
        await rd.session().close()


async def _resp(body: bytes):
    return web.Response(body=body)
