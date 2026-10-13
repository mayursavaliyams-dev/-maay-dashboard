/**
 * route-snapshot — T40: the slow routes answer from the last computed result, with its age.
 * Run: node test/route-snapshot.test.js
 *
 * @test:unit @test:regression @test:failure @test:performance
 *
 * WHAT IS HELD HERE
 *   §1  the snapshot itself: shape (computedAt / ageSec / stale), stale → one background refresh,
 *       cold read bounded (PENDING, 202), hard timeout keeps the old value with its age, a failure
 *       with nothing to show is a 503 and never a 200 with zeros, a late result never overwrites a
 *       newer one, keep-warm only for watched snapshots.
 *   §2  timing, in-process: a compute that takes 1.5 s — the warm read is answered in < 50 ms and
 *       the cold read in ~coldWaitMs. (route-smoke measures the live bot; this measures the mechanism.)
 *   §3  the opt-at-low ledger batch: N rows → ONE read and ONE write, and the ledger it writes is
 *       identical to what the old once-per-row path wrote. (7.2-7.8 s blocked event loop → one pass.)
 *   §4  server.js wiring: each slow route reads its snapshot; event-filter no longer assembles the
 *       whole signal context; ?write=1 never writes from a cached build; filings show LAST_GOOD aged.
 *   §5  nse-announcements.lastGood(): null before any success, the real last rows after.
 *
 * No file is written: every ledger in §3 is an in-memory stub.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { RouteSnapshot, SnapshotGroup, respond, withDeadline } = require('../route-snapshot.js');

const ROOT = path.join(__dirname, '..');
let failures = 0, passed = 0;
const tests = [];
const t = (name, fn) => tests.push({ name, fn });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* a response stub that records what express would send */
function fakeRes() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
}

/* ═══ §1 — the snapshot ═══════════════════════════════════════════════════ */

t('§1 a fresh read carries computedAt (ISO), ageSec and stale:false', async () => {
  let clock = 1_000_000;
  const s = new RouteSnapshot({ name: 'x', compute: async () => ({ a: 1 }), maxAgeMs: 10_000, now: () => clock });
  const r = await s.read();
  assert.strictEqual(r.state, 'FRESH');
  assert.deepStrictEqual(r.value, { a: 1 });
  assert.strictEqual(r.meta.computedAt, new Date(1_000_000).toISOString());
  assert.strictEqual(r.meta.ageSec, 0);
  assert.strictEqual(r.meta.stale, false);
  const res = fakeRes();
  respond(res, r, { body: (v) => ({ ok: true, ...v }) });
  assert.strictEqual(res.statusCode, 200);
  for (const k of ['computedAt', 'ageSec', 'stale', 'snapshot']) assert.ok(k in res.body, `answer carries ${k}`);
  assert.strictEqual(res.body.ok, true);
  assert.strictEqual(res.body.a, 1);
});

t('§1 past maxAge the SAME value is served with stale:true and ONE background refresh starts', async () => {
  let clock = 0, calls = 0, release;
  const s = new RouteSnapshot({ name: 'x', maxAgeMs: 1000, now: () => clock,
    compute: () => { calls++; return calls === 1 ? 'v1' : new Promise((r) => { release = () => r('v2'); }); } });
  await s.read();
  clock = 5000;
  const a = await s.read(), b = await s.read(), c = await s.read();
  assert.strictEqual(a.state, 'STALE');
  assert.strictEqual(a.value, 'v1', 'the old value, not a blank');
  assert.strictEqual(a.meta.stale, true);
  assert.strictEqual(a.meta.ageSec, 5);
  assert.ok(b.meta.refreshing && c.meta.refreshing, 'the refresh is visible as running');
  assert.strictEqual(calls, 2, 'three stale reads → one refresh (single-flight)');
  release(); await sleep(5);
  const d = await s.read();
  assert.strictEqual(d.state, 'FRESH');
  assert.strictEqual(d.value, 'v2');
});

