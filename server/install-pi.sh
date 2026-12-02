#!/bin/bash
# Installs Visitor Sign-In on a Raspberry Pi (server/README.md): screenless, on
# Raspberry Pi OS Lite (32-bit or 64-bit, Bookworm or newer), and it starts by
# itself at power-up. A Pi 3, 4 or 5, or a Zero 2 W with a USB Ethernet adapter.
#
# Plug the Pi into the office network with a network cable first: its built-in
# Wi-Fi becomes the visitor Wi-Fi. Then, from the unzipped folder:
#   sudo bash server/install-pi.sh --country US
# Options:
#   --country US                 the country, for the Wi-Fi's legal channels (needed once)
#   --wifi-name "Front Desk Sign-In"   the visitor Wi-Fi's name (otherwise: your business name + "Sign-In",
#                                once it's set up; change it any time in Admin → Settings → Phone sign-in)
#   --timezone America/Chicago   the time zone, if the Pi's isn't right yet
#   --name "Front desk Pi"       what the admin screen calls this Pi
#   --no-wifi                    no visitor Wi-Fi (phones sign in over the office network instead)
# Run it again to update from a newer folder: the records (/var/lib/visitor-sign-in) are kept.
#
# It sets up:
#  - Node.js 22 from nodejs.org, for this Pi's processor (32-bit armv7l or 64-bit arm64)
#  - the Visitor Sign-In program, as a service that starts at power-up, serving
#    tablets and the admin screen on the office network (port 8080)
#  - the visitor Wi-Fi: an open network with no internet, where joining phones
#    are sent to the sign-in page (a captive portal). A firewall keeps it apart
#    from the office network and the admin screen.
#  - tap-to-sign-out with a USB NFC/RFID reader (the kind that types the card number)
#  - nightly backups, chosen in Admin → Settings → Backups
set -euo pipefail
APP=/opt/visitor-sign-in
NODEDIR=/opt/visitor-sign-in-node
DATA=/var/lib/visitor-sign-in
CONF=/etc/visitor-sign-in
PORT=8080
VISITOR_IP=10.42.0.1
HERE="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"

COUNTRY="" WIFI_NAME="" TZ_NEW="" NAME="" WIFI=1
while [ $# -gt 0 ]; do
  case "$1" in
    --country) COUNTRY="${2:-}"; shift 2 ;;
    --wifi-name) WIFI_NAME="${2:-}"; shift 2 ;;
    --timezone) TZ_NEW="${2:-}"; shift 2 ;;
    --name) NAME="${2:-}"; shift 2 ;;
    --no-wifi) WIFI=0; shift ;;
    *) echo "Unknown option: $1 (see the top of this file)"; exit 1 ;;
  esac
done
say() { printf '\n== %s\n' "$*"; }
stop() { printf '\n%s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || stop "Please run it with sudo: sudo bash server/install-pi.sh --country US"
[ -f "$HERE/visitor-server.mjs" ] && [ -d "$HERE/../web" ] || stop "Run it from the unzipped Visitor Sign-In folder: sudo bash server/install-pi.sh"

# ------------------------------------------------------------------ checks
say "Checking this Pi"
ARCH="$(dpkg --print-architecture)"
case "$ARCH" in
  arm64) NODE_ARCH=arm64 ;;
  armhf) NODE_ARCH=armv7l ;;
  amd64) NODE_ARCH=x64 ;;
  *) stop "This processor ($ARCH) isn't supported. Use a Raspberry Pi 3, 4, 5 or Zero 2 W." ;;
esac
if [ "$(uname -m)" = armv6l ]; then stop "This Pi (a Pi 1 or the first Zero) is too old. Use a Raspberry Pi 3, 4, 5 or Zero 2 W."; fi
. /etc/os-release
echo "Raspberry Pi OS / ${PRETTY_NAME:-Linux}, $ARCH"
# The office network: a wired connection with an address (eth0, or a USB adapter's enx…).
OFFICE_IF="$(ip -o -4 addr show scope global | awk '$2 !~ /^(lo|wlan)/ {print $2; exit}')"
OFFICE_IP="$(ip -o -4 addr show scope global | awk '$2 !~ /^(lo|wlan)/ {split($4,a,"/"); print a[1]; exit}')"
if [ "$WIFI" = 1 ]; then
  ip link show wlan0 >/dev/null 2>&1 || stop "This Pi has no built-in Wi-Fi (wlan0). Use a Pi with Wi-Fi, or add --no-wifi."
  [ -n "$OFFICE_IF" ] || stop "Plug the Pi into the office network with a network cable first (on a Zero 2 W, a USB Ethernet adapter).
