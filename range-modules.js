'use strict';
/**
 * range-modules — all one hundred, declared, with what each one needs.
 *
 * WHY A REGISTRY BEFORE AN IMPLEMENTATION
 *
 * The specification asks for 100 modules and then, in its own closing rule,
 * says:
 *
 *     "Do not use indicator quantity as a substitute for quality. The model must
 *      avoid overfitting. If an indicator does not materially improve
 *      out-of-sample performance, remove it."
 *
 * Those two instructions pull against each other, and the spec resolves the
 * tension itself with a priority order: DATA QUALITY > RANGE ACCURACY >
 * OUT-OF-SAMPLE VALIDATION > FALSE SIGNAL REDUCTION > RISK MANAGEMENT > TRADE
 * OPPORTUNITY.
 *
 * This repository has already paid for ignoring that order. `docs/009`:
 *
 *     "First-100 trades: +312 pts, PF 1.31. At 1,200: PF 0.94. The early result
 *      was noise, and NINE KNOBS are what let noise look like signal."
 *
 * Nine knobs overfit a 1,200-trade sample. A hundred is not nine.
 *
 * So every module is DECLARED here — none is quietly dropped — and each carries
 * the data it needs and whether that data exists. A module whose input does not
 * exist is `NO_DATA`, permanently and visibly, rather than being implemented
 * against a substitute that makes it look alive. That is the same discipline the
 * ten monitoring lanes use in `fo-lanes.js`, for the same reason: a blind module
 * that returns a number is worse than one that says it cannot see.
 *
 * DATA AVAILABILITY — MEASURED 2026-09-09, not assumed
 *
 *   5m / 15m / 30m   59 days   (3,165 / 1,071 / 555 bars on RELIANCE)
 *   1h               700 days  (3,292)
 *   1d               10 years  (2,473)
 *   1wk              10 years  (523)
 *   1mo              10 years  (121)
 *   delivery %       ABSENT — NSE bhavcopy only; this vendor does not carry it
 *   block deals      ABSENT — no feed, no file, no route
 *   bulk deals       ABSENT — same
 *   FII/DII          data/fii-dii.json is `[]`, ingest is manual, and the shape
 *                    is market-wide, never per stock
 *   sector           49 curated names + whatever the 208-symbol screener cache
 *                    fetched from the vendor
 *
 * STATUS VALUES, and none of them is a synonym for another
 *
 *   BUILT      implemented and running against real data
 *   PLANNED    the data exists; the module is not written yet
 *   PARTIAL    can be computed, but from a weaker input than the spec asks for
 *   NO_DATA    the input does not exist in this repository. Not a to-do.
 */

const TIERS = Object.freeze({
  DATA: 'DATA QUALITY',
  RANGE: 'RANGE ACCURACY',
  VALID: 'OUT-OF-SAMPLE VALIDATION',
  FALSE: 'FALSE SIGNAL REDUCTION',
  RISK: 'RISK MANAGEMENT',
  OPP: 'TRADE OPPORTUNITY',
});
const TIER_ORDER = Object.freeze([TIERS.DATA, TIERS.RANGE, TIERS.VALID, TIERS.FALSE, TIERS.RISK, TIERS.OPP]);

/* m(id, name, tier, needs, status, note) */
const m = (n, name, tier, needs, status, note) => ({ n, name, tier, needs, status, note: note || null });

