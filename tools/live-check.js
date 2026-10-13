'use strict';
/**
 * T127 — market-hours live check, READ ONLY (GETs to the running bot on localhost; 0 Dhan calls, no restart, no config).
 *
 *   node tools/live-check.js [--rounds 10] [--gap-ms 3000] [--base http://127.0.0.1:3000] [--out reports] [--dry]
 *
 * Measures (acceptance of TASKS T127):
 *   feed      outages since 09:15 IST from /api/data-quality/status (pastOutages is capped at 20 by the bot → the count is
 *             a MINIMUM when the list is full and its oldest row is after 09:15 — said so, never shown as exact) vs the
 *             10-12 baseline 96 per session; msSinceLastSuccess sampled once per round → p50 / p90
 *   chains    ageSec per index from /api/feed/index-chains, sampled once per round → p50 / p90 (T68 rule: stale > 15 s)
 *   latency   /api/orb-scanner/ema-cross latency.stockAlerts n / p50 / p90 / max + over30s + final.lateTicks (T83)
 *   ticks     /api/ticks/status today rows / bytes / drops by reason + estMBPerDay (T85)
 *   routes    the T40 slow routes, `rounds` calls each → p95; > 2 s listed (T40)
 * Writes reports/live-check-<day>-<HHMM>.json + .md (Gujarati summary line + English table). A FAIL is reported, not fixed:
 * each one needs its own P1 row in TASKS.md (the loop that runs this adds them).
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const sw = require('../safe-write.js');

const ROUTES = ['/api/gamma-blast/detect', '/api/event-filter', '/api/opt-at-low', '/api/regime', '/api/confirmed-signals',
  '/api/opt-at-low/accuracy', '/api/opt-at-low/verify', '/api/fo-monitor/filings', '/api/market-data/indicators', '/api/feed/index-chains'];
const BASELINE_OUTAGES_PER_SESSION = 96;           // 10-12 09:15–15:30 (T68 "Why")
const SESSION_MIN = 375;                           // 09:15–15:30
const CHAIN_STALE_SEC = 15;                        // T68 lane rule
const ROUTE_SLOW_MS = 2000;
const OUTAGE_CAP = 20;                             // data-quality keeps the last 20 past outages

const IST = 5.5 * 3600e3;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const istHm = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const openMs = (day) => Date.parse(`${day}T09:15:00+05:30`);

/** nearest-rank percentile of finite numbers; null when there are none */
function pct(xs, p) {
  const a = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil((p / 100) * a.length) - 1))];
}

/** outages since 09:15 of `day`: { count, minimum, durationsMs, p50Ms, p90Ms, expectedByNow, perHour, verdict } */
function outagesSinceOpen(feed, day, now) {
  const past = (feed && Array.isArray(feed.pastOutages)) ? feed.pastOutages : null;
  if (!past) return { count: null, verdict: 'UNMEASURED', why: 'data-quality feed.pastOutages missing' };
  const from = openMs(day);
  const rows = past.filter((o) => typeof o.fromMs === 'number' && o.fromMs >= from);
  const open = feed.openOutage && typeof feed.openOutage.fromMs === 'number' && feed.openOutage.fromMs >= from ? 1 : 0;
  const capped = past.length >= OUTAGE_CAP && past.every((o) => typeof o.fromMs === 'number' && o.fromMs >= from);
  const mins = Math.max(0, Math.min(SESSION_MIN, (now - from) / 60e3));
  const count = rows.length + open;
  const expectedByNow = Math.round((BASELINE_OUTAGES_PER_SESSION * mins / SESSION_MIN) * 10) / 10;
  const d = rows.map((o) => o.durationMs);
  const verdict = mins < 1 ? 'UNMEASURED' : capped ? (count > expectedByNow ? 'FAIL' : 'UNMEASURED') : (count < expectedByNow || count === 0 ? 'PASS' : 'FAIL');
  return { count, minimum: capped, openNow: !!open, durationsMs: d, p50Ms: pct(d, 50), p90Ms: pct(d, 90), minutesSinceOpen: Math.round(mins),
           expectedByNow, perHour: mins ? Math.round((count / mins) * 600) / 10 : null, verdict,
           why: capped ? `list holds only the last ${OUTAGE_CAP} outages, all after 09:15 → ${count} is a minimum` : null,
           causes: rows.reduce((m, o) => { const k = String(o.cause || o.reason || '?').split(';')[0].slice(0, 80); m[k] = (m[k] || 0) + 1; return m; }, {}) };
}

/** per-index chain age p50/p90 from sampled /api/feed/index-chains bodies; outside 09:15–15:30 the bot polls on its
    idle cadence (~300 s), so the age is reported but not judged */
