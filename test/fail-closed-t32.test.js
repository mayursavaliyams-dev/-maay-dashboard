'use strict';
/**
 * T32 — SENSEX GET /api/position: the stop moved on a stale price (twin of T11 item 4). docs/228 "T32".
 *
 * STAGE 1 (characterization, run 2026-10-11 22:18 IST on the UNFIXED code, 11 assertions passed;
 *   kept in backups/loop-2215_2026-10-11/fail-closed-t32.characterization.test.js + t32-characterization-run.txt)
 *   WAS: on a failed LTP read the stored price (400) was used, peak ratcheted 260 -> 400, the locked
 *   floor rose above 180, and the response had no stale flag. Strike missing / LTP 0 behaved the same.
 * STAGE 2 (this file) asserts the fail-closed behaviour, and that a fresh LTP still moves the stop.
 *
 * The route is sliced out of the real server.js and run with stub dependencies (no boot, no engines).
 *
 * @test:characterization @test:failure @test:regression @test:unit
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SERVER = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
let n = 0, failures = 0;
const pending = [];
const t = (name, fn) => pending.push([name, fn]);
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const ok = (c, m) => { n++; assert.ok(c, m); };

function slice(src, start, end) {
  const a = src.indexOf(start);
  if (a < 0) throw new Error(`marker not found: ${start}`);
  const b = src.indexOf(end, a + start.length);
  if (b < 0) throw new Error(`end marker not found: ${end}`);
  return src.slice(a, b);
}
const noteCatch = Object.assign((tag) => { noteCatch.tags.push(tag); }, { tags: [] });
function quietly(fn) {
  return async () => {
    const l = console.log, w = console.warn;
    console.log = () => {}; console.warn = () => {};
    try { await fn(); } finally { console.log = l; console.warn = w; }
  };
}
function fakeRes() {
  const r = { code: 200, body: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

const STOP_FN = slice(SERVER, 'function updateAutomaticMovingStop(', '// Enter paper position');
const ROUTE = slice(SERVER, 'app.get("/api/position"', '// Manual price update (for paper trades');
function route(position, { ltpFails = false, strikes = null } = {}) {
  const handlers = {};
  const app = { get: (p, ...f) => { handlers[p] = f[f.length - 1]; } };
  const deps = {
    openPosition: position, closedPositions: [],
    /* T87 (docs/228 T87): the route reads the Dhan SENSEX chain the bot holds (live.peekChain), not Sensibull */
    live: { peekChain: () => { if (ltpFails) throw new Error('chain down'); return { at: Date.now(), data: { strikes: strikes || [{ strike: 80000, ce: { ltp: 300 }, pe: { ltp: 50 } }] } }; } },
    CONNECTOR_NAME: 'dhan',
    getMarketSession: () => ({ inMarketHours: true, status: 'OPEN' }),
    _noteCatch: noteCatch,
    SL_PCT: 0.35, TRAIL_MULT: 1.5, TRAIL_LOCK: 0.5, TARGET_MULT: 2.5,
  };
  const names = Object.keys(deps);
  // eslint-disable-next-line no-new-func
  new Function('app', ...names, `${STOP_FN}\n${ROUTE}`)(app, ...names.map((k) => deps[k]));
  return handlers['/api/position'];
}
const openPos = (x = {}) => ({ type: 'CE', strike: 80000, entryPrice: 100, currentPrice: 260, peakPrice: 260,
  sl: 65, trailLocked: true, lockedFloor: 180, movingStop: 180, ...x });

t('T32 FIX: LTP read throws -> stop NOT moved, stale:true, PRICE_STALE, age of last good price', quietly(async () => {
  const at = Date.now() - 90000;
  const pos = openPos({ currentPrice: 400, priceAt: at });
  const res = fakeRes();
  noteCatch.tags.length = 0;
  await route(pos, { ltpFails: true })({ query: {} }, res);
  eq(res.body.stale, true); eq(res.body.status, 'PRICE_STALE');
  ok(res.body.priceAgeMs >= 90000 && res.body.priceAgeMs < 120000, `age ${res.body.priceAgeMs}`);
  eq(res.body.lastGoodPriceAt, new Date(at).toISOString());
  eq(pos.peakPrice, 260, 'peak not ratcheted on a stale price');
  eq(pos.lockedFloor, 180, 'floor not moved'); eq(pos.movingStop, 180, 'moving stop not moved');
  eq(res.body.currentPrice, 400, 'stored price shown, labelled stale');
  eq(pos.priceAt, at, 'priceAt not re-stamped on a failed read');
  ok(/chain down/.test(pos.lastPriceError));
  ok(/stop was NOT moved/.test(res.body.staleReason));
  eq(noteCatch.tags.length, 1, 'the catch is counted, not silent');
}));
t('T32 FIX: never priced -> priceAgeMs null (unknown age, not 0), lastGoodPriceAt null', quietly(async () => {
  const res = fakeRes();
  await route(openPos(), { ltpFails: true })({ query: {} }, res);
  eq(res.body.stale, true); eq(res.body.priceAgeMs, null); eq(res.body.lastGoodPriceAt, null);
}));
t('T32 FIX: strike missing / LTP 0 is a failed read too', quietly(async () => {
  for (const strikes of [[{ strike: 1, ce: { ltp: 1 }, pe: { ltp: 1 } }], [{ strike: 80000, ce: { ltp: 0 }, pe: { ltp: 0 } }]]) {
    const pos = openPos({ currentPrice: 400 });
    const res = fakeRes();
    await route(pos, { strikes })({ query: {} }, res);
    eq(res.body.stale, true); eq(res.body.status, 'PRICE_STALE'); eq(pos.peakPrice, 260); eq(pos.lockedFloor, 180);
  }
}));
t('T32 UNCHANGED: fresh LTP moves the stop as before, stale:false, priceAt stamped', quietly(async () => {
  const pos = openPos();
  const res = fakeRes();
  await route(pos)({ query: {} }, res);
  eq(res.body.stale, false); ok(res.body.priceAgeMs >= 0 && res.body.priceAgeMs < 5000, 'T87: real chain age'); eq(res.body.currentPrice, 300);
  eq(pos.peakPrice, 300); ok(pos.lockedFloor > 180, 'floor ratchets on a fresh price');
  ok(typeof pos.priceAt === 'number'); eq(pos.lastPriceError, null);
}));
t('T32 UNCHANGED: no open position -> open:false', async () => {
  const res = fakeRes();
  await route(null)({ query: {} }, res);
  eq(res.body.open, false);
});

(async () => {
  for (const [name, fn] of pending) {
    try { await fn(); console.log(`  ✓ ${name}`); }
    catch (e) { failures++; console.log(`  ✗ ${name}\n      ${e && e.message}`); }
  }
  console.log(failures ? `\nFAIL — ${failures} failing` : `\n${n} assertions passed`);
  if (failures) process.exit(1);
})();
