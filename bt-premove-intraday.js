'use strict';
/**
 * bt-premove-intraday.js — docs/191 §7, companion study S5.  EXPLORATORY ONLY.  NO VERDICT.
 *
 * Question. At each ~14-minute sweep of the live stock-option archive
 * (data/stock-options/YYYY-MM-DD.jsonl), do option-chain features known AT that sweep rank
 * which F&O stocks move >= 1.5 % (spot) over the next 1, 2 and 4 sweeps of the same stock?
 *
 * About a dozen sessions cannot pass any gate of docs/191. Everything printed here is
 * descriptive: cross-sectional decile lift with a day-clustered bootstrap CI (seeded).
 * Targets: raw |move| (k = 1, 2, 4), its up/down split, a touch variant, and an idiosyncratic
 * |move - market| variant. Per cell also: an IV-adjusted lift (does the feature add anything to
 * the ATM IV level?), a binomial floor, and a leave-one-day-out range. See DEVIATIONS below.
 *
 * ARCHIVE FIELDS USED (one JSON line per stock per sweep, written by stock-options.js):
 *   symbol, at (epoch ms), day (IST date), ok
 *   ind.spot.v                         underlying spot from the broker option chain
 *   ind.spot.src                       'upstox-chain...' (to 2026-09-24) or 'dhan-chain...' (from 09-25)
 *   ind.expiry.v                       nearest expiry; every ind value is for that expiry only
 *   ind.ceOi.v / ind.peOi.v            sum of call / put OI over the chain's strikes
 *   ind.ceVol.v / ind.peVol.v          sum of call / put DAY volume (cumulative since the open)
 *   ind.ceOiChgDay.v / ind.peOiChgDay.v  sum(oi) - sum(prev_oi): OI change against the previous close
 *   ind.atmIv.v                        mean of the ATM call and put IV from the broker's greeks
 *   ind.atmCeSpreadPct.v / atmPeSpreadPct.v  (ask - bid) / mid on the ATM call / put, in %
 *   flow.ce / flow.pe                  option-flow.js verdict against the previous record of the day:
 *                                      state (ONLY_BUYERS / ONLY_SELLERS / MIXED / NOT_EVALUABLE),
 *                                      buyPressure = top-of-book bidQty / (bidQty + askQty) over ATM +-2
 *                                      strikes, sellersNotQuoting = strikes with a bid and no ask
 *   NOT used: the 'delta' block (re-derived here from ind so the same-day / same-expiry rules are
 *   ours), the per-strike 'strikes' array, maxPain, pcrVol (re-derived as callShareVol).
 *
 * WHAT A "SWEEP" IS HERE. The server reads the ~210 stocks one after another, so a sweep is
 * staggered over 13 min (Upstox era) or ~40-60 min (Dhan era). Sweep s of a stock is its s-th
 * kept record of the day; a read closer than MIN_GAP_FRAC x the era cadence to the stock's
 * previous kept read is dropped (re-reads, restarts, the second sweeper of 2026-09-30). The era
 * cadence is a FIXED constant per data source (CADENCE_MIN), not a whole-day statistic.
 * The cross-section a record is ranked against is the AS-OF snapshot built in FILE-APPEND order
 * (the order the data became known; `at` is stamped before the rate-limited chain fetch, so it is
 * the request time, not the data time): the latest appended record of every stock, keeping only
 * comparators read within SNAP_STALE x the era cadence of this record (similar age, so the
 * newest record is not ranked against stale since-open values).
 * Every lift is reported DAY-STRATIFIED (tail events / sum of each tail record's own-day base
 * rate) with the pooled lift beside it; the IV-adjusted lift uses each record's own DAY x IV-decile
 * rate; the AUC counts event/non-event pairs within the same day only.
 *
 * Usage:  node --max-old-space-size=12288 bt-premove-intraday.js [--smoke] [--boot 500] [--out file]
 *   --smoke  two sessions only (one per data source), result to the scratch path given by --out
 *            or bt-data/premove-intraday-smoke.json; --days d1,d2 picks the smoke sessions
 *
 * Read-only on data/. Never reads the live day. No broker calls, no network.
 */
