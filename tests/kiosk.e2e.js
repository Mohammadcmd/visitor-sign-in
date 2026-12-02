// End-to-end test of the kiosk in web/: runs it in Chromium with a fake camera.
//   node tests/kiosk.e2e.js            (SHOTS=dir to save screenshots)
// 1. Setup on this tablet, with badges and screening questions, then a normal
//    sign-in, a declined visitor, a staff override, the admin screen, a sign-out
//    and the "email the records?" question.
// 2. A Raspberry Pi (the real server/, with a local test mail server): a tablet
//    set up with its records on the Pi, the Pi's email account, alerts and host
//    emails, a second tablet and an office computer sharing the log, phone
//    sign-in on the Pi's visitor Wi-Fi, tap-to-sign-out on its reader, backups.
// 3. Licensing switched on, the Shock Tech preset and the license agreement.
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { chromium, devices } = require('playwright');
const { execFileSync } = require('child_process');
const os = require('os');

// The kiosk's files are served from this computer (a secure context, like the Android app's).
const WEB = path.join(__dirname, '..');
const APP_VERSION = JSON.parse(fs.readFileSync(path.join(WEB, 'package.json'), 'utf8')).version;
const SHOTS = process.env.SHOTS || '';
const PIN = '482916';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); checks++; };

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = path.join(WEB, decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html')));
      if (!p.startsWith(WEB) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    });
    srv.listen(0, () => resolve(srv));
  });
}

