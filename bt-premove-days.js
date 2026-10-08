#!/usr/bin/env node
/**
 * bt-premove-days.js — docs/191 §7 companion study S2: can a BIG-MOVE DAY be flagged before it comes?
 *
 *   node --max-old-space-size=12288 bt-premove-days.js
 *
 * QUESTION (fixed in docs/191 before any result)
 *   Target of row t: the share of F&O stocks with |r(t+1)| >= 5% on the NEXT trading day is in the
 *   top 5% of days. The 5% cut is set on TRAIN event days only. r = close / NSE prevClose - 1, with
 *   splits / bonuses corrected (see RETURNS AND CORPORATE ACTIONS — prevClose is NOT adjusted by NSE).
 *   Features: everything known by the India open of t+1 — market aggregates of the §4 stock and
 *   stock-future features of day t, NIFTY return / range / gap of t, India VIX level and change,
 *   the S&P 500 and crude close-to-close return of the US session(s) that END after India closes
 *   on t and BEFORE India opens on t+1, day of week and trading days to the monthly expiry.
 *   Train = event day t+1 in 2014-09-01 .. 2020-12-31, test = 2021-01-01 .. 2026-10-07.
 *   Model = L2 logistic regression on train-quantile ranks (white box: every coefficient printed).
 *   Gate (docs/191 §7 S2): test AUC >= 0.65 AND the top-decile day score has lift >= 2x with a
 *   block-bootstrap 95% CI excluding 1 (here: excluding 1 with 20-day AND with long blocks, see DEVIATIONS).
 *
 * WHAT A PASS DOES AND DOES NOT MEAN (printed on the verdict line, never only in the JSON)
 *   - close-only: the same gate for a model that uses only what is known at the close of t (no US session,
 *     no MTO delivery). The docs/191 model also uses the US session, which overlaps the t+1 opening gap.
 *   - persistence: the same gate for share5(t) alone ("yesterday was a big day, so today is too").
 *   - fresh onsets: big-move days with no big-move day in the 5 trading days before. The full model's AUC and
 *     lift on those (against all ordinary days), and whether it beats persistence there (paired bootstrap).
 *   A PASS that persistence also gets, and that vanishes on fresh onsets, is volatility clustering, not a move
 *   flagged before it comes.
 *
 * DATA
 *   bt-data/bhav-equity/eq-YYYYMMDD.csv.gz  (bt-bhav-equity.js; F&O stocks only; may be partial while
 *       the download runs — every rolling window is measured in TRADING-CALENDAR days, so a missing
 *       file shortens a window instead of silently joining two distant days)
 *   bt-data/bhav-stocks/ file names         the trading calendar (2,983 complete days)
 *   bt-data/market-context.json             ^NSEI, ^INDIAVIX, ^GSPC, CL=F daily bars from
 *       node_modules/yahoo-finance2 (chart API), fetched ONCE and re-used. PMD_REFRESH_CONTEXT=1 refetches.
 *
 * RETURNS AND CORPORATE ACTIONS (verified 2026-10-08, contradicts docs/191 §2)
 *   The legacy CM bhavcopy PREVCLOSE is the RAW previous close: INFY on its 1:1 bonus ex-date 2014-12-02 shows
 *   prevClose 4349.85 and close 2126.60. The FO bhavcopy CHG_IN_OI is adjusted, so the share-count multiplier
 *   m = (futOi - futChgOi) / futOi(t-1) is exactly 2.000 there. Returns divide prevClose by m on such days; see
 *   processDay. Every detection, exclusion and remaining >= 25% move is written to the result JSON for audit.
 *
 * MISSING SESSIONS
 *   The calendar is the union of the NSE file dates. Sessions with no file (Budget Saturdays 2015-02-28,
 *   2020-02-01, 2025-02-01; Sunday Muhurat sessions; at least one weekday, 2021-03-30) are detected the next
 *   day as prevClose != last close for most stocks. A row whose t+1 follows such a session (t+1 is not the
 *   session after t) and the row after it (its 1-day NIFTY / VIX features span two sessions) are DROPPED,
 *   and the OI multiplier is not used on that day. Every dropped row is listed in the result JSON.
 *
 * DATE ALIGNMENT OF THE US SERIES (the one place a look-ahead could hide)
 *   A US bar dated D (S&P 500 cash close 16:00 ET, NYMEX crude ~17:00 ET) closes at ~01:30-03:30 IST
 *   on calendar day D+1. So at the India CLOSE of day t the newest finished US close is the bar dated
 *   < t, and at the India OPEN of day t+1 the newest finished US close is the bar dated < t+1.
 *   The feature for row (t -> t+1) is therefore
 *       usRet = C(last US bar dated < date(t+1)) / C(last US bar dated < date(t)) - 1
 *   For ordinary consecutive days this is exactly the US bar dated t (never t+1). Over an India
 *   holiday it compounds every US session in between; if no US session ended in the window it is 0.
 *   Yahoo bar dates are taken in the exchange's own time zone (meta.gmtoffset, +3 h guard against a
 *   DST-offset mismatch on midnight-stamped futures bars). This information is known before the open of
 *   t+1 but AFTER the close of t, and it moves the t+1 opening gap — hence the close-only verdict.
 *
 * DAYS TO EXPIRY
 *   Last-Thursday logic is wrong after 2025 (NSE moved the monthly expiry). The expiry of day t+1 is
 *   the most common futNearExp in the t+1 bhavcopy (the nearest stock-future expiry >= t+1) — a
 *   contract-calendar fact published when the contract was listed, not an outcome — and the count is
 *   in trading days of the FULL file calendar (not cut at the test end). An expiry after the last known
 *   trading day is left missing (neutral), never counted on a truncated calendar.
 *
 * WHAT THIS SCRIPT REFUSES TO DO
 *   - Unless >= 99% of the test-era trading days are loaded AND there are >= 250 usable test rows (data
 *     completeness, decided without looking at any label), it does NOT evaluate the test period at all: the
 *     verdict is NOT EVALUABLE and no test number is computed. No test-label count is used to decide this.
 *   - Any PMD_ variable other than PMD_OUT / PMD_NO_FETCH makes the run a PSEUDO run: its verdict is labelled
 *     "PSEUDO (not the docs/191 verdict)", it may not write the default result file, it may not move the split
 *     past 2021-01-01, and it may not touch the test era (PMD_TEST_TO must be < 2021-01-01) unless
 *     PMD_TRAIN_ONLY=1 (which never evaluates a test).
 *   - Every official evaluation of the test period is appended to bt-data/premove-days-verdicts.jsonl with the
 *     script's sha256 and git HEAD, and the run prints which look at the test period it is.
 *   Smoke tests: a pseudo split inside the train era, e.g.
 *     PMD_SPLIT=2019-01-01 PMD_TEST_TO=2020-12-31 PMD_OUT=<scratch>.json
 *   or the official split without the test: PMD_TRAIN_ONLY=1 PMD_OUT=<scratch>.json
 *
 * Every departure from docs/191 is in DEVIATIONS below, printed, and written to the result JSON.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { execSync } = require('child_process');
const V = require(path.join(__dirname, 'bt-validate.js'));

const ROOT = __dirname;
const EQ_DIR = path.join(ROOT, 'bt-data', 'bhav-equity');
const STK_DIR = path.join(ROOT, 'bt-data', 'bhav-stocks');
const CTX_FILE = path.join(ROOT, 'bt-data', 'market-context.json');
const OFFICIAL = { TRAIN_FROM: '2014-09-01', SPLIT: '2021-01-01', TEST_TO: '2026-10-07' };
const OFFICIAL_OUT = path.join(ROOT, 'bt-data', 'premove-days-result.json');
const VERDICT_LOG = path.join(ROOT, 'bt-data', 'premove-days-verdicts.jsonl');
const NEUTRAL_ENV = ['PMD_OUT', 'PMD_NO_FETCH'];
const PMD_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('PMD_')));
const DESIGN_OVERRIDES = Object.keys(PMD_ENV).filter((k) => !NEUTRAL_ENV.includes(k)).sort();
const PSEUDO = DESIGN_OVERRIDES.length > 0;
const OUT = process.env.PMD_OUT ? path.resolve(process.env.PMD_OUT) : OFFICIAL_OUT;

const TRAIN_FROM = process.env.PMD_TRAIN_FROM || OFFICIAL.TRAIN_FROM;
const SPLIT = process.env.PMD_SPLIT || OFFICIAL.SPLIT;          // first TEST event day (t+1)
const TEST_TO = process.env.PMD_TEST_TO || OFFICIAL.TEST_TO;
const MIN_TEST_DAYS = Number(process.env.PMD_MIN_TEST_DAYS || 250);
const MIN_TRAIN_DAYS = Number(process.env.PMD_MIN_TRAIN_DAYS || 150);
const MIN_POS = 8;                                           // big-move days needed on TRAIN (model fitting)
const MIN_EPISODES = 8;                                      // ... and separate episodes on TRAIN
const EPISODE_GAP = 10;                                      // positives <= 10 trading days apart = one episode
const FRESH_LOOKBACK = 5;                                    // fresh onset: no big-move day in the 5 days before
const BOOT = Number(process.env.PMD_BOOT || 500);
const BLOCK = 20;                                            // bootstrap block, trading days
const BLOCK_LONG_MIN = 60;                                   // long block: >= 60 and >= longest TRAIN episode
const SEED = Number(process.env.PMD_SEED || 191);
const TOP_SHARE = 0.05;                                      // "big-move day" = top 5% of train days
const TOP_DECILE = 0.9;                                      // day-score flag = top decile of TRAIN scores
const LAMBDAS = [1e-4, 3e-4, 1e-3, 3e-3, 1e-2, 3e-2, 1e-1, 3e-1, 1];
const CV_FOLDS = 5;
const PURGE = 20;                                            // rows dropped each side of a CV fold
const GATE = { auc: 0.65, lift: 2 };
const CTX_FROM = '2014-08-01';
const REFRESH = process.env.PMD_REFRESH_CONTEXT === '1';
const NO_FETCH = process.env.PMD_NO_FETCH === '1';
const ALLOW_PARTIAL_TEST = process.env.PMD_ALLOW_PARTIAL_TEST === '1';         // pseudo runs only
const TRAIN_ONLY = process.env.PMD_TRAIN_ONLY === '1';
const UDIFF_FROM = '2024-07-08';                             // FO bhavcopy format change (futures volume units)
const CA_TOL = 0.002;                                        // prevClose vs last close: corporate action
const BASIS_MIN_DC = 6;                                      // calendar days to the near future's expiry (expiry week out)
const MIN20 = 15;                                            // >= 15 of the last 20 trading days present
const MIN_STOCKS = 20, MIN_FRAC = 0.4;                       // an aggregate needs this many stocks
const SYMS = { nifty: '^NSEI', vix: '^INDIAVIX', spx: '^GSPC', crude: 'CL=F' };
const REGION = { nifty: 'IN', vix: 'IN', spx: 'US', crude: 'US' };

const DEVIATIONS = [
  'RETURNS: docs/191 §2 says NSE prevClose is corporate-action adjusted. It is NOT in the legacy CM bhavcopy (INFY 2014-12-02 prevClose 4349.85 -> close 2126.60, a fake -51%; again 2015-06-15). Returns therefore use prevClose divided by the share-count multiplier m = (futOi - futChgOi) / futOi(t-1) from the FO bhavcopy (CHG_IN_OI is adjusted; INFY m = 2.000) when |log m| > log 1.09 and the price agrees. CHG_IN_OI is not always adjusted (ONGC 1:2 bonus 2016-12-15 has m = 1.00; most 2017-18 actions), so stock-days that cannot be sized are EXCLUDED and their history restarted, never guessed: post-expiry drops with m > 1.05; drops of 25%+ with raw OI up 20%+ and raw OI x price in [0.8, 1.25] (share-count change); anything beyond -50%/+67% (demergers such as IDFC 2015-10-01 and real collapses look alike). Rare real crashes in those classes are lost (DLF 2014-10-14 -28.6%); real moves outside them are kept (DHFL -42.6%, PNB +46%). A day where most stocks show prevClose != last close is a session missing from the data (2015-02-28 Budget Saturday, 2016-10-30 Muhurat), not a corporate action; on that day the OI multiplier (which would span two sessions) is not used.',
  'docs/191 §4 OPTION-line features (ATM IV, term slope, skew, option volume, PCR) are NOT aggregated into day features: "market aggregates of the §4 stock features" is read as the Stock and Stock-future lines (all from bhav-equity); India VIX stands in for market implied vol.',
  'Signed returns that can matter in either direction also enter as absolute values (|NIFTY ret|, |NIFTY gap|, |S&P 500 ret|, |crude ret|), because the target is unsigned and the model is monotone in each rank.',
  'Day of week (of t+1) enters as four 0/1 dummies (Mon..Thu; Fri/Sat = reference), centred on the train mean, not as a quantile rank — a rank of a category has no order.',
  'Days to monthly expiry = trading days of the FULL file calendar (not cut at TEST_TO) from t+1 to the modal futNearExp of the t+1 bhavcopy (contract calendar, known in advance), not last-Thursday logic; missing (neutral) when that expiry is after the last known trading day, instead of being undercounted on a truncated calendar.',
  'Delivery aggregates (MTO, published after the close) and the US session (S&P 500, crude) are in the docs/191 model because S2 features are "known by the India open"; both arrive after the close of t and the US session moves the t+1 opening gap that is inside the close-to-close target. The same gate is therefore ALSO computed for a close-only model (no delivery, no US/crude: known at the close of t) and printed on the verdict line; the docs/191 verdict stays the full model. A VIX-only model is reported descriptively.',
  'The US/crude return compounds every US session dated in [t, t+1) (holidays); 0 if none; null when a price <= 0 (CL=F on 2020-04-20) or the newest US bar is > 7 calendar days stale.',
  'L2 strength is not fixed by docs/191: chosen from a fixed grid by 5-fold contiguous CV on train only (purge 20 rows each side), minimum pooled out-of-fold log-loss, ties to the stronger penalty. Inside each CV fold the target threshold and every rank ECDF are refitted on that fold\'s training rows only, so the CV AUC is a clean out-of-fold number; the final model refits both on all train rows.',
  'Missing feature values enter at rank 0.5 (neutral). Burn-in: a row needs a day-t median volume surge, i.e. >= 15 of the previous 20 trading days loaded for enough stocks.',
  'Rows are assigned to train/test by the EVENT day t+1. The decile cut for the day-score flag is the 90th percentile of the in-sample train scores.',
  'Single-feature lifts use the docs/191 §6 rules as an informational verdict (the S2 gate is the combined score). The Bonferroni cut (m = features x 2 tails) uses a normal approximation on the bootstrap SE of a continuity-corrected log(lift), (hits+0.5)/(flagged+1), because 500 resamples cannot resolve a 0.05/m percentile; it must hold with both block lengths. Bootstrap = circular blocks of 20 and of max(60, longest train episode) trading days, 500 resamples each, seeds 191 and 192.',
  'Target threshold = the train 95th-percentile value of next-day share; y = share >= that value, so ties can make the train positive rate slightly above 5%.',
  'Futures-volume surge is only computed against a 20-day baseline from the same FO-bhavcopy format era (split at 2024-07-08), to avoid a unit change posing as a surge.',
  'GATE CI: docs/191 asks for "a CI excluding 1" without a block length. Big-move days come in episodes longer than 20 trading days (Mar-Apr 2020), so the lift CI must exclude 1 with 20-day blocks AND with long blocks (max(60, longest train episode)). This is stricter than a single 20-day CI, decided before the test was looked at.',
  'ADDED OUTPUTS (descriptive qualifiers, not part of the docs/191 gate): a persistence baseline (share5(t) alone, same gate) and the full model on fresh onsets (positives with no big-move day in the 5 trading days before, against all non-big days), with a paired bootstrap of the onset AUC difference full - persistence. They are printed on the verdict line so a pass from clustering alone cannot be read as advance detection. n is reported as big-move days, episodes (positives <= 10 trading days apart chained) and fresh onsets; train needs >= 8 days and >= 8 episodes.',
  'CALENDAR: rows whose t+1 follows a session that is not in the data (Budget Saturdays, Sunday Muhurat, 2021-03-30), and the row after (its 1-day NIFTY/VIX features span two sessions), are dropped and listed.',
  'BASIS: bhav-equity keeps only the NEAREST stock future. Its annualised basis is left missing (neutral) when < 6 calendar days remain to its expiry, i.e. the last ~4 sessions (expiry day: the contract is the expiring one; before it x365/dc turns a fixed closing-price offset into extreme values: train-era daily median basis 0.23 at dc 1-2 and 0.147 at dc 3 vs ~0.06 from dc 20; median |1-day change| 0.11 / 0.073 vs ~0.01). The basis change needs both days valid on the same contract.',
  'TEST EVALUATION needs >= 99% of test-era days loaded and >= 250 usable test rows (data completeness); there is no floor on test big-move days — a low count shows as a wide CI and a FAIL, and the count is printed either way.',
];
const LIMITS = [
  'FII/DII flows are OUT: no free 12-year daily history. Stated in docs/191 §7 as a limit.',
  'No results / board-meeting calendar in this study (that is S4).',
  'The target is close-to-close, so it includes the overnight gap. The docs/191 model uses the US session and MTO delivery, which are known only after the close of t; the US session moves the t+1 gap (S&P 500 overnight return vs NSE median open gap corr ~0.45 in the train era). Its flag can steer what to do AT the open (e.g. not selling options), not dodge the gap. The close-only verdict is the one knowable at the close of t.',
  'Sessions with no NSE file (Budget Saturdays, Sunday Muhurat, 2021-03-30) are neither targets nor features; their rows are dropped. Weekday Muhurat sessions (1 hour) are in the data as ordinary days.',
  'NIFTY / VIX / S&P 500 / crude come from Yahoo, not the exchange. Yahoo index OPEN prices are not verified against NSE; CL=F is a continuous front-month series with roll jumps.',
  'Only the nearest stock future is in bhav-equity, so the basis cannot roll to the next contract near expiry; it is missing in the last ~4 sessions instead. A smooth residual cycle remains (train-era daily median ~0.10 at dc 6-10 vs ~0.06 from dc 20); dteNext is in the model beside it.',
];

/* ---------------------------------------------------------------- small helpers */
const num = (v) => { if (v === '' || v == null) return null; const x = Number(v); return Number.isFinite(x) ? x : null; };
const median = (a) => { if (!a.length) return null; const s = Float64Array.from(a).sort(); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (a) => { let s = 0; for (const x of a) s += x; return s / a.length; };
const sd = (a) => { if (a.length < 2) return null; const m = mean(a); let v = 0; for (const x of a) v += (x - m) * (x - m); return Math.sqrt(v / (a.length - 1)); };
const quantile = (sorted, q) => { if (!sorted.length) return null; const p = (sorted.length - 1) * q, lo = Math.floor(p), hi = Math.ceil(p); return sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo); };
const r4 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 1e4) / 1e4);
const r3 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 1e3) / 1e3);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const isoOfStamp = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
const sha256File = (f) => { try { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } catch (e) { return null; } };
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
function lowerBound(sorted, x) { let lo = 0, hi = sorted.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < x) lo = m + 1; else hi = m; } return lo; }

