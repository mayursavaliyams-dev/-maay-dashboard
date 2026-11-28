'use strict';
/* @test:unit @test:integration — writing-flow (docs/207): CALL / PUT writing per strike and candle.
   Each classification on a fixture; strength scaling; point in time (a later observation changes no
   earlier candle); nothing fabricated when OI is missing; the marker on the right candle; the wall-shift
   arrow; the index (chain polls) and stock (blast-watch minutes) paths; persistence and restart; the
   forward outcome log; the overlay geometry against priceToCoordinate; the HTTP mount; the pages.
   No network, no broker: every input is a fixture in a temp directory. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path'); const zlib = require('zlib');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const WFM = require('../writing-flow.js');
const OV = require('../public/js/writing-overlay.js');
const { WritingFlow, classify, strengthOf, valAt, TYPES, LOCAL, SPEC } = WFM;

console.log('writing-flow\n');
const D = '2026-10-13';
const T = (hh, mm, ss = 20) => Date.parse(`${D}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);
const MIN = (hh, mm) => hh * 60 + mm;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-test-'));
const CFG = { ...SPEC.writing };                       // the spec's numbers, fixed for the test (not the live config file)
const mk = (extra = {}) => new WritingFlow({ dir: fs.mkdtempSync(path.join(tmp, 'wf-')), blastMinDir: path.join(tmp, 'blast'), sweepDir: path.join(tmp, 'sweep'), config: CFG, lotOf: (s, e, src) => (src === 'INDEX' ? 65 : 100), ...extra });

/* ════ 1. the classification rule ═════════════════════════════════════════════════════════ */
{
  const c = SPEC.writing;
  const cases = [['CE', 5, -5, 'CW'], ['CE', 5, 0.5, 'CW'], ['PE', 5, -3, 'PW'], ['CE', 5, 5, 'CB'], ['PE', 3, 1, 'PB'], ['CE', -5, 5, 'CSC'], ['PE', -2, 1.5, 'PSC'], ['CE', -5, -5, 'UNW'], ['PE', -5, 0, 'UNW'], ['CE', 1.9, -9, null], ['PE', -1.5, 9, null], ['CE', null, -5, null], ['PE', 5, null, null]];
  for (const [side, oi, pr, want] of cases) assert.strictEqual(classify(side, oi, pr, c), want, `${side} OI ${oi}% prem ${pr}% → ${want}`);
  n += cases.length;
  console.log(`  ✓ classify: ${cases.length} cases — OI ↑ + premium ↓/flat = writing, ↑↑ = buying, OI ↓ + premium ↑ = short covering, ↓↓ (or flat) = unwinding, under the 2% floor or missing = no class`);
  ok(Object.keys(TYPES).join() === 'CW,PW,CB,PB,CSC,PSC,UNW' && TYPES.CW.bias === 'BEARISH' && TYPES.PW.bias === 'BULLISH' && TYPES.CSC.expect === 1 && TYPES.PSC.expect === -1, 'seven types, each with its classic bias and the price direction its outcome is scored against');
}

/* ════ 2. strength = |Δ contracts| ÷ the strike's 20-window average × 2.5 ══════════════════ */
{
  const h = Array(20).fill(100);
  ok([100, 200, 280, 320, 400, 2000].map((x) => strengthOf(x, h).strength).join() === '3,5,7,8,10,10', 'ratio 1 / 2 / 2.8 / 3.2 / 4 / 20 → strength 3 / 5 / 7 / 8 / 10 / 10 (clamped)');
  ok(strengthOf(50, Array(25).fill(1).concat(Array(20).fill(100))).avg === 100, 'only the last 20 windows count');
  const s4 = strengthOf(500, [100, 100, 100, 100]);
  ok(s4.strength === null && /baseline 4 window\(s\) < 5/.test(s4.why), 'fewer than 5 earlier windows → no strength, with the reason');
  ok(strengthOf(3, Array(20).fill(0)).strength === 8, 'a strike that never changed has its average floored at 1 contract (3 contracts → 3.0× → 8), not divided by zero');
  ok(valAt(Float64Array.from([NaN, 0, NaN]), 0, 2).v === 0 && valAt(Float64Array.from([NaN, 0, NaN]), 0, 2, true) === null, 'OI 0 is a reading; a price of 0 is not');
}