const fs = require('fs');
const path = require('path');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const DIR = ROOT + '/data/stock-options';
const argv = process.argv.slice(2);
const arg = (name, dflt) => { const i = argv.indexOf('--' + name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt; };
const SMOKE = argv.includes('--smoke');
const OUT = arg('out', ROOT + (SMOKE ? '/bt-data/premove-intraday-smoke.json' : '/bt-data/premove-intraday-result.json'));
const B = Number(arg('boot', 500));            // docs/191 §5: 500 resamples of whole days
const SEED = 191005;

/* ---- fixed before the run ---- */
const FIRST_DAY = '2026-09-17';
const LIVE_DAY = '2026-10-08';                 // being written by the live server: never read
const MOVE = 0.015;                            // the >= 1.5 % spot move
const KS = [1, 2, 4];                          // sweeps ahead
/* Fixed per-era read cadence (minutes), so no threshold uses reads after the decision time.
   upstox: by design, 210 stocks at 15 per 60-s tick = 14 ticks. dhan: the rate-limited chain lane
   gives ~41 min (whole-day medians 40.9-42.2 measured in the first run; read schedule only, no outcome). */
const CADENCE_MIN = { upstox: 14, dhan: 41 };
const MIN_GAP_FRAC = 0.6;                      // a same-stock read < 0.6 x era cadence after the previous KEPT read is dropped
const STALE_DAY_SHARE = 0.5;                   // > 50 % unchanged consecutive spots = market closed that day
const HORIZON_SLACK = 1.5;                     // target dropped if t(s+k) - t(s) > 1.5 x k x era cadence (or < MIN_GAP_FRAC x k x cadence)
const SNAP_STALE = 0.35;                       // comparators read more than 0.35 x era cadence before the record are dropped
const MIN_XS = 50;                             // a percentile needs >= 50 stocks in the snapshot
const MIN_XS_MKT = 100;                        // the market median (idio target) needs >= 100 stocks
const TOP = 0.9, BOT = 0.1;                    // decile cuts on the mid-rank percentile
const NBIN = 50;                               // bins of the percentile for the (binned) AUC

const FEATURES = [
  // [name, kind, definition]
  ['ivLvl', 'c', 'ATM IV level (baseline: what the option market already expects)'],
  ['ivChgOpen', 'c', 'ATM IV(s) - ATM IV(first record of the day), vol points, same expiry'],
  ['ivChgLast', 'c', 'ATM IV(s) - ATM IV(previous record)'],
  ['volRate', 'c', 'day option volume (ce+pe) / OI (ce+pe), per minute since 09:15 IST'],
  ['dVolRate', 'c', 'option volume since the previous record / OI, per minute between the records'],
  ['callShareVol', 'c', 'ceVol / (ceVol + peVol), day cumulative'],
  ['oiChgOpen', 'c', 'OI(s) / OI(first record of the day) - 1, same expiry'],
  ['oiChgDay', 'c', '(ceOiChgDay + peOiChgDay) / previous-close OI (broker prev_oi)'],
  ['moveOpen', 'c', 'spot(s) / spot(first record of the day) - 1'],
  ['absMoveOpen', 'c', '|moveOpen|'],
  ['moveLast', 'c', 'spot(s) / spot(previous record) - 1'],
  ['absMoveLast', 'c', '|moveLast|'],
  ['spread', 'c', 'mean of ATM CE and PE (ask - bid) / mid, %'],
  ['pcrChg', 'c', 'peOi/ceOi at s minus peOi/ceOi at the first record, same expiry'],
  ['flowCeBP', 'c', 'flow.ce.buyPressure (top-of-book bid share, ATM +-2 strikes)'],
  ['flowPeBP', 'c', 'flow.pe.buyPressure'],
  ['flowBPDiff', 'c', 'flow.ce.buyPressure - flow.pe.buyPressure'],
  ['flowSellersAway', 'b', 'flow.ce.sellersNotQuoting + flow.pe.sellersNotQuoting > 0 (some ATM +-2 strike has a bid and no ask; binary: the count is 0 on almost every record, so a decile of it does not exist)'],
  ['ceOnlyBuyers', 'b', 'flow.ce.state == ONLY_BUYERS (group vs rest)'],
  ['peOnlyBuyers', 'b', 'flow.pe.state == ONLY_BUYERS'],
  ['ceOnlySellers', 'b', 'flow.ce.state == ONLY_SELLERS'],
  ['peOnlySellers', 'b', 'flow.pe.state == ONLY_SELLERS'],
];
const NF = FEATURES.length;
const FI = Object.fromEntries(FEATURES.map((f, i) => [f[0], i]));

const TARGETS = [];
for (const k of KS) for (const d of ['abs', 'up', 'down']) TARGETS.push({ key: d + k, dir: d, k });
for (const k of KS) if (k > 1) TARGETS.push({ key: 'touch' + k, dir: 'touch', k });
for (const k of KS) TARGETS.push({ key: 'idio' + k, dir: 'idio', k });
const NT = TARGETS.length;

const DEVIATIONS = [
  'Sessions: docs/191 S5 says 15 sessions; the archive has 15 files 2026-09-17..2026-10-08, of which 2026-10-08 is excluded (written live during this study), 2026-10-02 is excluded by the frozen-spot rule (NSE holiday, Gandhi Jayanti: every consecutive spot unchanged), and there is no 2026-10-07 file. Usable sessions are counted and printed (13 expected).',
  'Sweep cadence is not ~14 min throughout: 14 min on 2026-09-17..09-24 (Upstox chain), ~41 min from 2026-09-25 (Dhan chain, rate-limited). "k sweeps ahead" is therefore ~14k min in the first era and ~41k min in the second. Results are reported day-stratified (each record against its own day), pooled beside it, and split by era. Every threshold that depends on the cadence (re-read thinning, target horizon window, snapshot freshness) uses a FIXED per-era constant (14 / 41 min), not the whole-session median of read gaps, which would use reads after the decision time; the measured whole-day median is printed per day as a check.',
  'Target is the endpoint |spot(s+k)/spot(s) - 1| >= 1.5 % (as the task fixes it). docs/191 says "by the next 1-4 sweeps", so a touch variant (max |move| over s+1..s+k >= 1.5 %) is reported as a secondary target for k = 2, 4.',
  '"Since open" means since the stock\'s first kept record of the day (09:15-09:28 IST in the Upstox era, up to ~10:18 in the Dhan era), not the 09:15 opening print. oiChgDay (against the previous close, broker prev_oi) is added for that reason.',
  'Feature list widened beyond docs/191 S5 (IV change, option volume, OI change, ATM spread) to the task\'s list: spot move so far, PCR change, flow fields; plus ATM IV level as a baseline, IV change since the previous record, call share of volume, last-sweep spot move. Every feature x tail x target cell tried is counted and printed.',
  'Cross-sectional deciles use an as-of snapshot, not a sweep-cycle grouping (a cycle spans 13-60 min and would rank an early-read stock against later reads: look-ahead). The snapshot is built in FILE-APPEND order, because `at` is stamped before the rate-limited chain fetch (request time, not data time): a record is ranked against every record appended before it, i.e. known when it was written (on single-writer days append order = `at` order; on 2026-09-30 two sweepers interleaved and records were appended after one with a later `at`, counted per day as outOfOrderAppends). SNAPSHOT AGE: the record ranked is always the newest one, so its since-open features have had more time to grow than older comparators; with comparators up to 1.5 cadences old (21 / 61 min, the first run) trending days had 12-14% of records in a "10%" tail. Comparators are therefore limited to those read within 0.35 x era cadence (~5 / ~14 min, about 70 stocks; minimum 50 instead of 100), the remaining age effect is printed as per-day tail shares, and lifts are day-stratified so a day with heavy tails and a high base rate cannot lift the pooled number. Volume features are per-minute rates so stocks read later in a cycle are not favoured.',
  'Re-read thinning: a same-stock read less than 0.6 x the era cadence (8.4 / 24.6 min) after the stock\'s previous KEPT read is dropped (greedy, causal; the first run used a flat 5 min). This removes re-read bursts, post-restart re-reads (mostly 2026-09-17/18, 09-25, 09-28, 09-29; counted per day) and, on 2026-09-30, the second of two concurrent sweepers: with only the 5-min rule, about 1 in 5 interior records there had both gaps under half a cadence, "k sweeps ahead" was 5-15 min instead of ~41k min, and the feature window (gap to the previous read) and the target window (gap to the next) were correlated. It also bounds every target horizon from below at 0.6 x k x cadence. A target is dropped if t(s+k) - t(s) > 1.5 x k x the era cadence (outages, e.g. 2026-09-23 09:29-12:26).',
  'IV is the broker-supplied ATM IV (Upstox greeks in the first era, Dhan chain in the second), not recomputed with Black-Scholes. The ATM strike follows spot, so an ATM IV change includes a strike-roll / skew component. IV is never compared across eras.',
  'No train/test split and no gate: S5 is exploratory by docs/191. Lift CIs are day-clustered bootstrap percentiles (500 resamples of whole days) from ~13 clusters, which under-cover; AUC is binned (50 bins of the cross-sectional percentile) and counts within-day pairs only.',
  'Added (not in docs/191 S5): (a) an IV-adjusted lift — tail events divided by the events expected if each tail record moved at the rate of its own DAY x ATM-IV-level decile (the first run pooled each IV decile over all days and both eras, base 0.28% vs 4.18% for abs2, which inflated it) — a small-scale version of docs/191 §5 "is it already priced?"; the day-pooled value is kept in the JSON only (ivAdjLiftPooled); (b) a binomial floor (Wilson 95% on the tail rate / the tail\'s day-stratified expected rate) and an evaluability rule (>= 5 expected tail events, day-stratified), because a 13-cluster day bootstrap collapses to a point when a tail has 0-2 events. A cell is flagged only when the day-bootstrap CI of the DAY-STRATIFIED lift and the binomial floor both exclude 1 on the same side.',
  'Headline lift is DAY-STRATIFIED: tail events / sum over tail records of their own day\'s base rate (in the point estimate, in each of the 500 day-bootstrap replicates, in leave-one-day-out and in the era subsets). docs/191 §5 defines lift as P(event | decile) / P(event) on a single pooled sample; with two eras whose base rates differ ~15x and tails that are not exactly 10% of every day, the pooled ratio takes on day composition, so it is printed beside the stratified one (liftPooled) but never flagged. The AUC likewise counts event / non-event pairs within the same day only (aucPooled kept in the JSON).',
  'flowSellersAway (strikes with a bid and no ask, ATM +-2) is treated as a BINARY group (> 0 vs 0), not a decile: it is 0 on almost every record, so the mid-rank percentile put ~0.3% of records in the "top decile" and none in the bottom, and the few non-zero records sit mostly in the Dhan era (high base rate). The day-stratified lift removes that era composition.',
  'Added (not in docs/191 S5): an idiosyncratic target |move - market| >= 1.5 % for k = 1, 2, 4 (docs/191 E1 is market-adjusted; S5 as written is raw). Market = cross-sectional median of every stock\'s spot linearly interpolated between its reads over the same clock window (targets may look forward; features never do). Also a leave-one-day-out lift range per cell, because one session (2026-10-01, market -1.4 % between 12:00 and 14:00) carries a large share of the raw events.',
];

/* ---- helpers ---- */
const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const iv = (ind, k) => (ind && ind[k] ? num(ind[k].v) : null);
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1) + 0.5)))] : null);
const r4 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 1e4) / 1e4);
const istHM = (t) => new Date(t + 5.5 * 3600e3).toISOString().slice(11, 16);
const istMinOfDay = (t) => ((t / 60000 + 330) % 1440 + 1440) % 1440;
const istDate = (t) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10);
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/* ---- load ---- */
function loadDay(file, day) {
  const txt = fs.readFileSync(path.join(DIR, file), 'utf8');
  const recs = []; let lines = 0, bad = 0, notOk = 0, dayMismatch = 0;
  for (const ln of txt.split('\n')) {
    if (!ln.trim()) continue;
    lines++;                                     // `lines` doubles as the append sequence number
    let r; try { r = JSON.parse(ln); } catch (e) { bad++; continue; }
    if (!r || !r.ok || !r.ind || !r.symbol) { notOk++; continue; }
    if (r.day !== day) { dayMismatch++; continue; }
    const ind = r.ind, spot = iv(ind, 'spot');
    if (!(spot > 0) || !Number.isFinite(Number(r.at))) { notOk++; continue; }
    const f = r.flow && r.flow.ce && r.flow.pe ? r.flow : null;
    recs.push({
      sym: String(r.symbol), at: Number(r.at), seq: lines, spot,
      src: String((ind.spot && ind.spot.src) || '').split('-')[0],
      exp: ind.expiry ? ind.expiry.v : null,
      iv: iv(ind, 'atmIv'), ceOi: iv(ind, 'ceOi'), peOi: iv(ind, 'peOi'), ceVol: iv(ind, 'ceVol'), peVol: iv(ind, 'peVol'),
      ceOiChg: iv(ind, 'ceOiChgDay'), peOiChg: iv(ind, 'peOiChgDay'),
      spCe: iv(ind, 'atmCeSpreadPct'), spPe: iv(ind, 'atmPeSpreadPct'),
      fl: f ? { ceState: f.ce.state, peState: f.pe.state, ceBP: num(f.ce.buyPressure), peBP: num(f.pe.buyPressure), ceSNQ: num(f.ce.sellersNotQuoting), peSNQ: num(f.pe.sellersNotQuoting) } : null,
    });
  }
  return { recs, lines, bad, notOk, dayMismatch };
}

