'use strict';
/**
 * moments-ledger — a moment is written once per verdict transition, with the
 * price it was seen at, and survives a restart.
 * Run: node test/moments-ledger.test.js
 *
 * @test:unit @test:regression
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { MomentsLedger } = require(path.join(__dirname, '..', 'moments-ledger.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('moments-ledger\n');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moments-'));
let clock = Date.parse('2026-09-16T04:30:00Z');   // 10:00 IST
const L = new MomentsLedger({ dir, now: () => clock });
const row = (symbol, verdict, extra = {}) => ({ symbol, verdict, why: 'w', explained: false, catalystTier: null,
  lines: [{ kind: 'price', status: 'HIT', measured: '3.2%' }, { kind: 'catalyst', status: 'FOUND', what: 'ORDER', measured: 'x', rule: 'tier A1', src: 'nse', at: '2026-09-16T04:00:00Z' }],
  thresholds: { pricePct: 3 }, ...extra });
const quotes = new Map([['ABB', { price: 5000.5, changePct: 3.2, volumeRatio: 1.9, at: '2026-09-16T04:29:00Z' }]]);

let r = L.record([row('ABB', 'WATCH'), row('TCS', 'NONE')], quotes);
ok(r.written === 1, 'first WATCH is written; a symbol first seen as NONE is not an episode');
r = L.record([row('ABB', 'WATCH')], quotes);
ok(r.written === 0 && r.unchanged === 1, 'WATCH → WATCH on the next sweep writes nothing');
clock += 15 * 60e3;
r = L.record([row('ABB', 'MOMENT', { explained: true, catalystTier: 'A1' })], quotes);
ok(r.written === 1, 'WATCH → MOMENT is a transition and is written');
r = L.record([row('ABB', 'NONE')], quotes);
ok(r.written === 1, 'MOMENT → NONE closes the episode and is written');
r = L.record([row('ABB', 'NONE')], quotes);
ok(r.written === 0, 'NONE → NONE is not');

const read = L.read();
ok(read.rows.length === 3 && read.rows[0].price === 5000.5 && read.rows[0].changePct === 3.2, 'three rows on disk, each with the price at detection');
ok(read.rows[1].prevVerdict === 'WATCH' && read.rows[1].verdict === 'MOMENT' && read.rows[1].explained === true && read.rows[1].catalystTier === 'A1', 'the transition carries prev → next, explained and the catalyst tier');
ok(read.rows[1].catalysts.length === 1 && read.rows[1].catalysts[0].src === 'nse', 'the FOUND catalyst lines are kept on the row');
ok(read.rows.every((x) => x.resolution === null), 'resolution is null until bt-moments-resolve.js fills it');

/* restart */
const L2 = new MomentsLedger({ dir, now: () => clock });
r = L2.record([row('ABB', 'NONE')], quotes);
ok(r.written === 0 && r.unchanged === 1, 'after a restart the last verdict is rebuilt from disk, so NONE → NONE is still not written');
r = L2.record([row('ABB', 'WATCH')], new Map());
ok(r.written === 1 && L2.read().rows[3].price === null, 'a transition with no quote is written with price null — never 0');

/* a new day starts a new file and a new state */
clock += 24 * 3600e3;
r = L2.record([row('ABB', 'WATCH')], quotes);
ok(r.written === 1 && L2.days().length === 2, 'the next IST day is a new file, and the first WATCH of the day is written again');
const st = L2.status();
/* L2 is the restarted instance: it wrote the post-restart WATCH and the next day's
   WATCH — two rows. The first version of this line expected 3, which is L's
   count; `written` is per process, which is the point of the field. */
ok(st.rowsToday === 1 && st.days === 2 && st.written === 2, 'status() reports today\'s rows, the day count and THIS process\'s writes (2 by L2; L wrote 3 before the restart)');

/* a write failure is reported and the transition is retried, not lost */
const L3 = new MomentsLedger({ dir: path.join(dir, 'nope.jsonl'), now: () => clock });   // a FILE where a dir is expected
fs.writeFileSync(path.join(dir, 'nope.jsonl'), 'x');
r = L3.record([row('ABB', 'WATCH')], quotes);
ok(r.written === 0 && L3.stats.writeErrors === 1 && L3.stats.lastWriteError, 'a write failure is counted with its error');
ok(L3._last.get('ABB') === null || L3._last.get('ABB') === undefined, 'and the verdict is NOT remembered as written, so the next sweep retries it');

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} assertions passed`);
