// @test:unit @test:regression
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const D = require('../registry-drift');
const registry = require('../instrument-registry');
let pass = 0;
const ok = (value, message) => { assert.ok(value, message); pass++; };
const at = value => new Date(value);
function rows(inst, expiry) {
  const m = registry.catalog(inst);
  return [0, 1, 2].map(i => ({ lot_size: m.lotSize, tick_size: m.tickRaw,
    strike_price: 20000 + i * m.strikeInterval, expiry, weekly: m.expiryType === 'WEEKLY_AND_MONTHLY' }));
}
const report = (inst, date, contracts) => D.checkDrift({ instruments: [inst], now: at(date), fetchContracts: async () => contracts });

async function cli(contracts, date) {
  const output = [];
  const reference = at(date);
  const fakeMaster = { URL: 'fixture-only:no-network', age: () => ({ exists: true, hours: 1, builtAt: date, bytes: 100 }),
    contracts: () => contracts, refresh: () => { throw Error('unexpected refresh'); } };
  const modules = { dotenv: { config() {} }, './instrument-registry.js': { ...registry, allInstruments: () => ['NIFTY'] },
    './dhan-contracts.js': fakeMaster, './registry-drift.js': { ...D, checkDrift: opts => D.checkDrift({ ...opts, instruments: ['NIFTY'], now: reference }) } };
  let code = null;
  class Exit extends Error {}
  try {
    await vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'preflight-registry.js'), 'utf8'), {
      require: name => { if (!(name in modules)) throw Error('unexpected module ' + name); return modules[name]; },
      console: { log: (...args) => output.push(args.join(' ')) },
      process: { env: {}, exit: value => { code = value; throw new Exit(); } }
    });
  } catch (error) { if (!(error instanceof Exit)) throw error; }
  return { code, output: output.join('\n') };
}