The built-in Wi-Fi becomes the visitor Wi-Fi, so the office connection has to be the cable."
  systemctl is-active --quiet NetworkManager || stop "NetworkManager isn't running. Use Raspberry Pi OS Bookworm (2023) or newer."
  if [ -z "$COUNTRY" ]; then COUNTRY="$(raspi-config nonint get_wifi_country 2>/dev/null || true)"; fi
  [[ "$COUNTRY" =~ ^[A-Za-z]{2}$ ]] || stop "Which country is the Pi in? Run it again with it, for example: sudo bash server/install-pi.sh --country US"
  COUNTRY="${COUNTRY^^}"
  echo "Office network: $OFFICE_IF ($OFFICE_IP). Visitor Wi-Fi: wlan0, country $COUNTRY."
fi
if [ -n "$TZ_NEW" ]; then timedatectl set-timezone "$TZ_NEW"; fi
echo "Time zone: $(timedatectl show -p Timezone --value 2>/dev/null || cat /etc/timezone)"

# ------------------------------------------------------------------ packages and Node.js
say "Installing what it needs"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q --no-install-recommends curl ca-certificates python3 dnsmasq-base nftables cifs-utils >/dev/null
if [ -x "$NODEDIR/bin/node" ] && [ "$("$NODEDIR/bin/node" -p 'process.versions.node.split(".")[0]')" = 22 ]; then
  echo "Node.js $("$NODEDIR/bin/node" -v) is already here."
else
  BASE=https://nodejs.org/dist/latest-v22.x
  SUMS="$(curl -fsSL "$BASE/SHASUMS256.txt")"
  FILE="$(printf '%s\n' "$SUMS" | awk -v a="linux-$NODE_ARCH.tar.gz" '$2 ~ "^node-v22\\.[0-9.]+-" a "$" {print $2; exit}')"
  [ -n "$FILE" ] || stop "Couldn't find Node.js 22 for $NODE_ARCH at nodejs.org."
  TMP="$(mktemp -d)"
  curl -fsSL "$BASE/$FILE" -o "$TMP/$FILE"
  (cd "$TMP" && printf '%s\n' "$SUMS" | grep " $FILE\$" | sha256sum -c --quiet -) || stop "The Node.js download didn't match its checksum. Try again."
  rm -rf "$NODEDIR.new" && mkdir -p "$NODEDIR.new"
  tar -xzf "$TMP/$FILE" -C "$NODEDIR.new" --strip-components=1
  rm -rf "$NODEDIR" "$TMP" && mv "$NODEDIR.new" "$NODEDIR"
  echo "Node.js $("$NODEDIR/bin/node" -v) for $NODE_ARCH."
fi
NODE="$NODEDIR/bin/node"

# ------------------------------------------------------------------ the program
say "Installing Visitor Sign-In"
id visitorsignin >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin visitorsignin
usermod -aG input visitorsignin   # the NFC/RFID reader, for tap-to-sign-out
mkdir -p "$DATA" "$CONF" && chown visitorsignin: "$DATA" && chmod 700 "$DATA"
if [ -n "$WIFI_NAME" ]; then printf '%s\n' "$WIFI_NAME" > "$DATA/wifi-name" && chown visitorsignin: "$DATA/wifi-name"; fi
NEW="$(mktemp -d)"
cp -r "$HERE/.." "$NEW/app"
[ -f "$NEW/app/web/package.json" ] || echo '{ "type": "module" }' > "$NEW/app/web/package.json"
rm -rf "$APP.old"
if [ -d "$APP" ]; then mv "$APP" "$APP.old"; fi
mv "$NEW/app" "$APP" && rm -rf "$NEW" "$APP.old"
chmod -R go-w "$APP"

ARGS="--data $DATA --port $PORT"
[ "$WIFI" = 1 ] && ARGS="$ARGS --hotspot $VISITOR_IP"
cat > /etc/systemd/system/visitor-sign-in.service <<UNIT
[Unit]
Description=Visitor Sign-In
After=network-online.target
Wants=network-online.target

