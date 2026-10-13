'use strict';
/**
 * backtest-s3/rebase-check.js — T195 follow-up: does rebaseDaily (data.js) put the raw bhav daily levels on the Dhan
 * 1-min price basis for EVERY fetched stock? Check per stock-day: the 1-min session open lies within
 * [prev-day low × 0.9, prev-day high × 1.1] (prev day = the previous bhav row). Raw bhav levels vs rebased levels.
 * 0 Dhan calls; reads data-s3/min1 + bt-data/bhav-equity (cache data-s3/cache). A folder the running chain is still
 * writing can fail to read → listed in skipped[], never counted.
 *   node backtest-s3/rebase-check.js [--out data-s3/rebase-check.json] [--only SYM,SYM]
 */
const fs = require('fs');
const path = require('path');
const D = require('./data.js');

/** share of sessions whose open is inside [prevL×0.9, prevH×1.1]; daily sorted by date (pure, tested) */
function openInside(daily, days) {
  let n = 0, ok = 0;
  for (let i = 1; i < daily.length; i++) {
    const b = days.get(daily[i].date); if (!b || !b.length) continue;
    const p = daily[i - 1]; n++;
    if (b[0].o >= p.l * 0.9 && b[0].o <= p.h * 1.1) ok++;
  }
  return { n, ok };
}

function main() {
  const args = process.argv.slice(2);
  const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
  const only = opt('--only', null);
  const out = opt('--out', path.join(D.DS3, 'rebase-check.json'));
  const syms = (only ? only.split(',') : fs.readdirSync(path.join(D.DS3, 'min1'))).filter((s) => !D.INDICES.includes(s)).sort();
  const daily = D.dailyStocks(syms);
  const rows = [], skipped = [];
  for (const sym of syms) {
    let days;
    try { days = D.minutes(sym).days; } catch (e) { skipped.push({ sym, why: String(e.message || e).slice(0, 80) }); continue; }
    const dl = (daily.get(sym) || []).slice().sort((a, b) => (a.date < b.date ? -1 : 1));
    if (!days.size || !dl.length) { skipped.push({ sym, why: !days.size ? 'no 1-min sessions' : 'no bhav rows' }); continue; }
    const raw = openInside(dl, days);
    const rb = D.rebaseDaily(dl, days);
    const fix = openInside(rb.daily, days);
    rows.push({ sym, n: raw.n, rawPct: raw.n ? +(100 * raw.ok / raw.n).toFixed(2) : null, rebasedPct: fix.n ? +(100 * fix.ok / fix.n).toFixed(2) : null, rebasedRows: rb.rebased });
  }
  const tot = rows.reduce((a, r) => ({ n: a.n + r.n, raw: a.raw + r.rawPct * r.n / 100, fix: a.fix + r.rebasedPct * r.n / 100 }), { n: 0, raw: 0, fix: 0 });
  const res = {
    at: new Date().toISOString(), rule: 'open within [prevL*0.9, prevH*1.1]', stocks: rows.length,
    stockDays: tot.n, rawPct: +(100 * tot.raw / tot.n).toFixed(2), rebasedPct: +(100 * tot.fix / tot.n).toFixed(2),
    worse: rows.filter((r) => r.rebasedPct < r.rawPct).map((r) => r.sym),
    below995: rows.filter((r) => r.rebasedPct < 99.5).map((r) => ({ sym: r.sym, n: r.n, rebasedPct: r.rebasedPct })),
    skipped, rows,
  };
  fs.writeFileSync(out, JSON.stringify(res, null, 1));
  const { rows: _r, ...head } = res;
  console.log(JSON.stringify(head, null, 1));
}

if (require.main === module) main();
module.exports = { openInside };
