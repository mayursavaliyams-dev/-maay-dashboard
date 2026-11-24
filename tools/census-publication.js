'use strict';

// Publication readiness is source-wide observation coverage, not trading eligibility.
const IST = 19800000;
const SCOPE = 'Minute union across tracked contracts only; not per-contract completeness, verified lots/units, or trading validity.';
const finite = (x) => typeof x === 'number' && Number.isFinite(x);
function validDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const t = Date.parse(day + 'T00:00:00Z');
  return finite(t) && new Date(t).toISOString().slice(0, 10) === day;
}
function stamp(t, day) {
  if (!finite(t) || !finite(new Date(t + IST).getTime())) return null;
  const d = new Date(t + IST);
  return { sameDay: d.toISOString().slice(0, 10) === day, minute: d.getUTCHours() * 60 + d.getUTCMinutes(), bucket: Math.floor(t / 60000) };
}
function ohlc(o, h, l, c) {
  return [o, h, l, c].every((x) => finite(x) && x > 0) && l <= Math.min(o, c) && h >= Math.max(o, c) && l <= h;
}
function inspectPriceInputs(day, idx, stk, official) {
  const reasons = [];
  const close = validDay(day) ? Date.parse(day + 'T10:00:00Z') : NaN;
  let unavailable = false;
  const reason = (s) => { if (!reasons.includes(s)) reasons.push(s); };
  const make = (from) => ({ contracts: 0, observedBars: 0, nullObservations: 0, invalidRows: 0, duplicateMinutes: 0, firstMinute: null, lastMinute: null, observedMinutes: [], missingMinutes: [], requiredFrom: from, requiredTo: 929 });
  const INDEX = make(561), STOCK = make(560);
  const minutes = { INDEX: new Set(), STOCK: new Set() };
  if (!validDay(day)) reason('day: invalid YYYY-MM-DD date');
  const invalid = (src, cov, why) => { cov.invalidRows++; reason(src + ': ' + why); };
  const seenStamp = (src, cov, seen, t) => {
    const st = stamp(t, day);
    if (!st) { invalid(src, cov, 'invalid timestamp'); return null; }
    if (!st.sameDay) { invalid(src, cov, 'wrong-day timestamp'); return null; }
    if (seen.has(st.bucket)) { cov.duplicateMinutes++; reason(src + ': duplicate minute within contract'); }
    seen.add(st.bucket);
    return st;
  };
  const observe = (src, cov, minute) => {
    if (minute >= cov.requiredFrom && minute <= cov.requiredTo) { cov.observedBars++; minutes[src].add(minute); }
  };
  if (!idx || idx.error || !idx.series || typeof idx.series !== 'object' || Array.isArray(idx.series)) {
    unavailable = true; reason('INDEX: absent, corrupt, or invalid source schema');
  } else {
    if (idx.date != null && idx.date !== day) reason('INDEX: source date mismatch');
    if (!finite(idx.savedAt)) reason('INDEX: missing or invalid savedAt');
    for (const [key, rows] of Object.entries(idx.series)) {
      const k = key.split('|');
      if (k.length !== 3 || !k[0] || !k[1].trim() || !finite(Number(k[1])) || Number(k[1]) <= 0 || !['CE', 'PE'].includes(k[2]) || !Array.isArray(rows)) {
        invalid('INDEX', INDEX, 'invalid contract key or series'); continue;
      }
      INDEX.contracts++;
      const seen = new Set();
      for (const row of rows) {
        if (!Array.isArray(row) || row.length < 5) { invalid('INDEX', INDEX, 'invalid candle schema'); continue; }
        const [t, o, h, l, c] = row, st = seenStamp('INDEX', INDEX, seen, t);
        if (!st) continue;
        if ([o, h, l, c].some((v) => v !== null && (!finite(v) || v <= 0))) { invalid('INDEX', INDEX, 'invalid OHLC'); continue; }
        if ([o, h, l, c].some((v) => v === null)) { INDEX.nullObservations++; continue; }
        if (!ohlc(o, h, l, c)) { invalid('INDEX', INDEX, 'invalid OHLC'); continue; }
        if (finite(idx.savedAt) && t + 60000 <= idx.savedAt && t + 60000 <= close) observe('INDEX', INDEX, st.minute);
      }
    }
  }
  if (!stk || stk.error || !(stk.series instanceof Map)) {
    unavailable = true; reason('STOCK: absent, corrupt, or invalid source schema');
  } else {
    if (!Number.isInteger(stk.bad) || stk.bad < 0) reason('STOCK: invalid bad-row count');
    else if (stk.bad) reason('STOCK: malformed JSONL/header rows');
    if (stk.schemaIssues !== undefined) {
      if (!Number.isInteger(stk.schemaIssues) || stk.schemaIssues < 0) reason('STOCK: invalid schema-issue count');
      else if (stk.schemaIssues > 0) reason('STOCK: malformed header or price/volume array schema');
    }
    for (const [key, rows] of stk.series) {
      const k = typeof key === 'string' ? key.split('|') : [];
      if (k.length !== 4 || !k[0] || !['CE', 'PE'].includes(k[1]) || !k[2].trim() || !finite(Number(k[2])) || Number(k[2]) <= 0 || !validDay(k[3]) || !Array.isArray(rows)) {
        invalid('STOCK', STOCK, 'invalid contract key or series'); continue;
      }
      STOCK.contracts++;
      const seen = new Set();
      for (const row of rows) {
        if (!row || typeof row !== 'object' || Array.isArray(row)) { invalid('STOCK', STOCK, 'invalid snapshot schema'); continue; }
        const st = seenStamp('STOCK', STOCK, seen, row.t);
        if (!st) continue;
        if (!Number.isInteger(row.m) || row.m !== st.minute) { invalid('STOCK', STOCK, 'minute label mismatch'); continue; }
        if ((row.p !== null && (!finite(row.p) || row.p <= 0)) || (row.v !== null && (!finite(row.v) || row.v < 0))) { invalid('STOCK', STOCK, 'invalid price or cumulative volume'); continue; }
        if (row.p === null || row.v === null) { STOCK.nullObservations++; continue; }
        observe('STOCK', STOCK, st.minute);
      }
    }
  }
  for (const [src, cov] of [['INDEX', INDEX], ['STOCK', STOCK]]) {
    cov.observedMinutes = [...minutes[src]].sort((a, b) => a - b);
    cov.firstMinute = cov.observedMinutes.length ? cov.observedMinutes[0] : null;
    cov.lastMinute = cov.observedMinutes.length ? cov.observedMinutes[cov.observedMinutes.length - 1] : null;
    for (let m = cov.requiredFrom; m <= cov.requiredTo; m++) if (!minutes[src].has(m)) cov.missingMinutes.push(m);
    if (!cov.contracts || !cov.observedBars) { unavailable = true; reason(src + ': no usable price observations'); }
    if (cov.missingMinutes.length) reason(src + ': incomplete sampled session minute coverage');
  }
  let off = null;
  if (official !== undefined && official !== null) {
    off = { lowerBound: true, note: 'Selective available official contracts only; missing contracts and sparse trading minutes are not completeness claims.', INDEX: { available: 0, usable: 0 }, STOCK: { available: 0, usable: 0 } };
    if (!official || official.ok !== true) { unavailable = true; reason('OFFICIAL: source unavailable'); }
    for (const src of ['INDEX', 'STOCK']) {
      const contracts = official && official[src];
      if (!Array.isArray(contracts)) { unavailable = true; reason('OFFICIAL ' + src + ': invalid contract arrays'); continue; }
      off[src].available = contracts.length;
      for (const bars of contracts) {
        if (!Array.isArray(bars)) { reason('OFFICIAL ' + src + ': invalid contract bars'); continue; }
        let usable = 0;
        const seen = new Set();
        for (const b of bars) {
          if (!b || typeof b !== 'object' || Array.isArray(b)) { reason('OFFICIAL ' + src + ': invalid bar schema'); continue; }
          const st = stamp(b.t, day);
          if (!st || !st.sameDay) { reason('OFFICIAL ' + src + ': invalid or wrong-day timestamp'); continue; }
          if (seen.has(st.bucket)) reason('OFFICIAL ' + src + ': duplicate minute within contract');
          seen.add(st.bucket);
          if (!ohlc(b.o, b.h, b.l, b.c) || (src === 'STOCK' && (!finite(b.v) || b.v < 0))) { reason('OFFICIAL ' + src + ': invalid OHLC/volume'); continue; }
          if (st.minute >= 561 && st.minute <= 929) usable++;
        }
        if (usable) off[src].usable++;
      }
      if (!off[src].usable) { unavailable = true; reason('OFFICIAL ' + src + ': no usable available contract'); }
    }
  }
  return { schemaVersion: 1, day, status: unavailable ? 'unavailable' : reasons.length ? 'partial' : 'usable', scope: SCOPE, reasons, INDEX, STOCK, ...(off ? { official: off } : {}) };
}
function assertPublishable(report) {
  const p = report && report.coverage && report.coverage.priceInputs;
  const problems = [];
  if (!report || !validDay(report.day)) problems.push('invalid report day');
  if (!report || !['sampled', 'official'].includes(report.bars)) problems.push('invalid report bars mode');
  if (!p || p.schemaVersion !== 1 || p.day !== report.day || p.status !== 'usable' || !Array.isArray(p.reasons) || p.reasons.length) problems.push(...(p && Array.isArray(p.reasons) && p.reasons.length ? p.reasons : ['missing or unusable structured price-input readiness']));
  if (p) for (const src of ['INDEX', 'STOCK']) {
    const c = p[src], from = src === 'INDEX' ? 561 : 560;
    if (!c || !Number.isInteger(c.contracts) || c.contracts <= 0 || !Number.isInteger(c.observedBars) || c.observedBars < 930 - from || c.requiredFrom !== from || c.requiredTo !== 929 || !Array.isArray(c.missingMinutes) || c.missingMinutes.length || !Array.isArray(c.observedMinutes) || c.observedMinutes.length !== 930 - from || c.observedMinutes.some((m, i) => m !== from + i) || c.invalidRows !== 0 || c.duplicateMinutes !== 0) problems.push(src + ': inconsistent readiness coverage');
  }
  if (report && report.bars === 'official' && (!p || !p.official || p.official.lowerBound !== true || !p.official.INDEX || !(p.official.INDEX.usable > 0) || !p.official.STOCK || !(p.official.STOCK.usable > 0))) problems.push('missing official readiness coverage');
  if (problems.length) {
    const e = new Error('Census publication refused: ' + problems.join('; '));
    e.code = 'CENSUS_INPUT_UNAVAILABLE'; e.reasons = problems;
    throw e;
  }
  return report;
}
module.exports = { inspectPriceInputs, assertPublishable };
