// The Raspberry Pi's email (Admin → Settings → Email): the account it sends
// from, and the emails waiting to go. Waiting emails are kept on disk, so none
// are lost when the network or the mail server is down for a while.
//   mail.json         the address and its mail server (in backups)
//   mail-password     the app password: only this program can read it, it's
//                     never shown on a screen and never put in a backup
//   mail-state.json   emails waiting to be sent, and when the last one went
import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { EMAIL_RE, guessServer, sendMail } from './mail.mjs';

export const MAIL_PASSWORD_FILE = 'mail-password';
const KEEP_MS = 3 * 86400000; // an email that still can't be sent after 3 days is dropped
const MAX_WAITING = 300;

const readJson = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
function writeJson(file, value, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, typeof value === 'string' ? value : JSON.stringify(value), mode ? { mode } : undefined);
  if (mode) chmodSync(tmp, mode);
  renameSync(tmp, file);
}

/** What went wrong, in words for the admin screen. */
export function mailProblem(err, account = {}) {
  switch (err?.code) {
    case 'login': return `The email account didn't accept the password. Use an app password made for this (see the guide), not the account's usual password.${err.reply?.text ? ` (${err.reply.text})` : ''}`;
    case 'connect': return `Couldn't reach the mail server ${account.host || ''}. Check the Pi's network cable and that the office network has internet.`;
    case 'timeout': return `The mail server ${account.host || ''} took too long to answer. It will try again.`;
    case 'to': return 'Check the email addresses it goes to.';
    case 'from': return 'Check the email address it sends from.';
    case 'refused': return `The mail server refused the email: ${err.message}`;
    default: return err?.message || 'The email could not be sent.';
  }
}

/**
 * The email account and outbox in dataDir. send: sendMail (tests give a fake
 * or a local server); tlsOptions are passed to it.
 */
