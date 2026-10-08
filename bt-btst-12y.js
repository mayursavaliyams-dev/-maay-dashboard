#!/usr/bin/env node
/**
 * bt-btst-12y.js — docs/191 §7 companion study S3: a TRUE HOLDOUT of the BTST result.
 *
 *   node --max-old-space-size=12288 bt-btst-12y.js            full run -> bt-data/btst-12y-result.json
 *   node bt-btst-12y.js --from=2014-09-01 --to=2014-12-31 --blind --out=<file>     smoke test
 *   flags: --from / --to (entry dates) · --out=<json> · --blind (every return statistic masked, in the
 *          printout and the JSON; counts stay) · --sample=N (print N raw candidate rows) · --seed · --boot
 *          · --floor/--floor2 (contracts) and --tfloor/--tfloor2 (rupees): used ONLY when the window holds
 *          fewer than 20 calibration days (a smoke test); a full run always calibrates.
 *   A run is FINAL only over the whole archive with bhav-equity complete (missing on <= 0.2% of entry
 *   days, each listed); otherwise the verdict prints "NOT FINAL".
 *
 * THE CLAIM UNDER TEST (MASTER_RESEARCH_PROMPT.md §5.2, found on 554 NSE bhavcopy files
 * 2024-07-08 .. 2026-10-01 only): stock options, buy at the close of T (>= 100 trades), sell at the
 * T+1 OPEN print; one contract per stock-day, ATM to 3% OTM, >= 5 sessions to expiry; four rules —
 * range, volume, OI long build-up, market breadth. 4/4: n 10,252, +3.51% at the open, +2.86% after
 * fees, win 56%. HOLDOUT = entries 2014-09-01 .. 2024-07-05, which that study never saw.
 *
 * WHAT EACH RULE MEANS — replicated from btst.js (the live module), judge() and scan(), but on
 * END-OF-DAY bhavcopy values (btst.js decides at 15:05 on live LTP; see DEVIATIONS):
 *   range   the STOCK's close position in the STOCK's day range, (close-low)/(high-low), from the CM
 *           bhavcopy (bt-data/bhav-equity). CE: >= 0.8 (top 20%); PE: <= 0.2. high == low -> unknown.
 *   volume  the CONTRACT's day volume (contracts) >= 1.5 x its own average day volume. btst.js averages
 *           the past sessions on which the contract traded (zero-volume days dropped) and needs >= 2 of
 *           them; §5.2 says a 5-day average -> the previous 5 sessions, traded ones, >= 2 needed.
 *   oi      long build-up IN THE CONTRACT: premium up (close T > close T-1 of the same contract, the
 *           T-1 close must be a traded print) AND contract OI up (the bhavcopy's change in OI > 0).
 *   market  breadth: share of F&O stocks with close > NSE-adjusted prevClose on T (bhav-equity, >= 20
 *           stocks). CE: >= 0.60; PE: <= 0.40. If bhav-equity lacks T: share of option underlyings up
 *           from bhav-stocks (legacy era: near-month FUTURE close; a stock is skipped on the session
 *           after an expiry, when that future rolls to the next month, and where the source switches
 *           from future to UDiFF spot) — counted and reported.
 *   A rule whose data is missing is null and counts as NOT passed (btst.js: only `true` counts).
 *
 * THE CONTRACT
 *   - near-month expiry only (the live watchlist holds one monthly expiry), >= 5 sessions to expiry
 *     counted like btst.js tradingDaysLeft: sessions in (T, expiry] on the archive's own calendar, plus
 *     any WEEKDAY session the archive lacks (2021-03-30);
 *   - strike distance (CE: K-S, PE: S-K) / S in [0%, 3%], S = the stock's CM close (docs/191 §2);
 *   - traded at T (vol > 0, close > 0) and volume >= the calibrated floor F (stand-in for >= 100 trades);
 *   - one contract per stock-day PER SIDE (CE and PE judged separately; the range and breadth rules
 *     make a 4/4 CE and a 4/4 PE on the same stock-day impossible): the eligible strike NEAREST TO ATM.
 *     Decided before any return was computed. Sensitivities: the most-traded eligible strike, and a
 *     rupee premium-turnover floor instead of a contract floor (lot sizes changed in 2015 and 2024-11).
 *   Entry = NSE's close(T) of the contract (UDiFF ClsPric; legacy CLOSE is the same number): a COMPUTED
 *   close, not the last trade and not an ask. Exit = the SAME contract's OPEN on the next archive day
 *   (row present, vol > 0, open > 0): the day's first trade, at whatever time it happened. A missing
 *   exit is never filled in the gate. It is counted by reason; a missing row is split by the archive's
 *   ±10% strike band around the T+1 CLOSING underlying (out of band adverse / favourable, in band, stock
 *   gone), and the gate is re-computed beside it with the missing exits filled three ways.
 *
 * THE CALENDAR: a night whose T-1->T or T->T+1 step skips a session the weekday archive does not hold
 *   (Saturday / Sunday sessions, weekend Diwali Muhurat sessions, and 2021-03-30, a weekday session whose
 *   F&O bhavcopy NSE does not serve) is excluded; any further Yahoo NIFTY/VIX bar the archive lacks is
 *   added at run time. Weekday Muhurat sessions are in the archive; a night touching one is excluded.
 *
 * CONTROLS (printed beside every 4/4 table and the gate; never gating): the stock's own overnight move
 *   on the same signals (CM open T+1 / NSE-adjusted prevClose T+1 - 1, signed by side); an IV-held
 *   Black-Scholes return (IV from the entry close, repriced at the T+1 CM open); a parity-repriced entry
 *   (max(close, put-call-parity value from the same-strike opposite leg when it traded)); 4/4 by entry
 *   contract volume (<10, 10-49, 50-199, 200+); exits with T+1 volume <= 3; and the stock-day-sides the
 *   calibrated floor removes, per period and year, for every configuration.
 *
 * FEES (inferred from 3.51 -> 2.86, 4.04 -> 3.39, 1.13 -> 0.44, -0.65 -> -1.40: gaps of 0.65-0.75
 *   points that differ by bucket, so not a flat %): the charges.js schedule — Rs 20 per order, STT on
 *   the sell premium (0.15%, the rate btst.js names), exchange 0.03503% and SEBI 0.0001% both sides,
 *   stamp 0.003% on the buy, GST 18% on brokerage + exchange + SEBI — for ONE lot. The lot is the
 *   file's own (UDiFF) or, in legacy files, the GCD of the expiry's OI and OI-change values (OI is in
 *   shares). Applied unchanged to every year. Then 2% / 4% / 6% round trip of the entry premium.
 *
 * GATE (docs/191 §7 S3, fixed before any result): on the holdout, primary configuration, 4/4 rows:
 *   mean after a 4% round trip > 0; day-bootstrap 95% CI above 0; positive in a majority of holdout
 *   years; deflated Sharpe >= 0.95 counting every variant evaluated. All four -> PASS.
 *
 * Reads only bt-data/bhav-stocks, bt-data/bhav-equity and (calendar cross-check only) the Yahoo bar
 * dates in bt-data/market-context.json. No network, no broker, no live state.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const V = require(path.join(__dirname, 'bt-validate.js'));

/* ── fixed design (docs/191 §7 S3) ─────────────────────────────────────────────────────────── */
const STK_DIR = path.join(__dirname, 'bt-data', 'bhav-stocks');
const EQ_DIR = path.join(__dirname, 'bt-data', 'bhav-equity');
const MC_FILE = path.join(__dirname, 'bt-data', 'market-context.json');
const OUT_DEFAULT = path.join(__dirname, 'bt-data', 'btst-12y-result.json');
const HOLDOUT = ['2014-09-01', '2024-07-05'];
const REPL = ['2024-07-08', '2026-10-07'];
const CALIB = ['2024-07-08', '2026-09-30'];          // the original's 554 files end 2026-10-01 -> last entry 09-30
const CALIB_DAYS_ORIG = 553;
const ORIG = {                                        // MASTER_RESEARCH_PROMPT.md §5.2
  '0/4': { n: 53247, mean: -0.65, median: 0.00, win: 44, afterFees: -1.40 },
  '2/4': { n: 50222, mean: 1.13, median: 0.04, win: 50, afterFees: 0.44 },
  '4/4': { n: 10252, mean: 3.51, median: 1.20, win: 56, afterFees: 2.86 },
  '4/4+': { n: 5717, mean: 4.04, median: 1.71, win: 59, afterFees: 3.39 },
};
const RULE = { rangeTop: 0.8, rangeBottom: 0.2, volX: 1.5, volDays: 5, minPastDays: 2, breadthUp: 0.6, breadthDown: 0.4,
  minBreadthN: 20, minDte: 5, otmMin: 0, otmMax: 3 };
const COSTS = [2, 4, 6];
const GATE_COST = 4;
const REPRO_TOL = 1.0;                                // "roughly reproduced" = 4/4 open mean within +-1.0 pt of +3.51
const DTE_BUCKETS = [[5, 9, '5-9'], [10, 14, '10-14'], [15, 9999, '15+']];
const EVOL_BUCKETS = [[0, 9, '<10'], [10, 49, '10-49'], [50, 199, '50-199'], [200, Infinity, '200+']];   // entry-day contract volume
const FEE = { brokeragePerOrder: 20, sttSellPct: 0.15, exchPct: 0.03503, sebiPct: 0.0001, stampBuyPct: 0.003, gstPct: 18 };
const BAND = 0.10;                                    // bt-bhav-stocks.js keep(): |strike / under - 1| <= 0.10, under = that day's CLOSING underlying
const CA_TOL = 0.02;                                  // |NSE prevClose(T+1) / CM close(T) - 1| above this = a corporate action: no model / intrinsic fill
const RF = 0.065;                                     // risk-free rate (R in bt-greek-buy-12y-stocks.js)
/* Diwali Muhurat sessions that fell on a weekday (a one-hour evening session: not a close or an open
   anyone trades BTST around); they are in the archive and a night touching one is excluded */
const MUHURAT = new Set(['2014-10-23', '2015-11-11', '2017-10-19', '2018-11-07', '2021-11-04', '2022-10-24', '2024-11-01', '2025-10-21']);
/* sessions the weekday-only archive does not hold — each probed at NSE's archive on 2026-10-08 (bhavcopy
   served = the session took place): full Saturday sessions (budget days; the 2024 special / DR sessions),
   weekend Diwali Muhurat sessions, the Sunday budget session of 2026-02-01, and one WEEKDAY session whose
   F&O bhavcopy NSE does not serve in either format (2021-03-30; Yahoo NIFTY/VIX have the bar, NIFTY
   close 14,845.10), which the archive builder filed as a holiday */
