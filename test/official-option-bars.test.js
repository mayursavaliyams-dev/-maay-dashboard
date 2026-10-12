'use strict';
/**
 * T132 — tools/official-option-bars.js loader: the official 1-min option store the scorecard / census read.
 *
 * @test:unit @test:regression
 *
 * Offline (temp dir), 0 broker calls; the real bt-data/official-opt-1min is never read or written.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const OB = require('../tools/official-option-bars.js');

const IST = 5.5 * 3600e3;
const DAY = '2026-10-12';
const at = (h, m) => Date.parse(DAY + 'T00:00:00Z') - IST + (h * 60 + m) * 60e3;

console.log('\nloader: exact key, index without expiry, missing reasons, bad bars dropped');
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'off-opt-'));
  eq(OB.loader(DAY, dir).ok, false, 'no file → ok false (never an empty store that looks complete)');
  ok(/no official option file/.test(OB.loader(DAY, dir).missingWhy('NIFTY', 'CE', 1, null)), 'and every contract says why');
  OB.writeDay({ day: DAY, bars: 'official', legs: {
    [OB.keyOf('NIFTY', 'CE', 22250, '2026-10-13')]: { securityId: '1', rows: [[at(9, 16) + 5, 10, 11, 9, 10.5, 650, 0], [at(9, 15), 9, 10, 8, 9.5, 650, 0], [at(9, 17), 0, 0, 0, 0, 0, 0]] },
    [OB.keyOf('ITC', 'PE', 262.5, '2026-10-27')]: { securityId: '2', rows: [[at(10, 0), 3, 3.2, 2.9, 3.1, 1600, 0]] },
  }, missing: { [OB.keyOf('ITC', 'CE', 270, '2026-10-27')]: 'not in the Dhan contract master' }, calls: 3 }, dir);
  const L = OB.loader(DAY, dir);
  ok(L.ok && L.bars === 'official' && L.contracts === 2, 'two contracts loaded, labelled official');
  const b = L.get('NIFTY', 'CE', 22250, null);
  eq(b.map((x) => [x.t, x.h, x.v]), [[at(9, 15), 10, 650], [at(9, 16), 11, 650]], 'index lookup without expiry; bars sorted, minute-floored, zero bar dropped');
  ok(L.get('NIFTY', 'CE', 22250, '2026-10-13') === b && L.get('NIFTY', 'CE', 22250, '2026-10-20') === b, 'an index contract is found with or without the expiry (one fetched expiry per index per day)');
  ok(L.get('ITC', 'PE', 262.5, '2026-10-27').length === 1 && L.get('ITC', 'PE', 262.5, '2026-11-24') === null, 'a stock contract needs its own expiry (no other month substituted)');
  eq(L.missingWhy('ITC', 'CE', 270, '2026-10-27'), 'not in the Dhan contract master', 'a recorded miss keeps its reason');
  ok(/not fetched/.test(L.missingWhy('ITC', 'CE', 280, '2026-10-27')), 'a contract never asked → "not fetched" (budget / priority), not "no trades"');
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('\nsource: governed Dhan only');
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'tools', 'official-option-bars.js'), 'utf8');
  ok(/noUpstoxFallback = true/.test(src) && /Math\.max\(1500/.test(src), 'no vendor fallback; chart gap forced ≥ 1500 ms');
  ok(/auth\.ensureValid = async/.test(src) && !/auth\.mint\(/.test(src), 'token held once, never minted here');
  ok(!/placeOrder|\/orders/.test(src), 'no order code');
}

console.log(`\nofficial-option-bars: ${n} checks passed`);
