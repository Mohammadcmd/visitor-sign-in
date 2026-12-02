#!/usr/bin/env node
// Nightly backups of the Raspberry Pi's whole records folder (Admin → Settings
// → Backups): to a USB stick plugged into the Pi, to a shared folder on an
// office computer or network storage, or both. The last 30 are kept in each
// place. The email app password and the shared folder's password are never in
// a backup. To restore one: restore-pi.sh (server/README.md).
//
// Two halves:
//  - backupSettings(dataDir): used by the Visitor Sign-In program (box.mjs) for
//    the admin screen. It keeps the choices in backup.json, the shared folder's
//    password in backup-share-password (only readable by the program), and
//    reads the last result from backup-status.json. "Back up now" leaves a
//    backup-now file.
//  - Run as a program (as root: mounting a USB stick or a shared folder needs
//    it), it makes the backups. install-pi.sh runs it every night, and when
//    backup-now appears:
//      node backup.mjs --data /var/lib/visitor-sign-in
//    For tests, without mounting anything: --to <folder>
import { execFileSync } from 'node:child_process';
import { chmodSync, chownSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KEEP = 30;
export const SECRET_FILES = ['mail-password', 'backup-share-password'];
const NAME_RE = /^visitor-sign-in-\d{4}-\d{2}-\d{2}-\d{4}\.tar\.gz$/;
const USB_FOLDER = 'Visitor Sign-In backups';
// \\server\share\folder or //server/share/folder (a computer's name or address, then the shared folder).
export const SHARE_RE = /^(?:\\\\|\/\/)([A-Za-z0-9._-]{1,253})[\\/]([^\\/:*?"<>|]{1,80})((?:[\\/][^\\/:*?"<>|]{1,120})*)[\\/]?$/;

const readJson = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
function writeJson(file, value, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, typeof value === 'string' ? value : JSON.stringify(value, null, 1), mode ? { mode } : undefined);
  if (mode) chmodSync(tmp, mode);
  renameSync(tmp, file);
}

// ------------------------------------------------------------------ for the admin screen

/** The backup choices and the last result, for the admin screen (box.mjs). */
export function backupSettings(dataDir) {
  const file = join(dataDir, 'backup.json');
  const passFile = join(dataDir, 'backup-share-password');
  const read = () => {
    const b = readJson(file, {});
    return { usb: b.usb === true, share: { on: b.share?.on === true, path: String(b.share?.path || ''), user: String(b.share?.user || ''), domain: String(b.share?.domain || '') } };
  };
  return {
    view() {
      const b = read();
      return { ...b, share: { ...b.share, hasPassword: existsSync(passFile) }, status: readJson(join(dataDir, 'backup-status.json'), null), pending: existsSync(join(dataDir, 'backup-now')) };
    },
    /** { usb, share: { on, path, user, password, domain } }. A password is kept unless a new one is given. */
    save(a = {}) {
      const share = a.share || {};
      const next = { usb: a.usb === true, share: { on: share.on === true, path: String(share.path || '').trim(), user: String(share.user || '').trim().slice(0, 100), domain: String(share.domain || '').trim().slice(0, 100) } };
      if (next.share.on && !SHARE_RE.test(next.share.path)) return { ok: false, error: 'backup_path' };
      if (/[\r\n,=]/.test(next.share.user + next.share.domain)) return { ok: false, error: 'backup_user' };
      if (typeof share.password === 'string' && share.password) {
        if (/[\r\n]/.test(share.password)) return { ok: false, error: 'backup_password' };
        writeJson(passFile, share.password, 0o600);
      }
      writeJson(file, next);
      return { ok: true, backup: this.view() };
    },
    /** "Back up now": the root helper (install-pi.sh) sees the file and starts. */
    now() {
      writeFileSync(join(dataDir, 'backup-now'), new Date().toISOString());
      return { ok: true, backup: this.view() };
    },
  };
}