export function openMailbox({ dataDir, send = sendMail, tlsOptions = {}, now = () => Date.now() }) {
  const accountFile = join(dataDir, 'mail.json');
  const passFile = join(dataDir, MAIL_PASSWORD_FILE);
  const stateFile = join(dataDir, 'mail-state.json');
  let account = readJson(accountFile, null);
  const state = { waiting: [], lastSent: '', lastError: '', lastErrorAt: '', ...readJson(stateFile, {}) };
  const saveState = () => writeJson(stateFile, state);
  const password = () => { try { return readFileSync(passFile, 'utf8'); } catch { return ''; } };
  const configured = () => !!(account && account.address && account.host && password());
  let sending = null;
  let again = false;

  /** The account as the admin screen sees it: never the password. */
  function view() {
    return {
      address: account?.address || '', host: account?.host || '', port: account?.port || 0, security: account?.security || '',
      user: account?.user || '', hasPassword: !!password(), configured: configured(),
      lastSent: state.lastSent, lastError: state.lastError, lastErrorAt: state.lastErrorAt, waiting: state.waiting.length,
    };
  }

  /** Sends one email now. */
  function sendNow(msg) {
    if (!configured()) return Promise.reject(Object.assign(new Error('Set the email account first: Admin → Settings → Email.'), { code: 'no_account' }));
    return send({
      host: account.host, port: account.port, secure: account.security, user: account.user || account.address, pass: password(),
      from: account.address, fromName: msg.fromName || '', to: msg.to, subject: msg.subject, text: msg.text,
      attachments: (msg.attachments || []).map((a) => ({ name: a.name, type: a.type, content: Buffer.from(a.base64 || a.content || '', a.base64 ? 'base64' : 'utf8') })),
      tlsOptions,
    });
  }

  return {
    view,
    configured,
    /**
     * Saves the account. An empty address switches email off. The password is
     * kept if none is given. host/port/security: the mail server, when the
     * address isn't from a service it knows.
     */
    saveAccount({ address = '', password: pass = '', host = '', port = 0, security = '', user = '' } = {}) {
      address = String(address).trim().toLowerCase();
      if (!address) {
        account = null;
        rmSync(accountFile, { force: true });
        rmSync(passFile, { force: true });
        return { ok: true, mail: view() };
      }
      if (!EMAIL_RE.test(address)) return { ok: false, error: 'mail_address' };
      const guess = guessServer(address);
      host = String(host || guess?.host || '').trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9.-]{0,252}$/.test(host)) return { ok: false, error: 'mail_server' };
      port = Number(port) || guess?.port || (security === 'starttls' ? 587 : 465);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, error: 'mail_server' };
      security = security === 'starttls' || security === 'tls' ? security : guess?.secure || (port === 587 ? 'starttls' : 'tls');
      if (!pass && !password()) return { ok: false, error: 'mail_password' };
      // Google shows app passwords in groups of four ("abcd efgh ijkl mnop"): the spaces aren't part of it.
      if (pass) writeJson(passFile, /^[a-z]{4}( [a-z]{4}){3}$/.test(String(pass).trim()) ? String(pass).replace(/ /g, '') : String(pass), 0o600);
      account = { address, host, port, security, user: String(user || '').trim() || address };
      writeJson(accountFile, account);
      return { ok: true, mail: view() };
    },
    /** Sends a test email straight away. Resolves { ok } or { ok: false, error: 'mail', message }. */
    async test(to, fromName = '') {
      try {
        await sendNow({
          to, fromName, subject: 'Visitor Sign-In test email',
          text: `This is a test email from Visitor Sign-In${fromName ? ` (${fromName})` : ''} on the Raspberry Pi.\n\nIt can send host emails, staff alerts, the daily summary and the visitor records from ${account.address}.`,
        });
        state.lastSent = new Date(now()).toISOString();
        state.lastError = '';
        saveState();
        return { ok: true };
      } catch (err) {
        state.lastError = mailProblem(err, account || {});
        state.lastErrorAt = new Date(now()).toISOString();
        saveState();
        return { ok: false, error: 'mail', message: state.lastError };
      }
    },
    /**
     * Adds an email to send: { to: [..], subject, text, fromName, attachments: [{ name, type, base64 }] }.
     * Returns false (and keeps nothing) when no account is set.
     */
    queue(msg) {
      if (!configured()) return false;
      const to = (Array.isArray(msg.to) ? msg.to : String(msg.to || '').split(/[\s,;]+/)).filter((x) => EMAIL_RE.test(x));
      if (!to.length) return false;
      state.waiting.push({ id: randomBytes(6).toString('hex'), at: now(), tries: 0, next: 0, ...msg, to });
      if (state.waiting.length > MAX_WAITING) state.waiting = state.waiting.slice(-MAX_WAITING);
      saveState();
      return true;
    },
    /** Sends what's waiting, oldest first. Run it every minute and after queueing. */
    flush() {
      // Emails queued while others are going are sent in the same round.
      if (sending) { again = true; return sending; }
      sending = (async () => {
        let sent = 0;
        let stuck = false;
        do {
          again = false;
          for (const msg of [...state.waiting]) {
            const t = now();
            if (t - msg.at > KEEP_MS) { state.waiting = state.waiting.filter((m) => m !== msg); continue; }
            if (msg.next > t) continue;
            try {
              await sendNow(msg);
              state.waiting = state.waiting.filter((m) => m !== msg);
              state.lastSent = new Date(now()).toISOString();
              state.lastError = '';
              sent++;
            } catch (err) {
              msg.tries++;
              msg.next = t + Math.min(60 * 2 ** msg.tries, 3600) * 1000;
              state.lastError = mailProblem(err, account || {});
              state.lastErrorAt = new Date(now()).toISOString();
              // The account or the network is the problem, not this email: try them all again later.
              if (['login', 'connect', 'timeout', 'no_account'].includes(err.code)) { stuck = true; break; }
            }
          }
        } while (again && !stuck);
        saveState();
        return sent;
      })().finally(() => { sending = null; });
      return sending;
    },
    /** For tests: the emails waiting. */
    get waiting() { return state.waiting; },
  };
}