/* ---------------------------------------------------------------- features (fixed list) */
const F = (id, label, avail, group) => ({ id, label, avail, group, kind: 'rank' });
const D = (id, label) => ({ id, label, avail: 'calendar', group: 'cal', kind: 'dummy' });
const FEATURES = [
  // §4 Stock line, aggregated over the day's F&O universe (day t)
  F('breadth', 'share of F&O stocks that closed up', 'close', 'eq'),
  F('medAbsRet', 'median |r(t)|', 'close', 'eq'),
  F('share3', 'share of stocks with |r(t)| >= 3%', 'close', 'eq'),
  F('share5', 'share of stocks with |r(t)| >= 5% (target series, lagged)', 'close', 'eq'),
  F('dispersion', 'cross-sectional std of r(t), r clipped at +-20%', 'close', 'eq'),
  F('medRet5', 'median 5-day return', 'close', 'eq'),
  F('medRangeRatio', 'median range / own 20d mean range', 'close', 'eq'),
  F('shareNR7', 'share of stocks in NR7', 'close', 'eq'),
  F('medCompress', 'median sigma20 / sigma120', 'close', 'eq'),
  F('medS5S20', 'median sigma5 / sigma20', 'close', 'eq'),
  F('medVolSurge', 'median volume / own 20d median', 'close', 'eq'),
  F('medTradesSurge', 'median trades / own 20d median', 'close', 'eq'),
  F('medDelivPctDev', 'median delivery % minus own 20d mean', 'after-close', 'eq'),
  F('medDelivQtySurge', 'median delivery qty / own 20d median', 'after-close', 'eq'),
  F('medDistHigh52', 'median close / 52w high - 1', 'close', 'eq'),
  F('medDistLow52', 'median close / 52w low - 1', 'close', 'eq'),
  F('medCloseLoc', 'median close location in the day range', 'close', 'eq'),
  F('medAbsGap', 'median |open / prevClose - 1|', 'close', 'eq'),
  // §4 Stock-future line, aggregated
  F('medFutOiChg', 'median stock-future OI change %', 'close', 'eq'),
  F('medFutOiZ', 'median OI-change z-score (20d)', 'close', 'eq'),
  F('medFutVolSurge', 'median futures volume / own 20d median', 'close', 'eq'),
  F('medBasis', 'median annualised near-future basis (>= 6 calendar days to its expiry)', 'close', 'eq'),
  F('medBasisChg', 'median 1-day change of that basis (same contract)', 'close', 'eq'),
  F('shareLongBuild', 'share price up & OI up', 'close', 'eq'),
  F('shareShortBuild', 'share price down & OI up', 'close', 'eq'),
  // market context (Yahoo)
  F('niftyRet', 'NIFTY return of t (signed)', 'close', 'ctx'),
  F('niftyAbsRet', '|NIFTY return of t|', 'close', 'ctx'),
  F('niftyRange', 'NIFTY (high-low)/prev close of t', 'close', 'ctx'),
  F('niftyGap', 'NIFTY open gap of t (signed)', 'close', 'ctx'),
  F('niftyAbsGap', '|NIFTY open gap of t|', 'close', 'ctx'),
  F('vix', 'India VIX level at close t', 'close', 'ctx'),
  F('vixChg1', 'India VIX 1-day change', 'close', 'ctx'),
  F('vixChg5', 'India VIX 5-day change', 'close', 'ctx'),
  F('spxRet', 'S&P 500 return of the US session(s) after India close t (signed)', 'overnight', 'ctx'),
  F('spxAbsRet', '|S&P 500 overnight return|', 'overnight', 'ctx'),
  F('crudeRet', 'CL=F return of the US session(s) after India close t (signed)', 'overnight', 'ctx'),
  F('crudeAbsRet', '|CL=F overnight return|', 'overnight', 'ctx'),
  // calendar of the event day t+1
  D('dowMon', 't+1 is a Monday'), D('dowTue', 't+1 is a Tuesday'), D('dowWed', 't+1 is a Wednesday'), D('dowThu', 't+1 is a Thursday'),
  F('dteNext', 'trading days from t+1 to its monthly expiry', 'calendar', 'cal'),
];
const FIDX = Object.fromEntries(FEATURES.map((f, j) => [f.id, j]));
const VARIANTS = {
  full: FEATURES.map((f) => f.id),
  closeOnly: FEATURES.filter((f) => f.avail === 'close' || f.avail === 'calendar').map((f) => f.id),
  persistence: ['share5'],
  vixOnly: ['vix', 'vixChg1', 'vixChg5'],
};
const GATED = ['full', 'closeOnly', 'persistence'];          // full = the docs/191 verdict; the other two qualify it

