'use strict';
const assert = require('assert');
const { EmaFastTracker } = require('../ema-fast/tracker');
const { Ema } = require('../vendor/oneside-kit/lib/ema');
let pass = 0; const t = (n, f) => { f(); pass++; console.log('ok', n); };

t('incremental EMA == batch EMA', () => {
  const cl = [100, 101, 99, 102, 105, 103, 104, 108, 107, 110, 109, 111];
  const tr = new EmaFastTracker(); tr._get('A', '3m');
  cl.forEach((c, i) => tr.onBarClose('A', '3m', c, i));
  const e9 = new Ema(9), e21 = new Ema(21); cl.forEach(c => { e9.update(c); e21.update(c); });
  const s = tr.state.get('A|3m');
  assert.ok(Math.abs(s.fast.value - e9.value) < 1e-12 && Math.abs(s.slow.value - e21.value) < 1e-12);
});
t('trigger price is exact: close at trigger -> EMAs equal', () => {
  const tr = new EmaFastTracker(); const trig = tr.seed('B', '3m', 98, 100);
  assert.strictEqual(trig.side, 'UP');
  const f = new Ema(9, 98), s = new Ema(21, 100); f.update(trig.price); s.update(trig.price);
  assert.ok(Math.abs(f.value - s.value) < 1e-9);
});
t('stages PROVISIONAL -> CONFIRMED -> VERIFIED', () => {
  const tr = new EmaFastTracker(); const trig = tr.seed('C', '3m', 98, 100);
  assert.strictEqual(tr.onTick('C', '3m', trig.price - 1, 1), null);
  const sig = tr.onTick('C', '3m', trig.price + 0.5, 2); assert.strictEqual(sig.stage, 'PROVISIONAL');
  const c = tr.onBarClose('C', '3m', trig.price + 1, 3); assert.strictEqual(c.stage, 'CONFIRMED');
  tr.verify(c, trig.price + 1.01, 4); assert.strictEqual(c.stage, 'VERIFIED');
});
t('REST disagreement -> REJECTED with reason', () => {
  const tr = new EmaFastTracker(); const trig = tr.seed('D', '3m', 98, 100);
  const c = tr.onBarClose('D', '3m', trig.price + 1, 1);
  tr.verify(c, trig.price + 10, 2);
  assert.strictEqual(c.stage, 'REJECTED'); assert.strictEqual(c.history.at(-1).reason, 'REST_DISAGREES');
});
t('provisional that closes back below trigger -> REJECTED', () => {
  const tr = new EmaFastTracker(); const trig = tr.seed('E', '3m', 98, 100);
  const p = tr.onTick('E', '3m', trig.price + 1, 1);
  assert.strictEqual(tr.onBarClose('E', '3m', trig.price - 1, 2), null);
  assert.strictEqual(p.stage, 'REJECTED');
});
t('REST missing -> REJECTED', () => {
  const tr = new EmaFastTracker(); const trig = tr.seed('F', '3m', 102, 100);
  const c = tr.onBarClose('F', '3m', trig.price - 1, 1); assert.strictEqual(c.side, 'DOWN');
  tr.verify(c, null, 2); assert.strictEqual(c.history.at(-1).reason, 'REST_MISSING');
});
console.log(`${pass} pass 0 fail`);

// ---- state file (STEP 3b item 1) ----
{
  const fs = require('fs'), os = require('os'), path = require('path');
  const S = require('../ema-fast/state');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emastate-'));
  const cl = Array.from({ length: 30 }, (_, i) => 100 + Math.sin(i / 3) * 5 + i * 0.2);
  t('state: short history -> null row', () => assert.strictEqual(S.rowFromCloses('A', '3m', cl.slice(0, 10)), null));
  t('state: save/load/seed round trip equals live tracker', () => {
    const row = S.rowFromCloses('A', '3m', cl);
    S.save('2026-11-23', [row, null], dir);
    assert.strictEqual(S.loadLatest('2026-11-23', dir), null);      // strictly before
    const doc = S.loadLatest('2026-11-24', dir);
    assert.strictEqual(doc.rows.length, 1);
    const tr = new EmaFastTracker(); const r = S.seedTracker(tr, doc);
    assert.deepStrictEqual(r, { seeded: 1, stateDate: '2026-11-23' });
    const ref = new EmaFastTracker(); ref._get('A', '3m'); cl.forEach((c, i) => ref.onBarClose('A', '3m', c, i));
    assert.ok(Math.abs(tr.trigger('A', '3m').price - ref.trigger('A', '3m').price) < 1e-9);
  });
  t('state: corrupt newest file falls back to previous; bad date rejected', () => {
    fs.writeFileSync(path.join(dir, '2026-11-25.json'), '{oops');
    assert.strictEqual(S.loadLatest('2026-11-26', dir).date, '2026-11-23');
    assert.throws(() => S.save('../x', [], dir));
  });
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`ema-fast: ${pass} pass`);

