#!/usr/bin/env node
/**
 * bt-cheap-signal.js — docs/195 ROUTE A (binding pre-registration): when a strong pre-move signal fires at
 * the close of t but the stock's own options are still CHEAP (own ATM IV percentile rank over the past 252
 * sessions <= 50%), does BUYING the option pay after costs?
 *
 *   node --max-old-space-size=10240 bt-cheap-signal.js
 *
 * DATA / FEATURES: the loading, corporate-action, calendar and feature code below (up to the targets block)
 *   is COPIED VERBATIM from bt-premove.js (docs/191-193 conventions; bt-premove.js itself is not changed).
 *   What is new here: (1) own ATM IV percentile rank, (2) multi-day option trades (A1-A4), (3) the
 *   evaluation and the docs/195 gates.
 *
 * SIGNAL at the close of t: ANY of optOiChgPct, futVolRatio (roll-neutral), volRatio, rangeRatio in its
 *   top decile (cut = 90th percentile on TRAIN usable rows, as bt-premove.js), or calStrict (results board
 *   meeting on t+1, announced by 15:30 on t). CHEAP = rank of atmIV(t) among the stock's own atmIV values
 *   over sessions t-252..t-1 (>= 120 values; ties count half) <= 0.5; EXPENSIVE = rank > 0.5.
 * TRADES (same contract and strike throughout; strike = near-expiry ATM pair with both legs >= 25 contracts
 *   at close t, |K/S-1| <= 5%; entry at the t+1 OPEN print with the bought leg(s) open > 0 and >= 25
 *   contracts traded on t+1):
 *   A1 straddle t+1 open -> t+1 close; A2 -> t+2 close; A3 -> t+5 close or the last session before expiry if
 *   earlier; A4 single ATM CALL if r(t) > 0 else PUT, t+1 open -> t+1 close.
 *   Exit legs with < 25 contracts or out of the file's +-10% band: range, LOWER = intrinsic at the exit-day
 *   CM close, UPPER = Black-Scholes at the entry leg's close-t IV. Longs are GATED ON THE LOWER bound.
 * GROUPS: cheapSig (gated), expSig and all (controls), sigAll and cheapAll (diagnostic), cheapSig by trigger
 *   (diagnostic). Every group x variant x unit is a deflated-Sharpe trial.
 * STATS: train 2014-09-01..2020-12-31 / test 2021-01-01..2026-10-07; pooled per-trade mean; circular
 *   moving-block bootstrap over test days (blocks 5 and 20, 2000 resamples, seeded) of the ratio of sums;
 *   per-year means; deflated Sharpe (bt-validate.js) on the per-entry-day mean series after 4%. A2/A3 are
 *   also evaluated on NON-OVERLAPPING blocks (signal days every 2 / 5 test sessions); both units must pass.
 *
 * ENV (smoke tests only): PM_MAX_DAY, PM_SPLIT, CS_OUT
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const V = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-validate.js');

const ROOT = __dirname;
const EQ_DIR = path.join(ROOT, 'bt-data', 'bhav-equity');
const ST_DIR = path.join(ROOT, 'bt-data', 'bhav-stocks');
const CAL_FILE = path.join(ROOT, 'bt-data', 'board-meetings.json');
const COV_FILE = path.join(ROOT, 'bt-data', 'board-meetings-coverage.json');
const SYMMAP_FILE = path.join(ROOT, 'bt-data', 'board-meetings-symbol-map.json');
const OUT = process.env.CS_OUT || path.join(ROOT, 'bt-data', 'cheap-signal-result.json');
const START = '2014-09-01';
const SPLIT = process.env.PM_SPLIT || '2021-01-01';
const MAX_DAY = process.env.PM_MAX_DAY || '2026-10-07';   // pre-registered test end (docs/191 §5)
const BOOT = 2000, SEED = 195;  // docs/195: 2,000 resamples, seeded
const IVR_WIN = 252, IVR_MIN = 120, CHEAP_MAX = 0.5;   // own ATM IV percentile rank over t-252..t-1, >= 120 values; cheap <= 50%
const GATE_COST = 4;           // docs/195 base option cost, % of entry premium round trip
const HOLD = { A1: 1, A2: 2, A3: 5, A4: 1 };
const BLOCKS = [5, 20];        // circular moving-block bootstrap block lengths (trading days); gates need both
const LAMBDA = 1e-3;           // L2 on mean log-loss, fixed in advance (not tuned)
const ATM_MAX = 0.05;          // an "ATM" strike must be within +-5% of spot
const SKEW_TOL = 0.025;        // skew legs within +-2.5% of the 0.95 / 1.05 moneyness target
const GAP_RESET = 3;           // a stock absent > 3 trading days starts a fresh history
const COSTS = [2, 4, 6];       // round-trip cost, % of entry premium
const MIN_BASE = 15;           // >= 15 of the 20 baseline days
const LIQ = 25;                // option leg must trade >= 25 contracts to be priced (IV features, straddle entry/exit)
const MIN_TAIL_EVENTS = 30;    // a tail needs >= 30 test events to be gate-eligible
const IVC_MIN = 0.03;          // IV-collapse signature + |raw r| >= 3% = corporate action without a factor
const FP_MIN = 0.02;           // strike fingerprint is tried whenever |raw r| >= 2%
const CASH_PP = 0.04;          // |spot r - same near-future r| >= 4pp = cash distribution (dividend) day
const AUDIT_ABS = 0.10;        // every kept |r| >= 10% is listed for audit
const FV_WIN = 60, FV_MIN = 10, FV_NEAR = 4;   // futVolRatio: same sessions-to-expiry bucket (0-4 | 5+) over t-60..t-1, >= 10 days
const LIQ_BUCKETS = [[25, 100], [100, 500], [500, Infinity]];
/* weekday Muhurat sessions (one-hour evening sessions) are removed from the calendar */
const MUHURAT = ['2015-11-11', '2017-10-19', '2018-11-07', '2021-11-04', '2022-10-24', '2024-11-01', '2025-10-21'];
/* sessions that traded but are in neither archive */
const MISSING_SESSIONS = ['2021-03-30'];

/* ── Black-Scholes, IV bisection: copied from bt-greek-buy-12y-stocks.js lines 37-61 ── */
const R = 0.065;
const N = (x) => V.normCdf(x);
function bs(type, S, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (R + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  return type === 'CE' ? S * N(d1) - K * Math.exp(-R * T) * N(d2) : K * Math.exp(-R * T) * N(-d2) - S * N(-d1);
}
function iv(type, S, K, price, T) {
  if (!(price > 0) || !(T > 0)) return null;
  const intrinsic = type === 'CE' ? Math.max(0, S - K * Math.exp(-R * T)) : Math.max(0, K * Math.exp(-R * T) - S);
  if (price <= intrinsic + 1e-6 || bs(type, S, K, 5, T) < price) return null;
  let lo = 0.005, hi = 5;
  for (let i = 0; i < 70; i++) { const m = (lo + hi) / 2; if (bs(type, S, K, m, T) > price) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
const T_OF = (exp, day) => (Date.parse(exp + 'T15:30:00+05:30') - Date.parse(day + 'T15:30:00+05:30')) / (365 * 86400e3);

/* ── small helpers ── */
const num = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); if (s === '') return null; const x = Number(s); return Number.isFinite(x) ? x : null; };
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
function median(a) { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
function sd(a) { if (a.length < 2) return null; const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); }
function quantile(sorted, p) { const n = sorted.length; if (!n) return NaN; const h = (n - 1) * p, f = Math.floor(h); return f + 1 < n ? sorted[f] + (h - f) * (sorted[f + 1] - sorted[f]) : sorted[f]; }
function lowerBound(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
function upperBound(a, x) { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= x) lo = m + 1; else hi = m; } return lo; }
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) { const t = a % b; a = b; b = t; } return a; };
const r4 = (x) => (fin(x) ? +x.toFixed(4) : null);
const r3 = (x) => (fin(x) ? +x.toFixed(3) : null);
const r2 = (x) => (fin(x) ? +x.toFixed(2) : null);
const pct = (x, d = 2) => (fin(x) ? (x * 100).toFixed(d) + '%' : 'n/a');
const fx = (x, d = 2) => (fin(x) ? x.toFixed(d) : 'n/a');
const ciS = (c, f = fx) => (c ? `[${f(c[0])}, ${f(c[1])}]` : '[n/a]');
const yearOf = (d) => d.slice(0, 4);
function weekdaysAfter(a, b) { let n = 0; for (let t = Date.parse(a + 'T00:00:00Z') + 86400e3, e = Date.parse(b + 'T00:00:00Z'); t <= e; t += 86400e3) { const w = new Date(t).getUTCDay(); if (w !== 0 && w !== 6) n++; } return n; }

/* ── feature list (docs/191 §4), with the exact formula printed in the output ── */
const FEATS = [
  // stock
  { k: 'absRet1', g: 'stock', f: '|r(t)|, r(t) = close(t)/pcAdj(t) - 1, pcAdj = close(t-1)/F, F = detected corporate-action factor (1 on ordinary days); NSE prevClose (raw) only if the stock was absent on t-1' },
  { k: 'ret5', g: 'stock', f: 'prod(1+r) over the stock\'s days t-4..t minus 1 (all 5 present), signed' },
  { k: 'rangeRatio', g: 'stock', f: '[(high-low)/pcAdj](t) / mean of the same over t-20..t-1 (>=15 days)' },
  { k: 'nr7', g: 'stock', bin: true, f: '1 if adjusted range (high-low)*Cp on t <= min over t-6..t-1 (all 6 present), else 0' },
  { k: 'sig20over120', g: 'stock', f: 'sigma20/sigma120; sigmaN = sample sd of daily r over t-N+1..t (incl. t; sigma20 >=15 obs, sigma120 >=90)' },
  { k: 'sig5over20', g: 'stock', f: 'sigma5/sigma20 (sigma5 needs all 5 of t-4..t)' },
  { k: 'volRatio', g: 'stock', f: 'shares traded(t)/Cq / median over t-20..t-1 of the same (split-adjusted)' },
  { k: 'tradesRatio', g: 'stock', f: 'number of trades(t) / median trades over t-20..t-1' },
  { k: 'delivPctDev', g: 'stock', ac: true, f: 'delivery%(t) - mean delivery% over t-20..t-1   [AFTER-CLOSE]' },
  { k: 'delivQtyRatio', g: 'stock', ac: true, f: 'deliverable qty(t)/Cq / median over t-20..t-1   [AFTER-CLOSE]' },
  { k: 'dist52High', g: 'stock', f: 'close*Cp / max(high*Cp over t-251..t) - 1 (>=200 days of history)' },
  { k: 'dist52Low', g: 'stock', f: 'close*Cp / min(low*Cp over t-251..t) - 1 (>=200 days of history)' },
  { k: 'closeLoc', g: 'stock', f: '(close-low)/(high-low) on t (null if high=low)' },
  { k: 'gap', g: 'stock', f: 'open(t)/pcAdj(t) - 1, signed' },
  // stock future
  { k: 'futOiChgPct', g: 'future', f: '100*futChgOi/(futOi-futChgOi), OI summed over all expiries (roll-neutral); ex-date: 100*(futOi/(F*futOi(t-1)) - 1)' },
  { k: 'futOiChgZ', g: 'future', f: '(futOiChgPct(t) - mean over t-20..t-1)/sd over t-20..t-1' },
  { k: 'futVolRatio', g: 'future', f: 'ROLL-NEUTRAL: future SHARES traded(t)/Cq (contracts x lot) / median of the same over the stock\'s days in t-60..t-1 that sit in the SAME sessions-to-near-expiry bucket (0-4 | 5+), >=10 such days' },
  { k: 'basisAnn', g: 'future', f: '100*(nearFutClose/close - 1)*365/calendar days to near-future expiry (null on its expiry day)' },
  { k: 'basisChg', g: 'future', f: 'basisAnn(t) - basisAnn(t-1)' },
  { k: 'buLong', g: 'future', bin: true, f: 'build-up class: r(t)>0 and futChgOi>0 (long build-up)' },
  { k: 'buShort', g: 'future', bin: true, f: 'build-up class: r(t)<0 and futChgOi>0 (short build-up)' },
  { k: 'buCover', g: 'future', bin: true, f: 'build-up class: r(t)>0 and futChgOi<0 (short covering)' },
  { k: 'buUnwind', g: 'future', bin: true, f: 'build-up class: r(t)<0 and futChgOi<0 (long unwinding)' },
  // options
  { k: 'atmIV', g: 'option', f: 'near expiry (first expiry > t) ATM straddle IV = mean(IV_CE, IV_PE) at the strike nearest spot with CE and PE both traded >= 25 contracts, |K/S-1|<=5%; S = CM close; BS, r=6.5%; % p.a.' },
  { k: 'ivOverRv', g: 'option', f: 'atmIV / (100*sigma20*sqrt(252))' },
  { k: 'ivChg1', g: 'option', f: 'atmIV(t) - atmIV(t-1), vol points' },
  { k: 'ivChg5', g: 'option', f: 'atmIV(t) - atmIV(t-5), vol points' },
  { k: 'termSlope', g: 'option', f: 'atmIV(near) / atmIV(next expiry), same ATM rule (legs >= 25 contracts)' },
  { k: 'impliedMove', g: 'option', noModel: true, f: 'atmIV/sqrt(252), % per day (exactly collinear with atmIV: single-feature report only, NOT in the model)' },
  { k: 'optVolRatio', g: 'option', f: 'option SHARES traded(t)/Cq (contracts x lot of each expiry), all rows in the file (both expiries, strikes +-10%) / median over t-20..t-1' },
  { k: 'cpVolRatio', g: 'option', f: 'call shares traded / put shares traded (all rows in the file)' },
  { k: 'otmCallVolRatio', g: 'option', f: 'call shares traded with strike > 1.03*spot (/Cq) / its median over t-20..t-1' },
  { k: 'otmPutVolRatio', g: 'option', f: 'put shares traded with strike < 0.97*spot (/Cq) / its median over t-20..t-1' },
  { k: 'optOiChgPct', g: 'option', f: '100*sum chgOi/(sum OI - sum chgOi), all rows in the file' },
  { k: 'pcr', g: 'option', f: 'sum put OI / sum call OI, all rows in the file' },
  { k: 'pcrChg', g: 'option', f: 'pcr(t) - pcr(t-1)' },
  { k: 'skew', g: 'option', f: 'IV(put, K nearest 0.95*S) - IV(call, K nearest 1.05*S), near expiry, legs >= 25 contracts, |K/S - target|<=2.5%, vol points' },
  { k: 'dte', g: 'option', f: 'calendar days from 15:30 t to 15:30 of the near expiry' },
];
const TARGETS = [
  { k: 'E1', f: '|r(t+1) - mkt(t+1)| >= 5%, mkt = median r(t+1) over all F&O stocks that day; r(t+1) = close(t+1)*F/close(t) - 1   [PRIMARY]' },
  { k: 'E2', f: '|r(t+1)| >= 5%' },
  { k: 'E3', f: '|r(t+1)| >= 3*sigma20(t)' },
  { k: 'E4', f: 'max(high(t+1)/open(t+1)-1, 1-low(t+1)/open(t+1)) >= 4%' },
  { k: 'E5', f: 'any of t+1..t+5 has an E1 move (undefined whenever any of the 5 days is missing, outcome-blind)' },
  { k: 'E1up', f: 'r(t+1) - mkt(t+1) >= +5%' },
  { k: 'E1dn', f: 'r(t+1) - mkt(t+1) <= -5%' },
];