/* ════ 3. an index session: NIFTY chain polls into the store ═══════════════════════════════ */
const KS = [24800, 24850, 24900, 24950, 25000, 25050, 25100, 25150, 25200, 25250, 25300];
/** one NIFTY poll at minute m; spec(m, k, side) may override { oi, ltp } (undefined oi = not in the chain) */
function poll(m, spec = () => null, spotFn = (mm) => 25000 + (mm % 2 ? 15 : -15)) {
  const i = m - MIN(9, 15);
  return { at: T(Math.floor(m / 60), m % 60), spot: spotFn(m), rows: KS.map((k) => {
    const leg = (side) => { const base = { oi: 1e6 + 1300 * i, ltp: 50 }; const o = spec(m, k, side, base); return o ? { ...base, ...o } : base; };
    return { strike: k, ce: leg('CE'), pe: leg('PE') };
  }) };
}
const J = (m) => m >= MIN(10, 36);                                // the 10:35–10:40 candle carries every move
const SPECS = (m, k, side, b) => {
  if (!J(m)) return null;
  const up = { oi: b.oi + 55000 }, dn = { oi: b.oi - 55000 };
  if (k === 24900 && side === 'CE') return { ...up, ltp: 47 };   // CW
  if (k === 24900 && side === 'PE') return { ...up, ltp: 48.5 }; // PW
  if (k === 25000 && side === 'CE') return { ...up, ltp: 53 };   // CB
  if (k === 25000 && side === 'PE') return { ...up, ltp: 52.5 }; // PB
  if (k === 25100 && side === 'CE') return { ...dn, ltp: 54 };   // CSC
  if (k === 25100 && side === 'PE') return { ...dn, ltp: 51 };   // PSC
  if (k === 25200 && side === 'CE') return { ...dn, ltp: 47 };   // UNW
  if (k === 25200 && side === 'PE') return { oi: b.oi + 11000, ltp: 45 };   // +1%: under the floor
  if (k === 24800 && side === 'CE') return { oi: NaN };           // OI missing for the whole candle
  return null;
};
const W = mk();
for (let m = MIN(9, 15); m <= MIN(10, 39); m++) W.ingestChain('NIFTY', poll(m, SPECS));
const R = W.compute('NIFTY', 5, T(10, 40, 30));
const last = R.candles[R.candles.length - 1];
const row = (k, side) => R.lastRows.find((r) => r.strike === k && r.type === side);
{
  ok(R.ok && R.src === 'INDEX' && R.lot === 65 && R.step === 50 && R.candles.length === 17 && last.hmClose === '10:40', `index path: 17 closed 5-min candles to 10:40, lot 65, step 50 (${R.candles.length}, last ${last.hmClose})`);
  const got = [[24900, 'CE', 'CW'], [24900, 'PE', 'PW'], [25000, 'CE', 'CB'], [25000, 'PE', 'PB'], [25100, 'CE', 'CSC'], [25100, 'PE', 'PSC'], [25200, 'CE', 'UNW'], [25200, 'PE', null]].map(([k, s, want]) => [k, s, want, row(k, s).cls]);
  ok(got.every((g) => g[2] === g[3]), `each classification on the fixture: ${got.map((g) => `${g[0]}${g[1]}=${g[3]}`).join(' ')}`);
  const cw = row(24900, 'CE');
  ok(cw.dOIc === 946.2 && cw.dOIpct > 5.5 && cw.dPpct === -6 && cw.strength === 10 && cw.ratio > 9, `CW 24900: OI +61,500 units in the window (55,000 jump + the steady 6,500) = +946.2 contracts (lot 65), premium −6%, 9.5× its usual 100 → strength 10 (${cw.dOIc}, ${cw.dOIpct}%, ${cw.ratio}×)`);
  const prev = R.candles[R.candles.length - 2];
  ok(prev.events.length === 0 && R.candles.slice(0, -1).every((k) => !k.events.length), 'the steady 100-contract/5-min growth (0.6%) never classifies, never marks');
  const miss = row(24800, 'CE');
  ok(miss.cls === null && miss.dOIc === null && miss.dOIpct === null && miss.strength === null && /no OI in 10:38–10:39/.test(miss.why), `no fabricated value when OI is missing: class, Δ, % and strength are null with the reason (${miss.why})`);
  ok(R.candles[0].events.length === 0 && /first candle of the day/.test(W.compute('NIFTY', 5, T(9, 20, 30)).lastRows[0].why), 'the first candle has no earlier OI → "—", not a change from zero');
}

/* ════ 4. point in time ═══════════════════════════════════════════════════════════════════ */
{
  const before = JSON.stringify(W.compute('NIFTY', 5, T(10, 36, 0)).candles);
  const W2 = mk(); for (let m = MIN(9, 15); m <= MIN(10, 39); m++) W2.ingestChain('NIFTY', poll(m, SPECS));
  W2.compute('NIFTY', 5, T(10, 40, 30));                          // the state already holds 10:40
  const again = W2.compute('NIFTY', 5, T(10, 36, 0));
  ok(again.candles.length === 16 && JSON.stringify(again.candles) === before, 'a decision at 10:36 sees 16 candles and identical values whether or not 10:36–10:39 has been ingested (no look-ahead, no cached future)');
  ok(W.compute('NIFTY', 5, T(10, 39, 59)).candles.length === 16 && W.compute('NIFTY', 5, T(10, 40, 0)).candles.length === 17, 'the 10:35 candle exists only from 10:40:00 — never while it is open');
  const W3 = mk(); for (let m = MIN(9, 15); m <= MIN(10, 34); m++) W3.ingestChain('NIFTY', poll(m, SPECS));
  W3.compute('NIFTY', 5, T(10, 35, 30));
  for (let m = MIN(10, 35); m <= MIN(10, 39); m++) W3.ingestChain('NIFTY', poll(m, SPECS));
  ok(JSON.stringify(W3.compute('NIFTY', 5, T(10, 40, 30)).candles.map((k) => k.events)) === JSON.stringify(R.candles.map((k) => k.events)), 'computed incrementally (minute by minute) = computed in one pass');
}

