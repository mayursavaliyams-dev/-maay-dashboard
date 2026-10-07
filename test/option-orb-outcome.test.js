'use strict';
/* @test:unit — 05-10-2026 (04-10 audit: 01-10 had 400 of 1,222 Option ORB signals with no outcome). Every signal ends
   with TARGET / SL / SQUARE_OFF from candles, or NO DATA with the reason — never blank after 15:15. */
const assert = require('assert'); const os = require('os'); const fs = require('fs'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('option-orb-outcome\n');
const DAY = '2026-10-06'; const at = (h, m) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);
const oo = require('../option-orb.js')(null, { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'ooo-')), universe: () => [], quoteBatch: null, hist: {}, noTimer: true });
const leg = (key, cands) => { oo.S.legs.set(key, { key, cand: new Map(cands.map((c) => [c.t, c])) }); };
const sig = (key, t) => ({ key, at: t, entry: 10, sl: 8, target: 14, risk: 2, outcome: null });
leg('HIT', [{ t: at(10, 0), o: 10, h: 14.5, l: 9.5, c: 14 }]);
leg('QUIET', []);
leg('FLAT', [{ t: at(10, 0), o: 10, h: 11, l: 9, c: 10.5 }, { t: at(15, 0), o: 10.5, h: 11, l: 10, c: 10.8 }]);
oo.S.signals.push(sig('HIT', at(10, 0)), sig('QUIET', at(14, 0)), sig('FLAT', at(10, 0)), sig('GONE', at(11, 0)));
oo.outcomes(at(12, 0));
const g = (k) => oo.S.signals.find((x) => x.key === k).outcome;
ok(g('HIT').kind === 'TARGET', 'a candle reaching the target → TARGET');
ok(g('QUIET') === null && g('GONE') === null, 'before 15:15 a signal without later candles is still open (no verdict yet)');
ok(g('FLAT').kind === 'OPEN', 'before 15:15 a running trade is OPEN');
oo.outcomes(at(15, 16));
ok(g('FLAT').kind === 'SQUARE_OFF' && g('FLAT').price === 10.8, 'after 15:15 an open trade is closed at the last candle → SQUARE_OFF');
ok(g('QUIET').kind === 'NO DATA' && /no price/.test(g('QUIET').why), 'no candle after the signal → NO DATA with the reason');
ok(g('GONE').kind === 'NO DATA' && /no longer in today/.test(g('GONE').why), 'contract not in today\'s list → NO DATA with the reason');
ok(oo.S.signals.every((x) => x.outcome && x.outcome.kind), 'after 15:15 no signal is left blank');
console.log(`\n${n} assertions passed`);
