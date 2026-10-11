'use strict';
/**
 * outlook — Next Session Outlook (docs/227): z-score maths, missing indicators, point in time (poison test),
 * accuracy fill-in, holiday skip, WebSocket message shape, API shapes, and no CALL/PUT wording anywhere.
 * Run: node test/outlook.test.js
 *
 * @test:unit @test:regression @test:boundary @test:failure
 *
 * No network: every series is synthetic (a seeded random walk) and every job runs with noNet / injected bars
 * under a temp folder (OUTLOOK_DIR is never the real data/outlook).
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const ROOT = path.join(__dirname, '..');
const O = require(path.join(ROOT, 'outlook.js'));
const OM = require(path.join(ROOT, 'outlook.mount.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); console.log('  ✓ ' + m); pass++; };
const near = (a, b, tol, m) => { assert.ok(Math.abs(a - b) <= tol, `${m} (got ${a}, want ${b})`); console.log('  ✓ ' + m); pass++; };
console.log('outlook\n');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'outlook-'));
const cfg = O.loadConfig();
const M = cfg.model;

/* ── synthetic data ── */
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const bdays = (from, n) => { const out = []; let t = Date.parse(from + 'T00:00:00Z'); while (out.length < n) { const d = new Date(t).toISOString().slice(0, 10); const w = new Date(t).getUTCDay(); if (w !== 0 && w !== 6) out.push(d); t += 86400e3; } return out; };
const walk = (days, start, vol) => { let c = start; return days.map((d) => { const o = c * (1 + (rnd() - 0.5) * vol * 0.5); c = o * (1 + (rnd() - 0.5) * vol); return { d, o, h: Math.max(o, c) * 1.002, l: Math.min(o, c) * 0.998, c }; }); };
const DAYS = bdays('2025-01-01', 200);
const T = DAYS[150], P = DAYS[149];
const mkSeries = () => { const s = {}; for (const i of O.INDICATORS) s[i.key] = { bars: walk(DAYS.slice(0, 150), i.kind === 'bp' ? 4 : 100, 0.02), fetchedAt: new Date().toISOString() }; return s; };
const SERIES = mkSeries();
/* Asian series have the T bar (opened); everything else stops at P */
for (const k of ['nikkei', 'kospi', 'hsi']) SERIES[k].bars.push({ d: T, o: SERIES[k].bars[149].c * 1.01, h: null, l: null, c: SERIES[k].bars[149].c * 1.01 });
const NOW = Date.parse(T + 'T08:45:00+05:30');

/* ── §1 z-score maths ── */
console.log('§1 z-score maths');
{
  const s = O.meanSd([1, 2, 3, 4, 5]);
  eq([s.mean, +s.sd.toFixed(6)], [3, 1.581139], 'mean / sample sd of 1..5');
  const z = O.zScore(6, [1, 2, 3, 4, 5], 5);
  near(z.z, (6 - 3) / 1.5811388, 1e-6, 'z = (x − mean) / sd');
  eq(O.zScore(6, [1, 2, 3], 30).z, null, 'z is null when the history is shorter than zMinHistory');
  eq(O.zScore(6, new Array(40).fill(2), 30).z, null, 'z is null on a flat history (sd 0), never Infinity');
  const ind = O.INDICATORS.find((i) => i.key === 'spx');
  const bars = SERIES.spx.bars;
  const f = O.featureAt(ind, bars, T, P, Infinity, M);
  const a = O.idxLt(bars, T), b = O.idxLt(bars, P);
  const ch = (bars[a].c / bars[b].c - 1) * 100;
  const sample = []; for (let j = b - M.zWindow + 1; j <= b; j++) sample.push((bars[j].c / bars[j - 1].c - 1) * 100);
  near(f.change, ch, 1e-3, 'close-mode change = C(last < T) / C(last < P) − 1');
  near(f.z, O.zScore(ch, sample, 30).z, 1e-3, `close-mode z uses the ${M.zWindow} changes ending at the bar before P (strictly older)`);
  eq(f.zN, M.zWindow, 'z sample size is the configured window');
  const tnx = O.INDICATORS.find((i) => i.key === 'us10y');
  const ft = O.featureAt(tnx, SERIES.us10y.bars, T, P, Infinity, M);
  near(ft.change, (SERIES.us10y.bars[a].c - SERIES.us10y.bars[b].c) * 100, 1e-3, 'yield change is in basis points');
  const w = O.wilson(7, 10);
  eq([w.p, w.lo, w.hi], [0.7, 0.3968, 0.8922], 'Wilson 95% CI of 7/10 = [0.3968, 0.8922]');
  const feats = {}; for (const i of O.INDICATORS) feats[i.key] = { z: 0, stale: false };
  feats.spx.z = 10; feats.brent.z = 1;
  const sc = O.scoreOf(feats, 'evening', M);
  const n = O.INDICATORS.filter((i) => i.model && !['nikkei', 'kospi', 'hsi'].includes(i.key)).length;
  near(sc.score, (M.zClip - 1) / n, 1e-9, 'score = mean of sign × clip(z, ±3): S&P z 10 clips to 3, crude +1 counts −1');
  eq(sc.n, n, 'the evening edition drops the three Asian opens');
}

