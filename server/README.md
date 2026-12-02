# Visitor Sign-In on a Raspberry Pi

A Raspberry Pi in the office, with no screen, that:

- **keeps one visitor log for every tablet.** Tablets connect to it over the office network.
- **opens the admin screen on any office computer**, in a browser.
- **runs its own visitor Wi-Fi.** Visitors join it and the sign-in page opens by itself, like hotel Wi-Fi, so they can sign in on their own phones.
- **signs visitors out when they tap their pass** on a USB NFC/RFID reader plugged into the Pi.
- **sends the emails:** host emails when a visitor arrives, staff alerts for declines and flags, a daily summary, and the visitor records as a spreadsheet on a schedule. They're sent from the business's own email account.
- **backs itself up every night** to a USB stick, to a shared folder, or both.

Everything stays in the office. There's no website, account or token. The Pi only goes to the internet to send the emails you choose.

```
                       office network (cable)                       the Pi's own visitor Wi-Fi
tablets (the app) ─┐                                                (open, no internet)
office computers ──┼── router ── Raspberry Pi ── built-in Wi-Fi ──── visitors' phones
                   │             http://<the Pi>:8080/               http://10.42.0.1/ (opens by itself)
                   │             USB: NFC reader, backup stick
```

The two networks stay separate. A phone on the visitor Wi-Fi can only reach the sign-in page. It can't reach the office network, the internet, the admin screen, or the tablets' requests, even with a kiosk key. The Pi's firewall blocks the rest, and the program refuses anything but phone sign-in on that side.

## What you need

- **A Raspberry Pi 3, 4 or 5**, or a **Zero 2 W with a USB Ethernet adapter**. The first Pi and the first Zero are too old.
- **Raspberry Pi OS Lite, 32-bit or 64-bit**, Bookworm (2023) or newer. In Raspberry Pi Imager, set a user name and password and turn on SSH. You don't need a desktop, screen or keyboard.
- **A network cable to your office network.** The Pi's built-in Wi-Fi becomes the visitor Wi-Fi, so the office connection has to be the cable.
- Optional:
  - a **USB NFC/RFID reader** of the kind that "types" the card number, for tap-to-sign-out
  - a **USB stick** for backups

## Installing

1. Plug the Pi into the office network with the cable and switch it on.
2. Copy the unzipped `visitor-sign-in-pi` folder to the Pi from a computer on the same network, for example:
   ```bash
   scp -r visitor-sign-in-pi pi@raspberrypi.local:
   ```
3. Log in to the Pi (`ssh pi@raspberrypi.local`) and run the installer with your country's two letters, for the Wi-Fi's legal channels:
   ```bash
   cd visitor-sign-in-pi
   sudo bash server/install-pi.sh --country US
   ```
   Other options:
   - `--wifi-name "Front Desk Sign-In"`: the visitor Wi-Fi's name. Otherwise it takes your business's name plus "Sign-In" once you've set up. You can change it any time in Admin → Settings.
   - `--timezone America/Chicago`: if the Pi's time zone isn't right. It's used for the end of day, expected visitors and the emails.
   - `--name "Front desk Pi"`: what the admin screen calls this Pi.
   - `--no-wifi`: no visitor Wi-Fi.
4. After a few minutes it shows a **setup link and its QR code**. The link is also kept in `/var/lib/visitor-sign-in/setup-link.html`.
5. **Connect the first tablet:**
   1. In the Visitor Sign-In app, go through setup.
   2. At *Where should visitor records be kept?*, choose **On a Raspberry Pi**.
   3. Scan the QR code, or paste the link.
6. **In your router, give the Pi a fixed address** (a "DHCP reservation" for the address the installer showed). Tablets and office computers find the Pi by that address.

The installer sets up everything below, and the Pi starts it all by itself whenever it's switched on. Run it again from a newer folder to update. The records in `/var/lib/visitor-sign-in` are kept.

| What | How |
|---|---|
| Node.js 22 | From nodejs.org, for the Pi's processor: 32-bit `armv7l` or 64-bit `arm64`. The download's checksum is checked. It's kept in `/opt/visitor-sign-in-node`. |
| The program | Runs as the `visitor-sign-in` service, as the `visitorsignin` user, from `/opt/visitor-sign-in`. It can only write to its records folder. |
| The visitor Wi-Fi | NetworkManager runs the open network on `wlan0` at 10.42.0.1. `visitor-sign-in-dns` hands out addresses and answers every name with the Pi, so phones open the sign-in page. `visitor-sign-in-firewall` (nftables) keeps the visitor Wi-Fi apart from the office network. |
| The reader | `reader.py` (Python, already on Raspberry Pi OS). The program's user is in the `input` group so it can read the reader. |
| Backups | `visitor-sign-in-backup.timer` runs every night at about 2:30 AM, and "Back up now" runs it right away. |

