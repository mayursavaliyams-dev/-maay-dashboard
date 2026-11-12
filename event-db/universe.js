'use strict';
/**
 * event-db/universe.js — import the dated F&O eligibility snapshots the bot already holds
 * (data/fo-eligibility/<day>.json, written by fo-eligibility.js from NSE fo_mktlots.csv) into the database.
 * Reads local files only. Stocks and indices stay separate. The count is whatever the file holds.
 */
const fs = require('fs');
const path = require('path');
const { tx, nowIst, toIst, sha256 } = require('./db');

function symbolId(db, sym, name = null) {
  const s = String(sym || '').trim().toUpperCase();
  if (!s) throw new Error('empty symbol');
  const row = db.prepare('SELECT symbol_id, company_name FROM symbol WHERE nse_symbol = ?').get(s);
  if (row) {
    if (name && !row.company_name) db.prepare('UPDATE symbol SET company_name = ? WHERE symbol_id = ?').run(name, row.symbol_id);
    return row.symbol_id;
  }
  return Number(db.prepare('INSERT INTO symbol (nse_symbol, company_name, created_at) VALUES (?, ?, ?)').run(s, name, nowIst()).lastInsertRowid);
}

/** one snapshot object -> rows. Idempotent: same day + same content = no new rows. */
function importSnapshot(db, snap, { names = {} } = {}) {
  if (!snap || !/^\d{4}-\d{2}-\d{2}$/.test(String(snap.day)) || !snap.symbols || typeof snap.symbols !== 'object') {
    return { ok: false, reason: 'MALFORMED_SNAPSHOT' };
  }
  const stocks = Object.keys(snap.symbols).sort();
  const indices = (Array.isArray(snap.indices) ? snap.indices : []).map(String).sort();
  if (!stocks.length) return { ok: false, reason: 'EMPTY_SNAPSHOT' };
  const content = sha256(JSON.stringify({ stocks: stocks.map((s) => [s, snap.symbols[s] && snap.symbols[s].lot]), indices }));
  const had = db.prepare('SELECT snapshot_id FROM universe_snapshot WHERE snapshot_day = ? AND content_sha256 = ?').get(snap.day, content);
  if (had) return { ok: true, isNew: false, snapshotId: had.snapshot_id, stocks: stocks.length, indices: indices.length };
  return tx(db, () => {
    const id = Number(db.prepare(`INSERT INTO universe_snapshot
      (snapshot_day, fetched_at, source_url, content_sha256, stock_count, index_count, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(snap.day, toIst(snap.fetchedAt), (snap.source && snap.source.lots) || null, content, stocks.length, indices.length, nowIst()).lastInsertRowid);
    const ins = db.prepare('INSERT INTO universe_member (snapshot_id, symbol_id, segment, lot_size) VALUES (?, ?, ?, ?)');
    for (const s of stocks) {
      const lot = Number(snap.symbols[s] && snap.symbols[s].lot);
      ins.run(id, symbolId(db, s, names[s] || null), 'STOCK', Number.isFinite(lot) && lot > 0 ? lot : null);
    }
    for (const s of indices) ins.run(id, symbolId(db, s), 'INDEX', null);
    return { ok: true, isNew: true, snapshotId: id, stocks: stocks.length, indices: indices.length };
  });
}

function importDir(db, dir, opts = {}) {
  const out = { files: 0, added: 0, unchanged: 0, bad: [] };
  for (const f of fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort()) {
    out.files++;
    let snap; try { snap = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { out.bad.push({ file: f, reason: 'UNREADABLE_JSON' }); continue; }
    const r = importSnapshot(db, snap, opts);
    if (!r.ok) out.bad.push({ file: f, reason: r.reason }); else if (r.isNew) out.added++; else out.unchanged++;
  }
  return out;
}

/** YES / NO / UNKNOWN — was the symbol a STOCK member in the latest snapshot on or before `day`? */
function inFnoOn(db, sym, day) {
  if (!day) return 'UNKNOWN';
  const snap = db.prepare('SELECT snapshot_id FROM universe_snapshot WHERE snapshot_day <= ? ORDER BY snapshot_day DESC, snapshot_id DESC LIMIT 1').get(day);
  if (!snap) {
    /* No lot-file snapshot that old. The NSE_BHAV price file of a day lists ONLY stocks that had a stock future
       that day, so the nearest session at or before `day` (within 7 days) answers it; otherwise UNKNOWN, not guessed. */
    const sess = db.prepare("SELECT MAX(trade_date) AS d FROM trading_day WHERE trade_date <= ? AND source = 'NSE_BHAV'").get(day);
    if (!sess || !sess.d || (Date.parse(day) - Date.parse(sess.d)) > 7 * 86400e3) return 'UNKNOWN';
    const p = db.prepare(`SELECT 1 AS x FROM price_daily p JOIN symbol s ON s.symbol_id = p.symbol_id
      WHERE p.trade_date = ? AND p.source = 'NSE_BHAV' AND s.nse_symbol = ?`).get(sess.d, String(sym).toUpperCase());
    return p ? 'YES' : 'NO';
  }
  const m = db.prepare(`SELECT 1 AS x FROM universe_member m JOIN symbol s ON s.symbol_id = m.symbol_id
    WHERE m.snapshot_id = ? AND s.nse_symbol = ? AND m.segment = 'STOCK'`).get(snap.snapshot_id, String(sym).toUpperCase());
  return m ? 'YES' : 'NO';
}

function latest(db) {
  const s = db.prepare('SELECT * FROM universe_snapshot ORDER BY snapshot_day DESC, snapshot_id DESC LIMIT 1').get();
  const first = db.prepare('SELECT MIN(snapshot_day) AS d, COUNT(*) AS n FROM universe_snapshot').get();
  return { latest: s || null, firstDay: first.d, snapshots: first.n };
}

module.exports = { symbolId, importSnapshot, importDir, inFnoOn, latest };
