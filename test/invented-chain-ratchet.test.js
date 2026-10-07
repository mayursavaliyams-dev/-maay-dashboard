'use strict';
/**
 * invented-chain ratchet — no candle day after the fix may carry a feed-shaped
 * spike event.
 * Run: node test/invented-chain-ratchet.test.js
 *
 * @test:regression @test:characterization @test:integration
 *
 * docs/143: 15 events across 41 days, all SENSEX, each knocking ~12 calls AND ~12
 * puts the same way in one minute, mostly to exactly 5.00, came from
 * option-analyzer's simulated chain written into the tracker. The source was cut
 * on 2026-09-14. This test reads the real archive: any FEED-class event on a day
 * AFTER the baseline means the source is back, or a new one exists.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { feedSpikes } = require(path.join(ROOT, 'spike-filter.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('invented-chain ratchet\n');

/* The last day the simulated chain could have written into the tracker. The
   process that carried the fix started 2026-09-14 17:19 IST, after the close. */
const BASELINE = '2026-09-14';
const dir = path.join(ROOT, 'data', 'opt-candles');
let files = [];
try { files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort(); } catch (_) {}
if (!files.length) {
  ok(true, 'no candle archive on this machine — SKIPPED, and said so');
} else {
  let newest = null, eventsAfter = 0, daysAfter = 0, eventsUpTo = 0;
  for (const f of files) {
    const day = f.slice(0, 10);
    let series; try { series = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).series || {}; } catch (_) { continue; }
    const feed = feedSpikes(series);
    const minutes = new Set([...feed].map((m) => m.split('|').slice(0, 1).concat(m.split('|').slice(3)).join('|')));
    if (day > BASELINE) { daysAfter++; eventsAfter += minutes.size; if (minutes.size && (!newest || day > newest)) newest = day; }
    else eventsUpTo += minutes.size;
  }
  ok(eventsUpTo > 0, `${eventsUpTo} feed events on or before ${BASELINE} — the defect the ratchet was written for is real, not hypothetical`);
  ok(eventsAfter === 0,
    `${eventsAfter} feed-shaped events across ${daysAfter} day(s) after ${BASELINE}${newest ? ' (newest ' + newest + ')' : ''} — `
    + 'a non-zero count means simulated prices are reaching the tracker again');
}
console.log(`\n${pass} assertions passed`);
