'use strict';
/**
 * T166 + T167 — characterization FIRST (2026-10-13, market hours, no live code changed).
 * Run: node test/news-panel-states-t166-t167.test.js
 *
 * @test:characterization @test:regression @test:unit
 *
 * Measured 10-13 10:04 (S2 T165 sweep + S1 probe, 0 Dhan):
 *   nse-results — NSE stopped filling Financial_Results.xml upstream (newest item 2026-08-24) while the announcements
 *                 RSS is fresh → the panel says STALE; T166 wants DEAD_UPSTREAM (the publisher stopped, not our reader).
 *   nse-deals   — 21 of 42 reads time out, the other half answer → the panel says FAIL whenever the LAST read failed;
 *                 T167 wants DEGRADED (some reads OK, last good kept) and FAIL only when nothing works.
 * S2 (MAILBOX 10:38, T169) already paints exactly DEGRADED (amber) and DEAD_UPSTREAM (red) as sent.
 *
 * news-panel.js sources() (line 263) is pinned below on injected sources and an injected clock (no network).
 * §1 = behaviour that must survive T166/T167. §2 = today's states; the fix flips each §2 assertion on purpose.
 */

const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const NP = require('../news-panel.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const DAY = 86400e3;
let clock = Date.parse('2026-10-13T10:04:00+05:30');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'np-t166-'));

let dealsFail = false, neverFail = true;
const sources = [
  { key: 'nse-ann', name: 'NSE announcements (RSS)', kind: 'FILING', every: 60e3,
    read: async () => [{ id: 'a1', at: clock - 60e3, title: 'X Limited — Outcome of Board Meeting', symbols: [] }] },
  { key: 'nse-results', name: 'NSE financial results (RSS)', kind: 'RESULT', every: 120e3,
    read: async () => [{ id: 'r1', at: Date.parse('2026-08-24T17:39:00+05:30'), title: 'Old Co — Financial Results', symbols: [] }] },
  { key: 'nse-deals', name: 'NSE bulk / block deals', kind: 'DEAL', every: 600e3,
    read: async () => { if (dealsFail) throw new Error('UNREACHABLE: The operation was aborted due to timeout'); return [{ id: 'd1', at: clock - 3600e3, title: 'BLOCK deal: X BUY 1,000 INFY @ 1500', symbols: ['INFY'], side: 'BUY' }]; } },
  { key: 'never', name: 'A source that never answered', kind: 'REGULATOR', every: 600e3,
    read: async () => { if (neverFail) throw new Error('HTTP 403'); return []; } },
];
const P = NP.create({ dir, now: () => clock, sources, foSymbols: () => ['INFY'], detect: () => [], classify: () => ({ verdict: 'UNMAPPED' }), details: false });
const stateOf = (k) => P.sources().find((s) => s.key === k);

(async () => {
  await P.tick();
  console.log('§1 must survive T166/T167');
  ok(stateOf('nse-ann').state === 'OK', 'a fresh source that answered is OK');
  ok(stateOf('never').state === 'FAIL' && stateOf('never').failed === 1 && /403/.test(stateOf('never').error),
    'a source that has NEVER answered stays FAIL with its error (not DEGRADED: nothing to fall back on)');
  ok(stateOf('nse-deals').state === 'OK' && stateOf('nse-deals').failed === 0, 'deals answered on the first read → OK');

  dealsFail = true; clock += 600e3; await P.tick();
  const d = stateOf('nse-deals');
  ok(d.reads === 2 && d.failed === 1 && /timeout/.test(d.error), 'the second deals read timed out: reads 2, failed 1, error kept');

  dealsFail = false; clock += 600e3; await P.tick();
  ok(stateOf('nse-deals').state === 'OK' && stateOf('nse-deals').error === null, 'the next good read clears the error → OK again');

  console.log('§2 after the fix (T166/T167, 2026-10-13 16:1x)');
  ok(stateOf('nse-results').state === 'DEAD_UPSTREAM' && stateOf('nse-ann').state === 'OK' && /^newest item 49 days old while nse-ann is fresh/.test(stateOf('nse-results').reason),
    'T166: results newest item 50 days old while the announcements RSS is fresh = DEAD_UPSTREAM + reason');
  ok(stateOf('nse-results').newestAt === Date.parse('2026-08-24T17:39:00+05:30') && clock - stateOf('nse-results').newestAt > 49 * DAY,
    'the panel already carries newestAt (the age S2 shows for DEAD_UPSTREAM)');

  dealsFail = true; clock += 600e3; await P.tick();
  const d2 = stateOf('nse-deals');
  ok(d2.state === 'DEGRADED' && d2.reads === 4 && d2.failed === 2 && d2.reason === '2 of 4 reads failed; showing the last good read',
    `T167: 2 of 4 reads OK, the last failed, a good read 1 cadence ago = DEGRADED + reason (${d2.failed} of ${d2.reads})`);

  console.log('§3 edges');
  clock += 4 * 600e3; await P.tick();
  ok(stateOf('nse-deals').state === 'FAIL', 'still failing and no good read within 3 cadences → FAIL (DEGRADED does not last forever)');
  ok(stateOf('never').state === 'FAIL' && stateOf('never').reason === null, 'never answered stays FAIL, no DEGRADED reason');
  const solo = NP.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'np-t166b-')), now: () => clock, sources: [sources[1]], foSymbols: () => [], detect: () => [], classify: () => ({ verdict: 'UNMAPPED' }), details: false });
  await solo.tick();
  ok(solo.sources()[0].state === 'STALE', 'an old file with no fresh peer of the same publisher stays STALE (no evidence the publisher stopped)');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\nnews-panel-states-t166-t167: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
