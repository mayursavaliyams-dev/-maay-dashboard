'use strict';
/**
 * early915/rules — EARLY MOMENTUM 09:15–09:30 ("ScanX replica"), the PURE rules.
 *
 * INFO_ONLY + paper only. No order code, no AI call, no network here: every function
 * takes numbers and returns numbers / verdicts, so live, replay and tests share one path.
 *
 * ScanX has no official API; its filters are rebuilt from our own Dhan data:
 *   A1 open == day low so far (DOWN: open == day high)      [Open Price = Low Price 1 Day]
 *   A2 LTP > R1            (DOWN: LTP < S1)                  [Price > Resistance 1 Standard]
 *   A3 LTP < R2            (DOWN: LTP > S2)                  [Resistance 2 Standard > Price]
 *   A4 0.5 <= %chg <= 2.5  (DOWN: -2.5 <= %chg <= -0.5)      [Price %Change]
 *   A5 RVOL >= 1.5 (cum. volume vs same-minute 20-day avg)   [1 Day Unusual Volume]
 *   A6 last CLOSED 5-min close > EMA20(5m) (DOWN: <)         [EMA (20, 5 Min), Previous Candle]
 *   A7 LTP above session VWAP (DOWN: below)                  [our extra]
 *   live tabs: move >= 1% from low (DOWN: from high) · R1 (S1) break · RVOL >= 2
 *   CANDIDATE = A1..A7 all true AND >= 2 live tabs.
 *
 * NO LOOK-AHEAD: callers pass only CLOSED 1-minute bars; a 5-minute candle counts only
 * when all five of its minutes are closed. Missing input → the check is false with a
 * reason ("data missing"), never a guess.
 */

const MIN = 60e3;
const IST_MS = 330 * MIN;
const OPEN_MIN = 9 * 60 + 15;           // 09:15 IST, minute-of-day
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r4 = (v) => (isNum(v) ? Math.round(v * 1e4) / 1e4 : null);

const TH = Object.freeze({
  chgMin: 0.5, chgMax: 2.5, rvolMin: 1.5, tabRvol: 2, tabMovePct: 1, tabsNeeded: 2,
  gapRiskPct: 3, priorMovePct: 3, spreadMaxPct: 1, optLtpMin: 5, rollTradingDays: 3,
  rvolDays: 20, rvolMinDays: 10, emaLen: 20, maxConfirm: 20,
});

/* ---------- time ---------- */
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istMinute = (ms) => Math.floor(((ms + IST_MS) % 86400e3) / MIN);
const istMs = (day, minuteOfDay) => Date.parse(day + 'T00:00:00Z') + minuteOfDay * MIN - IST_MS;
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/* ---------- 1. pre-market levels ---------- */
/** Standard (floor) pivots from the previous session's H/L/C. */
function pivots(H, L, C) {
  if (![H, L, C].every(isNum) || H < L) return null;
  const P = (H + L + C) / 3;
  return { P: r4(P), R1: r4(2 * P - L), S1: r4(2 * P - H), R2: r4(P + (H - L)), S2: r4(P - (H - L)) };
}

