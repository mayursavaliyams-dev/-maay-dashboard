'use strict';
/**
 * event-db/board.js — one read-only JSON snapshot of the event database for the static page
 * public/event-board.html. The page polls this file only; nothing here calls a network or writes to the database.
 * Missing values stay null. Medians need RULES.minSampleForMedian clean events, else null + the count.
 */
const fs = require('fs');
const path = require('path');
const { nowIst, counts } = require('./db');
const study = require('./study');

const CLEAN = new Set(['COMPLETE_5', 'COMPLETE_3']);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);

function group(rows, minN) {
  const stat = (h) => {
    const ok = rows.filter((r) => (h === 3 ? CLEAN.has(r.status) : r.status === 'COMPLETE_5') && r['ret' + h] != null);
    const rets = ok.map((r) => r['ret' + h]);
    return { n: ok.length, median: ok.length >= minN ? r2(median(rets)) : null, up: ok.filter((r) => r['net' + h] === 'UP').length,
      strictUp: ok.filter((r) => r['strict' + h] === 'UP').length, strictDown: ok.filter((r) => r['strict' + h] === 'DOWN').length };
  };
  return { events: rows.length, d3: stat(3), d5: stat(5) };
}

function build(db) {
  const cid = study.calcId(db);
  const rows = db.prepare(`SELECT e.event_id AS id, s.nse_symbol AS sym, e.event_type AS type, e.legal_stage AS stage, e.headline, e.first_public_at AS at,
      e.verification, e.confidence, e.impact_score AS score, e.in_fno_at_event AS fno,
      r.status, r.exclusion_reason AS why, r.anchor_rule AS anchorRule, r.anchor_session AS anchor, r.pre_close AS pre, r.closes_json AS closes,
      r.ret3, r.ret5, r.strict3, r.strict5, r.side3, r.side5, r.net3, r.net5,
      (SELECT COUNT(*) FROM event_source x WHERE x.event_id = e.event_id) AS sources,
      (SELECT i.url FROM event_source x JOIN source_item i ON i.item_id = x.item_id WHERE x.event_id = e.event_id
         ORDER BY (x.role = 'ORIGINAL') DESC, (x.role = 'DISCOVERY') DESC, i.item_id LIMIT 1) AS url,
      (SELECT i.source_name FROM event_source x JOIN source_item i ON i.item_id = x.item_id WHERE x.event_id = e.event_id
         ORDER BY (x.role = 'ORIGINAL') DESC, (x.role = 'DISCOVERY') DESC, i.item_id LIMIT 1) AS sourceName
    FROM event e JOIN symbol s ON s.symbol_id = e.symbol_id
    LEFT JOIN study_result r ON r.event_id = e.event_id AND r.calc_id = ?
    ORDER BY e.first_public_at DESC, e.event_id DESC`).all(cid);
  const minN = study.RULES.minSampleForMedian;
  const by = (key) => { const m = new Map(); for (const r of rows) { const k = r[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(r); } return [...m.entries()].map(([k, v]) => ({ key: k, ...group(v, minN) })).sort((a, b) => b.events - a.events); };
  const statusCount = {}; for (const r of rows) { const k = r.status || 'NOT_COMPUTED'; statusCount[k] = (statusCount[k] || 0) + 1; }
  const price = db.prepare("SELECT MIN(trade_date) AS first, MAX(trade_date) AS last, COUNT(*) AS sessions FROM trading_day").get();
  const lastBackup = db.prepare('SELECT made_at, restore_ok FROM backup_log ORDER BY backup_id DESC LIMIT 1').get() || null;
  const lastImport = db.prepare("SELECT ended_at FROM ingest_run WHERE kind = 'stores' AND ended_at IS NOT NULL ORDER BY run_id DESC LIMIT 1").get() || null;
  const c = counts(db);
  return {
    v: 1, generatedAt: nowIst(), label: 'INFO_ONLY · research · underlying daily closes · not a forecast, not option P&L',
    rules: { name: study.RULES.name, version: study.RULES.version, minSampleForMedian: minN },
    counts: { events: c.event, sourceItems: c.source_item, symbolsWithEvents: new Set(rows.map((r) => r.sym)).size },
    verification: rows.reduce((m, r) => { m[r.verification] = (m[r.verification] || 0) + 1; return m; }, {}),
    status: statusCount, all: group(rows, minN), byType: by('type'), bySymbol: by('sym'),
    prices: { first: price.first, last: price.last, sessions: price.sessions },
    eventRange: { first: rows.length ? rows[rows.length - 1].at : null, last: rows.length ? rows[0].at : null },
    lastImportAt: lastImport && lastImport.ended_at, lastBackupAt: lastBackup && lastBackup.made_at, lastBackupRestoreOk: lastBackup ? lastBackup.restore_ok === 1 : null,
    events: rows.map((r) => ({ id: r.id, sym: r.sym, type: r.type, stage: r.stage === 'NA' ? null : r.stage, headline: r.headline, at: r.at, primary: r.verification === 'PRIMARY_VERIFIED',
      confidence: r.confidence, score: r.score, sources: r.sources, url: r.url, sourceName: r.sourceName, status: r.status || null, why: r.why || null,
      anchor: r.anchor || null, pre: r.pre == null ? null : r.pre, closes: r.closes ? JSON.parse(r.closes).map((x) => (x && typeof x === 'object' ? x.close : x)) : null,
      ret3: r2(r.ret3), ret5: r2(r.ret5), strict3: r.strict3, strict5: r.strict5, side3: r.side3, side5: r.side5 })),
  };
}

/** write atomically (temp file + rename) so the page never reads a half-written file */
function write(db, file) {
  const o = build(db);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(o));
  fs.renameSync(tmp, file);
  return { file, bytes: fs.statSync(file).size, events: o.events.length, generatedAt: o.generatedAt };
}

module.exports = { build, write };
