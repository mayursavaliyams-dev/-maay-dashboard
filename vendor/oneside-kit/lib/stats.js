'use strict';
// Small, dependency-free statistics used by S3 reports and the Strategy Board.

function wilson(k, n, z = 1.96) {
  if (!n) return { p: null, lo: null, hi: null };
  const p = k / n, d = 1 + z * z / n;
  const c = (p + z * z / (2 * n)) / d, h = (z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  return { p, lo: Math.max(0, c - h), hi: Math.min(1, c + h) };
}

function profitFactor(pnls) {
  let g = 0, l = 0;
  for (const x of pnls) { if (x > 0) g += x; else l -= x; }
  return l === 0 ? (g > 0 ? Infinity : null) : g / l;
}

function maxDrawdown(pnls) {
  let eq = 0, peak = 0, dd = 0;
  for (const x of pnls) { eq += x; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  return dd;
}

// Deterministic PRNG so random baselines are reproducible.
function rng(seed = 42) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Percentile of `real` within simulated values (0–100).
function percentile(real, sims) {
  const below = sims.filter(x => x < real).length, eq = sims.filter(x => x === real).length;
  return 100 * (below + 0.5 * eq) / sims.length;
}

// Strategy Board label (no manual override).
function strategyLabel({ n20, pf20, randomPct, s3Status }) {
  const goodLive = n20 >= 30 && pf20 >= 1.3 && randomPct >= 95;
  if (goodLive && s3Status === 'PROMISING') return 'WORKING';
  if (!n20) return 'OFF';
  if (pf20 >= 1.3) return 'HOT-UNPROVEN';
  return 'COLD';
}

module.exports = { wilson, profitFactor, maxDrawdown, rng, percentile, strategyLabel };