const DEVIATIONS = [
  'RETURNS (forced by the data): docs/191 §2 says r = close / NSE prevClose - 1 because "NSE adjusts prevClose for splits and bonuses". MEASURED: NSE\'s prevClose is the RAW previous close in BOTH eras (legacy INFY 2015-06-15 1:1 bonus shows -49.9%; UDiFF RELIANCE 2024-10-28 1:1 bonus likewise; SBIN, ICICIBANK, PNB, BANKBARODA likewise). Used instead: r(t) = close(t) * F / close(t-1) - 1 with F the corporate-action factor detected from the futures OI (exact while NSE adjusted the OI change) or a bonus/split ratio, each confirmed by option-strike OI continuity, or (demerger/rights/extraordinary dividend) an arbitrary factor read off strikes whose prior OI equals a unique OI of the previous day (tried whenever |raw r| >= 2%); F = 1 otherwise. A day whose futures contracts were all cancelled and re-issued (q1 = 0), or that shows the demerger early-expiry signature (|raw r| >= 15%, IV collapse the day before, every option row with OI today new), has no factor: its return is undefined, rows needing it are dropped and counted, and the stock history restarts.',
  'TARGET ARTEFACTS (reviewer finding 12, stricter than docs/191; (a) and (c) TIGHTENED vs the reviewers\' literal wording because the literal rules, measured on 2014-2020, dropped real moves outcome-dependently): (a) IV-COLLAPSE: the previous day\'s near ATM STRADDLE (legs >= 25 contracts, >= 2 days left) was worth no more than at a 5% vol (no time value) and the price fell >= 3% with no recovered factor -> corporate action whether or not the contracts are new (demerger / early expiry): return undefined, dropped, history restarts. [literal "either leg IV unsolvable + |r| >= 3%" also fired before ordinary dividends and in negative-carry names and dropped ONGC 2018-10-05 -14.7% and COLPAL 2019-09-23 +8.9%]; (c) CASH DISTRIBUTION: no recovered factor, the same near future live on both days and not expiring that day, it traded >= 4% below spot the evening before, today spot fell (r < 0) and fell >= 4pp more than the future, that gap equals yesterday\'s discount +-1.5pp, today\'s |basis| <= 1.5%, and the discount was already there and stable two evenings before (+-1pp, same contract) -> unadjusted dividend: return undefined, dropped (history kept, the day not pushed into it) [literal "|spot r - future r| >= 4pp" dropped 207 train days, mostly circuit-locked crisis moves: JETAIRWAYS, DHFL, PCJEWELLER, YESBANK, March 2020]; (b) the strike fingerprint is tried whenever |raw r| >= 2%; (d) every kept |r| >= 10% is listed in the result JSON (bigMovesKeptAsReal). Counts of every corporate-action kind are printed by YEAR so both eras are visibly treated alike.',
  'Share-count scaling Cq is multiplied by F only when F is a split/bonus/consolidation ratio (within 0.3% of a ratio (a+b)/b, a,b <= 10, or 2,2.5,4,5,10,20,25,50,100 and their inverses); dividend, rights and demerger factors rescale prices (Cp) but not quantities.',
  'Ex-date feature handling: share quantities (volume, delivery qty, option and future shares) are re-scaled by Cq; price history (52-week, NR7) back-adjusted by Cp; futures OI change on an ex-date is measured against F x prior OI (null right after a futures expiry); option OI change % is null on an ex-date; straddles whose exit day is an ex-date are dropped and counted.',
  'CALENDAR: weekday Muhurat sessions (2015-11-11, 2017-10-19, 2018-11-07, 2021-11-04, 2022-10-24, 2024-11-01, 2025-10-21) are removed from the calendar; 2021-03-30 is in neither archive. Any row whose t -> t+1 spans a removed, missing or unseen session (e.g. a Saturday budget session, detected when > 50% of prevCloses disagree with our last close) is DROPPED and counted (its target would be a two-session return); E5 likewise if its window spans one. Feature returns that span such a session are kept (two-session r(t)).',
  'LIQUIDITY: an option leg is priced only if it traded >= 25 contracts that day (ATM IV, next-expiry IV, skew legs, straddle entry and exit); docs/191 says "traded legs only (volume > 0)". Drops are counted; straddle results are also reported by entry-leg liquidity bucket (min leg volume 25-99 / 100-499 / 500+).',
  'VOLUMES IN SHARES: futures and option contract volumes are converted to shares (contracts x lot) so that lot revisions (2015, 2024-11) are not volume shocks; lot = the bhav-stocks lot column (UDiFF) or the GCD of that expiry\'s option OI and OI-change values (legacy, OI is in shares, as bt-btst-12y.js); the futures use the lot of the near-future expiry (lot of the nearest option expiry, else the last known lot), so a roll month with a lot change is approximate.',
  'futVolRatio is ROLL-NEUTRAL: futures volume summed over expiries spikes in the roll week (reviewer: 69% of the old top decile in the 4 sessions to expiry; train 2014-2020 re-measured here: 74% of the old top decile vs 24% of all rows within 0-4 sessions, new definition 21%; printed every run). Baseline = median over the stock\'s own days in t-60..t-1 in the same sessions-to-near-expiry bucket (0-4 | 5+ sessions, from futNearExp and the trading calendar), >= 10 such days. The roll-week share of the top decile, old vs new definition, is printed.',
  'ATM strike bounded to |K/S - 1| <= 5% (docs/191 does not bound "ATM"); skew legs within +-2.5% of the 0.95/1.05 target.',
  'Train embargo: a train row is used for a target only if its target day(s) are before the split (E1-E4: t+1, E5: t+5).',
  'BOOTSTRAP (stricter): docs/191 says "day-block bootstrap (500 resamples of whole days)". Days are not independent (moves cluster, E5 windows overlap), so a CIRCULAR MOVING-BLOCK bootstrap over the test trading days is used with blocks of 5 AND 20 days (500 resamples each, seeded); every CI-based gate must hold under BOTH. E5 is covered by blocks >= 5.',
  'Bonferroni: |z| >= z* with z* = Phi^-1(1 - alpha/(2m)), z = log-lift / the LARGER of the two block-bootstrap SEs (+0.5/+1 continuity), because 500 resamples cannot resolve p ~ 1e-5 by percentiles; z is printed instead of saturated p-values. A tail also needs >= 30 test events to be gate-eligible.',
  'A stock absent from the equity file for more than 3 trading days starts a fresh history (baselines need >=15 of 20 days, sigma120 >=90, 52-week >=200).',
  'Binary features (NR7, the four build-up classes, calendar flags) have one tail (flag = 1) instead of top/bottom deciles; for features with mass points the ACTUAL tail share is printed (a "decile" may hold more or less than 10%).',
  '"Next day" is the next day of the union calendar of equity and option files; if the equity file for that day is missing the row is dropped and counted.',
  'sigma5/sigma20/sigma120 windows end at t inclusive (known at the close of t); ratio baselines use t-20..t-1. E3 uses that sigma20(t).',
  'Feature details docs/191 leaves open: IV change = difference in vol points; option volume, OI change and PCR are totals over every row in the file (both expiries, strikes +-10%); implied daily move = atmIV/sqrt(252) is reported as a single feature but NOT in the model (exactly collinear with atmIV).',
  'Delivery features are excluded from the E1 model (after-close); a secondary E4 model includes them (no gate).',
  'L2 strength fixed at lambda = 1e-3 on the mean log-loss (docs/191 gives no lambda); intercept unpenalized; each feature enters as its train-ECDF mid-rank plus a missing flag (missing rank = 0.5). With a ~3% event rate this penalty is comparable to the data curvature, so coefficients are shrunk toward 0 and the calibration under-predicts the top deciles partly BECAUSE of the shrinkage (it is not tuned after the fact).',
  'AUC GATE ON WITHIN-DAY AUC (stricter): a pooled AUC rewards a score that only knows WHICH DAYS are volatile (a per-day-constant score reached pooled AUC 0.661). The gate uses the within-day AUC (positive/negative pairs from the same day only); the full-vs-IV-only comparison is on within-day AUC too; the pooled AUC is printed as secondary.',
  'precision@5 is reported two ways and the gate needs BOTH: (A) the top 5 among rows whose t+1 target exists (docs/191 as computed so far); (B) the top 5 among ALL stocks of day t (what an operator would flag); a flagged row without a t+1 target is counted separately (and in a conservative variant counted as a miss).',
  'PAYS (stricter): the docs/191 straddle buys at close t, but the signal needs the evening bhavcopy, so that entry is NOT tradable (an upper bound). PRIMARY = the TRADABLE version: the same contracts bought at the t+1 OPEN print (both legs open > 0 and traded on t+1) and sold at the t+1 close. The PAYS gate needs ALL of: tradable version; close-t version as written (complete cases); close-t LOWER BOUND (exit legs that are missing, thin (< 25 contracts) or out of the +-10% file band valued at intrinsic). Missing close-t exits are outcome-dependent, so a range is reported: lower bound = intrinsic, upper bound = repriced by Black-Scholes at the entry leg\'s IV. Shorts and the seller mirror use the UPPER bound (worst case for the seller). Seller mirror = short straddle on UNFLAGGED minus short on FLAGGED (docs/191 wording).',
  'IV QUALIFIERS: next to every single-feature verdict the IV-adjusted lift (events in the tail / events expected from each row\'s own atmIV-decile rate on the same sample; atmIV deciles cut on train, missing IV its own bucket) and the E3 (3-sigma) lift of the same tail are printed. docs/191 verdicts stay as written.',
  'S4 JOIN (builder contract): bhavcopy symbol mapped to NSE\'s current symbol with toNseSym (bt-board-meetings-history.js); strict = resultsAnnouncedAt <= 15:30 IST on t; meetings with cancelledAt <= 15:30 on t are excluded; stock-months the feed does not cover (board-meetings-coverage.json) are MISSING for every calendar feature (dropped from both groups). PRIMARY event day: t+1 = meetingDate (calStrict, the only gated one); pre-declared sensitivity: t+1 = first session after meetingDate (calStrictNext); loose = any announcement time (calLoose). Neither sensitivity is gate-eligible.',
];

