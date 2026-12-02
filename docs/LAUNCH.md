# Launch checklist

Everything needed to put the kiosk into use, in order. Allow about an hour for the first tablet, most of it unhurried testing, plus about half an hour for a Raspberry Pi.

## 1. Decide

- [ ] **Where records live.**
  - *On this tablet:* one tablet and the simplest setup.
  - *On a Raspberry Pi:* several tablets sharing one log, the admin screen on office computers, emails (host emails, alerts, a daily summary, the records on a schedule), phone sign-in on the Pi's own visitor Wi-Fi, tap-to-sign-out, and nightly backups.
- [ ] **How visitors sign out.** One of:
  - NFC/RFID badges. Buy a reader that "types" the card number, plus cards or fobs.
  - Numbered passes.
  - On screen, with no badges.

  With a Pi, a reader on the Pi lets visitors tap their pass on the way out.
- [ ] **What you ask.** Only questions your business is required or entitled to ask. Decide what each answer does: nothing, politely decline, or let in and alert staff.
- [ ] **How long you keep records.** Pick a period your policies allow (Setup → Finishing touches → Keep visitor records for).
- [ ] **Who the admins are**, and who receives alert emails, the daily summary and the records.

## 2. The Raspberry Pi (skip for "On this tablet")

Follow [server/README.md](../server/README.md):

- [ ] Raspberry Pi OS Lite on the Pi, with SSH on. Plug it into the office network with a cable.
- [ ] Copy the `visitor-sign-in-pi` folder to it and run `sudo bash server/install-pi.sh --country US` (your country).
- [ ] Reserve the Pi's address in the router (a DHCP reservation).
- [ ] Keep the setup link it shows somewhere private.

## 3. The tablet

- [ ] Get the APK from the seller (or the latest **Release**, or **Actions → Build Android app → visitor-sign-in**).
- [ ] Install it, allow the camera, accept app pinning, and choose it as the **Home app** so it returns after a reboot ([android/README.md](../android/README.md)).
- [ ] With a Pi: connect the tablet to the **office** Wi-Fi (not the visitor Wi-Fi).

## 4. Set up

- [ ] **Run the setup wizard on the tablet.** Its first step checks the tablet: fix anything it flags (it says how), tap a badge on the reader, and look at the camera once.
- [ ] **With a Pi:** choose **On a Raspberry Pi** and scan the setup link's QR code.
- [ ] **Choose an admin PIN** only admins know (6 to 8 digits). It's stored as a one-way hash, and can be changed in Admin → Settings → Admin login.
- [ ] **Register the badges** by tapping them during setup (or later in Admin → Badges). Label each card with its number (V1, V2, …).
- [ ] **Decide how visitors agree to the rules:** a tick box, or a signature from new visitors or at every visit (Finishing touches → Signature).
- [ ] **Choose how often the records are emailed, and to whom** (Finishing touches → Email the visitor records).
- [ ] **Offer Spanish** if your visitors would use it, and translate your own questions and rules (Finishing touches → Languages).
- [ ] **With a Pi, in Admin → Settings:**
  - **Email:** the business email address and an app password, then **Send a test email**.
  - **Backups:** a USB stick in the Pi, a shared folder, or both, then **Back up now**.
  - **Phone sign-in:** switch it on, check the visitor Wi-Fi's name, and print the poster for the door.
  - **Badges:** link each numbered pass's NFC tag (tap it on the Pi's reader).
- [ ] **More tablets:** Admin → Settings → **Connect another tablet or computer**, then scan the QR code with each tablet. Open the same link on office computers for the admin screen.

## 5. Test before the first visitor

- [ ] **Sign in** as a new visitor, start to finish, as a visitor would.
- [ ] **Sign in again** as a returning visitor, by name, and with quick entry if it's on.
- [ ] **A decline:** answer a screening question so it declines. Check:
  - the polite message
  - the red dot
  - Admin → Needs attention
  - with a Pi, the alert email
- [ ] **Overrides:** use **Staff override** on the decline screen, and **Let in** from Needs attention.
- [ ] **Sign out** (badge tap, pass tap on the Pi, or "Leaving?") and try **Undo**.
- [ ] **An expected visitor:** add one and sign in as them. With a Pi, check the host email.
- [ ] **Signatures:** with signatures on, sign in a new visitor with a finger, then open Admin → History → Signed copy.
- [ ] **Phone sign-in** (with a Pi): join the visitor Wi-Fi with a phone. The sign-in page should open by itself. Sign in, then sign out on the phone.
- [ ] **Diagnostics:** open **Admin → Settings → Diagnostics**. Everything should read normally: the connection, the Pi's version, the badge reader and the camera.
- [ ] **Roll call:** run one once so staff know where it is.
- [ ] **Clear the test records:**
  - on the tablet: Admin → Settings → Start over, and set up again
  - with a Pi: reinstall it from scratch, or keep them as a test

## 6. On the day

- [ ] Put up the privacy notice by the kiosk ([template](privacy-notice.md)).
- [ ] Keep the tablet plugged in, with the badge tray next to the reader.
- [ ] Show front-desk staff:
  - the admin screen (hold the logo 2.5 s)
  - Needs attention
  - Expected
  - Roll call
  - Staff override

## Keeping it running

- **Updates:**
  - Android: install the new APK over the old one. It's signed with the same key, so it installs as an update.
  - Raspberry Pi: copy the new folder to it and run `install-pi.sh` again. The records are kept.
  - If the Pi needs updating, Admin → Settings → Diagnostics says so.
- **Backups:**
  - With a Pi, it backs up every night, and Admin → Settings → Backups shows the last backup. To restore one, see [server/README.md](../server/README.md#restoring-a-backup).
  - On the tablet, export visits and visitors from Admin → History now and then, and keep the settings file from Admin → Settings → Export settings.
- **Forgotten PIN:**
  - With a Pi: `--set-pin` ([server/README.md](../server/README.md#good-to-know)).
  - On the tablet: Start over is behind the PIN, so the only way back in is to clear the app's data (or reinstall it) and set up again. That also erases the records kept on the tablet. Keep the PIN somewhere safe, and export regularly.
- **Something wrong?** Admin → Settings → Diagnostics first, then [android/README.md](../android/README.md#troubleshooting) and [server/README.md](../server/README.md).