const MODULES = Object.freeze([
  // ── 1-9 · the shape and age of a range ────────────────────────────────────
  m(1, 'Multi-timeframe range detection', TIERS.RANGE, ['5m', '15m', '30m', '1h', '1d', '1wk', '1mo'], 'BUILT',
    'all seven fetch and pass their quality gate; range-bars.js caps each to the window its vendor will actually serve'),
  m(2, 'Daily vs weekly confirmation', TIERS.RANGE, ['1d', '1wk'], 'BUILT',
    'range-structure.confirm names the relationship — AGREEING / NESTED / PARTIAL / MARGINAL / '
    + 'DISJOINT — instead of a confidence bump, because the same overlap number means three '
    + 'different things and only one of them is confirmation'),
  m(3, 'Monthly structural range', TIERS.RANGE, ['1mo'], 'BUILT',
    'range-structure.structural SEARCHES the window rather than taking one: the widest monthly '
    + 'span that still organises into a band under 60% wide is the zone, and the span is reported '
    + 'with it. Measured: RELIANCE organises over 72 months, ITC over 48, HDFCBANK over 96'),
  m(4, 'Nested range detection', TIERS.RANGE, ['1d', '1wk', '1mo'], 'BUILT',
    'range-structure.nest walks widest to narrowest and reports containment depth; an inner range '
    + 'WIDER than its outer is reported as inverted rather than as a failed nesting'),
  m(5, 'Range hierarchy', TIERS.RANGE, ['all'], 'BUILT',
    'micro / short-term / swing / positional / structural, by calendar age. The day thresholds are '
    + 'labelled in the payload as a naming convention, not a measured boundary'),
  m(6, 'Range age in calendar days', TIERS.RANGE, ['1d'], 'BUILT'),
  m(7, 'Range freshness', TIERS.RANGE, ['1d'], 'BUILT'),
  m(8, 'Range decay score', TIERS.RANGE, ['1d'], 'BUILT'),
  m(9, 'Range revival detection', TIERS.RANGE, ['1d'], 'BUILT'),

  // ── 10-13 · acceptance ────────────────────────────────────────────────────
  m(10, 'Price acceptance density', TIERS.RANGE, ['1d'], 'BUILT'),
  m(11, 'Close acceptance score', TIERS.RANGE, ['1d'], 'BUILT'),
  m(12, 'Wick rejection score', TIERS.RANGE, ['1d'], 'BUILT'),
  m(13, 'Body acceptance score', TIERS.RANGE, ['1d'], 'BUILT'),

  // ── 14-16 · gaps ──────────────────────────────────────────────────────────
  m(14, 'Gap handling', TIERS.DATA, ['1d'], 'BUILT',
    'range-structure.gaps returns the UNTRADED BAND each gap left inside the range — the data '
    + 'problem, not the pattern. Acceptance and value-area modules must subtract those bands '
    + 'rather than average over them'),
  m(15, 'Gap breakout validation', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(16, 'Opening gap reversal', TIERS.FALSE, ['1d'], 'PLANNED'),

  // ── 17-22 · boundaries ────────────────────────────────────────────────────
  m(17, 'Range boundary precision', TIERS.RANGE, ['1d'], 'BUILT',
    'a confidence interval on each edge, not a single price'),
  m(18, 'Dynamic boundary width', TIERS.RANGE, ['1d'], 'BUILT'),
  m(19, 'Hard vs soft range', TIERS.RANGE, ['1d'], 'BUILT'),
  m(20, 'Support strength score', TIERS.RANGE, ['1d'], 'BUILT'),
  m(21, 'Resistance strength score', TIERS.RANGE, ['1d'], 'BUILT'),
  m(22, 'Boundary asymmetry', TIERS.RANGE, ['1d'], 'BUILT'),

  // ── 23-30 · internals ─────────────────────────────────────────────────────
  m(23, 'Range midpoint analysis', TIERS.RANGE, ['1d'], 'BUILT'),
  m(24, 'Range quartiles', TIERS.RANGE, ['1d'], 'BUILT'),
  m(25, 'Value area', TIERS.RANGE, ['5m|15m volume'], 'PARTIAL',
    'a true value area needs volume at price. Intraday volume exists for 59 days only, so this can '
    + 'be computed for recent ranges and NOT for the multi-year ones — the two must not be mixed'),
  m(26, 'Point of control', TIERS.RANGE, ['5m|15m volume'], 'PARTIAL',
    'the same 59-day intraday limit as 25. A POC from daily bars is a different statistic and must '
    + 'not be labelled as this one'),
  m(27, 'Volume POC interaction', TIERS.RANGE, ['5m|15m volume'], 'PARTIAL',
    'depends on module 26, so it inherits the 59-day intraday window'),
  m(28, 'VWAP acceptance', TIERS.RANGE, ['5m|15m volume'], 'PARTIAL',
    'anchored VWAP over a multi-month range needs intraday volume this vendor gives for 59 days'),
  m(29, 'Anchored VWAP from range start', TIERS.RANGE, ['5m|15m volume'], 'PARTIAL',
    'a range older than 59 days cannot be anchored on intraday volume; a daily-bar VWAP over the '
    + 'same span is a weaker statistic and is labelled as one'),
  m(30, 'Anchored VWAP from breakout', TIERS.RANGE, ['5m|15m volume'], 'PARTIAL',
    'usable only when the breakout is inside the 59-day intraday window'),

  // ── 31-36 · participation. This block is where the data runs out. ─────────
  m(31, 'Delivery volume analysis', TIERS.RANGE, ['delivery %'], 'NO_DATA',
    'delivery percentage is published in the NSE cash-segment bhavcopy. This repository fetches the '
    + 'F&O bhavcopy only, and the price vendor does not carry it — stated at stock-analyst.js:473'),
  m(32, 'Delivery expansion', TIERS.RANGE, ['delivery %'], 'NO_DATA',
    'needs the same delivery percentage as 31, which the cash-segment bhavcopy carries and this '
    + 'repository does not fetch'),
  m(33, 'Institutional participation proxy', TIERS.RANGE, ['delivery %', 'block/bulk'], 'NO_DATA',
    'every input this proxy would be built from is absent; building it from volume alone would be a '
    + 'volume module wearing an institutional name'),
  m(34, 'Block deal awareness', TIERS.RANGE, ['block deals'], 'NO_DATA',
    'no feed, no file, no route. The only occurrence of "block deal" in the repository is a keyword '
    + 'in a news classifier'),
  m(35, 'Bulk deal awareness', TIERS.RANGE, ['bulk deals'], 'NO_DATA',
    'bulk deals are published daily by the exchanges; nothing here fetches or stores them, and '
    + 'there is no route that would serve them'),
  m(36, 'FII/DII context', TIERS.RANGE, ['fii-dii'], 'NO_DATA',
    'data/fii-dii.json is `[]`, its ingest is a manual POST, and its shape is market-wide cash and '
    + 'F&O flow — there is no per-stock or per-sector series to attach to a range'),

  // ── 37-45 · volume and compression ────────────────────────────────────────
  m(37, 'Relative volume', TIERS.RANGE, ['1d volume'], 'PLANNED'),
  m(38, 'Volume compression', TIERS.RANGE, ['1d volume'], 'PLANNED'),
  m(39, 'Volume expansion breakout', TIERS.FALSE, ['1d volume'], 'PLANNED'),
  m(40, 'Price compression score', TIERS.RANGE, ['1d'], 'PLANNED'),
  m(41, 'ATR compression', TIERS.RANGE, ['1d'], 'PLANNED', 'stock-technicals.atr is a true range with gaps'),
  m(42, 'Bollinger band width', TIERS.RANGE, ['1d'], 'PLANNED'),
  m(43, 'Squeeze detection', TIERS.RANGE, ['1d'], 'PLANNED'),
  m(44, 'Range expansion alert', TIERS.OPP, ['1d'], 'PLANNED'),
  m(45, 'Failed expansion', TIERS.FALSE, ['1d'], 'PLANNED'),

  // ── 46-57 · breakout behaviour ────────────────────────────────────────────
  m(46, 'Breakout retest quality', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(47, 'Retest depth', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(48, 'Retest duration', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(49, 'Retest success rate', TIERS.VALID, ['1d'], 'PLANNED', 'a historical rate — needs the out-of-sample split of module 96'),
  m(50, 'False breakout duration', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(51, 'Bull trap detection', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(52, 'Bear trap detection', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(53, 'Stop-hunt proxy', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(54, 'Liquidity sweep detection', TIERS.FALSE, ['1d'], 'PLANNED',
    'smart-money.js already does sweeps on index bars; the algorithm is reusable, its wiring is not'),
  m(55, 'Sweep success rate', TIERS.VALID, ['1d'], 'PLANNED'),
  m(56, 'Breakout follow-through', TIERS.VALID, ['1d'], 'PLANNED'),
  m(57, 'Breakdown follow-through', TIERS.VALID, ['1d'], 'PLANNED'),

  // ── 58-69 · confirmation only. The spec says "supporting" and means it. ───
  m(58, 'Momentum confirmation', TIERS.FALSE, ['1d'], 'PLANNED',
    'the spec says RSI/MACD/ROC are SUPPORTING confirmation only — they may veto, never originate'),
  m(59, 'RSI regime', TIERS.FALSE, ['1d'], 'PLANNED', 'stock-technicals.rsi is a true Wilder RSI'),
  m(60, 'RSI divergence', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(61, 'EMA compression', TIERS.RANGE, ['1d'], 'PLANNED'),
  m(62, 'EMA expansion', TIERS.OPP, ['1d'], 'PLANNED'),
  m(63, 'EMA alignment score', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(64, 'EMA distance', TIERS.FALSE, ['1d'], 'PLANNED'),
  m(65, '200 EMA structural context', TIERS.RANGE, ['1d'], 'PLANNED'),
  m(66, 'Trend strength (ADX)', TIERS.FALSE, ['1d'], 'PLANNED',
    'a REAL Wilder ADX from high/low, not the DX proxy multiconfirm.js uses on index ticks'),
  m(67, 'Range suitability via ADX', TIERS.RANGE, ['1d'], 'PLANNED'),
  m(68, 'Choppiness index', TIERS.RANGE, ['1d'], 'PLANNED'),
  m(69, 'Efficiency ratio', TIERS.RANGE, ['1d'], 'PLANNED', 'Kaufman ER; trend-ride-engine already uses one'),

  // ── 70-80 · behaviour inside the range ────────────────────────────────────
  m(70, 'Mean reversion strength', TIERS.VALID, ['1d'], 'PLANNED'),
  m(71, 'Mean reversion speed', TIERS.VALID, ['1d'], 'PLANNED'),
  m(72, 'Boundary-to-midpoint return', TIERS.VALID, ['1d'], 'PLANNED'),
  m(73, 'Range edge risk/reward', TIERS.RISK, ['1d'], 'PLANNED'),
  m(74, 'Expected move', TIERS.RISK, ['1d'], 'PLANNED'),
  m(75, 'Probability of reaching opposite boundary', TIERS.VALID, ['1d'], 'PLANNED',
    'a probability, so it needs the out-of-sample split and a minimum sample before it may be printed'),
  m(76, 'Median time to opposite edge', TIERS.VALID, ['1d'], 'PLANNED'),
  m(77, 'Range rotation count', TIERS.RANGE, ['1d'], 'BUILT'),
  m(78, 'Full rotation success rate', TIERS.VALID, ['1d'], 'PLANNED'),
  m(79, 'Partial rotation detection', TIERS.RANGE, ['1d'], 'BUILT'),
  m(80, 'Midpoint failure analysis', TIERS.VALID, ['1d'], 'PLANNED'),

  // ── 81-95 · the trade, and what it actually costs ─────────────────────────
  m(81, 'Long setup quality', TIERS.OPP, ['1d'], 'PLANNED'),
  m(82, 'Short setup quality', TIERS.OPP, ['1d'], 'PLANNED'),
  m(83, 'Breakout setup quality', TIERS.OPP, ['1d'], 'PLANNED'),
  m(84, 'Breakdown setup quality', TIERS.OPP, ['1d'], 'PLANNED'),
  m(85, 'No-trade zone', TIERS.RISK, ['1d'], 'PLANNED'),
  m(86, 'Entry zone', TIERS.RISK, ['1d'], 'PLANNED'),
  m(87, 'Stop-loss zone', TIERS.RISK, ['1d'], 'PLANNED'),
  m(88, 'Target zone', TIERS.RISK, ['1d'], 'PLANNED'),
  m(89, '1:2 risk/reward filter', TIERS.RISK, ['1d'], 'PLANNED'),
  m(90, '1:3 risk/reward flag', TIERS.RISK, ['1d'], 'PLANNED'),
  m(91, 'Position sizing', TIERS.RISK, ['capital'], 'PLANNED'),
  m(92, 'Slippage adjustment', TIERS.RISK, ['—'], 'PLANNED'),
  m(93, 'Brokerage adjustment', TIERS.RISK, ['—'], 'PLANNED', 'charges.js already models Indian costs'),
  m(94, 'STT and exchange charges', TIERS.RISK, ['—'], 'PLANNED',
    'equity delivery/intraday STT differs from the options model already in this repo'),
  m(95, 'Net profitability', TIERS.RISK, ['—'], 'PLANNED',
    'the spec forbids showing gross alone. docs/123 measured why: five of six option-buying variants '
    + 'were profitable before costs and every one was destroyed by them'),

  // ── 96-99 · validation ────────────────────────────────────────────────────
  m(96, 'Walk-forward validation', TIERS.VALID, ['1d'], 'PLANNED',
    'the spec puts this above opportunity, and this repository has nine strategies that read '
    + 'CANNOT_VALIDATE for skipping it'),
  m(97, 'Regime-based backtesting', TIERS.VALID, ['1d', 'index 1d'], 'PLANNED'),
  m(98, 'Sector comparison', TIERS.VALID, ['sector map'], 'PARTIAL',
    'sector is known for 49 curated names and for whatever the 208-symbol screener cache fetched. '
    + 'For the other ~5,600 symbols in the universe there is no sector at all'),
  m(99, 'Index relative strength', TIERS.VALID, ['1d', 'NIFTY 1d'], 'PLANNED'),

  // ── 100 · the verdict ─────────────────────────────────────────────────────
  m(100, 'Final decision engine', TIERS.OPP, ['all of the above'], 'PLANNED',
    'ten scores and one of ten statuses. It may only report what the modules beneath it actually '
    + 'measured — a score computed from NO_DATA inputs is the failure this registry exists to prevent'),
]);

const byN = new Map(MODULES.map((x) => [x.n, x]));
const module_ = (n) => byN.get(Number(n)) || null;

function summary() {
  const byStatus = {};
  const byTier = {};
  for (const x of MODULES) {
    byStatus[x.status] = (byStatus[x.status] || 0) + 1;
    byTier[x.tier] = byTier[x.tier] || { total: 0, built: 0, noData: 0 };
    byTier[x.tier].total++;
    if (x.status === 'BUILT') byTier[x.tier].built++;
    if (x.status === 'NO_DATA') byTier[x.tier].noData++;
  }
  const noData = MODULES.filter((x) => x.status === 'NO_DATA');
  return {
    total: MODULES.length, byStatus, byTier, tierOrder: TIER_ORDER,
    noData: noData.map((x) => ({ n: x.n, name: x.name, needs: x.needs, why: x.note })),
    note: `${byStatus.NO_DATA || 0} of ${MODULES.length} modules have no input in this repository and `
        + 'are declared so permanently. They are not a backlog. Implementing them against a '
        + 'substitute would make them look alive, which is the one outcome worse than not having them.',
  };
}

/** A build order that follows the spec's own priority, not the numbering. */
function buildOrder() {
  const rank = new Map(TIER_ORDER.map((t, i) => [t, i]));
  return MODULES.filter((x) => x.status === 'PLANNED' || x.status === 'PARTIAL')
    .slice()
    .sort((a, b) => (rank.get(a.tier) - rank.get(b.tier)) || (a.n - b.n));
}

/**
 * Guard: a module may never be reported as producing a value while its status
 * says it has no data. Called by whatever assembles the final verdict.
 */
function assertNoFabrication(results) {
  const bad = [];
  for (const [n, v] of Object.entries(results || {})) {
    const mod = module_(n);
    if (!mod) { bad.push(`${n}: not a declared module`); continue; }
    if (mod.status === 'NO_DATA' && v !== null && v !== undefined) {
      bad.push(`${n} ${mod.name}: has a value but its input does not exist (${mod.needs.join(', ')})`);
    }
  }
  return { ok: bad.length === 0, violations: bad };
}

module.exports = { TIERS, TIER_ORDER, MODULES, module: module_, summary, buildOrder, assertNoFabrication };
