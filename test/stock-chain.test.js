'use strict';
/**
 * stock-chain — the single-stock option chain lane 9 said it could not have.
 * Run: node test/stock-chain.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT WAS MEASURED — 2026-09-11
 *
 * `fo-lanes.js` lane 9 called per-stock derivatives "the largest gap in the
 * design as built". It was, and it was NOT a data purchase: upstox-connector.js
 * pins the chain to three hardcoded INDEX keys while the broker endpoint accepts
 * any instrument_key, and all 210 F&O stocks already carry theirs in
 * data/stock-universe.json.
 *
 * Probed live on the existing subscription:
 *
 *     RELIANCE   194 contracts, 3 expiries, 40 strikes, LTP + OI + volume + IV
 *     TCS        44 strikes, 41 with open interest
 *     ABCAPITAL  26 strikes, 26 with open interest
 *     360ONE     21 strikes, 17 with open interest
 *
 * The assertions below are about the way a confirmation lane goes wrong: by
 * turning a lookup it could not make into evidence against the catalyst.
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { StockChain, sumOrNull } = require(path.join(ROOT, 'stock-chain.js'));
const foMonitor = require(path.join(ROOT, 'fo-monitor.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const UNI = new Map([
  ['RELIANCE', { s: 'RELIANCE', f: 1, k: 'NSE_EQ|INE002A01018' }],
  ['NOTFO', { s: 'NOTFO', f: 0, k: 'NSE_EQ|INE999X01011' }],
]);

const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) });
const CONTRACTS = { data: [{ expiry: '2026-09-29' }, { expiry: '2026-10-27' }] };
const chainBody = (rows) => ({ data: rows });
const strike = (k, ceOi, peOi, ceVol, peVol, iv) => ({
  strike_price: k,
  call_options: { market_data: { oi: ceOi, volume: ceVol }, option_greeks: { iv } },
  put_options: { market_data: { oi: peOi, volume: peVol } },
});

const mk = (handler) => new StockChain({ token: 'x', universe: UNI, fetch: async (url) => handler(String(url)) });

console.log('stock-chain\n');

(async () => {

/* ── §1 — null is not zero ─────────────────────────────────────────────────*/
console.log('  §1 — an absent figure is not a figure of zero');

ok(sumOrNull([null, null]) === null,
  'summing nothing returns null, not 0 — a reduce seeded with 0 would report "no open interest" '
  + 'for a chain that was never read');
ok(sumOrNull([null, 5, null]) === 5, 'while real values still add, ignoring the gaps');
ok(sumOrNull([0, 0]) === 0, 'and a genuine zero survives as zero — a listed strike nobody holds');

{
  const c = mk((u) => u.includes('/contract') ? reply(CONTRACTS)
    : reply(chainBody([strike(1300, 0, 0, 0, 0, 18.5)])));
  const r = await c.get('RELIANCE');
  ok(r.ok && r.ceOi === 0 && r.peOi === 0,
    'a chain that loaded and showed zero open interest reports 0 — that is a measurement');
  ok(r.atmIv === 18.5 && r.strikes === 1, 'with the mid-strike IV and the strike count');
}

{
  const c = mk((u) => u.includes('/contract') ? reply(CONTRACTS)
    : reply(chainBody([{ strike_price: 1300, call_options: {}, put_options: {} }])));
  const r = await c.get('RELIANCE');
  ok(r.ok && r.ceOi === null && r.peOi === null,
    'while a chain carrying no OI fields at all reports null — absent, not zero');
}

/* ── §2 — every failure shape returns nulls, never plausible zeros ─────────*/
console.log('\n  §2 — a failed lookup cannot be mistaken for a quiet market');

{
  const c = mk((u) => u.includes('/contract') ? reply({}, 503) : reply({}));
  const r = await c.get('RELIANCE');
  ok(r.ok === false && r.reason === 'HTTP_503', 'a refused request is a named failure');
  ok(r.ceOi === null && r.peOi === null && r.strikes === null,
    'and EVERY numeric field comes back null — a caller that forgets to read `ok` gets nulls '
    + 'rather than a chain that looks empty');
}

{
  const c = new StockChain({ token: '', universe: UNI, fetch: async () => reply({}) });
  const r = await c.get('RELIANCE');
  ok(r.ok === false && r.reason === 'NOT_CONFIGURED',
    'no token is NOT_CONFIGURED — which is not the same as a stock having no derivatives');
  ok(/NOT the same as a stock having no derivatives/.test(c.status().note),
    'and the status says so, so an unconfigured process cannot read as a dead market');
}

