'use strict';
/**
 * buylow-engine — one lot, at a low, on a trail. PAPER.
 * Run: node test/buylow-engine.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT THIS ENGINE IS
 *
 * The owner asked for it after seeing the measurement, which is their call. The
 * measurement travels with it rather than being quietly dropped:
 * `bt-buylow-trail.js` ran this exact rule over 38 days and 4.29M one-minute
 * candles and got **-36.4 per trade over 5,681 trades, PF 0.92** (docs/123).
 *
 * So this is a FORWARD TEST of a rule with a known negative expectation, and the
 * assertions below are about the three things that makes necessary:
 *
 *   1. it cannot place a real order, and the absence is asserted, not trusted
 *   2. it cannot run away — one lot, a daily trade cap, a daily loss cap
 *   3. it reports its own verdict against the backtest, and refuses one on a
 *      sample too small to carry it
 *
 * Plus the fossil guard from docs/124, built in here from the start rather than
 * added after 37 fabricated rows.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BuyLowEngine = require(path.join(ROOT, 'buylow-engine.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'buylow-'));
let seq = 0;
const engine = (cfg = {}) => {
  seq++;
  process.env.BUYLOW_OPEN_FILE = path.join(TMP, `open-${seq}.json`);
  process.env.BUYLOW_TRADES_FILE = path.join(TMP, `trades-${seq}.json`);
  return new BuyLowEngine({ enabled: true, ...cfg });
};

/* A chain around 23450 with one leg we drive by hand. */
const chain = (ceLtp, extra = []) => ({
  spot: 23450, atm: 23450,
  rows: [
    { strike: 23400, ce: { ltp: 200 }, pe: { ltp: 40 } },
    { strike: 23450, ce: { ltp: ceLtp }, pe: { ltp: 50 } },
    { strike: 23500, ce: { ltp: 90 }, pe: { ltp: 70 } },
    ...extra,
  ],
});

/* Pin the clock AND the day. Pinning only the clock is not enough: the first
   update() calls _resetIfNewDay, which wipes _tradesToday and _closedToday
   because _day starts null — so a cap seeded before the first tick was being
   cleared by the engine before the assertion could see it. The fixture was
   wrong, not the cap. */
const atMins = (e, mins) => {
  e._ist = () => ({ date: '2026-09-09', mins });
  e._day = '2026-09-09';
};

console.log('buylow-engine\n');

/* ── §1 — it cannot place a real order ─────────────────────────────────────*/
console.log('  §1 — PAPER, asserted rather than trusted');

const src = fs.readFileSync(path.join(ROOT, 'buylow-engine.js'), 'utf8');
const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

ok(!/placeOrder|broker|upstox|dhan|executeOrder/i.test(code),
  'the module imports no broker and calls no order function — a forward test of a rule measured '
  + 'to lose must not be one config flag away from real money');
ok(/mode: 'PAPER'/.test(code) && !/mode:\s*\w+\s*\?/.test(code),
  "`mode` is the literal string 'PAPER' with no branch that could change it");
ok(engine().status().mode === 'PAPER', 'and status() reports PAPER');
ok(/BUYLOW_ENGINE_ENABLED \?\? 'false'/.test(code),
  'it defaults OFF — an engine with a measured negative expectation does not turn itself on '
  + 'because it was merged');

/* ── §2 — one lot, and caps that hold ──────────────────────────────────────*/
console.log('\n  §2 — it cannot run away');

{
  const e = engine();
  ok(e.qty === 1 && e.status().qty === 1, 'exactly one lot');
  ok(/not configurable upward/.test(e.status().lots),
    'and the status says the size is not meant to grow — the point of a negative-expectation '
    + 'forward test is that it costs the least the instrument allows');

  const e2 = engine({ maxTradesPerDay: 2 });
  atMins(e2, 600);
  e2._tradesToday = 2;
  e2.update('NIFTY', chain(100));
  ok(e2.status().skips['daily-trade-cap'] === 1,
    'the daily trade cap stops entries and COUNTS the refusal — the backtest fired 138 times a '
    + 'day, which at -36 a trade is a ledger nobody reads');

  const e3 = engine({ maxDailyLoss: 500 });
  atMins(e3, 600);
  e3._closedToday = [{ pnl: -600 }];
  e3.update('NIFTY', chain(100));
  ok(e3.status().skips['daily-loss-cap'] === 1, 'and so does the daily loss cap');

  const e4 = engine();
  atMins(e4, 15 * 60 + 5);
  e4.update('NIFTY', chain(100));
  ok(e4.status().skips['after-entry-cutoff'] === 1, 'no new entry after 15:00 IST');
}

