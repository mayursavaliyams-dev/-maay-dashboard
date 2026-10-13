'use strict';
/**
 * T177 — expiry on the option rows of the routes that sent none (S2 T173, 2026-10-13).
 * Run: node test/contract-expiry-t177.test.js
 *
 * @test:regression @test:unit
 *
 * Ranked by the live GET /api/contract-name/status routesWithoutExpiry (18:0x, after the 17:05 restart):
 * option-chain-full 8,885 rows 100 % no expiry, oi-change 1,944, watchlist 1,640, oi-signals 958.
 * Each of the four builds its rows from ONE Dhan chain (meta.chainGetter) whose answer carries `expiry`
 * (the date the chain was fetched for — never a computed weekday). The fix puts that date at the TOP of the
 * body; contract-name's /api hook inherits a parent `expiry` into every CE/PE row (ctx.expiry), and still
 * accepts it only when the Dhan master or a Dhan expiry list has it.
 * §1 source: each route's res.json carries `expiry: chain.expiry || null`.
 * §2 behaviour: enrich() on a body shaped exactly like each answer names every leg with that expiry;
 *    an expiry no Dhan source lists is still NOT used (the rule survives); a missing expiry stays "—".
 * Reads the Dhan master already on disk (no network, no Dhan call); enrich in copy mode (input unchanged).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const routeBody = (route) => {
  const i = src.indexOf(`app.get('${route}'`);
  assert.ok(i >= 0, `route ${route} not found`);
  const j = src.indexOf('\napp.', i + 10);
  return src.slice(i, j < 0 ? undefined : j);
};

console.log('T177 §1 — each route sends the expiry of the chain its rows came from');
for (const r of ['/api/option-chain-full', '/api/oi-change', '/api/oi-signals', '/api/watchlist', '/api/option-strike-history']) {
  const b = routeBody(r);
  ok(/meta\.chainGetter\(spot\)/.test(b), `${r}: rows come from one meta.chainGetter chain`);
  ok(/res\.json\(\{[^;]*expiry: chain\.expiry \|\| null/.test(b), `${r}: res.json carries expiry: chain.expiry || null`);
}

/* step 2 (18:1x): the scanner board's cards[].ivoi.oi.ce/pe carried the Dhan security id only as `id` (7,984 rows, 97.9 %
   no expiry) — index.js observeOi passes L[side].securityId as that id; the leg now also says securityId, which
   contract-name resolves in the Dhan master (underlying, expiry, type, strike all from the master). Read only. */
