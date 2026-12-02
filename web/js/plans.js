// Licenses: each kiosk tablet is sold with a license that's renewed yearly.
// Ready to switch on (see docs/PAYWALL.md).
//
// With PAYWALL.enabled false (the default) the kiosk is free to use and no
// license is ever mentioned.
//
// A license key is signed with your private key (ECDSA P-256), so the kiosk
// checks it on its own, offline, and nobody can make one without that key. Each
// key names one tablet (its tablet code, shown in Admin → Settings → License)
// and the date it's paid until. It only works on that tablet.
//
// When the yearly fee isn't paid (nothing is ever deleted or hidden):
//   - From warnDays before the paid-until date, the admin screen reminds the staff.
//   - For graceDays after it, everything keeps working; the admin screen says it's overdue.
//   - After that, or once you switch the license off: new sign-ins pause. Signing
//     out, badge returns, the roll call, the admin screen and exports keep
//     working, so nobody is stuck inside and the business always has its records.
//     A renewed key turns it straight back on.
// The trial works the same way: everything for trialDays after setup, then a
// license is needed.
//
// Everything is checked offline, on the tablet: nothing is fetched from
// anywhere. To renew, the customer enters the new key (or scans its QR code).
import { settings } from './settings.js';
import { b64url, verifySigned } from './signed.js';

export const PAYWALL = {
  enabled: false,
  trialDays: 30,
  graceDays: 14,
  warnDays: 30,
  // Who sells the kiosk, shown on the license screen and when a kiosk is paused.
  seller: '',
  supportEmail: '',
  supportPhone: '',
  // Shown on the license screen, such as '$499 per kiosk, then $149 a year'.
  price: '',
  // The law the license agreement is under, such as 'the State of Ohio' (docs/legal/license-agreement.md).
  law: '',
  // Your checkout page (a Stripe Payment Link…). Shown as a link and a QR code. Checks are welcome too.
  buyUrl: '',
  // The public half of your signing key, from tools/license/keygen.mjs: { kty: 'EC', crv: 'P-256', x: '…', y: '…' }
  publicKey: null,
};

/** What a license includes (every feature; listed on the license screen). */
export const FEATURES = {
  cloud: 'A Raspberry Pi: several tablets sharing one log, screenless sign-in and email',
  screening: 'Screening questions',
  hostEmails: 'Emails to hosts when their visitor arrives',
  expected: 'Expected visitors',
  languages: 'Spanish for visitors',
  quickEntry: 'Quick entry by face',
  export: 'CSV export of visits and visitors',
  dailySummary: 'Daily summary email',
  signatures: 'Signatures on the visitor rules',
};
export const FREE_LIMITS = { screeningQuestions: Infinity };
export const PLANS = { pro: { name: 'Kiosk license', features: Object.keys(FEATURES) } };

/**
 * Whether a feature can be used. A license covers every feature, and a kiosk
 * without one is paused at the welcome screen instead (see isPaused), so the
 * admin screen, exports and settings always keep working.
 */
export const can = () => true;

// ------------------------------------------------------------------ this tablet

const KEYS = { code: 'kiosk-tablet-code', license: 'kiosk-license-v1', time: 'kiosk-latest-time' };
const local = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage not available */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* storage not available */ } },
};
const CODE_RE = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
let code = null;

// A phone sign-in QR code is licensed like a kiosk: its code and key are in the shared settings.
let point = null;
/** On a visitor's phone: use the QR code's code and license instead of this device's. */
export function usePoint(p) { point = p && p.code ? { code: p.code, key: p.license || '' } : { code: 'NONE-NONE', key: '' }; }

/** This tablet's code, such as K7M2-9XQ4: made once, kept with the kiosk's data. A license names it. */
export function tabletCode() {
  if (point) return point.code;
  if (code) return code;
  const saved = local.get(KEYS.code);
  if (CODE_RE.test(saved || '')) { code = saved; return code; }
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map((b) => alphabet[b % 32]).join('');
  code = `${chars.slice(0, 4)}-${chars.slice(4)}`;
  local.set(KEYS.code, code);
  return code;
}

/** The latest date this tablet has seen, so setting its clock back doesn't stretch a license. */
function trustedNow() {
  const seen = Number(local.get(KEYS.time)) || 0;
  return Math.max(Date.now(), seen);
}

// ------------------------------------------------------------------ license keys