// ---- verify queue (STEP 3b item 3) ----
(async () => {
  const { VerifyQueue } = require('../ema-fast/verify-queue');
  const mk = () => { const tr = new EmaFastTracker(); tr.seed('A', '3m', 100, 100); return tr; };
  const confirmedSig = (tr, sym) => { tr.seed(sym, '3m', 99, 100); const trg = tr.trigger(sym, '3m');
    return tr.onBarClose(sym, '3m', trg.price + 3, 1); };
  let clock = 0; const now = () => clock;
  const tr = new EmaFastTracker();
  const sigs = ['A', 'B', 'C', 'D', 'E'].map((s) => confirmedSig(tr, s));
  assert.ok(sigs.every((s) => s && s.stage === 'CONFIRMED'));
  const calls = [];
  const vq = new VerifyQueue({ tracker: tr, now, maxPerSec: 2, dailyBudget: 4, fetchClose: async (s) => { calls.push(s); clock += 10; return sigs.find((x) => x.sym === s).close; } });
  sigs.forEach((s) => vq.enqueue(s)); vq.enqueue(sigs[0]);       // duplicate ignored
  assert.strictEqual(vq.q.length, 5);
  let r = await vq.pump(); assert.strictEqual(r.length, 2, 'rate limit 2/s');
  assert.ok(r.every((s) => s.stage === 'VERIFIED'));
  clock += 1000; r = await vq.pump(); assert.strictEqual(r.length, 2);
  clock += 1000; r = await vq.pump();                              // budget (4) gone -> REJECTED, no fetch
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].stage, 'REJECTED');
  assert.strictEqual(r[0].history.at(-1).reason, 'BUDGET_EXHAUSTED'); assert.strictEqual(calls.length, 4);
  assert.ok(vq.stats().p50Ms !== null);
  const tr2 = new EmaFastTracker(); const s2 = confirmedSig(tr2, 'X');
  const vq2 = new VerifyQueue({ tracker: tr2, now, fetchClose: async () => { throw new Error('boom'); } });
  vq2.enqueue(s2); await vq2.pump(); assert.strictEqual(s2.history.at(-1).reason, 'REST_MISSING');
  console.log('ema-fast verify-queue: 3 pass');
})().catch((e) => { console.error(e); process.exit(1); });

// ---- final reconcile + report (STEP 3b item 4) ----
{
  const { finalReconcile, summarize } = require('../ema-fast/report');
  const tr = new EmaFastTracker(); tr.seed('A', '3m', 99, 100);
  const trg = tr.trigger('A', '3m');
  tr.onTick('A', '3m', trg.price + 1, 100);
  const sig = tr.onBarClose('A', '3m', trg.price + 2, 400);
  tr.verify(sig, trg.price + 2, 900);
  assert.strictEqual(finalReconcile(sig, trg.price + 2).final, 'KEPT');
  assert.strictEqual(finalReconcile(sig, trg.price - 5).reason, 'OFFICIAL_NOT_CROSSED');
  assert.strictEqual(finalReconcile(sig, NaN).final, 'CHANGED');
  assert.strictEqual(finalReconcile({ stage: 'PROVISIONAL' }).reason, 'NEVER_CONFIRMED');
  sig.final = finalReconcile(sig, trg.price + 2);
  const sm = summarize(tr.signals, { oldDelayMs: 180000 });
  assert.strictEqual(sm.byStage.VERIFIED, 1); assert.strictEqual(sm.keptPct, 100);
  assert.strictEqual(sm.verifyDelayMs.p50, 500); assert.strictEqual(sm.provisionalLeadMs.p50, 300);
  assert.strictEqual(summarize([]).keptPct, null);
  console.log('ema-fast report: 7 pass');
}

