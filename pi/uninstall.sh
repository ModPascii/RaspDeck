#!/bin/bash
# Removes RaspDeck from the Raspberry Pi.  sudo raspdeck-uninstall [--purge]
#   --purge   also delete the configuration (buttons, pairings, uploads)
set -euo pipefail
HOME_DIR=/opt/raspdeck
PURGE=0
[ "${1:-}" = "--purge" ] && PURGE=1
UI_LANG=de
grep -qs 'RASPDECK_LANG=en' /etc/systemd/system/raspdeck.service && UI_LANG=en
L() { if [ "$UI_LANG" = "de" ]; then echo "$1"; else echo "$2"; fi; }
[ "$(id -u)" -eq 0 ] || { L "Bitte mit sudo ausführen" "Please run with sudo" >&2; exit 1; }

systemctl disable --now raspdeck-kiosk.service 2>/dev/null || true
systemctl disable --now raspdeck.service 2>/dev/null || true
rm -f /etc/systemd/system/raspdeck.service /etc/systemd/system/raspdeck-kiosk.service
rm -f /etc/udev/rules.d/99-raspdeck-backlight.rules
systemctl daemon-reload
pkill -f raspdeck-kiosk 2>/dev/null || true

for home in /home/* /root; do
  rm -f "$home/.config/autostart/raspdeck-kiosk.desktop"
  [ -f "$home/.config/labwc/autostart" ] && sed -i '/raspdeck-kiosk/d' "$home/.config/labwc/autostart"
  [ -f "$home/.config/wayfire.ini" ] && sed -i '/raspdeck-kiosk/d' "$home/.config/wayfire.ini"
  rm -rf "$home/.config/raspdeck-kiosk"
done

if [ "$PURGE" = "1" ]; then
  rm -rf "$HOME_DIR"
  L "RaspDeck wurde vollständig entfernt." "RaspDeck was removed completely."
else
  find "$HOME_DIR" -mindepth 1 -maxdepth 1 ! -name data -exec rm -rf {} +
  L "RaspDeck wurde entfernt. Deine Einstellungen liegen weiter in $HOME_DIR/data" "RaspDeck was removed. Your settings are still in $HOME_DIR/data"
  L "(komplett löschen: sudo rm -rf $HOME_DIR)." "(delete everything: sudo rm -rf $HOME_DIR)."
fi
