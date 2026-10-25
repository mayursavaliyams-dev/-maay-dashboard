'use strict';
/**
 * ema-x-store — the EMA CROSS ALERT SYSTEM's database.
 *
 * SQLite through Node's own `node:sqlite` (no package to install). A Node without it (older
 * than 22.13, or without --experimental-sqlite) gets the SAME tables as JSONL files in the same
 * folder, so nothing else changes — and moving to PostgreSQL later means replacing this file
 * only. Every query uses placeholders (?), never text glued together.
 *
 * The one rule that matters here: a signal key is written ONCE. `addSignal` answers false for a
 * key already there, so a reconnect, a refresh or a restart can never alert the same cross twice.
 */
const fs = require('fs');
const path = require('path');

const TABLES = {
  instruments: 'key TEXT PRIMARY KEY, symbol TEXT, underlying TEXT, expiry TEXT, strike REAL, type TEXT, segment TEXT, dhan_id TEXT, upstox_key TEXT, lot REAL, updated_at INTEGER',
  candles: 'key TEXT, tf INTEGER, start INTEGER, end_ts INTEGER, o REAL, h REAL, l REAL, c REAL, v REAL, provider TEXT, exact INTEGER, PRIMARY KEY (key, tf, start)',
  ema_values: 'key TEXT, tf INTEGER, start INTEGER, ema9 REAL, ema21 REAL, ema50 REAL, ema80 REAL, ema100 REAL, ema200 REAL, PRIMARY KEY (key, tf, start)',
  signals: 'signal_key TEXT PRIMARY KEY, day TEXT, symbol TEXT, instrument_key TEXT, exchange TEXT, provider TEXT, tf INTEGER, pair TEXT, direction TEXT, status TEXT, candle_start INTEGER, candle_end INTEGER, o REAL, h REAL, l REAL, c REAL, v REAL, ema9 REAL, ema21 REAL, ema50 REAL, ema80 REAL, ema100 REAL, ema200 REAL, prev_fast REAL, prev_slow REAL, cur_fast REAL, cur_slow REAL, trend TEXT, quality TEXT, last_tick_at INTEGER, finalized_at INTEGER, ema_at INTEGER, detected_at INTEGER, alerted_at INTEGER, screenshot TEXT, meta TEXT, outcome TEXT',
  alerts: 'id INTEGER PRIMARY KEY AUTOINCREMENT, signal_key TEXT, channel TEXT, sent_at INTEGER, ok INTEGER, error TEXT',
  broker_connections: 'id INTEGER PRIMARY KEY AUTOINCREMENT, provider TEXT, at INTEGER, live INTEGER, subscribed INTEGER, last_tick_at INTEGER, reconnects INTEGER, note TEXT',
  watchlists: 'name TEXT, key TEXT, PRIMARY KEY (name, key)',
  settings: 'k TEXT PRIMARY KEY, v TEXT',
  system_logs: 'id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER, level TEXT, what TEXT, detail TEXT',
};
const SIGNAL_COLS = TABLES.signals.split(',').map((s) => s.trim().split(' ')[0]);

// T46 (PERF-DEBT tier-4): name every silent catch — count it, log first occurrence + at most one per 10 min, keep the fallback.
const _catchNotes = Object.create(null);
function _noteCatch(tag, e, fallback) {
  const m = _catchNotes[tag] || (_catchNotes[tag] = { n: 0, last: 0 });
  m.n++;
  const now = Date.now();
  if (now - m.last > 600000) {
    m.last = now;
    console.warn('[ema-x-store] ' + tag + ' (' + (e && e.message || String(e)) + ') — ' + (fallback || 'kept') + ', n=' + m.n);
  }
}

module.exports._catchNotes = _catchNotes;  // test-observable; the store keeps its fallbacks

function sqliteOrNull() {
  try {
    const orig = process.emitWarning;
    process.emitWarning = (w, ...a) => { if (String(w && w.message ? w.message : w).includes('SQLite')) return; return orig.call(process, w, ...a); };
    try { return require('node:sqlite'); } finally { process.emitWarning = orig; }
  } catch (_) { return null; }
}

