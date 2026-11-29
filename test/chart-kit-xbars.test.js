'use strict';
// @test:unit @test:regression
/* test/chart-kit-xbars.test.js — Pro Chart phase 5: seconds / tick / range / renko / line break / kagi / P&F bars,
   the tf text parser, and cutting one instrument's ticks out of a gzip tick-archive day (temp dir, no bot data). */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const X = require('../chart-kit/xbars');

(async () => {
  // parser
  ok(X.parseSpec('5s').kind === 'sec' && X.parseSpec('5S').n === 5, '5S = 5-second bars');
  ok(X.parseSpec('7S') === null, '7S is not offered (1/5/10/15/30 only)');
  ok(X.parseSpec('T100').kind === 'tick' && X.parseSpec('T2') === null, 'T100 = 100-tick bars; T2 refused');
  ok(X.parseSpec('RENKO0.5').n === 0.5 && X.parseSpec('RENKO50') === null, 'renko box in % (0.01..20)');
  ok(X.parseSpec('PNF1').rev === 3 && X.parseSpec('PNF1X2').rev === 2, 'P&F reversal defaults to 3 boxes');
  ok(X.parseSpec('LB3').kind === 'lb' && X.parseSpec('LB9') === null && X.parseSpec('15') === null, 'LB2..5; a plain minute tf is not a spec');

  // seconds + tick bars from ticks [tMs, p, q, cumVol]
  const T0 = 1795753800000;
  const ticks = [[T0, 100, 1, 1000], [T0 + 400, 101, 1, 1010], [T0 + 1200, 99, 1, 1015], [T0 + 5100, 102, 1, 1030], [T0 + 5200, 103, 1, 900]];
  const s1 = X.timeBars(ticks, 1);
  ok(s1.length === 3 && s1[0].h === 101 && s1[0].c === 101 && s1[0].v === 10, '1S: two ticks in second 0 → one bar H101 C101, volume = cumulative difference (10)');
  ok(s1[2].v === 15, 'a cumulative-volume reset (1030 → 900) adds nothing, never a negative');
  const s5 = X.timeBars(ticks, 5);
  ok(s5.length === 2 && s5[0].l === 99 && s5[0].t === T0 / 1000, '5S buckets on clock seconds');
  const tb = X.tickBars(ticks, 2);
  ok(tb.length === 3 && tb[0].c === 101 && tb[1].o === 99, 'T2: every 2 ticks make a bar');
  ok(tb.every((b, i) => i === 0 || b.t > tb[i - 1].t), 'tick bars get times that only rise');

  // renko 1 % of 100 → bricks of 1
  const pr = [[1, 100], [2, 102.5], [3, 101.6], [4, 100.4], [5, 99.9]];
  const rk = X.renko(pr, 1);
  ok(rk.length === 3 && rk[0].c === 101 && rk[1].c === 102 && rk[2].c === 100, 'renko: 2 up bricks, then a 2-brick reversal makes one down brick from 101 to 100');
  ok(rk.every((b, i) => i === 0 || b.t > rk[i - 1].t), 'bricks inside one second are spread 1 s apart');
  // range bars
  const rb = X.rangeBars([[1, 100], [2, 100.5], [3, 101.2], [4, 101], [5, 99.5]], 1);
  ok(rb.length === 3 && rb[0].h === 100.5 && rb[1].o === 101.2, 'range 1 %: a new bar when high−low would pass 1');
  // line break
  const lb = X.lineBreak([[1, 100], [2, 101], [3, 100.5], [4, 102], [5, 99]], 3);
  ok(lb.length === 3 && lb[0].c === 101 && lb[1].c === 102 && lb[2].c === 99 && lb[2].o === 102, '3-line break: up, up, then a close below the last 3 lines makes a down line');
  // kagi
  const kg = X.kagi([[1, 100], [2, 105], [3, 103], [4, 99], [5, 101]], 3);
  ok(kg.map((k) => k.value).join(',') === '100,105,99', 'kagi 3 %: turns at 105 (fall ≥3 %) and keeps the last swing 99');
  // P&F box 1, reversal 3
  const pf = X.pnf([[1, 100], [2, 104.2], [3, 100.5], [4, 99.9], [5, 104]], 1, 3);
  ok(pf.box === 1 && pf.bars.length >= 2 && pf.bars[0].x === 'X' && pf.bars[1].x === 'O', 'P&F: an X column up to 105, a 3-box reversal starts an O column');
  const built = X.build(X.parseSpec('KAGI3'), [], [[1, 100], [2, 105], [3, 101]]);
  ok(built.line === true && built.bars[0].o === built.bars[0].c, 'kagi is answered as a line (o=h=l=c)');

  // cut one id out of a gzip archive day; a truncated stream keeps what was read
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ckx-'));
  const day = '2026-11-27', ddir = path.join(tmp, 'data', 'ticks', day);
  fs.mkdirSync(ddir, { recursive: true });
  const lines = [{ t: T0, id: 5, ltp: 10, ltq: 1, vol: 1 }, { t: T0 + 1, id: 55, ltp: 20 }, { t: T0 + 2, id: 5, ltp: 11, vol: 2 }].map((j) => JSON.stringify(j)).join('\n') + '\n';
  fs.writeFileSync(path.join(ddir, 'NSE_EQ-09.jsonl.gz'), zlib.gzipSync(lines));
  const full = zlib.gzipSync(JSON.stringify({ t: T0 + 3600e3, id: 5, ltp: 12, vol: 3 }) + '\n' + JSON.stringify({ t: T0 + 3600e3 + 5, id: 5, ltp: 13, vol: 4 }) + '\n');
  fs.writeFileSync(path.join(ddir, 'NSE_EQ-10.jsonl.gz'), full.subarray(0, full.length - 6));
  const fresh = require('module'); void fresh;
  delete require.cache[require.resolve('../chart-kit/xbars')];
  const src = fs.readFileSync(path.join(__dirname, '..', 'chart-kit', 'xbars.js'), 'utf8');
  ok(/"id":\$\{Number\(id\)\},/.test(src), 'the fast pre-test uses `"id":N,` so id 5 does not match id 55');
  const Xt = loadWithRoot(tmp);
  const got = await Xt.ticksFor('NSE_EQ', 5, day);
  ok(got.length >= 2 && got[0][1] === 10 && got[1][1] === 11 && !got.some((a) => a[1] === 20), 'ticks of id 5 only, in time order (id 55 left out)');
  ok(Xt.tickDays().join() === day, 'tickDays lists the held day folders');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });

/* load xbars.js with its data root pointed at a temp folder (the source is the real file) */
function loadWithRoot(root) {
  const vm = require('vm');
  const code = fs.readFileSync(path.join(__dirname, '..', 'chart-kit', 'xbars.js'), 'utf8').replace("const ROOT = path.join(__dirname, '..');", 'const ROOT = ' + JSON.stringify(root) + ';');
  const m = { exports: {} };
  vm.runInThisContext('(function (require, module, exports, __dirname) {' + code + '\n})')(require, m, m.exports, path.join(root, 'x'));
  return m.exports;
}