// ---- writer (STEP 3b 15:35 job) ----
{
  const assert = require('assert'); const os = require('os'); const fs = require('fs'); const path = require('path');
  const { buildRows, writeState } = require('../ema-fast/writer');
  const closes = Array.from({ length: 30 }, (_, i) => 100 + i);
  const fetchCloses = async (sym) => (sym === 'A' ? closes : sym === 'B' ? closes.slice(0, 5) : sym === 'C' ? null : (() => { throw new Error('x'); })());
  (async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'emaw-'));
    const r = await writeState('2026-11-25', { symbols: ['A', 'B', 'C', 'D'], fetchCloses, maxPerSec: 0, dir });
    assert.strictEqual(r.rows, 1); assert.ok(r.saved && fs.existsSync(r.saved.file));
    assert.deepStrictEqual(r.gaps.map((g) => g.reason), ['TOO_SHORT', 'NO_DATA', 'FETCH_ERROR']);
    const e = await writeState('2026-11-26', { symbols: ['B'], fetchCloses, maxPerSec: 0, dir });
    assert.strictEqual(e.saved, null); assert.ok(!fs.existsSync(path.join(dir, '2026-11-26.json')));
    assert.deepStrictEqual((await buildRows({ symbols: [], fetchCloses })).rows, []);
    console.log('writer assertions OK');
  })().catch((e) => { console.error(e); process.exit(1); });
}

{ // mount view (read-only routes)
  const assert = require('assert');
  const { EmaFastTracker } = require('../ema-fast/tracker');
  const { view } = require('../ema-fast/mount');
  const t = new EmaFastTracker();
  t.seed('AAA', '3m', 100, 101);
  const v = view({ tracker: t, now: () => 0 });
  const a = v.triggers({ tf: '3m' });
  assert.strictEqual(a.ok, true); assert.strictEqual(a.info, 'INFO_ONLY'); assert.strictEqual(a.triggers.length, 1);
  assert.strictEqual(v.triggers({ sym: 'zzz' }).triggers.length, 0);
  const trig = t.trigger('AAA', '3m');
  if (trig && trig.side) { t.onTick('AAA', '3m', trig.side === 'UP' ? trig.price + 1 : trig.price - 1, 1); }
  assert.strictEqual(v.status().ok, true);
  assert.ok(v.status().counts.PROVISIONAL === (trig && trig.side ? 1 : undefined));
  assert.strictEqual(v.status().summary.keptPct, null);
  const routes = {}; require('../ema-fast/mount')({ get: (p, h) => { routes[p] = h; } }, { tracker: t });
  assert.deepStrictEqual(Object.keys(routes).sort(), ['/api/ema/fast-status', '/api/ema/triggers']);
  console.log('mount assertions OK');
}

{ // job schedule (pure)
  const assert = require('assert');
  const { dueJobs, key } = require('../ema-fast/jobs');
  const at = (hhmm) => Date.parse(`2026-11-25T${hhmm}:00+05:30`);
  const trading = (d) => d === '2026-11-25';
  assert.deepStrictEqual(dueJobs({ nowMs: at('08:59'), isTradingDay: trading }), []);
  assert.deepStrictEqual(dueJobs({ nowMs: at('09:00'), isTradingDay: trading }), ['SEED']);
  assert.deepStrictEqual(dueJobs({ nowMs: at('09:20'), isTradingDay: trading }), []);       // seed window missed -> not run late
  assert.deepStrictEqual(dueJobs({ nowMs: at('15:36'), isTradingDay: trading }), ['WRITER']);
  assert.deepStrictEqual(dueJobs({ nowMs: at('17:05'), isTradingDay: trading }), ['WRITER', 'REPORT']);
  const done = new Set([key(at('17:05'), 'WRITER')]);
  assert.deepStrictEqual(dueJobs({ nowMs: at('17:05'), isTradingDay: trading, done }), ['REPORT']);
  assert.deepStrictEqual(dueJobs({ nowMs: at('17:05'), isTradingDay: () => false }), []);
  assert.deepStrictEqual(dueJobs({ nowMs: at('17:05') }), []);
  console.log('jobs assertions OK');
}

