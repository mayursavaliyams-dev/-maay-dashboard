'use strict';
// @test:unit @test:regression
/* test/process-memory.test.js — read-only memory telemetry (Claude full-bot audit 2026-11-29). No network, temp dir only. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const PM = require('../process-memory.js');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const s = PM.snap();
ok(['rssMB', 'heapUsedMB', 'heapTotalMB', 'externalMB', 'arrayBuffersMB'].every((k) => Number.isInteger(s[k]) && s[k] >= 0), 'snap() gives whole-MB numbers for rss / heap / external / arrayBuffers');
ok(s.heapUsedMB <= s.heapTotalMB, 'heapUsed never above heapTotal');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pm-test-'));
PM.record({ dir });
const files = fs.readdirSync(dir);
ok(files.length === 1 && /^server-heap-\d{6}\.log$/.test(files[0]), 'record() appends one line to data/logs-style server-heap-YYYYMM.log (here: a temp dir)');
ok(/pid=\d+ up=\d+m rss=\d+ heapUsed=\d+/.test(fs.readFileSync(path.join(dir, files[0]), 'utf8')), 'the log line names pid, uptime, rss and heapUsed');

/* the route: GET only, answers JSON with the samples and growth */
const routes = {};
const app = { get: (p, h) => { routes['GET ' + p] = h; }, post: () => { throw new Error('process-memory must not register a POST'); } };
const h = PM.mount(app, { dir, everyMs: 3600000 });
ok(Object.keys(routes).join() === 'GET /api/process/memory', 'mount() registers exactly one GET route');
let body = null;
routes['GET /api/process/memory']({}, { json: (o) => { body = o; } });
ok(body && body.ok === true && body.pid === process.pid && Array.isArray(body.samples) && body.samples.length >= 2, 'the route answers ok, pid and the kept samples');
ok(Array.isArray(body.spaces) && body.spaces.some((x) => x.space === 'old_space'), 'V8 heap spaces are listed (old_space present)');
ok(body.heapLimitMB > 0, 'the heap limit is reported');
h.stop();

/* the logger never throws into the bot */
ok(PM.record({ dir: path.join(dir, 'a\u0000bad') }) && true, 'a failing log write is swallowed (telemetry must never break the bot)');

console.log(`\n${n} assertions passed`);
