'use strict';
/**
 * option-warehouse.js — immutable mirror of the existing durable option stores.
 *
 * WHY: `data/opt-candles/<date>.json` was once auto-DELETED after 40 files by the live
 * server (server.js `_persistOptCandles`; since 2026-10-09 days beyond 40 are MOVED to a
 * gzip archive by opt-candles-archive.js instead), and `data/opthl/<date>.json` keeps only
 * scalar day-extremes. Both are lossy for research and one is actively erasing minute
 * history. This module RESCUES that data into `data/warehouse/` — write-once,
 * never-deleted, never-shrunk — WITHOUT modifying any existing module or the live
 * trade loop. It is a standalone, out-of-process mirror (design: docs/H19).
 *
 * NON-NEGOTIABLE RULES honoured here:
 *   • never overwrite historical data with a LESS-complete version (most-complete wins)
 *   • never delete anything from the warehouse (no retention cap — unlike the source)
 *   • never invent data (verbatim byte-for-byte copy of the source; unknown stays absent)
 *   • atomic writes (reuses the repo-proven safe-write.writeFileAtomicSync)
 *   • append-only audit log of every action
 *
 * This is a MIRROR of already-persisted (minute/scalar) data, tagged accordingly.
 * True raw-tick L0 capture still requires the tee hook (a separate approval package).
 *
 * @test:characterization @test:unit @test:integration @test:regression
 * @test:failure @test:performance @test:memory-leak @test:rollback
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { writeFileAtomicSync } = require('./safe-write.js');

const ROOT       = __dirname;
const SRC        = {
  'opt-candles': path.join(ROOT, 'data', 'opt-candles'),
  'opthl':       path.join(ROOT, 'data', 'opthl'),
};
// Output base is redirectable (WAREHOUSE_ROOT) so tests write to an isolated temp dir
// while STILL reading the real source dirs read-only. Production leaves it unset.
const OUT_BASE   = process.env.WAREHOUSE_ROOT || ROOT;
const WAREHOUSE  = path.join(OUT_BASE, 'data', 'warehouse');
const MIRROR_DIR = path.join(WAREHOUSE, 'L0_mirror');       // <kind>/<date>.json (+ .sha256)
const MANIFEST   = path.join(WAREHOUSE, '_manifest');
const LOG_FILE   = path.join(MANIFEST, 'mirror-log.jsonl'); // append-only audit

const IST_OFFSET_MIN = 330;
const DATE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;

function _sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function _istDate(now = Date.now()) { return new Date(now + IST_OFFSET_MIN * 60000).toISOString().slice(0, 10); }
function _readHash(hashFile) { try { return fs.readFileSync(hashFile, 'utf8').trim(); } catch (_) { return null; } }

function _appendLog(entry) {
  try {
    fs.mkdirSync(MANIFEST, { recursive: true });
    fs.appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n');
  } catch (e) { console.warn(`[warehouse] audit-log append failed: ${e.message}`); }
}

/**
 * Mirror one source file's CURRENT bytes into the warehouse for (kind,date).
 * Returns { status, kind, date, bytes, hash }.
 *  status: 'created' | 'grown' | 'unchanged' | 'ignored_smaller' | 'error'
 *
 * Rule: the warehouse keeps the MOST-COMPLETE snapshot ever seen (byte length is the
 * completeness proxy for these append-only-growing daily files). A strictly smaller
 * source is NEVER written over a larger stored copy — it is preserved as a flagged
 * `.shrunk` sidecar and the anomaly is logged. Nothing is ever lost or shrunk.
 */
function mirrorOne(kind, date, bytes, now = Date.now()) {
  // Fail closed on bad input — a non-buffer/string can never become a mirrored file.
  if (typeof bytes !== 'string' && !Buffer.isBuffer(bytes)) {
    const e = { at: new Date(now).toISOString(), action: 'error', kind, date, error: 'bytes must be a string or Buffer' };
    _appendLog(e);
    return { status: 'error', kind, date, error: e.error };
  }
  const destDir  = path.join(MIRROR_DIR, kind);
  const dest     = path.join(destDir, `${date}.json`);
  const hashFile = `${dest}.sha256`;
  const hash     = _sha256(bytes);
  const size     = bytes.length;
  const at       = new Date(now).toISOString();

  try {
    if (fs.existsSync(dest)) {
      const storedHash = _readHash(hashFile) || _sha256(fs.readFileSync(dest));
      if (storedHash === hash) {
        return { status: 'unchanged', kind, date, bytes: size, hash };
      }
      const storedSize = fs.statSync(dest).size;
      if (size < storedSize) {
        // Source shrank vs what we already preserved → keep the larger, quarantine the smaller.
        const shrunk = path.join(destDir, `${date}.${hash.slice(0, 8)}.shrunk.json`);
        writeFileAtomicSync(shrunk, bytes);
        const e = { at, action: 'ignored_smaller', kind, date, bytes: size, storedBytes: storedSize, hash, note: 'source smaller than stored; larger preserved' };
        _appendLog(e);
        return { status: 'ignored_smaller', kind, date, bytes: size, hash };
      }
      // Same-or-larger, different content → complete the record (grow).
      writeFileAtomicSync(dest, bytes);
      writeFileAtomicSync(hashFile, hash);
      _appendLog({ at, action: 'grown', kind, date, bytes: size, prevBytes: storedSize, hash });
      return { status: 'grown', kind, date, bytes: size, hash };
    }
    // First time we see this (kind,date).
    writeFileAtomicSync(dest, bytes);
    writeFileAtomicSync(hashFile, hash);
    _appendLog({ at, action: 'created', kind, date, bytes: size, hash });
    return { status: 'created', kind, date, bytes: size, hash };
  } catch (e) {
    _appendLog({ at, action: 'error', kind, date, bytes: size, error: e.message });
    return { status: 'error', kind, date, bytes: size, hash, error: e.message };
  }
}

