#!/bin/bash
# Puts a backup back on a Raspberry Pi (server/README.md → Restoring a backup).
# Install Visitor Sign-In first (install-pi.sh), then:
#   sudo bash /opt/visitor-sign-in/server/restore-pi.sh /path/to/visitor-sign-in-2026-12-01-0230.tar.gz
# The records on this Pi are replaced by the backup's (a copy of them is kept in
# /var/lib/visitor-sign-in.before-restore). Afterwards, enter the email app
# password again in Admin → Settings → Email (backups never contain it), and the
# shared folder's password in Admin → Settings → Backups.
set -euo pipefail
DATA=/var/lib/visitor-sign-in
FILE="${1:-}"
[ "$(id -u)" = 0 ] || { echo "Please run it with sudo."; exit 1; }
[ -f "$FILE" ] || { echo "Which backup? sudo bash restore-pi.sh /path/to/visitor-sign-in-….tar.gz"; exit 1; }
tar -tzf "$FILE" | grep -qx './config.json' || { echo "That isn't a Visitor Sign-In backup."; exit 1; }
systemctl stop visitor-sign-in
rm -rf "$DATA.before-restore"
cp -a "$DATA" "$DATA.before-restore"
# Keep the passwords this Pi already has (they're never in a backup).
find "$DATA" -mindepth 1 -maxdepth 1 ! -name mail-password ! -name backup-share-password -exec rm -rf {} +
tar -xzf "$FILE" -C "$DATA"
chown -R visitorsignin: "$DATA"
chmod 700 "$DATA"
systemctl start visitor-sign-in
echo "Restored from $FILE."
echo "Tablets connect again by themselves if the Pi has the same address as before; otherwise, scan the setup link again"
echo "(it's in $DATA/setup-link.html). Enter the email app password again in Admin → Settings → Email if it asks."
