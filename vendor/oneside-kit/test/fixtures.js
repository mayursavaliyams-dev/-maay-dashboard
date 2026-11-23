'use strict';
// Synthetic, deterministic sessions for tests. No real market data.
const { rng } = require('../lib/stats');
const MIN = 60000;

// 09:15 IST of a given date = 03:45 UTC
function sessionStart(dateStr) { return new Date(dateStr + 'T03:45:00Z').getTime(); }

// kind: 'trendUp' | 'trendDown' | 'chop' ; minutes: number of 1-min bars
function makeSession(dateStr, kind, { open = 1000, minutes = 375, seed = 1, vol = 1000, drift = 0.06 } = {}) {
  const r = rng(seed);
  const t0 = sessionStart(dateStr);
  const bars = [];
  let p = open;
  for (let i = 0; i < minutes; i++) {
    const noise = (r() - 0.5) * 0.6;
    let step = noise;
    if (kind === 'trendUp' && i >= 20) step = drift + noise * 0.35;
    if (kind === 'trendDown' && i >= 20) step = -drift + noise * 0.35;
    const o = p, c = p + step;
    const h = Math.max(o, c) + r() * 0.15, l = Math.min(o, c) - r() * 0.15;
    const v = Math.round(vol * (kind === 'chop' ? 1 : 2.2) * (0.8 + r() * 0.4));
    bars.push({ t: t0 + i * MIN, o, h, l, c, v });
    p = c;
  }
  return bars;
}

function priorDays(n, kind = 'chop') {
  const out = [];
  for (let d = 0; d < n; d++) {
    const day = String(1 + d).padStart(2, '0');
    out.push(makeSession(`2026-10-${day}`, kind, { seed: 100 + d }));
  }
  return out;
}

function dailyFromSessions(sessions) {
  return sessions.map(s => ({ h: Math.max(...s.map(b => b.h)), l: Math.min(...s.map(b => b.l)), c: s[s.length - 1].c }));
}

module.exports = { MIN, sessionStart, makeSession, priorDays, dailyFromSessions };
