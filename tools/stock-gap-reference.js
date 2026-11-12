'use strict';

// Read-only held NSE pre-open references. IEP is deliberately never an opening price.
// loadReferences({projectRoot, days, symbolsByDay?, calendar?}) -> references,
// manifest [{path,sha256,bytes}], diagnostics. symbolsByDay maps day -> ticker[].
// previousDay is calendar-derived, not a field asserted by the captured provider.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const SOURCE = 'https://www.nseindia.com/api/market-data-pre-open?key=FO';
const IST = 19800000;
const INDEX = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX', 'NIFTYNXT50', 'INDIAVIX']);
const object = x => !!x && typeof x === 'object' && !Array.isArray(x);
const dayOK = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d + 'T00:00:00Z')) && new Date(d + 'T00:00:00Z').toISOString().slice(0, 10) === d;
const timeOK = t => Number.isSafeInteger(t) && t > 0 && t < 8640000000000000 - IST;
const dayOf = t => timeOK(t) ? new Date(t + IST).toISOString().slice(0, 10) : null;
const stockOK = s => typeof s === 'string' && /^[A-Z0-9][A-Z0-9&._-]{0,39}$/.test(s) && !INDEX.has(s);

function priorSession(calendar, day) {
  if (!calendar || typeof calendar.prevExchangeTradingDay !== 'function' || typeof calendar.yearCovered !== 'function' || typeof calendar.sessionAt !== 'function') return null;
  try {
    const options = { segment: 'NSE_CASH', cashClass: 'UNKNOWN' };
    const prior = calendar.prevExchangeTradingDay(day, options);
    if (!dayOK(prior) || prior >= day) return null;
    for (const d of [day, prior]) {
      const s = calendar.sessionAt(d, options);
      if (calendar.yearCovered(d, options) !== true || !s || s.day !== d || s.calendarKnown !== true || s.yearCovered !== true || s.timingsKnown !== true || s.tradingDay !== true || !s.source) return null;
    }
    return prior;
  } catch (_) { return null; }
}

