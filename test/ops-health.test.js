/**
 * Ops health (#6) — unit tests. Run: node test/ops-health.test.js
// @test:unit @test:regression
 */
'use strict';
const assert = require('assert');
const { opsHealthSnapshot } = require('../ops-health');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('Ops health (#6)');

// ── healthy snapshot → OK ──
{
  const s = opsHealthSnapshot({
    bootAt: 1000, getMarketSession: () => ({ status: 'MARKET_OPEN' }),
    signalHealth: () => ({ status: 'HEALTHY' }),
    forwardTest: () => ({ verdict: 'INSUFFICIENT', metrics: { trades: 5 } }),
    signalPaper: () => ({ enabled: true, open: [{}, {}], allTime: { netPnl: 1234 } }),
    engines: () => [{ label: 'CONDOR VRP', enabled: true }],
  }, 61000);
  ok(s.overall === 'OK', 'healthy + not-failing → OK');
  ok(s.uptimeSec === 60, 'uptime computed from bootAt');
  ok(s.market === 'MARKET_OPEN', 'market status surfaced');
  ok(s.signalPaper.open === 2 && s.signalPaper.netPnl === 1234, 'signal-paper open + net surfaced');
  ok(s.checks.length >= 2 && s.checks.every(c => typeof c.ok === 'boolean'), 'checklist present');
}

// ── live feed is actionable only while the market is open ──
{
  const s = opsHealthSnapshot({
    getMarketSession: () => ({ status: 'MARKET_OPEN' }),
    dataQuality: () => ({ feed: { level: 'OUTAGE', outage: true, msSinceLastSuccess: 61_000 } }),
  });
  ok(s.dataFeed.level === 'OUTAGE' && s.overall === 'ATTENTION', 'open-market feed outage needs attention');
}

{
  const s = opsHealthSnapshot({
    getMarketSession: () => ({ status: 'MARKET_CLOSED' }),
    dataQuality: () => ({ feed: { level: 'OUTAGE', outage: true, msSinceLastSuccess: 61_000 } }),
    heartbeat: () => ({ healthy: true, summary: { alive: 3, stale: 0, never: 0, total: 3 } }),
  });
  ok(s.overall === 'OK', 'after-hours feed pause is not an outage');
  ok(s.heartbeat.alive === 3, 'warehouse and server heartbeat summary surfaced');
}

{
  const s = opsHealthSnapshot({
    heartbeat: () => ({ healthy: false, summary: { alive: 2, stale: 1, never: 0, total: 3 } }),
  });
  ok(s.overall === 'ATTENTION', 'stale capture heartbeat needs attention');
}

// ── DEGRADED health → ATTENTION ──
{
  const s = opsHealthSnapshot({ signalHealth: () => ({ status: 'DEGRADED' }) });
  ok(s.overall === 'ATTENTION', 'signal-health DEGRADED → ATTENTION');
  ok(/degraded/i.test(s.reason), 'reason names the degraded check');
}

// ── FAIL forward-test → ATTENTION ──
{
  const s = opsHealthSnapshot({ signalHealth: () => ({ status: 'HEALTHY' }), forwardTest: () => ({ verdict: 'FAIL', metrics: { trades: 40 } }) });
  ok(s.overall === 'ATTENTION', 'forward-test FAIL → ATTENTION');
}

// ── a throwing dep does not break the snapshot ──
{
  const s = opsHealthSnapshot({
    signalHealth: () => { throw new Error('boom'); },
    forwardTest: () => ({ verdict: 'PASS', metrics: { trades: 50 } }),
  });
  ok(s.signalHealth === null && s.overall === 'OK', 'one broken dep is isolated, snapshot still builds');
}

// ── empty deps → safe defaults ──
{
  const s = opsHealthSnapshot({});
  ok(s.overall === 'OK' && s.uptimeSec === null, 'empty deps → safe nulls, OK');
}

console.log(`\n${pass} assertions passed`);