/* ════ 5. markers on the right candle; zones; walls and the shift arrow ═══════════════════ */
{
  const ch = W.chart('NIFTY', 5, T(10, 40, 30));
  const ev = ch.events.map((e) => `${e.cls}${e.strike}@${e.hm}`);
  ok(ev.length === 4 && ch.events.every((e) => e.t === T(10, 35, 0) && e.hm === '10:40'), `markers: the four strong CW / PW / CSC / PSC events sit on the 10:35 candle (open ${new Date(T(10, 35, 0)).toISOString()}), buying and unwinding are not markers: ${ev.join(' ')}`);
  const mk5 = OV.eventMarkers(ch.candles, ch.config.marker_min_strength);
  ok(mk5.length === 4 && mk5.every((m) => m.time === T(10, 35, 0) / 1000) && mk5.find((m) => m.cls === 'CW').position === 'aboveBar' && mk5.find((m) => m.cls === 'PW').position === 'belowBar' && mk5.find((m) => m.cls === 'CSC').color === '#ff8c42' && mk5.find((m) => m.cls === 'PSC').color === '#3d8bff',
    'chart markers: time = that candle\'s open in seconds; CW red above, PW green below, CSC orange, PSC blue');
  ok(ch.zones.CW.length === 1 && ch.zones.CW[0].label === 'CE writing 24900 +946' && ch.zones.PW[0].strike === 24900 && ch.zones.hm === '10:40', `zones: top-N CW / PW of the last closed candle, labelled (${ch.zones.CW[0] && ch.zones.CW[0].label})`);
  const zl = OV.zoneLines(ch.zones);
  ok(zl.length === 2 && zl.every((z) => z.lineStyle === 2 && z.lineWidth === 4) && OV.widthOf(3) === 2 && OV.widthOf(7) === 3 && OV.widthOf(2) === 1, 'zone lines are dashed; thickness 1-4 follows strength');
  // the CE wall moves: 25300 holds the most CE OI until 10:00, then 25200 takes it
  const Ww = mk();
  for (let m = MIN(9, 15); m <= MIN(10, 14); m++) Ww.ingestChain('NIFTY', poll(m, (mm, k, side, b) => (side === 'CE' && k === 25300 ? { oi: 3e6 } : side === 'CE' && k === 25200 && mm >= MIN(10, 1) ? { oi: 4e6 } : null)));
  const cw = Ww.chart('NIFTY', 5, T(10, 15, 30));
  const sh = cw.walls.shifts;
  ok(sh.length === 1 && sh[0].side === 'CE' && sh[0].from === 25300 && sh[0].to === 25200 && sh[0].t === T(10, 0, 0) && sh[0].steps === -2 && sh[0].label === 'CE WALL 25300→25200', `wall shift: CE WALL 25300→25200 on the 10:00 candle (${JSON.stringify(sh[0])})`);
  const arr = OV.wallShiftMarkers(sh);
  ok(arr.length === 1 && arr[0].shape === 'arrowDown' && arr[0].time === T(10, 0, 0) / 1000 && arr[0].text === 'CE WALL 25300→25200' && OV.wallShiftMarkers([{ ...sh[0], from: 25200, to: 25300 }])[0].shape === 'arrowUp', 'the arrow marker sits on that candle and points the way the wall moved');
  ok(cw.walls.ce === 25200 && OV.wallLines(cw.walls).map((l) => l.title).join() === 'CE WALL,PE WALL', 'CE WALL / PE WALL lines at the current walls');
  const mm = OV.mergeMarkers([{ time: 30, text: 'alert' }], [{ time: 10 }, { time: 30, text: 'w' }]);
  ok(mm.map((x) => x.time).join() === '10,30,30' && mm[1].text === 'alert', 'markers are merged in time order (the alert marker keeps its place)');
}

/* ════ 6. the OI profile, net flow, PCR, S/R and the score field ══════════════════════════ */
{
  const ch = W.chart('NIFTY', 5, T(10, 40, 30));
  const p = ch.profile.find((x) => x.strike === 24900);
  const i39 = MIN(10, 39) - MIN(9, 15), i24 = MIN(10, 24) - MIN(9, 15);
  ok(p.ceOi === Math.round((1e6 + 1300 * i39 + 55000) / 65 * 10) / 10 && p.ceChgDay === Math.round((1300 * i39 + 55000) / 65 * 10) / 10 && p.ceChg15 === Math.round((1300 * (i39 - i24) + 55000) / 65 * 10) / 10 && ch.profileAt === '10:39',
    `OI profile in contracts at the last elapsed minute (10:39): total, change since the first poll, change over 15 min (${p.ceOi}, ${p.ceChgDay}, ${p.ceChg15})`);
  ok(ch.profile.find((x) => x.strike === 24800).ceOi === null && ch.profile.find((x) => x.strike === 24800).peOi !== null, 'a strike side with no OI is null in the profile (the bar is left out), the other side still draws');
  const lk = ch.candles[ch.candles.length - 1];
  const band = R.lastRows.filter((r) => Math.abs(r.strike - 25000) <= 250);
  const net = (side) => Math.round(band.filter((r) => r.type === side && r.dOIc !== null && r.dPpct !== null).reduce((a, r) => a + (r.dOIc > 0 && r.dPpct < 1 ? r.dOIc : r.dOIc < 0 && r.dPpct >= 1 ? r.dOIc : 0), 0) * 10) / 10;
  ok(lk.netCE === net('CE') && lk.netPE === net('PE') && Math.abs(lk.netCE - 700) < 0.3 && Math.abs(lk.netPE - 1069.2) < 0.3 && lk.pcr > 0, `net flow ATM ±5: writing adds (OI ↑, premium not up), covering subtracts, buying and unwinding count 0 — CE 5×100 + 946.2 − 746.1 = ${lk.netCE}, PE ${lk.netPE}, PCR ${lk.pcr}`);
  ok(ch.candles[0].netCE === null && ch.candles[0].netPE === null, 'a candle with no OI change computable has null flow, not 0');
  ok(ch.sr && ch.sr.score && ch.sr.score.note.includes('not added to the EMA scanner') && ['BULLISH', 'BEARISH', 'NEUTRAL'].includes(ch.sr.bias) && /Support/.test(ch.sr.text), `S/R box text and a computed score field (${ch.sr.text})`);
  // score: PE writing below spot dominates and CE writers cover → CALL +1
  const Ws = mk();
  for (let m = MIN(9, 15); m <= MIN(10, 44); m++) Ws.ingestChain('NIFTY', poll(m, (mm, k, side, b) => (mm < MIN(10, 31) ? null : side === 'PE' && k === 24900 ? { oi: b.oi + 80000, ltp: 45 } : side === 'CE' && k === 25000 ? { oi: b.oi - 80000, ltp: 60 } : null)));
  const sr = Ws.srOf('NIFTY', T(10, 45, 30));
  ok(sr.bias === 'BULLISH' && sr.score.CALL === 1 && sr.score.PUT === 0 && sr.window === '10:30–10:45', `score: PE writing below spot (${sr.pwBelow}) dominates and CE writers cover (${sr.ceCover}) → CALL +1 (${sr.score.why})`);
  const flow = OV.flowSeries(ch.candles, [T(9, 10, 0) / 1000, ...ch.candles.map((k) => k.t / 1000)]);
  ok(flow.pe.length === ch.candles.length + 1 && flow.pe[0].value === undefined && flow.ce[flow.ce.length - 1].value === -lk.netCE && flow.pe[1].value === undefined && flow.pcr[1].value > 0, 'flow pane data: one point per chart bar (whitespace where nothing is known), CE drawn downward');
}