/* ── file loading ── */
const unreadable = [];
function readGz(f) {
  try { return zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n'); }
  catch (e) { unreadable.push(path.basename(f)); return null; }    // e.g. a file the running download is still writing
}
function loadEq(stamp) {
  const f = path.join(EQ_DIR, `eq-${stamp}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = readGz(f); if (!lines) return null;
  const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
  const m = new Map();
  for (let i = 1; i < lines.length; i++) {
    const L = lines[i].trim(); if (!L) continue;
    const c = L.split(',');
    m.set(c[ix.sym], { o: num(c[ix.open]), h: num(c[ix.high]), l: num(c[ix.low]), c: num(c[ix.close]), pc: num(c[ix.prevClose]),
      vol: num(c[ix.vol]), trades: num(c[ix.trades]), dq: num(c[ix.delivQty]), dp: num(c[ix.delivPct]),
      foi: num(c[ix.futOi]), fchg: num(c[ix.futChgOi]), fvol: num(c[ix.futVol]), fnc: num(c[ix.futNearClose]), fne: (c[ix.futNearExp] || '').trim() || null });
  }
  return m;
}
function loadStk(stamp) {
  const f = path.join(ST_DIR, `stk-${stamp}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = readGz(f); if (!lines) return null;
  const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, i) => [k, i]));
  const by = new Map();
  for (let i = 1; i < lines.length; i++) {
    const L = lines[i].trim(); if (!L) continue;
    const c = L.split(',');
    const t = c[ix.type]; if (t !== 'CE' && t !== 'PE') continue;
    const sym = c[ix.sym];
    let a = by.get(sym); if (!a) { a = []; by.set(sym, a); }
    // [expiry, strike, isPE, close, vol, oi, chgOi, open, lot]
    a.push([c[ix.expiry], num(c[ix.strike]), t === 'PE', num(c[ix.close]), num(c[ix.vol]), num(c[ix.oi]), num(c[ix.chgOi]), num(c[ix.open]), ix.lot !== undefined ? num(c[ix.lot]) : null]);
  }
  return by;
}

/* ── per stock-day option aggregate (spot = CM close of the same day) ── */
function atmOf(rows, exp, S, minVol) {
  const m = new Map();
  for (const r of rows) {
    if (r[0] !== exp || !(r[4] >= minVol) || !(r[3] > 0) || r[1] === null) continue;
    const o = m.get(r[1]) || {}; if (r[2]) { o.pe = r[3]; o.vpe = r[4]; } else { o.ce = r[3]; o.vce = r[4]; } m.set(r[1], o);
  }
  let best = null;
  for (const [k, o] of m) {
    if (!(o.ce > 0 && o.pe > 0) || Math.abs(k / S - 1) > ATM_MAX) continue;
    const d = Math.abs(k - S);
    if (!best || d < best.d || (d === best.d && k < best.k)) best = { k, ce: o.ce, pe: o.pe, vce: o.vce, vpe: o.vpe, d };
  }
  return best;
}
function legNear(rows, exp, isPE, target, S) {
  let best = null;
  for (const r of rows) {
    if (r[0] !== exp || r[2] !== isPE || !(r[4] >= LIQ) || !(r[3] > 0) || r[1] === null) continue;
    const d = Math.abs(r[1] / S - target); if (d > SKEW_TOL) continue;
    if (!best || d < best.d || (d === best.d && r[1] < best.k)) best = { k: r[1], p: r[3], d };
  }
  return best;
}
/* lot per expiry: the file's own (UDiFF) or the GCD of the expiry's OI and OI-change values (OI is in shares) */
function lotsOf(rows, cnt) {
  const m = new Map();
  for (const r of rows) {
    let o = m.get(r[0]); if (!o) { o = { stated: 0, g: 0 }; m.set(r[0], o); }
    if (r[8] > 0 && !o.stated) o.stated = r[8];
    for (const v of [r[5], r[6]]) if (v !== null && v !== 0 && Number.isInteger(v)) o.g = gcd(o.g, v);
  }
  const out = new Map();
  for (const [k, o] of m) {
    if (o.stated && o.g) { if (o.g === o.stated) cnt.lotStatedAgree++; else cnt.lotStatedDisagree++; }
    out.set(k, o.stated || o.g || null);
  }
  return out;
}
function optSummary(rows, S, day, Cq, cnt) {
  const lots = lotsOf(rows, cnt);
  let optVol = 0, callVol = 0, putVol = 0, otmC = 0, otmP = 0, sOi = 0, sChg = 0, ceOi = 0, peOi = 0, lotMissing = false;
  const expSet = new Set();
  for (const r of rows) {
    const k = r[1], c = r[4] || 0, oi = r[5] || 0;
    if (r[0] > day) expSet.add(r[0]);
    const lot = lots.get(r[0]);
    if (c > 0 && !lot) lotMissing = true;
    const v = c * (lot || 0);
    optVol += v;
    if (r[2]) { putVol += v; if (k !== null && k < S * 0.97) otmP += v; peOi += oi; }
    else { callVol += v; if (k !== null && k > S * 1.03) otmC += v; ceOi += oi; }
    if (r[5] !== null) { sOi += r[5]; sChg += r[6] || 0; }
  }
  if (lotMissing) cnt.lotUnknownStockDays++;
  const exps = [...expSet].sort();
  const near = exps[0] || null, next = exps[1] || null;
  const q = (x) => (lotMissing ? null : x / Cq);
  const o = { optVol: q(optVol), callVol: lotMissing ? null : callVol, putVol: lotMissing ? null : putVol, otmC: q(otmC), otmP: q(otmP),
    oiChgPct: sOi - sChg > 0 ? 100 * sChg / (sOi - sChg) : null, pcr: ceOi > 0 ? peOi / ceOi : null,
    atmIV: null, nextIV: null, skew: null, dte: null, strad: null, stradThin: false, lots, near };
  if (near) {
    const T = T_OF(near, day);
    if (T > 0) {
      o.dte = T * 365;
      const a = atmOf(rows, near, S, LIQ);
      if (a) {
        const ic = iv('CE', S, a.k, a.ce, T), ip = iv('PE', S, a.k, a.pe, T);
        o.strad = { exp: near, k: a.k, ce: a.ce, pe: a.pe, liq: Math.min(a.vce, a.vpe), ivc: ic, ivp: ip, S0: S };
        if (ic !== null && ip !== null) o.atmIV = (ic + ip) / 2 * 100;
        /* the STRADDLE as a whole has no time value: worth no more than at a 5% vol (early-expired / about-to-be-replaced contracts) */
        o.stradCollapsed = a.ce + a.pe <= bs('CE', S, a.k, 0.05, T) + bs('PE', S, a.k, 0.05, T);
      } else if (atmOf(rows, near, S, 1)) o.stradThin = true;      // an ATM pair traded, but a leg < 25 contracts
      const lp = legNear(rows, near, true, 0.95, S), lc = legNear(rows, near, false, 1.05, S);
      if (lp && lc) { const sp = iv('PE', S, lp.k, lp.p, T), sc = iv('CE', S, lc.k, lc.p, T); if (sp !== null && sc !== null) o.skew = (sp - sc) * 100; }
    }
  }
  if (next) {
    const T2 = T_OF(next, day), a2 = T2 > 0 ? atmOf(rows, next, S, LIQ) : null;
    if (a2) { const ic = iv('CE', S, a2.k, a2.ce, T2), ip = iv('PE', S, a2.k, a2.pe, T2); if (ic !== null && ip !== null) o.nextIV = (ic + ip) / 2 * 100; }
  }
  return o;
}

/* ── history windows ── */
function winVals(hist, key, lo, hi, bkey, bval) {
  const out = [];
  for (let j = hist.length - 1; j >= 0; j--) {
    const h = hist[j]; if (h.d < lo) break; if (h.d > hi) continue;
    if (bkey && h[bkey] !== bval) continue;
    const v = h[key]; if (fin(v)) out.push(v);
  }
  return out;
}
function atDay(hist, d, key) { for (let j = hist.length - 1; j >= 0; j--) { const h = hist[j]; if (h.d === d) return fin(h[key]) ? h[key] : null; if (h.d < d) return null; } return null; }
const ratioToMedian = (x, base, minN = MIN_BASE) => { if (!fin(x) || base.length < minN) return null; const m = median(base); return m > 0 ? x / m : null; };

/* ── corporate actions ──────────────────────────────────────────────────────────────────────
 * MEASURED 2026-10-08 on the downloaded files: NSE's CM bhavcopy PREVCLOSE is the RAW previous
 * close in both eras, not adjusted (INFY 2015-06-15 1:1 bonus: close 990.45, prevClose 1975.05,
 * i.e. a fake -49.9% "move"; RELIANCE 2024-10-28 UDiFF likewise). Two facts in the data identify
 * a corporate action and its factor F:
 *   (a) futures OI: q1 = (futOi(t) - futChgOi(t)) / futOi(t-1) is exactly 1 on every ordinary day
 *       and exactly F on an ex-date while NSE reported the OI change against the ADJUSTED prior OI
 *       (seen to ~2016: SBIN 10, INFY 2, MOTHERSUMI 1.5, rights KTKBANK 1.2292). From ~Dec 2016 the
 *       change is reported raw, so q1 = 1 on ex-dates too (ONGC, JSWSTEEL, PETRONET, M&M).
 *       q1 = 0 means every contract was cancelled and re-issued (demerger type): no factor exists.
 *   (b) option strike continuity: on an ex-date the contract at new strike K has prior OI
 *       (oi - chgOi) equal to yesterday's OI at strike K*F (raw era) or F times it (adjusted era),
 *       or, from ~2018-11 when the ex-date OI is reported as all new, an untraded contract at K
 *       carries yesterday's close of K*F exactly. A real crash cannot produce that across strikes.
 * A candidate F (q1, close(t-1)/prevClose(t), or a "nice" bonus/split ratio near the price ratio)
 * is accepted only when (b) confirms it; without option rows on both days, a q1 candidate is
 * accepted if it at least halves the apparent move. Day-t return = close(t)*F/close(t-1) - 1.  */
const NICE = (() => { const s = new Set([2, 2.5, 4, 5, 10, 20, 25, 50, 100, 0.5, 0.2, 0.1]); for (let a = 1; a <= 10; a++) for (let b = 1; b <= 10; b++) s.add(+((a + b) / b).toFixed(6)); return [...s].sort((x, y) => x - y); })();
/* share-count ratios (finding 20): splits, bonuses and their inverses (consolidations) */
const SPLIT_RATIOS = [...new Set([...NICE, ...NICE.map((v) => +(1 / v).toFixed(6))])];
const splitLike = (F) => SPLIT_RATIOS.some((v) => Math.abs(F / v - 1) <= 0.003);
/* Yesterday's contracts per expiry|type: strikes sorted, and how often each OI / close value occurs
   (a value seen at two strikes cannot tell which contract continued, so it is never used).
   Evidence a contract at today's strike K is yesterday's contract at K*F:
     OI    — prior OI (oi - chgOi) equals yesterday's OI there, raw or times F (eras to ~2018);
     close — an UNTRADED contract today carries yesterday's close of K*F to the paisa (from ~2018-11
             NSE reports an ex-date's option OI as all new, prior = 0, so only this remains;
             measured HDFCBANK 2019-09-19: 1010/1020/1030/1040/1060 CE = yesterday's 2020..2120 CE). */
