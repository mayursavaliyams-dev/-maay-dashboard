/**
 * AI AGENTS ENGINE — Antigravity Pro · 5-agent pipeline
 *
 *   1. 📰 NEWS SCOUT     — watches the news feed for DEAL-class events
 *                          (M&A / order wins / results / regulatory / capital).
 *   2. 🎯 IMPACT ANALYST — per event: which stocks are hit, direction, and a
 *                          probability WITH its parameters disclosed (sentiment,
 *                          confidence, recency, event-type weight, source count)
 *                          + spillover peers + index (NIFTY/SENSEX) bias.
 *   3. 🧠 SIGNAL AGENT   — fuses the 11-factor master-signal verdict with the
 *                          news-impact index bias → per-index direction + prob.
 *   4. 🛡️ RISK MANAGER   — GO/NO-GO gate: market hours, probability floor, VIX
 *                          regime, event risk, trade caps, daily-loss stop.
 *   5. ⚡ EXECUTOR       — PAPER auto-trader: on GO, buys the ATM option of the
 *                          signal side at live LTP; books profit at +tp%, cuts
 *                          at -sl%, trails after a run-up, hard square-off.
 *
 * HONEST BY DESIGN: 100% paper (never places a live order). Impact probability
 * is a disclosed-parameter heuristic, not a promise. Directional option BUYING
 * backtested weak here (PF 0.94) — so the risk gate keeps the bar high
 * (probability floor + caps) and every trade is charged real round-trip costs.
 *
 * Pure where it matters: event detection / impact math / signal fusion / risk
 * gate are all pure functions (unit-testable). Only tick() touches live deps.
 */
'use strict';
const { roundTripCharges } = require('./charges.js');
const { dataPath } = require('./data-paths');

// ── MIGRATION C1b (2026-07-09) ─────────────────────────────────────────────────
// This module previously hardcoded `const LOT = { NIFTY: 75, BANKNIFTY: 35, SENSEX: 20 }`
// and fell back to `|| 75` for unknown instruments. Those values are WRONG: the broker's
// contract master (Upstox GET /v2/option/contract) reports NIFTY 65, BANKNIFTY 30,
// SENSEX 20. Since P&L here is `units = qty × lot`, realized ₹P&L was OVERSTATED by
// +15.4% (NIFTY) and +16.7% (BANKNIFTY).
//
// Lot size is now obtained dynamically from the single source of truth. There is NO
// hardcoded lot size and NO silent fallback: an unknown instrument yields null and the
// engine refuses to open rather than guessing.
//
// Legacy preservation: historical trades already embed the lot they were opened with and
// are never rewritten. Positions opened before this migration restore with their stored
// lot and close as calcVersion 1; new positions use the registry → calcVersion 2.
const instrumentRegistry = require('./instrument-registry.js');
const safeWrite = require('./safe-write.js');   // C3-03: atomic, fail-closed ledger writes
const lotOf = (inst) => instrumentRegistry.lotSize(inst);   // null when unknown — never guess
const LOT_SOURCE_REGISTRY = 'instrument-registry';
const LOT_SOURCE_LEGACY_OPEN = 'legacy-open-position';

const hhmm = s => { const [a, b] = String(s).split(':').map(Number); return a * 60 + b; };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v, d = 2) => +(+v).toFixed(d);

// expected-move calibration: the raw heuristic overshoots — over 33 scored outcomes
// (Jul 2026) mean predicted |move| was 3.85% vs 1.42% realised (ratio ~0.37). Shrink the
// magnitude to match observed reality; keeps direction + relative ranking intact.
// Re-fit as the archive grows (mean|actual| / mean|predicted| over scored history).
const MOVE_CALIBRATION = 0.4;

// ── event-type lexicon: what counts as a "deal" and how hard it usually hits ──
const EVENT_TYPES = [
  { type: 'M&A / STAKE',   w: 1.00, kws: ['acquire', 'acquisition', 'merger', 'stake buy', 'stake sale', 'takeover', 'buyout', 'demerger', 'delisting'] },
  { type: 'ORDER / DEAL',  w: 0.90, kws: ['order win', 'wins order', 'bags order', 'bags contract', 'contract worth', 'deal worth', 'deal win', 'mega deal', 'mou ', 'tie-up', 'partnership', 'joint venture', 'wins bid'] },
  /* 'ban' WAS MATCHED AS A SUBSTRING until 2026-09-16, so "bank", "banking",
     "urban" and "investment banks" all typed REGULATORY. MEASURED over the
     23,086-item archive: 2,929 items typed REGULATORY and only 38 of them
     contained the word "ban" — 98.7% of the class was noise, and it gated the
     catalyst tag in fo-monitor. Matching is now word-boundary (see `matches`
     below) and the inflections are listed rather than smuggled in by a loose
     substring. */
  { type: 'REGULATORY',    w: 0.85, kws: ['approval', 'approvals', 'approved', 'usfda', 'license', 'licence', 'patent', 'ban', 'bans', 'banned', 'penalty', 'probe', 'raid', 'show cause', 'gst notice'] },
  { type: 'CAPITAL',       w: 0.75, kws: ['buyback', 'dividend', 'bonus issue', 'stock split', 'fund raise', 'fundraise', 'qip', 'rights issue', 'block deal', 'ipo', 'preferential'] },
  { type: 'RESULTS',       w: 0.70, kws: ['q1 results', 'q2 results', 'q3 results', 'q4 results', 'quarterly results', 'net profit', 'revenue up', 'revenue fell', 'guidance', 'margin expansion', 'profit jumps', 'profit falls', 'loss widens'] },
];

// approx index weights (%) for bias math — heavyweights move the index, tails don't.
// BANKNIFTY is bank-only (HDFC/ICICI dominate ~50%); non-banks carry 0 weight there.
const INDEX_WEIGHT = {
  RELIANCE:  { NIFTY: 9.0, SENSEX: 11.5, BANKNIFTY: 0 }, HDFCBANK: { NIFTY: 11.0, SENSEX: 13.5, BANKNIFTY: 28 },
  ICICIBANK: { NIFTY: 8.0, SENSEX: 9.5, BANKNIFTY: 24 },  INFY: { NIFTY: 5.0, SENSEX: 6.5, BANKNIFTY: 0 },
  TCS: { NIFTY: 4.0, SENSEX: 5.0, BANKNIFTY: 0 },          ITC: { NIFTY: 3.5, SENSEX: 4.0, BANKNIFTY: 0 },
  BHARTIARTL: { NIFTY: 4.0, SENSEX: 4.5, BANKNIFTY: 0 },   LT: { NIFTY: 3.5, SENSEX: 4.0, BANKNIFTY: 0 },
  AXISBANK: { NIFTY: 3.0, SENSEX: 3.5, BANKNIFTY: 9 },     SBIN: { NIFTY: 3.0, SENSEX: 3.5, BANKNIFTY: 10 },
  KOTAKBANK: { NIFTY: 2.5, SENSEX: 3.0, BANKNIFTY: 9 },    HINDUNILVR: { NIFTY: 2.0, SENSEX: 2.5, BANKNIFTY: 0 },
  BAJFINANCE: { NIFTY: 2.0, SENSEX: 2.5, BANKNIFTY: 0 },   M_M: { NIFTY: 2.0, SENSEX: 2.5, BANKNIFTY: 0 },
  MARUTI: { NIFTY: 1.5, SENSEX: 2.0, BANKNIFTY: 0 },       TATAMOTORS: { NIFTY: 1.5, SENSEX: 1.5, BANKNIFTY: 0 },
  TITAN: { NIFTY: 1.5, SENSEX: 1.5, BANKNIFTY: 0 },        SUNPHARMA: { NIFTY: 1.5, SENSEX: 1.5, BANKNIFTY: 0 },
  NTPC: { NIFTY: 1.5, SENSEX: 1.5, BANKNIFTY: 0 },         ULTRACEMCO: { NIFTY: 1.2, SENSEX: 1.5, BANKNIFTY: 0 },
  INDUSINDBK: { NIFTY: 1.0, SENSEX: 0, BANKNIFTY: 6 },     BANKBARODA: { NIFTY: 0.8, SENSEX: 0, BANKNIFTY: 3 },
  PNB: { NIFTY: 0.5, SENSEX: 0, BANKNIFTY: 2 },            FEDERALBNK: { NIFTY: 0.5, SENSEX: 0, BANKNIFTY: 2 },
};
const INSTRUMENTS = ['NIFTY', 'SENSEX', 'BANKNIFTY'];
const idxWeight = (sym, idx) => (INDEX_WEIGHT[sym.replace('&', '_')] || {})[idx] != null ? (INDEX_WEIGHT[sym.replace('&', '_')] || {})[idx] : (idx === 'BANKNIFTY' ? 0 : 0.5);

