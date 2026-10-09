/**
 * engine-stale-price — a stop measured against a frozen price is not a stop.
 * Run: node test/engine-stale-price.test.js
 *
 * @test:characterization @test:regression @test:failure @test:unit @test:integration
 *
 * THE DEFECT, in execution-engine.js and afternoon-engine.js `_monitorPosition`:
 *
 *     let ltp = pos.currentPrice;
 *     try   { ...fetch the chain, set ltp... }
 *     catch (_) { ...use last known... }
 *
 * No timestamp, no age. When the chain call fails — dead feed, expired token,
 * rate limit — `ltp` stays at the last value that worked, for as long as the
 * outage lasts. `ltp <= pos.sl` is then compared against a frozen number and can
 * never become true. The position reports OPEN with a stable P&L while nothing
 * is measuring it. docs/135 §1 and stop-loss.js describe it; until this test
 * and its fix, nothing in an engine used stop-loss.js.
 *
 * CHARACTERIZATION FIRST: written to FAIL on the live code. The failure is the
 * evidence the defect is real, and the fix is not trusted until this passes.
 *
 * NOT claimed: performance, memory-leak, rollback, security.
 */
'use strict';
const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* PHASE 0 (2026-10-09): the engines persist equity to `./data/equity-<inst>.json`
   relative to the CWD. Run from the repo root, this suite closed a NIFTY trade in
   both engines and overwrote the operator's REAL data/equity-nifty.json and
   data/equity-nifty-afternoon.json (and their .bak) on every `npm test` — found
   by mtime bisection, docs/210 §6. The suite now runs inside a temp directory. */
{
  const fs = require('fs'), os = require('os');
  const cwd0 = process.cwd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stale-price-'));
  fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
  process.chdir(tmp);
  process.on('exit', () => { try { process.chdir(cwd0); fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} });
}

/* A clock the test controls. Both engines read Date.now() directly. */
const realNow = Date.now;
let clock = 1_800_000_000_000;
Date.now = () => clock;
process.on('exit', () => { Date.now = realNow; });

function harness(Engine, extra = {}) {
  let open = null;
  const closed = [];
  let chainFails = false;
  const live = {
    connected: true,
    getOptionChain: async () => { if (chainFails) throw new Error('feed down'); return chain(); },
    getNiftyOptionChain: async () => { if (chainFails) throw new Error('feed down'); return chain(); },
  };
  let quoted = 100;
  const chain = () => ({ strikes: [{ strike: 24000, ce: { ltp: quoted }, pe: { ltp: quoted } }] });
  const e = new Engine({
    live, broker: null,
    getPrice: () => 24010, getSignal: () => null, getOrbLevels: () => ({}), getVwap: () => null,
    getOpenPosition: () => open, setOpenPosition: (p) => { open = p; },
    pushClosedPosition: (p) => closed.push(p),
    incrementTrades: () => {}, getTradesToday: () => 0, getMaxTrades: () => 2,
    lotSize: 65, strikeInterval: 50, atmRound: 50, exchangeSegment: 'NSE_FNO', instrumentName: 'NIFTY',
    ...extra,
  });
  e.paperMode = true;
  open = {
    instrument: 'NIFTY', signal: 'CALL', type: 'CE', strike: 24000, quantity: 65, lots: 1,
    entryPrice: 100, currentPrice: 100, peakPrice: 100, deployed: 6500,
    sl: 90, movingStop: 90, trailAt: 200, trailLocked: false, lockedFloor: null,
    enteredAt: new Date(clock).toISOString(), status: 'OPEN',
  };
  return { e, live, closed, get open() { return open; }, setQuote: (q) => { quoted = q; }, fail: (v) => { chainFails = v; } };
}

(async () => {
  console.log('engine-stale-price\n');
  for (const file of ['execution-engine.js', 'afternoon-engine.js']) {
    console.log(`  ── ${file} ──`);
    const M = require(path.join(ROOT, file));
    const Engine = M.ExecutionEngine || M.AfternoonEngine || M;
    const h = harness(Engine);
    const quiet = { log() {}, warn() {}, error() {} };
    const origConsole = { log: console.log, warn: console.warn, error: console.error };
    Object.assign(console, quiet);
    try {
      /* 1. a healthy tick records WHEN the price was seen */
      await h.e._monitorPosition();
      ok(h.open && h.open.status !== 'PRICE_STALE', `${file}: a fresh tick is not stale`);
      ok(Number.isFinite(h.open.priceAt), `${file}: the position records the time its price was observed (priceAt)`);

      /* 2. the feed dies; the real price is now far below the stop, but the engine
            cannot see it. Time passes well beyond any sane freshness window. */
      h.fail(true);
      h.setQuote(50);                       // the world moved; the engine cannot see it
      clock += 5 * 60 * 1000;               // five minutes of failed polls
      await h.e._monitorPosition();
      clock += 60 * 1000;
      await h.e._monitorPosition();

      ok(h.open === null || h.open.status === 'PRICE_STALE',
        `${file}: after minutes without a price the position is NOT reported as a healthy OPEN — `
        + `it is PRICE_STALE or closed (got ${h.open ? h.open.status : 'closed'})`);
      if (h.open) {
        ok(h.open.priceStale === true && h.open.priceAgeMs >= 5 * 60 * 1000,
          `${file}: the staleness and its age are on the position (${h.open.priceAgeMs} ms)`);
      }

      /* 3. in PAPER mode a position that has been unobservable for longer than
            the paper exit window is closed, labelled, at the last known price —
            never silently carried as if a stop were protecting it. */
      clock += 10 * 60 * 1000;
      await h.e._monitorPosition();
      ok(h.open === null && h.closed.length === 1,
        `${file}: paper mode exits a position it cannot observe (closed ${h.closed.length})`);
      ok(h.closed.length && /FEED_STALE/.test(h.closed[0].exitReason),
        `${file}: and the exit reason says why: ${h.closed[0] && h.closed[0].exitReason}`);
    } finally {
      Object.assign(console, origConsole);
    }
  }
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error('\n✗ ' + (e.stack || e.message)); process.exit(1); });