t('§1 COLD read is bounded: still computing after coldWaitMs → PENDING, HTTP 202, not an empty answer', async () => {
  const s = new RouteSnapshot({ name: 'regime', coldWaitMs: 30, compute: () => sleep(200).then(() => ({ NIFTY: 1 })) });
  const t0 = Date.now();
  const r = await s.read();
  const ms = Date.now() - t0;
  assert.strictEqual(r.state, 'PENDING');
  assert.ok(ms < 150, `cold read answered in ${ms} ms (bound 30 ms + slack)`);
  const res = fakeRes();
  respond(res, r, { body: (v) => ({ ok: true, regimes: v }), empty: { regimes: {} } });
  assert.strictEqual(res.statusCode, 202);
  assert.strictEqual(res.body.ok, false);
  assert.strictEqual(res.body.pending, true);
  assert.strictEqual(res.body.reason, 'COMPUTING');
  assert.deepStrictEqual(res.body.regimes, {}, 'the usual container is present so a page does not crash…');
  assert.strictEqual(res.body.computedAt, null, '…and computedAt null says nothing was computed');
  assert.strictEqual(res.body.stale, true);
  assert.ok(/NOT an empty answer/.test(res.body.detail));
  await sleep(250);
  const r2 = await s.read();
  assert.strictEqual(r2.state, 'FRESH', 'the computation that started on the cold read lands');
  assert.deepStrictEqual(r2.value, { NIFTY: 1 });
});

t('§1 HARD TIMEOUT: a computation that never settles is abandoned; the old value stays, aged, with lastError', async () => {
  let clock = 0, n = 0;
  const s = new RouteSnapshot({ name: 'gb', maxAgeMs: 100, hardTimeoutMs: 40, now: () => clock,
    compute: () => (++n === 1 ? 'first' : new Promise(() => {})) });
  await s.read();
  clock = 1000;
  const r = await s.refresh();
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.timedOut, true);
  const after = await s.read({ waitMs: 0 });
  assert.strictEqual(after.value, 'first');
  assert.strictEqual(after.meta.stale, true, 'its age is not hidden');
  assert.ok(/no result within 40ms/.test(after.meta.lastError), 'and the reason is on the answer');
});

t('§1 a FAILURE with nothing earlier to show is a 503 COMPUTE_FAILED — never a 200 with zeros', async () => {
  const errs = [];
  const s = new RouteSnapshot({ name: 'cf', compute: async () => { throw new Error('broker 401'); }, onError: (e) => errs.push(e.message) });
  const r = await s.read();
  assert.strictEqual(r.state, 'FAILED');
  const res = fakeRes();
  respond(res, r, { body: () => ({ ok: true }), empty: { signals: [] } });
  assert.strictEqual(res.statusCode, 503);
  assert.strictEqual(res.body.ok, false);
  assert.strictEqual(res.body.reason, 'COMPUTE_FAILED');
  assert.ok(/broker 401/.test(res.body.error));
  assert.deepStrictEqual(errs, ['broker 401'], 'the failure is reported to the owner (_noteCatch in server.js)');
});

t('§1 a failure AFTER a success keeps serving the success, aged, with lastError', async () => {
  let clock = 0, n = 0;
  const s = new RouteSnapshot({ name: 'x', maxAgeMs: 10, now: () => clock,
    compute: async () => { if (++n > 1) throw new Error('chain lane 429'); return 'good'; } });
  await s.read();
  clock = 50;
  await s.refresh();
  const r = await s.read({ waitMs: 0 });
  assert.strictEqual(r.value, 'good');
  assert.strictEqual(r.state, 'STALE');
  assert.ok(/429/.test(r.meta.lastError));
});