/* ── §3 — the rule, end to end ─────────────────────────────────────────────*/
console.log('\n  §3 — a low, a confirmed turn, a trail, a close');

{
  const e = engine({ lookback: 5, trailPct: 20, armAtPct: 20, hardStopPct: 25 });
  atMins(e, 600);
  /* Falling, then the low, then the confirming tick up. */
  for (const p of [120, 118, 116, 114, 112, 110]) e.update('NIFTY', chain(p));
  ok(e.status().open.length === 0, 'a leg that only falls opens nothing — no confirmed turn');

  e.update('NIFTY', chain(115));            // up from 110 → the turn
  const st = e.status();
  ok(st.open.length === 1 && st.open[0].strike === 23450 && st.open[0].entry === 115,
    'the confirmed turn opens ONE position at the confirming price, not at the low — nobody gets the low');
  ok(st.open[0].lot === 65 && st.open[0].lotSource === 'instrument-registry',
    'sized from the instrument registry, never a hardcoded lot');
  ok(st.caps.tradesToday === 1, 'and it counts against the daily cap');

  /* Rise to arm the trail, then fall through it. */
  e.update('NIFTY', chain(140));            // +21.7% → armed
  ok(e.status().open[0].armed === true, 'the trail arms once the position is +20%');
  e.update('NIFTY', chain(200));            // peak 200
  e.update('NIFTY', chain(155));            // 200 * 0.8 = 160 → below → TRAIL
  const done = e.status();
  ok(done.open.length === 0 && done.live.n === 1, 'and a fall through the trail closes it');
  ok(done.live.net > 0, 'this one is a winner: entered 115, trailed out around 160');
}

{
  const e = engine({ lookback: 5, hardStopPct: 25 });
  atMins(e, 600);
  for (const p of [120, 118, 116, 114, 112, 110]) e.update('NIFTY', chain(p));
  e.update('NIFTY', chain(115));
  e.update('NIFTY', chain(80));             // 115 * 0.75 = 86.25 → hard stop
  const st = e.status();
  ok(st.live.n === 1 && st.live.net < 0, 'an unarmed position stops out at the hard stop, at a loss');
  ok(st.open.length === 0, 'and is no longer open');
}

/* ── §4 — costs are real, and absence is not zero ──────────────────────────*/
console.log('\n  §4 — the arithmetic');

{
  const e = engine({ lookback: 5 });
  atMins(e, 600);
  for (const p of [120, 118, 116, 114, 112, 110]) e.update('NIFTY', chain(p));
  e.update('NIFTY', chain(115));
  e.update('NIFTY', chain(80));
  const t = e._allTrades[0];
  ok(t.charges > 0 && t.pnl === Math.round((t.gross - t.charges) * 100) / 100,
    'every trade carries real round-trip charges and pnl is gross minus them');
  ok(t.mode === 'PAPER' && t.rule.includes('trail'),
    'and records the rule it was taken under, so a later parameter change is visible in the ledger');
}

{
  const e = engine({ lookback: 5 });
  atMins(e, 600);
  for (const p of [120, 118, 116, 114, 112, 110]) e.update('NIFTY', chain(p));
  e.update('NIFTY', chain(115));
  /* The leg goes quoteless. Not a price of zero. */
  e.update('NIFTY', { spot: 23450, atm: 23450,
    rows: [{ strike: 23450, ce: { ltp: null }, pe: { ltp: 50 } }] });
  ok(e.status().open.length === 1 && e.status().skips['no-quote-on-open-position'] === 1,
    'an open position whose leg has NO quote is left alone — a null read as 0 would close it at '
    + 'a 100% loss and write that number to the ledger');
}

/* ── §5 — the fossil guard, from docs/124 ──────────────────────────────────*/
console.log('\n  §5 — a position the market no longer quotes');

