'use strict';
// @test:unit @test:integration @test:regression @test:failure
// Actual source and startup expressions in isolated VMs. No server boot or real orders.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const source = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const server = source('server.js');
let count = 0, clock = Date.parse('2026-11-06T04:30:00Z');
const eq = (a, b, label) => { count++; assert.strictEqual(a, b, label); };
const ok = (a, label) => { count++; assert.ok(a, label); };
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [clock])); }
  static now() { return clock; }
}
function registry(env = {}) {
  const module = { exports: {} };
  vm.runInNewContext('(function(module,exports){' + source('instrument-registry.js') + '\n})', {
    process: { env }, console: { warn() {} }, Date: Clock,
  })(module, module.exports);
  return module.exports;
}
function fragment(start, end) {
  const a = server.indexOf(start); assert.ok(a >= 0, 'startup fragment exists');
  const b = server.indexOf(end, a); assert.ok(b > a, 'startup fragment closes');
  return server.slice(a, b + end.length);
}
function startup(reg) {
  class Capture { constructor(opts) { this.opts = opts; } }
  const context = { instrumentRegistry: reg, ExecutionEngine: Capture, AfternoonEngine: Capture, live: {}, guardedBroker: {}, _riskStateNow: () => ({}), process: { env: {} } };
  return vm.runInNewContext(fragment('const INSTRUMENT_META = {', '\n};') + '\n' +
    fragment('const niftyEngine = new ExecutionEngine({', '\n});') + '\n' +
    fragment('const niftyAfternoonEngine = new AfternoonEngine({', '\n});') +
    '\n({metadata:INSTRUMENT_META.NIFTY.lotSize,morning:niftyEngine.opts,afternoon:niftyAfternoonEngine.opts})', context);
}
function loadEngine(file, env = {}) {
  const logs = [], activity = { entryOrders: 0, chargeQuantities: [] };
  const deps = {
    './charges': { roundTripCharges(entry, exit, qty) { activity.chargeQuantities.push(qty); return { total: 10 }; } },
    './place-guarded': { placeGuarded() { activity.entryOrders++; throw Error('Unexpected fake entry-order call'); } },
    './live-permission': { maySendLive() { return { allowed: false, reason: 'test fixture' }; } },
    './stop-loss': require('../stop-loss'),
    './limits': { assertLimits: spec => Object.fromEntries(Object.entries(spec).map(([k, v]) => [k, v.default])) },
    './instrument-registry': registry(env),
  };
  const module = { exports: {} };
  const requireFixture = name => { if (!Object.prototype.hasOwnProperty.call(deps, name)) throw Error('Unexpected module dependency: ' + name); return deps[name]; };
  const consoleFixture = Object.fromEntries(['log', 'warn', 'error'].map(k => [k, (...args) => logs.push(args.join(' '))]));
  vm.runInNewContext('(function(require,module,exports){' + source(file) + '\n})', { process: { env }, console: consoleFixture, Date: Clock })(requireFixture, module, module.exports);
  return { Engine: module.exports, logs, activity };
}
function harness(loaded, lot, omitted = false) {
  let open = null, trades = 0, optionReads = 0, stateWrites = 0;
  const closed = [], exits = [];
  const opts = {
    live: {}, instrumentName: 'NIFTY', strikeInterval: 50, atmRound: 50, exchangeSegment: 'NSE_FNO',
    broker: { approveReducing: () => ({ approval: 'fixture' }), placeOrder: async order => { exits.push(order); return {}; } },
    getSignal: () => 'CALL', getPrice: () => 24000, getOrbLevels: () => ({ high: 24000, low: 23900 }), getVwap: () => 23950,
    getOpenPosition: () => open, setOpenPosition: value => { stateWrites++; open = value; }, pushClosedPosition: value => closed.push(value),
    incrementTrades: () => trades++, getTradesToday: () => trades, getMaxTrades: () => 5, getMorningPnl: () => 0,
  };
  if (!omitted) opts.lotSize = lot;
  const e = new loaded.Engine(opts);
  e.capital = 100000; e.riskPct = 0.05; e.maxPremium = null; e.minPremium = null; e.minEdgeMultiple = 0;
  e.recordTradeResult = () => {}; // no ledger persistence from fixture exits
  e._getOption = async () => { optionReads++; return { strike: 24100, type: 'CE', securityId: 'FIXTURE_ONLY', ltp: 50 }; };
  e.computeScore = () => ({ score: 80, direction: 'CALL' });
  return { e, closed, exits, optionReads: () => optionReads, stateWrites: () => stateWrites, open: () => open, setOpen: value => { open = value; }, trades: () => trades };
}
async function main() {
  for (const [env, expected] of [[{}, 65], [{ NIFTY_LOT_SIZE: '75' }, 75], [{ NIFTY_TRADING_ENABLED: 'false' }, null], [{ NIFTY_LOT_SIZE: '75', NIFTY_TRADING_ENABLED: 'false' }, null]]) {
    const actual = startup(registry(env));
    eq(actual.metadata, expected, 'metadata uses startup registry lot');
    eq(actual.morning.lotSize, expected, 'morning uses startup registry lot');
    eq(actual.afternoon.lotSize, expected, 'afternoon uses startup registry lot');
    eq(actual.morning.strikeInterval, 50, 'morning strike interval unchanged');
    eq(actual.afternoon.exchangeSegment, 'NSE_FNO', 'afternoon segment unchanged');
  }
  for (const file of ['execution-engine.js', 'afternoon-engine.js']) {
    const afternoon = file.startsWith('afternoon');
    for (const mode of ['paper', 'live']) {
      const loaded = loadEngine(file, { TRADE_MODE: mode });
      for (const lot of [null, 0, -1, NaN, Infinity, -Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1, '65', '', false]) {
        const h = harness(loaded, lot);
        ok(Object.is(h.e.lotSize, lot), file + ': explicit invalid value is not replaced by20');
        const before = loaded.logs.length;
        await h.e._enter('CALL', 80);
        eq(h.optionReads(), 0, file + ': invalid lot refused before option lookup');
        eq(h.stateWrites(), 0, file + ': no position mutation');
        eq(h.open(), null, file + ': no position created');
        eq(loaded.activity.entryOrders, 0, file + ': no order path reached');
        eq(h.e._enteredToday, false, file + ': invalid lot does not consume entry');
        ok(loaded.logs.slice(before).some(x => x.includes('lot size unavailable or invalid')), file + ': refusal is explicit');
      }
    }
    const loaded = loadEngine(file);
    for (const lot of [1, 20, 65, 75]) {
      const h = harness(loaded, lot); await h.e._enter('CALL', 80);
      const expectedLots = Math.max(1, Math.floor(5000 / (50 * lot)));
      eq(h.optionReads(), 1, file + ': valid lot retains entry path');
      eq(h.open().quantity, expectedLots * lot, file + ': in-memory paper quantity uses selected lot');
      eq(h.open().lots, expectedLots, file + ': existing lot calculation unchanged');
      eq(h.open().deployed, expectedLots * lot * 50, file + ': existing deployed calculation unchanged');
      eq(loaded.activity.entryOrders, 0, file + ': paper fixture has no broker entry');
    }
    const legacy = harness(loaded, undefined, true);
    eq(legacy.e.lotSize, 20, file + ': omitted legacy input keeps default20');
    const explicitUndefined = harness(loaded, undefined);
    eq(explicitUndefined.e.lotSize, 20, file + ': undefined legacy input keeps default20');
    const auto = harness(loaded, null); auto.e.autoEnabled = true;
    clock = Date.parse(afternoon ? '2026-11-06T07:30:00Z' : '2026-11-06T04:30:00Z');
    const autoLogStart = loaded.logs.length;
    await auto.e.tick();
    ok(loaded.logs.slice(autoLogStart).some(x => x.includes('lot size unavailable or invalid')), file + ': automatic path reaches the lot guard');
    eq(auto.optionReads(), 0, file + ': automatic path cannot bypass refusal');
    eq(auto.open(), null, file + ': automatic path opens nothing');
    const manual = harness(loaded, null), manualLogStart = loaded.logs.length;
    const result = await manual.e.forceEntry('CALL');
    eq(result.ok, false, file + ': manual forceEntry reports no entry');
    eq(manual.optionReads(), 0, file + ': manual path cannot bypass refusal');
    ok(loaded.logs.slice(manualLogStart).some(x => x.includes('lot size unavailable or invalid')), file + ': manual path reaches the lot guard');
    const monitoring = harness(loaded, null); monitoring.setOpen({ quantity: 75 }); let monitored = 0;
    monitoring.e._monitorPosition = async () => { monitored++; };
    await monitoring.e.tick(); eq(monitored, 1, file + ': unknown new-entry lot does not block open-position monitoring');
    const exiting = harness(loaded, null);
    const pos = { instrument: 'NIFTY', quantity: 75, lots: 1, securityId: 'FIXTURE_ONLY', strike: 24100, type: 'CE', signal: 'CALL', entryPrice: 50, currentPrice: 60, deployed: 3750, paperMode: false };
    exiting.setOpen(pos); exiting.e.paperMode = false;
    await exiting.e._exit(pos, 60, 'FIXTURE_EXIT');
    eq(exiting.exits.length, 1, file + ': reducing exit remains available through fake broker');
    eq(exiting.exits[0].quantity, 75, file + ': reducing exit keeps stored quantity');
    eq(exiting.open(), null, file + ': fixture position closed');
    eq(exiting.closed[0].quantity, 75, file + ': closed evidence preserves quantity');
    eq(loaded.activity.chargeQuantities.at(-1), 75, file + ': charges use stored quantity, not missing entry lot');
  }
  console.log(count + ' assertions passed (isolated source/engine fixtures; no real orders)');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
