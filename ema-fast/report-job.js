'use strict';
// STEP 3b 17:00 report job (INFO_ONLY). Summarises tracker signals -> reports/ema-fast/<day>.json. Never throws on empty.
const fs = require('fs'); const path = require('path');
const { summarize } = require('./report');
function makeReport({ tracker, day, dir = path.join(__dirname, '..', 'reports', 'ema-fast'), oldDelayMs = null }) {
  return async () => {
    const d = typeof day === 'function' ? day() : day;
    const sm = summarize((tracker && tracker.signals) || [], { oldDelayMs });
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, d + '.json');
    require('../safe-write').writeJsonSync(file, { day: d, infoOnly: true, ...sm }, { pretty: 1 });
    return { file, total: sm.total };
  };
}
module.exports = { makeReport };
