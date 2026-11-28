'use strict';
/**
 * oneside/edge.js — LIVE EDGE read-only routes (kit MASTER STEP 4, shapes from vendor/oneside-kit/docs/API.yaml).
 * S1 2026-11-24 (Claude chat order 10:25, S2 T283K asks 1–3). INFO_ONLY: no order code path, no AI call.
 *
 *   GET /api/edge/options?symbol=&expiry=   ATM±3 CE/PE ladder. SNAPSHOT from ONE Dhan option-chain read through the
 *                                           shared paced chain lane, cached 60 s per symbol+expiry (no WS change).
 *   GET /api/edge/movers                    top 30 by |moveATR| from the ONE-SIDE scanner of today.
 *   GET /api/edge/strategies                StrategyRow[] — S3 status from the frozen reports; live paper tracker is
 *                                           NOT built (MVP-2) → n 0, nulls, label from K.stats.strategyLabel (OFF).
 *   GET /api/edge/when                      { nifty10, expiryWeek, asOf } for the S2 WHEN box (not in API.yaml).
 *   GET /api/edge/analysis                  AnalysisRow[] — side is WAIT for every row until a WORKING strategy exists.
 *   GET /api/edge/verify/stats              K.verifier.panelStats per panel.
 *
 * Verifier: movers rows go through K.verifier.verifyRow with raw = the RECORD bars held for the day (the same 1-min
 * FINAL bars the store writes) and ctx ATR; the kit verifier recomputes % change and moveATR with its own code.
 * Option rows get the option checks of the same verifier (contract in master, not expired, LTP inside bid/ask) —
 * the kit's verifyRow needs underlying bars, so option rows are checked by the same named rules here.
 * Missing values stay null.
 */
const K = require('../vendor/oneside-kit');

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const n = (x) => (x === null || x === undefined || x === '' ? null : (isNum(Number(x)) ? Number(x) : null));
const r2 = (x) => (isNum(x) ? Math.round(x * 100) / 100 : null);
const CACHE_MS = 60e3;

/* S3 status per live strategy — from the frozen S3 reports (no override; change only when S3 publishes a new verdict). */
const STRATEGIES = [
  { id: 'ONE-SIDE', description: 'ONE-SIDE 09:30–10:00: STARTING with RVOL ≥ 1.5 or RUNNING (kit 1.0.1)', s3Status: 'NO EDGE',
    s3Source: 'reports/s3/e14-early915-2026-11-24.md T7 (n 3262, PF 1.21 < 1.3)' },
  { id: 'LATE ONE-SIDE', description: 'LATE ONE-SIDE 10:00–15:00: STARTING with RVOL ≥ 3', s3Status: 'NOT TESTED', s3Source: null },
  { id: 'EARLY 9:15', description: 'EARLY MOMENTUM 09:15–09:30 A1–A7 + C1/C2/C3 → WATCH CALL/PUT', s3Status: 'NO EDGE',
    s3Source: 'reports/s3/e14-early915-2026-11-24.md T1/T4/T6' },
  { id: 'C1', description: 'Combo C1: in-play top 20 at 09:20 + NIFTY first direction', s3Status: 'NOT TESTED', s3Source: null },
  { id: 'C3', description: 'Combo C3: one-side state + RVOL + option confirm', s3Status: 'NOT TESTED', s3Source: null },
];
const perf0 = () => ({ n: 0, winPct: null, pfAfterCosts: null, avgR: null, maxDD: null, randomPct: null });

