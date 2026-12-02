// A small mail server for the tests: it speaks enough SMTP (EHLO, STARTTLS,
// AUTH PLAIN and LOGIN, MAIL, RCPT, DATA) to receive what the Raspberry Pi
// sends, over implicit TLS or STARTTLS, with a self-signed certificate made by
// openssl. Received emails are in .mails: { from, to, data, user, pass }.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as tlsServer, TLSSocket, createSecureContext } from 'node:tls';

/** A self-signed certificate for localhost: { key, cert }. */
export function selfSigned() {
  const dir = mkdtempSync(join(tmpdir(), 'vsi-cert-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=localhost'], { stdio: 'ignore' });
    return { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/**
 * Starts the server. mode: 'tls' (port 465 style) or 'starttls' (587 style).
 * password: the app password it accepts. Resolves { port, mails, close() }.
 */
export async function fakeSmtp({ mode = 'tls', user = 'frontdesk@example.com', password = 'abcdefghijklmnop', cert = selfSigned(), authMethods = 'PLAIN LOGIN' } = {}) {
  const mails = [];
  const sockets = new Set();
  const context = createSecureContext(cert);
  const talk = (socket0) => {
    let socket = socket0;
    sockets.add(socket);
    let buf = '';
    let state = 'cmd';
    let mail = null;
    let authed = false;
    let loginStep = 0;
    let loginUser = '';
    const say = (l) => socket.write(`${l}\r\n`);
    const onData = (d) => {
      buf += d.toString('utf8');
      for (;;) {
        if (state === 'data') {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          mail.data = buf.slice(0, end).replace(/\r\n\.\./g, '\r\n.');
          buf = buf.slice(end + 5);
          mails.push(mail);
          state = 'cmd';
          say('250 OK queued');
          continue;
        }
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (loginStep === 1) { loginUser = Buffer.from(line, 'base64').toString(); loginStep = 2; say('334 UGFzc3dvcmQ6'); continue; }
        if (loginStep === 2) {
          loginStep = 0;
          const pass = Buffer.from(line, 'base64').toString();
          if (loginUser === user && pass === password) { authed = true; mail = { user: loginUser, pass }; say('235 Authenticated'); } else say('535 5.7.8 Username and Password not accepted');
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') {
          const tlsOn = socket instanceof TLSSocket;
          say('250-fake.smtp.test');
          if (!tlsOn && mode === 'starttls') say('250-STARTTLS');
          say(`250 AUTH ${authMethods}`);
        } else if (line.toUpperCase() === 'STARTTLS') {
          say('220 Go ahead');
          socket.removeListener('data', onData);
          const secure = new TLSSocket(socket, { isServer: true, secureContext: context });
          sockets.add(secure);
          socket = secure;
          buf = '';
          secure.on('data', onData);
          secure.on('error', () => {});
        } else if (line.toUpperCase().startsWith('AUTH PLAIN ')) {
          const [, u, p] = Buffer.from(line.slice(11), 'base64').toString().split('\0');
          if (u === user && p === password) { authed = true; mail = { user: u, pass: p }; say('235 Authenticated'); } else say('535 5.7.8 Username and Password not accepted');
        } else if (line.toUpperCase() === 'AUTH LOGIN') {
          loginStep = 1;
          say('334 VXNlcm5hbWU6');
        } else if (cmd === 'MAIL') {
          if (!authed) { say('530 Authentication required'); continue; }
          mail = { ...mail, from: /<(.*)>/.exec(line)[1], to: [] };
          say('250 OK');
        } else if (cmd === 'RCPT') {
          mail.to.push(/<(.*)>/.exec(line)[1]);
          say('250 OK');
        } else if (cmd === 'DATA') {
          state = 'data';
          say('354 Go ahead');
        } else if (cmd === 'QUIT') {
          say('221 Bye');
          socket.end();
        } else say('502 Not implemented');
      }
    };
    socket.on('data', onData);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    say('220 fake.smtp.test ESMTP');
  };
  const server = mode === 'tls' ? tlsServer(cert, talk) : netServer(talk);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: server.address().port,
    mails,
    close() { for (const s of sockets) s.destroy(); return new Promise((r) => server.close(r)); },
  };
}

/** The decoded text and attachments of a received email. */
export function readMail(data) {
  const [head, ...rest] = data.split('\r\n\r\n');
  const headers = Object.fromEntries(head.split('\r\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).toLowerCase(), l.slice(i + 1).trim()]; }));
  const boundary = /boundary="([^"]+)"/.exec(headers['content-type'] || '')[1];
  const parts = rest.join('\r\n\r\n').split(`--${boundary}`).slice(1, -1).map((p) => {
    const [h, ...b] = p.replace(/^\r\n/, '').split('\r\n\r\n');
    const name = /filename="([^"]+)"/.exec(h);
    return { name: name ? name[1] : '', type: /Content-Type: ([^;\r\n]+)/i.exec(h)[1], body: Buffer.from(b.join('').replace(/\r\n/g, ''), 'base64') };
  });
  const subject = headers.subject.startsWith('=?UTF-8?B?') ? Buffer.from(headers.subject.slice(10, -2), 'base64').toString() : headers.subject;
  return { headers, subject, text: parts[0].body.toString(), attachments: parts.slice(1) };
}
