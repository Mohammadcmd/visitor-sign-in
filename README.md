# Visitor Sign-In

A visitor sign-in kiosk for any business, on **Android tablets**, with an optional **Raspberry Pi** in the office for screenless sign-in. A short **setup wizard** makes it yours:
- your company name, logo and colors
- an admin PIN
- your NFC/RFID visitor badges or numbered passes
- where records are kept
- optional **screening questions**, which can politely decline a visitor or alert your staff (an admin can still override)

**Everything stays local.** Records are kept on the tablet or on your own Raspberry Pi. There's no website, account or token, and licenses are checked offline.

**Version 1.2.0** · [Raspberry Pi guide](server/README.md) · [Android app](android/README.md) · [Launch checklist](docs/LAUNCH.md) · [Changelog](CHANGELOG.md) · [Selling it](docs/PAYWALL.md) · [Privacy notice template](docs/privacy-notice.md) · [License agreement and privacy policy (drafts)](docs/legal/README.md)

| | | |
|---|---|---|
| ![Welcome screen](docs/screenshots/welcome.jpg) | ![Setup: where records are kept](docs/screenshots/setup-records.jpg) | ![Setup: screening questions](docs/screenshots/setup-screening.jpg) |
| Welcome screen, in your colors | Setup: on the tablet or on a Raspberry Pi | Setup: screening questions |
| ![An expected visitor](docs/screenshots/expected-visitor.jpg) | ![A question in Spanish](docs/screenshots/spanish.jpg) | ![A polite decline](docs/screenshots/declined.jpg) |
| Expected visitors are greeted | Spanish for visitors | A polite decline, with staff alerted |
| ![Admin: inside now](docs/screenshots/admin-inside.jpg) | ![Roll call](docs/screenshots/roll-call.jpg) | ![Admin: history](docs/screenshots/admin-history.jpg) |
| Admin: who's inside | Emergency roll call | History and CSV export |
| ![Signing the visitor rules](docs/screenshots/signature.jpg) | ![A signed copy in History](docs/screenshots/signed-copy.jpg) | ![The Raspberry Pi's email account](docs/screenshots/pi-email.jpg) |
| Visitors sign the rules with a finger | The signed copy, as the visitor saw it | The Pi's email account |
| ![The poster for the door](docs/screenshots/pi-poster.jpg) | ![Checking the tablet](docs/screenshots/setup-device.jpg) | ![A kiosk whose license has ended](docs/screenshots/license-paused.jpg) |
| A poster: join the visitor Wi-Fi, then sign in | Setup checks the tablet first | Sold per tablet: unpaid, new sign-ins pause |

```
web/       the kiosk (static HTML/CSS/JS, no build step), used by the app and served by the Pi
android/   the Android app that wraps web/ (guide: android/README.md)
server/    the Raspberry Pi program and its installer (guide: server/README.md)
scripts/   build-android.mjs builds the APK; build-server.mjs builds the Pi zip
tools/     license tools (tools/license/) and icon rendering (tools/icons/)
tests/     the record engine, licenses, the Pi, the reader script, file checks, and an end-to-end browser test
docs/      launch checklist, selling guide, privacy notice template, legal drafts, the Shock Tech preset, screenshots
```

## Getting started

1. **Try it:** `npm start`, then open `http://localhost:8080/web/?demo`. It's a sample company, with a panel that simulates badge taps and admin PIN `123456`. Nothing is saved.
2. **The files to send a customer:**
   - The **APK** (the Android app) for their tablets.
   - For a Raspberry Pi, the **Pi zip** (`npm run server:zip`, or from a release), with a START HERE note. See the [Raspberry Pi guide](server/README.md).
3. **Set it up:** the first setup step checks the tablet: camera, face recognition, badge reader, network, clock, storage, screen and software. It says how to fix anything. Then answer a few questions, and you're ready. The [launch checklist](docs/LAUNCH.md) has every step.

## Two ways to keep records

| | On this tablet | On a Raspberry Pi |
|---|---|---|
| Set up | Nothing else | A Raspberry Pi in the office, plugged into the office network, installed once ([guide](server/README.md)) |
| Tablets | One tablet | Any number, sharing one log |
| Admin screen | On the tablet | On any tablet, and on any office computer in a browser |
| Emails | Every so often the tablet asks staff to email the records, from the tablet's email app | The Pi sends them by itself: host emails, staff alerts, a daily summary, and the records on a schedule |
| Screenless sign-in | No | Its own visitor Wi-Fi with a sign-in page that opens by itself, and tap-to-sign-out on its reader |
| Backups | Export from Admin → History | Every night to a USB stick or a shared folder |

## Setup: the first start

Open the app on the tablet. The first time, it opens the setup wizard, which takes about 5 minutes:

| Step | What you choose |
|---|---|
| **0. This tablet** | Not a question: a check of the camera (with a live preview), face recognition, the badge reader (tap a card), the network, the clock and time zone, storage, the screen and the software. Each has a plain-language fix. Run it again any time from Admin → Settings → Diagnostics. |
| **1. Company** | Name, a tagline, and one brand color. Every screen's colors are worked out from it, with a live preview. Already using a Raspberry Pi with another tablet? **Connect this tablet to the same Pi** here. |
| **2. Admin login** | The admin's name and a 6 to 8 digit PIN. The PIN is only stored as a one-way hash, and easy PINs like `123456` are refused. |
| **3. Logo** | A PNG with a transparent background. The wizard checks the transparency and shrinks large files. No logo? A clean text logo in your color is made for you. |
| **4. Visitor badges** | One of: <ul><li>**NFC/RFID badges:** tap each card on the reader right there. They're numbered V1, V2, …</li><li>**Numbered visitor passes** without a reader: say how many you have, and the kiosk tells each visitor which one to take.</li><li>**None:** visitors sign out on the screen ("Leaving?").</li></ul> |
| **5. Records** | **On this tablet** (private, nothing to set up) or **On a Raspberry Pi** (shared by several tablets, emails, the admin screen on office computers). |
| **6. Connect** | Only with a Raspberry Pi. Scan the Pi's setup link QR code, or paste the link. |
| **7. Screening questions** | Optional. Pick ready-made questions (U.S. person for ITAR/EAR, illness symptoms, prohibited items, safety induction, tools, NDA, accessibility), or write your own: yes/no, multiple choice or short answer. For each one, choose: <ul><li>which answers **politely decline** the visitor, or **let them in and alert staff**</li><li>whether it's asked once or on every visit</li></ul> Choose the decline message, and with a Pi, who gets alert emails. |
| **8. Hosts** | Optional. The people visitors come to see, with their email addresses. Their names come up as visitors type. With a Pi, each host gets an email the moment their visitor signs in. |
| **9. Finishing touches** | <ul><li>**Photos:** every visitor, only declined visitors, or none. Plus face-recognition quick entry, visit reasons and visitor rules.</li><li>**Signatures:** a tick box, or visitors sign the rules with a finger (new visitors, or every visit).</li><li>**End of day:** an optional sign-out time, with a **daily summary email** when you use a Pi.</li><li>**Keep records for:** how long before they're deleted automatically.</li><li>**Email the visitor records:** how often, and to whom.</li><li>**Languages:** offer Spanish, and translate your own questions and rules.</li></ul> |

The last screen sums everything up and lists what to do next.

- **Changing anything later:** press and hold the logo on the welcome screen for 2.5 seconds, enter the PIN, then **Settings**.
- **Setting up another tablet:**
  - With a Pi: **Connect another tablet** in Admin → Settings.
  - On the tablet: export the settings from Admin → Settings and import them on the first step.

## What visitors see

1. **Welcome screen** with your logo, name and tagline. Tap anywhere to start, or tap **Español** to do everything that follows in Spanish.
2. **New visitor** or **Returning visitor**.
3. **New visitors** answer one screen at a time:
   1. their name
   2. their company, who they're visiting and why. Matching hosts are suggested as they type. If staff are expecting them, they're greeted and these are filled in.
   3. your screening questions
   4. a photo
   5. the visitor rules: a tick box, or signed with a finger
   6. an opt-in for quick entry next time
4. **Returning visitors** start typing their name. If they opted into quick entry, the camera may recognize them first. Questions marked "every visit" are asked again, and the rules are signed again if signatures are set to every visit.
5. **Finish:** tap any visitor badge on the reader.
   - With numbered passes, they're signed in and told which pass to take ("Please take visitor pass V4"). The kiosk gives out the lowest-numbered free pass. Someone signing in again keeps the pass they have. If every pass is out, they're still signed in and asked to get one at the front desk.
   - Without badges, they're signed in straight away.
6. **Leaving:** any of these signs them out.
   - Tap the badge on the tablet's reader at the welcome screen.
   - Tap the pass on the Raspberry Pi's reader.
   - Tap **Leaving?** and find their name.

   Signing out frees the pass and asks for it back. "Not you? Undo" stays up for a few seconds. A badge marked "not returned" (see End of day) is cleared when it's tapped.

### Declined visitors

When an answer is set to decline (for example "Not a U.S. citizen or permanent resident"):

- **What the visitor sees:** they still take their picture (unless photos are off), then see your polite message and "A member of our team has been notified". Nothing about why.
- **What's recorded:** the visit is recorded as **Declined**, with the answers and the photo.
- **How staff find out:**
  - A red dot appears on the welcome screen.
  - The visit shows in **Admin → Needs attention**.
  - With a Raspberry Pi, an alert email (with the photo) goes to the addresses you chose.
- **Overriding:**
  - A staff member can tap **Staff override** on the decline screen, enter the PIN and a reason, and the visitor finishes signing in.
  - Or, in **Needs attention**, **Let in** lets that visitor sign in normally at the kiosk for the next two hours.

  Either way the admin's name and reason are saved with the visit, which shows as "Visitor (override)".

Answers set to **let in and alert** sign the visitor in, mark the visit (for example "Needs induction"), and alert staff the same way.

### Signatures

Choose in setup (Finishing touches → Signature) whether the rules are agreed with a tick box or signed: **new visitors sign** once, at their first visit, or visitors sign **every visit**.

- **Signing:** visitors sign with a finger in the box under the rules, with **Clear** to start over. A tap or a dot isn't accepted.
- **What's kept:** the rules exactly as the visitor saw them (in their language, with your company name filled in), the statement they signed, their signature and the time.
- **Where:** on the tablet or the Pi. Open it from **Admin → History → Signed copy**.

Electronic signatures are generally accepted for agreements like these (in the U.S., under the ESIGN Act and UETA), but check what your policies and industry require. This isn't legal advice.

### Phone sign-in and screenless sign-in (Raspberry Pi)

- **The visitor Wi-Fi:** a Raspberry Pi runs its own open Wi-Fi, named after your business. When a phone joins, the sign-in page opens by itself, like hotel Wi-Fi.
- **Switching it on:** Admin → Settings → **Phone sign-in**, then print the poster for the door. Its first QR code joins the Wi-Fi, and its second opens the sign-in page.
- **On the phone:** visitors get the same questions, rules, signature, Spanish and polite declines, plus host emails and staff alerts. They sign out on their phone ("Leaving?"), by tapping their pass on the Pi's reader, or at the front desk.
- **Kept safe:**
  - Phones only sign visitors in and out. They never see other visitors, the staff list or the admin screen.
  - At most 60 phone sign-ins in 10 minutes. **Change the QR code** retires old posters.
  - The visitor Wi-Fi can't reach the office network or the internet.
- **No visitor photo from phones,** because phones only allow the camera on https websites.

See the [Raspberry Pi guide](server/README.md).

### Languages

Turn on **Offer Español** in setup (Finishing touches). Visitors can then choose Spanish on the welcome screen, or switch on the next screen. Each visitor starts again in English.

- **What's translated:** every visitor screen, every message and the on-screen keyboard. The keyboard's **àé** key types accented letters, which also helps with names like José Muñoz (searching ignores accents).
- **Your own text:** the built-in questions, rules, visit reasons and decline messages come translated. Your own text is listed in setup with a box for its Spanish, and anything left blank is shown in English.
- **Answers are recorded in English,** so screening rules, alerts and reports work the same in either language.
- **Setup and the admin screen stay in English.** More languages can be added in `web/js/i18n.js`.

## Admin screen

Press and hold the logo for 2.5 seconds, then enter the PIN. It closes itself after 3 minutes without a touch (not during a roll call).

- **Inside now:** everyone signed in, with a Sign out button.
  - **Roll call**, for an evacuation or drill: everyone on site as cards with their photo, company, host and badge. Tap each person as they're accounted for.
- **Expected:** visitors staff are expecting today and in the next two weeks. When one signs in, they're greeted by name and their details are filled in.
- **Needs attention:** declined and flagged visitors from the last two weeks, with photos and answers. **Let in** or **Mark reviewed**.
- **History:**
  - Every visit and decline from today, the last 7 or 30 days, or the last year, with search.
  - **Signed copy** shows what a visitor signed.
  - **Export visits (CSV)**, and **Export visitors (CSV)** with every screening answer. In the Android app, exports go to the tablet's Downloads folder.
- **Badges:**
  - Add badges by tapping them, link or relink tags (on the tablet's reader or the Pi's), retire or restore badges.
  - Badges not returned at the end of day are marked until they come back.
- **Settings:** edit any part of the setup; export the settings; start over. Also:
  - **Records:** where they are. With a Pi, **Connect another tablet or computer**, with a QR code.
  - **Email** and **Backups** (with a Pi): the account the Pi sends from, with **Send a test email**, and where it backs up every night, with the last backup's date and any problem.
  - **Phone sign-in** (with a Pi): the QR code, the poster and the visitor Wi-Fi's name.
  - **Diagnostics:** app version, the connection to the Pi and its version, items waiting to be sent, storage, badge reader, camera, face recognition and offline start-up. **Check this tablet** runs the setup check again.
  - **License** (only when licensing is switched on): this tablet's code, the trial or license and its paid-until date.

## Where records are kept

- **On this tablet:** visitors, visits, badges and photos stay in the app's storage on that tablet, private and offline.
  - Export from Admin → History now and then.
  - If you choose, the kiosk asks staff every day, week or month to email the visits as a spreadsheet, after the admin PIN. It sends from the email app signed in on the tablet, to the people chosen in setup. Staff can answer "Not right now", or "Ask again in 15 minutes".
- **On a Raspberry Pi:** everything is in its records folder: `records.json`, `settings.json`, and photos and signatures as image files. It backs up every night. Tablets keep working through network drops: what they couldn't send waits on the tablet, and a retried request is never written twice. See the [Raspberry Pi guide](server/README.md).
- **Keeping records only as long as needed:** with a retention period set (30 days to 2 years), the kiosk or the Pi deletes once a day:
  - visits older than that
  - visitors who haven't come back since, with their photos, signed copies and face data
  - past expected visitors

  Badges and settings are kept.

## The tablet

- **The Android app:** see [android/README.md](android/README.md). It runs full screen, locked to the app, starts after a reboot, and can have a Raspberry Pi connection built in. It's signed with the seller's permanent key, so new versions install as updates.
- **NFC/RFID reader:** any USB or Bluetooth reader that acts as a keyboard (types the card number, then Enter). The kiosk tells a tap from typing by its speed. While such a reader is connected, tablets hide their own keyboard, so the kiosk brings its own.

## Releases

| Workflow (Actions tab) | What it does |
|---|---|
| **Tests** | On every push: unit tests and the end-to-end test in Chromium. Screenshots are attached to each run. |
| **Build Android app** | On every change to the app: an APK to download (`visitor-sign-in`). |
| **Release** | Push a tag like `v1.2.0` (matching `package.json`): a GitHub Release with the APK and the Pi zip, with notes from the changelog. |

The version lives in `package.json` and `web/config.js`, and the tests check they match. The Android version code is worked out from it, so each release installs as an update.

## Selling it

The kiosk includes per-tablet licensing, **switched off** until you turn it on:

- **Keys for one tablet:** each key names a tablet (by its code) and the date it's paid until. You sign them with your own key, and the kiosk checks them offline.
- **Reminders, then a pause:** the admin screen reminds staff before the date and allows a grace period after it. Then new sign-ins pause until the license is renewed.
- **Nothing is lost while paused:** signing out, the roll call, the admin screen and exports keep working, and records are never deleted.
- **Renewing:** send the customer the new key (typed, pasted, or as a QR code to scan).
- **Tools on your computer:** issue, renew, list what's due, and keep a payments ledger with checks included (`npm run license:*`).
- **A license agreement in setup:** the business accepts it with a name, and the kiosk keeps who and when. Drafts of the agreement and a privacy policy, for a lawyer to review, are in [docs/legal/](docs/legal/README.md).

See [docs/PAYWALL.md](docs/PAYWALL.md).

## Speed

Built for modest tablets. On a CPU slowed to a quarter of a laptop's, the kiosk is ready in about a second, and taps respond within a frame or two. Face recognition (8 MB) loads only when it's used, after the kiosk is showing and the tablet is idle.

## Privacy

- **Face recognition** runs on the tablet with [face-api.js](https://github.com/vladmandic/face-api). It's opt-in per visitor, and photos are never sent to a recognition service. Biometric privacy laws vary, so check the opt-in wording meets yours.
- **Matching:** a match needs most frames to agree, a close distance and a clear gap to the next person. Anything less falls back to typing a name. Thresholds are in `web/config.js`.
- **Signatures** are personal data. They're kept only as a signed copy of the rules, and deleted with the records they belong to.
- **What visitors are told:** they're asked not to enter ID numbers or other sensitive details. Declined visitors only see your general message; admins see the answers.
- **Records** stay on the tablet or on your Raspberry Pi. The Pi only sends the emails you set up.
- **Retention and notice:** set a retention period so records don't outlive their purpose, and post a notice by the kiosk ([template](docs/privacy-notice.md)).
- **Keep the setup link private:** anyone with it can connect to the Pi.

## Testing

- `npm test` runs:
  - the record engine and license keys end to end
  - the Raspberry Pi: its keys and the phone key's limits; the office network and the visitor Wi-Fi's captive portal, kept apart; email through a real SMTP conversation with a local test server (TLS and STARTTLS, app passwords, waiting and retrying, host emails, alerts with photos, the daily summary, the scheduled records); tap-to-sign-out and linking; backups, keeping 30, and restoring; the Pi zip
  - the reader script, fed fake key events
  - file checks: versions, that every module the kiosk loads exists, translation placeholders, and that nothing refers to a website
- `npm run test:e2e` runs the kiosk in Chromium with a fake camera:
  - setup on the tablet with badges and screening questions; sign-ins, a decline and a staff override; the admin screen; the "email the records?" question
  - a tablet set up on a real Pi program; its email account; alerts and host emails; a second tablet and an office computer sharing the log; phone sign-in on the visitor Wi-Fi; tap-to-sign-out on the Pi's reader; backups
  - Spanish, signatures, offline start-up, and licensing switched on

  Set `SHOTS=<folder>` to save screenshots.

## Shock Tech

This kiosk started as Shock Tech, Inc.'s own. To set a tablet up exactly as Shock Tech's was, import [docs/presets/shock-tech.json](docs/presets/shock-tech.json) on the first setup step, then choose a PIN. It has:
- the logo, colors and tagline
- the visit reasons and ITAR rules
- the citizenship question, which flags foreign nationals

To update tablets that already have the old Android app, build with `KIOSK_APP_ID=com.shocktech.visitorkiosk` (see android/README.md). Tablets made device owner keep their locked kiosk mode.

The visitor questions, rules and compliance approach were first adapted from the Rehtek visitor sign-in specification in `docs/reference/`.
