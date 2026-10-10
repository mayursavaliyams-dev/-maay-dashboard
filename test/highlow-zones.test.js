'use strict';
/**
 * HIGH-LOW ZONES (highlow-zones.js, docs/222): config validation, levels, zone merge + strength, the confirmation
 * sequence on closed 5-min candles, the zone-broken rule, the side decision, and a no-look-ahead POISON test.
 *
 * @test:unit @test:regression @test:failure
 *
 * Offline: synthetic candles only. The backtest (bt-highlow.js) is not run here.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const near = (a, b, m, tol = 1e-6) => { n++; assert.ok(Math.abs(a - b) <= tol, `${m} (got ${a}, want ${b})`); console.log(`  ✓ ${m}`); };
const HL = require('../highlow-zones.js');

const IST = 5.5 * 3600e3;
const DAY = '2026-06-15';                                  // a Monday
const PREV = '2026-06-12';
const at = (day, hm) => Date.parse(day + 'T00:00:00Z') - IST + (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5))) * 60e3;
const mins = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
const CFG = HL.loadConfig();
const OCFG = HL.optionSystem();

console.log('\nconfig');
{
  ok(HL.validate(CFG).ok, 'config/highlow.json is valid');
  eq([CFG.zone_merge_atr, CFG.wick_min_pct, CFG.vol_x, CFG.min_zone_strength], [0.25, 50, 1.2, 3], 'owner defaults: merge 0.25 ATR, wick 50 %, volume 1.2×, min strength 3');
  const bad = { ...CFG, zone_merge_atrr: 0.3 };
  const v = HL.validate(bad);
  ok(!v.ok && v.errors.some((e) => e.includes('unknown key "zone_merge_atrr"')), 'an unknown key (typo) is an error that names it');
  const miss = { ...CFG }; delete miss.vol_x;
  ok(HL.validate(miss).errors.some((e) => e.includes('missing key "vol_x"')), 'a missing key is an error (no hidden default)');
  ok(HL.validate({ ...CFG, wick_min_pct: 150 }).errors.length === 1, 'out-of-range value refused');
  ok(HL.validate({ ...CFG, score_weights: { ...CFG.score_weights, luck: 1 } }).errors.some((e) => e.includes('score_weights.luck')), 'unknown weight key refused');
  const f = path.join(os.tmpdir(), `hl-bad-${process.pid}.json`); fs.writeFileSync(f, JSON.stringify(bad));
  let threw = null; try { HL.loadConfig(f); } catch (e) { threw = e.message; } fs.unlinkSync(f);
  ok(threw && threw.includes('zone_merge_atrr'), 'loadConfig refuses a file with an unknown key');
}

console.log('\nlevels');
{
  const c = HL.cpr({ high: 110, low: 100, close: 104 });
  near(c.bc, 104.3333333, 'CPR: BC/TC ordered (BC = min)', 1e-6); near(c.tc, 105, 'CPR: TC = max of (H+L)/2 and 2P − BC');
  const daily = [{ day: '2026-06-05', high: 120, low: 90 }, { day: '2026-06-08', high: 111, low: 101 }, { day: '2026-06-10', high: 113, low: 102 }, { day: PREV, high: 110, low: 100, close: 104 }];
  eq(HL.prevDay(daily, DAY).day, PREV, 'previous session = last daily bar before the day');
  const w = HL.prevWeek(daily, DAY);
  eq([w.high, w.low, w.sessions], [113, 100, 3], 'previous week = Mon-Sun before the day\'s week (06-08..06-14), the 06-05 bar is not in it');
  const rows = [0, 1, 2, 3].map((i) => ({ ts: at(DAY, '09:15') + i * 60e3, m: 555 + i, high: 101 + i, low: 99 - i, close: 100, volume: 10 }));
  eq(HL.orbRange(rows, at(DAY, '09:17'), CFG), null, 'ORB unknown before 09:18');
  eq(HL.orbRange(rows, at(DAY, '09:18'), CFG), { high: 103, low: 97 }, 'ORB = 09:15-09:17 minutes, known at 09:18 (the 09:18 minute excluded)');
  eq(HL.orbRange(rows.filter((r) => r.m !== 556), at(DAY, '09:20'), CFG), null, 'ORB with a missing minute → null (never a partial range)');
  eq(HL.vwapAt(rows.map((r) => ({ ...r, volume: null })), at(DAY, '09:20'), 2), null, 'no volume (index) → no VWAP band level');
}

console.log('\nzone merge and strength');
{
  const L = (arr) => arr.map(([type, price]) => ({ type, price }));
  const z = HL.mergeZones(L([['PDL', 100], ['PWL', 100.2], ['PE_WALL', 100.4], ['CPR_BC', 101.2]]), 2, CFG);   // dist 0.25 × 2 = 0.5
  eq(z.length, 2, 'levels within 0.25 × ATR merge; 101.2 is its own zone');
  eq([z[0].lo, z[0].hi, z[0].strength, z[0].types], [100, 100.4, 3, ['PDL', 'PE_WALL', 'PWL']], 'zone 100-100.4 has strength 3 (three levels)');
  const z2 = HL.mergeZones(L([['A', 100], ['B', 100.4], ['C', 100.8]]), 2, CFG);
  eq(z2.map((x) => x.count), [2, 1], 'anchor rule: a level joins only while ≤ dist above the zone\'s FIRST level (no chaining)');
  const many = HL.mergeZones(L(Array.from({ length: 12 }, (_, i) => [`T${i}`, 50])), 1, CFG);
  eq([many[0].count, many[0].strength], [12, 10], 'strength capped at 10 (count kept)');
  eq(HL.mergeZones(L([['A', 1]]), null, CFG), [], 'no ATR → no zones (never a guessed distance)');
}

/* ── a synthetic session: LOW zone at 100 = PDL + PWL + PE wall (strength 3) ── */
function session(opts = {}) {
  const daily = [{ day: '2026-06-09', high: 112, low: 101, close: 108 }, { day: PREV, high: 110, low: 100, close: 104 }];
  const bars5 = [];
  for (let j = 0; j < 20; j++) { const t = at(PREV, '13:40') + j * 300e3; bars5.push({ t, m: 820 + 5 * j, day: PREV, o: 104, h: 104.5, l: 103.5, c: 104, v: opts.noVol ? null : 1000 }); }
  const path = opts.path || [[106, 106.5, 105, 105.5], [105.5, 105.8, 104, 104.2], [104.2, 104.5, 103, 103.2], [103.2, 103.4, 102.4, 102.6], [102.6, 102.8, 101.8, 102],
    [102, 102.2, 101.5, 101.8], [101.8, 102, 101.4, 101.7], [101.7, 101.9, 101.5, 101.6], [101.6, 101.8, 101.5, 101.6],
    /* A 10:00 */ [101.5, 101.8, 99.8, 101.2], /* B 10:05 */ [101.2, 102.6, 101.1, 102.5], [102.5, 103, 102.3, 102.8], [102.8, 103.2, 102.6, 103], [103, 103.4, 102.9, 103.2]];
  path.forEach((x, j) => { const t = at(DAY, '09:15') + j * 300e3; bars5.push({ t, m: 555 + 5 * j, day: DAY, o: x[0], h: x[1], l: x[2], c: x[3], v: opts.noVol ? null : (j === 9 ? 3000 : 1000) }); });
  const legs = new Map();
  const mk = (fn) => Array.from({ length: 30 }, (_, j) => { const t = at(DAY, '09:15') + j * 300e3; return { t, ...fn(j, t) }; });
  const endA = at(DAY, '10:05'), endB = at(DAY, '10:10');
  legs.set('PE|100', mk((j, t) => { const end = t + 300e3; if (end <= endB - 15 * 60e3) return { c: 2, oi: 10000, v: 50 };
    if (end < endB) return { c: 1.9, oi: 10000, v: 50 }; return opts.pe100 ? opts.pe100(end) : { c: 1.5, oi: 11000, v: 50 }; }));
  legs.set('PE|95', mk(() => ({ c: 0.5, oi: 3000, v: 10 })));
  legs.set('CE|110', mk(() => ({ c: 0.8, oi: 5000, v: 10 })));
  return { sym: 'TEST', day: DAY, isIndex: false, bars5, rows1m: [], daily, atrDaily: 4, legs, strikes: [95, 100, 105, 110], eod: null, lot: 100,
    market: opts.market || (() => ({ v: true, hard: null })), endA, endB };
}

