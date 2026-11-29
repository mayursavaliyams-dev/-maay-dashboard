'use strict';
/**
 * chart-kit/daily — D / W / M bars for the Pro Chart (phase 1), from end-of-day files already on disk
 * (daily-candles.js: NSE bhavcopy 2001→ for stocks, NSE index archives for indices; the broker only where disk is empty).
 *
 * Two things the raw files do not do, done here and REPORTED on every answer:
 *   1. a renamed stock keeps its history: INFOSYSTCH (→ 2011-06-29) is joined to INFY (bt-data/nse-symbolchange.csv);
 *   2. a split / bonus gap is back-adjusted ONLY when the open/prevClose ratio is within 4 % of a plain ratio
 *      (1:1 bonus, 1:2 / 1:5 / 1:10 split, 2:3 …) and the gap is ≥ 30 %. Anything else (a demerger, a real crash)
 *      is left as it is and listed under `unadjusted`. Every adjustment is listed under `adjustments`.
 * Bar time = the day / Monday of the week / 1st of the month at 09:15 IST, in seconds (the client buckets the same way).
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const NICE = [1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 10, 2 / 3, 3 / 4, 4 / 5, 1 / 1.5, 2 / 5, 1 / 20];
const OPEN_SEC = (9 * 60 + 15) * 60;

let _renames = null;
/** why an optional source was skipped (perf-budget: no silent catch) — read via notes() */
const _notes = { renames: null, worldMax: {} };
const notes = () => _notes;
/** new symbol → [{ old, until }] (the old name traded until the change date) */
function renames() {
  if (_renames) return _renames;
  _renames = new Map();
  try {
    const lines = fs.readFileSync(path.join(ROOT, 'bt-data', 'nse-symbolchange.csv'), 'utf8').split(/\r?\n/).slice(1);
    const MON = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
    for (const l of lines) {
      const p = l.split(','); if (p.length < 4) continue;
      const old = p[p.length - 3].trim(), nu = p[p.length - 2].trim(), dt = p[p.length - 1].trim().toUpperCase();
      const m = /^(\d{1,2})-([A-Z]{3})-(\d{4})$/.exec(dt); if (!old || !nu || !m) continue;
      if (old === 'BAJAJAUTO') continue;            // the pre-2008 Bajaj Auto became the holding company: not the same business
      const until = `${m[3]}-${MON[m[2]]}-${m[1].padStart(2, '0')}`;
      if (!_renames.has(nu)) _renames.set(nu, []);
      _renames.get(nu).push({ old, until });
    }
  } catch (e) { _notes.renames = 'skipped: ' + String(e && e.code || e && e.message || e).slice(0, 120); /* names are used as printed */ }
  return _renames;
}

const secOf = (day) => Math.round(Date.parse(day + 'T00:00:00+05:30') / 1000) + OPEN_SEC;
function weekKey(day) { const d = new Date(day + 'T00:00:00Z'); const w = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - w); return d.toISOString().slice(0, 10); }
const monthKey = (day) => day.slice(0, 7) + '-01';

async function series(daily, symbol, from = '2001-01-01') {
  const r = await daily.series(symbol, { from });
  if (!r || !r.ok) return { ok: false, error: (r && r.error) || 'no daily bars', bars: [] };
  let bars = (r.bars || []).map((b) => ({ day: b[0], o: b[1], h: b[2], l: b[3], c: b[4], v: b[5] }));
  const joined = [];
  if (r.kind === 'equity') {
    for (const ren of renames().get(symbol) || []) {
      const old = await daily.series(ren.old, { from, to: ren.until }).catch(() => null);
      if (old && old.ok && old.bars && old.bars.length) {
        const first = bars.length ? bars[0].day : '9999';
        const add = old.bars.filter((b) => b[0] < first).map((b) => ({ day: b[0], o: b[1], h: b[2], l: b[3], c: b[4], v: b[5] }));
        if (add.length) { bars = add.concat(bars); joined.push({ old: ren.old, until: ren.until, bars: add.length }); }
      }
    }
  }
  /* an index before the NSE archive starts (2014-09): Yahoo daily history held in bt-data/world-max (NIFTY 2007→, SENSEX 2000→) */
  if (r.kind === 'index' && ['NIFTY', 'SENSEX'].includes(symbol)) {
    try {
      // missing file -> null (index starts at the NSE archive); corrupt without .bak -> throws into the catch below
      const w = require('../safe-write').readJsonSync(path.join(ROOT, 'bt-data', 'world-max', symbol + '.json'), { fallback: null });
      const first = bars.length ? bars[0].day : '9999';
      const add = (w && Array.isArray(w.rows) ? w.rows : []).filter((x) => Array.isArray(x)).filter((x) => x[0] < first && x[0] >= from && x[4] > 0).map((x) => ({ day: x[0], o: x[1] || x[4], h: x[2] || x[4], l: x[3] || x[4], c: x[4], v: null }));
      if (add.length) { bars = add.concat(bars); joined.push({ old: symbol + ' (Yahoo daily, before the NSE archive)', until: first, bars: add.length }); }
    } catch (e) { _notes.worldMax[symbol] = 'skipped: ' + String(e && e.message || e).slice(0, 120); /* the index starts where the NSE archive does */ }
  }
  bars.sort((a, b) => (a.day < b.day ? -1 : 1));
  const adjustments = [], unadjusted = [];
  if (r.kind === 'equity') {
    // walk backwards: a gap at i rescales everything before i
    let factor = 1;
    for (let i = bars.length - 1; i > 0; i--) {
      const b = bars[i], p = bars[i - 1];
      if (factor !== 1) { b.o *= factor; b.h *= factor; b.l *= factor; b.c *= factor; if (b.v != null) b.v /= factor; }
      const ratio = b.o > 0 && p.c > 0 ? (b.o / factor) / p.c : null;   // compare RAW values
      if (ratio != null && Math.abs(ratio - 1) >= 0.30) {
        const nice = NICE.find((n) => Math.abs(ratio / n - 1) <= 0.04);
        if (nice) { factor *= nice; adjustments.push({ day: b.day, ratio: Math.round(nice * 1000) / 1000, gapPct: Math.round((ratio - 1) * 1000) / 10 }); }
        else unadjusted.push({ day: b.day, gapPct: Math.round((ratio - 1) * 1000) / 10 });
      }
    }
    if (factor !== 1 && bars.length) { const b = bars[0]; b.o *= factor; b.h *= factor; b.l *= factor; b.c *= factor; if (b.v != null) b.v /= factor; }
  }
  return { ok: true, kind: r.kind, bars, joined, adjustments, unadjusted, sources: r.sources || null };
}

function aggregate(bars, tf) {
  if (tf === 'D') return bars.map((b) => ({ t: secOf(b.day), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v == null ? null : b.v }));
  const key = tf === 'W' ? weekKey : monthKey;
  const out = []; let cur = null, k = null;
  for (const b of bars) {
    const kk = key(b.day);
    if (kk !== k) { if (cur) out.push(cur); k = kk; cur = { t: secOf(kk), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v == null ? null : b.v }; }
    else { if (b.h > cur.h) cur.h = b.h; if (b.l < cur.l) cur.l = b.l; cur.c = b.c; if (b.v != null) cur.v = (cur.v || 0) + b.v; }
  }
  if (cur) out.push(cur);
  return out;
}

module.exports = { series, aggregate, renames, weekKey, monthKey, secOf, NICE, notes };