function chainAges(samples, inSession = true) {
  const by = {};
  for (const s of samples) for (const [k, v] of Object.entries((s && s.observed) || {})) (by[k] = by[k] || []).push(v && v.ageSec);
  const out = {};
  for (const [k, a] of Object.entries(by)) {
    const p90 = pct(a, 90);
    out[k] = { n: a.filter(Number.isFinite).length, p50Sec: pct(a, 50), p90Sec: p90, maxSec: pct(a, 100),
               verdict: p90 === null || !inSession ? 'UNMEASURED' : p90 <= CHAIN_STALE_SEC ? 'PASS' : 'FAIL', why: inSession ? null : 'sampled outside 09:15–15:30 (idle cadence)' };
  }
  return out;
}
const inSessionAt = (ms) => { const m = (ms + IST) % 86400e3 / 60e3; return m >= 9 * 60 + 15 && m < 15 * 60 + 30; };

function emaLatency(j) {
  if (!j || !j.latency) return { verdict: 'UNMEASURED', why: 'ema-cross latency missing' };
  const s = j.latency.stockAlerts || {}; const over = j.latency.over30s;
  const lateTicks = j.final ? j.final.lateTicks : null;
  return { n: s.n, p50Sec: s.p50Sec, p90Sec: s.p90Sec, maxSec: s.maxSec, over30s: over, lateTicks,
           verdict: !s.n ? 'UNMEASURED' : over > 0 ? 'FAIL' : 'PASS', why: !s.n ? 'no stock EMA-cross alert yet today (n 0)' : null };
}

function ticks(j) {
  if (!j || !j.today) return { verdict: 'UNMEASURED', why: 'ticks status missing' };
  const t = j.today; const drops = t.drops || 0;
  return { rows: t.rows, MB: Math.round((t.bytes / 1048576) * 100) / 100, drops, dropsBy: t.dropsBy, estMBPerDay: j.estMBPerDay,
           diskFreeGb: j.disk && j.disk.freeGb, errors: j.errors, verdict: drops > 0 || j.errors > 0 ? 'FAIL' : 'PASS' };
}

function routeStats(timings) {
  const out = {};
  for (const [r, a] of Object.entries(timings)) {
    const ms = a.map((x) => x.ms); const p95 = pct(ms, 95);
    const codes = a.reduce((m, x) => { m[x.code] = (m[x.code] || 0) + 1; return m; }, {});
    out[r] = { n: a.length, p50Ms: pct(ms, 50), p95Ms: p95, maxMs: pct(ms, 100), codes, slow: p95 !== null && p95 > ROUTE_SLOW_MS,
               verdict: p95 === null ? 'UNMEASURED' : p95 > ROUTE_SLOW_MS ? 'FAIL' : 'PASS' };
  }
  return out;
}

function get(base, p, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const req = http.get(base + p, { timeout: timeoutMs }, (res) => {
      let s = ''; res.setEncoding('utf8'); res.on('data', (d) => { s += d; });
      res.on('end', () => { let j = null; try { j = JSON.parse(s); } catch (e) { j = null; } resolve({ code: res.statusCode, ms: Date.now() - t0, j }); });
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (e) => resolve({ code: e.message === 'timeout' ? 'TIMEOUT' : 'ERR', ms: Date.now() - t0, j: null, error: e.message }));
  });
}

function toMarkdown(r) {
  const L = [`# Live check ${r.day} ${r.hm} IST (T127, read only, 0 Dhan calls)`, '',
    `ગુજરાતી: ${r.summaryGu}`, '', '| check | value | verdict |', '|---|---|---|'];
  const o = r.feed.outages;
  L.push(`| feed outages since 09:15 | ${o.count === null ? '—' : (o.minimum ? '≥ ' : '') + o.count} (expected by now at the 10-12 rate ${o.expectedByNow ?? '—'}; p50 ${o.p50Ms ?? '—'} ms, p90 ${o.p90Ms ?? '—'} ms) | ${o.verdict} |`);
  L.push(`| msSinceLastSuccess | p50 ${r.feed.msSinceLastSuccess.p50 ?? '—'} ms, p90 ${r.feed.msSinceLastSuccess.p90 ?? '—'} ms (n ${r.feed.msSinceLastSuccess.n}) | INFO |`);
  for (const [k, v] of Object.entries(r.chains)) L.push(`| chain age ${k} | p50 ${v.p50Sec ?? '—'} s, p90 ${v.p90Sec ?? '—'} s, max ${v.maxSec ?? '—'} s (n ${v.n}) | ${v.verdict} |`);
  const e = r.emaCross; L.push(`| ema-cross latency | n ${e.n ?? '—'}, p50 ${e.p50Sec ?? '—'} s, p90 ${e.p90Sec ?? '—'} s, over30s ${e.over30s ?? '—'}, lateTicks ${e.lateTicks ?? '—'} | ${e.verdict} |`);
  const t = r.ticks; L.push(`| tick archive | rows ${t.rows ?? '—'}, ${t.MB ?? '—'} MB, drops ${t.drops ?? '—'}, est ${t.estMBPerDay ?? '—'} MB/day | ${t.verdict} |`);
  for (const [k, v] of Object.entries(r.routes)) L.push(`| route ${k} | p95 ${v.p95Ms ?? '—'} ms (p50 ${v.p50Ms ?? '—'}, max ${v.maxMs ?? '—'}, codes ${JSON.stringify(v.codes)}) | ${v.verdict} |`);
  L.push('', `FAIL → each needs its own P1 row: ${r.fails.length ? r.fails.join(', ') : 'none'}`);
  if (r.feed.outages.why) L.push('', `Note: ${r.feed.outages.why}`);
  return L.join('\n') + '\n';
}

