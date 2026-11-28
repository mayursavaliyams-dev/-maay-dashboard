'use strict';

// Read-only facts for the derived Big Move panel. No price fetch, order or model call.
const DAY_MS = 86400e3;
const finite = n => typeof n === 'number' && Number.isFinite(n);
function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const ms = Date.parse(value + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? value : null;
}
function weekStart(value) {
  const d = day(value); if (!d) return null;
  const ms = Date.parse(d + 'T00:00:00Z'), weekday = new Date(ms).getUTCDay();
  return new Date(ms - ((weekday + 6) % 7) * DAY_MS).toISOString().slice(0, 10);
}

/** Frozen D1 F28: the NEXT listed monthly expiry >= session belongs to the same ISO week.
 * Catalog rows must have explicit monthly classification; a weekly/unknown date is not promoted.
 */
function expiryWeek(session, catalog = {}) {
  if (!day(session)) return { value:null, expiry:null, reason:'INVALID_SESSION', source:catalog.source || null };
  const dates = [...new Set((catalog.rows || []).filter(r => r && r.kind === 'monthly' && day(r.expiry) && r.expiry >= session).map(r => r.expiry))].sort();
  const unresolved = (catalog.unknownMonths || []).filter(m => m >= session.slice(0, 7) && (!dates.length || m <= dates[0].slice(0, 7)));
  if (unresolved.length) return { value:null, expiry:null, reason:'UNVERIFIED_MONTHLY_CLASSIFICATION', source:catalog.source || null, masterAsOf:catalog.masterAsOf || null };
  if (!dates.length) return { value:null, expiry:null, reason:catalog.reason || 'NO_VERIFIED_MONTHLY_EXPIRY', source:catalog.source || null, masterAsOf:catalog.masterAsOf || null };
  return { value:weekStart(dates[0]) === weekStart(session), expiry:dates[0], reason:null,
    source:catalog.source || null, masterAsOf:catalog.masterAsOf || null };
}

/** Exact Dhan master dates, not weekday arithmetic or the untyped historical expiry store.
 * In the frozen L2 rule, one listed futures expiry in a month identifies its monthly expiry.
 * Multiple or missing futures dates are left unknown here (no last-weekday guessing).
 * futureOf is used for each listed date because futuresOf intentionally truncates to three rows.
 */
function monthlyFromMaster(cn, symbol) {
  const source = 'dhan-master: one listed NSE future expiry per calendar month';
  try {
    const dates = [...new Set(cn.expiriesOf(symbol).filter(day))].sort();
    const byMonth = new Map();
    for (const expiry of dates) {
      const f = cn.futureOf(symbol, expiry);
      if (!f || !f.securityId || f.expiry !== expiry) continue;
      const month = expiry.slice(0, 7), rows = byMonth.get(month) || [];
      rows.push({ expiry, securityId:String(f.securityId), kind:'monthly' }); byMonth.set(month, rows);
    }
    const rows = [...byMonth.values()].filter(r => r.length === 1).flat();
    const ambiguousMonths = [...byMonth.entries()].filter(([, r]) => r.length > 1).map(([m]) => m);
    const unknownMonths = [...new Set(dates.map(d => d.slice(0, 7)))].filter(m => (byMonth.get(m) || []).length !== 1);
    return { rows, source, masterAsOf:cn.status?.().master?.builtAt || null, ambiguousMonths, unknownMonths,
      reason:rows.length ? null : (ambiguousMonths.length ? 'AMBIGUOUS_MONTHLY_EXPIRY' : 'NO_VERIFIED_MONTHLY_EXPIRY') };
  } catch (_) { return { rows:[], source, masterAsOf:null, reason:'MASTER_UNAVAILABLE' }; }
}

/** move-watch currently supplies ATM option aggregate ΔOI, not volume or a same-expiry
 * futures price/OI pair. Preserve what it supplies under its own name; never repurpose it.
 */
function snapshotFacts(base = {}) {
  return {
    volRatio:null,
    volRatioWhy:'NO_COMPARABLE_VOLUME_BASELINE',
    volumeBasis:null,
    oiQuadrant:null,
    oiQuadrantWhy:'NO_SAME_CONTRACT_FUTURES_PRICE_OI',
    optionOiChgPct:finite(base.oiChgPct) ? base.oiChgPct : null,
    optionOiBasis:{ type:'ATM_CE_PE_AGGREGATE', source:'move-watch option snapshot',
      expiry:day(base.expiry), strike:finite(base.atm) ? base.atm : null,
      coverage:'UNVERIFIED_CONTRACT_BASELINE_IDENTITY',
      interpretation:'Aggregate option OI change only; not futures buildup or evidence of buying/writing.' },
    missing:[
      { field:'volRatio', reason:'NO_COMPARABLE_VOLUME_BASELINE', messageGu:'વોલ્યુમ સરખાવવા માટેનો આધાર ડેટા મળ્યો નથી' },
      { field:'oiQuadrant', reason:'NO_SAME_CONTRACT_FUTURES_PRICE_OI', messageGu:'એક જ futures contractના ભાવ અને OIનો સરખામણી ડેટા મળ્યો નથી' },
    ],
  };
}

module.exports = { day, weekStart, expiryWeek, monthlyFromMaster, snapshotFacts };
