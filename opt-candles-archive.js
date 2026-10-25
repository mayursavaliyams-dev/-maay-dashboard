'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   opt-candles-archive — the 40-file cap on data/opt-candles becomes a MOVE into
   a compressed archive. Nothing is ever deleted.          (Phase 0, 2026-10-09)

   WHAT CAME BEFORE
     2026-07 … 08-08 : `while (files.length > 40) { fs2.unlinkSync(…) }` — five
                       days of intraday option chain unlinked silently (docs/089).
     2026-08-08 … now: retention.js refused to delete and logged
                       "N file(s) over the cap of 40, and deletion is not
                       permitted" every 60 s. Safe, but retention.js still HAS a
                       delete path (ARCHIVE_ALLOW_DELETE="true" + archiveTo), so
                       one environment variable away from deleting again.

   WHAT THIS DOES
     The newest KEEP (40) day files stay in data/opt-candles, because the live
     readers (the strike chart, the 7-day loader, alerts-engine, _restoreOptCandles)
     read that directory. Every OLDER day file is MOVED to

         market-data/opt-candles-archive/<YYYY-MM>/<YYYY-MM-DD>.json.gz

     A move here is five steps, and the original is touched only after the fifth:
       1. read the source bytes, SHA-1 them
       2. gzip them, write the .gz atomically (safe-write: tmp + fsync + rename)
       3. RE-READ the .gz from disk and gunzip it
       4. SHA-1 of the gunzipped bytes must equal the source SHA-1
       5. append a manifest row (date, sha1, sizes) to manifest.jsonl
     Only then is the original path released. If any step fails, the original
     stays where it is and the failure is reported — never swallowed.

     An existing .gz is NEVER overwritten. If the same date is archived twice with
     different content (should not happen — a past day does not change), the
     second copy is written beside it as <date>.<sha1-8>.json.gz.

     Today's file (IST) is never a candidate, whatever the count.

   HOW TO READ AN ARCHIVED DAY
     readDay(day) returns the parsed JSON from data/opt-candles OR the archive.
     `node opt-candles-archive.js --restore <dir>` gunzips every archived day into
     <dir> (never into data/opt-candles), for a backtest that wants all days.
     data/warehouse/L0_mirror/opt-candles (option-warehouse.js) is a third,
     uncompressed, never-deleted copy.

   GREP PROOF — a move must end with the original path gone, so exactly ONE line
   in this repository releases an opt-candles file: inside `_releaseVerified()`,
   which re-reads BOTH the source and the archive copy immediately before acting,
   requires their SHA-1 to match, and refuses any path that is not a dated file
   directly inside the opt-candles directory. server.js no longer routes this
   directory through retention.js, so ARCHIVE_ALLOW_DELETE cannot reach it.
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { writeFileAtomicSync } = require('./safe-write.js');

const ROOT = __dirname;
const DEFAULT_SRC = path.join(ROOT, 'data', 'opt-candles');
const DEFAULT_ARCHIVE = path.join(ROOT, 'market-data', 'opt-candles-archive');
const KEEP = 40;
const DATED = /^(\d{4})-(\d{2})-\d{2}\.json$/;
const IST_MS = 330 * 60000;

const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
const istDay = (ms = Date.now()) => new Date(ms + IST_MS).toISOString().slice(0, 10);

function srcDir() { return process.env.OPT_CANDLES_DIR ? path.resolve(process.env.OPT_CANDLES_DIR) : DEFAULT_SRC; }
function archiveDir() { return process.env.OPT_CANDLES_ARCHIVE_DIR ? path.resolve(process.env.OPT_CANDLES_ARCHIVE_DIR) : DEFAULT_ARCHIVE; }

/** What would move, without moving anything. Oldest first. */
function plan({ dir = srcDir(), keep = KEEP, today = istDay() } = {}) {
  let files = [], readError = null;
  try { files = fs.readdirSync(dir).filter((f) => DATED.test(f)).sort(); }
  catch (e) { readError = `${e.code || 'ERR'}: ${e.message}`; }
  const older = files.filter((f) => f.slice(0, 10) < today);       // today's file is never a candidate
  const over = Math.max(0, files.length - keep);
  const candidates = older.slice(0, Math.min(over, older.length));
  return { dir, keep, total: files.length, over, candidates, oldest: files[0] || null, newest: files[files.length - 1] || null, readError };
}

