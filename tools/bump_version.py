"""Sets the version everywhere:  python tools/bump_version.py 0.2.0"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main():
    if len(sys.argv) != 2 or not re.fullmatch(r"\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?", sys.argv[1].lstrip("v")):
        sys.exit("Aufruf: python tools/bump_version.py 1.2.3")
    ver = sys.argv[1].lstrip("v")
    (ROOT / "VERSION").write_text(ver + "\n")
    for name in ("package.json", "package-lock.json"):
        path = ROOT / "desktop" / name
        if not path.exists():
            continue
        data = json.loads(path.read_text())
        data["version"] = ver
        if name == "package-lock.json" and "" in data.get("packages", {}):
            data["packages"][""]["version"] = ver
        path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    print(f"Version {ver} gesetzt. Jetzt:  git commit -am 'Version {ver}' && git tag v{ver} && git push --follow-tags")


if __name__ == "__main__":
    main()