/* ---- per-day series, features, targets ---- */
function prepDay(day, recs) {
  const srcCount = {}; let expToday = 0;
  for (const r of recs) { srcCount[r.src] = (srcCount[r.src] || 0) + 1; if (r.exp === day) expToday++; }
  const src = Object.entries(srcCount).sort((x, y) => y[1] - x[1])[0][0];
  const cadenceMs = CADENCE_MIN[src] ? CADENCE_MIN[src] * 60000 : null;   // fixed per era; null = unknown source
  /* `at` is stamped before the chain fetch; count records appended after one with a later `at` */
  let mxAt = -Infinity, outOfOrder = 0, prevAt = null; const appendGaps = [];
  for (const r of recs.slice().sort((x, y) => x.seq - y.seq)) {
    if (r.at < mxAt) outOfOrder++; mxAt = Math.max(mxAt, r.at);
    if (prevAt !== null) appendGaps.push((r.at - prevAt) / 1000); prevAt = r.at;     // stamp gap between consecutive appends (s)
  }
  appendGaps.sort((x, y) => x - y);
  const bySym = new Map();
  for (const r of recs) { if (!bySym.has(r.sym)) bySym.set(r.sym, []); bySym.get(r.sym).push(r); }
  const series = []; let dropped = 0, pairs = 0, unch = 0; const gaps = [];
  const minGap = cadenceMs ? MIN_GAP_FRAC * cadenceMs : 0;
  for (const sym of [...bySym.keys()].sort()) {
    const a0 = bySym.get(sym).sort((x, y) => x.at - y.at || x.seq - y.seq);
    const a = [];
    for (const r of a0) { if (a.length && r.at - a[a.length - 1].at < minGap) { dropped++; continue; } a.push(r); }
    for (let i = 1; i < a.length; i++) { pairs++; if (a[i].spot === a[i - 1].spot) unch++; gaps.push(a[i].at - a[i - 1].at); }
    a.forEach((r, i) => { r.idx = i; });
    series.push(a);
  }
  const counts = series.map((a) => a.length);
  return {
    day, series, dropped, pairs, unchShare: pairs ? unch / pairs : 1, outOfOrder,
    appendGapSecMedian: median(appendGaps), appendGapSecP99: pct(appendGaps, 0.99),
    cadenceMs, cadenceMeasuredMs: median(gaps), src, mixedSrc: Object.keys(srcCount).length > 1,
    expiryDay: expToday > recs.length / 2, symbols: series.length,
    sweepsMedian: median(counts), sweepsMax: Math.max(...counts),
    first: Math.min(...recs.map((r) => r.at)), last: Math.max(...recs.map((r) => r.at)),
  };
}

function featuresOf(a, i) {
  const r = a[i], f0 = a[0], p = a[i - 1];
  const F = new Array(NF).fill(null);
  const sameF = r.exp === f0.exp, sameP = r.exp === p.exp;
  const oi = r.ceOi !== null && r.peOi !== null ? r.ceOi + r.peOi : null;
  const oi0 = f0.ceOi !== null && f0.peOi !== null ? f0.ceOi + f0.peOi : null;
  const vol = r.ceVol !== null && r.peVol !== null ? r.ceVol + r.peVol : null;
  const pvol = p.ceVol !== null && p.peVol !== null ? p.ceVol + p.peVol : null;
  const minOpen = Math.max(1, istMinOfDay(r.at) - 555);
  const gapMin = (r.at - p.at) / 60000;
  if (r.iv > 0) F[FI.ivLvl] = r.iv;
  if (r.iv > 0 && f0.iv > 0 && sameF) F[FI.ivChgOpen] = r.iv - f0.iv;
  if (r.iv > 0 && p.iv > 0 && sameP) F[FI.ivChgLast] = r.iv - p.iv;
  if (oi > 0 && vol !== null) F[FI.volRate] = vol / oi / minOpen;
  if (oi > 0 && vol !== null && pvol !== null && sameP && gapMin > 0) F[FI.dVolRate] = (vol - pvol) / oi / gapMin;
  if (vol > 0) F[FI.callShareVol] = r.ceVol / vol;
  if (oi !== null && oi0 > 0 && sameF) F[FI.oiChgOpen] = oi / oi0 - 1;
  if (oi !== null && r.ceOiChg !== null && r.peOiChg !== null) { const chg = r.ceOiChg + r.peOiChg, base = oi - chg; if (base > 0) F[FI.oiChgDay] = chg / base; }
  F[FI.moveOpen] = r.spot / f0.spot - 1; F[FI.absMoveOpen] = Math.abs(F[FI.moveOpen]);
  F[FI.moveLast] = r.spot / p.spot - 1; F[FI.absMoveLast] = Math.abs(F[FI.moveLast]);
  const sp = [r.spCe, r.spPe].filter((x) => x !== null && x >= 0);
  if (sp.length) F[FI.spread] = sp.reduce((s, x) => s + x, 0) / sp.length;
  if (r.ceOi > 0 && f0.ceOi > 0 && r.peOi !== null && f0.peOi !== null && sameF) F[FI.pcrChg] = r.peOi / r.ceOi - f0.peOi / f0.ceOi;
  if (r.fl) {
    F[FI.flowCeBP] = r.fl.ceBP; F[FI.flowPeBP] = r.fl.peBP;
    if (r.fl.ceBP !== null && r.fl.peBP !== null) F[FI.flowBPDiff] = r.fl.ceBP - r.fl.peBP;
    if (r.fl.ceSNQ !== null && r.fl.peSNQ !== null) F[FI.flowSellersAway] = r.fl.ceSNQ + r.fl.peSNQ > 0 ? 1 : 0;
    F[FI.ceOnlyBuyers] = r.fl.ceState === 'ONLY_BUYERS' ? 1 : 0;
    F[FI.peOnlyBuyers] = r.fl.peState === 'ONLY_BUYERS' ? 1 : 0;
    F[FI.ceOnlySellers] = r.fl.ceState === 'ONLY_SELLERS' ? 1 : 0;
    F[FI.peOnlySellers] = r.fl.peState === 'ONLY_SELLERS' ? 1 : 0;
  }
  return F;
}