/* The one place an opt-candles source file is released. It refuses unless:
   the path is a dated file directly inside the source dir, and the archive copy
   on disk gunzips to bytes whose SHA-1 equals the source's SHA-1 RIGHT NOW. */
function _releaseVerified(src, gzPath, expectSha1, dir) {
  const rel = path.relative(path.resolve(dir), path.resolve(src));
  if (rel.includes(path.sep) || rel.startsWith('..') || !DATED.test(rel)) throw new Error(`refused: ${src} is not a dated file inside ${dir}`);
  const nowSrc = sha1(fs.readFileSync(src));
  const nowArc = sha1(zlib.gunzipSync(fs.readFileSync(gzPath)));
  if (nowSrc !== expectSha1 || nowArc !== expectSha1) throw new Error(`refused: digest changed before release (src ${nowSrc.slice(0, 8)}, archive ${nowArc.slice(0, 8)}, expected ${expectSha1.slice(0, 8)})`);
  fs.unlinkSync(src);   // reached only with a verified, re-read, byte-identical archive copy
}

/**
 * Move every day file beyond the newest `keep` into the gzip archive.
 * @returns {{ before, after, moved:[], alreadyArchived:[], errors:[], oldest, manifest }}
 */
function archive({ dir = srcDir(), to = archiveDir(), keep = KEEP, today = istDay(), log = null, now = Date.now() } = {}) {
  const p = plan({ dir, keep, today });
  const out = { dir, to, keep, before: p.total, after: p.total, oldest: p.oldest, moved: [], alreadyArchived: [], errors: [], manifest: path.join(to, 'manifest.jsonl') };
  if (p.readError) { out.errors.push({ file: null, stage: 'list', reason: p.readError }); log?.error?.(`[opt-candles-archive] cannot list ${dir}: ${p.readError}`); return out; }
  for (const f of p.candidates) {
    const src = path.join(dir, f);
    const [, yyyy, mm] = DATED.exec(f);
    const monthDir = path.join(to, `${yyyy}-${mm}`);
    try {
      const bytes = fs.readFileSync(src);
      const digest = sha1(bytes);
      let gzPath = path.join(monthDir, `${f}.gz`);
      let reuse = false;
      if (fs.existsSync(gzPath)) {
        const existing = sha1(zlib.gunzipSync(fs.readFileSync(gzPath)));
        if (existing === digest) reuse = true;                                  // identical copy already archived
        else gzPath = path.join(monthDir, `${f.slice(0, 10)}.${digest.slice(0, 8)}.json.gz`);   // never overwrite
      }
      if (!reuse) {
        if (fs.existsSync(gzPath)) {
          const again = sha1(zlib.gunzipSync(fs.readFileSync(gzPath)));
          if (again !== digest) throw new Error(`archive name collision at ${gzPath} with different content`);
        } else {
          writeFileAtomicSync(gzPath, zlib.gzipSync(bytes, { level: 9 }));
        }
      }
      // verify from DISK, not from memory
      const gz = fs.readFileSync(gzPath);
      const round = sha1(zlib.gunzipSync(gz));
      if (round !== digest) throw new Error(`round-trip SHA-1 mismatch: source ${digest.slice(0, 12)} archive ${round.slice(0, 12)} — original kept`);
      fs.mkdirSync(to, { recursive: true });
      fs.appendFileSync(out.manifest, JSON.stringify({
        at: new Date(now).toISOString(), date: f.slice(0, 10), from: path.relative(ROOT, src).split(path.sep).join('/'),
        to: path.relative(ROOT, gzPath).split(path.sep).join('/'), sha1: digest, bytes: bytes.length, gzBytes: gz.length, reused: reuse,
      }) + '\n');
      _releaseVerified(src, gzPath, digest, dir);
      (reuse ? out.alreadyArchived : out.moved).push(f);
    } catch (e) {
      out.errors.push({ file: f, stage: 'move', reason: e.message });
      log?.error?.(`[opt-candles-archive] ${f}: ${e.message} — the original is still in ${dir}`);
    }
  }
  try { out.after = fs.readdirSync(dir).filter((x) => DATED.test(x)).length; } catch (_) { out.after = null; }
  if (out.moved.length || out.alreadyArchived.length) log?.log?.(`[opt-candles-archive] moved ${out.moved.length + out.alreadyArchived.length} day file(s) → ${to} (gzip, SHA-1 verified): ${[...out.moved, ...out.alreadyArchived].join(', ')}; ${out.before} → ${out.after} in ${dir}`);
  return out;
}