async function run(opts = {}) {
  const base = opts.base || 'http://127.0.0.1:' + (process.env.PORT || 3000);
  const rounds = opts.rounds || 10; const gapMs = opts.gapMs == null ? 3000 : opts.gapMs;
  const timings = Object.fromEntries(ROUTES.map((r) => [r, []]));
  const chainSamples = []; const msSince = []; let feed = null; const startedInSession = inSessionAt(Date.now());
  for (let i = 0; i < rounds; i++) {
    const dq = await get(base, '/api/data-quality/status');
    if (dq.j && dq.j.feed) { feed = dq.j.feed; msSince.push(dq.j.feed.msSinceLastSuccess); }
    for (const r of ROUTES) {
      const x = await get(base, r);
      timings[r].push({ code: x.code, ms: x.ms });
      if (r === '/api/feed/index-chains' && x.j) chainSamples.push(x.j);
    }
    if (i < rounds - 1 && gapMs) await new Promise((res) => setTimeout(res, gapMs));
  }
  const now = Date.now(); const day = istDay(now);
  const ema = await get(base, '/api/orb-scanner/ema-cross'); const tk = await get(base, '/api/ticks/status');
  const r = { day, hm: istHm(now), at: new Date(now).toISOString(), base, rounds, dhanCalls: 0,
    feed: { outages: outagesSinceOpen(feed, day, now), msSinceLastSuccess: { n: msSince.length, p50: pct(msSince, 50), p90: pct(msSince, 90) } },
    chains: chainAges(chainSamples, startedInSession && inSessionAt(now)), emaCross: emaLatency(ema.j), ticks: ticks(tk.j), routes: routeStats(timings) };
  r.fails = [['feed outages', r.feed.outages.verdict], ...Object.entries(r.chains).map(([k, v]) => [`chain age ${k}`, v.verdict]),
    ['ema-cross latency', r.emaCross.verdict], ['tick archive', r.ticks.verdict], ...Object.entries(r.routes).map(([k, v]) => [`route ${k}`, v.verdict])]
    .filter(([, v]) => v === 'FAIL').map(([k]) => k);
  r.summaryGu = r.fails.length ? `${r.fails.length} ચકાસણી નિષ્ફળ: ${r.fails.join(', ')}` : 'બધી માપેલી ચકાસણી પાસ (UNMEASURED હોય તે અલગ ગણો)';
  if (!opts.dry) {
    const out = opts.out || path.join(__dirname, '..', 'reports');
    fs.mkdirSync(out, { recursive: true });
    const stem = path.join(out, `live-check-${day}-${r.hm.replace(':', '')}`);
    sw.writeJsonSync(stem + '.json', r);
    sw.writeFileAtomicSync(stem + '.md', toMarkdown(r));
    r.files = [stem + '.json', stem + '.md'];
  }
  return r;
}

module.exports = { pct, outagesSinceOpen, chainAges, inSessionAt, emaLatency, ticks, routeStats, toMarkdown, run, ROUTES, BASELINE_OUTAGES_PER_SESSION };

if (require.main === module) {
  const a = process.argv.slice(2); const arg = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  run({ rounds: parseInt(arg('--rounds', '10'), 10), gapMs: parseInt(arg('--gap-ms', '3000'), 10), base: arg('--base', undefined),
        out: arg('--out', undefined), dry: a.includes('--dry') })
    .then((r) => { console.log(r.summaryGu); console.log(JSON.stringify({ fails: r.fails, outages: r.feed.outages.count, minimum: r.feed.outages.minimum, files: r.files || null })); })
    .catch((e) => { console.error('[live-check] failed:', e.message); process.exit(1); });
}
