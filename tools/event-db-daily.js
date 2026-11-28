'use strict';
/**
 * tools/event-db-daily.js — the daily refresh of the F&O event database (owner-approved 2026-11-12).
 *
 *   node tools/event-db-daily.js [--no-download] [--no-backup]
 *
 * Steps, in order. A failed step is recorded and the later steps still run where they safely can:
 *   1. prices     node bt-bhav-equity.js <day after newest held session> <today>   (NSE public archive; the ONLY network step)
 *   2. universe   import data/fo-eligibility snapshots
 *   3. load       load new price files
 *   4. stores     import held NSE filings + media headlines as events
 *   5. study      recompute the 3/5-day study
 *   6. board      write public/event-board.json for /event-board.html
 *   7. backup     only when this run added events or prices: verified copy on E: + restore test;
 *                 on Fridays the same file is also copied to the Google Drive folder + restore test
 *
 * No Dhan, no AI, no orders, no bot restart, nothing deleted. Backup folders are the two the owner approved;
 * they can be changed only with env EVENT_DB_BACKUP_DIR / EVENT_DB_DRIVE_DIR.
 * One line per run is appended to data/events/daily-log.jsonl. Exit code 0 = every step ok, 1 = something failed.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const dbm = require('../event-db/db');
const uni = require('../event-db/universe');
const prices = require('../event-db/prices');
const stores = require('../event-db/import-stores');
const study = require('../event-db/study');
const board = require('../event-db/board');
const bak = require('../event-db/backup');

const ROOT = path.join(__dirname, '..');
const BACKUP_DIR = process.env.EVENT_DB_BACKUP_DIR || 'E:\\Expiry-Friday-5x-backups\\event-db';
const DRIVE_DIR = process.env.EVENT_DB_DRIVE_DIR || 'F:\\My Drive\\Expiry-Friday-5x-backups\\event-db';
const LOG = path.join(path.dirname(dbm.DEFAULT_FILE), 'daily-log.jsonl');
const LOCK = path.join(path.dirname(dbm.DEFAULT_FILE), 'daily.lock');
const args = new Set(process.argv.slice(2));

const addDay = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

/** copy a verified backup to a second folder, prove it by hash, log it, restore-test it */
function secondCopy(db, src, destDir) {
  const row = db.prepare('SELECT backup_id, sha256 FROM backup_log WHERE file_path = ? AND verified_at IS NOT NULL ORDER BY backup_id DESC LIMIT 1').get(src);
  if (!row) throw new Error('source backup is not logged as verified');
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, path.basename(src));
  fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);                       // never overwrites
  const sha = bak.fileSha256(dest); const ok = sha === row.sha256;
  db.prepare('INSERT INTO backup_log (made_at, file_path, size_bytes, sha256, verified_at, note) VALUES (?, ?, ?, ?, ?, ?)')
    .run(dbm.nowIst(), dest, fs.statSync(dest).size, sha, ok ? dbm.nowIst() : null, `second copy of backup ${row.backup_id}: ${ok ? 'hash equal' : 'HASH DIFFERS'}`);
  if (!ok) throw new Error('second copy hash differs');
  const rt = bak.restoreTest(db, dest);
  if (!rt.ok) throw new Error('second copy restore test failed: ' + rt.reason);
  return { dest, restoreOk: true };
}

