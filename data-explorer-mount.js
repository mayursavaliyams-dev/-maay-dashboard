'use strict';
/**
 * data-explorer-mount.js — T256: Data Explorer + Big Move Watch API
 * docs/261 contracts.
 *
 * Three read-only routes, no broker calls:
 *   GET /api/lake/coverage      — S3's L1 Parquet coverage report (T252)
 *   GET /api/discovery/d1       — S3's D1 discovery/confirmation table (T253)
 *   GET /api/discovery/d1/cell  — per-year lift for one cell (T253)
 *
 * Big Move Watch (GET /api/big-move-watch) is NOT here yet: it joins
 * move-watch.js (live) + D1 confirmed cells + bhav + option OI.
 * It will be added at the after-close restart along with the server.js
 * mount block. For now: 503 pending.
 *
 * Sources:
 *   data/s3/lake/coverage-<date>.json  (S3 T252 quality report, JSON variant)
 *   reports/s3/d1-discovery-<date>.json (S3 T253, docs/261 §2 shape)
 *
 * The module is self-contained: it reads the newest available report file
 * on each request and answers. No write, no broker call.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname);
const REPORTS_S3 = path.join(ROOT, 'reports', 's3');
const DATA_S3_LAKE = path.join(ROOT, 'data-s3', 'lake');

function asOf() {
  return new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
    .replace(',', '') + '+05:30';
}

/**
 * Find the newest matching JSON file in a directory by glob-like prefix.
 * Returns the absolute path or null.
 */
function newestFile(dir, prefix) {
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.json'));
  if (files.length === 0) return null;
  files.sort(); // lexicographic = date-sorted for YYYY-MM-DD
  return path.join(dir, files[files.length - 1]);
}

/**
 * GET /api/lake/coverage
 * docs/261 §1. Serves S3's T252 data-lake quality report (JSON variant).
 * Shape: { ok, asOf, stale, staleWhy, years, datasets[] }
 * where datasets[] = [{ id, label, layer, lastUpdate, rows, coverage{year:{days,expected,pct}}, gaps[] }]
 */
async function lakeCoverage() {
  // Try data-s3/lake first (newer convention), fall back to reports/s3.
  let file = newestFile(path.join(DATA_S3_LAKE, 'quality'), 'data-lake-quality-');
  if (!file) file = newestFile(REPORTS_S3, 'data-lake-quality-');
  if (!file) {
    return { ok: false, error: 'NO_LAKE_REPORT', hint: 'S3 T252 report not found' };
  }
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return { ok: false, error: 'BAD_JSON', file }; }
  return {
    ok: true,
    asOf: asOf(),
    source: path.relative(ROOT, file),
    stale: j.stale || false,
    staleWhy: j.staleWhy || null,
    years: j.years || [],
    datasets: (j.datasets || []).map((d) => ({
      id: d.id,
      label: d.label,
      layer: d.layer,
      lastUpdate: d.lastUpdate || null,
      rows: d.rows != null ? d.rows : null,
      coverage: d.coverage || {},
      gaps: d.gaps || [],
    })),
  };
}

/**
 * GET /api/discovery/d1
 * docs/261 §2. Serves S3's T253 D1 discovery report (JSON variant).
 * Shape: { ok, asOf, stale, staleWhy, protocol, runDate, discovery, confirm, ciMethod,
 *          rows: [{ feature, featureNo, bucket, label, direction, n, baseRate,
 *                   liftDiscovery, liftDiscoveryCi, bhSignificant, inConfirmList,
 *                   liftConfirm, liftConfirmCi, nConfirm, status, use, years }] }
 */
async function discoveryD1() {
  let file = newestFile(REPORTS_S3, 'd1-discovery-');
  if (!file) file = newestFile(path.join(DATA_S3_LAKE, 'd1'), 'd1-discovery-');
  if (!file) {
    return { ok: false, error: 'NO_D1_REPORT', hint: 'S3 T253 report not found' };
  }
  let j;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return { ok: false, error: 'BAD_JSON', file }; }
  if (!j.ok) return { ok: false, error: 'S3_REPORT_SAYS_FAIL', source: path.relative(ROOT, file) };
  return {
    ok: true,
    asOf: asOf(),
    source: path.relative(ROOT, file),
    stale: j.stale || false,
    staleWhy: j.staleWhy || null,
    protocol: j.protocol || null,
    runDate: j.runDate || null,
    discovery: j.discovery || null,
    confirm: j.confirm || null,
    ciMethod: j.ciMethod || null,
    specSha1: j.specSha1 || null,
    rows: j.rows || [],
  };
}

/**
 * GET /api/discovery/d1/cell?feature=&bucket=&label=
 * docs/261 §2 per-year breakdown.
 * Shape: { ok, feature, bucket, label, years: [{ year, n, hits, lift, ci: [lo,hi] }] }
 */
async function discoveryD1Cell(req, res) {
  const { feature, bucket, label } = req.query;
  if (!feature) return res.status(400).json({ ok: false, error: 'feature required' });
  const base = await discoveryD1();
  if (!base.ok) return res.json(base);
  const row = base.rows.find((r) => r.feature === feature
    && (bucket === undefined || r.bucket === bucket)
    && (label === undefined || r.label === label));
  if (!row) {
    return res.json({ ok: false, error: 'CELL_NOT_FOUND', feature, bucket, label });
  }
  // Per-year data: S3 stores it in row.years if present, otherwise derive from the base row.
  const years = row.years || [];
  return res.json({
    ok: true,
    asOf: base.asOf,
    feature, bucket, label,
    direction: row.direction || null,
    baseRate: row.baseRate != null ? row.baseRate : null,
    liftDiscovery: row.liftDiscovery != null ? row.liftDiscovery : null,
    liftConfirm: row.liftConfirm != null ? row.liftConfirm : null,
    status: row.status || null,
    use: row.use != null ? row.use : null,
    years,
  });
}

/**
 * GET /api/big-move-watch
 * docs/261 §3. PENDING: needs move-watch.js live values + D1 confirmed cells.
 * Not wired yet — answers 503 pending.
 */
async function bigMoveWatch() {
  return {
    ok: false,
    error: 'PENDING',
    hint: 'T256 /api/big-move-watch not wired yet (needs after-close restart + move-watch.js live values + D1 confirmed cells)',
    asOf: asOf(),
  };
}

module.exports = {
  lakeCoverage,
  discoveryD1,
  discoveryD1Cell,
  bigMoveWatch,
  asOf,
  newestFile,
};