/* Word-boundary keyword matching. `String.includes` cannot tell "ban" from
   "urban", and an event class that fires on a substring manufactures catalysts.
   The text is normalised so punctuation does not hide a boundary: "Q1 results:"
   must still match "q1 results". */
const _kwNorm = (s) => ' ' + String(s || '').toLowerCase().replace(/[^a-z0-9&]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
const _kwRe = new Map();
function matchesKeyword(normText, kw) {
  /* A LEADING boundary kills "urban"; a TRAILING one kills "bank"; the suffix
     group keeps the inflections the list relies on — "acquire" must still match
     "acquires" and "acquired", which an exact-token match broke (caught by
     test/agents-engine.test.js on "Reliance acquires stake in solar firm"). */
  let re = _kwRe.get(kw);
  if (!re) {
    /* No regex escaping is needed and none is attempted: _kwNorm has already
       reduced the keyword to letters, digits, ampersands and single spaces,
       none of which are regex metacharacters. An earlier version tried to
       escape and corrupted its own character class. */
    const esc = _kwNorm(kw).trim();
    re = new RegExp('\\b' + esc + '(s|es|d|ed|ing)?\\b');
    _kwRe.set(kw, re);
  }
  return re.test(normText);
}

// ── PURE: 1. detect deal-class events in news items ──────────────────────────
function detectDealEvents(items, opts = {}) {
  const maxAgeH = opts.maxAgeH || 24;
  const cut = (opts.now || Date.now()) - maxAgeH * 3600000;
  const out = [];
  for (const a of items || []) {
    if (!a || a.ts < cut) continue;
    const t = _kwNorm(a.title + ' ' + (a.summary || ''));
    let hit = null;
    for (const et of EVENT_TYPES) { if (et.kws.some(k => matchesKeyword(t, k))) { hit = et; break; } }
    if (!hit) continue;
    out.push({
      id: a.id, title: a.title, url: a.url, source: a.sourceName || a.source, ts: a.ts,
      publishedAt: a.publishedAt, eventType: hit.type, eventWeight: hit.w,
      stocks: a.stocks || [], sectors: a.sectors || [],
      sentiment: a.sentiment || { score: 0, label: 'NEUTRAL', confidence: 35 },
      impactScore: a.impactScore || 0, sourceWeight: a.weight || 1,
      duplicateOf: a.duplicateOf || null,   // news-engine's cross-outlet/cross-day mark; the scan rejects, never drops
    });
  }
  return out.sort((a, b) => b.ts - a.ts);
}

// ── PURE: 2. impact probability per event — parameters disclosed ─────────────
function computeImpact(ev, opts = {}) {
  const now = opts.now || Date.now();
  const ageH = Math.max(0, (now - ev.ts) / 3600000);
  const recency = ageH <= 1 ? 1 : ageH <= 4 ? 0.8 : ageH <= 12 ? 0.5 : 0.3;
  const sentStrength = Math.abs(ev.sentiment.score);           // 0..100
  const direction = ev.sentiment.score > 5 ? 'UP' : ev.sentiment.score < -5 ? 'DOWN' : 'FLAT';

  // probability that the named stock reacts in `direction` — heuristic, disclosed
  const params = {
    sentimentStrength: sentStrength,               // |lexicon score| 0-100
    sentimentConfidence: ev.sentiment.confidence,  // lexicon confidence 35-95
    eventTypeWeight: ev.eventWeight,               // M&A 1.0 … results 0.7
    recencyFactor: recency,                        // 1h=1.0 → 24h=0.3
    sourceWeight: ev.sourceWeight,                 // feed reliability 0.8-1.0
    newsImpactScore: ev.impactScore,               // news-engine 0-100
  };
  let prob = 30
    + sentStrength * 0.28                          // strong wording moves stocks
    + (ev.sentiment.confidence - 35) * 0.25        // lexicon agreement
    + ev.eventWeight * 12                          // deal class matters
    + recency * 12                                 // fresh news reacts hardest
    + Math.min(10, ev.impactScore * 0.08);         // engine's own impact score
  prob = Math.round(clamp(prob * ev.sourceWeight, 5, 92));
  if (direction === 'FLAT') prob = Math.min(prob, 40);

  // expected next-session % move of the named stock — signed by direction, disclosed heuristic.
  // magnitude scales with wording strength, deal class and the news-engine impact score,
  // discounted by the reaction probability (low-confidence events get a smaller expected move).
  const dsgn = direction === 'UP' ? 1 : direction === 'DOWN' ? -1 : 0;
  const magnitude = clamp(
      0.4                                  // base drift
    + (sentStrength / 100) * 3.0           // strong wording → bigger move
    + ev.eventWeight * 2.0                 // deal class (M&A) moves more than results
    + (ev.impactScore / 100) * 1.5,        // news-engine impact score
      0.3, 9) * (prob / 100) * MOVE_CALIBRATION;   // shrink to observed reality (see MOVE_CALIBRATION)
  const expectedMovePct = round(dsgn * magnitude, 1);
  params.expectedMovePct = expectedMovePct;

  const stocks = (ev.stocks || []).map(sym => ({
    symbol: sym, direction, probability: prob,
    indexWeight: { NIFTY: idxWeight(sym, 'NIFTY'), SENSEX: idxWeight(sym, 'SENSEX'), BANKNIFTY: idxWeight(sym, 'BANKNIFTY') },
  }));

  // index bias: signed pull each affected heavyweight puts on each index (bounded)
  const bias = { NIFTY: 0, SENSEX: 0, BANKNIFTY: 0 };
  const sgn = direction === 'UP' ? 1 : direction === 'DOWN' ? -1 : 0;
  for (const s of stocks) for (const idx of INSTRUMENTS) bias[idx] += sgn * (prob / 100) * s.indexWeight[idx];
  for (const idx of INSTRUMENTS) bias[idx] = round(clamp(bias[idx], -15, 15));

  return { ...ev, direction, probability: prob, expectedMovePct, params, stockImpacts: stocks, indexBias: bias };
}

// ── PURE: 3. fuse master verdict + aggregated news bias per index ─────────────
function combineSignal(master, newsBias) {
  if (!master || master.decision == null) return { decision: 'HOLD', probability: 50, aligned: false, note: 'master-signal unavailable' };
  const dir = master.decision === 'BUY' ? 1 : master.decision === 'SELL' ? -1 : 0;
  const biasDir = newsBias > 1 ? 1 : newsBias < -1 ? -1 : 0;
  const aligned = dir !== 0 && biasDir !== 0 && dir === biasDir;
  const opposed = dir !== 0 && biasDir !== 0 && dir !== biasDir;
  // news is ONE voice, not a veto: aligned news adds up to +6, opposed trims up to -8
  let probability = Number(master.probability) || 50;
  if (aligned) probability += Math.min(6, Math.abs(newsBias));
  if (opposed) probability -= Math.min(8, Math.abs(newsBias) * 1.4);
  probability = Math.round(clamp(probability, 5, 95));
  return {
    decision: master.decision, direction: master.direction, probability, aligned, opposed,
    masterProbability: master.probability, newsBias: round(newsBias),
    note: aligned ? 'news CONFIRMS master signal' : opposed ? 'news OPPOSES master — trimmed' : 'news neutral/quiet',
  };
}

// ── PURE: 4. risk gate — every check listed, GO only when all pass ───────────
function riskGate(ctx) {
  const checks = [];
  const add = (name, pass, note) => checks.push({ name, pass: !!pass, note });
  add('Market hours', ctx.inMarketHours, ctx.inMarketHours ? 'open' : 'closed');
  add('Signal fired', ctx.decision === 'BUY' || ctx.decision === 'SELL', ctx.decision);
  add(`Probability ≥ ${ctx.minProb}%`, (ctx.probability || 0) >= ctx.minProb, `${ctx.probability}%`);
  add('VIX regime', !ctx.vixExtreme, ctx.vixNote || 'n/a');
  add('Event risk', (ctx.eventRisk || 0) < 70, `score ${ctx.eventRisk ?? 'n/a'}`);
  // buying rich premium is the classic bleed — skip when IVP says options are expensive
  add(`Premium not rich (IVP ≤ ${ctx.ivpMaxBuy ?? 70})`, !(ctx.ivp != null && ctx.ivp > (ctx.ivpMaxBuy ?? 70)),
      ctx.ivp != null ? `IVP ${ctx.ivp}` : 'IVP n/a — allowed');
  add(`Trades today < ${ctx.maxTrades}`, (ctx.tradesToday || 0) < ctx.maxTrades, `${ctx.tradesToday || 0} done`);
  add('No open position', !ctx.hasOpen, ctx.hasOpen ? 'position open' : 'clear');
  add('Daily loss cap', !ctx.dailyLossHit, ctx.dailyLossHit ? 'loss cap hit — stand down' : 'ok');
  add('Square-off window', !ctx.pastSquareOff, ctx.pastSquareOff ? 'too late to enter' : 'ok');
  const go = checks.every(c => c.pass);
  return { go, checks, lots: go ? (ctx.lots || 1) : 0 };
}

// ── PURE: 4b. range gate — the VALIDATED edge: defined-risk premium selling ──
// Fires only when there is NO directional trade (condor wants a quiet market),
// IVP says premium is rich enough to sell, and the event calendar is clean.
function rangeGate(ctx) {
  const checks = [];
  const add = (name, pass, note) => checks.push({ name, pass: !!pass, note });
  add('Market hours', ctx.inMarketHours, ctx.inMarketHours ? 'open' : 'closed');
  add('No directional trade', !ctx.directionalGo && (ctx.decision === 'HOLD' || (ctx.probability || 0) < (ctx.dirMinProb || 65)),
      ctx.directionalGo ? 'directional play has priority' : `${ctx.decision} ${ctx.probability ?? ''}%`);
  add(`IVP ≥ ${ctx.ivpMin}% (sell only rich premium)`, ctx.ivp != null && ctx.ivp >= ctx.ivpMin,
      ctx.ivp != null ? `IVP ${ctx.ivp}` : 'IVP unavailable — no sell');
  // Phase-1 VRP regime gate: sell only when the regime engine says SELL-ON.
  // T26 (owner A3, 2026-10-11): FAIL CLOSED. A missing regime (null / undefined / '' /
  // 'UNKNOWN' / 'n/a') used to be "allowed — falls back to IVP". It now blocks: no regime,
  // no condor. Same for a missing/non-numeric event-risk score (was read as 0 = calm).
  const miss = condorMissingInputs(ctx);
  add('Regime SELL-ON', ctx.regime === 'SELL-ON',
      ctx.regime && !miss.includes('regime-missing') ? `regime ${ctx.regime}` : 'regime n/a — no sell (fail-closed)');
  add('Event risk < 50', !miss.includes('event-risk-missing') && ctx.eventRisk < 50,
      miss.includes('event-risk-missing') ? 'event risk n/a — no sell (fail-closed)' : `score ${ctx.eventRisk}`);
  add('VIX < 20 (no panic)', !miss.includes('vix-missing') && ctx.vix > 0 && ctx.vix < 20,
      miss.includes('vix-missing') ? 'VIX n/a — no sell (fail-closed)' : `VIX ${ctx.vix}`);
  add(`Condors today < ${ctx.maxSell}`, (ctx.sellsToday || 0) < ctx.maxSell, `${ctx.sellsToday || 0} done`);
  add('No open condor', !ctx.hasOpenCondor, ctx.hasOpenCondor ? 'condor open' : 'clear');
  add('Daily loss cap', !ctx.dailyLossHit, ctx.dailyLossHit ? 'loss cap hit — stand down' : 'ok');
  add('Entry window', !ctx.pastLastEntry, ctx.pastLastEntry ? 'too late to enter' : 'ok');
  const go = checks.every(c => c.pass);
  return { go, checks, lots: go ? (ctx.lots || 1) : 0, missing: miss };
}

/* T26 — which condor inputs are ABSENT (not merely unfavourable). A known regime that is
   not SELL-ON (REDUCE, STAND-DOWN) is a normal "no", not missing data. */
const REGIME_MISSING = new Set(['', 'UNKNOWN', 'N/A', 'NA', 'NULL', 'UNDEFINED']);
function condorMissingInputs(ctx) {
  const out = [];
  const r = ctx.regime;
  if (r == null || typeof r !== 'string' || REGIME_MISSING.has(r.trim().toUpperCase())) out.push('regime-missing');
  if (typeof ctx.eventRisk !== 'number' || !Number.isFinite(ctx.eventRisk)) out.push('event-risk-missing');
  if (typeof ctx.vix !== 'number' || !Number.isFinite(ctx.vix) || ctx.vix <= 0) out.push('vix-missing');
  return out;
}

// keep only numeric factor scores for the learner (credit assignment on close)
function snapshotFactors(factors) {
  const out = {};
  for (const [k, f] of Object.entries(factors || {})) {
    if (f && f.available !== false && typeof f.score === 'number' && f.kind !== 'risk') out[k] = f.score;
  }
  return out;
}

// ── the engine ────────────────────────────────────────────────────────────────
class AgentsEngine {
  constructor(cfg = {}) {
    this.enabled = String(cfg.enabled ?? process.env.AI_AGENTS_ENABLED ?? 'true').toLowerCase() === 'true';
    this.tpPct = parseFloat(cfg.tpPct ?? process.env.AGENTS_TP_PCT ?? 40);        // book profit +40%
    this.slPct = parseFloat(cfg.slPct ?? process.env.AGENTS_SL_PCT ?? 20);        // cut at -20%
    this.trailAtPct = parseFloat(cfg.trailAtPct ?? process.env.AGENTS_TRAIL_AT ?? 30);
    this.trailGiveback = parseFloat(cfg.trailGiveback ?? process.env.AGENTS_TRAIL_GB ?? 15);
    this.minProb = parseFloat(cfg.minProb ?? process.env.AGENTS_MIN_PROB ?? 65);  // high bar — trade rarely
    this.maxTradesPerDay = parseInt(cfg.maxTradesPerDay ?? process.env.AGENTS_MAX_TRADES ?? 3);
    this.maxDailyLoss = parseFloat(cfg.maxDailyLoss ?? process.env.AGENTS_MAX_DAILY_LOSS ?? 5000); // ₹ paper
    this.squareOffMins = hhmm(cfg.squareOff ?? process.env.AGENTS_SQUAREOFF ?? '15:15');
    this.lastEntryMins = hhmm(cfg.lastEntry ?? process.env.AGENTS_LAST_ENTRY ?? '14:45');
    this.qty = parseInt(cfg.qty ?? process.env.AGENTS_QTY ?? 1);
    // instruments the whole pipeline runs on — NIFTY + SENSEX + BANKNIFTY by default
    this.instruments = (cfg.instruments || (process.env.AGENTS_INSTRUMENTS || 'NIFTY,SENSEX,BANKNIFTY').split(','))
      .map(s => String(s).trim().toUpperCase()).filter(i => lotOf(i) != null);   // C1b: registry is the whitelist

    // ── the VALIDATED edge: defined-risk premium selling (iron condor) ──
    this.sellEnabled = String(cfg.sellEnabled ?? process.env.AGENTS_SELL_ENABLED ?? 'false'   /* was 'true'. A permission granted when unstated is not a permission. Task 2b. */).toLowerCase() === 'true';
    this.sellTpPct = parseFloat(cfg.sellTpPct ?? process.env.AGENTS_SELL_TP ?? 50);          // book at 50% of credit captured
    this.sellStopMult = parseFloat(cfg.sellStopMult ?? process.env.AGENTS_SELL_STOP ?? 1.6); // exit if cost-to-close ≥ credit×1.6
    this.shortSteps = parseInt(cfg.shortSteps ?? process.env.AGENTS_SHORT_STEPS ?? 2);       // shorts at ATM ± 2 strikes
    this.wingSteps = parseInt(cfg.wingSteps ?? process.env.AGENTS_WING_STEPS ?? 4);          // wings at ATM ± 4 strikes
    this.ivpMinSell = parseFloat(cfg.ivpMinSell ?? process.env.AGENTS_IVP_MIN_SELL ?? 50);   // sell only rich premium
    this.ivpMaxBuy = parseFloat(cfg.ivpMaxBuy ?? process.env.AGENTS_IVP_MAX_BUY ?? 70);      // don't buy rich premium
    this.maxSellPerDay = parseInt(cfg.maxSellPerDay ?? process.env.AGENTS_MAX_SELL_TRADES ?? 1);

    /* T26 (owner A3): every condor decision the fail-closed rule refused, by reason
       (flag-off, regime-missing, event-risk-missing, vix-missing, gate-error). Counted per
       decision, logged at most once per reason per 15 min. Process-lifetime, not persisted. */
    this._condorBlocked = {};
    this._condorBlockedLast = {};    // reason -> { at, inst, detail }
    this._condorLogAt = {};          // reason -> ms of the last console line
    this._open = new Map();          // inst -> directional paper position
    this._openCondor = new Map();    // inst -> condor paper position (multi-day hold)
    this._day = null;
    this._tradesToday = {};
    this._sellsToday = {};
    this._closedToday = [];
    /* PATHS THROUGH dataPath, NOT __dirname — the root cause of the fossil.
       ────────────────────────────────────────────────────────────────────────
       These were `path.join(__dirname, 'data', ...)`, which no test can
       redirect. `test/agents-engine.test.js:78` pointed `_tradesFile` at a temp
       file and did NOT point `_openFile` anywhere, so every `npm test` run
       called `_enter()` with the fixture chain — atm 24000, ce.ltp 100,
       probability 72, mins 600 — and `_saveOpen()` wrote that position into the
       REAL data/ai-agents-open.json.

       The next server boot restored it, managed it against a live chain where
       24000 CE is worth 10 against an entry of 100, stopped it out, and wrote
       the close to the REAL ledger. Thirty-eight times, across 25 days: one
       genuine OPEN line in the log against 24 CLOSE lines.

       In July, with NIFTY near 24,000, those harvests fabricated +421,393 of
       profit and made this the only engine in the repository that looked like it
       worked. See docs/124, docs/127, docs/129.

       `dataPath` requires an override name, so a path that cannot be redirected
       is now a TypeError at construction rather than a silent write into
       production. */
    this._tradesFile = dataPath('ai-agents-trades.json', 'AI_AGENTS_TRADES_FILE');
    this._openFile = dataPath('ai-agents-open.json', 'AI_AGENTS_OPEN_FILE');
    /* Positions restored from disk whose strike is not in the live chain. Held,
       never managed, never auto-closed. See the fossil guard in tick(). */
    this._orphans = new Map();
    this._impactFile = dataPath('ai-agents-impact-history.json', 'AI_AGENTS_IMPACT_FILE');
    this._allTrades = this._loadTrades();
    this._impactHistory = this._loadImpactHistory();          // stock-analysis archive — grows over time, survives restarts
    this._impactSeen = new Set(this._impactHistory.map(h => h.key));  // dedup: never archive the same event twice
    this._loadOpen();                // condors hold across days → survive restarts
    this.onLearn = null;             // (trade) => void — feeds the confluence learner

    const mk = (key, emoji, name, role) => ({ key, emoji, name, role, state: 'IDLE', lastRun: null, output: null });
    this.agents = {
      news: mk('news', '📰', 'News Scout', 'deal-class events from live feeds'),
      impact: mk('impact', '🎯', 'Impact Analyst', 'affected stocks + probability with parameters'),
      signal: mk('signal', '🧠', 'Signal Agent', '11-factor master verdict × news bias'),
      risk: mk('risk', '🛡️', 'Risk Manager', 'GO/NO-GO gate, sizing, loss caps'),
      executor: mk('executor', '⚡', 'Executor', 'PAPER entries + profit booking'),
      analyst: mk('analyst', '🔎', 'Stock Analyst', 'ask any stock → live market + news verdict'),
    };
    this.agents.analyst.state = 'ON-DEMAND';
  }

  // stamp the on-demand Stock Analyst card after each query (server calls this)
  noteAnalyst(out) {
    if (!out || !out.ok) return;
    this._stamp('analyst', 'ACTIVE', {
      symbol: out.symbol, price: out.quote?.price, changePct: out.quote?.changePct,
      direction: out.verdict?.direction, probability: out.verdict?.probability,
      articles: out.news?.articles ?? 0,
    });
  }

  // ── persistence (MIGRATION C3-03: atomic + fail-closed) ────────────────────
  //
  // Was: `catch { return [] }` on load and `catch (_) {}` on a non-atomic writeFileSync.
  // A crash mid-write truncated the ledger; the next boot read it as empty; the first
  // save of the day overwrote it. Every trade gone, silently.
  //
  // The dangerous step is the SAVE. So: atomic write + .bak, recover a corrupt ledger
  // from .bak, and if it is unrecoverable mark `_ledgerCorrupt` and REFUSE to save.
  // The corrupt bytes stay on disk for forensics. status() surfaces it.
  _loadTrades() {
    this._ledgerCorrupt = false;
    try {
      const rows = safeWrite.readJsonSync(this._tradesFile, {
        fallback: [],
        onRecover: (reason, bak) => console.warn(`[agents] trade ledger was corrupt (${reason}); recovered from ${bak}.`),
      });
      return Array.isArray(rows) ? rows : [];
    } catch (e) {
      this._ledgerCorrupt = true;
      this._ledgerCorruptReason = e.message;
      console.error(`[agents] TRADE LEDGER UNRECOVERABLE: ${e.message}`);
      console.error('[agents] Saving is DISABLED for this ledger. The file is untouched.');
      return [];
    }
  }
  _saveTrades() {
    if (this._ledgerCorrupt) return;   // never write [] over a ledger we could not read
    try { safeWrite.writeJsonSync(this._tradesFile, this._allTrades.slice(-5000), { backup: true }); this._lastSaveError = null; }
    catch (e) { this._lastSaveError = `trades: ${e.message}`; console.error(`[agents] trade ledger save failed: ${e.message}`); }
  }

  // ── stock-analysis archive: every deal-radar analysis is saved once and kept forever ──
  _loadImpactHistory() {
    this._impactCorrupt = false;
    try {
      const rows = safeWrite.readJsonSync(this._impactFile, {
        fallback: [],
        onRecover: (reason, bak) => console.warn(`[agents] impact archive was corrupt (${reason}); recovered from ${bak}.`),
      });
      return Array.isArray(rows) ? rows : [];
    } catch (e) {
      // "Saved once and kept forever" — never overwrite an archive we cannot read.
      this._impactCorrupt = true;
      console.error(`[agents] IMPACT ARCHIVE UNRECOVERABLE: ${e.message}. Saving disabled; file untouched.`);
      return [];
    }
  }
  _saveImpactHistory() {
    if (this._impactCorrupt) return;
    try { safeWrite.writeJsonSync(this._impactFile, this._impactHistory.slice(-4000), { backup: true }); }
    catch (e) { this._lastSaveError = `impact: ${e.message}`; console.error(`[agents] impact archive save failed: ${e.message}`); }
  }
  // append newly-analysed stock events (deduped by stable event key) so old analysis stays available
  _archiveImpacts(hits, date) {
    let added = 0;
    for (const i of hits) {
      const key = String(i.id || `${i.title}|${i.ts}`);
      if (this._impactSeen.has(key)) continue;
      this._impactSeen.add(key);
      this._impactHistory.push({
        key, date, ts: i.ts, analysedAt: new Date().toISOString(),
        title: i.title, source: i.source, url: i.url, type: i.eventType,
        direction: i.direction, probability: i.probability, expectedMovePct: i.expectedMovePct,
        stocks: i.stockImpacts.map(s => s.symbol), params: i.params,
      });
      added++;
    }
    if (added) this._saveImpactHistory();
    return added;
  }

  // one-time backfill: replay archived news files (data/news/news-YYYY-MM-DD.jsonl) through the
  // SAME detector + impact math so the archive gains the older analysis it never captured live.
  // Each event is scored as-of ~30min after publish so recency mirrors a fresh live scan.
  backfillFromNews(newsDir) {
    const fs = require('fs'), p = require('path');
    let files;
    try { files = fs.readdirSync(newsDir).filter(f => /^news-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort(); }
    catch { return { added: 0, files: 0, error: 'news dir unreadable' }; }
    let added = 0;
    for (const f of files) {
      let items = [];
      try {
        items = fs.readFileSync(p.join(newsDir, f), 'utf8').split('\n')
          .filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      } catch { continue; }
      const events = detectDealEvents(items, { maxAgeH: 1e7 });   // huge window → keep every archived item
      const hits = events
        .map(ev => computeImpact(ev, { now: ev.ts + 30 * 60000 }))   // recency as-of 30min post-publish
        .filter(i => i.stockImpacts.length);
      for (const h of hits) added += this._archiveImpacts([h], new Date(h.ts + 5.5 * 3600000).toISOString().slice(0, 10));
    }
    // keep the archive chronological so history reads oldest→newest consistently
    this._impactHistory.sort((a, b) => (a.ts || 0) - (b.ts || 0));
    if (added) this._saveImpactHistory();
    return { added, files: files.length };
  }

  // record what the stock ACTUALLY did after a prediction, so accuracy can be measured.
  // patch: { actualMovePct, hit, baselineClose, outcomeClose, outcomeDate }
  applyOutcome(key, patch) {
    const e = this._impactHistory.find(h => h.key === key);
    if (!e) return false;
    Object.assign(e, patch, { scoredAt: new Date().toISOString() });
    this._saveImpactHistory();
    return true;
  }

  // predictions still awaiting an outcome (directional only — FLAT has nothing to score),
  // old enough that the stock has had ≥1 trading day to react.
  pendingOutcomes(todayStr) {
    return this._impactHistory.filter(h =>
      h.actualMovePct == null && h.direction && h.direction !== 'FLAT' &&
      (h.stocks || []).length && h.date && h.date < todayStr);
  }

  // aggregate accuracy over everything scored so far — direction hit-rate + move error.
  accuracyStats() {
    const scored = this._impactHistory.filter(h => h.actualMovePct != null && h.hit != null);
    const n = scored.length;
    if (!n) return { scored: 0, pending: this._impactHistory.filter(h => h.actualMovePct == null).length, hitRate: null, byType: [], byDirection: [] };
    const hits = scored.filter(h => h.hit).length;
    const absErr = scored.reduce((s, h) => s + Math.abs((h.expectedMovePct || 0) - (h.actualMovePct || 0)), 0) / n;
    const avgActualAbs = scored.reduce((s, h) => s + Math.abs(h.actualMovePct || 0), 0) / n;

    // break the hit-rate down by group so we can see WHERE the edge is (event type, direction)
    const breakdown = (keyFn) => {
      const g = {};
      for (const h of scored) { const k = keyFn(h) || '—'; (g[k] = g[k] || []).push(h); }
      return Object.entries(g)
        .map(([k, arr]) => ({ key: k, scored: arr.length, hits: arr.filter(x => x.hit).length,
          hitRate: round(arr.filter(x => x.hit).length / arr.length * 100, 1) }))
        .sort((a, b) => b.scored - a.scored);
    };
    return {
      scored: n, hits, hitRate: round(hits / n * 100, 1),
      meanAbsMoveError: round(absErr, 2), avgActualAbsMove: round(avgActualAbs, 2),
      pending: this._impactHistory.filter(h => h.actualMovePct == null && h.direction !== 'FLAT').length,
      byType: breakdown(h => h.type),
      byDirection: breakdown(h => h.direction),
    };
  }

  // OPEN POSITIONS. Condors hold across restarts, so a truncated file here loses track of
  // REAL open risk: the engine would believe it is flat and could open a second condor on
  // top of a live one. Recover from .bak; if unrecoverable, refuse to save and leave the
  // file alone for manual reconciliation.
  _loadOpen() {
    this._openCorrupt = false;
    let o;
    try {
      o = safeWrite.readJsonSync(this._openFile, {
        fallback: { condors: [], directional: [] },
        onRecover: (reason, bak) => console.warn(`[agents] open-positions file was corrupt (${reason}); recovered from ${bak}.`),
      });
    } catch (e) {
      this._openCorrupt = true;
      console.error(`[agents] OPEN POSITIONS UNRECOVERABLE: ${e.message}`);
      console.error('[agents] The engine cannot know what is open. Saving disabled; file untouched. Reconcile by hand.');
      return;
    }
    for (const p of (o && o.condors) || []) this._openCondor.set(p.inst, p);
    for (const p of (o && o.directional) || []) this._open.set(p.inst, p);
  }
  _saveOpen() {
    if (this._openCorrupt) return;
    try {
      safeWrite.writeJsonSync(this._openFile,
        { condors: [...this._openCondor.values()], directional: [...this._open.values()] }, { backup: true });
      this._lastSaveError = null;
    } catch (e) { this._lastSaveError = `open: ${e.message}`; console.error(`[agents] open-positions save failed: ${e.message}`); }
  }
  _ist() { const d = new Date(Date.now() + 5.5 * 3600 * 1000); return { date: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes() }; }
  /* T26 — FAIL-CLOSED CONDOR DECISION (owner approval A3, 2026-10-11; docs/228 §T26).
     The condor opens only when ALL of these hold: the enable flag is exactly `true`, the
     context builds without throwing, rangeGate runs without throwing, and regime / event
     risk / VIX are all present. Anything else → { go:false, blocked:<reason> }: no paper
     entry, the reason counted in _condorBlocked and logged (rate-limited).
     Missing inputs are counted only in market hours — outside hours the market-hours check
     already refuses, and the server does not compute regimes then (counting would be noise).
     The flag-off and error reasons are counted always. */
  _condorGate(inst, buildCtx, inMarketHours) {
    if (this.sellEnabled !== true) {
      this._noteCondorBlocked('flag-off', inst, `sellEnabled=${JSON.stringify(this.sellEnabled)} (needs exactly true)`);
      return { go: false, checks: [], note: 'sell play disabled', blocked: 'flag-off' };
    }
    let g;
    try {
      g = rangeGate(buildCtx());
    } catch (e) {
      this._noteCondorBlocked('gate-error', inst, (e && e.message) || String(e));
      return { go: false, checks: [], note: 'condor gate error — fail-closed, no entry', blocked: 'gate-error',
        error: (e && e.message) || String(e) };
    }
    const missing = (g && g.missing) || [];
    if (missing.length && inMarketHours) for (const r of missing) this._noteCondorBlocked(r, inst, 'input absent');
    if (missing.length) return { ...g, go: false, lots: 0, blocked: missing[0] };
    return g;
  }

  _noteCondorBlocked(reason, inst, detail) {
    this._condorBlocked[reason] = (this._condorBlocked[reason] || 0) + 1;
    this._condorBlockedLast[reason] = { at: new Date().toISOString(), inst, detail };
    const now = Date.now();
    // flag-off is the normal default state (sell play off): one line a day, not one per tick
    const windowMs = reason === 'flag-off' ? 24 * 3600000 : 15 * 60000;
    if (!(now - (this._condorLogAt[reason] || 0) < windowMs)) {
      this._condorLogAt[reason] = now;
      console.warn(`[agents] condor FAIL-CLOSED (${reason}) ${inst}: ${detail} — no entry `
        + `[count ${this._condorBlocked[reason]}; next line for this reason in ≥${reason === 'flag-off' ? '24 h' : '15 min'}]`);
    }
  }

  _resetIfNewDay(date) { if (this._day !== date) { this._day = date; this._tradesToday = {}; this._sellsToday = {}; this._closedToday = []; } }
  _dailyPnl() { return this._closedToday.reduce((s, t) => s + (t.pnl || 0), 0); }
  _stamp(agent, state, output) { const a = this.agents[agent]; a.state = state; a.lastRun = new Date().toISOString(); a.output = output; }

  /**
   * One pipeline pass. All live data arrives via `deps` (nothing fetched here):
   *   { newsItems, masters:{NIFTY,SENSEX}, chains:{NIFTY:{atm,rows},SENSEX:{...}},
   *     vix:{value,regime}, eventRisk, inMarketHours }
   */
  tick(deps = {}) {
    if (!this.enabled) return { skipped: 'disabled' };
    const { date, mins } = this._ist();
    this._resetIfNewDay(date);

    // 1. NEWS SCOUT
    const events = detectDealEvents(deps.newsItems || [], { maxAgeH: 24 });
    this._stamp('news', events.length ? 'ACTIVE' : 'WATCHING',
      { events: events.length, latest: events[0] ? { title: events[0].title, type: events[0].eventType, at: events[0].publishedAt } : null });

    // 2. IMPACT ANALYST
    const impacts = events.slice(0, 25).map(ev => computeImpact(ev));
    const totalBias = { NIFTY: 0, SENSEX: 0, BANKNIFTY: 0 };
    for (const im of impacts) for (const idx of this.instruments) totalBias[idx] += im.indexBias[idx] || 0;
    for (const idx of this.instruments) totalBias[idx] = round(clamp(totalBias[idx], -20, 20));
    const stockHits = impacts.filter(i => i.stockImpacts.length);
    this._archiveImpacts(stockHits, date);   // persist every new analysis — old data stays available forever
    this._stamp('impact', stockHits.length ? 'ACTIVE' : 'WATCHING',
      { analyzed: impacts.length, withStocks: stockHits.length, indexBias: totalBias,
        archived: this._impactHistory.length,
        top: stockHits.slice(0, 8).map(i => ({ title: i.title, type: i.eventType, direction: i.direction,
          probability: i.probability, expectedMovePct: i.expectedMovePct,
          stocks: i.stockImpacts.map(s => s.symbol), params: i.params })) });

    // 3. SIGNAL AGENT — fuses master verdict × news bias for every instrument
    const combined = {};
    for (const inst of this.instruments) combined[inst] = combineSignal(deps.masters?.[inst], totalBias[inst]);
    this._stamp('signal', 'ACTIVE', this.instruments.reduce((o, i) => (o[i] = combined[i], o), {}));

    // 4 + 5. RISK GATE → EXECUTOR, per instrument · two plays:
    //   DIR BUY (rare, prob-gated)  +  RANGE CONDOR (the validated selling edge)
    const vixExtreme = (deps.vix?.value || 0) >= 22;
    const ivp = deps.ivp != null && isFinite(deps.ivp) ? round(deps.ivp, 1) : null;
    const gates = {}, sellGates = {}, actions = [];
    for (const inst of this.instruments) {
      const sig = combined[inst];
      const gate = riskGate({
        inMarketHours: !!deps.inMarketHours, decision: sig.decision, probability: sig.probability,
        minProb: this.minProb, vixExtreme, vixNote: deps.vix ? `VIX ${deps.vix.value} ${deps.vix.regime || ''}` : null,
        eventRisk: deps.eventRisk, ivp, ivpMaxBuy: this.ivpMaxBuy,
        maxTrades: this.maxTradesPerDay, tradesToday: this._tradesToday[inst] || 0,
        hasOpen: this._open.has(inst), dailyLossHit: this._dailyPnl() <= -this.maxDailyLoss,
        pastSquareOff: mins >= this.lastEntryMins, lots: this.qty,
      });
      gates[inst] = gate;

      const sellGate = this._condorGate(inst, () => ({
        inMarketHours: !!deps.inMarketHours, directionalGo: gate.go, decision: sig.decision,
        probability: sig.probability, dirMinProb: this.minProb, ivp, ivpMin: this.ivpMinSell,
        regime: deps.regimes ? deps.regimes[inst] : null,
        eventRisk: deps.eventRisk, vix: deps.vix?.value, maxSell: this.maxSellPerDay,
        sellsToday: this._sellsToday[inst] || 0, hasOpenCondor: this._openCondor.has(inst),
        dailyLossHit: this._dailyPnl() <= -this.maxDailyLoss, pastLastEntry: mins >= this.lastEntryMins, lots: this.qty,
      }), !!deps.inMarketHours);
      sellGates[inst] = sellGate;

      const chain = deps.chains?.[inst];
      const factors = snapshotFactors(deps.masters?.[inst]?.factors);

      // manage whatever is open first (directional intraday + condor multi-day)
      const pos = this._open.get(inst);
      /* THE FOSSIL GUARD — added 2026-09-09, after a measured defect.
         ────────────────────────────────────────────────────────────────────
         A NIFTY 24000 CE at entry 100 sat in data/ai-agents-open.json from
         2026-07, when 24000 WAS the at-the-money strike and 100 WAS its
         premium. NIFTY then moved 550 points away. The position was still
         restored and still managed against the LIVE chain, where that strike
         is worth 10, so it stopped out — and was written to the trades ledger.
         Thirty-seven times.

         Those 37 rows carried +421,393 of the ledger's P&L. The other 99 rows
         totalled -25,156. The engine looked profitable because of a position
         that no longer existed. Measured in docs/124.

         So a position is checked against the chain it is about to be managed
         against. If its strike is not in that chain, it is not stale data — it
         is data about a different market, and managing it produces a fabricated
         P&L that looks exactly like a real one.

         It is NOT auto-closed. Closing writes a number to the ledger, and a
         fabricated close is the thing this guard exists to prevent. It is
         quarantined, counted and reported, and a human decides. */
      if (pos && chain) {
        const known = (chain.rows || []).some((r) => Number(r.strike) === Number(pos.strike));
        if (!known) {
          if (!this._orphans.has(inst)) {
            console.error(`[agents] ORPHANED POSITION — ${inst} ${pos.side} ${pos.strike} @ ${pos.entry} `
              + `is not in the live chain (atm ${chain.atm}). It is NOT being managed and NOT being `
              + 'closed: closing it would write a fabricated P&L to the ledger. Reconcile '
              + 'data/ai-agents-open.json by hand.');
          }
          this._orphans.set(inst, {
            inst, side: pos.side, strike: pos.strike, entry: pos.entry,
            openedAt: pos.openedAt || null, chainAtm: chain.atm,
            detectedAt: new Date().toISOString(),
            reason: `strike ${pos.strike} is not in the live chain (atm ${chain.atm})`,
          });
        } else {
          this._orphans.delete(inst);
          const act = this._manage(inst, pos, chain, mins);
          if (act) actions.push(act);
        }
      }
      const condor = this._openCondor.get(inst);
      if (condor && chain) { const act = this._manageCondor(inst, condor, chain, date, mins); if (act) actions.push(act); }

      // entries — directional play has priority; condor only in quiet markets
      if (gate.go && chain && !this._open.has(inst)) {
        const act = this._enter(inst, sig, chain, mins, factors);
        if (act) actions.push(act);
      } else if (sellGate.go && chain && !this._openCondor.has(inst)) {
        const act = this._enterCondor(inst, chain, date, mins, { ivp, expiry: deps.expiries?.[inst] || null });
        if (act) actions.push(act);
      }
    }
    this._stamp('risk', Object.values(gates).some(g => g.go) || Object.values(sellGates).some(g => g.go) ? 'GO' : 'HOLDING',
      { ...gates, sell: sellGates, ivp });
    this._stamp('executor', (this._open.size + this._openCondor.size) ? 'IN TRADE' : 'STANDBY', {
      open: [...this._open.values()], condors: [...this._openCondor.values()],
      closedToday: this._closedToday, dayPnl: round(this._dailyPnl()),
      tradesToday: this._tradesToday, sellsToday: this._sellsToday, actions,
    });

    return { events: events.length, impacts: impacts.length, combined, gates, sellGates, actions };
  }

  _enter(inst, sig, chain, mins, factors) {
    const side = sig.decision === 'BUY' ? 'CE' : 'PE';
    /* The same defect from the other end: an entry taken against a chain whose
       ATM no longer exists in its own rows is an entry at a price nobody quoted. */
    const row = (chain.rows || []).find(r => Number(r.strike) === Number(chain.atm));
    if (!row) return null;
    const ltp = side === 'CE' ? Number(row?.ce?.ltp || 0) : Number(row?.pe?.ltp || 0);
    if (!(ltp > 0)) return null;
    const lot = lotOf(inst);                    // C1b: registry, never a hardcoded fallback
    if (!lot) return null;                      // unknown contract size → refuse, do not guess
    const pos = {
      inst, kind: 'DIR', side, strike: Number(chain.atm), entry: round(ltp), last: ltp, peak: ltp,
      qty: this.qty, lot, lotSource: LOT_SOURCE_REGISTRY, calcVersion: 2,
      openMins: mins, openedAt: new Date().toISOString(),
      probability: sig.probability, newsAligned: !!sig.aligned, mode: 'PAPER',
      factors: factors && Object.keys(factors).length ? factors : null,   // for the learner on close
    };
    /* T130 (A17): shared paper risk gate, injected by server.js only (docs/244). Refused → no entry. */
    if (this.paperGate) {
      const g = this.paperGate.tryEnter({ engine: 'ai-agents', symbol: inst, key: `${inst}|DIR|${side}` });
      if (!g.allow) { this._gateRefused = { inst, kind: 'DIR', at: Date.now(), reasons: g.reasons }; return null; }
      pos.gateId = g.id;
    }
    this._open.set(inst, pos);
    this._tradesToday[inst] = (this._tradesToday[inst] || 0) + 1;
    this._saveOpen();
    return { action: 'OPEN', ...pos };
  }

  _manage(inst, pos, chain, mins) {
    const row = (chain.rows || []).find(r => Number(r.strike) === pos.strike);
    const cur = pos.side === 'CE' ? Number(row?.ce?.ltp || 0) : Number(row?.pe?.ltp || 0);
    if (cur > 0) pos.last = cur;
    const ltp = pos.last || pos.entry;
    if (ltp > pos.peak) pos.peak = ltp;
    const chgPct = (ltp - pos.entry) / pos.entry * 100;
    const peakPct = (pos.peak - pos.entry) / pos.entry * 100;
    let reason = null;
    if (chgPct >= this.tpPct) reason = 'TARGET';
    else if (chgPct <= -this.slPct) reason = 'STOP_LOSS';
    else if (peakPct >= this.trailAtPct && (peakPct - chgPct) >= this.trailGiveback) reason = 'TRAIL';
    else if (mins >= this.squareOffMins) reason = 'SQUARE_OFF';
    if (!reason) return null;
    return this._close(inst, pos, ltp, reason);
  }

  /**
   * MIGRATION C1b — classify a closing position as legacy (pre-registry lot) or current.
   * Positions opened before the migration persist with their old lot and no calcVersion;
   * we do NOT retroactively re-lot them (that would change the entry basis mid-position).
   * Their pnl IS the legacy value. New positions carry calcVersion 2 from the registry and
   * have no legacy counterpart, so pnlLegacy is null rather than an invented counterfactual.
   */
  _closeCalcMeta(pos, pnl) {
    const calcVersion = pos.calcVersion ?? 1;
    const lotSource = pos.lotSource ?? LOT_SOURCE_LEGACY_OPEN;
    return { calcVersion, lotSource, pnlLegacy: calcVersion === 1 ? pnl : null };
  }

  /**
   * MIGRATION C1b — split reported P&L into legacy (pre-registry lot) vs current so every
   * report can label its numbers. Historical records carry no calcVersion → legacy.
   */
  _calcBreakdown(all) {
    const sum = a => round(a.reduce((s, t) => s + (Number(t.pnl) || 0), 0));
    const v2 = all.filter(t => t.calcVersion === 2);
    const v1 = all.filter(t => t.calcVersion !== 2);
    return {
      mixed: v1.length > 0 && v2.length > 0,
      legacy: { trades: v1.length, netPnl: sum(v1),
        method: 'v1-legacy: units = qty × hardcoded lot (NIFTY 75 / BANKNIFTY 35) — overstated' },
      current: { trades: v2.length, netPnl: sum(v2),
        method: 'v2: units = qty × instrument-registry lotSize (broker contract master)' },
      note: 'allTime.netPnl is the raw sum across BOTH versions and is therefore mixed while `mixed` is true. Legacy trades are pre-migration-C1b records whose lot was hardcoded 75/35; they are preserved unmodified. Compare like-for-like using calc.current only.',
    };
  }

  _close(inst, pos, exitLtp, reason) {
    const units = pos.qty * pos.lot;
    const gross = (exitLtp - pos.entry) * units;
    const charges = roundTripCharges(pos.entry, exitLtp, units).total;
    const pnl = round(gross - charges);
    // C1b: a position opened before this migration restored with its pre-registry lot and
    // no calcVersion. Close it on the lot it was opened with (entry/exit consistency) and
    // mark it legacy; its pnl IS the legacy value. New positions are calcVersion 2.
    const { calcVersion, lotSource, pnlLegacy } = this._closeCalcMeta(pos, pnl);
    const rec = { ...pos, exit: round(exitLtp), exitAt: new Date().toISOString(), reason, gross: round(gross), charges: round(charges), pnl, calcVersion, lotSource, pnlLegacy };

    /* CAUSALITY, CHECKED AT THE ONE PLACE IT CAN BE.
       ────────────────────────────────────────────────────────────────────────
       A record whose exit does not follow its entry did not happen, whatever
       else it says. Nothing in this repository checked that until 2026-09-09,
       and the check belongs here rather than in a report: a report can only
       describe a ledger it has already been given.

       It is REFUSED, not corrected. A close with an impossible timestamp cannot
       be repaired into a real one — the P&L attached to it is as unexplained as
       the timestamp. The position stays open and is quarantined so a human sees
       it, which is the same choice the fossil guard above makes and for the same
       reason: an automatic fix here writes a number nobody can trace. */
    const tOpen = Date.parse(pos.openedAt || '');
    const tExit = Date.parse(rec.exitAt);
    if (Number.isFinite(tOpen) && tExit <= tOpen) {
      this._orphans.set(inst, {
        inst, side: pos.side, strike: pos.strike, entry: pos.entry,
        openedAt: pos.openedAt || null, chainAtm: null,
        detectedAt: new Date().toISOString(),
        reason: `close at ${rec.exitAt} is not after the open at ${pos.openedAt}. A trade whose exit `
              + 'does not follow its entry did not happen; the record is REFUSED and the position is '
              + 'left open for a human to reconcile.',
      });
      console.error(`[agents] REFUSED A CLOSE — ${inst} ${pos.side} ${pos.strike}: exit ${rec.exitAt} `
        + `is not after open ${pos.openedAt}. Nothing written to the ledger.`);
      return null;
    }

    if (this.paperGate) this.paperGate.exit({ engine: 'ai-agents', id: pos.gateId || null, pnl: rec.pnl, reason: rec.reason });
    this._open.delete(inst);
    this._closedToday.push(rec);
    this._allTrades.push(rec);
    this._saveTrades();
    this._saveOpen();
    // teach the confluence learner: which factors were right/wrong on this trade
    if (this.onLearn && pos.factors && pnl !== 0) {
      try { this.onLearn({ inst, decision: pos.side === 'CE' ? 'BUY' : 'SELL', result: pnl > 0 ? 'WIN' : 'LOSS', factors: pos.factors, pnl }); } catch (e) { this.lastLearnError = e && e.message ? e.message : String(e); }
    }
    return { action: 'CLOSE', ...rec };
  }

  // ── the profit engine: defined-risk iron condor (paper) ────────────────────
  _condorLegLtps(chain, legs) {
    const find = k => (chain.rows || []).find(r => Number(r.strike) === k);
    return {
      sce: Number(find(legs.shortCE.strike)?.ce?.ltp || 0),
      spe: Number(find(legs.shortPE.strike)?.pe?.ltp || 0),
      wce: Number(find(legs.wingCE.strike)?.ce?.ltp || 0),
      wpe: Number(find(legs.wingPE.strike)?.pe?.ltp || 0),
    };
  }

  _enterCondor(inst, chain, date, mins, extra = {}) {
    // C1c-7: was `(inst === 'NIFTY' ? 50 : 100)` — the last hardcoded strike interval in
    // this module. Correct for the three enabled indices, but it silently mis-rounds
    // MIDCPNIFTY (interval 25). The registry is the source of truth.
    const step = Number(chain.step) || instrumentRegistry.step(inst);
    if (!step) return null;                     // unknown/disabled instrument → refuse
    const atm = Number(chain.atm);
    if (!atm) return null;
    const legs = {
      shortCE: { strike: atm + this.shortSteps * step, side: 'SELL', type: 'CE' },
      shortPE: { strike: atm - this.shortSteps * step, side: 'SELL', type: 'PE' },
      wingCE:  { strike: atm + this.wingSteps * step, side: 'BUY', type: 'CE' },
      wingPE:  { strike: atm - this.wingSteps * step, side: 'BUY', type: 'PE' },
    };
    const L = this._condorLegLtps(chain, legs);
    if (!(L.sce > 0 && L.spe > 0 && L.wce > 0 && L.wpe > 0)) return null;
    const credit = L.sce + L.spe - L.wce - L.wpe;
    if (!(credit > 0)) return null;
    legs.shortCE.entry = round(L.sce); legs.shortPE.entry = round(L.spe);
    legs.wingCE.entry = round(L.wce); legs.wingPE.entry = round(L.wpe);
    const lot = lotOf(inst);                    // C1b: registry, never a hardcoded fallback
    if (!lot) return null;                      // unknown contract size → refuse, do not guess
    const units = this.qty * lot;
    const pos = {
      inst, kind: 'CONDOR', legs, atm, step, credit: round(credit), lastCost: round(credit),
      qty: this.qty, lot, lotSource: LOT_SOURCE_REGISTRY, calcVersion: 2,
      openedAt: new Date().toISOString(), openDate: date, openMins: mins,
      expiry: extra.expiry || null, ivpAtEntry: extra.ivp ?? null, mode: 'PAPER',
      maxLossDefined: round((this.wingSteps - this.shortSteps) * step * units - credit * units),
    };
    if (this.paperGate) {
      const g = this.paperGate.tryEnter({ engine: 'ai-agents', symbol: inst, key: `${inst}|CONDOR` });
      if (!g.allow) { this._gateRefused = { inst, kind: 'CONDOR', at: Date.now(), reasons: g.reasons }; return null; }
      pos.gateId = g.id;
    }
    this._openCondor.set(inst, pos);
    this._sellsToday[inst] = (this._sellsToday[inst] || 0) + 1;
    this._saveOpen();
    return { action: 'OPEN', strategy: 'IRON_CONDOR', inst, credit: pos.credit,
      shorts: `${legs.shortPE.strike}PE/${legs.shortCE.strike}CE`, wings: `${legs.wingPE.strike}/${legs.wingCE.strike}`,
      ivp: extra.ivp ?? null };
  }

  _manageCondor(inst, pos, chain, date, mins) {
    const L = this._condorLegLtps(chain, pos.legs);
    // cost to close the structure now (buy back shorts, sell wings)
    if (L.sce > 0 && L.spe > 0) pos.lastCost = round(L.sce + L.spe - L.wce - L.wpe);
    const cost = pos.lastCost;
    const capturedPct = pos.credit > 0 ? (pos.credit - cost) / pos.credit * 100 : 0;
    let reason = null;
    if (capturedPct >= this.sellTpPct) reason = 'TARGET';                                  // theta done its job
    else if (cost >= pos.credit * this.sellStopMult) reason = 'STOP_LOSS';                 // structure went against us
    else if (pos.expiry && date >= pos.expiry && mins >= this.squareOffMins) reason = 'EXPIRY_CLOSE';
    if (!reason) return null;
    return this._closeCondor(inst, pos, cost, reason, L);
  }

  _closeCondor(inst, pos, exitCost, reason, exitLtps = {}) {
    const units = pos.qty * pos.lot;
    const gross = (pos.credit - exitCost) * units;
    // realistic charges: each of the 4 legs pays its own round-trip on entry & exit LTP
    const legExit = { shortCE: exitLtps.sce, shortPE: exitLtps.spe, wingCE: exitLtps.wce, wingPE: exitLtps.wpe };
    let charges = 0;
    try {
      charges = Object.entries(pos.legs).reduce((s, [k, leg]) =>
        s + roundTripCharges(Math.max(0.05, leg.entry), Math.max(0.05, Number(legExit[k]) || leg.entry), units).total, 0);
    } catch (_) { charges = 4 * 65 * pos.qty; }   // ₹65 charge-per-leg × 4 legs × lots (a COST estimate, not a lot size)
    const pnl = round(gross - charges);
    const { calcVersion, lotSource, pnlLegacy } = this._closeCalcMeta(pos, pnl);   // C1b
    const rec = { inst, kind: 'CONDOR', legs: pos.legs, credit: pos.credit, exitCost: round(exitCost),
      qty: pos.qty, lot: pos.lot, openedAt: pos.openedAt, exitAt: new Date().toISOString(),
      ivpAtEntry: pos.ivpAtEntry, reason, gross: round(gross), charges: round(charges), pnl, mode: 'PAPER',
      calcVersion, lotSource, pnlLegacy };
    if (this.paperGate) this.paperGate.exit({ engine: 'ai-agents', id: pos.gateId || null, pnl, reason });
    this._openCondor.delete(inst);
    this._closedToday.push(rec);
    this._allTrades.push(rec);
    this._saveTrades();
    this._saveOpen();
    return { action: 'CLOSE', strategy: 'IRON_CONDOR', ...rec };
  }

  status() {
    /* 05-10-2026: the headline counts only rows that can be trades (bt-paper-audit.splitPlausible).
       The 39 NIFTY CE rows with entry exactly 100 stay in the file, are listed as left out with the
       reason, and the raw total is still given — small, beside the real one. */
    const raw = this._allTrades;
    let split = { good: raw, bad: [], why: null };
    try { split = require('./bt-paper-audit').splitPlausible(raw); } catch (_) { /* audit unavailable → raw, said below */ }
    const all = split.good;
    const wins = all.filter(t => t.pnl > 0).length;
    const bucket = kind => {
      const b = all.filter(t => (t.kind || 'DIR') === kind);
      const w = b.filter(t => t.pnl > 0).length;
      return { trades: b.length, winRate: b.length ? round(w / b.length * 100, 1) : null, netPnl: round(b.reduce((s, t) => s + (t.pnl || 0), 0)) };
    };
    return {
      enabled: this.enabled, mode: 'PAPER',
      /* Quarantined positions. Present even when empty, because an absent field
         and an empty list read the same and only one of them means "checked". */
      orphans: [...this._orphans.values()],
      orphanNote: this._orphans.size
        ? 'A restored position is not in the live chain. It is NOT managed and NOT auto-closed — '
        + 'closing it would write a fabricated P&L. Reconcile data/ai-agents-open.json by hand.'
        : 'no quarantined positions',
      config: { tpPct: this.tpPct, slPct: this.slPct, trailAtPct: this.trailAtPct, trailGiveback: this.trailGiveback,
        minProb: this.minProb, maxTradesPerDay: this.maxTradesPerDay, maxDailyLoss: this.maxDailyLoss, qty: this.qty,
        sellEnabled: this.sellEnabled, sellTpPct: this.sellTpPct, sellStopMult: this.sellStopMult,
        shortSteps: this.shortSteps, wingSteps: this.wingSteps, ivpMinSell: this.ivpMinSell, ivpMaxBuy: this.ivpMaxBuy,
        maxSellPerDay: this.maxSellPerDay },
      agents: this.agents,
      /* T26 (owner A3): condor decisions refused by the fail-closed rule since process start. */
      condorFailClosed: {
        enabled: this.sellEnabled === true,
        blockedReasons: { ...this._condorBlocked },
        last: { ...this._condorBlockedLast },
        rule: 'Condor opens only with sellEnabled === true AND regime, event risk and VIX all present; '
          + 'missing input / gate error / flag not true → no entry, counted here (process lifetime).',
      },
      open: [...this._open.values()], condors: [...this._openCondor.values()],
      closedToday: this._closedToday, dayPnl: round(this._dailyPnl()),
      allTime: { trades: all.length, wins, winRate: all.length ? round(wins / all.length * 100, 1) : null,
        netPnl: round(all.reduce((s, t) => s + (t.pnl || 0), 0)),
        directional: bucket('DIR'), condor: bucket('CONDOR'),
        calc: this._calcBreakdown(all),
        leftOut: { trades: split.bad.length, netPnl: round(split.bad.reduce((s, t) => s + (Number(t.pnl) || 0), 0)), why: split.why },
        raw: { trades: raw.length, netPnl: round(raw.reduce((s, t) => s + (Number(t.pnl) || 0), 0)) } },
      lotSource: LOT_SOURCE_REGISTRY,
      lotSizes: Object.fromEntries(this.instruments.map(i => [i, lotOf(i)])),
      /* The condor half of this string used to read "follows the backtested selling
         edge (81% win, defined risk)". That number came from bt-strangle-costs.js,
         which chose its strikes from the CLOSING price of the day it traded; removed,
         the same strategy is a net loser at PF 0.55 (docs/REVIEW-selling-edge-
         invalidated.md). It was rendered verbatim in agents.html and quant.html. A
         retracted result shown to the operator as a reason to trust a live engine is
         worse than no disclaimer at all. */
      disclaimer: 'Paper auto-trading. Impact probability is a disclosed-parameter heuristic, not a promise. ' +
        'Directional buying backtested weak — high probability floor + caps applied. ' +
        'The condor play has NO validated backtest: the selling result it was built on was produced by ' +
        'look-ahead and collapses to profit factor 0.55 once that is removed, and the condor structure ' +
        'itself has never been backtested at all. Educational, not advice.',
    };
  }
}

/* INDEX_WEIGHT is exported so fo-stockdata.js can compute index transmission from the
   SAME table this engine uses, rather than keeping a second copy that drifts.
   Note for any reader: `idxWeight` above defaults an unknown symbol to 0.5, which is
   an invented weight. That default is left alone here because this engine's behaviour
   is not in scope, but fo-stockdata deliberately does NOT reuse it — an unknown symbol
   there yields UNKNOWN rather than a fabricated 0.5. */
module.exports = { AgentsEngine, detectDealEvents, computeImpact, combineSignal, riskGate, rangeGate, condorMissingInputs, snapshotFactors, EVENT_TYPES, INDEX_WEIGHT, matchesKeyword};
