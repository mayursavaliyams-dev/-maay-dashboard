'use strict';
/* @test:unit — new module (04-10-2026): master-task — every open job in one list, the owner's ticks kept. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const MT = require('../master-task.js');
console.log('master-task\n');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mt-'));
const M = MT.create({ dir, improveFile: path.join(dir, 'no-improve.json'), now: () => Date.parse('2026-10-05T10:00:00+05:30') });
const v = M.view();
ok(v.ok && v.tasks.length === MT.TASKS.length && v.counts.open + v.counts.done === v.tasks.length, `${v.tasks.length} tasks: ${v.counts.open} open, ${v.counts.done} done`);
ok(v.tasks.filter((t) => t.group === 'done').every((t) => t.done) && v.tasks.filter((t) => t.group !== 'done').every((t) => !t.done), 'the "done" group starts ticked, every other task starts open');
ok(new Set(MT.TASKS.map((t) => t.id)).size === MT.TASKS.length, 'every task id is unique');
ok(MT.TASKS.every((t) => MT.GROUPS.some(([g]) => g === t.group) && ['bot', 'owner', 'me'].includes(t.by)), 'every task has a known group and who does it');
const pub = path.join(__dirname, '..', 'public');
const missing = MT.TASKS.filter((t) => t.page && !fs.existsSync(path.join(pub, t.page.split('?')[0])));
ok(!missing.length, `every page link points at a page that exists${missing.length ? ': ' + missing.map((t) => t.page).join(', ') : ''}`);
M.set('news-0600', { done: true, note: 'put on the 5-min chart' });
const t = M.view().tasks.find((x) => x.id === 'news-0600');
ok(t.done && t.doneAt === '2026-10-05' && t.note === 'put on the 5-min chart', 'a tick is saved with its day and a note');
M.set('news-0600', { done: false });
ok(!M.view().tasks.find((x) => x.id === 'news-0600').done, 'and can be taken back');
let threw = false; try { M.set('nope', { done: true }); } catch (_) { threw = true; }
ok(threw, 'an unknown task id is refused');
/* the route: only this PC / the same Wi-Fi may tick */
const routes = {}; const app = { get: (p, f) => { routes['GET ' + p] = f; }, post: (p, f) => { routes['POST ' + p] = f; } };
MT(app, { dir, isLocalNet: (req) => req.local });
let out = null, code = 200; const res = { json: (x) => { out = x; return res; }, status: (c) => { code = c; return res; } };
routes['POST /api/master-task/set']({ local: false, body: { id: 'news-0600', done: true } }, res);
ok(code === 403 && out.ok === false, 'a tick from outside the home network is refused (403)');
const src = fs.readFileSync(path.join(__dirname, '..', 'master-task.js'), 'utf8');
ok(!/placeOrder|\/orders/i.test(src), 'no order code');
console.log(`\n${n} assertions passed`);