/* ── §2 missing indicators ── */
console.log('§2 missing indicators → null with a reason, never invented');
{
  const f = O.featureAt(O.INDICATORS[0], [], T, P, Infinity, M);
  ok(f.value === null && f.z === null && /no bars/.test(f.reason), 'an empty series is null with "no bars"');
  const evening = O.featureAt(O.INDICATORS.find((i) => i.key === 'hsi'), SERIES.hsi.bars.slice(0, 150), T, P, Infinity, M);
  ok(evening.value === null && /has not opened/.test(evening.reason), 'Hang Seng before its open: null, "has not opened for the target session yet"');
  const s2 = mkSeries(); for (const k of ['spx', 'ndx', 'dxy', 'usdinr', 'us10y', 'brent', 'vix']) s2[k] = { bars: [], error: 'HTTP 500' };
  const o = O.buildOutlook({ series: s2, cfg, now: NOW, T, P, job: 'manual', fiiDii: { value: null, reason: 'empty' } });
  ok(o.headline.score === null && o.headline.lean === 'NONE' && /model inputs present/.test(o.headline.reason), 'too few model inputs → no score, lean NONE, the reason says why');
  const keys = o.missing.map((m) => m.key);
  ok(['spx', 'brent', 'giftnifty', 'fiidii'].every((k) => keys.includes(k)), 'missing[] names every absent input, GIFT Nifty and FII/DII included');
  ok(o.missing.every((m) => typeof m.reason === 'string' && m.reason.length > 3), 'every missing row carries a reason');
  eq(o.headline.confidence.label, 'UNMEASURED', 'no score → confidence UNMEASURED');
  const fd = O.readFiiDii(path.join(TMP, 'nope.json'));
  ok(fd.value === null && /unreadable/.test(fd.reason), 'an unreadable FII/DII file is null with the reason');
  fs.writeFileSync(path.join(TMP, 'fii.json'), '[]');
  ok(/empty/.test(O.readFiiDii(path.join(TMP, 'fii.json')).reason), 'an empty FII/DII file says it is empty');
}