/** Read one day from the live dir or, failing that, the archive. null when neither has it. */
function readDay(day, { dir = srcDir(), to = archiveDir() } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) return null;
  const live = path.join(dir, `${day}.json`);
  if (fs.existsSync(live)) return require('./safe-write.js').readJsonSync(live, { fallback: null });
  const gz = path.join(to, day.slice(0, 7), `${day}.json.gz`);
  if (fs.existsSync(gz)) { const raw = zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8'); try { return JSON.parse(raw); } catch (e) { console.warn('[opt-candles-archive] corrupt gz ' + gz + ': ' + e.message); return null; } }
  return null;
}

/** Every day available in either place, sorted. */
function listDays({ dir = srcDir(), to = archiveDir() } = {}) {
  const s = new Set();
  let miss = null;
  try { for (const f of fs.readdirSync(dir)) if (DATED.test(f)) s.add(f.slice(0, 10)); }
  catch (e) { miss = 'live dir: ' + (e.code || e.message); }
  try { for (const m of fs.readdirSync(to)) { if (!/^\d{4}-\d{2}$/.test(m)) continue; for (const f of fs.readdirSync(path.join(to, m))) if (/^\d{4}-\d{2}-\d{2}\\.json\\.gz$/.test(f)) s.add(f.slice(0, 10)); } }
  catch (e) { miss = (miss ? miss + '; ' : '') + 'archive: ' + (e.code || e.message); }
  if (miss) console.warn('[opt-candles-archive] listDays partial — ' + miss + '; a missing dir means no days, not an empty dir');
  return [...s].sort();
}

/** Gunzip every archived day into `outDir` (a research copy; never data/opt-candles). */
function restoreAll(outDir, { to = archiveDir(), dir = srcDir() } = {}) {
  if (path.resolve(outDir) === path.resolve(dir)) throw new Error('restore into a separate directory, not the live opt-candles dir');
  fs.mkdirSync(outDir, { recursive: true });
  let n = 0;
  for (const day of listDays({ dir: path.join(outDir, '__none__'), to })) {
    const target = path.join(outDir, `${day}.json`);
    if (fs.existsSync(target)) continue;
    require('./safe-write.js').writeFileAtomicSync(target, zlib.gunzipSync(fs.readFileSync(path.join(to, day.slice(0, 7), `${day}.json.gz`))));  // T46: atomic write
    n++;
  }
  return n;
}

module.exports = { plan, archive, readDay, listDays, restoreAll, KEEP, DEFAULT_SRC, DEFAULT_ARCHIVE, _releaseVerified, sha1, istDay };

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a[0] === '--restore') { console.log(`restored ${restoreAll(a[1] || 'opt-candles-restored')} day file(s)`); }
  else if (a[0] === '--run') {
    const r = archive({ log: console });
    console.log(JSON.stringify({ before: r.before, after: r.after, oldestBefore: r.oldest, moved: r.moved.length, alreadyArchived: r.alreadyArchived.length, errors: r.errors }, null, 2));
    process.exitCode = r.errors.length ? 1 : 0;
  } else {
    console.log(JSON.stringify(plan(), null, 2));
    console.log('dry plan only. --run to move (gzip + verify), --restore <dir> to unpack the archive.');
  }
}
