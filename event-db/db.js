'use strict';
/**
 * event-db/db.js — open the F&O event database (SQLite via the built-in node:sqlite, same as ema-x-store).
 * Research / paper only. No network, no broker call, no order path in this folder.
 *
 * File: env EVENT_DB_FILE, else <repo>/data/events/events.db. A test must always pass its own temp file.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SCHEMA_VERSION = 1;
const DEFAULT_FILE = process.env.EVENT_DB_FILE || path.join(__dirname, '..', 'data', 'events', 'events.db');
const IST_MS = 5.5 * 3600e3;

function sqlite() {
  const orig = process.emitWarning;
  process.emitWarning = (w, ...a) => { if (String(w && w.message ? w.message : w).includes('SQLite')) return; return orig.call(process, w, ...a); };
  try { return require('node:sqlite'); } finally { process.emitWarning = orig; }
}

/** ISO instant -> "YYYY-MM-DDTHH:MM:SS+05:30"; null stays null; unreadable -> null */
function toIst(v) {
  if (v == null || v === '') return null;
  const t = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v);
  if (!Number.isFinite(t)) return null;
  return new Date(t + IST_MS).toISOString().slice(0, 19) + '+05:30';
}
const nowIst = () => toIst(Date.now());
const istDay = (v) => { const s = toIst(v); return s ? s.slice(0, 10) : null; };
/** minutes after midnight IST, or null */
const istMinutes = (v) => { const s = toIst(v); return s ? Number(s.slice(11, 13)) * 60 + Number(s.slice(14, 16)) : null; };
const sha1 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function open(file = DEFAULT_FILE, { readOnly = false } = {}) {
  const { DatabaseSync } = sqlite();
  if (!readOnly) fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file, readOnly ? { readOnly: true } : {});
  db.exec('PRAGMA foreign_keys = ON');
  if (!readOnly) {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('schema_version');
    if (!row) {
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('schema_version', String(SCHEMA_VERSION));
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run('created_at', nowIst());
    } else if (Number(row.value) > SCHEMA_VERSION) {
      db.close();
      throw new Error(`event-db: file is schema v${row.value}, this code knows v${SCHEMA_VERSION} — refusing to open for write`);
    }
  }
  return db;
}

/** run fn inside one transaction; any throw rolls everything back */
function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const out = fn(); db.exec('COMMIT'); return out; } catch (e) { try { db.exec('ROLLBACK'); } catch (_) { /* already closed */ } throw e; }
}

const TABLES = ['symbol', 'symbol_alias', 'universe_snapshot', 'universe_member', 'source_item', 'event', 'event_source',
  'event_revision', 'trading_day', 'price_daily', 'corporate_action', 'calc_version', 'study_result', 'ingest_run', 'backup_log'];

function counts(db) {
  const out = {};
  for (const t of TABLES) out[t] = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  return out;
}

module.exports = { open, tx, counts, toIst, nowIst, istDay, istMinutes, sha1, sha256, DEFAULT_FILE, SCHEMA_VERSION, TABLES };