/** Scan the source dirs and mirror every dated file. Returns a summary. */
function mirrorAll(opts = {}) {
  const now = opts.now || Date.now();
  const today = _istDate(now);
  const summary = { at: new Date(now).toISOString(), today, created: 0, grown: 0, unchanged: 0, ignored_smaller: 0, error: 0, files: 0, results: [] };

  for (const kind of Object.keys(SRC)) {
    const dir = SRC[kind];
    let names;
    try { names = fs.readdirSync(dir); } catch (_) { continue; } // source dir absent → nothing to mirror
    for (const name of names) {
      const m = DATE_RE.exec(name);
      if (!m) continue;
      const date = m[1];
      let bytes;
      try { bytes = fs.readFileSync(path.join(dir, name)); }
      catch (e) { summary.error++; summary.results.push({ status: 'error', kind, date, error: e.message }); continue; }
      const r = mirrorOne(kind, date, bytes, now);
      summary[r.status] = (summary[r.status] || 0) + 1;
      summary.files++;
      if (opts.verbose) summary.results.push(r);
    }
  }
  return summary;
}

/* ── PHASE 0 (2026-10-09): SESSION + HOLIDAY GATE, AND A PER-DAY RUN LOG ─────────────
 *
 * The loop used to mirror every 300 s around the clock, weekends included. It now runs
 * only 09:15-15:30 IST on NSE trading days (weekends and config/market-holidays.json via
 * market-calendar.js, the one holiday list the whole bot uses), plus ONE close sweep: the
 * first cycle after 15:30 on a trading day, so the final minutes of the day file — the
 * server keeps writing it until the session ends — are not left outside the warehouse.
 *
 * Each run (not each skipped tick) appends one JSON line to logs/warehouse-<IST date>.log:
 * time, files seen, created/grown/unchanged, contracts in today's opt-candles file, errors.
 *
 * WHY IN-PROCESS, KEPT UNDER THE EXISTING LAUNCHER: start-bot.ps1 is fired by the 08:50
 * weekday task and the at-logon task (both survive a PC restart), and the 5-minute watchdog
 * re-runs it when server.js is missing; the launcher starts `node option-warehouse.js
 * --every 300` only if it is not already running. So the gate belongs inside the loop:
 * no new scheduler, no second clock, and a manual one-shot (`node option-warehouse.js`)
 * still runs unconditionally. */
const OPEN_MIN = 9 * 60 + 15, CLOSE_MIN = 15 * 60 + 30;
const SESSION_GATE_VERSION = 'shared-calendar-v2';
const LOG_DIR = process.env.WAREHOUSE_LOG_DIR || path.join(ROOT, 'logs');

/** Decide whether a scheduled cycle runs at `now`. Pure apart from the holiday file. */
function sessionGate(now = Date.now(), state = {}, calendar = require('./market-calendar.js')) {
  const ist = new Date(now + IST_OFFSET_MIN * 60000);
  const day = ist.toISOString().slice(0, 10);
  const mins = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const dow = ist.getUTCDay();
  if (typeof calendar.sessionAt === 'function') {
    const exchange = calendar.sessionAt(now, { segment: 'NSE_FNO' });
    const meta = { day, sessionVersion: SESSION_GATE_VERSION, special: exchange.special === true, readOnly: true };
    if (exchange.tradingDay === false) return { ...meta, run: false, reason: exchange.reason || exchange.status };
    if (exchange.calendarKnown !== true || exchange.timingsKnown !== true || exchange.tradingDay !== true ||
        !Number.isFinite(exchange.openMin) || !Number.isFinite(exchange.closeMin)) {
      return { ...meta, run: false, reason: exchange.reason || 'exchange session unverified' };
    }
    if (mins < exchange.openMin) return { ...meta, run: false, reason: `before ${exchange.openAt.slice(11, 16)} IST` };
    // Keep mirroring through the close minute so the last persisted minute can flush.
    if (mins <= exchange.closeMin) return { ...meta, run: true, kind: 'scheduled' };
    if (state.closeSweepDay !== day) return { ...meta, run: true, kind: 'close-sweep' };
    return { ...meta, run: false, reason: `after ${exchange.closeAt.slice(11, 16)} IST (close sweep done)` };
  }
  if (dow === 0 || dow === 6) return { run: false, day, reason: 'weekend' };
  if (calendar.isHoliday(day)) return { run: false, day, reason: `NSE holiday: ${calendar.holidayName(day)}` };
  if (mins < OPEN_MIN) return { run: false, day, reason: 'before 09:15 IST' };
  if (mins <= CLOSE_MIN) return { run: true, day, kind: 'scheduled' };
  if (state.closeSweepDay !== day) return { run: true, day, kind: 'close-sweep' };
  return { run: false, day, reason: 'after 15:30 IST (close sweep done)' };
}

