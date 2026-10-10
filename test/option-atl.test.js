/* TEST CATEGORIES — @test:unit @test:failure @test:regression
   Declared 2026-10-10 (PROGRESS-S1) from what this file ACTUALLY contains; nothing else is claimed. */
'use strict';
/**
 * option-atl — the all-time low of an option contract, from TRADED days only.
 *
 * Fixtures only: no broker, no network. The history and the quote feed are fakes that
 * return exactly what a real Dhan reply looks like (docs/184), so every rule in
 * option-atl.js is checked against a case built to break it.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const OptionATL = require('../option-atl');

let passed = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); passed++; };

/* "now" is fixed: 2026-10-06 11:00 IST */
const NOW = Date.parse('2026-10-06T05:30:00Z');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'option-atl-'));

const BARS = {
  /* a normal contract: lowest TRADED low 12.35 on 10-01. A settlement print on 09-29
     carries 9.00 with volume 0 — lower, and never traded. */
  '1001': [
    { day: '2026-09-25', low: 30, high: 40, close: 35, volume: 500 },
    { day: '2026-09-26', low: 25, high: 33, close: 28, volume: 800 },
    { day: '2026-09-29', low: 9.0, high: 9.0, close: 9.0, volume: 0 },
    { day: '2026-09-30', low: 18, high: 26, close: 20, volume: 900 },
    { day: '2026-10-01', low: 12.35, high: 19, close: 14, volume: 1200 },
    { day: '2026-10-05', low: 14, high: 22, close: 21, volume: 700 },
  ],
  /* listed yesterday: one traded day */
  '1002': [{ day: '2026-10-05', low: 1.95, high: 2.6, close: 2.1, volume: 3000 }],
  /* never traded at all — settlement prints only */
  '1003': [
    { day: '2026-10-01', low: 50, high: 50, close: 50, volume: 0 },
    { day: '2026-10-05', low: 48, high: 48, close: 48, volume: 0 },
  ],
};
/* a partial TODAY bar must be dropped even if the endpoint sends it */
BARS['1001'].push({ day: '2026-10-06', low: 1.0, high: 1.0, close: 1.0, volume: 10 });

let dailyCalls = 0;
const history = {
  resolveOption(symbol, { strike, type }) {
    const id = { 'RELIANCE|1220|CE': '1001', 'INOXWIND|69|CE': '1002', 'PAGEIND|38000|PE': '1003' }[`${symbol}|${strike}|${type}`];
    return id ? { securityId: id, segment: 'NSE_FNO', instrument: 'OPTSTK', kind: 'option' } : null;
  },
  async daily(t) { dailyCalls++; return (BARS[t.securityId] || []).map((b) => ({ ...b })); },
};

let quotes = {};
const quoteBatch = async (seg, ids) => { const o = {}; for (const id of ids) if (quotes[id]) o[id] = quotes[id]; return o; };

const contracts = [
  { symbol: 'RELIANCE', kind: 'equity', type: 'CE', strike: 1220, expiry: '2026-10-27' },
  { symbol: 'INOXWIND', kind: 'equity', type: 'CE', strike: 69, expiry: '2026-10-27' },
  { symbol: 'PAGEIND', kind: 'equity', type: 'PE', strike: 38000, expiry: '2026-10-27' },
  { symbol: 'NOSUCH', kind: 'equity', type: 'CE', strike: 10, expiry: '2026-10-27' },
];

