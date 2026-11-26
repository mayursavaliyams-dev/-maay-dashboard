'use strict';
/**
 * scripts/range-snapshot.js — S1 T280 STEP 4+6: assemble the daily RANGE snapshot.
 *
 * Joins the three data sources and runs engines/rangeEngine.computeRange per stock:
 *   history   data/range/history/<SYM>.json   (5-yr split-adjusted daily, local bhavcopy)
 *   results   data/range/results/<SYM>.json   (screener.in quarters; consolidated/standalone)
 *   oi        data/range/oi/latest.json       (daily futures OI buildup, local F&O bhavcopy)
 *   live      data/range/live.json            (batched Dhan LTP every 60 s, 09:15–15:30 IST)
 *
 * A missing source for a stock is null WITH a reason — never 0. After the live loop
 * ends, "price" falls back to the last close and priceAt carries the close date.
 *
 * OUTPUT:
 *   data/range/snapshots/YYYY-MM-DD.json   (S3 reads these)
 *   data/range/latest.json                 (the API serves this)
 * 0 Dhan calls. 0 network. Pure assembly.
 */
const fs = require('fs');
const path = require('path');
const ROOT = __dirname + '/..';
const E = require('../engines/rangeEngine.js');
const R = (p) => path.join(ROOT, p);

function todayIst() {
  const d = new Date(Date.now() + 330 * 60000);
  return d.toISOString().slice(0, 10);
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return null; }
}

function build() {
  const day = todayIst();
  const uni = readJson(R('data/range/universe.json'));
  const live = readJson(R('data/range/live.json'));
  const oi = readJson(R('data/range/oi/latest.json'));
  const staleLive = live ? (Date.now() - new Date(live.at).getTime() > 3 * 60000) : true;

  const rows = [];
  let nHistory = 0, nResults = 0, nOi = 0, nLive = 0;
  for (const sym of uni ? uni.symbols.map((s) => s.symbol) : []) {
    const hist = readJson(R('data/range/history/' + sym + '.json'));
    const res = readJson(R('data/range/results/' + sym + '.json'));
    if (hist) nHistory++;
    if (res && res.quarters && res.quarters.length) nResults++;
    const oiRow = oi && oi.symbols ? oi.symbols[sym] : null;
    if (oiRow) nOi++;
    let liveRow = null;
    if (live && live.prices && live.prices[sym] && live.prices[sym] != null) {
      nLive++;
      liveRow = { price: live.prices[sym], priceAt: live.at, stale: staleLive };
    }
    if (!hist) { rows.push({ symbol: sym, missing: { history: 'no local bhav copy yet' } }); continue; }
    const out = E.computeRange({
      symbol: sym,
      history: hist.closes,
      results: res && res.quarters && res.quarters.length ? { standalone: res.standalone, quarters: res.quarters } : null,
      oi: oiRow,
      live: liveRow,
      corporate: { demerger: !!hist.demerger, demergerDate: hist.demergerFrom },
      todayIso: day,
    });
    if (!res || !(res.quarters && res.quarters.length)) out.missing = { results: 'not fetched / no quarters row' };
    rows.push(out);
  }

  const snap = {
    day, generatedAt: new Date().toISOString(),
    source: {
      universe: uni ? { count: uni.count, fetchedAt: uni.fetchedAt } : null,
      live: live ? { at: live.at, stale: staleLive, n: Object.keys(live.prices || {}).length } : null,
      oi: oi ? { asOf: oi.asOf } : null,
    },
    coverage: { symbols: rows.length, history: nHistory, results: nResults, oi: nOi, live: nLive },
    rows,
  };
  fs.mkdirSync(R('data/range/snapshots'), { recursive: true });
  fs.writeFileSync(R('data/range/snapshots/' + day + '.json'), JSON.stringify(snap));
  fs.writeFileSync(R('data/range/latest.json'), JSON.stringify(snap));
  console.log(`range-snapshot ${day}: ${rows.length} symbols (history ${nHistory}, results ${nResults}, oi ${nOi}, live ${nLive}${staleLive ? ' [stale]' : ''})`);
  return snap;
}
if (require.main === module) build();
module.exports = { build, todayIst };
