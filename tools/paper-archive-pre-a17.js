#!/usr/bin/env node
'use strict';
/**
 * T130 (owner A17, 2026-10-13) — snapshot every paper book's history BEFORE the shared risk limits start.
 * docs/244-PAPER-RISK-LIMITS.md §5.
 *
 *   node tools/paper-archive-pre-a17.js [--data <dir>] [--out <dir>]
 *
 * COPIES (never moves, never rewrites) every ledger file paper-books.js reads — BOOKS + STATE_BOOKS, with their
 * .bak twins — plus the execution engines' trades.json, into data/paper-archive/2026-10-13-pre-A17/ (same relative
 * layout, so paper-books.create({ dataDir: <archive> }) reads it unchanged). Writes manifest.json: sha256 + size +
 * mtime of every original and copy (they must match), and the frozen paper-books totals as of the archive.
 * Idempotent: an archive that already has a manifest is never overwritten (exit 0, says so).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PB = require('../paper-books.js');
const { DATA_DIR } = require('../data-paths.js');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const dataDir = path.resolve(arg('--data', DATA_DIR));
const out = path.resolve(arg('--out', path.join(dataDir, 'paper-archive', '2026-10-13-pre-A17')));
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

if (fs.existsSync(path.join(out, 'manifest.json'))) {
  console.log(`archive already exists: ${out} — not overwritten`);
  process.exit(0);
}
const names = new Set(['trades.json']);
for (const b of PB.BOOKS) for (const f of b.files) names.add(f);
for (const s of PB.STATE_BOOKS) names.add(s.file);
const rows = [];
for (const rel of [...names].sort()) {
  for (const r of [rel, rel + '.bak']) {
    const src = path.join(dataDir, r);
    if (!fs.existsSync(src)) { if (r === rel) rows.push({ file: r, present: false }); continue; }
    const dst = path.join(out, r);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst, fs.constants.COPYFILE_EXCL);
    const st = fs.statSync(src);
    fs.utimesSync(dst, st.atime, st.mtime);           // keep the original mtime: paper-books reports it as lastUpdated
    const a = sha(src), b = sha(dst);
    if (a !== b) throw new Error(`copy of ${r} does not match its original`);
    rows.push({ file: r, present: true, size: st.size, mtimeIso: st.mtime.toISOString(), sha256: a });
  }
}
const lastDay = '2026-10-12';
const frozen = PB.create({ dataDir: out }).books({ day: lastDay });
const manifest = {
  label: 'pre-limits', task: 'T130', approval: 'A17 (owner 2026-10-13 00:30 IST)',
  archivedAt: new Date().toISOString(), from: dataDir, dir: out, lastDay,
  rule: 'paper results recorded BEFORE the shared risk limits (max 3 open, max 6 entries/day, daily loss, 2-loss stop, one per underlying). Originals are untouched and keep growing; these copies are frozen.',
  files: rows,
  totals: frozen.totals,
  books: frozen.books.map((b) => ({ id: b.id, name: b.name, status: b.status, open: b.open, total: b.total })),
};
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`archived ${rows.filter((r) => r.present).length} files → ${out}`);
console.log(`frozen total realized ₹${frozen.totals.totalRealizedRs.value} over ${frozen.totals.tradesN.value} trades (${frozen.totals.totalRealizedRs.status})`);
