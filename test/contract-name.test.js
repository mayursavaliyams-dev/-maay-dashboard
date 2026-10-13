'use strict';
/**
 * contract-name.js — the owner's contract name (2026-10-13, docs/252):
 *   "<UNDERLYING> <DD> <MON> <YYYY> <CE|PE> <STRIKE 2 decimals>" · futures "<UNDERLYING> <DD> <MON> <YYYY> FUT"
 *
 * @test:unit @test:regression @test:failure
 *
 *   1 pure format: stock CE/PE, index weekly/monthly, strike with decimals (1342.50), futures, month
 *     uppercase, missing expiry -> "—" in the date place (never guessed), missing type/strike -> "—".
 *   2 resolve from the Dhan master (fixture CSV): by securityId (NSE vs BSE same id), by row expiry that
 *     the master lists, a computed/unlisted expiry REFUSED, a Dhan expiry list (noteExpiryList) accepted,
 *     no expiry -> not guessed.
 *   3 enrich (the /api hook): chain shape (ce/pe under a strike row, underlying + expiry from the parent),
 *     flat rows, existing fields kept, bounded walk counted, non-contract objects untouched.
 *   4 alerts-engine message head uses the formatter.
 *   5 the module never writes data/ unless enablePersistence() (tests/tools are memory-only).
 * Offline: fixture master + OS temp store; 0 network.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let n = 0;
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const CN = require('../contract-name.js');
const FIX = path.join(__dirname, 'fixtures', 'contract-master.sample.csv');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-name-'));
const STORE = path.join(TMP, 'expiries.json');
CN._useFiles({ master: FIX, store: STORE });

console.log('\n1. formatContract (pure)');
{
  const f = CN.formatContract;
  eq(f({ underlying: 'AMBUJACEM', expiryDate: '2026-10-27', optionType: 'CE', strike: 280 }), 'AMBUJACEM 27 OCT 2026 CE 280.00', 'stock CE');
  eq(f({ underlying: 'ambujacem', expiryDate: '2026-10-27', optionType: 'PUT', strike: '280' }), 'AMBUJACEM 27 OCT 2026 PE 280.00', 'stock PE (lower-case symbol, PUT, string strike)');
  eq(f({ underlying: 'NIFTY', expiryDate: '2026-10-14', optionType: 'PE', strike: 24850 }), 'NIFTY 14 OCT 2026 PE 24850.00', 'index weekly (the owner\'s example)');
  eq(f({ underlying: 'NIFTY', expiryDate: '2026-10-27', optionType: 'CE', strike: 25000 }), 'NIFTY 27 OCT 2026 CE 25000.00', 'index monthly');
  eq(f({ underlying: 'INFY', expiryDate: '2026-10-27', optionType: 'CE', strike: 1342.5 }), 'INFY 27 OCT 2026 CE 1342.50', 'strike with decimals -> 2 decimals');
  eq(f({ underlying: 'AMBUJACEM', expiryDate: '2026-10-27', optionType: 'FUT' }), 'AMBUJACEM 27 OCT 2026 FUT', 'futures');
  eq(f({ underlying: 'NIFTY 50', expiryDate: '2026-01-06', optionType: 'CE', strike: 26000 }), 'NIFTY 06 JAN 2026 CE 26000.00', 'alias NIFTY 50 -> NIFTY; month uppercase 3 letters; day 2 digits');
  eq(f({ underlying: 'NIFTY', expiryDate: null, optionType: 'PE', strike: 24850 }), 'NIFTY — PE 24850.00', 'missing expiry -> "—" (never guessed)');
  eq(f({ underlying: 'NIFTY', expiryDate: '14/10/2026', optionType: 'PE', strike: 24850 }), 'NIFTY — PE 24850.00', 'unparseable expiry -> "—"');
  eq(f({ underlying: 'NIFTY', expiryDate: '2026-10-14', optionType: 'XX', strike: 24850 }), CN.DASH, 'no CE/PE/FUT -> "—"');
  eq(f({ underlying: 'NIFTY', expiryDate: '2026-10-14', optionType: 'CE', strike: null }), CN.DASH, 'option without strike -> "—"');
  eq(CN.isoDay('14-Oct-2026'), '2026-10-14', 'NSE "14-Oct-2026" parsed (parsing, not computing)');
}

console.log('\n2. resolveContract — expiry only from the Dhan master / expiry list');
{
  const r = CN.resolveContract;
  let x = r({ securityId: '54337' });
  eq([x.contractName, x.underlying, x.expiryDate, x.optionType, x.strike, x.securityId, x.contractNameSource], ['AMBUJACEM 27 OCT 2026 CE 280.00', 'AMBUJACEM', '2026-10-27', 'CE', 280, '54337', 'dhan-master'], 'securityId alone -> every field from the master');
  x = r({ securityId: 35008, sym: 'SENSEX' });
  eq(x.contractName, 'SENSEX 16 OCT 2026 CE 82000.00', 'same id on NSE and BSE: the row\'s underlying picks the BSE SENSEX contract');
  x = r({ securityId: '35008', exchange: 'NSE_FNO' });
  eq(x.contractName, 'NIFTY 13 OCT 2026 CE 25000.00', 'same id: exchange NSE_FNO picks NIFTY');
  x = r({ securityId: '35008' });
  eq(x.contractName, 'NIFTY 13 OCT 2026 CE 25000.00', 'same id, no hint: NSE preferred for a non-BSE underlying');
  x = r({ sym: 'NIFTY', type: 'PE', strike: 24850, expiry: '2026-10-14' });
  eq([x.contractName, x.securityId, x.contractNameSource], ['NIFTY 14 OCT 2026 PE 24850.00', '35009', 'dhan-master'], 'row expiry listed by the master -> used; securityId looked up');
  x = r({ sym: 'NIFTY', type: 'PE', strike: 24850, expiry: '2026-10-15' });
  eq([x.contractName, x.expiryDate], ['NIFTY — PE 24850.00', null], 'a computed expiry the master does not list (Thu 15-Oct) is REFUSED');
  ok(/not in the Dhan master or a Dhan expiry list/.test(x.contractNameWhy), 'and the row says why');
  eq(CN.noteExpiryList('NIFTY', ['2026-10-20', '2026-10-27'], 'dhan-expirylist'), 1, 'a Dhan expiry list records the new date (27-Oct already in the master)');
  x = r({ sym: 'NIFTY', type: 'CE', strike: 25100, expiry: '2026-10-20' });
  eq([x.contractName, x.contractNameSource], ['NIFTY 20 OCT 2026 CE 25100.00', 'dhan-expirylist'], 'expiry from a Dhan expiry list -> used (contract not in this master: no securityId)');
  x = r({ sym: 'AMBUJACEM', type: 'CE', strike: 280 });
  eq([x.contractName, x.contractNameWhy], ['AMBUJACEM — CE 280.00', 'no expiry on the row — not guessed'], 'no expiry on the row -> not guessed even though one AMBUJACEM expiry exists');
  x = r({ sym: 'AMBUJACEM', type: 'FUT', expiry: '2026-10-27' });
  eq([x.contractName, x.securityId], ['AMBUJACEM 27 OCT 2026 FUT', '54400'], 'futures resolved from the master');
  x = r({ securityId: '1270' });
  eq(x.contractName, CN.DASH, 'an equity securityId is not a contract -> "—"');
  eq(CN.nameOf({ underlying: 'INFY', optionType: 'CE', strike: '1342.5', expiry: '2026-10-27' }), 'INFY 27 OCT 2026 CE 1342.50', 'nameOf: decimal strike from the master-listed expiry');
}

console.log('\n3. enrich — the /api JSON hook');
{
  const chain = { symbol: 'NIFTY', expiry: '2026-10-14', spot: 24900, rows: [{ strike: 24850, ce: { ltp: 80 }, pe: { ltp: 31.5, securityId: '35009' } }] };
  const e = CN.enrich(chain);
  const pe = chain.rows[0].pe;
  eq([pe.contractName, pe.underlying, pe.expiryDate, pe.optionType, pe.strike, pe.securityId], ['NIFTY 14 OCT 2026 PE 24850.00', 'NIFTY', '2026-10-14', 'PE', 24850, '35009'], 'chain leg under "pe": all six fields');
  eq(chain.rows[0].ce.contractName, 'NIFTY 14 OCT 2026 CE 24850.00', 'chain leg under "ce": type from the key, strike + underlying + expiry from the parents');
  eq([chain.spot, 'contractName' in chain, 'contractName' in chain.rows[0]], [24900, false, false], 'the chain object and the strike row themselves are not contracts');
  eq(e.rows, 2, 'two contract rows enriched');
  const flat = { trades: [{ sym: 'AMBUJACEM', type: 'CE', strike: 280, expiry: '2026-10-27', optionType: 'keep-me', pnl: 120 }] };
  CN.enrich(flat);
  eq([flat.trades[0].contractName, flat.trades[0].optionType, flat.trades[0].pnl], ['AMBUJACEM 27 OCT 2026 CE 280.00', 'keep-me', 120], 'flat row: name added, an existing field is never overwritten');
  const unlisted = { rows: [{ inst: 'NIFTY', side: 'PE', strike: 24850, expiry: '2026-10-15' }] };
  CN.enrich(unlisted);
  eq([unlisted.rows[0].contractName, unlisted.rows[0].expiryDate], ['NIFTY — PE 24850.00', null], 'a row with an unlisted expiry: date "—", expiryDate null');
  const noise = { orders: [{ side: 'BUY', qty: 10, price: 5 }], candles: [[1, 2, 3, 4, 5]], name: 'NIFTY' };
  CN.enrich(noise);
  ok(!('contractName' in noise.orders[0]) && !('contractName' in noise), 'BUY/SELL side, candles and plain objects are left alone');
  const big = { rows: Array.from({ length: 50 }, (_, i) => ({ sym: 'NIFTY', type: 'CE', strike: 25000 + i, expiry: '2026-10-27' })) };
  const before = CN.status().api.truncated;
  const b = CN.enrich(big, { maxNodes: 10 });
  ok(b.truncated && CN.status().api.truncated === before + 1, 'a walk cut by maxNodes is counted (no silent cap)');
}

console.log('\n3b. copy-on-write (T174): the /api hook never writes into the route\'s own object');
{
  // shape of /api/gamma-blast/status recent = this._allTrades.slice(-15): the SAME ledger objects
  const ledger = [{ id: 'g1', inst: 'NIFTY', side: 'PE', strike: '24850', expiry: '2026-10-14', entry: 31.5, pnl: null }];
  const snap = JSON.stringify(ledger);
  const body = { ok: true, recent: ledger.slice(-15), when: new Date(0) };
  const r = CN.enrich(body, { copy: true });
  eq(JSON.stringify(ledger), snap, 'live ledger rows are byte-identical after enrich(copy) (strike stays a string, no new keys)');
  ok(!('contractName' in body.recent[0]) && body.recent[0] === ledger[0], 'the route body still points at the untouched ledger row');
  eq([r.body.recent[0].contractName, r.body.recent[0].strike, r.body.recent[0].id], ['NIFTY 14 OCT 2026 PE 24850.00', 24850, 'g1'], 'the answer carries the tagged copy');
  ok(r.body !== body && r.body.recent !== body.recent && r.body.when === body.when, 'only the tagged row and its parents are copied; a Date is passed through');
  eq(r.rows, 1, 'one contract row counted');
  const plain = { ok: true, rows: [{ a: 1 }], nested: { b: [1, 2] } };
  ok(CN.enrich(plain, { copy: true }).body === plain, 'nothing to tag -> the same object is sent (no copy cost)');
  // the hook itself on a stub app: res.json gets the copy, the module object stays clean
  const { installJsonHook } = require('../contract-name.mount.js');
  let mw = null;
  installJsonHook({ use: (p, fn) => { mw = fn; } });
  let sent = null;
  const res = { json: (b) => { sent = b; return b; } };
  mw({ path: '/gamma-blast/status' }, res, () => {});
  res.json(body);
  ok(sent.recent[0].contractName === 'NIFTY 14 OCT 2026 PE 24850.00' && JSON.stringify(ledger) === snap, 'installJsonHook: answer tagged, ledger unchanged');
}

console.log('\n4. alerts-engine message head');
{
  const A = require('../alerts-engine.js');
  ok(typeof A.formatMessage === 'function' || typeof A.AlertsEngine === 'function', 'alerts-engine loads with the formatter');
  const src = fs.readFileSync(path.join(__dirname, '..', 'alerts-engine.js'), 'utf8');
  ok(/function contractName\(c\) \{ return c \? CN\.nameOf\(/.test(src), 'alerts-engine contractName() delegates to contract-name.js');
}

console.log('\n5. no writes to data/ unless enabled');
{
  ok(!fs.existsSync(STORE), 'tests (no enablePersistence) wrote nothing, not even the temp store');
  CN.enablePersistence();
  ok(fs.existsSync(STORE) && JSON.parse(fs.readFileSync(STORE, 'utf8')).lists.NIFTY['2026-10-20'] === 'dhan-expirylist', 'after enablePersistence the store holds the recorded expiry list (temp dir)');
  CN._useFiles({});
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\ncontract-name: ${n} checks passed`);