const SAT_SESSIONS = ['2015-02-28', '2020-02-01', '2024-01-20', '2024-03-02', '2024-05-18', '2025-02-01'];
const WEEKEND_MUHURAT = ['2016-10-30', '2019-10-27', '2020-11-14', '2023-11-12'];
const SUNDAY_SESSIONS = ['2026-02-01'];
const MISSING_WEEKDAY = ['2021-03-30'];
const CONFIGS = [
  { id: 'P', sel: 'atm', metric: 'vol', label: 'PRIMARY: nearest-ATM strike, contract-volume floor' },
  { id: 'S1', sel: 'mostvol', metric: 'vol', label: 'sensitivity: most-traded eligible strike, contract-volume floor' },
  { id: 'S2', sel: 'atm', metric: 'turn', label: 'sensitivity: nearest-ATM strike, rupee premium-turnover floor' },
];
const FILLS = ['totalLoss', 'intrinsic', 'ivHeldModel'];
const DEVIATIONS = [
  '">= 100 trades" -> a contract-VOLUME floor F (legacy files carry no trade count), calibrated on entries 2024-07-08..2026-09-30 (the original\'s 554 files) so the 4/4 sample is closest to 10,252 (known in advance in docs/191). "4/4 + >= 1000 trades" -> a second floor F2 on the selected 4/4 contracts, calibrated to 5,717 (docs/191 names only the first floor).',
  'A contract floor is a different notional in each era (lot sizes were revised in 2015 and 2024-11); a rupee premium-turnover floor (vol x lot x close) is run as a sensitivity (S2), calibrated the same way. Not gating.',
  '"One contract per stock-day" is read as one per stock-day PER SIDE (CE and PE judged separately; 4/4 on both sides of one stock-day is impossible). The original\'s choice among ATM..3% OTM strikes is unknown: the primary takes the eligible strike nearest to ATM (fixed before any return was seen); S1 takes the most-traded one. Not gating.',
  'Near-month expiry only (btst.js watches one monthly expiry); in the last 4 sessions of a month no contract is eligible and nothing is rolled to the next month.',
  'Volume rule: btst.js averages the past sessions on which the contract traded (zero-volume days dropped, >= 2 needed); §5.2 says 5-day, so the window is the previous 5 archive sessions (btst.js live uses 3).',
  'Build-up rule: premium change against the contract\'s T-1 close only when T-1 was traded; otherwise the rule is unknown and counts as not passed (btst.js treats null as not passed). OI up = the bhavcopy change in OI > 0.',
  'Nights excluded and counted: T or T+1 is a weekday Muhurat session (in the archive), or the T-1->T or T->T+1 step skips a session the weekday archive does not hold. Those sessions, each probed at NSE\'s archive on 2026-10-08: Saturday 2015-02-28, 2020-02-01, 2024-01-20, 2024-03-02, 2024-05-18, 2025-02-01; weekend Diwali Muhurat 2016-10-30, 2019-10-27, 2020-11-14, 2023-11-12; Sunday budget 2026-02-01; and 2021-03-30, a real WEEKDAY session whose F&O bhavcopy NSE does not serve (404 in both formats; Yahoo NIFTY/VIX have the bar) — so holdout entries 2021-03-26 and 2021-03-31 are excluded. Any other Yahoo NIFTY/VIX bar the archive lacks is added at run time and listed. A missing weekday session also counts toward sessions-to-expiry (btst.js counts weekdays).',
  'Fees: the original\'s model is inferred (charges.js schedule, STT 0.15% sell side, Rs 20/order, one lot) and applied unchanged to every year — historical STT was lower, so early years are charged conservatively. Lot = file value (UDiFF) or GCD of the expiry\'s OI and OI-change values (legacy).',
  'The gate\'s "4% round trip" is applied as 4% of the entry premium WITHOUT the fees on top (literal reading); fees + 4% is printed beside it and does not gate.',
  'Deflated Sharpe is computed on the per-entry-day equal-weight series (one value per night: every trade of a night shares one overnight gap), not per trade. nTrials = every subset or return variant evaluated on the holdout: configuration x bucket / side / DTE bucket, plus (P, 4/4) the four entry-volume buckets, the parity-repriced entry and the three missing-exit fills (counting the diagnostics only makes the gate harder). By-year cells and the stock-overnight control are breakdowns / controls and not counted. The original study\'s own search (exits, filters) is unknown and not counted.',
  'Day bootstrap: 2,000 resamples of whole entry days, seeded (mulberry32, seed 191003), percentile 95% CI of the pooled per-trade mean.',
  'If bhav-equity lacks day T: breadth falls back to bhav-stocks underlyings, the strike distance uses that underlying, and the stock range is unknown (so that stock-day cannot be 4/4). In legacy files that underlying is the NEAREST future, which on the session after an expiry is the next month\'s contract (contango inflated fallback breadth by ~+7.8 pts on post-expiry days in a reviewer probe): a stock is skipped in the fallback on those sessions and where the source switches from future to UDiFF spot. Every use is counted; a verdict is FINAL only if bhav-equity is missing on at most 0.2% of entry days (each listed).',
  'Holdout years 2014 (Sep-Dec) and 2024 (Jan - 5 Jul) are partial and count as years in the "majority of years" test.',
  'The replication table reports entries 2024-07-08..2026-10-06 (exits up to 2026-10-07), three entry days more than the original\'s window; the floors are calibrated on the original\'s window only.',
  'Decision timing: every rule uses END-OF-DAY bhavcopy values (CM official close and full-session high/low, full-day contract volume, the evening change in OI, end-of-day breadth), and the entry is NSE\'s COMPUTED option close (UDiFF ClsPric; legacy CLOSE is the same number), not the 15:05 decision on live LTP, the 15:25 OI snapshot btst.js uses, the last trade, or an ask. Measured on the raw 2026-10-07 file: ClsPric != LastPric on 52% of traded stock-option rows, and on the side the rule buys the last trade sits ABOVE the close (ATM..3% OTM near month: CE with the stock in the top 20% of its range, median +0.55%; PE in the bottom 20%, +1.32%; the opposite sides below). "Buy at close" is therefore cheapest exactly where 4/4 buys, and a reviewer\'s legacy-era parity probe shows the same direction, largest for contracts traded < 10 times (21.8% of ATM pairs in 2014-15 vs 3.9% in 2024-H2). The gate is unchanged; beside it (not gating) the script prints the stock\'s own overnight move on the same signals, an IV-held model return, a parity-repriced entry (max(close, the same-strike opposite leg\'s close +/- (S - K e^-rT)); dividends ignored), and the 4/4 table by entry contract volume.',
  'Exit availability depends on the future: bt-bhav-stocks keeps strikes within ±10% of the T+1 CLOSING underlying, so a held strike that leaves the band by the T+1 close has no exit row (after a large adverse OR favourable move); "untraded" is decided by T+1 FULL-DAY volume; and the bhavcopy OPEN is the first trade of the day at whatever time it happened (exits with T+1 volume <= 3 are counted). The gate keeps its pre-set rule (missing exits excluded); beside it (not gating) the gate\'s mean and CI are re-computed with every missing exit filled as a total loss, at intrinsic value at the T+1 CM open, and at an IV-held Black-Scholes value at the T+1 CM open (unfillable without CM data or across a corporate action, |prevClose(T+1)/close(T) - 1| > 2%: dropped and counted). Missing rows are split into out-of-band adverse / out-of-band favourable / in band / stock gone. Exits are NOT re-priced from the raw unbanded bhavcopy.',
  'Stock-day-sides the calibrated floor removes (no ATM..3% OTM candidate at or above F) are counted per period and per year for every configuration, with how many of them had the range and breadth rules both true — a floor calibrated on 2024-26 liquidity removes a different share of each era.',
  'The archive switches from legacy files to UDiFF on 2024-01-01 (stk-20240101 underSrc=udiff), inside the holdout, not at the replication start. Legacy CLOSE equals UDiFF ClsPric (reviewer check on same-day files), so the entry definition does not change at the switch; the strike-band underlying does (near future -> UDiFF underlying price).',
];

/* ── args ───────────────────────────────────────────────────────────────────────────────────── */
const ARG = {};
for (const a of process.argv.slice(2)) { const m = /^--([^=]+)(?:=(.*))?$/.exec(a); if (m) ARG[m[1]] = m[2] === undefined ? true : m[2]; }
const BLIND = !!ARG.blind;
const OUT = ARG.out ? path.resolve(String(ARG.out)) : OUT_DEFAULT;
const SEED = Number(ARG.seed || 191003);
const BOOT = Number(ARG.boot || 2000);
const SAMPLE = Number(ARG.sample || 0);

/* ── helpers ────────────────────────────────────────────────────────────────────────────────── */
const num = (v) => { if (v === undefined || v === null) return null; const s = String(v).trim(); if (s === '') return null; const x = Number(s); return Number.isFinite(x) ? x : null; };
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) { const t = a % b; a = b; b = t; } return a; };
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function mulberry32(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const inWin = (d, w) => d >= w[0] && d <= w[1];
const dteBucket = (d) => { for (const [lo, hi, id] of DTE_BUCKETS) if (d >= lo && d <= hi) return id; return null; };
const evolBucket = (v) => { for (const [lo, hi, id] of EVOL_BUCKETS) if (v >= lo && v <= hi) return id; return null; };
function feePct(buy, sell, qty) {
  const bt = buy * qty, st = sell * qty;
  const brokerage = FEE.brokeragePerOrder * 2, stt = st * FEE.sttSellPct / 100, exch = (bt + st) * FEE.exchPct / 100;
  const sebi = (bt + st) * FEE.sebiPct / 100, stamp = bt * FEE.stampBuyPct / 100, gst = (brokerage + exch + sebi) * FEE.gstPct / 100;
  return (brokerage + stt + exch + sebi + stamp + gst) / bt * 100;
}
/* Black-Scholes and IV bisection — copied from bt-greek-buy-12y-stocks.js lines 37-61 (its R = 0.065 is RF here) */
const N = (x) => V.normCdf(x);
function bs(type, S, K, s, T) {
  const sq = Math.sqrt(T), d1 = (Math.log(S / K) + (RF + s * s / 2) * T) / (s * sq), d2 = d1 - s * sq;
  return type === 'CE' ? S * N(d1) - K * Math.exp(-RF * T) * N(d2) : K * Math.exp(-RF * T) * N(-d2) - S * N(-d1);
}
function iv(type, S, K, price, T) {
  if (!(price > 0) || !(T > 0)) return null;
  const intrinsic = type === 'CE' ? Math.max(0, S - K * Math.exp(-RF * T)) : Math.max(0, K * Math.exp(-RF * T) - S);
  if (price <= intrinsic + 1e-6 || bs(type, S, K, 5, T) < price) return null;
  let lo = 0.005, hi = 5;
  for (let i = 0; i < 70; i++) { const m = (lo + hi) / 2; if (bs(type, S, K, m, T) > price) hi = m; else lo = m; }
  return (lo + hi) / 2;
}
const T_OF = (exp, day) => (Date.parse(exp + 'T15:30:00+05:30') - Date.parse(day + 'T15:30:00+05:30')) / (365 * 86400e3);
const T_OPEN = (exp, day) => (Date.parse(exp + 'T15:30:00+05:30') - Date.parse(day + 'T09:15:00+05:30')) / (365 * 86400e3);

/* ── the archive calendar ───────────────────────────────────────────────────────────────────── */
const files = fs.readdirSync(STK_DIR).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort();
const days = files.map((f) => `${f.slice(4, 8)}-${f.slice(8, 10)}-${f.slice(10, 12)}`);
const LAST = days[days.length - 1];
const isWeekday = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6; };
/* sessions the archive does not hold: the fixed lists, cross-checked against Yahoo NIFTY / VIX bar dates
   (a bar dated inside the archive span with no archive file is added and listed) */
