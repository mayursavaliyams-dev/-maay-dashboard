#!/usr/bin/env node
/**
 * bt-premove.js — docs/191 PRIMARY study (sections 2-6): can the close of day t rank F&O
 * stocks so that the flagged ones make a big move on t+1, and does it pay in their options?
 *
 *   node --max-old-space-size=12288 bt-premove.js
 *
 * DATA (public NSE files only, no broker calls)
 *   bt-data/bhav-equity/eq-YYYYMMDD.csv.gz   CM OHLC, NSE prevClose (RAW in both eras!), volume, trades,
 *                                            delivery, stock-future OI/chgOI/volume (all expiries),
 *                                            nearest-future close and expiry. F&O stocks only.
 *   bt-data/bhav-stocks/stk-YYYYMMDD.csv.gz  stock options, two nearest expiries, strikes +-10%, open/close, lot (UDiFF).
 *   bt-data/board-meetings.json (+ -symbol-map, -coverage)   S4; contract at the top of bt-board-meetings-history.js.
 *
 * RETURNS — NOT close/prevClose (see detectCA): NSE's prevClose is the RAW previous close, so every
 *   bonus/split ex-date would be a fake -50%/-80%/-90% "move". The return is close(t)*F/close(t-1) - 1
 *   with F detected from the futures OI and option-strike continuity. Days that look like a corporate
 *   action without a recoverable factor (contracts cancelled, demerger early expiry, IV-collapse + move,
 *   spot-vs-future cash-distribution gap) have no return and are dropped and counted by year.
 *
 * WHAT IT DOES
 *   One chronological pass. Each day the option file is aggregated per stock, the spot is the CM close
 *   of the same day, every docs/191 §4 feature is built at the close of t, and the ATM straddle (near
 *   expiry, both legs >= 25 contracts) is remembered so that its t+1 open and close can be read from the
 *   next day's file. Targets E1..E5 (§3) come from the next equity day.
 *   Evaluation (§5): train 2014-09-01..2020-12-31, test 2021-01-01..2026-10-07, decile cut points from
 *   train only, circular moving-block bootstrap over test days (500 resamples, blocks of 5 AND 20 days;
 *   every gate must hold under both), Bonferroni over feature x tail x target on z from the larger SE,
 *   an L2 logistic regression on train-quantile ranks (white box: every coefficient printed), within-day
 *   AUC, precision@5, the IV-only model, IV-adjusted lifts, and the straddle P&L (tradable t+1-open entry
 *   primary; close-t entry as an untradable upper bound with a missing-exit range). Gates print PASS/FAIL.
 *
 * ENV (smoke tests only)
 *   PM_MAX_DAY  ignore files after this date (default 2026-10-07, pre-registered)
 *   PM_SPLIT    train/test boundary (default 2021-01-01)
 *   PM_OUT      result path (default bt-data/premove-result.json)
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
const OUT = process.env.PM_OUT || path.join(ROOT, 'bt-data', 'premove-result.json');
const START = '2014-09-01';
const SPLIT = process.env.PM_SPLIT || '2021-01-01';
const MAX_DAY = process.env.PM_MAX_DAY || '2026-10-07';   // pre-registered test end (docs/191 §5)
const BOOT = 500, SEED = 191;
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
  console.log(`bt-premove — docs/191 primary study.  calendar ${days[0]} .. ${days[D - 1]} (${D} days), equity files in range ${days.filter((d) => eqSet.has(d)).length}, split ${SPLIT}, MAX_DAY ${MAX_DAY}; Muhurat sessions removed ${muhuratRemoved.length}`);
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
  /* straddle, close-t entry: exitSt -2 entry leg < 25 contracts, -1 no entry, 0 both exit legs >= 25 contracts, 1 an exit leg missing/thin (in file),
     2 an exit strike not in the file, 3 no t+1 file, 4 corporate action at t+1.  open-entry (tradable): openSt -1 no entry, 0 ok, 5 a leg not traded / no open print at t+1, 3, 4 */
  const rEntry = [], rLiq = [], rExit = [], rExitLB = [], rExitUB = [], rExitSt = [], rOpenEntry = [], rOpenExit = [], rOpenSt = [];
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
      if (os && os.strad) {
        rEntry.push(os.strad.ce + os.strad.pe); rLiq.push(os.strad.liq); rExitSt.push(3); rOpenSt.push(3);
        pending.set(sym, { row, ...os.strad });
      } else { rEntry.push(NaN); rLiq.push(NaN); rExitSt.push(os && os.stradThin ? -2 : -1); rOpenSt.push(-1); }
      rExit.push(NaN); rExitLB.push(NaN); rExitUB.push(NaN); rOpenEntry.push(NaN); rOpenExit.push(NaN);
    }
    dayRet[i] = dr;
    mkt[i] = rets.length ? median(rets) : NaN;
    if (pcSeen >= 20 && pcMismatch / pcSeen > 0.5) { if (!gapBefore[i]) cnt.unseenSessionDays++; gapBefore[i] = 1; }   // e.g. a Saturday session the weekday-only downloads skipped

    /* yesterday's straddles (same strike and expiry):
       close-t entry -> sell at today's close (legs >= 25 contracts; else the range below);
       TRADABLE: buy at today's OPEN print (both legs open > 0 and traded today) -> sell at today's close */
    for (const [sym, p] of pendingPrev) {
      if (!opt) { rExitSt[p.row] = 3; rOpenSt[p.row] = 3; continue; }
      if (caToday.has(sym)) { rExitSt[p.row] = 4; rOpenSt[p.row] = 4; continue; }      // strikes re-numbered by the corporate action
      const rows = opt.get(sym) || [];
      let ce = null, pe = null, ceIn = false, peIn = false, ceO = null, peO = null, ceC = null, peC = null;
      for (const r of rows) {
        if (r[0] !== p.exp || r[1] !== p.k) continue;
        if (r[2]) { peIn = true; if (r[4] >= LIQ && r[3] > 0) pe = r[3]; if (r[4] > 0 && r[7] > 0 && r[3] > 0) { peO = r[7]; peC = r[3]; } }
        else { ceIn = true; if (r[4] >= LIQ && r[3] > 0) ce = r[3]; if (r[4] > 0 && r[7] > 0 && r[3] > 0) { ceO = r[7]; ceC = r[3]; } }
      }
      if (ceO !== null && peO !== null) { rOpenEntry[p.row] = ceO + peO; rOpenExit[p.row] = ceC + peC; rOpenSt[p.row] = 0; } else rOpenSt[p.row] = 5;
      const e1 = eq.get(sym), S1 = e1 && e1.c > 0 ? e1.c : null;
      if (ce !== null && pe !== null) { rExit[p.row] = rExitLB[p.row] = rExitUB[p.row] = ce + pe; rExitSt[p.row] = 0; }
      else {
        rExitSt[p.row] = ceIn && peIn ? 1 : 2;
        if (S1 !== null) {
          const T1 = T_OF(p.exp, day);
          const intr = (type) => (type === 'CE' ? Math.max(0, S1 - p.k) : Math.max(0, p.k - S1));
          const repr = (type) => {
            if (!(T1 > 0)) return intr(type);
            const v0 = type === 'CE' ? p.ivc : p.ivp, vv = v0 !== null ? v0 : (type === 'CE' ? p.ivp : p.ivc);
            if (vv !== null) return Math.max(intr(type), bs(type, S1, p.k, vv, T1));
            cnt.ubNoIv++;
            const ent = type === 'CE' ? p.ce : p.pe, i0 = type === 'CE' ? Math.max(0, p.S0 - p.k) : Math.max(0, p.k - p.S0);
            return intr(type) + Math.max(0, ent - i0);       // no IV at entry: keep the whole entry time value (no decay)
          };
          rExitLB[p.row] = (ce !== null ? ce : intr('CE')) + (pe !== null ? pe : intr('PE'));
          rExitUB[p.row] = (ce !== null ? ce : repr('CE')) + (pe !== null ? pe : repr('PE'));
        }
      }
    }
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
  const inTrain = (q, t) => isTrain[q] && usable[q] && embargoOk[t][q] && Y[t][q] >= 0;
  const inTest = (q, t) => isTest[q] && usable[q] && Y[t][q] >= 0;

  let nTrainRows = 0, nTestRows = 0;
  for (let q = 0; q < NR; q++) if (usable[q]) { if (isTrain[q]) nTrainRows++; else nTestRows++; }
  const baseRates = {};
  for (let t = 0; t < TN; t++) {
    let a = 0, b = 0, c = 0, d = 0;
    for (let q = 0; q < NR; q++) { if (inTrain(q, t)) { a++; b += Y[t][q]; } if (inTest(q, t)) { c++; d += Y[t][q]; } }
    baseRates[TARGETS[t].k] = { train: { n: a, events: b, rate: a ? b / a : null }, test: { n: c, events: d, rate: c ? d / c : null } };
  }

  /* test days and circular moving-block bootstrap weights (shared by every statistic, seeded) */
  const testDays = [...new Set(rDay.filter((_, q) => isTest[q] && usable[q]))].sort((a, b) => a - b);
  const nD = testDays.length, dPos = new Int32Array(D).fill(-1);
  testDays.forEach((d, k) => { dPos[d] = k; });
  const rng = mulberry32(SEED);
  const WB = {};
  for (const Lb of BLOCKS) {
    WB[Lb] = [];
    for (let b = 0; b < BOOT; b++) {
      const w = new Uint16Array(nD); let c = 0;
      while (c < nD) { const s0 = Math.floor(rng() * nD); for (let k = 0; k < Lb && c < nD; k++, c++) w[(s0 + k) % nD]++; }
      WB[Lb].push(w);
    }
  }
  const pctl = (arr, p) => { const s = Float64Array.from(Array.from(arr).filter(Number.isFinite)).sort(); return s.length ? quantile(s, p) : NaN; };
  const ci95 = (arr) => [pctl(arr, 0.025), pctl(arr, 0.975)];
  const sdF = (arr) => { const a = Array.from(arr).filter(Number.isFinite); return a.length > 1 ? V.std(a) : NaN; };
  /* resample sums of per-day arrays: returns {L: Float64Array(BOOT) of stat(sums)} */
  function bootDays(arrs, stat) {
    const stats = Array.isArray(stat) ? stat : [stat];
    const outs = stats.map(() => ({})), m = arrs.length, sums = new Float64Array(m);
    for (const Lb of BLOCKS) {
      const res = stats.map(() => new Float64Array(BOOT));
      for (let b = 0; b < BOOT; b++) {
        const w = WB[Lb][b]; sums.fill(0);
        for (let p = 0; p < nD; p++) { const ww = w[p]; if (!ww) continue; for (let j = 0; j < m; j++) sums[j] += ww * arrs[j][p]; }
        for (let k = 0; k < stats.length; k++) res[k][b] = stats[k](sums);
      }
      stats.forEach((_, k) => { outs[k][Lb] = res[k]; });
    }
    return Array.isArray(stat) ? outs : outs[0];
  }
  const ciBy = (bt) => Object.fromEntries(BLOCKS.map((Lb) => [Lb, ci95(bt[Lb])]));
  const allCiAbove = (cis, thr) => BLOCKS.every((Lb) => cis[Lb] && cis[Lb][0] > thr);
  const ciTxt = (cis, f = fx) => BLOCKS.map((Lb) => `b${Lb} ${ciS(cis[Lb], f)}`).join(' ');

  /* atmIV deciles (train cut points) and per-decile event rates, for IV-adjusted lifts */
  const ivTr = []; for (let q = 0; q < NR; q++) if (isTrain[q] && usable[q] && Number.isFinite(X[FI.atmIV][q])) ivTr.push(X[FI.atmIV][q]);
  const ivTrS = Float64Array.from(ivTr).sort(), ivCuts = []; for (let k = 1; k < 10; k++) ivCuts.push(quantile(ivTrS, k / 10));
  const ivBin = new Uint8Array(NR);
  for (let q = 0; q < NR; q++) { const v = X[FI.atmIV][q]; if (!Number.isFinite(v)) { ivBin[q] = 10; continue; } let k = 0; while (k < 9 && v >= ivCuts[k]) k++; ivBin[q] = k; }
  const ivRate = TARGETS.map((_, t) => {
    const nT = new Float64Array(11), kT = new Float64Array(11), nE = new Float64Array(11), kE = new Float64Array(11);
    for (let q = 0; q < NR; q++) { if (inTrain(q, t)) { nT[ivBin[q]]++; kT[ivBin[q]] += Y[t][q]; } else if (inTest(q, t)) { nE[ivBin[q]]++; kE[ivBin[q]] += Y[t][q]; } }
    return { tr: Array.from(nT, (n, b) => (n ? kT[b] / n : 0)), te: Array.from(nE, (n, b) => (n ? kE[b] / n : 0)) };
  });

  /* ── single features ── */
  const featInfo = [];
  const singles = [];
  let mTests = 0;
  for (let f = 0; f < NF; f++) {
    const x = X[f], fd = FEATS[f];
    const tr = [];
    for (let q = 0; q < NR; q++) if (isTrain[q] && usable[q] && Number.isFinite(x[q])) tr.push(x[q]);
    const trS = Float64Array.from(tr).sort();
    let cov = 0, covTe = 0; for (let q = 0; q < NR; q++) if (usable[q] && Number.isFinite(x[q])) { if (isTrain[q]) cov++; else covTe++; }
    const lo = fd.bin ? NaN : quantile(trS, 0.1), hi = fd.bin ? 1 : quantile(trS, 0.9);
    featInfo.push({ k: fd.k, group: fd.g, formula: fd.f, binary: !!fd.bin, afterClose: !!fd.ac, inModel: !fd.ac && !fd.cal && !fd.noModel, trainCoverage: nTrainRows ? cov / nTrainRows : null,
      testCoverage: nTestRows ? covTe / nTestRows : null, cutLow10: r4(lo), cutHigh90: r4(hi), trainMedian: r4(quantile(trS, 0.5)) });
    const tails = fd.bin ? ['top'] : ['top', 'bottom'];
    const inTail = (v, tail) => (tail === 'top' ? (fd.bin ? v === 1 : v >= hi) : v <= lo);
    for (let t = 0; t < TN; t++) {
      const y = Y[t], rtr = ivRate[t].tr, rte = ivRate[t].te;
      const trC = { n: 0, k: 0, top: [0, 0, 0], bottom: [0, 0, 0] };
      const Nd = new Float64Array(nD), Kd = new Float64Array(nD), Ntd = new Float64Array(nD), Ktd = new Float64Array(nD), Etd = new Float64Array(nD),
        Nbd = new Float64Array(nD), Kbd = new Float64Array(nD), Ebd = new Float64Array(nD);
      for (let q = 0; q < NR; q++) {
        const v = x[q]; if (!Number.isFinite(v)) continue;
        if (inTrain(q, t)) {
          trC.n++; trC.k += y[q];
          if (inTail(v, 'top')) { trC.top[0]++; trC.top[1] += y[q]; trC.top[2] += rtr[ivBin[q]]; }
          if (!fd.bin && inTail(v, 'bottom')) { trC.bottom[0]++; trC.bottom[1] += y[q]; trC.bottom[2] += rtr[ivBin[q]]; }
        } else if (inTest(q, t)) {
          const p = dPos[rDay[q]];
          Nd[p]++; Kd[p] += y[q];
          if (inTail(v, 'top')) { Ntd[p]++; Ktd[p] += y[q]; Etd[p] += rte[ivBin[q]]; }
          if (!fd.bin && inTail(v, 'bottom')) { Nbd[p]++; Kbd[p] += y[q]; Ebd[p] += rte[ivBin[q]]; }
        }
      }
      const tot = (a) => { let s = 0; for (let p = 0; p < nD; p++) s += a[p]; return s; };
      const Nn = tot(Nd), Kk = tot(Kd);
      const lift = (kt, nt, k, n) => (nt > 0 && k > 0 && n > 0 ? (kt / nt) / (k / n) : NaN);
      const lnLiftC = (kt, nt, k, n) => (n > 0 && k > 0 ? Math.log(((kt + 0.5) / (nt + 1)) / (k / n)) : NaN);
      for (const tail of tails) {
        mTests++;
        const trT = trC[tail];
        const [aN, aK, aE] = tail === 'top' ? [Ntd, Ktd, Etd] : [Nbd, Kbd, Ebd];
        const teN = tot(aN), teK = tot(aK), teE = tot(aE);
        let cis = null, ivCis = null, se = {}, z = NaN;
        const lnObs = lnLiftC(teK, teN, Kk, Nn);
        if (Nn > 0 && Kk > 0) {
          const [bl, bln, biv] = bootDays([aK, aN, Kd, Nd, aE], [(s) => lift(s[0], s[1], s[2], s[3]), (s) => lnLiftC(s[0], s[1], s[2], s[3]), (s) => (s[4] > 0 ? s[0] / s[4] : NaN)]);
          cis = ciBy(bl); ivCis = ciBy(biv);
          for (const Lb of BLOCKS) se[Lb] = sdF(bln[Lb]);
          const seMax = Math.max(...BLOCKS.map((Lb) => (Number.isFinite(se[Lb]) ? se[Lb] : -1)));
          z = Number.isFinite(lnObs) && seMax > 0 ? lnObs / seMax : NaN;
        }
        singles.push({ feature: fd.k, target: TARGETS[t].k, tail, afterClose: !!fd.ac, loose: !!fd.loose, sensitivity: !!fd.sens,
          eligible: !(fd.ac && TARGETS[t].k !== 'E4') && !fd.loose && !fd.sens,
          train: { n: trC.n, events: trC.k, base: trC.n ? trC.k / trC.n : null, tailN: trT[0], tailEvents: trT[1], tailShare: trC.n ? trT[0] / trC.n : null,
            lift: lift(trT[1], trT[0], trC.k, trC.n), ivAdjLift: trT[2] > 0 ? trT[1] / trT[2] : NaN },
          test: { n: Nn, events: Kk, base: Nn ? Kk / Nn : null, tailN: teN, tailEvents: teK, tailShare: Nn ? teN / Nn : null, lift: lift(teK, teN, Kk, Nn),
            ci95: cis, se, z, ivAdjLift: teE > 0 ? teK / teE : NaN, ivAdjCi95: ivCis } });
      }
    }
  }
  const bonfAlpha = 0.05 / mTests, zCrit = V.normInv(1 - bonfAlpha / 2);
  for (const s of singles) {
    const te = s.test;
    s.pass = !!(s.eligible && te.tailEvents >= MIN_TAIL_EVENTS && te.lift >= 1.5 && te.ci95 && allCiAbove(te.ci95, 1) && s.train.lift > 1 && te.z >= zCrit);
  }
  const sFind = (feat, tg, tail) => singles.find((s) => s.feature === feat && s.target === tg && s.tail === tail);
  const qualTxt = (s) => { const e3 = sFind(s.feature, 'E3', s.tail); return `${s.feature}:${s.tail} lift ${fx(s.test.lift)} | IV-adj ${fx(s.test.ivAdjLift)} ${s.test.ivAdjCi95 ? ciTxt(s.test.ivAdjCi95) : ''} | E3 lift ${e3 ? fx(e3.test.lift) : 'n/a'}${e3 && e3.pass ? ' (E3 PASS)' : ''}`; };

  /* ── combined score: L2 logistic on train-quantile ranks ── */
  const rankers = X.map((x) => {
    const tr = []; for (let q = 0; q < NR; q++) if (isTrain[q] && usable[q] && Number.isFinite(x[q])) tr.push(x[q]);
    const s = Float64Array.from(tr).sort();
    return (v) => (Number.isFinite(v) && s.length ? (lowerBound(s, v) + upperBound(s, v)) / 2 / s.length : NaN);
  });
  const rankCache = X.map(() => null);
  const rankOf = (f) => { if (!rankCache[f]) { const r = new Float64Array(NR); for (let q = 0; q < NR; q++) r[q] = rankers[f](X[f][q]); rankCache[f] = r; } return rankCache[f]; };
  function design(featIdx, rows) {
    const d = 1 + 2 * featIdx.length, M = new Float32Array(rows.length * d);
    const rk = featIdx.map(rankOf);
    for (let a = 0; a < rows.length; a++) {
      const q = rows[a], o = a * d; M[o] = 1;
      for (let j = 0; j < featIdx.length; j++) { const v = rk[j][q]; if (Number.isFinite(v)) { M[o + 1 + 2 * j] = v; M[o + 2 + 2 * j] = 0; } else { M[o + 1 + 2 * j] = 0.5; M[o + 2 + 2 * j] = 1; } }
    }
    return { M, d };
  }
  function fitLogit(M, d, y, n) {
    const w = new Float64Array(d);
    let iters = 0;
    for (let it = 0; it < 40; it++) {
      iters = it + 1;
      const g = new Float64Array(d), Hm = new Float64Array(d * d);
      for (let a = 0; a < n; a++) {
        const o = a * d; let z = 0; for (let j = 0; j < d; j++) z += w[j] * M[o + j];
        const p = 1 / (1 + Math.exp(-z)), e = p - y[a], s = p * (1 - p);
        for (let j = 0; j < d; j++) { const xj = M[o + j]; if (xj === 0) continue; g[j] += e * xj; const sx = s * xj; for (let k = 0; k <= j; k++) Hm[j * d + k] += sx * M[o + k]; }
      }
      for (let j = 0; j < d; j++) { g[j] /= n; for (let k = 0; k <= j; k++) { Hm[j * d + k] /= n; Hm[k * d + j] = Hm[j * d + k]; } }
      for (let j = 1; j < d; j++) { g[j] += LAMBDA * w[j]; Hm[j * d + j] += LAMBDA; }
      Hm[0] += 1e-10;
      const L = new Float64Array(d * d);       // Cholesky
      for (let j = 0; j < d; j++) {
        let sum = Hm[j * d + j]; for (let k = 0; k < j; k++) sum -= L[j * d + k] ** 2;
        L[j * d + j] = Math.sqrt(Math.max(sum, 1e-14));
        for (let i2 = j + 1; i2 < d; i2++) { let s2 = Hm[i2 * d + j]; for (let k = 0; k < j; k++) s2 -= L[i2 * d + k] * L[j * d + k]; L[i2 * d + j] = s2 / L[j * d + j]; }
      }
      const zz = new Float64Array(d), step = new Float64Array(d);
      for (let j = 0; j < d; j++) { let s2 = g[j]; for (let k = 0; k < j; k++) s2 -= L[j * d + k] * zz[k]; zz[j] = s2 / L[j * d + j]; }
      for (let j = d - 1; j >= 0; j--) { let s2 = zz[j]; for (let k = j + 1; k < d; k++) s2 -= L[k * d + j] * step[k]; step[j] = s2 / L[j * d + j]; }
      let mx = 0; for (let j = 0; j < d; j++) { w[j] -= step[j]; mx = Math.max(mx, Math.abs(step[j])); }
      if (mx < 1e-8) break;
    }
    return { w, iters };
  }
  function score(M, d, w, n) { const out = new Float64Array(n); for (let a = 0; a < n; a++) { const o = a * d; let z = 0; for (let j = 0; j < d; j++) z += w[j] * M[o + j]; out[a] = 1 / (1 + Math.exp(-z)); } return out; }
  function aucPooled(sc, y) {
    const order = Array.from(sc.keys()).sort((a, b) => sc[a] - sc[b]);
    let negBelow = 0, numr = 0, P = 0, Nn = 0, k = 0;
    while (k < order.length) {
      const s0 = sc[order[k]]; let wp = 0, wn = 0, k2 = k;
      while (k2 < order.length && sc[order[k2]] === s0) { if (y[order[k2]]) wp++; else wn++; k2++; }
      numr += wp * (negBelow + 0.5 * wn); negBelow += wn; P += wp; Nn += wn; k = k2;
    }
    return P > 0 && Nn > 0 ? numr / (P * Nn) : NaN;
  }
  /* within-day AUC: concordant pairs counted only between rows of the same day. keys[a] = day of local row a */
  function withinDay(sc, y, keys, nKeys) {
    const groups = new Map();
    for (let a = 0; a < sc.length; a++) { let g = groups.get(keys[a]); if (!g) { g = []; groups.set(keys[a], g); } g.push(a); }
    const num = new Float64Array(nKeys), den = new Float64Array(nKeys);
    let sNum = 0, sDen = 0;
    for (const [key, g] of groups) {
      g.sort((a, b) => sc[a] - sc[b]);
      let negBelow = 0, nm = 0, P = 0, Nn = 0, k = 0;
      while (k < g.length) {
        const s0 = sc[g[k]]; let wp = 0, wn = 0, k2 = k;
        while (k2 < g.length && sc[g[k2]] === s0) { if (y[g[k2]]) wp++; else wn++; k2++; }
        nm += wp * (negBelow + 0.5 * wn); negBelow += wn; P += wp; Nn += wn; k = k2;
      }
      if (key >= 0 && key < nKeys) { num[key] = nm; den[key] = P * Nn; }
      sNum += nm; sDen += P * Nn;
    }
    return { num, den, auc: sDen > 0 ? sNum / sDen : NaN };
  }

  function runModel(name, featIdx, tKey) {
    const t = TI[tKey];
    const trRows = [], teRows = [];
    for (let q = 0; q < NR; q++) { if (inTrain(q, t)) trRows.push(q); else if (inTest(q, t)) teRows.push(q); }
    const res = { name, target: tKey, features: featIdx.map((f) => FK[f]), nTrain: trRows.length, nTest: teRows.length };
    if (!trRows.length) { res.error = 'no train rows'; return res; }
    const yTr = Uint8Array.from(trRows, (q) => Y[t][q]), yTe = Uint8Array.from(teRows, (q) => Y[t][q]);
    const A = design(featIdx, trRows);
    const tf = Date.now();
    const { w, iters } = fitLogit(A.M, A.d, yTr, trRows.length);
    res.fitSeconds = (Date.now() - tf) / 1000; res.newtonIters = iters; res.lambda = LAMBDA;
    res.coefficients = [{ term: 'intercept', coef: r4(w[0]) }];
    featIdx.forEach((f, j) => res.coefficients.push({ term: FK[f], coefRank: r4(w[1 + 2 * j]), coefMissing: r4(w[2 + 2 * j]) }));
    const sTr = score(A.M, A.d, w, trRows.length);
    A.M = null;
    res.trainAUCwithinDay = r4(withinDay(sTr, yTr, Int32Array.from(trRows, (q) => rDay[q]), 0).auc);
    res.trainAUCpooled = r4(aucPooled(sTr, yTr));
    const sTrSorted = Float64Array.from(sTr).sort();
    const cuts = []; for (let k = 1; k < 10; k++) cuts.push(quantile(sTrSorted, k / 10));
    const decOf = (s) => { let k = 0; while (k < 9 && s >= cuts[k]) k++; return k; };
    const calib = (sc, y) => { const b = Array.from({ length: 10 }, () => ({ n: 0, p: 0, e: 0 })); for (let a = 0; a < sc.length; a++) { const k = decOf(sc[a]); b[k].n++; b[k].p += sc[a]; b[k].e += y[a]; } return b.map((x, k) => ({ decile: k + 1, n: x.n, meanPred: x.n ? r4(x.p / x.n) : null, observed: x.n ? r4(x.e / x.n) : null })); };
    res.trainCalibration = calib(sTr, yTr);
    res.topDecileCut = r4(cuts[8]);
    res.w = w; res.cuts = cuts; res.featIdx = featIdx;
    if (!teRows.length) { res.testAUCwithinDay = null; res.note = 'empty test set'; return res; }
    const B2 = design(featIdx, teRows);
    const sTe = score(B2.M, B2.d, w, teRows.length);
    B2.M = null;
    const dposTe = Int32Array.from(teRows, (q) => dPos[rDay[q]]);
    const wd = withinDay(sTe, yTe, dposTe, nD);
    res.testAUCwithinDay = r4(wd.auc);
    const bw = bootDays([wd.num, wd.den], (s) => (s[1] > 0 ? s[0] / s[1] : NaN));
    res.testAUCwithinDayCi95 = Object.fromEntries(BLOCKS.map((Lb) => [Lb, ci95(bw[Lb]).map(r4)]));
    res.testAUCpooled = r4(aucPooled(sTe, yTe));
    res.testCalibration = calib(sTe, yTe);
    res._te = { rows: teRows, s: sTe, y: yTe, dpos: dposTe, wd };
    return res;
  }

  const modelFeat = FEATS.map((f, i) => i).filter((i) => !FEATS[i].ac && !FEATS[i].cal && !FEATS[i].noModel);
  const allFeat = FEATS.map((f, i) => i).filter((i) => !FEATS[i].cal && !FEATS[i].noModel);
  console.log(`fitting models (${NR} stock-days)...`);
  const mFull = runModel('full (all §4 features except after-close delivery and impliedMove)', modelFeat, 'E1');
  const mIV = runModel('IV-only (atmIV)', [FI.atmIV], 'E1');
  const mE4 = runModel('secondary E4 model (all features incl. delivery, except impliedMove)', allFeat, 'E4');

  /* precision@5, top decile, straddles (test only) */
  const op = { nTestDays: nD };
  if (mFull._te && mFull._te.rows.length) {
    const te = mFull._te, byDay = new Map();
    te.rows.forEach((q, a) => { const p = te.dpos[a]; if (!byDay.has(p)) byDay.set(p, []); byDay.get(p).push(a); });
    const hits = new Float64Array(nD), flags = new Float64Array(nD), nAll = new Float64Array(nD), kAll = new Float64Array(nD);
    const top5 = new Uint8Array(te.rows.length), topDec = new Uint8Array(te.rows.length);
    const thr = mFull.cuts[8];
    for (const [p, list] of byDay) {
      list.sort((a, b) => te.s[b] - te.s[a]);
      for (let k = 0; k < list.length; k++) { const a = list[k]; nAll[p]++; kAll[p] += te.y[a]; if (k < 5) { top5[a] = 1; flags[p]++; hits[p] += te.y[a]; } if (te.s[a] >= thr) topDec[a] = 1; }
    }
    const sumA = (a) => a.reduce((s, x) => s + x, 0);
    const base = sumA(kAll) / sumA(nAll);
    const p5stat = (s) => (s[1] && s[2] && s[3] ? (s[0] / s[1]) / (s[2] / s[3]) : NaN);
    /* (A) rank among rows whose t+1 target exists */
    const precA = sumA(hits) / sumA(flags);
    const bA = bootDays([hits, flags, kAll, nAll], p5stat);
    op.precisionAt5 = { version: 'A: rank among rows with a t+1 target', flagged: sumA(flags), hits: sumA(hits), precision: r4(precA), baseRate: r4(base), ratio: r4(precA / base),
      ratioCi95: Object.fromEntries(BLOCKS.map((Lb) => [Lb, ci95(bA[Lb]).map(r4)])) };
    /* (B) rank ALL stocks of day t (rows without a t+1 target included in the ranking) */
    const allRows = []; for (let q = 0; q < NR; q++) if (isTest[q] && dPos[rDay[q]] >= 0) allRows.push(q);
    const BB = design(mFull.featIdx, allRows), sAll = score(BB.M, BB.d, mFull.w, allRows.length); BB.M = null;
    const byDayB = new Map(); allRows.forEach((q, a) => { const p = dPos[rDay[q]]; if (!byDayB.has(p)) byDayB.set(p, []); byDayB.get(p).push(a); });
    const hB = new Float64Array(nD), fB = new Float64Array(nD), fBall = new Float64Array(nD);
    let flaggedNoTarget = 0;
    const t1 = TI.E1;
    for (const [p, list] of byDayB) {
      list.sort((a, b) => sAll[b] - sAll[a]);
      for (let k = 0; k < Math.min(5, list.length); k++) { const q = allRows[list[k]]; fBall[p]++; if (inTest(q, t1)) { fB[p]++; hB[p] += Y[t1][q]; } else flaggedNoTarget++; }
    }
    const precB = sumA(hB) / sumA(fB), precBc = sumA(hB) / sumA(fBall);
    const bB = bootDays([hB, fB, kAll, nAll], p5stat), bBc = bootDays([hB, fBall, kAll, nAll], p5stat);
    op.precisionAt5B = { version: 'B: rank ALL stocks of day t', flaggedAll: sumA(fBall), flaggedWithTarget: sumA(fB), flaggedWithoutTarget: flaggedNoTarget, hits: sumA(hB),
      precision: r4(precB), ratio: r4(precB / base), ratioCi95: Object.fromEntries(BLOCKS.map((Lb) => [Lb, ci95(bB[Lb]).map(r4)])),
      conservative_missingAsMiss: { precision: r4(precBc), ratio: r4(precBc / base), ratioCi95: Object.fromEntries(BLOCKS.map((Lb) => [Lb, ci95(bBc[Lb]).map(r4)])) } };
    let tdN = 0, tdK = 0; for (let a = 0; a < te.rows.length; a++) if (topDec[a]) { tdN++; tdK += te.y[a]; }
    op.topDecile = { n: tdN, events: tdK, rate: tdN ? r4(tdK / tdN) : null, lift: tdN && base ? r4((tdK / tdN) / base) : null };
    /* IV-only vs full: WITHIN-DAY AUC difference on the same resamples (same rows, same day weights) */
    if (mIV._te) {
      const a = mFull._te.wd, b = mIV._te.wd;
      const bd = bootDays([a.num, a.den, b.num, b.den], (s) => (s[1] > 0 && s[3] > 0 ? s[0] / s[1] - s[2] / s[3] : NaN));
      op.aucFullMinusIV = { withinDayDiff: r4(a.auc - b.auc), ci95: Object.fromEntries(BLOCKS.map((Lb) => [Lb, ci95(bd[Lb]).map(r4)])),
        pooledDiff: r4(mFull.testAUCpooled - mIV.testAUCpooled) };
    }
    /* straddles */
    const groups = { all: () => true, top5: (a) => top5[a] === 1, topDecile: (a) => topDec[a] === 1, notTop5: (a) => top5[a] === 0, notTopDecile: (a) => topDec[a] === 0 };
    const VERS = {
      open: { label: 'TRADABLE (primary): buy at t+1 OPEN print, sell at t+1 close', val: (q) => (rOpenSt[q] === 0 ? rOpenExit[q] / rOpenEntry[q] - 1 : NaN) },
      closeCC: { label: 'docs/191 as written: close t -> close t+1, complete cases (UPPER BOUND, NOT TRADABLE: the signal needs the evening bhavcopy)', val: (q) => (rExitSt[q] === 0 ? rExit[q] / rEntry[q] - 1 : NaN) },
      closeLB: { label: 'close t -> close t+1, missing/thin exit legs at INTRINSIC (lower bound of the range)', val: (q) => (rExitSt[q] >= 0 && rExitSt[q] <= 2 && Number.isFinite(rExitLB[q]) ? rExitLB[q] / rEntry[q] - 1 : NaN) },
      closeUB: { label: 'close t -> close t+1, missing/thin exit legs repriced at entry IV (upper bound of the range)', val: (q) => (rExitSt[q] >= 0 && rExitSt[q] <= 2 && Number.isFinite(rExitUB[q]) ? rExitUB[q] / rEntry[q] - 1 : NaN) },
    };
    const strad = { versions: Object.fromEntries(Object.entries(VERS).map(([k, v]) => [k, v.label])) };
    const gboot = {};
    for (const [g, fn] of Object.entries(groups)) {
      const why = { flaggedRows: 0, noEntry: 0, entryLegBelow25: 0, exitLegMissingOrThin: 0, exitStrikeNotInFile: 0, noExitFile: 0, corporateActionAtExit: 0, closeComplete: 0, openNotTradedAtT1: 0, openTraded: 0,
        e1EventsWithEntry: 0, e1EventsExitMissing: 0, nonEventsWithEntry: 0, nonEventsExitMissing: 0 };
      const perV = {};
      for (const vk of Object.keys(VERS)) perV[vk] = { sum: new Float64Array(nD), c: new Float64Array(nD), byLiq: LIQ_BUCKETS.map(() => [0, 0]) };
      for (let a = 0; a < te.rows.length; a++) {
        if (!fn(a)) continue;
        const q = te.rows[a], p = te.dpos[a]; why.flaggedRows++;
        const stt = rExitSt[q];
        if (stt === -1) { why.noEntry++; continue; }
        if (stt === -2) { why.entryLegBelow25++; continue; }
        if (stt === 3) { why.noExitFile++; continue; }
        if (stt === 4) { why.corporateActionAtExit++; continue; }
        if (te.y[a]) { why.e1EventsWithEntry++; if (stt !== 0) why.e1EventsExitMissing++; } else { why.nonEventsWithEntry++; if (stt !== 0) why.nonEventsExitMissing++; }
        if (stt === 0) why.closeComplete++; else if (stt === 1) why.exitLegMissingOrThin++; else if (stt === 2) why.exitStrikeNotInFile++;
        if (rOpenSt[q] === 0) why.openTraded++; else if (rOpenSt[q] === 5) why.openNotTradedAtT1++;
        const lb = LIQ_BUCKETS.findIndex(([l, h]) => rLiq[q] >= l && rLiq[q] < h);
        for (const [vk, v] of Object.entries(VERS)) {
          const r = v.val(q); if (!Number.isFinite(r)) continue;
          perV[vk].sum[p] += r; perV[vk].c[p]++;
          if (lb >= 0) { perV[vk].byLiq[lb][0] += r; perV[vk].byLiq[lb][1]++; }
        }
      }
      const out = { counts: why };
      gboot[g] = {};
      for (const vk of Object.keys(VERS)) {
        const { sum, c, byLiq } = perV[vk];
        let S = 0, C = 0; for (let p = 0; p < nD; p++) { S += sum[p]; C += c[p]; }
        const m = C ? S / C : NaN;
        const bt = bootDays([sum, c], (s) => (s[1] ? s[0] / s[1] : NaN));
        gboot[g][vk] = bt;
        const cis = ciBy(bt);
        const net = (sign, cc) => ({ mean: r4(sign * m - cc / 100), ci95: Object.fromEntries(BLOCKS.map((Lb) => [Lb, sign > 0 ? [r4(cis[Lb][0] - cc / 100), r4(cis[Lb][1] - cc / 100)] : [r4(-cis[Lb][1] - cc / 100), r4(-cis[Lb][0] - cc / 100)]])) });
        out[vk] = { n: C, longGrossMean: r4(m), longGrossCi95: Object.fromEntries(BLOCKS.map((Lb) => [Lb, cis[Lb].map(r4)])),
          long: Object.fromEntries(COSTS.map((cc) => [`net${cc}`, net(1, cc)])), short: Object.fromEntries(COSTS.map((cc) => [`net${cc}`, net(-1, cc)])),
          byEntryLiquidity: LIQ_BUCKETS.map(([l, h], k) => ({ minLegContracts: `${l}-${h === Infinity ? 'inf' : h - 1}`, n: byLiq[k][1], longGrossMean: byLiq[k][1] ? r4(byLiq[k][0] / byLiq[k][1]) : null })) };
      }
      strad[g] = out;
    }
    const diffCi = (g1, g2, vk) => Object.fromEntries(BLOCKS.map((Lb) => [Lb, ci95(gboot[g1][vk][Lb].map((x, b) => x - gboot[g2][vk][Lb][b])).map(r4)]));
    strad.top5MinusAll = Object.fromEntries(['open', 'closeLB'].map((vk) => [vk, { gross: r4(strad.top5[vk].longGrossMean - strad.all[vk].longGrossMean), ci95: diffCi('top5', 'all', vk) }]));
    strad.topDecileMinusAll = Object.fromEntries(['open', 'closeLB'].map((vk) => [vk, { gross: r4(strad.topDecile[vk].longGrossMean - strad.all[vk].longGrossMean), ci95: diffCi('topDecile', 'all', vk) }]));
    /* seller mirror: short on UNFLAGGED minus short on FLAGGED = long(flagged) - long(unflagged); positive = avoiding flagged names helps the seller */
    strad.sellerMirror = { note: 'short straddle on unflagged minus short on flagged (= long flagged - long unflagged); positive = avoiding the flagged names helps a seller; close-t version on the UPPER bound (worst case for the short)' };
    for (const [fl, nf] of [['topDecile', 'notTopDecile'], ['top5', 'notTop5']]) for (const vk of ['closeUB', 'open']) {
      strad.sellerMirror[`${fl}_${vk}`] = { diff: r4(strad[fl][vk].longGrossMean - strad[nf][vk].longGrossMean), ci95: diffCi(fl, nf, vk) };
    }
    op.straddles = strad;
  }

  /* ── gates (docs/191 §6) ── */
  const gates = [];
  const emptyTest = nD === 0;
  const NE = 'NOT EVALUABLE (empty test set)';
  const bestE1 = singles.filter((s) => s.target === 'E1' && s.eligible && Number.isFinite(s.test.lift)).sort((a, b) => b.test.lift - a.test.lift).slice(0, 3);
  for (const tg of TARGETS) {
    const list = singles.filter((s) => s.target === tg.k && s.eligible);
    const passed = list.filter((s) => s.pass);
    gates.push({ gate: `single feature detects ${tg.k}`, verdict: emptyTest ? NE : passed.length ? 'PASS' : 'FAIL',
      detail: emptyTest ? '' : passed.length ? passed.map((s) => `${s.feature}:${s.tail}`).join(', ') : `0 of ${list.length} eligible tails`,
      qualifier: emptyTest ? '' : (passed.length ? passed : tg.k === 'E1' ? bestE1 : []).map(qualTxt).join(' || ') });
  }
  const anySingle = singles.some((s) => s.pass);
  gates.push({ gate: 'single feature detects (any eligible feature x tail x target)', verdict: emptyTest ? NE : anySingle ? 'PASS' : 'FAIL', detail: `Bonferroni m = ${mTests}, alpha/m = ${bonfAlpha.toExponential(2)}, z* = ${zCrit.toFixed(2)}; >= ${MIN_TAIL_EVENTS} test events; CI > 1 under blocks ${BLOCKS.join(' and ')}` });
  const aucOk = fin(mFull.testAUCwithinDay) && mFull.testAUCwithinDay >= 0.65;
  const aucQual = op.aucFullMinusIV ? `IV-only within-day AUC ${fx(mIV.testAUCwithinDay, 4)}; full minus IV-only ${fx(op.aucFullMinusIV.withinDayDiff, 4)} ${ciTxt(op.aucFullMinusIV.ci95, (v) => fx(v, 4))}` : '';
  gates.push({ gate: 'combined score: test WITHIN-DAY AUC(E1) >= 0.65', verdict: emptyTest ? NE : aucOk ? 'PASS' : 'FAIL',
    detail: emptyTest ? '' : `within-day AUC ${fx(mFull.testAUCwithinDay, 4)} ${ciTxt(mFull.testAUCwithinDayCi95 || {}, (v) => fx(v, 4))}; pooled (secondary) ${fx(mFull.testAUCpooled, 4)}`, qualifier: aucQual });
  const p5 = op.precisionAt5, p5B = op.precisionAt5B;
  const p5Ok = !!(p5 && p5.ratio >= 2 && allCiAbove(p5.ratioCi95, 1)), p5BOk = !!(p5B && p5B.ratio >= 2 && allCiAbove(p5B.ratioCi95, 1));
  gates.push({ gate: 'combined score: precision@5 >= 2x base, CI excludes 1x (A: rows with a target)', verdict: emptyTest ? NE : p5Ok ? 'PASS' : 'FAIL', detail: p5 ? `prec ${pct(p5.precision)} vs base ${pct(p5.baseRate)} = ${fx(p5.ratio)}x ${ciTxt(p5.ratioCi95)}` : '' });
  gates.push({ gate: 'combined score: precision@5 >= 2x base, CI excludes 1x (B: all stocks of day t ranked)', verdict: emptyTest ? NE : p5BOk ? 'PASS' : 'FAIL', detail: p5B ? `prec ${pct(p5B.precision)} = ${fx(p5B.ratio)}x ${ciTxt(p5B.ratioCi95)}; flagged without t+1 ${p5B.flaggedWithoutTarget} (as misses: ${fx(p5B.conservative_missingAsMiss.ratio)}x)` : '' });
  gates.push({ gate: 'combined score DETECTS (within-day AUC, p@5 A and B)', verdict: emptyTest ? NE : aucOk && p5Ok && p5BOk ? 'PASS' : 'FAIL', detail: '', qualifier: aucQual });
  const payOne = (g, vk) => { const s = op.straddles && op.straddles[g] && op.straddles[g][vk]; if (!s) return { ok: false, txt: `${vk} n/a` }; const n4 = s.long.net4; return { ok: !!(n4.mean > 0 && allCiAbove(n4.ci95, 0)), txt: `${vk} ${pct(n4.mean)} ${ciTxt(n4.ci95, pct)} n ${s.n}` }; };
  const payLine = (g) => { const parts = ['open', 'closeCC', 'closeLB'].map((vk) => payOne(g, vk)); return { ok: parts.every((x) => x.ok), detail: 'long straddle net of 4%: ' + parts.map((x) => `${x.txt}${x.ok ? ' ok' : ' FAIL'}`).join('; ') }; };
  const pay5 = payLine('top5'), payD = payLine('topDecile');
  gates.push({ gate: 'PAYS: flagged top-5 long straddle > 0 after 4%, CI > 0 (tradable AND close-t as written AND close-t lower bound)', verdict: emptyTest ? NE : pay5.ok ? 'PASS' : 'FAIL', detail: pay5.detail });
  gates.push({ gate: 'PAYS: flagged top-decile long straddle > 0 after 4%, CI > 0 (same three)', verdict: emptyTest ? NE : payD.ok ? 'PASS' : 'FAIL', detail: payD.detail });
  gates.push({ gate: 'PAYS (both flag definitions)', verdict: emptyTest ? NE : pay5.ok && payD.ok ? 'PASS' : 'FAIL', detail: '' });
  if (cal) {
    const sl = singles.filter((s) => s.feature === 'calStrict');
    gates.push({ gate: 'S4 board-meeting calendar (strict, t+1 = meetingDate) detects', verdict: emptyTest ? NE : sl.some((s) => s.pass) ? 'PASS' : 'FAIL', detail: sl.filter((s) => s.pass).map((s) => s.target).join(', '),
      qualifier: emptyTest ? '' : sl.filter((s) => s.target === 'E1').map(qualTxt).join('') });
  } else gates.push({ gate: 'S4 board-meeting calendar', verdict: 'S4 not answerable here', detail: 'bt-data/board-meetings.json is absent' });

  /* futVolRatio roll diagnostic (train): share of top-decile rows in the 0-4 sessions-to-expiry bucket, old vs new definition */
  const rollDiag = (() => {
    const share = (vals) => { const tr = []; for (let q = 0; q < NR; q++) if (isTrain[q] && usable[q] && Number.isFinite(vals[q]) && rFvb[q] >= 0) tr.push(q);
      if (!tr.length) return null; const s = Float64Array.from(tr, (q) => vals[q]).sort(), cut = quantile(s, 0.9);
      let n = 0, k = 0; for (const q of tr) if (vals[q] >= cut) { n++; if (rFvb[q] === 0) k++; } return n ? k / n : null; };
    let nb = 0, kb = 0; for (let q = 0; q < NR; q++) if (isTrain[q] && usable[q] && rFvb[q] >= 0) { nb++; if (rFvb[q] === 0) kb++; }
    return { baseShareInLast5Sessions: nb ? r4(kb / nb) : null, oldTopDecileShare: r4(share(rFvOld)), newTopDecileShare: r4(share(X[FI.futVolRatio])) };
  })();

  /* ── print ── */
  const L = (s = '') => console.log(s);
  L(`\nrows: ${NR} stock-days (${syms.length} stocks); usable (t+1 present): train ${nTrainRows}, test ${nTestRows}; test days ${nD}`);
  L(`dropped: next equity file missing ${drops.nextEqFileMissing}, t->t+1 spans a removed/missing/unseen session ${drops.spansRemovedSession}, stock absent on t+1 ${drops.stockAbsentNextDay}, no defined return on t+1 (corporate action without factor) ${drops.noReturnNextDay}, end of data ${drops.endOfData}; E5 window incomplete ${drops.e5WindowIncomplete}; bad rows ${cnt.rowsBad}; equity days missing in calendar ${cnt.eqDaysMissing}; option files missing on equity days ${cnt.stkDaysMissing}; unseen-session days ${cnt.unseenSessionDays}; Muhurat removed ${muhuratRemoved.join(', ') || 'none in range'}`);
  L(`corporate actions: ${CA_KINDS.map((k) => `${k} ${caCount[k]}`).join(', ')}${cnt.caNoOptions ? ` (${cnt.caNoOptions} futOI without option confirmation)` : ''}; candidates rejected ${cnt.caCandidatesRejected}; Cq scaled (split/bonus) ${cnt.cqScaled}, not scaled (dividend/rights/demerger) ${cnt.cqNotScaled}`);
  L('  by year (factor kinds adjust the return; cancelled/earlyExpiry/ivCollapse/cashDist DROP the day; kept |r|>=10% audited):');
  for (const y of [...new Set([...Object.keys(caByYear), ...Object.keys(bigByYear)])].sort()) L(`    ${y}: ${CA_KINDS.map((k) => `${k} ${(caByYear[y] || {})[k] || 0}`).join(', ')}; kept |r|>=10% ${bigByYear[y] || 0}`);
  const big25 = bigKept.filter((b) => Math.abs(b.ret) >= 0.25);
  L(`  |return| >= 10% kept as real moves: ${bigKept.length} (>= 25%: ${big25.length}${big25.length ? ' — ' + big25.slice(0, 12).map((b) => `${b.day} ${b.sym} ${pct(b.ret, 1)}`).join(', ') + (big25.length > 12 ? ', ...' : '') : ''}); full list in the JSON`);
  L(`history resets ${cnt.resets}; stock-days with options ${cnt.optStockDays}, ATM straddle (legs >= ${LIQ}) ${cnt.atmFound}, ATM IV solved ${cnt.atmIV}, ATM dropped for a leg < ${LIQ} contracts ${cnt.atmThinOnly}; lot: stated vs OI-GCD agree ${cnt.lotStatedAgree} / disagree ${cnt.lotStatedDisagree}, option stock-days with an unknown lot ${cnt.lotUnknownStockDays}, futures lot carried forward ${cnt.futLotFallback}, unknown ${cnt.futLotUnknown}`);
  L(`futVolRatio roll check (train): share of rows within 0-4 sessions of the near expiry ${pct(rollDiag.baseShareInLast5Sessions)}; of the OLD top decile ${pct(rollDiag.oldTopDecileShare)}; of the NEW (roll-neutral) top decile ${pct(rollDiag.newTopDecileShare)}`);
  if (calStats) L(`S4 join: map ${calStats.mapSource}; coverage ${calStats.coverageSource}; usable rows ${calStats.usableRows}, renamed symbol rows ${calStats.rowsRenamed}, uncovered rows (missing in BOTH groups) ${calStats.rowsUncovered}; hits strict ${calStats.hitsStrict}, sensitivity ${calStats.hitsStrictNext}, loose ${calStats.hitsLoose}; t+1 meetings excluded as cancelled by 15:30 t ${calStats.excludedCancelled}, announced after 15:30 t (same evening) ${calStats.excludedAnnouncedAfterClose}`);
  if (unreadable.length) L(`unreadable files (treated as missing): ${unreadable.length} — ${unreadable.slice(0, 5).join(', ')}`);
  L('\nTARGETS (docs/191 §3) and base rates'); for (const t of TARGETS) { const b = baseRates[t.k]; L(`  ${t.k.padEnd(5)} ${t.f}\n        train ${b.train.events}/${b.train.n} = ${pct(b.train.rate)}   test ${b.test.events}/${b.test.n} = ${pct(b.test.rate)}`); }
  L('\nFEATURES (docs/191 §4), exact formulas.  Cp = cumulative price CA factor, Cq = cumulative split factor.  coverage train/test');
  for (const fi of featInfo) L(`  ${fi.k.padEnd(16)} [${fi.group}${fi.afterClose ? ', AFTER-CLOSE' : ''}${fi.inModel ? '' : ', not in model'}] ${fi.formula}   cov ${pct(fi.trainCoverage, 0)}/${pct(fi.testCoverage, 0)}  cuts p10 ${fi.cutLow10} p90 ${fi.cutHigh90}`);
  const table = (tk) => {
    L(`\nSINGLE FEATURES — ${tk}: top/bottom train decile (actual tail share shown).  CIs = circular block bootstrap ${BOOT} x blocks ${BLOCKS.join('/')}; z = log-lift / larger SE; z* ${zCrit.toFixed(2)} (Bonferroni m = ${mTests}); IV-adj = events / expected from own atmIV-decile rate`);
    L('  feature           tail    trShare trLift | teN     teEv  teShare teLift  CI(b5)          CI(b20)         z      IV-adj [b20 CI]        pass');
    for (const s of singles.filter((x) => x.target === tk)) {
      const te = s.test, c5 = te.ci95 && te.ci95[5], c20 = te.ci95 && te.ci95[20], iv20 = te.ivAdjCi95 && te.ivAdjCi95[20];
      L(`  ${s.feature.padEnd(17)} ${s.tail.padEnd(7)} ${pct(s.train.tailShare, 1).padStart(7)} ${fx(s.train.lift).padStart(6)} | ${String(te.tailN).padStart(7)} ${String(te.tailEvents).padStart(5)} ${pct(te.tailShare, 1).padStart(7)} ${fx(te.lift).padStart(6)}  ${ciS(c5).padEnd(15)} ${ciS(c20).padEnd(15)} ${fx(te.z).padStart(6)}  ${fx(te.ivAdjLift).padStart(5)} ${ciS(iv20).padEnd(14)}  ${s.pass ? 'PASS' : '-'}${s.afterClose ? ' (after-close)' : ''}${s.sensitivity ? ' (sensitivity)' : ''}${s.loose ? ' (loose)' : ''}${s.eligible && te.tailEvents < MIN_TAIL_EVENTS ? ' (<30 events)' : ''}${emptyTest ? `  [train IV-adj ${fx(s.train.ivAdjLift)}]` : ''}`);
    }
  };
  table('E1'); table('E3');
  L('\nSINGLE FEATURES — other targets: best eligible tails by test lift (train lift when the test set is empty)');
  for (const tg of TARGETS.filter((x) => x.k !== 'E1' && x.k !== 'E3')) {
    const l = singles.filter((s) => s.target === tg.k && s.eligible).sort((a, b) => (emptyTest ? (b.train.lift || 0) - (a.train.lift || 0) : (b.test.lift || 0) - (a.test.lift || 0))).slice(0, 4);
    L(`  ${tg.k.padEnd(5)} ` + l.map((s) => `${s.feature}:${s.tail} tr ${fx(s.train.lift)} te ${fx(s.test.lift)} (n ${s.test.tailN}, ev ${s.test.tailEvents}) ivAdj ${fx(s.test.ivAdjLift)}${s.pass ? ' PASS' : ''}`).join(' | '));
  }
  for (const m of [mFull, mIV, mE4]) {
    L(`\nMODEL ${m.name} -> ${m.target}: train n ${m.nTrain}, test n ${m.nTest}, Newton iters ${m.newtonIters}, lambda ${LAMBDA}`);
    if (m.error) { L('  ' + m.error); continue; }
    L(`  train AUC within-day ${fx(m.trainAUCwithinDay, 4)} (pooled ${fx(m.trainAUCpooled, 4)})   test AUC within-day ${fin(m.testAUCwithinDay) ? fx(m.testAUCwithinDay, 4) + ' ' + ciTxt(m.testAUCwithinDayCi95, (v) => fx(v, 4)) + ' (pooled ' + fx(m.testAUCpooled, 4) + ')' : 'n/a (' + (m.note || '') + ')'}`);
    if (m === mE4) continue;
    L('  coefficients (per full train-rank range; "miss" = coefficient on the missing flag):');
    L('    ' + m.coefficients.map((c) => (c.term === 'intercept' ? `intercept ${c.coef}` : `${c.term} ${c.coefRank}/${c.coefMissing}`)).join('; '));
    const calib = m.testCalibration || m.trainCalibration;
    L(`  calibration by train-score decile (${m.testCalibration ? 'test' : 'train'}) pred/obs: ` + calib.map((c) => `${c.decile}:${pct(c.meanPred, 1)}/${pct(c.observed, 1)}`).join(' '));
    L(`  note: lambda ${LAMBDA} is fixed in advance; with a rare event it shrinks coefficients toward 0, so under-prediction in the top deciles is partly shrinkage (ranking, i.e. AUC, is much less affected).`);
  }
  if (p5) {
    L(`\nOPERATOR: precision@5 (A) ${pct(p5.precision)} (${p5.hits}/${p5.flagged}) vs base ${pct(p5.baseRate)} = ${fx(p5.ratio)}x ${ciTxt(p5.ratioCi95)}`);
    L(`  precision@5 (B, all stocks ranked) ${pct(p5B.precision)} (${p5B.hits}/${p5B.flaggedWithTarget}) = ${fx(p5B.ratio)}x ${ciTxt(p5B.ratioCi95)}; flagged without t+1 ${p5B.flaggedWithoutTarget}; as misses ${pct(p5B.conservative_missingAsMiss.precision)} = ${fx(p5B.conservative_missingAsMiss.ratio)}x ${ciTxt(p5B.conservative_missingAsMiss.ratioCi95)}`);
    L(`  model top decile rate ${pct(op.topDecile.rate)} lift ${fx(op.topDecile.lift)} (n ${op.topDecile.n}, events ${op.topDecile.events})`);
    if (op.aucFullMinusIV) L(`  full minus IV-only within-day AUC ${fx(op.aucFullMinusIV.withinDayDiff, 4)} ${ciTxt(op.aucFullMinusIV.ci95, (v) => fx(v, 4))}; pooled diff ${fx(op.aucFullMinusIV.pooledDiff, 4)}`);
    const S = op.straddles;
    L('  ATM straddle (near expiry, legs >= 25 contracts at entry). Versions:');
    for (const [k, v] of Object.entries(S.versions)) L(`    ${k.padEnd(8)} ${v}`);
    L('  group / version: gross mean [b5][b20]; long net 2/4/6%; short net 2/4/6%; n');
    for (const g of ['all', 'top5', 'topDecile', 'notTop5', 'notTopDecile']) {
      const s = S[g], c = s.counts;
      L(`   ${g}: rows ${c.flaggedRows}, no entry ${c.noEntry}, entry leg < 25 ${c.entryLegBelow25}, no exit file ${c.noExitFile}, ex-date at exit ${c.corporateActionAtExit}; close exit complete ${c.closeComplete}, leg missing/thin ${c.exitLegMissingOrThin}, strike out of file ${c.exitStrikeNotInFile}; exit missing among E1 events ${c.e1EventsExitMissing}/${c.e1EventsWithEntry} vs non-events ${c.nonEventsExitMissing}/${c.nonEventsWithEntry}; open-entry traded ${c.openTraded}, not traded at t+1 ${c.openNotTradedAtT1}`);
      for (const vk of ['open', 'closeCC', 'closeLB', 'closeUB']) {
        const v = s[vk];
        L(`     ${vk.padEnd(8)} gross ${pct(v.longGrossMean)} ${ciTxt(v.longGrossCi95, pct)}  long ${COSTS.map((cc) => pct(v.long['net' + cc].mean)).join('/')}  short ${COSTS.map((cc) => pct(v.short['net' + cc].mean)).join('/')}  n ${v.n}   by entry liquidity: ${v.byEntryLiquidity.map((b) => `${b.minLegContracts} ${pct(b.longGrossMean)} (n ${b.n})`).join(', ')}`);
      }
    }
    for (const vk of ['open', 'closeLB']) L(`   ${vk}: top5 - all gross ${pct(S.top5MinusAll[vk].gross)} ${ciTxt(S.top5MinusAll[vk].ci95, pct)};  topDecile - all ${pct(S.topDecileMinusAll[vk].gross)} ${ciTxt(S.topDecileMinusAll[vk].ci95, pct)}`);
    L(`   seller mirror (short unflagged - short flagged; + = avoiding flagged helps): ` + Object.entries(S.sellerMirror).filter(([k]) => k !== 'note').map(([k, v]) => `${k} ${pct(v.diff)} ${ciTxt(v.ci95, pct)}`).join('; '));
  } else L('\nOPERATOR metrics: n/a (empty test set)');
  if (!cal) L('\nS4 not answerable here (bt-data/board-meetings.json absent)');
  L('\nGATES (docs/191 §6)'); for (const g of gates) { L(`  ${g.verdict.padEnd(6)}  ${g.gate}${g.detail ? '  — ' + g.detail : ''}`); if (g.qualifier) L(`          qualifier: ${g.qualifier}`); }
  L('\nDEVIATIONS from docs/191'); DEVIATIONS.forEach((d, k) => L(`  ${k + 1}. ${d}`));

  /* ── JSON ── */
  const strip = (m) => { const o = { ...m }; delete o._te; delete o.w; delete o.cuts; delete o.featIdx; return o; };
  const out = { builtAt: new Date().toISOString(), study: 'docs/191 primary (S1-stock-daily)', config: { START, SPLIT, MAX_DAY, BOOT, BLOCKS, SEED, LAMBDA, ATM_MAX, SKEW_TOL, GAP_RESET, COSTS, R, LIQ, MIN_TAIL_EVENTS, IVC_MIN, FP_MIN, CASH_PP, AUDIT_ABS, FV_WIN, FV_MIN, FV_NEAR, MUHURAT, MISSING_SESSIONS },
    calendar: { first: days[0], last: days[D - 1], days: D, testDays: nD, muhuratRemoved }, counts: { rows: NR, stocks: syms.length, trainUsable: nTrainRows, testUsable: nTestRows, drops, dropsByYear, ...cnt, corporateActions: caCount, corporateActionsByYear: caByYear, keptAbs10ByYear: bigByYear, unreadableFiles: unreadable },
    futVolRollCheck: rollDiag, s4Join: calStats,
    corporateActions: caLog, bigMovesKeptAsReal: bigKept,
    targets: TARGETS.map((t) => ({ ...t, ...baseRates[t.k] })), features: featInfo,
    bonferroni: { m: mTests, alphaPerTest: bonfAlpha, zCrit },
    singles: singles.map((s) => ({ ...s, train: { ...s.train, base: r4(s.train.base), tailShare: r4(s.train.tailShare), lift: r3(s.train.lift), ivAdjLift: r3(s.train.ivAdjLift) },
      test: { ...s.test, base: r4(s.test.base), tailShare: r4(s.test.tailShare), lift: r3(s.test.lift), z: r2(s.test.z), ivAdjLift: r3(s.test.ivAdjLift),
        se: Object.fromEntries(Object.entries(s.test.se).map(([k, v]) => [k, r4(v)])),
        ci95: s.test.ci95 ? Object.fromEntries(Object.entries(s.test.ci95).map(([k, v]) => [k, v.map(r3)])) : null,
        ivAdjCi95: s.test.ivAdjCi95 ? Object.fromEntries(Object.entries(s.test.ivAdjCi95).map(([k, v]) => [k, v.map(r3)])) : null } })),
    models: { full: strip(mFull), ivOnly: strip(mIV), e4Secondary: strip(mE4) }, operator: op, gates,
    s4: cal ? 'board-meetings.json present: calStrict (gated) / calStrictNext (sensitivity) / calLoose evaluated' : 'S4 not answerable here (bt-data/board-meetings.json absent)',
    deviations: DEVIATIONS, seconds: (Date.now() - t0) / 1000 };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  L(`\nwrote ${OUT}  (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
}

main();