function _contractsToday(day) {
  try { const j = JSON.parse(fs.readFileSync(path.join(SRC['opt-candles'], `${day}.json`), 'utf8')); return Object.keys(j.series || {}).length; }
  catch (_) { return null; }   // no file yet (or torn mid-write) — unknown, never 0
}

function _appendRunLog(day, entry, logDir = LOG_DIR) {
  try { fs.mkdirSync(logDir, { recursive: true }); fs.appendFileSync(path.join(logDir, `warehouse-${day}.log`), JSON.stringify(entry) + '\n'); return true; }
  catch (e) { console.warn(`[warehouse] run-log append failed: ${e.message}`); return false; }
}

/** One scheduled cycle: gate, mirror, log. Returns { ran, gate, summary? }. */
function scheduledCycle({ now = Date.now(), state = {}, calendar, logDir = LOG_DIR, mirror = mirrorAll } = {}) {
  const gate = sessionGate(now, state, calendar);
  if (!gate.run) return { ran: false, gate };
  let s, err = null;
  try { s = mirror({ now, verbose: true }); } catch (e) { err = e.message; }
  const errors = err ? [err] : (s.results || []).filter((r) => r.status === 'error').map((r) => `${r.kind}/${r.date}: ${r.error}`);
  const entry = {
    at: new Date(now).toISOString(), ist: new Date(now + IST_OFFSET_MIN * 60000).toISOString().slice(11, 19), run: gate.kind,
    files: s ? s.files : null, created: s ? s.created : null, grown: s ? s.grown : null, unchanged: s ? s.unchanged : null,
    ignored_smaller: s ? s.ignored_smaller : null, contracts: _contractsToday(gate.day), errorCount: errors.length, errors,
  };
  _appendRunLog(gate.day, entry, logDir);
  // A failed final mirror must be retryable; do not consume the daily close sweep.
  if (gate.kind === 'close-sweep' && !err && errors.length === 0) state.closeSweepDay = gate.day;
  if (err) throw new Error(err);   // loop-guard logs and escalates; the run line is already written
  return { ran: true, gate, summary: s, entry };
}

module.exports = { SESSION_GATE_VERSION, mirrorOne, mirrorAll, _istDate, _sha256, WAREHOUSE, MIRROR_DIR, LOG_FILE, SRC, sessionGate, scheduledCycle };

// ── CLI: one-shot, or a self-contained loop (`--every <sec>`) for continuous rescue ──
if (require.main === module) {
  console.log(`[warehouse] sessionGateVersion=${SESSION_GATE_VERSION} pid=${process.pid}`);
  const args = process.argv.slice(2);
  const everyIx = args.indexOf('--every');
  const everySec = everyIx >= 0 ? Math.max(30, parseInt(args[everyIx + 1] || '300', 10)) : 0;
  const state = {};
  let lastSkip = null;
  const run = () => {
    if (everySec) {
      const r = scheduledCycle({ state });
      if (!r.ran) {
        if (r.gate.reason !== lastSkip) console.log(`[warehouse ${new Date().toISOString()}] idle — ${r.gate.reason}`);
        lastSkip = r.gate.reason;
        return;
      }
      lastSkip = null;
      const e = r.entry;
      console.log(`[warehouse ${e.at}] ${e.run} files=${e.files} created=${e.created} grown=${e.grown} unchanged=${e.unchanged} ignored_smaller=${e.ignored_smaller} contracts=${e.contracts} errors=${e.errorCount}`);
      return;
    }
    const s = mirrorAll();   // manual one-shot: unconditional, as before
    console.log(`[warehouse ${s.at}] files=${s.files} created=${s.created} grown=${s.grown} unchanged=${s.unchanged} ignored_smaller=${s.ignored_smaller} error=${s.error}`);
  };
  // Guarded. `run` is synchronous and does file I/O, so a torn JSON file or a disk
  // error throws — at top level or inside the timer callback, and either one ends the
  // process. Nothing would restart the mirror until the next logon or 08:50, and the
  // only symptom would be a day that quietly never reached the warehouse.
  if (everySec) console.log(`[warehouse] continuous mirror every ${everySec}s — Ctrl-C to stop.`);
  require('./loop-guard.js').runLoop('warehouse', run, everySec * 1000);
}