console.log('\nconfirmation sequence (closed 5-min candles)');
{
  const s = session();
  const Z = HL.zonesAt({ ...s, spot: 101.6 }, at(DAY, '10:00'), CFG, OCFG);
  const z100 = Z.zones.find((z) => z.lo <= 100 && z.hi >= 100);
  eq([z100.strength, z100.types], [3, ['PDL', 'PE_WALL', 'PWL']], 'zone map at A\'s start: 100 = PDL + PWL + PE wall → strength 3');
  ok(Z.missing.includes('ORBH') && Z.missing.includes('VWAP_UP'), 'levels without data are listed as missing (null ≠ 0)');
  const r = HL.scanDay(s, CFG, OCFG);
  const sig = r.events.filter((e) => e.kind === 'signal');
  eq(sig.length, 1, 'one signal');
  eq([sig[0].side, sig[0].role, sig[0].t, sig[0].tA], ['CALL', 'LOW', s.endB, s.endA], 'CALL at a LOW zone, decided at B\'s close (10:10), A = 10:00-10:05');
  eq(sig[0].checks.rejection.wickPct, 70, 'A\'s lower wick = (101.2 − 99.8) / 2.0 = 70 % ≥ 50 %');
  eq([sig[0].checks.volume.ok, sig[0].checks.volume.x], [true, 3], 'A\'s volume 3000 vs avg20 1000 = 3× ≥ 1.2×');
  eq([sig[0].checks.writers.ok, sig[0].checks.writers.cls, sig[0].checks.writers.k], [true, 'PW', 100], 'put writing at the zone strike 100 (OI +10 %, premium −25 % over 15 min)');
  eq(sig[0].nulls, [], 'no check was missing');

  const noRej = session({ path: session().bars5.filter((b) => b.day === DAY).map((b, j) => (j === 9 ? [101.5, 101.8, 99.9, 100.1] : [b.o, b.h, b.l, b.c])) });
  eq(HL.scanDay(noRej, CFG, OCFG).events.filter((e) => e.kind === 'signal').length, 0, 'wick < 50 % (body closes near the low) → no rejection → no signal');
  const noAway = session({ path: session().bars5.filter((b) => b.day === DAY).map((b, j) => (j === 10 ? [101.2, 101.4, 100.6, 101.0] : [b.o, b.h, b.l, b.c])) });
  const ev2 = HL.scanDay(noAway, CFG, OCFG).events;
  ok(!ev2.some((e) => e.kind === 'signal' && e.tA === noAway.endA) && ev2.some((e) => e.kind === 'failed' && /close back away/.test(e.why)), 'B does not close back away → sequence fails');
  const flatOi = session({ pe100: () => ({ c: 1.5, oi: 10000, v: 50 }) });
  const ev3 = HL.scanDay(flatOi, CFG, OCFG).events;
  ok(!ev3.some((e) => e.kind === 'signal' && e.tA === flatOi.endA) && ev3.some((e) => e.kind === 'failed' && /writers not adding/.test(e.why)), 'writers NOT adding at the zone strike → no signal');
  const against = session({ market: () => ({ v: true, hard: 'DOWN' }) });
  ok(!HL.scanDay(against, CFG, OCFG).events.some((e) => e.kind === 'signal'), 'NIFTY trending hard DOWN → no CALL');
  const idx = session({ noVol: true });
  const si = HL.scanDay(idx, CFG, OCFG).events.filter((e) => e.kind === 'signal');
  ok(si.length === 1 && si[0].nulls.includes('volume') && si[0].checks.volume.ok === null, 'index (no volume): volume = null, stated in nulls, does not block (missing_data_blocks false)');
  ok(!HL.scanDay(idx, { ...CFG, missing_data_blocks: true }, OCFG).events.some((e) => e.kind === 'signal'), 'missing_data_blocks true → a null check blocks');
  const weak = session(); weak.legs.delete('PE|95'); weak.legs.set('PE|90', weak.legs.get('PE|100').map((b) => ({ ...b, oi: 99999 })));
  weak.strikes = [90, 100, 105, 110];
  ok(!HL.scanDay(weak, CFG, OCFG).events.some((e) => e.kind === 'signal' && e.tA === weak.endA), 'PE wall moves away from 100 → zone strength 2 < 3 → no signal');
}

