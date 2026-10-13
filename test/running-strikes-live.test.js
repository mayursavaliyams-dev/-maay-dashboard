'use strict';
/**
 * T183 step 2 — running-strikes.mount.js (the live side): a whole simulated session, minute by minute.
 *
 * @test:integration @test:regression @test:failure
 *
 * Fake ws-bars (one builder per contract answering wsFinal like candles.js: WAIT before end + grace, FINAL / NO_TRADE
 * after) + a fake Dhan feed (OI, atp, best bid/ask) + an OS temp dir. Pins:
 *   1 one frozen answer per closed 3-min candle (125 a day); a slot's answer never changes afterwards (no repaint);
 *   2 REPLAY: every slot recomputed from the FULL day's bars with now = the slot end equals the live answer;
 *   3 H5: the runner is logged once (runScore ≥ 7) with one reproducible random control; TARGET when a FINAL close
 *     reaches 2× entry; a restart resumes today's open events; the verdict waits for n ≥ 30, then PASS / FAIL vs controls;
 *   4 GET /api/running-strikes (minScore / type / dir filters, INFO_ONLY, why when nothing evaluated), /h5, /slots, /status;
 *   5 running.enabled false → nothing runs; a missing ws-bars → a counted skip, never a throw.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');
const RS = require('../running-strikes.js');
const { RunningLive, mount, wilson } = require('../running-strikes.mount.js');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const CFG = { enabled: true, tf_min: 3, min_bars: 10, continuity_window_min: 30, r2_short_min: 30, r2_long_min: 60, r2_good: 0.8, r2_ok: 0.6,
  flow_window_min: 30, vol_avg_bars: 20, vol_ratio_min: 1.5, max_spread_pct: 2.5, illiquid_cap: 6, discontinuous_cap: 4, h5_log_score: 7, h5_target_x: 2, h5_stop_pct: 30, h5_min_n: 30 };
const DAY = '2026-10-14';
const OPEN = Date.parse(DAY + 'T09:15:00+05:30');
const MIN = 60e3, GRACE = 1500;

/* price paths per minute index (0 = 09:15) */
const PATHS = {
  'RUN|CE|100|2026-10-27': { seg: 'STOCK', sym: 'RUN', type: 'CE', strike: 100, id: 1, px: (i) => (i < 120 ? 20 + 0.3 * Math.sin(i) : 20 + (i - 120) * 0.35), oi: (i) => 50000 + (i > 120 ? (i - 120) * 300 : 0) },
  'NIFTY|PE|25000': { seg: 'INDEX', sym: 'NIFTY', type: 'PE', strike: 25000, id: 2, px: (i) => 50 + 2 * Math.sin(i / 3), oi: () => 90000 },
  'NIFTY|CE|25000': { seg: 'INDEX', sym: 'NIFTY', type: 'CE', strike: 25000, id: 3, px: (i) => 60 + 2 * Math.cos(i / 4), oi: () => 80000 },
  'FLAT|PE|50|2026-10-27': { seg: 'STOCK', sym: 'FLAT', type: 'PE', strike: 50, id: 4, px: (i) => 8 + 0.2 * Math.sin(i / 2), oi: () => 7000, gaps: new Set([200, 201]) },
};
const barOf = (key, i) => { const P = PATHS[key]; const c = Math.round(P.px(i) * 100) / 100, p0 = Math.round(P.px(Math.max(0, i - 1)) * 100) / 100; return { o: p0, h: Math.max(c, p0) + 0.05, l: Math.min(c, p0) - 0.05, c, v: 100 + (i % 7) * 10 }; };