async function open(browser, url, { device = null } = {}) {
  const ctx = await browser.newContext({ ...(device || { viewport: { width: 1280, height: 800 } }), permissions: ['camera', 'clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  // Everything is local: nothing may reach the internet.
  await ctx.route(/^https?:\/\/(?!localhost|127\.)/, (route) => { page.errors.push(`went online: ${route.request().url()}`); return route.abort(); });
  await page.goto(url);
  return page;
}

let shot = 0;
async function snap(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(SHOTS, `${String(++shot).padStart(2, '0')}-${name}.png`) });
}

const view = (page) => page.evaluate(() => document.body?.dataset.view);
async function waitView(page, name) {
  await page.waitForFunction((n) => document.body?.dataset.view === n, name, { timeout: 15000 });
  await page.waitForTimeout(500);
}
/** Types into a kiosk field with the on-screen keyboard's hardware-key path (slow enough not to look like a badge tap). */
async function type(page, sel, text) {
  await page.click(sel);
  await page.keyboard.type(text, { delay: 55 });
  await page.waitForTimeout(150);
}
/** Faster: sets the value like the keyboard does. */
async function set(page, sel, text) {
  await page.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, text);
}
async function tapBadge(page, tag) {
  await page.keyboard.type(tag, { delay: 4 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
}
const next = (page) => page.click('[data-setup-next]');
const formNext = async (page) => { await page.click('[data-form-next]'); await page.waitForTimeout(700); };
const text = (page, sel) => page.$eval(sel, (el) => el.textContent.trim());
const step = (page) => page.$eval('[data-screen="form"] .step.active', (el) => el.dataset.step);
async function enterPin(page, pin) {
  for (const d of pin) await page.click(`[data-pin-pad] button:text-is("${d}")`);
  await page.click('[data-pin="go"]');
}
/** Signs the signature pad with a mouse "finger": a looping scribble. */
async function sign(page) {
  await page.$eval('[data-sign-pad]', (el) => el.scrollIntoView({ block: 'center' }));
  const box = await page.$eval('[data-sign-pad]', (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await page.mouse.move(box.x + 40, box.y + box.h * 0.6);
  await page.mouse.down();
  for (let i = 0; i <= 24; i++) await page.mouse.move(box.x + 40 + i * 12, box.y + box.h * (0.6 + 0.22 * Math.sin(i / 2)), { steps: 2 });
  await page.mouse.up();
}

async function holdLogo(page) {
  const box = await page.$eval('[data-admin-hold]', (el) => { const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.waitForTimeout(2700);
  await page.mouse.up();
}


async function signInNewVisitor(page, { first, last, citizen, country, sick = 'No', expected = false, lang = '' }) {
  if (lang) await page.click(`[data-lang-pick] [data-lang="${lang}"]`);
  else await page.click('[data-screen="welcome"]');
  await waitView(page, 'choice');
  if (lang === 'es') {
    ok(/¿Ha visitado Acme Robotics antes\?/.test(await text(page, '[data-screen="choice"] h2')), 'choice screen in Spanish');
    ok(await text(page, '[data-lang-switch]') === 'English', 'a switch back to English');
    await snap(page, 'es-choice');
  }
  await page.click('[data-action="new"]');
  await waitView(page, 'form');
  ok(await step(page) === 'intro', 'form starts with the intro');
  if (lang === 'es') {
    ok(/Regístrese antes de su visita/.test(await text(page, '[data-intro]')) && /Algunos de los productos/.test(await text(page, '[data-intro]')), 'intro in Spanish, with the question\'s note');
    ok(await text(page, '[data-form-next]') === 'Empecemos', 'buttons in Spanish');
  }
  await formNext(page);
  await type(page, 'input[name="first"]', first);
  if (lang === 'es') {
    ok(await page.$eval('[data-step="name"] h2', (e) => e.textContent) === '¿Cómo se llama?', 'name step in Spanish');
    await page.dispatchEvent('[data-key="accents"]', 'pointerdown');
    ok(await page.$('[data-keyboard] [data-key="ñ"]') !== null, 'accents on the keyboard');
    await page.dispatchEvent('[data-key="abc"]', 'pointerdown');
    ok(await text(page, '[data-keyboard] .kb-space') === 'espacio', 'keyboard labels in Spanish');
  }
  await set(page, 'input[name="last"]', last);
  await formNext(page);
  if (expected) {
    await page.waitForSelector('[data-expected-note]:not([hidden])');
    ok(/Welcome, Ana! We're expecting you\.$/.test(await text(page, '[data-expected-note]')), 'expected visitor greeted (hosts are only emailed with a Raspberry Pi)');
    ok(await page.$eval('input[name="company"]', (e) => e.value) === 'Globex' && await page.$eval('input[name="purpose"]', (e) => e.value) === 'Quarterly review', 'visit details filled in from the expected list');
    await snap(page, 'expected-greeting');
  }
  await set(page, 'input[name="company"]', 'Globex');
  if (!expected) {
    await type(page, 'input[name="visiting"]', 'pa');
    await page.waitForSelector('[data-host-suggest] .chip');
    await page.click('[data-host-suggest] .chip:has-text("Pat Kim")');
  }
  ok(await page.$eval('input[name="visiting"]', (e) => e.value) === 'Pat Kim', expected ? 'host filled in for the expected visitor' : 'host picked from the suggestions');
  if (!expected) await page.click('[data-chips="purpose"] .chip >> nth=0');
  await formNext(page);
  ok((await step(page)).startsWith('q:'), 'screening question follows the visit details');
  if (lang === 'es') {
    ok(/Ciudadano\/a de EE\. UU\./.test(await text(page, '[data-screen="form"] .step.active .options')), 'answers shown in Spanish');
    await snap(page, 'es-question');
  }
  await page.click(`[data-screen="form"] .step.active .option[data-value="${citizen}"]`);
  if (country) await set(page, '[data-screen="form"] .step.active [data-followup] input', country);
  await formNext(page);
  await page.click(`[data-screen="form"] .step.active .option[data-value="${sick}"]`);
  await formNext(page);
  ok(await step(page) === 'photo', 'photo step after the questions');
  await page.waitForFunction(() => document.querySelector('[data-video="photo"]').videoWidth > 0);
  await page.click('[data-capture]');
  await page.waitForFunction(() => !document.querySelector('[data-shot]').hidden, null, { timeout: 8000 });
}

(async () => {
  const srv = await serve();
  const site = `http://localhost:${srv.address().port}/`;
  const base = `${site}web/`;
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  try {
    // ================================================================ 1. on this tablet
    const page = await open(browser, base);
    await waitView(page, 'setup');
    ok(await page.$eval('[data-sstep="device"]', (e) => e.classList.contains('active')), 'setup starts by checking the tablet');
    await page.waitForSelector('[data-check="camera"][data-state="ok"]', { timeout: 10000 });
    await page.waitForSelector('[data-check="internet"]:not([data-state="wait"])');
    ok(/Tap any card/.test(await text(page, '[data-check="reader"]')), 'asks for a card');
    await tapBadge(page, '04CC778899');
    ok(await page.$eval('[data-check="reader"]', (e) => e.dataset.state === 'ok' && /…778899/.test(e.textContent)), 'the card read shows up');
    ok(await page.$eval('[data-check="clock"]', (e) => /\d/.test(e.textContent)), 'shows the date and time');
    await snap(page, 'setup-device');
    await next(page);
    await page.waitForTimeout(600);
    ok(await page.evaluate(() => !document.querySelector('[data-video="check"]').srcObject || document.querySelector('[data-video="check"]').srcObject.getTracks().every((tr) => tr.readyState === 'ended')), 'the camera stops after the check');
    await snap(page, 'setup-company');
    await next(page);
    ok(/company name/.test(await text(page, '[data-setup-error]')), 'company name is required');
    await type(page, 'input[name="s-org"]', 'Acme Robotics');
    await set(page, 'input[name="s-tagline"]', 'Automation since 1999');
    await page.click('[data-swatch="#047857"]');
    ok(await page.$eval('[data-preview-name]', (e) => e.textContent) === 'Acme Robotics', 'preview shows the name');
    await next(page);
    await page.waitForTimeout(600);

    await set(page, 'input[name="s-admin"]', 'Jordan Lee');
    await type(page, 'input[name="s-pin"]', '123456');
    await set(page, 'input[name="s-pin2"]', '123456');
    await next(page);
    ok(/too easy/.test(await text(page, '[data-setup-error]')), 'easy PIN refused');
    await set(page, 'input[name="s-pin"]', PIN);
    await set(page, 'input[name="s-pin2"]', '482917');
    await next(page);
    ok(/match/.test(await text(page, '[data-setup-error]')), 'mismatched PINs refused');
    await set(page, 'input[name="s-pin2"]', PIN);
    await snap(page, 'setup-admin');
    await next(page);
    await page.waitForTimeout(600);

    // A PNG with a transparent background and a bar in the middle.
    const logo = Buffer.from((await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 400; c.height = 160;
      const g = c.getContext('2d');
      g.fillStyle = '#0b6e4f'; g.fillRect(40, 50, 320, 60);
      return c.toDataURL('image/png');
    })).split(',')[1], 'base64');
    await page.setInputFiles('[data-logo-input]', { name: 'logo.png', mimeType: 'image/png', buffer: logo });
    await page.waitForSelector('[data-logo-note]:not([hidden])');
    ok(/transparent/.test(await text(page, '[data-logo-note]')), 'transparent logo recognized');
    await snap(page, 'setup-logo');
    await next(page);
    await page.waitForTimeout(600);

    // Badges: yes, tap two cards.
    await tapBadge(page, '04A1B2C3D4');
    await tapBadge(page, '04FFEE0011');
    ok(/2 badges/.test(await text(page, '[data-badge-panel-title]')), 'two badges registered during setup');
    await snap(page, 'setup-badges');
    await next(page);
    await page.waitForTimeout(600);

    await snap(page, 'setup-storage');
    await page.click('[data-storage-choice] .option[data-value="local"]');
    await next(page);
    await page.waitForTimeout(600);

    // Screening: U.S. person (decline) and illness (decline).
    await page.click('[data-screening-choice] .option[data-value="yes"]');
    await page.click('[data-template="us-person"]');
    await page.click('[data-template="illness"]');
    ok(await page.$$eval('[data-qlist] .qcard', (l) => l.length) === 2, 'two questions added');
    await snap(page, 'setup-screening');
    await next(page);
    await page.waitForTimeout(600);

    // Hosts: names only on this tablet (emails need a Raspberry Pi).
    ok(await page.$eval('[data-sstep="hosts"]', (e) => e.classList.contains('active')), 'hosts step after screening');
    ok(await page.$eval('[data-notify-toggle]', (e) => e.hidden) && await page.$eval('[data-notify-local]', (e) => !e.hidden), 'host emails need a Raspberry Pi');
    await set(page, 'input[name="s-host-name"]', 'Pat Kim');
    await page.click('[data-add-host]');
    await set(page, 'input[name="s-host-name"]', 'Lee Chen');
    await set(page, 'input[name="s-host-email"]', 'not-an-email');
    await next(page);
    ok(/Check this email/.test(await text(page, '[data-setup-error]')), 'bad host email refused');
    await set(page, 'input[name="s-host-email"]', 'lee@acme.example');
    await next(page);
    await page.waitForTimeout(600);
    ok(await page.$eval('[data-sstep="touches"]', (e) => e.classList.contains('active')), 'a host typed but not added is added on Continue');

    await page.click('[data-photos-choice] [data-value="all"]');
    await page.click('[data-eod-choice] [data-value="23:59"]');
    await page.click('[data-retention-choice] [data-value="90"]');
    await page.click('[data-sign-choice] [data-value="new"]');
    await page.click('[data-lang-toggle="es"]');
    ok(/still shown in English/.test(await text(page, '[data-translations-title]')), 'the tagline needs a translation');
    ok(await page.$eval('[data-tr-list] li[data-state="built"] input', (e) => e.value.length > 0), 'built-in translations filled in');
    await set(page, '[data-tr-list] li[data-state="missing"] input', 'Automatización desde 1999');
    ok(/^All \d+ translated$/.test(await text(page, '[data-translations-title]')), 'everything translated');
    await snap(page, 'setup-languages');
    await snap(page, 'setup-touches');
    await next(page);
    await page.waitForFunction(() => document.querySelector('[data-setup-count]').textContent === 'Setup complete');
    await snap(page, 'setup-ready');
    const summary = await text(page, '[data-summary]');
    ok(/2 people/.test(summary) && /11:59/.test(summary) && /English, Español/.test(summary) && /90 days, then deleted/.test(summary), 'summary lists hosts, end of day, retention and languages');
    await next(page);
    await waitView(page, 'welcome');
    ok(await page.$eval('[data-org-name]', (e) => e.textContent) === 'Acme Robotics', 'welcome shows the company');
    ok(await page.$$eval('[data-lang-pick] button', (l) => l.map((b) => b.textContent).join('|')) === 'English|Español', 'language buttons on the welcome screen');
    await snap(page, 'welcome');

    // The front desk adds an expected visitor.
    await holdLogo(page);
    await page.waitForSelector('[data-overlay="pin"]:not([hidden])');
    await enterPin(page, PIN);
    await waitView(page, 'admin');
    await page.click('[data-admin-tab="expected"]');
    await page.waitForSelector('[data-expected-list] .empty');
    await page.click('[data-expected-new]');
    await page.click('[data-expected-save]');
    ok(/first and last name/.test(await text(page, '[data-expected-error]')), 'expected visitor needs a name');
    await set(page, 'input[name="e-first"]', 'Ana');
    await set(page, 'input[name="e-last"]', 'Lopez');
    await set(page, 'input[name="e-company"]', 'Globex');
    await type(page, 'input[name="e-host"]', 'pa');
    await page.click('[data-expected-hosts] [data-host="Pat Kim"]');
    await set(page, 'input[name="e-purpose"]', 'Quarterly review');
    await set(page, 'input[name="e-note"]', 'Bring the NDA');
    await snap(page, 'expected-form');
    await page.click('[data-expected-save]');
    await page.waitForSelector('[data-expected-list] .exp-row');
    ok(/Ana Lopez/.test(await text(page, '[data-expected-list]')) && /Expected/.test(await text(page, '[data-expected-list] .pill')), 'expected visitor listed');
    ok(await text(page, '[data-expected-count]') === '1', 'tab shows one expected today');
    await page.click('[data-admin-exit]');
    await waitView(page, 'welcome');

    // A normal sign-in with a badge.
    await signInNewVisitor(page, { first: 'Ana', last: 'Lopez', citizen: 'U.S. citizen', expected: true });
    await formNext(page);
    ok(await step(page) === 'rules', 'rules after the photo');
    ok(await page.$eval('[data-agree]', (e) => e.hidden) && await page.$eval('[data-sign-box]', (e) => !e.hidden), 'a signature instead of the tick box');
    await formNext(page);
    ok(/Please sign in the box/.test(await text(page, '[data-form-error]')), 'signing is required');
    await page.mouse.click(...(await page.$eval('[data-sign-pad]', (el) => { const r = el.getBoundingClientRect(); return [r.x + 50, r.y + 50]; })));
    await formNext(page);
    ok(await step(page) === 'rules', 'a single tap is not a signature');
    await sign(page);
    ok(await page.$eval('[data-sign-pad]', (c) => { const r = c.getBoundingClientRect(); return r.bottom <= innerHeight - 90; }), 'the signature pad fits on the screen above the buttons');
    ok(await page.$eval('.sign-area', (e) => e.classList.contains('signed')), 'the pad shows it is signed');
    await page.click('[data-sign-clear]');
    ok(!(await page.$eval('.sign-area', (e) => e.classList.contains('signed'))), 'Clear starts over');
    await sign(page);
    await snap(page, 'signature');
    await formNext(page);
    ok(await step(page) === 'quick', 'quick entry question last');
    await page.click('[data-quick="no"]');
    await waitView(page, 'badge');
    await page.waitForTimeout(800);
    await tapBadge(page, '04A1B2C3D4');
    await page.waitForTimeout(1500);
    await waitView(page, 'done');
    await page.waitForTimeout(1200);
    ok(/V1/.test(await text(page, '[data-done-badge]')), 'badge V1 handed out');
    await snap(page, 'done');
    await page.click('[data-screen="done"] [data-go="welcome"]');
    await waitView(page, 'welcome');

    // A declined visitor: photo, then the polite message.
    await signInNewVisitor(page, { first: 'Boris', last: 'Ivanov', citizen: 'Not a U.S. citizen or permanent resident', country: 'Canada' });
    await snap(page, 'decline-photo');
    await formNext(page);
    await waitView(page, 'declined');
    ok(/unable to sign you in/.test(await text(page, '[data-declined-text]')), 'polite decline message');
    await snap(page, 'declined');

    // Staff override on the spot.
    await page.click('[data-staff-override]');
    await enterPin(page, PIN);
    await page.waitForSelector('[data-overlay="reason"]:not([hidden])');
    await page.click('[data-reason-chips] .chip >> nth=0');
    await snap(page, 'override-reason');
    await page.click('[data-reason-ok]');
    await waitView(page, 'form');
    ok(await step(page) === 'rules', 'override continues at the rules');
    await sign(page);
    await formNext(page);
    await page.click('[data-quick="no"]');
    await waitView(page, 'badge');
    await tapBadge(page, '04FFEE0011');
    await waitView(page, 'done');
    await page.click('[data-screen="done"] [data-go="welcome"]');
    await waitView(page, 'welcome');

    // A second declined visitor stays declined.
    await signInNewVisitor(page, { first: 'Cara', last: 'Smith', citizen: 'U.S. citizen', sick: 'Yes', lang: 'es' });
    await formNext(page);
    await waitView(page, 'declined');
    ok(/Lamentablemente, hoy no podemos registrar su entrada/.test(await text(page, '[data-declined-text]')) && await text(page, '[data-declined-title]') === 'Gracias, Cara', 'decline message in Spanish');
    await snap(page, 'es-declined');
    await page.click('[data-screen="declined"] [data-go="welcome"]');
    await waitView(page, 'welcome');
    ok(/Tap anywhere to get started/.test(await text(page, '.tap-cta')) && await page.$eval('html', (e) => e.lang) === 'en', 'back to English for the next visitor');
    await page.waitForFunction(() => !document.querySelector('[data-attn-dot]').hidden, null, { timeout: 8000 });
    ok(true, 'attention dot on the welcome screen');

    // Admin screen.
    await holdLogo(page);
    await page.waitForSelector('[data-overlay="pin"]:not([hidden])');
    await enterPin(page, PIN);
    await waitView(page, 'admin');
    await page.waitForSelector('[data-inside-list] .admin-row');
    const inside = await page.$$eval('[data-inside-list] .admin-row', (l) => l.map((r) => r.textContent.replace(/\s+/g, ' ')));
    ok(inside.length === 2, 'two visitors inside');
    ok(inside.some((r) => /Boris Ivanov/.test(r) && /override/i.test(r)), 'override shown on the visit');
    await snap(page, 'admin-inside');
    await page.click('[data-admin-tab="attention"]');
    await page.waitForSelector('[data-attn-list] .attn-row');
    const attn = await page.$$eval('[data-attn-list] .attn-row', (l) => l.map((r) => r.textContent.replace(/\s+/g, ' ')));
    ok(attn.some((r) => /Cara Smith/.test(r) && /Illness/.test(r)), 'declined visitor needs attention');
    ok(await page.$$eval('[data-attn-list] .attn-photo', (l) => l.length) >= 1, 'declined visitor photo shown');
    await snap(page, 'admin-attention');
    await page.click('[data-admin-tab="expected"]');
    await page.waitForSelector('[data-expected-list] .pill.arrived');
    ok(/Arrived/.test(await text(page, '[data-expected-list] .pill')), 'expected visitor marked arrived');

    // History and the CSV export.
    await page.click('[data-admin-tab="history"]');
    await page.waitForSelector('[data-history-list] .history-row');
    ok(await page.$$eval('[data-history-list] .history-row', (l) => l.length) === 4, 'history shows every visit and decline');
    await snap(page, 'admin-history');
    ok(await page.$$eval('[data-history-list] [data-signed]', (l) => l.length) === 2, 'the two visitors who signed have a signed copy');
    await page.click('[data-history-list] .history-row:has-text("Ana Lopez") [data-signed]');
    await page.waitForSelector('[data-overlay="signed"]:not([hidden])');
    ok(await text(page, '[data-signed-title]') === 'Ana Lopez' && /I will stay with my host/.test(await text(page, '[data-signed-rules]')), 'the signed copy shows the rules she signed');
    ok(await page.$eval('[data-signed-image]', (img) => img.src.startsWith('data:image/png') && img.naturalWidth > 50), 'and her signature');
    await snap(page, 'signed-copy');
    await page.click('[data-signed-close]');
    const [csv] = await Promise.all([page.waitForEvent('download'), page.click('[data-export-visits]')]);
    const csvText = fs.readFileSync(await csv.path(), 'utf8');
    ok(/^\ufeffSigned in,Signed out,First name/.test(csvText) && /Cara,Smith/.test(csvText) && csvText.trim().split('\r\n').length === 5, 'visits CSV');
    ok(/Signed copy/.test(csvText.split('\r\n')[0]) && /Ana,Lopez.*,Yes\r?$/m.test(csvText), 'the CSV says who signed');
    ok(/Cara,Smith,Globex,Pat Kim,Meeting,/.test(csvText), 'a reason picked in Spanish is recorded in English');
    const [people] = await Promise.all([page.waitForEvent('download'), page.click('[data-export-visitors]')]);
    const peopleText = fs.readFileSync(await people.path(), 'utf8');
    ok(/Citizenship status/.test(peopleText.split('\r\n')[0]) && /Ana,Lopez/.test(peopleText), 'visitors CSV with the screening answers');
    await type(page, 'input[name="h-search"]', 'ivanov');
    await page.waitForFunction(() => document.querySelectorAll('[data-history-list] .history-row').length === 2);
    ok(true, 'history search finds both of his records (the decline and the visit)');

    // Roll call.
    await page.click('[data-admin-tab="inside"]');
    await page.waitForSelector('[data-inside-list] .admin-row');
    await page.click('[data-rollcall-open]');
    await page.waitForSelector('[data-overlay="rollcall"]:not([hidden]) .roll-card');
    await page.waitForFunction(() => document.querySelectorAll('.roll-card img.roll-face').length === 2, null, { timeout: 8000 });
    ok(true, 'roll call shows each visitor with their photo');
    await page.click('.roll-card >> nth=0');
    ok(await text(page, '[data-rollcall-done]') === '1', 'one accounted for');
    await snap(page, 'rollcall');
    await page.click('[data-rollcall-close]');
    ok(/not accounted for/.test(await text(page, '[data-rollcall-close]')), 'closing early asks again');
    await page.click('.roll-card:not(.seen)');
    ok(await page.$eval('[data-overlay="rollcall"]', (e) => e.classList.contains('all-done')), 'everyone accounted for');
    await page.click('[data-rollcall-close]');
    ok(await page.$eval('[data-overlay="rollcall"]', (e) => e.hidden), 'roll call closed');

    await page.click('[data-admin-tab="badges"]');
    await page.waitForSelector('[data-badge-list] .admin-row');
    ok(await page.$$eval('[data-badge-list] .admin-row', (l) => l.length) === 2, 'badges from setup listed');
    await page.click('[data-admin-tab="settings"]');
    await page.waitForSelector('[data-settings-rows] .set-row');
    await page.waitForFunction(() => /App version/.test(document.querySelector('[data-diagnostics]').textContent));
    const diag = await text(page, '[data-diagnostics]');
    ok(diag.includes(APP_VERSION) && /On this tablet/.test(diag) && /Last card read/.test(diag), `diagnostics: ${diag.slice(0, 120)}`);
    ok(await page.$eval('[data-mail-card]', (e) => e.hidden) && await page.$eval('[data-backup-card]', (e) => e.hidden), 'email and backups are for a Raspberry Pi');
    await page.click('[data-run-checks]');
    await waitView(page, 'setup');
    await page.waitForSelector('[data-check="camera"][data-state="ok"]', { timeout: 10000 });
    ok(await text(page, '[data-setup-next]') === 'Done', 'the tablet check from the admin screen');
    await next(page);
    await waitView(page, 'admin');
    const purge = await page.evaluate(async () => (await import('./js/api.js')).call('purgeOld'));
    ok(purge.ok && purge.removed && purge.removed.visits === 0, 'nothing recent is deleted');
    await snap(page, 'admin-settings');
    // Edit the company name from settings.
    await page.click('[data-edit="company"]');
    await waitView(page, 'setup');
    await set(page, 'input[name="s-org"]', 'Acme Robotics Inc');
    await next(page);
    await waitView(page, 'admin');
    await page.click('[data-admin-exit]');
    await waitView(page, 'welcome');
    ok(await page.$eval('[data-org-name]', (e) => e.textContent) === 'Acme Robotics Inc', 'edited name on the welcome screen');

    // Sign out with the badge.
    await tapBadge(page, '04A1B2C3D4');
    await page.waitForSelector('[data-overlay="signout"]:not([hidden])');
    ok(/Goodbye, Ana/.test(await text(page, '[data-signout-title]')), 'signed out by badge');
    await snap(page, 'signout');
    // End of day signs out whoever is left (Boris) and frees his badge.
    const eod = await page.evaluate(async () => (await import('./js/api.js')).call('endOfDay', { before: new Date().toISOString() }));
    ok(eod.ok && eod.signedOut === 1, `end of day: ${JSON.stringify(eod)}`);
    const v2 = await page.evaluate(async () => (await (await import('./js/api.js')).call('adminLogin', { pin: '482916' })).token)
      .then((t) => page.evaluate(async (tok) => (await (await import('./js/api.js')).call('adminBadges', { token: tok })).badges.find((b) => b.badge === 'V2'), t));
    ok(v2.status === 'not returned' && /Boris Ivanov/.test(v2.note), 'badge left with the visitor is marked not returned');
    await page.waitForTimeout(3200); // the reader ignores the same card again within 3 seconds
    await tapBadge(page, '04FFEE0011');
    await page.waitForFunction(() => /Thanks for bringing back badge V2/.test(document.querySelector('[data-toast]').textContent));
    ok(true, 'returned badge thanked at the welcome screen');

    // Every so often, the kiosk asks staff to email the visitor records (kept on this tablet).
    await page.evaluate(async () => {
      const { settings, saveLocal } = await import('./js/settings.js');
      saveLocal({ ...settings(), exportEmail: { every: 'weekly', to: 'office@example.com, owner@example.com' } });
    });
    const exportCheck = () => page.evaluate(() => document.dispatchEvent(new Event('kiosk-export-check')));
    await exportCheck();
    ok(await page.$eval('[data-overlay="export"]', (e) => e.hidden), 'not straight away: the first question comes a week after it is switched on');
    const weekAgo = () => page.evaluate(() => localStorage.setItem('kiosk-export-email', JSON.stringify({ answered: Date.now() - 8 * 86400000 })));
    await weekAgo();
    await exportCheck();
    await page.waitForSelector('[data-overlay="export"]:not([hidden])');
    ok(/office@example\.com, owner@example\.com/.test(await text(page, '[data-export-text]')), 'a week later it asks, naming who it goes to');
    await snap(page, 'export-ask');
    await page.click('[data-export-later]');
    ok(await page.$eval('[data-overlay="export"]', (e) => e.hidden), '"Ask again in 15 minutes" closes it');
    await exportCheck();
    ok(await page.$eval('[data-overlay="export"]', (e) => e.hidden), 'and it waits 15 minutes');
    await page.evaluate(() => { const x = JSON.parse(localStorage.getItem('kiosk-export-email')); x.snoozeUntil = Date.now() - 1000; localStorage.setItem('kiosk-export-email', JSON.stringify(x)); });
    await exportCheck();
    await page.waitForSelector('[data-overlay="export"]:not([hidden])');
    ok(true, 'then asks again');
    await page.click('[data-export-no]');
    await exportCheck();
    ok(await page.$eval('[data-overlay="export"]', (e) => e.hidden), '"Not right now" waits until next week');
    await weekAgo();
    await exportCheck();
    await page.waitForSelector('[data-overlay="export"]:not([hidden])');
    await page.click('[data-export-yes]');
    await page.waitForSelector('[data-overlay="pin"]:not([hidden])');
    ok(/Email the records/.test(await text(page, '[data-pin-title]')), '"Yes" needs the admin PIN first (a visitor could tap it)');
    const download = page.waitForEvent('download');
    await enterPin(page, PIN);
    const file = await download;
    const recordsCsv = fs.readFileSync(await file.path(), 'utf8');
    ok(/^visits-\d{4}-\d{2}-\d{2}\.csv$/.test(file.suggestedFilename()) && /Signed in,Signed out,First name/.test(recordsCsv) && /Ana/.test(recordsCsv) && /Boris/.test(recordsCsv), `the visits spreadsheet: ${file.suggestedFilename()}`);
    await page.waitForSelector('[data-export-done]:not([hidden])');
    const mailto = await page.$eval('[data-export-mailto]', (a) => a.getAttribute('href'));
    ok(mailto.startsWith('mailto:office%40example.com,owner%40example.com?subject=Visitor%20records') && /Attach%20visits-/.test(mailto), `the email opens to the recipients, to attach the file: ${mailto.slice(0, 90)}…`);
    await snap(page, 'export-done');
    await page.click('[data-export-close]');
    const after = await page.evaluate(() => JSON.parse(localStorage.getItem('kiosk-export-email')));
    ok(after.since && Date.now() - after.answered < 60000, 'next time, only the visits since now');
    await exportCheck();
    ok(await page.$eval('[data-overlay="export"]', (e) => e.hidden), 'and not again until next week');
    ok(!page.errors.length, `no page errors: ${page.errors.join(' | ')}`);
    await page.context().close();

    // ================================================================ 2. a Raspberry Pi: tablets share one log
    // The real Pi program (server/), with a local test mail server. 127.0.0.1 plays the
    // office network, and 127.0.1.1 the Pi's visitor Wi-Fi (10.42.0.1 on a real Pi).
    const { openBox } = await import('../server/box.mjs');
    const { serveLocal } = await import('../server/local.mjs');
    const { backupNow } = await import('../server/backup.mjs');
    const { fakeSmtp, readMail } = await import('./fake-smtp.mjs');
    const smtp = await fakeSmtp({ mode: 'tls', user: 'frontdesk@initech.example' });
    const VISITOR_IP = '127.0.1.1';
    const boxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsi-e2e-box-'));
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsi-e2e-backups-'));
    const pi = openBox({ dataDir: boxDir, name: 'Lobby Pi', hotspot: { address: VISITOR_IP }, mail: { tlsOptions: { rejectUnauthorized: false } } });
    const lan = await serveLocal({ box: pi, webDir: path.join(__dirname, '../web'), port: 0, host: '0.0.0.0', address: '127.0.0.1', visitorAddress: VISITOR_IP });
    pi.setLocal(lan.base);
    const piLinks = pi.links(lan.base);
    ok(piLinks.setup.startsWith(`${lan.base}web/?api=`), `the Pi's setup link, on the office network: ${piLinks.setup}`);
    const records = () => JSON.parse(fs.readFileSync(path.join(boxDir, 'records.json'), 'utf8'));
    const mails = (to) => smtp.mails.filter((m) => m.to.includes(to)).map((m) => readMail(m.data));
    const until = async (fn, ms = 10000) => { const end = Date.now() + ms; while (!(await fn())) { if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 100)); } return true; };

    // The first tablet (the Android app): records on the Pi.
    const tab = await open(browser, base);
    await waitView(tab, 'setup');
    await next(tab); await tab.waitForTimeout(600);
    await set(tab, 'input[name="s-org"]', 'Initech');
    await next(tab); await tab.waitForTimeout(600);
    await set(tab, 'input[name="s-admin"]', 'Sam Ortiz');
    await set(tab, 'input[name="s-pin"]', PIN);
    await set(tab, 'input[name="s-pin2"]', PIN);
    await next(tab); await tab.waitForTimeout(600);
    await tab.click('[data-setup-skip]'); await tab.waitForTimeout(600);
    // Numbered visitor passes, no reader on the tablet: the kiosk says which one to take.
    await tab.click('[data-badges-choice] .option[data-value="passes"]');
    ok(await tab.$eval('[data-pass-panel]', (e) => !e.hidden), 'numbered passes ask how many');
    await set(tab, 'input[name="s-passes"]', '500');
    await next(tab); await tab.waitForTimeout(600);
    ok(/from 1 to 200/.test(await text(tab, '[data-setup-error]')), 'a sensible number of passes');
    await set(tab, 'input[name="s-passes"]', '3');
    await snap(tab, 'setup-passes');
    await next(tab); await tab.waitForTimeout(600);
    ok(/On a Raspberry Pi/.test(await text(tab, '[data-storage-choice] .option[data-value="pi"]')), 'records on this tablet, or on a Raspberry Pi');
    await tab.click('[data-storage-choice] .option[data-value="pi"]');
    await snap(tab, 'pi-storage');
    await next(tab); await tab.waitForTimeout(600);
    ok(/Connect to your Raspberry Pi/.test(await text(tab, '[data-sstep="connect"] h2')), 'the connect step');
    await next(tab);
    ok(/Connect to your Raspberry Pi first/.test(await text(tab, '[data-setup-error]')), 'connecting is required');
    await set(tab, 'input[name="s-url"]', 'https://example.com/visitors');
    await tab.click('[data-connect]');
    ok(/isn't a Raspberry Pi setup link/.test(await text(tab, '[data-setup-error]')), 'another link is explained');
    await set(tab, 'input[name="s-url"]', piLinks.setup.replace(/key=[^&]+/, 'key=k-WRONGWRONGWRONGWRONGWRONGWRONG'));
    await tab.click('[data-connect]');
    await tab.waitForSelector('[data-connect-status].err');
    ok(/doesn't match this Raspberry Pi/.test(await text(tab, '[data-connect-status]')), 'a wrong key is refused');
    await set(tab, 'input[name="s-url"]', piLinks.setup);
    await tab.click('[data-connect]');
    await tab.waitForSelector('[data-connect-status].ok');
    ok(/Connected to "Lobby Pi"/.test(await text(tab, '[data-connect-status]')), 'connected with the setup link');
    await snap(tab, 'pi-connected');
    await next(tab); await tab.waitForTimeout(600);
    await tab.click('[data-screening-choice] .option[data-value="yes"]');
    await tab.click('[data-template="induction"]');
    ok(await tab.$eval('[data-alert-field]', (e) => !e.hidden), 'staff alerts by email, from the Pi');
    await set(tab, 'input[name="s-alerts"]', 'security@initech.example');
    await next(tab); await tab.waitForTimeout(600);
    ok(await tab.$eval('[data-notify-toggle]', (e) => !e.hidden && e.getAttribute('aria-checked') === 'true'), 'host emails on, from the Pi');
    await set(tab, 'input[name="s-host-name"]', 'Bill Lumbergh');
    await set(tab, 'input[name="s-host-email"]', 'bill@initech.example');
    await tab.click('[data-add-host]');
    await snap(tab, 'pi-hosts');
    await next(tab); await tab.waitForTimeout(600);
    await tab.click('[data-photos-choice] [data-value="off"]');
    await tab.click('[data-sign-choice] [data-value="new"]');
    ok(await tab.$eval('[data-summary-box]', (e) => e.hidden), 'the summary option waits for an end-of-day time');
    await tab.click('[data-eod-choice] [data-value="23:59"]');
    await tab.click('[data-summary-toggle]');
    ok(await tab.$eval('input[name="s-summary-to"]', (e) => e.value) === 'security@initech.example', 'the summary goes to the alert addresses');
    ok(/The Raspberry Pi emails the visits/.test(await text(tab, '[data-export-hint]')), 'the Pi emails the records by itself');
    await tab.click('[data-export-every] [data-value="daily"]');
    await set(tab, 'input[name="s-export-to"]', 'office@initech.example');
    await snap(tab, 'pi-touches');
    await next(tab);
    await tab.waitForFunction(() => document.querySelector('[data-setup-count]').textContent === 'Setup complete');
    const ready = await text(tab, '[data-sstep="ready"]');
    ok(/Raspberry Pi: "Lobby Pi"/.test(ready) && /Every day, to office@initech\.example/.test(ready), 'the summary says where the records are, and where they are emailed');
    await snap(tab, 'pi-ready');
    await next(tab);
    await waitView(tab, 'welcome');
    ok(await tab.$eval('[data-org-name]', (e) => e.textContent) === 'Initech', 'the settings from the Pi');
    ok(await tab.$eval('[data-leave-open]', (e) => !e.hidden), '"Leaving?" without badges');
    const piSettings = JSON.parse(fs.readFileSync(path.join(boxDir, 'settings.json'), 'utf8'));
    ok(piSettings.org.name === 'Initech' && piSettings.exportEmail.every === 'daily', 'the settings are kept on the Pi');
    ok(fs.readFileSync(path.join(boxDir, 'wifi-name'), 'utf8') === 'Initech Sign-In\n', 'the visitor Wi-Fi takes the business name');

    // Admin → Settings → Email: the account the Pi sends from.
    await holdLogo(tab);
    await tab.waitForSelector('[data-overlay="pin"]:not([hidden])');
    await enterPin(tab, PIN);
    await waitView(tab, 'admin');
    await tab.click('[data-admin-tab="settings"]');
    await tab.waitForSelector('[data-mail-card]:not([hidden])');
    await tab.waitForFunction(() => /email account/.test(document.querySelector('[data-mail-text]').textContent));
    ok(await tab.$eval('[data-mail-test]', (e) => e.disabled), 'nothing to test before an account is set');
    await set(tab, 'input[name="mail-address"]', 'frontdesk@initech.example');
    await set(tab, 'input[name="mail-password"]', 'abcd efgh ijkl mnop');
    await tab.click('[data-mail-save]');
    await tab.waitForFunction(() => /isn't one it knows/.test(document.querySelector('[data-mail-error]').textContent));
    ok(await tab.$eval('[data-mail-server]', (e) => e.open), 'an email service it doesn\'t know: the mail server is asked for');
    await set(tab, 'input[name="mail-host"]', '127.0.0.1');
    await set(tab, 'input[name="mail-port"]', String(smtp.port));
    await tab.click('[data-mail-save]');
    await tab.waitForFunction(() => /Sending from frontdesk@initech\.example/.test(document.querySelector('[data-mail-text]').textContent));
    ok(await tab.$eval('input[name="mail-password"]', (e) => e.value === '' && /Saved/.test(e.placeholder)), 'the password is kept on the Pi, never shown again');
    ok(fs.readFileSync(path.join(boxDir, 'mail-password'), 'utf8') === 'abcdefghijklmnop', 'on the Pi only');
    await tab.$eval('[data-mail-card]', (e) => e.scrollIntoView({ block: 'center' }));
    await snap(tab, 'pi-email');
    await tab.click('[data-mail-test]');
    await tab.waitForFunction(() => /Test email sent/.test(document.querySelector('[data-toast]').textContent), null, { timeout: 15000 });
    ok(mails('frontdesk@initech.example').some((m) => m.subject === 'Visitor Sign-In test email'), '"Send a test email" arrives');
    await tab.click('[data-admin-exit]');
    await waitView(tab, 'welcome');

    // A visitor signs in on the tablet; the induction question flags them.
    await tab.click('[data-screen="welcome"]');
    await waitView(tab, 'choice');
    await tab.click('[data-action="new"]');
    await waitView(tab, 'form');
    await formNext(tab);
    await set(tab, 'input[name="first"]', 'Milton');
    await set(tab, 'input[name="last"]', 'Waddams');
    await formNext(tab);
    await set(tab, 'input[name="company"]', 'Initech');
    await type(tab, 'input[name="visiting"]', 'Bi');
    await tab.click('[data-host-suggest] .chip');
    await set(tab, 'input[name="purpose"]', 'Meeting');
    await formNext(tab);
    await tab.click('[data-screen="form"] .step.active .option[data-value="No"]');
    await formNext(tab);
    ok(await step(tab) === 'rules', 'no photo step with photos off');
    await sign(tab);
    await formNext(tab);
    await waitView(tab, 'done');
    ok(await text(tab, '[data-done-pass]') === 'Please take visitor pass V1.' && await text(tab, '[data-done-badge]') === 'Pass V1', 'the visitor is told which pass to take');
    ok(/let Bill Lumbergh know/.test(await text(tab, '[data-done-host]')), 'and that their host knows');
    await snap(tab, 'pi-done');
    const milton = records().visits.find((v) => v.first === 'Milton');
    ok(milton && /Needs induction/.test(milton.screening) && milton.badge === 'V1' && milton.signature, 'the visit, the flag and the signature are on the Pi');
    ok(await until(() => mails('security@initech.example').some((m) => m.subject === 'Visitor flagged: Milton Waddams')), 'staff get an alert email from the Pi');
    ok(await until(() => mails('bill@initech.example').some((m) => m.subject === 'Your visitor has arrived: Milton Waddams from Initech')), 'the host is emailed');
    await tab.click('[data-screen="done"] [data-go="welcome"]');
    await waitView(tab, 'welcome');

    // Connect another tablet or an office computer: the link and QR code from Admin → Settings.
    await holdLogo(tab);
    await tab.waitForSelector('[data-overlay="pin"]:not([hidden])');
    await enterPin(tab, PIN);
    await waitView(tab, 'admin');
    await tab.click('[data-admin-tab="settings"]');
    await tab.waitForSelector('[data-connect-another]');
    ok(/kept on your Raspberry Pi \("Lobby Pi"\)/.test(await text(tab, '[data-storage-info]')), 'Settings says the records are on the Pi');
    await tab.click('[data-connect-another]');
    await tab.click('[data-connect-another]');
    await tab.waitForSelector('[data-connect-qr]:not([hidden]) svg.qr');
    const another = await text(tab, '[data-connect-link] code');
    ok(another === piLinks.setup, `the link points to the Pi on the office network: ${another}`);
    await tab.click('[data-admin-exit]');
    await waitView(tab, 'welcome');

    // A second tablet joins from setup, with that link, and uses the same settings and log.
    const second = await open(browser, base);
    await waitView(second, 'setup');
    await next(second); await second.waitForTimeout(600);
    ok(/with a Raspberry Pi/.test(await text(second, '.setup-import:has([data-setup-join])')), 'a tablet can join a Pi from the first step');
    await second.click('[data-setup-join]');
    await second.waitForTimeout(700);
    await set(second, 'input[name="s-url"]', another);
    await second.click('[data-connect]');
    await second.waitForSelector('[data-connect-status].ok');
    ok(/already set up/.test(await text(second, '[data-connect-status]')), 'it is already set up');
    await snap(second, 'pi-join');
    await next(second);
    await waitView(second, 'welcome');
    ok(await second.$eval('[data-org-name]', (e) => e.textContent) === 'Initech', 'the second tablet uses the same settings');
    await second.click('[data-leave-open]');
    await waitView(second, 'leave');
    await set(second, 'input[name="lfirst"]', 'Milton');
    await set(second, 'input[name="llast"]', 'Waddams');
    await second.click('[data-leave-go]');
    await second.waitForSelector('[data-leave-match]');
    await second.click('[data-leave-match]');
    await second.waitForSelector('[data-overlay="signout"]:not([hidden])');
    ok(/Goodbye, Milton/.test(await text(second, '[data-signout-title]')) && /give visitor pass V1 back/.test(await text(second, '[data-signout-text]')), 'signed out on the other tablet, and asked for the pass back');
    ok(await until(() => records().visits.find((v) => v.first === 'Milton').signedOut), 'one log: the sign-out is on the Pi');

    // An office computer opens the same link: the admin screen, typed on its own keyboard.
    const office = await open(browser, another);
    await waitView(office, 'welcome');
    ok(await office.$eval('[data-org-name]', (e) => e.textContent) === 'Initech', 'the office computer shows the same kiosk');
    await holdLogo(office);
    await office.waitForSelector('[data-overlay="pin"]:not([hidden])');
    await enterPin(office, PIN);
    await waitView(office, 'admin');
    await office.click('[data-admin-tab="history"]');
    await office.waitForSelector('[data-history-list] .admin-row');
    ok(/Milton/.test(await text(office, '[data-history-list]')), 'the history from the Pi');
    await office.click('[data-admin-tab="settings"]');
    await office.waitForSelector('[data-mail-card]:not([hidden])');
    await office.waitForFunction(() => document.querySelector('input[name="mail-address"]').value.includes('@'));
    await office.click('input[name="mail-address"]');
    await office.keyboard.press('End');
    await office.keyboard.type('x');
    ok(await office.$eval('input[name="mail-address"]', (e) => !e.readOnly && e.value === 'frontdesk@initech.examplex'), "a computer's own keyboard types in the admin screen");
    ok(await office.$eval('[data-keyboard]', (e) => e.hidden || getComputedStyle(e).display === 'none'), 'without the on-screen keyboard');
    ok(!office.errors.length, `no page errors on the office computer: ${office.errors.join(' | ')}`);
    await office.context().close();

    // Phone sign-in on the Pi's own visitor Wi-Fi.
    await holdLogo(tab);
    await tab.waitForSelector('[data-overlay="pin"]:not([hidden])');
    await enterPin(tab, PIN);
    await waitView(tab, 'admin');
    await tab.click('[data-admin-tab="settings"]');
    await tab.waitForSelector('[data-phone-card]:not([hidden]) [data-phone-on]');
    ok(/sign in on their own phone/.test(await text(tab, '[data-phone-text]')), 'the admin can put up a QR code by the door');
    await tab.click('[data-phone-on]');
    await tab.waitForSelector('[data-phone-qr]:not([hidden]) svg.qr');
    const phoneUrl = await text(tab, '[data-phone-qr] code');
    ok(phoneUrl.startsWith(`http://${VISITOR_IP}/web/?visit=ph`) && phoneUrl.includes(encodeURIComponent(`http://${VISITOR_IP}/box/`)), `the QR code points phones to the Pi on its visitor Wi-Fi: ${phoneUrl}`);
    ok(/the Raspberry Pi's own Wi-Fi, "Initech Sign-In"/.test(await text(tab, '[data-phone-text]')), "the admin is told visitors join the Pi's Wi-Fi");
    ok(await tab.$('input[name="wifi-password"]') === null && /open network/.test(await text(tab, '.phone-wifi')), 'an open network: no password');
    await set(tab, 'input[name="wifi-name"]', 'Initech Visitors');
    await tab.click('[data-wifi-save]');
    await tab.waitForFunction(() => /The visitor Wi-Fi is now "Initech Visitors"/.test(document.querySelector('[data-toast]').textContent));
    ok(fs.readFileSync(path.join(boxDir, 'wifi-name'), 'utf8') === 'Initech Visitors\n', 'renamed on the Pi (install-pi.sh applies it)');
    await tab.waitForTimeout(4500); // the toast fades before the poster's picture
    await tab.click('[data-phone-poster]');
    await tab.waitForSelector('[data-overlay="poster"]:not([hidden]) [data-poster-wifi]:not([hidden]) svg.qr');
    ok(await text(tab, '[data-poster-wifi-text]') === '1. Join the Wi-Fi "Initech Visitors"', 'the poster: join the visitor Wi-Fi first');
    await snap(tab, 'pi-poster');
    await tab.click('[data-poster-close]');
    await tab.click('[data-admin-exit]');
    await waitView(tab, 'welcome');

    // A phone joins the visitor Wi-Fi: the sign-in page opens by itself (the captive portal).
    const phoneCtx = await browser.newContext({ ...devices['iPhone 13'] });
    // On a real Pi, port 80 on the visitor Wi-Fi goes to the program; here it's on a test port.
    await phoneCtx.route(new RegExp(`^http://${VISITOR_IP.replace(/\./g, "\\.")}/`), async (route) => {
      const u = new URL(route.request().url());
      u.port = String(lan.port);
      const res = await route.fetch({ url: u.href, maxRedirects: 0 });
      await route.fulfill({ response: res });
    });
    const phone = await phoneCtx.newPage();
    phone.errors = [];
    phone.on('pageerror', (e) => phone.errors.push(e.message));
    // The phone checks for internet (Android: generate_204), gets the sign-in page instead, and opens it.
    const captive = await new Promise((resolve, reject) => {
      http.get({ host: VISITOR_IP, port: lan.port, path: '/generate_204', headers: { Host: 'connectivitycheck.gstatic.com' } }, (res) => { res.resume(); resolve(res); }).on('error', reject);
    });
    ok(captive.statusCode === 302 && captive.headers.location === phoneUrl, `the visitor Wi-Fi answers a phone's internet check with the sign-in page: ${captive.headers.location}`);
    await phone.goto(captive.headers.location);
    await waitView(phone, 'welcome');
    ok(await phone.$eval('[data-org-name]', (e) => e.textContent) === 'Initech', 'the phone shows the company');
    await snap(phone, 'phone-welcome');
    await phone.tap('[data-screen="welcome"] .welcome-title');
    await waitView(phone, 'form');
    await formNext(phone);
    await phone.tap('input[name="first"]');
    ok(await phone.$eval('input[name="first"]', (e) => !e.readOnly), "the phone's own keyboard is used");
    await phone.fill('input[name="first"]', 'Peter');
    await phone.fill('input[name="last"]', 'Gibbons');
    await formNext(phone);
    for (const [name, value] of [['company', 'Initech'], ['visiting', 'Bill Lumbergh'], ['purpose', 'TPS reports']]) {
      await phone.tap(`input[name="${name}"]`);
      await phone.fill(`input[name="${name}"]`, value);
    }
    ok(!(await phone.$$('[data-host-suggest] .chip')).length, "staff names aren't suggested on a visitor's phone");
    await formNext(phone);
    await phone.tap('[data-screen="form"] .step.active .option[data-value="Yes"]');
    await formNext(phone);
    ok(await step(phone) === 'rules', 'the rules, to sign');
    await sign(phone);
    await formNext(phone);
    await waitView(phone, 'done');
    ok(/You're all set, Peter/.test(await text(phone, '[data-done-title]')) && /let Bill Lumbergh know/.test(await text(phone, '[data-done-host]')), 'signed in on the phone, and the host is told');
    const peterPass = /Please take visitor pass (V\d)\./.exec(await text(phone, '[data-done-pass]'))?.[1];
    ok(peterPass, 'the phone says which pass to take');
    await snap(phone, 'phone-done');
    ok(await until(() => mails('bill@initech.example').some((m) => /Peter Gibbons/.test(m.subject))), 'the host is emailed');
    ok(records().visits.some((v) => v.first === 'Peter' && v.method === 'phone' && !v.signedOut), 'the phone visit is on the Pi');
    ok(!phone.errors.length, `no page errors on the phone: ${phone.errors.join(' | ')}`);
    await phoneCtx.close();

    // Tap-to-sign-out: Peter's pass gets an NFC tag in Admin → Badges, tapped on the Pi's reader.
    await holdLogo(tab);
    await tab.waitForSelector('[data-overlay="pin"]:not([hidden])');
    await enterPin(tab, PIN);
    await waitView(tab, 'admin');
    await tab.click('[data-admin-tab="badges"]');
    await tab.waitForSelector(`[data-badge-list] [data-link="${peterPass}"]`);
    await tab.click(`[data-badge-list] [data-link="${peterPass}"]`);
    ok(/Raspberry Pi's/.test(await text(tab, '[data-admin-banner]')), "the Pi's reader can link it too");
    await tab.waitForTimeout(1500);
    eq((await pi.tap('04:AA:BB:CC:DD')).result, 'linking', 'while linking, a tap on the Pi signs nobody out');
    await tab.waitForFunction((b) => new RegExp(`Linked the tag to badge ${b}`).test(document.querySelector('[data-admin-banner]').textContent), peterPass, { timeout: 8000 });
    ok(true, 'the tag tapped on the Pi is linked to the pass');
    await tab.waitForTimeout(1500); // the admin screen tells the Pi it's done linking
    await tab.click('[data-admin-exit]');
    await waitView(tab, 'welcome');
    const tapped = await pi.tap('04AABBCCDD');
    ok(tapped.result === 'signed_out' && tapped.first === 'Peter' && tapped.badge === peterPass, `tapping the pass on the Pi signs Peter out: ${JSON.stringify(tapped)}`);
    ok(records().visits.find((v) => v.first === 'Peter').signedOutBy === 'Pass tapped on the Raspberry Pi', 'the record says how');

    // Admin → Settings → Backups: a shared folder, and "Back up now".
    await holdLogo(tab);
    await tab.waitForSelector('[data-overlay="pin"]:not([hidden])');
    await enterPin(tab, PIN);
    await waitView(tab, 'admin');
    await tab.click('[data-admin-tab="settings"]');
    await tab.waitForSelector('[data-backup-card]:not([hidden])');
    await tab.waitForFunction(() => /every night/.test(document.querySelector('[data-backup-text]').textContent));
    await tab.click('[data-backup-share]');
    ok(await tab.$eval('[data-backup-share-fields]', (e) => !e.hidden), 'the shared folder asks where');
    await set(tab, 'input[name="backup-path"]', 'C:\\Backups');
    await tab.click('[data-backup-save]');
    await tab.waitForFunction(() => /\/\/192\.168\.1\.30\/Backups/.test(document.querySelector('[data-backup-error]').textContent));
    ok(true, 'a folder on this computer is explained');
    await set(tab, 'input[name="backup-path"]', '//192.168.1.30/Backups');
    await set(tab, 'input[name="backup-user"]', 'office');
    await set(tab, 'input[name="backup-password"]', 'share-pass');
    await tab.click('[data-backup-now]');
    ok(await until(() => fs.existsSync(path.join(boxDir, 'backup-now'))), '"Back up now" asks the Pi');
    const saved = JSON.parse(fs.readFileSync(path.join(boxDir, 'backup.json'), 'utf8'));
    ok(saved.share.on && saved.share.path === '//192.168.1.30/Backups' && !JSON.stringify(saved).includes('share-pass'), 'the choice is saved on the Pi, the password kept apart');
    // The Pi's backup helper (root, install-pi.sh) does it; here, into a folder.
    backupNow(boxDir, { to: backupDir });
    await tab.waitForFunction(() => /Backed up/.test(document.querySelector('[data-toast]').textContent), null, { timeout: 15000 });
    ok(/Last backup/.test(await text(tab, '[data-backup-text]')), 'the last backup shows in Settings');
    const tarList = execFileSync('tar', ['-tzf', path.join(backupDir, fs.readdirSync(backupDir).find((f) => f.endsWith('.tar.gz')))], { encoding: 'utf8' });
    ok(/\.\/records\.json/.test(tarList) && !/mail-password|backup-share-password/.test(tarList), 'the whole records folder, without the passwords');
    await tab.$eval('[data-backup-card]', (e) => e.scrollIntoView({ block: 'center' }));
    await snap(tab, 'pi-backups');
    const piDiag = await text(tab, '[data-diagnostics]');
    ok(/Raspberry Pi: "Lobby Pi"/.test(piDiag) && /up to date/.test(piDiag), `diagnostics name the Pi: ${piDiag.slice(0, 160)}`);
    await tab.click('[data-admin-exit]');
    await waitView(tab, 'welcome');
    ok(!tab.errors.length && !second.errors.length, `no page errors: ${[...tab.errors, ...second.errors].join(' | ')}`);
    await second.context().close();
    await tab.context().close();
    lan.server.close();
    await smtp.close();
    fs.rmSync(boxDir, { recursive: true, force: true });
    fs.rmSync(backupDir, { recursive: true, force: true });

    // ================================================================ licensing switched on: a kiosk sold per tablet
    const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsi-e2e-key-'));
    const tool = (script, args) => execFileSync(process.execPath, [path.join(__dirname, '../tools/license', script), ...args], { cwd: keyDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const publicKey = JSON.parse(/publicKey: (\{.*\}),/.exec(tool('keygen.mjs', []))[1]);
    const paid = await open(browser, `${base}?demo`);
    await waitView(paid, 'welcome');
    const tabletCode = await paid.evaluate(async () => (await import('./js/plans.js')).tabletCode());
    ok(/^[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(tabletCode), `this tablet's code: ${tabletCode}`);
    const elsewhere = tool('issue.mjs', ['--customer', 'Northwind Labs', '--tablet', 'ZZZZ-ZZZZ']).trim();
    const licenseKey = tool('issue.mjs', ['--customer', 'Northwind Labs', '--tablet', tabletCode, '--paid', 'check', '--amount', '499', '--ref', '1001']).trim();
    const recheck = () => paid.evaluate(() => document.dispatchEvent(new Event('kiosk-license-changed')));

    // Someone is inside with badge V1 when the trial runs out.
    await paid.evaluate(async () => {
      const { call } = await import('./js/api.js');
      const photo = 'data:image/jpeg;base64,' + btoa('photo');
      const reg = await call('register', { first: 'Pia', last: 'Hart', company: 'Globex', visiting: 'Pat Kim', purpose: 'Meeting', agreed: true, photo });
      await call('assignBadge', { visitorId: reg.visitor.id, tag: 'DEMO0001' });
    });
    await paid.evaluate(async (pub) => {
      const plans = await import('./js/plans.js');
      const { settings, useSettings } = await import('./js/settings.js');
      Object.assign(plans.PAYWALL, {
        enabled: true, publicKey: pub, buyUrl: 'https://buy.example.com/visitor-sign-in',
        seller: 'Shock Tech', supportEmail: 'sales@shocktech.example', price: '$499 per kiosk, then $149 a year',
      });
      useSettings({ ...settings(), trialStarted: new Date(Date.now() - 45 * 86400000).toISOString() });
    }, publicKey);
    await recheck();
    await paid.waitForSelector('[data-paused]:not([hidden])');
    ok(/Sign-ins are paused/.test(await text(paid, '[data-paused]')) && /Please see the front desk/.test(await text(paid, '[data-paused]')), 'after the trial, visitors are asked to see the front desk');
    const staffLine = await text(paid, '[data-paused-staff]');
    ok(staffLine.includes(`Tablet ${tabletCode}`) && /Shock Tech/.test(staffLine) && /sales@shocktech\.example/.test(staffLine), `staff see the tablet code and who to call: ${staffLine}`);
    ok(await paid.$eval('.tap-cta', (e) => getComputedStyle(e).display === 'none'), 'no "tap to get started"');
    await snap(paid, 'paused');
    await paid.click('[data-screen="welcome"] .welcome-title');
    await paid.waitForTimeout(700);
    ok(await view(paid) === 'welcome', 'a tap does not start a sign-in');
    await paid.click('[data-demo-tap="0"]');
    await paid.waitForSelector('[data-overlay="signout"]:not([hidden])');
    ok(/Goodbye, Pia/.test(await text(paid, '[data-signout-title]')), 'signing out with a badge still works while paused');
    await paid.waitForSelector('[data-overlay="signout"][hidden]', { state: 'attached', timeout: 15000 });

    // The admin screen still opens: the license screen, with the tablet code.
    await holdLogo(paid);
    await paid.waitForSelector('[data-overlay="pin"]:not([hidden])');
    await enterPin(paid, '123456');
    await waitView(paid, 'admin');
    await paid.waitForFunction(() => /trial has ended: new sign-ins are paused/.test(document.querySelector('[data-toast]').textContent), null, { timeout: 5000 });
    ok(true, 'the admin is told why');
    await paid.click('[data-admin-tab="history"]');
    await paid.waitForSelector('[data-history-list] .admin-row');
    ok(/Pia/.test(await text(paid, '[data-history-list]')), 'records are all still there');
    await paid.click('[data-admin-tab="settings"]');
    await paid.waitForSelector('[data-plan-card]:not([hidden])');
    ok((await text(paid, '[data-plan-text]')).includes(tabletCode), 'the License card shows the tablet code');
    await paid.click('[data-plan-open]');
    await paid.waitForSelector('[data-overlay="upgrade"]:not([hidden])');
    ok(await text(paid, '[data-tablet-code]') === tabletCode && /Shock Tech/.test(await text(paid, '[data-upgrade-seller]')), 'the license screen shows the tablet code and the seller');
    ok(/\$499 per kiosk, then \$149 a year/.test(await text(paid, '[data-upgrade-text]')), 'and the price');
    ok(await paid.$('[data-upgrade-qr] svg.qr') && /buy\.example\.com/.test(await text(paid, '[data-upgrade-url]')) && /check/.test(await text(paid, '[data-upgrade-buy]')), 'a buy link, a QR code, and checks welcome');
    await snap(paid, 'license');
    await set(paid, 'input[name="license"]', elsewhere);
    await paid.click('[data-upgrade-apply]');
    await paid.waitForFunction(() => /is for tablet ZZZZ-ZZZZ/.test(document.querySelector('[data-upgrade-error]').textContent));
    ok(true, "another tablet's key is refused");
    await set(paid, 'input[name="license"]', licenseKey.slice(0, -3) + 'AAA');
    await paid.click('[data-upgrade-apply]');
    await paid.waitForFunction(() => /isn't valid/.test(document.querySelector('[data-upgrade-error]').textContent));
    ok(true, 'a damaged key is refused');
    await set(paid, 'input[name="license"]', licenseKey);
    await paid.click('[data-upgrade-apply]');
    await paid.waitForSelector('[data-overlay="upgrade"][hidden]', { state: 'attached' });
    ok(/License added: Northwind Labs, paid until \d{4}-/.test(await text(paid, '[data-toast]')), 'the key is added');
    await paid.waitForFunction(() => /Licensed to Northwind Labs, paid until/.test(document.querySelector('[data-plan-text]').textContent));
    ok(true, 'the License card shows it');
    // The license agreement: not accepted on this kiosk yet, so the admin reads and accepts it.
    ok(/hasn't been accepted on this kiosk yet/.test(await text(paid, '[data-plan-text]')), 'the License card says the agreement is not accepted yet');
    await paid.click('[data-agreement-open]');
    await paid.waitForSelector('[data-overlay="agreement"]:not([hidden])');
    const agText = await text(paid, '[data-ag-text]');
    ok(/Shock Tech/.test(agText) && /Northwind Labs/.test(agText) && /14-day grace/.test(agText) && /sales@shocktech\.example/.test(agText), "the agreement names the seller and the business, with the kiosk's real grace period");
    ok(!/\{\w+\}/.test(agText), 'no blanks left in braces');
    ok(/state where Shock Tech is based/.test(agText), 'with no governing law set, it says where the seller is based');
    await snap(paid, 'agreement-admin');
    await paid.click('[data-ag-agree]');
    ok(/Type your name/.test(await text(paid, '[data-ag-error]')), 'accepting needs a name');
    await set(paid, 'input[name="ag-name"]', 'Jordan Lee');
    await paid.click('[data-ag-agree]');
    await paid.waitForSelector('[data-overlay="agreement"][hidden]', { state: 'attached' });
    await paid.waitForFunction(() => /accepted by Jordan Lee/.test(document.querySelector('[data-plan-text]').textContent));
    ok(true, 'the License card shows who accepted it');
    ok(await paid.evaluate(async () => (await import('./js/settings.js')).settings().agreement.by) === 'Jordan Lee', 'and it is kept with the settings');
    await paid.click('[data-agreement-open]');
    await paid.waitForSelector('[data-overlay="agreement"]:not([hidden])');
    ok(await paid.$eval('[data-ag-agree]', (e) => e.hidden) && /accepted by Jordan Lee/.test(await text(paid, '[data-ag-status]')), 'opened again, it is just to read');
    await paid.click('[data-ag-close]');
    await paid.waitForSelector('[data-overlay="agreement"][hidden]', { state: 'attached' });
    await paid.click('[data-admin-exit]');
    await waitView(paid, 'welcome');
    ok(await paid.$eval('[data-paused]', (e) => e.hidden), 'the kiosk is back on');
    await paid.click('[data-screen="welcome"] .welcome-title');
    await waitView(paid, 'choice');
    ok(true, 'visitors can sign in again');
    await paid.click('[data-screen="choice"] [data-go="welcome"]');
    await waitView(paid, 'welcome');

    fs.rmSync(keyDir, { recursive: true, force: true });
    ok(!paid.errors.length, `no page errors: ${paid.errors.join(' | ')}`);
    await paid.context().close();

    // ================================================================ 3. the Shock Tech preset
    const preset = await open(browser, base);
    await waitView(preset, 'setup');
    await next(preset); await preset.waitForTimeout(600);
    await preset.setInputFiles('[data-setup-import]', path.join(__dirname, '../docs/presets/shock-tech.json'));
    await preset.waitForFunction(() => document.querySelector('input[name="s-org"]').value === 'Shock Tech');
    ok(await preset.$eval('[data-preview-logo]', (e) => e.src.startsWith('data:image/png')), 'preset logo loaded');
    await snap(preset, 'preset');
    // With licensing on, setup asks the business to accept the license agreement after its name.
    await preset.evaluate(async () => {
      const plans = await import('./js/plans.js');
      Object.assign(plans.PAYWALL, { enabled: true, seller: 'Shock Tech', supportEmail: 'sales@shocktech.example', law: 'Michigan' });
      document.dispatchEvent(new Event('kiosk-license-changed'));
    });
    await preset.waitForTimeout(400);
    await next(preset); await preset.waitForTimeout(600);
    await preset.waitForSelector('[data-sstep="agreement"].active');
    const setupAg = await text(preset, '[data-agreement-text]');
    ok(/Shock Tech/.test(setupAg) && /laws of Michigan/.test(setupAg), 'setup shows the agreement with the seller and the governing law');
    ok(/Shock Tech/.test(await text(preset, '[data-sstep="agreement"] .hint')), 'for the business being set up');
    await next(preset); await preset.waitForTimeout(300);
    ok(/Type your name/.test(await text(preset, '[data-setup-error]')), 'it needs a name');
    await set(preset, 'input[name="s-agree-name"]', 'Jordan Lee');
    await next(preset); await preset.waitForTimeout(300);
    ok(/Tick "I agree"/.test(await text(preset, '[data-setup-error]')), 'and "I agree"');
    await preset.click('[data-agree-toggle]');
    await snap(preset, 'setup-agreement');
    await next(preset); await preset.waitForTimeout(600);
    await preset.waitForSelector('[data-sstep="admin"].active');
    ok(true, 'then on to the admin login');
    ok(!preset.errors.length, `no page errors: ${preset.errors.join(' | ')}`);
    console.log(`kiosk e2e passed (${checks} checks)`);
  } finally {
    await browser.close();
    srv.close();
  }
})().catch((err) => { console.error(err); process.exit(1); });