{
  const e = engine();
  atMins(e, 600);
  e._open.set('NIFTY', { inst: 'NIFTY', type: 'CE', strike: 24000, entry: 100, last: 100,
                         peak: 100, qty: 1, lot: 65, armed: false, mode: 'PAPER' });
  const before = e._allTrades.length;
  e.update('NIFTY', chain(100));
  const st = e.status();
  ok(st.orphans.length === 1 && st.orphans[0].strike === 24000,
    'a position whose strike is not in the live chain is QUARANTINED');
  ok(e._allTrades.length === before,
    'and NOTHING is written to the ledger — the 37 fabricated rows in docs/124 were exactly such '
    + 'writes, and auto-closing a fossil is the same act with a tidier name');
  ok(e._open.has('NIFTY'), 'the position is held, not discarded — the evidence a human needs stays');

  e.update('NIFTY', chain(100, [{ strike: 24000, ce: { ltp: 10 }, pe: { ltp: 300 } }]));
  ok(e.status().orphans.length === 0,
    'and released when a chain containing it arrives — the quarantine is re-evaluated, not latched');
}

/* ── §6 — it reports its own verdict, and refuses a premature one ──────────*/
console.log('\n  §6 — live paper against the backtest');

{
  const e = engine();
  ok(e.status().vsBacktest.status === 'NO_TRADES'
    && /is no evidence/.test(e.status().vsBacktest.note),
    'with no trades it says so — not agreement with the backtest, and not disagreement');

  const few = engine();
  few._allTrades = Array.from({ length: 10 }, () => ({ pnl: -30, charges: 50 }));
  ok(few.status().vsBacktest.status === 'TOO_FEW',
    'at 10 trades NO comparison is published — a run of luck and a real difference look identical');
  ok(/minimum 30/.test(few.status().vsBacktest.note), 'and it names the threshold');

  const many = engine();
  many._allTrades = Array.from({ length: 40 }, () => ({ pnl: -34, charges: 50 }));
  const v = many.status().vsBacktest;
  ok(v.status === 'COMPARABLE' && Math.abs(v.diffPerTrade) < 15 && /as measured it loses/.test(v.note),
    'at 40 trades near -36 it reports AGREEMENT with the backtest — and that agreement is a loss');

  const surprising = engine();
  surprising._allTrades = Array.from({ length: 40 }, () => ({ pnl: 200, charges: 50 }));
  ok(/DISAGREES/.test(surprising.status().vsBacktest.note)
    && /surprising direction/.test(surprising.status().vsBacktest.note),
    'and a live result far BETTER than the backtest is flagged as the surprising direction — the '
    + 'backtest models no spread, which can only make live worse');
}

ok(/MEASURED to lose/.test(engine().status().warning),
  'and every status read carries the measured expectation, so nothing can present this engine as '
  + 'an edge by omission');

/* ── §7 — the wiring ───────────────────────────────────────────────────────*/
console.log('\n  §7 — wired, killable, and off by default');

const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const scode = server.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

ok(/buylowEngine\.update\('NIFTY'/.test(scode), 'the live chain feeds it');
ok(/if \(buylowEngine\.enabled\)\s+buylowEngine\.update/.test(scode),
  'only when enabled — a disabled engine does no work per tick');
/* THE SWITCH REACHES THE ENGINE. (2026-09-15) Measured on 2026-09-11: the
   override file said BUYLOW_ENGINE_ENABLED true, the toggle rendered ON, and
   the engine was constructed with `{}` and read by no boot path — the only
   engine in the system with that defect. Both ledgers had never been created.
   "Automatic, no start or stop" is exactly this line. */
ok(/new BuyLowEngine\(\{ enabled: _strangleCfg\.BUYLOW_ENGINE_ENABLED \}\)/.test(scode),
  'the constructor receives the persisted switch, like gamma-blast and trend-ride');
ok(/_cfgOverrides\?\.BUYLOW_ENGINE_ENABLED === 'boolean'\) buylowEngine\.enabled = _cfgOverrides\.BUYLOW_ENGINE_ENABLED/.test(scode),
  'and the boot-apply block re-applies it after env-based init, so a restart never silently turns it off');
ok(/halt\('buylow'/.test(scode),
  'the kill switch reaches it — an engine the panic button cannot stop is not an engine, it is a risk');
ok(/app\.get\('\/api\/buylow\/status'/.test(scode) && /app\.post\('\/api\/buylow\/enable'/.test(scode),
  'status and enable routes exist');
ok(/warning: st\.warning/.test(scode),
  'and the enable response returns the measured expectation, so it cannot be switched on without '
  + 'the number coming back in the same payload');
ok(!/\b_readOverrides\b\s*\(/.test(scode) && !/\b_writeOverrides\b\s*\(/.test(scode),
  'no call to _readOverrides/_writeOverrides — the first version of the enable route called two '
  + 'helpers that do not exist in server.js, which would have thrown the moment it was opened');

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} assertions passed`);