{
  const c = mk(() => reply({}));
  const r = await c.get('NOTFO');
  ok(r.ok === false && r.reason === 'NO_INSTRUMENT_KEY',
    'a non-F&O symbol is its own verdict — reaching here at all means lane 1\'s gate and this '
    + 'lookup disagree, which is worth seeing rather than swallowing');
}

{
  const c = mk((u) => u.includes('/contract') ? reply({ data: [] }) : reply({}));
  const r = await c.get('RELIANCE');
  ok(r.ok === true && r.reason === 'NO_CONTRACTS' && r.strikes === 0,
    'a stock the broker lists NO option contracts for is ok:true with NO_CONTRACTS — that is a '
    + 'real answer about the world, not a failure to retry');
}

/* ── §3 — one call per symbol per window ───────────────────────────────────*/
console.log('\n  §3 — a per-candidate lookup must not become a poll of the universe');

{
  let calls = 0;
  const c = mk((u) => { calls++; return u.includes('/contract') ? reply(CONTRACTS) : reply(chainBody([strike(1300, 10, 10, 5, 5, 20)])); });
  const [a, b] = await Promise.all([c.get('RELIANCE'), c.get('RELIANCE')]);
  ok(a.ok && b.ok, 'two simultaneous callers both get an answer');
  ok(calls === 2, 'from ONE fetch pair (contract + chain), not two — the second is coalesced');
  const again = await c.get('RELIANCE');
  ok(again.cached === true && calls === 2, 'and a third call inside the window is cached, and says so');
}

/* ── §4 — lane 9 uses it without losing its honesty ────────────────────────*/
console.log('\n  §4 — the confirmation lane');

const cand = [{ id: 'c1', symbols: ['RELIANCE'] }];

{
  const r = foMonitor.confirmLane(cand, null, {});
  ok(r.rows[0].verdict === 'UNEVALUABLE' && /not "not confirmed"/.test(r.rows[0].reason),
    'with NO stock data the lane still refuses — UNEVALUABLE, never NOT_CONFIRMED. The capability '
    + 'existing does not make an unmade lookup into evidence');
}

{
  const r = foMonitor.confirmLane(cand, null, { stock: { RELIANCE: { ok: false, reason: 'HTTP_503', detail: 'x' } } });
  ok(r.rows[0].verdict === 'UNEVALUABLE' && /could not be read/.test(r.rows[0].reason),
    'a chain that FAILED to load is UNEVALUABLE');
  ok(/broken lookup into evidence/.test(r.rows[0].note),
    'and the note names the trap: reporting it NOT_CONFIRMED would turn a broken lookup into '
    + 'evidence against the catalyst');
}

{
  const r = foMonitor.confirmLane(cand, null,
    { stock: { RELIANCE: { ok: true, ceOi: null, peOi: null, ceVol: null, peVol: null } } });
  ok(r.rows[0].verdict === 'UNEVALUABLE' && /absent, which is not the same as zero/.test(r.rows[0].reason),
    'a chain with every figure ABSENT is unevaluable — Number(null) is 0, and that coercion has '
    + 'bitten this codebase at four layers already');
}

{
  const r = foMonitor.confirmLane(cand, null,
    { stock: { RELIANCE: { ok: true, ceOi: 0, peOi: 0, ceVol: 0, peVol: 0, strikes: 20, expiry: '2026-09-29' } } });
  ok(r.rows[0].verdict === 'NOT_CONFIRMED' && /has not reached its derivatives/.test(r.rows[0].reason),
    'a chain that genuinely shows zero OI and zero volume IS a measurement, and it is the one '
    + 'case that earns NOT_CONFIRMED');
}

{
  const r = foMonitor.confirmLane(cand, null,
    { stock: { RELIANCE: { ok: true, ceOi: 5345500, peOi: 4000000, ceVol: 4092000, peVol: 3000000, strikes: 40, expiry: '2026-09-29', atmIv: 20.26 } } });
  ok(r.rows[0].verdict === 'MOVING' && r.rows[0].atmIv === 20.26,
    'an active chain reads MOVING and carries the figures it was judged on');
  ok(/MOVING is not CONFIRMED/.test(r.rows[0].note)
    && /joining two weak signals/.test(r.rows[0].note),
    'and the lane still refuses to pair the move with the catalyst\'s direction — the catalyst '
    + 'direction is a media-derived sentiment, and joining two weak signals makes a confident-'
    + 'looking one');
}

{
  const r = foMonitor.confirmLane([{ id: 'i1', symbols: ['NIFTY'] }], null, { stock: {} });
  ok(r.rows[0].verdict === 'UNEVALUABLE' && /no live quote/.test(r.rows[0].reason),
    'and the INDEX path is untouched by any of this');
}

console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