t('§1 a LATE result is kept, but an older start never overwrites a newer value', async () => {
  let clock = 0;
  const gates = [];
  const s = new RouteSnapshot({ name: 'x', hardTimeoutMs: 20, now: () => clock,
    compute: () => new Promise((r) => gates.push(r)) });
  clock = 1; const p1 = s.refresh();             // start #1 at t=1
  await p1;                                       // abandoned after 20 ms
  clock = 2; const p2 = s.refresh();             // start #2 at t=2
  await sleep(1);                                 // compute starts on the next microtask
  gates[1]('newer'); await p2;
  gates[0]('older');                              // #1 lands late
  await sleep(5);
  assert.strictEqual((await s.read()).value, 'newer');
  const s2 = new RouteSnapshot({ name: 'y', hardTimeoutMs: 20, compute: () => new Promise((r) => setTimeout(() => r('late but real'), 40)) });
  const lr = await s2.refresh();
  assert.strictEqual(lr.ok, false);
  await sleep(40);
  assert.strictEqual((await s2.read({ waitMs: 0 })).value, 'late but real', 'a late result with nothing newer is real data and is kept');
});

t('§1 keepWarm refreshes only a snapshot someone read recently, and only past half its max age', async () => {
  let clock = 0, calls = 0;
  const s = new RouteSnapshot({ name: 'x', maxAgeMs: 1000, now: () => clock, compute: async () => ++calls });
  assert.strictEqual(s.keepWarm(), false, 'never read → never computed (an unwatched route costs nothing)');
  await s.read();
  clock = 400;
  assert.strictEqual(s.keepWarm(), false, 'younger than half its max age');
  clock = 600;
  assert.strictEqual(s.keepWarm(), true);
  await sleep(1);
  clock = 600 + 11 * 60_000;
  assert.strictEqual(s.keepWarm(), false, 'nobody has read it for 10 minutes');
});

t('§1 SnapshotGroup keeps one snapshot per key and passes the key to compute', async () => {
  const seen = [];
  const g = new SnapshotGroup({ name: 'gb', compute: async (k) => { seen.push(k); return k + '!'; } });
  assert.strictEqual((await g.get('NIFTY').read()).value, 'NIFTY!');
  assert.strictEqual((await g.get('SENSEX').read()).value, 'SENSEX!');
  assert.strictEqual(g.get('NIFTY'), g.get('NIFTY'));
  assert.strictEqual(g.all().length, 2);
  assert.strictEqual(g.get('NIFTY').name, 'gb:NIFTY');
  assert.deepStrictEqual(seen, ['NIFTY', 'SENSEX']);
});

t('§1 withDeadline: value, timeout and rejection are three different answers', async () => {
  assert.deepStrictEqual(await withDeadline(async () => 7, 50), { ok: true, value: 7 });
  const to = await withDeadline(() => sleep(100), 10, 'nse');
  assert.strictEqual(to.ok, false); assert.strictEqual(to.timedOut, true); assert.ok(/nse: no answer within 10ms/.test(to.error.message));
  const rj = await withDeadline(async () => { throw new Error('boom'); }, 50);
  assert.strictEqual(rj.ok, false); assert.ok(!rj.timedOut); assert.strictEqual(rj.error.message, 'boom');
});

/* ═══ §2 — timing, in-process ═════════════════════════════════════════════ */

t('§2 PERFORMANCE: a 1.5 s computation — warm read < 50 ms, cold read bounded by coldWaitMs', async () => {
  const s = new RouteSnapshot({ name: 'slow', maxAgeMs: 60_000, coldWaitMs: 200, compute: () => sleep(1500).then(() => 'v') });
  let t0 = Date.now();
  const cold = await s.read();
  const coldMs = Date.now() - t0;
  assert.strictEqual(cold.state, 'PENDING');
  assert.ok(coldMs < 400, `cold ${coldMs} ms (bound 200 ms)`);
  await sleep(1400);
  const ms = [];
  for (let i = 0; i < 10; i++) { t0 = process.hrtime.bigint(); await s.read(); ms.push(Number(process.hrtime.bigint() - t0) / 1e6); }
  const worst = Math.max(...ms);
  assert.ok(worst < 50, `warm worst of 10 = ${worst.toFixed(2)} ms`);
  console.log(`      measured: cold ${coldMs} ms (PENDING), warm worst-of-10 ${worst.toFixed(3)} ms`);
});

