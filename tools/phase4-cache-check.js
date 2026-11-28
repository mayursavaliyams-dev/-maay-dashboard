'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   phase4-cache-check — integrity of bt-data/phase4/cache after an interruption
   (power cut 2026-10-10 18:42 IST). Read only unless --quarantine.

   A cache file is GOOD when it gunzips, parses, carries the parallel arrays
   (t, o, h, l, c …) of equal length = `bars`, and its first / last bar fall
   inside the window its name says. Anything else is BAD: with --quarantine it
   is MOVED (never deleted) to bt-data/phase4/quarantine/<run>/ — the fetcher
   then sees the task as missing and fetches it again. Stray *.tmp files
   (a write cut mid-way; the fetcher renames only complete files) are moved too.
   Writes bt-data/phase4/cache-check-<IST stamp>.json.
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.resolve(__dirname, '..'); // was old-PC hardcoded path
const P4 = path.join(ROOT, 'bt-data', 'phase4');
const CACHE = path.join(P4, 'cache');
const IST = 330 * 60000;
const ymd = (s) => new Date(s * 1000 + IST).toISOString().slice(0, 10);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
function check(file) {
  if (file.endsWith('.tmp')) return 'partial write (.tmp)';
  if (file.endsWith('.failed.json.gz')) return null;              // a failure marker, not data
  if (!file.endsWith('.json.gz')) return 'unexpected file';
  let j;
  try { j = JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); } catch (e) { return `unreadable: ${String(e.message).slice(0, 60)}`; }
  if (!j || !Array.isArray(j.t)) return 'no t array';
  const keys = j.interval === 1 ? ['t', 'o', 'h', 'l', 'c', 'v'] : ['t', 'o', 'h', 'l', 'c', 'iv', 'oi', 'v', 's', 'k'];
  for (const k of keys) if (!Array.isArray(j[k]) || j[k].length !== j.t.length) return `array ${k} missing or length ≠ t`;
  if (Number.isFinite(j.bars) && j.bars !== j.t.length) return `bars ${j.bars} ≠ ${j.t.length}`;
  const m = /_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(path.basename(file));
  if (m && j.t.length) { const a = ymd(j.t[0]), b = ymd(j.t[j.t.length - 1]); if (a < m[1] || b > m[2]) return `bars ${a}..${b} outside the window ${m[1]}..${m[2]}`; }
  return null;
}
function main() {
  const quarantine = process.argv.includes('--quarantine');
  const stamp = new Date(Date.now() + IST).toISOString().slice(0, 16).replace(/[:T]/g, '');
  const files = walk(CACHE);
  const bad = [];
  let good = 0;
  for (const f of files) { const why = check(f); if (why) bad.push({ file: path.relative(P4, f).replace(/\\/g, '/'), why }); else good++; }
  const qdir = path.join(P4, 'quarantine', stamp);
  if (quarantine) for (const b of bad) { const to = path.join(qdir, b.file); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(path.join(P4, b.file), to); b.movedTo = path.relative(P4, to).replace(/\\/g, '/'); }
  const out = { at: new Date().toISOString(), files: files.length, good, bad: bad.length, quarantined: quarantine, list: bad };
  fs.writeFileSync(path.join(P4, `cache-check-${stamp}.json`), JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ files: files.length, good, bad: bad.length, quarantined: quarantine, sample: bad.slice(0, 10) }, null, 1));
}
if (require.main === module) main();
module.exports = { check };
