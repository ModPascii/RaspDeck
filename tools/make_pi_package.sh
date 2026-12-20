#!/bin/bash
# Builds the Raspberry Pi release package: dist/raspdeck-pi-<version>.tar.gz (+ .sha256).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
VER=$(tr -d '[:space:]' < "$ROOT/VERSION")
OUT="${1:-$ROOT/dist}"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT

cp -a "$ROOT/server" "$ROOT/web" "$ROOT/pi" "$ROOT/VERSION" "$ROOT/LICENSE" "$STAGE/"
mkdir -p "$STAGE/assets"
cp -a "$ROOT/assets/logo" "$STAGE/assets/"
rm -rf "$STAGE/server/tests" "$STAGE/server/requirements-dev.txt" "$STAGE/server/pytest.ini" \
       "$STAGE/server/.pytest_cache"
find "$STAGE" \( -name '__pycache__' -o -name '*.pyc' -o -name '.DS_Store' \) -prune -exec rm -rf {} +

mkdir -p "$OUT"
NAME="raspdeck-pi-$VER.tar.gz"
tar --owner=0 --group=0 --numeric-owner --sort=name -czf "$OUT/$NAME" -C "$STAGE" server web pi assets VERSION LICENSE
(cd "$OUT" && sha256sum "$NAME" > "$NAME.sha256")
echo "$OUT/$NAME ($(du -h "$OUT/$NAME" | cut -f1))"
