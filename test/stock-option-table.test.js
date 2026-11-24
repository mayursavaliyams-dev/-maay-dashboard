'use strict';
/**
 * stock-option-table + StockOptionsStore.restoreToday — all 210 chains, and a restart
 * that does not redefine "open".
 * Run: node test/stock-option-table.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary @test:integration
 *
 * THE THING THIS GUARDS
 *
 * Measured 2026-09-17 after three restarts: the 210-stock data lived only in memory,
 * so the table was empty for ~14 minutes after each, and POWERGRID's ATM call read
 * "since open -3.95%" — the same as "since the last sweep" — because the day's first
 * record was the first one after the restart. Restored from the archive, the same
 * contract read +5.80% since its 09:25 record. The sign was wrong.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SO = require(path.join(ROOT, 'stock-options.js'));
const T = require(path.join(ROOT, 'stock-option-table.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const chainAt = (spot, ceLtp, peLtp, iv, atm = 100) => ({ ok: true, expiry: '2026-09-29', rows: [90, 100, 110].map((k) => ({
  strike_price: k, underlying_spot_price: spot,
  call_options: { market_data: { ltp: k === atm ? ceLtp : 1, oi: 1000, prev_oi: 900, volume: 50, bid_price: (k === atm ? ceLtp : 1) - 0.1, ask_price: (k === atm ? ceLtp : 1) + 0.1 }, option_greeks: { iv, delta: 0.5 } },
  put_options: { market_data: { ltp: k === atm ? peLtp : 1, oi: 2000, prev_oi: 2100, volume: 40, bid_price: (k === atm ? peLtp : 1) - 0.1, ask_price: (k === atm ? peLtp : 1) + 0.1 }, option_greeks: { iv: iv + 2, delta: -0.5 } },
})) });

console.log('stock-option-table\n');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'so-table-'));
  const T0 = Date.parse('2026-09-17T03:55:00Z');   // 09:25 IST
  let clock = T0;
  let next = chainAt(100, 5, 4, 20);
  const chain = { getFull: async () => next };
  const universe = new Map([['AAA', { s: 'AAA', f: 1 }], ['BBB', { s: 'BBB', f: 1 }], ['CCC', { s: 'CCC', f: 1 }]]);
  const master = new Map([['AAA', { sector: 'Power', lot_size_current: 1900, fo_ban_today: 'N' }]]);

  /* ── §1 a day of sweeps, written to disk ─────────────────────────────────── */
  console.log('  §1 — restoreToday rebuilds latest and the day\'s first record');
  const a = new SO.StockOptionsStore({ chain, universe, master, dir: tmp, now: () => clock });
  await a.refresh('AAA');                                  // 09:25: CE 5
  clock = T0 + 60 * 60000; next = chainAt(100, 5.29, 3.31, 19.76);
  await a.refresh('AAA');                                  // 10:25: CE 5.29
  ok(a.dayFirst.get('AAA').ind.atmCeLtp.v === 5 && a.latest.get('AAA').ind.atmCeLtp.v === 5.29, 'the live store holds first 5 and latest 5.29');

  /* the restart */
  const b = new SO.StockOptionsStore({ chain, universe, master, dir: tmp, now: () => clock });
  ok(b.latest.size === 0, 'a fresh process starts with nothing in memory — the defect');
  const rs = b.restoreToday();
  ok(rs.lines === 2 && rs.restored === 2 && rs.symbols === 1 && rs.badLines === 0, 'restoreToday reads today\'s archive: 2 lines, 1 symbol');
  ok(b.dayFirst.get('AAA').ind.atmCeLtp.v === 5 && Number(b.dayFirst.get('AAA').at) === T0,
    'the day\'s first record is the 09:25 one again — a restart no longer redefines "open"');
  ok(b.latest.get('AAA').ind.atmCeLtp.v === 5.29 && b.latest.get('AAA').restored === true, 'latest is the 10:25 one, marked restored');
  const s0 = b.latest.get('AAA').strikes[1];
  /* CHANGED 2026-09-17: bid, ask and their queue quantities are now archived (option-flow
     needs them after a restart). Greeks now use appended columns; legacy rows below still read null. */
  ok(s0.k === 100 && s0.ce.ltp === 5.29 && s0.ce.oi === 1000 && s0.ce.bid === 5.19 && s0.ce.ask === 5.39 && s0.ce.delta === 0.5,
    'strikes are decoded from the compact columns, bid and ask included; supplied delta is preserved in its appended column');
  {
    /* a line written BEFORE the quote columns existed still restores, quotes null */
    const old = path.join(tmp, 'old'); fs.mkdirSync(old);
    const cols = ['k', 'ceLtp', 'ceOi', 'cePrevOi', 'ceVol', 'ceIv', 'peLtp', 'peOi', 'pePrevOi', 'peVol', 'peIv'];
    fs.writeFileSync(path.join(old, '2026-09-17.jsonl'), JSON.stringify({ v: 1, symbol: 'AAA', at: T0, day: '2026-09-17', ok: true,
      ind: { atmStrike: { v: 100 } }, strikeCols: cols, strikes: [[100, 5, 1000, 900, 50, 20, 4, 2000, 2100, 40, 22]] }) + '\n');
    const o = new SO.StockOptionsStore({ chain, universe, master, dir: old, now: () => clock });
    o.restoreToday();
    const os0 = o.latest.get('AAA').strikes[0];
    ok(os0.ce.ltp === 5 && os0.ce.bid === null && os0.ce.bidQty === null && os0.ce.delta === null && os0.ce.gamma === null && os0.ce.theta === null && os0.ce.vega === null,
      'a line in the OLD column layout still restores — its missing quote columns read null, never shifted into the wrong field');
  }
  ok(b.latest.get('AAA').master && b.latest.get('AAA').master.lot === 1900, 'the master context is re-attached from the lookup, not the archive');

  const since = T.row('AAA', b.latest.get('AAA'), b.dayFirst.get('AAA'), { now: clock });
  ok(since.sinceOpen.ce === 5.8 && since.sinceOpen.pe === -17.25 && since.sinceOpen.ivPts === -0.24,
    'since open is measured from 09:25: CE 5 → 5.29 = +5.8%, PE 4 → 3.31 = -17.25%, IV -0.24 points');

  /* a bad line is counted, not fatal */
  fs.appendFileSync(path.join(tmp, '2026-09-17.jsonl'), '{not json\n');
  const c = new SO.StockOptionsStore({ chain, universe, master, dir: tmp, now: () => clock });
  const rc = c.restoreToday();
  ok(rc.badLines === 1 && rc.restored === 2, 'an unreadable line is COUNTED and the rest still restore');
  const d = new SO.StockOptionsStore({ chain, universe, dir: path.join(tmp, 'nothing-here'), now: () => clock });
  ok(/no archive/.test(d.restoreToday().note || ''), 'no archive for today is said, not thrown');

  /* ── §2 rows ─────────────────────────────────────────────────────────────── */
  console.log('\n  §2 — one row per stock, gaps kept');
  const tab = T.table({ symbols: ['AAA', 'BBB', 'CCC'], latest: b.latest, dayFirst: b.dayFirst,
                        meetings: new Map([['AAA', { date: '2026-09-18', kind: 'FUND_RAISING' }]]), now: clock });
  ok(tab.total === 3 && tab.counts.FRESH === 1 && tab.counts.NOT_SWEPT === 2,
    'three symbols in, three rows out — a stock not swept is a NOT_SWEPT row, never missing');
  const r = tab.rows[0];
  ok(r.straddle === 8.6 && r.straddlePct === 8.6 && r.atmStrike === 100 && r.pcrOi === 2 && r.dte === 12,
    'the row carries the ATM straddle (5.29 + 3.31), its % of spot, PCR and days to expiry');
  ok(r.meeting && r.meeting.date === '2026-09-18' && r.lot === 1900 && r.sector === 'Power', 'and the scheduled meeting, lot and sector beside the chain');
  ok(tab.rows[1].atmIv === undefined && tab.rows[1].why && /not swept/.test(tab.rows[1].why), 'a NOT_SWEPT row states why and carries no invented numbers');

  const stale = T.row('AAA', b.latest.get('AAA'), b.dayFirst.get('AAA'), { now: clock + 45 * 60000, staleMin: 30 });
  ok(stale.state === 'STALE' && stale.ageMin === 45, 'a record older than the stale limit says STALE with its age');

  const failed = T.row('BBB', { symbol: 'BBB', at: clock, ok: false, reason: 'HTTP_429', ind: null }, null, { now: clock });
  ok(failed.state === 'FAILED' && failed.why === 'HTTP_429', 'a failed chain is FAILED with the broker\'s reason');

  /* a strike roll */
  clock = T0 + 90 * 60000; next = chainAt(108, 4, 6, 21, 110);
  await a.refresh('AAA');
  const rolled = T.row('AAA', a.latest.get('AAA'), a.dayFirst.get('AAA'), { now: clock });
  /* CHANGED 2026-09-17 with the live count: 83 of 210 stocks had rolled by 10:37 and
     all read blank. The first record holds every strike, so the new ATM strike is
     compared with ITS OWN first price — the same contract, never a different one. */
  ok(rolled.sinceOpen.ce === 300 && rolled.sinceOpen.pe === 500 && /strike 110's own first price — the ATM moved from 100/.test(rolled.sinceOpen.basis),
    'when the ATM rolls 100 → 110, strike 110 is compared with its OWN first price (CE 1 → 4 = +300%), and the row says the ATM moved');
  const noTrade = { ...a.dayFirst.get('AAA'), strikes: a.dayFirst.get('AAA').strikes.map((s) => (s.k === 110 ? { ...s, ce: { ...s.ce, ltp: 0 }, pe: { ...s.pe, ltp: 0 } } : s)) };
  const blank = T.row('AAA', a.latest.get('AAA'), noTrade, { now: clock });
  ok(blank.sinceOpen.ce === null && /had not traded at the first record/.test(blank.sinceOpen.why),
    'and when that strike had not traded at the first record (LTP 0) it stays blank WITH the reason — 0 is not a price');
  const missing = { ...a.dayFirst.get('AAA'), strikes: a.dayFirst.get('AAA').strikes.filter((s) => s.k !== 110) };
  ok(T.row('AAA', a.latest.get('AAA'), missing, { now: clock }).sinceOpen.why.includes('was not in the first record'),
    'or when the strike was not listed at all');

  const one = T.row('CCC', a.latest.get('AAA'), a.latest.get('AAA'), { now: clock });
  ok(one.sinceOpen.ce === null && /only one record/.test(one.sinceOpen.why), 'with a single record today there is no since-open, and it says so');

  /* ── §3 the chain view ───────────────────────────────────────────────────── */
  console.log('\n  §3 — one stock, strike by strike');
  const ch = T.chainOf(b.latest.get('AAA'));
  ok(ch.strikes.length === 3 && ch.strikes[1].ce.oiChg === 100 && ch.strikes[1].pe.oiChg === -100 && ch.atmStrike === 100,
    'every strike with CE and PE LTP, OI, OI change against the vendor\'s prev OI, volume and IV');
  ok(/restored from today's archive/.test(ch.note), 'a restored chain identifies archive provenance without claiming fresh quotes');
  ok(T.chainOf(null) === null && T.chainOf({ ok: false }) === null, 'no record or a failed one gives no chain — not an empty chain');

  /* ── §4 wiring ───────────────────────────────────────────────────────────── */
  console.log('\n  §4 — wired');
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/_soStore\.restoreToday\(\)/.test(server), 'server.js restores today\'s records at boot');
  ok(/app\.get\('\/api\/stock-options\/table'/.test(server) && /app\.get\('\/api\/stock-options\/chain'/.test(server), 'the table and chain routes exist');
  const rail = fs.readFileSync(path.join(ROOT, 'public', 'js', 'rail.js'), 'utf8');
  ok(/\/option-chains\.html/.test(rail) && fs.existsSync(path.join(ROOT, 'public', 'option-chains.html')), 'the page exists and the rail lists it');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
