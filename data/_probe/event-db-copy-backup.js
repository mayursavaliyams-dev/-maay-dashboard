'use strict';
// Copy an already-verified backup file to a second owner-approved folder, prove the copy by hash, and log it.
// usage: node data/_probe/event-db-copy-backup.js <verifiedBackupFile> <destFolder>
const fs = require('fs');
const path = require('path');
const dbm = require(path.join(__dirname, '..', '..', 'event-db', 'db'));
const bak = require(path.join(__dirname, '..', '..', 'event-db', 'backup'));
const [src, destDir] = process.argv.slice(2);
if (!src || !destDir) { console.error('need <backupFile> <destFolder>'); process.exit(1); }
const db = dbm.open();
try {
  const row = db.prepare('SELECT backup_id, sha256, verified_at FROM backup_log WHERE file_path = ? ORDER BY backup_id DESC LIMIT 1').get(src);
  if (!row || !row.verified_at) throw new Error('source is not a logged, verified backup');
  fs.mkdirSync(destDir, { recursive: true });
  const dest = path.join(destDir, path.basename(src));
  if (fs.existsSync(dest)) throw new Error('refusing to overwrite ' + dest);
  fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL);
  const sha = bak.fileSha256(dest);
  const ok = sha === row.sha256;
  const id = Number(db.prepare('INSERT INTO backup_log (made_at, file_path, size_bytes, sha256, verified_at, note) VALUES (?, ?, ?, ?, ?, ?)')
    .run(dbm.nowIst(), dest, fs.statSync(dest).size, sha, ok ? dbm.nowIst() : null,
      ok ? `second copy of backup ${row.backup_id}: hash equal` : `second copy of backup ${row.backup_id}: HASH DIFFERS`).lastInsertRowid);
  console.log(JSON.stringify({ backupId: id, dest, size: fs.statSync(dest).size, sha256: sha, hashEqual: ok }, null, 1));
  if (!ok) process.exitCode = 1;
} catch (e) { console.error('copy-backup: ' + e.message); process.exitCode = 1; } finally { db.close(); }
