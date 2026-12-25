#!/bin/bash
# RaspDeck installer for Raspberry Pi OS (Bookworm or newer).
#
#   curl -fsSL https://raw.githubusercontent.com/ModPascii/RaspDeck/main/pi/install.sh | sudo bash
#
# Options:
#   --user NAME        user that runs RaspDeck and the kiosk (default: the sudo user)
#   --version X.Y.Z    install a specific release instead of the latest
#   --branch NAME      install the current state of a branch (no release needed)
#   --package FILE     install from a local raspdeck-pi-*.tar.gz
#   --port N           HTTP port (default 8080)
#   --no-kiosk         only install the server, do not start the touch surface
#   --no-reboot-hint   do not suggest a reboot at the end
#   --lang de|en       language of the installer and of a new deck (default: detected)
set -euo pipefail

REPO="${RASPDECK_REPO:-ModPascii/RaspDeck}"
HOME_DIR=/opt/raspdeck
PORT=8080
RUN_USER=""
VERSION=""
BRANCH=""
PACKAGE=""
KIOSK=1
REBOOT_HINT=1
UI_LANG=""

# German for German locales and time zones, otherwise English
detect_lang() {
  local zone
  zone=$(readlink /etc/localtime 2>/dev/null || cat /etc/timezone 2>/dev/null || true)
  case "${LC_ALL:-${LANG:-}}" in de*) echo de; return ;; esac
  if grep -qsE '^LANG="?de' /etc/default/locale /etc/locale.conf; then echo de; return; fi
  case "$zone" in
    *Europe/Berlin|*Europe/Busingen|*Europe/Vienna|*Europe/Zurich|*Europe/Vaduz) echo de ;;
    *) echo en ;;
  esac
}
# L "deutsch" "english" prints the text in the chosen language
L() { if [ "$UI_LANG" = "de" ] || [ $# -lt 2 ]; then printf '%s' "$1"; else printf '%s' "$2"; fi; }

say()  { printf '\033[1;35m▸\033[0m %s\n' "$(L "$@")"; }
ok()   { printf '\033[1;32m✓\033[0m %s\n' "$(L "$@")"; }
warn() { printf '\033[1;33m!\033[0m %s\n' "$(L "$@")" >&2; }
die()  { printf '\033[1;31m✗ %s\033[0m\n' "$(L "$@")" >&2; exit 1; }
UI_LANG=$(detect_lang)

while [ $# -gt 0 ]; do
  case "$1" in
    --user) RUN_USER="$2"; shift 2 ;;
    --version) VERSION="${2#v}"; shift 2 ;;
    --branch) BRANCH="$2"; shift 2 ;;
    --package) PACKAGE="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --no-kiosk) KIOSK=0; shift ;;
    --no-reboot-hint) REBOOT_HINT=0; shift ;;
    --lang)
      case "$2" in de|en) UI_LANG="$2" ;; *) die "Unbekannte Sprache: $2 (de oder en)" "Unknown language: $2 (de or en)" ;; esac
      shift 2 ;;
    -h|--help) sed -n '2,17p' "$0"; exit 0 ;;
    *) die "Unbekannte Option: $1" "Unknown option: $1" ;;
  esac
done

[ "$(id -u)" -eq 0 ] || die "Bitte mit sudo ausführen: sudo bash install.sh" "Please run with sudo: sudo bash install.sh"

if [ -z "$RUN_USER" ]; then
  RUN_USER="${SUDO_USER:-}"
  if [ -z "$RUN_USER" ] || [ "$RUN_USER" = "root" ]; then
    RUN_USER=$(getent passwd 1000 | cut -d: -f1 || true)
  fi
fi
if [ -z "$RUN_USER" ] || ! id "$RUN_USER" >/dev/null 2>&1; then
  die "Benutzer nicht gefunden – bitte --user NAME angeben" "User not found – please pass --user NAME"
fi
RUN_GROUP=$(id -gn "$RUN_USER")
RUN_HOME=$(getent passwd "$RUN_USER" | cut -d: -f6)

printf '\n\033[1;35m  RaspDeck Installation\033[0m\n\n'
say "Benutzer: $RUN_USER · Port: $PORT · Ziel: $HOME_DIR" "User: $RUN_USER · Port: $PORT · Target: $HOME_DIR"
if ! grep -qi "raspberry" /proc/device-tree/model 2>/dev/null; then
  warn "Das ist kein Raspberry Pi – RaspDeck wird trotzdem installiert." "This is not a Raspberry Pi – installing RaspDeck anyway."
