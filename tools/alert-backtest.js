'use strict';
/**
 * alert-backtest — replay an alert RULE over held 1-minute history and score every signal exactly like the live
 * Scanner Scorecard (signal-ledger/ledger.js verifyOne: entry = OPEN of the first 1-min bar at/after the signal,
 * outcome at +15 / +30 / +60 min and 15:15; move in the signal's direction ≥ +0.3 % = CORRECT, ≤ −0.3 % = WRONG,
 * between = BREAKEVEN). Owner 29-11: "backtest karine check kari shakay ketlu right pade, ketla mahina nu jovu che,
 * CALL / PUT, maine aa trade aapyo, enu avu thayu, aatla taka sachu / khotu — report ma kai ghatvu na joie".
 *
 * Rules (thresholds read from the SAME config the live scanner uses):
 *   ema3 / ema5 / ema15  EMA 9/21 cross on a CLOSED 3 / 5 / 15-min candle (config/ema-scanner.json signals:
 *                        gap ≥ crossMinGapAtr × ATR14, no opposite cross within whipsawBars, cooldownBars, maxPerSymbolPerDay),
 *                        09:30–15:00 IST, cross up = CALL, cross down = PUT.
 *   st-ema               3-min SuperTrend(10, 2) and EMA 9/21 newly agree on a direction (stock-paper-alerts rule).
 * Per signal also the ATM option of that side (CE for CALL, PE for PUT) from the held rolling-ATM 1-min file:
 *   premium % change from the entry minute to each horizon (null when the file / minute is missing — never 0).
 *
 * Data: bt-data/stock-paper-1m-20261020/cache/<SYM>/<YYYY>/<SYM>_EQ_<from>_<to>.json.gz (+ _CE_ATM_ / _PE_ATM_ day files).
 * Read-only on the data; 0 broker calls. Historical candles may include later revisions — this is not live delivery.
 * CLI: node tools/alert-backtest.js --rule ema3 --from 2026-08-01 --to 2026-10-19 [--symbols SBIN,TCS] --out f.json [--progress p.json]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const CACHE = path.join(ROOT, 'bt-data', 'stock-paper-1m-20261020', 'cache');      // 5-year backfill (grows backwards)
const OS1M = path.join(ROOT, 'bt-data', 'one-side-1m');                              // one-side study fetch (Oct–Nov)
const LIVE1M = path.join(ROOT, 'data', 'oneside-store', 'bars1m');                    // the bot's own recorded bars (recent weeks)
const L = require(path.join(ROOT, 'signal-ledger', 'ledger.js'));
const MIN = 60e3, IST = 330 * MIN;
const dayOf = (t) => new Date(t + IST).toISOString().slice(0, 10);
const hmOf = (t) => new Date(t + IST).toISOString().slice(11, 16);
const at = (day, hm) => Date.parse(day + 'T' + hm + ':00+05:30');
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

const RULES = {
  ema3: { tf: 3, kind: 'ema', name: 'EMA 9/21 cross · 3-min' },
  ema5: { tf: 5, kind: 'ema', name: 'EMA 9/21 cross · 5-min' },
  ema15: { tf: 15, kind: 'ema', name: 'EMA 9/21 cross · 15-min' },
  'st-ema': { tf: 3, kind: 'st', name: 'SuperTrend(10,2) + EMA 9/21 agree · 3-min' },
  /* owner 30-11 research: "EMA strategy — pullback or not, which indicator to add". The common rule in trading guides is not to
     enter on the cross (late) but on the first PULLBACK into the EMA9 zone while EMA9 > EMA21, then on the break of that
     pullback candle's high (low for PUT). Research only: these rules have no live alert yet. */
  'ema3-pb': { tf: 3, kind: 'pb', name: 'EMA 9/21 pullback + break · 3-min (research)' },
  'ema3-pb1': { tf: 3, kind: 'pb', first: true, name: 'EMA 9/21 FIRST pullback of each trend leg · 3-min (research)' },
  'ema5-pb': { tf: 5, kind: 'pb', name: 'EMA 9/21 pullback + break · 5-min (research)' },
};