/* ═══ §3 — the opt-at-low ledger batch ════════════════════════════════════ */

const SRV = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const fnSrc = (name) => {
  const i = SRV.indexOf(`function ${name}(`);
  assert.ok(i >= 0, `${name} is in server.js`);
  const j = SRV.indexOf('\nfunction ', i + 10);
  const k = SRV.indexOf('\napp.', i + 10);
  const end = [j, k].filter((x) => x > 0).reduce((a, b) => Math.min(a, b), SRV.length);
  return SRV.slice(i, end);
};
function ledgerHarness(startRows) {
  const io = { reads: 0, writes: 0, written: null };
  let disk = JSON.parse(JSON.stringify({ version: 1, rows: startRows }));
  const factory = new Function('io', 'getDisk', 'setDisk', `
    const instrumentRegistry = { nextExpiry: () => '2026-10-15' };
    const _istDateStr = () => '2026-10-12';
    function _readOptLowOutcomes() { io.reads++; return JSON.parse(JSON.stringify(getDisk())); }
    function _writeOptLowOutcomes(doc) { io.writes++; setDisk(JSON.parse(JSON.stringify(doc))); return true; }
    ${fnSrc('_resolveOptLowOutcome')}
    ${fnSrc('_optLowBatch')}
    ${fnSrc('_retainOptLowRows')}
    ${fnSrc('_flushOptLowBatch')}
    ${fnSrc('_trackOptLowResearchOutcome')}
    return { _optLowBatch, _flushOptLowBatch, _trackOptLowResearchOutcome };`);
  const api = factory(io, () => disk, (d) => { disk = d; });
  return { io, api, disk: () => disk };
}
const sampleRows = () => Array.from({ length: 40 }, (_, k) => ({
  date: '2026-10-12', inst: 'NIFTY', strike: 25000 + 50 * (k % 20), type: k % 2 ? 'CE' : 'PE',
  lowAt: 1000 + (k % 20), last: 10 + k, low: 8, high: 30, buyStartStatus: ['START', 'WATCH', 'AVOID', 'WAIT'][k % 4],
  sellPlan: { target1: 16, target2: 22, finalTarget: 28, stop: 7.84 }, retest: { retestStatus: 'RETESTING' },
}));
const existing = [
  { id: '2026-10-12|NIFTY|25000|PE|1000', day: '2026-10-12', inst: 'NIFTY', strike: 25000, type: 'PE', signal: 'START', entry: 9, status: 'PENDING', reason: 'r' },
  { id: '2026-08-01|NIFTY|1|CE|1', day: '2026-08-01', status: 'PENDING' },
];

t('§3 REGRESSION: N rows → the ledger is read ONCE and written ONCE (was N reads + N writes of 6.4 MB)', () => {
  const h = ledgerHarness(existing);
  const batch = h.api._optLowBatch();
  let tracked = 0;
  for (const row of sampleRows()) if (h.api._trackOptLowResearchOutcome(row, batch)) tracked++;
  assert.ok(tracked >= 30, `${tracked} rows tracked`);
  assert.strictEqual(h.io.writes, 0, 'nothing is written per row');
  assert.strictEqual(h.api._flushOptLowBatch(batch), true);
  assert.strictEqual(h.io.reads, 1);
  assert.strictEqual(h.io.writes, 1);
  assert.strictEqual(h.api._flushOptLowBatch(batch), false, 'a clean batch is not written twice');
  assert.strictEqual(h.io.writes, 1);
});

