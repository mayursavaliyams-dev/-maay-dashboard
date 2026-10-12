'use strict';
/**
 * T87 — SENSEX GET /api/position prices the paper stop from the Dhan SENSEX chain the bot already holds
 * (live.peekChain, no fetch), never from the Sensibull fetcher ("last market close"). docs/228 "T87".
 *
 * STAGE 1 (characterization, run 2026-10-12 21:53 IST on the UNFIXED code, 10 assertions passed;
 *   kept in backups/T87_2026-10-12/sensex-position-t87.characterization.test.js + characterization-before.txt)
 *   WAS: the stop moved on the Sensibull LTP (a string), peekChain was never called, the vendor age was never
 *   checked (priceAgeMs 0, stale:false, source 'sensibull-last-close').
 * STAGE 2 (this file): fresh Dhan price (<= 60 s) moves the stop exactly as before; stale / undated / missing /
 *   no-cache connector → stop NOT moved, stale:true / PRICE_STALE (T32 contract); Sensibull is never consulted.
 *
 * The route is sliced out of the real server.js and run with stub dependencies (no boot, no engines, no broker).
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
  const a = src.indexOf(start); if (a < 0) throw new Error(`marker not found: ${start}`);
  const b = src.indexOf(end, a + start.length); if (b < 0) throw new Error(`end marker not found: ${end}`);
  return src.slice(a, b);
}
function fakeRes() { const r = { code: 200, body: null }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; }
const quiet = (fn) => async () => { const l = console.log, w = console.warn; console.log = () => {}; console.warn = () => {}; try { await fn(); } finally { console.log = l; console.warn = w; } };

const STOP_FN = slice(SERVER, 'function updateAutomaticMovingStop(', '// Enter paper position');
const ROUTE = slice(SERVER, 'app.get("/api/position"', '// Manual price update (for paper trades');
const STRIKES = [{ strike: 80000, ce: { ltp: 300 }, pe: { ltp: 55 } }];

/* chain: 'none' → peekChain returns null; 'nopeek' → connector without peekChain; else {ageMs, at, strikes} */
function route(position, chain = {}) {
  const calls = { sensibull: 0, livePrice: 0, peek: 0, notes: [] };
  const handlers = {};
  const app = { get: (p, ...f) => { handlers[p] = f[f.length - 1]; } };
  const now = Date.now();
  let live;
  if (chain === 'nopeek') live = {};
  else live = { peekChain: (inst) => {
    calls.peek++; calls.inst = inst;
    if (chain === 'none') return null;
    if (chain.throws) throw new Error('cache broken');
    return { at: 'at' in chain ? chain.at : now - (chain.ageMs || 0), data: { source: 'dhan', strikes: chain.strikes || STRIKES } };
  } };
  const deps = {
    openPosition: position, closedPositions: [], live, CONNECTOR_NAME: chain === 'nopeek' ? 'free' : 'dhan',
    // Sensibull + quote stubs: must NEVER be called by the route (T87)
    getChainAroundATM: async () => { calls.sensibull++; return { strikes: [{ strike: 80000, ce: { ltp: '999' }, pe: { ltp: '999' } }] }; },
    getLivePrice: async () => { calls.livePrice++; return 80000; },
    getMarketSession: () => ({ inMarketHours: true, status: 'OPEN' }),
    _noteCatch: (tag) => calls.notes.push(tag),
    SL_PCT: 0.35, TRAIL_MULT: 1.5, TRAIL_LOCK: 0.5, TARGET_MULT: 2.5,
  };
  const names = Object.keys(deps);
  // eslint-disable-next-line no-new-func
  new Function('app', ...names, `${STOP_FN}\n${ROUTE}`)(app, ...names.map((k) => deps[k]));
  return { h: handlers['/api/position'], calls, now };
}
const openPos = (x = {}) => ({ type: 'CE', strike: 80000, entryPrice: 100, currentPrice: 260, peakPrice: 260,
  sl: 65, trailLocked: true, lockedFloor: 180, movingStop: 180, ...x });
async function call(pos, chain) { const r = route(pos, chain); const res = fakeRes(); await r.h({ query: {} }, res); return { r, res, body: res.body }; }
function assertNotMoved(pos, body, why) {
  eq(body.stale, true, `${why}: stale`); eq(body.status, 'PRICE_STALE', `${why}: status`);
  eq(pos.peakPrice, 260, `${why}: peak not ratcheted`); eq(pos.lockedFloor, 180, `${why}: floor not moved`);
  eq(pos.movingStop, 180, `${why}: moving stop not moved`); eq(body.currentPrice, 260, `${why}: stored price shown`);
  ok(/stop was NOT moved/.test(body.staleReason), `${why}: staleReason says the stop was not moved`);
  eq(body.source, 'dhan-chain', `${why}: source`);
}