function buildCalendar() {
  const inArchive = new Set(days);
  const absent = new Map(), listedButPresent = [];
  for (const [list, kind] of [[SAT_SESSIONS, 'Saturday session'], [WEEKEND_MUHURAT, 'weekend Muhurat'], [SUNDAY_SESSIONS, 'Sunday session'], [MISSING_WEEKDAY, 'weekday session NSE does not serve']]) {
    for (const d of list) { if (inArchive.has(d)) listedButPresent.push(d); else absent.set(d, kind); }
  }
  const yahoo = { checked: [], extra: [], added: [], error: null };
  try {
    const mc = JSON.parse(fs.readFileSync(MC_FILE, 'utf8'));
    const extra = new Set();
    for (const k of ['nifty', 'vix']) {
      const s = mc.series && mc.series[k]; if (!s || !Array.isArray(s.bars)) continue;
      yahoo.checked.push(`${k} ${s.bars.length} bars`);
      for (const b of s.bars) { const d = String(b[0]); if (d >= days[0] && d <= LAST && !inArchive.has(d)) extra.add(d); }
    }
    yahoo.extra = [...extra].sort();
    for (const d of yahoo.extra) if (!absent.has(d)) { absent.set(d, 'Yahoo bar, no archive file'); yahoo.added.push(d); }
  } catch (e) { yahoo.error = e.message; }
  return { absent, listedButPresent, yahoo };
}
const CAL = buildCalendar();
const ABSENT_SORTED = [...CAL.absent.keys()].sort();
const ABSENT_WEEKDAY = ABSENT_SORTED.filter(isWeekday);
const absentBetween = (a, b) => (a ? ABSENT_SORTED.filter((d) => d > a && d < b) : []);
function weekdaysAfter(a, b) { let n = 0; const d = new Date(a + 'T00:00:00Z'); for (;;) { d.setUTCDate(d.getUTCDate() + 1); const s = d.toISOString().slice(0, 10); if (s > b) break; const w = d.getUTCDay(); if (w !== 0 && w !== 6) n++; } return n; }
function sessionsTo(i, exp) {                          // sessions in (days[i], exp], counted on weekdays like btst.js
  let lo = 0, hi = days.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (days[m] <= exp) lo = m + 1; else hi = m; }
  let n = lo - (i + 1);
  for (const d of ABSENT_WEEKDAY) if (d > days[i] && d <= exp && d <= LAST) n++;
  if (exp > LAST) n += weekdaysAfter(LAST, exp);
  return n;
}

/* ── readers (sliding caches) ───────────────────────────────────────────────────────────────── */
const stkCache = new Map();
const D = { lotStatedAgree: 0, lotStatedDisagree: 0, eqMissing: 0, eqUnreadable: 0, enriched: 0, modelKnown: 0, ivNull: 0, nonFinite: 0 };
function stk(i) {
  if (i < 0 || i >= days.length) return null;
  if (stkCache.has(i)) return stkCache.get(i);
  const lines = zlib.gunzipSync(fs.readFileSync(path.join(STK_DIR, files[i]))).toString().split('\n');
  const h = lines[0].split(','), ix = Object.fromEntries(h.map((k, j) => [k.trim(), j]));
  const byKey = new Map(), bySym = new Map(), lotSE = new Map();
  let isExpiry = false;
  for (let j = 1; j < lines.length; j++) {
    const L = lines[j]; if (!L) continue;
    const c = L.split(',');
    const r = { sym: c[ix.sym], exp: c[ix.expiry], k: num(c[ix.strike]), type: c[ix.type], o: num(c[ix.open]), c: num(c[ix.close]),
      oi: num(c[ix.oi]), chg: num(c[ix.chgOi]), vol: num(c[ix.vol]), under: num(c[ix.under]), src: c[ix.underSrc], lot: num(c[ix.lot]) };
    if (!r.sym || r.k === null || (r.type !== 'CE' && r.type !== 'PE')) continue;
    if (r.exp === days[i]) isExpiry = true;
    byKey.set(`${r.sym}|${r.exp}|${r.k}|${r.type}`, r);
    let a = bySym.get(r.sym); if (!a) bySym.set(r.sym, (a = [])); a.push(r);
    const se = r.sym + '|' + r.exp; let lt = lotSE.get(se); if (!lt) lotSE.set(se, (lt = { stated: null, g: 0 }));
    if (r.lot > 0 && !lt.stated) lt.stated = r.lot;
    for (const v of [r.oi, r.chg]) if (v !== null && v !== 0 && Number.isInteger(v)) lt.g = gcd(lt.g, v);
  }
  const out = { byKey, bySym, lotSE, isExpiry };
  stkCache.set(i, out);
  return out;
}
function lotOf(d, sym, exp) {
  const lt = d.lotSE.get(sym + '|' + exp); if (!lt) return null;
  if (lt.stated) { if (lt.g > 0) { if (lt.g === lt.stated) D.lotStatedAgree++; else D.lotStatedDisagree++; } return lt.stated; }
  return lt.g > 0 ? lt.g : null;
}
const eqCache = new Map();
const EQ_PRESENT = new Set();                          // entry days whose bhav-equity file was read
const ENTRY_DAYS = new Set();                          // entry days processed (after the Muhurat / skipped-session exclusions)
function readEq(day) {
  if (eqCache.has(day)) return eqCache.get(day);
  const f = path.join(EQ_DIR, `eq-${day.replace(/-/g, '')}.csv.gz`);
  let out = null;
  if (fs.existsSync(f)) {
    try {
      const lines = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n');
      const h = lines[0].split(','), ix = Object.fromEntries(h.map((k, j) => [k.trim(), j]));
      out = new Map();
      for (let j = 1; j < lines.length; j++) {
        if (!lines[j]) continue; const c = lines[j].split(',');
        out.set(c[ix.sym], { o: num(c[ix.open]), h: num(c[ix.high]), l: num(c[ix.low]), c: num(c[ix.close]), p: num(c[ix.prevClose]) });
      }
      if (!out.size) out = null;
    } catch (_) { out = null; D.eqUnreadable++; }   // a file being written right now, or damaged
  }
  eqCache.set(day, out);
  return out;
}
function breadthOf(i) {
  const eq = readEq(days[i]);
  if (eq) {
    let up = 0, n = 0;
    for (const r of eq.values()) if (r.c > 0 && r.p > 0) { n++; if (r.c > r.p) up++; }
    if (n >= RULE.minBreadthN) return { share: up / n, n, src: 'equity' };
  }
  const a = stk(i), b = stk(i - 1);
  if (a && b) {
    let up = 0, n = 0, skipped = 0;
    for (const [sym, rs] of a.bySym) {
      const pr = b.bySym.get(sym); if (!pr) continue;
      /* legacy `under` = the NEAREST future: after an expiry day it is the next month's contract (contango),
         and a future is not comparable with UDiFF spot -> that stock is skipped */
      if (rs[0].src !== pr[0].src || (pr[0].src === 'future' && b.isExpiry)) { skipped++; continue; }
      const u1 = rs[0].under, u0 = pr[0].under; if (u1 > 0 && u0 > 0) { n++; if (u1 > u0) up++; }
    }
    if (n >= RULE.minBreadthN) return { share: up / n, n, src: 'stocks-under' };
    if (skipped) return { share: null, n: 0, src: 'stocks-under-not-comparable' };
  }
  return { share: null, n: 0, src: 'none' };
}