/* ── §3 point in time (poison test) ── */
console.log('§3 point in time — nothing dated ≥ T leaks into a published outlook');
{
  const clean = O.buildOutlook({ series: SERIES, cfg, now: NOW, T, P, job: 'morning' });
  const poisoned = JSON.parse(JSON.stringify(SERIES));
  for (const k of Object.keys(poisoned)) {
    const bs = poisoned[k].bars;
    const tBar = bs.find((x) => x.d === T);
    if (tBar) { tBar.c = 1e9; tBar.h = 1e9; tBar.l = 1e-9; }                  // Asia: the T bar's close/high/low are the future
    else bs.push({ d: T, o: 1e9, h: 1e9, l: 1e-9, c: 1e9 });                   // close-type: a whole bar dated T
    bs.push({ d: DAYS[151], o: 1e9, h: 1e9, l: 1e-9, c: 1e9 });               // and T+1
  }
  const dirty = O.buildOutlook({ series: poisoned, cfg, now: NOW, T, P, job: 'morning' });
  const strip = (o) => o.indicators.map((i) => [i.key, i.value, i.change, i.z, i.barDate]);
  eq(strip(dirty), strip(clean), 'poisoned bars dated T and T+1 change no indicator value, change, z or bar date');
  eq(dirty.headline.score, clean.headline.score, 'and not the score');
  ok(clean.pointInTime.maxCloseBarDateUsed < T, `the newest close-type bar used (${clean.pointInTime.maxCloseBarDateUsed}) is before the target ${T}`);
  eq(clean.edition, 'morning', 'with all three Asian opens present the edition is morning');
  const asia = clean.indicators.find((i) => i.key === 'nikkei');
  ok(asia.barDate === T && asia.refDate === P, 'an Asian index uses only the OPEN of the bar dated T against the close before it');
  /* the backtest runs the same featureAt: a row's features do not move when the future is poisoned */
  const nifty = walk(DAYS.slice(0, 150), 20000, 0.01);
  const ser = {}; for (const i of O.INDICATORS) ser[i.key] = SERIES[i.key].bars.slice(0, 150);
  const m1 = O.measure({ series: ser, nifty, cfg, asOf: 0 });
  const ser2 = {}; for (const i of O.INDICATORS) ser2[i.key] = ser[i.key].map((b) => (b.d >= DAYS[120] ? { ...b, c: b.c * 5 } : b));
  const nifty2 = nifty.map((b) => (b.d >= DAYS[120] ? { ...b, o: b.o * 5, c: b.c * 5 } : b));
  const m2 = O.measure({ series: ser2, nifty: nifty2, cfg: { ...cfg, model: { ...M, trainEnd: DAYS[100], testStart: DAYS[101] } }, asOf: 0 });
  const m1b = O.measure({ series: ser, nifty, cfg: { ...cfg, model: { ...M, trainEnd: DAYS[100], testStart: DAYS[101] } }, asOf: 0 });
  eq(m2.editions.evening.train, m1b.editions.evening.train, 'walk-forward: changing every bar after the train window leaves the train result unchanged');
  ok(m1.rows > 0, `measure() scores synthetic history (${m1.rows} rows)`);
  /* an unfinished bar (weekday 20:00 run) is flagged and makes the edition 'preview' */
  const sP = JSON.parse(JSON.stringify(SERIES)); for (const k of ['nikkei', 'kospi', 'hsi']) sP[k].bars.pop();
  /* 20:00 IST on P: the US bar dated P is still trading (it finishes ~04:30 IST on P+1) */
  const pv = O.buildOutlook({ series: sP, cfg, now: Date.parse(P + 'T20:00:00+05:30'), T, P, job: 'evening' });
  ok(pv.edition === 'preview' && pv.indicators.find((i) => i.key === 'spx').inProgress === true, 'a bar that has not finished is flagged inProgress and the edition is preview');
  eq(pv.headline.confidence.label, 'UNMEASURED', 'a preview outlook is UNMEASURED');
  eq(pv.headline.edge, null, 'and its edge is null (not measured), not false');
}