/* ════ 7. overlay alignment — the profile bars sit on priceToCoordinate(strike) ═══════════ */
{
  const toY = (p) => (p < 24850 || p > 25250 ? null : 600 - (p - 24800) * 1.2);   // a linear price scale, like the series has, with an off-screen range
  const prof = [{ strike: 24800, ceOi: 100, peOi: 50, ceChgDay: 20, peChgDay: -5, ceChg15: 1, peChg15: -2 }, { strike: 24900, ceOi: 200, peOi: 400, ceChgDay: 50, peChgDay: 100, ceChg15: 10, peChg15: -40 }, { strike: 25000, ceOi: null, peOi: 300, ceChgDay: null, peChgDay: 0, ceChg15: null, peChg15: 5 }];
  const b = OV.profileBars(prof, 'total', toY, 1000, 120, 6);
  const ce9 = b.find((x) => x.strike === 24900 && x.side === 'CE'), pe9 = b.find((x) => x.strike === 24900 && x.side === 'PE');
  ok(ce9.y === toY(24900) - 6 && pe9.y === toY(24900) && ce9.x + ce9.w === 1000 && pe9.w === 120 && ce9.w === 60, `CE bar just above, PE bar just below the strike's own y (${toY(24900)}); bars end at the pane's right edge; width ∝ OI (largest = maxW)`);
  ok(!b.some((x) => x.strike === 24800), 'an off-screen strike (toY null) is skipped, never clamped onto the edge');
  ok(!b.some((x) => x.strike === 25000 && x.side === 'CE') && b.some((x) => x.strike === 25000 && x.side === 'PE'), 'a null OI draws no bar (nothing invented)');
  ok(ce9.light && ce9.light.w === 50 / 400 * 120 && pe9.light.w === 30, 'Total mode: the lighter segment is today\'s increase on the same scale');
  const c15 = OV.profileBars(prof, '15m', toY, 1000, 120, 6);
  const neg = c15.find((x) => x.strike === 24900 && x.side === 'PE');
  ok(neg.neg && neg.w === 120 && /−40/.test(neg.label) && c15.find((x) => x.strike === 25000 && x.side === 'PE').w === 15, 'Change 15m mode: a fall is drawn (flagged negative, labelled −), widths on the change scale');
  ok(OV.profileBars([{ strike: 24900, ceOi: null, peOi: null }], 'total', toY, 1000).length === 0, 'no values → no bars');
}