module.exports = function mountEdge(app, { state, deps = {}, now = () => Date.now() }) {
  const cache = new Map();         // `${sym}|${expiry}` → { at, body }
  const lastOptChecks = new Map(); // symbol → [{verified, checks}]
  const contractsOf = deps.contracts || ((sym) => require('../dhan-contracts').contracts(sym));

  function dayBars(sym) { const S = state(); return (S.bars && S.bars.get(sym)) || []; }

  /** movers: scanner rows with a moveATR, ranked by |moveATR|; verified against the held raw bars */
  function movers() {
    const S = state();
    if (!S.scanner) return { asOf: null, rows: [] };
    const t = now();
    const alertOpt = new Map();
    for (const a of S.alerts || []) if (a.option && a.option.name) alertOpt.set(a.symbol, a.option);
    const rows = S.scanner.rows().filter((r) => r && isNum(r.moveATR))
      .map((r) => {
        const bars = dayBars(r.symbol);
        const ctx = (S.ctxBy && S.ctxBy[r.symbol]) || {};
        const o = bars.length ? bars[0].o : null, c = bars.length ? bars[bars.length - 1].c : null;
        const hi = bars.length ? Math.max(...bars.map((b) => b.h)) : null, lo = bars.length ? Math.min(...bars.map((b) => b.l)) : null;
        const chgPct = isNum(o) && o > 0 && isNum(c) ? (c / o - 1) * 100 : null;
        const opt = alertOpt.get(r.symbol) || null;
        const row = { symbol: r.symbol, moveATR: r.moveATR, chgPct: chgPct === null ? null : Math.round(chgPct * 100) / 100,
          rangeATR: isNum(hi) && isNum(lo) && isNum(ctx.atr) && ctx.atr > 0 ? r2((hi - lo) / ctx.atr) : null,
          relVolume: r.relVolume ?? null, state: r.state, dir: r.dir,
          bestOption: opt ? { name: opt.name, multipleFromLow: null } : null, asOf: r.asOf ?? null };
        const v = K.verifier.verifyRow({ asOf: row.asOf, pctChange: chgPct, moveATR: r.moveATR }, { bars, atrDaily: ctx.atr, now: t });
        return { ...row, verified: v.verified, checks: v.checks };
      })
      .sort((a, b) => Math.abs(b.moveATR) - Math.abs(a.moveATR) || (a.symbol < b.symbol ? -1 : 1))
      .slice(0, 30).map((x, i) => ({ rank: i + 1, ...x }));
    return { asOf: rows.reduce((a, r) => Math.max(a, r.asOf || 0), 0) || null, rows };
  }

  function leg(sym, expiry, type, strike, raw, master, t) {
    if (!raw) return null;
    const md = raw.market_data || {};
    const ltp = n(md.ltp), bid = n(md.bid_price), ask = n(md.ask_price), oi = n(md.oi), prevOi = n(md.prev_oi);
    const id = raw.instrument_key ? String(raw.instrument_key).split('|')[1] : null;
    const m = master.find((x) => Number(x.strike_price) === strike && x.option_type === type) || null;
    const checks = [];
    if (!m) checks.push('CONTRACT_NOT_IN_MASTER');
    else if (id && String(m.securityId) !== id) checks.push('CONTRACT_NOT_IN_MASTER');
    if (expiry && Date.parse(expiry + 'T15:30:00+05:30') < t) checks.push('CONTRACT_EXPIRED');
    const inBand = isNum(ltp) && isNum(bid) && isNum(ask) && bid > 0 && ltp >= bid * 0.999 && ltp <= ask * 1.001;
    if (!inBand) checks.push('LTP_OUTSIDE_BAND_AND_OLD_TRADE');
    const iv = n(raw.option_greeks && raw.option_greeks.iv);
    return { name: K.contractName(sym, expiry, type, strike), ltp, bid, ask,
      spreadPct: isNum(bid) && isNum(ask) && ask > 0 && bid > 0 ? r2(((ask - bid) / ((ask + bid) / 2)) * 100) : null,
      multipleFromLow: null, volume: n(md.volume), oi, oiChange: isNum(oi) && isNum(prevOi) ? oi - prevOi : null,
      iv: iv && iv > 0 ? iv : null, source: 'SNAPSHOT', _checks: checks };
  }

  async function options(sym, expiryQ) {
    const S = state();
    const expiry = expiryQ || (S.ctxBy && S.ctxBy[sym] && S.ctxBy[sym].expiry) || null;
    const key = `${sym}|${expiry || ''}`;
    const hit = cache.get(key);
    const t = now();
    if (hit && t - hit.at < CACHE_MS) return hit.body;
    if (!deps.chain || typeof deps.chain.getFull !== 'function') return { code: 503, body: { ok: false, symbol: sym, error: 'option chain lane not wired' } };
    let ch;
    try { ch = await deps.chain.getFull(sym, { expiry }); } catch (e) { ch = { ok: false, reason: e.message }; }
    if (!ch || !ch.ok || !Array.isArray(ch.rows) || !ch.rows.length) {
      return { code: 503, body: { ok: false, symbol: sym, spot: null, expiry, rows: [], error: (ch && (ch.reason || ch.detail)) || 'no chain' } };
    }
    const exp = ch.expiry || expiry;
    let master = [];
    try { master = contractsOf(sym).filter((r) => r.exchange === 'NSE' && r.expiry === exp); } catch (_) { master = []; }
    const strikes = [...new Set(ch.rows.map((r) => Number(r.strike_price)))].filter(isNum).sort((a, b) => a - b);
    const spot = n(ch.rows[0].underlying_spot_price);
    const atm = K.atmStrike(spot, strikes);
    const i = strikes.indexOf(atm);
    const pick = i < 0 ? [] : strikes.slice(Math.max(0, i - 3), i + 4);
    const asOf = t;
    const checksOut = [];
    const rows = pick.map((k) => {
      const raw = ch.rows.find((r) => Number(r.strike_price) === k) || {};
      const ce = leg(sym, exp, 'CE', k, raw.call_options, master, t), pe = leg(sym, exp, 'PE', k, raw.put_options, master, t);
      const checks = [...new Set([...(ce ? ce._checks : ['NO_CE']), ...(pe ? pe._checks : ['NO_PE'])])];
      if (ce) delete ce._checks; if (pe) delete pe._checks;
      const v = { verified: checks.length === 0, checks, asOf };
      checksOut.push(v);
      return { strike: k, ce, pe, ...v };
    });
    lastOptChecks.set(sym, checksOut);
    const body = { symbol: sym, spot, expiry: exp, rows };
    const out = { code: 200, body };
    cache.set(key, { at: t, body: out });
    return out;
  }

  function when() {
    const S = state();
    const nb = (S.bars && S.bars.get('NIFTY')) || [];
    const day = S.day;
    let nifty10 = null;
    if (day && nb.length) {
      const t10 = Date.parse(`${day}T09:59:00+05:30`);
      const b10 = nb.find((b) => b.t === t10);
      const o = nb[0].o;
      if (b10 && isNum(o) && o > 0) { const p = (b10.c / o - 1) * 100; nifty10 = p >= 0.2 ? 'UP' : p <= -0.2 ? 'DOWN' : 'FLAT'; }
    }
    let expiryWeek = null;
    const exps = S.ctxBy ? Object.values(S.ctxBy).map((c) => c.expiry).filter(Boolean) : [];
    const tdt = deps.tradingDaysTo || ((d0, e0) => require('../early915/rules').tradingDaysLeft(d0, e0, deps.isHoliday || (() => false)));
    if (day && exps.length) {
      const e = exps.sort()[0];
      try { const d = tdt(day, e); expiryWeek = isNum(d) ? d <= 3 : null; } catch (_) { expiryWeek = null; }
    }
    return { nifty10, expiryWeek, asOf: nb.length ? nb[nb.length - 1].t + 60e3 : null, rule: 'nifty10 = NIFTY 09:59 close vs 09:15 open, ±0.2 % (kit strategies.js); expiryWeek = ≤ 3 trading days to the stock expiry' };
  }

  function strategies() {
    /* MVP-2: the live paper tracker fills the rows (oneside/tracker.js, config/strategies.json); the static list is the fallback */
    if (deps.trackerPaths) {
      try { return require('./tracker').summary(deps.trackerPaths); } catch (err) { if (deps.log) deps.log(`[edge] tracker summary failed: ${err.message}`); }
    }
    return STRATEGIES.map((s) => ({ id: s.id, description: s.description,
      label: K.stats.strategyLabel({ n20: 0, pf20: null, randomPct: null, s3Status: s.s3Status }),
      why: `live paper tracker not built yet (MVP-2) → no live trades; S3: ${s.s3Status}${s.s3Source ? ' (' + s.s3Source + ')' : ''}`,
      s3Status: s.s3Status, live: { today: perf0(), d5: perf0(), d20: perf0() } }));
  }

  function analysis() {
    const S = state();
    if (!S.scanner) return [];
    const mv = movers();
    const rankOf = new Map(mv.rows.map((r) => [r.symbol, r]));
    const working = strategies().filter((s) => s.label === 'WORKING').map((s) => s.id);
    return S.scanner.rows().filter(Boolean).map((r) => {
      const m = rankOf.get(r.symbol);
      const reasons = [];
      if (!working.length) reasons.push('no WORKING strategy (S3 gate not passed; live tracker MVP-2 not built)');
      if (r.state === 'DATA_GAP') reasons.push(`DATA_GAP${r.why ? ': ' + r.why : ''}`);
      if (m && !m.verified) reasons.push(`UNVERIFIED: ${m.checks.join(', ')}`);
      return { symbol: r.symbol, score: isNum(r.score) ? Math.max(1, Math.min(10, Math.round(r.score))) : null,
        sign: r.dir > 0 ? '+' : r.dir < 0 ? '−' : '±', side: 'WAIT', agreeingStrategies: [],
        oneSideState: r.state, moverRank: m ? m.rank : null, contract: m && m.bestOption ? m.bestOption.name : null,
        reasons: reasons.slice(0, 3), verified: m ? m.verified : false, checks: m ? m.checks : ['NOT_A_MOVER'], asOf: r.asOf ?? null };
    }).sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (a.symbol < b.symbol ? -1 : 1));
  }

  function verifyStats() {
    const opt = [...lastOptChecks.values()].flat();
    return { movers: K.verifier.panelStats(movers().rows), options: K.verifier.panelStats(opt), analysis: K.verifier.panelStats(analysis()) };
  }

  if (app) {
    app.get('/api/edge/options', async (req, res) => {
      const sym = String(req.query.symbol || '').trim().toUpperCase();
      if (!/^[A-Z0-9&-]{1,20}$/.test(sym)) return res.status(400).json({ ok: false, error: 'symbol required' });
      const ex = String(req.query.expiry || '');
      if (ex && !/^\d{4}-\d{2}-\d{2}$/.test(ex)) return res.status(400).json({ ok: false, error: 'expiry=YYYY-MM-DD' });
      const o = await options(sym, ex || null);
      res.status(o.code).json(o.body);
    });
    app.get('/api/edge/movers', (_req, res) => res.json(movers()));
    app.get('/api/edge/strategies', (_req, res) => res.json(strategies()));
    app.get('/api/edge/scoreboard', (req, res) => {
      if (!deps.trackerPaths) return res.status(503).json({ ok: false, error: 'tracker not configured' });
      try { res.json(require('./tracker').scoreboard({ ...deps.trackerPaths, scoreboardDir: require('path').join(require('path').dirname(deps.trackerPaths.outDir), 'scoreboard') }, null, Number(req.query.days) === 20 ? 20 : 1)); } catch (err) { res.status(500).json({ ok: false, error: err.message }); }
    });
    app.get('/api/edge/when',(_req, res) => res.json(when()));
    app.get('/api/edge/analysis', (_req, res) => res.json(analysis()));
    app.get('/api/edge/verify/stats', (_req, res) => res.json(verifyStats()));
  }
  return { movers, options, strategies, when, analysis, verifyStats };
};
module.exports.STRATEGIES = STRATEGIES;
