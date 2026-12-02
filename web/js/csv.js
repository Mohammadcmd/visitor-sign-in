// Spreadsheets (CSV) of the visitor records: History → Export on the kiosk,
// the emailed records, and the Raspberry Pi's automatic email (server/).
// No browser features here, so the Pi can use it too.

/** A CSV file that opens cleanly in Excel and other spreadsheet apps, with formula-looking cells defused. */
export function toCsv(header, rows) {
  const cell = (v) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** The visits spreadsheet's columns. */
export const VISIT_HEADER = ['Signed in', 'Signed out', 'First name', 'Last name', 'Company', 'Visiting', 'Purpose', 'Kind', 'Badge', 'How they signed in', 'Signed out by', 'Screening', 'Host notified', 'Signed copy'];

/** One visit (as adminHistory gives it) as a row. stamp formats a time for people to read. */
export const visitRow = (v, stamp = (iso) => new Date(iso).toLocaleString()) => [
  v.signedIn ? stamp(v.signedIn) : '', v.signedOut ? stamp(v.signedOut) : '',
  v.first, v.last, v.company, v.visiting, v.purpose, v.kind, v.badge, v.method, v.signedOutBy, v.screening, v.hostNotified,
  v.signedCopy ? 'Yes' : '',
];