console.log('\nzone broken');
{
  const p = session().bars5.filter((b) => b.day === DAY).map((b, j) => (j === 9 ? [101.5, 101.6, 98.8, 99.0] : j === 10 ? [99, 99.5, 98.9, 99.4] : j === 11 ? [99.4, 101.5, 99.3, 101.4] : j === 12 ? [101.4, 101.6, 99.7, 101.3] : j === 13 ? [101.3, 102.8, 101.2, 102.6] : [b.o, b.h, b.l, b.c]));
  const s = session({ path: p, pe100: (end) => ({ c: 3.5, oi: 9000, v: 50 }) });
  /* covering at A's close (10:05): PE 100 OI down, premium up */
  s.legs.set('PE|100', s.legs.get('PE|100').map((b) => (b.t + 300e3 === s.endA ? { ...b, c: 3.2, oi: 9200 } : b)));
  const ev = HL.scanDay(s, CFG, OCFG).events;
  const br = ev.find((e) => e.kind === 'broken');
  ok(br && br.t === s.endA && br.role === 'LOW', 'A closes below the zone low → Zone broken at A\'s close');
  eq([br.covering, br.label], [true, 'Zone broken — writers covering'], 'put writers covering at 100 → "Zone broken — writers covering"');
  ok(!ev.some((e) => e.kind === 'signal' && e.zone.lo <= 100 && e.zone.hi >= 100), 'a later rejection at the broken range is never traded that day');
  const s2 = session({ path: p });
  const br2 = HL.scanDay(s2, CFG, OCFG).events.find((e) => e.kind === 'broken');
  eq(br2.label, 'Zone broken — closed through', 'closed through without covering → labelled as such, still no trade');
}

