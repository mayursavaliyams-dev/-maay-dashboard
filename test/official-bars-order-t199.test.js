'use strict';
/**
 * T199 — tools/official-option-bars.js fetch order + evening deadline.
 *
 * (1) The 10-13 plan (1,612 contracts: census 926 / own 295 / mirror 391) is sorted census → own → mirror, so a
 *     capped fetch spends the whole cap on census legs and measures 0 alerted contracts. The nightly 10-14 decision:
 *     own → mirror → census, cap ≤ 1,000 per session day. `--order own,mirror,census` re-sorts by priority only;
 *     inside a priority the seeded shuffle order of the plan is kept (stable), and the default order is unchanged.
 * (2) The deadline test was `now >= deadline && now < '15:30'` — right for a morning deadline (08:30: a run started
 *     at 16:00 goes on through the night), but an evening deadline (e.g. 18:36) could never be reached, so the
 *     fetch ran on past the loop's stop time. Evening deadline: reached at/after it, or after midnight.
 *
 * @test:unit @test:regression
 *
 * Pure helpers only; 0 broker calls, no file read or written.
 */
const assert = require('assert');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const OB = require('../tools/official-option-bars.js');

console.log('\norderList: priority order from --order, stable inside a priority');
{
  ok(typeof OB.orderList === 'function', 'orderList is exported');
  const list = [
    { key: 'c1', prio: 1 }, { key: 'c2', prio: 1 }, { key: 'o1', prio: 2 }, { key: 'o2', prio: 2 }, { key: 'm1', prio: 3 }, { key: 'c3', prio: 1 }, { key: 'm2', prio: 3 },
  ];
  eq(OB.orderList(list, 'own,mirror,census').map((x) => x.key), ['o1', 'o2', 'm1', 'm2', 'c1', 'c2', 'c3'], 'own → mirror → census, plan order kept inside each');
  eq(OB.orderList(list, null).map((x) => x.key), ['c1', 'c2', 'c3', 'o1', 'o2', 'm1', 'm2'], 'no --order → census → own → mirror (unchanged default)');
  eq(OB.orderList(list, 'own').map((x) => x.key), ['o1', 'o2', 'c1', 'c2', 'c3', 'm1', 'm2'], 'a partial order puts the named first, the rest after in default order');
  eq(list.map((x) => x.key), ['c1', 'c2', 'o1', 'o2', 'm1', 'c3', 'm2'], 'the input list is not changed');
  assert.throws(() => OB.orderList(list, 'own,bogus'), /unknown priority/);
  ok(true, 'an unknown name is refused (never a silent default)');
}

console.log('\ndeadlineReached: morning deadline unchanged, evening deadline works');
{
  ok(typeof OB.deadlineReached === 'function', 'deadlineReached is exported');
  eq(['16:00', '23:59', '00:30', '08:29', '08:30', '09:00', '15:29'].map((t) => OB.deadlineReached(t, '08:30')), [false, false, false, false, true, true, true], 'morning 08:30: an evening start runs through the night, stops at 08:30');
  eq(['18:10', '18:35', '18:36', '18:40', '23:00', '00:10', '08:00'].map((t) => OB.deadlineReached(t, '18:36')), [false, false, true, true, true, true, true], 'evening 18:36: stops at 18:36 (old code: never)');
}

console.log('\nmain wires both');
{
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'tools', 'official-option-bars.js'), 'utf8');
  ok(/orderList\(P\.list, arg\('order'/.test(src), 'main applies --order to the plan list before the fetch');
  ok(/deadlineReached\(/.test(src.slice(src.indexOf('async function fetchAll'))), 'fetchAll uses deadlineReached');
}

console.log(`\nofficial-bars-order-t199: ${n} checks passed`);
