// Sending email from the Raspberry Pi (server/README.md): host emails, staff
// alerts, the daily summary, the visits spreadsheet on the schedule chosen in
// setup, and the test email. It sends from the business's own email account,
// entered once in Admin → Settings → Email (the address and an app password,
// kept only on the Pi), over SMTP. No other software or service is involved.
import { connect as netConnect, isIP } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';

/** The outgoing mail servers of the common email services, found from the address. */
const PROVIDERS = [
  { match: /@(gmail|googlemail)\.com$/i, host: 'smtp.gmail.com', port: 465, secure: 'tls' },
  { match: /@(outlook|hotmail|live|msn)\.[a-z.]+$/i, host: 'smtp-mail.outlook.com', port: 587, secure: 'starttls' },
  { match: /@(yahoo|ymail)\.[a-z.]+$/i, host: 'smtp.mail.yahoo.com', port: 465, secure: 'tls' },
  { match: /@(icloud|me|mac)\.com$/i, host: 'smtp.mail.me.com', port: 587, secure: 'starttls' },
  { match: /@(aol)\.com$/i, host: 'smtp.aol.com', port: 465, secure: 'tls' },
];
export const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

/** { host, port, secure } for an address's email service, or null (then the server is entered by hand). */
export function guessServer(address) {
  const p = PROVIDERS.find((x) => x.match.test(String(address || '')));
  return p ? { host: p.host, port: p.port, secure: p.secure } : null;
}

const oneLine = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const b64lines = (buf) => Buffer.from(buf).toString('base64').replace(/.{1,76}/g, '$&\r\n');
const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);

/** "Acme Sign-In" <frontdesk@acme.com>, or just the address. */
const fromLine = (from, name) => {
  const n = oneLine(name).replace(/["\\<>]/g, '');
  return n ? `${/^[\x20-\x7e]*$/.test(n) ? `"${n}"` : header(n)} <${oneLine(from)}>` : oneLine(from);
};

/** The email as text (MIME): a message, and files attached. */
export function buildMessage({ from, fromName = '', to, subject, text, attachments = [] }) {
  const boundary = `vsi-${randomBytes(12).toString('hex')}`;
  const parts = [
    `--${boundary}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64lines(String(text || ''))}`,
    ...attachments.map((a) => {
      const name = oneLine(a.name).replace(/["\\]/g, '');
      return `--${boundary}\r\nContent-Type: ${oneLine(a.type || 'application/octet-stream')}; name="${name}"\r\nContent-Disposition: attachment; filename="${name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64lines(a.content)}`;
    }),
  ];
  return [
    `From: ${fromLine(from, fromName)}`,
    `To: ${to.map(oneLine).join(', ')}`,
    `Subject: ${header(oneLine(subject))}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${randomBytes(12).toString('hex')}@${oneLine(hostname()).replace(/[^\w.-]/g, '') || 'visitor-sign-in'}>`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `${parts.join('')}--${boundary}--\r\n`,
  ].join('\r\n');
}

/** A mail server conversation: send a line, read the reply (code and text). */
function conversation(socket, timeoutMs) {
  let buf = '';
  let waiting = null;
  let failed = null;
  const take = () => {
    // A reply ends with a line "250 text" (a space after the code); "250-text" lines continue it.
    const lines = buf.split('\r\n');
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) {
        const reply = lines.slice(0, i + 1);
        buf = lines.slice(i + 1).join('\r\n');
        return { code: Number(lines[i].slice(0, 3)), text: reply.map((l) => l.slice(4)).join('\n') };
      }
    }
    return null;
  };
  const feed = () => { if (!waiting) return; const r = take(); if (r) { const w = waiting; waiting = null; clearTimeout(w.timer); w.resolve(r); } };
  const attach = (s) => {
    s.setEncoding('utf8');
    s.on('data', (d) => { buf += d; feed(); });
    s.on('error', (err) => { failed = err; if (waiting) { const w = waiting; waiting = null; clearTimeout(w.timer); w.reject(err); } });
    s.on('close', () => { if (waiting) { const w = waiting; waiting = null; clearTimeout(w.timer); w.reject(Object.assign(new Error('The mail server closed the connection'), { code: 'closed' })); } });
  };
  attach(socket);
  return {
    /** After STARTTLS: listen to the secure connection instead. */
    swap(s) { socket.removeAllListeners('data'); buf = ''; socket = s; attach(s); },
    reply() {
      if (failed) return Promise.reject(failed);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiting = null; reject(Object.assign(new Error('The mail server took too long to answer'), { code: 'timeout' })); }, timeoutMs);
        waiting = { resolve, reject, timer };
        feed();
      });
    },
    async send(line, ok) {
      socket.write(`${line}\r\n`);
      const r = await this.reply();
      if (ok && !ok.includes(r.code)) throw Object.assign(new Error(`${line.split(' ')[0]}: ${r.code} ${r.text}`), { code: r.code === 535 || r.code === 534 ? 'login' : 'refused', reply: r });
      return r;
    },
  };
}