/* ── §4 accuracy fill-in ── */
console.log('§4 accuracy log: published → actual filled after the session');
{
  const dir = path.join(TMP, 'acc'); fs.mkdirSync(dir, { recursive: true });
  const o1 = O.buildOutlook({ series: SERIES, cfg, now: NOW, T, P, job: 'morning' });
  const recs = [O.accuracyRecord(o1)];
  const o2 = { ...o1, id: 'x2', target: { session: '2026-10-20', prevSession: '2026-10-19' }, publishedAt: '2026-10-19T14:30:00.000Z' };
  recs.push(O.accuracyRecord(o2));
  O.writeAccuracy(dir, recs);
  ok(recs[0].inputs.spx && 'z' in recs[0].inputs.spx && recs[0].actual === null, 'a published record stores its inputs (point in time) and actual: null');
  const before = O.fillActuals(dir, [{ d: P, o: 1, h: 1, l: 1, c: 100 }], Date.parse(P + 'T20:00:00+05:30'));
  eq(before.filled, 0, 'nothing is filled before the target session has a bar');
  const bars = [{ d: P, o: 1, h: 1, l: 1, c: 100, src: 'test' }, { d: T, o: 101, h: 103, l: 100, c: 102, src: 'test' }];
  const r = O.fillActuals(dir, bars, Date.parse('2026-10-21T10:00:00+05:30'));
  const back = O.readAccuracy(dir);
  near(back[0].actual.gapPct, 1, 1e-9, 'actual gap = open(T) / close(P) − 1 = +1%');
  eq(back[0].actual.hit, o1.headline.lean === 'UP', 'hit = the lean matched the gap direction');
  eq(back[0].actual.close, 102, 'the session close is filled once the session is over');
  ok(back[1].actual && back[1].actual.noSession === true, 'a target that was a holiday (2026-10-20 Dussehra) is marked noSession, never a miss');
  eq(r.filled, 2, 'two records filled');
  const s = O.accuracySummary(back);
  ok(s.info === 'INFO_ONLY' && s.records === 2 && s.overallOnePerSession.n <= 1, 'summary counts ONE outlook per session, holiday excluded');
  ok(Array.isArray(s.overallOnePerSession.ci95), 'summary carries a Wilson CI');
}

/* ── §4b T35 weekly series ── */
console.log('§4b accuracy series[] — ISO weeks, cumulative, Wilson CI, one per session, baselines on the same sessions');
{
  eq(O.isoWeek('2026-01-01'), { week: '2026-W01', monday: '2025-12-29', friday: '2026-01-02' }, 'ISO edge: Thu 2026-01-01 is 2026-W01 (Monday in 2025)');
  eq(O.isoWeek('2027-01-01').week, '2026-W53', 'ISO edge: Fri 2027-01-01 belongs to 2026-W53 (2026 has 53 weeks)');
  eq(O.isoWeek('2024-12-30').week, '2025-W01', 'ISO edge: Mon 2024-12-30 belongs to 2025-W01');
  eq([O.isoWeek('2026-10-11').week, O.isoWeek('2026-10-12').week], ['2026-W41', '2026-W42'], 'ISO edge: Sunday closes W41, Monday opens W42');
  eq(O.accuracySummary([]).series, [], 'empty history → series: [] (nothing invented)');
  const mk = (target, pub, lean, gapPct, spx) => ({ id: target + pub, target, publishedAt: pub, edition: 'evening', lean, inputs: { spx: { change: spx } },
    actual: { gapPct, hit: lean === 'NONE' || gapPct === 0 ? null : (lean === 'UP') === (gapPct > 0) } });
  const recs = [
    mk('2026-10-05', '2026-10-04T14:30:00.000Z', 'UP', 0.5, 1),       // hit · spx right · up right
    mk('2026-10-06', '2026-10-05T14:30:00.000Z', 'DOWN', -0.3, -0.2), // superseded by the later pre-open outlook below
    mk('2026-10-06', '2026-10-06T03:00:00.000Z', 'UP', -0.3, -0.2),   // the one that counts (08:30 IST): miss · spx right · up wrong
    mk('2026-10-06', '2026-10-06T04:30:00.000Z', 'DOWN', -0.3, -0.2), // 10:00 IST — after the open, never counted
    mk('2026-10-12', '2026-10-11T14:30:00.000Z', 'DOWN', -1, null),   // hit · no S&P change → base says up → wrong · up wrong
    mk('2026-10-13', '2026-10-12T14:30:00.000Z', 'NONE', 0.4, 1),     // lean NONE → not graded
    mk('2026-10-14', '2026-10-13T14:30:00.000Z', 'UP', 0, 1),         // flat gap → not graded
    mk('2026-12-31', '2026-12-30T14:30:00.000Z', 'UP', 0.2, 0),       // hit · S&P 0 → up → right · up right
    mk('2027-01-01', '2026-12-31T14:30:00.000Z', 'UP', -0.1, -1),     // miss · spx right · up wrong (same ISO week 2026-W53)
    { id: 'hol', target: '2026-10-20', publishedAt: '2026-10-19T14:30:00.000Z', edition: 'evening', lean: 'UP', actual: { noSession: true } },
    { id: 'pend', target: '2027-01-04', publishedAt: '2027-01-03T14:30:00.000Z', edition: 'evening', lean: 'UP', actual: null },
  ];
  const s = O.accuracySummary(recs);
  eq(s.series.map((x) => [x.week, x.from, x.to, x.weekN, x.weekHits, x.n, x.hits]),
    [['2026-W41', '2026-10-05', '2026-10-09', 2, 1, 2, 1], ['2026-W42', '2026-10-12', '2026-10-16', 1, 1, 3, 2], ['2026-W53', '2026-12-28', '2027-01-01', 2, 1, 5, 3]],
    'weeks with graded sessions only; weekN/weekHits per week; n/hits cumulative; one outlook per session (the last before 09:15 IST)');
  const wil = (k, n) => { const z = 1.96, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d; return [c - h, c + h].map((v) => Math.round(v * 1e4) / 1e4); };
  eq(s.series.map((x) => x.ci95), [wil(1, 2), wil(2, 3), wil(3, 5)], 'ci95 = Wilson 95% of the cumulative hits / n (independent formula)');
  eq(s.series[2].ci95, [0.2307, 0.8824], 'Wilson 3/5 = [0.2307, 0.8824]');
  eq(s.series.map((x) => x.hitRate), [0.5, 0.6667, 0.6], 'cumulative hit rate');
  eq(s.series.map((x) => x.baseline), [
    { spxSign: { n: 2, hits: 2, hitRate: 1 }, alwaysUp: { n: 2, hits: 1, hitRate: 0.5 } },
    { spxSign: { n: 3, hits: 2, hitRate: 0.6667 }, alwaysUp: { n: 3, hits: 1, hitRate: 0.3333 } },
    { spxSign: { n: 5, hits: 4, hitRate: 0.8 }, alwaysUp: { n: 5, hits: 2, hitRate: 0.4 } },
  ], 'baselines graded on the same sessions (S&P missing/0 → up), same n as the model');
  ok(s.series.every((x) => x.cumulative === true), 'every point says cumulative: true');
  const last = s.series[s.series.length - 1];
  eq([last.n, last.hits], [s.overallOnePerSession.n, s.overallOnePerSession.hits], 'the last point equals overallOnePerSession');
}

