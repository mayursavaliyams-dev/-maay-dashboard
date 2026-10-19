'use strict';
/**
 * data-truth — the ten automatic fixes from docs/145, each held in place.
 * Run: node test/data-truth.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT WAS MEASURED — 2026-09-14
 *
 *   - `_backfillOptHLFromDhan`, the only path to EXCHANGE_RECONCILED: 10,220
 *     attempts, 0 successes. The Upstox shim returned empty arrays for every
 *     option. Upstox itself returned 385 candles for NSE_FO|47215 on 2026-09-11.
 *   - 1,894 of those attempts were for a Sunday.
 *   - The raw warehouse stored ltp 0 for 6,139 SENSEX legs on one day.
 *   - The SENSEX afternoon engine multiplied its conviction by a gamma level read
 *     from option-analyzer's RANDOM chain, on every tick.
 *   - Six routes served that random chain to screens.
 *   - 145 archived lows are invented prices (bt-hl-audit --repair-invented).
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const SRC = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const slice = (startNeedle, endNeedle = '\n});') => {
  const i = SRC.indexOf(startNeedle);
  assert.ok(i >= 0, `not found: ${startNeedle}`);
  return SRC.slice(i, SRC.indexOf(endNeedle, i + startNeedle.length) + endNeedle.length);
};

console.log('data-truth\n');

(async () => {

/* ── 1 — the exchange-candle path can finally reach an option ─────────────*/
console.log('  1 — the intraday shim accepts an option instrument key');
{
  const m = require(path.join(ROOT, 'upstox-connector.js'));
  const Upstox = m.UpstoxConnector || m;
  const c = Object.create(Upstox.prototype);
  const seen = [];
  c._get = async (p) => { seen.push(p); return { data: { candles: [['2026-09-11T09:15:00+05:30', 10, 12, 9, 11, 100]] } }; };
  const r = await c._clientPost('/v2/charts/intraday', {
    securityId: 'NSE_FO|47215', instrument: 'OPTIDX', fromDate: '2026-09-11 09:14:00', toDate: '2026-09-11 15:30:00',
  });
  ok(seen.length === 1 && seen[0].includes(encodeURIComponent('NSE_FO|47215')),
    'an option leg key is passed to Upstox as-is — it used to be refused with empty arrays, which is '
    + 'why 10,220 reconcile attempts produced 0 successes');
  ok(r.timestamp.length === 1 && r.low[0] === 9, 'and its candles come back');

  seen.length = 0;
  const bad = await c._clientPost('/v2/charts/intraday', { securityId: '999999', instrument: 'OPTIDX', fromDate: '2026-09-11' });
  ok(seen.length === 0 && bad.timestamp.length === 0,
    'an id that is neither an index nor an instrument key is still refused, not guessed at');
}

/* ── 2 — no reconcile on a day with no market ──────────────────────────────*/
console.log('\n  2 — weekends are not retried');
{
  /* NAME updated 2026-10-10 (PROGRESS-S1): the function was renamed
     _backfillOptHLFromDhan → _backfillOptHLFromBroker in fa2b1d0d ("Dhan everywhere"),
     when the reconcile stopped being tied to one vendor. Same body, same weekend guard;
     the assertion below is unchanged. */
  const fn = slice('async function _backfillOptHLFromBroker(', '\n}');
  ok(/if \(!getMarketSession\(\)\.tradingDay\) return false;/.test(fn),
    'the reconcile returns immediately on a non-trading day — 1,894 attempts were made for a Sunday');
}

/* ── 3, 4, 5 — null is not zero on the three feeding paths ─────────────────*/
console.log('\n  3-5 — the feeding paths keep null');
/* CODE only. The first version counted comments too, and failed on the note in
   _withLegHistory that quotes the old `Number(x || 0)` to explain the fix — the only
   match in that function. An assertion that forbids naming the defect it guards is
   wrong; comments are stripped, and the pattern is shown below to still catch code. */