/**
 * Checks a license key. Resolves with its details ({ id, customer, tablet,
 * expires, issued }) or throws an Error with a message for the admin. With
 * forTablet, a key for another tablet is refused.
 */
export async function verifyLicense(text, publicKey = PAYWALL.publicKey, forTablet = '') {
  const { data, error } = await verifySigned('VSI1', text, publicKey);
  if (error === 'format') throw new Error("That doesn't look like a license key. It starts with VSI1.");
  if (error === 'no_key') throw new Error("This copy of the kiosk can't check license keys yet.");
  if (error) throw new Error("That license key isn't valid. Check it was copied completely.");
  if (!PLANS[data.plan]) throw new Error("That license is for something this kiosk doesn't know. Update the kiosk.");
  const info = {
    id: String(data.id || ''), customer: String(data.customer || ''), plan: data.plan, tablet: String(data.tablet || ''),
    tablets: Number(data.tablets) || 0, expires: String(data.expires || ''), issued: String(data.issued || ''),
  };
  if (forTablet && info.tablet && info.tablet !== forTablet) {
    throw new Error(`That license is for tablet ${info.tablet}. This tablet is ${forTablet}: ask for a key for this tablet.`);
  }
  return info;
}

/** For tools and tests: the text a license key signs. */
export const signedPart = (payload, prefix = 'VSI1') => `${prefix}.${b64url(new TextEncoder().encode(JSON.stringify(payload)))}`;

// ------------------------------------------------------------------ the license, worked out

const OFF = { status: 'off', license: null, daysLeft: 0, until: '', reason: '', error: '', renewSoon: false, tablet: '' };
let state = OFF;

/** The license state: 'off' (no paywall), 'trial', 'licensed', 'grace' (overdue but working) or 'paused'. */
export const entitlement = () => state;

/** New sign-ins are paused: the trial ended, or the license lapsed (after the grace period). */
export const isPaused = () => state.status === 'paused';

const endOfDay = (ymd) => new Date(`${ymd}T23:59:59`).getTime();
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const days = (ms) => Math.max(0, Math.ceil(ms / 86400000));

/** This tablet's license key (kept on this tablet: each tablet has its own). */
export const savedKey = () => (point ? point.key : local.get(KEYS.license) || '');

/** Keeps a checked license key on this tablet. */
export function saveKey(text) {
  local.set(KEYS.license, String(text || '').trim());
}

/** Works out the license from the key on this tablet and the trial. Call after anything changes. */
export async function refresh(s = settings()) {
  if (!PAYWALL.enabled) { state = OFF; return state; }
  const tablet = tabletCode();
  const now = trustedNow();
  local.set(KEYS.time, String(now));
  let license = null, error = '';
  const key = savedKey() || s.license || '';
  if (key) {
    try { license = await verifyLicense(key, PAYWALL.publicKey, tablet); } catch (err) { error = err.message; }
  }

  if (license) {
    const end = license.expires ? endOfDay(license.expires) : Infinity;
    if (now <= end) {
      const left = end === Infinity ? Infinity : days(end - now);
      state = { ...OFF, status: 'licensed', license, daysLeft: left, until: license.expires, renewSoon: left <= PAYWALL.warnDays, tablet };
      return state;
    }
    const graceEnd = end + PAYWALL.graceDays * 86400000;
    if (now <= graceEnd) {
      state = { ...OFF, status: 'grace', license, daysLeft: days(graceEnd - now), until: ymd(graceEnd), renewSoon: true, tablet };
      return state;
    }
    state = { ...OFF, status: 'paused', license, reason: 'lapsed', until: license.expires, tablet };
    return state;
  }

  // No license: the trial starts when setup is finished, so setup itself is never paused.
  const started = s.trialStarted ? new Date(s.trialStarted).getTime() : now;
  const trialEnd = Number.isNaN(started) ? now : started + PAYWALL.trialDays * 86400000;
  if (now < trialEnd) {
    state = { ...OFF, status: 'trial', daysLeft: days(trialEnd - now), until: ymd(trialEnd), tablet, error };
  } else {
    state = { ...OFF, status: 'paused', reason: 'trial', until: ymd(trialEnd), tablet, error };
  }
  return state;
}

/** For tests: forget this tablet's license and code. */
export function forgetTablet() {
  for (const k of Object.values(KEYS)) local.del(k);
  code = null;
}