fi

# ----------------------------------------------------------------- packages
say "Installiere Systempakete …" "Installing system packages …"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq python3 python3-venv python3-pip curl ca-certificates tar >/dev/null

HAS_DESKTOP=0
if command -v labwc >/dev/null 2>&1 || command -v wayfire >/dev/null 2>&1 || command -v startlxde-pi >/dev/null 2>&1 || command -v lxsession >/dev/null 2>&1; then
  HAS_DESKTOP=1
fi
if [ "$KIOSK" = "1" ]; then
  if ! command -v chromium >/dev/null 2>&1 && ! command -v chromium-browser >/dev/null 2>&1; then
    say "Installiere Chromium …" "Installing Chromium …"
    apt-get install -y -qq chromium >/dev/null 2>&1 || apt-get install -y -qq chromium-browser >/dev/null
  fi
  if [ "$HAS_DESKTOP" = "0" ]; then
    say "Kein Desktop gefunden – installiere den schlanken Kiosk-Compositor cage …" "No desktop found – installing the lightweight kiosk compositor cage …"
    apt-get install -y -qq cage >/dev/null
  fi
fi
ok "Pakete bereit" "Packages ready"

# ------------------------------------------------------------------ download
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
STAGE="$WORK/stage"
mkdir -p "$STAGE"

fetch_release() {
  local api="https://api.github.com/repos/$REPO/releases"
  local json
  if [ -n "$VERSION" ]; then
    json=$(curl -fsSL "$api/tags/v$VERSION") || return 1
  else
    json=$(curl -fsSL "$api/latest") || return 1
  fi
  local ver url sha
  ver=$(printf '%s' "$json" | python3 -c 'import json,sys; print(json.load(sys.stdin)["tag_name"].lstrip("vV"))') || return 1
  url=$(printf '%s' "$json" | python3 -c "import json,sys; a=[x['browser_download_url'] for x in json.load(sys.stdin)['assets'] if x['name']=='raspdeck-pi-$ver.tar.gz']; print(a[0] if a else '')")
  [ -n "$url" ] || return 1
  say "Lade RaspDeck $ver …" "Downloading RaspDeck $ver …"
  curl -fSL --progress-bar -o "$WORK/pkg.tar.gz" "$url"
  if curl -fsSL -o "$WORK/pkg.sha256" "$url.sha256"; then
    sha=$(cut -d' ' -f1 "$WORK/pkg.sha256")
    echo "$sha  $WORK/pkg.tar.gz" | sha256sum -c --quiet - || die "Prüfsumme stimmt nicht – Download beschädigt" "Checksum mismatch – the download is damaged"
  fi
  tar -xzf "$WORK/pkg.tar.gz" -C "$STAGE"
}

fetch_branch() {
  local ref="${1:-main}"
  say "Lade Quellcode ($ref) …" "Downloading source code ($ref) …"
  curl -fsSL -o "$WORK/src.tar.gz" "https://codeload.github.com/$REPO/tar.gz/refs/heads/$ref" || return 1
  mkdir -p "$WORK/src"
  tar -xzf "$WORK/src.tar.gz" -C "$WORK/src" --strip-components=1
  for item in server web pi VERSION LICENSE; do cp -a "$WORK/src/$item" "$STAGE/"; done
  mkdir -p "$STAGE/assets" && cp -a "$WORK/src/assets/logo" "$STAGE/assets/"
  rm -rf "$STAGE/server/tests" "$STAGE/server/requirements-dev.txt" "$STAGE/server/pytest.ini"
}

if [ -n "$PACKAGE" ]; then
  [ -f "$PACKAGE" ] || die "Paket nicht gefunden: $PACKAGE" "Package not found: $PACKAGE"
  say "Installiere aus $PACKAGE …" "Installing from $PACKAGE …"
  tar -xzf "$PACKAGE" -C "$STAGE"
elif [ -n "$BRANCH" ]; then
  fetch_branch "$BRANCH" || die "Branch $BRANCH konnte nicht geladen werden" "Could not download branch $BRANCH"