/* ════ 8. a stock: the blast-watch minute record (ladder of any width) ════════════════════ */
const EXP = '2026-10-27';
function writeBlast(day, ladder, uptoMin, opts = {}) {
  const keys = ['S:ABC']; for (const k of ladder) keys.push(`ABC|CE|${k}|${EXP}`, `ABC|PE|${k}|${EXP}`);
  let out = zlib.gzipSync(JSON.stringify({ keys, o: keys.map(() => null), at: T(9, 15) }) + '\n');
  for (let m = MIN(9, 16); m <= uptoMin; m++) {
    const i = m - MIN(9, 15), jump = m >= MIN(11, 1);
    const p = [100 + (m % 2 ? 0.4 : -0.4)], oi = [null];
    for (const k of ladder) {
      const ce = { oi: 50000 + 1000 * i, p: 5 }, pe = { oi: 50000 + 1000 * i, p: 5 };      // 10 contracts (lot 100) a minute
      if (jump && k === 105) { ce.oi += 20000; ce.p = 4.5; }                                    // +200 contracts, premium −10%: CW
      if (opts.gap && k === 100 && m >= MIN(10, 58)) { ce.oi = null; }
      p.push(ce.p, pe.p); oi.push(ce.oi, pe.oi);
    }
    out = Buffer.concat([out, zlib.gzipSync(JSON.stringify({ m, t: T(Math.floor(m / 60), m % 60, 3), p, v: p.map(() => 1), oi }) + '\n')]);
  }
  fs.mkdirSync(path.join(tmp, 'blast'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'blast', `${day}.jsonl.gz`), out);
}
{
  writeBlast(D, [97.5, 100, 102.5, 105, 107.5], MIN(11, 4), { gap: true });      // ATM ±2 here; ±3 or ±5 read the same way
  const S = mk({ now: () => T(11, 5, 30) }); S.setDay(D); S.readStockMinutes(D);
  const r = S.compute('ABC', 5, T(11, 5, 30));
  const cw = r.lastRows.find((x) => x.strike === 105 && x.type === 'CE');
  ok(r.ok && r.src === 'STOCK' && r.expiry === EXP && r.lot === 100 && r.step === 2.5 && cw.cls === 'CW' && cw.dOIc === 250 && cw.strength === 10, `stock path: ABC 105 CE +250 contracts (200 jump + the steady 50) with the premium −10% on the 11:00 candle → CW strength 10 (lot 100, step 2.5, ${r.candles.length} candles)`);
  const gap = r.lastRows.find((x) => x.strike === 100 && x.type === 'CE');
  ok(gap.cls === null && gap.dOIc === null && /no OI/.test(gap.why), 'stock: OI missing from 10:58 → "—" with the reason');
  const ch = S.chart('ABC', 5, T(11, 5, 30));
  ok(ch.ok && ch.src === 'STOCK' && ch.events.some((e) => e.cls === 'CW' && e.strike === 105 && e.t === T(11, 0, 0)) && ch.profile.find((x) => x.strike === 100).ceOi === null && /cannot give 5- or 15-minute windows/.test(ch.sources.sweep), 'stock chart: CW marker on the 11:00 candle; the sweep is named as unable to give a window');
  ok(ch.sweep && ch.sweep.at === null && /no sweep file/.test(ch.sweep.note), 'no sweep file → said so (no profile invented)');
  fs.mkdirSync(path.join(tmp, 'sweep'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'sweep', `${D}.jsonl`), JSON.stringify({ symbol: 'ABC', at: T(10, 20), ok: true, strikeCols: ['k', 'ceLtp', 'ceOi', 'cePrevOi', 'ceVol', 'ceIv', 'peLtp', 'peOi'], strikes: [[95, 1, 30000, 0, 0, 0, 1, 90000], [100, 1, 70000, 0, 0, 0, 1, null]] }) + '\n');
  const sw = S.chart('ABC', 5, T(11, 5, 30)).sweep;
  ok(sw.hm === '10:20' && sw.profile[0].ceOi === 300 && sw.profile[1].peOi === null && /never a window/.test(sw.note), 'the sweep adds a wider total-OI profile with its own time; a null stays null');
  const B = S.board({ upto: T(11, 5, 30) });
  const br = B.rows.find((x) => x.underlying === 'ABC' && x.strike === 105 && x.tf === 5);
  ok(br && br.type === 'CW' && br.src === 'STOCK' && br.time === '11:05' && br.bias === 'BEARISH' && br.chart === `/chart-any.html?q=ABC&tf=5&at=${T(11, 0, 0) / 1000}&overlays=writing` && B.columns.length === 12, `board row: Time | Underlying [STOCK] | Strike | CE/PE | Type | OI Δ | OI Δ % | Premium Δ % | Strength | Distance % | Bias | Chart (${br && br.chart})`);
  const today = W.board({ upto: T(10, 45, 30), tfs: [5] }), lastOnly = W.board({ upto: T(10, 45, 30), tfs: [5], scope: 'last' });
  ok(today.rows.filter((x) => x.time === '10:40').length === 4 && lastOnly.rows.every((x) => x.time === '10:45') && today.rows.every((x, i, a) => !i || a[i - 1].close >= x.close), 'board scope: today keeps the strong events of earlier candles (newest first); last = only the last closed candle');
  ok(S.board({ upto: T(11, 5, 30), type: 'PW' }).rows.every((x) => x.type === 'PW') && S.board({ upto: T(11, 5, 30), minStrength: 11 }).count === 0, 'board filters by type and strength');
  const S7 = mk({ now: () => T(11, 5, 30) }); writeBlast('2026-10-14', [90, 92.5, 95, 97.5, 100, 102.5, 105, 107.5, 110, 112.5, 115], MIN(10, 0));
  S7.setDay('2026-10-14'); S7.readStockMinutes('2026-10-14');
  ok(S7.series('ABC').legs.size === 22, 'a wider ladder (±5) is read the same way');
  // attachStock (alerts-engine's parse) gives the same answer as our own read
  const S2 = mk(); S2.setDay(D); const own = new WritingFlow({ dir: path.join(tmp, 'x'), blastMinDir: path.join(tmp, 'blast'), config: CFG }).readStockMinutes(D);
  S2.lotOf = () => 100; S2.attachStock(own, D);
  ok(JSON.stringify(S2.compute('ABC', 5, T(11, 5, 30)).candles.map((k) => k.events)) === JSON.stringify(r.candles.map((k) => k.events)), 'alerts-engine\'s attached parse and this module\'s own read give the same candles');
}