[Service]
User=visitorsignin
SupplementaryGroups=input
ExecStart=$NODE --disable-warning=ExperimentalWarning $APP/server/visitor-server.mjs $ARGS${NAME:+ --name "$NAME"}
Restart=always
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
UNIT

# ------------------------------------------------------------------ nightly backups (as root: they mount a USB stick or a shared folder)
cat > /etc/systemd/system/visitor-sign-in-backup.service <<UNIT
[Unit]
Description=Visitor Sign-In backup (Admin → Settings → Backups)
After=network-online.target visitor-sign-in.service

[Service]
Type=oneshot
ExecStart=$NODE $APP/server/backup.mjs --data $DATA
UNIT
cat > /etc/systemd/system/visitor-sign-in-backup.timer <<UNIT
[Unit]
Description=Visitor Sign-In backup every night

[Timer]
OnCalendar=*-*-* 02:30:00
RandomizedDelaySec=15min
Persistent=true

[Install]
WantedBy=timers.target
UNIT
cat > /etc/systemd/system/visitor-sign-in-backup.path <<UNIT
[Unit]
Description=Visitor Sign-In "Back up now"

[Path]
PathExists=$DATA/backup-now
Unit=visitor-sign-in-backup.service

[Install]
WantedBy=multi-user.target
UNIT

# ------------------------------------------------------------------ the visitor Wi-Fi
if [ "$WIFI" = 1 ]; then
  say "Setting up the visitor Wi-Fi"
  raspi-config nonint do_wifi_country "$COUNTRY" >/dev/null 2>&1 || iw reg set "$COUNTRY" || true
  rfkill unblock wifi 2>/dev/null || true
  # wlan0 is the visitor Wi-Fi now: other Wi-Fi connections stop connecting by themselves.
  nmcli -t -f NAME,TYPE con show | while IFS=: read -r n t; do
    if [ "$t" = 802-11-wireless ] && [ "$n" != visitor-wifi ]; then nmcli con modify "$n" connection.autoconnect no || true; echo "Wi-Fi connection \"$n\" no longer connects by itself."; fi
  done
  SSID="$(head -n1 "$DATA/wifi-name" 2>/dev/null || true)"
  SSID="${SSID:-Visitor Sign-In}"
  # An open network (no password), on 2.4 GHz so every Pi and phone can use it.
  nmcli con show visitor-wifi >/dev/null 2>&1 || nmcli con add type wifi ifname wlan0 con-name visitor-wifi ssid "$SSID" >/dev/null
  nmcli con modify visitor-wifi 802-11-wireless.ssid "$SSID" 802-11-wireless.mode ap 802-11-wireless.band bg 802-11-wireless.channel 6 \
    ipv4.method manual ipv4.addresses "$VISITOR_IP/24" ipv6.method disabled connection.autoconnect yes connection.autoconnect-priority 100

  # Addresses for phones, and every name answered with the Pi, so phones open the sign-in page.
  cat > "$CONF/dnsmasq.conf" <<CONFIG
# The visitor Wi-Fi only (install-pi.sh). Never answers on the office network.
interface=wlan0
except-interface=lo
bind-dynamic
no-resolv
no-hosts
address=/#/$VISITOR_IP
dhcp-range=10.42.0.10,10.42.0.250,255.255.255.0,2h
dhcp-option=option:router,$VISITOR_IP
dhcp-option=option:dns-server,$VISITOR_IP
dhcp-authoritative
dhcp-leasefile=/run/visitor-sign-in-dnsmasq.leases
CONFIG
  if systemctl is-enabled --quiet dnsmasq 2>/dev/null; then systemctl disable --now dnsmasq; echo "The dnsmasq service is switched off (it would answer on the office network)."; fi
  cat > /etc/systemd/system/visitor-sign-in-dns.service <<UNIT
[Unit]
Description=Visitor Sign-In: addresses and names on the visitor Wi-Fi
After=network.target NetworkManager.service

[Service]
ExecStart=/usr/sbin/dnsmasq --keep-in-foreground --conf-file=$CONF/dnsmasq.conf
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT

  # The firewall: phones on the visitor Wi-Fi reach only the sign-in page, never the office network, the admin screen or the internet.
  cat > "$CONF/firewall.nft" <<RULES