Check on it:
- `systemctl status visitor-sign-in`
- `journalctl -u visitor-sign-in -f` shows taps, emails and the end of day as they happen.

## Tablets and office computers

- **More tablets:**
  1. In Admin → Settings → Records, tap **Connect another tablet or computer**. It shows the setup link and a QR code.
  2. On the new tablet, scan it in setup (*On a Raspberry Pi*), or tap **Connect this tablet to the same Pi** on the first setup step.
  3. Every tablet then shares the same visitors, visits, badges and settings.
- **The admin screen on an office computer:** open the same link in a browser on the office network. Hold the logo for 2.5 seconds and enter the PIN. A computer types with its own keyboard.
- **If the Pi can't be reached for a moment:** tablets keep signing visitors in. What they couldn't send waits on the tablet and goes when the Pi is back.
- **Keep the link private.** It works like a password for connecting. The admin PIN protects the admin screen.

## Email

In **Admin → Settings → Email**, enter the business email address the Pi sends from and an **app password** for it. Then tap **Save** and **Send a test email**.

The password is kept only on the Pi, in a file only the program can read. It's never shown again, never sent to a tablet, and never put in a backup.

An app password is a separate password that an email service makes for one device. Your usual password won't work, and shouldn't be used:

| Service | Where to make an app password |
|---|---|
| Gmail / Google Workspace | Google Account → Security → 2-Step Verification (turn it on) → App passwords |
| Outlook.com / Microsoft 365 | Microsoft account → Security → Advanced security options → App passwords. On Microsoft 365, your IT admin may need to allow SMTP sending for the mailbox. |
| iCloud | appleid.apple.com → Sign-In and Security → App-Specific Passwords |
| Yahoo | Account security → Generate app password |

The Pi knows the mail servers of these services. For any other service, open **Mail server** and enter its outgoing (SMTP) server and port from the service's help pages: 465, or 587 with STARTTLS. Mail is only ever sent encrypted.

What it sends:

| Email | To | When |
|---|---|---|
| Your visitor has arrived | The host (Setup → Hosts, with "Email hosts" on) | When their visitor signs in. The visitor is told "We've let Pat know you're here." |
| Visitor declined / Visitor flagged | The alert addresses (Setup → Screening questions) | When a screening answer declines or flags a visitor, with their photo if there is one |
| Daily summary | The alert addresses | At the end-of-day time: sign-ins, declines and flags, who was still inside, badges not returned, expected visitors who didn't come |
| Visitor records | The people chosen in Setup → Finishing touches | Every day, week or month: the visits since the last one, as a spreadsheet (CSV) |

If the network or the mail server is down, emails wait on the Pi and go out when it's back, for up to three days. Admin → Settings → Email shows the last email sent, how many are waiting, and any problem in plain words.

## Phone sign-in on the visitor Wi-Fi

1. In Admin → Settings → **Phone sign-in**, tap **Switch on**, then **Print the poster**. Put it by the door.
2. The poster's first QR code joins the visitor Wi-Fi. The second opens the sign-in page.

Once a phone joins the visitor Wi-Fi, the sign-in page usually opens by itself, so the second code is only needed if it doesn't. Visitors use the same questions, rules, finger signature, Spanish and polite declines as on a tablet. Their phone remembers them for signing out ("Leaving?"). They can also tap their pass on the reader.

- **Renaming the visitor Wi-Fi:** Admin → Settings → Phone sign-in → Visitor Wi-Fi name. The Pi renames it within a few seconds. Then print the poster again.
- **No internet on the visitor Wi-Fi.** Phones keep using their mobile data for everything else.
- **No visitor photo from phones.** Phones only allow the camera on secure (https) websites, and a page from the Pi isn't one, so phones skip the photo. Names, questions, rules, signatures and passes all work.
- **Limits:**
  - At most 60 phone sign-ins in 10 minutes, in case someone photographs the poster.
  - **Change the QR code** makes old posters stop working.
  - A phone can only sign in and out. It can never look anyone up or see the admin screen.

## Tap-to-sign-out

