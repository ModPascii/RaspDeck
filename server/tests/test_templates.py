"""The ready-made profiles in web/editor/templates must work as they are."""
import json
import pathlib
import re

import pytest

from raspdeck.defaults import BUILTIN_THEME_IDS
from raspdeck.store import normalize_profiles

ROOT = pathlib.Path(__file__).resolve().parents[2]
TEMPLATES = ROOT / "web" / "editor" / "templates"
IDS = json.loads((TEMPLATES / "index.json").read_text("utf-8"))
ICONS = json.loads((ROOT / "web" / "shared" / "icons" / "mdi.json").read_text("utf-8"))


def key_names() -> set[str]:
    src = (ROOT / "desktop" / "src" / "pcactions.js").read_text("utf-8")
    named = re.findall(r"(\w+): 0x", src.split("const VK = {")[1].split("};")[0])
    return {*named, *"abcdefghijklmnopqrstuvwxyz0123456789", *(f"f{i}" for i in range(1, 25))}


def test_index_lists_every_template():
    assert sorted(IDS) == sorted(p.stem for p in TEMPLATES.glob("*.json") if p.stem != "index")


@pytest.mark.parametrize("tid", IDS)
def test_template(tid):
    doc = json.loads((TEMPLATES / f"{tid}.json").read_text("utf-8"))
    prof, en, keys = doc["profile"], doc["en"], key_names()
    assert (doc["app"], doc["kind"], doc["format"], doc["id"]) == ("raspdeck", "profile", 1, tid)
    assert prof["theme"] in BUILTIN_THEME_IDS
    pages = {p["id"] for p in prof["pages"]}
    for src, dst in zip(prof["pages"], normalize_profiles([prof])[0]["pages"]):
        assert len(src["buttons"]) == len(dst["buttons"]), "overlapping buttons"
        for b in src["buttons"]:
            assert b.get("icon") or b.get("widget"), b
            for icon in (b.get("icon"), b.get("icon2")):
                assert not icon or icon["value"] in ICONS
            a = b["action"]
            if a.get("op") == "hotkey":
                assert a["keys"] and set(a["keys"]) <= keys, b
            if a["type"] == "page":
                assert a["page"] in pages | {"__back"}
            if a["type"] == "profile":
                assert a["profile"] == "__home"
    # translations must belong to a text that exists
    texts = {*doc["info"].values(), prof["name"], *(p["name"] for p in prof["pages"]),
             *(b.get(k) for p in prof["pages"] for b in p["buttons"] for k in ("label", "label2"))}
    assert set(en) <= texts
