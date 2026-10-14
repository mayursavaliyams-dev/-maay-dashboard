'use strict';
/**
 * T233 — GET /api/subscriptions/plan must be a pure preview (S2 MAILBOX 2026-10-14 19:3x).
 *
 * @test:unit @test:regression
 *
 * Before: the route called M.plan(), which set this.last, lastLtp, beyondSince and missingSince — an after-close GET
 * stamped 2,554 "missing since 19:33" keys, so the next morning's first dry-run plan would report a ~13 h oldest-missing
 * age and drop candidates whose 15-min wait had already elapsed.
 *   1 plan(t, { preview: true }) returns the same adds / drops / summary numbers as a real plan
 *   2 it leaves last, lastLtp, beyondSince, missingSince and stats.plans exactly as they were
 *   3 a later real tick sees ages counted from its own first sighting, not from the preview
 *   4 the mount's /plan handler asks for a preview and says so in its answer
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SubscriptionManager } = require('../subscription-manager.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const T = Date.parse('2026-10-14T19:33:00+05:30');
const cn = {
  foStocks: () => [{ symbol: 'AAA', eqSecurityId: '100' }],
  expiriesOf: () => ['2026-10-27'],
  contractsOf: (u) => { const out = []; for (let i = 0; i < 21; i++) for (const t of ['CE', 'PE']) out.push({ securityId: String((u === 'NIFTY' ? 9000 : 1000) + i * 2 + (t === 'PE' ? 1 : 0)), exchange: 'NSE', optionType: t, strike: (u === 'NIFTY' ? 24000 : 100) + i * (u === 'NIFTY' ? 50 : 10) }); return out; },
};
const cfg = { enabled: true, dryRun: true, killSwitch: false, intervalSec: 60, moveTriggerPct: 0.5, moveCheckSec: 5, indices: ['NIFTY'], stockStrikesEachSide: 3, indexStrikesEachSide: 3,
  nextExpiryIfDaysLeftLe: 2, dropBeyondStrikes: 3, dropAfterMin: 15, batchSize: 100, maxMsgPerSec: 1, perConnection: 5000, budgetPct: 90, maxConnections: 5, allowExtraConnections: false,
  alertConnectionPct: 90, alertRequiredMissingMin: 2, resyncCheckSec: 30, protectAlertMin: 30 };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'subs-t233-'));

function world() {
  const feed = { last: new Map([['IDX_I:13', { last_price: 24500 }], ['NSE_EQ:100', { last_price: 200 }]]), wanted: new Map(), sent: new Set() };
  /* one ws-bars option far below the band → a drop candidate (beyondSince is stamped on first sighting) */
  const opts = new Map([['AAA|CE|100', { key: 'AAA|CE|100', seg: 'NSE_FNO', id: 1000, meta: { sym: 'AAA', type: 'CE', strike: 100, expiry: '2026-10-27' } }]]);
  feed.wanted.set('NSE_FNO:1000', {});
  const W = { opts, registerOptions: () => 0, unregisterOptions: () => [] };
  const M = new SubscriptionManager({ now: () => T, cfgFn: () => cfg, cn, indexMeta: { NIFTY: { id: 13 } }, feedFn: () => feed, wsBarsFn: () => W,
    a8Fn: () => new Set(), resultsFn: () => new Set(), positionsFn: () => new Set(), alertsFn: () => new Set(), runningFn: () => new Set(),
    emitFn: () => null, logDir: TMP, log: { warn() {}, log() {} } });
  return M;
}
const snap = (M) => JSON.stringify({ last: M.last, lastLtp: [...M.lastLtp], beyond: [...M.beyondSince], missing: [...M.missingSince], plans: M.stats.plans });

console.log('§1-2 preview leaves the manager untouched');
{
  const M = world();
  const before = snap(M);
  const P = M.plan(T, { preview: true });
  ok(snap(M) === before, 'preview: last, lastLtp, beyondSince, missingSince, stats.plans unchanged');
  ok(P.summary.preview === true && P.summary.required === 28 && P.adds.length === 28 && P.dropCandidates.length === 1 && P.summary.missingRequired === 28, 'preview: same numbers a real plan reports (28 required = NIFTY 14 + AAA 14, 28 adds, 1 drop candidate, 28 missing)');
  const R = world().plan(T);
  ok(R.summary.required === P.summary.required && R.adds.length === P.adds.length && R.dropCandidates.length === P.dropCandidates.length && R.summary.oldestMissingMin === P.summary.oldestMissingMin && !R.summary.preview, 'real plan: same counts, no preview flag');
}

console.log('§3 a later real tick counts ages from its own first sighting');
{
  const M = world();
  M.plan(T, { preview: true });
  const t2 = T + 13 * 3600e3;   // next morning
  const P = M.plan(t2);
  ok(P.summary.oldestMissingMin === 0 && P.dropCandidates[0].ageMin === 0 && P.drops.length === 0, 'next real plan: oldest missing 0 min, drop candidate age 0 → not dropped (the 15-min wait starts now)');
  const old = world(); old.plan(T); const Q = old.plan(t2);
  ok(Q.summary.oldestMissingMin === 780 && Q.drops.length === 1, 'control: a real 19:33 plan WOULD carry 780 min and an elapsed drop wait (the bug S2 saw)');
}

console.log('§4 the route asks for a preview');
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'subscription-manager.mount.js'), 'utf8');
  const h = src.slice(src.indexOf("app.get('/api/subscriptions/plan'"), src.indexOf("app.get('/api/subscriptions/report'"));
  ok(/M\.plan\(Date\.now\(\),\s*\{\s*preview:\s*true\s*\}\)/.test(h) && /preview:\s*true/.test(h.slice(h.indexOf('res.json'))), '/api/subscriptions/plan calls plan(…, { preview: true }) and answers preview: true');
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\nsubscription-plan-preview-t233: ${n} passed`);