console.log('\nside decision (gates, score)');
{
  const s = session();
  const sig = HL.scanDay(s, CFG, OCFG).events.find((e) => e.kind === 'signal');
  const zones = HL.zonesAt({ ...s, spot: sig.spot }, sig.t, CFG, OCFG).zones;
  const o = { spot: sig.spot, premium: 1, delta: 0.5, bid: 0.99, ask: 1.01, volUnits: 500 * 100 * 2, lot: 100, ivNow: 20, ivc: { avg7: 20, pct: 50, pctDays: 80 },
    eventDays: Infinity, eventToday: false, isIndex: false, banned: false, sessionsLeft: 10, atr15: 1.5, atrDaily: 4, zones };
  const d = HL.decide(sig, o, CFG, OCFG);
  eq(d.side, 'CALL', `every gate passes → CALL (${d.reasons.join(' | ')})`);
  eq([d.score.raw, d.score.shown, d.score.signed], [9, 9, 9], 'score: strength 1 (3 < 5) + rejection 1 + close 2 + volume 1 + writers 2 + market 1 + room 1 = 9 → +9');
  ok(d.nextZone && d.nextZone.lo > sig.spot, 'room is measured to the next zone above spot');
  const tight = HL.decide(sig, { ...o, premium: 6 }, CFG, OCFG);
  ok(tight.side === 'WAIT' && tight.reasons.some((r) => r.startsWith('Room to next zone')), 'room to next zone < 1.5 × the move needed for +60 % → WAIT');
  const noIv = HL.decide(sig, { ...o, ivNow: null }, CFG, OCFG);
  ok(noIv.side === 'WAIT' && noIv.reasons.some((r) => /IV TOO HIGH: data missing/.test(r)), 'IV missing → the IV gate fails closed → WAIT');
  const exp = HL.decide(sig, { ...o, sessionsLeft: 1 }, CFG, OCFG);
  ok(exp.side === 'WAIT' && exp.reasons.some((r) => /Expiry/.test(r)), 'expiry ≤ 2 sessions → WAIT');
  const late = HL.decide({ ...sig, m: mins('14:50') }, o, CFG, OCFG);
  ok(late.side === 'WAIT' && late.reasons.some((r) => /Entry window/.test(r)), 'outside 09:30-14:45 → WAIT');
  const put = HL.scoreOf({ ...sig, side: 'PUT' }, true, CFG);
  eq(put.signed, -9, 'a PUT score is shown with −');
}