/** write-then-rename, so a reader never sees half a file (the page polls while the job writes) */
function writeAtomic(f, text) { const t = f + '.' + process.pid + '.tmp'; fs.writeFileSync(t, text); try { fs.renameSync(t, f); } catch (e) { fs.copyFileSync(t, f); fs.unlinkSync(t); } }
function readGz(f) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f))); } catch (_) { return null; } }
function cols(j) {   // columnar file → [{t,o,h,l,c,v}] (t in ms)
  if (!j || !Array.isArray(j.t)) return [];
  const mul = j.timestampUnit === 'seconds' ? 1000 : 1, out = [];
  for (let i = 0; i < j.t.length; i++) { const o = j.o[i], c = j.c[i]; if (!(o > 0) || !(c > 0)) continue; out.push({ t: j.t[i] * mul, o, h: j.h[i], l: j.l[i], c, v: j.v ? j.v[i] : null, strike: j.strike ? j.strike[i] : null }); }
  return out;
}
/** every held day range of the stock files (for the data-range answer) */
function heldRange() {
  let min = null, max = null, syms = 0; const seen = new Set();
  const span = (a, b, sym) => { if (!min || a < min) min = a; if (!max || b > max) max = b; seen.add(sym); };
  for (const f of safeDir(OS1M)) { const m = /^([A-Z0-9&-]+)__(\d{4}-\d{2}-\d{2})__(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(f); if (m) span(m[2], m[3], m[1]); }
  for (const sym of safeDir(LIVE1M)) for (const f of safeDir(path.join(LIVE1M, sym))) { const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f); if (m) span(m[1], m[1], sym); }
  if (!fs.existsSync(CACHE)) return { min, max, symbols: seen.size };
  for (const s of fs.readdirSync(CACHE)) {
    let any = false;
    for (const y of safeDir(path.join(CACHE, s))) for (const f of safeDir(path.join(CACHE, s, y))) {
      const m = /_EQ_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(f); if (!m) continue;
      any = true; if (!min || m[1] < min) min = m[1]; if (!max || m[2] > max) max = m[2];
    }
    if (any) seen.add(s);
  }
  return { min, max, symbols: seen.size, sources: ['5-year backfill cache', 'one-side 1-min study', "bot's own recorded bars"] };
}
function safeDir(d) { try { return fs.readdirSync(d); } catch (_) { return []; } }
function eqBars(sym, from, to) {
  const out = new Map();
  for (const y of safeDir(path.join(CACHE, sym))) for (const f of safeDir(path.join(CACHE, sym, y))) {
    const m = /_EQ_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(f); if (!m || m[2] < from || m[1] > to) continue;
    for (const b of cols(readGz(path.join(CACHE, sym, y, f)))) out.set(b.t, b);
  }
  for (const f of safeDir(OS1M)) {                       // [t, o, h, l, c, v] rows
    const m = /^([A-Z0-9&-]+)__(\d{4}-\d{2}-\d{2})__(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(f); if (!m || m[1] !== sym || m[3] < from || m[2] > to) continue;
    const j = readGz(path.join(OS1M, f)); if (!j || !Array.isArray(j.rows)) continue;
    for (const r of j.rows) if (Array.isArray(r) && r[1] > 0 && r[4] > 0 && !out.has(r[0])) out.set(r[0], { t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] == null ? null : r[5] });
  }
  for (const f of safeDir(path.join(LIVE1M, sym))) {     // [{t,o,h,l,c,v}] per day
    const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f); if (!m || m[1] < from || m[1] > to) continue;
    let j = null; try { j = JSON.parse(fs.readFileSync(path.join(LIVE1M, sym, f), 'utf8')); } catch (_) { j = null; }
    if (Array.isArray(j)) for (const b of j) if (b && isNum(b.t) && b.o > 0 && b.c > 0 && !out.has(b.t)) out.set(b.t, { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v == null ? null : b.v });
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}
const optMemo = new Map();
function optBars(sym, type, day) {
  const k = sym + type + day; if (optMemo.has(k)) return optMemo.get(k);
  const f = path.join(CACHE, sym, day.slice(0, 4), sym + '_' + type + '_ATM_' + day + '_' + day + '.json.gz');
  const v = fs.existsSync(f) ? cols(readGz(f)) : null;
  if (optMemo.size > 4000) optMemo.clear();
  optMemo.set(k, v); return v;
}
/** closed TF candles inside the session (09:15 anchored; a candle needs all its minutes' slot inside the session) */
function aggregate(bars, tf) {
  const out = []; let cur = null;
  for (const b of bars) {
    const day = dayOf(b.t), open = at(day, '09:15'), idx = Math.floor((b.t - open) / (tf * MIN));
    if (b.t < open || b.t >= at(day, '15:30')) continue;
    const st = open + idx * tf * MIN;
    const v = isNum(b.v) && b.v >= 0 ? b.v : null, pv = v === null ? null : v * (b.h + b.l + b.c) / 3;
    if (!cur || cur.st !== st) { if (cur) out.push(cur); cur = { st, end: st + tf * MIN, day, o: b.o, h: b.h, l: b.l, c: b.c, n: 1, v, pv }; }
    else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.n++; cur.v = cur.v === null || v === null ? null : cur.v + v; cur.pv = cur.pv === null || pv === null ? null : cur.pv + pv; }
  }
  if (cur) out.push(cur);
  return out.filter((x) => x.n >= Math.max(1, Math.floor(tf * 0.6)));   // a candle with most of its minutes; gaps are not filled
}
function ema(vals, n, seed) {
  const k = 2 / (n + 1), out = new Array(vals.length).fill(null); let e = null;
  for (let i = 0; i < vals.length; i++) {
    if (e === null) { if (seed === 'first') e = vals[i]; else if (i === n - 1) { let s = 0; for (let j = 0; j < n; j++) s += vals[j]; e = s / n; } else continue; }
    else e = vals[i] * k + e * (1 - k);
    out[i] = e;
  }
  return out;
}
function atr(c, n) {
  const out = new Array(c.length).fill(null); let a = null;
  for (let i = 1; i < c.length; i++) {
    const tr = Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c));
    if (i < n) continue;
    if (a === null) { let s = 0; for (let j = i - n + 1; j <= i; j++) s += Math.max(c[j].h - c[j].l, Math.abs(c[j].h - c[j - 1].c), Math.abs(c[j].l - c[j - 1].c)); a = s / n; }
    else a = (a * (n - 1) + tr) / n;
    out[i] = a;
  }
  return out;
}
/** Wilder ADX(n) — trend strength, not direction (ADX < 20 is usually called "no trend / chop") */
function adx(c, n) {
  const out = new Array(c.length).fill(null); let trS = 0, pS = 0, mS = 0, dxs = [], a = null;
  for (let i = 1; i < c.length; i++) {
    const up = c[i].h - c[i - 1].h, dn = c[i - 1].l - c[i].l;
    const pdm = up > dn && up > 0 ? up : 0, mdm = dn > up && dn > 0 ? dn : 0;
    const tr = Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c));
    if (i <= n) { trS += tr; pS += pdm; mS += mdm; if (i < n) continue; }
    else { trS = trS - trS / n + tr; pS = pS - pS / n + pdm; mS = mS - mS / n + mdm; }
    const pdi = trS ? 100 * pS / trS : 0, mdi = trS ? 100 * mS / trS : 0, dx = pdi + mdi ? 100 * Math.abs(pdi - mdi) / (pdi + mdi) : 0;
    if (a === null) { dxs.push(dx); if (dxs.length === n) a = dxs.reduce((x, y) => x + y, 0) / n; else continue; }
    else a = (a * (n - 1) + dx) / n;
    out[i] = a;
  }
  return out;
}
/** Wilder RSI(n) of closes */
function rsi(cl, n) {
  const out = new Array(cl.length).fill(null); let g = 0, l = 0;
  for (let i = 1; i < cl.length; i++) {
    const d = cl[i] - cl[i - 1], up = d > 0 ? d : 0, dn = d < 0 ? -d : 0;
    if (i <= n) { g += up; l += dn; if (i < n) continue; g /= n; l /= n; }
    else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; }
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}
function supertrend(c, n, f) {
  const a = atr(c, n), dir = new Array(c.length).fill(null); let ub = null, lb = null, d = 1;
  for (let i = 0; i < c.length; i++) {
    if (a[i] === null) continue;
    const mid = (c[i].h + c[i].l) / 2, bu = mid + f * a[i], bl = mid - f * a[i];
    ub = ub === null || bu < ub || c[i - 1].c > ub ? bu : ub;
    lb = lb === null || bl > lb || c[i - 1].c < lb ? bl : lb;
    if (d === 1 && c[i].c < lb) d = -1; else if (d === -1 && c[i].c > ub) d = 1;
    dir[i] = d;
  }
  return dir;
}
/** signals of one symbol over [from, to] (warm-up candles before `from` are used, never signalled) */
function signalsOf(sym, bars, rule, cfg, from, to) {
  const R = RULES[rule], c = aggregate(bars, R.tf), close = c.map((x) => x.c), seed = (cfg.indicators && cfg.indicators.emaSeed) || 'sma';
  const e9 = ema(close, 9, seed), e21 = ema(close, 21, seed), out = [];
  const S = cfg.signals || {}, gapAtr = isNum(S.crossMinGapAtr) ? S.crossMinGapAtr : 0.1, whip = S.whipsawBars || 6, cool = S.cooldownBars || 3, perDay = S.maxPerSymbolPerDay || 4;
  const minBars = Math.min((cfg.warmup && cfg.warmup.minBars) || 200, 200);
  /* market-context of each signal (owner 30-11, P2 "CALL / PUT behave differently: add a trend filter"): read later by
     the filters — nothing here changes which signals fire.
       e50    side of the close vs EMA50 of the same timeframe (+1 above, −1 below)
       dayPct % from the day's first open to the signal close
       trend  side of the previous day's close vs the 20-day average of daily closes (+1 / −1; null until 20 days) */
  const e50 = ema(close, 50, seed), openOf = {}, lastOf = {}, days = [];
  c.forEach((x) => { if (openOf[x.day] == null) { openOf[x.day] = x.o; days.push(x.day); } lastOf[x.day] = x.c; });
  const trendOf = {};
  for (let k = 21; k < days.length; k++) { let sm = 0; for (let j = k - 21; j < k - 1; j++) sm += lastOf[days[j]]; trendOf[days[k]] = Math.sign(lastOf[days[k - 1]] - sm / 20) || null; }
  /*   vwap   side of the close vs the session VWAP (from 09:15, typical price × volume; null when a minute has no volume)
       adx    ADX(14) of the same timeframe — trend strength
       rsi    RSI(14) of the same timeframe
       rvol   this candle's volume ÷ the average of the previous 20 candles (1.5 = 50 % more than usual) */
  const vw = new Array(c.length).fill(null), ad = adx(c, 14), rs = rsi(close, 14), rv = new Array(c.length).fill(null);
  { let day = null, sv = 0, spv = 0, ok = true;
    for (let i = 0; i < c.length; i++) {
      if (c[i].day !== day) { day = c[i].day; sv = 0; spv = 0; ok = true; }
      if (c[i].v === null || c[i].pv === null) ok = false; else { sv += c[i].v; spv += c[i].pv; }
      vw[i] = ok && sv > 0 ? spv / sv : null;
      if (i >= 20 && c[i].v !== null) { let m = 0, k = 0; for (let j = i - 20; j < i; j++) if (c[j].v !== null) { m += c[j].v; k++; } rv[i] = k >= 15 && m > 0 ? c[i].v / (m / k) : null; }
    } }
  const r1 = (x, d) => (isNum(x) ? +x.toFixed(d) : null);
  const ctxAt = (i) => ({ e50: isNum(e50[i]) ? (Math.sign(c[i].c - e50[i]) || null) : null, dayPct: +((c[i].c / openOf[c[i].day] - 1) * 100).toFixed(3), trend: trendOf[c[i].day] == null ? null : trendOf[c[i].day],
    vwap: isNum(vw[i]) ? (Math.sign(c[i].c - vw[i]) || null) : null, adx: r1(ad[i], 1), rsi: r1(rs[i], 1), rvol: r1(rv[i], 2) });
  if (R.kind === 'ema') {
    const a14 = atr(c, 14); let lastOpp = { 1: -1e9, '-1': -1e9 }, lastSig = { 1: -1e9, '-1': -1e9 }; const perDayN = {};
    for (let i = 1; i < c.length; i++) {
      if (e9[i] === null || e21[i] === null || e9[i - 1] === null || e21[i - 1] === null) continue;
      const up = e9[i - 1] <= e21[i - 1] && e9[i] > e21[i], dn = e9[i - 1] >= e21[i - 1] && e9[i] < e21[i];
      if (!up && !dn) continue;
      const dir = up ? 1 : -1, x = c[i];
      const blockedOpp = i - lastOpp[-dir] <= whip; lastOpp[dir] = i;
      if (i < minBars || x.day < from || x.day > to) continue;
      const hm = hmOf(x.end); if (hm < '09:30' || hm > '15:00') continue;
      if (!(a14[i] > 0) || Math.abs(e9[i] - e21[i]) < gapAtr * a14[i]) continue;
      if (blockedOpp || i - lastSig[dir] <= cool) continue;
      const kd = x.day + dir; if ((perDayN[kd] = (perDayN[kd] || 0) + 1) > perDay) continue;
      lastSig[dir] = i;
      out.push({ symbol: sym, day: x.day, at: x.end, dir, price: x.c, ctx: ctxAt(i), detail: 'EMA9 ' + e9[i].toFixed(2) + ' × EMA21 ' + e21[i].toFixed(2) + ' · gap ' + (Math.abs(e9[i] - e21[i]) / a14[i]).toFixed(2) + ' ATR' });
    }
  } else if (R.kind === 'pb') {
    /* PULLBACK: EMA9 > EMA21 by ≥ crossMinGapAtr × ATR14 (a real up-trend; mirror for down). A candle whose LOW touches
       EMA9 while its close stays above EMA21 = the pullback candle (a later touch replaces it). Signal = the first later
       candle (≤ 6 candles, same day) that CLOSES above the pullback candle's HIGH while the trend still holds.
       ema3-pb1: only the FIRST such signal of each trend leg (from one EMA cross to the next). A close below EMA21 or a trend flip cancels. Same window / per-day cap / cooldown as the cross rule. */
    const a14 = atr(c, 14); let armed = null, lastSig = { 1: -1e9, '-1': -1e9 }, sgnPrev = 0, leg = -1, usedLeg = -2; const perDayN = {};
    for (let i = 1; i < c.length; i++) {
      if (e9[i] === null || e21[i] === null || !(a14[i] > 0)) { armed = null; continue; }
      const sgn = Math.sign(e9[i] - e21[i]); if (sgn && sgn !== sgnPrev) { leg = i; sgnPrev = sgn; }   // a new trend leg starts at each EMA cross
      const x = c[i], gap = e9[i] - e21[i], tdir = Math.abs(gap) >= gapAtr * a14[i] ? Math.sign(gap) : 0;
      if (armed && (tdir !== armed.dir || x.day !== armed.day || i - armed.i > 6 || armed.dir * (x.c - e21[i]) < 0)) armed = null;
      if (armed && (armed.dir > 0 ? x.c > c[armed.i].h : x.c < c[armed.i].l)) {
        const dir = armed.dir, pbi = armed.i; armed = null;
        if (R.first && usedLeg === leg) continue;   // pb1: only the FIRST pullback of each trend leg (guides: later pullbacks fail more often)
        usedLeg = leg;
        if (i < minBars || x.day < from || x.day > to) continue;
        const hm = hmOf(x.end); if (hm < '09:30' || hm > '15:00') continue;
        if (i - lastSig[dir] <= cool) continue;
        const kd = x.day + dir; if ((perDayN[kd] = (perDayN[kd] || 0) + 1) > perDay) continue;
        lastSig[dir] = i;
        out.push({ symbol: sym, day: x.day, at: x.end, dir, price: x.c, ctx: ctxAt(i), detail: 'Pullback to EMA9 at ' + hmOf(c[pbi].st) + ', then close ' + (dir > 0 ? 'above its high ' + c[pbi].h : 'below its low ' + c[pbi].l) + ' · EMA9 ' + e9[i].toFixed(2) + ' / EMA21 ' + e21[i].toFixed(2) });
        continue;
      }
      if (tdir > 0 && x.l <= e9[i] && x.c > e21[i]) armed = { i, dir: 1, day: x.day };
      else if (tdir < 0 && x.h >= e9[i] && x.c < e21[i]) armed = { i, dir: -1, day: x.day };
    }
  } else {
    /* the LIVE rule (stock-paper-movement.js supertrendEma), same indicator module, computed once per stock:
       aligned = SuperTrend side + EMA9/21 order + close beyond EMA9 + both EMA slopes (vs 3 bars ago) + no-chase
       (|close − EMA9| ≤ 2 × ATR10 and |% from the day's open| ≤ 4); signal = aligned now, and the previous bar (same day)
       was ready but not aligned or aligned the other way. */
    const IND = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
    const closes = c.map((x) => x.c), st = IND.supertrend(c, 10, 2), fast = IND.ema(closes, 9, seed), slow = IND.ema(closes, 21, seed), a10 = IND.atr(c, 10);
    const snap = (i) => {
      if (i < 3) return { ready: false };
      const x = c[i], direction = st.dir[i], sign = direction === 'UP' ? 1 : -1;
      const vals = [st.line[i], fast[i], slow[i], fast[i - 3], slow[i - 3], a10[i]];
      const ready = (direction === 'UP' || direction === 'DOWN') && vals.every(isNum) && a10[i] > 0;
      if (!ready) return { ready: false };
      const ok = sign * (x.c - st.line[i]) > 0 && sign * (fast[i] - slow[i]) > 0 && sign * (x.c - fast[i]) > 0
        && sign * (fast[i] - fast[i - 3]) > 0 && sign * (slow[i] - slow[i - 3]) > 0
        && Math.abs(x.c - fast[i]) <= 2 * a10[i] && Math.abs((x.c / openOf[x.day] - 1) * 100) <= 4;
      return { ready: true, direction, aligned: ok };
    };
    let prev = snap(0);
    for (let i = 1; i < c.length; i++) {
      const cur = snap(i), fresh = cur.aligned && c[i].day === c[i - 1].day && prev.ready && (!prev.aligned || prev.direction !== cur.direction);
      prev = cur;
      if (!fresh || i < minBars) continue;
      const x = c[i]; if (x.day < from || x.day > to) continue;
      const hm = hmOf(x.end); if (hm < '09:30' || hm > '15:00') continue;
      const dir = cur.direction === 'UP' ? 1 : -1;
      out.push({ symbol: sym, day: x.day, at: x.end, dir, price: x.c, ctx: ctxAt(i), detail: 'SuperTrend ' + cur.direction.toLowerCase() + ' + EMA9/21 + slopes + no-chase (5 of 5)' });
    }
  }
  return out;
}
/** option premium change of the ATM leg of the signal's side, same horizons as the stock score */
function optionOutcome(sig, v, cfgL) {
  const type = sig.dir > 0 ? 'CE' : 'PE', ob = optBars(sig.symbol, type, sig.day);
  const res = { type, strike: null, entry: null, h: {} };
  const hz = [...cfgL.horizonsMin.map(String), 'close'];
  if (!ob || !ob.length || !v.entryAt) { hz.forEach((k) => { res.h[k] = null; }); return res; }
  const i0 = ob.findIndex((b) => b.t >= v.entryAt);
  if (i0 < 0 || ob[i0].t - v.entryAt > 2 * MIN) { hz.forEach((k) => { res.h[k] = null; }); return res; }
  res.entry = ob[i0].o; res.strike = ob[i0].strike;
  const closeT = at(sig.day, cfgL.closeHHMM);
  for (const k of hz) {
    const T = k === 'close' ? closeT : v.entryAt + Number(k) * MIN; let x = null;
    for (let i = i0; i < ob.length && ob[i].t + MIN <= T; i++) x = ob[i];
    res.h[k] = x && res.entry > 0 && !(v.h[k] && v.h[k].outcome === 'NA') ? Math.round((x.c / res.entry - 1) * 10000) / 100 : null;
  }
  return res;
}
function summarize(trades, hz) {
  const blank = () => ({ n: 0, h: Object.fromEntries(hz.map((k) => [k, { CORRECT: 0, WRONG: 0, BREAKEVEN: 0, NO_DATA: 0, NA: 0, sumPct: 0, nPct: 0, optSum: 0, optN: 0, optUp: 0, optVals: [] }])) });
  const add = (S, t) => { S.n++; for (const k of hz) { const o = t.h[k] || {}, b = S.h[k]; b[o.outcome || 'NO_DATA']++; if (isNum(o.pct)) { b.sumPct += o.pct; b.nPct++; } const op = t.opt && t.opt.h[k]; if (isNum(op)) { b.optSum += op; b.optN++; b.optVals.push(op); if (op > 0) b.optUp++; } } };
  const fin = (S) => { for (const k of hz) { const b = S.h[k], sc = b.CORRECT + b.WRONG + b.BREAKEVEN; b.scored = sc;
    b.correctPct = sc ? +(b.CORRECT / sc * 100).toFixed(1) : null; b.wrongPct = sc ? +(b.WRONG / sc * 100).toFixed(1) : null; b.breakevenPct = sc ? +(b.BREAKEVEN / sc * 100).toFixed(1) : null;
    b.edge = sc ? +((b.CORRECT - b.WRONG) / sc * 100).toFixed(1) : null; const dec = b.CORRECT + b.WRONG; b.z = dec ? +(((b.CORRECT - dec / 2) / Math.sqrt(dec / 4))).toFixed(2) : null;
    b.avgMovePct = b.nPct ? +(b.sumPct / b.nPct).toFixed(3) : null; b.optAvgPct = b.optN ? +(b.optSum / b.optN).toFixed(2) : null; b.optUpPct = b.optN ? +(b.optUp / b.optN * 100).toFixed(1) : null;
    const v = b.optVals.sort((x, y) => x - y); b.optMedianPct = v.length ? +(v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2).toFixed(2) : null;
    delete b.sumPct; delete b.nPct; delete b.optSum; delete b.optVals; } return S; };
  const all = blank(), side = { CALL: blank(), PUT: blank() }, month = {}, hour = {}, sym = {};
  for (const t of trades) {
    add(all, t); add(side[t.dir > 0 ? 'CALL' : 'PUT'], t);
    add(month[t.day.slice(0, 7)] = month[t.day.slice(0, 7)] || blank(), t);
    const hh = t.hm.slice(0, 2) + ':00'; add(hour[hh] = hour[hh] || blank(), t);
    add(sym[t.symbol] = sym[t.symbol] || blank(), t);
  }
  const map = (o) => Object.fromEntries(Object.entries(o).sort().map(([k, v]) => [k, fin(v)]));
  return { all: fin(all), side: { CALL: fin(side.CALL), PUT: fin(side.PUT) }, month: map(month), hour: map(hour), symbol: map(sym) };
}

