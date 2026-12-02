#!/usr/bin/env node
// Visitor Sign-In on a Raspberry Pi (server/README.md). install-pi.sh sets it
// up to start by itself at power-up; this is what runs.
//   node visitor-server.mjs [--data <folder>] [--name "Front desk"] [--port 8080] [--tz America/Chicago]
//                           [--hotspot 10.42.0.1] [--no-reader]
//   node visitor-server.mjs --print-link      just print the setup link
//   node visitor-server.mjs --set-pin 246810  a new admin PIN (stop the service first: server/README.md)
//
// Keeps the visitor records in the data folder and serves them on the office
// network (http://<the Pi>:8080/): tablets connect to it, and the admin screen
// opens on any office computer. With --hotspot, visitors' phones sign in on
// the Pi's own Wi-Fi (a captive portal: local.mjs). It reads a USB NFC/RFID
// reader for tap-to-sign-out (reader.py), sends the emails (box.mjs), and does
// the daily jobs: signing everyone out at the end of the day, deleting old
// records. No website, accounts or internet needed, except to send email.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { openBox } from './box.mjs';
import { lanAddress, serveLocal } from './local.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback = '') => { const i = args.indexOf(`--${name}`); return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback; };
const [major] = process.versions.node.split('.').map(Number);
if (major < 22) { console.error(`Visitor Sign-In needs Node.js 22 or newer (this is ${process.versions.node}). Run install-pi.sh again.`); process.exit(1); }

const log = (m) => console.log(`${new Date().toLocaleString()}  ${m}`);
const port = Number(opt('port', process.env.VSI_PORT || 8080));
const hotspotAddress = opt('hotspot', process.env.VSI_HOTSPOT || '');
const address = opt('address', process.env.VSI_ADDRESS || lanAddress({ exclude: [hotspotAddress] }));
const dataDir = resolve(opt('data', process.env.VSI_DATA || join(homedir(), 'Visitor Sign-In')));
const box = openBox({
  dataDir, name: opt('name', process.env.VSI_NAME || ''), defaultName: hostname(), timeZone: opt('tz', process.env.VSI_TZ || ''),
  hotspot: hotspotAddress ? { address: hotspotAddress } : null, log,
});
// A forgotten admin PIN: set a new one straight in the records folder.
if (args.includes('--set-pin')) {
  const pin = opt('set-pin');
  if (!/^\d{6,8}$/.test(pin)) { console.error('The PIN is 6 to 8 digits: --set-pin 246810'); process.exit(1); }
  const { hashPin } = await import('../web/js/settings.js');
  const file = join(dataDir, 'settings.json');
  const st = JSON.parse(readFileSync(file, 'utf8'));
  st.admin = { ...st.admin, pinHash: await hashPin(pin) };
  writeFileSync(file, JSON.stringify(st));
  console.log('The admin PIN is changed. Start Visitor Sign-In again: sudo systemctl start visitor-sign-in');
  process.exit(0);
}

const localBase = `http://${address}:${port}/`;
box.setLocal(localBase);
const { setup } = box.links(localBase);
if (args.includes('--print-link')) { console.log(setup); process.exit(0); }

let local;
try {
  local = await serveLocal({ box, webDir: join(here, '../web'), port, address, visitorAddress: hotspotAddress });
} catch (err) {
  console.error(err.code === 'EADDRINUSE'
    ? `Port ${port} is already in use: is Visitor Sign-In already running? (sudo systemctl status visitor-sign-in)`
    : `Couldn't start the sign-in page: ${err.message}`);
  process.exit(1);
}

// The setup link, as a page with a QR code to scan with a tablet.
const { qrSvg } = await import('../web/js/qr.js');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
writeFileSync(join(dataDir, 'setup-link.html'), `<!doctype html><meta charset="utf-8"><title>Set up Visitor Sign-In</title>
<body style="font:17px/1.5 system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 20px">
<h1>Set up Visitor Sign-In</h1>
<p>In the Visitor Sign-In app on a tablet, choose <strong>On a Raspberry Pi</strong> and scan this code. On an office computer, open the link in a browser for the admin screen. Both must be on the office network. It's connected to <strong>${esc(box.config.name)}</strong>, which keeps the records.</p>
${qrSvg(setup, { size: 260, label: 'Setup link' })}
<p style="word-break:break-all"><a href="${esc(setup)}">${esc(setup)}</a></p>
<p><strong>Keep this link private:</strong> it connects tablets and opens the setup (the admin PIN protects the admin screen afterwards).</p>
</body>`);

log(`Visitor Sign-In on "${box.config.name}"
  Records:        ${dataDir}
  Office network: ${local.base}
  Visitor Wi-Fi:  ${hotspotAddress ? `http://${hotspotAddress}/ (the Pi's own Wi-Fi)` : 'off'}
  Setup link:     ${setup}
                  (also in ${join(dataDir, 'setup-link.html')}, with a QR code)`);

// Tap-to-sign-out: the USB NFC/RFID reader (reader.py), restarted if it stops.
let reader = null;
let stopping = false;
function startReader() {
  if (stopping || args.includes('--no-reader') || process.platform !== 'linux' || !existsSync('/dev/input')) return;
  reader = spawn('python3', [join(here, 'reader.py')], { stdio: ['ignore', 'pipe', 'pipe'] });
  createInterface({ input: reader.stdout }).on('line', async (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (!msg || typeof msg.tag !== 'string') return;
    try {
      const out = await box.tap(msg.tag, msg.device);
      if (out.result === 'signed_out') log(`Pass ${out.badge} tapped: ${out.name} signed out.`);
      else if (out.result === 'returned') log(`Pass ${out.badge} tapped: back from a visitor who didn't sign out.`);
      else if (out.result === 'linking') log('Pass tapped while linking passes in the admin screen.');
      else if (out.result === 'unknown') log('A pass that isn\'t linked was tapped: link it in Admin → Badges.');
    } catch (err) { log(`Tap failed: ${err.message}`); }
  });
  createInterface({ input: reader.stderr }).on('line', (line) => log(`Reader: ${line}`));
  reader.on('error', (err) => { log(err.code === 'ENOENT' ? 'Tap-to-sign-out is off: python3 is missing (run install-pi.sh again).' : `Reader: ${err.message}`); reader = null; });
  reader.on('exit', (code) => {
    reader = null;
    if (!stopping && code !== null) { log('Reader stopped; starting it again in 10 seconds.'); setTimeout(startReader, 10000); }
  });
}
startReader();

const chores = () => box.chores().then((r) => {
  if (r.endOfDay) log(`End of day: signed out ${r.endOfDay} visitor(s).`);
}).catch((err) => log(`Daily jobs failed: ${err.message}`));
chores();
const timer = setInterval(chores, 60 * 1000);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopping = true;
    clearInterval(timer);
    reader?.kill();
    local.server.close();
    log('Stopped.');
    process.exit(0);
  });
}
