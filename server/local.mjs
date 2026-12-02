// The Raspberry Pi's web server, on two separate networks:
//
// The office network (Ethernet), http://<the Pi>:8080/
//   /            → /web/
//   /web/…       the kiosk's files: the admin screen on any office computer
//   /box/<id>    requests from tablets and the admin screen (box.mjs)
//
// The visitor Wi-Fi (the Pi's own, install-pi.sh), http://10.42.0.1/
//   Phones that join it are sent to the sign-in page, like hotel Wi-Fi: every
//   address and every page answers with a redirect to the phone sign-in link,
//   so the phone opens it by itself (a captive portal). Only the kiosk's files
//   and phone sign-in requests are answered: never a tablet's or the admin
//   screen's requests, even with the right key. The firewall (install-pi.sh)
//   also keeps the visitor Wi-Fi off the office network and the internet.
//
// The pages aren't https (there's no certificate for a local address), so
// phones can't use their camera: the box tells them to skip the photo.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.bin': 'application/octet-stream',
};
const MAX_REQUEST = 6 * 1024 * 1024;
const PRIVATE = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** The Pi's address on the office network (192.168.x.x…), never the visitor Wi-Fi's; or 'localhost'. */
export function lanAddress({ exclude = [] } = {}) {
  const all = Object.values(networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal && !exclude.includes(n.address));
  const priv = all.find((n) => PRIVATE.test(n.address));
  return (priv || all[0] || { address: 'localhost' }).address;
}

const plain = (a) => String(a || '').replace(/^::ffff:/, '');
const sameNet24 = (a, b) => !!a && !!b && a.split('.').slice(0, 3).join('.') === b.split('.').slice(0, 3).join('.');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const offPage = (name) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(name)}</title>
<body style="font:18px/1.5 system-ui,sans-serif;max-width:520px;margin:48px auto;padding:0 20px;text-align:center">
<h1 style="font-size:24px">${esc(name)}</h1><p>Phone sign-in is switched off right now. Please sign in at the front desk.</p>
<p lang="es">El registro por teléfono está desactivado. Por favor, regístrese en la recepción.</p></body>`;

/**
 * Serves the kiosk and the box.
 *   box             from openBox (box.mjs)
 *   webDir          the kiosk's files (../web next to server/)
 *   port            8080 unless given
 *   address         the office network address for links (lanAddress())
 *   visitorAddress  the Pi's address on its own visitor Wi-Fi ('10.42.0.1'), or '' without one
 * Resolves { server, port, base } once listening; base is http://<address>:<port>/.
 */
export function serveLocal({ box, webDir, port = 8080, host = '0.0.0.0', address = lanAddress(), visitorAddress = '' }) {
  const root = normalize(webDir) + sep;
  const boxPath = `/box/${box.config.boxId}`;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    const send = (status, body, type = 'text/plain; charset=utf-8', extra = {}) => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*', ...extra });
      res.end(body);
    };
    const json = (status, obj) => send(status, JSON.stringify(obj), 'application/json');
    // A phone on the visitor Wi-Fi: it reached the Pi at its Wi-Fi address, or comes from that network.
    const visitor = !!visitorAddress && (plain(req.socket.localAddress) === visitorAddress || sameNet24(plain(req.socket.remoteAddress), visitorAddress));
    const hostName = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();

    if (url.pathname === boxPath) {
      if (req.method === 'OPTIONS') {
        return send(204, '', 'text/plain', { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Private-Network': 'true' });
      }
      if (req.method !== 'POST') return json(405, { ok: false, error: 'post' });
      let body = '';
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_REQUEST) return json(413, { ok: false, error: 'too_large' });
        body += chunk;
      }
      let parsed;
      try { parsed = JSON.parse(body); } catch { return json(400, { ok: false, error: 'bad_request' }); }
      // The visitor Wi-Fi only ever signs visitors in and out: no tablet or admin requests, whatever the key.
      if (visitor && (typeof parsed?.phone !== 'string' || typeof parsed?.key === 'string')) return json(403, { ok: false, error: 'not_here' });
      return json(200, await box.handle(parsed, { secure: false }));
    }

    if (visitor) {
      // The captive portal: anything that isn't the Pi's own page goes to the phone sign-in link.
      const ownPage = hostName === visitorAddress && url.pathname.startsWith('/web/') && req.method === 'GET';
      if (!ownPage) {
        const link = box.phoneLink();
        if (!link) return send(200, offPage(`${box.config.name}`), 'text/html; charset=utf-8');
        return send(302, '', 'text/plain', { Location: link });
      }
    } else {
      if (url.pathname.startsWith('/box/')) return json(404, { ok: false, error: 'box_unknown' });
      if (url.pathname === '/' || url.pathname === '/web') return send(302, '', 'text/plain', { Location: `/web/${url.search}` });
      if (!url.pathname.startsWith('/web/') || req.method !== 'GET') return send(404, 'Not found.\n');
    }
    let file;
    try { file = normalize(join(webDir, decodeURIComponent(url.pathname.slice('/web/'.length)))); } catch { return send(400, 'Bad address.\n'); }
    if (!(file + sep).startsWith(root) && file !== normalize(webDir)) return send(404, 'Not found.\n');
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!file.startsWith(root) || !existsSync(file)) return send(404, 'Not found.\n');
    return send(200, readFileSync(file), TYPES[extname(file).toLowerCase()] || 'application/octet-stream');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const actual = server.address().port;
      resolve({ server, port: actual, base: `http://${address}:${actual}/` });
    });
  });
}