(async () => {
  console.log('option-atl\n');

  /* ── §1 ──────────────────────────────────────────────────────────────────── */
  console.log('  §1 — the low is a TRADED low');
  const a = new OptionATL({ history, quoteBatch, dir, now: () => NOW });
  a.setContracts(contracts);
  for (const c of a.contracts) await a.refresh(c).catch(() => {});
  quotes = { 1001: { last_price: 15.2, volume: 400, ohlc: { low: 13.1, high: 16 } } };
  let rows = await a.rows();
  const rel = rows.find((r) => r.symbol === 'RELIANCE');
  ok(rel.atl === 12.35 && rel.atlDay === '2026-10-01',
    'RELIANCE 1220 CE: all-time low 12.35 on 2026-10-01 — the lowest TRADED day');
  ok(rel.lowFromSettlementAvoided === true,
    'and the 9.00 settlement print (volume 0) that would have been "lower" is flagged, not used');
  ok(rel.settlementOnlyDays === 1, 'one settlement-only day is counted and reported');
  ok(!rel.bars && rel.historyAsOf === '2026-10-06', 'history is stamped with the day it was fetched');
  ok(rel.tradedDays === 6 && rel.state === 'OK', '5 traded history days + today = 6, enough to be OK');
  ok(Math.abs(rel.fromAtlPct - 23.08) < 0.01 && rel.xFromAtl === 1.23,
    'LTP 15.20 is 23.08% above the low — 1.23×');

  /* ── §2 ──────────────────────────────────────────────────────────────────── */
  console.log('\n  §2 — today is read from the live quote, not from a partial daily bar');
  ok(rel.atl !== 1.0, 'a partial bar dated TODAY in the daily reply (low 1.00) is dropped');
  quotes = { 1001: { last_price: 11.9, volume: 900, ohlc: { low: 11.5, high: 16 } } };
  a.live.at = 0;                                     // expire the 15 s live cache
  rows = await a.rows();
  const rel2 = rows.find((r) => r.symbol === 'RELIANCE');
  ok(rel2.atl === 11.5 && rel2.atlDay === '2026-10-06' && rel2.newLowToday === true,
    'today traded down to 11.50 — that is the new all-time low, dated today, flagged NEW');
  quotes = { 1001: { last_price: 11.9, volume: 0, ohlc: { low: 2.0, high: 2.0 } } };
  a.live.at = 0;
  rows = await a.rows();
  const rel3 = rows.find((r) => r.symbol === 'RELIANCE');
  ok(rel3.atl === 12.35 && rel3.newLowToday === false,
    'a quote low of 2.00 on ZERO volume today is ignored — not a trade');

  /* ── §3 ──────────────────────────────────────────────────────────────────── */
  console.log('\n  §3 — a low that cannot mean anything says so');
  const ino = rows.find((r) => r.symbol === 'INOXWIND');
  ok(ino.state === 'THIN' && ino.tradedDays === 1,
    'INOXWIND 69 CE, listed yesterday: one traded day → THIN, not presented as a real all-time low');
  const pg = rows.find((r) => r.symbol === 'PAGEIND');
  ok(pg.state === 'NO_TRADE' && pg.atl === null,
    'PAGEIND 38000 PE never traded (settlement prints only) → NO_TRADE, atl null — never 48 or 50');
  const no = rows.find((r) => r.symbol === 'NOSUCH');
  ok(no.state === 'UNLISTED', 'a contract the master does not list is UNLISTED, not guessed');

  /* ── §4 ──────────────────────────────────────────────────────────────────── */
  console.log('\n  §4 — one request per contract per day');
  const before = dailyCalls;
  const b = new OptionATL({ history, quoteBatch, dir, now: () => NOW });
  b.setContracts(contracts);
  const st = b.status();
  ok(st.ready === 3 && st.pending === 0,
    'a second instance finds all three resolvable contracts cached on disk, fresh, none pending');
  await b.rows();
  ok(dailyCalls === before, 'and reads them without a single broker request');
  const later = new OptionATL({ history, quoteBatch, dir, now: () => NOW + 86400e3 });
  later.setContracts(contracts);
  ok(later.status().pending === 3, 'the next day the same cache is stale again — history grew by a day');

  /* ── §5 ──────────────────────────────────────────────────────────────────── */
  console.log('\n  §5 — input hygiene');
  const c = new OptionATL({ history, quoteBatch, dir, now: () => NOW });
  c.setContracts([...contracts, contracts[0], { symbol: 'X', type: 'XX', strike: 1, expiry: '2026-10-27' }, { symbol: 'Y', type: 'CE', strike: null, expiry: '2026-10-27' }]);
  ok(c.contracts.length === 4, 'duplicates, a bad option type and a missing strike are dropped');

  /* ── §6 ──────────────────────────────────────────────────────────────────── */
  console.log('\n  §6 — near TODAY\'s low: the same definitions as /api/opt-at-low');
  const d = new OptionATL({ history, quoteBatch, dir, now: () => NOW });
  d.setContracts(contracts);
  for (const c of d.contracts) await d.refresh(c).catch(() => {});
  /* day range 10.00 .. 20.00, LTP 11.00 → pos 10%, 10% above the low, range 100% */
  quotes = {
    1001: { last_price: 11, volume: 500, ohlc: { low: 10, high: 20 } },
    1002: { last_price: 2.0, volume: 900, ohlc: { low: 2.0, high: 2.6 } },      // AT its low, but under ₹2? no: equal
    1003: { last_price: 48, volume: 0, ohlc: { low: 48, high: 48 } },           // no trade today
  };
  let r6 = await d.rows();
  const a1 = r6.find((r) => r.symbol === 'RELIANCE');
  ok(a1.dayState === 'OK' && a1.dayPos === 10 && a1.dayFromLowPct === 10 && a1.dayRangePct === 100,
    'LTP 11 in a 10..20 day: position 10% of the range, 10% above the low, range 100% — the index formulas');
  ok(a1.atDayLow === false, 'not AT the low — 1 rupee above it');
  const a2 = r6.find((r) => r.symbol === 'INOXWIND');
  ok(a2.atDayLow === true && a2.dayPos === 0, 'INOXWIND trading exactly at its day low → atDayLow, position 0');
  ok(a2.belowFloor === false, 'at ₹2.00 it is ON the ₹2 floor, not under it');
  const a3 = r6.find((r) => r.symbol === 'PAGEIND');
  ok(a3.dayState === 'NO_TRADE_TODAY' && a3.dayPos === undefined,
    'a contract with zero volume today has NO position — its "low" is not a traded price');
  ok(a1.lowSeenAt === null, 'the first time a low is seen, WHEN it was made is unknown — null, never "now"');
  quotes[1001] = { last_price: 9.6, volume: 700, ohlc: { low: 9.5, high: 20 } };
  d.live.at = 0;
  r6 = await d.rows();
  const a1b = r6.find((r) => r.symbol === 'RELIANCE');
  ok(a1b.lowSeenAt !== null && a1b.todayLow === 9.5, 'when a later poll shows a LOWER low, that moment is stamped "seen at"');
  quotes[1002] = { last_price: 1.4, volume: 900, ohlc: { low: 1.4, high: 1.9 } };
  d.live.at = 0;
  r6 = await d.rows();
  ok(r6.find((r) => r.symbol === 'INOXWIND').belowFloor === true,
    'at ₹1.40 it is under the ₹2 floor — flagged, because one 0.05 tick there is 3.6%');
  quotes[1001] = { last_price: 15, volume: 700, ohlc: { low: 15, high: 15 } };
  d.live.at = 0;
  r6 = await d.rows();
  ok(r6.find((r) => r.symbol === 'RELIANCE').dayState === 'NO_RANGE',
    'high equal to low is NO_RANGE — a position inside a range of zero is not a number');
  const noHist = new OptionATL({ history: { ...history, daily: async () => { throw new Error('history down'); } }, quoteBatch, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'oatl2-')), now: () => NOW });
  noHist.setContracts(contracts.slice(0, 1));
  quotes = { 1001: { last_price: 11, volume: 500, ohlc: { low: 10, high: 20 } } };
  const nh = (await noHist.rows())[0];
  ok(nh.state === 'LOADING' && nh.dayState === 'OK' && nh.dayPos === 10,
    'with NO history loaded yet, the today view still answers — it needs only the live quote');

  /* ── §7 ──────────────────────────────────────────────────────────────────── */
  console.log('\n  §7 — one bad contract cannot hold the queue (measured: 2,045 retries of one)');
  const dir7 = fs.mkdtempSync(path.join(os.tmpdir(), 'oatl7-'));
  let calls7 = { nodata: 0, broken: 0, good: 0 };
  const history7 = {
    resolveOption(symbol, { strike, type }) {
      const id = { 'HYUNDAI|1940|CE': '7001', 'BROKEN|10|CE': '7002', 'GOOD|20|CE': '7003' }[`${symbol}|${strike}|${type}`];
      return id ? { securityId: id, segment: 'NSE_FNO', instrument: 'OPTSTK', kind: 'option' } : null;
    },
    async daily(t) {
      if (t.securityId === '7001') { calls7.nodata++; throw new Error('/v2/charts/historical 400: System is unable to fetch data due to incorrect parameters or no data present'); }
      if (t.securityId === '7002') { calls7.broken++; throw new Error('/v2/charts/historical 500: upstream timeout'); }
      calls7.good++; return [{ day: '2026-10-05', low: 4, high: 6, close: 5, volume: 100 }];
    },
  };
  const g = new OptionATL({ history: history7, quoteBatch: async () => ({}), dir: dir7, now: () => NOW });
  g.setContracts([
    { symbol: 'HYUNDAI', type: 'CE', strike: 1940, expiry: '2026-10-27' },
    { symbol: 'BROKEN', type: 'CE', strike: 10, expiry: '2026-10-27' },
    { symbol: 'GOOD', type: 'CE', strike: 20, expiry: '2026-10-27' },
  ]);
  const first = g.contracts[0];                              // HYUNDAI — asked directly, not through the new picker
  const r7 = await g.refresh(first);
  ok(first.symbol === 'HYUNDAI' && r7 && Array.isArray(r7.bars) && r7.bars.length === 0,
    '"no data present" (Dhan\'s 400 for a contract with no bars) is cached as an EMPTY history, not thrown');
  ok(g._nextToFetch().symbol === 'BROKEN', 'and HYUNDAI is fresh for the day — the loop moves on instead of asking again');
  await g.refresh(g._nextToFetch()).catch(() => {});
  ok(g._nextToFetch() && g._nextToFetch().symbol === 'GOOD',
    'a contract that fails for a REAL reason backs off, so the next contract is fetched — no head-of-line blocking');
  await g.refresh(g._nextToFetch());
  ok(g._nextToFetch() === null && calls7.nodata === 1 && calls7.broken === 1 && calls7.good === 1,
    'each contract was asked exactly once; nothing is fetchable now (one is fresh-empty, one backing off, one loaded)');
  const later7 = g._nextToFetch(Date.now() + 2 * 60e3);       // backoff after one failure is 1 minute
  ok(later7 && later7.symbol === 'BROKEN', 'two minutes later the broken contract is fetchable again — backed off, not abandoned');
  ok(g.status().backingOff === 1 && g.status().noHistory === 1 && g.status().failed === 1,
    'status says so: 1 backing off, 1 with no history, 1 real failure');
  const hy = (await g.rows()).find((x) => x.symbol === 'HYUNDAI');
  ok(hy.state === 'NO_TRADE' && hy.atl === null,
    'the empty-history contract reads NO_TRADE with no low — never a made-up number');
  fs.rmSync(dir7, { recursive: true, force: true });

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${passed} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
