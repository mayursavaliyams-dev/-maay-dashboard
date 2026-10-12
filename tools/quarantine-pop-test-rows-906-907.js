'use strict';
/* One-time (2026-10-13): pop-book rows 906 + 907 were written by test/pop-seller.test.js on Sunday 2026-10-11 13:29
 * (market closed, 45 ms apart, lot "caller-supplied") — fixtures, not trades. The test is fixed (T130). The rows are
 * MOVED, never deleted, to data/pop-book.quarantine-2026-10-13.json with a reason; a backup of the whole book is kept. */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const BOOK = path.join(ROOT, 'data', 'pop-book.json');
const Q = path.join(ROOT, 'data', 'pop-book.quarantine-2026-10-13.json');
const BACKUP = path.join(ROOT, 'backups', 'pop-book_2026-10-13.before-quarantine.json');
const IDS = [906, 907];
const apply = process.argv.includes('--apply');

const raw = fs.readFileSync(BOOK, 'utf8');
const b = JSON.parse(raw);
const out = b.book.filter((r) => IDS.includes(Number(r.id)));
for (const r of out) {
  if (r.openAt.slice(0, 10) !== '2026-10-11') throw new Error(`row ${r.id} is not a 2026-10-11 row — refusing`);
}
console.log(`found ${out.length} row(s): ${out.map((r) => r.id).join(', ')}`);
if (!apply) { console.log('dry run — pass --apply to move them'); process.exit(0); }
fs.mkdirSync(path.dirname(BACKUP), { recursive: true });
if (!fs.existsSync(BACKUP)) fs.writeFileSync(BACKUP, raw);
const prev = fs.existsSync(Q) ? JSON.parse(fs.readFileSync(Q, 'utf8')) : { rows: [] };
prev.reason = 'test fixtures written by test/pop-seller.test.js on Sunday 2026-10-11 13:29 (market closed); test fixed in T130';
prev.movedAt = new Date().toISOString();
prev.rows = prev.rows.concat(out);
const tmpQ = Q + '.tmp';
fs.writeFileSync(tmpQ, JSON.stringify(prev, null, 2));
fs.renameSync(tmpQ, Q);
b.book = b.book.filter((r) => !IDS.includes(Number(r.id)));
const tmp = BOOK + '.tmp';
fs.writeFileSync(tmp, JSON.stringify(b, null, 2));
fs.renameSync(tmp, BOOK);
console.log(`moved ${out.length} row(s) to ${path.relative(ROOT, Q)}; backup ${path.relative(ROOT, BACKUP)}`);
