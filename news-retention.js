#!/usr/bin/env node
'use strict';
/**
 * news-retention — keep every news item, and know that every stored line is
 * still readable.
 *
 *   node news-retention.js              integrity report + what --write would compress (npm run news:retention)
 *   node news-retention.js --write      gzip archive files older than --days (default 90), verified before the original is removed
 *   node news-retention.js --days 60
 *
 * docs/157 F9: data/news had no retention rule. The rule is: nothing is
 * deleted; files older than N days are compressed to .jsonl.gz after a
 * round-trip check (decompress → same byte length and line count), and only
 * then is the plain file removed. A file that fails the check is left alone
 * and reported.
 *
 * Integrity: every plain .jsonl is parsed line by line; bad lines are counted
 * per file. Exit code 1 when any bad line exists, so `npm run truth` can carry
 * it.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { writeFileAtomicSync } = require('./safe-write');

const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const DAYS = args.includes('--days') ? Number(args[args.indexOf('--days') + 1]) : 90;
const DIR = process.env.NEWS_STORE_DIR || path.join(__dirname, 'data', 'news');

function main() {
  if (!fs.existsSync(DIR)) { console.log(`UNEVALUABLE: ${DIR} does not exist`); return 0; }
  const files = fs.readdirSync(DIR).filter((f) => /^news-\d{4}-\d{2}-\d{2}\.jsonl(\.gz)?$/.test(f)).sort();
  const cutoff = Date.now() - DAYS * 86400e3;
  let items = 0, bad = 0, bytes = 0, gz = 0, toCompress = [], compressed = 0, failed = [];
  const badFiles = [];
  for (const f of files) {
    const p = path.join(DIR, f);
    if (f.endsWith('.gz')) { gz++; bytes += fs.statSync(p).size; continue; }
    const text = fs.readFileSync(p, 'utf8');
    bytes += Buffer.byteLength(text);
    let n = 0, b = 0;
    for (const line of text.split(/\r?\n/)) { if (!line) continue; n++; try { JSON.parse(line); } catch (parseErr) { b++; } }
    items += n; bad += b;
    if (b) badFiles.push(`${f}: ${b} bad of ${n}`);
    const day = Date.parse(f.slice(5, 15));
    if (day < cutoff) toCompress.push({ f, p, text, n });
  }
  for (const c of toCompress) {
    if (!WRITE) continue;
    const gzp = c.p + '.gz';
    try {
      const buf = zlib.gzipSync(Buffer.from(c.text, 'utf8'));
      writeFileAtomicSync(gzp, buf);
      const back = zlib.gunzipSync(fs.readFileSync(gzp)).toString('utf8');
      const sameLines = back.split(/\r?\n/).filter(Boolean).length === c.n;
      if (back !== c.text || !sameLines) { fs.unlinkSync(gzp); failed.push(`${c.f}: round-trip mismatch — .gz removed, plain file kept`); continue; }
      fs.unlinkSync(c.p);
      compressed++;
    } catch (e) { failed.push(`${c.f}: ${e.message}`); }
  }
  /* MISSING WEEKDAYS ARE THE DEFECT THAT LOOKED LIKE A FINDING.
     MEASURED 2026-09-16: five weekdays in 2026-07-01..09-16 had no file at all
     (07-13, 07-22, 08-03, 08-18, 09-04) and 18 sessions that moved >= 5% fell on
     them. Fourteen of those were counted as "our feeds carried nothing", which
     is a claim about the world; the truth was that the collector never ran. A
     line-integrity check that cannot see an absent DAY measures the wrong thing.
     Weekends are skipped; NSE holidays are not known here, so a holiday shows as
     a gap and is listed rather than silently excused. */
  const days = files.filter((f) => !f.endsWith('.gz')).map((f) => f.slice(5, 15))
    .concat(files.filter((f) => f.endsWith('.gz')).map((f) => f.slice(5, 15))).sort();
  const present = new Set(days);
  const gaps = [];
  if (days.length >= 2) {
    for (let t = Date.parse(days[0]); t <= Date.parse(days[days.length - 1]); t += 86400e3) {
      const d = new Date(t).toISOString().slice(0, 10);
      const dow = new Date(t).getUTCDay();
      if (dow === 0 || dow === 6) continue;
      if (!present.has(d)) gaps.push(d);
    }
  }
  console.log(`news-retention: ${files.length} files (${gz} gzipped) · ${items} items in plain files · ${(bytes / 1048576).toFixed(1)} MB · bad lines ${bad}`);
  console.log(`  older than ${DAYS} days: ${toCompress.length} file(s)${WRITE ? ` → ${compressed} compressed, ${failed.length} failed` : ' (dry run; --write compresses after a verified round trip)'}`);
  if (badFiles.length) console.log('  bad lines: ' + badFiles.join(' · '));
  if (failed.length) console.log('  failed: ' + failed.join(' · '));
  console.log('  rule: nothing is ever deleted; a plain file is removed only after its .gz round-trips byte-for-byte');
  /* LAST, DELIBERATELY. `npm run truth` shows only the tail of a step's output,
     so the line that reports a hole in the archive has to be the final one or
     the operator never sees it. */
  console.log(`  span ${days[0] || '-'} .. ${days[days.length - 1] || '-'} · MISSING WEEKDAYS: ${gaps.length}${gaps.length ? '  -> ' + gaps.join(', ') : ''}`);
  if (gaps.length) console.log('  a missing day is NOT a quiet day: anything measured over it that says "no news" is measuring the collector, not the market.');
  return bad || failed.length || gaps.length ? 1 : 0;
}

process.exit(main());