/* ── pass: every eligible (stock-day, side) with its candidate strikes ──────────────────────── */
function collect(FROM, TO) {
  const t0 = Date.now();
  let iFrom = days.findIndex((d) => d >= FROM); if (iFrom < 0) iFrom = days.length;
  let iTo = -1; for (let i = days.length - 2; i >= 0; i--) if (days[i] <= TO) { iTo = i; break; }
  const groups = [];
  const C = { entryDays: 0, muhurat: 0, skippedSession: 0, skippedSessionNights: [], stockDays: 0, dteLt5: 0, noNear: 0, noSpot: 0, groupsNoCand: 0, candidates: 0,
    breadthSrc: { equity: 0, 'stocks-under': 0, 'stocks-under-not-comparable': 0, none: 0 }, spotSrc: { cm: 0, fallback: 0 }, eqDayPresent: 0, eqDayMissing: 0, eqMissingDays: [], eqDaysByPeriod: {},
    stockMove: { known: 0, unknown: 0, corporateAction: 0 } };
  for (let i = iFrom; i <= iTo; i++) {
    const T = days[i], T1 = days[i + 1];
    if (MUHURAT.has(T) || MUHURAT.has(T1)) { C.muhurat++; continue; }
    const skipped = [...absentBetween(days[i - 1], T), ...absentBetween(T, T1)];
    if (skipped.length) { C.skippedSession++; C.skippedSessionNights.push(`${T} (${skipped.join('+')})`); continue; }
    C.entryDays++;
    const cur = stk(i), nxt = stk(i + 1), prv = stk(i - 1);
    const eqT = readEq(T), eqT1 = readEq(T1);
    const per = inWin(T, HOLDOUT) ? 'holdout' : inWin(T, REPL) ? 'replication' : 'other';
    const ep = C.eqDaysByPeriod[per] || (C.eqDaysByPeriod[per] = { present: 0, missing: 0 });
    if (eqT) { C.eqDayPresent++; ep.present++; EQ_PRESENT.add(T); } else { C.eqDayMissing++; ep.missing++; if (C.eqMissingDays.length < 50) C.eqMissingDays.push(T); }
    ENTRY_DAYS.add(T);
    const br = breadthOf(i); C.breadthSrc[br.src]++;
    for (const [sym, rs] of cur.bySym) {
      C.stockDays++;
      let near = null; for (const r of rs) if (r.exp >= T && (near === null || r.exp < near)) near = r.exp;
      if (!near) { C.noNear++; continue; }
      const dte = sessionsTo(i, near);
      if (dte < RULE.minDte) { C.dteLt5++; continue; }
      const e = eqT ? eqT.get(sym) : null;
      const cm = e && e.c > 0;
      const S = cm ? e.c : rs[0].under > 0 ? rs[0].under : null;
      if (!S) { C.noSpot++; continue; }
      if (cm) C.spotSrc.cm++; else C.spotSrc.fallback++;
      const rangePos = cm && e.h > e.l ? (e.c - e.l) / (e.h - e.l) : null;
      const lot = lotOf(cur, sym, near);
      /* the stock's own overnight move (control) and the T+1 CM open (missing-exit fills, model) */
      const e1 = eqT1 ? eqT1.get(sym) : null;
      const S1raw = e1 && e1.o > 0 ? e1.o : null;
      const base1 = e1 && e1.p > 0 ? e1.p : cm ? e.c : null;      // NSE-adjusted prevClose of T+1
      const uMove = S1raw && base1 ? (S1raw / base1 - 1) * 100 : null;
      const ca = !!(cm && e1 && e1.p > 0 && Math.abs(e1.p / e.c - 1) > CA_TOL);
      if (uMove === null) C.stockMove.unknown++; else C.stockMove.known++;
      if (ca) C.stockMove.corporateAction++;
      const S0 = cm ? e.c : null, S1 = cm && !ca ? S1raw : null;
      const tau0 = T_OF(near, T), tau1 = T_OPEN(near, T1);
      const nx = nxt.bySym.get(sym), uNext = nx && nx[0].under > 0 ? nx[0].under : null;
      for (const side of ['CE', 'PE']) {
        const bull = side === 'CE';
        const rRange = rangePos === null ? null : bull ? rangePos >= RULE.rangeTop : rangePos <= RULE.rangeBottom;
        const rMkt = br.share === null ? null : bull ? br.share >= RULE.breadthUp : br.share <= RULE.breadthDown;
        const u = uMove === null ? null : bull ? uMove : -uMove;
        const cands = [];
        for (const r of rs) {
          if (r.exp !== near || r.type !== side || !(r.c > 0) || !(r.vol > 0)) continue;
          const otm = (bull ? r.k - S : S - r.k) / S * 100;
          if (otm < RULE.otmMin - 1e-9 || otm > RULE.otmMax + 1e-9) continue;
          const key = `${sym}|${near}|${r.k}|${side}`;
          const pv = [];
          for (let j = i - RULE.volDays; j < i; j++) { const d = stk(j); const x = d && d.byKey.get(key); if (x && x.vol > 0) pv.push(x.vol); }
          const avg = pv.length >= RULE.minPastDays ? mean(pv) : null;
          const rVol = avg === null ? null : r.vol >= RULE.volX * avg;
          const p = prv ? prv.byKey.get(key) : null;
          const prem = p && p.vol > 0 && p.c > 0 ? r.c / p.c - 1 : null;
          const rOi = prem === null || r.chg === null ? null : prem > 0 && r.chg > 0;
          const x = nxt.byKey.get(key);
          let ret = null, miss = null, missSub = null;
          if (!x) miss = 'noRow'; else if (!(x.vol > 0)) miss = 'untraded'; else if (!(x.o > 0)) miss = 'noOpen'; else ret = (x.o / r.c - 1) * 100;
          /* a missing row: did the strike leave the ±10% band around the T+1 CLOSING underlying? */
          if (miss === 'noRow') missSub = !nx ? 'gone' : uNext && Math.abs(r.k / uNext - 1) > BAND + 1e-9 ? ((r.k > uNext) === bull ? 'outAdverse' : 'outFavourable') : 'inBand';
          const gap = miss ? u : null;
          const fee = ret !== null && lot ? feePct(r.c, x.o, lot) : null;
          /* put-call parity from the same-strike opposite leg (traded), CM close as spot, dividends ignored */
          let parEntry = null;
          if (cm && tau0 > 0) {
            const o = cur.byKey.get(`${sym}|${near}|${r.k}|${bull ? 'PE' : 'CE'}`);
            if (o && o.vol > 0 && o.c > 0) { const disc = r.k * Math.exp(-RF * tau0); parEntry = bull ? o.c + S - disc : o.c - S + disc; }
          }
          cands.push({ k: r.k, otm, vol: r.vol, turn: lot ? r.vol * lot * r.c : null, rVol, rOi, ret, miss, missSub, gap, fee, entry: r.c, exit: ret !== null ? x.o : null,
            xVol: x ? x.vol : null, parEntry, lot });
        }
        if (!cands.length) { C.groupsNoCand++; continue; }
        cands.sort((a, b) => a.otm - b.otm || a.k - b.k);
        C.candidates += cands.length;
        groups.push({ i, day: T, sym, side, dte, rRange, rMkt, rangePos, breadth: br.share, spotCm: cm, bSrc: br.src, u, S0, S1, tau0, tau1, cands });
      }
    }
    for (const k of stkCache.keys()) if (k < i - RULE.volDays - 1) stkCache.delete(k);
    for (const k of eqCache.keys()) if (k < days[Math.max(0, i - 1)]) eqCache.delete(k);
    if (process.stdout.isTTY && (i - iFrom) % 200 === 0) process.stdout.write(`  pass: ${T} · ${groups.length} stock-day-sides · ${((Date.now() - t0) / 1000).toFixed(0)} s\r`);
  }
  if (process.stdout.isTTY) process.stdout.write(' '.repeat(90) + '\r');
  C.window = [days[iFrom] || null, days[iTo] || null];
  C.seconds = +((Date.now() - t0) / 1000).toFixed(1);
  return { groups, C };
}

