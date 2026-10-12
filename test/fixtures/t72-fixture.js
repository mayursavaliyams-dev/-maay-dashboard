'use strict';
/* T72 fixtures (FIXTURE — hand-made, not market data): §8 #6 squeeze reversal at an OI wall, §8 #8 reversal
   TOP/BOTTOM (stubbed reversal-engine), §8 #19 reversal against an open paper trade. Shared by
   test/alerts-t72.test.js and test/alerts-engine.test.js ("every wired type fired"). */
const D = '2026-10-13';
const PREV = '2026-10-12';
const T = (hh, mm, ss = 0, day = D) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);

/** NIFTY 5-min candles: 30 flat bars yesterday, then today rising 09:15–10:20, e = 10:25 (session high 24998 at the
    25000 CE wall), c = 10:30 (closes 24940 < e.low 24960). opts.confirm=false → c closes 24970 (no confirmation).
    opts.forming → one more bar 10:35 that is still forming at 10:35:20 (poison). */
function niftyBars({ confirm = true, forming = null } = {}) {
  const out = [];
  for (let i = 0; i < 30; i++) { const t = T(9, 15, 0, PREV) + i * 5 * 60e3; out.push([t, 24900, 24920, 24880, 24900]); }
  for (let i = 0; i < 14; i++) { const t = T(9, 15) + i * 5 * 60e3; const c = 24850 + i * 9; out.push([t, c - 5, c + 10, c - 10, c]); }
  out.push([T(10, 25), 24970, 24998, 24960, 24965]);
  out.push(confirm ? [T(10, 30), 24965, 24975, 24930, 24940] : [T(10, 30), 24965, 24975, 24962, 24970]);
  if (forming) out.push([T(10, 35), ...forming]);
  return { ok: true, candles: out };
}
/** chain-history snapshots (the shape AlertsEngine._chainHistory stores) */
function poll(at, { ceStrike = 25000, ceOi = 1e6, peStrike = 24800, peOi = 9e5, spot = 24950 } = {}) {
  return { at, spot, ceWall: { strike: ceStrike, oi: ceOi }, peWall: { strike: peStrike, oi: peOi }, atmStrike: 24950, atmIv: 12,
    legs: { [`CE|${ceStrike}`]: { oi: ceOi, vol: 1, iv: 12, ltp: 20 }, [`PE|${peStrike}`]: { oi: peOi, vol: 1, iv: 12, ltp: 20 } } };
}
/** wall OI 1.0M at 10:14:30 → 0.95M (−5 %) at 10:29:30 → wall still 25000 at 10:35:10. opts.future → a 10:38 poll (poison). */
function niftyPolls({ future = null } = {}) {
  const h = [poll(T(10, 14, 30), { ceOi: 1e6 }), poll(T(10, 29, 30), { ceOi: 9.5e5 }), poll(T(10, 35, 10), { ceOi: 9.6e5, spot: 24940 })];
  if (future) h.push(poll(T(10, 38), future));
  return h;
}
/** a stub reversal-engine: scanSymbol returns `rows` for NIFTY and records what it was given */
function revStub(rows, seen = []) {
  return {
    seen,
    conf: () => ({ candles: { main_tf: 5 } }), escConf: () => ({}), prepareMarket: () => null,
    writingWallProvider: () => null, mismatchLogProvider: () => null,
    scanSymbol: (p) => { seen.push(p); return p.sym === 'NIFTY' ? rows.map((r) => ({ ...r })) : []; },
    getReversalStats: () => ({ backtest: { verdict: { pass: false, pf: 0.576, text: 'PF after costs 0.576 < 1.3 → no live alerts for this family (spec Phase 4)' } },
      paper: { line: 'Stock Not enough data (n=0) | Option Not enough data (n=0)' },
      lineFor: () => ({ text: 'Stock 31% (n=426, 27–36%) | Option 5% (n=413, 3–8%)', src: 'all stocks, same combination', n: 426, avgR: -0.115 }) }),
  };
}
const revRow = (o = {}) => ({ id: `NIFTY|5|TOP|${T(10, 25)}`, sym: 'NIFTY', kind: 'INDEX', tf: 5, type: 'TOP', eT: T(10, 25), decisionMs: T(10, 35), time: '10:35',
  shown: 7, sign: '−', side: 'PUT', combo: '1+3+4+9', price: 24940, extreme: 24998, signals: { confirmation: { v: true } }, ...o });
const longCe = (entryAt = `${D}T04:30:00Z`, leg = { side: 'BUY_CE', type: 'CE', strike: 25000, px: 10 }) =>
  ({ ok: true, positions: [{ engine: 'test-engine', inst: 'NIFTY', structure: 'LONG_OPTION', legs: [leg], entryAt }] });

module.exports = { D, PREV, T, niftyBars, poll, niftyPolls, revStub, revRow, longCe };