/**
 * Sends an email. secure: 'tls' (port 465), 'starttls' (port 587), or 'none'
 * (only to this computer, for tests). Resolves when the server accepts it;
 * rejects with err.code 'login' (address or app password not accepted),
 * 'connect' (the server can't be reached), 'timeout' or 'refused'.
 */
export async function sendMail({ host, port, secure = 'tls', user, pass, from, fromName = '', to, subject, text, attachments = [], timeoutMs = 30000, tlsOptions = {} }) {
  const list = (Array.isArray(to) ? to : String(to || '').split(/[\s,;]+/)).filter(Boolean);
  if (!list.length || list.some((x) => !EMAIL_RE.test(x))) throw Object.assign(new Error('Check the email addresses it goes to'), { code: 'to' });
  if (!EMAIL_RE.test(from)) throw Object.assign(new Error('Check the email address it sends from'), { code: 'from' });
  if (secure === 'none' && !/^(localhost|127\.\d+\.\d+\.\d+|::1)$/.test(host)) throw Object.assign(new Error('Email must be sent over a secure connection'), { code: 'insecure' });
  const socket = await new Promise((resolve, reject) => {
    const opts = { host, port, ...(isIP(host) ? {} : { servername: host }), ...tlsOptions };
    const s = secure === 'tls' ? tlsConnect(opts) : netConnect({ host, port });
    const timer = setTimeout(() => { s.destroy(); reject(Object.assign(new Error(`Couldn't reach ${host}`), { code: 'connect' })); }, timeoutMs);
    s.once(secure === 'tls' ? 'secureConnect' : 'connect', () => { clearTimeout(timer); resolve(s); });
    s.once('error', (err) => { clearTimeout(timer); reject(Object.assign(new Error(`Couldn't reach ${host}: ${err.code || err.message}`), { code: 'connect', cause: err })); });
  });
  const c = conversation(socket, timeoutMs);
  try {
    const hello = await c.reply();
    if (hello.code !== 220) throw Object.assign(new Error(`The mail server said: ${hello.code} ${hello.text}`), { code: 'refused' });
    const me = oneLine(hostname()).replace(/[^\w.-]/g, '') || 'visitor-sign-in';
    let ehlo = await c.send(`EHLO ${me}`, [250]);
    if (secure === 'starttls') {
      await c.send('STARTTLS', [220]);
      const upgraded = await new Promise((resolve, reject) => {
        const s = tlsConnect({ socket, ...(isIP(host) ? {} : { servername: host }), ...tlsOptions });
        s.once('secureConnect', () => resolve(s));
        s.once('error', (err) => reject(Object.assign(new Error(`Secure connection failed: ${err.message}`), { code: 'connect' })));
      });
      c.swap(upgraded);
      ehlo = await c.send(`EHLO ${me}`, [250]);
    }
    if (user) {
      if (/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text)) {
        await c.send(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`).toString('base64')}`, [235]);
      } else {
        await c.send('AUTH LOGIN', [334]);
        await c.send(Buffer.from(user).toString('base64'), [334]);
        await c.send(Buffer.from(pass).toString('base64'), [235]);
      }
    }
    await c.send(`MAIL FROM:<${from}>`, [250]);
    for (const r of list) await c.send(`RCPT TO:<${r}>`, [250, 251]);
    await c.send('DATA', [354]);
    const body = buildMessage({ from, fromName, to: list, subject, text, attachments }).replace(/\r\n\./g, '\r\n..');
    await c.send(`${body}\r\n.`, [250]);
    try { await c.send('QUIT', [221]); } catch { /* sent already */ }
  } finally {
    socket.destroy();
  }
}