/* ── selection, trades, statistics ──────────────────────────────────────────────────────────── */
const metricOf = (c, cfg) => (cfg.metric === 'turn' ? c.turn : c.vol);
function pick(g, cfg, F) {
  let best = null;
  for (const c of g.cands) {
    const m = metricOf(c, cfg); if (m === null || m < F) continue;
    if (cfg.sel === 'atm') return c;
    if (!best || c.vol > best.vol) best = c;           // sorted by distance -> ties keep the nearer strike
  }
  return best;
}
/* controls and fills of one selected contract, computed once (lazily: only selected contracts) */
function enrich(g, c) {
  if (c._en) return c._en;
  D.enriched++;
  const bull = g.side === 'CE';
  let model = null, intr = null, ivNull = false;
  if (g.S0 && g.S1 && g.tau0 > 0 && g.tau1 > 0) {
    const v1 = Math.max(0, bull ? g.S1 - c.k : c.k - g.S1);
    const s = iv(g.side, g.S0, c.k, c.entry, g.tau0);
    if (s === null) { ivNull = true; D.ivNull++; }
    const mv = s === null ? v1 : bs(g.side, g.S1, c.k, s, g.tau1);
    intr = (v1 / c.entry - 1) * 100;
    model = (Math.max(0, mv) / c.entry - 1) * 100;
    D.modelKnown++;
  }
  const pe = c.parEntry !== null && c.parEntry > 0 ? Math.max(c.entry, c.parEntry) : null;
  const parRet = c.ret === null ? null : pe === null ? c.ret : (c.exit / pe - 1) * 100;
  const en = { model, intr, ivNull, parUsed: pe !== null, parRaised: pe !== null && pe > c.entry, parRaisePct: pe !== null ? (pe / c.entry - 1) * 100 : null, parRet };
  for (const v of [model, intr, parRet, en.parRaisePct]) if (v !== null && !Number.isFinite(v)) D.nonFinite++;
  return (c._en = en);
}
function tradesOf(groups, cfg, F) {
  const out = [];
  for (const g of groups) {
    const c = pick(g, cfg, F); if (!c) continue;
    const rules = [g.rRange, c.rVol, c.rOi, g.rMkt];
    const en = enrich(g, c);
    out.push({ i: g.i, day: g.day, y: g.day.slice(0, 4), sym: g.sym, side: g.side, dte: g.dte, passes: rules.filter((x) => x === true).length,
      nNull: rules.filter((x) => x === null).length, ret: c.ret, miss: c.miss, missSub: c.missSub, gap: c.gap, fee: c.fee, m: metricOf(c, cfg),
      u: g.u, eVol: c.vol, xVol: c.xVol, model: en.model, intr: en.intr, ivNull: en.ivNull, parUsed: en.parUsed, parRaised: en.parRaised, parRaisePct: en.parRaisePct, parRet: en.parRet });
  }
  return out;
}
/* stock-day-sides the floor removes: no candidate at or above F (counts only) */
function floorDrops(groups, cfg, F) {
  const out = { total: 0, dropped: 0, droppedRangeAndBreadth: 0, byYear: {} };
  for (const g of groups) {
    const y = g.day.slice(0, 4), by = out.byYear[y] || (out.byYear[y] = { total: 0, dropped: 0, droppedRangeAndBreadth: 0 });
    out.total++; by.total++;
    if (pick(g, cfg, F)) continue;
    out.dropped++; by.dropped++;
    if (g.rRange === true && g.rMkt === true) { out.droppedRangeAndBreadth++; by.droppedRangeAndBreadth++; }
  }
  return out;
}
function stats(ts) {
  const ok = ts.filter((t) => t.ret !== null), miss = ts.filter((t) => t.ret === null);
  const r = ok.map((t) => t.ret), wf = ok.filter((t) => t.fee !== null);
  const s = { n: ok.length, missing: miss.length, missBy: { noRow: 0, untraded: 0, noOpen: 0 }, missNoRow: { outAdverse: 0, outFavourable: 0, inBand: 0, gone: 0 },
    missFavourable: 0, missAdverse: 0, missGapUnknown: 0, exitVolLe3: ok.filter((t) => t.xVol !== null && t.xVol <= 3).length,
    withUnknownRule: ts.filter((t) => t.nNull > 0).length, feeN: wf.length };
  for (const t of miss) {
    s.missBy[t.miss]++; if (t.miss === 'noRow') s.missNoRow[t.missSub]++;
    if (t.gap === null) s.missGapUnknown++; else if (t.gap > 0) s.missFavourable++; else s.missAdverse++;
  }
  if (!ok.length) return s;
  s.mean = mean(r); s.median = median(r); s.win = r.filter((x) => x > 0).length / r.length * 100;
  s.feeMean = wf.length ? mean(wf.map((t) => t.fee)) : null;
  s.afterFees = wf.length ? mean(wf.map((t) => t.ret - t.fee)) : null;
  s.after = Object.fromEntries(COSTS.map((c) => [c, s.mean - c]));
  s.afterFeesPlus = Object.fromEntries(COSTS.map((c) => [c, s.afterFees === null ? null : s.afterFees - c]));
  s.missAsTotalLossAfter4 = (r.reduce((a, b) => a + b, 0) - 100 * miss.length) / (ok.length + miss.length) - GATE_COST;
  return s;
}
const BLIND_KEYS = ['n', 'missing', 'missBy', 'missNoRow', 'missFavourable', 'missAdverse', 'missGapUnknown', 'exitVolLe3', 'withUnknownRule', 'feeN'];
const scrub = (s) => (BLIND ? Object.fromEntries(BLIND_KEYS.filter((k) => k in s).map((k) => [k, s[k]])) : s);
/* the entry-print controls of a trade set (never gating) */
function controls(ts) {
  const ok = ts.filter((t) => t.ret !== null), okU = ok.filter((t) => t.u !== null), allU = ts.filter((t) => t.u !== null), okM = ok.filter((t) => t.model !== null);
  const raised = ok.filter((t) => t.parRaised);
  const counts = { n: ts.length, priced: ok.length, stockMoveKnownPriced: okU.length, stockMoveKnownAll: allU.length, modelKnown: okM.length, ivFailed: okM.filter((t) => t.ivNull).length,
    parityLegTraded: ok.filter((t) => t.parUsed).length, parityRaisedEntry: raised.length,
    exitVolLe3: ok.filter((t) => t.xVol !== null && t.xVol <= 3).length, entryVolLt10: ts.filter((t) => t.eVol < 10).length };
  if (BLIND) return { counts };
  const pr = ok.map((t) => t.parRet);
  return { counts, values: {
    optionOpenMean: mean(ok.map((t) => t.ret)),
    stockOvernightMeanPriced: mean(okU.map((t) => t.u)), stockOvernightWinPriced: okU.length ? okU.filter((t) => t.u > 0).length / okU.length * 100 : null,
    stockOvernightMeanAll: mean(allU.map((t) => t.u)),
    optionOpenMeanModelSet: mean(okM.map((t) => t.ret)), ivHeldModelMean: mean(okM.map((t) => t.model)),
    parityRepricedMean: mean(pr), parityRepricedAfter4: pr.length ? mean(pr) - GATE_COST : null, parityRaiseMedianPct: median(raised.map((t) => t.parRaisePct)),
  } };
}
function dayBoot(ts, val, seed) {
  const by = new Map();
  for (const t of ts) { const v = val(t); if (v === null || v === undefined) continue; const d = by.get(t.day) || { s: 0, n: 0 }; d.s += v; d.n++; by.set(t.day, d); }
  const arr = [...by.values()], Dn = arr.length; if (Dn < 2) return null;
  const rng = mulberry32(seed), means = new Float64Array(BOOT);
  for (let b = 0; b < BOOT; b++) { let s = 0, n = 0; for (let j = 0; j < Dn; j++) { const d = arr[Math.floor(rng() * Dn)]; s += d.s; n += d.n; } means[b] = s / n; }
  means.sort();
  return { lo: means[Math.floor(0.025 * BOOT)], hi: means[Math.min(BOOT - 1, Math.floor(0.975 * BOOT))], days: Dn, resamples: BOOT, seed };
}
function daySeries(ts, val) {
  const by = new Map();
  for (const t of ts) { const v = val(t); if (v === null) continue; const d = by.get(t.day) || { s: 0, n: 0 }; d.s += v; d.n++; by.set(t.day, d); }
  return [...by.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([, d]) => d.s / d.n / 100);
}
/* the gate's mean and CI with the missing exits excluded (the gate) and filled three ways (not gating) */
function missFills(ts) {
  const defs = [['excluded', (t) => t.ret], ['totalLoss', (t) => (t.ret !== null ? t.ret : -100)], ['intrinsic', (t) => (t.ret !== null ? t.ret : t.intr)], ['ivHeldModel', (t) => (t.ret !== null ? t.ret : t.model)]];
  const out = {};
  for (const [id, f] of defs) {
    const used = ts.filter((t) => f(t) !== null && f(t) !== undefined);
    const o = { n: used.length, unfilled: ts.length - used.length };
    if (!BLIND && used.length) {
      const m = mean(used.map(f)), b = dayBoot(used, f, SEED);
      o.mean = m; o.after4 = m - GATE_COST; o.ciAfter4 = b ? { lo: b.lo - GATE_COST, hi: b.hi - GATE_COST } : null;
      o.meanAndCiHold = o.after4 > 0 && !!(o.ciAfter4 && o.ciAfter4.lo > 0);
    }
    out[id] = o;
  }
  return out;
}

/* ── floor calibration on the original's window ─────────────────────────────────────────────── */
function n44(groups, cfg, F) { let n = 0; for (const g of groups) { const c = pick(g, cfg, F); if (c && c.ret !== null && g.rRange === true && g.rMkt === true && c.rVol === true && c.rOi === true) n++; } return n; }
function calibrate(gCal, cfg, target) {
  const grid = cfg.metric === 'vol'
    ? [0, 1, 2, 3, 5, 7, 10, 15, 20, 30, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 5000, 7500, 10000, 20000, 50000, 1e5]
    : [0, 1e3, 3e3, 1e4, 3e4, 1e5, 2e5, 5e5, 1e6, 2e6, 5e6, 1e7, 2e7, 5e7, 1e8, 3e8, 1e9, 1e10];
  const ev = grid.map((F) => ({ F, n: n44(gCal, cfg, F) }));
  const j = ev.findIndex((e) => e.n < target);         // first grid floor that falls below the target
  if (j === 0) return { F: 0, n: ev[0].n, grid: ev, note: 'even F=0 gives fewer 4/4 trades than the target' };
  if (j < 0) return { F: ev[ev.length - 1].F, n: ev[ev.length - 1].n, grid: ev, note: 'the largest grid floor still gives more than the target' };
  let a = ev[j - 1], b = ev[j];                        // n(a.F) >= target > n(b.F); n is near-monotone in F
  for (let it = 0; it < 60 && b.F - a.F > 1; it++) {
    const mid = Math.floor((a.F + b.F) / 2), n = n44(gCal, cfg, mid);
    if (n >= target) a = { F: mid, n }; else b = { F: mid, n };
  }
  const best = Math.abs(a.n - target) <= Math.abs(b.n - target) ? a : b;
  return { F: best.F, n: best.n, grid: ev };
}
function calibrate2(gCal, cfg, F, target) {
  const ms = tradesOf(gCal, cfg, F).filter((t) => t.passes === 4 && t.ret !== null && t.m !== null).map((t) => t.m).sort((x, y) => y - x);
  if (!ms.length) return { F2: null, n: 0 };
  let best = null;                                     // ms is descending: n(x >= ms[j]) = j + 1 at the last tie
  for (let j = 0; j < ms.length; j++) {
    if (j + 1 < ms.length && ms[j + 1] === ms[j]) continue;
    const n = j + 1;
    if (!best || Math.abs(n - target) < Math.abs(best.n - target)) best = { F2: ms[j], n };
    if (n > target * 1.5) break;
  }
  return best;
}

/* ── printing ───────────────────────────────────────────────────────────────────────────────── */
const Praw = (v, d = 2, w = 7, sign = true) => (v === null || v === undefined || !Number.isFinite(v) ? '—'.padStart(w) : ((sign && v > 0 ? '+' : '') + v.toFixed(d)).padStart(w));
const P = (v, d = 2, w = 7, sign = true) => (BLIND ? '•'.padStart(w) : Praw(v, d, w, sign));
const I = (v, w = 7) => String(v === null || v === undefined ? '—' : v.toLocaleString('en-IN')).padStart(w);
const pct = (a, b) => (b ? (a / b * 100).toFixed(1) + '%' : '—');
function printTable(title, rows, withOrig) {
  console.log(`\n  ${title}`);
  console.log(`    rules   │       n  open mean  median   win% │ fees  after fees │ after 2%     4%     6% │ fees+4% │ missing exits (no row: out-adverse/out-favourable/in-band/gone · untraded · no open · gap fav/adv)${withOrig ? ' │ ORIGINAL n, mean, after fees' : ''}`);
  for (const [id, s] of rows) {
    const o = withOrig && ORIG[id] ? ` │ ${I(ORIG[id].n, 6)} ${Praw(ORIG[id].mean, 2, 6)}% ${Praw(ORIG[id].afterFees, 2, 6)}%` : '';
    const nr = s.missNoRow;
    console.log(`    ${id.padEnd(7)} │ ${I(s.n)} ${P(s.mean, 2, 9)}% ${P(s.median, 2, 6)}% ${P(s.win, 0, 5, false)}% │ ${P(s.feeMean, 2, 4)} ${P(s.afterFees, 2, 8)}% │ ${P(s.after && s.after[2], 2, 7)} ${P(s.after && s.after[4], 2, 6)} ${P(s.after && s.after[6], 2, 6)}% │ ${P(s.afterFeesPlus && s.afterFeesPlus[4], 2, 6)}% │ ${I(s.missing, 5)} (${nr.outAdverse}/${nr.outFavourable}/${nr.inBand}/${nr.gone} · ${s.missBy.untraded} · ${s.missBy.noOpen} · ${s.missFavourable}/${s.missAdverse})${o}`);
  }
}
function printBreak(title, rows) {
  console.log(`    ${title}`);
  for (const [id, s] of rows) console.log(`      ${String(id).padEnd(7)} n ${I(s.n, 6)}  mean ${P(s.mean, 2, 6)}%  median ${P(s.median, 2, 6)}%  win ${P(s.win, 0, 3, false)}%  after fees ${P(s.afterFees, 2, 6)}%  after 4% ${P(s.after && s.after[4], 2, 6)}%  missing ${s.missing}`);
}
function printControls(label, ctl) {
  const c = ctl.counts, v = ctl.values || {};
  console.log(`      ${label.padEnd(18)} n ${I(c.n, 7)} (priced ${I(c.priced, 0)}) │ option at the open ${P(v.optionOpenMean, 2, 6)}% │ the stock's own overnight move, signed, same priced trades ${P(v.stockOvernightMeanPriced, 2, 6)}% (win ${P(v.stockOvernightWinPriced, 0, 3, false)}%; all ${P(v.stockOvernightMeanAll, 2, 6)}% on ${I(c.stockMoveKnownAll, 0)})`);
  console.log(`      ${''.padEnd(18)} IV-held model ${P(v.ivHeldModelMean, 2, 6)}% vs option ${P(v.optionOpenMeanModelSet, 2, 6)}% on ${I(c.modelKnown, 0)} (IV failed ${I(c.ivFailed, 0)}) │ parity-repriced entry ${P(v.parityRepricedMean, 2, 6)}% (opposite leg traded ${I(c.parityLegTraded, 0)}, entry raised ${I(c.parityRaisedEntry, 0)}, median raise ${P(v.parityRaiseMedianPct, 2, 0)}%) │ exits with T+1 volume <= 3: ${I(c.exitVolLe3, 0)} (${pct(c.exitVolLe3, c.priced)}) · entry volume < 10: ${I(c.entryVolLt10, 0)}`);
}
function printFills(fl) {
  console.log(`    MISSING-EXIT FILLS, 4/4 (not gating; the gate excludes them): ${['excluded', ...FILLS].map((k) => `${k} n ${I(fl[k].n, 0)}${fl[k].unfilled && k !== 'excluded' ? ` (unfillable ${fl[k].unfilled})` : ''} after 4% ${P(fl[k].after4, 2, 0)}% CI [${P(fl[k].ciAfter4 && fl[k].ciAfter4.lo, 2, 0)}, ${P(fl[k].ciAfter4 && fl[k].ciAfter4.hi, 2, 0)}]`).join(' · ')}`);
}
function printDrops(cfgId, fd) {
  const yrs = Object.entries(fd.byYear).map(([y, v]) => `${y} ${pct(v.dropped, v.total)}`).join(' ');
  console.log(`    FLOOR DROPS ${cfgId}: ${I(fd.dropped, 0)} of ${I(fd.total, 0)} stock-day-sides (${pct(fd.dropped, fd.total)}) have no candidate at or above F; ${I(fd.droppedRangeAndBreadth, 0)} of them had range AND breadth true · by year: ${yrs}`);
}

