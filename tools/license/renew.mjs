// Renews a license for another year (or to a date), usually after a payment.
//   npm run license:renew -- --id 3f9a1c2b7d4e5f60 [--paid check --amount 149 --ref 1234] [--until 2028-11-05 | --years 2]
//
// The new year starts from the current paid-until date (or today, if it ended
// long ago). Prints the new key: the customer enters it in Admin → Settings →
// License (typed, pasted, or scanned from --qr), and the kiosk is renewed.
//   [--qr renewal.svg]   also save the key as a QR code to scan
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { addYears, fail, findLicense, isDate, makeKey, money, opt, readLedger, recordPayment, today, writeLedger } from './lib.mjs';

const id = opt('id');
if (!id) fail('Usage: npm run license:renew -- --id <license id> [--paid check --amount 149 --ref 1234] [--until 2028-11-05 | --years 2]');
const ledger = readLedger();
const lic = findLicense(ledger, id);
if (!lic.until) fail(`License ${id} has no end date: nothing to renew.`);
let until = opt('until');
if (until && !isDate(until)) fail('--until should look like 2028-11-05');
if (!until) {
  const from = lic.until >= today() ? lic.until : today();
  until = addYears(from, Number(opt('years', '1')) || 1);
}
if (until <= lic.until) fail(`${until} isn't after the current paid-until date (${lic.until}).`);

const before = lic.until;
lic.until = until;
lic.key = makeKey(lic);
const paid = recordPayment(ledger, lic, `Renewal to ${until}`);
writeLedger(ledger);

console.log(lic.key);
console.error(`\n${lic.customer}: tablet ${lic.tablet || 'any'}, paid until ${until} (was ${before}).`);
if (paid) console.error(`Payment recorded: ${money(paid.amount)} by ${paid.method}${paid.ref ? ` (${paid.ref})` : ''}.`);
const qrFile = opt('qr');
if (qrFile) {
  const here = dirname(fileURLToPath(import.meta.url));
  const { qrSvg } = await import(pathToFileURL(join(here, '../../web/js/qr.js')).href);
  writeFileSync(qrFile, qrSvg(lic.key, { size: 360, label: 'Visitor Sign-In license key' }));
  console.error(`QR code saved to ${qrFile}.`);
}
console.error('Send the customer the new key: they enter it in Admin → Settings → License (or scan its QR code).');
