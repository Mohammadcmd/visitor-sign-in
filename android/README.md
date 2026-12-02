# Visitor Sign-In: Android app

The kiosk from `web/` packaged as an Android app (APK) for a lobby tablet. It runs full screen, keeps the screen on and keeps the tablet locked to the app. On first start it opens the setup wizard (see the main README), where records are kept on the tablet or on a Raspberry Pi in the office ([server/README.md](../server/README.md)). Optionally, a Pi's connection can be built into the app, so a tablet needs no connecting at all.

## What you need

- **An Android tablet** running Android 7.0 or newer, ideally with a front camera.
  - Open the Play Store and update **Android System WebView** (or **Google Chrome**). The app runs inside it, and old versions are slow or missing features.
- **A USB NFC reader that acts as a keyboard.** Most generic Amazon readers do: they type the card number and press Enter.
  - Plug it in with a USB-C or micro-USB OTG adapter if the tablet has no full-size port.
  - Test it first: open any app with a text box and tap a card. If a number appears, it will work.
- **NFC cards or key fobs** for the visitor badges.

## 1. Get the APK

**Option A: from GitHub**

1. Go to **Actions → Build Android app → Run workflow** (it also runs on every push that changes the app).
2. When the run finishes, download **visitor-sign-in** from its page. The download is a zip containing the APK.

Optional repository secrets (**Settings → Secrets and variables → Actions**):
- `KIOSK_API_URL` and `KIOSK_KEY`: build a Raspberry Pi's connection into the app. Both are in the Pi's setup link: the `api=` part (like `http://192.168.1.20:8080/box/…`, decoded) and the `key=` part (`k-…`). Every tablet with this APK then connects to that Pi on its own. Give the Pi a fixed address in the router first.
- `KIOSK_APP_ID`: the Android app id (default `com.visitorsignin.kiosk`). Set it to the id of an app that's already on your tablets, so they take the new version as an update.
- The signing secrets under **Updates** below.

**Option B: build it on a computer** that has Node 22, Java 21 and the Android SDK:

```bash
npm ci
npm run android:build
# or, with a Raspberry Pi's connection built in:
KIOSK_API_URL="http://192.168.1.20:8080/box/…" KIOSK_KEY="k-…" npm run android:build
# → dist/visitor-sign-in.apk
```

Without `KIOSK_API_URL` and `KIOSK_KEY`, the setup wizard lets you choose: records on the tablet, or on a Raspberry Pi.

## 2. Install it on the tablet

1. Copy the APK to the tablet (USB cable, a USB stick, or email) and open it.
2. Android asks to allow installs from that source. Allow it, then tap **Install**.
3. Open **Visitor Sign-In**. When asked, allow the **camera**. The setup wizard opens.
4. Android asks whether to **pin** the app. Tap **Got it / Start**. This keeps visitors inside the kiosk.

### Make it start by itself

So the kiosk comes back after a power cut or reboot:

1. Press the tablet's **Home** button.
2. Android asks which app to use as Home. Choose **Visitor Sign-In** → **Always**.

To undo this later: **Settings → Apps → Default apps → Home app**.

### Tablet settings worth changing

- **Display → Screen timeout:** the longest available. The app also keeps the screen on while it's open.
- **Battery:** keep the tablet plugged in. On Samsung, turn on **Protect battery** (85% limit) if available.
- **Sound:** turn notification sounds off.

## 3. Badges

The setup wizard registers badges as you tap them. To add more later: hold the logo on the welcome screen for 2.5 seconds, enter the admin PIN, go to **Badges → Add badge**, then tap each card on the reader. They're numbered V1, V2, … in order. With a Raspberry Pi, cards can also be tapped on the Pi's reader.

## Exports and email

CSV exports and the settings backup (admin screen → History and Settings) are saved to the tablet's **Downloads** folder. On Android 9 and older they go to the app's own folder instead (`Android/data/<app id>/files/Download`); the kiosk shows the exact path.