t('§3 CHARACTERIZATION: the batched ledger equals the once-per-row ledger (ids, statuses, history, retention)', () => {
  const realNow = Date.now;
  Date.now = () => 1_760_000_000_000;             // both paths stamp the same `now`
  try {
    const a = ledgerHarness(existing), b = ledgerHarness(existing);
    const rows = sampleRows();
    const outA = rows.map((r) => a.api._trackOptLowResearchOutcome(r));          // old path: per row
    const batch = b.api._optLowBatch();
    const outB = rows.map((r) => b.api._trackOptLowResearchOutcome(r, batch));
    b.api._flushOptLowBatch(batch);
    assert.deepStrictEqual(outB, outA, 'the per-row results the page shows are identical');
    assert.deepStrictEqual(b.disk(), a.disk(), 'and the ledger on disk is identical');
    assert.ok(a.io.writes >= 30 && b.io.writes === 1, `old path wrote ${a.io.writes}×, batch wrote ${b.io.writes}×`);
  } finally { Date.now = realNow; }
});

/* ═══ §4 — server.js wiring ═══════════════════════════════════════════════ */

const routeSrc = (route) => {
  const i = SRV.indexOf(`app.get('${route}'`);
  assert.ok(i >= 0, `${route} is registered`);
  return SRV.slice(i, SRV.indexOf('\n});', i));
};

