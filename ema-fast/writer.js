'use strict';
// STEP 3b 15:35 writer (INFO_ONLY, pure + injected fetch): builds last-closed EMA9/21 rows per stock x timeframe
// from OFFICIAL REST candles and saves data/ema-state/<date>.json. No network inside; caller injects fetchCloses.
const { rowFromCloses, save } = require('./state');

// fetchCloses(sym, tf) -> Promise<number[]|null>. Failure/short history -> listed in gaps with a reason, never guessed.
async function buildRows({ symbols, tfs = ['3m'], fetchCloses, maxPerSec = 5, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  if (typeof fetchCloses !== 'function') throw new Error('fetchCloses required');
  const rows = [], gaps = [];
  let n = 0;
  for (const sym of symbols || []) {
    for (const tf of tfs) {
      if (n++ > 0 && maxPerSec > 0) await sleep(Math.ceil(1000 / maxPerSec));
      let closes = null;
      try { closes = await fetchCloses(sym, tf); } catch (e) { gaps.push({ sym, tf, reason: 'FETCH_ERROR' }); continue; }
      if (!Array.isArray(closes)) { gaps.push({ sym, tf, reason: 'NO_DATA' }); continue; }
      const row = rowFromCloses(sym, tf, closes);
      if (!row) gaps.push({ sym, tf, reason: 'TOO_SHORT', bars: closes.length });
      else rows.push(row);
    }
  }
  return { rows, gaps };
}

async function writeState(date, opts) {
  const { rows, gaps } = await buildRows(opts);
  const saved = rows.length ? save(date, rows, opts.dir) : null;   // empty -> no file, an old state is never overwritten by nothing
  return { date, saved, rows: rows.length, gaps };
}
module.exports = { buildRows, writeState };