/** filters (a signal is kept when the context agrees with its side); 'none' keeps all. Breadth = share of held stocks
    above their own day open at the last closed minute before the signal (a market-direction proxy; NIFTY 1-min is not held). */
const FILTERS = {
  none: { name: 'No filter', keep: () => true },
  ema50: { name: 'Side of EMA50 agrees', keep: (t) => t.ctx && t.ctx.e50 === t.dir },
  day: { name: 'Day move agrees (above / below the day open)', keep: (t) => t.ctx && Math.sign(t.ctx.dayPct) === t.dir },
  trend: { name: '20-day trend agrees', keep: (t) => t.ctx && t.ctx.trend === t.dir },
  breadth: { name: 'Market breadth agrees (≥ 55 % of stocks up for CALL, ≤ 45 % for PUT)', keep: (t) => t.ctx && isNum(t.ctx.breadth) && (t.dir > 0 ? t.ctx.breadth >= 55 : t.ctx.breadth <= 45) },
  'breadth+day': { name: 'Breadth and day move agree', keep: (t) => FILTERS.breadth.keep(t) && FILTERS.day.keep(t) },
  'breadth+ema50': { name: 'Breadth and EMA50 agree', keep: (t) => FILTERS.breadth.keep(t) && FILTERS.ema50.keep(t) },
  /* owner 30-11 research: indicators trading guides add to EMA signals */
  vwap: { name: 'VWAP side agrees (above VWAP for CALL, below for PUT)', keep: (t) => t.ctx && t.ctx.vwap === t.dir },
  adx20: { name: 'ADX(14) ≥ 20 (a trend, not chop)', keep: (t) => t.ctx && isNum(t.ctx.adx) && t.ctx.adx >= 20 },
  adx25: { name: 'ADX(14) ≥ 25 (a strong trend)', keep: (t) => t.ctx && isNum(t.ctx.adx) && t.ctx.adx >= 25 },
  rvol: { name: 'Volume ≥ 1.5 × the last 20 candles', keep: (t) => t.ctx && isNum(t.ctx.rvol) && t.ctx.rvol >= 1.5 },
  rsi: { name: 'RSI not stretched (CALL < 70, PUT > 30)', keep: (t) => t.ctx && isNum(t.ctx.rsi) && (t.dir > 0 ? t.ctx.rsi < 70 : t.ctx.rsi > 30) },
  'vwap+adx20': { name: 'VWAP side and ADX ≥ 20', keep: (t) => FILTERS.vwap.keep(t) && FILTERS.adx20.keep(t) },
  'breadth+vwap': { name: 'Breadth and VWAP side agree', keep: (t) => FILTERS.breadth.keep(t) && FILTERS.vwap.keep(t) },
};
function run(o) {
  const t0 = Date.now(), rule = o.rule;
  if (!RULES[rule]) throw new Error('unknown rule ' + rule + ' (use ' + Object.keys(RULES).join(', ') + ')');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.from) || !/^\d{4}-\d{2}-\d{2}$/.test(o.to) || o.from > o.to) throw new Error('from / to = YYYY-MM-DD, from ≤ to');
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'ema-scanner.json'), 'utf8'));
  const cfgL = L.loadCfg(path.join(ROOT, 'config', 'scanner-scorecard.json')), hz = [...cfgL.horizonsMin.map(String), 'close'];
  const warmFrom = new Date(Date.parse(o.from + 'T00:00:00Z') - 30 * 86400e3).toISOString().slice(0, 10);
  const syms = (o.symbols && o.symbols.length ? o.symbols : [...new Set(safeDir(CACHE).concat(safeDir(LIVE1M)))]).filter((s) => /^[A-Z0-9&-]{1,20}$/.test(s)).sort();
  const progress = (k, extra) => { if (o.progress) try { writeAtomic(o.progress, JSON.stringify(Object.assign({ status: 'RUNNING', rule, from: o.from, to: o.to, filter: o.filter || 'none', done: k, total: syms.length, at: new Date().toISOString() }, extra || {}))); } catch (_) { /* best effort */ } };
  const trades = [], days = new Set(); let missingSyms = 0;
  const breadth = new Map();   // minute → [stocks above their day open, stocks with a bar]
  syms.forEach((sym, k) => {
    if (k % 10 === 0) progress(k, { trades: trades.length });
    const bars = eqBars(sym, warmFrom, o.to); if (!bars.length) { missingSyms++; return; }
    const byDay = new Map(); for (const b of bars) { const d = dayOf(b.t); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(b); }
    for (const d of byDay.keys()) if (d >= o.from && d <= o.to) days.add(d);
    for (const [d, list] of byDay) {
      if (d < o.from || d > o.to) continue;
      const first = list.find((b) => b.t >= at(d, '09:15')); if (!first) continue;
      for (const b of list) { if (b.t < first.t) continue; const v = breadth.get(b.t) || [0, 0]; if (b.c > first.o) v[0]++; v[1]++; breadth.set(b.t, v); }
    }
    for (const s of signalsOf(sym, bars, rule, cfg, o.from, o.to)) {
      const v = L.verifyOne({ dir: s.dir, at: s.at, kind: 'stock' }, s.day, byDay.get(s.day) || [], cfgL);
      const opt = optionOutcome(s, v, cfgL);
      trades.push({ symbol: sym, day: s.day, hm: hmOf(s.at), at: s.at, dir: s.dir, side: s.dir > 0 ? 'CALL' : 'PUT', price: s.price, detail: s.detail, ctx: s.ctx, entry: v.entry, h: v.h, opt });
    }
  });
  for (const t of trades) {   // the 1-min bar that closed at the signal time starts 1 minute earlier
    const v = breadth.get(t.at - MIN); t.ctx = Object.assign({}, t.ctx, { breadth: v && v[1] >= 20 ? Math.round(v[0] / v[1] * 1000) / 10 : null });
  }
  const filter = o.filter && o.filter !== 'none' ? o.filter : 'none';
  if (!FILTERS[filter]) throw new Error('unknown filter ' + filter + ' (use ' + Object.keys(FILTERS).join(', ') + ')');
  const allN = trades.length;
  if (filter !== 'none') { const keep = trades.filter(FILTERS[filter].keep); trades.length = 0; trades.push(...keep); }
  trades.sort((a, b) => a.at - b.at || (a.symbol < b.symbol ? -1 : 1));
  const out = { ok: true, version: 'alert-backtest-v1', rule, ruleName: RULES[rule].name, from: o.from, to: o.to, builtAt: new Date().toISOString(), secs: Math.round((Date.now() - t0) / 1000),
    symbols: syms.length, symbolsWithData: syms.length - missingSyms, days: [...days].sort(), scoring: { horizonsMin: cfgL.horizonsMin, close: cfgL.closeHHMM, bandPct: cfgL.bandPct },
    ruleParams: RULES[rule].kind === 'pb' ? { tfMin: RULES[rule].tf, ema: [9, 21], trendGapAtr: cfg.signals.crossMinGapAtr, pullback: 'low touches EMA9, close above EMA21', trigger: 'close beyond the pullback candle high / low within 6 candles', perLeg: RULES[rule].first ? 'first pullback only' : 'every pullback', cooldownBars: cfg.signals.cooldownBars, maxPerSymbolPerDay: cfg.signals.maxPerSymbolPerDay, window: '09:30–15:00' } : RULES[rule].kind === 'ema' ? { tfMin: RULES[rule].tf, ema: [9, 21], seed: (cfg.indicators || {}).emaSeed, crossMinGapAtr: cfg.signals.crossMinGapAtr, whipsawBars: cfg.signals.whipsawBars, cooldownBars: cfg.signals.cooldownBars, maxPerSymbolPerDay: cfg.signals.maxPerSymbolPerDay, window: '09:30–15:00' } : { tfMin: 3, supertrend: [10, 2], ema: [9, 21], window: '09:30–15:00' },
    filter, filterName: FILTERS[filter].name, beforeFilter: allN,
    summary: summarize(trades, hz), trades,
    limits: ['Held REST 1-min candles (may include later revisions) — not proof of live delivery.', 'Stock data ends 15:14 (Dhan equity intraday); missing minutes are never filled.',
      'Option = the held rolling nearest-month ATM leg of the signal side; premium % only, no lot P&L, no costs, no fills.', 'Correct / wrong = underlying move ≥ 0.3 % in / against the signal side (scorecard rule).'] };
  progress(syms.length, { status: o.out ? 'WRITING' : 'DONE', trades: trades.length });   // DONE only after the result file exists (review 30-11)
  return out;
}