/* ---------------------------------------------------------------- bhav-equity reader */
function readEq(file) {
  const lines = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').split('\n');
  const h = lines[0].trim().split(','), ix = Object.fromEntries(h.map((k, j) => [k, j]));
  for (const need of ['sym', 'open', 'high', 'low', 'close', 'prevClose', 'vol', 'trades', 'delivQty', 'delivPct', 'futOi', 'futChgOi', 'futVol', 'futNearClose', 'futNearExp']) {
    if (!(need in ix)) throw new Error(`header has no ${need}`);
  }
  const out = [];
  for (let j = 1; j < lines.length; j++) {
    const L = lines[j].trim(); if (!L) continue;
    const c = L.split(','); if (c.length < h.length) continue;
    out.push({ sym: c[ix.sym], o: num(c[ix.open]), h: num(c[ix.high]), l: num(c[ix.low]), c: num(c[ix.close]), p: num(c[ix.prevClose]),
      v: num(c[ix.vol]), n: num(c[ix.trades]), dq: num(c[ix.delivQty]), dp: num(c[ix.delivPct]),
      foi: num(c[ix.futOi]), fchg: num(c[ix.futChgOi]), fv: num(c[ix.futVol]), fnc: num(c[ix.futNearClose]), exp: c[ix.futNearExp] || null });
  }
  return out;
}

/* ---------------------------------------------------------------- per-stock state */
const states = new Map();
const CA = { byOi: 0, byPrevClose: 0, list: [], excluded: [], extreme: [], missingSessionBefore: [] };
function startFrom(obs, minI) { let k = obs.length; while (k > 0 && obs[k - 1].i >= minI) k--; return k; }
function findAt(obs, i) { for (let k = obs.length - 1; k >= 0 && obs[k].i >= i; k--) if (obs[k].i === i) return obs[k]; return null; }
function collect(obs, k, key) { const a = []; for (let j = k; j < obs.length; j++) { const v = obs[j][key]; if (v != null && Number.isFinite(v)) a.push(v); } return a; }
function adjustHistory(obs, k) {
  for (const o of obs) {
    if (o.c != null) o.c *= k; if (o.h != null) o.h *= k; if (o.l != null) o.l *= k;
    if (o.vol != null) o.vol /= k; if (o.dq != null) o.dq /= k;
  }
}
const PER_STOCK = ['ret5', 'rangeRatio', 'nr7', 'compress', 's5s20', 'volSurge', 'tradesSurge', 'delivPctDev', 'delivQtySurge',
  'distHigh52', 'distLow52', 'closeLoc', 'absGap', 'oiChg', 'oiZ', 'futVolSurge', 'basis', 'basisChg'];

/** one trading day of the F&O universe -> the day's aggregate features (and the target series share5) */
function processDay(i, date, prevDate, rows) {
  const era = date >= UDIFF_FROM ? 1 : 0;
  const v = {}; for (const k of PER_STOCK) v[k] = [];
  const rs = []; let up = 0, down = 0, n3 = 0, n5 = 0, nLB = 0, nSB = 0, nBU = 0;
  const expCount = new Map();
  /* A session that is not in the data (Budget Saturday 2015-02-28, Muhurat Sunday 2016-10-30) shows up as
     prevClose != our last close for MOST stocks at once. That is a missing session, not a corporate action. */
  let mm = 0, cons = 0;
  for (const x of rows) { const st = states.get(x.sym); if (st && st.lastI === i - 1 && st.lastC > 0 && x.p > 0) { cons++; if (Math.abs(x.p / st.lastC - 1) > CA_TOL) mm++; } }
  const sessionMissing = cons > 0 && mm / cons > 0.2;
  if (sessionMissing) CA.missingSessionBefore.push(date);
  for (const x of rows) {
    if (x.exp) expCount.set(x.exp, (expCount.get(x.exp) || 0) + 1);
    let st = states.get(x.sym);
    if (!st) { st = { obs: [], lastI: -99, lastC: null, lastFoi: null, lastExp: null }; states.set(x.sym, st); }
    /* CORPORATE ACTIONS. The legacy CM bhavcopy PREVCLOSE is NOT adjusted (INFY 2014-12-02: prevClose 4349.85,
       close 2126.60 after a 1:1 bonus). The FO bhavcopy CHG_IN_OI IS adjusted, so (futOi - futChgOi) / yesterday's
       futOi is the share-count multiplier m (INFY: exactly 2.000). A split/bonus is taken when |log m| > log 1.09
       and the price ratio agrees with it. CHG_IN_OI is NOT always adjusted (ONGC 2016-12-15, most of 2017-18), and
       the day after an expiry m is polluted by the expired contract, so what cannot be sized is EXCLUDED, never
       guessed: a post-expiry drop with m > 1.05; a drop of 25%+ where raw OI rose 20%+ and raw OI x price ~ 1
       (a share-count change; a real crash with exactly that OI build-up, e.g. DLF 2014-10-14, is lost too);
       and anything beyond -50%/+67% (demergers and real collapses look the same there). Real moves inside those
       bounds are kept (DHFL -42.6% 2018-09-21, PNB +46% 2017-10-25). If a later era publishes an adjusted
       prevClose, the idiosyncratic prevClose != last close test catches it. After a missing session the OI
       ratios span two sessions (CHG_IN_OI is against the missing session), so they are not used that day. */
    let pAdj = x.p, k = 1, excluded = null;
    const consec = st.lastI === i - 1;
    const oiConsec = consec && !sessionMissing;
    if (x.c > 0 && x.p > 0) {
      const q = x.c / x.p;
      const m = oiConsec && st.lastFoi > 0 && x.foi > 0 && x.fchg != null ? (x.foi - x.fchg) / st.lastFoi : null;
      const sRaw = oiConsec && st.lastFoi > 0 && x.foi > 0 ? x.foi / st.lastFoi : null;
      const postExpiry = consec && st.lastExp != null && st.lastExp === prevDate;
      if (m != null && m > 0 && !postExpiry && Math.abs(Math.log(m)) > Math.log(1.09) && Math.abs(Math.log(q * m)) < 0.5 * Math.abs(Math.log(q))) {
        pAdj = x.p / m; k = 1 / m; CA.byOi++;
        if (CA.list.length < 400) CA.list.push(`${date} ${x.sym} m=${m.toFixed(3)} raw ${(100 * (q - 1)).toFixed(1)}% -> ${(100 * (q * m - 1)).toFixed(1)}%`);
      } else if (m != null && postExpiry && m > 1.05 && q < 0.8) {
        excluded = `${date} ${x.sym} post-expiry m=${m.toFixed(3)} raw ${(100 * (q - 1)).toFixed(1)}%`;
      } else if (q <= 0.75 && sRaw != null && sRaw >= 1.2 && sRaw * q >= 0.8 && sRaw * q <= 1.25) {
        /* share count changed but CHG_IN_OI was NOT adjusted (ONGC 1:2 bonus 2016-12-15: m = 1.00, raw OI x1.456,
           price x0.676; JSWSTEEL 1:10 2017-01-04): raw OI x price ~ 1. Excluded, the ratio is not guessed. */
        excluded = `${date} ${x.sym} raw ${(100 * (q - 1)).toFixed(1)}% with raw OI x${sRaw.toFixed(3)} (share-count change, CHG_IN_OI unadjusted)`;
      } else if (q < 0.5 || q > 1.67) {
        /* demergers leave the OI alone (IDFC 2015-10-01 OI x1.05, CROMPGREAV 2016-03-15 OI x0.39) and so do real
           collapses (INFIBEAM 2018-09-28): beyond -50%/+67% they cannot be told apart, so the day is excluded */
        excluded = `${date} ${x.sym} unexplained raw ${(100 * (q - 1)).toFixed(1)}% (beyond -50%/+67%)`;
      } else if (consec && !sessionMissing && st.lastC > 0 && Math.abs(x.p / st.lastC - 1) > CA_TOL) {
        k = x.p / st.lastC; CA.byPrevClose++;
        if (CA.list.length < 400) CA.list.push(`${date} ${x.sym} prevClose/lastClose=${k.toFixed(4)}`);
      }
    }
    if (excluded) {                                            // drop the stock-day, restart its history
      CA.excluded.push(excluded);
      st.obs = []; st.lastI = i; st.lastC = x.c > 0 ? x.c : null; st.lastFoi = x.foi; st.lastExp = x.exp;
      continue;
    }
    if (k !== 1) adjustHistory(st.obs, k);
    const ok = x.c > 0 && pAdj > 0;
    const prev = st.obs;
    const r = ok ? x.c / pAdj - 1 : null;
    if (r != null && Math.abs(r) >= 0.25) CA.extreme.push(`${date} ${x.sym} ${(100 * r).toFixed(1)}%`);
    const rng = ok && x.h > 0 && x.l > 0 && x.h >= x.l ? (x.h - x.l) / pAdj : null;
    const o = { i, r, rng, vol: x.v > 0 ? x.v : null, tr: x.n > 0 ? x.n : null, dq: x.dq > 0 ? x.dq : null,
      dp: x.dp != null && x.dp >= 0 && x.dp <= 100 ? x.dp : null, oic: null, fv: x.fv != null && x.fv >= 0 ? x.fv : null, era,
      c: ok ? x.c : null, h: x.h > 0 ? x.h : null, l: x.l > 0 ? x.l : null, basis: null, exp: x.exp };
    if (x.foi > 0 && x.fchg != null && x.foi - x.fchg > 0) o.oic = x.fchg / (x.foi - x.fchg);
    /* annualised basis of the NEAREST future only (bhav-equity has no next contract): on expiry day the nearest is
       the expiring contract (dc = 0) and in the expiry week x365/dc blows a fixed closing-price offset up, so dc < 6 is missing */
    if (ok && x.fnc > 0 && x.exp) { const dc = (Date.parse(x.exp) - Date.parse(date)) / 864e5; if (dc >= BASIS_MIN_DC) o.basis = (x.fnc / x.c - 1) * 365 / dc; }

    if (r != null) { rs.push(r); if (r > 0) up++; else if (r < 0) down++; const a = Math.abs(r); if (a >= 0.03) n3++; if (a >= 0.05) n5++; }
    if (r != null && x.fchg != null && x.foi > 0) { nBU++; if (x.fchg > 0 && r > 0) nLB++; if (x.fchg > 0 && r < 0) nSB++; }

    const k20 = startFrom(prev, i - 20);                         // the previous 20 trading days (t excluded)
    const p5 = findAt(prev, i - 5);
    if (ok && p5 && p5.c > 0) v.ret5.push(x.c / p5.c - 1);
    if (rng != null) {
      const a = collect(prev, k20, 'rng');
      if (a.length >= MIN20) { const m = mean(a); if (m > 0) v.rangeRatio.push(rng / m); }
      const b = collect(prev, startFrom(prev, i - 6), 'rng');
      if (b.length === 6) v.nr7.push(rng <= Math.min(...b) ? 1 : 0);
    }
    if (r != null) {                                             // sigma windows include day t
      const a20 = collect(prev, startFrom(prev, i - 19), 'r'); a20.push(r);
      const a120 = collect(prev, startFrom(prev, i - 119), 'r'); a120.push(r);
      const a5 = collect(prev, startFrom(prev, i - 4), 'r'); a5.push(r);
      const s20 = a20.length >= MIN20 ? sd(a20) : null;
      if (s20 && a120.length >= 90) { const s120 = sd(a120); if (s120 > 0) v.compress.push(s20 / s120); }
      if (s20 && a5.length === 5) v.s5s20.push(sd(a5) / s20);
    }
    if (o.vol) { const a = collect(prev, k20, 'vol'); if (a.length >= MIN20) { const m = median(a); if (m > 0) v.volSurge.push(o.vol / m); } }
    if (o.tr) { const a = collect(prev, k20, 'tr'); if (a.length >= MIN20) { const m = median(a); if (m > 0) v.tradesSurge.push(o.tr / m); } }
    if (o.dp != null) { const a = collect(prev, k20, 'dp'); if (a.length >= MIN20) v.delivPctDev.push(o.dp - mean(a)); }
    if (o.dq) { const a = collect(prev, k20, 'dq'); if (a.length >= MIN20) { const m = median(a); if (m > 0) v.delivQtySurge.push(o.dq / m); } }
    if (ok) {                                                    // 52-week window includes day t
      const k = startFrom(prev, i - 251);
      if (prev.length - k + 1 >= 200) {
        let hi = o.h != null ? o.h : x.c, lo = o.l != null ? o.l : x.c;
        for (let j = k; j < prev.length; j++) { const q = prev[j]; if (q.h != null && q.h > hi) hi = q.h; if (q.l != null && q.l < lo) lo = q.l; }
        if (hi > 0 && lo > 0) { v.distHigh52.push(x.c / hi - 1); v.distLow52.push(x.c / lo - 1); }
      }
    }
    if (ok && x.l > 0 && x.h > x.l) v.closeLoc.push((x.c - x.l) / (x.h - x.l));
    if (x.o > 0 && pAdj > 0) v.absGap.push(Math.abs(x.o / pAdj - 1));
    if (o.oic != null) {
      v.oiChg.push(o.oic);
      const a = collect(prev, k20, 'oic');
      if (a.length >= MIN20) { const s = sd(a); if (s > 0) v.oiZ.push((o.oic - mean(a)) / s); }
    }
    if (o.fv != null) {
      const a = []; for (let j = k20; j < prev.length; j++) { const q = prev[j]; if (q.fv != null && q.era === era) a.push(q.fv); }
      if (a.length >= MIN20) { const m = median(a); if (m > 0) v.futVolSurge.push(o.fv / m); }
    }
    if (o.basis != null) {
      v.basis.push(o.basis);
      const p1 = findAt(prev, i - 1);
      if (p1 && p1.basis != null && p1.exp === o.exp) v.basisChg.push(o.basis - p1.basis);
    }
    prev.push(o);
    if (prev.length > 300) prev.splice(0, prev.length - 260);
    st.lastI = i; st.lastC = x.c > 0 ? x.c : null; st.lastFoi = x.foi; st.lastExp = x.exp;
  }
  const minN = Math.max(MIN_STOCKS, Math.floor(MIN_FRAC * rows.length));
  const med = (a) => (a.length >= minN ? median(a) : null);
  const nR = rs.length;
  let nearExp = null, best = -1; for (const [e, c] of expCount) if (c > best || (c === best && e < nearExp)) { best = c; nearExp = e; }
  return {
    date, n: rows.length, nR, nearExp, sessionMissingBefore: sessionMissing,
    breadth: up + down >= minN ? up / (up + down) : null,
    medAbsRet: nR >= minN ? median(rs.map(Math.abs)) : null,
    share3: nR >= minN ? n3 / nR : null,
    share5: nR >= minN ? n5 / nR : null,
    dispersion: nR >= minN ? sd(rs.map((x) => Math.max(-0.2, Math.min(0.2, x)))) : null,
    medRet5: med(v.ret5), medRangeRatio: med(v.rangeRatio), shareNR7: v.nr7.length >= minN ? mean(v.nr7) : null,
    medCompress: med(v.compress), medS5S20: med(v.s5s20), medVolSurge: med(v.volSurge), medTradesSurge: med(v.tradesSurge),
    medDelivPctDev: med(v.delivPctDev), medDelivQtySurge: med(v.delivQtySurge), medDistHigh52: med(v.distHigh52),
    medDistLow52: med(v.distLow52), medCloseLoc: med(v.closeLoc), medAbsGap: med(v.absGap),
    medFutOiChg: med(v.oiChg), medFutOiZ: med(v.oiZ), medFutVolSurge: med(v.futVolSurge), medBasis: med(v.basis),
    medBasisChg: med(v.basisChg),
    shareLongBuild: nBU >= minN ? nLB / nBU : null, shareShortBuild: nBU >= minN ? nSB / nBU : null,
  };
}

