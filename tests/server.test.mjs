// The Raspberry Pi (server/): the records box, its two networks (the office
// network and the visitor Wi-Fi's captive portal), email (a real SMTP
// conversation with a local test server), tap-to-sign-out, backups and the
// daily jobs.
//   node tests/server.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBox, BACKEND_VERSION, PHONE_RATE, wifiName } from '../server/box.mjs';
import { serveLocal } from '../server/local.mjs';
import { sendMail, guessServer } from '../server/mail.mjs';
import { backupNow, backupSettings, findUsbStick, makeBackup, SHARE_RE } from '../server/backup.mjs';
import { buildServerZip, SERVER_FILES } from '../scripts/build-server.mjs';
import { fakeSmtp, readMail, selfSigned } from './fake-smtp.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks++; };
const eq = (a, b, m) => { assert.deepEqual(a, b, m); checks++; };
const until = async (fn, ms = 3000) => { const end = Date.now() + ms; while (!(await fn())) { if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 20)); } return true; };

eq(BACKEND_VERSION, Number(/BACKEND_VERSION = (\d+)/.exec(readFileSync(join(root, 'web/js/api.js'), 'utf8'))[1]), 'the Pi speaks the version the kiosk expects');

const cert = selfSigned();
const tlsOptions = { rejectUnauthorized: false }; // the test server's certificate is self-signed
const dir = mkdtempSync(join(tmpdir(), 'vsi-box-'));
const smtp = await fakeSmtp({ mode: 'tls', cert });
try {
  let box = openBox({ dataDir: dir, name: 'Front desk Pi', hotspot: { address: '127.0.1.1' }, mail: { tlsOptions } });
  const { config } = box;
  ok(/^[a-z0-9]{20}$/.test(config.boxId) && /^k-[A-Z0-9]{30}$/.test(config.kioskKey), 'a box id and kiosk key are made the first time');
  const links = box.links('http://192.168.1.20:8080/');
  eq(links.api, `http://192.168.1.20:8080/box/${config.boxId}`, 'its address on the office network');
  ok(links.setup.startsWith('http://192.168.1.20:8080/web/?api=') && links.setup.includes(encodeURIComponent(config.kioskKey)), 'and a setup link with the kiosk key');
  let n = 0;
  const call = (action, args = {}, extra = {}) => box.handle({ key: config.kioskKey, action, args, rid: `r-${++n}-test`, ...extra });

  // Connecting: only with the kiosk key the Pi made.
  eq((await box.handle({ action: 'claim', key: 'short' })).error, 'bad_key');
  eq((await box.handle({ action: 'claim', key: 'k-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' })).error, 'claimed', 'another key is refused');
  const claim = await box.handle({ action: 'claim', key: config.kioskKey });
  ok(claim.ok && claim.backend === 'box' && claim.sheetName === 'Front desk Pi' && claim.version === BACKEND_VERSION && !claim.setupComplete, JSON.stringify(claim));
  eq((await box.handle({ key: 'nope', action: 'ping' })).error, 'kiosk_key');
  eq((await box.handle('not an object')).error, 'bad_request');

  // Setting it up from the admin screen.
  const pin = await call('adminSetPin', { pin: '246810' });
  ok(pin.ok && pin.token, 'an admin PIN');
  const token = pin.token;
  ok(!existsSync(join(dir, 'wifi-name')), 'the visitor Wi-Fi keeps its first name until the business is set up');
  const settings = {
    setupComplete: true, org: { name: 'Initech' }, badges: false, passes: true, photos: 'all', form: { rules: [] }, endOfDay: '18:00', retentionDays: 30,
    notifyHosts: true, hosts: [{ name: 'Bill Lumbergh', email: 'bill@initech.example' }, { name: 'Peter Gibbons', email: '' }],
    screening: { alertEmails: 'security@initech.example', questions: [] }, dailySummary: true, exportEmail: { every: 'daily', to: 'office@initech.example, boss@initech.example' },
  };
  ok((await call('adminSaveSettings', { token, settings })).ok, 'settings saved');
  for (let i = 0; i < 3; i++) await call('adminAddBadge', { token });
  // The Pi runs its daily jobs every minute: the first run starts the email schedule.
  await box.chores(new Date());
  ok(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8')).org.name === 'Initech', 'settings are kept in settings.json');
  eq(readFileSync(join(dir, 'wifi-name'), 'utf8'), 'Initech Sign-In\n', 'the visitor Wi-Fi is named after the business (install-pi.sh renames it)');
  eq((await call('ping')).hotspot, 'Initech Sign-In', 'and the admin screen knows its name');
  ok((await call('adminSaveSettings', { token, settings: { ...settings, phone: { wifiName: 'Front Desk Sign-In' } } })).ok, 'a name chosen in Admin → Settings');
  eq(readFileSync(join(dir, 'wifi-name'), 'utf8'), 'Front Desk Sign-In\n', 'renames it');
  eq(wifiName('Café Ünïcödé Visitor Sign-In Network'), 'Café Ünïcödé Visitor Sign-I', 'Wi-Fi names are cut to 32 bytes (letters with accents take two)');
  eq(Buffer.byteLength(wifiName('Café Ünïcödé Visitor Sign-In Network')) <= 32, true);

  // Phones: nothing until phone sign-in is switched on, then only the visitor actions.
  eq((await box.handle({ phone: 'phAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', action: 'phoneStart' })).error, 'phone_link', 'no phone key yet');
  eq(box.phoneLink(), '', 'and no phone link');
  const phoneKey = (await call('adminPhoneLink', { token })).key;
  const phone = (action, args = {}) => box.handle({ phone: phoneKey, action, args });
  ok((await phone('phoneStart')).settings.org.name === 'Initech', 'a phone gets the visitor screens');
  eq((await phone('adminInside', { token })).error, 'not_allowed', 'and nothing else, even with an admin token');
  eq((await phone('findVisitor', { first: 'a', last: 'b' })).error, 'not_allowed', 'no looking people up');
  const photo = `data:image/jpeg;base64,${Buffer.from('a photo').toString('base64')}`;
  const reg = await phone('phoneRegister', { first: 'Joanna', last: 'Smith', company: 'Chotchkies', visiting: 'Bill Lumbergh', purpose: 'Interview', agreed: true, photo });
  ok(reg.ok && reg.badge === 'V1' && reg.token, `signed in on a phone with pass V1: ${reg.error || ''}`);
  ok(readdirSync(join(dir, 'files')).includes(`visitor-${reg.visitor.id}.jpg`), 'the photo is a .jpg file');

  // A retried write gets the first answer instead of signing in twice.
  const a1 = await call('checkIn', { visitorId: reg.visitor.id }, { rid: 'retry-0001' });
  const a2 = await call('checkIn', { visitorId: reg.visitor.id }, { rid: 'retry-0001' });
  eq(a1.visitId, a2.visitId, 'the same answer for a retry');
  eq((await call('adminInside', { token })).inside.length, 1, 'and only one visit open');
  eq(box.mailbox.waiting.length, 0, 'no emails without an email account');

  // ------------------------------------------------------------ email
  eq((await call('adminMailGet', { token: 'wrong' })).error, 'admin', 'the email account needs the admin PIN');
  eq((await call('adminMailSave', { token, address: 'not an address' })).error, 'mail_address');
  eq((await call('adminMailSave', { token, address: 'frontdesk@initech.example' })).error, 'mail_server', 'an unknown service needs its mail server');
  eq((await call('adminMailSave', { token, address: 'frontdesk@initech.example', host: '127.0.0.1', port: smtp.port, security: 'tls' })).error, 'mail_password', 'and the app password');
  eq(guessServer('someone@gmail.com'), { host: 'smtp.gmail.com', port: 465, secure: 'tls' }, 'Gmail, Outlook and others are found from the address');
  const saved = await call('adminMailSave', { token, address: 'FrontDesk@example.com', password: 'abcd efgh ijkl mnop', host: '127.0.0.1', port: smtp.port, security: 'tls' });
  ok(saved.ok && saved.mail.configured && saved.mail.hasPassword && saved.mail.address === 'frontdesk@example.com', JSON.stringify(saved));
  ok(!JSON.stringify(saved).includes('abcd') && !JSON.stringify(await call('adminMailGet', { token })).includes('abcd'), 'the password is never sent back');
  eq(readFileSync(join(dir, 'mail-password'), 'utf8'), 'abcdefghijklmnop', "Google's app password, without the spaces it's shown with");
  eq(statSync(join(dir, 'mail-password')).mode & 0o777, 0o600, 'only this program can read it');
  ok(!readFileSync(join(dir, 'mail.json'), 'utf8').includes('abcd'), 'and it is not in mail.json');
  const test = await call('adminMailTest', { token, to: 'me@initech.example' });
  ok(test.ok, `"Send a test email" works: ${test.message || ''}`);
  const tmail = readMail(smtp.mails.at(-1).data);
  ok(smtp.mails.at(-1).to[0] === 'me@initech.example' && tmail.subject === 'Visitor Sign-In test email' && /"Initech Sign-In" <frontdesk@example\.com>/.test(tmail.headers.from), `the test email: ${tmail.headers.from}`);
  ok(smtp.mails.at(-1).user === 'frontdesk@example.com' && smtp.mails.at(-1).pass === 'abcdefghijklmnop', 'it logs in with the address and app password');
  // A wrong password says what to do.
  ok((await call('adminMailSave', { token, address: 'frontdesk@example.com', password: 'wrong password', host: '127.0.0.1', port: smtp.port, security: 'tls' })).ok);
  const bad = await call('adminMailTest', { token });
  ok(!bad.ok && /app password/.test(bad.message), `a refused password: ${bad.message}`);
  eq((await call('adminMailGet', { token })).mail.lastError, bad.message, 'and the problem shows in Admin → Settings');
  ok((await call('adminMailSave', { token, address: 'frontdesk@example.com', password: 'abcdefghijklmnop', host: '127.0.0.1', port: smtp.port, security: 'tls' })).ok);

  // STARTTLS (port 587) and AUTH LOGIN, the other common kind of mail server.
  {
    const s2 = await fakeSmtp({ mode: 'starttls', cert, authMethods: 'LOGIN' });
    try {
      await sendMail({ host: '127.0.0.1', port: s2.port, secure: 'starttls', user: 'frontdesk@example.com', pass: 'abcdefghijklmnop', from: 'frontdesk@example.com', to: ['a@x.example'], subject: 'Line\r\nBreak', text: 'Hello\r\n.\r\nA dot line', attachments: [{ name: 'a.csv', type: 'text/csv', content: Buffer.from('x,y') }], tlsOptions });
      const m = readMail(s2.mails[0].data);
      ok(m.subject === 'Line Break' && m.text === 'Hello\r\n.\r\nA dot line' && m.attachments[0].name === 'a.csv' && m.attachments[0].body.toString() === 'x,y', `STARTTLS with an attachment: ${JSON.stringify(m.subject)}`);
      let refused = null;
      try { await sendMail({ host: '127.0.0.1', port: s2.port, secure: 'none', user: 'u', pass: 'p', from: 'a@x.example', to: 'b@x.example', subject: 's', text: 't' }); } catch (err) { refused = err.code; }
      eq(refused, 'login', 'without encryption the password is refused by a real server (and never sent elsewhere)');
    } finally { await s2.close(); }
    let code = null;
    try { await sendMail({ host: 'smtp.example.com', port: 25, secure: 'none', user: 'u', pass: 'p', from: 'a@x.example', to: 'b@x.example', subject: 's', text: 't' }); } catch (err) { code = err.code; }
    eq(code, 'insecure', 'passwords only go over an encrypted connection');
  }

  // Host emails and staff alerts, from the Pi.
  smtp.mails.length = 0;
  const reg2 = await phone('phoneRegister', { first: 'Milton', last: 'Waddams', company: 'Initech', visiting: 'bill lumbergh', purpose: 'Stapler', agreed: true, photo });
  ok(reg2.ok, 'a second visitor signs in');
  ok(await until(() => smtp.mails.length >= 1), 'the host is emailed');
  const hostMail = readMail(smtp.mails[0].data);
  ok(smtp.mails[0].to[0] === 'bill@initech.example' && hostMail.subject === 'Your visitor has arrived: Milton Waddams from Initech' && /Badge V\d/.test(hostMail.text) && /Purpose: Stapler/.test(hostMail.text), `host email: ${hostMail.subject} / ${hostMail.text}`);
  const hist = (await call('adminHistory', { token, days: 1 })).visits.find((v) => v.first === 'Milton');
  eq(hist.hostNotified, 'Emailed bill@initech.example', 'the visit record says the host was emailed');
  const declinePhoto = `data:image/png;base64,${Buffer.from('decline photo').toString('base64')}`;
  ok((await call('recordDecline', { first: 'Bob', last: 'Slydell', company: 'Consulting', visiting: 'Bill Lumbergh', reasons: [{ label: 'Citizenship', answer: 'No' }], photo: declinePhoto })).ok, 'a declined visitor');
  ok(await until(() => smtp.mails.length >= 2), 'staff are alerted');
  const alert = readMail(smtp.mails[1].data);
  ok(smtp.mails[1].to[0] === 'security@initech.example' && alert.subject === 'Visitor declined: Bob Slydell' && /Citizenship = No/.test(alert.text), `alert: ${alert.subject} ${alert.text}`);
  ok(alert.attachments.length === 1 && alert.attachments[0].type === 'image/png' && alert.attachments[0].body.toString() === 'decline photo', 'with the photo attached');
  eq(smtp.mails.length, 2, 'the host of a declined visitor is not told they arrived');
  await call('checkIn', { visitorId: reg2.visitor.id, flags: [{ label: 'Escort', answer: 'Yes', flagLabel: 'Needs escort' }] });
  ok(await until(() => smtp.mails.length >= 4), 'a flagged visitor: an alert and the host email');
  ok(smtp.mails.slice(2).some((m) => readMail(m.data).subject === 'Visitor flagged: Milton Waddams'), 'flag alert');

  // Emails wait when the mail server can't be reached, and go when it's back.
  {
    const down = await fakeSmtp({ mode: 'tls', cert });
    const port = down.port;
    await down.close();
    ok((await call('adminMailSave', { token, address: 'frontdesk@example.com', host: '127.0.0.1', port, security: 'tls' })).ok, 'a mail server that is down');
    await call('checkIn', { visitorId: reg.visitor.id, visiting: 'Bill Lumbergh' });
    await until(() => box.mailbox.waiting.length === 1 && box.mailbox.waiting[0].tries > 0);
    ok(box.mailbox.waiting.length === 1 && /Couldn't reach the mail server/.test((await call('adminMailGet', { token })).mail.lastError), 'the email waits, and the problem shows');
    ok(JSON.parse(readFileSync(join(dir, 'mail-state.json'), 'utf8')).waiting.length === 1, 'on disk, so a restart keeps it');
    ok((await call('adminMailSave', { token, address: 'frontdesk@example.com', host: '127.0.0.1', port: smtp.port, security: 'tls' })).ok, 'the server is back');
    box.mailbox.waiting[0].next = 0;
    const before = smtp.mails.length;
    await box.mailbox.flush();
    ok(smtp.mails.length === before + 1 && box.mailbox.waiting.length === 0, 'and the waiting email goes');
  }

  // ------------------------------------------------------------ tap-to-sign-out on the Pi's reader
  let held = '';
  {
    ok((await call('assignPass', { visitorId: reg2.visitor.id })).ok, 'Milton takes a numbered pass');
    const out = (await call('adminBadges', { token })).badges.find((b) => b.status === 'in use');
    ok(out && out.holder === 'Milton Waddams', `a pass is out with Milton: ${JSON.stringify(out)}`);
    // Linking a pass's NFC tag in Admin → Badges: the admin screen asks for the last tap.
    eq((await call('adminLastTap', { token, after: 0 })).tap, null, 'no tap yet');
    eq((await box.tap('04:a1:b2:c3')).result, 'linking', 'while linking, a tap only links (nobody is signed out)');
    const tap = (await call('adminLastTap', { token, after: 0 })).tap;
    eq(tap.tag, '04A1B2C3', 'the admin screen sees the tag');
    ok((await call('adminLinkTag', { token, badge: out.badge, tag: tap.tag })).ok, `and links it to pass ${out.badge}`);
    held = out.badge;
    eq((await call('adminLastTap', { token, after: tap.at })).tap, null, 'only newer taps');
  }
  {
    // Out of linking mode (20 seconds after the admin screen last asked).
    box = openBox({ dataDir: dir, hotspot: { address: '127.0.1.1' }, mail: { tlsOptions } });
    const out = await box.tap('04A1B2C3');
    ok(out.result === 'signed_out' && out.badge === held && out.first === 'Milton', `tapping the pass signs Milton out: ${JSON.stringify(out)}`);
    const relog = (await box.handle({ key: config.kioskKey, action: 'adminLogin', args: { pin: '246810' } })).token;
    const hv = (await box.handle({ key: config.kioskKey, action: 'adminHistory', args: { token: relog, days: 1 } })).visits.find((v) => v.first === 'Milton');
    eq(hv.signedOutBy, 'Pass tapped on the Raspberry Pi', 'the record says how');
    eq((await box.handle({ key: config.kioskKey, action: 'adminBadges', args: { token: relog } })).badges.find((b) => b.badge === held).status, 'available', 'and the pass is free');
    eq((await box.tap('FFFF0000')).result, 'unknown', 'an unknown tag does nothing');
  }

  // Records survive a restart.
  eq(box.config.boxId, config.boxId, 'the same box after a restart');
  eq(box.config.name, 'Front desk Pi', 'with its name');
  const relog = await box.handle({ key: config.kioskKey, action: 'adminLogin', args: { pin: '246810' } });
  ok(relog.ok, 'the PIN still works');
  ok((await box.handle({ phone: phoneKey, action: 'phoneStart' })).ok, 'and so does the phone key');
  ok(readdirSync(join(dir, 'backups')).some((f) => /^records-\d{4}-\d{2}-\d{2}\.json$/.test(f)), 'a daily copy of the records is made');
  ok((await box.handle({ key: config.kioskKey, action: 'adminMailGet', args: { token: relog.token } })).mail.configured, 'the email account is kept');

  // ------------------------------------------------------------ the two networks (local.mjs)
  {
    // 127.0.0.1 plays the office network, 127.0.1.1 the visitor Wi-Fi.
    const lan = await serveLocal({ box, webDir: join(root, 'web'), port: 0, host: '0.0.0.0', address: '127.0.0.1', visitorAddress: '127.0.1.1' });
    try {
      box.setLocal(lan.base);
      const office = (p, init) => fetch(`http://127.0.0.1:${lan.port}/${p}`, { redirect: 'manual', ...init });
      const wifi = (p, init = {}) => fetch(`http://127.0.1.1:${lan.port}/${p}`, { redirect: 'manual', ...init });
      // A request for another website's address (fetch can't change the Host header).
      const wifiAs = (hostName, p) => new Promise((resolve, reject) => {
        http.get({ host: '127.0.1.1', port: lan.port, path: `/${p}`, headers: { Host: hostName } }, (res) => { res.resume(); resolve({ status: res.statusCode, location: res.headers.location }); }).on('error', reject);
      });
      const page = await office('web/');
      ok(page.status === 200 && /<title>/.test(await page.text()), 'the kiosk page is served on the office network');
      eq((await office('')).headers.get('location'), '/web/', 'the address on its own goes to the kiosk');
      for (const p of ['web/%2e%2e/package.json', 'server/box.mjs', 'web/..%2F..%2Fpackage.json', 'records.json', 'web/%E0%A4%A']) ok([400, 404].includes((await office(p)).status), `nothing outside the kiosk's files: ${p}`);
      const post = async (body, at = office, id = config.boxId) => (await at(`box/${id}`, { method: 'POST', body: JSON.stringify(body) })).json();
      const ping = await post({ key: config.kioskKey, action: 'ping' });
      ok(ping.ok && ping.office.web === `${lan.base}web/` && ping.office.api === `${lan.base}box/${config.boxId}`, 'it tells tablets its office address, for "Connect another tablet"');
      ok(ping.phones.web === 'http://127.0.1.1/web/' && ping.phones.api === `http://127.0.1.1/box/${config.boxId}`, 'and where phones find it on the visitor Wi-Fi, for the poster');
      eq((await post({ key: config.kioskKey, action: 'ping' }, office, 'aaaaaaaaaaaaaaaaaaaa')).error, 'box_unknown', 'only its own box id');
      const pre = await office(`box/${config.boxId}`, { method: 'OPTIONS' });
      eq(pre.headers.get('access-control-allow-private-network'), 'true', 'tablets may reach it on the local network');

      // The visitor Wi-Fi: a captive portal that only signs visitors in and out.
      const link = box.phoneLink();
      ok(link.startsWith('http://127.0.1.1/web/?visit=') && link.includes(encodeURIComponent(`http://127.0.1.1/box/${config.boxId}`)), link);
      for (const [h, p] of [['connectivitycheck.gstatic.com', 'generate_204'], ['captive.apple.com', 'hotspot-detect.html'], ['www.msftconnecttest.com', 'connecttest.txt'], ['example.com', 'web/'], ['127.0.1.1', ''], ['127.0.1.1', 'anything/else']]) {
        const r = await wifiAs(h, p);
        ok(r.status === 302 && r.location === link, `a phone opening http://${h}/${p} is sent to the sign-in page`);
      }
      const own = await wifiAs('127.0.1.1', 'web/index.html');
      eq(own.status, 200, 'and the sign-in page itself loads');
      eq((await post({ key: config.kioskKey, action: 'ping' }, wifi)).error, 'not_here', 'no tablet or admin requests from the visitor Wi-Fi, even with the key');
      eq((await post({ key: config.kioskKey, action: 'adminLogin', args: { pin: '246810' } }, wifi)).error, 'not_here', 'so no admin screen there');
      eq((await post({ phone: phoneKey, key: config.kioskKey, action: 'adminInside' }, wifi)).error, 'not_here', 'not even mixed in with a phone request');
      // Phones on a Wi-Fi page (not https) can't use the camera: no photo is asked for, even with photos on.
      const start = await post({ phone: phoneKey, action: 'phoneStart' }, wifi);
      eq(start.settings.photos, 'off', 'phones on the Wi-Fi skip the photo');
      const lanReg = await post({ phone: phoneKey, action: 'phoneRegister', args: { first: 'Wifi', last: 'Visitor', company: 'Initech', visiting: 'Bill', purpose: 'Visit', agreed: true } }, wifi);
      ok(lanReg.ok, `and sign in without one: ${lanReg.error || ''}`);
      ok((await post({ phone: phoneKey, action: 'phoneSignOut', args: { visitId: lanReg.visitId, token: lanReg.token } }, wifi)).ok, 'and sign out');
      eq((await box.handle({ phone: phoneKey, action: 'phoneRegister', args: { first: 'Https', last: 'Visitor', company: 'Initech', visiting: 'Bill', purpose: 'Visit', agreed: true } })).fields, ['photo'], 'over https the photo would still be required');
      // Phone sign-in switched off: the Wi-Fi says so instead.
      await box.handle({ key: config.kioskKey, action: 'adminPhoneLink', args: { token: relog.token, off: true } });
      const off = await wifi('generate_204');
      ok(off.status === 200 && /switched off/.test(await off.text()), 'with phone sign-in off, the Wi-Fi page says to sign in at the front desk');
      await box.handle({ key: config.kioskKey, action: 'adminPhoneLink', args: { token: relog.token } });
    } finally { lan.server.close(); box.setLocal(''); }
  }

  // Anyone could photograph the poster: phones get a limited number of sign-ins.
  const phoneKey2 = (await box.handle({ key: config.kioskKey, action: 'adminPhoneLink', args: { token: relog.token, peek: true } })).key;
  let refused = 0;
  for (let i = 0; i < PHONE_RATE.max + 3; i++) {
    const r = await box.handle({ phone: phoneKey2, action: 'phoneDecline', args: { first: `Test${i}`, last: 'Person', reasons: [] } });
    if (r.error === 'too_many') refused++;
  }
  ok(refused >= 3, `after ${PHONE_RATE.max} in ${PHONE_RATE.seconds / 60} minutes, phones are told to wait (${refused} refused)`);
  ok((await box.handle({ phone: phoneKey2, action: 'phoneStart' })).ok, 'opening the page still works');
  ok((await box.handle({ key: config.kioskKey, action: 'ping' })).ok, 'and so does the admin screen');

  // ------------------------------------------------------------ the daily jobs
  // The day after tomorrow at 7 p.m.: after a 6 p.m. end of day, and more than a day since the schedule started.
  await until(async () => (await box.mailbox.flush(), box.mailbox.waiting.length === 0));
  await new Promise((done) => setTimeout(done, 100));
  smtp.mails.length = 0;
  const late = new Date();
  late.setDate(late.getDate() + 2);
  late.setHours(19, 0, 0, 0);
  const done = await box.chores(late);
  ok(done.endOfDay >= 1, `at the end of the day, everyone still inside is signed out (${done.endOfDay})`);
  eq((await box.chores(late)).endOfDay, 0, 'once');
  ok(done.purged, 'old records are checked once a day');
  eq((await box.handle({ key: config.kioskKey, action: 'adminInside', args: { token: relog.token } })).inside.length, 0, 'nobody inside');
  const subjects = () => smtp.mails.map((m) => readMail(m.data).subject);
  ok(await until(() => subjects().some((x) => /^Visitor records: /.test(x)) && subjects().some((x) => /^Visitor summary/.test(x))), `the daily summary and the records go by email: ${subjects()}`);
  const got = smtp.mails.map((m) => ({ to: m.to, ...readMail(m.data) }));
  const exportMail = got.find((m) => /^Visitor records: /.test(m.subject));
  ok(exportMail && exportMail.to.join() === 'office@initech.example,boss@initech.example', 'the records go to everyone chosen in setup');
  const csv = exportMail.attachments[0];
  ok(/^visitor-records-\d{4}-\d{2}-\d{2}\.csv$/.test(csv.name) && csv.type === 'text/csv', csv.name);
  const rows = csv.body.toString().replace(/^\uFEFF/, '').trim().split('\r\n');
  ok(rows[0].startsWith('Signed in,Signed out,First name') && rows.some((r) => r.includes('Joanna,Smith')) && rows.some((r) => r.includes('Emailed bill@initech.example')), `the spreadsheet has the visits: ${rows.length - 1} rows`);
  const before = smtp.mails.length;
  await box.chores(new Date(late.getTime() + 3600000));
  eq(smtp.mails.length, before, 'not again until the next day');
  const dayAfter = new Date(late.getTime() + 86400000 + 60000);
  await box.handle({ key: config.kioskKey, action: 'checkIn', args: { visitorId: reg2.visitor.id }, rid: 'next-day-1' });
  await box.chores(dayAfter);
  ok(await until(() => subjects().slice(before).filter((x) => /^Visitor (records|summary)/.test(x)).length >= 2), 'the next day, the next export and summary go');
  const later = smtp.mails.slice(before).map((m) => readMail(m.data));
  const summary = later.find((m) => /^Visitor summary/.test(m.subject));
  ok(summary && /Sign-ins: \d+/.test(summary.text) && /Still inside at the end of the day/.test(summary.text) && /Badges not returned/.test(summary.text), `daily summary: ${summary?.text}`);
  const next = later.find((m) => /^Visitor records/.test(m.subject));
  ok(next && /^Visitor records: 0 visits since /.test(next.subject), `only the visits since the last export: ${next?.subject}`);

  // ------------------------------------------------------------ backups
  {
    const b = backupSettings(dir);
    eq(b.save({ share: { on: true, path: 'C:\\Backups' } }).error, 'backup_path', 'a shared folder looks like \\\\computer\\folder');
    ok(SHARE_RE.test('\\\\192.168.1.30\\Backups\\Visitor Sign-In') && SHARE_RE.test('//nas.local/backups') && !SHARE_RE.test('\\\\server'), 'shared folder paths');
    const s = b.save({ usb: true, share: { on: true, path: '\\\\192.168.1.30\\Backups', user: 'office', password: 'share-secret' } });
    ok(s.ok && s.backup.usb && s.backup.share.hasPassword && !JSON.stringify(s).includes('share-secret'), 'the choices are saved, the password never shown');
    eq(statSync(join(dir, 'backup-share-password')).mode & 0o777, 0o600, 'the shared folder password is private');
    ok((await box.handle({ key: config.kioskKey, action: 'adminBackupNow', args: { token: relog.token } })).ok && existsSync(join(dir, 'backup-now')), '"Back up now" asks the root helper');
    const dest = mkdtempSync(join(tmpdir(), 'vsi-backups-'));
    try {
      const st = backupNow(dir, { to: dest });
      ok(st.ok && st.places[0].file.endsWith('.tar.gz') && !existsSync(join(dir, 'backup-now')), `a backup: ${JSON.stringify(st.places)}`);
      const list = execFileSync('tar', ['-tzf', join(dest, st.places[0].file)], { encoding: 'utf8' }).split('\n');
      ok(list.includes('./records.json') && list.includes('./settings.json') && list.includes('./config.json') && list.includes('./mail.json') && list.some((f) => f.startsWith('./files/')), 'with the whole records folder');
      ok(!list.some((f) => /mail-password|backup-share-password|\.\/backups\//.test(f)), 'but never the passwords');
      eq((await box.handle({ key: config.kioskKey, action: 'adminBackupGet', args: { token: relog.token } })).backup.status.ok, true, 'the last backup shows in Admin → Settings');
      // The last 30 are kept.
      for (let d = 1; d <= 32; d++) makeBackup(dir, dest, { now: new Date(2025, 0, d, 2, 30) });
      const kept = readdirSync(dest).filter((f) => f.endsWith('.tar.gz')).sort();
      ok(kept.length === 30 && kept[0] === 'visitor-sign-in-2025-01-04-0230.tar.gz', `the last 30 are kept: ${kept.length}, from ${kept[0]}`);
      // Restoring: the backup unpacks into a working Pi (restore-pi.sh does this, and keeps the passwords).
      const restored = mkdtempSync(join(tmpdir(), 'vsi-restored-'));
      try {
        execFileSync('tar', ['-xzf', join(dest, kept.at(-1)), '-C', restored]);
        const again = openBox({ dataDir: restored });
        eq(again.config.kioskKey, config.kioskKey, 'a restored Pi has the same key: tablets reconnect by themselves');
        ok((await again.handle({ key: config.kioskKey, action: 'adminLogin', args: { pin: '246810' } })).ok, 'and the same records and PIN');
        eq(again.mailbox.view().hasPassword, false, 'the email app password is entered again');
      } finally { rmSync(restored, { recursive: true, force: true }); }
    } finally { rmSync(dest, { recursive: true, force: true }); }
    // The USB stick: never the disk the Pi starts from.
    const lsblk = { blockdevices: [
      { name: '/dev/mmcblk0', tran: null, type: 'disk', children: [{ name: '/dev/mmcblk0p1', fstype: 'vfat', mountpoint: '/boot/firmware' }, { name: '/dev/mmcblk0p2', fstype: 'ext4', mountpoint: '/' }] },
      { name: '/dev/sda', tran: 'usb', type: 'disk', children: [{ name: '/dev/sda1', fstype: 'vfat', mountpoint: '/boot/firmware' }, { name: '/dev/sda2', fstype: 'ext4', mountpoint: '/' }] },
      { name: '/dev/sdb', tran: 'usb', type: 'disk', children: [{ name: '/dev/sdb1', fstype: 'exfat', mountpoint: null }] },
    ] };
    eq(findUsbStick(lsblk), { dev: '/dev/sdb1', fstype: 'exfat', mountpoint: '' }, 'the USB stick, not a Pi that starts from a USB drive');
    eq(findUsbStick({ blockdevices: [lsblk.blockdevices[0]] }), null, 'no stick');
  }
} finally {
  await smtp.close();
  rmSync(dir, { recursive: true, force: true });
}

// ------------------------------------------------------------ the zip for the Pi
{
  const out = join(mkdtempSync(join(tmpdir(), 'vsi-zip-')), 'visitor-sign-in-pi.zip');
  try {
    const made = buildServerZip(out);
    if (made) {
      const list = execFileSync('unzip', ['-Z1', made], { encoding: 'utf8' }).split('\n');
      for (const f of SERVER_FILES) ok(list.includes(`visitor-sign-in-pi/${f}`), `the zip has ${f}`);
      ok(list.includes('visitor-sign-in-pi/web/index.html') && list.includes('visitor-sign-in-pi/web/package.json') && list.includes('visitor-sign-in-pi/START HERE.txt'), 'and the kiosk and START HERE');
      ok(!list.some((f) => /relay|site\/|start-windows|start-mac|\.pem$|licenses\.json/.test(f)), 'and nothing else');
    }
  } finally { rmSync(dirname(out), { recursive: true, force: true }); }
}

// ------------------------------------------------------------ the shell scripts parse
for (const f of ['server/install-pi.sh', 'server/wifi-name.sh', 'server/restore-pi.sh']) {
  execFileSync('bash', ['-n', join(root, f)]);
  ok(true, `${f} parses`);
}
ok(!/@SITE@|nodesource|--site/.test(readFileSync(join(root, 'server/install-pi.sh'), 'utf8')), 'the installer needs no website');

console.log(`server tests passed (${checks} checks)`);
