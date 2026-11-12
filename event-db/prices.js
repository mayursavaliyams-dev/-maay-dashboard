'use strict';
/**
 * event-db/prices.js — load the daily equity closes the bot's own downloader (bt-bhav-equity.js) wrote to
 * bt-data/bhav-equity/eq-YYYYMMDD.csv.gz into price_daily + trading_day. Local files only.
 *
 *  - prices are RAW exactly as NSE publishes them (prevClose is NOT adjusted for splits / bonuses)
 *  - a file holds only the stocks that had a stock future THAT day, so a row is also evidence of F&O membership
 *    on that date (used by universe.inFnoOn when no lot-file snapshot that old is held)
 *  - the trading calendar is derived from the files: a day with a file is a session
 *  - a suspicious raw jump is recorded as an UNREVIEWED corporate-action SUSPECT so the study excludes that
 *    window instead of reporting a fake move. A suspect is not a finding; review can clear it.
 *  - loading is idempotent: a day already loaded is skipped; nothing is ever deleted
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { tx, nowIst } = require('./db');
const { symbolId } = require('./universe');

const SOURCE = 'NSE_BHAV';
const SUSPECT_GAP = 0.20;        // |close / prevClose - 1| at or above this on raw prices
const num = (v) => { const x = Number(String(v == null ? '' : v).trim()); return Number.isFinite(x) ? x : null; };

function parseFile(file) {
  const lines = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').split(/\r?\n/).filter(Boolean);
  const head = lines[0].split(',');
  const ix = (k) => head.indexOf(k);
  const need = ['date', 'sym', 'open', 'high', 'low', 'close', 'prevClose', 'vol'];
  if (need.some((k) => ix(k) < 0)) throw new Error('unexpected header in ' + path.basename(file));
  const rows = [];
  for (const l of lines.slice(1)) {
    const c = l.split(',');
    const close = num(c[ix('close')]);
    if (!c[ix('sym')] || !(close > 0)) continue;            // a row without a usable close is not stored
    rows.push({ date: c[ix('date')], sym: c[ix('sym')].trim().toUpperCase(), open: num(c[ix('open')]), high: num(c[ix('high')]), low: num(c[ix('low')]),
      close, prevClose: num(c[ix('prevClose')]), vol: num(c[ix('vol')]) });
  }
  return rows;
}

function loadFile(db, file, cache = new Map()) {
  const m = /^eq-(\d{4})(\d{2})(\d{2})\.csv\.gz$/.exec(path.basename(file));
  if (!m) return { status: 'SKIPPED_NAME' };
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  if (db.prepare('SELECT 1 AS x FROM trading_day WHERE trade_date = ? AND source = ?').get(day, SOURCE)) return { status: 'ALREADY_LOADED', day };
  let rows; try { rows = parseFile(file); } catch (e) { return { status: 'UNREADABLE', day, why: e.message }; }
  rows = rows.filter((r) => r.date === day);
  if (!rows.length) return { status: 'EMPTY', day };
  const dow = new Date(day + 'T00:00:00Z').getUTCDay();
  return tx(db, () => {
    db.prepare('INSERT OR IGNORE INTO trading_day (trade_date, session_type, source) VALUES (?, ?, ?)').run(day, dow === 0 || dow === 6 ? 'SPECIAL' : 'REGULAR', SOURCE);
    const ins = db.prepare(`INSERT OR IGNORE INTO price_daily (symbol_id, trade_date, open, high, low, close, prev_close, volume, source, quality, source_ref, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OFFICIAL_EOD', ?, ?)`);
    const ca = db.prepare(`INSERT OR IGNORE INTO corporate_action (symbol_id, ex_date, kind, ratio_text, price_factor, reviewed, source_url) VALUES (?, ?, 'SUSPECT_RAW_GAP', ?, NULL, 0, ?)`);
    const now = nowIst(); let suspects = 0;
    for (const r of rows) {
      let sid = cache.get(r.sym); if (!sid) { sid = symbolId(db, r.sym); cache.set(r.sym, sid); }
      ins.run(sid, day, r.open, r.high, r.low, r.close, r.prevClose, r.vol, SOURCE, path.basename(file), now);
      if (r.prevClose > 0 && Math.abs(r.close / r.prevClose - 1) >= SUSPECT_GAP) {
        ca.run(sid, day, `raw close/prevClose = ${(r.close / r.prevClose).toFixed(4)} (unreviewed; may be a split/bonus or a real move)`, path.basename(file)); suspects++;
      }
    }
    return { status: 'LOADED', day, rows: rows.length, suspects };
  });
}

function loadDir(db, dir, { onProgress = null } = {}) {
  const out = { files: 0, loaded: 0, already: 0, rows: 0, suspects: 0, bad: [] };
  if (!fs.existsSync(dir)) return { ...out, missingDir: true };
  const cache = new Map();
  const files = fs.readdirSync(dir).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).sort();
  for (const f of files) {
    out.files++;
    const r = loadFile(db, path.join(dir, f), cache);
    if (r.status === 'LOADED') { out.loaded++; out.rows += r.rows; out.suspects += r.suspects; }
    else if (r.status === 'ALREADY_LOADED') out.already++;
    else out.bad.push({ file: f, status: r.status, why: r.why || null });
    if (onProgress && out.files % 250 === 0) onProgress(out);
  }
  return out;
}

function coverage(db) {
  const p = db.prepare('SELECT MIN(trade_date) AS first, MAX(trade_date) AS last, COUNT(*) AS rows, COUNT(DISTINCT symbol_id) AS symbols FROM price_daily WHERE source = ?').get(SOURCE);
  const d = db.prepare("SELECT COUNT(*) AS sessions, SUM(session_type = 'SPECIAL') AS special FROM trading_day").get();
  const s = db.prepare("SELECT COUNT(*) AS n FROM corporate_action WHERE kind = 'SUSPECT_RAW_GAP' AND reviewed = 0").get();
  return { ...p, sessions: d.sessions, specialSessions: d.special || 0, unreviewedSuspects: s.n };
}

module.exports = { loadFile, loadDir, parseFile, coverage, SOURCE, SUSPECT_GAP };
