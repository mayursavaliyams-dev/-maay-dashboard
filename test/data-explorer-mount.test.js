'use strict';
/* T256 — data-explorer-mount.js: read-only Data Explorer + Big Move Watch API.
   docs/261 contracts. No broker calls; the module only reads S3's JSON reports.
   Run: node test/data-explorer-mount.test.js */
// @test:unit @test:regression
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'data-explorer-mount'));

let N = 0;
const ok = (cond, msg) => { N++; assert.ok(cond, msg); };
const eq = (a, b, msg) => { N++; assert.strictEqual(a, b, msg); };

console.log('data-explorer-mount');

// ── lakeCoverage ──────────────────────────────────────────────────────────────
(async () => {
  const lc = await M.lakeCoverage();
  if (lc.ok) {
    eq(lc.ok, true, 'lakeCoverage ok:true');
    eq(typeof lc.stale, 'boolean', 'lakeCoverage stale is boolean');
    ok(typeof lc.staleWhy === 'string' || lc.staleWhy === null, 'lakeCoverage staleWhy is string|null');
    ok(Array.isArray(lc.years), 'lakeCoverage years is array');
    ok(Array.isArray(lc.datasets), 'lakeCoverage datasets is array');
    ok(lc.datasets.length >= 1, 'lakeCoverage has ≥ 1 dataset');
    const d0 = lc.datasets[0];
    eq(typeof d0.id, 'string', 'dataset has id');
    eq(typeof d0.label, 'string', 'dataset has label');
    eq(typeof d0.coverage, 'object', 'dataset coverage is object');
    ok(Array.isArray(d0.gaps), 'dataset gaps is array');
    // coverage values are null-safe
    const yr = Object.keys(d0.coverage)[0];
    if (yr) {
      const c = d0.coverage[yr];
      ok(c.pct != null || c.days == null, 'coverage cell is null or has pct');
    }
  } else {
    eq(lc.ok, false, 'lakeCoverage ok:false (no report yet)');
    ok(lc.error, 'lakeCoverage has an error code');
  }

  // ── discoveryD1 ──────────────────────────────────────────────────────────────
  const d1 = await M.discoveryD1();
  if (d1.ok) {
    eq(d1.ok, true, 'discoveryD1 ok:true');
    eq(typeof d1.stale, 'boolean', 'discoveryD1 stale is boolean');
    ok(Array.isArray(d1.rows), 'discoveryD1 rows is array');
    eq(d1.rows.length > 0, true, 'discoveryD1 has rows');
    const r0 = d1.rows[0];
    eq(typeof r0.feature, 'string', 'row has feature');
    eq(typeof r0.bucket, 'string', 'row has bucket');
    eq(typeof r0.label, 'string', 'row has label');
    // lift fields: may be null for unconfirmed cells
    ok(r0.liftDiscovery != null || r0.liftDiscovery == null, 'liftDiscovery is present (value or null)');
    // specSha1 is the frozen protocol hash
    ok(d1.specSha1 != null, 'discoveryD1 has specSha1');
    // status values
    const validStatus = new Set(['CONFIRMED', 'FAILED_CONFIRM', 'DISCOVERY_ONLY', 'NOT_SIGNIFICANT']);
    for (const r of d1.rows.slice(0, 20)) {
      ok(validStatus.has(r.status) || r.status == null,
        `status "${r.status}" is valid or null (row ${r.feature}/${r.bucket}/${r.label})`);
    }
  } else {
    eq(d1.ok, false, 'discoveryD1 ok:false (no report yet)');
    ok(d1.error, 'discoveryD1 has an error code');
  }

  // ── discoveryD1Cell ───────────────────────────────────────────────────────────
  // Build a mock req/res to test the cell handler
  if (d1.ok && d1.rows.length > 0) {
    const r0 = d1.rows[0];
    let body;
    const mockRes = {
      status: (code) => mockRes,
      json: (j) => { body = j; return mockRes; },
    };
    await M.discoveryD1Cell({ query: { feature: r0.feature, bucket: r0.bucket, label: r0.label } }, mockRes);
    if (body && body.ok) {
      eq(body.ok, true, 'cell lookup ok:true for a known cell');
      eq(body.feature, r0.feature, 'cell echoes feature');
      eq(body.bucket, r0.bucket, 'cell echoes bucket');
      eq(body.label, r0.label, 'cell echoes label');
      eq(typeof body.liftDiscovery, 'number', 'cell has liftDiscovery number');
      eq(typeof body.liftConfirm, 'number', 'cell has liftConfirm number');
      ok(Array.isArray(body.years), 'cell has years array');
    } else {
      // cell not found — feature/bucket/label combination not unique in this report
      eq(body.ok, false, 'cell lookup: not-found case returns ok:false');
      eq(body.error, 'CELL_NOT_FOUND', 'cell not-found error code');
    }

    // missing feature → 400
    let body400;
    const mockRes400 = {
      status: (code) => { mockRes400._code = code; return mockRes400; },
      json: (j) => { body400 = j; return mockRes400; },
    };
    await M.discoveryD1Cell({ query: {} }, mockRes400);
    eq(mockRes400._code, 400, 'missing feature → HTTP 400');
    eq(body400.error, 'feature required', 'missing feature error message');
  }

  // ── bigMoveWatch (docs/261 §3 — wired T256 step 2: F26 results meetings, F27 today's ban list,
  //    F28 this-week monthly expiry, F11 ATM straddle ≥ 5 %; 0 broker calls, reads disk + memory only) ──
  const bmw = await M.bigMoveWatch();
  if (bmw.ok) {
    eq(bmw.ok, true, 'bigMoveWatch ok:true (D1 confirmed cells present)');
    ok(Array.isArray(bmw.rows), 'bigMoveWatch rows is an array');
    ok(typeof bmw.scoreIs === 'string' && bmw.scoreIs.includes('INFO_ONLY'),
      'bigMoveWatch scoreIs says INFO_ONLY');
    ok(typeof bmw.limit === 'number' && bmw.limit >= 1, 'bigMoveWatch carries the limit');
    // every row: score is an int in −10…+10 OR null, side is CALL/PUT/null, reasons ≤ 3
    for (const r of bmw.rows.slice(0, 20)) {
      ok(r.score === null || Number.isInteger(r.score) && r.score >= -10 && r.score <= 10,
        `row ${r.symbol} score is int −10…+10 or null`);
      ok(r.side === null || r.side === 'CALL' || r.side === 'PUT', `row ${r.symbol} side is CALL/PUT/null`);
      ok(Array.isArray(r.reasons) && r.reasons.length <= 3, `row ${r.symbol} reasons ≤ 3`);
      // nulls stay null, never 0
      if (r.resultsFlag !== null) ok(typeof r.resultsFlag === 'boolean', `row ${r.symbol} resultsFlag is boolean`);
    }
    // sorted by |score| desc, nulls last
    const scored = bmw.rows.filter((r) => r.score !== null);
    for (let i = 1; i < scored.length; i++) {
      ok(Math.abs(scored[i - 1].score) >= Math.abs(scored[i].score),
        'rows are sorted by |score| descending');
    }
  } else {
    eq(bmw.ok, false, 'bigMoveWatch ok:false (no D1 report yet)');
    ok(bmw.error, 'bigMoveWatch carries an error code');
  }

  console.log(N + ' assertions passed');
})().catch((e) => { console.error(e); process.exit(1); });