function prevIndex(rows) {
  const m = new Map();
  for (const r of rows) {
    if (r[1] === null) continue;
    const key = r[0] + '|' + (r[2] ? 1 : 0);
    let a = m.get(key); if (!a) { a = { s: [], oiN: new Map(), clN: new Map(), byOi: new Map(), byCl: new Map() }; m.set(key, a); }
    a.s.push([r[1], r[5] > 0 ? r[5] : 0, r[3] > 0 ? r[3] : 0]);
    if (r[5] > 0) { a.oiN.set(r[5], (a.oiN.get(r[5]) || 0) + 1); a.byOi.set(r[5], r[1]); }
    if (r[3] > 0) { a.clN.set(r[3], (a.clN.get(r[3]) || 0) + 1); a.byCl.set(r[3], r[1]); }
  }
  for (const a of m.values()) a.s.sort((x, y) => x[0] - y[0]);
  return m;
}
function contScore(rowsT, pidx, F) {
  let n = 0, m = 0;
  for (const r of rowsT) {
    if (r[1] === null) continue;
    const a = pidx.get(r[0] + '|' + (r[2] ? 1 : 0)); if (!a || !a.s.length) continue;
    const K = r[1] * F, s = a.s;
    let lo = 0, hi = s.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (s[mid][0] < K) lo = mid + 1; else hi = mid; }
    let b = s[lo]; if (lo > 0 && Math.abs(s[lo - 1][0] - K) < Math.abs(b[0] - K)) b = s[lo - 1];
    if (Math.abs(b[0] / K - 1) > 0.004) continue;          // NSE rounds adjusted strikes
    const prior = r[5] !== null ? r[5] - (r[6] || 0) : 0;
    if (prior > 0 && b[1] > 0 && a.oiN.get(b[1]) === 1) {
      n++; const o = b[1];
      if (Math.abs(prior - o) <= Math.max(1, 0.01 * o) || Math.abs(prior - F * o) <= Math.max(1, 0.01 * F * o)) m++;
    } else if (!(r[4] > 0) && r[3] > 0 && b[2] > 0 && a.clN.get(b[2]) === 1) {
      n++; if (r[3] === b[2]) m++;
    }
  }
  return { n, m };
}
function fingerprintF(rowsT, pidx) {
  const ratios = [];
  for (const r of rowsT) {
    if (r[1] === null || !(r[1] > 0)) continue;
    const a = pidx.get(r[0] + '|' + (r[2] ? 1 : 0)); if (!a) continue;
    const prior = r[5] !== null ? r[5] - (r[6] || 0) : 0;
    if (prior > 0 && a.oiN.get(prior) === 1) ratios.push(a.byOi.get(prior) / r[1]);
    else if (!(r[4] > 0) && r[3] > 0 && a.clN.get(r[3]) === 1) ratios.push(a.byCl.get(r[3]) / r[1]);
  }
  if (ratios.length < 3) return null;
  const med = median(ratios), agree = ratios.filter((x) => Math.abs(x / med - 1) <= 0.005);
  if (agree.length < 3 || agree.length / ratios.length < 0.6) return null;
  return { F: mean(agree), n: ratios.length, share: agree.length / ratios.length };
}
/* returns { F, kind } — kind: 'none' | 'futOI' | 'prevClose' | 'ratio' | 'fingerprint' | 'cancelled' | 'earlyExpiry' | 'ivCollapse' */
function detectCA(e, s, prevDay, rowsT, rowsPrev) {
  const rr = e.c / s.lastClose - 1, g = s.lastClose / e.c;
  const postExp = s.lastFne === prevDay;
  const q1 = s.lastFoi > 0 && fin(e.foi) && fin(e.fchg) ? (e.foi - e.fchg) / s.lastFoi : null;
  if (q1 !== null && !postExp && q1 <= 0.05) return { F: 1, kind: 'cancelled', q1 };
  const cands = [];
  if (q1 !== null && !postExp && Math.abs(q1 - 1) > 0.005) cands.push({ F: q1, src: 'futOI' });
  const fpc = s.lastClose / e.pc; if (Math.abs(fpc - 1) > 5e-4) cands.push({ F: fpc, src: 'prevClose' });
  if (Math.abs(rr) >= 0.07) for (const v of NICE) if (Math.abs(g / v - 1) <= 0.15) cands.push({ F: v, src: 'ratio' });
  const usable = cands.filter((c) => Math.abs(c.F - 1) >= 0.02);
  const haveOpt = rowsT && rowsT.length && rowsPrev && rowsPrev.length;
  let pidx = null;
  if (usable.length && haveOpt) {
    pidx = prevIndex(rowsPrev); const base = contScore(rowsT, pidx, 1);
    const baseShare = base.n >= 3 ? base.m / base.n : 0;
    let best = null;
    for (const c of usable) {
      const sc = contScore(rowsT, pidx, c.F);
      if (sc.n < 3) continue;
      const share = sc.m / sc.n;
      if (sc.m >= 3 && share >= 0.6 && share > baseShare && (!best || share > best.share || (share === best.share && c.src === 'futOI'))) best = { ...c, share, n: sc.n };
    }
    if (best) return { F: best.F, kind: best.src, q1, share: best.share, n: best.n };
  }
  /* arbitrary factor (demerger / rights / extraordinary-dividend adjustments are not "nice" ratios): read F
     off the strikes whose prior OI, or untraded close, equals a UNIQUE value of yesterday's same expiry and type.
     Tried whenever |raw r| >= 2% (finding 12b), with or without other candidates. */
  if (haveOpt && Math.abs(rr) >= FP_MIN) {
    if (!pidx) pidx = prevIndex(rowsPrev);
    const fp = fingerprintF(rowsT, pidx);
    if (fp && Math.abs(fp.F - 1) >= 0.02 && Math.abs(fp.F * (1 + rr) - 1) < Math.abs(rr)) return { F: fp.F, kind: 'fingerprint', q1, share: fp.share, n: fp.n };
  }
  if (usable.length && !haveOpt) {
    const fq = usable.find((c) => c.src === 'futOI');
    if (fq && Math.abs(fq.F * (1 + rr) - 1) <= 0.5 * Math.abs(rr)) return { F: fq.F, kind: 'futOI', q1, noOptions: true };
  }
  return pricedOrNone(rr, s, q1, usable.length, rowsT);
}
/* Early expiry around a demerger: NSE expires the old option contracts on the day BEFORE the
   ex-date and lists new ones on it (TATACHEM 2020-03-03 720 CE 2.5 / 720 PE 0.65 with spot 724 and
   23 days left; CENTURYTEX 2019-10-10; ARVIND 2018-11-27). Yesterday's near ATM straddle with no time
   value although >= 2 days remained (IV unsolvable or < 5%) is also the signature of an unadjusted
   special dividend or a demerger whose contracts were not re-issued. With |raw r| >= 3% and no
   recovered factor such a day has no defined return (finding 12a); with |raw r| >= 15% and every
   option row new it keeps its historical label 'earlyExpiry'. */
function allNewContracts(rowsT) {
  if (!rowsT) return false;
  let nOi = 0, nNew = 0;
  for (const r of rowsT) { if (!(r[5] > 0)) continue; nOi++; if (r[5] - (r[6] || 0) === 0) nNew++; }
  return nOi >= 3 && nNew === nOi;
}
function pricedOrNone(rr, s, q1, nRejected, rowsT) {
  if (s.lastIvCollapsed && Math.abs(rr) >= 0.15 && allNewContracts(rowsT)) return { F: 1, kind: 'earlyExpiry', q1 };
  /* finding 12a, tightened (measured 2026-10-08 on 2014-2020): "either leg's IV unsolvable" also fires before every
     ordinary dividend and in negative-carry names, and dropping any |r| >= 3% after it removed REAL moves (ONGC
     2018-10-05 -14.7%, COLPAL 2019-09-23 +8.9%, up-days). The signature kept: yesterday's STRADDLE as a whole had no
     time value with >= 2 days left, and the price FELL >= 3% (a distribution cannot raise it). */
  if (s.lastStradCollapsed && rr <= -IVC_MIN) return { F: 1, kind: 'ivCollapse', q1 };
  return { F: 1, kind: 'none', q1, rejected: nRejected };
}
/* finding 12c, tightened (measured: the literal |spot r - future r| >= 4pp dropped 207 train days, mostly REAL crisis
   moves with a circuit-locked spot: JETAIRWAYS, DHFL, PCJEWELLER, YESBANK, IBULHSGFIN, March 2020). An unadjusted
   cash distribution has a specific shape: the evening before, the same near future already traded >= 4% BELOW spot
   (it is quoted ex-distribution), today spot falls >= 4pp more than the future, that gap equals yesterday's discount
   (+-1.5pp), today's basis is back to normal carry (|basis| <= 1.5%), the spot FELL, and the discount was already there
   and STABLE two evenings before (same contract, within 1pp): a dividend discount sits still from announcement to ex-date,
   a crisis discount (F&O ban, circuit-locked spot) jumps around. */
function cashDistOf(e, s, day, i) {
  if (!(e.fnc > 0 && s.lastFnc > 0 && s.lastClose > 0 && e.fne && e.fne === s.lastFne && e.fne > day)) return null;
  const rawS = e.c / s.lastClose - 1, rawF = e.fnc / s.lastFnc - 1, b0 = s.lastFnc / s.lastClose - 1, b1 = e.fnc / e.c - 1, gap = rawS - rawF;
  const bm2 = s.bPrev2;      // basis two evenings before (same contract, day i-2)
  if (rawS < 0 && b0 <= -CASH_PP && gap <= -CASH_PP && Math.abs(gap - b0) <= 0.015 && Math.abs(b1) <= 0.015
    && bm2 && bm2.d === i - 2 && bm2.fne === e.fne && Math.abs(b0 - bm2.b) <= 0.01) return { rawF, b0, b1 };
  return null;
}
/* raw basis of the near future, the last two evenings (for cashDistOf) */
function pushBasis(s, e, i) { s.bPrev2 = s.bPrev; s.bPrev = e.fnc > 0 && e.c > 0 && e.fne ? { d: i, fne: e.fne, b: e.fnc / e.c - 1 } : null; }
const DROP_KINDS = new Set(['cancelled', 'earlyExpiry', 'ivCollapse', 'cashDist']);
const RESTART_KINDS = new Set(['cancelled', 'earlyExpiry', 'ivCollapse']);
const CA_KINDS = ['futOI', 'prevClose', 'ratio', 'fingerprint', 'cancelled', 'earlyExpiry', 'ivCollapse', 'cashDist'];