t('§4 /api/regime and /api/event-filter read ONE shared regime snapshot', () => {
  assert.ok(/_regimeSnap\.read\(/.test(routeSrc('/api/regime')));
  const ef = routeSrc('/api/event-filter');
  assert.ok(/_regimeSnap\.read\(/.test(ef), 'event-filter reads the regime snapshot');
  assert.ok(!/_assembleSignalContext/.test(ef.replace(/\/\*[\s\S]*?\*\//g, '')),'and no longer assembles spot + chain + master signal it never used');
  assert.ok(/_eventFilterFor\(\{ regime: reg \}\)/.test(ef), '_eventFilterFor gets the regime it reads');
  assert.ok(/verdict: 'n\/a'/.test(ef), "a failed instrument keeps its { verdict: 'n/a' }");
  const snap = SRV.slice(SRV.indexOf('const _regimeSnap = _routeSnap('), SRV.indexOf("app.get('/api/regime'"));
  assert.ok(/Promise\.all\(insts\.map\(\(i\) => _withDeadline\(\(\) => _computeRegime\(i\)/.test(snap), 'instruments in parallel, each with a deadline');
});

t('§4 confirmed-signals, gamma-blast/detect, opt-at-low/accuracy, build-symbols answer from snapshots', () => {
  assert.ok(/_cfSnap\.read\(/.test(routeSrc('/api/confirmed-signals')));
  assert.ok(/await _cfSnap\.refresh\(\)/.test(SRV), 'the 60 s market-hours loop refreshes the same snapshot');
  const gb = routeSrc('/api/gamma-blast/detect');
  assert.ok(/_gbDetectSnaps\.get\(inst\)\.read\(/.test(gb));
  assert.ok(/hasOwnProperty\.call\(INSTRUMENT_META, inst\)/.test(gb), 'snapshot keys are bounded to the known instruments');
  assert.ok(/_optLowAccSnap\.read\(/.test(routeSrc('/api/opt-at-low/accuracy')));
  const bs = routeSrc('/api/ami-signals/build-symbols');
  assert.ok(/_dashSymSnap\.read\(/.test(bs));
  assert.ok(/if \(!wantWrite\)/.test(bs) && /const b = await _buildDashboardSymbols\(\);/.test(bs),
    '?write=1 always builds fresh — the scanned file is never written from a cached build');
  for (const r of ['/api/regime', '/api/event-filter', '/api/confirmed-signals', '/api/gamma-blast/detect',
                   '/api/opt-at-low/accuracy', '/api/ami-signals/build-symbols']) {
    assert.ok(/_snapRespond\(res, r,/.test(routeSrc(r)), `${r} answers through respond() → computedAt/ageSec/stale`);
  }
});

t('§4 /api/opt-at-low batches its ledger and drops the kept copy on a throw', () => {
  const H = SRV.slice(SRV.indexOf("app.get('/api/opt-at-low',"), SRV.indexOf("app.get('/api/opt-at-low/verify'"));
  assert.ok(/const outcomeBatch = _optLowBatch\(\);/.test(H));
  assert.ok(/_trackOptLowResearchOutcome\(outRow, outcomeBatch\)/.test(H));
  assert.ok(/_flushOptLowBatch\(outcomeBatch\);/.test(H));
  assert.ok(/_optLowDocCache = null;/.test(H), 'a throw mid-batch forgets the kept copy');
  const rd = fnSrc('_readOptLowOutcomes');
  assert.ok(/c\.mtimeMs === st\.mtimeMs && c\.size === st\.size/.test(rd), 'the kept parse is keyed on mtime AND size');
  const wr = fnSrc('_writeOptLowOutcomes');
  assert.ok(/catch \(e\) \{ _optLowDocCache = null;/.test(wr), 'a failed write drops the kept copy — memory never runs ahead of disk');
});

t('§4 /api/fo-monitor/filings: 3 s default wait, the last good read shown AGED, never as fresh', () => {
  const H = routeSrc('/api/fo-monitor/filings');
  assert.ok(/Number\(req\.query\.waitMs\) \|\| 3000/.test(H));
  assert.ok(/_nseAnn\.fetch\(\{ force: req\.query\.force === '1', wait: false \}\)/.test(H), 'T168: the page never waits on an in-flight fetch when a last good read exists');
  assert.ok(/_nseAnn\.lastGood\(\)/.test(H));
  assert.ok(/servedFrom = 'LAST_GOOD'/.test(H));
  assert.ok(/stale: servedFrom === 'LAST_GOOD' \|\| servedFrom === 'NONE'/.test(H));
  assert.ok(/computedAt: r\.at \?/.test(H) && /ageSec/.test(H));
});

t('§4 keep-warm rides the shared minute tick — no new setInterval', () => {
  assert.ok(/_onSharedTick\('route-snapshots-keep-warm', 60 \* 1000/.test(SRV));
  assert.strictEqual((SRV.match(/setInterval\(/g) || []).length, 16, 'the timer ratchet holds at 16');
});

/* ═══ §5 — nse-announcements.lastGood ═════════════════════════════════════ */

t('§5 lastGood(): null before any success, the real rows after, untouched by a later failure', async () => {
  const { NseAnnouncements } = require('../nse-announcements.js');
  let mode = 'ok';
  const fakeFetch = async (url) => {
    if (mode === 'fail') throw new Error('timeout');
    if (!/api/.test(String(url))) return { ok: true, status: 200, headers: { getSetCookie: () => ['a=b; Path=/'] }, text: async () => '' };
    return { ok: true, status: 200, text: async () => JSON.stringify([{ symbol: 'RELIANCE', desc: 'Board meeting', an_dt: '12-Oct-2026 10:00:00', attchmntFile: 'x.pdf' }]) };
  };
  const n = new NseAnnouncements({ fetch: fakeFetch, minGapMs: 0 });
  assert.strictEqual(n.lastGood(), null);
  const r = await n.fetch();
  assert.ok(r.ok);
  const lg = n.lastGood();
  assert.ok(lg && Array.isArray(lg.rows) && lg.rows.length === r.rows.length && lg.at === r.at);
  mode = 'fail';
  const f = await n.fetch({ force: true });
  assert.strictEqual(f.ok, false);
  assert.strictEqual(n.lastGood().at, lg.at, 'a failure does not erase or re-date the last good read');
});

(async () => {
  /* the snapshot's timers are unref'd (they must never hold the bot open); this one holds the TEST open */
  const hold = setInterval(() => {}, 1000);
  console.log('\nroute-snapshot (T40)');
  for (const { name, fn } of tests) {
    try { await fn(); passed++; console.log(`  ✓ ${name}`); }
    catch (e) { failures++; console.log(`  ✗ ${name}\n      ${e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n      ') : e}`); }
  }
  clearInterval(hold);
  console.log(`\n${failures === 0 ? 'PASS' : 'FAIL'} — ${passed} passed, ${failures} failing`);
  process.exit(failures === 0 ? 0 : 1);
})();
