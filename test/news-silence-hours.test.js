'use strict';
/**
 * news-engine silence, judged against the source's own hour of day.
 * Run: node test/news-silence-hours.test.js
 *
 * @test:unit @test:regression @test:boundary @test:failure
 *
 * THE THING THIS GUARDS
 *
 * 2026-09-17: two SILENT alerts, Mint at 01:47 IST and ET Markets at 02:47 IST,
 * every fetch OK. It was the Indian night. And the opposite mistake is just as
 * available: over the real archive ET Economy publishes ~6 items a day in the
 * 00:00 IST hour, so a flat "mute the night" rule would hide a real failure there.
 * The rule is the source's own history for those hours.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const STORE = fs.mkdtempSync(path.join(os.tmpdir(), 'news-hours-'));
process.env.NEWS_STORE_DIR = STORE;
process.env.NEWS_SOURCES = JSON.stringify([
  { id: 'day', name: 'Day desk', url: 'http://day.test/rss', weight: 1 },
  { id: 'night', name: 'Night desk', url: 'http://night.test/rss', weight: 1 },
]);
const NE = require(path.join(__dirname, '..', 'news-engine.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* Ten days of archive. "day" publishes 12 items between 10:00 and 11:00 IST and
   nothing at night. "night" publishes 8 items between 00:00 and 01:00 IST too. */
const IST = 330 * 60000;
const dayStart = (d) => Date.parse(`2026-09-${String(d).padStart(2, '0')}T00:00:00Z`) - IST;   // 00:00 IST
for (let d = 5; d <= 14; d++) {
  const rows = [];
  for (let i = 0; i < 12; i++) rows.push({ id: `d${d}-${i}`, title: `day ${d} ${i}`, source: 'day', capturedAt: new Date(dayStart(d) + 10 * 3600e3 + i * 5 * 60000).toISOString() });
  for (let i = 0; i < 8; i++) rows.push({ id: `n${d}-${i}`, title: `night ${d} ${i}`, source: 'night', capturedAt: new Date(dayStart(d) + i * 7 * 60000).toISOString() });
  fs.writeFileSync(path.join(STORE, `news-2026-09-${String(d).padStart(2, '0')}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}

function silentAt(sourceId, fromMs, toMs, medianMin = 10) {
  const e = new NE.NewsEngine({ fetch: async () => { throw new Error('offline'); }, now: () => toMs });
  const h = e._srcHealth(sourceId, sourceId);
  h.gaps = Array.from({ length: 20 }, () => medianMin * 60000);
  h.lastNewItemAt = fromMs;
  return { row: e.silence(toMs).sources.find((s) => s.id === sourceId), engine: e };
}

console.log('news-silence-hours\n');

const d15 = dayStart(15);
const p = NE.hourlyProfile(STORE, { now: d15 + 12 * 3600e3 });
ok(p.files === 10 && p.sources.day.days === 10 && p.sources.day.byHour[10] === 120, 'the profile counts 10 days and 120 day-desk items in the 10:00 IST hour');
ok(p.sources.day.byHour[2] === 0 && p.sources.night.byHour[0] === 80, 'and none at 02:00, while the night desk has 80 at 00:00');

const quiet = silentAt('day', d15 + 1 * 3600e3 + 16 * 60000, d15 + 1 * 3600e3 + 47 * 60000).row;   // 01:16-01:47 IST
ok(quiet.status === 'QUIET_HOURS' && quiet.expectedInSpan === 0,
  'the day desk quiet for 31 minutes at 01:47 IST is QUIET_HOURS — the shape of both real 2026-09-17 alerts — and is NOT alerted');
ok(/Quiet, not broken/.test(quiet.why) && /100% of the time/.test(quiet.why), 'and it says why, with the chance of seeing nothing');

const real = silentAt('day', d15 + 10 * 3600e3, d15 + 10 * 3600e3 + 40 * 60000).row;   // 10:00-10:40 IST
ok(real.status === 'SILENT' && real.expectedInSpan === 8,
  'the same desk dead for 40 minutes at 10:00 IST, when 8 items are expected, IS SILENT');

const night = silentAt('night', d15 + 0, d15 + 50 * 60000).row;   // 00:00-00:50 IST
ok(night.status === 'SILENT' && night.expectedInSpan >= 3,
  'and a desk that DOES publish at midnight is SILENT when it stops at midnight — a flat night mute would have hidden this');

const edge = silentAt('night', d15 + 0, d15 + 22 * 60000 + 30 * 60000).row;
ok(['SILENT', 'QUIET_HOURS'].includes(edge.status) && (edge.status === 'SILENT') === (edge.expectedInSpan >= NE.SILENT_MIN_EXPECTED),
  `the boundary is exactly ${NE.SILENT_MIN_EXPECTED} expected items (zero seen when 3 are expected is a ~5% chance)`);

/* No profile: the old rule, unchanged. */
const EMPTY = fs.mkdtempSync(path.join(os.tmpdir(), 'news-hours-empty-'));
const few = NE.hourlyProfile(EMPTY, { now: d15 });
ok(few.files === 0, 'an empty archive gives no profile');

const e2 = new NE.NewsEngine({ fetch: async () => { throw new Error('offline'); }, now: () => d15 + 3600e3 });
e2._profile = { builtFor: new Date(d15 + 3600e3 + IST).toISOString().slice(0, 10), sources: { day: { byHour: new Array(24).fill(0), days: 3, items: 0 } } };
const h2 = e2._srcHealth('day', 'day'); h2.gaps = Array.from({ length: 20 }, () => 600000); h2.lastNewItemAt = d15;
const noProfile = e2.silence(d15 + 3600e3).sources.find((s) => s.id === 'day');
ok(noProfile.status === 'SILENT' && noProfile.expectedInSpan === null,
  `with fewer than ${NE.PROFILE_MIN_DAYS} days of history the hour test is SKIPPED and the old rule stands — no profile is not a reason to stay quiet`);

fs.rmSync(STORE, { recursive: true, force: true });
fs.rmSync(EMPTY, { recursive: true, force: true });
console.log(`\n${pass} assertions passed`);
