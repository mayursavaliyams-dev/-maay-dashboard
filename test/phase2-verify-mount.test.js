'use strict';
/* @test:unit @test:failure — phase2-verify.mount.js (T128, for S2 T145): read-only GET /api/phase2/verify?day=.
   Temp reports dir with fixture files; no Dhan, no write outside the temp dir. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const express = require('express');
const M = require('../phase2-verify.mount.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

console.log('phase2-verify-mount\n');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p2v-'));
fs.writeFileSync(path.join(dir, 'phase2-verify-2026-10-13-ws-bars.json'), JSON.stringify({ day: '2026-10-13', tool: 'phase2-verify-day --only ws-bars (T78)', dhanCalls: 42, verdict: 'FAIL', file: 'data/ws-bars/2026-10-13.jsonl.gz', kind: 'odd', summary: [{ name: 'WS option 1m', ohlcPct: 31 }], rows: [{ a: 1 }, { a: 2 }] }));
fs.writeFileSync(path.join(dir, 'phase2-verify-2026-10-12.json'), JSON.stringify({ day: '2026-10-12', verdict: 'FAIL', rows: [] }));
fs.writeFileSync(path.join(dir, 'phase2-verify-2026-10-12-ema-cross-ws.json'), '{ torn');
fs.writeFileSync(path.join(dir, 'phase2-verify-2026-10-12.md'), '# md is not served');
fs.writeFileSync(path.join(dir, 'phase2-verify-2026-10-11.json'), '[1,2]');
fs.writeFileSync(path.join(dir, 'phase2-candles-2026-10-12.json'), '{}');

(async () => {
  const app = express(); M.mount(app, { dir });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const get = (p) => new Promise((r, j) => http.get(`http://127.0.0.1:${srv.address().port}${p}`, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => r({ code: res.statusCode, j: JSON.parse(b) })); }).on('error', j));
  try {
    let g = await get('/api/phase2/verify');
    ok(g.code === 200 && g.j.day === '2026-10-13' && g.j.days.join() === '2026-10-13,2026-10-12,2026-10-11', 'no ?day → newest day, days listed newest first');
    ok(g.j.reports.length === 1 && g.j.reports[0].kind === 'ws-bars' && g.j.reports[0].verdict === 'FAIL' && g.j.reports[0].dhanCalls === 42, 'the ws-bars report is served with its verdict and call count as written');
    ok(g.j.reports[0].rows === undefined && g.j.reports[0].rowsCount === 2, 'rows left out by default, counted');
    ok(g.j.reports[0].file === 'reports/phase2-verify-2026-10-13-ws-bars.json' && g.j.reports[0].source === 'data/ws-bars/2026-10-13.jsonl.gz' && g.j.reports[0].kind === 'ws-bars', 'S2 19:4x: file = the report path (a report\'s own file field cannot replace it; it is served as source), kind from the file name');
    ok(g.j.info === 'INFO_ONLY' && g.j.why === null, 'INFO_ONLY, no why when there are reports');
    g = await get('/api/phase2/verify?day=2026-10-13&rows=1');
    ok(Array.isArray(g.j.reports[0].rows) && g.j.reports[0].rows.length === 2, '?rows=1 → per-leg rows included');
    g = await get('/api/phase2/verify?day=2026-10-12');
    const kinds = g.j.reports.map((r) => r.kind).sort().join();
    ok(kinds === 'all,ema-cross-ws', `2026-10-12: only phase2-verify-*.json files (md / candles not served): ${kinds}`);
    const torn = g.j.reports.find((r) => r.kind === 'ema-cross-ws');
    ok(torn.verdict === null && /unreadable/.test(torn.error), 'a torn report says unreadable, verdict null (never PASS)');
    g = await get('/api/phase2/verify?day=2026-10-11');
    ok(g.j.reports.length === 1 && g.j.reports[0].verdict === null && /not a report object/.test(g.j.reports[0].error), 'valid JSON that is not a report object (an array) → verdict null + named');
    g = await get('/api/phase2/verify?day=2026-10-14');
    ok(g.code === 200 && g.j.reports.length === 0 && /no Phase 2 verify report for 2026-10-14/.test(g.j.why), 'a day with no report → [] + why');
    g = await get('/api/phase2/verify?day=..%2F..%2Fdata');
    ok(g.code === 400 && g.j.ok === false, 'a bad day string → 400 (it would become a file name)');
    const app2 = express(); M.mount(app2, { dir: path.join(dir, 'missing') });
    const s2 = await new Promise((r) => { const s = app2.listen(0, '127.0.0.1', () => r(s)); });
    const g2 = await new Promise((r) => http.get(`http://127.0.0.1:${s2.address().port}/api/phase2/verify`, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => r(JSON.parse(b))); }));
    ok(g2.day === null && g2.reports.length === 0 && /no Phase 2 verify report exists yet/.test(g2.why), 'no reports directory → day null + why');
    s2.close();
    const src = fs.readFileSync(path.join(__dirname, '..', 'phase2-verify.mount.js'), 'utf8');
    ok(!/writeFile|appendFile|placeOrder|dhan-history|require\(['"]\.\/dhan/.test(src), 'read only: no write, no Dhan, no order code');
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
