'use strict';

// Read-only historical inputs. No scanner, current universe, provider or credentials.
// loadInputs({ projectRoot, days }) -> { symbols, manifest, diagnostics }.
// symbols is keyed by ticker; rows use {t,o,h,l,c,v}; unknown evidence stays null.
// manifest paths are project-relative and include missing files with sha256:null.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const IST = 19800000;
const INDEX = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX', 'NIFTYNXT50']);
const record = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const symbolOK = (x) => typeof x === 'string' && /^[A-Z0-9][A-Z0-9&_.-]{0,63}$/.test(x) && !INDEX.has(x);
const dayOK = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x + 'T00:00:00Z')) && new Date(x + 'T00:00:00Z').toISOString().slice(0, 10) === x;
const istDay = (t) => Number.isFinite(new Date(t + IST).getTime()) ? new Date(t + IST).toISOString().slice(0, 10) : null;
const isoTime = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(x) && Number.isFinite(Date.parse(x));

function snapshotErrors(j, day) {
  const errors = [];
  if (!record(j)) return ['snapshot is not an object'];
  if (j.day !== day) errors.push('snapshot day differs from requested day');
  if (!isoTime(j.fetchedAt) || istDay(Date.parse(j.fetchedAt)) !== day) errors.push('fetchedAt is not a timestamp on the requested IST day');
  if (j.banDate !== day || j.banDateMatchesDay !== true) errors.push('ban date is not verified for requested day');
  if (!record(j.symbols) || Object.keys(j.symbols).length === 0) errors.push('dated membership is missing or empty');
  else for (const [symbol, value] of Object.entries(j.symbols)) {
    if (!symbolOK(symbol)) errors.push('invalid or index membership key');
    if (!record(value) || !Number.isSafeInteger(value.lot) || value.lot <= 0 || !/^(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)-\d{2}$/.test(value.lotMonth || '')) errors.push('invalid lot evidence for ' + symbol);
  }
  if (!Array.isArray(j.banned) || j.banned.some((s) => !symbolOK(s) || !record(j.symbols) || !Object.hasOwn(j.symbols, s)) || new Set(j.banned).size !== j.banned.length) errors.push('ban list is malformed or inconsistent with membership');
  if (!record(j.source) || typeof j.source.lots !== 'string' || !j.source.lots || typeof j.source.ban !== 'string' || !j.source.ban) errors.push('lot/ban source provenance is missing');
  return errors;
}

function cacheErrors(j, symbol) {
  const errors = [];
  if (!record(j)) return ['cache is not an object'];
  if (j.v !== 2 || j.vendor !== 'dhan' || j.key !== symbol) errors.push('cache version/vendor/key mismatch');
  if (!dayOK(j.lastDay) || !isoTime(j.savedAt)) errors.push('cache date metadata is invalid');
  if (!Array.isArray(j.rows)) return [...errors, 'rows is not an array'];
  let prior = -Infinity;
  let badRows = 0;
  for (const row of j.rows) {
    if (!Array.isArray(row) || row.length !== 6 || row.some((v) => typeof v !== 'number' || !Number.isFinite(v))) { badRows++; continue; }
    const [t, o, h, l, c, v] = row;
    if (!Number.isSafeInteger(t) || t <= 0 || t % 60000 !== 0 || t <= prior || !istDay(t) || o <= 0 || h <= 0 || l <= 0 || c <= 0 || h < Math.max(o, l, c) || l > Math.min(o, h, c) || v < 0 || (dayOK(j.lastDay) && istDay(t) > j.lastDay) || (isoTime(j.savedAt) && t + 60000 > Date.parse(j.savedAt))) badRows++;
    prior = t;
  }
  if (badRows) errors.push('invalid/duplicate/out-of-order row count: ' + badRows);
  return errors;
}