elif ! fetch_release; then
  [ -n "$VERSION" ] && die "Version $VERSION nicht gefunden" "Version $VERSION not found"
  warn "Noch kein Release veröffentlicht – installiere den aktuellen Stand von main." "No release published yet – installing the current state of main."
  fetch_branch main || die "Download fehlgeschlagen – besteht eine Internetverbindung?" "Download failed – is there an internet connection?"
fi

[ -d "$STAGE/server/raspdeck" ] || die "Das Paket enthält keinen RaspDeck-Server" "The package does not contain a RaspDeck server"
VER=$(tr -d '[:space:]' < "$STAGE/VERSION")
[ -n "$VER" ] || die "VERSION fehlt im Paket" "VERSION is missing in the package"

# ------------------------------------------------------------------- install
systemctl stop raspdeck.service 2>/dev/null || true

mkdir -p "$HOME_DIR/releases" "$HOME_DIR/bin" "$HOME_DIR/data"
TARGET="$HOME_DIR/releases/$VER"
rm -rf "$TARGET"
mv "$STAGE" "$TARGET"

if [ ! -x "$HOME_DIR/venv/bin/python" ]; then
  say "Erstelle Python-Umgebung …" "Creating the Python environment …"
  python3 -m venv "$HOME_DIR/venv"
fi
say "Installiere Python-Abhängigkeiten (kann beim ersten Mal ein paar Minuten dauern) …" "Installing Python dependencies (can take a few minutes the first time) …"
"$HOME_DIR/venv/bin/pip" install --disable-pip-version-check -q --upgrade pip >/dev/null
"$HOME_DIR/venv/bin/pip" install --disable-pip-version-check -q -r "$TARGET/server/requirements.txt"

install -m 0755 "$TARGET/pi/raspdeck-launch" "$HOME_DIR/bin/raspdeck-launch"
install -m 0755 "$TARGET/pi/raspdeck-kiosk" "$HOME_DIR/bin/raspdeck-kiosk"
install -m 0755 "$TARGET/pi/uninstall.sh" "$HOME_DIR/bin/raspdeck-uninstall"
ln -sfn "$TARGET" "$HOME_DIR/.current.new" && mv -Tf "$HOME_DIR/.current.new" "$HOME_DIR/current"
rm -f "$HOME_DIR/data/update-state.json"
echo "$PORT" > "$HOME_DIR/port"

# keep only the newest three releases
find "$HOME_DIR/releases" -mindepth 1 -maxdepth 1 -type d ! -name '*.partial' -printf '%T@ %p\n' \
  | sort -rn | tail -n +4 | cut -d' ' -f2- | while read -r old; do
    [ "$old" != "$TARGET" ] && rm -rf "$old"
  done

chown -R "$RUN_USER:$RUN_GROUP" "$HOME_DIR"
ok "RaspDeck $VER installiert" "RaspDeck $VER installed"

# ------------------------------------------------------------------- service
cat > /etc/systemd/system/raspdeck.service <<UNIT
[Unit]
Description=RaspDeck Server
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
User=$RUN_USER
Group=$RUN_GROUP
SupplementaryGroups=video
Environment=RASPDECK_HOME=$HOME_DIR
Environment=RASPDECK_DATA=$HOME_DIR/data
Environment=RASPDECK_PORT=$PORT
Environment=RASPDECK_LANG=$UI_LANG
ExecStart=$HOME_DIR/bin/raspdeck-launch --port $PORT
Restart=always
RestartSec=3
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
UNIT

# Display backlight writable for the video group (brightness + screen off).
mkdir -p /etc/udev/rules.d
cat > /etc/udev/rules.d/99-raspdeck-backlight.rules <<'RULE'
SUBSYSTEM=="backlight", ACTION=="add", RUN+="/bin/sh -c 'chgrp video /sys/class/backlight/%k/brightness /sys/class/backlight/%k/bl_power; chmod g+w /sys/class/backlight/%k/brightness /sys/class/backlight/%k/bl_power'"
RULE
udevadm control --reload-rules 2>/dev/null || true
udevadm trigger --subsystem-match=backlight --action=add 2>/dev/null || true
usermod -aG video "$RUN_USER"

systemctl daemon-reload
systemctl enable raspdeck.service >/dev/null 2>&1
systemctl restart raspdeck.service
ok "Dienst raspdeck.service läuft" "Service raspdeck.service is running"