function targetsOf(a, i, cadenceMs) {
  const r = a[i]; const Y = new Array(NT).fill(null); const H = {};
  for (let t = 0; t < NT; t++) {
    const { dir, k } = TARGETS[t]; const j = i + k;
    if (j >= a.length) continue;
    const hz = a[j].at - r.at;
    if (hz > HORIZON_SLACK * k * cadenceMs || hz < MIN_GAP_FRAC * k * cadenceMs) continue;   // lower bound is implied by the thinning; kept explicit
    const ret = a[j].spot / r.spot - 1;
    if (dir === 'abs') { Y[t] = Math.abs(ret) >= MOVE ? 1 : 0; H[k] = hz / 60000; }
    else if (dir === 'up') Y[t] = ret >= MOVE ? 1 : 0;
    else if (dir === 'down') Y[t] = ret <= -MOVE ? 1 : 0;
    else if (dir === 'idio') { (r.idioPending = r.idioPending || []).push([t, a[j].at, ret]); }   // resolved by marketAdjust
    else { let mx = 0; for (let m = i + 1; m <= j; m++) mx = Math.max(mx, Math.abs(a[m].spot / r.spot - 1)); Y[t] = mx >= MOVE ? 1 : 0; }
  }
  return { Y, H };
}

/* Idiosyncratic target (docs/191 E1 in miniature): the stock's own move minus the market's move
   over the SAME clock window, the market being the cross-sectional median of every stock's spot
   linearly interpolated between its reads (targets may use the future; features never do). */
function interpAt(s, t) {
  const a = s.at, n = a.length;
  if (!n || t < a[0] || t > a[n - 1]) return null;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a[m] <= t) lo = m; else hi = m; }
  if (a[lo] === t) return s.sp[lo];
  if (a[hi] === t) return s.sp[hi];
  return s.sp[lo] + ((t - a[lo]) / (a[hi] - a[lo])) * (s.sp[hi] - s.sp[lo]);
}
function marketAdjust(P) {
  const S = P.series.map((a) => ({ at: a.map((r) => r.at), sp: a.map((r) => r.spot) }));
  const mkt = [];
  for (const a of P.series) for (let i = 1; i < a.length; i++) {
    const r = a[i]; if (!r.idioPending) continue;
    for (const [t, t1, ret] of r.idioPending) {
      const rets = [];
      for (const s of S) { const v0 = interpAt(s, r.at), v1 = interpAt(s, t1); if (v0 !== null && v1 !== null) rets.push(v1 / v0 - 1); }
      if (rets.length < MIN_XS_MKT) continue;
      const m = median(rets); mkt.push(Math.abs(m));
      r.Y[t] = Math.abs(ret - m) >= MOVE ? 1 : 0;
    }
    delete r.idioPending;
  }
  return mkt;
}

/* As-of cross-sectional percentile of every continuous feature. Rows are walked in FILE-APPEND
   order (`seq`): a record is ranked against what had been written before it was written. Only
   comparators read within SNAP_STALE x era cadence of the record are kept (similar age). */
function rankDay(P) {
  const rows = [];
  for (const a of P.series) for (let i = 1; i < a.length; i++) rows.push(a[i]);
  rows.sort((x, y) => x.seq - y.seq);
  const snap = new Map(); const staleMs = SNAP_STALE * P.cadenceMs;
  let ranked = 0;
  const share = FEATURES.map(() => ({ n: 0, top: 0, bottom: 0 }));   // per-day tail shares (should be ~0.10)
  for (const r of rows) {
    snap.set(r.sym, r);
    const act = [];
    for (const x of snap.values()) if (r.at - x.at <= staleMs) act.push(x);
    r.P = new Array(NF).fill(null);
    for (let f = 0; f < NF; f++) {
      if (FEATURES[f][1] !== 'c') continue;
      const v = r.F[f]; if (v === null) continue;
      let n = 0, less = 0, eq = 0;
      for (const x of act) { const w = x.F[f]; if (w === null) continue; n++; if (w < v) less++; else if (w === v) eq++; }
      if (n >= MIN_XS) {
        const p = (less + 0.5 * eq) / n; r.P[f] = p; ranked++;
        share[f].n++; if (p >= TOP) share[f].top++; if (p < BOT) share[f].bottom++;
      }
    }
    r.snapN = act.length;
  }
  const tailShares = {};
  FEATURES.forEach(([name, kind], f) => { if (kind === 'c') { const s = share[f]; tailShares[name] = { n: s.n, top: r4(s.n ? s.top / s.n : null), bottom: r4(s.n ? s.bottom / s.n : null) }; } });
  return { rows, ranked, tailShares };
}

