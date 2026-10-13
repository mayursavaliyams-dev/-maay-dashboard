'use strict';
/**
 * T127 — tools/live-check.js (read-only market-hours check). Pure parts on fixtures; run() against a throwaway local
 * HTTP server shaped like the bot's routes (never the real bot, never Dhan), output into a temp dir.
 * @test:unit @test:integration @test:failure
 */
const assert = require('assert'); const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const LC = require('../tools/live-check.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const DAY = '2026-10-13'; const OPEN = Date.parse(`${DAY}T09:15:00+05:30`);
const NOW = OPEN + 65 * 60e3;                                         // 10:20 IST
const out = (fromMs, durationMs, cause = 'chain lane idle') => ({ fromMs, durationMs, cause });

(async () => {
  // percentiles
  ok(LC.pct([], 50) === null && LC.pct([null, NaN], 90) === null, 'pct of no finite number is null (unknown, never 0)');
  ok(LC.pct([5, 1, 3], 50) === 3 && LC.pct([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90) === 9 && LC.pct([1, 2], 100) === 2, 'pct is nearest-rank on sorted values');

  // outages
  const before = out(OPEN - 60e3, 20000);
  const a = LC.outagesSinceOpen({ pastOutages: [before, out(OPEN + 60e3, 20000), out(OPEN + 120e3, 40000)], openOutage: null }, DAY, NOW);
  ok(a.count === 2 && !a.minimum && a.p50Ms === 20000 && a.p90Ms === 40000, 'only outages from 09:15 count; durations p50/p90');
  ok(a.expectedByNow === 16.6 && a.verdict === 'PASS', 'expected by 10:20 at the 10-12 rate (96 per 375 min) = 16.6 → 2 is a PASS');
  const many = Array.from({ length: 20 }, (_, i) => out(OPEN + (i + 1) * 60e3, 20000));
  const c = LC.outagesSinceOpen({ pastOutages: many, openOutage: null }, DAY, NOW);
  ok(c.minimum === true && /minimum/.test(c.why) && c.verdict === 'FAIL', 'a full list (20) all after 09:15 is a MINIMUM; 20 > 16.6 is still a FAIL');
  const c2 = LC.outagesSinceOpen({ pastOutages: many, openOutage: null }, DAY, OPEN + 300 * 60e3);
  ok(c2.minimum && c2.verdict === 'UNMEASURED', 'a capped count below the expected number is UNMEASURED, never a PASS');
  const o = LC.outagesSinceOpen({ pastOutages: [], openOutage: { fromMs: OPEN + 5 * 60e3 } }, DAY, NOW);
  ok(o.count === 1 && o.openNow, 'an open outage counts');
  ok(LC.outagesSinceOpen({}, DAY, NOW).verdict === 'UNMEASURED' && LC.outagesSinceOpen(null, DAY, NOW).count === null, 'no outage list → UNMEASURED, count null');
  ok(LC.outagesSinceOpen({ pastOutages: [] }, DAY, OPEN - 60e3).verdict === 'UNMEASURED', 'before 09:15 → UNMEASURED');

  // chains
  const ch = LC.chainAges([{ observed: { NIFTY: { ageSec: 2 }, SENSEX: { ageSec: 30 } } }, { observed: { NIFTY: { ageSec: 4 }, SENSEX: { ageSec: 10 } } }]);
  ok(ch.NIFTY.verdict === 'PASS' && ch.NIFTY.p90Sec === 4 && ch.SENSEX.verdict === 'FAIL' && ch.SENSEX.maxSec === 30, 'chain age p90 > 15 s is a FAIL per index');
  ok(Object.keys(LC.chainAges([])).length === 0, 'no samples → no index rows (not invented)');
  const pre = LC.chainAges([{ observed: { SENSEX: { ageSec: 129 } } }], false);
  ok(pre.SENSEX.verdict === 'UNMEASURED' && pre.SENSEX.p90Sec === 129 && /outside/.test(pre.SENSEX.why), 'outside 09:15–15:30 the age is reported, not judged (idle cadence)');
  ok(LC.inSessionAt(OPEN) && LC.inSessionAt(NOW) && !LC.inSessionAt(OPEN - 1000) && !LC.inSessionAt(Date.parse(`${DAY}T15:30:00+05:30`)), 'session window is 09:15 ≤ t < 15:30 IST');

  // ema-cross + ticks
  ok(LC.emaLatency({ latency: { stockAlerts: { n: 0 }, over30s: 0 }, final: { lateTicks: 0 } }).verdict === 'UNMEASURED', 'n 0 alerts → UNMEASURED, not PASS');
  ok(LC.emaLatency({ latency: { stockAlerts: { n: 5, p50Sec: 2, p90Sec: 40 }, over30s: 1 }, final: {} }).verdict === 'FAIL', 'any alert over 30 s → FAIL');
  ok(LC.emaLatency(null).verdict === 'UNMEASURED', 'route down → UNMEASURED');
  ok(LC.ticks({ today: { rows: 10, bytes: 1048576, drops: 1 }, errors: 0 }).verdict === 'FAIL' && LC.ticks({ today: { rows: 10, bytes: 0, drops: 0 }, errors: 0 }).verdict === 'PASS', 'a tick drop → FAIL');

  // routes
  const rs = LC.routeStats({ '/a': [{ code: 200, ms: 100 }, { code: 200, ms: 2500 }], '/b': [{ code: 202, ms: 50 }] });
  ok(rs['/a'].verdict === 'FAIL' && rs['/a'].slow && rs['/b'].verdict === 'PASS' && rs['/b'].codes['202'] === 1, 'route p95 > 2 s is listed as slow (FAIL); codes are counted');

  // run() against a fake bot
  const hits = {};
  const srv = http.createServer((req, res) => {
    const p = req.url.split('?')[0]; hits[p] = (hits[p] || 0) + 1;
    const body = p === '/api/data-quality/status' ? { feed: { msSinceLastSuccess: 1000, pastOutages: [], openOutage: null } }
      : p === '/api/feed/index-chains' ? { observed: { NIFTY: { ageSec: 3 } } }
      : p === '/api/orb-scanner/ema-cross' ? { latency: { stockAlerts: { n: 2, p50Sec: 1.6, p90Sec: 1.7, maxSec: 1.7 }, over30s: 0 }, final: { lateTicks: 0 } }
      : p === '/api/ticks/status' ? { today: { rows: 5, bytes: 100, drops: 0, dropsBy: {} }, errors: 0, estMBPerDay: 1 }
      : { ok: true };
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-check-'));
  try {
    const r = await LC.run({ base: `http://127.0.0.1:${srv.address().port}`, rounds: 2, gapMs: 0, out: dir });
    ok(r.dhanCalls === 0 && Object.keys(hits).every((p) => p.startsWith('/api/')), 'run() makes GETs to the bot only (0 Dhan calls)');
    ok(LC.ROUTES.every((p) => hits[p.split('?')[0]] >= 2), 'every T40 route called once per round');
    ok(r.chains.NIFTY.n === 2 && r.emaCross.verdict === 'PASS' && r.ticks.verdict === 'PASS' && r.feed.msSinceLastSuccess.n === 2, 'samples per round reach the report');
    ok(r.files.length === 2 && r.files.every((f) => fs.existsSync(f)) && /ગુજરાતી/.test(fs.readFileSync(r.files[1], 'utf8')), 'writes .json + .md with a Gujarati line');
  } finally { srv.close(); fs.rmSync(dir, { recursive: true, force: true }); }

  console.log(`\nlive-check: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
