// Kiosk settings that aren't chosen in the setup wizard, and the connection to
// a Raspberry Pi that keeps the records (server/README.md).
//
// Where records are kept is chosen during setup:
//  - On this tablet: no connection; everything stays on this tablet.
//  - On a Raspberry Pi: the tablet connects to the Pi on the office network,
//    and every tablet connected to it shares one log.
// The connection comes from the Pi's setup link, scanned or pasted in setup,
// or opened once in a browser:
//    http://<the Pi's address>:8080/web/?api=http://<the Pi's address>:8080/box/<id>&key=<kiosk key>
// The tablet remembers both and removes them from the address bar. Open
// ?disconnect to forget them. The Android app can also be built with it
// (kiosk-connection.js, see android/README.md).
// Open ?demo to try the kiosk with sample data (nothing is saved, admin PIN 123456).
// A phone link (the QR code by the door, Admin → Settings → Phone sign-in) is
//    http://<the Pi's visitor Wi-Fi address>/web/?visit=<phone key>&api=<…/box/<id>>
// It opens the visitor screens on the visitor's own phone; nothing is saved
// as a kiosk connection.

const STORAGE_KEY = 'kiosk-connection';

const query = new URLSearchParams(location.search);
/** A Raspberry Pi's address for requests: http(s)://<address>[:port]/box/<20 letters and digits>. */
export const PI_API_RE = /^https?:\/\/[^/?#\s]+\/box\/[a-z0-9]{20}$/;

function readSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && PI_API_RE.test(saved.api || '') && saved.key) return saved;
  } catch { /* private mode */ }
  return {};
}

function connection() {
  // Built into the Android app at build time; always wins.
  const built = window.KIOSK_CONNECTION;
  if (built && PI_API_RE.test(built.api || '') && built.key) return { ...built, builtIn: true };
  let saved = readSaved();
  if (PI_API_RE.test(query.get('api') || '') && query.get('key')) {
    saved = { api: query.get('api'), key: query.get('key') };
    saveConnection(saved.api, saved.key);
    history.replaceState(null, '', location.pathname);
  } else if (query.has('disconnect')) {
    saved = {};
    forgetConnection();
    history.replaceState(null, '', location.pathname);
  }
  return saved;
}

export function saveConnection(api, key) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ api, key })); return true; } catch { return false; }
}

export function forgetConnection() {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* nothing stored */ }
}

const saved = connection();

/** The kiosk's version. Keep it in step with package.json (the tests check). */
export const APP_VERSION = '1.2.0';

export const CONFIG = {
  // The Raspberry Pi's address for requests (…/box/<id>), and the kiosk key this tablet connected with
  API_URL: saved.api || '',
  KIOSK_KEY: saved.key || '',
  // The connection came with the Android app, so it can't be changed on the tablet
  BUILT_IN: !!saved.builtIn,
  // ?demo: sample company and data, a panel that simulates badge taps, admin PIN 123456
  DEMO: query.has('demo') && !saved.api,
  // ?visit=…&api=…: a visitor's phone, from the QR code by the door
  PHONE: /^ph[A-Z0-9]{30}$/.test(query.get('visit') || '') && PI_API_RE.test(query.get('api') || '') ? { key: query.get('visit'), api: query.get('api') } : null,

  // Return to the welcome screen after this long without a touch (ms)
  IDLE_MS: 90 * 1000,
  // Badge-tap screen waits a little longer
  BADGE_IDLE_MS: 150 * 1000,

  // Face matching (face-api.js descriptors, Euclidean distance)
  FACE_MODEL_URL: 'vendor/face-api/model/',
  // A match is "sure" only when the best distance is under this...
  FACE_MATCH_MAX: 0.45,
  // ...and the next-closest different person is at least this much farther away
  FACE_MATCH_MARGIN: 0.08,
  // Frames captured per returning-visitor attempt; most must agree
  FACE_FRAMES: 3,

  // Reload the page once a night (hour, local time) so the kiosk picks up updates
  NIGHTLY_RELOAD_HOUR: 3,
};