function loadReferences({ projectRoot, days, symbolsByDay, calendar } = {}) {
  if (typeof projectRoot !== 'string' || !projectRoot) throw new TypeError('projectRoot is required');
  if (!Array.isArray(days) || !days.length || days.some(d => !dayOK(d)) || new Set(days).size !== days.length) throw new TypeError('distinct valid days are required');
  if (symbolsByDay !== undefined && !object(symbolsByDay)) throw new TypeError('symbolsByDay must map dates to ticker arrays');
  if (symbolsByDay) for (const [day, names] of Object.entries(symbolsByDay)) {
    if (!dayOK(day) || !Array.isArray(names) || names.some(s => !stockOK(s)) || new Set(names).size !== names.length) throw new TypeError('symbolsByDay contains invalid or duplicate stock membership');
  }
  const root = path.resolve(projectRoot), references = {}, manifest = [];
  const diagnostics = { status: 'COMPLETE_REFERENCES', missingDates: 0, missingRows: 0, invalidRows: 0, duplicateSymbols: 0, days: [], corporateActions: 'UNKNOWN', limitations: ['NSE previousClose is the held provider reference, not proof of corporate-action-adjusted prices.', 'previousDay is inferred from NSE previousClose semantics and the supplied verified cash calendar, never an explicit provider field.', 'References become available only at the held snapshot receipt time; later-collected snapshots cannot be backdated.', 'Historical caches may be revised; these references do not prove opening fills or live signal delivery.'] };
  for (const day of [...days].sort()) {
    references[day] = {};
    const names = symbolsByDay ? (symbolsByDay[day] || []) : null;
    const wanted = names ? new Set(names) : null;
    const relative = 'data/hypotheses/preopen/' + day + '.json', file = path.join(root, relative);
    const diag = { day, path: relative, status: 'VALID', requestedSymbols: names ? names.length : null, membershipScope: wanted ? 'DATED_CALLER_SCOPE' : 'UNVERIFIED_STOCK_NAMES', inputRows: null, valid: 0, missingSymbols: [], invalidRows: [], duplicateSymbols: [], excludedRows: 0, availableAt: null, beforeOpen: null, previousDay: null, previousDayBasis: 'UNKNOWN', errors: [] };
    diagnostics.days.push(diag);
    let j;
    try {
      const before = fs.lstatSync(file);
      if (!before.isFile() || before.isSymbolicLink()) throw Object.assign(new Error('source is not a regular file'), { code: 'UNSAFE_SOURCE' });
      const b = fs.readFileSync(file);
      manifest.push({ path: relative, sha256: crypto.createHash('sha256').update(b).digest('hex'), bytes: b.length });
      const after = fs.lstatSync(file);
      if (!after.isFile() || after.isSymbolicLink() || before.size !== after.size || before.mtimeMs !== after.mtimeMs || b.length !== after.size) throw Object.assign(new Error('source changed during read'), { code: 'CHANGED_SOURCE' });
      j = JSON.parse(b.toString('utf8'));
    } catch (e) {
      if (!manifest.some(m => m.path === relative)) manifest.push({ path: relative, sha256: null, bytes: null });
      diag.status = e.code === 'ENOENT' ? 'MISSING' : 'INVALID';
      diag.errors.push(e.code === 'ENOENT' ? 'dated pre-open snapshot missing' : 'snapshot unavailable, unsafe, changed or invalid JSON');
    }
    if (j !== undefined) {
      if (!object(j) || j.day !== day || j.source !== SOURCE || !timeOK(j.fetchedAt) || dayOf(j.fetchedAt) !== day || !Array.isArray(j.rows) || !Number.isInteger(j.bad) || j.bad < 0) {
        diag.status = 'INVALID'; diag.errors.push('snapshot day/source/time/rows/bad-count validation failed');
      }
    }
    if (diag.status !== 'VALID') {
      diagnostics.missingDates++;
      diag.missingSymbols = names ? [...names] : [];
      diagnostics.missingRows += diag.missingSymbols.length;
      diagnostics.status = 'PARTIAL';
      continue;
    }
    diag.inputRows = j.rows.length;
    diag.availableAt = new Date(j.fetchedAt).toISOString();
    diag.beforeOpen = j.fetchedAt < Date.parse(day + 'T09:15:00+05:30');
    diag.previousDay = priorSession(calendar, day);
    if (diag.previousDay) diag.previousDayBasis = 'INFERRED_NSE_PREVCLOSE_AND_CALENDAR';
    else diag.errors.push('previous cash session is unverified');
    if (symbolsByDay && !Object.hasOwn(symbolsByDay, day)) diag.errors.push('requested dated membership is missing');
    if (j.bad > 0) diag.errors.push('source parser recorded ' + j.bad + ' omitted invalid rows');
    const counts = new Map();
    for (const row of j.rows) if (object(row) && stockOK(row.sym) && (!wanted || wanted.has(row.sym))) counts.set(row.sym, (counts.get(row.sym) || 0) + 1);
    diag.duplicateSymbols = [...counts].filter(([, n]) => n > 1).map(([s]) => s).sort();
    const duplicates = new Set(diag.duplicateSymbols);
    for (let index = 0; index < j.rows.length; index++) {
      const row = j.rows[index];
      if (object(row) && stockOK(row.sym) && wanted && !wanted.has(row.sym)) { diag.excludedRows++; continue; }
      if (object(row) && typeof row.sym === 'string' && INDEX.has(row.sym)) { diag.excludedRows++; continue; }
      const reasons = [];
      if (!object(row) || !stockOK(row.sym)) reasons.push('invalid stock identity');
      else {
        if (duplicates.has(row.sym)) reasons.push('duplicate symbol quarantined');
        if (typeof row.prevClose !== 'number' || !Number.isFinite(row.prevClose) || row.prevClose <= 0) reasons.push('previous close missing or invalid');
        if (!timeOK(row.lastUpdateAt) || dayOf(row.lastUpdateAt) !== day || row.lastUpdateAt > j.fetchedAt) reasons.push('provider update time missing, wrong day or after receipt');
      }
      if (reasons.length) { diag.invalidRows.push({ index, symbol: object(row) && stockOK(row.sym) ? row.sym : null, reasons }); continue; }
      references[day][row.sym] = { day, referenceDay: day, previousDay: diag.previousDay, previousDayBasis: diag.previousDayBasis, prevClose: row.prevClose, availableAt: new Date(Math.max(j.fetchedAt, row.lastUpdateAt)).toISOString(), source: SOURCE };
    }
    diag.valid = Object.keys(references[day]).length;
    diag.missingSymbols = names ? names.filter(s => !Object.hasOwn(references[day], s)) : [];
    diagnostics.missingRows += diag.missingSymbols.length;
    diagnostics.invalidRows += diag.invalidRows.length;
    diagnostics.duplicateSymbols += diag.duplicateSymbols.length;
    if (!diag.valid || diag.errors.length || diag.invalidRows.length || diag.missingSymbols.length) { diag.status = 'PARTIAL'; diagnostics.status = 'PARTIAL'; }
  }
  return { references, manifest, diagnostics };
}

module.exports = { loadReferences, SOURCE };
