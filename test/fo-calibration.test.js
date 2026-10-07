'use strict';
/**
 * fo-calibration — the forecast ledger's gates, tested on what they refuse.
 * Run: node test/fo-calibration.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 *
 * docs/137 task 6: no test existed. The two rules that matter: below
 * MIN_RESOLVED no hit rate is published at all, and UNRESOLVABLE is never
 * folded into MISS — folding it in would make the hit rate depend on feed
 * uptime rather than on the forecasts.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'fo-calibration.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('fo-calibration\n');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-'));
const file = path.join(tmp, 'ledger.json');
const T0 = Date.parse('2026-09-10T04:00:00Z');
const good = { symbol: 'abc', likelihood: 70, scenario: 'closes at least 3% lower', anchorPrice: 100, window: 'INTRADAY', direction: 'NEGATIVE' };

console.log('  §1 — a forecast that cannot be scored is not recorded');
ok(C.record({ ...good, scenario: '' }, { file }).recorded === false, 'no scenario — a likelihood about nothing can never be wrong');
ok(C.record({ ...good, anchorPrice: null }, { file }).recorded === false, 'no anchor price — nothing to measure against');
ok(C.record({ ...good, likelihood: 120 }, { file }).recorded === false, 'a likelihood outside 0-100 is refused');
ok(C.record({ ...good, window: 'UNCLEAR' }, { file }).recorded === false, 'a window with no horizon has no moment to resolve at');
ok(!fs.existsSync(file), 'and nothing was written for any of them');
{
  const r = C.record(good, { file, now: () => T0 });
  ok(r.recorded && r.row.symbol === 'ABC' && r.row.thresholdPct === 3, 'a complete forecast is recorded, symbol upper-cased, threshold parsed from the scenario');
  ok(r.row.resolution === null, 'and it starts unresolved');
  ok(r.row.anchorSource === null, 'an anchor with no stated source is NULL, not an assumed one');
}
{
  /* WHERE THE ANCHOR CAME FROM IS PART OF THE FORECAST, NOT A NOTE ON IT.
     Added after fo-watch began fetching anchors in the evening, when the cached
     quote map is empty by construction: a row anchored on a fetched quote and
     one anchored on a completed sweep are not equally trustworthy, and record()
     builds its row from an explicit field list, so an unlisted field is dropped
     in silence — which is how this was nearly lost. */
  const f2 = path.join(tmp, 'anchorsrc.json');
  const r = C.record({ ...good, anchorSource: 'fetched for this forecast' }, { file: f2, now: () => T0 });
  ok(r.row.anchorSource === 'fetched for this forecast', 'a stated anchor source is carried onto the row');
  ok(C.report({ file: f2 }).integrity.tampered === 0, 'and the row still hashes clean');
  const raw = JSON.parse(fs.readFileSync(f2, 'utf8'));
  const rows = Array.isArray(raw) ? raw : raw.rows;
  rows[0].anchorSource = 'cached sweep quote';
  fs.writeFileSync(f2, JSON.stringify(raw));
  ok(C.report({ file: f2 }).integrity.tampered === 1,
     'rewriting the anchor source after the fact counts as TAMPERED — provenance is inside the frozen hash');
}

console.log('\n  §2 — UNRESOLVABLE is never a MISS');
{
  C.record({ ...good, symbol: 'nop' }, { file, now: () => T0 });
  const r = C.resolve({ ABC: 96 }, { file, now: () => T0 + 9 * 3600e3 });
  ok(r.hit === 1 && r.miss === 0 && r.unresolvable === 1, 'ABC fell 4% past a 3% line → HIT; NOP had no price → UNRESOLVABLE, not MISS');
  const rows = C.load(file).rows;
  ok(/NOT a miss/.test(rows.find((x) => x.symbol === 'NOP').note), 'the note says why: a hit rate must not depend on feed uptime');
}
{
  C.record({ ...good, symbol: 'vag', scenario: 'probably moves', direction: null }, { file, now: () => T0 });
  const r = C.resolve({ VAG: 50 }, { file, now: () => T0 + 9 * 3600e3 });
  ok(r.unresolvable === 1 && r.resolved === 0, 'a scenario with no threshold or direction is recorded but cannot be scored');
}

console.log('\n  §3 — no rate below MIN_RESOLVED');
{
  const rep = C.report({ file });
  ok(C.MIN_RESOLVED === 30, `MIN_RESOLVED is ${C.MIN_RESOLVED}`);
  ok(rep.status === 'UNCALIBRATED' && rep.hitRate === null, 'one scored forecast publishes NO hit rate');
  ok(rep.scored === 1 && rep.UNRESOLVABLE === 2, 'scored counts HIT+MISS only; UNRESOLVABLE is reported beside it, never inside it');
}
{
  const f2 = path.join(tmp, 'many.json');
  for (let i = 0; i < 30; i++) C.record({ ...good, symbol: 'S' + i, likelihood: i < 20 ? 75 : 25 }, { file: f2, now: () => T0 });
  const prices = {}; for (let i = 0; i < 30; i++) prices['S' + i] = i % 4 === 0 ? 90 : 100;
  C.resolve(prices, { file: f2, now: () => T0 + 9 * 3600e3 });
  const rep = C.report({ file: f2 });
  ok(rep.status === 'CALIBRATED' && typeof rep.hitRate === 'number', 'at 30 scored rows a rate is published');
  ok(rep.bands['70-79'] && rep.bands['20-29'], 'with observed rates per stated band — that is the calibration question');
}

console.log('\n  §4 — an unreadable ledger is not an empty one');
{
  const bad = path.join(tmp, 'bad.json'); fs.writeFileSync(bad, '{nope');
  ok(C.report({ file: bad }).status === 'UNREADABLE', 'report says UNREADABLE');
  ok(C.record(good, { file: bad, now: () => T0 }).recorded === false, 'and record REFUSES to write over it — overwriting would destroy resolved forecasts');
  ok(fs.readFileSync(bad, 'utf8') === '{nope', 'the file is untouched');
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} assertions passed`);