/* ════ 9. persistence, restart, outcomes ═════════════════════════════════════════════════ */
{
  const dir = fs.mkdtempSync(path.join(tmp, 'persist-'));
  const P = mk({ dir });
  for (let m = MIN(9, 15); m <= MIN(10, 39); m++) P.ingestChain('NIFTY', poll(m, SPECS));
  const n1 = P.tick(T(10, 40, 30)), n2 = P.tick(T(10, 40, 50));
  const lines = fs.readFileSync(path.join(dir, `${D}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const snaps = lines.filter((l) => l.k === 'snap'), cands = lines.filter((l) => l.k === 'candle');
  ok(snaps.length === 85 && n1 === 17 + 5 && n2 === 0 && cands.filter((c) => c.tf === 5).length === 17 && cands.filter((c) => c.tf === 15).length === 5, `every chain poll is a snap line (85); each closed 5- and 15-min candle is written once (17 + 5), a second tick writes nothing`);
  const lc = cands.find((c) => c.tf === 5 && c.t === T(10, 35, 0));
  ok(lc.rows.some((r) => r[0] === 24900 && r[1] === 'CE' && r[2] === 'CW' && r[6] === 10) && lc.rows.every((r) => r[2]) && lc.ceWall !== undefined && 'netCE' in lc, 'a candle line carries the classified rows, net flow, PCR and walls');
  const P2 = mk({ dir }); P2.setDay(D);
  ok(P2.stats.snapsRestored === 85 && JSON.stringify(P2.compute('NIFTY', 5, T(10, 40, 30)).candles.map((k) => k.events)) === JSON.stringify(R.candles.map((k) => k.events)) && P2.tick(T(10, 41, 0)) === 0, 'a restart rebuilds the index from the snap lines and writes no candle twice');
  P.recordAlert({ id: 'a1', at: T(10, 40, 20), sym: 'NIFTY', rule: 'heavyWriting', cls: 'CW', strike: 24900, type: 'CE', strength: 10, spot: 25015 });
  for (let m = MIN(10, 40); m <= MIN(11, 41); m++) P.ingestChain('NIFTY', poll(m, SPECS, () => 24990), { persist: false });
  const out = P.resolveOutcomes(T(11, 42, 0));
  ok(out.length === 3 && out.every((o) => o.known && o.hit === true && o.movePct < 0) && out.map((o) => o.h).join() === '15,30,60', `outcome log: spot 15 / 30 / 60 min after a CALL-writing alert, scored against "down" (${out.map((o) => o.h + ':' + o.movePct).join(' ')})`);
  const sc = P.scorecard({ force: true });
  ok(sc.byType.CW.alerts === 1 && sc.byType.CW.measured === false && sc.byType.CW.h['60'].hitPct === null && P.measuredOf('CW').measured === false, 'scorecard: hit % hidden and the type "unmeasured" until n ≥ 30');
}

/* ════ 10. config: option-system.json, or the spec defaults ══════════════════════════════ */
{
  const c = WFM.loadConfig();
  const hasOC = fs.existsSync(path.join(__dirname, '..', 'option-config.js'));
  ok(hasOC ? c.source === 'config/option-system.json' : /spec-defaults/.test(c.source), `thresholds come from ${c.source}`);
  ok(['snapshot_min', 'oi_change_min_pct', 'premium_change_min_pct', 'marker_min_strength', 'alert_heavy_strength', 'alert_covering_strength', 'lines_top_n', 'stock_strikes_each_side', 'index_strikes_each_side', 'wall_near_atr'].every((k) => typeof c[k] === 'number'), 'every writing / universe / oi number the module reads is present');
  ok(SPEC.writing.oi_change_min_pct === 2 && SPEC.writing.marker_min_strength === 6 && LOCAL.baseline_windows === 20, 'the fallback is the spec: OI Δ 2%, premium Δ 1%, marker 6, heavy 8, covering 7, top 3; 20-window baseline');
  const Wt = mk({ config: { ...CFG, oi_change_min_pct: 10 } });
  for (let m = MIN(9, 15); m <= MIN(10, 39); m++) Wt.ingestChain('NIFTY', poll(m, SPECS));
  ok(Wt.compute('NIFTY', 5, T(10, 40, 30)).lastRows.every((r) => r.cls === null), 'a raised OI floor (10%) leaves the 5% moves unclassified — the threshold is read, not hard-coded');
}

/* ════ 11. alert-grade detections (heavy / covering near spot) ════════════════════════════ */
{
  const Wd = mk();
  for (let m = MIN(9, 15); m <= MIN(10, 39); m++) Wd.ingestChain('NIFTY', poll(m, SPECS));
  const d = Wd.detections(T(10, 40, 20));
  ok(d.detections.filter((x) => x.kind === 'heavy').map((x) => x.row.cls).sort().join() === 'CW,PW', 'heavy: the CW and PW rows at strength ≥ 8');
  const cov = d.detections.filter((x) => x.kind === 'covering');
  ok(cov.length === 0 && d.skips['covering not near spot'] === 2, 'covering at 25100 is 100 pts from a 25000 spot (> 0.5 ATR) → not "near spot", counted');
  ok(Wd.detections(T(10, 43, 0)).detections.length === 0, 'only the candle that has just closed alerts (2 minutes later: nothing)');
}

/* ════ 11b. no session → no events (Sat 2026-10-10, docs/207 §12) ═══════════════════════════ */
const DAYMS = 86400e3;
const shift = (ch, days) => ({ ...ch, at: ch.at + days * DAYMS });          // the same poll, on another IST day
{
  /* the fixture session moved to Saturday 2026-10-10 (D − 3 days): the real market-calendar says weekend */
  const dir = fs.mkdtempSync(path.join(tmp, 'sat-'));
  const S = mk({ dir });
  let taken = 0; for (let m = MIN(9, 15); m <= MIN(10, 39); m++) if (S.ingestChain('NIFTY', shift(poll(m, SPECS), -3))) taken++;
  const satT = T(10, 40, 30) - 3 * DAYMS;
  const Rs = S.compute('NIFTY', 5, satT);
  ok(WFM.isTradingDay('2026-10-10') === false && taken === 0 && S.stats.refusedNonTradingDay === 85, `a Saturday chain poll is refused (85 of 85), not stored as a snapshot (${taken} taken)`);
  ok(S.tick(satT) === 0 && !fs.existsSync(path.join(dir, '2026-10-10.jsonl')), 'tick writes nothing on a Saturday — no snap or candle lines, no day file');
  S.setDay('2026-10-10');
  const Bs = S.board({ tfs: [5, 15], upto: satT });
  ok(Rs.ok === false && Bs.count === 0 && Bs.tradingDay === false && /not a trading day/.test(Bs.why) && S.detections(satT).detections.length === 0, 'compute / board / detections on a Saturday: no candle, no event, and the board says why');

  /* a day file written before the guard existed (the real 2026-10-10 file) is not replayed on restart */
  const dir2 = fs.mkdtempSync(path.join(tmp, 'satfile-'));
  const lines = []; for (let m = MIN(9, 15); m <= MIN(10, 39); m++) { const p = shift(poll(m, SPECS), -3); lines.push(JSON.stringify({ k: 'snap', sym: 'NIFTY', at: p.at, spot: p.spot, expiry: null, rows: p.rows.map((r) => [r.strike, r.ce.oi, r.ce.ltp, r.pe.oi, r.pe.ltp]) })); }
  fs.writeFileSync(path.join(dir2, '2026-10-10.jsonl'), lines.join('\n') + '\n');
  const S2 = mk({ dir: dir2 }); S2.setDay('2026-10-10');
  ok(S2.stats.snapsRestored === 0 && S2.stats.snapsIgnoredNonTradingDay === 85 && S2.board({ upto: satT }).count === 0, 'an old Saturday day file: 85 snap lines ignored on restart, the board stays empty');

  /* a listed holiday (Gandhi Jayanti, Fri 2026-10-02 in config/market-holidays.json) and an injected calendar */
  const H = mk(); let hTaken = 0; for (let m = MIN(9, 15); m <= MIN(9, 40); m++) if (H.ingestChain('NIFTY', shift(poll(m, SPECS), -11))) hTaken++;
  ok(WFM.isTradingDay('2026-10-02') === false && hTaken === 0, 'a listed holiday (2026-10-02) is refused the same way');
  const I = mk({ isTradingDay: (d) => d !== D }); let iTaken = 0; for (let m = MIN(9, 15); m <= MIN(9, 40); m++) if (I.ingestChain('NIFTY', poll(m, SPECS))) iTaken++;
  ok(iTaken === 0 && I.tick(T(9, 41, 0)) === 0 && WFM.isTradingDay(D) === true && WFM.isTradingDay('2026-10-09') === true, 'deps.isTradingDay overrides the calendar; a normal Tuesday / Friday is a trading day');
}
{
  /* unchanged source data: the same chain re-labelled every minute (a frozen feed / a stale snapshot) */
  const U = mk(); const frozen = poll(MIN(10, 39), SPECS);
  for (let m = MIN(9, 15); m <= MIN(10, 39); m++) U.ingestChain('NIFTY', { ...frozen, at: T(Math.floor(m / 60), m % 60) });
  const Ru = U.compute('NIFTY', 5, T(10, 40, 30)), Bu = U.board({ tfs: [5, 15], upto: T(10, 40, 30) });
  ok(Ru.ok && Ru.candles.length === 17 && Ru.candles.every((k) => k.events.length === 0) && Ru.lastRows.every((r) => !r.cls) && Bu.count === 0 && U.detections(T(10, 40, 20)).detections.length === 0,
    `a frozen chain (identical OI, premium and spot for 85 minutes): 17 candles, 0 events, 0 classified rows, 0 board rows, 0 alerts (board ${Bu.count})`);
  /* yesterday's last snapshot replayed into today's first minutes, then the real feed: only the real moves classify */
  const Y = mk(); const stale = poll(MIN(10, 39), SPECS);
  for (let m = MIN(9, 15); m <= MIN(9, 29); m++) Y.ingestChain('NIFTY', { ...stale, at: T(9, m - MIN(9, 0)) });
  const Ry = Y.compute('NIFTY', 5, T(9, 30, 30));
  ok(Ry.ok && Ry.candles.length === 3 && Ry.candles.every((k) => k.events.length === 0), 'a stale snapshot re-labelled with today\'s date makes no event (3 candles, 0 events)');
}

/* ════ 12. the HTTP mount (fixture express app) ══════════════════════════════════════════ */
(async () => {
  const express = require('express'); const http = require('http');
  const app = express();
  const Wm = mk({ now: () => T(10, 40, 30) });
  for (let m = MIN(9, 15); m <= MIN(10, 39); m++) Wm.ingestChain('NIFTY', poll(m, SPECS));
  Wm.stats.stockAttachedAt = T(10, 40, 0);
  require('../writing-flow.mount.js').mount(app, { flow: Wm, noTimer: true, now: () => T(10, 40, 30) });
  const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const j = (u) => fetch(base + u).then(async (r) => ({ s: r.status, j: await r.json() }));
  const ch = await j('/api/writing-flow/chart?sym=NIFTY&tf=5');
  ok(ch.s === 200 && ch.j.ok && ch.j.label === 'estimated from OI + premium' && ch.j.candles.length === 17 && ch.j.events.length === 4 && Array.isArray(ch.j.profile) && ch.j.zones && ch.j.walls && ch.j.sr, 'GET /api/writing-flow/chart: candles, events, profile, zones, walls, S/R — labelled');
  ok(JSON.stringify(ch.j).indexOf('NaN') < 0 && ch.j.profile.find((x) => x.strike === 24800).ceOi === null, 'the JSON carries null, never NaN, for a missing OI');
  ok((await j('/api/writing-flow/chart?sym=NIFTY&tf=1')).s === 400 && (await j('/api/writing-flow/chart?tf=5')).s === 400, 'tf other than 3 / 5 / 15, or no symbol → 400 with the reason');
  const nf = await j('/api/writing-flow/chart?sym=NOSUCH&tf=5');
  ok(nf.s === 200 && nf.j.ok === false && /no recorded series/.test(nf.j.why), 'a symbol with no recording says so');
  const bd = await j('/api/writing-flow/board?tf=5&minStrength=8');
  ok(bd.s === 200 && bd.j.rows.length >= 4 && bd.j.rows.every((r) => r.strength >= 8 && r.tf === 5) && bd.j.rows[0].chart.includes('inst=NIFTY'), 'GET /api/writing-flow/board filters by tf and strength; index rows link with ?inst=');
  ok((await j('/api/writing-flow/status')).j.indexSymbols.includes('NIFTY') && (await j('/api/writing-flow/scorecard')).j.ok, 'status and scorecard answer');
  ok(bd.j.tradingDay === true && !('nonTradingDay' in bd.j), 'on a session day the board says tradingDay: true and shifts nothing');
  srv.close();

  /* on a Saturday with no ?day=: the board / chart show Friday's session (read-only), and say so */
  {
    const dirF = fs.mkdtempSync(path.join(tmp, 'fri-'));
    const satNoon = Date.parse('2026-10-10T12:00:00+05:30');
    const Wf = mk({ dir: dirF, now: () => satNoon });
    for (let m = MIN(9, 15); m <= MIN(10, 39); m++) Wf.ingestChain('NIFTY', shift(poll(m, SPECS), -4));   // Fri 2026-10-09
    Wf.tick(T(15, 31, 0) - 4 * DAYMS);
    const app2 = express();
    require('../writing-flow.mount.js').mount(app2, { flow: Wf, noTimer: true, now: () => satNoon });
    const srv2 = http.createServer(app2); await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
    const b2 = `http://127.0.0.1:${srv2.address().port}`;
    const g = (u) => fetch(b2 + u).then((r) => r.json());
    const sb = await g('/api/writing-flow/board?tf=5');
    const satStart = Date.parse('2026-10-10T00:00:00+05:30');
    ok(sb.day === '2026-10-09' && sb.nonTradingDay && sb.nonTradingDay.requested === '2026-10-10' && sb.nonTradingDay.shown === '2026-10-09' && sb.rows.length > 0 && sb.rows.every((r) => r.t < satStart),
      `Saturday board → the last session (2026-10-09), every row dated before Saturday, nonTradingDay says so (${sb.rows.length} rows)`);
    const sc2 = await g('/api/writing-flow/chart?sym=NIFTY&tf=5');
    ok(sc2.ok && sc2.nonTradingDay && sc2.nonTradingDay.shown === '2026-10-09' && sc2.candles.length > 0 && sc2.candles.every((k) => k.t < satStart), 'Saturday chart → Friday\'s candles, flagged');
    const sd = await g('/api/writing-flow/board?tf=5&day=2026-10-10');
    ok(sd.count === 0 && sd.tradingDay === false && !sd.nonTradingDay, 'asking for ?day=2026-10-10 explicitly: an empty board that says it is not a trading day');
    srv2.close();
  }

  /* ════ 13. the pages ═════════════════════════════════════════════════════════════════ */
  const PUB = path.join(__dirname, '..', 'public');
  const ca = fs.readFileSync(path.join(PUB, 'chart-any.html'), 'utf8');
  ok(/overlays/.test(ca) && /'writing'/.test(ca) && /\/js\/writing-overlay\.js/.test(ca) && /priceToCoordinate/.test(ca) && /createPriceLine/.test(ca) && /\/api\/writing-flow\/chart/.test(ca), 'chart-any.html: ?overlays=writing, the overlay script, price lines and priceToCoordinate');
  ok(['wfOn', 'wfProf', 'wfZones', 'wfWalls', 'wfMarks', 'wfFlow', 'wfSRon'].every((id) => ca.includes(`id="${id}"`)) && /data-v="total"[^>]*>Total</.test(ca) && />Change today</.test(ca) && />Change 15m</.test(ca) && /WRITING FLOW/.test(ca), 'a toggle for each overlay; Total | Change today | Change 15m; the WRITING FLOW pane');
  ok(/p\.get\('tf'\)/.test(ca) && /p\.get\('at'\)/.test(ca) && /__agChartFocus/.test(ca) && /setMarkers/.test(ca), 'the ?tf= / ?at= deep link of the alerts still works (marker + scroll kept)');
  const wb = fs.readFileSync(path.join(PUB, 'writing-board.html'), 'utf8'), rail = fs.readFileSync(path.join(PUB, 'js', 'rail.js'), 'utf8');
  ok(/h: '\/writing-board\.html'/.test(rail) && (wb.match(/<[a-z][^>]*\sdata-fit(?=[\s>=])/gi) || []).length === 1 && /js\/fit\.js/.test(wb) && /js\/rail\.js/.test(wb) && wb.indexOf('/js/links.js') < wb.search(/<script>\r?\n/) /* CRLF-safe: core.autocrlf=true on this PC (2026-11-29) */,'writing-board.html: in the rail, one data-fit region, fit.js, rail.js, links.js before the first inline script');
  ok(/@media \(min-width:1900px\)/.test(wb) && /\/api\/writing-flow\/board/.test(wb) && /estimated from OI \+ premium/.test(wb), 'it lifts its width cap on a wide display, reads the board API, carries the label');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
