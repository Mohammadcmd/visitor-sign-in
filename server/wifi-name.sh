#!/bin/bash
# Renames the visitor Wi-Fi (install-pi.sh runs this as root when the name in
# the file changes: Admin → Settings → Phone sign-in → Visitor Wi-Fi name).
#   bash wifi-name.sh /var/lib/visitor-sign-in/wifi-name
set -eu
NAME="$(head -c 200 "$1" | head -n1 | tr -d '\r')"
[ -n "$NAME" ] || exit 0
if [ "$(printf %s "$NAME" | wc -c)" -gt 32 ]; then echo "Wi-Fi names are at most 32 characters: $NAME" >&2; exit 1; fi
CURRENT="$(nmcli -g 802-11-wireless.ssid con show visitor-wifi 2>/dev/null | sed 's/\\:/:/g' || true)"
[ "$NAME" = "$CURRENT" ] && exit 0
nmcli con modify visitor-wifi 802-11-wireless.ssid "$NAME"
nmcli con up visitor-wifi >/dev/null
echo "The visitor Wi-Fi is now \"$NAME\"."