// ------------------------------------------------------------------ making a backup

const stampName = (d) => {
  const p = (n) => String(n).padStart(2, '0');
  return `visitor-sign-in-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.tar.gz`;
};

/**
 * Packs dataDir (without the passwords, the in-folder record copies and
 * temporary files) into destDir/visitor-sign-in-YYYY-MM-DD-HHMM.tar.gz, then
 * keeps only the newest `keep`. Returns { file, size, removed }.
 */
export function makeBackup(dataDir, destDir, { keep = KEEP, now = new Date() } = {}) {
  mkdirSync(destDir, { recursive: true });
  const name = stampName(now);
  const part = join(destDir, `${name}.part`);
  const exclude = [...SECRET_FILES, 'backups', 'backup-now', '*.tmp', '*.part'].flatMap((x) => ['--exclude', `./${x}`]);
  try {
    execFileSync('tar', ['-czf', part, ...exclude, '-C', dataDir, '.'], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    // GNU tar exits with 1 when a file changed while it was read (a sign-in at that moment): the backup is still good.
    if (err.status !== 1) { rmSync(part, { force: true }); throw new Error(`tar failed: ${String(err.stderr || err.message).trim().split('\n').pop()}`); }
  }
  const file = join(destDir, name);
  renameSync(part, file);
  const all = readdirSync(destDir).filter((f) => NAME_RE.test(f)).sort();
  const removed = all.slice(0, Math.max(0, all.length - keep));
  for (const f of removed) rmSync(join(destDir, f), { force: true });
  for (const f of readdirSync(destDir).filter((x) => x.endsWith('.tar.gz.part') && x !== `${name}.part`)) rmSync(join(destDir, f), { force: true });
  return { file, size: statSync(file).size, removed };
}

// ------------------------------------------------------------------ the root helper: USB stick and shared folder

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const errText = (err) => String(err.stderr || err.message || err).trim().split('\n').filter(Boolean).pop() || 'unknown error';

/** The first USB stick's partition (never the disk the Pi starts from): { dev, fstype, mountpoint }, or null. */
export function findUsbStick(lsblkJson) {
  const SYSTEM = new Set(['/', '/boot', '/boot/firmware', '[SWAP]']);
  const flat = (d) => [d, ...(d.children || []).flatMap(flat)];
  for (const disk of lsblkJson.blockdevices || []) {
    if (disk.tran !== 'usb' || disk.type !== 'disk') continue;
    const parts = flat(disk);
    if (parts.some((p) => SYSTEM.has(p.mountpoint) || (p.mountpoints || []).some((m) => SYSTEM.has(m)))) continue;
    const fs = parts.find((p) => ['vfat', 'exfat', 'ext4', 'ntfs', 'ntfs3'].includes(p.fstype));
    if (fs) return { dev: fs.name, fstype: fs.fstype, mountpoint: fs.mountpoint || (fs.mountpoints || []).find(Boolean) || '' };
  }
  return null;
}

function toUsb(dataDir) {
  const list = JSON.parse(run('lsblk', ['-J', '-p', '-o', 'NAME,TRAN,TYPE,FSTYPE,MOUNTPOINT']));
  const stick = findUsbStick(list);
  if (!stick) throw new Error('No USB stick found. Plug one into the Pi (FAT32, exFAT or NTFS).');
  let mnt = stick.mountpoint;
  const ours = !mnt;
  if (ours) {
    mnt = '/mnt/visitor-sign-in-usb';
    mkdirSync(mnt, { recursive: true });
    try { run('mount', [...(stick.fstype === 'ntfs' ? ['-t', 'ntfs3'] : []), stick.dev, mnt]); } catch (err) { throw new Error(`Couldn't open the USB stick: ${errText(err)}`); }
  }
  try {
    const out = makeBackup(dataDir, join(mnt, USB_FOLDER));
    run('sync', []);
    return { ...out, where: `USB stick, folder "${USB_FOLDER}"` };
  } finally {
    if (ours) { try { run('umount', [mnt]); } catch { /* still busy: it unmounts at the next run */ } }
  }
}

function toShare(dataDir, share) {
  const m = SHARE_RE.exec(share.path);
  if (!m) throw new Error('Check the shared folder: it looks like \\\\192.168.1.30\\Backups');
  const [, server, name, sub] = m;
  const mnt = '/mnt/visitor-sign-in-share';
  mkdirSync(mnt, { recursive: true });
  const cred = `/run/visitor-sign-in-share-${process.pid}`;
  let pass = '';
  try { pass = readFileSync(join(dataDir, 'backup-share-password'), 'utf8'); } catch { /* a share without a password */ }
  writeFileSync(cred, `username=${share.user || 'guest'}\npassword=${pass}\n${share.domain ? `domain=${share.domain}\n` : ''}`, { mode: 0o600 });
  try {
    try { run('umount', [mnt]); } catch { /* not mounted */ }
    run('mount', ['-t', 'cifs', `//${server}/${name}`, mnt, '-o', `credentials=${cred},iocharset=utf8,noperm,file_mode=0600,dir_mode=0700`]);
  } catch (err) {
    const why = errText(err);
    throw new Error(/permission denied|error\(13\)/i.test(why) ? 'The shared folder refused the user name or password.'
      : /no such|error\(2\)|error\(6\)/i.test(why) ? `The shared folder "${name}" wasn't found on ${server}.`
        : /unreachable|timed out|error\(112\)|error\(113\)|host is down/i.test(why) ? `Couldn't reach ${server}. Is it switched on, on the office network?`
          : `Couldn't open the shared folder: ${why}`);
  } finally {
    rmSync(cred, { force: true });
  }
  try {
    const dest = join(mnt, ...sub.split(/[\\/]/).filter(Boolean));
    return { ...makeBackup(dataDir, dest), where: `shared folder ${share.path}` };
  } finally {
    try { run('umount', [mnt]); } catch { /* busy: unmounted next time */ }
  }
}

/** Makes the backups chosen in backup.json and writes backup-status.json. */
export function backupNow(dataDir, { to = '' } = {}) {
  const choice = backupSettings(dataDir).view();
  rmSync(join(dataDir, 'backup-now'), { force: true });
  const places = [];
  const attempt = (kind, fn) => {
    try { const r = fn(); places.push({ kind, ok: true, where: r.where || kind, file: r.file.split('/').pop(), size: r.size }); } catch (err) { places.push({ kind, ok: false, error: err.message }); }
  };
  if (to) attempt('folder', () => ({ ...makeBackup(dataDir, to), where: to }));
  else {
    if (choice.usb) attempt('usb', () => toUsb(dataDir));
    if (choice.share.on) attempt('share', () => toShare(dataDir, choice.share));
  }
  const status = { at: new Date().toISOString(), ok: places.length > 0 && places.every((p) => p.ok), places, off: places.length === 0 };
  const file = join(dataDir, 'backup-status.json');
  writeJson(file, status);
  // Readable by the Visitor Sign-In program, which owns the folder.
  try { const st = statSync(dataDir); chownSync(file, st.uid, st.gid); } catch { /* not root: already ours */ }
  return status;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] || '' : ''; };
  const dataDir = resolve(opt('data') || '/var/lib/visitor-sign-in');
  const status = backupNow(dataDir, { to: opt('to') });
  for (const p of status.places) console.log(p.ok ? `Backed up to the ${p.where}: ${p.file}` : `Backup to the ${p.kind === 'usb' ? 'USB stick' : p.kind === 'share' ? 'shared folder' : p.kind} failed: ${p.error}`);
  if (status.off) console.log('Backups are off (Admin → Settings → Backups).');
  process.exit(status.ok || status.off ? 0 : 1);
}