(async () => {
  const before = registry.instruments().slice();
  ok(registry.nextExpiry('FINNIFTY', at('2026-07-09T10:00:00+05:30')) === null, 'disabled trading expiry stays null');
  ok(registry.catalogNextExpiry('FINNIFTY', at('2026-07-09T10:00:00+05:30')) === '2026-07-28', 'catalog date is inspectable without enabling trading');
  ok(registry.catalogNextExpiry('UNKNOWN', at('2026-07-09T10:00:00+05:30')) === null, 'unknown catalog date stays null');
  assert.deepStrictEqual(registry.instruments(), before); pass++;

  for (const [inst, listed, expected] of [['NIFTY', '2026-11-09', '2026-11-10'], ['BANKNIFTY', '2026-11-23', '2026-11-24']]) {
    const r = await report(inst, '2026-11-08T10:00:00+05:30', rows(inst, listed));
    ok(!r.ok && r.drifted === 1 && r.errored === 0, inst + ' shifted listed date is drift');
    assert.deepStrictEqual(r.results[0].diffs.map(d => d.field), ['nearestExpiry']); pass++;
    const d = r.results[0].diffs[0];
    ok(d.expected === expected && d.found === listed, inst + ' names both dates');
    ok(r.results[0].expected.nearestExpiry === expected && r.results[0].found.nearestExpiry === listed, 'structured report exposes date comparison');
    ok(D.formatReport(r).includes(expected) && D.formatReport(r).includes(listed), 'text report exposes both dates');
  }

  const normal = { NIFTY: '2026-07-14', BANKNIFTY: '2026-07-28', FINNIFTY: '2026-07-28', MIDCPNIFTY: '2026-07-28', SENSEX: '2026-07-09', BANKEX: '2026-07-30' };
  const all = await D.checkDrift({ now: at('2026-07-09T10:00:00+05:30'), fetchContracts: async inst => rows(inst, normal[inst]) });
  ok(all.ok && all.checked === 6, 'matching dates pass for all six catalog instruments');
  ok(all.results.filter(r => !r.tradingEnabled).every(r => r.found.nearestExpiry === r.expected.nearestExpiry), 'disabled instruments receive the same date validation');
  ok(all.asOf === '2026-07-09T04:30:00.000Z', 'report includes fixed reference UTC time');
  ok(D.formatReport(all).includes('expiry 2026-07-14'), 'successful text report includes checked expiry');

  const both = [...rows('NIFTY', '2026-07-14'), ...rows('NIFTY', '2026-07-21')];
  for (const [time, expected] of [['2026-07-14T15:29:59+05:30', '2026-07-14'], ['2026-07-14T15:30:00+05:30', '2026-07-21'], ['2026-07-13T20:00:00Z', '2026-07-14']]) {
    const r = await report('NIFTY', time, both);
    ok(r.ok && r.results[0].nearestExpiry === expected, 'existing IST rollover preserved at ' + time);
  }
  const past = rows('NIFTY', '2026-07-07').map(r => ({ ...r, lot_size: 999, tick_size: 999 }));
  const filtered = await report('NIFTY', '2026-07-09T10:00:00+05:30', [...rows('NIFTY', '2026-07-21'), ...past, ...rows('NIFTY', '2026-07-14')]);
  ok(filtered.ok && filtered.results[0].nearestExpiry === '2026-07-14', 'expired rows cannot corrupt current nearest metadata');
  ok(filtered.results[0].contractCount === 6, 'contract count explicitly covers unexpired rows');

  for (const bad of [undefined, null, '', 20260714, '2026-02-30', '2026-13-01', '14-07-2026', '2026-7-14']) {
    const r = await report('NIFTY', '2026-07-09T10:00:00+05:30', rows('NIFTY', bad));
    ok(!r.ok && r.errored === 1 && r.drifted === 0, 'missing/invalid expiry is unverified: ' + String(bad));
  }
  const mixed = await report('NIFTY', '2026-07-09T10:00:00+05:30', [...rows('NIFTY', '2026-07-14'), { lot_size: 65 }]);
  ok(!mixed.ok && mixed.errored === 1, 'a malformed expiry is not hidden by valid rows');
  const expired = await report('NIFTY', '2026-07-14T15:30:00+05:30', rows('NIFTY', '2026-07-14'));
  ok(!expired.ok && expired.errored === 1, 'no remaining unexpired contracts is not agreement');
  const disabled = await report('FINNIFTY', '2026-07-09T10:00:00+05:30', rows('FINNIFTY', '2026-07-27'));
  ok(disabled.drifted === 1 && disabled.results[0].tradingEnabled === false, 'disabled catalog expiry mismatch is detected without enabling it');

  let calls = 0;
  await assert.rejects(() => D.checkDrift({ now: new Date(NaN), fetchContracts: () => { calls++; return []; } }), /reference Date/); pass++;
  ok(calls === 0, 'invalid reference time fails before requesting data');
  const mutable = at('2026-07-09T10:00:00+05:30');
  const stable = await D.checkDrift({ now: mutable, instruments: ['NIFTY'], fetchContracts: () => { mutable.setFullYear(2030); return rows('NIFTY', '2026-07-14'); } });
  ok(stable.ok && stable.asOf === '2026-07-09T04:30:00.000Z', 'captured reference cannot drift during asynchronous fetches');

  const matchCli = await cli(rows('NIFTY', '2026-07-14'), '2026-07-09T10:00:00+05:30');
  ok(matchCli.code === 0, 'existing preflight CLI exits 0 on matching dates');
  const driftCli = await cli(rows('NIFTY', '2026-11-09'), '2026-11-08T10:00:00+05:30');
  ok(driftCli.code === 1 && driftCli.output.includes('nearestExpiry'), 'existing CLI exits 1 on isolated expiry-date drift');
  const unknownCli = await cli(rows('NIFTY', undefined), '2026-07-09T10:00:00+05:30');
  ok(unknownCli.code === 2, 'existing CLI exits 2 when expiry cannot be checked');
  console.log('registry-expiry-drift: ' + pass + ' assertions passed (offline fixtures, no broker or service calls)');
})().catch(error => { console.error(error); process.exitCode = 1; });