function fakeWs() {
  const opts = new Map();
  for (const [key, P] of Object.entries(PATHS)) {
    opts.set(key, { key, seg: 'NSE_FNO', id: P.id, meta: { sym: P.sym, type: P.type, strike: P.strike, expiry: key.split('|')[3] || '2026-10-20', src: P.seg },
      builder: { wsFinal(tf, t, now) { if (now < t + MIN + GRACE) return { state: 'WAIT' }; const i = Math.round((t - OPEN) / MIN); if (P.gaps && P.gaps.has(i)) return { state: 'NO_TRADE', t, untraded: true }; return { state: 'FINAL', t, bar: barOf(key, i) }; } } });
  }
  const W = { day: DAY, opts,
    optionMinutes() { const out = new Map(); for (const [key, P] of Object.entries(PATHS)) { const p = new Float64Array(375).fill(NaN), st = new Uint8Array(375); for (let i = 0; i < W.upto; i++) { if (P.gaps && P.gaps.has(i)) { st[i] = 2; continue; } p[i] = barOf(key, i).c; st[i] = 1; } out.set(key, { key, p, st }); } return out; },
    upto: 0 };
  return W;
}
function fakeFeed() {
  const last = new Map();
  return { last, set(i) { for (const [key, P] of Object.entries(PATHS)) { const c = barOf(key, Math.max(0, i - 1)).c; last.set(`NSE_FNO:${P.id}`, { oi: P.oi(i), atp: P.px(0) * 0.98, depth: { buy: [{ price: Math.round(c * 0.997 * 100) / 100 }], sell: [{ price: Math.round(c * 1.003 * 100) / 100 }] }, depthOk: true, at: OPEN + i * MIN }); } } };
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'running-strikes-'));
const quiet = { warn() {} };
const nameOf = (o) => `${o.underlying} ${o.optionType} ${Number(o.strike).toFixed(2)}`;

function runDay(L, W, F, fromMin, toMin, frozen) {
  for (let m = fromMin; m <= toMin; m++) {
    W.upto = m; F.set(m);
    const out = L.onMinute(OPEN + m * MIN + GRACE + 2000);
    if (out && frozen) frozen.set(Date.parse(out.slot), JSON.stringify(out));
  }
}