/* ── S4 calendar (contract: bt-board-meetings-history.js header) ── */
function loadCalendar() {
  if (!fs.existsSync(CAL_FILE)) return null;
  let BMH = null;
  try { BMH = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-board-meetings-history.js'); } catch (e) { BMH = null; }
  let toNse = null, mapSrc = '';
  const changes = BMH && BMH.loadSymbolChanges ? BMH.loadSymbolChanges() : null;
  if (BMH && changes) { toNse = BMH.makeMapper(changes); mapSrc = 'toNseSym(bt-board-meetings-history.js) on bt-data/nse-symbolchange.csv'; }
  else if (fs.existsSync(SYMMAP_FILE)) {
    const mp = JSON.parse(fs.readFileSync(SYMMAP_FILE, 'utf8')).map || {};
    toNse = (s, d) => { const segs = mp[s]; if (!segs) return s; for (const g of segs) if (g.until === null || g.until > d) return g.nseSym; return s; };
    mapSrc = 'bt-data/board-meetings-symbol-map.json';
  } else { toNse = (s) => s; mapSrc = 'NONE (symbols unmapped)'; }
  const arr = JSON.parse(fs.readFileSync(CAL_FILE, 'utf8'));
  const by = new Map();
  for (const m of arr) {
    if (!m || !m.sym || !m.meetingDate || !m.isResults) continue;
    let a = by.get(m.sym); if (!a) { a = []; by.set(m.sym, a); }
    a.push({ md: m.meetingDate, ra: m.resultsAnnouncedAt ? Date.parse(m.resultsAnnouncedAt) : null, ca: m.cancelledAt ? Date.parse(m.cancelledAt) : null });
  }
  for (const a of by.values()) a.sort((x, y) => (x.md < y.md ? -1 : x.md > y.md ? 1 : 0));
  const unc = new Map();
  let covSrc = 'absent (no rows dropped)';
  if (fs.existsSync(COV_FILE)) {
    const cv = JSON.parse(fs.readFileSync(COV_FILE, 'utf8'));
    for (const [s, u] of Object.entries(cv.uncovered || {})) unc.set(s, new Set(u.months || []));
    covSrc = 'bt-data/board-meetings-coverage.json';
  }
  return { by, toNse, unc, mapSrc, covSrc };
}

/* ═════════════════════════════ main ═════════════════════════════ */
function main() {
  const t0 = Date.now();
  const listDays = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []).map((f) => re.exec(f)).filter(Boolean).map((m) => `${m[1]}-${m[2]}-${m[3]}`);
  const eqDays = listDays(EQ_DIR, /^eq-(\d{4})(\d{2})(\d{2})\.csv\.gz$/);
  const stDays = listDays(ST_DIR, /^stk-(\d{4})(\d{2})(\d{2})\.csv\.gz$/);
  const MUH = new Set(MUHURAT);
  const allDays = [...new Set([...eqDays, ...stDays])].sort();
  const muhuratRemoved = allDays.filter((d) => MUH.has(d) && d >= START && d <= MAX_DAY);
  const calAll = allDays.filter((d) => !MUH.has(d));             // the trading calendar (known in advance), for sessions-to-expiry
  const days = calAll.filter((d) => d >= START && d <= MAX_DAY);
  const D = days.length;
  const eqSet = new Set(eqDays);
  console.log(`bt-cheap-signal — docs/195 route A.  calendar ${days[0]} .. ${days[D - 1]} (${D} days), equity files in range ${days.filter((d) => eqSet.has(d)).length}, split ${SPLIT}, MAX_DAY ${MAX_DAY}; Muhurat sessions removed ${muhuratRemoved.length}`);
  /* gapBefore[i] = 1: a removed, missing or unseen session lies between days[i-1] and days[i] */
  const gapBefore = new Uint8Array(D);
  const gapKnown = [...MUHURAT, ...MISSING_SESSIONS];
  for (let i = 1; i < D; i++) for (const m of gapKnown) if (m > days[i - 1] && m < days[i]) gapBefore[i] = 1;
  const calLast = calAll[calAll.length - 1];
  const sessionsTo = (exp, day) => { if (!exp || exp < day) return null; let n = upperBound(calAll, exp) - upperBound(calAll, day); if (exp > calLast) n += weekdaysAfter(calLast, exp); return n; };

  /* optional S4 calendar */
  let cal = null;
  try { cal = loadCalendar(); } catch (e) { console.log('board-meetings.json unreadable: ' + e.message); cal = null; }
  if (cal) {
    FEATS.push({ k: 'calStrict', g: 'calendar', bin: true, cal: true, f: 'PRIMARY S4: results board meeting with meetingDate = t+1, resultsAnnouncedAt <= 15:30 IST on t, not cancelled by 15:30 on t; symbol via toNseSym; uncovered stock-months missing' });
    FEATS.push({ k: 'calStrictNext', g: 'calendar', bin: true, cal: true, sens: true, f: 'S4 pre-declared sensitivity: t <= meetingDate < t+1 (t+1 = first session after meetingDate), same announcement/cancel rules (not gate-eligible)' });
    FEATS.push({ k: 'calLoose', g: 'calendar', bin: true, cal: true, loose: true, f: 'S4 loose: meetingDate = t+1, any announcement time, not cancelled by 15:30 on t (NOT provably known at t, not gate-eligible)' });
  }
  const FK = FEATS.map((f) => f.k), FI = Object.fromEntries(FK.map((k, i) => [k, i]));
  const NF = FEATS.length;

  const hasEq = new Uint8Array(D), mkt = new Float64Array(D).fill(NaN);
  const dayRet = new Array(D);            // Map sym -> [r, exc4]
  const symId = new Map(), syms = [];
  const sid = (s) => { let x = symId.get(s); if (x === undefined) { x = syms.length; symId.set(s, x); syms.push(s); } return x; };

  /* row storage (columnar) */
  const cols = FK.map(() => []);
  const rDay = [], rSym = [], rSig20 = [], rFvb = [], rFvOld = [];
  /* ROUTE A (new): own IV rank and r(t) per row; one candidate trade per row that has a close-t ATM pair (legs >= 25 contracts) */
  const rIvRank = [], rR0 = [];
  const trades = [];                       // { q, i, sym, exp, k, ivc, ivp, S0, up, entrySt, eCE, ePE, x: { h1, h2, h3 } }
  const openBySym = new Map();             // sym -> trades entered and not yet fully exited (for corporate actions during the hold)
  const exitsByDay = new Map();            // day index -> [[trade, hKey], ...]
  const st = new Map();
  let pending = new Map(), pendingDay = -1, prevOpt = null, prevOptDay = -1;
  const cnt = { eqDaysMissing: 0, stkDaysMissing: 0, rowsBad: 0, resets: 0, optStockDays: 0, atmFound: 0, atmIV: 0, atmThinOnly: 0,
    caCandidatesRejected: 0, caNoOptions: 0, unseenSessionDays: 0, cqScaled: 0, cqNotScaled: 0,
    lotStatedAgree: 0, lotStatedDisagree: 0, lotUnknownStockDays: 0, futLotFallback: 0, futLotUnknown: 0, ubNoIv: 0 };
  const caCount = Object.fromEntries(CA_KINDS.map((k) => [k, 0]));
  const caByYear = {};                // year -> kind -> n
  const caLog = [];                  // every detected corporate action, for audit
  const bigKept = [];                // |r| >= 10% days left as real moves, for audit
  const bigByYear = {};

  for (let i = 0; i < D; i++) {
    const day = days[i], stamp = day.replace(/-/g, '');
    const eq = eqSet.has(day) ? loadEq(stamp) : null;
    if (!eq) { cnt.eqDaysMissing++; continue; }
    hasEq[i] = 1;
    const opt = loadStk(stamp);
    if (!opt) cnt.stkDaysMissing++;
    const optPrev = prevOptDay === i - 1 ? prevOpt : null;
    const dr = new Map(), rets = [], caToday = new Set();
    let pcMismatch = 0, pcSeen = 0;
    const pendingPrev = pendingDay === i - 1 ? pending : new Map();
    pending = new Map(); pendingDay = i;
    const yr = yearOf(day);

    for (const [sym, e] of eq) {
      if (!(e.c > 0) || !(e.pc > 0) || !(e.h > 0) || !(e.l > 0)) { cnt.rowsBad++; continue; }
      let s = st.get(sym);
      if (s && i - s.last - 1 > GAP_RESET) { s = null; cnt.resets++; }
      const fresh = () => ({ last: -1, lastClose: null, lastFoi: null, lastFne: null, lastFnc: null, lastIvCollapsed: false, lastStradCollapsed: false, lastLot: null, bPrev: null, bPrev2: null, Cp: 1, Cq: 1, hist: [] });
      if (!s) { s = fresh(); st.set(sym, s); }
      const exc = e.o > 0 ? Math.max(e.h / e.o - 1, 1 - e.l / e.o) : null;
      /* corporate action and the adjusted previous close */
      let Fca = 1, ca = { kind: 'none' }, pcAdj = e.pc;
      if (s.last === i - 1 && s.lastClose > 0) {
        pcSeen++; if (Math.abs(s.lastClose / e.pc - 1) > 5e-4) pcMismatch++;
        ca = detectCA(e, s, days[i - 1], opt ? opt.get(sym) : null, optPrev ? optPrev.get(sym) : null);
        if (ca.rejected) cnt.caCandidatesRejected++;
        const rawS = e.c / s.lastClose - 1;
        if (ca.kind === 'none') { const cd = cashDistOf(e, s, day, i); if (cd) ca = { F: 1, kind: 'cashDist', q1: ca.q1, rawFut: cd.rawF, basisPrev: cd.b0, basisNow: cd.b1 }; }
        if (DROP_KINDS.has(ca.kind)) {
          caCount[ca.kind]++; ((caByYear[yr] = caByYear[yr] || {})[ca.kind] = (caByYear[yr][ca.kind] || 0) + 1);
          caToday.add(sym);
          caLog.push({ day, sym, kind: ca.kind, rawRet: r4(rawS), rawFutRet: r4(ca.rawFut), basisPrev: r4(ca.basisPrev), basisNow: r4(ca.basisNow), q1: r4(ca.q1) });
          dr.set(sym, [null, exc]);
          if (RESTART_KINDS.has(ca.kind)) { s = fresh(); st.set(sym, s); }
          s.last = i; s.lastClose = e.c; s.lastFoi = e.foi; s.lastFne = e.fne; s.lastFnc = e.fnc; s.lastIvCollapsed = false; s.lastStradCollapsed = false; pushBasis(s, e, i);
          continue;                    // no return and no feature row on such a day
        }
        Fca = ca.F; pcAdj = s.lastClose / Fca;
        if (ca.kind !== 'none') {
          caCount[ca.kind]++; ((caByYear[yr] = caByYear[yr] || {})[ca.kind] = (caByYear[yr][ca.kind] || 0) + 1);
          if (ca.noOptions) cnt.caNoOptions++;
          caToday.add(sym); s.Cp *= Fca;
          const sl = splitLike(Fca); if (sl) { s.Cq *= Fca; cnt.cqScaled++; } else cnt.cqNotScaled++;
          caLog.push({ day, sym, kind: ca.kind, F: r4(Fca), splitLike: sl, rawRet: r4(rawS), adjRet: r4(e.c / pcAdj - 1), q1: r4(ca.q1), matchShare: r3(ca.share), matched: ca.n });
        }
      }
      const r0 = e.c / pcAdj - 1;
      if (Math.abs(r0) >= AUDIT_ABS) { bigKept.push({ day, sym, ret: r4(r0), q1: r4(ca.q1), rejectedCandidates: ca.rejected || 0 }); bigByYear[yr] = (bigByYear[yr] || 0) + 1; }
      dr.set(sym, [r0, exc]); rets.push(r0);
      const H = s.hist;
      const os = opt && opt.has(sym) ? optSummary(opt.get(sym), e.c, day, s.Cq, cnt) : null;
      if (os) { cnt.optStockDays++; if (os.strad) cnt.atmFound++; if (os.stradThin) cnt.atmThinOnly++; if (fin(os.atmIV)) cnt.atmIV++; }
      /* futures volume in shares: contracts x lot of the near-future expiry */
      let lotF = null;
      if (os) { lotF = (e.fne && os.lots.get(e.fne)) || (os.near && os.lots.get(os.near)) || null; }
      if (!lotF && s.lastLot) { lotF = s.lastLot; cnt.futLotFallback++; }
      if (lotF) s.lastLot = lotF; else if (fin(e.fvol)) cnt.futLotUnknown++;
      const fvolSh = fin(e.fvol) && lotF ? e.fvol * lotF / s.Cq : null;
      const sess = sessionsTo(e.fne, day), fvb = sess === null ? null : sess <= FV_NEAR ? 0 : 1;
      /* futures OI change: against the ADJUSTED prior OI on an ex-date (unknowable just after a futures expiry) */
      let futOiChgPct = fin(e.foi) && fin(e.fchg) && e.foi - e.fchg > 0 ? 100 * e.fchg / (e.foi - e.fchg) : null;
      if (Fca !== 1) futOiChgPct = s.lastFne !== days[i - 1] && s.lastFoi > 0 && fin(e.foi) ? 100 * (e.foi / (Fca * s.lastFoi) - 1) : null;
      let basis = null;
      if (e.fnc > 0 && e.fne) { const dd = Math.round((Date.parse(e.fne + 'T00:00:00Z') - Date.parse(day + 'T00:00:00Z')) / 86400e3); if (dd >= 1) basis = 100 * (e.fnc / e.c - 1) * 365 / dd; }
      const today = { d: i, r: r0, rng: (e.h - e.l) / pcAdj, arng: (e.h - e.l) * s.Cp, vol: fin(e.vol) ? e.vol / s.Cq : null, trd: e.trades,
        dp: e.dp, dq: fin(e.dq) ? e.dq / s.Cq : null, aH: e.h * s.Cp, aL: e.l * s.Cp, foi: futOiChgPct, fvs: fvolSh, fvb, fvc: e.fvol, basis,
        iv: os ? os.atmIV : null, pcr: os ? os.pcr : null, ovol: os ? os.optVol : null, otmc: os ? os.otmC : null, otmp: os ? os.otmP : null };

      /* baselines over t-20..t-1 (today not yet in hist) */
      const lo20 = i - 20, hi20 = i - 1;
      const F = new Array(NF).fill(null);
      F[FI.absRet1] = Math.abs(r0);
      const rngB = winVals(H, 'rng', lo20, hi20);
      F[FI.rangeRatio] = rngB.length >= MIN_BASE && mean(rngB) > 0 ? today.rng / mean(rngB) : null;
      const prior6 = winVals(H, 'arng', i - 6, i - 1);
      F[FI.nr7] = prior6.length === 6 ? (today.arng <= Math.min(...prior6) ? 1 : 0) : null;
      F[FI.volRatio] = ratioToMedian(today.vol, winVals(H, 'vol', lo20, hi20));
      F[FI.tradesRatio] = ratioToMedian(today.trd, winVals(H, 'trd', lo20, hi20));
      const dpB = winVals(H, 'dp', lo20, hi20);
      F[FI.delivPctDev] = fin(today.dp) && dpB.length >= MIN_BASE ? today.dp - mean(dpB) : null;
      F[FI.delivQtyRatio] = ratioToMedian(today.dq, winVals(H, 'dq', lo20, hi20));
      F[FI.closeLoc] = e.h > e.l ? (e.c - e.l) / (e.h - e.l) : null;
      F[FI.gap] = e.o > 0 ? e.o / pcAdj - 1 : null;
      F[FI.futOiChgPct] = futOiChgPct;
      const foiB = winVals(H, 'foi', lo20, hi20);
      if (fin(futOiChgPct) && foiB.length >= MIN_BASE) { const sdv = sd(foiB); F[FI.futOiChgZ] = sdv > 0 ? (futOiChgPct - mean(foiB)) / sdv : null; }
      F[FI.futVolRatio] = fvb === null ? null : ratioToMedian(fvolSh, winVals(H, 'fvs', i - FV_WIN, hi20, 'fvb', fvb), FV_MIN);
      const fvOld = ratioToMedian(e.fvol, winVals(H, 'fvc', lo20, hi20));      // the old (roll-dominated) definition, diagnostic only
      F[FI.basisAnn] = basis;
      const bPrev = atDay(H, i - 1, 'basis');
      F[FI.basisChg] = fin(basis) && fin(bPrev) ? basis - bPrev : null;
      if (fin(e.fchg)) {
        F[FI.buLong] = r0 > 0 && e.fchg > 0 ? 1 : 0; F[FI.buShort] = r0 < 0 && e.fchg > 0 ? 1 : 0;
        F[FI.buCover] = r0 > 0 && e.fchg < 0 ? 1 : 0; F[FI.buUnwind] = r0 < 0 && e.fchg < 0 ? 1 : 0;
      }
      if (os) {
        F[FI.atmIV] = os.atmIV; F[FI.impliedMove] = fin(os.atmIV) ? os.atmIV / Math.sqrt(252) : null;
        const iv1 = atDay(H, i - 1, 'iv'), iv5 = atDay(H, i - 5, 'iv');
        F[FI.ivChg1] = fin(os.atmIV) && fin(iv1) ? os.atmIV - iv1 : null;
        F[FI.ivChg5] = fin(os.atmIV) && fin(iv5) ? os.atmIV - iv5 : null;
        F[FI.termSlope] = fin(os.atmIV) && os.nextIV > 0 ? os.atmIV / os.nextIV : null;
        F[FI.optVolRatio] = ratioToMedian(os.optVol, winVals(H, 'ovol', lo20, hi20));
        F[FI.cpVolRatio] = os.putVol > 0 && fin(os.callVol) ? os.callVol / os.putVol : null;
        F[FI.otmCallVolRatio] = ratioToMedian(os.otmC, winVals(H, 'otmc', lo20, hi20));
        F[FI.otmPutVolRatio] = ratioToMedian(os.otmP, winVals(H, 'otmp', lo20, hi20));
        F[FI.optOiChgPct] = Fca === 1 ? os.oiChgPct : null;   // raw-era option chgOI carries the ex-date rescale
        F[FI.pcr] = os.pcr;
        const pPrev = atDay(H, i - 1, 'pcr');
        F[FI.pcrChg] = fin(os.pcr) && fin(pPrev) ? os.pcr - pPrev : null;
        F[FI.skew] = os.skew; F[FI.dte] = os.dte;
      }

      /* ROUTE A: own ATM IV percentile rank over the stock's sessions t-252..t-1 (>= 120 values; ties count half) */
      let ivRank = null;
      if (os && fin(os.atmIV)) {
        const pv = winVals(H, 'iv', i - IVR_WIN, i - 1);
        if (pv.length >= IVR_MIN) { let lt = 0, eqn = 0; for (const v of pv) { if (v < os.atmIV) lt++; else if (v === os.atmIV) eqn++; } ivRank = (lt + 0.5 * eqn) / pv.length; }
      }

      /* windows that include t */
      H.push(today);
      if (H.length > 260) H.splice(0, H.length - 260);
      s.last = i; s.lastClose = e.c; s.lastFoi = e.foi; s.lastFne = e.fne; s.lastFnc = e.fnc; pushBasis(s, e, i);
      s.lastIvCollapsed = !!(os && os.strad && os.dte >= 2 && !(os.atmIV > 5));          // broad: either leg without time value (earlyExpiry only, unchanged)
      s.lastStradCollapsed = !!(os && os.strad && os.dte >= 2 && os.stradCollapsed);    // strict: the straddle as a whole (ivCollapse, finding 12a)
      const r5 = winVals(H, 'r', i - 4, i), r20 = winVals(H, 'r', i - 19, i), r120 = winVals(H, 'r', i - 119, i);
      const sig5 = r5.length === 5 ? sd(r5) : null, sig20 = r20.length >= 15 ? sd(r20) : null, sig120 = r120.length >= 90 ? sd(r120) : null;
      F[FI.ret5] = r5.length === 5 ? r5.reduce((a, x) => a * (1 + x), 1) - 1 : null;
      F[FI.sig20over120] = sig20 !== null && sig120 > 0 ? sig20 / sig120 : null;
      F[FI.sig5over20] = sig5 !== null && sig20 > 0 ? sig5 / sig20 : null;
      F[FI.ivOverRv] = os && fin(os.atmIV) && sig20 > 0 ? os.atmIV / (100 * sig20 * Math.sqrt(252)) : null;
      const hiW = winVals(H, 'aH', i - 251, i), loW = winVals(H, 'aL', i - 251, i);
      if (hiW.length >= 200 && loW.length >= 200) { const ac = e.c * s.Cp; F[FI.dist52High] = ac / Math.max(...hiW) - 1; F[FI.dist52Low] = ac / Math.min(...loW) - 1; }

      const row = rDay.length;
      rDay.push(i); rSym.push(sid(sym)); rSig20.push(sig20 === null ? NaN : sig20); rFvb.push(fvb === null ? -1 : fvb); rFvOld.push(fin(fvOld) ? fvOld : NaN);
      for (let f = 0; f < NF; f++) cols[f].push(F[f] === null || F[f] === undefined ? NaN : F[f]);
      rIvRank.push(ivRank === null ? NaN : ivRank); rR0.push(r0);
      if (os && os.strad) {
        const tr = { q: row, i, sym, exp: os.strad.exp, k: os.strad.k, ivc: os.strad.ivc, ivp: os.strad.ivp, S0: os.strad.S0, ceC: os.strad.ce, peC: os.strad.pe, up: r0 > 0,
          entrySt: 'noNextSession', eCE: null, ePE: null, x: {} };
        trades.push(tr); pending.set(sym, tr);
      }
    }
    dayRet[i] = dr;
    mkt[i] = rets.length ? median(rets) : NaN;
    if (pcSeen >= 20 && pcMismatch / pcSeen > 0.5) { if (!gapBefore[i]) cnt.unseenSessionDays++; gapBefore[i] = 1; }   // e.g. a Saturday session the weekday-only downloads skipped

    /* ── ROUTE A trades ──
       1) corporate action today on a stock with an open trade entered before today: strikes re-numbered -> every later exit is void
       2) entries: yesterday's candidates are bought at today's OPEN print (leg open > 0, close > 0, >= 25 contracts today)
       3) exits scheduled for today (A1/A4 same day; A2 t+2; A3 t+5 or the last session before expiry) */
    for (const sym of caToday) { const lst = openBySym.get(sym); if (lst) for (const tr of lst) if (tr.entryDay < i && tr.brokenAt === undefined) tr.brokenAt = i; }
    const legPx = (rows, tr, isPE) => {          // { inFile, px (>= 25 contracts close), open (open print, >= 25 contracts) }
      const o = { inFile: false, px: null, open: null };
      for (const r of rows) {
        if (r[0] !== tr.exp || r[1] !== tr.k || r[2] !== isPE) continue;
        o.inFile = true;
        if (r[4] >= LIQ && r[3] > 0) { o.px = r[3]; if (r[7] > 0) o.open = r[7]; }
      }
      return o;
    };
    const exitNow = (tr, hk) => {
      if (tr.brokenAt !== undefined && tr.brokenAt <= i) { tr.x[hk] = { st: 'caDuringHold' }; return; }
      if (!opt) { tr.x[hk] = { st: 'noExitFile' }; return; }
      const rows = opt.get(tr.sym) || [];
      const e1 = eq.get(tr.sym), S1 = e1 && e1.c > 0 ? e1.c : null;
      const T1 = T_OF(tr.exp, day);
      const out = { st: 'ok', day: i };
      for (const [leg, isPE, type] of [['ce', false, 'CE'], ['pe', true, 'PE']]) {
        const p = legPx(rows, tr, isPE);
        if (p.px !== null) { out[leg] = { cc: p.px, lb: p.px, ub: p.px, s: 0 }; continue; }
        const s = p.inFile ? 1 : 2;              // 1 in file but < 25 contracts / no close; 2 strike not in the file (left the +-10% band)
        if (S1 === null) { out[leg] = { cc: NaN, lb: NaN, ub: NaN, s: 3 }; continue; }
        const intr = type === 'CE' ? Math.max(0, S1 - tr.k) : Math.max(0, tr.k - S1);
        let ub = intr;
        if (T1 > 0) {
          const v0 = type === 'CE' ? tr.ivc : tr.ivp, vv = v0 !== null ? v0 : (type === 'CE' ? tr.ivp : tr.ivc);
          if (vv !== null) ub = Math.max(intr, bs(type, S1, tr.k, vv, T1));
          else { cnt.ubNoIv++; const ent = type === 'CE' ? tr.ceC : tr.peC, i0 = type === 'CE' ? Math.max(0, tr.S0 - tr.k) : Math.max(0, tr.k - tr.S0); ub = intr + Math.max(0, ent - i0); }
        }
        out[leg] = { cc: NaN, lb: intr, ub, s };
      }
      tr.x[hk] = out;
    };
    for (const [sym, tr] of pendingPrev) {
      if (gapBefore[i]) { tr.entrySt = 'gapEntry'; continue; }              // t -> t+1 spans a removed / missing / unseen session
      if (!opt) { tr.entrySt = 'noEntryFile'; continue; }
      if (caToday.has(sym)) { tr.entrySt = 'caEntry'; continue; }
      if (!eq.has(sym)) { tr.entrySt = 'absentEntry'; continue; }
      const rows = opt.get(sym) || [];
      const c = legPx(rows, tr, false), p = legPx(rows, tr, true);
      tr.eCE = c.open; tr.ePE = p.open;
      if (tr.eCE === null && tr.ePE === null) { tr.entrySt = 'entryNotTraded'; continue; }
      tr.entrySt = 'ok'; tr.entryDay = i;
      /* exit days (indices into days[]); the signal day is i-1 */
      const lb0 = lowerBound(days, tr.exp), lastBefore = lb0 >= D ? Infinity : lb0 - 1;   // last session strictly before the expiry date
      const plan = { h1: i, h2: i + 1, h3: Math.min(i + 4, lastBefore) };
      if (tr.exp < days[Math.min(i + 1, D - 1)] && i + 1 < D) plan.h2 = -1;    // contract expired before t+2
      if (plan.h3 < i) plan.h3 = -1;                                            // expiry on t+1: no session before expiry to exit on
      let maxJ = i;
      for (const [hk, j] of Object.entries(plan)) {
        if (j === -1) { tr.x[hk] = { st: 'expiresInHold' }; continue; }
        if (j >= D) { tr.x[hk] = { st: 'endOfData' }; continue; }
        if (j === i) { exitNow(tr, hk); continue; }
        tr.x[hk] = { st: 'noExitFile' };                      // overwritten when day j is processed (stays if that day has no equity file)
        let a = exitsByDay.get(j); if (!a) { a = []; exitsByDay.set(j, a); } a.push([tr, hk]);
        if (j > maxJ) maxJ = j;
      }
      tr.lastExit = maxJ;
      if (maxJ > i) { let a = openBySym.get(sym); if (!a) { a = []; openBySym.set(sym, a); } a.push(tr); }
    }
    const due = exitsByDay.get(i);
    if (due) { for (const [tr, hk] of due) exitNow(tr, hk); exitsByDay.delete(i); }
    for (const [j] of exitsByDay) if (j < i) exitsByDay.delete(j);           // exit days without an equity file: left as noExitFile
    if (i % 20 === 0) for (const [sym, a] of openBySym) { const b = a.filter((tr) => tr.lastExit > i); if (b.length) openBySym.set(sym, b); else openBySym.delete(sym); }
    prevOpt = opt; prevOptDay = opt ? i : -1;
    if (i % 100 === 0) process.stderr.write(`  pass: ${i}/${D} days ${day}, ${rDay.length} stock-days, ${((Date.now() - t0) / 1000).toFixed(0)}s\r`);
  }
  process.stderr.write('\n');
  const NR = rDay.length;
  const X = cols.map((c) => Float64Array.from(c));
  cols.length = 0;

  /* ── targets ── */
  const TN = TARGETS.length, TI = Object.fromEntries(TARGETS.map((t, i) => [t.k, i]));
  const Y = TARGETS.map(() => new Int8Array(NR).fill(-1));
  const drops = { nextEqFileMissing: 0, spansRemovedSession: 0, stockAbsentNextDay: 0, endOfData: 0, noReturnNextDay: 0, e5WindowIncomplete: 0 };
  const dropsByYear = {};
  const usable = new Uint8Array(NR);
  const isTrain = new Uint8Array(NR), isTest = new Uint8Array(NR);
  const embargoOk = TARGETS.map(() => new Uint8Array(NR));
  for (let q = 0; q < NR; q++) {
    const i = rDay[q], sym = syms[rSym[q]];
    if (days[i] < SPLIT) isTrain[q] = 1; else isTest[q] = 1;
    const j = i + 1;
    const dropAs = (k) => { drops[k]++; const y = yearOf(days[i]); (dropsByYear[y] = dropsByYear[y] || {})[k] = (dropsByYear[y][k] || 0) + 1; };
    if (j >= D) { dropAs('endOfData'); continue; }
    if (!hasEq[j]) { dropAs('nextEqFileMissing'); continue; }
    if (gapBefore[j]) { dropAs('spansRemovedSession'); continue; }
    const nx = dayRet[j].get(sym);
    if (!nx) { dropAs('stockAbsentNextDay'); continue; }
    if (nx[0] === null) { dropAs('noReturnNextDay'); continue; }
    usable[q] = 1;
    const r1 = nx[0], ex = r1 - mkt[j];
    Y[TI.E1][q] = Math.abs(ex) >= 0.05 ? 1 : 0;
    Y[TI.E1up][q] = ex >= 0.05 ? 1 : 0;
    Y[TI.E1dn][q] = ex <= -0.05 ? 1 : 0;
    Y[TI.E2][q] = Math.abs(r1) >= 0.05 ? 1 : 0;
    const s20 = rSig20[q];
    Y[TI.E3][q] = Number.isFinite(s20) && s20 > 0 ? (Math.abs(r1) >= 3 * s20 ? 1 : 0) : -1;
    Y[TI.E4][q] = nx[1] !== null ? (nx[1] >= 0.04 ? 1 : 0) : -1;
    let any = false, unknown = false;
    for (let k = 1; k <= 5; k++) {
      const jj = i + k;
      if (jj >= D || !hasEq[jj] || gapBefore[jj]) { unknown = true; break; }
      const z = dayRet[jj].get(sym);
      if (!z || z[0] === null) { unknown = true; break; }
      if (Math.abs(z[0] - mkt[jj]) >= 0.05) any = true;
    }
    if (unknown) drops.e5WindowIncomplete++;
    Y[TI.E5][q] = unknown ? -1 : any ? 1 : 0;              // outcome-blind: any missing day -> undefined
    for (let t = 0; t < TN; t++) {
      const lag = TARGETS[t].k === 'E5' ? 5 : 1;
      embargoOk[t][q] = isTest[q] ? 1 : (i + lag < D && days[i + lag] < SPLIT ? 1 : 0);
    }
  }
  /* S4 calendar features need the date of t+1 */
  const calStats = cal ? { mapSource: cal.mapSrc, coverageSource: cal.covSrc, usableRows: 0, rowsRenamed: 0, rowsUncovered: 0, hitsStrict: 0, hitsStrictNext: 0, hitsLoose: 0,
    excludedCancelled: 0, excludedAnnouncedAfterClose: 0 } : null;
  if (cal) {
    const fS = FI.calStrict, fN = FI.calStrictNext, fL = FI.calLoose;
    for (let q = 0; q < NR; q++) {
      X[fS][q] = NaN; X[fN][q] = NaN; X[fL][q] = NaN;
      if (!usable[q]) continue;
      calStats.usableRows++;
      const sym = syms[rSym[q]], t = days[rDay[q]], t1 = days[rDay[q] + 1];
      const u = cal.unc.get(sym); if (u && u.has(t.slice(0, 7))) { calStats.rowsUncovered++; continue; }
      const ns = cal.toNse(sym, t); if (ns !== sym) calStats.rowsRenamed++;
      const close = Date.parse(t + 'T15:30:00+05:30');
      let strict = 0, next = 0, loose = 0;
      for (const m of cal.by.get(ns) || []) {
        if (m.md < t) continue; if (m.md > t1) break;
        const onT1 = m.md === t1, before = m.md >= t && m.md < t1;
        if (m.ca !== null && m.ca <= close) { if (onT1) calStats.excludedCancelled++; continue; }
        if (onT1) loose = 1;
        const known = m.ra !== null && m.ra <= close;
        if (!known && onT1 && m.ra !== null && m.ra <= Date.parse(t + 'T23:59:59+05:30')) calStats.excludedAnnouncedAfterClose++;
        if (known && onT1) strict = 1;
        if (known && before) next = 1;
      }
      X[fS][q] = strict; X[fN][q] = next; X[fL][q] = loose;
      calStats.hitsStrict += strict; calStats.hitsStrictNext += next; calStats.hitsLoose += loose;
    }
  }

  /* ═════════════════════════════ ROUTE A evaluation (docs/195) ═════════════════════════════ */
  const L = (s) => console.log(s);
  /* signal triggers: train-fitted top-decile cut points (90th percentile of TRAIN usable rows, as bt-premove.js) */
  const TRIG = [['optOiChgPct', 'oi'], ['futVolRatio', 'futVol'], ['volRatio', 'vol'], ['rangeRatio', 'range']];
  const TRIG_NAMES = ['oi', 'futVol', 'vol', 'range', 'cal'];
  const cuts = {};
  for (const [k] of TRIG) {
    const x = X[FI[k]], a = [];
    for (let q = 0; q < NR; q++) if (isTrain[q] && usable[q] && Number.isFinite(x[q])) a.push(x[q]);
    const s = Float64Array.from(a).sort();
    cuts[k] = { cut90: r4(quantile(s, 0.9)), trainN: s.length, raw: quantile(s, 0.9) };
  }
  const trigBits = new Uint8Array(NR);
  for (let q = 0; q < NR; q++) {
    if (!usable[q]) continue;
    let b = 0;
    TRIG.forEach(([k], j) => { const v = X[FI[k]][q]; if (Number.isFinite(v) && v >= cuts[k].raw) b |= 1 << j; });
    if (cal && X[FI.calStrict][q] === 1) b |= 1 << 4;
    trigBits[q] = b;
  }
  const isCheap = (q) => rIvRank[q] <= CHEAP_MAX, isExp = (q) => rIvRank[q] > CHEAP_MAX;   // NaN (rank unknown) is neither
  const GROUPS = [
    { k: 'cheapSig', role: 'GATED', f: (q) => trigBits[q] > 0 && isCheap(q), d: 'signal AND own IV rank <= 50%' },
    { k: 'expSig', role: 'control', f: (q) => trigBits[q] > 0 && isExp(q), d: 'signal AND own IV rank > 50% (the expensive half)' },
    { k: 'all', role: 'control', f: () => true, d: 'every stock-day with a tradable candidate (no signal, any IV)' },
    { k: 'sigAll', role: 'diagnostic', f: (q) => trigBits[q] > 0, d: 'signal, any IV rank (incl. unknown)' },
    { k: 'cheapAll', role: 'diagnostic', f: (q) => isCheap(q), d: 'own IV rank <= 50%, no signal needed' },
    ...TRIG_NAMES.map((n, j) => ({ k: 'cheapSig_' + n, role: 'diagnostic', f: (q) => (trigBits[q] & (1 << j)) !== 0 && isCheap(q), d: `trigger ${n} fired (others may too) AND IV rank <= 50%` })),
  ];
  const VARS = [
    { k: 'A1', hk: 'h1', legs: 'both', h: 1, d: 'ATM straddle, t+1 open -> t+1 close' },
    { k: 'A2', hk: 'h2', legs: 'both', h: 1, base: 'A2', d: 'ATM straddle, t+1 open -> t+2 close, per entry day (overlapping)' },
    { k: 'A2_nonOverlap', hk: 'h2', legs: 'both', h: 2, base: 'A2', d: 'A2 on signal days every 2nd test session (non-overlapping holds)' },
    { k: 'A3', hk: 'h3', legs: 'both', h: 1, base: 'A3', d: 'ATM straddle, t+1 open -> t+5 close or last session before expiry, per entry day (overlapping)' },
    { k: 'A3_nonOverlap', hk: 'h3', legs: 'both', h: 5, base: 'A3', d: 'A3 on signal days every 5th test session (non-overlapping holds)' },
    { k: 'A4', hk: 'h1', legs: 'dir', h: 1, d: 'ATM CALL if r(t) > 0 else PUT, t+1 open -> t+1 close' },
  ];
  const nTrials = GROUPS.length * VARS.length;
  function tradeRet(tr, v) {
    if (tr.entrySt !== 'ok') return { why: tr.entrySt };
    const x = tr.x[v.hk]; if (!x) return { why: 'noPlan' };
    if (x.st !== 'ok') return { why: x.st };
    let E, legs;
    if (v.legs === 'both') { if (tr.eCE === null || tr.ePE === null) return { why: 'entryLegBelow25AtT1' }; E = tr.eCE + tr.ePE; legs = [x.ce, x.pe]; }
    else { const e = tr.up ? tr.eCE : tr.ePE; if (e === null) return { why: 'entryLegBelow25AtT1' }; E = e; legs = [tr.up ? x.ce : x.pe]; }
    let cc = 0, lb = 0, ub = 0, rng = false, out = false;
    for (const l of legs) { if (l.s !== 0) rng = true; if (l.s === 2) out = true; cc += l.cc; lb += l.lb; ub += l.ub; }
    if (!Number.isFinite(lb)) return { why: 'exitNoSpot' };
    return { cc: rng ? NaN : cc / E - 1, lb: lb / E - 1, ub: ub / E - 1, rng, out, E };
  }

  /* day universes for the bootstrap: TEST signal days with an equity file (A2/A3 non-overlapping: every h-th) */
  const firstTest = days.findIndex((d) => d >= SPLIT);
  const universe = {};
  const uni = (h) => {
    if (universe[h]) return universe[h];
    const idx = []; for (let i = firstTest; i >= 0 && i < D; i++) if (hasEq[i] && (i - firstTest) % h === 0) idx.push(i);
    const pos = new Int32Array(D).fill(-1); idx.forEach((d, p) => { pos[d] = p; });
    const n = idx.length, rng = mulberry32(SEED + h), W = {};
    for (const Lb of BLOCKS) {
      W[Lb] = [];
      for (let b = 0; b < BOOT; b++) {
        const w = new Uint16Array(n); let c = 0;
        while (c < n) { const s0 = Math.floor(rng() * n); for (let k = 0; k < Lb && c < n; k++, c++) w[(s0 + k) % n]++; }
        W[Lb].push(w);
      }
    }
    return (universe[h] = { idx, pos, n, W });
  };
  const pctl = (arr, p) => { const s = Float64Array.from(Array.from(arr).filter(Number.isFinite)).sort(); return s.length ? quantile(s, p) : NaN; };
  function bootRatio(sum, c, U) {
    const arrs = {};
    for (const Lb of BLOCKS) {
      const arr = new Float64Array(BOOT);
      for (let b = 0; b < BOOT; b++) { const w = U.W[Lb][b]; let S = 0, C = 0; for (let p = 0; p < U.n; p++) { const ww = w[p]; if (ww) { S += ww * sum[p]; C += ww * c[p]; } } arr[b] = C ? S / C : NaN; }
      arrs[Lb] = arr;
    }
    return arrs;
  }
  const ciOf = (arrs, shift = 0) => Object.fromEntries(BLOCKS.map((Lb) => [Lb, [r4(pctl(arrs[Lb], 0.025) - shift), r4(pctl(arrs[Lb], 0.975) - shift)]]));

  const res = {}, bootKeep = {};
  const C4 = GATE_COST / 100;
  for (const g of GROUPS) {
    res[g.k] = {};
    for (const v of VARS) {
      const U = uni(v.h);
      const why = {}; let nCand = 0;
      const S = { cc: new Float64Array(U.n), ccN: new Float64Array(U.n), lb: new Float64Array(U.n), ub: new Float64Array(U.n), n: new Float64Array(U.n) };
      const lbAll = [], byYear = {}, tr0 = { n: 0, lb: 0, cc: 0, ccN: 0 };
      let nRange = 0, nOut = 0, ccN = 0, ccSum = 0, lbSum = 0, ubSum = 0, wins = 0;
      const big = [];
      for (const tr of trades) {
        const q = tr.q;
        if (!usable[q] || !g.f(q)) continue;
        const i = tr.i;
        const test = days[i] >= SPLIT;
        if (!test) {
          if (v.h > 1 && i % v.h !== 0) continue;
          const r = tradeRet(tr, v); if (r.why) continue;
          tr0.n++; tr0.lb += r.lb; if (Number.isFinite(r.cc)) { tr0.cc += r.cc; tr0.ccN++; }
          continue;
        }
        const p = U.pos[i]; if (p < 0) continue;      // not in this unit's universe (non-overlapping phase, or no equity file)
        nCand++;
        const r = tradeRet(tr, v);
        if (r.why) { why[r.why] = (why[r.why] || 0) + 1; continue; }
        S.n[p]++; S.lb[p] += r.lb; S.ub[p] += r.ub; if (Number.isFinite(r.cc)) { S.cc[p] += r.cc; S.ccN[p]++; ccN++; ccSum += r.cc; }
        lbSum += r.lb; ubSum += r.ub; lbAll.push(r.lb); if (r.lb - C4 > 0) wins++;
        if (r.rng) nRange++; if (r.out) nOut++;
        const y = yearOf(days[i]); const by = (byYear[y] = byYear[y] || { n: 0, s: 0 }); by.n++; by.s += r.lb;
        if (r.lb >= 3) big.push({ day: days[i], sym: tr.sym, k: tr.k, exp: tr.exp, entry: r2(r.E), lb: r3(r.lb), range: r.rng });
      }
      const n = lbAll.length;
      const o = { n, candidates: nCand, excluded: why, exitsAsRange: nRange, exitsStrikeLeftBand: nOut };
      if (n) {
        const mLb = lbSum / n, mUb = ubSum / n, mCc = ccN ? ccSum / ccN : NaN;
        const bLb = bootRatio(S.lb, S.n, U), bCc = bootRatio(S.cc, S.ccN, U);
        bootKeep[g.k + '|' + v.k] = bLb;
        const years = Object.keys(byYear).sort();
        const yearsPos = years.filter((y) => byYear[y].s / byYear[y].n - C4 > 0).length;
        const series = []; for (let p = 0; p < U.n; p++) if (S.n[p] > 0) series.push(S.lb[p] / S.n[p] - C4);
        const dsr = series.length >= 4 ? V.deflatedSharpe(series, nTrials) : { dsr: null };
        const ciLb = ciOf(bLb, C4);
        const gate = { meanNet4AboveZero: mLb - C4 > 0, ci5Above0: ciLb[5][0] > 0, ci20Above0: ciLb[20][0] > 0, majorityYearsPositive: yearsPos > years.length / 2, dsrAtLeast095: dsr.dsr !== null && dsr.dsr >= 0.95 };
        Object.assign(o, {
          grossMean: { lowerBound_GATE: r4(mLb), completeCases: r4(mCc), completeN: ccN, upperBound: r4(mUb) },
          grossMedianLB: r4(median(lbAll)), winRateNet4LB: r4(wins / n),
          netLB: Object.fromEntries(COSTS.map((c) => [`net${c}`, r4(mLb - c / 100)])),
          netUB4: r4(mUb - C4), netCompleteCases4: r4(mCc - C4),
          ci95Net4LB: ciLb, ci95Net4CompleteCases: ciOf(bCc, C4),
          byYear: Object.fromEntries(years.map((y) => [y, { n: byYear[y].n, net4LB: r4(byYear[y].s / byYear[y].n - C4) }])), yearsPositive: `${yearsPos}/${years.length}`,
          deflatedSharpe: { dsr: dsr.dsr, sr: dsr.sr, srBenchmark: dsr.srBenchmark, nTrials, days: series.length },
          gate, verdict: Object.values(gate).every(Boolean) ? 'PASS' : 'FAIL',
          train: { n: tr0.n, grossLB: tr0.n ? r4(tr0.lb / tr0.n) : null, net4LB: tr0.n ? r4(tr0.lb / tr0.n - C4) : null, grossCompleteCases: tr0.ccN ? r4(tr0.cc / tr0.ccN) : null },
          lbAtLeast300pct: { n: big.length, first: big.slice(0, 15) },
        });
      }
      res[g.k][v.k] = o;
    }
  }
  /* paired differences on the same resamples (lower bound): cheap minus expensive, cheap minus all */
  const diffs = {};
  for (const v of VARS) for (const [a, b] of [['cheapSig', 'expSig'], ['cheapSig', 'all'], ['expSig', 'all']]) {
    const A = bootKeep[a + '|' + v.k], B = bootKeep[b + '|' + v.k];
    if (!A || !B) continue;
    const dArr = Object.fromEntries(BLOCKS.map((Lb) => [Lb, A[Lb].map((x, k) => x - B[Lb][k])]));
    diffs[`${v.k}:${a}-${b}`] = { gross: r4(res[a][v.k].grossMean.lowerBound_GATE - res[b][v.k].grossMean.lowerBound_GATE), ci95: ciOf(dArr) };
  }
  /* route verdicts on TEST (docs/195): A2 and A3 must pass per entry day AND on non-overlapping blocks */
  const vd = (k) => (res.cheapSig[k] && res.cheapSig[k].verdict) || 'FAIL';
  const verdicts = {
    A1: vd('A1'),
    A2: vd('A2') === 'PASS' && vd('A2_nonOverlap') === 'PASS' ? 'PASS' : 'FAIL',
    A3: vd('A3') === 'PASS' && vd('A3_nonOverlap') === 'PASS' ? 'PASS' : 'FAIL',
    A4: vd('A4'),
  };
  /* coverage diagnostics */
  let sigRows = 0, sigRank = 0, sigCheap = 0, rowsTest = 0, rankTest = 0, cheapTest = 0;
  const trigCount = Object.fromEntries(TRIG_NAMES.map((n) => [n, 0]));
  for (let q = 0; q < NR; q++) {
    if (!usable[q] || !isTest[q]) continue;
    rowsTest++; if (Number.isFinite(rIvRank[q])) { rankTest++; if (isCheap(q)) cheapTest++; }
    if (trigBits[q]) { sigRows++; if (Number.isFinite(rIvRank[q])) { sigRank++; if (isCheap(q)) sigCheap++; } TRIG_NAMES.forEach((nm, j) => { if (trigBits[q] & (1 << j)) trigCount[nm]++; }); }
  }
  const entryStatus = {}, exitStatus = { h1: {}, h2: {}, h3: {} };
  for (const tr of trades) {
    if (days[tr.i] < SPLIT) continue;
    entryStatus[tr.entrySt] = (entryStatus[tr.entrySt] || 0) + 1;
    if (tr.entrySt === 'ok') for (const hk of ['h1', 'h2', 'h3']) { const s = tr.x[hk] ? tr.x[hk].st : 'none'; exitStatus[hk][s] = (exitStatus[hk][s] || 0) + 1; }
  }
  const coverage = { testUsableRows: rowsTest, testRowsWithIvRank: rankTest, testRowsCheap: cheapTest, testSignalRows: sigRows, testSignalRowsWithIvRank: sigRank, testSignalRowsCheap: sigCheap,
    testSignalRowsByTrigger: trigCount, testCandidateTradesEntryStatus: entryStatus, testExitStatusAfterEntry: exitStatus, ubNoIv: cnt.ubNoIv };

  const DEV = [
    'INHERITED from bt-premove.js unchanged (docs/193 §9): returns with the detected corporate-action factor (CA days without a factor dropped), weekday Muhurat sessions and 2021-03-30 removed, unseen sessions detected from prevClose, volumes in shares, roll-neutral futVolRatio, option legs priced only with >= 25 contracts, ATM strike within +-5% of the CM close, calStrict join (toNseSym, announced by 15:30 on t, cancellations excluded).',
    'UNIVERSE: a signal row must be a bt-premove "usable" row (t+1 equity return exists: no corporate action at t+1, stock present, t -> t+1 not spanning a removed/missing/unseen session) — the same universe as docs/193. calStrict is missing for stock-months the meeting feed does not cover; there it simply does not fire (other triggers still can).',
    'TOP-DECILE CUTS: 90th percentile of the TRAIN usable rows of each feature (bt-premove.js single-feature rule), fixed before any test number.',
    'IV RANK: rank of atmIV(t) (near-expiry ATM, both legs >= 25 contracts, close t) among the same stock\'s atmIV on sessions t-252..t-1 (bt-premove history, restarted after a > 3-day absence or a cancelled/early-expiry corporate action), >= 120 values, ties count half. The near-expiry IV mixes days-to-expiry across the window (expiry-week IV is noisier); a row with an ATM pair but unsolvable IV has no rank and is neither cheap nor expensive (it stays in "all" and "sigAll").',
    'STRIKE / ENTRY: strike and expiry are chosen at close t (the bt-premove ATM pair, both legs >= 25 contracts on t, near expiry = first expiry after t). Entry = the t+1 OPEN print of the bought leg(s), which must also show >= 25 contracts traded on t+1 and a close > 0 (t+1 full-day volume is a liquidity filter only known at the close of t+1 — the same kind of filter bt-premove uses with volume > 0). A4 needs only the leg it buys.',
    'EXPIRY INSIDE THE HOLD: A2 exits at the t+2 close print even if t+2 is the expiry day; if the contract expires on t+1 the A2 trade is excluded (expiresInHold). A3 = min(t+5, last session strictly before the expiry date) (docs/195 literally); expiry on t+1 -> excluded, expiry on t+2 -> A3 exits at the t+1 close (same as A1).',
    'EXIT RANGE: an exit leg with < 25 contracts on the exit day or whose strike left the file\'s +-10% band is valued LOWER = intrinsic at the exit-day CM close, UPPER = Black-Scholes at that leg\'s close-t IV (the other leg\'s IV if unsolvable; with neither, intrinsic + the whole close-t time value). Gates use the LOWER bound (longs); complete cases and upper bound are printed.',
    'CORPORATE ACTION during a hold (any CA day after entry, up to the exit) voids the exits that come after it (strikes re-numbered), counted as caDuringHold; a CA on t+1 voids the entry (caEntry); an entry whose t -> t+1 spans a removed/unseen session is excluded (gapEntry). Removed sessions INSIDE a multi-day hold are kept (holds count regular sessions). An exit day without an equity or option file voids that exit (noExitFile).',
    'STATISTICS: the reported mean is the pooled per-trade mean (equal weight per trade), bootstrapped as a ratio of sums over TEST signal days (circular moving blocks of 5 and 20 days, 2000 resamples, seeded; days without trades kept in the calendar). Deflated Sharpe (bt-validate.js) on the per-signal-day equal-weight mean series after 4%, nTrials = every group x variant x unit evaluated (' + nTrials + '), trial-Sharpe variance = bt-validate default. Majority of years = strictly more than half of the test years with trades (2026 is a partial year).',
    'NON-OVERLAPPING: A2/A3 also on signal days every 2nd / 5th calendar session counted from the first test day (phase 0 only); docs/195 asks for both units and the gate here requires BOTH to pass.',
    'A4 direction: r(t) = the bt-premove CA-adjusted close-to-close return; r(t) = 0 buys the PUT (docs/195 "else").',
    'Costs are % of the entry premium of the bought leg(s), round trip: 4% gated, 2% and 6% shown. TRAIN numbers are descriptive (no gate, not trials).',
  ];

  /* ── console summary ── */
  L(`\ncut points (train 90th pct): ${TRIG.map(([k]) => `${k} ${cuts[k].cut90}`).join(' · ')}; calStrict = 1`);
  L(`test usable rows ${rowsTest}; with IV rank ${rankTest} (cheap ${cheapTest}); signal rows ${sigRows}, with rank ${sigRank}, cheap ${sigCheap}`);
  L(`signal rows by trigger (test): ${JSON.stringify(trigCount)}`);
  L(`entry status of test candidates: ${JSON.stringify(entryStatus)}`);
  L(`exit status after entry: ${JSON.stringify(exitStatus)}`);
  L(`\nTEST 2021-01..${MAX_DAY}   (gross / net after 4% on the LOWER bound; CI = net 4% b5 / b20; DSR ${nTrials} trials)`);
  L('group           variant         n       gross    cc     ub   │ net2    net4    net6  │ CI5                 CI20                yrs+  DSR    win  │ train net4  │ verdict');
  for (const g of GROUPS) for (const v of VARS) {
    const o = res[g.k][v.k]; if (!o || !o.n) { L(`${g.k.padEnd(15)} ${v.k.padEnd(14)} ${String(o ? o.n : 0).padStart(6)}  (no trades)`); continue; }
    const P = (x) => (fin(x) ? (x * 100).toFixed(2) + '%' : 'n/a');
    L(`${g.k.padEnd(15)} ${v.k.padEnd(14)} ${String(o.n).padStart(6)} ${P(o.grossMean.lowerBound_GATE).padStart(8)} ${P(o.grossMean.completeCases).padStart(7)} ${P(o.grossMean.upperBound).padStart(7)} │ ${P(o.netLB.net2).padStart(7)} ${P(o.netLB.net4).padStart(7)} ${P(o.netLB.net6).padStart(7)} │ [${P(o.ci95Net4LB[5][0])}, ${P(o.ci95Net4LB[5][1])}] [${P(o.ci95Net4LB[20][0])}, ${P(o.ci95Net4LB[20][1])}] ${o.yearsPositive.padStart(4)} ${fin(o.deflatedSharpe.dsr) ? o.deflatedSharpe.dsr.toFixed(3) : 'n/a'} ${P(o.winRateNet4LB)} │ ${P(o.train.net4LB).padStart(8)} (${o.train.n}) │ ${g.role === 'GATED' ? o.verdict : '(' + o.verdict + ')'}`);
  }
  L('\nby year, cheapSig (net 4%, lower bound):');
  for (const v of VARS) { const o = res.cheapSig[v.k]; if (o && o.byYear) L(`  ${v.k.padEnd(14)} ` + Object.entries(o.byYear).map(([y, b]) => `${y} ${(b.net4LB * 100).toFixed(2)}% (${b.n})`).join(' · ')); }
  L('\npaired differences (gross, lower bound) with CI b5 / b20:');
  for (const [k, d] of Object.entries(diffs)) L(`  ${k.padEnd(28)} ${(d.gross * 100).toFixed(2)}%  b5 [${(d.ci95[5][0] * 100).toFixed(2)}, ${(d.ci95[5][1] * 100).toFixed(2)}]  b20 [${(d.ci95[20][0] * 100).toFixed(2)}, ${(d.ci95[20][1] * 100).toFixed(2)}]`);
  L('\nROUTE A VERDICTS (TEST, cheapSig, docs/195 pass = net4 > 0 AND both block CIs > 0 AND majority of years > 0 AND DSR >= 0.95; A2/A3 both units):');
  for (const [k, vv] of Object.entries(verdicts)) L(`  ${k}: ${vv}`);
  L('\nDEVIATIONS:'); DEV.forEach((d, j) => L(`  ${j + 1}. ${d}`));

  const outObj = { builtAt: new Date().toISOString(), study: 'docs/195 route A — cheap option + strong signal', script: 'bt-cheap-signal.js',
    config: { START, SPLIT, MAX_DAY, BOOT, BLOCKS, SEED, LIQ, ATM_MAX, IVR_WIN, IVR_MIN, CHEAP_MAX, COSTS, GATE_COST, R, MUHURAT, MISSING_SESSIONS },
    calendar: { first: days[0], last: days[D - 1], days: D, firstTestDay: days[firstTest], muhuratRemoved },
    cutPoints: Object.fromEntries(Object.entries(cuts).map(([k, v]) => [k, { cut90: v.cut90, trainN: v.trainN }])),
    groups: GROUPS.map((g) => ({ k: g.k, role: g.role, d: g.d })), variants: VARS.map((v) => ({ k: v.k, d: v.d })), nTrials,
    coverage, results: res, pairedDifferences: diffs, verdicts,
    inheritedCounts: { rows: NR, stocks: syms.length, ...cnt, corporateActions: caCount, s4Join: calStats, unreadableFiles: unreadable },
    deviations: DEV, inheritedDeviations_btPremove: DEVIATIONS, seconds: (Date.now() - t0) / 1000 };
  fs.writeFileSync(OUT, JSON.stringify(outObj, null, 1));
  L(`\nwrote ${OUT}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}

main();
