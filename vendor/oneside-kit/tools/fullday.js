// Full-day check: run the per-minute cycle for every minute 09:16–15:30 for N stocks (default 218)
// and report the time of each cycle. Synthetic data; compute only (not network).
// Usage: node tools/fullday.js 218
const K = require('..'), F = require('../test/fixtures');
const { performance } = require('perf_hooks');
const N = +process.argv[2] || 218, STRIKES = 14;
const prior = F.priorDays(20);
const optPrior = [F.makeSession('2026-10-30', 'chop', { seed: 3 }).map(b => ({ ...b, oi: 10000 }))];
const uni = [];
for (let s = 0; s < N; s++) {
  const bars = F.makeSession('2026-11-02', s % 3 ? 'chop' : (s % 2 ? 'trendUp' : 'trendDown'), { seed: s + 1 });
  const opts = [];
  for (let k = 0; k < STRIKES; k++) opts.push(F.makeSession('2026-11-02', 'chop', { seed: 1000 + s * 20 + k, open: 20 }).map(b => ({ ...b, oi: 10000 })));
  uni.push({ bars, opts });
}
const ctxs = uni.map(() => ({ atr: K.atrWilder(F.dailyFromSessions(prior)), sigma: K.noiseSigma(prior, 14), priorSessions: prior }));
const sms = uni.map((_, i) => new K.ContinuousState('S' + i));
const times = []; let verified = 0, rows = 0;
const counts = { STARTING: 0, RUNNING: 0, TIRING: 0, ENDED: 0 };
for (let m = 2; m <= 375; m++) {
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const bars = uni[i].bars.slice(0, m);
    const f = K.computeFeatures(bars, ctxs[i]);
    const r = sms[i].step(f, K.istHHMM(f.t));
    if (r.event) counts[r.event.state]++;
    for (const ob of uni[i].opts) { const o = ob.slice(0, m); K.multipleFromLow(o); if (m >= 15) K.optionsConfirm(o, optPrior); }
    const now = bars[m - 1].t + 60000, o0 = bars[0].o, c = bars[m - 1].c;
    const v = K.verifier.verifyRow({ asOf: now - 1000, pctChange: (c / o0 - 1) * 100 }, { bars, now, atrDaily: ctxs[i].atr });
    rows++; if (v.verified) verified++;
  }
  times.push(performance.now() - t0);
}
const s = [...times].sort((a, b) => a - b), q = p => s[Math.min(s.length - 1, Math.floor(p * s.length))];
console.log(JSON.stringify({ stocks: N, contracts: N * STRIKES, minutes: times.length,
  msPerMinute: { avg: +(times.reduce((a, b) => a + b, 0) / times.length).toFixed(1), p50: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), max: +s[s.length - 1].toFixed(1) },
  over1000ms: times.filter(x => x > 1000).length, over60000ms: times.filter(x => x > 60000).length,
  rowsVerified: verified + '/' + rows, events: counts }));