t('fresh Dhan price (10 s old) moves the stop exactly as before; real age reported; priceAt = chainAt', quiet(async () => {
  const pos = openPos();
  const { r, body } = await call(pos, { ageMs: 10000 });
  eq(r.calls.inst, 'SENSEX', 'reads the SENSEX chain');
  eq(body.stale, false); eq(body.currentPrice, 300, 'numeric Dhan LTP'); eq(body.source, 'dhan-chain'); eq(body.fetched, false);
  eq(pos.peakPrice, 300); ok(pos.lockedFloor > 180, `floor ratchets on a fresh price (${pos.lockedFloor})`);
  eq(pos.lockedFloor, 100 + (300 - 100) * 0.5, 'same floor arithmetic as the Sensibull-driven version');
  ok(body.priceAgeMs >= 10000 && body.priceAgeMs < 15000, `priceAgeMs ${body.priceAgeMs}`);
  eq(pos.priceAt, r.now - 10000, 'priceAt = when the price arrived from the broker');
  eq(body.lastGoodPriceAt, new Date(r.now - 10000).toISOString());
  eq(body.status, 'TARGET_HIT', '300/100 = 3x >= 2.5x, same decision as before on the same price'); eq(pos.lastPriceError, null);
}));
t('PE position reads the PE leg', quiet(async () => {
  const pos = openPos({ type: 'PE', entryPrice: 50, currentPrice: 50, peakPrice: 50, sl: 32.5, trailLocked: false, lockedFloor: null, movingStop: 32.5 });
  const { body } = await call(pos, { ageMs: 1000 });
  eq(body.stale, false); eq(body.currentPrice, 55); eq(pos.peakPrice, 55);
}));
t('boundary: 59 s fresh, 61 s stale (limit 60 s)', quiet(async () => {
  const p1 = openPos(); const a = await call(p1, { ageMs: 59000 }); eq(a.body.stale, false); eq(p1.peakPrice, 300);
  const p2 = openPos(); const b = await call(p2, { ageMs: 61000 });
  assertNotMoved(p2, b.body, '61 s'); ok(/61 s old/.test(p2.lastPriceError), p2.lastPriceError); eq(b.body.maxAgeSec, 60);
  ok(b.body.chainAgeSec >= 61 && b.body.chainAgeSec < 66, `chainAgeSec ${b.body.chainAgeSec}`);
}));
t('stale chain (10 min, e.g. after the close) → stop NOT moved, age of the last GOOD price reported', quiet(async () => {
  const at = Date.now() - 90000;
  const pos = openPos({ currentPrice: 260, priceAt: at });
  const { body } = await call(pos, { ageMs: 600000 });
  assertNotMoved(pos, body, '10 min');
  ok(body.priceAgeMs >= 90000 && body.priceAgeMs < 120000, `age ${body.priceAgeMs}`);
  eq(pos.priceAt, at, 'priceAt not re-stamped');
}));
t('no chain held → stop NOT moved; priceAgeMs null when never priced', quiet(async () => {
  const pos = openPos();
  const { body } = await call(pos, 'none');
  assertNotMoved(pos, body, 'no chain'); eq(body.priceAgeMs, null); eq(body.chainAt, null); eq(body.chainAgeSec, null);
  ok(/no SENSEX chain held/.test(pos.lastPriceError), pos.lastPriceError);
}));
t('undated chain → stop NOT moved', quiet(async () => {
  for (const at of [undefined, null, 0, 'x']) {
    const pos = openPos();
    const { body } = await call(pos, { at });
    assertNotMoved(pos, body, `at=${at}`); ok(/no arrival time/.test(pos.lastPriceError), pos.lastPriceError);
  }
}));
t('connector without a chain cache → stop NOT moved', quiet(async () => {
  const pos = openPos();
  const { body } = await call(pos, 'nopeek');
  assertNotMoved(pos, body, 'no peekChain'); ok(/connector free/.test(pos.lastPriceError), pos.lastPriceError);
}));
t('strike missing / LTP 0 / LTP null in a fresh chain → stop NOT moved', quiet(async () => {
  for (const strikes of [[{ strike: 1, ce: { ltp: 1 }, pe: { ltp: 1 } }], [{ strike: 80000, ce: { ltp: 0 }, pe: { ltp: 0 } }],
    [{ strike: 80000, ce: { ltp: null }, pe: {} }], [{ strike: 80000 }]]) {
    const pos = openPos();
    const { body } = await call(pos, { ageMs: 1000, strikes });
    assertNotMoved(pos, body, JSON.stringify(strikes));
  }
}));
t('peekChain throws → counted catch, stop NOT moved', quiet(async () => {
  const pos = openPos();
  const { r, body } = await call(pos, { throws: true });
  assertNotMoved(pos, body, 'throws'); eq(r.calls.notes.length, 1, 'catch counted, not silent'); ok(/cache broken/.test(pos.lastPriceError));
}));
t('Sensibull is NEVER consulted (fresh, stale, missing) and no quote call is made', quiet(async () => {
  for (const chain of [{ ageMs: 1000 }, { ageMs: 600000 }, 'none', 'nopeek', { throws: true }]) {
    const { r } = await call(openPos(), chain);
    eq(r.calls.sensibull, 0, `Sensibull not called (${JSON.stringify(chain)})`);
    eq(r.calls.livePrice, 0, `no SENSEX quote read (${JSON.stringify(chain)})`);
  }
  ok(!/getChainAroundATM|getLivePrice|sensibull-last-close/.test(ROUTE), 'the route source names no Sensibull reader or label');
  const code = ROUTE.slice(0, ROUTE.indexOf('updateAutomaticMovingStop(')).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(!/\bawait\b/.test(code),'no await before the stop move: cache read only, 0 broker calls');
}));
t('no open position → open:false (unchanged)', async () => {
  const { body } = await call(null, { ageMs: 0 });
  eq(body.open, false);
});

(async () => {
  for (const [name, fn] of pending) {
    try { await fn(); console.log(`  ✓ ${name}`); } catch (e) { failures++; console.log(`  ✗ ${name}\n      ${e && e.message}`); }
  }
  console.log(failures ? `\nFAIL — ${failures} failing` : `\n${n} assertions passed`);
  if (failures) process.exit(1);
})();