/* ---- main ---- */
function main() {
  const t0 = Date.now();
  const todayIst = istDate(Date.now());
  const all = fs.readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
  const excluded = [];
  let files = [];
  for (const f of all) {
    const d = f.slice(0, 10);
    if (d < FIRST_DAY) { excluded.push({ day: d, reason: 'before the study window' }); continue; }
    if (d >= LIVE_DAY || d >= todayIst) { excluded.push({ day: d, reason: 'live day (being written by the server) or later: not read' }); continue; }
    files.push(f);
  }
  if (SMOKE) {
    const want = arg('days', '2026-09-17,2026-09-25').split(',').map((d) => d.trim() + '.jsonl');
    const pick = want.filter((f) => files.includes(f));
    files = pick.length ? pick : files.slice(0, 2);
  }

  const days = []; const perDay = [];
  for (const f of files) {
    const day = f.slice(0, 10);
    const L = loadDay(f, day);
    if (!L.recs.length) { excluded.push({ day, reason: 'no usable records' }); continue; }
    const P = prepDay(day, L.recs);
    const info = {
      day, file: 'data/stock-options/' + f, lines: L.lines, badJson: L.bad, notOk: L.notOk, dayMismatch: L.dayMismatch,
      kept: L.recs.length - P.dropped, droppedRereads: P.dropped, symbols: P.symbols, src: P.src, mixedSrc: P.mixedSrc,
      cadenceMin: P.cadenceMs ? r4(P.cadenceMs / 60000) : null, cadenceMeasuredMin: r4(P.cadenceMeasuredMs / 60000),
      outOfOrderAppends: P.outOfOrder, appendGapSecMedian: r4(P.appendGapSecMedian), appendGapSecP99: r4(P.appendGapSecP99), sweepsMedian: P.sweepsMedian, sweepsMax: P.sweepsMax,
      firstIST: istHM(P.first), lastIST: istHM(P.last), unchangedSpotShare: r4(P.unchShare), expiryDay: P.expiryDay,
    };
    if (!P.cadenceMs) {
      excluded.push({ day, reason: `unknown data source '${P.src}': no fixed cadence` });
      info.excluded = true; perDay.push(info); continue;
    }
    if (P.unchShare > STALE_DAY_SHARE) {
      excluded.push({ day, reason: `spot unchanged on ${(P.unchShare * 100).toFixed(1)}% of consecutive reads: market closed (holiday), quotes frozen` });
      info.excluded = true; perDay.push(info); continue;
    }
    for (const a of P.series) for (let i = 1; i < a.length; i++) {
      a[i].F = featuresOf(a, i);
      const T = targetsOf(a, i, P.cadenceMs); a[i].Y = T.Y; a[i].H = T.H;
    }
    const mk1 = marketAdjust(P);
    info.marketAbsMoveMedianPct = r4(100 * (median(mk1) || 0));
    info.marketAbsMoveP90Pct = r4(100 * (pct(mk1.slice().sort((x, y) => x - y), 0.9) || 0));
    const R = rankDay(P);
    info.analysed = R.rows.length;
    info.nTarget = {}; info.events = {}; info.horizonMinMedian = {};
    for (let t = 0; t < NT; t++) {
      let n = 0, e = 0; for (const r of R.rows) if (r.Y[t] !== null) { n++; e += r.Y[t]; }
      info.nTarget[TARGETS[t].key] = n; info.events[TARGETS[t].key] = e;
    }
    for (const k of KS) info.horizonMinMedian[k] = r4(median(R.rows.map((r) => r.H[k]).filter((x) => x !== undefined)));
    info.snapshotMedian = median(R.rows.map((r) => r.snapN));
    info.tailShares = R.tailShares;
    perDay.push(info);
    days.push({ day, info, rows: R.rows, src: P.src, expiryDay: P.expiryDay });
    // free the raw series of fields we no longer need
    for (const r of R.rows) { delete r.fl; }
  }
  const D = days.length;
  if (!D) { console.error('no usable sessions'); process.exit(1); }

  /* ---- aggregate per feature x target x day ----
     Day-stratified lift: tail events / sum over the tail's records of their own day's base rate
     (xT, xB). IV-adjusted lift ("is it already priced?", docs/191 §5 in miniature): tail events
     (records with an IV decile only) / the events expected if each of its records moved at the
     rate of its own DAY x ATM-IV-level decile (ivXT, ivXB). AUC: event / non-event pairs within
     the same day only (aS / aP). All are per-day sums, so a day-bootstrap or leave-one-day-out
     pass is a weighted sum of whole days and stays stratified. */
  const mk = () => ({ n: 0, e: 0, nT: 0, eT: 0, nB: 0, eB: 0, hE: new Int32Array(NBIN), hN: new Int32Array(NBIN),
    ivT: new Int32Array(10), ivEt: 0, ivB: new Int32Array(10), ivEb: 0,
    xT: 0, xB: 0, ivXT: 0, ivXB: 0, aS: 0, aP: 0 });
  const agg = [];
  for (let f = 0; f < NF; f++) { agg.push([]); for (let t = 0; t < NT; t++) { agg[f].push([]); for (let d = 0; d < D; d++) agg[f][t].push(mk()); } }
  const ivPop = [];                                  // [t][d] = { n[10], e[10] } over records with an IV decile
  for (let t = 0; t < NT; t++) { ivPop.push([]); for (let d = 0; d < D; d++) ivPop[t].push({ n: new Int32Array(10), e: new Int32Array(10) }); }
  const coverage = new Array(NF).fill(0); let nRows = 0;
  days.forEach((dd, d) => {
    for (const r of dd.rows) {
      nRows++;
      const pIv = r.P[FI.ivLvl]; const dIv = pIv === null ? -1 : Math.min(9, Math.floor(pIv * 10));
      for (let f = 0; f < NF; f++) if ((FEATURES[f][1] === 'c' ? r.P[f] : r.F[f]) !== null) coverage[f]++;
      for (let t = 0; t < NT; t++) {
        const y = r.Y[t]; if (y === null) continue;
        if (dIv >= 0) { ivPop[t][d].n[dIv]++; ivPop[t][d].e[dIv] += y; }
        for (let f = 0; f < NF; f++) {
          const c = agg[f][t][d];
          let inT, inB;
          if (FEATURES[f][1] === 'c') {
            const p = r.P[f]; if (p === null) continue;
            inT = p >= TOP; inB = p < BOT;
            const b = Math.min(NBIN - 1, Math.floor(p * NBIN));
            if (y) c.hE[b]++; else c.hN[b]++;
          } else {
            const v = r.F[f]; if (v === null) continue;
            inT = v === 1; inB = !inT;
          }
          c.n++; c.e += y;
          if (inT) { c.nT++; c.eT += y; if (dIv >= 0) { c.ivT[dIv]++; c.ivEt += y; } }
          if (inB) { c.nB++; c.eB += y; if (dIv >= 0) { c.ivB[dIv]++; c.ivEb += y; } }
        }
      }
    }
  });
  for (let t = 0; t < NT; t++) for (let d = 0; d < D; d++) {
    const p = ivPop[t][d]; const rate = Array.from(p.n, (x, j) => (x > 0 ? p.e[j] / x : 0));   // own day x IV decile
    for (let f = 0; f < NF; f++) {
      const c = agg[f][t][d]; const bd = c.n ? c.e / c.n : 0;                                 // own day's base for this cell
      c.xT = c.nT * bd; c.xB = c.nB * bd;
      let xt = 0, xb = 0; for (let j = 0; j < 10; j++) { xt += c.ivT[j] * rate[j]; xb += c.ivB[j] * rate[j]; }
      c.ivXT = xt; c.ivXB = xb;
      if (FEATURES[f][1] === 'c') {
        let E = 0, N = 0, cum = 0, s = 0;
        for (let i = 0; i < NBIN; i++) { E += c.hE[i]; N += c.hN[i]; s += c.hE[i] * (cum + 0.5 * c.hN[i]); cum += c.hN[i]; }
        c.aS = s; c.aP = E * N;
      }
    }
  }

  /* ---- bootstrap over whole days ---- */
  const rng = mulberry32(SEED);
  const draws = []; for (let b = 0; b < B; b++) { const w = new Int32Array(D); for (let i = 0; i < D; i++) w[Math.floor(rng() * D)]++; draws.push(w); }
  const aucOf = (hE, hN) => { let E = 0, N = 0; for (let i = 0; i < NBIN; i++) { E += hE[i]; N += hN[i]; } if (!E || !N) return null; let cum = 0, s = 0; for (let i = 0; i < NBIN; i++) { s += hE[i] * (cum + 0.5 * hN[i]); cum += hN[i]; } return s / (E * N); };
  const liftOf = (eX, nX, e, n) => (nX > 0 && e > 0 && n > 0 ? (eX / nX) / (e / n) : null);   // pooled
  const liftSt = (eX, xX) => (xX > 0 ? eX / xX : null);                                         // day-stratified / IV-adjusted
  const aucSt = (s) => (s.aP > 0 ? s.aS / s.aP : null);                                         // within-day pairs
  function sumCells(cells, w) {
    const s = mk();
    for (let d = 0; d < cells.length; d++) {
      const m = w ? w[d] : 1; if (!m) continue; const c = cells[d];
      s.n += m * c.n; s.e += m * c.e; s.nT += m * c.nT; s.eT += m * c.eT; s.nB += m * c.nB; s.eB += m * c.eB;
      for (let i = 0; i < NBIN; i++) { s.hE[i] += m * c.hE[i]; s.hN[i] += m * c.hN[i]; }
      for (let j = 0; j < 10; j++) { s.ivT[j] += m * c.ivT[j]; s.ivB[j] += m * c.ivB[j]; }
      s.ivEt += m * c.ivEt; s.ivEb += m * c.ivEb;
      s.xT += m * c.xT; s.xB += m * c.xB; s.ivXT += m * c.ivXT; s.ivXB += m * c.ivXB; s.aS += m * c.aS; s.aP += m * c.aP;
    }
    return s;
  }
  function ivBase(t, w) {
    const n = new Float64Array(10), e = new Float64Array(10);
    for (let d = 0; d < D; d++) { const m = w ? w[d] : 1; if (!m) continue; const p = ivPop[t][d]; for (let j = 0; j < 10; j++) { n[j] += m * p.n[j]; e[j] += m * p.e[j]; } }
    return Array.from(n, (x, j) => (x > 0 ? e[j] / x : 0));
  }
  const ivAdj = (cnt, ev, base) => { let ex = 0; for (let j = 0; j < 10; j++) ex += cnt[j] * base[j]; return ex > 0 ? ev / ex : null; };
  const ci = (arr) => { const s = arr.filter((x) => x !== null && Number.isFinite(x)).sort((x, y) => x - y); return s.length ? { lo: r4(pct(s, 0.025)), hi: r4(pct(s, 0.975)), valid: s.length } : { lo: null, hi: null, valid: 0 }; };
  /* Binomial floor: a Wilson 95% interval on the tail's rate (records treated as independent,
     which they are not), divided by the tail's day-stratified expected rate (xX / nX). The day
     bootstrap can collapse to a point when a tail has 0-2 events; this keeps the plain counting
     uncertainty in view. */
  const wilson = (e, n) => { if (!n) return [null, null]; const z = 1.96, p = e / n, den = 1 + z * z / n, c = (p + z * z / (2 * n)) / den, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / den; return [Math.max(0, c - h), Math.min(1, c + h)]; };
  const MIN_EXPECTED = 5;   // a cell is "evaluable" only if the tail's day-stratified expected events >= 5

  const looW = []; for (let d = 0; d < D; d++) { const w = new Int32Array(D).fill(1); w[d] = 0; looW.push(w); }
  const range = (arr) => { const v = arr.filter((x) => x !== null); return v.length ? [r4(Math.min(...v)), r4(Math.max(...v))] : [null, null]; };
  const cells = [];
  for (let f = 0; f < NF; f++) for (let t = 0; t < NT; t++) {
    const per = agg[f][t]; const S = sumCells(per, null); const kind = FEATURES[f][1];
    const base0 = ivBase(t, null);                 // day-POOLED IV-decile rates: kept for the JSON only (ivAdjLiftPooled)
    /* leave-one-day-out: the day-stratified lift with each session removed in turn — does one day carry it? */
    const looT = [], looB = [], looIT = [], looIB = [];
    for (const w of looW) {
      const s = sumCells(per, w);
      looT.push(liftSt(s.eT, s.xT)); looB.push(liftSt(s.eB, s.xB)); looIT.push(liftSt(s.ivEt, s.ivXT)); looIB.push(liftSt(s.ivEb, s.ivXB));
    }
    const bT = [], bB = [], bTp = [], bBp = [], bA = [], bIT = [], bIB = [];
    for (const w of draws) {
      const s = sumCells(per, w);
      bT.push(liftSt(s.eT, s.xT)); bB.push(liftSt(s.eB, s.xB));
      bTp.push(liftOf(s.eT, s.nT, s.e, s.n)); bBp.push(liftOf(s.eB, s.nB, s.e, s.n));
      bIT.push(liftSt(s.ivEt, s.ivXT)); bIB.push(liftSt(s.ivEb, s.ivXB));
      if (kind === 'c') bA.push(aucSt(s));
    }
    const daysAbove = (tail) => { let el = 0, ab = 0; for (const c of per) { const nX = tail === 'top' ? c.nT : c.nB, eX = tail === 'top' ? c.eT : c.eB; if (nX > 0 && c.e > 0) { el++; if (eX / nX > c.e / c.n) ab++; } } return { above: ab, eligible: el }; };
    const tails = [
      [kind === 'c' ? 'top' : 'group1', S.nT, S.eT, S.xT, bT, bTp, S.ivT, S.ivEt, S.ivXT, bIT, looT, looIT],
      [kind === 'c' ? 'bottom' : 'group0', S.nB, S.eB, S.xB, bB, bBp, S.ivB, S.ivEb, S.ivXB, bIB, looB, looIB],
    ];
    for (const [tail, nX, eX, xX, boot, bootP, ivCnt, ivEv, ivX, bootIv, loo, looIv] of tails) {
      const base = S.n ? S.e / S.n : null;
      const lift = liftSt(eX, xX); const c = ci(boot); const cp = ci(bootP);
      const da = daysAbove(tail === 'top' || tail === 'group1' ? 'top' : 'bot');
      const xRate = nX > 0 && xX > 0 ? xX / nX : null;                       // the tail's day-stratified expected rate
      const wl = wilson(eX, nX); const wLo = xRate ? wl[0] / xRate : null, wHi = xRate ? wl[1] / xRate : null;
      const evaluable = xX >= MIN_EXPECTED && c.valid > 0;
      const bootEx = c.lo !== null && (c.lo > 1 || c.hi < 1);
      const binEx = wLo !== null && (wLo > 1 || wHi < 1);
      const ivc = ci(bootIv);
      cells.push({
        feature: FEATURES[f][0], target: TARGETS[t].key, dir: TARGETS[t].dir, k: TARGETS[t].k, tail,
        n: S.n, events: S.e, base: r4(base), nTail: nX, eTail: eX, rateTail: r4(nX ? eX / nX : null),
        expectedTail: r4(xX), expectedTailPooled: r4(base !== null ? base * nX : null),
        lift: r4(lift), ciLo: c.lo, ciHi: c.hi, validReps: c.valid,                         // day-stratified (headline)
        liftPooled: r4(liftOf(eX, nX, S.e, S.n)), liftPooledCiLo: cp.lo, liftPooledCiHi: cp.hi,
        binomialLiftLo: r4(wLo), binomialLiftHi: r4(wHi),
        evaluable,
        // flagged only if evaluable AND the day-bootstrap CI of the stratified lift AND the binomial floor both exclude 1 on the same side
        ciExcludes1: evaluable ? (bootEx && binEx && (c.lo > 1) === (wLo > 1)) : null,
        ivAdjLift: r4(liftSt(ivEv, ivX)), ivAdjCiLo: ivc.lo, ivAdjCiHi: ivc.hi, ivAdjEvents: ivEv, ivAdjExpected: r4(ivX),
        ivAdjLeaveOneDayOut: range(looIv),
        ivAdjLiftPooled: r4(ivAdj(ivCnt, ivEv, base0)),
        leaveOneDayOut: range(loo),
        daysAbove: da.above, daysEligible: da.eligible,
        auc: kind === 'c' ? r4(aucSt(S)) : null,                                              // within-day pairs
        aucCi: kind === 'c' ? (() => { const a = ci(bA); return [a.lo, a.hi]; })() : null,
        aucPooled: kind === 'c' ? r4(aucOf(S.hE, S.hN)) : null,
      });
    }
  }

  /* ---- robustness: point lifts by day subset (abs targets) ---- */
  const subsets = {
    all: days.map((_, i) => i),
    upstoxEra14min: days.map((d, i) => (d.src === 'upstox' ? i : -1)).filter((i) => i >= 0),
    dhanEra41min: days.map((d, i) => (d.src === 'dhan' ? i : -1)).filter((i) => i >= 0),
    exclExpiryDay: days.map((d, i) => (d.expiryDay ? -1 : i)).filter((i) => i >= 0),
  };
  const robustness = [];
  for (const [name, idx] of Object.entries(subsets)) {
    const w = new Int32Array(D); idx.forEach((i) => { w[i] = 1; });
    for (let f = 0; f < NF; f++) for (const fam of ['abs', 'idio']) for (const k of KS) {
      const t = TARGETS.findIndex((x) => x.key === fam + k); const s = sumCells(agg[f][t], w);
      robustness.push({ subset: name, days: idx.length, feature: FEATURES[f][0], target: fam + k, n: s.n, events: s.e,
        liftTop: r4(liftSt(s.eT, s.xT)), liftBottom: r4(liftSt(s.eB, s.xB)),                      // day-stratified
        liftTopPooled: r4(liftOf(s.eT, s.nT, s.e, s.n)), liftBottomPooled: r4(liftOf(s.eB, s.nB, s.e, s.n)),
        auc: FEATURES[f][1] === 'c' ? r4(aucSt(s)) : null, aucPooled: FEATURES[f][1] === 'c' ? r4(aucOf(s.hE, s.hN)) : null });
    }
  }

  /* ---- base rates ---- */
  const baseRates = TARGETS.map((T, t) => {
    let n = 0, e = 0; const byEra = { upstox: [0, 0], dhan: [0, 0] };
    days.forEach((dd) => { const i = dd.info; n += i.nTarget[T.key]; e += i.events[T.key]; if (byEra[dd.src]) { byEra[dd.src][0] += i.nTarget[T.key]; byEra[dd.src][1] += i.events[T.key]; } });
    return { target: T.key, n, events: e, base: r4(n ? e / n : null),
      upstoxEra: { n: byEra.upstox[0], events: byEra.upstox[1], base: r4(byEra.upstox[0] ? byEra.upstox[1] / byEra.upstox[0] : null) },
      dhanEra: { n: byEra.dhan[0], events: byEra.dhan[1], base: r4(byEra.dhan[0] ? byEra.dhan[1] / byEra.dhan[0] : null) } };
  });

  const nSweeps = Math.round(days.reduce((s, d) => s + d.info.sweepsMedian, 0));
  const nStockSweepsKept = days.reduce((s, d) => s + d.info.kept, 0);
  const tested = cells.filter((c) => c.evaluable);
  const flagged = tested.filter((c) => c.ciExcludes1 === true);
  const horizonByEra = {};
  for (const era of ['upstox', 'dhan']) { horizonByEra[era] = {}; for (const k of KS) horizonByEra[era][k] = r4(median(days.filter((d) => d.src === era).map((d) => d.info.horizonMinMedian[k]).filter((x) => x !== null))); }

  const result = {
    study: 'docs/191 §7 S5 — intraday pre-move, EXPLORATORY ONLY, no verdict',
    generatedAt: new Date().toISOString(), smoke: SMOKE, seed: SEED, bootstrapResamples: B,
    statement: `${D} sessions cannot pass any gate of docs/191. This is descriptive lift only; no feature is declared a detector.`,
    params: { MOVE, KS, CADENCE_MIN, MIN_GAP_FRAC, STALE_DAY_SHARE, HORIZON_SLACK, SNAP_STALE, MIN_XS, MIN_XS_MKT, TOP, BOT, NBIN, FIRST_DAY, LIVE_DAY, snapshotOrder: 'file-append order', lift: 'day-stratified (pooled beside it)' },
    fieldsUsed: ['symbol', 'at', 'day', 'ok', 'ind.spot', 'ind.expiry', 'ind.ceOi', 'ind.peOi', 'ind.ceVol', 'ind.peVol', 'ind.ceOiChgDay', 'ind.peOiChgDay', 'ind.atmIv', 'ind.atmCeSpreadPct', 'ind.atmPeSpreadPct', 'flow.ce.state', 'flow.pe.state', 'flow.ce.buyPressure', 'flow.pe.buyPressure', 'flow.ce.sellersNotQuoting', 'flow.pe.sellersNotQuoting'],
    features: FEATURES.map(([name, kind, def], f) => ({ name, kind: kind === 'c' ? 'continuous: cross-sectional decile' : 'binary: group vs rest', definition: def, coverage: r4(nRows ? coverage[f] / nRows : null) })),
    targets: TARGETS.map((T) => ({ key: T.key, k: T.k, definition: T.dir === 'touch' ? `max over s+1..s+${T.k} of |spot/spot(s)-1| >= 1.5%`
      : T.dir === 'abs' ? `|spot(s+${T.k})/spot(s)-1| >= 1.5%` : T.dir === 'up' ? `spot(s+${T.k})/spot(s)-1 >= +1.5%`
      : T.dir === 'down' ? `spot(s+${T.k})/spot(s)-1 <= -1.5%`
      : `|spot(s+${T.k})/spot(s)-1 - market| >= 1.5%, market = cross-sectional median of every stock's interpolated spot return over the same clock window` })),
    counts: { days: D, sweeps: nSweeps, stockSweepsKept: nStockSweepsKept, stockSweepsAnalysed: nRows, cellsTried: cells.length, cellsEvaluable: tested.length, cellsCiExcluding1: flagged.length,
      cellsCiExcluding1Up: flagged.filter((c) => c.ciLo > 1).length, cellsCiExcluding1Down: flagged.filter((c) => c.ciHi < 1).length },
    flagRule: `lift = tail events / sum of each tail record's own-day base rate (day-stratified). A cell is evaluable if that day-stratified expectation is >= ${MIN_EXPECTED} events; it is flagged (ciExcludes1) only if the day-bootstrap CI of the stratified lift and the binomial floor (Wilson rate / stratified expected rate) both exclude 1 on the same side. liftPooled is reported, never flagged.`,
    horizonMinutesMedian: horizonByEra,
    excludedDays: excluded, perDay, baseRates, cells, robustness,
    deviations: DEVIATIONS,
    limits: [
      'About a dozen sessions, two data sources with different cadences, one month (expiry week of 2026-09 included). Day-clustered CIs from ~13 clusters under-cover.',
      'Spot is the broker option-chain underlying price at the moment of the read; the target is measured at the stock\'s own later reads, not at fixed clock times.',
      '`at` is the REQUEST time: stock-options.js stamps it before awaiting the rate-limited chain fetch, so a record\'s data is later than its `at` by up to the gap to the next append (perDay[].appendGapSecMedian / P99). The snapshot is therefore built in file-append order (data known when written). Horizons, staleness and thinning still use `at` differences, which are off by seconds. Per-day outOfOrderAppends counts records appended after one with a later `at` (0 on single-writer days; 2026-09-30 had two concurrent sweepers).',
      'Snapshot age: the ranked record is always the newest in its snapshot, so since-open features (moveOpen, ivChgOpen, oiChgOpen, pcrChg) still lean slightly toward the tails even with comparators limited to 0.35 x cadence; per-day tail shares (target 0.10) are printed and stored (perDay[].tailShares).',
      'Flow fields start mid-session on 2026-09-17; ONLY_BUYERS / ONLY_SELLERS groups are small (a few dozen records a day).',
      'Many cells are tried; with ~5% false-positive rate per cell, roughly 5% of CIs would exclude 1 by chance even with no signal (and cells are correlated).',
    ],
    runtimeSec: null,
  };
  result.runtimeSec = r4((Date.now() - t0) / 1000);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1));

  /* ---- print ---- */
  const L = (s) => console.log(s);
  const fmt = (x, d = 2) => (x === null || x === undefined ? '  -  ' : x.toFixed(d));
  L('S5 intraday pre-move  (docs/191 §7)  EXPLORATORY ONLY — NO VERDICT' + (SMOKE ? '  [SMOKE: 2 sessions]' : ''));
  L(`  ${D} sessions cannot pass any gate. Descriptive lift only.`);
  L(`  days ${D} | sweeps ${nSweeps} (sum of per-day median sweeps per stock) | stock-sweeps kept ${nStockSweepsKept}, analysed (sweep >= 2nd of day) ${nRows}`);
  for (const e of excluded) L(`  excluded ${e.day}: ${e.reason}`);
  L('  per day: day src cadence fixed/measured(min) sweeps(med) analysed  events abs1/abs2/abs4  idio1/idio2/idio4  |market move| over k=1..4 windows: median / p90 %');
  for (const d of days) L(`    ${d.day} ${d.src.padEnd(6)} ${fmt(d.info.cadenceMin, 0).padStart(3)}/${fmt(d.info.cadenceMeasuredMin, 1).padEnd(5)} ${String(d.info.sweepsMedian).padStart(4)} ${String(d.info.analysed).padStart(6)}   ${(d.info.events.abs1 + '/' + d.info.events.abs2 + '/' + d.info.events.abs4).padEnd(11)}  ${(d.info.events.idio1 + '/' + d.info.events.idio2 + '/' + d.info.events.idio4).padEnd(10)}  ${fmt(d.info.marketAbsMoveMedianPct)} / ${fmt(d.info.marketAbsMoveP90Pct)}${d.info.expiryDay ? '  (expiry day)' : ''}`);
  L(`  read schedule per day: thinned re-reads (< ${MIN_GAP_FRAC} x cadence) | out-of-order appends (appended after a record with a later \`at\`) | stamp gap between appends median / p99 s | snapshot size median`);
  for (const d of days) L(`    ${d.day} thinned ${String(d.info.droppedRereads).padStart(4)} | out-of-order ${String(d.info.outOfOrderAppends).padStart(4)} | ${fmt(d.info.appendGapSecMedian, 1)} / ${fmt(d.info.appendGapSecP99, 1)} s | snapshot ${d.info.snapshotMedian}`);
  L('  tail shares per day (share of ranked records in the top / bottom "decile"; 0.10 expected; > 0.10 = the newest record leans to the tails):');
  L('    day         top min..max  bottom min..max (over continuous features)   moveOpen bot  absMoveOpen top  ivChgOpen top  oiChgOpen top');
  for (const d of days) {
    const ts = d.info.tailShares; const tops = Object.values(ts).filter((s) => s.n).map((s) => s.top), bots = Object.values(ts).filter((s) => s.n).map((s) => s.bottom);
    const g = (nm, k) => fmt(ts[nm] ? ts[nm][k] : null, 3);
    L(`    ${d.day}  ${fmt(Math.min(...tops), 3)}..${fmt(Math.max(...tops), 3)}   ${fmt(Math.min(...bots), 3)}..${fmt(Math.max(...bots), 3)}                               ${g('moveOpen', 'bottom')}         ${g('absMoveOpen', 'top')}            ${g('ivChgOpen', 'top')}          ${g('oiChgOpen', 'top')}`);
  }
  L(`  horizon minutes (median) upstox era k=1/2/4: ${KS.map((k) => fmt(horizonByEra.upstox[k], 0)).join('/')} | dhan era: ${KS.map((k) => fmt(horizonByEra.dhan[k], 0)).join('/')}`);
  L('  base rates (events / n):');
  for (const b of baseRates) L(`    ${b.target.padEnd(7)} ${String(b.events).padStart(5)} / ${String(b.n).padEnd(6)} = ${(100 * (b.base || 0)).toFixed(2)}%   upstox ${(100 * (b.upstoxEra.base || 0)).toFixed(2)}%  dhan ${(100 * (b.dhanEra.base || 0)).toFixed(2)}%`);
  const get = (f, t, tail) => cells.find((c) => c.feature === f && c.target === t && c.tail === tail);
  const mark = (c) => (c.ciExcludes1 === true ? '*' : c.evaluable ? ' ' : '.');
  L('  All lifts below are DAY-STRATIFIED (tail events / sum of own-day base); "pooled" is the plain pooled ratio, shown for k=2 only, never flagged.');
  L('  ivAdj = tail events / events expected at the own DAY x ATM-IV-decile rate.  auc = within-day pairs.');
  L('  (* = day-bootstrap CI and binomial floor both exclude 1;  . = fewer than 5 expected events in the tail, not evaluable)');
  for (const tail of ['top', 'bottom']) {
    L(`  ${tail.toUpperCase()}-decile lift, |move| >= 1.5% endpoint:  k=1 | k=2 | k=4  as lift [95% day-bootstrap CI] events/n ; then k=2 pooled, IV-adjusted lift [CI] and AUC`);
    for (const [name, kind] of FEATURES) {
      if (kind !== 'c') continue;
      const parts = KS.map((k) => { const c = get(name, 'abs' + k, tail); return `${fmt(c.lift)} [${fmt(c.ciLo)},${fmt(c.ciHi)}] ${c.eTail}/${c.nTail}${mark(c)}`; });
      const c2 = get(name, 'abs2', tail);
      L(`    ${name.padEnd(16)} ${parts.map((p) => p.padEnd(30)).join('| ')}| pooled ${fmt(c2.liftPooled)} | ivAdj ${fmt(c2.ivAdjLift)} [${fmt(c2.ivAdjCiLo)},${fmt(c2.ivAdjCiHi)}]  auc ${fmt(c2.auc, 3)}`);
    }
  }
  for (const tail of ['top', 'bottom']) {
    L(`  ${tail.toUpperCase()}-decile lift, IDIOSYNCRATIC |move - market| >= 1.5%:  k=1 | k=2 | k=4 ; then k=2 pooled, IV-adjusted lift and leave-one-day-out range`);
    for (const [name, kind] of FEATURES) {
      if (kind !== 'c') continue;
      const parts = KS.map((k) => { const c = get(name, 'idio' + k, tail); return `${fmt(c.lift)} [${fmt(c.ciLo)},${fmt(c.ciHi)}] ${c.eTail}/${c.nTail}${mark(c)}`; });
      const c2 = get(name, 'idio2', tail);
      L(`    ${name.padEnd(16)} ${parts.map((p) => p.padEnd(30)).join('| ')}| pooled ${fmt(c2.liftPooled)} | ivAdj ${fmt(c2.ivAdjLift)} [${fmt(c2.ivAdjCiLo)},${fmt(c2.ivAdjCiHi)}]  loo ${fmt(c2.leaveOneDayOut[0])}..${fmt(c2.leaveOneDayOut[1])}`);
    }
  }
  L('  binary flow groups, |move| >= 1.5% (group lift [CI] events/n) k=1 | k=2 | k=4 ; then k=2 pooled and idio2 group lift:');
  for (const [name, kind] of FEATURES) {
    if (kind !== 'b') continue;
    const parts = KS.map((k) => { const c = get(name, 'abs' + k, 'group1'); return `${fmt(c.lift)} [${fmt(c.ciLo)},${fmt(c.ciHi)}] ${c.eTail}/${c.nTail}${mark(c)}`; });
    const c2 = get(name, 'abs2', 'group1'), ci2 = get(name, 'idio2', 'group1');
    L(`    ${name.padEnd(16)} ${parts.map((p) => p.padEnd(30)).join('| ')}| pooled ${fmt(c2.liftPooled)} | idio2 ${fmt(ci2.lift)} [${fmt(ci2.ciLo)},${fmt(ci2.ciHi)}] ${ci2.eTail}/${ci2.nTail}${mark(ci2)}`);
  }
  L('  direction split — flagged cells on up/down targets (largest |log lift| first):');
  const dirFlag = flagged.filter((c) => c.dir === 'up' || c.dir === 'down').sort((x, y) => Math.abs(Math.log(y.lift || 1e-9)) - Math.abs(Math.log(x.lift || 1e-9)));
  if (!dirFlag.length) L('    none');
  for (const c of dirFlag.slice(0, 16)) L(`    ${c.feature.padEnd(16)} ${c.tail.padEnd(7)} ${c.target.padEnd(6)} lift ${fmt(c.lift)} [${fmt(c.ciLo)},${fmt(c.ciHi)}] ${c.eTail}/${c.nTail}  ivAdj ${fmt(c.ivAdjLift)} [${fmt(c.ivAdjCiLo)},${fmt(c.ivAdjCiHi)}]  days above ${c.daysAbove}/${c.daysEligible}`);
  L('  touch targets (max |move| within k sweeps), top decile k=2 | k=4:');
  for (const [name, kind] of FEATURES) {
    if (kind !== 'c') continue;
    const parts = [2, 4].map((k) => { const c = get(name, 'touch' + k, 'top'); return `${fmt(c.lift)} [${fmt(c.ciLo)},${fmt(c.ciHi)}] ${c.eTail}/${c.nTail}${mark(c)}`; });
    L(`    ${name.padEnd(16)} ${parts.map((p) => p.padEnd(30)).join('| ')}`);
  }
  L('  stability, day-stratified top-decile lift k=2 (all / upstox 14-min / dhan 41-min / excl expiry day ; leave-one-day-out min..max)   raw abs2  ||  idio2:');
  for (const [name, kind] of FEATURES) {
    if (kind !== 'c') continue;
    const row = (tk) => {
      const v = Object.keys(subsets).map((s) => { const r = robustness.find((x) => x.subset === s && x.feature === name && x.target === tk); return fmt(r ? r.liftTop : null); });
      const c = get(name, tk, 'top'); return `${v.join(' / ')} ; ${fmt(c.leaveOneDayOut[0])}..${fmt(c.leaveOneDayOut[1])}`;
    };
    L(`    ${name.padEnd(16)} ${row('abs2').padEnd(50)} || ${row('idio2')}`);
  }
  L(`  cells tried ${cells.length}; evaluable ${tested.length}; flagged ${flagged.length} (${result.counts.cellsCiExcluding1Up} above 1, ${result.counts.cellsCiExcluding1Down} below 1); ~${Math.round(0.05 * tested.length)} would be flagged by chance alone at 5% per cell (cells are correlated; no multiplicity correction applied)`);
  L('  deviations from docs/191:');
  DEVIATIONS.forEach((d, i) => L(`    ${i + 1}. ${d}`));
  L(`  result -> ${OUT}  (${result.runtimeSec}s)`);
}

main();
