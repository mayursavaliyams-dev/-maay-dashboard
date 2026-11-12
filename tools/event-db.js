'use strict';
/**
 * tools/event-db.js — operate the F&O event database from the command line. Local files only; no network.
 *   node tools/event-db.js init                       create / migrate the database, print table counts
 *   node tools/event-db.js status                     counts, universe range, last backup, free disk
 *   node tools/event-db.js import-universe [dir]      import data/fo-eligibility/<day>.json snapshots (idempotent)
 *   node tools/event-db.js load-prices [dir]        load bt-data/bhav-equity/eq-*.csv.gz closes + calendar (idempotent)
 *   node tools/event-db.js import-stores [--dry-run]  import held NSE filings + media headlines as events (idempotent;
 *                                                     --dry-run works on a scratch copy and changes nothing)
 *   node tools/event-db.js study                      (re)compute the 3/5-day study for every event
 *   node tools/event-db.js board                      write public/event-board.json for the static page /event-board.html
 *   node tools/event-db.js card SYMBOL                per-stock summary
 *   node tools/event-db.js backup --to <folder>       consistent copy + hash + verification (owner-approved folder only)
 *   node tools/event-db.js restore-test <backupFile>  restore into a scratch folder and check it
 * Database file: env EVENT_DB_FILE, else data/events/events.db.
 */
const fs = require('fs');
const path = require('path');
const dbm = require('../event-db/db');
const uni = require('../event-db/universe');
const study = require('../event-db/study');
const bak = require('../event-db/backup');
const prices = require('../event-db/prices');
const stores = require('../event-db/import-stores');
const board = require('../event-db/board');

const ROOT = path.join(__dirname, '..');
const [cmd, ...rest] = process.argv.slice(2);
const flag = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : null; };
const out = (o) => console.log(JSON.stringify(o, null, 1));

function names() {
  const m = {};
  try {
    for (const line of fs.readFileSync(path.join(ROOT, 'news-engine', 'config', 'news', 'fno-symbol-names.csv'), 'utf8').split(/\r?\n/).slice(1)) {
      const x = line.match(/^([^,]+),"?(.*?)"?$/); if (x) m[x[1].trim()] = x[2].trim();
    }
  } catch (_) { /* names are optional */ }
  return m;
}

function status(db) {
  const last = db.prepare('SELECT made_at, file_path, verified_at, restore_tested_at, restore_ok FROM backup_log ORDER BY backup_id DESC LIMIT 1').get() || null;
  const free = bak.freeBytes(path.dirname(dbm.DEFAULT_FILE));
  return {
    file: dbm.DEFAULT_FILE,
    sizeBytes: fs.existsSync(dbm.DEFAULT_FILE) ? fs.statSync(dbm.DEFAULT_FILE).size : null,
    schemaVersion: Number(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value),
    counts: dbm.counts(db),
    universe: uni.latest(db),
    prices: prices.coverage(db),
    lastBackup: last,
    backupWarning: last ? (last.restore_ok === 1 ? null : 'last backup has no passed restore test') : 'NO BACKUP EXISTS for this database',
    freeDiskGb: free == null ? null : Math.round(free / 1e9 * 10) / 10,
  };
}

if (!cmd || cmd === 'help') { console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0].replace(/^'use strict';\n\/\*\*\n?/, '')); process.exit(0); }

const db = dbm.open();
try {
  if (cmd === 'init' || cmd === 'status') out(status(db));
  else if (cmd === 'import-universe') {
    const dir = rest[0] && !rest[0].startsWith('--') ? rest[0] : path.join(ROOT, 'data', 'fo-eligibility');
    const run = Number(db.prepare("INSERT INTO ingest_run (kind, started_at) VALUES ('universe', ?)").run(dbm.nowIst()).lastInsertRowid);
    const r = uni.importDir(db, dir, { names: names() });
    db.prepare('UPDATE ingest_run SET ended_at = ?, seen = ?, inserted = ?, duplicates = ?, errors = ?, note = ? WHERE run_id = ?')
      .run(dbm.nowIst(), r.files, r.added, r.unchanged, r.bad.length, r.bad.length ? JSON.stringify(r.bad) : null, run);
    out({ dir, ...r, universe: uni.latest(db) });
  } else if (cmd === 'load-prices') {
    const dir = rest[0] || path.join(ROOT, 'bt-data', 'bhav-equity');
    const run = Number(db.prepare("INSERT INTO ingest_run (kind, started_at) VALUES ('prices', ?)").run(dbm.nowIst()).lastInsertRowid);
    const r = prices.loadDir(db, dir, { onProgress: (o) => console.error(`  ${o.files} files, ${o.loaded} loaded`) });
    db.prepare('UPDATE ingest_run SET ended_at = ?, seen = ?, inserted = ?, duplicates = ?, errors = ?, note = ? WHERE run_id = ?')
      .run(dbm.nowIst(), r.files, r.rows, r.already, r.bad.length, r.bad.length ? JSON.stringify(r.bad.slice(0, 20)) : null, run);
    out({ dir, ...r, bad: r.bad.slice(0, 10), coverage: prices.coverage(db) });
  } else if (cmd === 'import-stores') {
    const prog = (o) => console.error('  filings ' + o.filings.seen + ' media ' + o.media.seen + ' events ' + (o.filings.events + o.media.events));
    if (rest.includes('--dry-run')) {
      const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'eventdb-dry-'));
      const copy = path.join(tmp, 'dry.db');
      db.exec("VACUUM INTO '" + copy.replace(/'/g, "''") + "'");
      const d2 = dbm.open(copy);
      try { out({ dryRun: true, scratch: copy, ...stores.importStores(d2, ROOT, { onProgress: prog }), eventsAfter: dbm.counts(d2).event }); } finally { d2.close(); }
    } else {
      const run = Number(db.prepare("INSERT INTO ingest_run (kind, started_at) VALUES ('stores', ?)").run(dbm.nowIst()).lastInsertRowid);
      const r = stores.importStores(db, ROOT, { onProgress: prog });
      db.prepare('UPDATE ingest_run SET ended_at = ?, seen = ?, inserted = ?, duplicates = ?, errors = ?, note = ? WHERE run_id = ?')
        .run(dbm.nowIst(), r.filings.seen + r.media.seen, r.filings.events + r.media.events, r.filings.duplicates + r.media.duplicates, r.badLines, JSON.stringify({ filings: r.filings, media: r.media }), run);
      out({ ...r, counts: dbm.counts(db) });
    }
  } else if (cmd === 'study') out(study.computeAll(db));
  else if (cmd === 'board') out(board.write(db, path.join(ROOT, 'public', 'event-board.json')));
  else if (cmd === 'card') { if (!rest[0]) throw new Error('card needs a SYMBOL'); out(study.summary(db, rest[0])); }
  else if (cmd === 'backup') { const to = flag('--to'); if (!to) throw new Error('backup needs --to <folder> (an owner-approved location)'); out(bak.backupTo(db, to)); }
  else if (cmd === 'restore-test') { if (!rest[0]) throw new Error('restore-test needs the backup file'); out(bak.restoreTest(db, rest[0])); }
  else throw new Error('unknown command: ' + cmd);
} catch (e) { console.error('event-db: ' + e.message); process.exitCode = 1; } finally { db.close(); }