function loadInputs({ projectRoot, days } = {}) {
  if (typeof projectRoot !== 'string' || !projectRoot) throw new TypeError('projectRoot is required');
  if (!Array.isArray(days) || !days.length || days.some((d) => !dayOK(d)) || new Set(days).size !== days.length) throw new TypeError('days must be distinct YYYY-MM-DD calendar dates');
  const root = path.resolve(projectRoot);
  const orderedDays = [...days].sort();
  const manifest = [];
  const diagnostics = { status: 'COMPLETE_INPUTS', membership: [], caches: [], warnings: ['Historical caches do not prove live availability; coverage and signal validation belong to replay.', 'OFFICIAL_1M names the held Dhan REST cache provenance, not independent exchange verification.'] };
  function read(relative) {
    const file = path.join(root, relative);
    let before;
    try { before = fs.lstatSync(file); }
    catch (e) {
      manifest.push({ path: relative, sha256: null, bytes: null });
      return { error: e.code === 'ENOENT' ? 'MISSING' : 'UNREADABLE', reason: e.code || 'read failure' };
    }
    if (!before.isFile() || before.isSymbolicLink()) {
      manifest.push({ path: relative, sha256: null, bytes: null });
      return { error: 'INVALID', reason: 'expected a regular source file' };
    }
    let bytes;
    try { bytes = fs.readFileSync(file); }
    catch (e) {
      manifest.push({ path: relative, sha256: null, bytes: before.size });
      return { error: 'UNREADABLE', reason: e.code || 'read failure' };
    }
    manifest.push({ path: relative, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length });
    try {
      const after = fs.lstatSync(file);
      if (!after.isFile() || after.isSymbolicLink() || before.size !== after.size || before.mtimeMs !== after.mtimeMs || bytes.length !== after.size) return { error: 'CHANGED', reason: 'source changed while reading' };
      return { value: JSON.parse(bytes.toString('utf8')) };
    } catch (_) { return { error: 'INVALID', reason: 'invalid JSON or source changed while reading' }; }
  }
  const snapshots = {};
  const members = new Set();
  for (const day of orderedDays) {
    const relative = 'data/fo-eligibility/' + day + '.json';
    const readResult = read(relative);
    const errors = readResult.error ? [readResult.reason] : snapshotErrors(readResult.value, day);
    const valid = errors.length === 0;
    diagnostics.membership.push({ day, path: relative, status: valid ? 'VALID' : readResult.error || 'INVALID', errors, symbols: valid ? Object.keys(readResult.value.symbols).length : null, fetchedAt: valid ? readResult.value.fetchedAt : null });
    if (!valid) { diagnostics.status = 'PARTIAL'; continue; }
    snapshots[day] = readResult.value;
    Object.keys(readResult.value.symbols).forEach((s) => members.add(s));
  }
  const symbols = {};
  const fileOwners = new Map();
  for (const symbol of members) {
    const stem = symbol.replace(/[^A-Za-z0-9_-]/g, '_');
    if (!fileOwners.has(stem)) fileOwners.set(stem, []);
    fileOwners.get(stem).push(symbol);
  }
  for (const symbol of [...members].sort()) {
    const eligibilityByDay = {};
    for (const day of orderedDays) {
      const s = snapshots[day];
      if (!s) { eligibilityByDay[day] = { asOf: null, eligible: null, banned: null, lot: null }; continue; }
      const eligible = Object.hasOwn(s.symbols, symbol);
      eligibilityByDay[day] = { asOf: s.fetchedAt, eligible, banned: s.banned.includes(symbol), lot: eligible ? s.symbols[symbol].lot : null, lotMonth: eligible ? s.symbols[symbol].lotMonth : null };
    }
    const stem = symbol.replace(/[^A-Za-z0-9_-]/g, '_');
    const relative = 'data/ema-scanner/warm/' + stem + '.1m.json';
    let readResult;
    if (fileOwners.get(stem).length > 1) readResult = { error: 'INVALID', reason: 'sanitized cache filename collision' };
    else readResult = read(relative);
    const errors = readResult.error ? [readResult.reason] : cacheErrors(readResult.value, symbol);
    const valid = errors.length === 0;
    const count = valid ? readResult.value.rows.length : 0;
    const status = valid ? count ? 'VALID' : 'EMPTY' : readResult.error || 'INVALID';
    diagnostics.caches.push({ symbol, path: relative, status, rows: count, errors });
    if (status !== 'VALID') diagnostics.status = 'PARTIAL';
    symbols[symbol] = { rows: valid ? readResult.value.rows.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v })) : [], eligibilityByDay, provenance: valid && count ? { vendor: 'dhan', kind: 'OFFICIAL_1M', cacheVersion: 2, savedAt: readResult.value.savedAt, lastDay: readResult.value.lastDay, path: relative } : null };
  }
  return { symbols, manifest, diagnostics };
}

module.exports = { loadInputs };
