// Checks on the kiosk's own files that don't need a browser.
//   node tests/web.test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks++; };

// One version everywhere.
const version = JSON.parse(read('package.json')).version;
ok(new RegExp(`APP_VERSION = '${version}'`).test(read('web/config.js')), `web/config.js APP_VERSION should be ${version}`);
ok(/^## \[?\d+\.\d+\.\d+/m.test(read('CHANGELOG.md')) && read('CHANGELOG.md').includes(version), `CHANGELOG.md mentions ${version}`);

// Every module the kiosk imports exists (a missing one stops the whole kiosk from starting).
for (const f of fs.readdirSync(path.join(root, 'web/js')).filter((x) => x.endsWith('.js'))) {
  for (const [, dep] of read(`web/js/${f}`).matchAll(/^import [^'"]*['"](\.{1,2}\/[^'"]+)['"]/gm)) {
    ok(fs.existsSync(path.join(root, 'web/js', dep)), `web/js/${f} imports ${dep}, which exists`);
  }
}

// Translations keep their {placeholders}, and none are empty.
const i18n = read('web/js/i18n.js');
const body = i18n.slice(i18n.indexOf('const ES = {'), i18n.indexOf('\n};', i18n.indexOf('const ES = {')));
const pairs = [...body.matchAll(/^\s*(['"])((?:\\.|(?!\1).)*)\1:\s*\n?\s*(['"])((?:\\.|(?!\3).)*)\3,/gm)];
ok(pairs.length > 150, `the Spanish dictionary was read (${pairs.length} entries)`);
for (const [, , en, , es] of pairs) {
  const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
  ok(es.trim().length > 0, `"${en}" has a translation`);
  ok(vars(en) === vars(es), `"${en}" keeps its placeholders in Spanish`);
}

// Every script parses (a typo in one stops the whole kiosk from starting).
{
  const { execFileSync } = require('child_process');
  const scripts = [...fs.readdirSync(path.join(root, 'web/js')).filter((f) => f.endsWith('.js')).map((f) => `web/js/${f}`), 'web/config.js',
    ...fs.readdirSync(path.join(root, 'server')).filter((f) => f.endsWith('.mjs')).map((f) => `server/${f}`)];
  for (const f of scripts) {
    let error = '';
    try { execFileSync(process.execPath, ['--input-type=module', '--check'], { input: fs.readFileSync(path.join(root, f)), stdio: ['pipe', 'ignore', 'pipe'] }); } catch (err) { error = String(err.stderr).split('\n').slice(0, 4).join(' '); }
    ok(!error, `${f} parses${error ? `: ${error}` : ''}`);
  }
}

// Every blank in the license agreement ({seller}, {graceDays}…) is one the kiosk fills in.
const agreementSrc = read('web/js/agreement.js');
const filled = new Set([...agreementSrc.slice(agreementSrc.indexOf('const values = {'), agreementSrc.indexOf('};', agreementSrc.indexOf('const values = {'))).matchAll(/^\s*(\w+)[,:]/gm)].map((m) => m[1]));
const blanks = [...new Set([...read('docs/legal/license-agreement.md').matchAll(/\{(\w+)\}/g)].map((m) => m[1]))];
ok(blanks.length >= 5 && blanks.every((b) => filled.has(b)), `the license agreement's blanks are all filled in by web/js/agreement.js (${blanks.join(', ')})`);
ok(/^Version: \d{4}-\d{2}-\d{2}$/m.test(read('docs/legal/license-agreement.md')), 'the license agreement has a dated Version line');

const backendVersion = (src) => Number((src.match(/BACKEND_VERSION = (\d+)/) || [])[1]);
ok(backendVersion(read('web/js/api.js')) === backendVersion(read('server/box.mjs')),
  'the kiosk expects the Raspberry Pi version the repo ships (BACKEND_VERSION in api.js and server/box.mjs)');

// Everything is local: no website, Google or Cloudflare left anywhere (the changelog keeps the history).
{
  const { execFileSync } = require('child_process');
  const tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n')
    .filter((f) => f && fs.existsSync(path.join(root, f)) && /\.(js|mjs|json|jsonc|html|css|md|yml|sh|py|txt|xml|gradle|java)$/.test(f))
    .filter((f) => !['CHANGELOG.md', 'tests/web.test.js', 'package-lock.json'].includes(f) && !f.startsWith('web/vendor/') && !f.startsWith('docs/reference/'));
  const banned = /cloudflare|wrangler|workers\.dev|apps script|apps-script|google sheets?|google drive|script\.google|SITE_URL|UPDATES_FROM|relay\.mjs|license-status|statusUrl|backend-code/i;
  for (const f of tracked) {
    const hit = read(f).split('\n').find((l) => banned.test(l));
    ok(!hit, `${f} has no website, Google or Cloudflare leftovers${hit ? `: ${hit.trim().slice(0, 120)}` : ''}`);
  }
  for (const gone of ['site', 'cloud', 'apps-script', 'downloads', 'media', 'index.html', 'sw.js', 'web/sw.js', 'server/relay.mjs', 'scripts/build-site.mjs', 'scripts/sync-backend.mjs', 'tools/license/publish.mjs', 'tools/license/switch.mjs']) {
    ok(!fs.existsSync(path.join(root, gone)), `${gone} is gone`);
  }
}

console.log(`web tests passed (${checks} checks)`);
