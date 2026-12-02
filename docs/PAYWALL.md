# Selling Visitor Sign-In: licenses per kiosk

The kiosk ships with per-tablet licensing that is **switched off**: with it off, the kiosk is free to use and no license is mentioned anywhere. This guide is for whoever sells the kiosk. It covers what selling costs, switching licensing on, selling a kiosk, renewals, and payments (checks included). Everything is checked offline: there's no website to run.

## How it works

- **One license per tablet.** Every tablet has a code, such as `K7M2-9XQ4`, shown in **Admin → Settings → License** and on the paused screen. The key you issue names that tablet and only works there.
- **Paid until a date.** Keys are signed with your private key (ECDSA P-256), and the kiosk checks them offline with the matching public key. Changing anything in a key (the customer, the tablet, the date) breaks the signature, and nobody can make a key without your private key.
- **Reminders and a grace period.** From 30 days before the paid-until date (`warnDays`), the admin screen reminds the staff. For 14 days after it (`graceDays`), everything keeps working and the admin screen says it's overdue.
- **Not paid: new sign-ins pause.** The welcome screen says "Sign-ins are paused. Please see the front desk." Underneath, for staff, it shows the tablet code and your contact details. Even then:
  - Signing out, badge returns, the roll call, the admin screen, history and exports keep working.
  - Nothing is deleted. Nobody is stuck inside, and the business always has its records.
  - A renewed key turns everything straight back on.
- **The trial:** 30 days (`trialDays`) from when setup is finished, then a license is needed. Setup itself is never paused.
- **Offline:** licenses are checked on the tablet, by the paid-until date in the key. To renew, send the customer the new key (typed, pasted, or a QR code to scan).
- **Clock tricks don't help:** the kiosk remembers the latest date it has seen, so setting the tablet's clock back after that doesn't stretch a license.
- **A phone sign-in QR code is licensed like a kiosk.** It has its own code (Admin → Settings → Phone sign-in), and its key is entered there and kept in the shared settings. When it isn't paid, visitors' phones show "Sign-ins are paused", and signing out still works. Issue it the same way: `npm run license:issue -- --customer "Acme" --tablet <the QR code's code>`.
- **Each tablet keeps its own key.** If a tablet's app data is erased, it gets a new code and needs a new key (re-issue it, for free if it's the same tablet).

## Switching it on

1. **Make your signing key** (once, on your own computer, in a folder you back up):

   ```bash
   npm run license:keygen        # writes license-private.pem, prints the public key
   ```

   Keep `license-private.pem` secret and backed up: anyone with it can make license keys, and without it you can't make new ones. It's in `.gitignore`.

2. **Edit `PAYWALL` in [`web/js/plans.js`](../web/js/plans.js):**

   ```js
   export const PAYWALL = {
     enabled: true,
     trialDays: 30, graceDays: 14, warnDays: 30,
     seller: 'Shock Tech', supportEmail: 'sales@yourcompany.com', supportPhone: '555-0100',
     price: '$499 per kiosk, then $149 a year',
     law: 'the State of Ohio',                              // the license agreement's governing law
     buyUrl: 'https://buy.stripe.com/your-payment-link',   // optional; checks are welcome either way
     publicKey: { kty: 'EC', crv: 'P-256', x: '…', y: '…' },  // printed by keygen
   };
   ```

3. Run the tests (`npm test` checks licenses end to end), then release a new version (push a `v*` tag).

## The license agreement

With licensing on, setup asks each business to accept the license agreement ([docs/legal/license-agreement.md](legal/license-agreement.md)), with the name of the person accepting it. The kiosk fills in `seller`, `supportEmail`, `supportPhone`, `price`, `law` and the trial and grace periods above. Who accepted it, the version and the date are kept with the kiosk's settings and shown in **Admin → Settings → License**.

It's a draft: have a lawyer review it first ([docs/legal/README.md](legal/README.md)). After changing it, update its `Version:` line, run `node scripts/sync-agreement.mjs` and release. Kiosks then ask their admin to accept the new version; sign-ins carry on meanwhile.

## Selling a kiosk

