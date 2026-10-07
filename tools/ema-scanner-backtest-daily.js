#!/usr/bin/env node
'use strict';
/**
 * tools/ema-scanner-backtest-daily.js — EMA 9/21 crosses on DAILY bars, for a
 * long-history test (12 years) of stock options with real NSE bhavcopy prices.
 *
 *   node tools/ema-scanner-backtest-daily.js --data daily.json --from 2014-09-01 --out signals.json
 *
 * INPUT  { SYM: [['YYYY-MM-DD', o, h, l, c, v], ...] }   daily bars, oldest first
 * OUTPUT { signals: [...] }  one row per cross, with:
 *   day, dir (UP/DOWN), leg (CE/PE), close, nextOpenDay, exitDay (the day of the next
 *   OPPOSITE cross — the position closes at the next open after it), and the daily
 *   filter checks computed with ema-scanner/indicators.js (the live module):
 *     adxOk      ADX(14) >= score.adxMin and DI aligned with the cross
 *     trendOk    close on the cross's side of EMA50
 *     stOk       Supertrend(10,3) direction = cross
 *     rsiOk      RSI(14) inside score.rsiCe / score.rsiPe
 *     chopOk     CHOP(14) < score.chopTrendMax
 *     filtered   adxOk && trendOk && stOk   (the trend core of the live score)
 *
 * Why daily: intraday history does not reach back 12 years anywhere this bot can read
 * (Dhan minute bars start in 2017, docs/184), and option prices before today exist only
 * as NSE's end-of-day bhavcopy. So this is the DAILY version of the idea, not the 3/5/15
 * minute scanner, and every report of it must say so.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const cfg = require(path.join(ROOT, 'ema-scanner', 'config.js')).load();
const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const S = require(path.join(ROOT, 'ema-scanner', 'signals.js'));

const a = (() => { const o = {}; const v = process.argv; for (let i = 2; i < v.length; i++) if (v[i].startsWith('--')) o[v[i].slice(2)] = v[i + 1] && !v[i + 1].startsWith('--') ? v[++i] : true; return o; })();
const data = JSON.parse(fs.readFileSync(path.resolve(a.data), 'utf8'));
const from = a.from || '2014-09-01';
const out = [];
for (const [sym, rows] of Object.entries(data)) {
  const bars = rows.filter((r) => r[4] > 0 && r[1] > 0).map(([day, o, h, l, c, v]) => ({ day, o, h, l, c, v: Number.isFinite(v) ? v : null }));
  if (bars.length < cfg.warmup.minBars + 2) continue;
  const ind = I.computeAll(bars, cfg);
  const s = ind.series;
  const crosses = [];
  for (let i = 1; i < bars.length; i++) { const x = S.crossAt(s.emaFast, s.emaSlow, i); if (x) crosses.push({ i, x }); }
  for (let k = 0; k < crosses.length; k++) {
    const { i, x } = crosses[k];
    if (i + 1 < cfg.warmup.minBars || bars[i].day < from || i + 1 >= bars.length) continue;
    const up = x === 'UP';
    const nxt = crosses[k + 1];                       // the next cross is always the opposite one
    const band = up ? cfg.score.rsiCe : cfg.score.rsiPe;
    const adxOk = [s.adx[i], s.plusDI[i], s.minusDI[i]].every(Number.isFinite) && s.adx[i] >= cfg.score.adxMin && (up ? s.plusDI[i] > s.minusDI[i] : s.minusDI[i] > s.plusDI[i]);
    const trendOk = Number.isFinite(s.emaTrend[i]) && (up ? bars[i].c > s.emaTrend[i] : bars[i].c < s.emaTrend[i]);
    const stOk = s.stDir[i] === x;
    const rsiOk = Number.isFinite(s.rsi[i]) && s.rsi[i] >= band[0] && s.rsi[i] <= band[1];
    const chopOk = Number.isFinite(s.chop[i]) && s.chop[i] < cfg.score.chopTrendMax;
    /* underlying hold, for comparison: next open → open after the opposite cross */
    const exitIdx = nxt && nxt.i + 1 < bars.length ? nxt.i + 1 : null;
    const entry = bars[i + 1].o;
    const exitPx = exitIdx !== null ? bars[exitIdx].o : null;
    out.push({ symbol: sym, day: bars[i].day, dir: x, leg: up ? 'CE' : 'PE', close: bars[i].c,
      nextOpenDay: bars[i + 1].day, exitCrossDay: nxt ? bars[nxt.i].day : null, exitDay: exitIdx !== null ? bars[exitIdx].day : null,
      holdDays: exitIdx !== null ? exitIdx - (i + 1) : null,
      underlyingPct: exitPx !== null ? Math.round(((up ? 1 : -1) * (exitPx - entry) / entry) * 100000) / 1000 : null,
      adx: s.adx[i], rsi: s.rsi[i], chop: s.chop[i], adxOk, trendOk, stOk, rsiOk, chopOk, filtered: adxOk && trendOk && stOk });
  }
}
out.sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : x.symbol < y.symbol ? -1 : 1));
fs.writeFileSync(path.resolve(a.out || 'signals.json'), JSON.stringify({ from, generatedAt: new Date().toISOString(), config: { ema: [cfg.indicators.emaFast, cfg.indicators.emaSlow], seed: cfg.indicators.emaSeed }, signals: out }));
console.log(`${out.length} daily crosses from ${from}; filtered ${out.filter((x) => x.filtered).length}`);
