'use strict';
/**
 * tools/phase4-spot-strike-check.js — read only, 0 Dhan calls. Measured 2026-10-11: for some stocks the 1-minute
 * SPOT series of the Phase 4 data is on a different price scale than the option strikes on the same day (TRENT
 * 2026-03-16 spot 2,288 vs ATM strike 3,450; LICI 380 vs 760; VEDL 254 vs 685) — a corporate-action-adjusted spot
 * against as-traded strikes. Every rule that compares the spot with a strike (potential X, expected move vs breakeven,
 * walls within ATR of spot, the strike band) is then wrong for that session.
 *
 * Rule (fixed before its effect on any family was looked at): a session is MISMATCHED when the median over the day of
 * |spot / Dhan ATM strike − 1| (one sample per 5-min ATM stamp) exceeds 10 %. Normal sessions sit within half a strike
 * step (≈ 1-3 %).
 *
 * T13 (2026-10-12): bt-phase4-data.js now rescales such sessions to the as-traded scale (spotScaleFix); this tool
 * also lists those fixes per stock (`scaled`). PHASE4_SPOT_SCALE=off shows the raw loader (the 2026-10-11 finding).
 *
 *   node tools/phase4-spot-strike-check.js [--from 2026-03-10] [--to 2026-10-09] [--asof ISO] [--out file.json]
 */
const fs = require('fs');
const path = require('path');
const DATA = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-data.js');
const THRESH = 0.10;
const median = (a) => { const b = a.slice().sort((x, y) => x - y); const m = b.length >> 1; return b.length ? (b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2) : null; };

function check({ from = '2026-03-10', to = '2026-10-09' } = {}) {
  const syms = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-run.js').universe();
  const out = { rule: `median |spot / ATM strike − 1| > ${THRESH * 100} % over the day's 5-min ATM stamps`, from, to, checked: 0, mismatched: [], perSym: {}, scaled: [] };
  for (const sym of syms) {
    const spot = DATA.loadSpot1m(sym), opt = DATA.loadOptions(sym);
    let n = 0; const bad = [];
    for (const [day, D] of opt.days) {
      if (day < from || day > to) continue;
      const rows = spot.get(day); if (!rows || !rows.length) continue;
      const devs = []; let j = 0;
      for (const [t, k] of [...D.atm.entries()].sort((a, b) => a[0] - b[0])) {
        while (j + 1 < rows.length && rows[j + 1].ts <= t) j++;
        if (rows[j] && Math.abs(rows[j].ts - t) <= 10 * 60e3 && k > 0) devs.push(Math.abs(rows[j].close / k - 1));
      }
      if (!devs.length) continue;
      n++; const md = median(devs);
      if (md > THRESH) bad.push({ day, medDevPct: Math.round(md * 1000) / 10 });
    }
    const fx = (spot.scaleFix || []).filter((x) => x.day >= from && x.day <= to);
    if (fx.length) out.scaled.push({ sym, sessions: fx.length, first: fx[0].day, last: fx[fx.length - 1].day, factor: median(fx.map((x) => x.factor)) });
    out.checked += n;
    if (bad.length) { out.mismatched.push({ sym, sessions: bad.length, of: n, first: bad[0].day, last: bad[bad.length - 1].day, medDevPct: median(bad.map((b) => b.medDevPct)) }); out.perSym[sym] = bad.map((b) => b.day); }
  }
  return out;
}
if (require.main === module) {
  const a = process.argv.slice(2); const arg = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const r = check({ from: arg('--from', '2026-03-10'), to: arg('--to', '2026-10-09') });
  const f = arg('--out', null); if (f) fs.writeFileSync(path.resolve(f), JSON.stringify(r, null, 1));
  console.log(JSON.stringify({ rule: r.rule, from: r.from, to: r.to, checked: r.checked, mismatched: r.mismatched, scaled: r.scaled }, null, 1));
}
module.exports = { check, THRESH };