async function main() {
  console.log('§1-2 a simulated session: frozen slots + replay');
  const W = fakeWs(), F = fakeFeed();
  const L = new RunningLive({ cfgFn: () => CFG, wsBarsFn: () => W, feedFn: () => F, nameOf, dir: TMP, log: quiet });
  const frozen = new Map();
  runDay(L, W, F, 1, 376, frozen);
  ok(L.slots.size === 125 && frozen.size === 125, `one answer per closed 3-min candle: ${L.slots.size} slots (09:18 … 15:30)`);
  ok([...frozen].every(([k, j]) => JSON.stringify(L.slots.get(k)) === j), 'every slot answer is unchanged at the end of the day (frozen when its candle closed — no repaint)');
  /* replay from the FULL day's bars */
  const full = (key) => Array.from({ length: 375 }, (_, i) => (PATHS[key].gaps && PATHS[key].gaps.has(i) ? { t: OPEN + i * MIN, untraded: true } : { t: OPEN + i * MIN, state: 'FINAL', ...barOf(key, i) }));
  let same = 0, diff = [];
  for (const [slotEnd, live] of L.slots) {
    const input = Object.entries(PATHS).map(([key, P]) => {
      const m = Math.round((slotEnd - OPEN) / MIN);
      const c = barOf(key, Math.max(0, m - 1)).c;
      return { key, securityId: String(P.id), underlying: P.sym, expiry: key.split('|')[3] || '2026-10-20', strike: P.strike, optionType: P.type, segment: P.seg,
        contractName: nameOf({ underlying: P.sym, optionType: P.type, strike: P.strike }), bars: full(key),
        oiSeries: Array.from({ length: 121 }, (_, j) => ({ t: slotEnd - (120 - j) * MIN, oi: P.oi(m - (120 - j)) })).filter((x) => x.t >= OPEN + MIN),
        bid: Math.round(c * 0.997 * 100) / 100, ask: Math.round(c * 1.003 * 100) / 100, vwap: P.px(0) * 0.98, src: 'ws-trades' };
    });
    const re = RS.build(input, { now: slotEnd, cfg: CFG });
    const pick = (o) => o.rows.map((r) => [r.key, r.runScore, r.r2_30m, r.flow, r.volRatio, r.continuity.ok, r.liquidity.spreadPct]).sort().join(';');
    if (pick(re) === pick(live)) same++; else diff.push(new Date(slotEnd).toISOString());
  }
  ok(same === 125, `REPLAY: all 125 slots recomputed from the full day's bars (now = slot end) equal the live answers${diff.length ? ' — differ: ' + diff.slice(0, 3).join(', ') : ''}`);
  const run = [...L.slots.values()].map((s) => s.rows.find((r) => r.key === 'RUN|CE|100|2026-10-27')).filter(Boolean);
  const first7 = run.find((r) => r.runScore >= 7);
  ok(first7 && run.filter((r) => r.candleCloseAt < '2026-10-14T05:15:00').every((r) => r.runScore < 7), `the runner first reaches ≥ 7 at ${first7 && first7.candleCloseAt} (score ${first7 && first7.runScore}), never before its run starts`);
  const flat = [...L.slots.values()].map((s) => s.rows.find((r) => r.key === 'FLAT|PE|50|2026-10-27')).filter(Boolean);
  ok(flat.every((r) => Math.abs(r.runScore) <= 6), 'a noisy flat contract never reaches 7');

  console.log('§3 H5');
  const rows = L.readH5();
  const ev = rows.filter((r) => r.kind === 'EVENT');
  const opened = ev.filter((r) => r.type === 'open'), closed = ev.filter((r) => r.type === 'close');
  ok(opened.length === 1 && opened[0].key === 'RUN|CE|100|2026-10-27' && opened[0].runScore >= 7 && opened[0].controlId, 'the runner is logged ONCE a day at runScore ≥ 7, with a control');
  ok(closed.length === 1 && closed[0].outcome === 'TARGET' && closed[0].multiple >= 2, `TARGET: a FINAL close reached 2× entry (${opened[0].entry} → ${closed[0].price}, ${closed[0].multiple}×)`);
  const ctl = rows.filter((r) => r.kind === 'CONTROL');
  ok(ctl.length === 2 && ctl[0].key !== 'RUN|CE|100|2026-10-27' && ctl[1].type === 'close', `the control (${ctl[0] && ctl[0].key}, score ${ctl[0] && ctl[0].runScore}) is a contract below the line and is resolved too (${ctl[1] && ctl[1].outcome})`);
  const L2 = new RunningLive({ cfgFn: () => CFG, wsBarsFn: () => W, feedFn: () => F, nameOf, dir: TMP, log: quiet });
  ok(L2.h5Summary().verdict === 'PENDING' && L2.h5Summary().events.resolved === 1, 'verdict PENDING below n 30 (1 resolved event)');
  /* restart resume: an open event written earlier today is tracked again by a new process */
  fs.appendFileSync(path.join(TMP, 'h5.jsonl'), JSON.stringify({ type: 'open', kind: 'EVENT', id: `${DAY}|NIFTY|CE|25000`, day: DAY, at: new Date(OPEN + 150 * MIN).toISOString(), key: 'NIFTY|CE|25000', entry: 60, target: 120, stop: 42, runScore: 7 }) + '\n');
  W.upto = 376; L2.onMinute(OPEN + 376 * MIN + GRACE + 2000);
  const res = L2.readH5().filter((r) => r.id === `${DAY}|NIFTY|CE|25000` && r.type === 'close');
  ok(res.length === 1 && res[0].outcome === 'EOD' && res[0].resumed === true, 'a restart resumes today\'s open event and resolves it (EOD at 15:30, marked resumed)');
  /* the verdict at n ≥ 30 */
  const vdir = fs.mkdtempSync(path.join(os.tmpdir(), 'running-h5-'));
  const mk = (pass) => { const out = []; for (let k = 0; k < 30; k++) { const id = `d${k}`; out.push({ type: 'open', kind: 'EVENT', id }, { type: 'close', kind: 'EVENT', id, outcome: pass ? (k < 18 ? 'TARGET' : 'STOP') : (k < 3 ? 'TARGET' : 'STOP') }, { type: 'open', kind: 'CONTROL', id: id + 'c' }, { type: 'close', kind: 'CONTROL', id: id + 'c', outcome: k < 3 ? 'TARGET' : 'STOP' }); } return out.map((r) => JSON.stringify(r)).join('\n') + '\n'; };
  fs.writeFileSync(path.join(vdir, 'h5.jsonl'), mk(true));
  const V = new RunningLive({ cfgFn: () => CFG, wsBarsFn: () => null, feedFn: () => null, nameOf, dir: vdir, log: quiet });
  ok(V.h5Summary().verdict === 'PASS' && V.h5Summary().events.hitRate.p === 0.6, 'n 30: events 60 % vs random 10 % → PASS (Wilson lower bound above the controls)');
  fs.writeFileSync(path.join(vdir, 'h5.jsonl'), mk(false));
  ok(V.h5Summary().verdict === 'FAIL', 'n 30: events 10 % vs random 10 % → FAIL');
  const w = wilson(18, 30); ok(w.p === 0.6 && w.lo > 0.4 && w.hi < 0.78, `wilson(18/30) = ${w.p} [${w.lo}, ${w.hi}]`);

  console.log('§4 API');
  const app = express();
  const W3 = fakeWs(), F3 = fakeFeed();
  const L3 = mount(app, { timer: false, cfgFn: () => CFG, wsBarsFn: () => W3, feedFn: () => F3, nameOf, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'running-api-')), log: quiet });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const get = (p) => new Promise((r, j) => http.get(`http://127.0.0.1:${srv.address().port}${p}`, (res) => { let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => r({ code: res.statusCode, j: JSON.parse(b) })); }).on('error', j));
  let g = await get('/api/running-strikes');
  ok(g.code === 200 && g.j.rows.length === 0 && g.j.slot === null && /no closed 3-min candle|ws-bars/.test(g.j.why), 'before any closed candle: 200, no rows, says why (never an empty table without a reason)');
  ok(Number.isFinite(Date.parse(g.j.asOf)) && /answer time/.test(g.j.asOfIs) && g.j.lastRunAt === null, 'empty answer carries asOf (answer time, S2 18:37) + lastRunAt null (never evaluated), not a fake candle time');
  runDay(L3, W3, F3, 1, 200);
  g = await get('/api/running-strikes?minScore=7&type=stock');
  ok(g.code === 200 && g.j.info === 'INFO_ONLY' && g.j.bars === 'ws-trades' && g.j.rows.length >= 1 && g.j.rows.every((r) => Math.abs(r.runScore) >= 7 && r.segment === 'STOCK'), `minScore=7&type=stock → ${g.j.rows.length} row(s), all stock, |score| ≥ 7 (slot ${g.j.slot})`);
  g = await get('/api/running-strikes?type=index&minScore=1');
  ok(g.j.rows.every((r) => r.segment === 'INDEX') && g.j.universe.contracts === 4 && g.j.filter.type === 'index', 'type=index → only index rows; universe counts all contracts');
  g = await get('/api/running-strikes?dir=down&minScore=1');
  ok(g.j.rows.every((r) => r.runScore <= -1), 'dir=down → only negative runs');
  g = await get('/api/running-strikes/h5'); const gs = await get('/api/running-strikes/slots'); const st = await get('/api/running-strikes/status');
  ok(g.j.hypothesis === 'H5' && g.j.info === 'LOG-ONLY' && gs.j.slots.length === 66 && st.j.slots === 66 && st.j.stats.errors === 0, '/h5 (LOG-ONLY), /slots (66 by 12:35), /status (0 errors)');
  srv.close();

  console.log('§5 off / missing inputs');
  const off = new RunningLive({ cfgFn: () => ({ ...CFG, enabled: false }), wsBarsFn: () => W, feedFn: () => F, nameOf, dir: TMP, log: quiet });
  ok(off.onMinute(OPEN + 30 * MIN + 3500) === null && off.slots.size === 0 && /enabled = false/.test(off.stats.lastSkip), 'running.enabled false → nothing evaluated, the skip says why');
  const none = new RunningLive({ cfgFn: () => CFG, wsBarsFn: () => null, feedFn: () => null, nameOf, dir: TMP, log: quiet });
  ok(none.onMinute(OPEN + 30 * MIN + 3500) === null && /ws-bars not mounted/.test(none.stats.lastSkip) && none.stats.errors === 0, 'no ws-bars → a counted skip with the reason, no throw');
  const src = fs.readFileSync(path.join(__dirname, '..', 'running-strikes.mount.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  ok(!/placeOrder|place-guarded|order-router|\bfetch\(|https?\.request/.test(src), 'no order code, no broker REST call in the live module');
  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\nrunning-strikes-live: ${n} passed`);
}
main().catch((e) => { console.error(e); process.exit(1); });