class Store {
  constructor(dir, { forceJsonl = false } = {}) {
    this.dir = dir; fs.mkdirSync(dir, { recursive: true });
    const SQ = forceJsonl ? null : sqliteOrNull();
    if (SQ && SQ.DatabaseSync) {
      this.kind = 'sqlite';
      this.db = new SQ.DatabaseSync(path.join(dir, 'ema-x.db'));
      try { this.db.exec('PRAGMA journal_mode = WAL'); } catch (e) { _noteCatch('pragma-wal', e, 'journal mode kept as-is'); }
      for (const [t, cols] of Object.entries(TABLES)) this.db.exec(`CREATE TABLE IF NOT EXISTS ${t} (${cols})`);
      this.db.exec('CREATE INDEX IF NOT EXISTS signals_day ON signals (day, candle_start)');
      for (const [t, col] of [['signals', 'ema100 REAL'], ['ema_values', 'ema100 REAL'], ['signals', 'outcome TEXT']]) { try { this.db.exec(`ALTER TABLE ${t} ADD COLUMN ${col}`); } catch (e) { _noteCatch('alter-add-column', e, 'column already present'); } }   // T46: named; 02-10: EMA 100 + alert outcome (older files lack the columns)
    } else {
      this.kind = 'jsonl';
      this.keys = new Set(); this.sig = [];
      for (const r of this._read('signals')) { if (!this.keys.has(r.signal_key)) { this.keys.add(r.signal_key); this.sig.push(r); } }
      const byKey = new Map(this.sig.map((r) => [r.signal_key, r]));
      for (const u of this._read('signals_updates')) { const r = byKey.get(u.signal_key); if (r) Object.assign(r, u); }   // outcome / alert time written after the signal
      this.set = new Map(this._read('settings').map((r) => [r.k, r.v]));
    }
  }
  _file(t) { return path.join(this.dir, `${t}.jsonl`); }
  _read(t) { try { return fs.readFileSync(this._file(t), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { return []; } }
  _append(t, row) { fs.appendFileSync(this._file(t), JSON.stringify(row) + '\n'); }

  /** many writes as one transaction (2940 contracts can cross in one candle) — nested calls join the outer one */
  tx(fn) {
    if (this.kind !== 'sqlite' || this._txDepth) { this._txDepth = (this._txDepth || 0) + 1; try { return fn(); } finally { this._txDepth--; } }
    this._txDepth = 1; this.db.exec('BEGIN');
    try { const v = fn(); this.db.exec('COMMIT'); return v; }
    catch (e) { try { this.db.exec('ROLLBACK'); } catch (e2) { _noteCatch('tx-rollback', e2, 'transaction left for next statement'); } throw e; }
    finally { this._txDepth = 0; }
  }
  counts(day) {
    if (this.kind === 'sqlite') {
      const out = { BUY: 0, SELL: 0, HISTORY: 0, WEAK: 0, total: 0 };
      for (const r of this.db.prepare('SELECT status, direction, COUNT(*) n FROM signals WHERE day = ? GROUP BY status, direction').all(day)) {
        out.total += r.n; if (r.status === 'HISTORY') out.HISTORY += r.n; else if (r.status === 'WEAK') out.WEAK = (out.WEAK || 0) + r.n; else out[r.direction] = (out[r.direction] || 0) + r.n;
      }
      return out;
    }
    const rows = this.sig.filter((r) => r.day === day), out = { BUY: 0, SELL: 0, HISTORY: 0, WEAK: 0, total: rows.length };
    for (const r of rows) { if (r.status === 'HISTORY') out.HISTORY++; else if (r.status === 'WEAK') out.WEAK = (out.WEAK || 0) + 1; else out[r.direction] = (out[r.direction] || 0) + 1; }
    return out;
  }
  /** every day that has signals, newest first — old signals are never deleted (owner, 02-10: "old signals must stay saved") */
  days(limit = 400) {
    const add = (m, r) => { const d = m.get(r.day) || { day: r.day, total: 0, CONFIRMED: 0, WEAK: 0, HISTORY: 0, BUY: 0, SELL: 0 }; d.total += r.n; d[r.status] = (d[r.status] || 0) + r.n; d[r.direction] = (d[r.direction] || 0) + r.n; m.set(r.day, d); };
    const m = new Map();
    if (this.kind === 'sqlite') for (const r of this.db.prepare('SELECT day, status, direction, COUNT(*) n FROM signals GROUP BY day, status, direction').all()) add(m, r);
    else for (const r of this.sig) add(m, { day: r.day, status: r.status, direction: r.direction, n: 1 });
    return [...m.values()].sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, limit);
  }
  getSignal(key) {
    if (this.kind === 'sqlite') { const r = this.db.prepare('SELECT * FROM signals WHERE signal_key = ?').get(key); return r ? { ...r, quality: r.quality ? JSON.parse(r.quality) : null, meta: r.meta ? JSON.parse(r.meta) : null, outcome: r.outcome ? JSON.parse(r.outcome) : null } : null; }
    return this.signals({ limit: 1e9 }).find((r) => r.signal_key === key) || null;
  }
  /** filtered list for the dashboard table */
  query({ day, dir = null, status = null, q = null, limit = 500 } = {}) {
    if (this.kind === 'sqlite') {
      const w = ['day = ?'], a = [day];
      if (dir) { w.push('direction = ?'); a.push(dir); }
      if (status) { w.push('status = ?'); a.push(status); }
      if (q) { w.push('symbol LIKE ?'); a.push(String(q).toUpperCase() + '%'); }
      a.push(limit);
      return this.db.prepare(`SELECT * FROM signals WHERE ${w.join(' AND ')} ORDER BY candle_start DESC, symbol LIMIT ?`).all(...a).map((r) => ({ ...r, quality: r.quality ? JSON.parse(r.quality) : null, meta: r.meta ? JSON.parse(r.meta) : null, outcome: r.outcome ? JSON.parse(r.outcome) : null }));
    }
    return this.signals({ day, limit: 1e9 }).filter((r) => (!dir || r.direction === dir) && (!status || r.status === status) && (!q || String(r.symbol).startsWith(String(q).toUpperCase()))).slice(0, limit);
  }
  hasSignal(key) {
    if (this.kind === 'sqlite') return !!this.db.prepare('SELECT 1 FROM signals WHERE signal_key = ?').get(key);
    return this.keys.has(key);
  }
  /** true = new signal written; false = this key was already there (never alert it again) */
  addSignal(rec) {
    const row = {}; for (const c of SIGNAL_COLS) row[c] = rec[c] === undefined ? null : (typeof rec[c] === 'object' && rec[c] !== null ? JSON.stringify(rec[c]) : rec[c]);
    if (this.kind === 'sqlite') {
      const r = this.db.prepare(`INSERT OR IGNORE INTO signals (${SIGNAL_COLS.join(',')}) VALUES (${SIGNAL_COLS.map(() => '?').join(',')})`).run(...SIGNAL_COLS.map((c) => row[c]));
      return Number(r.changes) === 1;
    }
    if (this.keys.has(row.signal_key)) return false;
    this.keys.add(row.signal_key); this.sig.push(row); this._append('signals', row); return true;
  }
  updateSignal(key, fields) {
    const cols = Object.keys(fields).filter((c) => SIGNAL_COLS.includes(c) && c !== 'signal_key'); if (!cols.length) return;
    fields = Object.fromEntries(cols.map((c) => [c, fields[c] !== null && typeof fields[c] === 'object' ? JSON.stringify(fields[c]) : fields[c]]));
    if (this.kind === 'sqlite') { this.db.prepare(`UPDATE signals SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE signal_key = ?`).run(...cols.map((c) => fields[c]), key); return; }
    const r = this.sig.find((x) => x.signal_key === key); if (!r) return;
    for (const c of cols) r[c] = fields[c];
    this._append('signals_updates', { signal_key: key, ...fields });
  }
  signals({ day = null, limit = 500 } = {}) {
    const parse = (r) => ({ ...r, quality: r.quality ? JSON.parse(r.quality) : null, meta: r.meta ? JSON.parse(r.meta) : null, outcome: r.outcome ? JSON.parse(r.outcome) : null });
    if (this.kind === 'sqlite') {
      const rows = day ? this.db.prepare('SELECT * FROM signals WHERE day = ? ORDER BY candle_start DESC, symbol LIMIT ?').all(day, limit)
                       : this.db.prepare('SELECT * FROM signals ORDER BY candle_start DESC LIMIT ?').all(limit);
      return rows.map((r) => parse({ ...r }));
    }
    const upd = new Map(); for (const u of this._read('signals_updates')) upd.set(u.signal_key, { ...(upd.get(u.signal_key) || {}), ...u });
    return this.sig.filter((r) => !day || r.day === day).map((r) => parse({ ...r, ...(upd.get(r.signal_key) || {}) }))
      .sort((a, b) => b.candle_start - a.candle_start).slice(0, limit);
  }
  addAlert(a) {
    if (this.kind === 'sqlite') this.db.prepare('INSERT INTO alerts (signal_key, channel, sent_at, ok, error) VALUES (?, ?, ?, ?, ?)').run(a.signal_key, a.channel, a.sent_at, a.ok ? 1 : 0, a.error || null);
    else this._append('alerts', a);
  }
  upsert(table, row) {
    const cols = Object.keys(row);
    if (this.kind === 'sqlite') this.db.prepare(`INSERT OR REPLACE INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c]));
    else this._append(table, row);
  }
  getSetting(k, dflt = null) {
    if (this.kind === 'sqlite') { const r = this.db.prepare('SELECT v FROM settings WHERE k = ?').get(k); return r ? JSON.parse(r.v) : dflt; }
    return this.set.has(k) ? JSON.parse(this.set.get(k)) : dflt;
  }
  setSetting(k, v) {
    const s = JSON.stringify(v);
    if (this.kind === 'sqlite') this.db.prepare('INSERT OR REPLACE INTO settings (k, v) VALUES (?, ?)').run(k, s);
    else { this.set.set(k, s); this._append('settings', { k, v: s }); }
  }
  log(level, what, detail) {
    const row = { at: Date.now(), level, what, detail: detail === undefined ? null : typeof detail === 'string' ? detail : JSON.stringify(detail) };
    try { if (this.kind === 'sqlite') this.db.prepare('INSERT INTO system_logs (at, level, what, detail) VALUES (?, ?, ?, ?)').run(row.at, row.level, row.what, row.detail); else this._append('system_logs', row); } catch (e) { _noteCatch('system-log-write', e, 'log row dropped'); }
  }
  logs(limit = 50) {
    if (this.kind === 'sqlite') return this.db.prepare('SELECT * FROM system_logs ORDER BY id DESC LIMIT ?').all(limit).map((r) => ({ ...r }));
    return this._read('system_logs').slice(-limit).reverse();
  }
  close() { try { if (this.db) this.db.close(); } catch (e) { _noteCatch('db-close', e, 'process exit still clean'); } }
}

module.exports = { Store, TABLES, SIGNAL_COLS };