const stripComments = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const coercions = (text) => (stripComments(text).match(/\|\| *0\)|\?\? *0\)/g) || []).length;
assert.ok(coercions('const x = Number(leg.ltp || 0);') === 1, 'the coercion pattern still matches real code');
{
  const wl = slice('function _withLegHistory(', '\n}');
  ok(coercions(wl) === 0, `_withLegHistory has ${coercions(wl)} null→0 coercions (was 4)`);
  const ps = slice('async function _psFetchAnalytics(', '\n}');
  ok(!/Number\(r\.(ce|pe)\?\.(ltp|oi|changeOI) \|\| 0\)/.test(ps),
    '_psFetchAnalytics no longer turns a missing LTP, OI or change in OI into 0');
  const i = SRC.indexOf('live tick into the session H/L tracker');
  const wf = SRC.slice(i - 1500, i + 3500);
  ok(!/Number\(d\.last_price \?\? d\.ltp \?\? c\.ltp \?\? 0\)/.test(wf) && /const chng = \(ltp === null/.test(wf),
    'the watchlist path keeps a missing LTP null, and an unknown previous close is no longer "no change"');
  ok(!/prevClose \* 1\.2/.test(wf) && !/prevClose \* 0\.8/.test(wf),
    'and it no longer invents a ±20% circuit band the exchange did not send');
}

/* ── 6 — the warehouse stores "no trade" as null ───────────────────────────*/
console.log('\n  6 — a price of zero is not a price');
{
  const W = require(path.join(ROOT, 'warehouse-capture.js'));
  const snap = W.buildChainSnapshot('NIFTY', {
    spotPrice: 23400, atmStrike: 23400, expiry: '2026-09-15',
    strikes: [{ strike: 23400, ce: { ltp: 0, high: 0, bid: 0, oi: 0, volume: 0 }, pe: { ltp: 12.5, oi: 1500 } }],
  }, 1000);
  const ce = snap.strikes[0].ce;
  ok(ce.ltp === null && ce.high === null && ce.bid === null,
    'ltp, high and bid of 0 are stored as null — the smallest tick is 0.05, so 0 was the vendor saying '
    + '"nothing", and 6,139 SENSEX legs on one day were archived as expired worthless');
  ok(ce.oi === 0 && ce.volume === 0,
    'while OI and volume keep a real 0 — "no open interest" is a genuine measurement');
  ok(snap.strikes[0].pe.ltp === 12.5, 'and a real price is untouched');
}

/* ── 7 — the random chain reaches no screen and no engine ──────────────────*/
console.log('\n  7 — option-analyzer\'s simulated chain is withdrawn');
{
  const routes = [
    ['app.get("/api/options/greeks-matrix"', 'greeks-matrix'],
    ['app.get("/api/options/greeks"', 'greeks'],
    ['app.get("/api/options/top-activity"', 'top-activity'],
    ['app.get("/api/options/gamma-blast"', 'gamma-blast'],
    ['app.get("/api/options/analytics"', 'analytics'],
    ['app.get("/api/options/oi-analysis"', 'oi-analysis'],
  ];
  for (const [needle, name] of routes) {
    const r = slice(needle);
    ok(!/optionAnalyzer\.initialize\(/.test(r), `${name} no longer builds the simulated chain`);
  }
  ok(/getGammaBlast: +\(\) => null,/.test(SRC),
    'and the SENSEX afternoon engine gets null, not a gamma level from random prices — it was scaling '
    + 'its conviction by up to ×1.4 from that');
  /* Was SIMULATED_DATA_REMOVED >= 4. T136 (docs/198 §66) retired /api/options/analytics, the 4th of those
     refusals: it now answers 410 with its own named code — still a code on every withdrawn route. */
  ok((SRC.match(/SIMULATED_DATA_REMOVED/g) || []).length >= 3
     && /code: 'ROUTE_RETIRED'/.test(slice('app.get("/api/options/analytics"')),
    'refusals carry a named code, so a page can tell "withdrawn" from "broken"');
}

/* ── 8 — the second vendor is named ────────────────────────────────────────*/
console.log('\n  8 — which vendor a SENSEX price came from');
{
  /* T136 (docs/198 §66): the analytics route was the second vendor's last door; it is retired (410) and reads
     no vendor at all — the Sensibull label went with it. */
  const r = slice('app.get("/api/options/analytics"');
  ok(/status\(410\)/.test(r) && /ROUTE_RETIRED/.test(r) && !/getChainAroundATM\(|_withLegHistory\(/.test(r),
    'the analytics route is retired (410 ROUTE_RETIRED): it reads no Sensibull chain and touches no tracker');
}

/* ── 9 — the coercion count is a ratchet ───────────────────────────────────*/
console.log('\n  9 — null→0 on the H/L feeding functions may only go down');
{
  const wl = coercions(slice('function _withLegHistory(', '\n}'));
  const ps = coercions(slice('async function _psFetchAnalytics(', '\n}'));
  ok(wl + ps <= 0,
    `${wl + ps} coercions across _withLegHistory and _psFetchAnalytics — the ceiling is 0. Raising it `
    + 'needs an argument in the same change');
}

/* ── 10 — the chain route survives a missing LTP and states the tier ───────*/
console.log('\n  10 — the chain route');
{
  const r = slice("app.get('/api/option-chain-full'");
  ok(!/ltp: +\+ltp\.toFixed\(2\)/.test(r) && /ltp: +_fx\(ltp, 2\)/.test(r),
    'a leg with no LTP no longer throws inside `ltp.toFixed` and empties the whole response');
  ok(/hlTier: +tierOf\.tier/.test(r) && /hlUsable: +tierOf\.usable/.test(r),
    'each leg now carries the hl-resolve tier and whether its range is usable');
}

/* ── the repair tool: dry run first, reversible, idempotent ───────────────*/
console.log('\n  repair — invented lows');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inv-'));
  fs.mkdirSync(path.join(tmp, 'opthl'));
  fs.mkdirSync(path.join(tmp, 'opt-candles'));
  process.env.OPTHL_DIR = path.join(tmp, 'opthl');
  process.env.OPT_CANDLES_DIR = path.join(tmp, 'opt-candles');
  const D = '2026-09-02';
  const bar = (t, v) => [t, v, v, v, v];
  const leg = (prev, spike, next) => [bar(1, prev), [2, spike, prev, spike, prev], bar(3, next)];
  fs.writeFileSync(path.join(tmp, 'opt-candles', `${D}.json`), JSON.stringify({ date: D, series: {
    'SENSEX|75400|PE': leg(18.5, 5, 18.2), 'SENSEX|75500|PE': leg(22, 5, 21.5),
    'SENSEX|76000|CE': leg(40, 5, 39), 'SENSEX|76100|CE': leg(30, 5, 29.5),
  } }));
  fs.writeFileSync(path.join(tmp, 'opthl', `${D}.json`), JSON.stringify({ date: D, strikes: { SENSEX: {
    '75400_PE': { low: 5, high: 18.5 }, '75500_PE': { low: 5, high: 22 },
    '76000_CE': { low: 5, high: 40 }, '76100_CE': { low: 5, high: 30 },
  } } }));
  delete require.cache[require.resolve(path.join(ROOT, 'bt-hl-audit.js'))];
  const A = require(path.join(ROOT, 'bt-hl-audit.js'));
  const before = fs.readFileSync(path.join(tmp, 'opthl', `${D}.json`), 'utf8');
  const dry = A.repairInventedDay(D);
  ok(dry.ok && dry.repaired === 4 && dry.wrote === false, 'the dry run finds all four invented lows and writes nothing');
  ok(fs.readFileSync(path.join(tmp, 'opthl', `${D}.json`), 'utf8') === before, 'the file is byte-identical after a dry run');
  A.repairInventedDay(D, { write: true });
  const after = JSON.parse(fs.readFileSync(path.join(tmp, 'opthl', `${D}.json`), 'utf8')).strikes.SENSEX['75400_PE'];
  ok(after.low === 18.2 && after.wasLow === 5 && after.lowFrom === 'invented-removed',
    'with write, the low is raised to the real minimum and the invented value is kept in wasLow');
  A.repairInventedDay(D, { write: true });
  const twice = JSON.parse(fs.readFileSync(path.join(tmp, 'opthl', `${D}.json`), 'utf8')).strikes.SENSEX['75400_PE'];
  ok(twice.wasLow === 5 && twice.low === 18.2, 'a second run changes nothing and never overwrites wasLow');
  delete process.env.OPTHL_DIR; delete process.env.OPT_CANDLES_DIR;
  delete require.cache[require.resolve(path.join(ROOT, 'bt-hl-audit.js'))];
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
