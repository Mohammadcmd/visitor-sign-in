// Visitor Sign-In on a Raspberry Pi: the records for every tablet connected to
// it over the office network, for visitors' phones on its own Wi-Fi, and for
// tap-to-sign-out on its reader. Everything stays in one folder on the Pi.
// See server/README.md.
//
// It answers the same requests as a tablet keeping its own records, with the
// kiosk's own record engine (web/js/engine.js):
//   { key, action, args, rid }   tablets and the admin screen (the kiosk key)
//   { phone, action, args }      visitors' phones (the phone key on the QR code:
//                                only PHONE_ACTIONS, and a limited number)
// and does what a tablet can't do on its own: it emails hosts when their
// visitor arrives, staff when someone is declined or flagged, a daily summary,
// and the visits spreadsheet on the schedule chosen in setup (mailbox.mjs).
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEngine, emptyStore, historyRow, makeClock, READS, PHONE_ACTIONS, randomCode } from '../web/js/engine.js';
import { normalize } from '../web/js/settings.js';
import { nameKey, normalizeTag } from '../web/js/match.js';
import { toCsv, VISIT_HEADER, visitRow } from '../web/js/csv.js';
import { openMailbox } from './mailbox.mjs';
import { backupSettings } from './backup.mjs';

/** The request format version (BACKEND_VERSION in web/js/api.js; the tests check they match). */
export const BACKEND_VERSION = 8;
export const PHONE_RATE = { seconds: 10 * 60, max: 60 }; // at most 60 phone sign-ins, sign-outs and declines in 10 minutes
const REPLAY_MS = 10 * 60 * 1000;
const BACKUPS_KEPT = 30;
const EXPORT_PERIOD = { daily: 86400000, weekly: 7 * 86400000, monthly: 30 * 86400000 };
/** The Pi's own admin actions (email, reader, backups): they don't change the records. */
const BOX_ACTIONS = new Set(['adminMailGet', 'adminMailSave', 'adminMailTest', 'adminLastTap', 'adminBackupGet', 'adminBackupSave', 'adminBackupNow']);
const LINKING_MS = 20 * 1000;
const DEFAULT_WIFI = 'Visitor Sign-In'; // the visitor Wi-Fi's name until the business is set up (install-pi.sh)

const readJson = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
/** Writes a file so a power cut never leaves half of it: a new file, then a rename. */
function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value));
  renameSync(tmp, file);
}

/** Photos and signatures, as image files in files/ (visitor-P1A2B3.jpg…). */
function fileStore(dir) {
  mkdirSync(dir, { recursive: true });
  const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const MIME = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
  const base = (key) => {
    const name = String(key).replace(':', '-');
    if (!/^[a-z]+-[A-Za-z0-9_-]{1,40}$/.test(name)) throw new Error(`bad file key ${key}`);
    return name;
  };
  const find = (key) => Object.keys(MIME).map((e) => join(dir, `${base(key)}.${e}`)).find((f) => existsSync(f));
  return {
    async put(key, dataUrl) {
      const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
      if (!m) return;
      const old = find(key);
      if (old) rmSync(old);
      writeFileSync(join(dir, `${base(key)}.${EXT[m[1]]}`), Buffer.from(m[2], 'base64'));
    },
    async get(key) {
      const f = find(key);
      if (!f) return '';
      return `data:${MIME[f.split('.').pop()]};base64,${readFileSync(f).toString('base64')}`;
    },
    async del(key) { const f = find(key); if (f) rmSync(f); },
  };
}

/** A Wi-Fi name: at most 32 bytes, on one line. */
export function wifiName(s) {
  let n = String(s || '').replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
  while (Buffer.byteLength(n) > 32) n = n.slice(0, -1).trim();
  return n;
}

/**
 * Opens (or makes, the first time) the records in dataDir.
 *   name         what this Pi is called in the kiosk ("Front desk Pi")
 *   defaultName  the name the first time, when none is given (the Pi's name)
 *   timeZone     the calendar for expected visitors and the end of day ('' = the Pi's)
 *   hotspot      the Pi's own visitor Wi-Fi: { address: '10.42.0.1' } (install-pi.sh), or null
 *   mail         options for openMailbox (tests)
 */
