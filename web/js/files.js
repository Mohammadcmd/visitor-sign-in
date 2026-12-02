// Native bits of the Android app (see android/), and saving files from the kiosk.
import { toCsv } from './csv.js';

export { toCsv };

/** The Android app's Kiosk plugin, or null in a browser. */
export const Kiosk = window.Capacitor?.isNativePlatform?.() ? window.Capacitor.registerPlugin?.('Kiosk') || null : null;

/**
 * Saves a text file for the person at the tablet. In the Android app it goes
 * to the Downloads folder (a web download does nothing in the app); in a
 * browser it's a normal download. Resolves with where it went.
 */
export async function saveFile(name, text, mime = 'text/plain') {
  if (Kiosk?.saveFile) {
    const out = await Kiosk.saveFile({ name, text, mime });
    return out?.where || 'Downloads';
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return 'your downloads';
}

/**
 * Emails a file from the account signed in on this device. In the Android app,
 * the tablet's email app opens with the recipients, subject, text and the file
 * attached: the person taps Send. In a browser (which can't attach files to an
 * email), the file is saved and the email program opens with everything but
 * the attachment. Resolves { how: 'app' } or { how: 'download', where, mailto }.
 */
export async function emailFile({ to, subject, body, name, text, mime = 'text/csv' }) {
  const list = String(to || '').split(/[,;\s]+/).filter(Boolean);
  if (Kiosk?.emailFile) {
    await Kiosk.emailFile({ to: list, subject, body, name, text, mime });
    return { how: 'app' };
  }
  const where = await saveFile(name, text, mime);
  const mailto = `mailto:${list.map(encodeURIComponent).join(',')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${body}\n\n(Attach ${name}: it was just saved to ${where}.)`)}`;
  return { how: 'download', where, mailto };
}

/** "2026-11-04" for file names, in the tablet's own time zone. */
export function dateStamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
