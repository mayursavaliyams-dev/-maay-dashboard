'use strict';
// STEP 3b wiring helper (INFO_ONLY, no network of its own): builds the runner with real-shaped handlers from injected deps.
// server.js (at a permitted restart) calls  const w = wire({...}); setInterval(w.tick, 60000).
// SEED   : reload the last saved state strictly before today into the tracker.
// WRITER : fetch official closes (injected fetchCloses) and save data/ema-state/<today>.json.
// REPORT : optional injected report(); no handler -> job stays un-run (not an error).
const state = require('./state');
const { writeState } = require('./writer');
const { createRunner } = require('./runner');
const { istParts } = require('./jobs');

function wire({ tracker, symbols, fetchCloses, report, isTradingDay, dir, now = () => Date.now(), tfs = ['3m'], maxPerSec = 5, sleep } = {}) {
  if (!tracker || typeof isTradingDay !== 'function') throw new Error('tracker and isTradingDay required');
  const today = () => istParts(now()).date;
  const handlers = {
    SEED: async () => state.seedTracker(tracker, state.loadLatest(today(), dir)),
  };
  if (typeof fetchCloses === 'function') {
    handlers.WRITER = async () => {
      const syms = typeof symbols === 'function' ? symbols() : symbols;
      const r = await writeState(today(), { symbols: syms || [], tfs, fetchCloses, maxPerSec, dir, ...(sleep ? { sleep } : {}) });
      if (!r.saved) throw new Error('NO_ROWS');          // empty result -> retried by the runner, old state kept
      return { rows: r.rows, gaps: r.gaps.length };
    };
  }
  if (typeof report === 'function') handlers.REPORT = async () => report();
  const runner = createRunner({ handlers, isTradingDay, now });
  return { tick: runner.tick, status: runner.status, handlers: Object.keys(handlers) };
}
module.exports = { wire };