With records on the tablet, the kiosk can ask staff every so often to email the visits (Setup → Finishing touches → Email the visitor records). "Yes, email it" opens the tablet's email app with the spreadsheet attached and the recipients filled in, so an email account must be signed in on the tablet (Gmail or another email app).

## The office network

With a Raspberry Pi, the tablet reaches it over the office Wi-Fi at its local address (`http://192.168.…`). There's no https certificate for a local address, so the app allows plain http (`network_security_config.xml`). It makes no other network requests. Connect the tablet to the office network, not the Pi's visitor Wi-Fi.

## Admin: getting out of the kiosk

In the admin screen, **Unlock tablet** (tap twice) releases the pin for 5 minutes so you can reach Android settings. The kiosk locks itself again the next time it's opened.

The welcome screen's **Exit admin** button only leaves the admin screen. It doesn't unlock the tablet.

## Optional: fully locked kiosk (device owner)

App pinning can be undone by someone who knows the button combination. For a tablet visitors can't leave at all, make the app the tablet's **device owner**. Android then locks it silently: no pin prompt, and the home and recent-apps buttons are disabled.

This needs a computer with `adb`, and **a freshly reset tablet with no Google account added yet**:

```bash
adb install dist/visitor-sign-in.apk
adb shell dpm set-device-owner com.visitorsignin.kiosk/com.visitorsignin.kiosk.KioskAdminReceiver
```

To undo it, factory-reset the tablet.

## Updates

- Every build is signed. Android only installs a new version **over** the old one if both were signed with the same key.
- Builds without a release key use a throwaway debug key. To install a newer debug build, uninstall the old app first. With a Raspberry Pi nothing important is lost, because the visits live on the Pi. With records on the tablet, uninstalling erases them, so use a release key (below).
- To sign every build with one permanent key, create a keystore once and add it to the GitHub secrets:

  ```bash
  keytool -genkeypair -v -keystore visitor-kiosk.jks -alias kiosk -keyalg RSA -keysize 2048 -validity 10000
  base64 -w0 visitor-kiosk.jks   # → KIOSK_KEYSTORE_BASE64
  ```

  Also set `KIOSK_KEYSTORE_PASSWORD`, `KIOSK_KEY_ALIAS` (`kiosk`) and `KIOSK_KEY_PASSWORD`.
- Keep the `.jks` file somewhere safe. If it's lost, future updates need an uninstall first.

## Troubleshooting

| Problem | Fix |
|---|---|
| Badge taps do nothing | Tap anywhere on the kiosk screen once, so it has keyboard focus. Check that the reader types numbers in another app. |
| A small "Offline · reconnecting…" label | The tablet can't reach the Raspberry Pi: check the Pi is on, the tablet is on the office Wi-Fi, and the Pi's address hasn't changed. What couldn't be sent waits on the tablet and goes once it's back. (With records on the tablet, there's nothing to reach.) |
| Animations stutter | The app turns off blur effects automatically on slower tablets. Updating Android System WebView also helps. |
| The camera bubble says "Camera off" | Allow the camera: **Settings → Apps → Visitor Sign-In → Permissions → Camera**. |
| Everything looks small | The app scales itself to fit the screen. A tablet with a larger screen shows it bigger. |

## Changing the icon

The launcher icon and splash screens are rendered by `tools/icons/render.js`. Change its colors (or the mark) and run `node tools/icons/render.js`.

## Earlier Shock Tech tablets

Tablets with the earlier Shock Tech build have the app id `com.shocktech.visitorkiosk`. To update them in place instead of installing a second app, build with `KIOSK_APP_ID=com.shocktech.visitorkiosk` and the same signing key. Tablets already made device owner keep their fully locked kiosk mode: the app still includes the receiver under its original name (`com.shocktech.visitorkiosk/.KioskAdminReceiver`).
