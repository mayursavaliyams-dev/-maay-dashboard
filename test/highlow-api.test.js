'use strict';
/**
 * T43 — GET /api/highlow/zones (highlow.mount.js + highlow-data.js, docs/222 §8).
 *
 * @test:unit @test:integration @test:regression @test:failure
 *
 * An express app on an ephemeral port over a SYNTHETIC bt-data fixture in a temp dir (never the real bt-data, never
 * a broker). Asserts: INFO_ONLY + the measured backtest on every answer, no side anywhere, every level / zone known
 * by asOf ≤ request time, a POISON look-ahead test (changing every bar after asOf changes nothing), missing → null +
 * reason, stale daily → withheld, corporate-action scale defect → 409, the broken mark, bad requests.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const http = require('http');
const express = require('express');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };

const HD = require('../highlow-data.js');
const M = require('../highlow.mount.js');
const HL = require('../highlow-zones.js');

const IST = 330 * 60000;
const at = (day, hm) => Date.parse(day + 'T00:00:00Z') - IST + (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))) * 60e3;
const plus = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 86400e3).toISOString().slice(0, 10);
const isWeekday = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6; };
const CAL = { isTradingDay: isWeekday, prevTradingDay: (d) => { let x = plus(d, -1); while (!isWeekday(x)) x = plus(x, -1); return x; } };
const TARGET = '2026-06-15';                                 // a Monday
const PREV = '2026-06-12';                                   // Friday
const SESSIONS = []; for (let d = '2026-05-11'; d < TARGET; d = plus(d, 1)) if (isWeekday(d)) SESSIONS.push(d);
const iso = (ms) => new Date(ms + IST).toISOString().slice(0, 19) + '+05:30';

/* ── fixture ── */
function minutePath(day) {
  /* earlier sessions oscillate 95..99; Friday 99 → 101 closing at its high; Monday flat 99.5, then the 10:00-10:05
     candle closes 101.5 — THROUGH the resistance zone PDH 101 / PWH 101 / CPR_TC 100.67 (strength ≥ 3) */
  const rows = [];
  for (let m = 555; m < 930; m++) {
    const t = at(day, '00:00') + m * 60e3; let c;
    if (day === PREV) c = 99 + 2 * (m - 555) / 374;
    else if (day === TARGET) c = m < 600 ? 99.5 : m < 605 ? 99.5 + 2 * (m - 599) / 5 : 101.5;
    else { const i = SESSIONS.indexOf(day); c = 97.5 + 0.8 * Math.sin((m - 555) / 40 + i); }
    const o = rows.length ? rows[rows.length - 1][4] : c;
    rows.push([iso(t), +o.toFixed(2), +Math.max(o, c).toFixed(2), +Math.min(o, c).toFixed(2), +c.toFixed(2), 0, 0]);
  }
  return rows;
}
function optionFile(dir, sym, type, strike, oiOf, spotOf) {
  const t = [], k = [], o = [], h = [], l = [], c = [], iv = [], oi = [], v = [], s = [];
  for (let m = 555; m < 930; m += 5) {
    const ms = at(TARGET, '00:00') + m * 60e3;
    t.push(ms / 1000); k.push(strike); o.push(5); h.push(5.5); l.push(4.5); c.push(5); iv.push(15); oi.push(oiOf(m)); v.push(1000); s.push(spotOf(m));
  }
  fs.mkdirSync(path.join(dir, 'phase4', 'cache', 'ro', sym), { recursive: true });
  fs.writeFileSync(path.join(dir, 'phase4', 'cache', 'ro', sym, `${type}_ATM_2026-06-01_2026-06-30.json.gz`),
    zlib.gzipSync(JSON.stringify({ sym, type, strike: 'ATM', t, k, o, h, l, c, iv, oi, v, s })));
}
function makeIndexFixture(dir, poison = null) {
  fs.mkdirSync(dir, { recursive: true });
  let rows = []; for (const d of [...SESSIONS, TARGET]) rows = rows.concat(minutePath(d));
  if (poison) rows = rows.map((r) => (Date.parse(r[0]) >= poison ? [r[0], r[1] * 1.5, r[2] * 1.5, r[3] * 1.5, r[4] * 1.5, 0, 0] : r));
  fs.writeFileSync(path.join(dir, 'nifty-1min.json'), JSON.stringify(rows));
  const spotOf = (m) => (m < 600 ? 99.5 : 101.5);
  const oiMul = (m) => (poison && at(TARGET, '00:00') + (m + 5) * 60e3 > poison ? 3 : 1);
  optionFile(dir, 'NIFTY', 'CE', 103, (m) => (100000 + m * 10) * oiMul(m), spotOf);
  optionFile(dir, 'NIFTY', 'PE', 97, (m) => (200000 + m * 20) * oiMul(m), spotOf);
}
function bhav(dir, day, rows) {
  fs.mkdirSync(path.join(dir, 'bhav-equity'), { recursive: true });
  const lines = ['date,sym,open,high,low,close,prevClose,vol', ...rows.map((r) => [day, ...r].join(','))];
  fs.writeFileSync(path.join(dir, 'bhav-equity', `eq-${day.replace(/-/g, '')}.csv.gz`), zlib.gzipSync(lines.join('\n') + '\n'));
}
function makeStockFixture(dir) {
  /* TSTK: bhav files stop TWO sessions before TARGET (the previous session PREV is missing) → PDH/PDL/CPR withheld,
     and the previous week is incomplete → PWH/PWL withheld. TSCL: bhav close is 2× the 1-min close (back-adjusted
     1-min spot after a 1:1 bonus) → SPOT_SCALE_MISMATCH. */
  const held = SESSIONS.filter((d) => d < '2026-06-11');
  for (const d of [...held, PREV]) {
    const rows = [];
    if (d !== PREV) rows.push(['TSTK', 500, 505, 495, 500, 500, 1000]);
    rows.push(['TSCL', 1000, 1010, 990, 1000, 1000, 1000]);
    bhav(dir, d, rows);
  }
  const bars = (sym, base) => { const out = []; for (const d of [PREV, TARGET]) for (let m = 555; m < 915; m++) { const ts = at(d, '00:00') + m * 60e3; out.push({ ts, day: d, open: base, high: base + 1, low: base - 1, close: base, volume: 1000 }); } return out; };
  fs.mkdirSync(path.join(dir, 'od-forward-1min'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'od-forward-1min', 'TSTK.json.gz'), zlib.gzipSync(JSON.stringify({ sym: 'TSTK', bars: bars('TSTK', 500) })));
  fs.writeFileSync(path.join(dir, 'od-forward-1min', 'TSCL.json.gz'), zlib.gzipSync(JSON.stringify({ sym: 'TSCL', bars: bars('TSCL', 500) })));
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-api-'));
const A = path.join(TMP, 'a'), B = path.join(TMP, 'b');
makeIndexFixture(A); makeStockFixture(A);
const ASOF = at(TARGET, '12:00');
makeIndexFixture(B, ASOF);
const CFG = HL.loadConfig(), OCFG = HL.optionSystem();
const lotOf = () => ({ lot: 65, source: 'test' });

function serve(deps) {
  const app = express(); M.mount(app, deps);
  return new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); });
}
const get = (port, p) => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port, path: p }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => { try { res({ status: r.statusCode, body: JSON.parse(b) }); } catch (e) { rej(e); } }); }).on('error', rej);
});
/* everything but the file paths (fixture a vs b) */
const pick = (b) => ({ status: b.ok, levels: Object.fromEntries(Object.entries(b.levels || {}).map(([k, v]) => [k, v && { ...v, source: undefined }])), zones: b.zones, broken: b.broken, missing: b.missing, spot: b.spot, atrDaily: b.atrDaily, asOf: b.asOf });