/* ---------------------------------------------------------------- market context (Yahoo, cached) */
function localDate(ts, gmtoffsetSec) { return new Date(ts + gmtoffsetSec * 1000 + 3 * 3600e3).toISOString().slice(0, 10); }
async function loadContext() {
  let cache = null;
  if (!REFRESH && fs.existsSync(CTX_FILE)) { try { cache = JSON.parse(fs.readFileSync(CTX_FILE, 'utf8')); } catch (e) { cache = null; } }
  const has = (k) => cache && cache.series && cache.series[k] && Array.isArray(cache.series[k].bars) && cache.series[k].bars.length > 0;
  const need = Object.keys(SYMS).filter((k) => !has(k));
  let fetched = [];
  if (need.length && !NO_FETCH) {
    cache = cache && cache.series ? cache : { series: {} };
    const YahooFinance = require('yahoo-finance2').default;
    const yf = new YahooFinance({ suppressNotices: ['yahooSurvey', 'ripHistorical'] });
    const now = Date.now();
    for (const k of need) {
      const sym = SYMS[k];
      try {
        const res = await yf.chart(sym, { period1: CTX_FROM, period2: new Date(now), interval: '1d' }, { validateResult: false });
        const meta = res.meta || {};
        const off = Number.isFinite(meta.gmtoffset) ? meta.gmtoffset : (REGION[k] === 'IN' ? 19800 : -14400);
        const byD = new Map(); let dropped = 0;
        for (const q of res.quotes || []) {
          if (!q || !Number.isFinite(q.close)) continue;
          const ts = new Date(q.date).getTime(), d = localDate(ts, off);
          /* keep only FINISHED bars: an India bar after 16:00 IST of its date, a US bar after 04:30 IST of the next day */
          const doneAt = REGION[k] === 'IN' ? Date.parse(d + 'T10:30:00Z') : Date.parse(d + 'T23:00:00Z');
          if (doneAt > now) { dropped++; continue; }
          byD.set(d, [d, num(q.open), num(q.high), num(q.low), q.close, new Date(ts).toISOString()]);
        }
        const bars = [...byD.values()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
        cache.series[k] = { sym, exchangeTimezoneName: meta.exchangeTimezoneName || null, gmtoffset: off, droppedUnfinished: dropped,
          fields: ['localDate', 'open', 'high', 'low', 'close', 'barTimestampUTC'], bars };
        fetched.push(`${k}=${sym} ${bars.length} bars ${bars.length ? bars[0][0] + '..' + bars[bars.length - 1][0] : ''}`);
      } catch (e) {
        cache.series[k] = { sym, error: String(e.message || e).slice(0, 200), bars: [] };
        fetched.push(`${k}=${sym} FAILED: ${String(e.message || e).slice(0, 80)}`);
      }
      await sleep(600);
    }
    cache.source = 'node_modules/yahoo-finance2 chart(), interval 1d, period1 ' + CTX_FROM;
    cache.fetchedAt = new Date(now).toISOString();
    cache.alignment = 'bar dates are the exchange-local trading date. A US bar dated D closes ~01:30-03:30 IST on D+1; bt-premove-days.js uses, for India day t+1, only US bars dated < t+1.';
    const tmp = CTX_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache));
    fs.renameSync(tmp, CTX_FILE);
  }
  const series = {};
  for (const k of Object.keys(SYMS)) {
    const s = cache && cache.series && cache.series[k];
    const bars = (s && s.bars || []).map((b) => ({ d: b[0], o: b[1], h: b[2], l: b[3], c: b[4] }));
    series[k] = { bars, byDate: new Map(bars.map((b) => [b.d, b])), error: s && s.error || null };
  }
  return { series, fetched, cacheFetchedAt: cache && cache.fetchedAt || null, fromCache: need.length === 0 };
}
/** index of the last bar with date < d (bars sorted), or -1 */
function lastBefore(bars, d) { let lo = 0, hi = bars.length - 1, ans = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].d < d) { ans = m; lo = m + 1; } else hi = m - 1; } return ans; }
function usReturn(bars, dT, dNext) {
  const a = lastBefore(bars, dT), b = lastBefore(bars, dNext);
  if (a < 0 || b < 0) return { v: null };
  if ((Date.parse(dNext) - Date.parse(bars[b].d)) / 864e5 > 7) return { v: null };
  if (a === b) return { v: 0, from: bars[a].d, to: bars[b].d };
  const ca = bars[a].c, cb = bars[b].c;
  if (!(ca > 0) || !(cb > 0)) return { v: null };
  return { v: cb / ca - 1, from: bars[a].d, to: bars[b].d };
}

/* ---------------------------------------------------------------- statistics */
function auc(score, y, idx) {
  const n = idx ? idx.length : score.length;
  const pairs = new Array(n);
  for (let j = 0; j < n; j++) { const r = idx ? idx[j] : j; pairs[j] = [score[r], y[r]]; }
  pairs.sort((a, b) => a[0] - b[0]);
  let nPos = 0, sumR = 0;
  for (let j = 0; j < n;) {
    let k = j; while (k + 1 < n && pairs[k + 1][0] === pairs[j][0]) k++;
    const avg = (j + k) / 2 + 1;
    for (let q = j; q <= k; q++) if (pairs[q][1]) { nPos++; sumR += avg; }
    j = k + 1;
  }
  const nNeg = n - nPos;
  if (!nPos || !nNeg) return null;
  return (sumR - nPos * (nPos + 1) / 2) / (nPos * nNeg);
}
function liftOf(flag, y, idx) {
  let nf = 0, pf = 0, np = 0;
  const n = idx ? idx.length : y.length;
  for (let j = 0; j < n; j++) { const r = idx ? idx[j] : j; if (y[r]) np++; if (flag[r]) { nf++; if (y[r]) pf++; } }
  if (!nf || !np) return { lift: null, nf, pf, np, n };
  return { lift: (pf / nf) / (np / n), nf, pf, np, n, precision: pf / nf, base: np / n };
}
function blockResamples(n, B, L, rng) {
  const out = [];
  for (let b = 0; b < B; b++) {
    const idx = new Int32Array(n); let k = 0;
    while (k < n) { const s = Math.floor(rng() * n); for (let j = 0; j < L && k < n; j++) idx[k++] = (s + j) % n; }
    out.push(idx);
  }
  return out;
}
function ci(vals) { const s = vals.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b); return s.length ? [quantile(s, 0.025), quantile(s, 0.975), s.length] : [null, null, 0]; }

