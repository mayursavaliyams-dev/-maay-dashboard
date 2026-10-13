'use strict';
/**
 * sensex-dhan-chain.js — T88 (docs/198 §62). The SENSEX option chain for the readers that used the Sensibull
 * fetcher ("last market close"): /api/options/gamma-blast (+ its ?ai=1 Claude advisory), /api/selftest chainSx and
 * pattern-signals SENSEX. It is the Dhan chain the bot loop ALREADY fetched — live.peekChain('SENSEX'), a cache
 * read: no fetch, no await, 0 extra broker calls (same source as T86 alerts-engine and T87 /api/position).
 *
 * ONE rule, the T86/T87 one: the chain's arrival time (chainAt) must be set and at most 60 s old. Anything else —
 * no peekChain on the connector, nothing held, undated, older than 60 s, no strikes, a throw — is UNAVAILABLE.
 * The reader fails CLOSED with "SENSEX input unavailable — …". There is no Sensibull fallback here, ever.
 */

const MAX_AGE_MS = 60000;
const STEP = 100;          // SENSEX strike step (instrument registry)

const fin = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

/** { ok:true, chainAt, ageSec, data, source:'dhan-chain', fetched:false, maxAgeSec } or { ok:false, reason, … }. */
function readSensexChain(live, { now = Date.now(), maxAgeMs = MAX_AGE_MS } = {}) {
  const base = { source: 'dhan-chain', fetched: false, maxAgeSec: maxAgeMs / 1000, chainAt: null, ageSec: null };
  let c;
  try {
    if (!live || typeof live.peekChain !== 'function') return { ...base, ok: false, reason: 'the connector has no broker chain cache to read' };
    c = live.peekChain('SENSEX');
  } catch (e) { return { ...base, ok: false, reason: 'reading the held SENSEX chain failed: ' + String((e && e.message) || e).slice(0, 160) }; }
  const data = c && c.data;
  const at = c && Number.isFinite(Number(c.at)) && Number(c.at) > 0 ? Number(c.at) : null;
  const ageMs = at === null ? null : Math.max(0, now - at);
  const out = { ...base, chainAt: at, ageSec: ageMs === null ? null : Math.round(ageMs / 100) / 10 };
  if (!data || !Array.isArray(data.strikes) || !data.strikes.length) return { ...out, ok: false, reason: 'no SENSEX chain held from the broker (this reader never fetches)' };
  if (at === null) return { ...out, ok: false, reason: 'the held SENSEX chain has no arrival time' };
  if (ageMs > maxAgeMs) return { ...out, ok: false, reason: `the held SENSEX broker chain is ${Math.round(ageMs / 1000)} s old (limit ${maxAgeMs / 1000} s)` };
  return { ...out, ok: true, data };
}

const unavailable = (r) => `SENSEX input unavailable — ${r.reason}`;

/** The chain in the shape option-analyzer.initializeFromRealData() reads (the Sensibull shape): ATM ± n strikes,
    numeric ltp (an absent LTP becomes 0, which the analyzer treats as "no IV" → its own 0.15 default, as before). */
function toAnalyzerChain(data, spot, n = 10) {
  const all = data.strikes.filter((s) => Number.isFinite(Number(s.strike))).slice().sort((a, b) => a.strike - b.strike);
  if (!all.length) return { strikes: [], expiry: data.expiry || null };
  const ref = fin(spot) || fin(data.spotPrice) || fin(data.atmStrike) || all[Math.floor(all.length / 2)].strike;
  let i = 0; for (let j = 1; j < all.length; j++) if (Math.abs(all[j].strike - ref) < Math.abs(all[i].strike - ref)) i = j;
  const leg = (l) => ({ ltp: fin(l && l.ltp) || 0, oi: fin(l && l.oi), changeOI: fin(l && l.changeOI), volume: fin(l && l.volume), token: (l && l.securityId) || null });
  const strikes = all.slice(Math.max(0, i - n), i + n + 1).map((s) => ({ strike: Number(s.strike), ce: leg(s.ce), pe: leg(s.pe) }));
  return { strikes, expiry: data.expiry || null };
}

/** pattern-signals' analytics object (the shape _psFetchAnalytics returns), computed from the Dhan chain with the
    SAME arithmetic as /api/nifty/options/analytics: PCR over legs that HAVE an OI, bias 1.2 / 0.8, max pain over
    the chain, average of the IVs that exist. ivPctile null (no IV history wired). */
function patternAnalytics(r, step = STEP) {
  const d = r.data;
  const spot = fin(d.spotPrice);
  const rows = d.strikes.map((s) => ({ strike: Number(s.strike),
    ce: { ltp: fin(s.ce && s.ce.ltp), oi: fin(s.ce && s.ce.oi), changeOI: fin(s.ce && s.ce.changeOI) },
    pe: { ltp: fin(s.pe && s.pe.ltp), oi: fin(s.pe && s.pe.oi), changeOI: fin(s.pe && s.pe.changeOI) } }));
  const ce = rows.map((x) => x.ce.oi).filter((v) => v !== null), pe = rows.map((x) => x.pe.oi).filter((v) => v !== null);
  const tCe = ce.length ? ce.reduce((a, b) => a + b, 0) : null, tPe = pe.length ? pe.reduce((a, b) => a + b, 0) : null;
  const pcr = tCe > 0 && tPe !== null ? +(tPe / tCe).toFixed(2) : null;
  const pcrBias = pcr === null ? 'SIDEWAYS' : (pcr > 1.2 ? 'BULLISH' : pcr < 0.8 ? 'BEARISH' : 'SIDEWAYS');
  const atm = fin(d.atmStrike) ?? (spot !== null ? Math.round(spot / step) * step : 0);
  let best = null;
  for (const s of rows) {
    let pain = 0;
    for (const x of rows) pain += Math.max(0, s.strike - x.strike) * (x.ce.oi ?? 0) + Math.max(0, x.strike - s.strike) * (x.pe.oi ?? 0);
    if (!best || pain < best.pain) best = { strike: s.strike, pain };
  }
  const ivs = d.strikes.flatMap((s) => [fin(s.ce && s.ce.iv), fin(s.pe && s.pe.iv)]).filter((v) => v !== null && v > 0);
  return { spot, atm, step, rows, pcr, pcrBias, maxPain: best ? best.strike : atm,
    iv: ivs.length ? +(ivs.reduce((a, b) => a + b, 0) / ivs.length).toFixed(1) : null, ivPctile: null,
    source: 'dhan-chain', fetched: false, chainAt: r.chainAt, ageSec: r.ageSec, stale: false,
    expiry: typeof d.expiry === 'string' ? d.expiry : null };   // T177: the Dhan chain's expiry (names the reco legs)
}

module.exports = { MAX_AGE_MS, readSensexChain, unavailable, toAnalyzerChain, patternAnalytics };
