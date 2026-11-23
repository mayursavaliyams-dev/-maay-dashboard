'use strict';
// One-Side Kit — entry point. Pure functions + one incremental class; no I/O, no broker calls.
module.exports = {
  ...require('./lib/bars'),
  ...require('./lib/features'),
  ...require('./lib/score'),
  ...require('./lib/options'),
  ...require('./lib/combos'),
  ...require('./lib/ema'),
  instruments: require('./lib/instruments'),
  verifier: require('./lib/verifier'),
  stats: require('./lib/stats'),
  VERSION: '1.0.1-2026-11-19',
};