export function openBox({ dataDir, name = '', defaultName = '', timeZone = '', hotspot = null, mail = {}, log = () => {} }) {
  mkdirSync(dataDir, { recursive: true });
  const configFile = join(dataDir, 'config.json');
  let config = readJson(configFile, null);
  if (!config) {
    // The box's id (in its address) and the kiosk key tablets connect with.
    config = { boxId: randomCode(20).toLowerCase(), kioskKey: `k-${randomCode(30)}`, name: name || defaultName || 'Visitor Sign-In', created: new Date().toISOString() };
    writeJson(configFile, config);
  } else if (name && name !== config.name) {
    config.name = name;
    writeJson(configFile, config);
  }

  const clock = makeClock(timeZone);
  const stamp = (iso) => clock.stamp(iso);
  const storeFile = join(dataDir, 'records.json');
  const settingsFile = join(dataDir, 'settings.json');
  const store = { ...emptyStore(), ...readJson(storeFile, {}) };
  let current = normalize(readJson(settingsFile, null));
  const files = fileStore(join(dataDir, 'files'));
  const mailbox = openMailbox({ dataDir, ...mail });
  const backups = backupSettings(dataDir);
  let lastTap = null;      // { tag, at, device }: the last tap on the Pi's reader
  let linkingUntil = 0;    // an admin is linking passes to tags (Admin → Badges): taps only link
  const engine = createEngine({
    version: BACKEND_VERSION,
    settings: () => current,
    saveSettings: (next) => { current = normalize(next); writeJson(settingsFile, current); syncWifiName(); },
    files,
    clock,
    adminExtra: (s, action, a) => adminExtra(action, a),
  });

  /** A copy of the records each day, the last 30 kept (backups/records-2026-11-10.json). */
  function dailyCopy() {
    const dir = join(dataDir, 'backups');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `records-${new Date().toISOString().slice(0, 10)}.json`);
    if (!existsSync(file)) writeJson(file, store);
    const old = readdirSync(dir).filter((f) => /^records-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().slice(0, -BACKUPS_KEPT);
    for (const f of old) rmSync(join(dir, f));
  }
  const save = () => { writeJson(storeFile, store); dailyCopy(); };

  // ---------------------------------------------------------------- the visitor Wi-Fi's name

  const wifiFile = join(dataDir, 'wifi-name');
  const wifiNow = () => { try { return readFileSync(wifiFile, 'utf8').trim(); } catch { return ''; } };
  /**
   * The name the visitor Wi-Fi should have: the one chosen in Admin → Settings,
   * or the one given to install-pi.sh, or else the business's name + "Sign-In".
   */
  const wantedWifi = () => wifiName(current.phone.wifiName)
    || (wifiNow() && wifiNow() !== DEFAULT_WIFI ? wifiNow() : '')
    || (current.org.name ? wifiName(`${current.org.name} Sign-In`) : '');
  /** Leaves the new name in wifi-name: install-pi.sh's helper renames the Wi-Fi (it needs root). */
  function syncWifiName() {
    if (!hotspot) return;
    const want = wantedWifi();
    if (want && want !== wifiNow()) { writeFileSync(wifiFile, `${want}\n`); log(`Visitor Wi-Fi renamed to "${want}".`); }
  }
  syncWifiName();

  // ---------------------------------------------------------------- emails

  const emails = (list) => String(list || '').split(/[\s,;]+/).filter(Boolean);
  const who = (v) => `${v.first} ${v.last}${v.company && v.company !== 'N/A' ? ` from ${v.company}` : ''}`;
  const org = () => current.org.name || 'Visitor Sign-In';
  const queue = (msg) => mailbox.queue({ fromName: `${org()} Sign-In`, ...msg });
  async function photo(key) {
    const url = key ? await files.get(key) : '';
    const m = /^data:(image\/\w+);base64,(.+)$/.exec(url);
    return m ? [{ name: `photo.${m[1].split('/')[1].replace('jpeg', 'jpg')}`, type: m[1], base64: m[2] }] : [];
  }

  /** The host who'll be emailed about this visit, or null. */
  function hostFor(v) {
    if (!current.notifyHosts || !v.visiting || /^declined/i.test(v.screening || '') || !mailbox.configured()) return null;
    return current.hosts.find((h) => h.email && nameKey(h.name) === nameKey(v.visiting)) || null;
  }

  /** New visits: the host gets an email, and staff get an alert for a decline or a flag. */
  async function announce(visits) {
    if (!visits.length || !mailbox.configured()) return;
    const st = current;
    let changed = false;
    for (const v of visits) {
      const declined = /^declined/i.test(v.screening || '');
      const flagged = /^flagged/i.test(v.screening || '');
      if ((declined || flagged) && emails(st.screening.alertEmails).length) {
        const lines = [`${who(v)} was ${declined ? 'declined' : 'let in, and flagged for staff'} at ${org()} on ${stamp(v.signedIn)}.`, '', `Screening: ${v.screening}`];
        if (v.visiting) lines.push(`Visiting: ${v.visiting}`);
        if (v.purpose) lines.push(`Purpose: ${v.purpose}`);
        if (v.badge) lines.push(`Badge: ${v.badge}`);
        lines.push(`How: ${v.method}`, '', declined ? 'Review it in the admin screen (Needs attention), where staff can let them in.' : 'Review it in the admin screen (Needs attention).');
        queue({
          to: emails(st.screening.alertEmails),
          subject: `${declined ? 'Visitor declined' : 'Visitor flagged'}: ${v.first} ${v.last}`,
          text: lines.join('\n'),
          attachments: await photo(declined ? v.photo : `visitor:${v.visitorId}`),
        });
      }
      const host = hostFor(v);
      if (host) {
        if (queue({
          to: [host.email],
          subject: `Your visitor has arrived: ${who(v)}`,
          text: `${who(v)} signed in at ${org()} at ${stamp(v.signedIn)}.${v.badge ? ` Badge ${v.badge}.` : ''}${v.purpose ? `\nPurpose: ${v.purpose}` : ''}\n\nVisitor Sign-In`,
        })) {
          v.hostNotified = `Emailed ${host.email}`;
          changed = true;
        }
      }
    }
    if (changed) save();
    mailbox.flush().catch(() => {});
  }

  /** The day's summary, at the end-of-day time (Finishing touches). */
  function summary(cutoff) {
    const st = current;
    const to = emails(st.screening.alertEmails);
    if (!st.dailySummary || !to.length || !mailbox.configured()) return;
    const from = cutoff.getTime() - 86400000;
    const day = store.visits.filter((v) => { const t = Date.parse(v.signedIn); return t > from && t <= cutoff.getTime(); });
    const declined = day.filter((v) => /^declined/i.test(v.screening || ''));
    const flagged = day.filter((v) => /^flagged/i.test(v.screening || ''));
    const inside = day.filter((v) => v.signedOutBy === 'End of day');
    const notBack = store.badges.filter((b) => b.status === 'not returned');
    const today = clock.dayKey(cutoff);
    const missed = store.expected.filter((e) => e.day === today && !e.arrived);
    const time = (iso) => new Date(iso).toLocaleTimeString(undefined, { timeZone: timeZone || undefined, hour: 'numeric', minute: '2-digit' });
    /** A heading with a count, then one line per item. */
    const section = (title, items, f) => [`${title}: ${items.length}`, ...items.map((x) => `  - ${f(x)}`)].join('\n');
    const text = [
      `Visitor Sign-In daily summary for ${org()}, ${clock.date(cutoff)}`,
      `Sign-ins: ${day.length - declined.length}`,
      section('Declined', declined, (v) => `${time(v.signedIn)}  ${who(v)}: ${v.screening}`),
      section('Flagged', flagged, (v) => `${time(v.signedIn)}  ${who(v)}: ${v.screening}`),
      section('Still inside at the end of the day (signed out automatically)', inside, (v) => `${who(v)}${v.badge ? `, badge ${v.badge}` : ''}`),
      `Badges not returned: ${notBack.length ? notBack.map((b) => b.badge).join(', ') : 'none'}`,
      section("Expected but didn't arrive", missed, (e) => `${e.first} ${e.last}${e.host ? ` (to see ${e.host})` : ''}`),
    ].join('\n\n');
    queue({ to, subject: `Visitor summary for ${clock.date(cutoff)}: ${day.length - declined.length} sign-ins`, text });
  }

  /** The visits since the last time, as a spreadsheet, on the schedule chosen in setup. */
  function scheduledExport(now) {
    const ex = store.exportEmail || (store.exportEmail = {});
    const { every, to } = current.exportEmail;
    if (every === 'off' || !emails(to).length) {
      if (ex.started) { delete ex.started; save(); }
      return;
    }
    // The first one goes a period after it's switched on, then once each period.
    if (!ex.started) { ex.started = now.toISOString(); save(); return; }
    const last = Date.parse(ex.last || ex.started);
    if (now.getTime() - last < EXPORT_PERIOD[every] || !mailbox.configured()) return;
    const since = ex.last ? Date.parse(ex.last) : 0;
    const visits = store.visits.filter((v) => { const t = Date.parse(v.signedIn); return t >= since && t < now.getTime(); });
    const csv = toCsv(VISIT_HEADER, visits.map((v) => visitRow(historyRow(v), stamp)));
    const name = `visitor-records-${clock.dayKey(now)}.csv`;
    const what = `${visits.length} visit${visits.length === 1 ? '' : 's'}${since ? ` since ${stamp(new Date(since))}` : ''}`;
    if (queue({
      to: emails(to),
      subject: `Visitor records: ${what}`,
      text: `${what}, from Visitor Sign-In at ${org()}. The spreadsheet (${name}) opens in Excel or any spreadsheet app.\n\nThe next one goes ${every === 'daily' ? 'tomorrow' : every === 'weekly' ? 'in a week' : 'in a month'}. To change who gets it, or how often: Admin → Settings → Finishing touches.`,
      attachments: [{ name, type: 'text/csv', base64: Buffer.from(csv).toString('base64') }],
    })) {
      ex.last = now.toISOString();
      save();
    }
  }

  // ---------------------------------------------------------------- the Pi's own admin actions

  async function adminExtra(action, a) {
    switch (action) {
      case 'adminMailGet': return { ok: true, mail: mailbox.view() };
      case 'adminMailSave': return mailbox.saveAccount(a);
      case 'adminMailTest': {
        const to = String(a.to || '').trim() || mailbox.view().address;
        const out = await mailbox.test(to, `${org()} Sign-In`);
        return out.ok ? { ...out, mail: mailbox.view() } : out;
      }
      case 'adminLastTap': {
        // While the admin screen asks, taps on the reader only link passes (they don't sign anyone out).
        if (a.stop) { linkingUntil = 0; return { ok: true, tap: null }; }
        linkingUntil = Date.now() + LINKING_MS;
        return { ok: true, tap: lastTap && lastTap.at > (Number(a.after) || 0) ? lastTap : null };
      }
      case 'adminBackupGet': return { ok: true, backup: backups.view() };
      case 'adminBackupSave': return backups.save(a);
      case 'adminBackupNow': return backups.now();
      default: return undefined;
    }
  }

  // ---------------------------------------------------------------- requests

  const replays = new Map(); // rid → { at, out }: a retried write gets the first answer instead of writing twice
  let phoneWindow = { start: 0, n: 0 };
  let queueP = Promise.resolve();
  /** One request at a time, so two sign-ins never trip over each other. */
  const serial = (fn) => { const run = queueP.then(fn, fn); queueP = run.catch(() => {}); return run; };

  let localBase = '';
  /** Where the office network reaches the Pi, and where visitors' phones do (its own Wi-Fi, or the office network). */
  const office = () => (localBase ? { web: `${localBase}web/`, api: `${localBase}box/${config.boxId}` } : null);
  const phones = () => (hotspot ? { web: `http://${hotspot.address}/web/`, api: `http://${hotspot.address}/box/${config.boxId}` } : office());

  async function status(extra = {}) {
    const p = await engine.act(store, 'ping', {});
    return { ...p, sheetName: config.name, backend: 'box', office: office(), phones: phones(), hotspot: hotspot ? wifiNow() || DEFAULT_WIFI : '', ...extra };
  }

  /** Runs one action on the records, saving and announcing what changed. */
  function act(action, args, rid = '') {
    const write = !READS.has(action);
    return serial(async () => {
      const now = Date.now();
      for (const [k, v] of replays) if (now - v.at > REPLAY_MS) replays.delete(k);
      if (rid && replays.has(rid)) return replays.get(rid).out;
      const before = store.visits.length;
      let out = await engine.act(store, action, args);
      if (write && out && out.ok !== false) {
        save();
        const added = store.visits.slice(before);
        // The visitor is told their host knows they're here.
        const host = added.map(hostFor).find(Boolean);
        if (host) out = { ...out, hostNotified: host.name };
        announce(added).catch((err) => log(`Email failed: ${err.message}`));
      }
      if (rid) replays.set(rid, { at: now, out });
      return out;
    });
  }

  /**
   * Answers one request from a tablet, the admin screen or a visitor's phone.
   * secure: false for pages that aren't https (all of them on the Pi), where
   * phones can't use the camera.
   */
  async function handle(req, { secure = true } = {}) {
    if (!req || typeof req !== 'object' || typeof req.action !== 'string') return { ok: false, error: 'bad_request' };
    if (req.action === 'claim') {
      if (typeof req.key !== 'string' || !/^[A-Za-z0-9-]{24,64}$/.test(req.key)) return { ok: false, error: 'bad_key' };
      // The kiosk key is made here: a tablet connects with the setup link, which carries it.
      if (req.key !== config.kioskKey) return { ok: false, error: 'claimed' };
      return status({ claimed: false });
    }
    let args = req.args && typeof req.args === 'object' ? req.args : {};
    if (typeof req.phone === 'string') {
      if (!store.phoneKey || req.phone !== store.phoneKey) return { ok: false, error: 'phone_link' };
      if (!PHONE_ACTIONS.includes(req.action)) return { ok: false, error: 'not_allowed' };
      if (req.action !== 'phoneStart') {
        // Anyone could photograph the poster, so phones get a limited number of writes.
        const win = Math.floor(Date.now() / (PHONE_RATE.seconds * 1000));
        if (phoneWindow.start !== win) phoneWindow = { start: win, n: 0 };
        if (++phoneWindow.n > PHONE_RATE.max) return { ok: false, error: 'too_many' };
      }
      if (!secure) args = { ...args, noCamera: true };
    } else if (req.key !== config.kioskKey) {
      return { ok: false, error: 'kiosk_key' };
    }
    if (req.action === 'ping') return status();
    if (req.action === 'phoneStart' && !secure) {
      // No camera on a page that isn't https: the phone skips the photo.
      const out = await engine.act(store, 'phoneStart', {});
      return out.ok ? { ...out, settings: { ...out.settings, photos: 'off', quickEntry: false } } : out;
    }
    // The Pi's own admin actions don't touch the records, and a test email can take a while: not in the queue.
    if (BOX_ACTIONS.has(req.action)) return engine.act(store, req.action, args);
    const rid = typeof req.rid === 'string' && /^[A-Za-z0-9-]{6,64}$/.test(req.rid) ? req.rid : '';
    return act(req.action, args, READS.has(req.action) ? '' : rid);
  }

  /**
   * A pass tapped on the Pi's reader: signs its visitor out and frees the pass.
   * While an admin is linking passes (Admin → Badges), it only remembers the tag.
   */
  async function tap(rawTag, device = '') {
    const tag = normalizeTag(rawTag);
    if (!tag) return { ok: true, result: 'unknown' };
    lastTap = { tag, at: Date.now(), device: String(device).slice(0, 80) };
    if (Date.now() < linkingUntil) return { ok: true, result: 'linking' };
    return act('tapAtWelcome', { tag, on: 'pi' });
  }

  /**
   * What a kiosk does by itself, done here since there may be no kiosk: sign
   * everyone still inside out at the end of the day (and email the day's
   * summary), delete records older than the retention period, email the
   * records on schedule, and retry emails that haven't gone. Run it every minute.
   */
  function chores(now = new Date()) {
    return serial(async () => {
      const st = current;
      let signedOut = 0;
      let purged = false;
      if (st.setupComplete) {
        if (st.endOfDay) {
          const [h, m] = st.endOfDay.split(':').map(Number);
          const cutoff = new Date(now);
          cutoff.setHours(h, m, 0, 0);
          if (cutoff > now) cutoff.setDate(cutoff.getDate() - 1);
          if (!store.lastEndOfDay || new Date(store.lastEndOfDay) < cutoff) {
            const first = !store.lastEndOfDay;
            signedOut = (await engine.act(store, 'endOfDay', { before: cutoff.toISOString() })).signedOut || 0;
            store.lastEndOfDay = cutoff.toISOString();
            save();
            // Not on the very first run (just after setup): there's no day to sum up yet.
            if (!first && now - cutoff < 6 * 3600000) summary(cutoff);
          }
        }
        const today = clock.dayKey(now);
        if (st.retentionDays && store.lastPurge !== today) {
          await engine.act(store, 'purgeOld', {});
          store.lastPurge = today;
          purged = true;
          save();
        }
        scheduledExport(now);
      }
      mailbox.flush().catch(() => {});
      return { endOfDay: signedOut, purged };
    });
  }

  return {
    config,
    handle,
    tap,
    chores,
    mailbox,
    /** Where it's served on the office network (serveLocal), for the setup link and "Connect another tablet". */
    setLocal(base) { localBase = base ? base.replace(/\/?$/, '/') : ''; },
    /** The setup link a tablet or office computer connects with. */
    links(base = localBase) {
      const site = base.replace(/\/?$/, '/');
      const api = `${site}box/${config.boxId}`;
      return { api, setup: `${site}web/?api=${encodeURIComponent(api)}&key=${encodeURIComponent(config.kioskKey)}` };
    },
    /** The link on the poster's QR code, where the visitor Wi-Fi sends phones (or '' when phone sign-in is off). */
    phoneLink() {
      const p = phones();
      return store.phoneKey && p ? `${p.web}?visit=${store.phoneKey}&api=${encodeURIComponent(p.api)}` : '';
    },
    /** For tests and the console. */
    get store() { return store; },
  };
}