/* ── main ───────────────────────────────────────────────────────────────────────────────────── */
function main() {
  const t0 = Date.now();
  const FROM = String(ARG.from || days[0]), TO = String(ARG.to || days[days.length - 2]);
  console.log(`\nBTST HOLDOUT · docs/191 §7 S3 — ${FROM} .. ${TO}${BLIND ? '  [BLIND: return statistics masked]' : ''}`);
  console.log(`  archive: ${days.length} bhav-stocks days ${days[0]} .. ${LAST}; bhav-equity files: ${fs.readdirSync(EQ_DIR).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).length}`);
  const gapList = []; for (let i = 1; i < days.length; i++) if ((Date.parse(days[i]) - Date.parse(days[i - 1])) / 86400e3 > 4) gapList.push([days[i - 1], days[i]]);
  const withSess = gapList.filter(([a, b]) => absentBetween(a, b).length);
  console.log(`  calendar: ${gapList.length} gap(s) of more than 4 calendar days between archive files: ${gapList.length - withSess.length} holiday cluster(s), ${withSess.length} skipping a real session${withSess.length ? ' (' + withSess.map(([a, b]) => `${a}->${b}: ${absentBetween(a, b).join('+')}`).join(', ') + ')' : ''}`);
  console.log(`  sessions the archive does not hold (a night next to one is excluded): ${ABSENT_SORTED.map((d) => `${d} ${CAL.absent.get(d)}`).join(' · ')}`);
  console.log(`  calendar cross-check against Yahoo bars (${CAL.yahoo.checked.join(', ') || 'unavailable: ' + (CAL.yahoo.error || 'no bars')}): ${CAL.yahoo.extra.length} bar date(s) without an archive file (${CAL.yahoo.extra.join(' ') || 'none'}); not in the fixed lists: ${CAL.yahoo.added.length ? 'ADDED ' + CAL.yahoo.added.join(' ') : 'none'}${CAL.listedButPresent.length ? ' · WARNING listed as absent but in the archive: ' + CAL.listedButPresent.join(' ') : ''}`);

  const { groups, C } = collect(FROM, TO);
  console.log(`  pass: ${C.entryDays} entry days (${C.window[0]} .. ${C.window[1]}) in ${C.seconds} s · ${C.stockDays.toLocaleString('en-IN')} stock-days · ${groups.length.toLocaleString('en-IN')} stock-day-sides with a candidate · ${C.candidates.toLocaleString('en-IN')} candidate contracts`);
  console.log(`  excluded: Muhurat ${C.muhurat} days · skipped-session nights ${C.skippedSession}${C.skippedSession ? ' [' + C.skippedSessionNights.join(', ') + ']' : ''} · stock-days with < ${RULE.minDte} sessions to expiry ${C.dteLt5.toLocaleString('en-IN')} · no near expiry ${C.noNear} · no spot ${C.noSpot} · stock-day-sides with no ATM..3% OTM traded strike ${C.groupsNoCand.toLocaleString('en-IN')}`);
  console.log(`  bhav-equity: present ${C.eqDayPresent} / missing ${C.eqDayMissing} entry days ${JSON.stringify(C.eqDaysByPeriod)} · unreadable ${D.eqUnreadable}`);
  console.log(`  breadth source (days): ${JSON.stringify(C.breadthSrc)} · spot source (stock-days): CM close ${C.spotSrc.cm.toLocaleString('en-IN')}, fallback underlying ${C.spotSrc.fallback.toLocaleString('en-IN')}`);
  console.log(`  stock overnight move (control): known ${C.stockMove.known.toLocaleString('en-IN')}, unknown ${C.stockMove.unknown.toLocaleString('en-IN')} stock-days · corporate action across the night (no model fill) ${C.stockMove.corporateAction}`);
  console.log(`  lot: UDiFF stated lot vs OI-GCD — agree ${D.lotStatedAgree}, disagree ${D.lotStatedDisagree}`);
  const allC = groups.flatMap((g) => g.cands);
  const withRet = allC.filter((c) => c.ret !== null);
  const nrAll = { outAdverse: 0, outFavourable: 0, inBand: 0, gone: 0 }; for (const c of allC) if (c.missSub) nrAll[c.missSub]++;
  console.log(`  candidate exits: ${withRet.length.toLocaleString('en-IN')} priced, ${(allC.length - withRet.length).toLocaleString('en-IN')} missing (no row ${JSON.stringify(nrAll)}; untraded ${allC.filter((c) => c.miss === 'untraded').length}; no open ${allC.filter((c) => c.miss === 'noOpen').length}) · T+1 volume <= 3 among priced ${pct(withRet.filter((c) => c.xVol <= 3).length, withRet.length)} · outliers |ret| > 300%: ${withRet.filter((c) => Math.abs(c.ret) > 300).length} · lot unknown: ${allC.filter((c) => !c.lot).length} · opposite leg traded (parity) ${pct(allC.filter((c) => c.parEntry !== null).length, allC.length)}`);
  if (SAMPLE > 0) {
    const rng = mulberry32(SEED + 7);
    console.log('  spot-check rows (raw data join, not a result):');
    for (let s = 0; s < SAMPLE && groups.length; s++) {
      const g = groups[Math.floor(rng() * groups.length)], c = g.cands[0];
      console.log(`    ${g.day} ${g.sym} ${g.side} K ${c.k} dist ${c.otm.toFixed(2)}% dte ${g.dte} vol ${c.vol} lot ${c.lot} · entry ${c.entry} -> next open ${c.exit ?? '—'} (${c.miss ? c.miss + (c.missSub ? ':' + c.missSub : '') : 'ok'}, T+1 vol ${c.xVol ?? '—'}) · parity entry ${c.parEntry === null ? '—' : c.parEntry.toFixed(2)} · S0 ${g.S0 ?? '—'} S1 ${g.S1 ?? '—'} · rangePos ${g.rangePos === null ? '—' : g.rangePos.toFixed(2)} breadth ${g.breadth === null ? '—' : g.breadth.toFixed(2)} (${g.bSrc}) · rules range ${g.rRange} vol ${c.rVol} oi ${c.rOi} mkt ${g.rMkt}`);
    }
  }

  /* calibrate the floors on the original's window */
  const gCal = groups.filter((g) => inWin(g.day, CALIB));
  /* archive entry days of the original's window inside this run, counted BEFORE the Muhurat /
     skipped-session exclusions, so a full run calibrates to the original's own 10,252 and 5,717 */
  const calDays = days.filter((d, i) => i + 1 < days.length && inWin(d, CALIB) && d >= FROM && d <= TO).length;
  const calEntry = [...ENTRY_DAYS].filter((d) => inWin(d, CALIB));
  const calEqMissing = calEntry.filter((d) => !EQ_PRESENT.has(d)).length;
  const scale = calDays / CALIB_DAYS_ORIG;
  const floors = {};
  console.log(`\n  FLOORS — calibrated on entries ${CALIB[0]} .. ${CALIB[1]}: ${calDays} of the original's ${CALIB_DAYS_ORIG} entry days in this run (${calEntry.length} after the Muhurat/skipped-session exclusions; ${new Set(gCal.map((g) => g.day)).size} with an eligible contract — none in the last 4 sessions of a month); bhav-equity missing on ${calEqMissing} of them${calEqMissing ? ' — CALIBRATION NOT FINAL' : ''}`);
  for (const cfg of CONFIGS) {
    let F, F2, how;
    if (calDays >= 20) {
      const t1 = Math.round(ORIG['4/4'].n * scale), t2 = Math.round(ORIG['4/4+'].n * scale);
      const c1 = calibrate(gCal, cfg, t1); F = c1.F;
      const c2 = calibrate2(gCal, cfg, F, t2); F2 = c2.F2;
      how = { calibrated: true, target: t1, got: c1.n, target2: t2, got2: c2.n, note: c1.note || null, grid: c1.grid };
    } else {
      F = Number(cfg.metric === 'vol' ? ARG.floor ?? 1 : ARG.tfloor ?? 0);
      F2 = Number(cfg.metric === 'vol' ? ARG.floor2 ?? 10 : ARG.tfloor2 ?? 1e5);
      how = { calibrated: false, note: 'NOT CALIBRATED: fewer than 20 calibration days in this run window; floors taken from --floor/--floor2/--tfloor/--tfloor2 or smoke defaults' };
    }
    floors[cfg.id] = { F, F2, unit: cfg.metric === 'vol' ? 'contracts' : 'rupees of premium turnover', ...how };
    console.log(`    ${cfg.id.padEnd(3)} ${cfg.label}: F = ${F} ${floors[cfg.id].unit}${how.calibrated ? ` (4/4 n ${how.got} vs target ${how.target})` : ''} · F2 = ${F2}${how.calibrated ? ` (n ${how.got2} vs target ${how.target2})` : ''}${how.note ? ' · ' + how.note : ''}`);
  }

  /* evaluate */
  const trials = [];
  const register = (period, key) => { if (period === 'holdout' && !trials.includes(key)) trials.push(key); };
  const res = { replication: {}, holdout: {} };
  const periods = [['replication', REPL], ['holdout', HOLDOUT]];
  for (const cfg of CONFIGS) {
    const { F, F2 } = floors[cfg.id];
    for (const [pid, win] of periods) {
      const gp = groups.filter((g) => inWin(g.day, win));
      const ts = tradesOf(gp, cfg, F);
      const drops = floorDrops(gp, cfg, F);
      if (!ts.length) { res[pid][cfg.id] = gp.length ? { floorDrops: drops, noTrades: true } : null; continue; }
      const four = ts.filter((t) => t.passes === 4), fourPlus = four.filter((t) => t.m !== null && F2 !== null && t.m >= F2);
      const table = [];
      for (let k = 0; k <= 4; k++) { const id = `${k}/4`; table.push([id, stats(ts.filter((t) => t.passes === k))]); register(pid, `${cfg.id}|${id}`); }
      table.push(['4/4+', stats(fourPlus)]); register(pid, `${cfg.id}|4/4+`);
      const R = { config: cfg, floors: floors[cfg.id], floorDrops: drops, table: Object.fromEntries(table.map(([id, s]) => [id, scrub(s)])), bySide: {}, byDte: {}, byYear: {}, plusBySide: {}, plusByDte: {} };
      for (const sd of ['CE', 'PE']) { R.bySide[sd] = scrub(stats(four.filter((t) => t.side === sd))); register(pid, `${cfg.id}|4/4|${sd}`); R.plusBySide[sd] = scrub(stats(fourPlus.filter((t) => t.side === sd))); register(pid, `${cfg.id}|4/4+|${sd}`); }
      for (const [, , id] of DTE_BUCKETS) { R.byDte[id] = scrub(stats(four.filter((t) => dteBucket(t.dte) === id))); register(pid, `${cfg.id}|4/4|dte${id}`); R.plusByDte[id] = scrub(stats(fourPlus.filter((t) => dteBucket(t.dte) === id))); register(pid, `${cfg.id}|4/4+|dte${id}`); }
      for (const y of [...new Set(four.map((t) => t.y))].sort()) R.byYear[y] = scrub(stats(four.filter((t) => t.y === y)));
      if (cfg.id === 'P') {
        /* entry-print controls and missing-exit fills (not gating; option-return variants are counted as trials) */
        R.controls4 = controls(four); R.controlsAll = controls(ts);
        R.byEntryVol = {}; R.byEntryVolControls = {};
        for (const [, , id] of EVOL_BUCKETS) { const sub = four.filter((t) => evolBucket(t.eVol) === id); R.byEntryVol[id] = scrub(stats(sub)); R.byEntryVolControls[id] = controls(sub); register(pid, `${cfg.id}|4/4|entryVol${id}`); }
        register(pid, `${cfg.id}|4/4|parityRepriced`);
        R.fills = missFills(four); for (const k of FILLS) register(pid, `${cfg.id}|4/4|fill-${k}`);
        if (!BLIND) { const okT = four.filter((t) => t.ret !== null), b = dayBoot(okT, (t) => t.parRet, SEED); R.controls4.parityCiAfter4 = b ? { lo: b.lo - GATE_COST, hi: b.hi - GATE_COST } : null; }
      }
      R._four = four; R._fourPlus = fourPlus; R._table = table;
      res[pid][cfg.id] = R;
    }
  }
  const nTrials = trials.length;
  console.log(`\n  enrichment of selected contracts: ${D.enriched.toLocaleString('en-IN')} · model/intrinsic computable ${D.modelKnown.toLocaleString('en-IN')} (IV bisection failed -> intrinsic: ${D.ivNull.toLocaleString('en-IN')}) · non-finite values ${D.nonFinite}`);

  /* inference on every 4/4 and 4/4+ row (day bootstrap, deflated Sharpe on the per-day series) */
  for (const [pid] of periods) for (const cfg of CONFIGS) {
    const R = res[pid][cfg.id]; if (!R || R.noTrades) continue;
    R.inference = {};
    for (const [id, ts] of [['4/4', R._four], ['4/4+', R._fourPlus]]) {
      const okT = ts.filter((t) => t.ret !== null);
      const bootRaw = dayBoot(okT, (t) => t.ret, SEED), bootFee = dayBoot(okT.filter((t) => t.fee !== null), (t) => t.ret - t.fee, SEED);
      const series = daySeries(okT, (t) => t.ret - GATE_COST);
      const dsr = series.length >= 4 ? V.deflatedSharpe(series, Math.max(1, nTrials)) : null;
      const dsrTrade = okT.length >= 4 ? V.deflatedSharpe(okT.map((t) => (t.ret - GATE_COST) / 100), Math.max(1, nTrials)) : null;
      R.inference[id] = BLIND ? { bootDays: bootRaw ? bootRaw.days : 0 } : {
        ciRaw: bootRaw, ciAfter4: bootRaw ? { lo: bootRaw.lo - GATE_COST, hi: bootRaw.hi - GATE_COST } : null,
        ciAfterFees: bootFee, ciAfterFeesPlus4: bootFee ? { lo: bootFee.lo - GATE_COST, hi: bootFee.hi - GATE_COST } : null,
        dsrDaySeriesAfter4: dsr, dsrPerTradeAfter4_info: dsrTrade, nights: series.length };
    }
  }

  /* print */
  const fmtCfg = (cfg) => `${cfg.id} — ${cfg.label} (F ${floors[cfg.id].F}, F2 ${floors[cfg.id].F2})`;
  for (const [pid, win] of periods) {
    console.log(`\n══ ${pid === 'replication' ? '(a) REPLICATION' : '(b) HOLDOUT'} — entries ${win[0]} .. ${win[1]} ${pid === 'replication' ? '(the original\'s period: does our replication reproduce §5.2?)' : '(never seen by the original study)'}`);
    for (const cfg of CONFIGS) {
      const R = res[pid][cfg.id];
      if (!R) { console.log(`  ${cfg.id}: no trades in this run window`); continue; }
      if (R.noTrades) { console.log(`  ${cfg.id}: no trades in this run window`); printDrops(cfg.id, R.floorDrops); continue; }
      printTable(fmtCfg(cfg), cfg.id === 'P' ? R._table : R._table.filter(([id]) => id === '4/4' || id === '4/4+'), pid === 'replication' && cfg.id === 'P');
      printDrops(cfg.id, R.floorDrops);
      if (cfg.id !== 'P') continue;
      printBreak('4/4 by side', Object.entries(R.bySide));
      printBreak('4/4 by sessions to expiry', Object.entries(R.byDte));
      printBreak('4/4 by year', Object.entries(R.byYear));
      console.log('    4/4 by entry-day contract volume (not gating; the computed close is least like a tradable price on thin contracts)');
      for (const [, , id] of EVOL_BUCKETS) {
        const s = R.byEntryVol[id], v = R.byEntryVolControls[id].values || {};
        console.log(`      ${id.padEnd(7)} n ${I(s.n, 6)}  mean ${P(s.mean, 2, 6)}%  after 4% ${P(s.after && s.after[4], 2, 6)}%  win ${P(s.win, 0, 3, false)}% │ the stock's overnight move ${P(v.stockOvernightMeanPriced, 2, 6)}% │ parity-repriced entry ${P(v.parityRepricedMean, 2, 6)}% │ missing ${s.missing} · T+1 vol <= 3 ${s.exitVolLe3}`);
      }
      console.log('    CONTROLS (not gating) — is the option return the stock\'s overnight move, or the entry print?');
      printControls('4/4', R.controls4);
      printControls('all stock-day-sides', R.controlsAll);
      printFills(R.fills);
      const inf = R.inference['4/4'];
      if (!BLIND && inf.ciRaw) console.log(`    4/4 day-bootstrap 95% CI of the open mean: [${P(inf.ciRaw.lo)}%, ${P(inf.ciRaw.hi)}%] over ${inf.ciRaw.days} nights · after 4%: [${P(inf.ciAfter4.lo)}%, ${P(inf.ciAfter4.hi)}%] · deflated Sharpe (per-night series after 4%, ${nTrials} trials): ${inf.dsrDaySeriesAfter4 && inf.dsrDaySeriesAfter4.dsr !== null ? inf.dsrDaySeriesAfter4.dsr.toFixed(3) : '—'}`);
    }
  }

  /* replication check + fee inference check */
  const RP = res.replication.P && !res.replication.P.noTrades ? res.replication.P : null, HP = res.holdout.P && !res.holdout.P.noTrades ? res.holdout.P : null;
  let repro = null;
  if (RP && !BLIND) {
    const s4 = RP.table['4/4'];
    repro = { mean: s4.mean ?? null, orig: ORIG['4/4'].mean, diff: s4.mean === undefined ? null : s4.mean - ORIG['4/4'].mean, tolerance: REPRO_TOL,
      reproduced: s4.mean !== undefined && Math.abs(s4.mean - ORIG['4/4'].mean) <= REPRO_TOL,
      feeGap: Object.fromEntries(['0/4', '2/4', '4/4', '4/4+'].map((id) => [id, { ours: RP.table[id].feeMean ?? null, original: +(ORIG[id].mean - ORIG[id].afterFees).toFixed(2) }])) };
    console.log(`\n  REPLICATION CHECK: 4/4 open mean ${P(repro.mean)}% vs original +3.51% (difference ${P(repro.diff)} pts, tolerance ±${REPRO_TOL}) -> ${repro.reproduced ? 'ROUGHLY REPRODUCED' : 'NOT REPRODUCED — the holdout below tests THIS replication, not necessarily the original'}`);
    console.log(`  FEE MODEL CHECK (mean fee % of entry premium, ours vs original's after-fee gap): ${Object.entries(repro.feeGap).map(([k, v]) => `${k} ${P(v.ours)} vs ${v.original.toFixed(2)}`).join(' · ')}`);
  }

  /* the S3 gate */
  /* complete = the whole holdout and replication ran, the floors were calibrated on the original's
     full window, and bhav-equity is missing on at most 0.2% of entry days (each one listed). A day whose
     fallback breadth is not comparable cannot hold a 4/4 either (its stock range is unknown too) and is
     covered by the same 0.2% tolerance. */
  const eqTol = Math.floor(0.002 * C.entryDays);
  const dataComplete = C.eqDayMissing <= eqTol && D.eqUnreadable === 0 && C.breadthSrc.none === 0
    && FROM <= HOLDOUT[0] && TO >= days[days.length - 2] && floors.P.calibrated && calDays === CALIB_DAYS_ORIG && calEqMissing <= Math.floor(0.002 * calEntry.length);
  if (C.eqDayMissing) console.log(`\n  bhav-equity missing on ${C.eqDayMissing} entry day(s) (tolerance for a final verdict: ${eqTol}): ${C.eqMissingDays.slice(0, 20).join(' ')}${C.eqDayMissing > 20 ? ' …' : ''}`);
  let gate = null;
  if (HP && !BLIND) {
    const s = HP.table['4/4'], inf = HP.inference['4/4'];
    const yrs = Object.entries(HP.byYear).filter(([, v]) => v.n > 0), pos = yrs.filter(([, v]) => v.after[4] > 0).length;
    const dsr = inf.dsrDaySeriesAfter4 ? inf.dsrDaySeriesAfter4.dsr : null;
    gate = {
      meanAfter4: { value: s.after ? s.after[4] : null, pass: !!(s.after && s.after[4] > 0) },
      ciAfter4Above0: { ci: inf.ciAfter4, pass: !!(inf.ciAfter4 && inf.ciAfter4.lo > 0) },
      majorityYearsPositive: { positive: pos, years: yrs.length, pass: pos > yrs.length / 2 },
      deflatedSharpe: { dsr, nTrials, pass: dsr !== null && dsr >= 0.95 },
    };
    gate.pass = Object.values(gate).every((g) => g.pass);
    gate.final = dataComplete;
    gate.verdict = `${gate.pass ? 'PASS' : 'FAIL'}${dataComplete ? '' : ' (NOT FINAL — data or window incomplete)'}`;
    gate.info_feesPlus4 = { mean: s.afterFeesPlus ? s.afterFeesPlus[4] : null, ci: inf.ciAfterFeesPlus4 };
    gate.info_missingAsTotalLossAfter4 = s.missAsTotalLossAfter4 ?? null;
    gate.info_missingExitFills = HP.fills;
    gate.info_meanAndCiHoldUnderEveryFill = FILLS.every((k) => HP.fills[k].meanAndCiHold);
    const v4 = HP.controls4.values, vA = HP.controlsAll.values;
    gate.info_entryPrint = { optionOpen4of4: v4.optionOpenMean, parityRepriced4of4: v4.parityRepricedMean, parityRepricedAfter4: v4.parityRepricedAfter4, parityCiAfter4: HP.controls4.parityCiAfter4,
      stockOvernight4of4: v4.stockOvernightMeanPriced, stockOvernightAll: vA.stockOvernightMeanAll, ivHeldModel4of4: v4.ivHeldModelMean,
      byEntryVolAfter4: Object.fromEntries(EVOL_BUCKETS.map(([, , id]) => [id, HP.byEntryVol[id].after ? HP.byEntryVol[id].after[4] : null])) };
    console.log(`\n══ S3 GATE — holdout ${HOLDOUT[0]} .. ${HOLDOUT[1]}, primary configuration, 4/4, after a ${GATE_COST}% round trip`);
    console.log(`    mean > 0 ............................ ${P(gate.meanAfter4.value)}%  ${gate.meanAfter4.pass ? 'PASS' : 'FAIL'}   (n ${s.n}, missing exits ${s.missing})`);
    console.log(`    day-bootstrap 95% CI above 0 ........ [${P(inf.ciAfter4 && inf.ciAfter4.lo)}%, ${P(inf.ciAfter4 && inf.ciAfter4.hi)}%]  ${gate.ciAfter4Above0.pass ? 'PASS' : 'FAIL'}`);
    console.log(`    positive in a majority of years ..... ${pos} of ${yrs.length}  ${gate.majorityYearsPositive.pass ? 'PASS' : 'FAIL'}`);
    console.log(`    deflated Sharpe >= 0.95 ............. ${dsr === null ? '—' : dsr.toFixed(3)} (${nTrials} trials, per-night series)  ${gate.deflatedSharpe.pass ? 'PASS' : 'FAIL'}`);
    console.log(`    -> S3 ${gate.verdict}`);
    console.log(`    (not gating) fees + 4%: ${P(gate.info_feesPlus4.mean)}% · missing exits filled, after 4% [CI]: ${FILLS.map((k) => `${k} ${P(HP.fills[k].after4, 2, 0)}% [${P(HP.fills[k].ciAfter4 && HP.fills[k].ciAfter4.lo, 2, 0)}, ${P(HP.fills[k].ciAfter4 && HP.fills[k].ciAfter4.hi, 2, 0)}]`).join(' · ')} -> mean and CI conditions hold under every fill: ${gate.info_meanAndCiHoldUnderEveryFill ? 'YES' : 'NO'}`);
    console.log(`    (not gating) entry print: 4/4 at the open ${P(v4.optionOpenMean)}% vs parity-repriced entry ${P(v4.parityRepricedMean)}% (after 4% ${P(v4.parityRepricedAfter4)}%, CI [${P(HP.controls4.parityCiAfter4 && HP.controls4.parityCiAfter4.lo)}, ${P(HP.controls4.parityCiAfter4 && HP.controls4.parityCiAfter4.hi)}]) · IV-held model ${P(v4.ivHeldModelMean)}% · the stock's own overnight move on the same 4/4 nights ${P(v4.stockOvernightMeanPriced)}% vs every stock-day-side ${P(vA.stockOvernightMeanAll)}% · after 4% by entry volume ${EVOL_BUCKETS.map(([, , id]) => `${id} ${P(gate.info_entryPrint.byEntryVolAfter4[id], 2, 0)}%`).join(' ')}`);
    console.log('    (read: a 4/4 option edge that the stock\'s own overnight move does not show, or that lives in the thin-volume buckets, comes from the computed close, not from a tradable price)');
  } else if (BLIND) console.log('\n  S3 GATE: masked (blind run)');
  else console.log('\n  S3 GATE: no holdout trades in this run window');

  console.log(`\n  DEVIATIONS from docs/191 (${DEVIATIONS.length}):`);
  DEVIATIONS.forEach((d, j) => console.log(`    ${j + 1}. ${d}`));

  /* one-screen summary */
  const line = (s) => (s && s.n ? `n ${I(s.n, 0)}, open ${P(s.mean, 2, 0)}%, after fees ${P(s.afterFees, 2, 0)}%, after 4% ${P(s.after && s.after[4], 2, 0)}%, win ${P(s.win, 0, 0, false)}%` : `n ${s ? s.n : 0}`);
  console.log('\n  SUMMARY');
  console.log(`    original §5.2 4/4      : n 10,252, open +3.51%, after fees +2.86%, win 56% (2024-07-08 .. 2026-10-01)`);
  if (RP) console.log(`    replication 4/4 (P)    : ${line(RP.table['4/4'])}${repro ? ` -> ${repro.reproduced ? 'roughly reproduced' : 'NOT reproduced'}` : ''}`);
  if (HP) console.log(`    HOLDOUT 4/4 (P)        : ${line(HP.table['4/4'])}`);
  for (const id of ['S1', 'S2']) if (res.holdout[id] && !res.holdout[id].noTrades) console.log(`    holdout 4/4 (${id})       : ${line(res.holdout[id].table['4/4'])}`);
  console.log(`    S3 verdict             : ${gate ? gate.verdict : BLIND ? 'masked (blind run)' : 'no holdout trades'}${dataComplete ? '' : ' · run is NOT a final run (window or bhav-equity incomplete)'}`);
  if (gate) console.log(`    robustness (not gating): missing-exit fills ${gate.info_meanAndCiHoldUnderEveryFill ? 'all hold' : 'do NOT all hold'} · parity-repriced 4/4 after 4% ${P(gate.info_entryPrint.parityRepricedAfter4, 2, 0)}% · stock's own overnight move on 4/4 nights ${P(gate.info_entryPrint.stockOvernight4of4, 2, 0)}%`);

  /* write */
  const clean = (R) => { if (!R) return null; const { _four, _fourPlus, _table, ...rest } = R; if (BLIND) delete rest.inference; return rest; };
  const out = {
    builtAt: new Date().toISOString(), script: 'bt-btst-12y.js', preregistration: 'docs/191 §7 S3', blind: BLIND,
    window: { from: FROM, to: TO, entries: C.window }, periods: { holdout: HOLDOUT, replication: REPL, calibration: CALIB },
    dataComplete, coverage: C, lotCheck: { statedAgree: D.lotStatedAgree, statedDisagree: D.lotStatedDisagree }, eqUnreadable: D.eqUnreadable,
    enrichment: { enriched: D.enriched, modelKnown: D.modelKnown, ivFailed: D.ivNull, nonFinite: D.nonFinite },
    calendar: { absentSessions: Object.fromEntries(CAL.absent), yahooCheck: CAL.yahoo, listedButPresent: CAL.listedButPresent, gapsOver4Days: gapList.length, gapsSkippingASession: withSess.map(([a, b]) => ({ from: a, to: b, sessions: absentBetween(a, b) })) },
    definitions: { rule: RULE, costs: COSTS, gateCost: GATE_COST, dteBuckets: DTE_BUCKETS.map((b) => b[2]), entryVolBuckets: EVOL_BUCKETS.map((b) => b[2]), fee: FEE, band: BAND, corporateActionTol: CA_TOL, riskFree: RF,
      muhurat: [...MUHURAT], saturdaySessions: SAT_SESSIONS, weekendMuhurat: WEEKEND_MUHURAT, sundaySessions: SUNDAY_SESSIONS, missingWeekdaySessions: MISSING_WEEKDAY, configs: CONFIGS, fills: FILLS },
    original: ORIG, floors, nTrials, trials,
    replication: Object.fromEntries(CONFIGS.map((c) => [c.id, clean(res.replication[c.id])])),
    holdout: Object.fromEntries(CONFIGS.map((c) => [c.id, clean(res.holdout[c.id])])),
    replicationCheck: repro, gate, deviations: DEVIATIONS, seconds: +((Date.now() - t0) / 1000).toFixed(1),
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log(`\n  written ${OUT} · ${out.seconds} s\n`);
}

if (require.main === module) main();
module.exports = { feePct, sessionsTo, gcd, mulberry32, pick, bs, iv, absentBetween };
