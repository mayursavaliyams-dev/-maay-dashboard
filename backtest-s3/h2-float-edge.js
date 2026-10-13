#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/h2-float-edge.js — measurement only (T205 note): how many H2 sessions have |s| below 0.5 % only by
 * floating-point error (c/o − 1 = 0.00499999…, e.g. 100 → 100.5), i.e. would count if s were computed exactly.
 * Same data and day filters as squeeze.js study B (index all days; stocks universe years only). Honour S3_DROP_MOCK.
 *   S3_DROP_MOCK=1 node backtest-s3/h2-float-edge.js → prints JSON { index: {...}, stocks: {...} }
 */
const fs = require('fs');
const path = require('path');
const D = require('./data.js');
const Q = require('./squeeze.js');
const HY = require(path.join(__dirname, '..', 'hypotheses.js'));

/** sessions whose |c/o − 1| is within 1e-9 below thr (float-missed) and those counted; pure (tested) */
function edgeCount(days, thr) {
  const P = HY.PREREG.H2, cut = P.cutoffHms[0] * 60 + P.cutoffHms[1];
  let counted = 0, missed = 0;
  for (const [, mins] of days) {
    const mm = Q.minuteMap(mins); const o = mm.get(9 * 60 + 15), c = mm.get(cut - 1);
    if (!o || !c) continue;
    const a = Math.abs(c.c / o.o - 1);
    if (a >= thr) counted++; else if (a > thr - 1e-9) missed++;
  }
  return { counted, missed };
}

function main() {
  const thr = HY.PREREG.H2.minStockMove;
  const uni = JSON.parse(fs.readFileSync(path.join(D.DS3, 'universe-stocks.json'), 'utf8')).symbols;
  const out = { thr, dropMock: process.env.S3_DROP_MOCK === '1', index: { counted: 0, missed: 0 }, stocks: { counted: 0, missed: 0, bySym: {} } };
  for (const s of D.INDICES) { const r = edgeCount(D.minutes(s).days, thr); out.index.counted += r.counted; out.index.missed += r.missed; }
  for (const [s, u] of Object.entries(uni)) {
    const r = edgeCount(Q.universeDays(D.minutes(s).days, new Set(u.years)), thr);
    out.stocks.counted += r.counted; out.stocks.missed += r.missed; if (r.missed) out.stocks.bySym[s] = r.missed;
  }
  console.log(JSON.stringify(out));
}

if (require.main === module) main();
module.exports = { edgeCount };