const SCAN = path.join(ROOT, 'ema-scanner');
const ivoiSrc = fs.readFileSync(path.join(SCAN, 'ivoi.js'), 'utf8');
const idxSrc = fs.readFileSync(path.join(SCAN, 'index.js'), 'utf8');
ok(idxSrc.includes('ivs.observeOi(`${x.symbol}|${side.toUpperCase()}`, L[side].securityId,'), 'scanner: the OI observation id is the leg\'s Dhan securityId');
ok(/return \{ id: now\.id, securityId: now\.id,/.test(ivoiSrc), 'scanner ivoi: each OI leg sends securityId (= that id)');

/* step 3 (18:1x): /api/pattern-signals reco.buy/sell (388 rows, 100 % no expiry). The reco strikes come from
   _psFetchAnalytics: NIFTY/BANKNIFTY = /api/<idx>/options/analytics (one Dhan chain), SENSEX = the held Dhan chain
   (sensex-dhan-chain patternAnalytics). Each now passes the chain's expiry up to the signal. */
for (const r of ['/api/nifty/options/analytics', '/api/banknifty/options/analytics']) {
  const b = routeBody(r);
  ok(/res\.json\(\{[\s\S]*?expiry: chain\.expiry \|\| null/.test(b) && /live\.get(Bank)?NiftyOptionChain\(price\)/.test(b), `${r}: res.json carries the Dhan chain's expiry`);
}
const psFetch = src.slice(src.indexOf('async function _psFetchAnalytics'), src.indexOf('async function _psFetchAnalytics') + 4000);
ok(/expiry: typeof a\.expiry === 'string' \? a\.expiry : null/.test(psFetch), '_psFetchAnalytics keeps the analytics expiry (text only, else null)');
ok(/expiry: analytics \? \(analytics\.expiry \|\| null\) : null/.test(routeBody('/api/pattern-signals')), '/api/pattern-signals: each signal carries the expiry of its analytics chain');
ok(/today\.push\(\{[^}]*expiry: analytics\?\.expiry \|\| null, \.\.\.orb \}\)/.test(routeBody('/api/orb-signals')), '/api/orb-signals: today\'s rows carry the expiry of their analytics chain (back-test days none)');
const SX = require(path.join(ROOT, 'sensex-dhan-chain.js'));
const sxRow = { strike: 82000, ce: { ltp: 10, oi: 100, changeOI: 1, iv: 12 }, pe: { ltp: 11, oi: 120, changeOI: 2, iv: 13 } };
ok(SX.patternAnalytics({ data: { spotPrice: 82010, atmStrike: 82000, strikes: [sxRow], expiry: '2026-10-15' }, chainAt: 1, ageSec: 1 }).expiry === '2026-10-15', 'SENSEX patternAnalytics passes the held chain\'s expiry');
ok(SX.patternAnalytics({ data: { spotPrice: 82010, atmStrike: 82000, strikes: [sxRow] }, chainAt: 1, ageSec: 1 }).expiry === null, 'SENSEX chain without an expiry → null (never guessed)');

console.log('T177 §2 — the hook names every leg from the parent expiry');
const CN = require(path.join(ROOT, 'contract-name.js'));
/* a NIFTY expiry the Dhan master lists (the master on disk; skip §2 cleanly if it is absent) */
let exp = null;
for (let d = 0; d < 40 && !exp; d++) {
  const day = new Date(Date.now() + d * 86400e3 + 5.5 * 3600e3).toISOString().slice(0, 10);
  if (CN.expirySource('NIFTY', day)) exp = day;
}
if (!exp) {
  console.log('  - no NIFTY expiry in the Dhan master / expiry store on this machine → §2 not run (not a pass)');
} else {
  const leg = { ltp: 12.5, oi: 1000 };
  const shapes = {
    'option-chain-full': { inst: 'NIFTY', spot: 24800, atm: 24800, expiry: exp, rows: [{ strike: 24800, isATM: true, ce: { ...leg }, pe: { ...leg } }] },
    'oi-change': { instrument: 'NIFTY', atmStrike: 24800, expiry: exp, strikes: [{ strike: 24800, ce: { changeOI: 5, oi: 1000 }, pe: { changeOI: -5, oi: 900 } }] },
    'oi-signals': { ok: true, instrument: 'NIFTY', expiry: exp, buy: [{ strike: 24800, type: 'PE', oiChg: 10, buildup: 'Put Writing' }], sell: [{ strike: 24900, type: 'CE', oiChg: 10, buildup: 'Call Writing' }] },
    'watchlist': { rows: [{ strike: 24800, type: 'CE', ltp: 10 }, { strike: 24800, type: 'PE', ltp: 11 }], spot: 24800, atm: 24800, inst: 'NIFTY', expiry: exp },
    'pattern-signals': { ok: true, signals: [{ inst: 'NIFTY', tf: 15, expiry: exp, reco: { buy: { strike: 24800, type: 'CE', ltp: 21.85, action: 'BUY' }, sell: { strike: 24900, type: 'CE', ltp: 9.1, action: 'SELL' } } }] },
  };
  const tagged = (o, out = []) => { if (Array.isArray(o)) o.forEach((x) => tagged(x, out)); else if (o && typeof o === 'object') { if ('contractName' in o) out.push(o); Object.values(o).forEach((x) => tagged(x, out)); } return out; };
  for (const [name, body] of Object.entries(shapes)) {
    const before = JSON.stringify(body);
    const out = CN.enrich(body, { copy: true }).body;
    const rows = tagged(out);
    ok(rows.length === 2 && rows.every((r) => r.expiryDate === exp && r.underlying === 'NIFTY' && /^NIFTY \d\d [A-Z]{3} \d{4} (CE|PE) \d+\.00$/.test(r.contractName)),
      `${name}: 2 legs named with the chain expiry (${rows.map((r) => r.contractName).join(' | ')})`);
    ok(JSON.stringify(body) === before, `${name}: the route's own object is unchanged (copy mode)`);
  }
  const unlisted = CN.enrich({ inst: 'NIFTY', expiry: '2031-01-01', rows: [{ strike: 24800, ce: { ltp: 1 } }] }, { copy: true }).body;
  const u = tagged(unlisted)[0];
  ok(u && u.expiryDate === null && /—/.test(u.contractName), 'an expiry no Dhan source lists is still not used (name shows "—")');
  const none = tagged(CN.enrich({ inst: 'NIFTY', expiry: null, rows: [{ strike: 24800, pe: { ltp: 1 } }] }, { copy: true }).body)[0];
  ok(none && none.expiryDate === null && /—/.test(none.contractName), 'expiry null (chain without a date) stays "—", never guessed');
}

console.log(`\nT177: ${n} checks passed`);
