// Makes the file to send customers for the Raspberry Pi (server/README.md):
// dist/visitor-sign-in-pi.zip, with the program, the kiosk it serves, the
// installer, and a START HERE note.
//   node scripts/build-server.mjs [--out file.zip]
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

/** Everything the Pi runs, besides the kiosk (web/). */
export const SERVER_FILES = [
  'server/visitor-server.mjs', 'server/box.mjs', 'server/local.mjs', 'server/mail.mjs', 'server/mailbox.mjs', 'server/backup.mjs',
  'server/reader.py', 'server/install-pi.sh', 'server/wifi-name.sh', 'server/restore-pi.sh', 'server/README.md', 'LICENSE',
];

const START = `Visitor Sign-In ${version} for a Raspberry Pi
==============================================

The Raspberry Pi keeps the visitor records for your tablets, runs its own
visitor Wi-Fi where visitors sign in on their phones, signs visitors out when
they tap their pass on its NFC reader, and emails your records. No screen,
website or account needed. The full guide is server/README.md.

YOU NEED
  - A Raspberry Pi 3, 4 or 5, or a Zero 2 W with a USB Ethernet adapter
  - Raspberry Pi OS Lite (32-bit or 64-bit), Bookworm or newer, with SSH on
    (Raspberry Pi Imager sets this up)
  - A network cable to your office network
  - Optional: a USB NFC/RFID reader (the kind that types the card number),
    and a USB stick for backups

INSTALL
  1. Plug the Pi into your office network with the cable and switch it on.
  2. Copy this folder to the Pi, for example:
       scp -r visitor-sign-in-pi pi@raspberrypi.local:
  3. On the Pi (ssh pi@raspberrypi.local), in the folder, run:
       sudo bash server/install-pi.sh --country US
     (your country's two letters). It takes a few minutes, then shows a
     setup link and its QR code.
  4. In the Visitor Sign-In app on a tablet, choose "On a Raspberry Pi" and
     scan the code. On an office computer, open the link for the admin screen.
  5. In Admin > Settings: Email (the account it sends from), Backups, and
     Phone sign-in (switch it on and print the poster for the door).

The Pi starts by itself whenever it's switched on. Keep it switched on.
Keep the setup link private.
`;

/** Builds the zip; returns its path, or '' when this computer has no zip command. */
export function buildServerZip(out = join(root, 'dist', 'visitor-sign-in-pi.zip')) {
  const stage = mkdtempSync(join(tmpdir(), 'vsi-pi-'));
  const top = join(stage, 'visitor-sign-in-pi');
  try {
    for (const f of SERVER_FILES) {
      mkdirSync(dirname(join(top, f)), { recursive: true });
      copyFileSync(join(root, f), join(top, f));
    }
    cpSync(join(root, 'web'), join(top, 'web'), { recursive: true });
    // Node reads the kiosk's files as modules, without a warning.
    writeFileSync(join(top, 'web/package.json'), '{ "type": "module" }\n');
    writeFileSync(join(top, 'START HERE.txt'), START);
    mkdirSync(dirname(out), { recursive: true });
    rmSync(out, { force: true });
    execFileSync('zip', ['-qr', out, 'visitor-sign-in-pi'], { cwd: stage });
    return out;
  } catch (err) {
    if (err.syscall === 'spawnSync zip' || err.path === 'zip') return '';
    throw err;
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--out');
  const made = buildServerZip(i > 0 ? resolve(process.argv[i + 1]) : undefined);
  if (!made) { console.error('There is no zip command on this computer.'); process.exit(1); }
  console.log(`Wrote ${made} (${(statSync(made).size / 1e6).toFixed(1)} MB)`);
}
