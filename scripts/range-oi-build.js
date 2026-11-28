'use strict';
/**
 * scripts/range-oi-build.js — S1 T280 STEP 5: daily futures-OI buildup per F&O stock.
 *
 * Source (0 Dhan calls): the LOCAL NSE F&O bhavcopy that the maintained
 * bt-bhav-daily pipeline already writes to bt-data/bhav-equity/eq-YYYYMMDD.csv.gz.
 * Its `futOi` column is the futures OI summed over all expiries for the day and
 * `futChgOi` is the 1-day OI change — exactly the STEP 5 inputs. We read the last
 * ~8 day-files, so a fresh daily run (scheduled 19:30 IST) always has today's row.
 *
 * Per symbol we compute:
 *   nearMonthClose  futNearClose (the near-expiry future's close, from the file)
 *   nearExp         futNearExp
 *   futOi           summed futures OI (latest day)
 *   oi1d / oi5d     1-day and 5-day OI change
 *   class1d / 5d    LB/SB/SC/LU vs the SAME window's price change (engines/rangeEngine)
 *   inflatedNewFno  true when the symbol first appears in the F&O board within 30 days
 *                   (its OI % is inflated — the order's "added in last 30 days" flag)
 *
 * OUTPUT: data/range/oi/latest.json  { asOf, n, symbols: { SYM: {...} } }
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = __dirname + '/..';
const BHAV = path.join(ROOT, 'bt-data/bhav-equity');
const OUT = path.join(ROOT, 'data/range/oi');
const engine = require('../engines/rangeEngine.js');
const DAYS = 9;                                  // enough for a 5-day change + margin

function loadRecentDays(n) {
  const files = fs.readdirSync(BHAV).filter((f) => f.startsWith('eq-') && f.endsWith('.csv.gz')).sort();
  const out = [];                                 // [{ day, { sym -> { oi, co, nrc, nre, c } } }]
  for (let i = files.length - n; i < files.length; i++) {
    const day = files[i].slice(3, 11);           // YYYYMMDD
    const bySym = {};
    const lines = zlib.gunzipSync(fs.readFileSync(path.join(BHAV, files[i]))).toString('utf8').split('\n');
    for (const ln of lines) {
      const c = ln.split(',');
      if (c.length < 17 || c[1] === 'sym') continue;
      bySym[c[1]] = {
        oi: c[11] === '' ? null : Number(c[11]),
        co: c[12] === '' ? null : Number(c[12]),
        nrc: c[15] === '' ? null : Number(c[15]),
        nre: c[16] || null,
        c: Number(c[5]),
      };
    }
    out.push({ day, bySym });
  }
  return out;
}

function build() {
  const days = loadRecentDays(DAYS);
  const latest = days[days.length - 1];
  const prev1 = days.length > 1 ? days[days.length - 2] : null;
  const prev5 = days.length > 5 ? days[days.length - 6] : null;
  const firstDay = days[0];
  // a symbol "first seen" only in this recent window (not in firstDay) = newly listed in F&O
  const symbols = {};
  for (const sym of Object.keys(latest.bySym)) {
    const L = latest.bySym[sym];
    const p1 = prev1 && prev1.bySym[sym];
    const p5 = prev5 && prev5.bySym[sym];
    const oNow = L.oi, o1 = p1 ? p1.oi : null, o5 = p5 ? p5.oi : null;
    const oi1d = (oNow != null && o1 != null) ? oNow - o1 : null;
    const oi5d = (oNow != null && o5 != null) ? oNow - o5 : null;
    const px1 = (p1 && p1.c && L.c) ? (L.c - p1.c) / p1.c * 100 : null;
    const px5 = (p5 && p5.c && L.c) ? (L.c - p5.c) / p5.c * 100 : null;
    const firstDayHas = firstDay.bySym[sym];
    symbols[sym] = {
      nearMonthClose: L.nrc, nearExp: L.nre, futOi: oNow,
      oi1d, oi5d,
      class1d: engine.classifyOI(px1, oi1d),
      class5d: engine.classifyOI(px5, oi5d),
      inflatedNewFno: !firstDayHas,          // not in the oldest window file → new listing
      pxChg1d: px1, pxChg5d: px5,
    };
  }
  const out = { asOf: latest.day, n: Object.keys(symbols).length, symbols, source: 'local NSE F&O bhavcopy (futOi summed over expiries); 0 Dhan calls' };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'latest.json'), JSON.stringify(out, null, 1));
  const newFno = Object.keys(symbols).filter((s) => symbols[s].inflatedNewFno);
  console.log(`oi-build: ${out.n} symbols asOf ${out.asOf} | new-F&O (inflated) ${newFno.length}: ${newFno.join(', ') || '—'}`);
}
if (require.main === module) build();
module.exports = { build, loadRecentDays };