console.log('\nno look-ahead (poison test)');
{
  const s = session();
  const base = HL.scanDay(s, CFG, OCFG).events;
  const sigT = base.find((e) => e.kind === 'signal').t;
  const poison = (v) => (typeof v === 'number' ? v * 7.3 + 1000 : v);
  const P = session();
  P.bars5 = P.bars5.map((b) => (b.t >= sigT ? { ...b, o: poison(b.o), h: poison(b.h) + 50, l: 1, c: 1, v: 1e9 } : b));
  P.legs = new Map([...P.legs].map(([k, bars]) => [k, bars.map((b) => (b.t + 300e3 > sigT ? { ...b, c: 999, oi: 1 } : b))]));
  P.market = (ms) => (ms > sigT ? { v: true, hard: 'DOWN' } : { v: true, hard: null });
  const got = HL.scanDay(P, CFG, OCFG).events;
  const upTo = (ev) => JSON.stringify(ev.filter((e) => e.t <= sigT));
  eq(upTo(got), upTo(base), 'every event up to the signal is identical after poisoning all data after it');
  const Q = session(); const sigB = base.find((e) => e.kind === 'signal');
  Q.bars5 = Q.bars5.map((b) => (b.t + 300e3 >= sigB.t ? { ...b, c: 1, l: 1 } : b));
  ok(!HL.scanDay(Q, CFG, OCFG).events.some((e) => e.kind === 'signal' && e.t === sigB.t), 'control: poisoning the signal candle itself DOES change it (the test has teeth)');
  const Pz = HL.zonesAt({ ...P, spot: 101.6 }, at(DAY, '10:00'), CFG, OCFG), Bz = HL.zonesAt({ ...s, spot: 101.6 }, at(DAY, '10:00'), CFG, OCFG);
  eq(JSON.stringify(Pz.zones), JSON.stringify(Bz.zones), 'the zone map at 10:00 does not read a single later candle');
  /* the 1-min side: a VWAP / ORB computed at T ignores rows that end after T */
  const rows = Array.from({ length: 30 }, (_, i) => ({ ts: at(DAY, '09:15') + i * 60e3, m: 555 + i, high: 101, low: 99, close: 100, volume: 10 }));
  const rowsP = rows.map((r) => (r.ts + 60e3 > at(DAY, '09:30') ? { ...r, high: 500, low: 1, close: 300, volume: 1e9 } : r));
  eq(HL.vwapAt(rowsP, at(DAY, '09:30'), 2), HL.vwapAt(rows, at(DAY, '09:30'), 2), 'VWAP band at 09:30 ignores the 09:30 minute and later');
}

console.log(`\nhighlow-zones: ${n} assertions passed`);
