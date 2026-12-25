"""Every text of the interface has an English version, and nothing German is left untranslated.

A new text fails here? Wrap it in t('…') and add the English text to web/shared/js/en.js (web),
server/raspdeck/i18n.py (server) or desktop/src/i18n.js (Windows app).
"""
import ast
import pathlib
import re

import pytest

from raspdeck import i18n
from raspdeck.app import RaspDeck
from raspdeck.homeassistant import format_state
from raspdeck.store import ConfigStore

ROOT = pathlib.Path(__file__).resolve().parents[2]
WEB = [p for d in ("deck", "editor/js", "shared/js") for p in sorted((ROOT / "web" / d).glob("*.js")) if p.name != "en.js"]
DESKTOP = [p for p in sorted((ROOT / "desktop" / "src").rglob("*.js")) if p.name != "i18n.js"]
STRING = r"'((?:[^'\\\n]|\\.)*)'"
# names and words that are the same in both languages
SAME = {"Timer", "Countdown", "Deck", "Deutsch", "Display", "Emoji", "English", "HA", "Home Assistant", "Hue", "Icons",
        "Neon", "OBS Studio", "PIN", "Philips Hue", "Play / Pause", "Webhook / HTTP"}
GERMAN = re.compile(r"[äöüÄÖÜß„]")


@pytest.fixture(autouse=True)
def german_again():
    yield
    i18n.set_lang("de")


def unescape(s: str) -> str:
    return re.sub(r"\\(.)", r"\1", s)


def dictionary(path: pathlib.Path) -> dict[str, str]:
    pairs = re.findall(rf"^\s+{STRING}:\s+{STRING},$", path.read_text("utf-8"), re.M)
    assert len({k for k, _ in pairs}) == len(pairs), "doppelter Schlüssel in " + path.name
    return {unescape(k): unescape(v) for k, v in pairs}


def strip_comments(src: str) -> str:
    return re.sub(r"/\*.*?\*/|(?<![:'\"`\w])//[^\n]*", "", src, flags=re.S)


def check_js(files, en):
    missing = []
    for path in files:
        src = strip_comments(path.read_text("utf-8"))
        used = [unescape(s) for s in re.findall(rf"\b(?:t|tr|tx|tError|isText)\((?:[\w.]+, )?{STRING}", src)]
        for a, b in re.findall(rf"\\bt\\([^()'\\n]*(?:\\([^()]*\\)[^()'\\n]*)?\\? {STRING} : {STRING}\\)", src):
            used += [unescape(a), unescape(b)]
        # errors are translated where they are shown: t(e.message)
        used += [unescape(s) for s in re.findall(rf"new Error\({STRING}\)", src)]
        used += [unescape(s) for s in re.findall(rf"\blabel: {STRING}", src)]
        missing += [f"{path.name}: {s}" for s in used if s not in en and s not in SAME]
        # texts in option lists, translated where they are shown; user interface without t() at all
        rest = re.sub(r"lang === 'en' \? '[^']*' : '[^']*'", "", src)
        used += [unescape(s) for s in re.findall(STRING, rest) if GERMAN.search(s)]
        missing += [f"{path.name}: {s}" for s in used if s not in en and s not in SAME and (GERMAN.search(s) or " " in s)]
        # German text directly in a template or attribute
        bare = re.sub(STRING, "''", rest)
        missing += [f"{path.name}: {line.strip()[:100]}" for line in bare.splitlines() if GERMAN.search(line)]
    assert not missing, "\n".join(missing)


def check_placeholders(en):
    for de, text in en.items():
        assert text.strip(), de
        assert sorted(re.findall(r"\{\w+\}", de)) == sorted(re.findall(r"\{\w+\}", text)), de
        assert not GERMAN.search(text), text


def test_web_is_translated():
    en = dictionary(ROOT / "web/shared/js/en.js")
    assert len(en) > 400
    check_placeholders(en)
    check_js(WEB, en)


def test_desktop_is_translated():
    en = dictionary(ROOT / "desktop/src/i18n.js")
    check_placeholders(en)
    check_js(DESKTOP, en)
    page = (ROOT / "desktop/src/start/index.html").read_text("utf-8")
    texts = [s.strip() for s in re.findall(r">([^<>]+)<|(?:title|placeholder)=\"([^\"]+)\"", page) for s in s]
    assert not [s for s in texts if (GERMAN.search(s) or " " in s) and s not in en and "&#" not in s]


def test_server_is_translated():
    check_placeholders(i18n.EN)
    missing = []
    for path in sorted((ROOT / "server/raspdeck").glob("*.py")):
        if path.name in ("i18n.py", "weather.py"):  # weather has its own table with both languages
            continue
        tree = ast.parse(path.read_text("utf-8"))
        docs = {id(n.value) for n in ast.walk(tree) if isinstance(n, ast.Expr)}
        for n in ast.walk(tree):
            text = None
            if isinstance(n, ast.Call) and getattr(n.func, "id", "") == "t" and isinstance(n.args[0], ast.Constant):
                text = n.args[0].value
            elif isinstance(n, ast.Constant) and isinstance(n.value, str) and id(n) not in docs and GERMAN.search(n.value):
                text = n.value
            if text is not None and text not in i18n.EN:
                missing.append(f"{path.name}:{n.lineno}: {text}")
    assert not missing, "\n".join(missing)


def test_new_deck_starts_in_the_language_of_the_installation(tmp_path, monkeypatch):
    monkeypatch.setenv("RASPDECK_LANG", "en")
    store = ConfigStore(tmp_path)
    store.load()
    assert store.data["deck"]["language"] == "en"
    assert store.data["profiles"][0]["pages"][0]["name"] == "Home"
    # an existing deck keeps its own setting
    store.patch({"deck": {"language": "de"}})
    store.save_now()
    again = ConfigStore(tmp_path)
    assert again.load()["deck"]["language"] == "de"
    assert i18n.t("Falsche PIN") == "Falsche PIN"


async def test_switching_the_language_updates_live_states(tmp_path):
    rd = RaspDeck(data_dir=tmp_path, trust_local=False, enable_network=False)
    rd.ha.states = {"light.x": {"entity_id": "light.x", "state": "off"}}
    rd.ha.publish_all()
    assert rd.hub.states["ha:light.x"]["text"] == "Aus"
    rd.store.patch({"deck": {"language": "en"}})
    assert rd.hub.states["ha:light.x"]["text"] == "Off"
    assert format_state({"state": "21.44", "attributes": {"unit_of_measurement": "°C"}}) == "21.4 °C"
    assert next(t["name"] for t in rd.store.public()["builtinThemes"] if t["id"] == "oled") == "OLED Black"
