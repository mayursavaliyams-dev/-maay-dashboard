'use strict';
/** @test:unit E12 addendum expiry flag + E13 store/gate helpers (pure; temp files only, no network). */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const X = require('../../backtest-s3/e12x-run');
const G = require('../../backtest-s3/e13-gate');
const S = require('../../backtest-s3/e13-store');
let n = 0; const ok = (v, m) => { assert.ok(v, m); n++; };
const exps = ['2026-10-27', '2026-11-24', '2026-12-29'], noHol = () => false;
ok(X.isExpiryWeek('2026-11-24', exps, noHol) === true, 'expiry day itself = 0 days left -> expiry week');
ok(X.isExpiryWeek('2026-11-19', exps, noHol) === true, 'Thu before a Tue expiry = 3 trading days left -> expiry week');
ok(X.isExpiryWeek('2026-11-18', exps, noHol) === false, 'Wed = 4 days left -> normal');
ok(X.isExpiryWeek('2026-11-18', exps, (d) => d === '2026-11-23') === true, 'a holiday inside the span shortens the count');
ok(X.FROZEN.expiryDays === 3 && X.FROZEN.oos.to < '2026-05-25', 'frozen: <= 3 days, OOS ends before the E14 window');
// E13 gate stats
const rows = [{ day: '2026-01-05', trendR: 2, closeATR: 1 }, { day: '2026-01-06', trendR: -1, closeATR: -1 }, { day: '2026-02-02', trendR: -0.5, closeATR: -1 }];
const st = G.stats(rows);
ok(st.n === 3 && Math.abs(st.pf - 2 / 1.5) < 1e-9 && st.monthsPos === 0.5, 'PF 1.33, 1 of 2 months positive');
ok(G.GATE.pf === 1.3 && G.GATE.n === 100 && G.GATE.monthsPos === 0.7, 'gate frozen = E14');
// E13 store grouping: two IST days, duplicate t removed
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e13s-'));
const t0 = Date.parse('2026-11-20T03:45:00Z') / 1000, t1 = Date.parse('2026-11-23T03:45:00Z') / 1000;
fs.writeFileSync(path.join(dir, 'a.json.gz'), zlib.gzipSync(JSON.stringify({ bars: 3, t: [t0, t0 + 60, t1], o: [1, 2, 3], h: [1, 2, 3], l: [1, 2, 3], c: [1, 2, 3], v: [5, 5, 5] })));
fs.writeFileSync(path.join(dir, 'b.json.gz'), zlib.gzipSync(JSON.stringify({ bars: 1, t: [t0], o: [9], h: [9], l: [9], c: [9], v: [9] })));
const by = S.barsByDay(dir);
ok(Object.keys(by).sort().join() === '2026-11-20,2026-11-23' && by['2026-11-20'].length === 2 && by['2026-11-20'][0].t === t0 * 1000, 'grouped by IST day, ms times, de-duplicated');
const at = (hhmm) => Date.parse(`2025-12-05T${hhmm}:00+05:30`);
ok(S.lateStart([{ t: at('09:44') }]) === true && S.lateStart([]) === true, 'first bar after 09:30 (or no bars) = partial day, left out');
ok(S.lateStart([{ t: at('09:15') }]) === false && S.lateStart([{ t: at('09:30') }]) === false, 'normal start kept');
console.log(`e12x-e13: ${n} checks pass`);
