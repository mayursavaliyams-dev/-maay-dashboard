'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   iv-percentile — the Phase 3 "IV percentile" from data/iv-history/iv_history.jsonl
                                                         (Phase 3, 2026-10-09)

   IV of a day      = mean of atmCeIv and atmPeIv when both exist, else the one
                      that exists (ivBasis says which); neither → that day has no IV.
   percentile       = 100 × (prior days with IV ≤ IV now) / (prior days)
                      — the same definition the EMA scanner's ivoi.js uses.
   prior days       = every earlier row of that underlying with an IV, EXCLUDING
                      expiry days (an option in its last session prices hours, not
                      days: NIFTY ATM IV read 44.7 % at 15:00 on the 2026-10-06
                      expiry vs 9.5-18.7 % around it — docs/213). A row is an expiry
                      day when expiry === date (live rows) or expiryDay === true
                      (backfill rows). Unknown expiry → kept (cannot tell).
   minimum          = config/option-system.json iv.pctile_min_days; fewer prior
                      days → percentile null, status 'insufficient' (never 0).
   sources          = live snapshot rows and 'backfill-rollingoption' rows are the
                      SAME measurement (ATM IV of the nearest expiry at 15:15;
                      cross-checked in docs/213) and are used together. Any row
                      whose source is 'bhav-implied' is never mixed in.
   Reads only. Writes nothing.
   ═══════════════════════════════════════════════════════════════════════════ */
const ivs = require('./iv-snapshot.js');

const EXCLUDED_SOURCES = new Set(['bhav-implied']);
const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);

function minDays(cfg) {
  const c = cfg || require('./option-config.js').load();
  const v = c && c.iv && c.iv.pctile_min_days;
  if (!Number.isFinite(v)) throw new Error('config iv.pctile_min_days missing');
  return v;
}

function ivOf(r) {
  const ce = r && r.atmCeIv != null ? Number(r.atmCeIv) : null;
  const pe = r && r.atmPeIv != null ? Number(r.atmPeIv) : null;
  if (ce != null && pe != null) return { iv: (ce + pe) / 2, ivBasis: 'mean(CE,PE)' };
  if (ce != null) return { iv: ce, ivBasis: 'CE only' };
  if (pe != null) return { iv: pe, ivBasis: 'PE only' };
  return { iv: null, ivBasis: null };
}
const isExpiryDay = (r) => (r.expiryDay === true) || (r.expiry != null && r.expiry === r.date);

/** Map(underlying → rows oldest first, each with iv/ivBasis/expiryDay). */
function seriesAll(history = ivs.loadHistory()) {
  const by = new Map();
  for (const r of history.values()) {
    if (!r || EXCLUDED_SOURCES.has(r.source)) continue;
    const { iv, ivBasis } = ivOf(r);
    if (!by.has(r.underlying)) by.set(r.underlying, []);
    by.get(r.underlying).push({ date: r.date, iv, ivBasis, expiryDay: isExpiryDay(r), source: r.source });
  }
  for (const a of by.values()) a.sort((x, y) => (x.date < y.date ? -1 : 1));
  return by;
}

/** Percentile of `day`'s IV for one underlying. */
function percentile(underlying, day, { series = null, cfg = null, history = null } = {}) {
  const need = minDays(cfg);
  const s = (series || seriesAll(history || undefined)).get(String(underlying).toUpperCase()) || [];
  const now = s.find((r) => r.date === day);
  const prior = s.filter((r) => r.date < day && r.iv != null && !r.expiryDay);
  const base = { underlying, day, minDays: need, priorDays: prior.length, firstDay: prior.length ? prior[0].date : null };
  if (!now || now.iv == null) return { ...base, pct: null, ivNow: null, status: 'no-iv-today' };
  if (prior.length < need) return { ...base, pct: null, ivNow: r2(now.iv), ivBasis: now.ivBasis, status: 'insufficient' };
  const pct = (100 * prior.filter((r) => r.iv <= now.iv).length) / prior.length;
  return { ...base, pct: r2(pct), ivNow: r2(now.iv), ivBasis: now.ivBasis, expiryDayToday: now.expiryDay, status: 'ok' };
}

/** Spec §2 universe: the 5 indices + every stock with an OPTSTK contract in today's Dhan master,
    unioned with data/stock-universe.json (the live job's list). Master unreadable → the file list. */
function specUniverse() {
  let master = [];
  try { const dc = require('./dhan-contracts.js'); master = dc.symbols().filter((s) => dc.contracts(s).some((r) => r.instrument === 'OPTSTK')); } catch (_) { /* file list only */ }
  return [...ivs.INDICES, ...[...new Set([...ivs.universe(), ...master])].sort()];
}

/** Acceptance: share of the universe with a percentile on `day`, and the gaps. */
function coverage(day, { universe = null, cfg = null } = {}) {
  const list = universe || specUniverse();
  const series = seriesAll();
  const rows = list.map((u) => percentile(u, day, { series, cfg }));
  const filled = rows.filter((r) => r.status === 'ok');
  return {
    day, universe: list.length, filled: filled.length,
    pctFilled: list.length ? r2((100 * filled.length) / list.length) : null,
    gaps: rows.filter((r) => r.status !== 'ok').map((r) => ({ underlying: r.underlying, status: r.status, priorDays: r.priorDays })),
    rows,
  };
}

module.exports = { percentile, coverage, specUniverse, seriesAll, ivOf, isExpiryDay, EXCLUDED_SOURCES };

if (require.main === module) {
  const a = process.argv.slice(2);
  const i = a.indexOf('--day');
  const day = i >= 0 ? a[i + 1] : new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const c = coverage(day);
  console.log(JSON.stringify({ day: c.day, universe: c.universe, filled: c.filled, pctFilled: c.pctFilled, gaps: c.gaps }, null, 2));
}