table inet visitor_sign_in
delete table inet visitor_sign_in
table inet visitor_sign_in {
  chain input {
    type filter hook input priority filter; policy accept;
    iifname "wlan0" meta nfproto ipv6 drop
    iifname "wlan0" udp dport 67 accept
    iifname "wlan0" ip daddr != $VISITOR_IP drop
    iifname "wlan0" ct state established,related accept
    iifname "wlan0" udp dport 53 accept
    iifname "wlan0" tcp dport { 53, $PORT } accept
    iifname "wlan0" meta l4proto tcp reject with tcp reset
    iifname "wlan0" drop
  }
  chain forward {
    type filter hook forward priority filter; policy accept;
    iifname "wlan0" drop
    oifname "wlan0" drop
  }
  chain prerouting {
    type nat hook prerouting priority dstnat; policy accept;
    iifname "wlan0" tcp dport 80 redirect to :$PORT
  }
}
RULES
  nft -c -f "$CONF/firewall.nft"
  cat > /etc/systemd/system/visitor-sign-in-firewall.service <<UNIT
[Unit]
Description=Visitor Sign-In: keep the visitor Wi-Fi apart from the office network
After=nftables.service
Before=network-pre.target
Wants=network-pre.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/sbin/nft -f $CONF/firewall.nft
ExecStop=/usr/sbin/nft delete table inet visitor_sign_in

[Install]
WantedBy=multi-user.target
UNIT

  # Renaming the visitor Wi-Fi from Admin → Settings (the program leaves the name in wifi-name).
  cat > /etc/systemd/system/visitor-sign-in-wifi.service <<UNIT
[Unit]
Description=Visitor Sign-In: rename the visitor Wi-Fi

[Service]
Type=oneshot
ExecStart=/bin/bash $APP/server/wifi-name.sh $DATA/wifi-name
UNIT
  cat > /etc/systemd/system/visitor-sign-in-wifi.path <<UNIT
[Unit]
Description=Visitor Sign-In: watch the visitor Wi-Fi's name

[Path]
PathChanged=$DATA/wifi-name
Unit=visitor-sign-in-wifi.service

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --now visitor-sign-in-firewall.service visitor-sign-in-dns.service visitor-sign-in-wifi.path >/dev/null
  systemctl restart visitor-sign-in-firewall.service visitor-sign-in-dns.service
  nmcli con up visitor-wifi >/dev/null || echo "The visitor Wi-Fi didn't start yet: it starts after a restart (sudo reboot)."
else
  for u in visitor-sign-in-dns.service visitor-sign-in-firewall.service visitor-sign-in-wifi.path; do systemctl disable --now "$u" 2>/dev/null || true; done
  nmcli con delete visitor-wifi >/dev/null 2>&1 || true
fi

# The setup link (this also makes the records folder's keys, the first time).
LINK="$(runuser -u visitorsignin -- "$NODE" --disable-warning=ExperimentalWarning "$APP/server/visitor-server.mjs" $ARGS --print-link)"
systemctl daemon-reload
systemctl enable visitor-sign-in.service visitor-sign-in-backup.timer visitor-sign-in-backup.path >/dev/null
systemctl restart visitor-sign-in.service
systemctl start visitor-sign-in-backup.timer visitor-sign-in-backup.path

# ------------------------------------------------------------------ done
say "Installed"
echo "It starts by itself whenever the Pi is switched on."
[ "$WIFI" = 1 ] && echo "Visitor Wi-Fi: \"$SSID\" (open, no internet). It takes your business's name once you've set up, unless you chose one."
echo
echo "Connect a tablet: in the Visitor Sign-In app, choose \"On a Raspberry Pi\" and scan this code."
echo "On an office computer, open the link in a browser for the admin screen. Keep the link private."
echo
"$NODE" --input-type=module -e "import { qrText } from '$APP/web/js/qr.js'; console.log(qrText(process.argv[1]));" "$LINK"
echo "$LINK"
echo
echo "The link and its QR code are also in $DATA/setup-link.html."
echo "Give the Pi a fixed address in your router (a \"DHCP reservation\" for $OFFICE_IP), so tablets always find it."
echo "Check on it: systemctl status visitor-sign-in   ·   journalctl -u visitor-sign-in -f"
