'use strict';
/**
 * event-db/backup.js — make a consistent copy of the database, PROVE the copy, and PROVE a restore.
 * "Backup made" and "restore worked" are two different facts and are logged separately.
 *  - backupTo(): SQLite `VACUUM INTO` (a consistent snapshot even while the bot writes), then sha256 + integrity
 *    check + table counts compared with the live file
 *  - restoreTest(): copies the backup to a scratch folder, opens THAT copy, runs integrity + counts
 * Nothing is ever deleted here. The destination folder is the caller's choice (owner-approved location only).
 * Not encrypted in v1: encryption needs an owner decision on where the key lives.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const dbm = require('./db');

function fileSha256(file) {
  const h = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'r');
  try { const buf = Buffer.alloc(1 << 20); let n; while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); }
  return h.digest('hex');
}

function inspect(file) {
  const db = dbm.open(file, { readOnly: true });
  try {
    const integrity = db.prepare('PRAGMA integrity_check').get();
    return { integrity: Object.values(integrity)[0], counts: dbm.counts(db) };
  } finally { db.close(); }
}

const sameCounts = (a, b) => dbm.TABLES.every((t) => t === 'backup_log' || a[t] === b[t]);

function backupTo(db, destDir, { now = new Date() } = {}) {
  if (!destDir) throw new Error('backup needs a destination folder');
  fs.mkdirSync(destDir, { recursive: true });
  const stamp = dbm.toIst(now).replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const file = path.join(destDir, `events-${stamp}.db`);
  if (fs.existsSync(file)) throw new Error('backup file already exists, refusing to overwrite: ' + file);
  const live = dbm.counts(db);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const size = fs.statSync(file).size;
  const sha = fileSha256(file);
  const seen = inspect(file);
  const ok = seen.integrity === 'ok' && sameCounts(seen.counts, live);
  const id = Number(db.prepare('INSERT INTO backup_log (made_at, file_path, size_bytes, sha256, verified_at, note) VALUES (?, ?, ?, ?, ?, ?)')
    .run(dbm.nowIst(), file, size, sha, ok ? dbm.nowIst() : null, ok ? 'copy verified: integrity ok, counts equal' : `copy NOT verified: integrity=${seen.integrity}`).lastInsertRowid);
  return { backupId: id, file, size, sha256: sha, verified: ok, counts: seen.counts };
}

/** restore the backup into a scratch folder and check it there. The live database is not touched. */
function restoreTest(db, backupFile, { scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'eventdb-restore-')) } = {}) {
  const row = db.prepare('SELECT backup_id, sha256 FROM backup_log WHERE file_path = ? ORDER BY backup_id DESC LIMIT 1').get(backupFile);
  const out = { backupFile, scratch, ok: false, reason: null };
  try {
    if (!fs.existsSync(backupFile)) throw new Error('backup file is missing');
    const sha = fileSha256(backupFile);
    if (row && row.sha256 && row.sha256 !== sha) throw new Error('backup file hash differs from the logged hash');
    const copy = path.join(scratch, 'restored.db');
    fs.copyFileSync(backupFile, copy);
    const seen = inspect(copy);
    if (seen.integrity !== 'ok') throw new Error('restored copy fails the integrity check: ' + seen.integrity);
    const sample = dbm.open(copy, { readOnly: true });
    try { out.sample = { symbols: sample.prepare('SELECT COUNT(*) AS n FROM symbol').get().n, schema: sample.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value }; } finally { sample.close(); }
    out.counts = seen.counts; out.ok = true;
  } catch (e) { out.reason = e.message; }
  if (row) db.prepare('UPDATE backup_log SET restore_tested_at = ?, restore_ok = ?, note = ? WHERE backup_id = ?')
    .run(dbm.nowIst(), out.ok ? 1 : 0, out.ok ? 'restore test passed in ' + scratch : 'restore test FAILED: ' + out.reason, row.backup_id);
  return out;
}

/** free space on the volume that holds `p`, in bytes; null when the platform cannot say */
function freeBytes(p) {
  try { const s = fs.statfsSync(p); return Number(s.bavail) * Number(s.bsize); } catch (_) { return null; }
}

module.exports = { backupTo, restoreTest, fileSha256, inspect, freeBytes };