/* ── §5 holiday skip + target session ── */
console.log('§5 holiday skip and the target session (config/market-holidays.json)');
(async () => {
  const cal = require(path.join(ROOT, 'market-calendar.js'));
  eq(O.targetOf(Date.parse('2026-10-09T20:00:00+05:30'), cal).T, '2026-10-12', 'Friday 20:00 → Monday');
  eq(O.targetOf(Date.parse('2026-10-11T20:00:00+05:30'), cal).T, '2026-10-12', 'Sunday 20:00 → Monday');
  eq(O.targetOf(Date.parse('2026-10-12T06:30:00+05:30'), cal), { T: '2026-10-12', P: '2026-10-09', today: '2026-10-12', holidayListed: true }, 'Monday 06:30 → Monday, previous session Friday');
  eq(O.targetOf(Date.parse('2026-10-19T20:00:00+05:30'), cal).T, '2026-10-21', 'Monday 20:00 before the Dussehra Tuesday → Wednesday');
  const dir = path.join(TMP, 'hol');
  const sk = await O.runJob('morning', { dir, cfg, now: Date.parse('2026-10-20T08:45:00+05:30'), noNet: true, niftyBars: [], log: () => {} });
  ok(sk.skipped && /Dussehra/.test(sk.skipped), 'the 08:45 run on Dussehra (2026-10-20) is skipped and says why');
  ok(!fs.existsSync(path.join(dir, 'latest.json')), 'and publishes nothing');
  const runs = fs.readFileSync(path.join(dir, 'runs.jsonl'), 'utf8');
  ok(/Dussehra/.test(runs), 'the skip is written to runs.jsonl');

  /* a full publish with cached synthetic series (noNet) writes latest + published + accuracy */
  const pdir = path.join(TMP, 'pub'); fs.mkdirSync(path.join(pdir, 'cache'), { recursive: true });
  const realDays = bdays('2026-03-02', 160).filter((d) => cal.isTradingDay(d) && d <= '2026-10-09');
  for (const i of O.INDICATORS) fs.writeFileSync(path.join(pdir, 'cache', `${i.key}.json`), JSON.stringify({ key: i.key, sym: i.sym, fetchedAt: '2026-10-11T07:00:00.000Z', bars: walk(realDays, 100, 0.02) }));
  const nb = walk(realDays, 22000, 0.01);
  const out = await O.runJob('evening', { dir: pdir, cfg, now: Date.parse('2026-10-11T20:00:00+05:30'), noNet: true, niftyBars: nb, bankBars: nb,
    universe: { symbols: ['BPCL', 'TCS', 'HINDALCO'], master: new Map([['TCS', { industry: 'IT - Software' }], ['HINDALCO', { sector: 'Metals & Mining' }]]), notes: [] }, fiiDiiFile: path.join(TMP, 'fii.json'), log: () => {} });
  ok(out.ok && out.target.session === '2026-10-12' && out.edition === 'evening', 'Sunday 20:00 publishes the evening edition for Monday 2026-10-12');
  ok(fs.existsSync(path.join(pdir, 'latest.json')) && fs.existsSync(path.join(pdir, 'published', `${out.id}.json`)), 'latest.json and published/<id>.json written');
  eq(O.readAccuracy(pdir).length, 1, 'one accuracy record appended');
  const it = out.sectors.sectors.find((x) => x.id === 'IT');
  ok(it.stocks.includes('TCS') && out.sectors.sectors.find((x) => x.id === 'OMC').stocks.includes('BPCL'), 'sector map: TCS (industry IT - Software) → IT, BPCL → OMC');
  ok(/UNMEASURED/.test(out.sectors.basis) && /not a buy\/sell/.test(out.sectors.basis), 'sector exposure is labelled UNMEASURED and not a buy/sell');

  /* ── §6 API shapes + §7 WebSocket ── */
  console.log('§6 API shapes');
  const express = require('express'); const WS = require('ws');
  const app = express();
  const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const feed = OM.mount(app, { dir: pdir, cfg, server: srv, now: () => Date.parse('2026-10-11T20:05:00+05:30') });
  const base = `http://127.0.0.1:${srv.address().port}`;
  const get = async (p) => { const r = await fetch(base + p); return { status: r.status, j: await r.json() }; };
  const L = await get('/api/outlook/latest');
  ok(L.status === 200 && L.j.info === 'INFO_ONLY' && L.j.id === out.id && L.j.headline && L.j.stale === false && L.j.ageMin === 5, '/api/outlook/latest → the published outlook, INFO_ONLY, ageMin 5, not stale');
  ok(['lean', 'score', 'nInputs', 'confidence', 'edge', 'edgeWhy', 'plain'].every((k) => k in L.j.headline), 'headline has lean, score, nInputs, confidence, edge, edgeWhy, plain');
  const H = await get('/api/outlook/history?days=30');
  ok(H.j.ok && H.j.rows.length === 1 && H.j.rows[0].id === out.id && 'actual' in H.j.rows[0], '/api/outlook/history?days=30 → rows with actual');
  eq((await get('/api/outlook/history?days=0')).status, 400, 'history days=0 → 400');
  const A = await get('/api/outlook/accuracy');
  ok(A.j.ok && A.j.records === 1 && A.j.overallOnePerSession && A.j.info === 'INFO_ONLY' && Array.isArray(A.j.series), '/api/outlook/accuracy → summary with records, one-per-session and series[]');
  const I = await get('/api/outlook/indicators');
  ok(I.j.ok && Array.isArray(I.j.indicators) && Array.isArray(I.j.missing) && I.j.cache.length === O.INDICATORS.length, '/api/outlook/indicators → indicators, missing, cache status per series');
  const S = await get('/api/outlook/sectors');
  ok(S.j.ok && Array.isArray(S.j.sectors) && Array.isArray(S.j.drivers), '/api/outlook/sectors → drivers and sectors');
  const Mo = await get('/api/outlook/model');
  ok(Mo.j.ok === false && Mo.j.error === 'NO_FILE', '/api/outlook/model without a measurement → NO_FILE, not an empty model');

  console.log('§7 WebSocket "outlook"');
  const msgs = [];
  const ws = new WS(`ws://127.0.0.1:${srv.address().port}${cfg.ws.path}`);
  await new Promise((res, rej) => { ws.on('message', (d) => { msgs.push(JSON.parse(String(d))); if (msgs.length === 1) res(); }); ws.on('error', rej); });
  const h = msgs[0];
  ok(h.type === 'hello' && h.channel === 'outlook' && h.transport === 'ws' && h.heartbeatSec === cfg.ws.heartbeatSec && h.latest && h.latest.id === out.id, 'hello {type, channel:"outlook", transport, heartbeatSec, latest}');
  const nxt = JSON.parse(fs.readFileSync(path.join(pdir, 'latest.json'), 'utf8')); nxt.id = 'NEW-ID'; nxt.publishedAt = new Date().toISOString();
  await new Promise((r) => setTimeout(r, 30));
  fs.writeFileSync(path.join(pdir, 'latest.json'), JSON.stringify(nxt));
  const t2 = Date.now() + 2000; fs.utimesSync(path.join(pdir, 'latest.json'), new Date(t2), new Date(t2));
  feed.check();
  await new Promise((r) => setTimeout(r, 200));
  const u = msgs.find((m) => m.type === 'update');
  ok(u && u.channel === 'outlook' && u.id === 'NEW-ID' && ['target', 'edition', 'lean', 'score', 'confidence', 'edge'].every((k) => k in u) && u.info === 'INFO_ONLY', 'update {channel, id, target, edition, lean, score, confidence, edge, info} when latest.json changes');
  const bad = await new Promise((res) => { const w2 = new WS(`ws://127.0.0.1:${srv.address().port}/ws/other`); w2.on('error', () => res('refused')); w2.on('open', () => res('open')); });
  eq(bad, 'refused', 'another path is refused (one upgrade listener → 404)');
  ws.close(); await new Promise((r) => srv.close(r));
  ok(OM.ws.wsConfig(cfg).maxClients > 0, 'client cap configured');

  /* ── §8 no CALL / PUT anywhere ── */
  console.log('§8 no CALL / PUT wording');
  const texts = { 'outlook.js': fs.readFileSync(path.join(ROOT, 'outlook.js'), 'utf8'), 'outlook.mount.js': fs.readFileSync(path.join(ROOT, 'outlook.mount.js'), 'utf8'),
                  'config/outlook.json': fs.readFileSync(path.join(ROOT, 'config', 'outlook.json'), 'utf8'), 'published outlook': JSON.stringify(out) };
  const fx = path.join(__dirname, 'fixtures', 'outlook-latest.sample.json');
  if (fs.existsSync(fx)) texts['fixture'] = fs.readFileSync(fx, 'utf8');
  for (const [k, t] of Object.entries(texts)) ok(!/\b(CALL|PUT|call|put|Call|Put)\b/.test(t) && !/\b(BUY|SELL)\b/.test(t), `${k}: no CALL / PUT (or BUY / SELL) instruction words`);
  if (fs.existsSync(fx)) {
    const f = JSON.parse(texts.fixture);
    const want = Object.keys(out).filter((k) => k !== 'candidate');
    ok(want.every((k) => k in f), 'test/fixtures/outlook-latest.sample.json carries every top-level key of a published outlook');
    ok(f.info === 'INFO_ONLY' && f.headline && f.headline.confidence && Array.isArray(f.indicators), 'fixture: INFO_ONLY, headline.confidence, indicators[]');
  }

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