// ---- runner (STEP 3b) ----
(async () => {
  const assert = require('node:assert');
  const { createRunner } = require('../ema-fast/runner');
  const T = (h, m) => Date.parse(`2026-11-25T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);
  let t = T(9, 1), calls = 0, flaky = 0;
  const r = createRunner({
    now: () => t, isTradingDay: (d) => d === '2026-11-25', maxTries: 2,
    handlers: { SEED: async () => { calls++; return { seeded: 5 }; }, WRITER: async () => { flaky++; throw new Error('boom'); } },
  });
  assert.deepStrictEqual(await r.tick(), ['SEED']);
  assert.deepStrictEqual(await r.tick(), []);              // done -> not again
  assert.strictEqual(calls, 1);
  t = T(15, 36);
  assert.deepStrictEqual(await r.tick(), ['WRITER']);       // fails -> retried
  assert.strictEqual(r.status().last.WRITER.ok, false);
  await r.tick(); await r.tick();                           // 3rd try exceeds maxTries 2 -> MAX_TRIES, done
  assert.strictEqual(flaky, 2);
  assert.strictEqual(r.status().last.WRITER.error, 'MAX_TRIES');
  t = T(9, 1) + 86400000 * 0; // holiday check
  const h = createRunner({ now: () => Date.parse('2026-11-24T09:01:00+05:30'), isTradingDay: () => false, handlers: { SEED: async () => 1 } });
  assert.deepStrictEqual(await h.tick(), []);
  console.log('runner assertions OK');
})().catch((e) => { console.error(e); process.exit(1); });

// ---- wire (STEP 3b) ----
(async () => {
  const assert = require('node:assert'); const os = require('os'); const fs = require('fs'); const path = require('path');
  const { wire } = require('../ema-fast/wire');
  const { EmaFastTracker } = require('../ema-fast/tracker');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'efwire-'));
  let t = Date.parse('2026-11-25T15:36:00+05:30');
  const closes = Array.from({ length: 30 }, (_, i) => 100 + i);
  const w = wire({ tracker: new EmaFastTracker(), symbols: ['AAA', 'BBB'], dir, now: () => t, isTradingDay: () => true,
    fetchCloses: async (s) => (s === 'AAA' ? closes : null), maxPerSec: 0 });
  assert.deepStrictEqual(w.handlers, ['SEED', 'WRITER']);
  assert.deepStrictEqual(await w.tick(), ['WRITER']);
  assert.strictEqual(w.status().last.WRITER.ok, true);
  assert.strictEqual(w.status().last.WRITER.result.rows, 1);
  assert.ok(fs.existsSync(path.join(dir, '2026-11-25.json')));
  t = Date.parse('2026-11-26T09:01:00+05:30');
  assert.deepStrictEqual(await w.tick(), ['SEED']);
  assert.strictEqual(w.status().last.SEED.result.seeded, 1);
  const bad = wire({ tracker: new EmaFastTracker(), symbols: ['X'], dir: fs.mkdtempSync(path.join(os.tmpdir(), 'efw2-')), now: () => Date.parse('2026-11-25T15:36:00+05:30'), isTradingDay: () => true, fetchCloses: async () => null, maxPerSec: 0 });
  await bad.tick();
  assert.strictEqual(bad.status().last.WRITER.ok, false);    // empty -> retried, no file
  console.log('wire assertions OK');
})().catch((e) => { console.error(e); process.exit(1); });

(async () => {
  const assert = require('assert');
  const { makeFetchCloses, foldCloses } = require('../ema-fast/closes');
  const base = Date.parse('2026-11-25T09:15:00+05:30');
  const mk = (i, c) => ({ ts: base + i * 60000, close: c });
  const rows = [mk(0, 10), mk(1, 11), mk(2, 12), mk(3, 13), mk(4, 14), mk(5, 15), mk(6, 16), mk(7, 17)]; // 2 full + 1 partial
  assert.deepStrictEqual(foldCloses(rows, 3), [12, 15]);
  assert.deepStrictEqual(foldCloses([{ ts: base - 60000, close: 5 }, { ts: NaN, close: 1 }], 3), []);
  let call;
  const f = makeFetchCloses({ history: { intraday: async (s, o) => { call = { s, o }; return rows; } }, today: '2026-11-25' });
  assert.deepStrictEqual(await f('AAA', '3m'), [12, 15]);
  assert.strictEqual(call.o.interval, '1'); assert.strictEqual(call.o.to, '2026-11-25');
  assert.strictEqual(await f('AAA', '1h'), null);
  const empty = makeFetchCloses({ history: { intraday: async () => [] }, today: '2026-11-25' });
  assert.strictEqual(await empty('AAA', '3m'), null);
  console.log('closes assertions OK');
})().catch((e) => { console.error(e); process.exit(1); });

// ---- report job (STEP 3b 17:00) ----
(async () => {
  const assert = require('assert'); const os = require('os'); const fs = require('fs'); const path = require('path');
  const { makeReport } = require('../ema-fast/report-job');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'efr-'));
  const r = await makeReport({ tracker: { signals: [] }, day: '2026-11-24', dir })();
  const j = JSON.parse(fs.readFileSync(r.file, 'utf8'));
  assert.strictEqual(j.total, 0); assert.strictEqual(j.keptPct, null); assert.strictEqual(j.infoOnly, true);
  console.log('ema-fast report-job: 3 pass');
})().catch((e) => { console.error(e); process.exit(1); });