1. The customer installs the app. The tablet code is in **Admin → Settings → License**, and on the paused screen once the trial ends.
2. When they've paid (or with net-30 terms, when you invoice):

   ```bash
   npm run license:issue -- --customer "Acme Robotics" --tablet K7M2-9XQ4 --email owner@acme.com \
     --paid check --amount 499 --ref 1001
   ```

   This:
   - Prints the key (`VSI1.…`), paid for a year from today. Use `--until 2027-12-31` for another date.
   - Records the license and the payment in `licenses.json`.
   - With `--qr acme.svg`, also saves the key as a QR code to print or send.
3. Send the customer the key. They add it in **Admin → Settings → License**: type it, paste it, or scan the QR code with the tablet's camera.
`--any-tablet` instead of `--tablet` makes a key that works on any tablet, for your own kiosks.

## Renewals

```bash
npm run license:list -- --due 30            # licenses ending in the next 30 days (or already ended)
npm run license:renew -- --id 3f9a1c2b7d4e5f60 --paid check --amount 149 --ref 1002
```

Renewing adds a year from the current paid-until date, or from today if it ended long ago. `--until` or `--years 2` set something else. Send the customer the new key it prints (add `--qr renewal.svg` for a QR code), and they enter it in Admin → Settings → License.

## When a customer doesn't pay

- **Do nothing:** after the paid-until date and the 14-day grace period, the kiosk pauses by itself, offline.
- **A bounced check or a refund:** don't send the renewal key until it's paid. A key already sent works until its paid-until date, so for new customers, consider sending the key once the check has cleared.

## Payments and your records

- `licenses.json` holds every license (customer, tablet, paid until, status, notes) and every payment (date, amount, check, card or bank, reference). Back it up with your signing key. Never commit it: it's in `.gitignore`.
- `npm run license:payments -- --csv payments.csv` saves every payment as a spreadsheet for your accountant.
- **Checks:** deposit them with your bank's mobile app. Keep a W-9 ready, since businesses often ask for one before paying a vendor. Sales tax on software depends on the state, so ask your accountant.

## Limits to know about

- The check runs in the app on the tablet. It stops honest customers from running unpaid kiosks, but someone who edits the app's code could switch it off. **Keep the repository private** and give customers only the built APK.
- Changing your signing key makes every key issued with the old one stop working.

## What selling costs

| Part | Choice | Cost |
|---|---|---|
| The app | The APK, built by GitHub Actions and signed with your permanent key, sent to customers directly | Free |
| Google's developer verification | Google is making Android tablets install apps only from verified developers, even outside the Play Store (in four countries since September 2026, worldwide from 2027). Register once in the Android Developer Console | **$25 once**, with an ID check |
| Licenses | Signed keys made on your computer (`npm run license:*`), checked by the kiosk offline | Free |
| The Raspberry Pi (for customers who want one) | A Pi 4 or 5 with a case, power supply and SD card; a USB NFC reader | About $80 to $120, plus about $20 for a reader |
| Payments | Checks (no fee), or a Stripe Payment Link for cards | Stripe: about 2.9% + 30¢ per card payment, no monthly fee |
| Customer records | On their tablet or their own Raspberry Pi | Nothing to you |
| License agreement, privacy policy | Drafted in [docs/legal/](legal/README.md); a lawyer's review is worth paying for before launch | Review fee only |

## Before you sell

- [ ] **Make the GitHub repository private.** It's public under the Apache 2.0 license, which lets anyone build the app for free and remove the license check. Settings → General → Danger Zone → Change visibility.
- [ ] **Your license signing key:** `npm run license:keygen`, then paste the public key into `web/js/plans.js`. Back up `license-private.pem` and `licenses.json` in two safe places.
- [ ] **The Android signing key**, set once in GitHub secrets ([android/README.md](../android/README.md#updates)) and backed up. Every update must be signed with it, or customers must uninstall and reinstall.
- [ ] **Google's Android Developer Console:** register as an organization before Google's verification reaches your customers' countries.
- [ ] **For checks:** a business bank account with mobile deposit, the name checks are made payable to, a mailing address, and a W-9 ready.
- [ ] Optional: a Stripe account and a Payment Link for card payments.
- [ ] A support email address and phone number to show on the license screen.
- [ ] A lawyer's review of the drafts, then fill in `seller`, `supportEmail`, `supportPhone`, `price` and `law` in `PAYWALL`.
