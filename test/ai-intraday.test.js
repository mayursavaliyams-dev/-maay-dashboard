'use strict';
/* ai-intraday: day/time routing, 150-call cap, 429 → RATE_LIMITED without retry, latest file, no key in logs. Mock HTTP only. */
const assert = require('assert');
const A = require('../tools/ai-intraday');
let n = 0;
function ok(name, fn) { n++; return Promise.resolve().then(fn).then(() => console.log('  ok ' + n + '  ' + name), (e) => { console.error('FAIL', name, '\n   ', e && e.message); process.exitCode = 1; }); }
const T = (iso) => Date.parse(iso);                       // IST times written with +05:30
const H = new Set(['2026-12-25']);
function harness(httpResult, counter) {
  const logs = [], files = {}, calls = [];
  return {
    logs, files, calls,
    opts: (mode, now, extra) => Object.assign({ mode, now, holidays: H, log: (r) => logs.push(r), counterFile: 'C', latestFile: 'L',
      writeJson: (f, j) => { files[f] = JSON.parse(JSON.stringify(j)); },
      http: async (body) => { calls.push(body); return httpResult; } }, extra || {}),
    seedCounter: (c) => { files.C = c; },
  };
}
(async () => {
  await ok('routing: hourly only on trading days 09:15–15:35; close on trading days; weekend only Sat/Sun/holiday', () => {
    assert.strictEqual(A.allowed('hourly', T('2026-11-30T10:20:00+05:30'), H), null);
    assert.strictEqual(A.allowed('hourly', T('2026-11-30T08:50:00+05:30'), H), 'SKIP_OUTSIDE_SESSION');
    assert.strictEqual(A.allowed('hourly', T('2026-11-28T10:20:00+05:30'), H), 'SKIP_WEEKEND');
    assert.strictEqual(A.allowed('close', T('2026-12-25T15:45:00+05:30'), H), 'SKIP_HOLIDAY');
    assert.strictEqual(A.allowed('weekend', T('2026-11-28T10:00:00+05:30'), H), null);
    assert.strictEqual(A.allowed('weekend', T('2026-12-25T10:00:00+05:30'), H), null, 'holiday counts as an off day');
    assert.strictEqual(A.allowed('weekend', T('2026-11-30T10:00:00+05:30'), H), 'SKIP_WEEKDAY');
  });
  await ok('DONE: one agent call with the mode tools + gemini, text saved to the latest file, counter +1', async () => {
    const h = harness({ httpStatus: 200, json: { ok: true, taskId: 't1', output: 'સાર …', usage: { inputTokens: 900, outputTokens: 300 } } });
    const r = await A.run(h.opts('hourly', T('2026-11-30T10:20:00+05:30')));
    assert.strictEqual(r.status, 'DONE');
    assert.strictEqual(h.calls.length, 1);
    assert.deepStrictEqual(h.calls[0].toolIds, A.MODES.hourly.tools);
    assert.strictEqual(h.calls[0].provider, 'gemini');
    assert.ok(/INFO_ONLY/.test(h.calls[0].prompt) && /ડેટા મળ્યો નથી/.test(h.calls[0].prompt));
    assert.strictEqual(h.files.C.calls, 1);
    assert.strictEqual(h.files.L.modes.hourly.text, 'સાર …');
    assert.strictEqual(h.files.L.infoOnly, true);
  });
  await ok('429 / quota → RATE_LIMITED, exactly one call (no retry), failure listed, no text', async () => {
    const h = harness({ httpStatus: 200, json: { ok: false, status: 'failed', error: 'HTTP 429: RESOURCE_EXHAUSTED quota' } });
    const r = await A.run(h.opts('close', T('2026-11-30T15:45:00+05:30')));
    assert.strictEqual(r.status, 'RATE_LIMITED'); assert.strictEqual(h.calls.length, 1);
    assert.ok(!h.files.L.modes.close, 'no text kept for a failed run'); assert.strictEqual(h.files.L.runs.slice(-1)[0].status, 'RATE_LIMITED', 'the failure is listed in runs');
  });
  await ok('bad key → KEY_INVALID; bot down → BOT_DOWN; route missing → ROUTES_MISSING', async () => {
    assert.strictEqual((await A.run(harness({ httpStatus: 200, json: { ok: false, error: 'HTTP 400: API key not valid' } }).opts('close', T('2026-11-30T15:45:00+05:30')))).status, 'KEY_INVALID');
    assert.strictEqual((await A.run(harness({ httpStatus: null, netError: 'ECONNREFUSED' }).opts('close', T('2026-11-30T15:45:00+05:30')))).status, 'BOT_DOWN');
    assert.strictEqual((await A.run(harness({ httpStatus: 404, json: {} }).opts('close', T('2026-11-30T15:45:00+05:30')))).status, 'ROUTES_MISSING');
  });
  await ok('daily cap: at 150 calls the run is refused before any provider call', async () => {
    const h = harness({ httpStatus: 200, json: { ok: true } });
    const o = h.opts('hourly', T('2026-11-30T11:20:00+05:30'), { counterFile: require('path').join(require('os').tmpdir(), 'ai-intraday-cap-test.json') });
    require('fs').writeFileSync(o.counterFile, JSON.stringify({ day: '2026-11-30', calls: A.DAY_CAP }));
    const r = await A.run(o);
    assert.strictEqual(r.status, 'DAY_CAP'); assert.strictEqual(h.calls.length, 0);
  });
  await ok('skips never call the provider; log rows carry no key-like text', async () => {
    const h = harness({ httpStatus: 200, json: { ok: true } });
    await A.run(h.opts('hourly', T('2026-11-28T10:20:00+05:30')));
    assert.strictEqual(h.calls.length, 0); assert.strictEqual(h.logs[0].status, 'SKIP_WEEKEND');
    assert.ok(!/AIza|sk-|key=/.test(JSON.stringify(h.logs)));
  });
  console.log('ai-intraday: ' + n + ' tests — ' + (process.exitCode ? 'FAILED' : 'all passed'));
})();
