'use strict';
// @test:unit @test:regression
/* test/ema-scanner-equity-end.test.js — owner 29-11-2026: stock candles run to 15:30 from 2026-12-07
   (SEBI CAS review, circular 15-10-2026); entry/square-off cutoffs unchanged. Offline, no network. */
const assert = require('assert');
const C = require('../ema-scanner/config.js');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const raw = JSON.parse(JSON.stringify(require('../config/ema-scanner.json')));
const cfg = C.validate(raw);
ok(cfg._derived.equityEndMin === 915, 'the base equity end stays 15:15 (every day before 2026-12-07)');
ok(C.equityEndMinFor(cfg, '2026-12-04') === 915, 'Friday 04-12-2026: 15:15');
ok(C.equityEndMinFor(cfg, '2026-12-07') === 930, 'Monday 07-12-2026: 15:30');
ok(C.equityEndMinFor(cfg, '2027-02-01') === 930, 'and every later day: 15:30');
ok(C.equityEndMinFor(cfg, null) === 915 && C.equityEndMinFor(cfg, 'garbage') === 915, 'no / invalid day keeps the base value');
ok(cfg._derived.lastSignalMin === 14 * 60 + 45 && cfg._derived.squareOffMin === 15 * 60 + 15, 'cutoffs unchanged: last signal 14:45, square-off 15:15');

const noRows = JSON.parse(JSON.stringify(raw)); delete noRows.session.equityIntradayEndFrom;
const c2 = C.validate(noRows);
ok(C.equityEndMinFor(c2, '2026-12-07') === 915, 'without the dated rows the old single value is used');

for (const bad of [[{ from: '07-12-2026', hhmm: '15:30' }], [{ from: '2026-12-07', hhmm: '16:00' }], [{ from: '2026-12-07', hhmm: '09:00' }], 'x']) {
  const r = JSON.parse(JSON.stringify(raw)); r.session.equityIntradayEndFrom = bad;
  assert.throws(() => C.validate(r), /equityIntradayEndFrom/); n++;
}
console.log('  ✓ a malformed date, a time outside the session or a non-list is refused (4 cases)');

const two = JSON.parse(JSON.stringify(raw)); two.session.equityIntradayEndFrom = [{ from: '2027-03-01', hhmm: '15:20' }, { from: '2026-12-07', hhmm: '15:30' }];
const c3 = C.validate(two);
ok(C.equityEndMinFor(c3, '2027-01-10') === 930 && C.equityEndMinFor(c3, '2027-03-02') === 920, 'rows given out of order are sorted; the latest from <= day wins');

console.log(`\n${n} assertions passed`);