# -------------------------------------------------------------------- kiosk
as_user() { sudo -u "$RUN_USER" -H "$@"; }

if [ "$KIOSK" = "1" ]; then
  KIOSK_CMD="$HOME_DIR/bin/raspdeck-kiosk"
  if [ "$HAS_DESKTOP" = "1" ]; then
    # XDG autostart – Raspberry Pi OS runs it for labwc, wayfire and LXDE alike
    as_user mkdir -p "$RUN_HOME/.config/autostart"
    as_user tee "$RUN_HOME/.config/autostart/raspdeck-kiosk.desktop" >/dev/null <<DESK
[Desktop Entry]
Type=Application
Name=RaspDeck
Comment=RaspDeck touch interface
Exec=$KIOSK_CMD
X-GNOME-Autostart-enabled=true
DESK
    if command -v raspi-config >/dev/null 2>&1; then
      raspi-config nonint do_boot_behaviour B4 >/dev/null 2>&1 || true   # desktop, auto login
    fi
    ok "Touch-Oberfläche startet automatisch mit dem Desktop" "The touch interface starts automatically with the desktop"
  else
    cat > /etc/systemd/system/raspdeck-kiosk.service <<UNIT
[Unit]
Description=RaspDeck touch interface (cage)
After=raspdeck.service systemd-user-sessions.service
Wants=raspdeck.service
Conflicts=getty@tty1.service

[Service]
User=$RUN_USER
PAMName=login
TTYPath=/dev/tty1
StandardInput=tty
StandardOutput=journal
StandardError=journal
UtmpIdentifier=tty1
UtmpMode=user
Environment=XDG_SESSION_TYPE=wayland
Environment=RASPDECK_PORT=$PORT
ExecStart=/usr/bin/cage -d -- $KIOSK_CMD --ozone-platform=wayland
Restart=always
RestartSec=3

[Install]
WantedBy=graphical.target
UNIT
    systemctl daemon-reload
    systemctl set-default graphical.target >/dev/null 2>&1
    systemctl disable getty@tty1.service >/dev/null 2>&1 || true
    systemctl enable raspdeck-kiosk.service >/dev/null 2>&1
    ok "Touch-Oberfläche startet über cage auf dem Display" "The touch interface starts on the display via cage"
  fi
  if command -v raspi-config >/dev/null 2>&1; then
    raspi-config nonint do_blanking 1 >/dev/null 2>&1 || true   # RaspDeck has its own screensaver
  fi
fi

# ------------------------------------------------------------------ summary
for _ in $(seq 1 30); do
  curl -fs -o /dev/null --max-time 1 "http://localhost:$PORT/api/info" && break
  sleep 1
done
IP=$(hostname -I 2>/dev/null | awk '{print $1}')
HOST=$(hostname)
echo
if curl -fs -o /dev/null --max-time 2 "http://localhost:$PORT/api/info"; then
  ok "RaspDeck $VER ist bereit!" "RaspDeck $VER is ready!"
else
  warn "Der Server antwortet noch nicht – Protokoll: journalctl -u raspdeck -f" "The server does not respond yet – logs: journalctl -u raspdeck -f"
fi
if [ "$UI_LANG" = "de" ]; then
  cat <<INFO

  Editor im Browser:   http://$HOST.local:$PORT/editor/   (oder http://$IP:$PORT/editor/)
  Windows-App:         https://github.com/$REPO/releases/latest
  Protokoll:           journalctl -u raspdeck -f
  Deinstallieren:      sudo $HOME_DIR/bin/raspdeck-uninstall

INFO
else
  cat <<INFO

  Editor in browser:   http://$HOST.local:$PORT/editor/   (or http://$IP:$PORT/editor/)
  Windows app:         https://github.com/$REPO/releases/latest
  Logs:                journalctl -u raspdeck -f
  Uninstall:           sudo $HOME_DIR/bin/raspdeck-uninstall

INFO
fi
if [ "$KIOSK" = "1" ] && [ "$REBOOT_HINT" = "1" ]; then
  echo "  $(L "Starte den Pi einmal neu, damit die Touch-Oberfläche automatisch erscheint:" "Restart the Pi once so that the touch interface appears automatically:")  sudo reboot"
  echo
fi
