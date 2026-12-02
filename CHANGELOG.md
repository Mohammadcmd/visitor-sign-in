# Changelog

## 1.2.0 — everything local: Android tablets and a Raspberry Pi

Visitor Sign-In now runs only on things the business owns: Android tablets, and a screenless Raspberry Pi in the office. There's no website, account or token. Licenses are checked offline.

**A Raspberry Pi in the office** ([server/README.md](server/README.md))
- **One log for every tablet.**
  - Setup → Records → **On a Raspberry Pi**: scan the Pi's setup link, or paste it.
  - More tablets join with **Connect another tablet**, or from the first setup step.
  - Tablets keep working through network drops and send what's waiting when the Pi is back.
- **The admin screen on any office computer,** in a browser, typed with the computer's own keyboard.
- **Email from the Pi**, from the business's own account (an app password, kept only on the Pi, never shown or backed up). Admin → Settings → Email has **Send a test email**. It sends:
  - host emails when a visitor arrives (the visitor is told their host knows)
  - staff alerts for declines and flags, with the photo
  - the daily summary at the end of day
  - the visits since the last time as a spreadsheet, every day, week or month, to the people chosen in setup

  Emails wait and retry when the network or mail server is down.
- **Its own visitor Wi-Fi.** An open network named after the business, with no internet. Joining phones are sent to the sign-in page by themselves, like hotel Wi-Fi. A firewall keeps it apart from the office network and the admin screen. The name can be changed in Admin → Settings → Phone sign-in, and the poster's first QR code joins it.
- **Tap-to-sign-out.** A USB NFC/RFID reader on the Pi signs a visitor out when they tap their pass. Link each pass's tag once in Admin → Badges, on the Pi's reader or the tablet's. Works on 32-bit and 64-bit Raspberry Pi OS Lite.
- **Nightly backups** of the whole records folder, without the passwords:
  - to a USB stick, a shared folder on an office computer or network storage, or both
  - the last 30 kept
  - the last backup and any problem shown in Admin → Settings → Backups
  - `restore-pi.sh` puts one back
- **The installer** (`install-pi.sh`) sets up everything to start at power-up on Raspberry Pi OS Lite:
  - Node.js from nodejs.org for the Pi's processor
  - the service, the visitor Wi-Fi, its firewall and addresses
  - the reader and the backups

  For a Pi 3, 4, 5 or Zero 2 W (with a USB Ethernet adapter). It shows the setup link as a QR code when it finishes.
- `--set-pin` resets a forgotten admin PIN on the Pi.

**Tablets without a Pi**
- Every so often (as chosen in setup), the kiosk asks staff whether to email the visits as a spreadsheet. The email goes to the people chosen in setup, from the email app signed in on the tablet, after the admin PIN.
- Staff can answer **Yes, email it**, **Not right now**, or **Ask again in 15 minutes**.

**The Android app**
- Signed with the seller's permanent key, so later versions install as updates.
- Can reach a Raspberry Pi on the office network.

**Fixes**
- An expected visitor was told "Pat will be told you're here" even when nothing would tell Pat. Now it's only said when the Pi will email them.
- A Pi one version behind no longer switches off signatures.
- Typing on a visitor's phone or an office computer is no longer taken for a badge reader.

**Removed**
- Google Sheets and its Apps Script backend: tablets share records through a Raspberry Pi instead, which also sends the emails.
- The website and its hosting service, the parked cloud service, and the website relay for the Pi.
- Licenses no longer read status files from a website, so there's no switching a license off from afar. To renew, send the new key (or its QR code: `license:renew -- --qr renewal.svg`).
- The install page, the update check, the browser kiosk for iPads, and the GitHub Pages workflow.
- The Windows and Mac start files: screenless sign-in is on a Raspberry Pi.
- The visitor's emailed signed copy, which needed Google.
- Old leftovers: the earlier demo APK, demo videos and their tools.

## 1.1.0 — signatures

**Visitors**
- Visitors can sign the visitor rules with a finger instead of ticking a box: new visitors once, or every visit. A tap isn't accepted as a signature, and **Clear** starts over. Set up in Finishing touches → Signature.

**Staff**
- Admin → History: **Signed copy** shows the rules as the visitor saw them, in their language, with their signature and the time. The visits CSV has a Signed copy column.
- Retention deletes signed copies along with the visits and visitors they belong to.

**Fixes**
- The "we couldn't see your face clearly" note no longer appears on a later step when the photo check finishes after the visitor has moved on.

## 1.0.0 — first release for any business

The kiosk that began as Shock Tech's own visitor sign-in, made configurable for any business.

**Setting up**
- A setup wizard on first start covers:
  - company name, tagline and brand color
  - admin name and PIN
  - logo (PNG, transparency checked)
  - NFC/RFID visitor badges, or none
  - where records are kept
  - screening questions and hosts
  - photos, quick entry, visit reasons, rules, end of day, retention and languages
- Every part can be changed later in Admin → Settings. Settings export and import, and a ready-made Shock Tech preset (`docs/presets/shock-tech.json`).

**Visitors**
- New and returning visitors, face-recognition quick entry (opt-in), badge tap or on-screen sign-in and sign-out.
- Screening questions that politely decline (with a photo and a staff alert) or let a visitor in and flag them. Staff can override on the spot or from the admin screen.
- Host names suggested as visitors type.
- Expected visitors are greeted and their details filled in.
- Spanish for every visitor screen, with translations for the business's own text.

**Staff**
- Admin screen with:
  - Inside now, with an emergency roll call
  - Expected
  - Needs attention
  - History, with CSV export
  - Badges, including badges not returned
  - Settings, with Diagnostics
- Records are deleted automatically after the period chosen in setup.

**Getting started**
- Setup starts by checking the tablet (camera, face recognition, badge reader, network, clock, storage, screen, software), with fixes in plain words. Diagnostics can run it again.

**Selling it**
- A license system, switched off by default, with signed license keys checked offline and tools to make them (`docs/PAYWALL.md`).

**Running it**
- Android app: kiosk mode, starts on boot, offline start-up.
- Fast on modest tablets: the kiosk is ready in about a second, and face recognition loads only when it's used.
- GitHub Actions: tests on every push, an APK on every change, and a GitHub Release with the APK for every `v*` tag.
