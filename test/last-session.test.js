'use strict';
// @test:unit @test:regression @test:failure
/* test/last-session.test.js — owner 28-11-2026 feature #1: keep the last market-session answer (offline, temp dir) */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'last-session-'));
process.env.LAST_SESSION_DIR = TMP;
const LS = require('../last-session.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const at = (s) => Date.parse(s + '+05:30');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fakeApp() {
  const mws = [], routes = {};
  return { mws, routes, use(p, fn) { mws.push(fn); }, get(p, fn) { routes[p] = fn; } };
}
/* run the hook middleware then a route that answers `body` */
function call(app, p, query, body, status = 200) {
  return new Promise((resolve) => {
    const req = { method: 'GET', path: p.replace(/^\/api/, ''), query };
    const res = { statusCode: status, json(b) { resolve(b); return this; } };
    app.mws[0](req, res, () => res.json(body));
  });
}
function route(app, p, query) {
  return new Promise((resolve) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, b }); } };
    app.routes[p]({ query }, res);
  });
}

(async () => {
  ok(LS.sessionOpen(at('2026-11-27T11:00:00')) && !LS.sessionOpen(at('2026-11-28T11:00:00')) && !LS.sessionOpen(at('2026-11-27T15:45:00')) && !LS.sessionOpen(at('2026-11-27T09:10:00')),
    'session = trading day 09:15–15:30 IST (Fri 11:00 open; Sat, 15:45, 09:10 closed)');
  ok(!LS.sessionOpen(at('2026-11-24T11:00:00')), 'NSE holiday 2026-11-24 → closed');
  ok(!LS.useful({ ok: false }, 'x'.repeat(500)) && !LS.useful({ rows: [] }, 'x'.repeat(500)) && !LS.useful({ rows: [1] }, 'short') && LS.useful({ rows: [1] }, 'x'.repeat(500)),
    'only a non-empty, non-error answer is kept');

  let t = at('2026-11-27T11:00:00');
  const app = fakeApp(); LS.installHook(app, { now: () => t }); LS.mount(app, { now: () => t });
  const big = { ok: true, rows: Array.from({ length: 20 }, (_, i) => ({ symbol: 'S' + i, chg: i - 10 })) };
  const out = await call(app, '/api/fno-table', {}, big);
  ok(out === big, 'the live answer goes out unchanged (same object)');
  await sleep(150);
  const saved = fs.readdirSync(TMP).filter((f) => f.endsWith('.json'));
  ok(saved.length === 1, 'one saved file during the session');
  await call(app, '/api/fno-table', {}, { ok: true, rows: [] });
  await call(app, '/api/not-listed', {}, big);
  await sleep(100);
  ok(fs.readdirSync(TMP).filter((f) => f.endsWith('.json')).length === 1, 'an empty answer and an unlisted path are never saved');

  t = at('2026-11-28T14:00:00');   // Saturday
  await call(app, '/api/fno-table', {}, { ok: true, rows: [{ symbol: 'LATE', chg: 1 }], pad: 'x'.repeat(300) });
  await sleep(100);
  const st = await route(app, '/api/last-session/status', {});
  ok(st.b.open === false && st.b.paths.includes('/api/fno-table') && st.b.saved.length === 1 && st.b.saved[0].savedAt.startsWith('2026-11-27T05:30'), 'Saturday: status closed, one saved path from Fri 11:00 IST');
  const g = await route(app, '/api/last-session/get', { u: '/api/fno-table' });
  ok(g.code === 200 && g.b.body.rows.length === 20 && g.b.body.rows[0].symbol === 'S0', 'get returns the Friday answer — a closed-market call never overwrote it');
  const miss = await route(app, '/api/last-session/get', { u: '/api/stock-options/table' });
  const bad = await route(app, '/api/last-session/get', { u: '/api/orders' });
  ok(miss.code === 404 && bad.code === 400, 'nothing saved → 404; a path not in config → 400');

  t = at('2026-11-27T11:00:30');
  await call(app, '/api/fno-table/chain', { sym: 'SBIN' }, big);
  await sleep(100);
  const q = await route(app, '/api/last-session/get', { u: '/api/fno-table/chain?sym=SBIN' });
  const q2 = await route(app, '/api/last-session/get', { u: '/api/fno-table/chain?sym=TCS' });
  ok(q.code === 200 && q2.code === 404, 'query variants are kept per query (?sym=SBIN saved, ?sym=TCS not)');

  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'last-session.js'), 'utf8');
  ok(/st\.open/.test(src) && /method !== 'GET'/.test(src) && /Live જુઓ/.test(src), 'page script: only GET, only when closed, with a Live switch');
  for (const p of ['fno-table', 'option-chains', 'early915', 'live-edge', 'opt-watch']) {
    const h = fs.readFileSync(path.join(__dirname, '..', 'public', p + '.html'), 'utf8');
    const i = h.indexOf('/js/last-session.js');
    ok(i > 0 && i < h.indexOf('</head>') && i <= h.indexOf('<script') + 20, `${p}.html loads it in <head> before its own scripts`);
  }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { console.log('  (temp dir left: ' + e.message + ')'); }
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