function main() {
  const run = { startedAt: dbm.nowIst(), steps: {}, ok: true };
  const step = (name, fn) => {
    const t = Date.now();
    try { run.steps[name] = { ok: true, ...(fn() || {}), ms: Date.now() - t }; }
    catch (e) { run.ok = false; run.steps[name] = { ok: false, error: String(e && e.message || e).slice(0, 300), ms: Date.now() - t }; }
    console.log(`[event-db-daily] ${name}: ${JSON.stringify(run.steps[name])}`);
    return run.steps[name];
  };
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  let lockFd;
  try { lockFd = fs.openSync(LOCK, 'wx'); fs.writeSync(lockFd, `${process.pid} ${run.startedAt}`); }
  catch (_) {
    const age = (Date.now() - fs.statSync(LOCK).mtimeMs) / 60000;
    if (age < 120) { console.log('[event-db-daily] another run holds the lock (' + Math.round(age) + ' min old); nothing done'); return 0; }
    fs.renameSync(LOCK, LOCK + '.stale-' + Date.now());                         // archived, not deleted
    lockFd = fs.openSync(LOCK, 'wx'); fs.writeSync(lockFd, `${process.pid} ${run.startedAt}`);
  }
  const db = dbm.open();
  try {
    const today = dbm.istDay(Date.now());
    const before = dbm.counts(db);
    if (!args.has('--no-download')) {
      step('prices', () => {
        const last = prices.coverage(db).last;
        const from = last ? addDay(last, 1) : addDay(today, -7);
        if (from > today) return { skipped: 'already up to date', last };
        const r = spawnSync(process.execPath, [path.join(ROOT, 'bt-bhav-equity.js'), from, today], { cwd: ROOT, encoding: 'utf8', timeout: 20 * 60000, env: { ...process.env, BHAV_PAUSE_MS: '500' } });
        const tail = String(r.stdout || '').trim().split(/\r?\n/).slice(-2).join(' | ').slice(0, 300);
        if (r.status !== 0) throw new Error(`downloader exit ${r.status}: ${String(r.stderr || '').slice(0, 200)} ${tail}`);
        return { from, to: today, tail };
      });
    }
    step('universe', () => { const r = uni.importDir(db, path.join(ROOT, 'data', 'fo-eligibility')); return { added: r.added, bad: r.bad.length }; });
    step('load', () => { const r = prices.loadDir(db, path.join(ROOT, 'bt-data', 'bhav-equity')); if (r.missingDir) throw new Error('price folder missing'); return { loaded: r.loaded, rows: r.rows, suspects: r.suspects, bad: r.bad.length, last: prices.coverage(db).last }; });
    step('stores', () => { const r = stores.importStores(db, ROOT); return { newEvents: r.filings.events + r.media.events, linked: r.filings.linked + r.media.linked, badLines: r.badLines, missingDirs: r.missingDirs.length }; });
    step('study', () => study.computeAll(db));
    step('board', () => { const r = board.write(db, path.join(ROOT, 'public', 'event-board.json')); return { bytes: r.bytes, events: r.events }; });
    const after = dbm.counts(db);
    const changed = after.event !== before.event || after.price_daily !== before.price_daily || after.event_source !== before.event_source;
    if (!args.has('--no-backup')) {
      step('backup', () => {
        if (!changed) return { skipped: 'no new events or prices in this run' };
        const free = bak.freeBytes(path.parse(BACKUP_DIR).root);
        if (free != null && free < 5e9) throw new Error('less than 5 GB free on the backup drive; no backup written');
        const b = bak.backupTo(db, BACKUP_DIR);
        if (!b.verified) throw new Error('backup copy not verified');
        const rt = bak.restoreTest(db, b.file);
        if (!rt.ok) throw new Error('restore test failed: ' + rt.reason);
        const out = { file: b.file, size: b.size, restoreOk: true, drive: 'not due (Fridays only)' };
        /* 2026-11-23 (new PC): Google Drive for Desktop is not installed, F: is a plain HDD partition.
           The Drive copy runs only when the Drive ROOT folder (e.g. 'F:\My Drive') already exists — it is never
           created here, so a local folder can not pass for a cloud copy. Missing root → SKIPPED, said in the log. */
        const driveRoot = DRIVE_DIR.split(/[\\/]/).slice(0, 2).join('\\');
        if (new Date(today + 'T00:00:00Z').getUTCDay() === 5 && !fs.existsSync(driveRoot)) {
          out.drive = `SKIPPED: Google Drive root ${driveRoot} not present (Drive for Desktop not running) - only the E: copy was made`;
        } else if (new Date(today + 'T00:00:00Z').getUTCDay() === 5) {
          try { out.drive = secondCopy(db, b.file, DRIVE_DIR); } catch (e) { out.drive = 'FAILED: ' + e.message; throw Object.assign(new Error('E: backup ok, Google Drive copy failed: ' + e.message), {}); }
        }
        return out;
      });
    }
    /* T309 (owner "task start" 28-11): NSE participant OI + combined OI / MWPL + next-day ban list (public files, 0 Dhan) */
    step('nse-positioning', () => {
      const out = require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'tools', 'nse-positioning.js'), 'fetch', '--days', '3'], { cwd: ROOT, encoding: 'utf8', timeout: 180e3 });
      return JSON.parse(out.trim().split('\n').pop());
    });
    /* T306 (owner order 27-11): rebuild the Bot Guide from the live system inside this daily job (no new task) */
    step('bot-guide', () => {
      const out = require('child_process').execFileSync(process.execPath, [path.join(ROOT, 'tools', 'bot-guide-build.js')], { cwd: ROOT, encoding: 'utf8', timeout: 180e3 });
      return JSON.parse(out.trim().split('\n').pop());
    });
    run.counts = { events: after.event, prices: after.price_daily, sourceItems: after.source_item };
  } finally {
    db.close();
    try { fs.closeSync(lockFd); fs.renameSync(LOCK, LOCK + '.done'); } catch (_) { /* a leftover lock is archived by the next run */ }
    run.endedAt = dbm.nowIst();
    fs.appendFileSync(LOG, JSON.stringify(run) + '\n');
  }
  console.log('[event-db-daily] ' + (run.ok ? 'OK' : 'FAILED (see steps)'));
  return run.ok ? 0 : 1;
}

process.exitCode = main();