/* L2 logistic regression, Newton with step halving. X: rows of centred features. Intercept not penalised. */
function solve(A, b) {
  const n = b.length, M = A.map((row, i) => { const r = Array.from(row); r.push(b[i]); return r; });
  for (let c = 0; c < n; c++) {
    let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / d; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / (M[r][r] || 1e-12); }
  return x;
}
const softplus = (z) => (z > 0 ? z + Math.log1p(Math.exp(-z)) : Math.log1p(Math.exp(z)));
function objective(X, y, rows, beta, lambda) {
  let L = 0; const p = beta.length - 1;
  for (const r of rows) { const x = X[r]; let e = beta[0]; for (let j = 0; j < p; j++) e += beta[j + 1] * x[j]; L += y[r] ? softplus(-e) : softplus(e); }
  let pen = 0; for (let j = 1; j <= p; j++) pen += beta[j] * beta[j];
  return L / rows.length + lambda / 2 * pen;
}
function fitLogit(X, y, rows, lambda) {
  const p = X[rows[0]].length, n = rows.length, beta = new Float64Array(p + 1);
  let pos = 0; for (const r of rows) pos += y[r];
  const pr0 = Math.min(Math.max(pos / n, 1e-4), 1 - 1e-4); beta[0] = Math.log(pr0 / (1 - pr0));
  let obj = objective(X, y, rows, beta, lambda);
  for (let it = 0; it < 60; it++) {
    const g = new Float64Array(p + 1), H = Array.from({ length: p + 1 }, () => new Float64Array(p + 1));
    for (const r of rows) {
      const x = X[r]; let e = beta[0]; for (let j = 0; j < p; j++) e += beta[j + 1] * x[j];
      const pr = 1 / (1 + Math.exp(-e)), w = pr * (1 - pr), d = pr - y[r];
      g[0] += d; H[0][0] += w;
      for (let j = 0; j < p; j++) { const xj = x[j]; g[j + 1] += d * xj; H[0][j + 1] += w * xj; const Hj = H[j + 1]; const wx = w * xj; for (let k = 0; k <= j; k++) Hj[k + 1] += wx * x[k]; }
    }
    /* accumulated: row 0 = intercept cross terms, H[j+1][k+1] for k <= j = lower triangle of the feature block */
    for (let a = 0; a <= p; a++) { g[a] /= n; for (let b = 0; b <= p; b++) H[a][b] /= n; }
    for (let a = 1; a <= p; a++) { H[a][0] = H[0][a]; for (let b = 1; b < a; b++) H[b][a] = H[a][b]; }
    for (let a = 1; a <= p; a++) { g[a] += lambda * beta[a]; H[a][a] += lambda; }
    const step = solve(H, g);
    let t = 1, next, nobj;
    for (let h = 0; h < 30; h++) { next = beta.map((b, j) => b - t * step[j]); nobj = objective(X, y, rows, next, lambda); if (nobj <= obj + 1e-12) break; t /= 2; }
    let mx = 0; for (let j = 0; j <= p; j++) mx = Math.max(mx, Math.abs(next[j] - beta[j]));
    beta.set(next); const conv = Math.abs(obj - nobj) < 1e-11 || mx < 1e-9; obj = nobj;
    if (conv) break;
  }
  return beta;
}
const predict = (beta, x) => { let e = beta[0]; for (let j = 0; j < x.length; j++) e += beta[j + 1] * x[j]; return 1 / (1 + Math.exp(-e)); };

/* ---------------------------------------------------------------- transforms fitted on a set of TRAIN rows */
/** target threshold (top 5% of the rows' next-day share) + one ECDF per rank feature + dummy means */
function makeTransform(rowsSub) {
  const tS = rowsSub.map((r) => r.target).sort((a, b) => b - a);
  const thr = tS[Math.ceil(TOP_SHARE * tS.length) - 1];
  const ecdf = {}, dummyMean = {};
  for (const ft of FEATURES) {
    const vals = rowsSub.map((r) => r.f[ft.id]).filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
    if (ft.kind === 'rank') ecdf[ft.id] = vals; else dummyMean[ft.id] = vals.length ? mean(vals) : 0;
  }
  return { thr, ecdf, dummyMean };
}
/** mid-rank of x in a sorted sample, in [0, 1]; missing -> 0.5 (neutral) */
function rankIn(s, x) {
  if (x == null || !Number.isFinite(x) || !s.length) return 0.5;
  const lo = lowerBound(s, x);
  let lo2 = lo, hi2 = s.length; while (lo2 < hi2) { const m = (lo2 + hi2) >> 1; if (s[m] <= x) lo2 = m + 1; else hi2 = m; }
  return (lo + lo2) / 2 / s.length;
}
const labelOf = (T, r) => (r.target >= T.thr && T.thr > 0 ? 1 : 0);
/** uncentred value per feature: rank in [0,1] or the raw 0/1 dummy */
const rawCode = (T, r) => FEATURES.map((ft) => (ft.kind === 'rank' ? rankIn(T.ecdf[ft.id], r.f[ft.id]) : (r.f[ft.id] || 0)));
/** centred design row over ALL features (rank - 0.5, dummy - train mean) */
const encode = (T, r) => { const c = rawCode(T, r); return FEATURES.map((ft, j) => (ft.kind === 'rank' ? c[j] - 0.5 : c[j] - T.dummyMean[ft.id])); };

/** contiguous K-fold split of the train rows (time order), purged; threshold + ECDFs refitted per fold */
function buildFolds(trainRows) {
  const n = trainRows.length, folds = [];
  for (let k = 0; k < CV_FOLDS; k++) {
    const s = Math.floor(k * n / CV_FOLDS), e = Math.floor((k + 1) * n / CV_FOLDS);
    const tr = []; for (let j = 0; j < n; j++) if (j < s - PURGE || j >= e + PURGE) tr.push(j);
    const T = makeTransform(tr.map((j) => trainRows[j]));
    const X = new Array(n), y = new Array(n).fill(0);
    for (const j of tr) { X[j] = encode(T, trainRows[j]); y[j] = labelOf(T, trainRows[j]); }
    for (let j = s; j < e; j++) { X[j] = encode(T, trainRows[j]); y[j] = labelOf(T, trainRows[j]); }
    folds.push({ s, e, tr, X, y, thr: T.thr });
  }
  return folds;
}
/** lambda by purged CV; returns the CV table and the out-of-fold scores / fold labels at the chosen lambda */
function chooseLambda(folds, cols, n) {
  const FX = folds.map((fd) => {
    const X = new Array(n);
    for (const j of fd.tr) X[j] = cols.map((c) => fd.X[j][c]);
    for (let j = fd.s; j < fd.e; j++) X[j] = cols.map((c) => fd.X[j][c]);
    return X;
  });
  const yOof = new Array(n).fill(0);
  for (const fd of folds) for (let j = fd.s; j < fd.e; j++) yOof[j] = fd.y[j];
  const table = [], oofs = [];
  for (const lambda of LAMBDAS) {
    const oof = new Float64Array(n); let okFolds = 0; const foldAucs = [];
    for (let k = 0; k < folds.length; k++) {
      const fd = folds[k];
      let pos = 0; for (const j of fd.tr) pos += fd.y[j];
      if (pos < 2 || pos === fd.tr.length) { for (let j = fd.s; j < fd.e; j++) oof[j] = pos / Math.max(1, fd.tr.length); continue; }
      const beta = fitLogit(FX[k], fd.y, fd.tr, lambda); okFolds++;
      for (let j = fd.s; j < fd.e; j++) oof[j] = predict(beta, FX[k][j]);
      const fa = auc(Array.from(oof.subarray(fd.s, fd.e)), yOof.slice(fd.s, fd.e)); if (fa != null) foldAucs.push(fa);
    }
    let ll = 0; for (let j = 0; j < n; j++) { const p = Math.min(Math.max(oof[j], 1e-6), 1 - 1e-6); ll += yOof[j] ? -Math.log(p) : -Math.log(1 - p); }
    /* pooled OOF AUC mixes fold-specific intercepts (meaningless when the penalty flattens the slopes);
       the mean of within-fold AUCs is the cleaner read */
    table.push({ lambda, oofLogLoss: r4(ll / n), oofAuc: r4(auc(Array.from(oof), yOof)), foldAucMean: foldAucs.length ? r4(mean(foldAucs)) : null,
      foldsWithAuc: foldAucs.length, foldsFitted: okFolds });
    oofs.push(oof);
  }
  let bi = 0;
  for (let j = 1; j < table.length; j++) {
    const t = table[j], b = table[bi];
    if (t.oofLogLoss < b.oofLogLoss - 1e-9 || (Math.abs(t.oofLogLoss - b.oofLogLoss) <= 1e-9 && t.lambda > b.lambda)) bi = j;
  }
  return { lambda: table[bi].lambda, table, oof: Array.from(oofs[bi]), yOof };
}