/** Wilder ATR(n) over daily rows {high,low,close} oldest→newest; null when too short. */
function atr(rows, n = 14) {
  const d = (rows || []).filter((x) => x && [x.high, x.low, x.close].every(isNum));
  if (d.length < n + 1) return null;
  const tr = [];
  for (let i = 1; i < d.length; i++) {
    const pc = d[i - 1].close;
    tr.push(Math.max(d[i].high - d[i].low, Math.abs(d[i].high - pc), Math.abs(d[i].low - pc)));
  }
  let a = tr.slice(0, n).reduce((s, v) => s + v, 0) / n;
  for (let i = n; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return r4(a);
}

/**
 * RVOL baseline: for every minute-of-day, the average CUMULATIVE session volume at the
 * END of that minute over the last `days` sessions (each session counted once).
 * bars1m: [{t,v}] (t = minute start, ms), any days. Only days < forDay are used.
 * A minute with fewer than `minDays` sessions → null (RVOL unknown, not 0).
 */
function rvolBaseline(bars1m, forDay, days = TH.rvolDays, minDays = TH.rvolMinDays) {
  const byDay = new Map();
  for (const b of bars1m || []) {
    if (!b || !isNum(b.t) || !isNum(b.v)) continue;
    const d = istDay(b.t);
    if (d >= forDay) continue;
    const m = istMinute(b.t);
    if (m < OPEN_MIN || m >= 15 * 60 + 30) continue;
    if (!byDay.has(d)) byDay.set(d, new Map());
    byDay.get(d).set(m, (byDay.get(d).get(m) || 0) + b.v);
  }
  const use = [...byDay.keys()].sort().slice(-days);
  const sum = new Map(), cnt = new Map();
  for (const d of use) {
    const mins = byDay.get(d);
    let cum = 0;
    const last = Math.max(...mins.keys());
    for (let m = OPEN_MIN; m < 15 * 60 + 30; m++) {
      if (mins.has(m)) cum += mins.get(m);
      /* a day counts for minute m only once the session had reached m (a short day is not padded) */
      if (m > last) break;
      sum.set(m, (sum.get(m) || 0) + cum); cnt.set(m, (cnt.get(m) || 0) + 1);
    }
  }
  const out = {};
  for (const [m, s] of sum) if (cnt.get(m) >= minDays) out[m] = Math.round(s / cnt.get(m));
  return { days: use.length, byMinute: out };
}

/** RVOL at the close of minute `m`: today's cumulative volume / the baseline for m. */
function rvolAt(cumVol, m, baseline) {
  const base = baseline && baseline.byMinute ? baseline.byMinute[m] : null;
  if (!isNum(cumVol) || !isNum(base) || base <= 0) return null;
  return r2(cumVol / base);
}

/** 5-minute candles from 1-minute bars; a candle is kept only when all 5 minutes exist (closed). */
function fiveMin(bars1m) {
  const g = new Map();
  for (const b of bars1m || []) {
    const k = b.t - (((b.t + IST_MS) % (5 * MIN)) + 5 * MIN) % (5 * MIN);
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(b);
  }
  return [...g.entries()].sort((a, b) => a[0] - b[0])
    .filter(([, xs]) => xs.length === 5)
    .map(([t, xs]) => { xs.sort((a, b) => a.t - b.t); return { t, o: xs[0].o, h: Math.max(...xs.map((x) => x.h)), l: Math.min(...xs.map((x) => x.l)), c: xs[4].c, v: xs.reduce((s, x) => s + (x.v || 0), 0) }; });
}

/** EMA(n) of a close series, seeded with the SMA of the first n (same as ema-scanner/indicators 'sma'). */
function emaLast(closes, n = 20) {
  const xs = (closes || []).filter(isNum);
  if (xs.length < n) return null;
  let e = xs.slice(0, n).reduce((s, v) => s + v, 0) / n;
  const k = 2 / (n + 1);
  for (let i = n; i < xs.length; i++) e = xs[i] * k + e * (1 - k);
  return r4(e);
}

/** Trading sessions strictly after `day` up to and including `expiry` (weekends + holidays skipped). */
function tradingDaysLeft(day, expiry, isHoliday = () => false) {
  if (!day || !expiry || expiry < day) return null;
  let n = 0;
  for (let t = Date.parse(day + 'T00:00:00Z') + 86400e3; t <= Date.parse(expiry + 'T00:00:00Z'); t += 86400e3) {
    const d = new Date(t), wd = d.getUTCDay(), iso = d.toISOString().slice(0, 10);
    if (wd !== 0 && wd !== 6 && !isHoliday(iso)) n++;
  }
  return n;
}

/** Expiry ≤ 3 trading days → the NEXT listed expiry (K.pickExpiry rule, trading-day count). */
function pickExpiry(expiries, day, isHoliday, rollDays = TH.rollTradingDays) {
  const list = [...new Set((expiries || []).filter((e) => typeof e === 'string' && e >= day))].sort();
  if (!list.length) return { expiry: null, rolled: false, daysLeft: null, why: 'no listed expiry on or after today' };
  const left = tradingDaysLeft(day, list[0], isHoliday);
  if (left <= rollDays) {
    if (!list[1]) return { expiry: null, rolled: false, daysLeft: left, why: `${list[0]} has ${left} trading day(s) left and no next expiry is listed` };
    return { expiry: list[1], rolled: true, daysLeft: tradingDaysLeft(day, list[1], isHoliday), why: `${list[0]} has ${left} trading day(s) left → next month` };
  }
  return { expiry: list[0], rolled: false, daysLeft: left, why: null };
}

/* ---------- 2. live 09:15–09:30 ---------- */
/**
 * Evaluate one stock on its CLOSED 1-minute bars of today (oldest→newest, first = 09:15).
 * lv: { prevClose, pivots{R1,R2,S1,S2}, rvol (baseline), prior5mCloses[] (earlier sessions) }
 * Returns { up, down } — each { checks{A1..A7}, tabs{}, tabCount, candidate, why[] } — plus metrics.
 */
function evaluate(bars, lv) {
  const out = { asOf: null, minute: null, ltp: null, chgPct: null, rvol: null, vwap: null, ema20_5m: null, last5mClose: null, open: null, low: null, high: null };
  const bs = (bars || []).filter((b) => b && [b.t, b.o, b.h, b.l, b.c].every(isNum)).sort((a, b) => a.t - b.t);
  const miss = (side, why) => ({ side, checks: { A1: false, A2: false, A3: false, A4: false, A5: false, A6: false, A7: false }, tabs: { move1pct: false, levelBreak: false, rvol2: false }, tabCount: 0, candidate: false, why: [why] });
  if (!bs.length || istMinute(bs[0].t) !== OPEN_MIN) return { ...out, up: miss('UP', 'no closed 09:15 bar'), down: miss('DOWN', 'no closed 09:15 bar') };
  if (!lv || !isNum(lv.prevClose) || !lv.pivots) return { ...out, up: miss('UP', 'levels missing'), down: miss('DOWN', 'levels missing') };
  const last = bs[bs.length - 1];
  const open = bs[0].o, low = Math.min(...bs.map((b) => b.l)), high = Math.max(...bs.map((b) => b.h)), ltp = last.c;
  const m = istMinute(last.t);
  const cum = bs.reduce((s, b) => s + (isNum(b.v) ? b.v : 0), 0);
  const pv = bs.reduce((s, b) => s + (isNum(b.v) ? b.v * (b.h + b.l + b.c) / 3 : 0), 0);
  const vwap = cum > 0 ? pv / cum : null;
  const rvol = rvolAt(cum, m, lv.rvol);
  const chg = ((ltp - lv.prevClose) / lv.prevClose) * 100;
  /* EMA20(5m): earlier sessions' 5-min closes + today's CLOSED 5-min candles; "previous candle" = newest closed */
  const today5 = fiveMin(bs);
  const closes = [...(lv.prior5mCloses || []), ...today5.map((c) => c.c)];
  const last5 = closes.length ? closes[closes.length - 1] : null;
  const e20 = emaLast(closes, TH.emaLen);
  const P = lv.pivots;
  Object.assign(out, { asOf: last.t + MIN, minute: hhmm(m + 1), ltp, chgPct: r2(chg), rvol, vwap: r2(vwap), ema20_5m: e20, last5mClose: last5, open, low, high, cumVol: cum });

  const side = (dir) => {
    const up = dir === 'UP';
    const why = [];
    const A = {
      A1: up ? open === low : open === high,
      A2: up ? ltp > P.R1 : ltp < P.S1,
      A3: up ? ltp < P.R2 : ltp > P.S2,
      A4: up ? chg >= TH.chgMin && chg <= TH.chgMax : chg <= -TH.chgMin && chg >= -TH.chgMax,
      A5: isNum(rvol) && rvol >= TH.rvolMin,
      A6: isNum(e20) && isNum(last5) && (up ? last5 > e20 : last5 < e20),
      A7: isNum(vwap) && (up ? ltp > vwap : ltp < vwap),
    };
    if (!isNum(rvol)) why.push('A5 RVOL data missing');
    if (!isNum(e20)) why.push('A6 EMA20(5m) data missing');
    if (!isNum(vwap)) why.push('A7 VWAP data missing (no volume)');
    for (const [k, v] of Object.entries(A)) if (!v && !why.some((w) => w.startsWith(k))) why.push(`${k} failed`);
    const move = up ? ((ltp - low) / low) * 100 : ((high - ltp) / high) * 100;
    const tabs = { move1pct: move >= TH.tabMovePct, levelBreak: up ? ltp > P.R1 : ltp < P.S1, rvol2: isNum(rvol) && rvol >= TH.tabRvol };
    const tabCount = Object.values(tabs).filter(Boolean).length;
    const allA = Object.values(A).every(Boolean);
    if (allA && tabCount < TH.tabsNeeded) why.push(`live tabs ${tabCount} < ${TH.tabsNeeded}`);
    return { side: dir, checks: A, tabs, tabCount, movePct: r2(move), candidate: allA && tabCount >= TH.tabsNeeded, why };
  };
  return { ...out, up: side('UP'), down: side('DOWN') };
}

/** The side that matters for a row: a candidate side first, else the side with more A-checks true. */
function bestSide(ev) {
  if (!ev || !ev.up) return null;
  if (ev.up.candidate) return ev.up;
  if (ev.down.candidate) return ev.down;
  const n = (s) => Object.values(s.checks).filter(Boolean).length;
  return n(ev.down) > n(ev.up) ? ev.down : ev.up;
}

/* ---------- 3. confirm 09:25–09:30 ---------- */
/** Futures buildup from price Δ and OI Δ. */
function buildup(dPrice, dOi) {
  if (!isNum(dPrice) || !isNum(dOi)) return 'DATA_MISSING';
  if (dPrice > 0 && dOi > 0) return 'LONG_BUILDUP';
  if (dPrice < 0 && dOi > 0) return 'SHORT_BUILDUP';
  if (dPrice > 0 && dOi < 0) return 'SHORT_COVERING';
  if (dPrice < 0 && dOi < 0) return 'LONG_UNWINDING';
  return 'NEUTRAL';
}

/**
 * C1 from three consecutive CLOSED futures 5-min bars [{t,c,oi}] (09:15, 09:20, 09:25 slots):
 * interval 1 = bar1 vs bar0, interval 2 = bar2 vs bar1. UP needs LONG_BUILDUP twice, DOWN SHORT_BUILDUP twice.
 */
function futuresCheck(bars5, dir) {
  const bs = (bars5 || []).filter((b) => b && isNum(b.c) && isNum(b.oi)).sort((a, b) => a.t - b.t).slice(-3);
  if (bs.length < 3) return { pass: false, intervals: [], why: 'C1 futures 5-min OI data missing' };
  const iv = [buildup(bs[1].c - bs[0].c, bs[1].oi - bs[0].oi), buildup(bs[2].c - bs[1].c, bs[2].oi - bs[1].oi)];
  const want = dir === 'UP' ? 'LONG_BUILDUP' : 'SHORT_BUILDUP';
  const pass = iv.every((x) => x === want);
  return { pass, intervals: iv, why: pass ? null : `C1 futures ${iv.join(' → ')} (need ${want} ×2)` };
}

/** Bid–ask spread as % of mid; null when either side is missing. */
function spreadPct(bid, ask) {
  if (!isNum(bid) || !isNum(ask) || bid <= 0 || ask <= 0 || ask < bid) return null;
  return r2(((ask - bid) / ((ask + bid) / 2)) * 100);
}

/** C2: the side's ATM option — OI above previous OI with the premium rising, spread ≤ 1%, LTP ≥ ₹5. */
function optionCheck(o) {
  if (!o || !isNum(o.ltp)) return { pass: false, spreadPct: null, why: 'C2 ATM option quote missing' };
  const sp = spreadPct(o.bid, o.ask);
  const why = [];
  if (!(isNum(o.oi) && isNum(o.prevOi))) why.push('C2 option OI data missing');
  else if (!(o.oi > o.prevOi)) why.push(`C2 OI ${o.oi} not above previous ${o.prevOi}`);
  if (!isNum(o.prevClose)) why.push('C2 option previous close missing');
  else if (!(o.ltp > o.prevClose)) why.push(`C2 premium ${o.ltp} not rising (prev ${o.prevClose})`);
  if (sp === null) why.push('C2 bid/ask missing');
  else if (sp > TH.spreadMaxPct) why.push(`C2 spread ${sp}% > ${TH.spreadMaxPct}%`);
  if (!(o.ltp >= TH.optLtpMin)) why.push(`C2 LTP ₹${o.ltp} < ₹${TH.optLtpMin}`);
  return { pass: !why.length, spreadPct: sp, why: why.join('; ') || null };
}

/** C3: risk WAIT on gap ≥ 3% with ATM IV up, a same-side prior move, or a ban. */
function riskCheck({ gapPct, ivNow, ivPrev, priorMove, dir, banned }) {
  const why = [];
  if (banned) why.push('C3 F&O ban');
  if (priorMove && priorMove === dir) why.push(`C3 prior-day move ≥ ${TH.priorMovePct}% same side`);
  if (isNum(gapPct) && Math.abs(gapPct) >= TH.gapRiskPct) {
    if (!isNum(ivNow) || !isNum(ivPrev)) why.push(`C3 gap ${r2(gapPct)}% and IV change unknown`);
    else if (ivNow > ivPrev) why.push(`C3 gap ${r2(gapPct)}% with ATM IV up ${ivPrev}→${ivNow} (IV-crush risk)`);
  }
  if (!isNum(gapPct)) why.push('C3 gap unknown');
  return { pass: !why.length, why: why.join('; ') || null };
}

/** Score 1–10 = share of the 10 checks (A1–A7, C1–C3) that passed. */
function score(A, C) {
  const vals = [...Object.values(A || {}), ...['C1', 'C2', 'C3'].map((k) => !!(C && C[k] && C[k].pass))];
  const passed = vals.filter(Boolean).length;
  return Math.max(1, Math.round((passed / 10) * 10));
}

/** RESULT at 09:30: WATCH CALL / WATCH PUT when every check passed, else WAIT + failed list. */
function decide(side, C) {
  if (!side) return { result: 'WAIT', failed: ['no evaluation'] };
  const failed = [...side.why];
  if (!side.candidate) return { result: 'WAIT', failed: failed.length ? failed : ['not a candidate'] };
  for (const k of ['C1', 'C2', 'C3']) if (!(C && C[k] && C[k].pass)) failed.push((C && C[k] && C[k].why) || `${k} not checked`);
  if (failed.length) return { result: 'WAIT', failed };
  return { result: side.side === 'UP' ? 'WATCH CALL' : 'WATCH PUT', failed: [] };
}

module.exports = {
  TH, MIN, OPEN_MIN, istDay, istMinute, istMs, hhmm,
  pivots, atr, rvolBaseline, rvolAt, fiveMin, emaLast, tradingDaysLeft, pickExpiry,
  evaluate, bestSide, buildup, futuresCheck, spreadPct, optionCheck, riskCheck, score, decide,
};