(async () => {
  const NOW = at('2026-06-16', '10:00');                     // the day after TARGET
  const sA = await serve({ data: HD.create({ btDir: A, calendar: CAL, lotOf }), now: () => NOW, cfg: CFG, ocfg: OCFG });
  const sB = await serve({ data: HD.create({ btDir: B, calendar: CAL, lotOf }), now: () => NOW, cfg: CFG, ocfg: OCFG });
  const pA = sA.address().port, pB = sB.address().port;
  try {
    console.log('\nbad requests');
    {
      const r = await get(pA, '/api/highlow/zones');
      eq([r.status, r.body.ok, r.body.info], [400, false, 'INFO_ONLY'], 'no symbol → 400, still labelled INFO_ONLY');
      ok((await get(pA, '/api/highlow/zones?symbol=NIFTY&day=2026-06-17')).status === 400, 'a future day → 400');
      ok((await get(pA, '/api/highlow/zones?symbol=NIFTY&day=15-06-2026')).status === 400, 'a malformed day → 400');
      ok((await get(pA, '/api/highlow/zones?symbol=NIFTY&day=2026-06-15&at=25:00')).status === 400, 'a malformed at → 400');
      const we = await get(pA, '/api/highlow/zones?symbol=NIFTY&day=2026-06-13');
      eq([we.status, we.body.code], [404, 'NOT_A_TRADING_DAY'], 'a Saturday → 404 NOT_A_TRADING_DAY');
      const none = await get(pA, '/api/highlow/zones?symbol=NOSUCH&day=2026-06-15');
      eq([none.status, none.body.code], [404, 'NO_SPOT'], 'an underlying with no spot file → 404 NO_SPOT (never an empty map)');
    }

    console.log('\nthe answer (NIFTY, 12:00)');
    const r = await get(pA, `/api/highlow/zones?symbol=NIFTY&day=${TARGET}&at=12:00`);
    const b = r.body;
    {
      eq([r.status, b.ok, b.info, b.brokerCalls], [200, true, 'INFO_ONLY', 0], '200, INFO_ONLY, 0 broker calls');
      eq([b.backtest.gated.n, b.backtest.ungated.n, b.backtest.ungated.pf, b.backtest.random.pf, b.backtest.decision], [0, 720, 0.58, 0.57, 'INFO ONLY'], 'carries the measured backtest: gated n 0, ungated n 720 PF 0.58 vs random 0.57');
      ok(/PF 0\.58/.test(b.verdict) && /0\.57/.test(b.verdict), 'verdict text names PF 0.58 = luck (random 0.57)');
      const txt = JSON.stringify(b);
      ok(!/"(CALL|PUT)"/.test(txt) && !/"side"/.test(txt), 'no CALL / PUT and no side anywhere in the payload');
      eq(b.asOf, ASOF, 'asOf = the requested 12:00');
      eq(Object.keys(b.levels).sort(), [...HL.LEVEL_TYPES].sort(), 'every one of the 14 level types is a key');
      ok(b.levels.VWAP_UP === null && b.missing.some((x) => x.type === 'VWAP_UP' && /no volume/.test(x.reason)), 'a missing level is null with a reason (index VWAP: no volume)');
      ok(Object.values(b.levels).filter(Boolean).every((L) => L.knownAt <= b.asOf && L.source), 'every level has a source and knownAt ≤ asOf');
      ok(b.zones.length > 0 && b.zones.every((z) => z.info === 'INFO_ONLY' && z.confirmedAt <= b.asOf && b.asOf <= b.requestedAt), 'every zone INFO_ONLY, confirmedAt ≤ asOf ≤ request time');
      ok(b.levels.CE_WALL && b.levels.CE_WALL.price === 103 && b.levels.PE_WALL.price === 97, 'OI walls from the option cache (CE 103 above, PE 97 below)');
      const z = b.zones.find((x) => x.types.includes('PDH'));
      const zOk = !!(z && z.strength >= 3 && z.types.includes('PWH') && z.types.includes('CPR_TC'));
      ok(zOk, 'PDH + PWH + CPR_TC merge into one zone of strength ≥ 3' + (zOk ? '' : ` — atr ${b.atrDaily}, zones ${JSON.stringify(b.zones.map((x) => [x.lo, x.hi, x.types]))}`));
      ok(z.broken && z.broken.atIst === '10:05' && /Zone broken/.test(z.broken.label), 'that zone carries the broken mark at 10:05 (closed through)');
      ok(b.broken.length >= 1 && b.broken.every((x) => x.info === 'INFO_ONLY' && x.at <= b.asOf && (x.role === 'LOW' || x.role === 'HIGH')), 'broken marks: INFO_ONLY, at ≤ asOf, role LOW / HIGH only');
    }

    console.log('\npoint in time');
    {
      const rb = await get(pB, `/api/highlow/zones?symbol=NIFTY&day=${TARGET}&at=12:00`);
      eq(pick(rb.body), pick(b), 'POISON: every 1-min bar and option candle after 12:00 changed (×1.5 price, ×3 OI) → the 12:00 answer is identical');
      const la = await get(pA, `/api/highlow/zones?symbol=NIFTY&day=${TARGET}&at=15:30`), lb = await get(pB, `/api/highlow/zones?symbol=NIFTY&day=${TARGET}&at=15:30`);
      ok(la.status === 200 && JSON.stringify(pick(la.body)) !== JSON.stringify(pick(lb.body)), `…and the poison is real: the 15:30 answers differ (${la.status} vs ${lb.status} ${lb.body.code || ''})`);
      const early = await get(pA, `/api/highlow/zones?symbol=NIFTY&day=${TARGET}&at=10:00`);
      ok(early.body.broken.length === 0 && early.body.zones.every((x) => !x.broken), 'at 10:00 the 10:05 break is not known yet');
      ok(early.body.levels.ORBH && early.body.levels.ORBH.knownAtIst === '09:18', 'ORB known from 09:18');
      const pre = await get(pA, `/api/highlow/zones?symbol=NIFTY&day=${TARGET}&at=09:15`);
      ok(pre.body.levels.ORBH === null && pre.body.missing.some((x) => x.type === 'ORBH' && /not complete/.test(x.reason)), 'at 09:15 the opening range is missing (not complete before 09:18)');
      ok(pre.body.levels.PDH && pre.body.levels.PDH.price === 101, 'prior-session levels are known at the open (PDH 101)');
    }

    console.log('\ntoday: asOf never after the request time');
    {
      const sT = await serve({ data: HD.create({ btDir: A, calendar: CAL, lotOf }), now: () => at(TARGET, '11:07'), cfg: CFG, ocfg: OCFG });
      const rt = await get(sT.address().port, `/api/highlow/zones?symbol=NIFTY&day=${TARGET}`);
      eq(rt.body.asOfIst, '11:05', 'default asOf for today = now (11:07) floored to the 5-min boundary');
      const rf = await get(sT.address().port, `/api/highlow/zones?symbol=NIFTY&day=${TARGET}&at=14:00`);
      ok(rf.body.asOf <= rf.body.requestedAt && rf.body.asOfIst === '11:05', 'an at= in the future is clamped to the request time');
      sT.close();
    }

    console.log('\nfail closed');
    {
      const st = await get(pA, `/api/highlow/zones?symbol=TSTK&day=${TARGET}&at=12:00`);
      ok(st.status === 200 && st.body.levels.PDH === null && st.body.missing.some((x) => x.type === 'PDH' && /previous session 2026-06-12 not in the daily data/.test(x.reason)), 'previous session not in bhav → PDH withheld with the reason (never a stale PDH)');
      ok(st.body.levels.PWH === null && st.body.missing.some((x) => x.type === 'PWH' && /incomplete/.test(x.reason)), 'previous week incomplete → PWH withheld');
      ok(st.body.levels.VWAP_UP && st.body.levels.VWAP_UP.knownAt <= st.body.asOf, 'a stock has VWAP bands (volume held)');
      const sc = await get(pA, `/api/highlow/zones?symbol=TSCL&day=${TARGET}&at=12:00`);
      eq([sc.status, sc.body.code, sc.body.info], [409, 'SPOT_SCALE_MISMATCH', 'INFO_ONLY'], 'bhav close 2× the 1-min close (corporate action) → 409 SPOT_SCALE_MISMATCH');
      fs.writeFileSync(path.join(TMP, 'corrupt.json.gz'), 'not gzip');
      const z = HD.readGz(path.join(TMP, 'corrupt.json.gz'));
      ok(!z.ok && /corrupt/.test(z.error), 'a corrupt .json.gz is an error that says so (never an empty series)');
    }

    console.log('\nthe backtest numbers are the result file\'s');
    {
      const f = path.join(__dirname, '..', 'bt-data', 'highlow', 'result-2026-10-10.json');
      if (fs.existsSync(f)) {
        const R = JSON.parse(fs.readFileSync(f, 'utf8')).families;
        eq([R.HL.oos.n, R.HLC.oos.n, Math.round(R.HLC.oos.pf * 100) / 100, Math.round(R.HLC.b0.pf * 100) / 100], [M.BACKTEST.gated.n, M.BACKTEST.ungated.n, M.BACKTEST.ungated.pf, M.BACKTEST.random.pf], 'BACKTEST constants = bt-data/highlow/result-2026-10-10.json');
      } else console.log('  (result file not present — constants checked against docs/222 only)');
    }
  } finally { sA.close(); sB.close(); fs.rmSync(TMP, { recursive: true, force: true }); }
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
