'use strict';
/* @test:unit @test:integration — in-memory read-only routes; no server or runtime writes. */
const assert = require('assert');
const { mount } = require('../iv-oi-ema.mount');
const { markdown, run } = require('../tools/stock-learning');
const path = require('path');
let n = 0;
const ok = (v, message) => { assert.ok(v, message); n++; console.log('  ✓ ' + message); };
const routes = new Map(), context = { ok: false, why: 'missing FINAL index close' };
const fake = { ok: true, readOnly: true, report: { autoApplied: false } };
let live = null, reads = 0;
const engine = { learning: () => ({ ok: true, families: [] }) };
const mounted = mount({ get: (p, fn) => routes.set(p, fn) }, {
  engine, noTimer: true, stockLearning: () => { reads++; return fake; }, runningLive: () => live,
});
function get(route) {
  let result, code = 200;
  routes.get(route)({ query: {}, params: {} }, { json(x) { result = x; }, status(x) { code = x; return this; } });
  return { result, code };
}
ok(get('/api/iv-oi-ema/learning').result.families.length === 0, 'legacy learning route contract preserved');
ok(get('/api/iv-oi-ema/learning/stocks').result === fake && reads === 1, 'stock route returns stock-only reader without legacy merge');
ok(get('/api/iv-oi-ema/learning/nifty').result.context === null, 'missing runtime context is null, not synthetic zero');
live = { latest: { niftyContext: context } };
ok(get('/api/iv-oi-ema/learning/nifty').result.context === context, 'NIFTY context comes from frozen live slot, never a new quote fetch');
ok(get('/api/iv-oi-ema/learning/nifty').result.weights.universeComplete === false, 'partial dated weights are exposed honestly');
mounted.stop();
let failed = false;
try { run(['--out', path.join(__dirname, '..', 'data', 'stock-learning')]); } catch (e) { failed = /runtime/.test(e.message); }
ok(failed, 'offline report tool refuses runtime output directories before reading/writing');
failed = false; try { run(['--unknown']); } catch (e) { failed = /usage/.test(e.message); }
ok(failed, 'unknown CLI options fail closed');
const md = markdown({ asOf: 'fixture', report: { official: { diagnostic: { summary: { n: 0, days: [], pf: null } }, strict3m: { summary: { n: 0 } }, trainingReady: false }, forward3m: { summary: { n: 0 }, withNiftyContext: 0 } } });
ok(md.includes('ડેટા મળ્યો નથી') && md.includes('0 |'), 'Gujarati report distinguishes unknown metrics and measured zero counts');
ok(md.includes('restart') && md.includes('52.27%'), 'report names activation boundary and partial NIFTY coverage');
console.log(`${n} stock learning route assertions passed`);
