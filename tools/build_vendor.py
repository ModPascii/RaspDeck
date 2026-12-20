#!/usr/bin/env python3
"""Builds vendored web assets from npm packages and local fonts.

  python tools/build_vendor.py --mdi path/to/@mdi/js/mdi.js \
      --htm path/to/htm/preact/standalone.module.js --fonts /usr/share/fonts/opentype/inter

Outputs (committed to the repo, so the Pi needs no build step):
  web/shared/icons/mdi.json        {"icon-name": "svg path", ...}
  web/shared/vendor/preact-htm.js  Preact + hooks + htm (single ES module)
  web/shared/fonts/*.woff2         Inter, Latin subset
"""
import argparse, json, pathlib, re, shutil

ROOT = pathlib.Path(__file__).resolve().parent.parent
WEB = ROOT / "web" / "shared"


def kebab(name: str) -> str:
    name = name[3:] if name.startswith("mdi") else name
    s = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "-", name)
    s = re.sub(r"(?<=[A-Za-z])(?=[0-9])", "-", s)
    return s.lower()


def build_mdi(src: pathlib.Path):
    text = src.read_text()
    icons = {kebab(m.group(1)): m.group(2)
             for m in re.finditer(r'export var (mdi\w+) = "([^"]+)"', text)}
    if not icons:
        icons = {kebab(m.group(1)): m.group(2)
                 for m in re.finditer(r'export const (mdi\w+) = "([^"]+)"', text)}
    out = WEB / "icons" / "mdi.json"
    out.write_text(json.dumps(icons, separators=(",", ":"), sort_keys=True))
    print(f"mdi: {len(icons)} icons, {out.stat().st_size // 1024} KiB")


def build_fonts(font_dir: pathlib.Path):
    from fontTools import subset
    unicodes = "U+0000-00FF,U+0100-017F,U+2000-206F,U+20AC,U+2122,U+2190-21FF,U+2212,U+2215,U+00B0"
    for weight in ("Regular", "Medium", "SemiBold", "Bold", "ExtraBold"):
        src = font_dir / f"Inter-{weight}.otf"
        out = WEB / "fonts" / f"Inter-{weight}.woff2"
        subset.main([str(src), f"--unicodes={unicodes}", "--flavor=woff2",
                     "--layout-features=kern,liga,calt,tnum,ss01", f"--output-file={out}"])
        print(f"font: {out.name} {out.stat().st_size // 1024} KiB")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--mdi", type=pathlib.Path)
    ap.add_argument("--htm", type=pathlib.Path)
    ap.add_argument("--fonts", type=pathlib.Path)
    a = ap.parse_args()
    if a.mdi:
        build_mdi(a.mdi)
    if a.htm:
        shutil.copy(a.htm, WEB / "vendor" / "preact-htm.js")
        print("vendored preact-htm.js")
    if a.fonts:
        build_fonts(a.fonts)
