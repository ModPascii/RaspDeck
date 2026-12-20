"""RaspDeck – a touch macro deck for the Raspberry Pi."""
from __future__ import annotations

import os
import pathlib

PACKAGE_DIR = pathlib.Path(__file__).resolve().parent
#: Root of the application files (contains web/, VERSION, assets/).
APP_ROOT = pathlib.Path(os.environ.get("RASPDECK_APP_ROOT", PACKAGE_DIR.parent.parent)).resolve()
#: Writable directory for config.json, uploads and update state.
DATA_DIR = pathlib.Path(os.environ.get("RASPDECK_DATA", APP_ROOT / "data")).resolve()
#: Root of a managed installation (/opt/raspdeck) – enables self-updates.
INSTALL_HOME = os.environ.get("RASPDECK_HOME")

GITHUB_REPO = os.environ.get("RASPDECK_REPO", "ModPascii/RaspDeck")


def read_version() -> str:
    try:
        return (APP_ROOT / "VERSION").read_text().strip() or "0.0.0"
    except OSError:
        return "0.0.0-dev"


__version__ = read_version()
