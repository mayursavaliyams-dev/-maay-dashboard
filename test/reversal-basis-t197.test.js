'use strict';
/* @test:unit — reversal-engine.js price-basis guard (T197, S3 19:3x FYI 2273c36a).
   bt-reversal-wf labels options with the strike grid + evening IV from raw bhav-stocks and the entry price from
   Dhan stock 1-min, which is back-adjusted for LATER splits/bonuses → a raw strike for an adjusted price.
   labelRow must refuse the option label (named, never rebased); the stock label is one series and stays.
   Pure checks on synthetic rows; no data read, no Dhan, writes only to a temp dir. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
process.env.REVERSAL_DIR = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reversal-basis-')), 'reversal');
const RE = require('../reversal-engine.js');
const CND = require('../ema-scanner/candles.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

console.log('reversal-basis-t197\n');
const C = RE.conf(), esc = RE.escConf();
const prev = '2026-03-09', D = '2026-03-10', S = 1000, sig = 0.3;
const rows = [];
for (const exp of ['2026-03-30', '2026-04-27']) for (const k of [960, 980, 1000, 1020, 1040]) for (const type of ['CE', 'PE']) {
  const Te = RE.yearsTo(exp, Date.parse(`${prev}T15:30:00+05:30`));
  rows.push({ exp, k, type, close: RE.bs(type, S, k, sig, Te), vol: 100, under: S, src: 'spot', lot: 250 });
}
const ctx = RE.optionContext(rows, prev, D, C, () => 10);
ok(ctx.ok && ctx.spot === S, 'option context carries the bhav evening spot it was built from (ctx.spot)');

const at = (hhmm) => CND.istMs(D, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), esc);
const day1m = (px) => { const out = []; for (let m = 0; m < 70; m++) out.push({ t: at('11:00') + m * 60e3, o: px, h: px * 1.001, l: px * 0.999, c: px, v: 1 }); return out; };
const row = { day: D, type: 'BOTTOM', dir: +1, decisionMs: at('11:00'), atr: 2 };

let L = RE.labelRow(row, day1m(1005), ctx, C, esc);
ok(L.optWhy === null && L.opt && L.opt.ATM && L.opt.ATM.strike === 1000, 'same basis (1-min 1005 vs bhav 1000) → option labelled on strike 1000');

L = RE.labelRow(row, day1m(501), ctx, C, esc);
ok(L.opt === null && /^priceBasisMismatch/.test(L.optWhy), 'LICI-like r 0.50 (adjusted 1-min vs raw bhav) → no option label, optWhy priceBasisMismatch');
ok(L.basis === 0.501, 'the ratio is returned as a field (basis 0.501), not inside optWhy');
ok(!/\d\.\d/.test(L.optWhy), 'optWhy has no varying number (bt-reversal-wf counts reasons by text)');
ok(L.stock && L.stock.outcome, 'the stock label stays (one Dhan series, no bhav in it)');

ok(RE.labelRow(row, day1m(1000 * 1.25), ctx, C, esc).optWhy === null && RE.labelRow(row, day1m(1000 * 0.8), ctx, C, esc).optWhy === null, 'band edges [0.8, 1.25] are inside (same band as bt-opening-drive / bt-ema-scanner-12m)');
ok(/^priceBasisMismatch/.test(RE.labelRow(row, day1m(196), ctx, C, esc).optWhy), 'MCX-like r 0.20 → mismatch');
const noSpot = { ...ctx }; delete noSpot.spot;
ok(/^priceBasisMismatch/.test(RE.labelRow(row, day1m(1000), noSpot, C, esc).optWhy), 'a context without a spot → mismatch (never a silent pass)');
ok(RE.labelRow(row, day1m(1000), null, C, esc).optWhy === 'no option context', 'no context → the old reason, unchanged');
console.log(`\n${n} passed`);
