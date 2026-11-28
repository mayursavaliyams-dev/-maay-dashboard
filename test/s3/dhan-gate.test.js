'use strict';
/** test/s3/dhan-gate.test.js — backtest-s3/dhan-s3.js asks the shared counter BEFORE every request (offline:
 *  the gate and phase4-dhan.post are stubbed; the real data/api-calls file and Dhan are never touched). */
const assert = require('assert');
const path = require('path');
const D = require(path.join(__dirname, '..', '..', 'tools', 'phase4-dhan.js'));
let sent = 0;
D.post = async () => { sent++; return { ok: true, stub: true }; };
const S = require('../../backtest-s3/dhan-s3.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

(async () => {
  const asked = [];
  if (!S.inWindow()) {
    let e = null;
    try { await S.post('/v2/charts/intraday', {}); } catch (x) { e = x; }
    ok(e && e.code === 'S3_STOP' && sent === 0, 'outside 16:00–08:00 IST → S3_STOP, nothing sent (gate cases need the window; run at night)');
  } else {
    S._setNightCount(() => 0); /* isolate from the real night log (a busy night is ~19,950 and tripped the budget guard first) */
    S._setGate(async (ep) => { asked.push(ep); return { ok: false, code: 'DAY_LIMIT', reason: '48399 + 1 > 36000' }; });
    let e = null;
    try { await S.post('/v2/charts/intraday', {}); } catch (x) { e = x; }
    ok(e && e.code === 'S3_STOP' && /DAY_LIMIT/.test(e.message), 'counter refusal → S3_STOP with the counter code');
    ok(sent === 0, 'a refused call is never sent');
    ok(asked.length === 1 && asked[0] === '/v2/charts/intraday', 'the gate is asked once, with the endpoint');

    S._setGate(async () => null);
    e = null;
    try { await S.post('/v2/charts/intraday', {}); } catch (x) { e = x; }
    ok(e && e.code === 'S3_STOP' && sent === 0, 'no answer from the counter → fail closed');

    S._setNightCount(() => S.NIGHT_BUDGET);
    S._setGate(async () => { throw new Error('gate must not be asked'); });
    e = null;
    try { await S.post('/v2/charts/intraday', {}); } catch (x) { e = x; }
    ok(e && e.code === 'S3_STOP' && /night budget/.test(e.message) && sent === 0, 'night budget reached → S3_STOP before the counter is asked, nothing sent');
    S._setNightCount(() => 0);

    const order = [];
    S._setGate(async () => { order.push('gate'); return { ok: true, counted: true }; });
    D.post = async () => { order.push('send'); return { ok: true }; };
    const r = await S.post('/v2/charts/intraday', {});
    ok(r && r.ok && order.join(',') === 'gate,send', 'allowed → counted first, then sent');
  }
  /* owner 2026-11-28: weekend / NSE holiday → S3 window open all day (rule from api-calls.js + market-calendar.js) */
  {
    const t = (s) => Date.parse(s + '+05:30');
    const ist = (ms) => new Date(ms + 330 * 60e3).toISOString().slice(0, 16);
    ok(S.inWindow(t('2026-11-28T14:00:00')), 'Sat 2026-11-28 14:00 → inside the S3 window');
    ok(!S.inWindow(t('2026-11-30T14:00:00')) && S.inWindow(t('2026-11-30T16:00:00')) && !S.inWindow(t('2026-12-01T08:00:00')), 'Mon 14:00 outside, 16:00 inside, Tue 08:00 outside (trading days unchanged)');
    ok(S.inWindow(t('2026-11-24T11:00:00')), 'NSE holiday Tue 2026-11-24 11:00 → inside');
    ok(!S.inWindow(t('2026-11-08T11:00:00')), 'listed special session (Muhurat Sunday 2026-11-08) is a session day → 11:00 outside');
    ok(ist(S.openUntil(t('2026-11-27T17:00:00'))) === '2026-11-30T08:00' && ist(S.openUntil(t('2026-11-23T20:00:00'))) === '2026-11-25T08:00',
      'openUntil: Fri 17:00 → Mon 08:00 (whole weekend); Mon night before a holiday → the morning after the holiday');
    ok(ist(S.openUntil(t('2026-11-30T14:00:00'))) === '2026-12-01T08:00', 'openUntil while closed → the end of the next window');
    ok(!S.pastStopAt('07:30', t('2026-11-28T14:00:00')) && S.pastStopAt('15:00', t('2026-11-28T15:10:00')), 'pastStopAt on a weekend afternoon counts from 08:00 (07:30 = tomorrow, 15:00 = passed)');
    S._setNonTrading(() => { throw new Error('calendar broken'); });
    ok(!S.inWindow(t('2026-11-28T14:00:00')), 'calendar error → fail closed (normal 16:00–08:00)');
    S._setNonTrading(null);
  }
  /* chain pre-check: read-only counter status → wait reason or null (no spawn, no refused entry while the day is full) */
  ok(/tool limit/.test(S.counterWait({ ok: true, exists: true, total: 48399, toolLimit: 36000, remainingForTools: 0 })), 'counterWait: day over the tool limit → wait');
  ok(/no counter file/.test(S.counterWait({ ok: true, exists: false })), 'counterWait: no counter file → wait (0 calls)');
  ok(/unreadable/.test(S.counterWait({ ok: false, error: 'not JSON' })), 'counterWait: unreadable counter → wait');
  ok(/S3 cap/.test(S.counterWait({ ok: true, exists: true, total: 20000, toolLimit: 36000, remainingForTools: 16000, caps: { s3: 15000 }, bySource: { s3: 15000 } })), 'counterWait: S3 cap reached → wait');
  ok(S.counterWait({ ok: true, exists: true, total: 1000, toolLimit: 36000, remainingForTools: 35000, caps: { s3: 15000 }, bySource: { s3: 10 } }) === null, 'counterWait: room left → go (reserve() still decides per call)');
  console.log(`dhan-gate: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
