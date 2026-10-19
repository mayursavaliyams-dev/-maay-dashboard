'use strict';
/* T136 (docs/198 §66): GET /api/options/analytics is retired.
 *
 * It was the last Sensibull route: "last market close", stale:true on every answer (T88). Its only readers were
 * public/command.html + command-pro.html (both data-retired, T8); the 10-14 grep found 0 live callers (no page,
 * no server self-fetch, no AFL) — only the S2 route-smoke list (T148). It now answers 410 Gone with a named code
 * and the live route, instead of a bare "Cannot GET" that reads like a broken build (same rule as T223).
 *
 * The handler is cut out of server.js and RUN against a fake res — the answer is checked, not just the text.
 * Failed first on the old route (2026-10-19 23:0x: "calls no Sensibull fetch").
 * @test:characterization @test:regression
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

let n = 0;
function ok(cond, msg) {
  if (!cond) { console.error('  FAIL ' + msg); process.exit(1); }
  n++; console.log('  ok ' + msg);
}

const NEEDLE = 'app.get("/api/options/analytics"';
const k = SRC.indexOf(NEEDLE);
ok(k > 0 && SRC.indexOf(NEEDLE, k + 1) < 0, 'server.js mounts /api/options/analytics exactly once');
const block = SRC.slice(k, SRC.indexOf('\n});', k) + 4);
const code = block.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

/* ── 1. the source reads nothing ── */
ok(!/getChainAroundATM\(|getLivePrice\(|optionAnalyzer\.|_withLegHistory\(/.test(code),
  'the route calls no Sensibull fetch, no live price, no option-analyzer and no H/L tracker');
ok(!/await /.test(code), 'and awaits nothing — a retired route does no work');

/* ── 2. the answer ── */
const h0 = code.indexOf(',', code.indexOf(NEEDLE) + NEEDLE.length - 1);
const handlerSrc = code.slice(h0 + 1, code.lastIndexOf(');')).trim();
const handler = new Function('return (' + handlerSrc + ');')();
const res = {
  statusCode: 200, body: undefined,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
};
const ret = handler({ query: {} }, res);
ok(!(ret && typeof ret.then === 'function'), 'the handler is synchronous');
ok(res.statusCode === 410, 'answers 410 Gone (was 200 with stale:true, or 503 when Sensibull failed)');
const b = res.body || {};
ok(b.ok === false && b.code === 'ROUTE_RETIRED', 'body ok:false + code ROUTE_RETIRED, so a page can tell "retired" from "broken"');
ok(b.use === '/api/index-chain/latest', 'body.use names the live route /api/index-chain/latest');
ok(typeof b.example === 'string' && /^\/api\/index-chain\/latest\?inst=SENSEX$/.test(b.example), 'body.example = the SENSEX form of it');
ok(typeof b.reason === 'string' && /Sensibull/.test(b.reason) && /last market close/i.test(b.reason), 'body.reason says why: Sensibull last-market-close data');
ok(!('optionChain' in b) && !('livePrice' in b) && !('priceSource' in b), 'no chain, price or vendor fields — nothing that looks like data');

console.log(`\n${n} assertions passed`);
