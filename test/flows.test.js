'use strict';
/* flows (Bot Builder chains): validation, create / update / delete-to-trash, limits; presets use real rail pages. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mount = require('../flows/mount');
const P = require('../public/js/flow-presets.js');
let n = 0;
function ok(name, fn) { n++; try { fn(); console.log('  ok ' + n + '  ' + name); } catch (e) { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; } }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flows-'));
let t = Date.parse('2026-11-29T12:00:00Z');
const api = mount(null, { dir, now: () => (t += 1000) });

ok('create: name + 2..14 bot pages; linked flag; id assigned; saved to flows.json', () => {
  const r = api.upsert({ flow: { name: 'Morning', icon: '🌅', pages: ['/market-clock.html', '/early915.html'], linked: true, note: 'x' } });
  assert.strictEqual(r.code, 200); assert.ok(r.body.flow.id); assert.strictEqual(r.body.flow.linked, true);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'flows.json'), 'utf8')).flows.length, 1);
});
ok('refused: no name, 1 page, 15 pages, a non-page link, the hub itself, script in the name is cleaned', () => {
  assert.strictEqual(api.upsert({ flow: { name: '', pages: ['/a.html', '/b.html'] } }).code, 400);
  assert.strictEqual(api.upsert({ flow: { name: 'x', pages: ['/a.html'] } }).code, 400);
  assert.strictEqual(api.upsert({ flow: { name: 'x', pages: Array(15).fill('/a.html') } }).code, 400);
  assert.ok(/not a bot page/.test(api.upsert({ flow: { name: 'x', pages: ['/a.html', 'https://evil.example/x.html'] } }).body.error));
  assert.strictEqual(api.upsert({ flow: { name: 'x', pages: ['/a.html', '/hub.html'] } }).code, 400);
  const r = api.upsert({ flow: { name: '<b>hi</b>', pages: ['/a.html', '/b.html'] } });
  assert.strictEqual(r.body.flow.name, 'bhi/b');
});
ok('update by id keeps createdAt; unknown id → 404', () => {
  const f = api.load()[0];
  const r = api.upsert({ flow: { id: f.id, name: 'Morning 2', pages: ['/a.html', '/b.html', '/c.html'] } });
  assert.strictEqual(r.code, 200); assert.strictEqual(r.body.flow.createdAt, f.createdAt); assert.strictEqual(r.body.flow.pages.length, 3);
  assert.strictEqual(api.upsert({ flow: { id: 'nope', name: 'x', pages: ['/a.html', '/b.html'] } }).code, 404);
});
ok('delete moves the chain to trash.jsonl (never a hard delete)', () => {
  const f = api.load()[0];
  assert.strictEqual(api.remove({ id: f.id }).code, 200);
  assert.ok(!api.load().some((x) => x.id === f.id));
  assert.ok(fs.readFileSync(path.join(dir, 'trash.jsonl'), 'utf8').includes(f.id));
});
ok('presets: 8 best chains (world, India open, …), every page exists and is in the rail; one linked-stock chain', () => {
  const rail = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rail.js'), 'utf8');
  assert.ok(P.PRESETS.length >= 8);
  assert.ok(P.byId('p:world') && P.byId('p:india-open') && P.byId('p:stock').linked === true);
  for (const p of P.PRESETS) for (const h of p.pages) { assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', h)), h); assert.ok(rail.includes("h: '" + h + "'"), h + ' in rail'); }
  for (const p of P.PRESETS) assert.ok(p.when && p.why && p.pages.length >= 2, p.id);
});
ok('hub wiring: hub.html loads presets + flow-hub before hub.js; hub.js steps aside for ?flow=', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'hub.html'), 'utf8');
  assert.ok(html.indexOf('flow-presets.js') < html.indexOf('flow-hub.js') && html.indexOf('flow-hub.js') < html.indexOf('/js/hub.js'));
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'hub.js'), 'utf8').includes("if (params.get('flow')) return;"));
  const fh = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'flow-hub.js'), 'utf8');
  assert.ok(fh.includes("'?q=' + encodeURIComponent(sym)") && fh.includes("fid === 'p:try'"));
});
console.log('flows: ' + n + ' tests — ' + (process.exitCode ? 'FAILED' : 'all passed'));