/* ---------------------------------------------------------------- provenance */
function provenance() {
  let gitHead = null;
  try { gitHead = execSync('git rev-parse HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) { gitHead = null; }
  let scriptTracked = null;
  try { scriptTracked = execSync('git status --porcelain -- bt-premove-days.js', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'clean'; } catch (e) { scriptTracked = null; }
  return { scriptSha256: sha256File(__filename), gitHead, scriptGitStatus: scriptTracked, marketContextSha256: sha256File(CTX_FILE),
    official: !PSEUDO, pseudo: PSEUDO, designOverrides: DESIGN_OVERRIDES.map((k) => `${k}=${PMD_ENV[k]}`) };
}
function priorOfficialLooks() {
  if (!fs.existsSync(VERDICT_LOG)) return [];
  return fs.readFileSync(VERDICT_LOG, 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch (e) { return { unparsable: l.slice(0, 80) }; } });
}

/* ---------------------------------------------------------------- main */
async function main() {
  const t0 = Date.now();
  console.log('bt-premove-days.js — docs/191 §7 S2: can a big-move DAY be flagged before it comes?');
  /* 0. run-type guards (before any data is read) */
  if (PSEUDO) {
    console.log(`  PSEUDO run (design overrides: ${DESIGN_OVERRIDES.map((k) => `${k}=${PMD_ENV[k]}`).join(' ')}) — its verdict is NOT the docs/191 verdict`);
    if (samePath(OUT, OFFICIAL_OUT)) { console.error(`  REFUSED: a pseudo run may not write ${path.relative(ROOT, OFFICIAL_OUT)}; set PMD_OUT to a scratch file`); process.exit(2); }
    if (ALLOW_PARTIAL_TEST && SPLIT === OFFICIAL.SPLIT) { console.error('  REFUSED: PMD_ALLOW_PARTIAL_TEST is never allowed on the docs/191 split (it would be an extra look at a partial test era)'); process.exit(2); }
    if (SPLIT > OFFICIAL.SPLIT) { console.error(`  REFUSED: a pseudo run may not move the split past ${OFFICIAL.SPLIT} (test-era days would be fitted and scored as "train")`); process.exit(2); }
    if (!TRAIN_ONLY && TEST_TO >= OFFICIAL.SPLIT) { console.error(`  REFUSED: a pseudo run may not evaluate event days >= ${OFFICIAL.SPLIT} (the docs/191 test era). Use PMD_TEST_TO < ${OFFICIAL.SPLIT}, or PMD_TRAIN_ONLY=1`); process.exit(2); }
  }
  const prov = provenance();

  /* 1. trading calendar + files */
  const stkDays = fs.existsSync(STK_DIR) ? fs.readdirSync(STK_DIR).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).map((f) => isoOfStamp(f.slice(4, 12))) : [];
  const eqFiles = new Map();
  for (const f of fs.existsSync(EQ_DIR) ? fs.readdirSync(EQ_DIR) : []) if (/^eq-\d{8}\.csv\.gz$/.test(f)) eqFiles.set(isoOfStamp(f.slice(3, 11)), path.join(EQ_DIR, f));
  const calFull = [...new Set([...stkDays, ...eqFiles.keys()])].sort();   // every known trading day (for days-to-expiry)
  const calFullIdx = new Map(calFull.map((d, i) => [d, i]));
  const cal = calFull.filter((d) => d >= TRAIN_FROM && d <= TEST_TO);
  const calIdx = new Map(cal.map((d, i) => [d, i]));
  const calInTrain = cal.filter((d) => d < SPLIT).length, calInTest = cal.length - calInTrain;

  /* 2. market context */
  const ctx = await loadContext();
  for (const line of ctx.fetched) console.log('  fetched ' + line);
  if (ctx.fromCache) console.log(`  market context re-used from ${path.relative(ROOT, CTX_FILE)} (fetched ${ctx.cacheFetchedAt})`);
  const ctxCover = {};
  for (const k of Object.keys(SYMS)) {
    const s = ctx.series[k];
    ctxCover[k] = { sym: SYMS[k], bars: s.bars.length, first: s.bars.length ? s.bars[0].d : null, last: s.bars.length ? s.bars[s.bars.length - 1].d : null, error: s.error };
  }
  const nifty = ctx.series.nifty.bars; let flatOpen = 0;
  for (let j = 1; j < nifty.length; j++) if (nifty[j].o != null && Math.abs(nifty[j].o / nifty[j - 1].c - 1) < 1e-6) flatOpen++;
  ctxCover.nifty.barsWithOpenEqualPrevClose = flatOpen;
  const calSet = new Set(cal);
  ctxCover.nifty.yahooSessionsNotInNseFiles = nifty.filter((b) => b.d >= cal[0] && b.d <= cal[cal.length - 1] && !calSet.has(b.d)).map((b) => b.d);

  /* 3. one pass over the calendar */
  const aggs = new Array(cal.length).fill(null);
  const unreadable = [];
  let loaded = 0;
  for (let i = 0; i < cal.length; i++) {
    const f = eqFiles.get(cal[i]); if (!f) continue;
    let rows;
    try { rows = readEq(f); } catch (e) { unreadable.push(`${cal[i]} ${String(e.message).slice(0, 60)}`); continue; }
    if (!rows.length) { unreadable.push(`${cal[i]} empty`); continue; }
    aggs[i] = processDay(i, cal[i], i > 0 ? cal[i - 1] : null, rows); loaded++;
  }
  const loadedTrain = aggs.filter((a) => a && a.date < SPLIT).length, loadedTest = loaded - loadedTrain;
  const gaps = []; { let s = null; for (let i = 0; i < cal.length; i++) { if (!aggs[i]) { if (s == null) s = i; } else if (s != null) { gaps.push([cal[s], cal[i - 1], i - s]); s = null; } } if (s != null) gaps.push([cal[s], cal[cal.length - 1], cal.length - s]); }
  const coverage = { calendarDays: cal.length, calendarTrain: calInTrain, calendarTest: calInTest, eqFilesLoaded: loaded, loadedTrain, loadedTest,
    unreadable, missingRanges: gaps.length, largestGaps: gaps.slice().sort((a, b) => b[2] - a[2]).slice(0, 8).map((g) => `${g[0]}..${g[1]} (${g[2]} days)`),
    complete: loaded >= 0.99 * cal.length,
    corporateActions: { note: 'legacy CM PREVCLOSE is raw (not adjusted); splits/bonuses detected from the FO OI multiplier (futOi - futChgOi) / futOi(t-1)',
      byOiMultiplier: CA.byOi, byPrevCloseMismatch: CA.byPrevClose, excludedStockDays: CA.excluded.length, excluded: CA.excluded.slice(0, 200),
      detected: CA.list.slice(0, 400), missingSessionBefore: CA.missingSessionBefore,
      remainingMovesBeyond25pct: CA.extreme.length, remainingMovesBeyond25pctList: CA.extreme.slice(0, 200) } };
  console.log(`  calendar ${cal.length} trading days (${cal[0]}..${cal[cal.length - 1]}); bhav-equity loaded ${loaded} (train-era ${loadedTrain}, test-era ${loadedTest})` +
    `${coverage.complete ? '' : '  ** PARTIAL DATA **'}; unreadable ${unreadable.length}; missing ranges ${gaps.length}`);
  console.log(`  corporate actions: ${CA.byOi} splits/bonuses fixed by the OI multiplier, ${CA.byPrevClose} by an adjusted prevClose, ` +
    `${CA.excluded.length} ambiguous stock-days excluded; ${CA.extreme.length} stock-days still move >= 25% (listed in the JSON for audit)`);
  console.log(`  sessions missing from the NSE files (detected the day after): before ${CA.missingSessionBefore.join(', ') || 'none'}`);

  /* 4. rows: features of day t, target = share5 of day t+1 */
  const missingSet = new Set(CA.missingSessionBefore);
  const rows = []; let burnIn = 0, alignExample = null, dteBeyondCalendar = 0;
  const calDropped = [];
  for (let i = 0; i + 1 < cal.length; i++) {
    const a = aggs[i], b = aggs[i + 1];
    if (!a || !b || b.share5 == null) continue;
    const d = cal[i], dn = cal[i + 1], dp = i > 0 ? cal[i - 1] : null, dp5 = i >= 5 ? cal[i - 5] : null;
    /* t+1 follows a session that is not in the data -> t+1 is not the session after t; and on the next row the
       1-day NIFTY / VIX features of t span two sessions. Both rows are dropped. */
    if (missingSet.has(dn)) { calDropped.push(`${d}->${dn} (a session between t and t+1 is not in the data)`); continue; }
    if (missingSet.has(d)) { calDropped.push(`${d}->${dn} (day t follows a session that is not in the data)`); continue; }
    if (a.medVolSurge == null) { burnIn++; continue; }
    const f = {};
    for (const k of FEATURES) if (k.group === 'eq') f[k.id] = a[k.id];
    const N = ctx.series.nifty.byDate, cur = N.get(d), pn = dp ? N.get(dp) : null;
    f.niftyRet = cur && pn && pn.c > 0 ? cur.c / pn.c - 1 : null;
    f.niftyAbsRet = f.niftyRet == null ? null : Math.abs(f.niftyRet);
    f.niftyRange = cur && pn && pn.c > 0 && cur.h != null && cur.l != null ? (cur.h - cur.l) / pn.c : null;
    f.niftyGap = cur && pn && pn.c > 0 && cur.o > 0 ? cur.o / pn.c - 1 : null;
    f.niftyAbsGap = f.niftyGap == null ? null : Math.abs(f.niftyGap);
    const VX = ctx.series.vix.byDate, vc = VX.get(d), v1 = dp ? VX.get(dp) : null, v5 = dp5 ? VX.get(dp5) : null;
    f.vix = vc ? vc.c : null;
    f.vixChg1 = vc && v1 && v1.c > 0 ? vc.c / v1.c - 1 : null;
    f.vixChg5 = vc && v5 && v5.c > 0 ? vc.c / v5.c - 1 : null;
    const us = usReturn(ctx.series.spx.bars, d, dn), cr = usReturn(ctx.series.crude.bars, d, dn);
    f.spxRet = us.v; f.spxAbsRet = us.v == null ? null : Math.abs(us.v);
    f.crudeRet = cr.v; f.crudeAbsRet = cr.v == null ? null : Math.abs(cr.v);
    if (!alignExample && us.v != null && us.from !== us.to) alignExample = { indiaDayT: d, indiaDayT1: dn, spxBarUsedFrom: us.from, spxBarUsedTo: us.to, crudeFrom: cr.from || null, crudeTo: cr.to || null };
    const dow = new Date(dn + 'T00:00:00Z').getUTCDay();
    f.dowMon = dow === 1 ? 1 : 0; f.dowTue = dow === 2 ? 1 : 0; f.dowWed = dow === 3 ? 1 : 0; f.dowThu = dow === 4 ? 1 : 0;
    /* trading days from t+1 to its expiry, on the FULL file calendar; an expiry after the last known day is unknown */
    const exp = b.nearExp; let dte = null;
    if (exp && exp >= dn) {
      if (exp <= calFull[calFull.length - 1]) dte = lowerBound(calFull, exp) - calFullIdx.get(dn);
      else dteBeyondCalendar++;
    }
    f.dteNext = dte;
    rows.push({ t: d, e: dn, ei: i + 1, target: b.share5, nNext: b.nR, f });
  }
  const trainRows = rows.filter((r) => r.e >= TRAIN_FROM && r.e < SPLIT);
  const testRows = rows.filter((r) => r.e >= SPLIT && r.e <= TEST_TO);
  console.log(`  rows (t -> t+1 with both days loaded): ${rows.length}; burn-in skipped ${burnIn}; dropped around missing sessions ${calDropped.length}; ` +
    `dteNext unknown (expiry after the last known day) ${dteBeyondCalendar}; train ${trainRows.length}, test ${testRows.length}`);

  const result = {
    study: 'docs/191 §7 S2 — big-move DAYS', script: 'bt-premove-days.js', runAt: new Date().toISOString(),
    provenance: prov,
    config: { TRAIN_FROM, SPLIT, TEST_TO, MIN_TEST_DAYS, MIN_TRAIN_DAYS, MIN_POS, MIN_EPISODES, EPISODE_GAP, FRESH_LOOKBACK, BOOT, BLOCK, BLOCK_LONG_MIN, SEED,
      TOP_SHARE, TOP_DECILE, LAMBDAS, CV_FOLDS, PURGE, GATE, BASIS_MIN_DC, envOverrides: PMD_ENV },
    coverage: Object.assign(coverage, { rowsDroppedAroundMissingSessions: calDropped, dteNextUnknownBeyondCalendar: dteBeyondCalendar }),
    context: { cover: ctxCover, alignment: 'row (t -> t+1) uses US bars dated < t+1 against US bars dated < t; for consecutive days that is the bar dated t, never t+1.', alignExample },
    deviations: DEVIATIONS, limits: LIMITS,
  };
  const finish = (verdict, why, extra) => {
    const shown = PSEUDO ? `PSEUDO ${verdict} (not the docs/191 verdict)` : verdict;
    result.gate = Object.assign({ verdict: shown, why }, extra || {});
    result.elapsedSec = Math.round((Date.now() - t0) / 1000);
    fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
    console.log(`\n  S2 GATE: ${shown}${extra && extra.tag ? ` [${extra.tag}]` : ''} — ${why}`);
    if (extra && extra.qualifierLine) console.log(`  ${extra.qualifierLine}`);
    if (extra && extra.reading) console.log(`  reading: ${extra.reading}`);
    console.log('\n  limits:'); for (const l of LIMITS) console.log('   - ' + l);
    console.log('\n  deviations from docs/191:'); DEVIATIONS.forEach((d, j) => console.log(`   ${j + 1}. ${d}`));
    console.log(`\n  wrote ${path.relative(ROOT, OUT) || OUT} (${result.elapsedSec}s)`);
  };

  if (trainRows.length < MIN_TRAIN_DAYS) return finish('NOT EVALUABLE', `only ${trainRows.length} train rows (< ${MIN_TRAIN_DAYS}); bhav-equity download incomplete`);

  /* 5. target threshold + rank ECDFs on TRAIN only */
  const T = makeTransform(trainRows), thr = T.thr;
  const all = trainRows.concat(testRows);
  const y = all.map((r) => labelOf(T, r));
  const nTr = trainRows.length, trIdx = [...Array(nTr).keys()], teIdx = testRows.map((_, j) => nTr + j);
  const trainPos = trIdx.reduce((s, r) => s + y[r], 0);

  /* big-move day status of any calendar day (train threshold), and of the 5 days before each row's event day */
  const bigDayAt = (ci) => { const a = ci >= 0 && ci < aggs.length ? aggs[ci] : null; return a && a.share5 != null ? (a.share5 >= thr && thr > 0 ? 1 : 0) : null; };
  const priorBig = all.map((r) => { let unknown = false; for (let q = 1; q <= FRESH_LOOKBACK; q++) { const b = bigDayAt(r.ei - q); if (b === 1) return 'some'; if (b == null) unknown = true; } return unknown ? 'unknown' : 'none'; });
  const isOnset = all.map((r, j) => y[j] === 1 && priorBig[j] === 'none');
  const keepOnset = all.map((r, j) => y[j] === 0 || isOnset[j]);
  const nOf = (idx) => {
    const pos = idx.filter((r) => y[r]);
    const eps = []; let cur = null;
    for (const r of pos) { const e = all[r].ei; if (!cur || e - cur.lastI > EPISODE_GAP) { cur = { from: all[r].e, to: all[r].e, firstI: e, lastI: e, days: 0 }; eps.push(cur); } cur.days++; cur.lastI = e; cur.to = all[r].e; }
    const spans = eps.map((p) => p.lastI - p.firstI + 1);
    return { bigMoveDays: pos.length, episodes: eps.length, freshOnsets: pos.filter((r) => isOnset[r]).length,
      repeatDays: pos.filter((r) => priorBig[r] === 'some').length, onsetUnknown: pos.filter((r) => priorBig[r] === 'unknown').length,
      longestEpisodeTradingDays: spans.length ? Math.max(...spans) : 0, mostDaysInOneEpisode: eps.length ? Math.max(...eps.map((p) => p.days)) : 0,
      largestEpisodes: eps.slice().sort((a, b) => b.days - a.days).slice(0, 6).map((p) => `${p.from}..${p.to} ${p.days} days`) };
  };
  const nTrain = nOf(trIdx);
  const BLOCK_LONG = Math.max(BLOCK_LONG_MIN, Math.ceil(nTrain.longestEpisodeTradingDays / 10) * 10);
  result.config.BLOCK_LONG = BLOCK_LONG;
  result.target = { definition: 'share of F&O stocks with |close/prevClose-1| >= 5% on day t+1 >= train 95th-percentile value',
    threshold: r4(thr), trainRows: nTr, trainPositives: trainPos, trainRate: r4(trainPos / nTr),
    trainShareMedian: r4(quantile(trainRows.map((r) => r.target).sort((a, b) => a - b), 0.5)), trainN: nTrain };
  console.log(`  target: next-day share of |r|>=5% >= ${(thr * 100).toFixed(2)}% (train 95th pct) -> train ${trainPos}/${nTr} = ${(100 * trainPos / nTr).toFixed(1)}% big-move days`);
  console.log(`  train n: ${nTrain.bigMoveDays} big-move days = ${nTrain.episodes} episodes (<= ${EPISODE_GAP} trading days apart), ${nTrain.freshOnsets} fresh onsets ` +
    `(no big day in the ${FRESH_LOOKBACK} before), ${nTrain.repeatDays} repeats; longest episode ${nTrain.longestEpisodeTradingDays} trading days -> long bootstrap block ${BLOCK_LONG}`);
  console.log(`   largest train episodes: ${nTrain.largestEpisodes.join('; ')}`);
  if (trainPos < MIN_POS) return finish('NOT EVALUABLE', `only ${trainPos} train big-move days (< ${MIN_POS})`);
  if (nTrain.episodes < MIN_EPISODES) return finish('NOT EVALUABLE', `only ${nTrain.episodes} train big-move episodes (< ${MIN_EPISODES})`);

  /* 6. train-quantile ranks (final transform) */
  const missing = {};
  for (const ft of FEATURES) {
    const isMiss = (r) => r.f[ft.id] == null || !Number.isFinite(r.f[ft.id]);
    missing[ft.id] = { train: trainRows.filter(isMiss).length, test: testRows.filter(isMiss).length };
  }
  const RAW = all.map((r) => rawCode(T, r));
  const R = Object.fromEntries(FEATURES.map((ft, j) => [ft.id, RAW.map((c) => c[j])]));  // feature id -> rank / dummy over `all`
  const XALL = all.map((r) => encode(T, r));
  result.missingValues = missing;
  result.featureTrainQuantiles = Object.fromEntries(FEATURES.filter((f) => f.kind === 'rank').map((f) => {
    const s = T.ecdf[f.id]; return [f.id, { p10: r4(quantile(s, 0.1)), p50: r4(quantile(s, 0.5)), p90: r4(quantile(s, 0.9)), n: s.length }];
  }));

  /* ONE look at the test period, on complete data: an incomplete test era is not evaluated at all.
     The decision uses data completeness only — never a count of test labels. */
  const testEraComplete = calInTest > 0 && loadedTest >= 0.99 * calInTest;
  const testOk = !TRAIN_ONLY && (testEraComplete || (PSEUDO && ALLOW_PARTIAL_TEST)) && testRows.length >= MIN_TEST_DAYS;
  const blocks = [BLOCK, BLOCK_LONG];
  const bootSets = testOk ? blocks.map((L, bi) => blockResamples(teIdx.length, BOOT, L, mulberry32(SEED + bi)).map((b) => Int32Array.from(b, (j) => teIdx[j]))) : null;
  const onsetBootSets = testOk ? bootSets.map((set) => set.map((b) => b.filter((r) => keepOnset[r]))) : null;
  const teOnsetIdx = teIdx.filter((r) => keepOnset[r]);

  /* 7. models */
  const folds = buildFolds(trainRows);
  const trOnsetIdx = trIdx.filter((r) => keepOnset[r]);
  const models = {};
  const evalOn = (score, flag, idx, sets) => {
    const a = auc(score, y, idx), L = liftOf(flag, y, idx);
    const out = { auc: r4(a), lift: r3(L.lift), flagged: L.nf, hits: L.pf, positives: L.np, days: idx.length, precision: r4(L.precision), baseRate: r4(L.base) };
    blocks.forEach((Lb, bi) => {
      const bA = [], bL = [];
      for (const b of sets[bi]) { bA.push(auc(score, y, b)); bL.push(liftOf(flag, y, b).lift); }
      const ca = ci(bA), cl = ci(bL);
      out[`aucCI95_block${Lb}`] = [r4(ca[0]), r4(ca[1])];
      out[`liftCI95_block${Lb}`] = [r3(cl[0]), r3(cl[1])];
      out[`liftResamplesValid_block${Lb}`] = cl[2];
    });
    return out;
  };
  for (const [name, ids] of Object.entries(VARIANTS)) {
    const cols = ids.map((id) => FIDX[id]);
    const X = XALL.map((x) => cols.map((c) => x[c]));
    const cv = chooseLambda(folds, cols, nTr);
    const beta = fitLogit(X, y, trIdx, cv.lambda);
    const score = X.map((x) => predict(beta, x));
    const trScores = trIdx.map((r) => score[r]).sort((a, b) => a - b);
    const cut = quantile(trScores, TOP_DECILE);
    const flag = score.map((s) => (s >= cut ? 1 : 0));
    const cvRow = cv.table.find((t) => t.lambda === cv.lambda);
    /* out-of-fold AUC on fresh onsets (fold-refitted threshold for the label; freshness from the train threshold) */
    const oofOnset = []; const oofOnsetY = [];
    for (let j = 0; j < nTr; j++) { const pos = cv.yOof[j] === 1; if (!pos || priorBig[j] === 'none') { oofOnset.push(cv.oof[j]); oofOnsetY.push(pos ? 1 : 0); } }
    const m = { features: ids.length, lambda: cv.lambda, cv: cv.table,
      coefficients: [{ id: '(intercept)', beta: r4(beta[0]) }].concat(ids.map((id, j) => ({ id, beta: r4(beta[j + 1]) })).sort((a, b) => Math.abs(b.beta) - Math.abs(a.beta))),
      train: { auc: r4(auc(score, y, trIdx)), cvAuc: cvRow.oofAuc, cvFoldAucMean: cvRow.foldAucMean, cvAucFreshOnsets: r4(auc(oofOnset, oofOnsetY)),
        aucFreshOnsetsInSample: r4(auc(score, y, trOnsetIdx)), topDecileCut: r4(cut),
        ...(() => { const L = liftOf(flag, y, trIdx); return { lift: r3(L.lift), flagged: L.nf, hits: L.pf, base: r4(L.base) }; })() } };
    if (testOk) {
      m.test = evalOn(score, flag, teIdx, bootSets);
      m.testFreshOnsets = evalOn(score, flag, teOnsetIdx, onsetBootSets);
    }
    m._score = score; m._flag = flag;
    models[name] = m;
  }

  /* 8. single features (train and test) */
  const single = [];
  const mTests = FEATURES.length * 2;
  for (const ft of FEATURES) {
    const rk = R[ft.id];
    const top = rk.map((x) => (ft.kind === 'rank' ? (x >= TOP_DECILE ? 1 : 0) : (x === 1 ? 1 : 0)));
    const bot = rk.map((x) => (ft.kind === 'rank' ? (x <= 1 - TOP_DECILE ? 1 : 0) : (x === 0 ? 1 : 0)));
    const ex = all.map((r) => r.f[ft.id] == null || !Number.isFinite(r.f[ft.id]));
    if (ft.kind === 'rank') for (let j = 0; j < all.length; j++) if (ex[j]) { top[j] = 0; bot[j] = 0; }
    const aTr = auc(rk, y, trIdx);
    const row = { id: ft.id, label: ft.label, avail: ft.avail, kind: ft.kind,
      train: { top: r3(liftOf(top, y, trIdx).lift), bottom: r3(liftOf(bot, y, trIdx).lift), auc: r4(aTr), topN: liftOf(top, y, trIdx).nf, bottomN: liftOf(bot, y, trIdx).nf } };
    if (testOk) {
      const sgn = aTr != null && aTr < 0.5 ? -1 : 1;
      const oriented = rk.map((x) => sgn * x);
      row.test = { aucOriented: r4(auc(oriented, y, teIdx)) };
      for (const [tail, flag] of [['top', top], ['bottom', bot]]) {
        const L = liftOf(flag, y, teIdx);
        /* continuity-corrected log-lift, (hits + 0.5) / (flagged + 1): a resample with zero hits counts
           (as a very low lift) instead of being dropped, which would understate the SE */
        const cc = (q) => (q.nf && q.np ? Math.log(((q.pf + 0.5) / (q.nf + 1)) / (q.np / q.n)) : null);
        const lc = cc(L);
        const trainLift = row.train[tail];
        const out = { lift: r3(L.lift), n: L.nf, hits: L.pf };
        let allOk = L.lift != null && L.lift >= 1.5 && trainLift != null && trainLift > 1;
        blocks.forEach((Lb, bi) => {
          const bq = bootSets[bi].map((b) => liftOf(flag, y, b));
          const c = ci(bq.map((q) => q.lift));
          const logs = bq.map(cc).filter((x) => x != null), se = logs.length > 10 ? sd(logs) : null;
          const z = L.lift != null && lc != null && se > 0 ? lc / se : null;
          const p = z == null ? null : 2 * (1 - V.normCdf(Math.abs(z)));
          out[`ci95_block${Lb}`] = [r3(c[0]), r3(c[1])];
          out[`pBonferroni_block${Lb}`] = p == null ? null : r4(Math.min(1, p * mTests));
          allOk = allOk && c[0] != null && c[0] > 1 && p != null && p * mTests < 0.05;
        });
        out.detects = allOk;
        row.test[tail] = out;
      }
    }
    single.push(row);
  }
  result.singleFeatures = { bonferroniTests: mTests, rows: single };
  result.models = Object.fromEntries(Object.entries(models).map(([k, m]) => { const { _score, _flag, ...rest } = m; return [k, rest]; }));

  /* 9. print (train) */
  const fm = models.full;
  console.log(`\n  FULL model (${fm.features} features, lambda ${fm.lambda} by 5-fold purged CV on train, threshold + ranks refitted per fold)`);
  console.log(`   train AUC ${fm.train.auc} (in-sample) · CV AUC ${fm.train.cvAuc} pooled / ${fm.train.cvFoldAucMean} fold-mean · CV AUC on fresh onsets ${fm.train.cvAucFreshOnsets} · ` +
    `train top-decile lift ${fm.train.lift} (${fm.train.hits}/${fm.train.flagged} vs base ${fm.train.base})`);
  console.log('   largest coefficients (on centred train-quantile ranks): ' + fm.coefficients.filter((c) => c.id !== '(intercept)').slice(0, 10).map((c) => `${c.id} ${c.beta > 0 ? '+' : ''}${c.beta}`).join(', '));
  for (const nm of ['closeOnly', 'persistence', 'vixOnly']) {
    const m = models[nm];
    console.log(`   ${nm}: ${m.features} features, lambda ${m.lambda}, train AUC ${m.train.auc}, CV AUC ${m.train.cvAuc} pooled / ${m.train.cvFoldAucMean} fold-mean, CV AUC on fresh onsets ${m.train.cvAucFreshOnsets}`);
  }
  const byTrain = single.filter((s) => s.kind === 'rank').map((s) => ({ id: s.id, auc: s.train.auc, top: s.train.top, bottom: s.train.bottom })).sort((a, b) => Math.abs(b.auc - 0.5) - Math.abs(a.auc - 0.5));
  console.log('   single features, train AUC (top-decile lift / bottom-decile lift): ' + byTrain.slice(0, 8).map((s) => `${s.id} ${s.auc} (${s.top}/${s.bottom})`).join(', '));

  if (!testOk) {
    const why = TRAIN_ONLY ? 'PMD_TRAIN_ONLY=1 (train-only dry run)'
      : !(testEraComplete || (PSEUDO && ALLOW_PARTIAL_TEST))
        ? `test era only ${loadedTest}/${calInTest} trading days loaded (need >= 99%) — bhav-equity download incomplete`
        : `${testRows.length} usable test rows (need >= ${MIN_TEST_DAYS})`;
    result.test = { evaluated: false, why: why + '; no test number was computed' };
    return finish('NOT EVALUABLE', `test period not evaluated: ${why}`);
  }

  /* 10. the test look */
  const looks = PSEUDO ? [] : priorOfficialLooks();
  if (!PSEUDO) console.log(`\n  OFFICIAL test-period look #${looks.length + 1}${looks.length ? ` — earlier looks: ${looks.map((l) => `${l.runAt} ${l.verdict} (sha ${String(l.scriptSha256).slice(0, 12)})`).join('; ')}` : ''}`);
  const nTest = nOf(teIdx);
  console.log(`  test n: ${nTest.bigMoveDays} big-move days in ${teIdx.length} days = ${nTest.episodes} episodes, ${nTest.freshOnsets} fresh onsets, ${nTest.repeatDays} repeats, ${nTest.onsetUnknown} unknown`);
  const fmtCi = (t, key) => blocks.map((Lb) => `[${(t[`${key}_block${Lb}`] || []).join(', ')}]b${Lb}`).join(' ');
  for (const nm of Object.keys(models)) {
    const t = models[nm].test, o = models[nm].testFreshOnsets;
    console.log(`   TEST ${nm}: AUC ${t.auc} ${fmtCi(t, 'aucCI95')} · top-decile lift ${t.lift} ${fmtCi(t, 'liftCI95')} · ${t.hits}/${t.flagged} flagged days were big-move days vs base ${t.baseRate} (${t.positives}/${t.days})`);
    console.log(`        fresh onsets: AUC ${o.auc} ${fmtCi(o, 'aucCI95')} · lift ${o.lift} ${fmtCi(o, 'liftCI95')} · ${o.hits}/${o.flagged} (${o.positives} onsets in ${o.days} days)`);
  }
  const det = single.filter((s) => s.test && (s.test.top.detects || s.test.bottom.detects)).map((s) => s.id);
  const bestTest = single.filter((s) => s.test).map((s) => ({ id: s.id, top: s.test.top.lift, ci: s.test.top[`ci95_block${BLOCK}`], auc: s.test.aucOriented })).sort((a, b) => (b.top || 0) - (a.top || 0)).slice(0, 8);
  console.log(`   single features, TEST top-decile lift [CI b${BLOCK}]: ` + bestTest.map((s) => `${s.id} ${s.top} [${s.ci.join(',')}]`).join(', '));
  console.log(`   single features passing the §6 rules with both block lengths (informational): ${det.length ? det.join(', ') : 'none'}`);

  const gateOf = (t) => {
    const okAuc = t.auc != null && t.auc >= GATE.auc, okLift = t.lift != null && t.lift >= GATE.lift;
    const okCi = blocks.every((Lb) => { const c = t[`liftCI95_block${Lb}`]; return c && c[0] != null && c[0] > 1; });
    return { aucAtLeast065: okAuc, liftAtLeast2: okLift, liftCiExcludes1BothBlocks: okCi, pass: okAuc && okLift && okCi };
  };
  const gates = Object.fromEntries(GATED.map((nm) => [nm, gateOf(models[nm].test)]));
  const onsetGate = gateOf(models.full.testFreshOnsets);
  /* paired bootstrap of the fresh-onset AUC difference, full - persistence (same resamples) */
  const sF = models.full._score, sP = models.persistence._score;
  const aDiff = (auc(sF, y, teOnsetIdx) != null && auc(sP, y, teOnsetIdx) != null) ? auc(sF, y, teOnsetIdx) - auc(sP, y, teOnsetIdx) : null;
  const diffCi = {};
  blocks.forEach((Lb, bi) => {
    const d = onsetBootSets[bi].map((b) => { const a1 = auc(sF, y, b), a2 = auc(sP, y, b); return a1 == null || a2 == null ? null : a1 - a2; });
    const c = ci(d); diffCi[Lb] = [r4(c[0]), r4(c[1])];
  });
  const beatsPersistence = aDiff != null && blocks.every((Lb) => diffCi[Lb][0] != null && diffCi[Lb][0] > 0);
  const ft = models.full.test, g = gates.full;
  result.test = { evaluated: true, n: nTest, gateChecks: gates, freshOnsetGate: onsetGate,
    freshOnsetAucDiffFullMinusPersistence: { diff: r4(aDiff), ci95: diffCi, beatsPersistence } };
  const yn = (b) => (b ? 'yes' : 'no');
  const why = `test AUC ${ft.auc} (need >= ${GATE.auc}: ${yn(g.aucAtLeast065)}); top-decile lift ${ft.lift} (need >= ${GATE.lift}: ${yn(g.liftAtLeast2)}); ` +
    `lift CI ${fmtCi(ft, 'liftCI95')} excludes 1 with both blocks: ${yn(g.liftCiExcludes1BothBlocks)}; ${nTest.bigMoveDays} test big-move days in ${nTest.episodes} episodes`;
  const qualifierLine = `close-only (known at the close of t): ${gates.closeOnly.pass ? 'PASS' : 'FAIL'} · persistence share5(t) alone: ${gates.persistence.pass ? 'PASS' : 'FAIL'} · ` +
    `full model on ${models.full.testFreshOnsets.positives} fresh onsets: AUC ${models.full.testFreshOnsets.auc}, lift ${models.full.testFreshOnsets.lift} -> onset gate ${onsetGate.pass ? 'PASS' : 'FAIL'} · ` +
    `beats persistence on onsets (paired AUC diff ${r4(aDiff)}, CI ${blocks.map((Lb) => `[${diffCi[Lb].join(', ')}]b${Lb}`).join(' ')} > 0): ${yn(beatsPersistence)}`;
  let reading;
  if (!g.pass) reading = 'FAIL: the day score does not meet the docs/191 S2 gate.';
  else {
    const parts = ['PASS by the docs/191 rule.'];
    if (!gates.closeOnly.pass) parts.push('It does not pass on what is known at the close of t: the pass leans on the US session / delivery, which arrive after the close and overlap the t+1 opening gap.');
    if (gates.persistence.pass) parts.push('Yesterday\'s big-move share alone also passes.');
    if (!beatsPersistence || !onsetGate.pass) parts.push('On fresh onsets it does not clearly beat persistence / pass the gate: what it flags is mostly volatility clustering, not a move flagged before it comes.');
    else parts.push('It also flags fresh onsets better than persistence.');
    reading = parts.join(' ');
  }
  const verdict = g.pass ? 'PASS' : 'FAIL';
  const tag = `close-only ${gates.closeOnly.pass ? 'PASS' : 'FAIL'} · persistence alone ${gates.persistence.pass ? 'PASS' : 'FAIL'} · beats persistence on fresh onsets: ${yn(beatsPersistence)}`;
  if (!PSEUDO) {
    const entry = { runAt: result.runAt, look: looks.length + 1, verdict, tag, why, qualifierLine, scriptSha256: prov.scriptSha256, gitHead: prov.gitHead,
      scriptGitStatus: prov.scriptGitStatus, marketContextSha256: prov.marketContextSha256, out: path.relative(ROOT, OUT) || OUT };
    fs.appendFileSync(VERDICT_LOG, JSON.stringify(entry) + '\n');
    result.test.look = looks.length + 1; result.test.priorLooks = looks;
  }
  return finish(verdict, why, { tag, qualifierLine, reading, docs191Model: 'full' });
}

main().catch((e) => { console.error('bt-premove-days FAILED:', e && e.stack || e); process.exit(1); });