1. Plug a USB NFC/RFID reader into the Pi. Use the kind that types the card number, then Enter.
2. **Link each numbered pass's tag once:**
   1. In Admin → Badges, tap **Link tag** next to the pass.
   2. Tap the pass's NFC tag on the Pi's reader (or on the tablet's reader).
   3. While the admin screen is waiting for a tap, a tap on the Pi only links the tag. It doesn't sign anyone out.
3. From then on, when a visitor taps their pass on the Pi's reader as they leave, they're signed out and the pass is freed. No screen or phone is needed.

The visit record says "Pass tapped on the Raspberry Pi". A pass marked "not returned" by the end of day is cleared when it's tapped.

The Pi tells the reader from a keyboard by how fast it types, so a keyboard plugged in later isn't mistaken for it. A reader plugged in later is found within a few seconds.

## Backups

In **Admin → Settings → Backups**, choose where the Pi backs up every night:

- **To a USB stick plugged into the Pi.** FAT32, exFAT or NTFS. The backups go in its "Visitor Sign-In backups" folder.
- **To a shared folder** on an office computer or network storage (NAS):
  - the folder, like `//192.168.1.30/Backups`: the computer's address, then the shared folder, and any folder inside it
  - a user name and password allowed to write there

Or choose both. **Back up now** checks it works right away.

- **What's in a backup:** each backup is one file, `visitor-sign-in-2026-12-01-0230.tar.gz`. It holds the Pi's whole records folder: visitors, visits, badges, settings, photos, signatures and the setup key.
- **What's left out:** the email app password and the shared folder's password. Enter those again after restoring.
- **How many are kept:** the last 30 in each place.
- **Where to see it:** Admin → Settings → Backups shows when the last backup was made and where, or what went wrong.
- **Make the shared folder private.** A backup contains your visitor records.

### Restoring a backup

On a new or repaired Pi:

1. Install Visitor Sign-In as above.
2. Copy the backup file onto the Pi. From a USB stick:
   ```bash
   sudo mount /dev/sda1 /mnt
   ```
   The file is in `/mnt/Visitor Sign-In backups/`.
3. Restore it:
   ```bash
   sudo bash /opt/visitor-sign-in/server/restore-pi.sh "/mnt/Visitor Sign-In backups/visitor-sign-in-2026-12-01-0230.tar.gz"
   ```
   It stops Visitor Sign-In, keeps a copy of what was there in `/var/lib/visitor-sign-in.before-restore`, puts the backup in place, and starts it again.
4. Give the Pi the same address as before (the router's reservation). Tablets then reconnect by themselves, because the backup has the same setup key. Otherwise, scan the setup link again (in `setup-link.html`).
5. Enter the email app password again in Admin → Settings → Email, and the shared folder's password in Admin → Settings → Backups.

## Good to know

- **The records** are in `/var/lib/visitor-sign-in`:

  | File or folder | What's in it |
  |---|---|
  | `records.json` | Visitors, visits, badges and expected visitors |
  | `settings.json` | The settings |
  | `files/` | Photos and signatures, as pictures |
  | `backups/` | A copy of the records each day, the last 30 |
  | `config.json` | The Pi's id and setup key |
  | `mail.json`, `backup.json` | The email account and the backup choices, without passwords |

- **Daily jobs:**
  - At the end-of-day time, everyone still inside is signed out.
  - Records older than the retention period are deleted, as a tablet would.
- **A forgotten admin PIN:**
  ```bash
  sudo systemctl stop visitor-sign-in
  sudo -u visitorsignin /opt/visitor-sign-in-node/bin/node /opt/visitor-sign-in/server/visitor-server.mjs --data /var/lib/visitor-sign-in --set-pin 246810
  sudo systemctl start visitor-sign-in
  ```
- **The Pi's address changed:** reserve it in the router, then get the new link from `setup-link.html`, or run:
  ```bash
  sudo -u visitorsignin /opt/visitor-sign-in-node/bin/node /opt/visitor-sign-in/server/visitor-server.mjs --data /var/lib/visitor-sign-in --print-link
  ```
- **No visitor Wi-Fi showing up:**
  1. Check the country was given (`--country`).
  2. Run `nmcli con show visitor-wifi`.
  3. Restart the Pi once.
- **Trying it on a computer** (for testing; Node.js 22 or newer):
  ```bash
  npm run server
  ```
  Then open the setup link it prints. The visitor Wi-Fi, the reader and backups are for the Pi.
