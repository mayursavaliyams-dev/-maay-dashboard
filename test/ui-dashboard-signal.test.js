/**
 * ui-dashboard-signal — dashboard signal orb: /api/signal is SENSEX only BY DESIGN (T216, docs/233 §T216 + §T216 final).
 * Run: node test/ui-dashboard-signal.test.js
 *
 * @test:unit
 *
 * S1 (T178) refuses /api/signal?inst=<not SENSEX> with 400 SENSEX_ONLY; owner 2026-10-14: that is intended
 * (config/signal-routes.json: uiText "Signal: SENSEX only (by design)", otherIndex NIFTY → /api/signal/nifty,
 * BANKNIFTY → null). The page:
 *   1. asks /api/signal only for SENSEX (never a console 400);
 *   2. other index → the owner text, exactly (the payload's `message` when byDesign is true);
 *   3. a route in `use` for the index is followed (NIFTY → /api/signal/nifty?track=0) and its plan shown normally;
 *      null / HTTP error / no plan → the by-design text and "—" numbers, through dashCatch (no console error).
 * Sections 2-3 run the page's own loadPositioning() in a vm with a fake DOM and a fake fetch.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m + ' — got ' + JSON.stringify(a)); console.log('  ✓ ' + m); pass++; };
console.log('ui-dashboard-signal (signal orb = SENSEX only, by design; NIFTY follows /api/signal/nifty)');

const ROOT = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(ROOT, 'public', 'dashboard.html'), 'utf8');
const OWNER = 'Signal: SENSEX only (by design)';

// ── 1. source rules ──────────────────────────────────────────────────────────
ok(page.includes("sigStub ? Promise.resolve(sigStub) : gj(`/api/signal?inst=${inst}`)") && page.includes("const sigStub = inst === 'SENSEX' ? null :"),
  '/api/signal is requested only when the picked index is SENSEX');
ok((page.match(/\/api\/signal\?inst=/g) || []).length === 1, 'no other /api/signal?inst= request on the page');
ok(page.includes("const SIG_BY_DESIGN = 'Signal: SENSEX only (by design)';"), 'owner text, exactly: "Signal: SENSEX only (by design)"');
ok(!/signal: SENSEX only — not available for/.test(page), 'the 23:40 wording ("signal: SENSEX only — not available for <inst>") is gone');
ok(/\.catch\(e => \{ dashCatch\('dash\.signal-use' \+ route, e, '[^']+'\); return null; \}\)/.test(page), 'the use-route fetch fails through dashCatch with a why (no silent catch, no console error)');
ok(page.includes('${route}?track=0'), 'the use route is polled with ?track=0 (the 6 s poll never feeds the confluence learner)');

// the page copy must match S1's config (S1 owns the wording; the page never asks /api/signal for another index)
const RT = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'signal-routes.json'), 'utf8'))['/api/signal'];
const copyM = /const SIG_ROUTES = (\{[^\n]+\});/.exec(page);
const SIGR = copyM && vm.runInNewContext('(' + copyM[1].replace('SIG_BY_DESIGN', JSON.stringify(OWNER)) + ')');
ok(SIGR && SIGR.byDesign === RT.byDesign && SIGR.message === RT.uiText, 'SIG_ROUTES byDesign + message = config/signal-routes.json byDesign + uiText');
eq(JSON.parse(JSON.stringify(SIGR.use)), RT.otherIndex, 'SIG_ROUTES.use = config/signal-routes.json otherIndex (NIFTY → /api/signal/nifty, BANKNIFTY → null)');

// ── 2-3. behaviour: run loadPositioning() in a vm ───────────────────────────
const _pg = page.split('\r\n').join('\n');
const a = _pg.indexOf('let POS_INST');
const fnAt = _pg.indexOf('async function loadPositioning');
const end = _pg.indexOf('\n}\n', fnAt);
const code = _pg.slice(a, end + 3) + '\n;globalThis.__run = (i) => { POS_INST = i; return loadPositioning(); };';
ok(a > 0 && fnAt > a && end > fnAt, 'loadPositioning() block found');

function env(routes) {
  const els = {}, fetches = [], caught = [], errors = [];
  const getEl = (id) => els[id] || (els[id] = { id, textContent: '', innerHTML: '', className: '', title: '', style: {} });
  const ctx = {
    API: '', console: { error: (m) => errors.push(m), warn: (m) => errors.push(m), log() {} },
    document: { getElementById: getEl },
    agContract: { text: (p) => p.filter((x) => x != null && x !== '').join(' ') },
    dashCatch: (tag, e, why) => caught.push({ tag, msg: String(e && e.message), why }),
    linkInst() {}, to12: (t) => t,
    fetch: (u) => {
      fetches.push(u);
      const hit = Object.keys(routes).find((k) => u.indexOf(k) === 0);
      if (!hit) return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(null) });
      const r = routes[hit];
      if (r instanceof Error) return Promise.reject(r);
      return Promise.resolve({ ok: r.status === 200, status: r.status, json: () => Promise.resolve(r.body) });
    },
    Promise, Object, Number, Math, String, isFinite, parseFloat, Array, JSON, Error,
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const nums = () => ['sigEntry', 'sigSL', 'sigT2', 'sigT3'].map((id) => getEl(id).textContent);
  return { ctx, els: getEl, fetches, caught, errors, nums, run: (i) => ctx.__run(i) };
}

const PLAN_BUY = { ok: true, instrument: 'NIFTY', signal: 'BUY CALL', tradeable: true, strike: 24850, optionType: 'CE', entry: 112.5, stopLoss: 80.2, target1: 140, target2: 170.4, target3: 220.9, probability: 64, confidence: 'HIGH', reason: 'BULLISH · 64% · OI' };
const PLAN_NO = { ok: true, instrument: 'NIFTY', spot: 22722, decision: 'BUY', probability: 60, confidence: 'LOW', expiryStatus: 'UNKNOWN', signal: 'NO TRADE', tradeable: false, reason: 'expiry status UNKNOWN — no entry' };   // live shape, 2026-10-14 00:1x

(async () => {
  // NIFTY → use route followed, plan shown normally
  const N = env({ '/api/signal/nifty': { status: 200, body: PLAN_BUY } });
  await N.run('NIFTY');
  ok(!N.fetches.some((u) => /\/api\/signal\?/.test(u)), 'NIFTY: /api/signal?inst= is never requested');
  ok(N.fetches.includes('/api/signal/nifty?track=0'), 'NIFTY: the use route /api/signal/nifty?track=0 is fetched');
  eq([N.els('sigOrb').textContent, N.els('sigOrb').className], ['CALL', 'orb CALL'], 'NIFTY plan BUY CALL → orb CALL');
  eq(N.els('sigStk').textContent, 'NIFTY CE 24850', 'NIFTY plan → the contract (instrument, CE, strike)');
  eq(N.nums(), ['112.5', '80.2', '170.4', '220.9'], 'NIFTY plan → entry / stopLoss / target2 / target3');
  eq(N.els('sigConf').style.width, '64%', 'confidence bar = plan probability');
  ok(/\/api\/signal\/nifty \(Module 11 plan; \/api\/signal is SENSEX only by design\)/.test(N.els('sigRsn').textContent), 'the reason names the engine (Module 11 plan) — never passed off as the SENSEX poll');

  const N0 = env({ '/api/signal/nifty': { status: 200, body: PLAN_NO } });
  await N0.run('NIFTY');
  eq([N0.els('sigOrb').textContent, N0.els('sigOrb').className, N0.els('sigStk').textContent], ['NO TRADE', 'orb WAIT', 'NIFTY · no trade'], 'live NO TRADE plan → orb "NO TRADE", "NIFTY · no trade"');
  eq(N0.nums(), ['—', '—', '—', '—'], 'NO TRADE plan → numbers "—" (never 0)');

  // NIFTY route fails → by-design text, "—", dashCatch, no console error
  for (const [label, r] of [['HTTP 404', { status: 404, body: { error: 'x' } }], ['HTTP 500', { status: 500, body: { ok: false, error: 'boom' } }], ['ok:false 200', { status: 200, body: { ok: false } }], ['null body', { status: 200, body: null }], ['network error', new Error('offline')]]) {
    const F = env({ '/api/signal/nifty': r });
    await F.run('NIFTY');
    ok(F.els('sigStk').textContent === OWNER && F.els('sigOrb').textContent === '—' && F.nums().every((x) => x === '—') && F.errors.length === 0,
      `NIFTY use route ${label} → "${OWNER}", orb "—", numbers "—", 0 console errors`);
  }
  const F2 = env({ '/api/signal/nifty': { status: 500, body: {} } });
  await F2.run('NIFTY');
  ok(F2.caught.length === 1 && F2.caught[0].tag === 'dash.signal-use/api/signal/nifty' && /HTTP 500/.test(F2.caught[0].msg) && F2.caught[0].why, 'a failed use route goes through dashCatch with a why');

  // BANKNIFTY → use null → owner text, "—", no request at all
  const B = env({});
  await B.run('BANKNIFTY');
  ok(!B.fetches.some((u) => /\/api\/signal/.test(u)), 'BANKNIFTY: no /api/signal request of any kind (use = null)');
  eq(B.els('sigStk').textContent, OWNER, 'BANKNIFTY → exactly "Signal: SENSEX only (by design)"');
  eq([B.els('sigOrb').textContent, B.els('sigOrb').className, B.els('sigConf').style.width], ['—', 'orb WAIT', '0%'], 'BANKNIFTY → orb "—", confidence 0%');
  eq(B.nums(), ['—', '—', '—', '—'], 'BANKNIFTY → entry / SL / T2 / T3 "—"');
  ok(/no signal engine for this index/.test(B.els('sigRsn').textContent) && B.errors.length === 0, 'BANKNIFTY reason: no signal engine; 0 console errors');

  // the payload's message wins when byDesign (a server 400 body), else the owner text
  const P = env({});
  vm.runInContext("SIG_ROUTES.message = 'Signal: SENSEX only (by design) — S1 wording'", P.ctx);   // what a changed config would send
  await P.run('BANKNIFTY');
  eq(P.els('sigStk').textContent, 'Signal: SENSEX only (by design) — S1 wording', 'byDesign:true → the payload message is shown as sent');
  vm.runInContext('SIG_ROUTES.byDesign = false', P.ctx);
  await P.run('BANKNIFTY');
  eq(P.els('sigStk').textContent, OWNER, 'byDesign not true → the owner text, not the payload message');
  vm.runInContext("SIG_ROUTES.byDesign = true; SIG_ROUTES.message = ''", P.ctx);
  await P.run('BANKNIFTY');
  eq(P.els('sigStk').textContent, OWNER, 'byDesign with an empty message → the owner text');

  // sigUseRoute: the 400 body shapes (string per index, or a map), only /api/signal/<name> routes
  const U = N.ctx.sigUseRoute;
  eq([U({ use: '/api/signal/nifty' }, 'NIFTY'), U({ use: { NIFTY: '/api/signal/nifty', BANKNIFTY: null } }, 'NIFTY'), U({ use: { NIFTY: '/api/signal/nifty', BANKNIFTY: null } }, 'BANKNIFTY'), U({ use: null }, 'NIFTY'), U({ use: 'https://evil.example/x' }, 'NIFTY'), U({ use: '/api/config/change' }, 'NIFTY')],
    ['/api/signal/nifty', '/api/signal/nifty', null, null, null, null], 'sigUseRoute: string or per-index map; null → none; only /api/signal/<name> is followed');

  // SENSEX unchanged: /api/signal?inst=SENSEX, rendered as before
  const S = env({ '/api/signal?inst=SENSEX': { status: 200, body: { signal: 'PUT', confidence: 70, strike: 81500, entry: 120, sl: 78, t2: 240, t3: 600, reason: 'PUT_BREAKOUT', inst: 'SENSEX' } } });
  await S.run('SENSEX');
  ok(S.fetches.includes('/api/signal?inst=SENSEX') && !S.fetches.some((u) => /\/api\/signal\/sensex/.test(u)), 'SENSEX: asks /api/signal?inst=SENSEX (the AmiBroker poll), not the plan route');
  eq([S.els('sigOrb').textContent, S.els('sigStk').textContent, S.nums().join('|')], ['PUT', 'SENSEX PE 81500', '120|78|240|600'], 'SENSEX answer still renders as before (orb, contract, entry/SL/T2/T3)');

  // a poll that lands after the index changed does not paint the old index
  const R = env({ '/api/signal/nifty': { status: 200, body: PLAN_BUY } });
  const p = R.run('NIFTY'); vm.runInContext("POS_INST = 'BANKNIFTY'", R.ctx); await p;
  eq(R.els('sigOrb').textContent, '', 'index switched mid-poll → the stale NIFTY answer is not painted');

  console.log(`\n${pass} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
