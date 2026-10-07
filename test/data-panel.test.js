'use strict';
/* @test:unit — new module (02-10-2026): data-panel, which broker feed / REST lane is slow. Contract tests with fake feeds. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const DP = require('../data-panel.js');
console.log('data-panel\n');
const at = (hh, mm, ss = 0) => Date.parse(`2026-10-05T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);

/* delay: Upstox ms, Dhan seconds (IST-shifted clock is not a delay) */
const t0 = at(10, 0);
ok(DP.lagMs({ at: t0, ltt: t0 - 800 }) === 800, 'Upstox trade time in ms → 0.8 s delay');
ok(DP.lagMs({ at: t0, ltt: Math.floor((t0 - 2000) / 1000) }) >= 2000 && DP.lagMs({ at: t0, ltt: Math.floor((t0 - 2000) / 1000) }) < 3000, 'Dhan trade time in seconds → 2 s delay');
const ist = DP.lagMs({ at: t0, ltt: Math.floor((t0 + 5.5 * 3600e3 - 1000) / 1000) }); ok(ist >= 1000 && ist < 2000, `a 5 h 30 m clock offset (Dhan IST epoch) is removed, never reported as a delay (${ist} ms)`);
const last = new Map([['a', { at: t0 - 1000, ltt: t0 - 1500 }], ['b', { at: t0 - 2000, ltt: t0 - 6000 }], ['c', { at: t0 - 60e3, ltt: t0 - 3600e3 }]]);
const ls = DP.lagStats(last, t0); ok(ls.ticks15s === 2 && ls.p50ms != null && ls.p90ms === 4000, 'only ticks of the last 15 s count (a quiet contract\'s old trade is not a delay)');

/* module with fake feeds */
let clock = at(10, 0);
const mkFeed = (st, lastMap) => ({ status: () => st, last: lastMap });
const dhan = mkFeed({ enabled: true, live: true, open: true, wanted: 2940, withData: 2000, lastMsgAgeSec: 0.4, packets: 1000, served: 900, fellBack: 50, overLimit: 940, lastError: null }, new Map([['x', { at: at(10, 0) - 500, ltt: Math.floor((at(10, 0) - 4500) / 1000) }]]));
const up = mkFeed({ enabled: true, live: true, connections: 2, wanted: 2940, withData: 2930, messages: 5000, served: 2900, fellBack: 10, authFails: 0 }, new Map([['y', { at: at(10, 0) - 300, ltt: at(10, 0) - 700 }]]));
let lanes = { data: { calls: 100, refusals: 0, waitedSec: 0, pausedSec: 0, restingForSec: 0, queued: 0 }, quote: { calls: 50, refusals: 3, waitedSec: 12, pausedSec: 120, restingForSec: 30, queued: 2 } };
const EX = { S: { day: '2026-10-05', items: new Map([['k', { ltp: 1 }], ['j', { ltp: null }]]), polls: 10, fromFeeds: 1000, restAsked: 50 } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-'));
const P = DP(null, { dir, now: () => clock, noTimer: true, dhanFeed: dhan, upstoxFeed: up, fivepaisa: { enabled: false, missing: ['K'] }, lanes: () => lanes, EX, originStatus: () => [{ name: 'PIB', ok: false, error: 'HTTP 403' }], isMarket: () => true });
P.tick();
clock = at(10, 1); dhan.last = new Map([['x', { at: clock - 500, ltt: Math.floor((clock - 4500) / 1000) }]]); up.last = new Map([['y', { at: clock - 300, ltt: clock - 700 }]]); dhan.status = () => ({ enabled: true, live: true, wanted: 2940, withData: 2000, lastMsgAgeSec: 0.4, packets: 1600, overLimit: 940 }); EX.S.polls = 12; EX.S.fromFeeds = 1500; EX.S.restAsked = 300;
P.tick();
const v = P.view();
const df = v.now.feeds.find((f) => f.name === 'Dhan feed'), uf = v.now.feeds.find((f) => f.name === 'Upstox feed');
ok(df.coverage === 68 && uf.coverage === 99.7 && df.p50ms >= 4000 && uf.p50ms === 400, 'per feed: coverage % and exchange→bot delay (Dhan 4 s, Upstox 0.4 s)');
ok(v.perMin.feeds['Dhan feed'].msgsPerMin === 600 && v.perMin.ex.pollsPerMin === 2 && v.perMin.ex.restShare === 33.3, 'per minute: messages, price rounds, share of prices over REST');
const iss = v.issues.map((i) => `${i.sev}|${i.source}`);
ok(iss.includes('mid|Dhan feed') && v.issues.some((i) => /over the subscribe limit/.test(i.what)), 'low coverage flagged with its reason (over the subscribe limit)');
ok(v.issues.some((i) => i.source === 'Dhan feed' && /delay p90/.test(i.what)), 'slow feed flagged (delay p90 above 3 s)');
ok(v.issues[0].sev === 'high' && /Dhan REST · quote/.test(v.issues[0].source) && /resting 30 s/.test(v.issues[0].what), '429 refusals with a rest period come first (HIGH)');
ok(v.issues.some((i) => /2940 scanner/.test(i.source) && /REST/.test(i.what)) && v.issues.some((i) => /price rounds a minute/.test(i.what)), 'scanner: too many REST prices and too few rounds flagged');
ok(v.issues.some((i) => i.source === '5paisa feed' && i.sev === 'info') && v.issues.some((i) => /PIB/.test(i.source)), 'third feed off and a refused news source listed');
ok(v.issues.every((i) => i.sev === 'info' || i.sev === 'low' || i.rule), 'every HIGH / MID verdict carries the rule it came from');
ok(fs.readFileSync(path.join(dir, '2026-10-05.jsonl'), 'utf8').trim().split('\n').length === 2, 'one line a minute kept for the day');
const s = P.summary('2026-10-05');
ok(s.slowest === 'Dhan feed' && s.feeds.length === 2 && s.lanes.quote.calls === 0, 'day summary names the slowest feed');
/* closed market: no "down" alarms */
const Q = DP(null, { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'dp2-')), now: () => clock, noTimer: true, dhanFeed: mkFeed({ live: false, wanted: 0, withData: 0 }, new Map()), upstoxFeed: null, fivepaisa: null, lanes: () => ({}), isMarket: () => false });
Q.tick(); ok(!Q.view().issues.some((i) => i.sev === 'high' || i.sev === 'mid'), 'market closed: an idle feed is not an alarm');
/* 03-10: AmiBroker's signal file — stale in market hours is flagged with its rule */
const A1 = DP(null, { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'dp3-')), now: () => clock, noTimer: true, dhanFeed: null, upstoxFeed: null, fivepaisa: null, lanes: () => ({}), isMarket: () => true, ami: () => ({ writing: false, writtenAt: '2026-09-18T08:04:00Z', ageMin: 21000, build: 'v3', v4: false, amiError: null }) });
A1.tick(); const ai = A1.view().issues.filter((i) => /AmiBroker/.test(i.source));
ok(ai.some((i) => i.sev === 'mid' && i.rule && /21000 min/.test(i.what)) && ai.some((i) => /old engine/.test(i.what)), 'AmiBroker not writing in market hours → flagged, old v3 output noted');
const src = fs.readFileSync(path.join(__dirname, '..', 'data-panel.js'), 'utf8');
ok(!/placeOrder|\/orders/i.test(src), 'no order code (read only)');
console.log(`\n${n} assertions passed`);