if (require.main === module) {
  const a = process.argv.slice(2), arg = (k) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : null; };
  try {
    if (a.includes('--range')) { console.log(JSON.stringify(heldRange())); process.exit(0); }
    const out = run({ rule: arg('rule'), from: arg('from'), to: arg('to'), filter: arg('filter'), symbols: arg('symbols') ? arg('symbols').split(',') : null, progress: arg('progress') });
    const f = arg('out'); if (f) { fs.mkdirSync(path.dirname(f), { recursive: true }); writeAtomic(f, JSON.stringify(out)); if (arg('progress')) writeAtomic(arg('progress'), JSON.stringify({ status: 'DONE', rule: out.rule, from: out.from, to: out.to, filter: out.filter, trades: out.trades.length, at: new Date().toISOString() })); }
    console.log('[alert-backtest] ' + out.rule + ' ' + out.from + '..' + out.to + ' · ' + out.trades.length + ' trades · ' + out.secs + ' s');
  } catch (e) {
    const p = arg('progress'); if (p) try { fs.writeFileSync(p, JSON.stringify({ status: 'FAILED', error: String(e.message).slice(0, 300), at: new Date().toISOString() })); } catch (_) { /* nothing */ }
    console.error('[alert-backtest] FAILED: ' + e.message); process.exit(1);
  }
}
module.exports = { run, heldRange, signalsOf, aggregate, ema, atr, adx, rsi, supertrend, summarize, RULES, FILTERS };
