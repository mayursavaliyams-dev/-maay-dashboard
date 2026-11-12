'use strict';
/**
 * T39 — tools/capture-census.js: 2X / 5X capture census (every move, alerted early / late / missed, vs random).
 *
 * @test:unit @test:regression @test:failure
 *
 * Offline fixtures only (temp dirs); 0 broker calls; nothing under data/ is read or written.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const C = require('../tools/capture-census.js');

const IST = 5.5 * 3600e3;
const DAY = '2026-10-09';
const at = (h, m) => Date.parse(DAY + 'T00:00:00Z') - IST + (h * 60 + m) * 60e3;
const bar = (t, o, h, l, c, vol = null, valid = true) => ({ t, o, h, l, c, vol, valid });

console.log('\nbestMove: low-to-LATER-high, best multiple, start floor');
{
  const bars = [bar(at(9, 21), 10, 10, 10, 10), bar(at(9, 22), 8, 8, 4, 5), bar(at(9, 23), 5, 9, 5, 9), bar(at(9, 24), 9, 21, 9, 20), bar(at(9, 25), 20, 20, 3, 3)];
  const mv = C.bestMove(bars);
  eq([mv.start.t, mv.start.price, mv.peak.t, mv.peak.price], [at(9, 22), 4, at(9, 24), 21], 'start = the 09:22 low 4, peak = the later 09:24 high 21');
  eq(Math.round(mv.multiple * 100) / 100, 5.25, 'multiple 21 / 4 = 5.25 (the 09:25 low of 3 comes after every high: not a start)');
  eq([mv.t15, mv.t2, mv.t5], [at(9, 23), at(9, 23), at(9, 24)], 't1.5 / t2 / t5 = first bar after the start whose high reached 6 / 8 / 20 (09:23 high 9, 09:24 high 21)');
  const same = [bar(at(9, 21), 5, 5, 5, 5), bar(at(9, 22), 5, 5, 5, 5)];
  eq(C.bestMove(same), null, 'no rise → null (never a 1X "move")');
  const cheap = [bar(at(9, 21), 0.5, 0.5, 0.5, 0.5), bar(at(9, 22), 3, 3, 3, 3)];
  eq(C.bestMove(cheap), null, 'a start below MIN_LOW (₹1) is not a start: 0.50 → 3 is not counted');
  const inval = [bar(at(9, 21), 2, 2, 2, 2, null, false), bar(at(9, 22), 4, 4, 4, 4), bar(at(9, 23), 9, 9, 9, 9, null, false)];
  eq(C.bestMove(inval), null, 'invalid (untraded) bars are neither a start nor a peak');
}

console.log('\nindexBars: closed candles, window 09:21-15:29, untraded flat print skipped');
{
  const c = [[at(9, 20), 10, 10, 9, 9], [at(9, 21), 9, 9, 9, 9], [at(9, 22), 9, 11, 9, 11], [at(15, 29), 11, 12, 11, 12], [at(15, 30), 12, 12, 12, 12]];
  const b = C.indexBars(DAY, c, at(23, 0));
  eq(b.map((x) => x.t), [at(9, 21), at(9, 22), at(15, 29)], '09:20 (before window) and 15:30 (not a closed session candle) are out');
  eq(b.map((x) => x.valid), [false, true, true], 'O=H=L=C equal to the previous close = untraded print → invalid');
  const b2 = C.indexBars(DAY, c, at(9, 22) + 30e3);
  eq(b2.map((x) => x.t), [at(9, 21)], 'a candle still open at savedAt is not closed → dropped');
}

console.log('\nstockBars: N lots traded in the minute at both ends');
{
  const snaps = [{ t: at(9, 20), m: 560, p: 2, v: 1000 }, { t: at(9, 21), m: 561, p: 2, v: 1000 }, { t: at(9, 22), m: 562, p: 2, v: 1600 }, { t: at(9, 23), m: 563, p: 5, v: 1700 }];
  const b = C.stockBars(snaps, 500);
  eq(b.map((x) => [x.vol, x.valid]), [[0, false], [600, true], [100, false]], 'minute volume = day volume delta; < 1 lot (500) → invalid');
  eq(C.bestMove(b), null, '2 → 5 with only 100 units at the peak minute is NOT a move');
  eq(C.bestMove(C.stockBars(snaps, 100)).multiple, 2.5, 'same path with lot 100 → 2.5X');
}

console.log('\nalerts: side / strike / kind normalisation and matching');
{
  const A = (o) => C.normAlert({ id: 'x', at: at(9, 30), priority: 'P2', ...o });
  eq(A({ rule: 'volBurst', contract: { sym: 'ITC', type: 'CE', strike: 265, expiry: '2026-10-27' } }).side, 'CE', 'contract type → side');
  eq(A({ rule: 'emaCross', subject: 'LICI', title: 'EMA 9/21 cross PUT' }).side, 'PE', 'emaCross title PUT → PE, symbol from subject');
  eq(A({ rule: 'squeezeBreakout', subject: 'NIFTY', title: 'Squeeze breakout UP', fields: { side: 'CALL' } }).side, 'CE', 'fields.side CALL → CE');
  const hw = A({ rule: 'heavyWriting', subject: 'AUBANK 1000 CE', fields: { writing: { type: 'CE', strike: 1000 } } });
  eq([hw.sym, hw.side, hw.strike], ['AUBANK', 'CE', 1000], 'heavyWriting: the named strike + type (literal)');
  eq(A({ rule: 'silentBuildup', subject: 'NIFTY', fields: { side: 'n/a (direction unknown)' } }).side, null, 'side-less rule stays side-less (cannot catch a side)');
  eq(['milestone', 'posPremium', 'rateLimit', 'cand2x'].map(C.ruleKind), ['fact', 'position', 'ops', 'predictive'], 'milestone is a FACT, exits are position, never counted as a catch');
  const mv = { sym: 'ITC', side: 'CE', strike: 265, step: 2.5, expiry: '2026-10-27' };
  ok(C.matches({ sym: 'ITC', side: 'CE', strike: 260 }, mv), '±2 strikes (260 vs 265, step 2.5) matches');
  ok(!C.matches({ sym: 'ITC', side: 'CE', strike: 257.5 }, mv), '3 strikes away does not match');
  ok(!C.matches({ sym: 'ITC', side: 'PE', strike: 265 }, mv), 'other side does not match');
  ok(C.matches({ sym: 'ITC', side: 'CE', strike: null }, mv), 'a side-only alert (no strike) matches any strike');
  ok(!C.matches({ sym: 'ITC', side: 'CE', strike: 265, expiry: '2026-11-24' }, mv), 'a different expiry does not match');
}

console.log('\ncaptureOf: EARLY / LATE / MISSED, lead minutes, fact rule excluded');
{
  const mv = { sym: 'ITC', side: 'CE', strike: 265, step: 2.5, expiry: null, start: { t: at(10, 0), price: 2 }, t15: at(10, 20), t2: at(10, 40) };
  const al = (rule, t, extra = {}) => ({ id: rule + t, at: t, rule, priority: 'P2', kind: C.ruleKind(rule), sym: 'ITC', side: 'CE', strike: 265, expiry: null, ...extra });
  const e = C.captureOf(mv, [al('emaCross', at(9, 50)), al('volBurst', at(9, 58))]);
  eq([e.status, e.early.rule, e.early.leadMin, e.earlyNearest.leadMin, e.nEarly], ['EARLY', 'emaCross', 10, 2, 2], 'earliest early alert 10 min before; nearest 2 min');
  const l = C.captureOf(mv, [al('volBurst', at(10, 25))]);
  eq([l.status, l.late.minAfterStart, l.late.leadTo2xMin, l.beforeHalf], ['LATE', 25, 15, false], 'after start, before 2X → LATE; 15 min before 2X; after t1.5 → not before half');
  const inMinute = C.captureOf(mv, [al('volBurst', at(10, 0) + 20e3)]);
  eq(inMinute.status, 'LATE', 'an alert inside the start minute is NOT early (conservative)');
  const f = C.captureOf(mv, [al('milestone', at(9, 0)), al('posPremium', at(9, 0)), al('volBurst', at(10, 41))]);
  eq([f.status, !!f.factMilestone], ['MISSED', true], 'milestone / position alerts never catch; an alert after 2X is MISSED; milestone kept as fact');
}

console.log('\nfirstSign + burst: earliest stored signal in the 60 min before the start');
{
  const mv = { key: 'K', sym: 'ITC', side: 'CE', strike: 265, step: 2.5, start: { t: at(11, 0), price: 2 } };
  const s = [
    { t: at(9, 30), sym: 'ITC', side: 'CE', strike: null, signal: 'too old' },
    { t: at(10, 10), sym: 'ITC', side: 'PE', strike: null, signal: 'wrong side' },
    { t: at(10, 20), sym: 'ITC', side: 'CE', strike: 250, signal: 'far strike' },
    { t: at(10, 30), sym: 'ITC', side: null, strike: null, signal: 'events' },
    { t: at(10, 40), sym: 'ITC', side: 'CE', strike: 262.5, signal: 'writing-flow:CB' },
    { t: at(11, 0), sym: 'ITC', side: 'CE', strike: null, signal: 'at start (not before)' },
  ];
  eq(C.firstSign(mv, s), { t: at(10, 30), hm: '10:30', signal: 'events', minBefore: 30 }, 'earliest in window, side-less allowed, wrong side / far strike / too old / at-start skipped');
  eq(C.firstSign(mv, []), null, 'nothing stored → null ("none stored")');
  const bars = []; for (let i = 0; i < 25; i++) bars.push(bar(at(10, i), 2, 2, 2, 2, i === 22 ? 5000 : 100));
  const b = C.burstSignals('K', 'ITC', 'CE', bars, 100);
  eq(b.map((x) => x.t), [at(10, 22)], 'own-minute volume burst: 50× the previous 20-minute mean and ≥ 5 lots');
}

console.log('\nrandomRecall: seeded, bounded, 0 when nothing could match');
{
  const mv = [{ sym: 'ITC', side: 'CE', strike: 265, step: 2.5, expiry: null, start: { t: at(12, 22) + 30e3 } }];
  const al = [{ kind: 'predictive', sym: 'ITC', side: 'CE', strike: null, at: 0, rule: 'emaCross' }];
  const r1 = C.randomRecall(DAY, mv, al, 4000, 7), r2 = C.randomRecall(DAY, mv, al, 4000, 7);
  eq(r1, r2, 'same seed → same answer (reproducible)');
  ok(Math.abs(r1.mean - 0.5) < 0.03, `one alert, start at mid-session → expected early recall ≈ 0.5 (got ${r1.mean})`);
  eq(C.randomRecall(DAY, mv, [{ ...al[0], side: 'PE' }], 200, 7).mean, 0, 'an alert that can never match → random recall 0');
  eq(C.randomRecall(DAY, [], al).mean, null, 'no moves → null, never 0');
}

console.log('\nSIGN_CLASSES agree with writing-flow.js TYPES bias (the live module)');
{
  const WF = require('../writing-flow.js');
  const want = { CE: Object.keys(WF.TYPES).filter((k) => WF.TYPES[k].expect === 1).sort(), PE: Object.keys(WF.TYPES).filter((k) => WF.TYPES[k].expect === -1).sort() };
  eq({ CE: [...C.SIGN_CLASSES.CE].sort(), PE: [...C.SIGN_CLASSES.PE].sort() }, want, 'CE move ← bullish classes, PE move ← bearish classes');
}

console.log('\ncensus(): end-to-end on a fixture day (index + stock + alerts + signals)');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-census-'));
  const dirs = { optCandles: path.join(tmp, 'oc'), optArchive: path.join(tmp, 'oca'), blastMin: path.join(tmp, 'bm'), alerts: path.join(tmp, 'al'), writing: path.join(tmp, 'wf'), cards: path.join(tmp, 'cd'), out: path.join(tmp, 'out') };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true });
  const series = {};
  const mk = (fn) => { const a = []; for (let m = 9 * 60 + 15; m < 15 * 60 + 30; m++) { const p = fn(m); a.push([at(0, m), p, p, p, p]); } return a; };
  series['NIFTY|22600|CE'] = mk((m) => (m < 10 * 60 ? 40 : m < 11 * 60 ? 40 + (m - 600) * 0.01 + (m % 2 ? 0.05 : 0) : 130 + (m % 2 ? 0.05 : 0)));
  series['NIFTY|22650|CE'] = mk((m) => 30 + (m % 2 ? 0.05 : 0));
  series['NIFTY|22700|CE'] = mk((m) => 0.5 + (m % 2 ? 0.05 : 0));
  fs.writeFileSync(path.join(dirs.optCandles, `${DAY}.json`), JSON.stringify({ date: DAY, savedAt: at(23, 0), series }));
  const keys = ['S:ITC', 'ITC|CE|265|2026-10-27', 'ITC|PE|265|2026-10-27', 'ITC|CE|262.5|2026-10-27'];
  let gz = Buffer.alloc(0), v = [0, 0, 0, 0];
  gz = Buffer.concat([gz, zlib.gzipSync(JSON.stringify({ keys, o: [null, null, null, null], at: at(9, 15) }) + '\n')]);
  for (let m = 9 * 60 + 15; m <= 15 * 60 + 30; m++) {
    v = v.map((x, i) => x + (i === 0 ? 0 : 3200));
    const ce = m < 12 * 60 ? (m === 11 * 60 + 40 ? 2 : 2.5 + (m % 2) * 0.05) : 6; // low 2.00 at 11:40, 6 from 12:00
    gz = Buffer.concat([gz, zlib.gzipSync(JSON.stringify({ m, t: at(0, m) + 6e3, p: [400, ce, 5, 3], v, oi: [0, 0, 0, 0] }) + '\n')]);
  }
  fs.writeFileSync(path.join(dirs.blastMin, `${DAY}.jsonl.gz`), gz);
  const alerts = [
    { id: 'a1', day: DAY, at: at(9, 45), rule: 'squeezeBreakout', priority: 'P2', subject: 'NIFTY', title: 'Squeeze breakout UP', fields: { side: 'CALL' } },
    { id: 'a2', day: DAY, at: at(12, 5), rule: 'volBurst', priority: 'P2', contract: { sym: 'ITC', type: 'CE', strike: 265, expiry: '2026-10-27' }, fields: { side: 'CALL' } },
    { id: 'a3', day: DAY, at: at(9, 0), rule: 'milestone', priority: 'P1', contract: { sym: 'ITC', type: 'CE', strike: 265, expiry: '2026-10-27' } },
  ];
  fs.writeFileSync(path.join(dirs.alerts, `alerts-${DAY}.jsonl`), alerts.map((a) => JSON.stringify(a)).join('\n') + '\n');
  fs.writeFileSync(path.join(dirs.writing, `${DAY}.jsonl`), JSON.stringify({ k: 'candle', sym: 'ITC', tf: 5, t: at(11, 20), close: at(11, 25), lot: 1600, rows: [[262.5, 'CE', 'CB', 10, 3, 2, null]] }) + '\n');
  const out = C.census(DAY, dirs, { iter: 200 });
  const keysOut = out.moves.map((m) => m.key).sort();
  eq(keysOut, ['ITC|CE|265|2026-10-27', 'NIFTY|22600|CE'], 'only real ≥ 2X moves: NIFTY 22600 CE (40 → 130) and ITC 265 CE (2 → 6); flat / sub-₹1 / unchanged contracts are not moves');
  const nifty = out.moves.find((m) => m.key === 'NIFTY|22600|CE'), itc = out.moves.find((m) => m.key === 'ITC|CE|265|2026-10-27');
  eq(nifty.start.hm, '10:02', 'the flat untraded 40.00 prints before 10:00 are skipped: the start is the first traded low (10:02)');
  eq([nifty.capture.status, nifty.capture.early.rule, nifty.volumeChecked], ['EARLY', 'squeezeBreakout', false], 'index move caught EARLY by the side-only squeeze alert; volume NOT checked (index file has none)');
  eq([itc.capture.status, itc.capture.late && itc.capture.late.rule, itc.lotKnown, !!itc.capture.factMilestone], ['MISSED', null, true, true], 'ITC (2.00 at 11:40 → 6 at 12:00) alert at 12:05 came after 2X → MISSED; milestone not a catch; lot 1600 from writing-flow');
  eq(itc.firstSign && itc.firstSign.signal, 'writing-flow:CB 262.5 (5m)', 'first visible sign = the writing-flow CALL buying row at 11:25 within ±2 strikes');
  eq([out.summary.acceptance.moves2x, out.summary.acceptance.moves5x, out.summary.x2.all.EARLY, out.summary.x2.all.MISSED], [2, 0, 1, 1], 'acceptance shape {moves2x, moves5x, recall…} filled');
  eq(out.summary.x2.all.clusters, { n: 2, EARLY: 1, LATE: 0, MISSED: 1 }, 'clusters (underlying + side) reported — the honest n');
  fs.appendFileSync(path.join(dirs.alerts, `alerts-${DAY}.jsonl`), 'not json\n');
  const partial = C.census(DAY, dirs, { iter: 10 });
  ok(partial.coverage.notes.some((x) => /unparsable/.test(x)), 'a broken alert line is counted in notes, not swallowed');
  eq(partial.summary.acceptance, null, 'mixed corrupt alert log cannot establish capture or recall');
  eq(partial.moves.map((m) => m.capture), [null, null], 'mixed corrupt alert log never fabricates MISSED');
  eq(partial.summary.baseRate, out.summary.baseRate, 'alert corruption leaves independent price base rates unchanged');
  fs.writeFileSync(path.join(dirs.alerts, `alerts-${DAY}.jsonl`), alerts.map((a) => JSON.stringify(a)).join('\n') + '\n');
  eq(out.brokerCalls, 0, '0 broker calls');
  const none = C.census('2026-10-08', dirs, { iter: 10 });
  ok(none.captureReason && /no usable alert log/.test(none.captureReason) && none.coverage.missing.length === 2, 'a day with no files → capture null + reason + both sources listed missing');
  eq(none.summary.acceptance, null, 'no alert log → acceptance null, never zeros');

  /* T132: the same day on OFFICIAL bars — same universe, bars swapped; unfetched contracts are counted, not guessed */
  const toBars = (arr) => arr.map(([t, o, h, l, c]) => ({ t, o, h, l, c, v: null }));
  const off = new Map();
  off.set('NIFTY|CE|22600', toBars(series['NIFTY|22600|CE']));
  /* 22650 CE: flat 30 sampled; the exchange candles hold a 10:30 low of 20 and a 13:00 high of 45 → 2.25X official only */
  off.set('NIFTY|CE|22650', series['NIFTY|22650|CE'].map(([t, o, h, l, c]) => ({ t, o, h: t === at(13, 0) ? 45 : h + 0.1, l: t === at(10, 30) ? 20 : l - 0.1, c, v: null })));
  const itcOff = []; for (let m = 9 * 60 + 15; m < 15 * 60 + 30; m++) { const p = m < 12 * 60 ? (m === 11 * 60 + 40 ? 2 : 2.5) : 6; itcOff.push({ t: at(0, m), o: p, h: p + 0.05, l: p - 0.05, c: p, v: m === 11 * 60 + 40 ? 800 : 3200 }); }
  off.set('ITC|CE|265|2026-10-27', itcOff);
  const officialLoader = () => ({ ok: true, bars: 'official', calls: 3, get: (sym, type, strike, exp) => off.get(exp ? `${sym}|${type}|${strike}|${exp}` : `${sym}|${type}|${strike}`) || null, missingWhy: () => 'official 1-min not fetched (test)' });
  const o = C.census(DAY, dirs, { iter: 200, bars: 'official', officialLoader });
  eq(o.bars, 'official', 'the census says it was built on official bars');
  eq([o.officialCoverage.INDEX.tracked, o.officialCoverage.INDEX.official, o.officialCoverage.STOCK.tracked, o.officialCoverage.STOCK.official], [3, 2, 3, 1], 'coverage: 2 of 3 index, 1 of 3 stock contracts have official bars');
  eq(o.officialCoverage.notFetched, [{ why: 'official 1-min not fetched (test)', n: 3 }], 'the unfetched contracts are counted with the reason');
  ok(o.moves.some((m) => m.key === 'NIFTY|22650|CE' && m.multiple === 2.25) && !out.moves.some((m) => m.key === 'NIFTY|22650|CE'), 'a 2X only the exchange candles show (sampled flat 30) is found on official bars');
  const itcO = o.moves.find((m) => m.key === 'ITC|CE|265|2026-10-27');
  ok(itcO && itcO.start.hm !== '11:40' && Math.round(itcO.multiple * 100) / 100 === Math.round((6.05 / 2.45) * 100) / 100, 'stock endpoint rule unchanged (≥ 1 lot in the minute): the 11:40 low traded 800 < lot 1600 → not a start');
  eq(o.coverage.trackedBy, out.coverage.trackedBy, 'the tracked universe is identical to the sampled run');
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log('\nT55 lead spread: quantile + leadMinP25 / leadMinP75');
{
  eq([C.quantile([], 0.25), C.quantile([4], 0.75), C.quantile([1, 2, 3, 4, 5], 0.25), C.quantile([1, 2, 3, 4], 0.5)], [null, 4, 2, 2.5], 'empty → null; one value; linear interpolation; q(0.5) = median');
  const mv = (lead) => ({ sym: 'X', side: 'CE', src: 'INDEX', multiple: 2.5, capture: { status: lead == null ? 'MISSED' : 'EARLY', early: lead == null ? null : { leadMin: lead }, earlyNearest: null, rulesEarly: [], rulesLate: [] } });
  const s = C.summarise([mv(2), mv(4), mv(10), mv(20), mv(null)], true, null, { tracked: 5, eligible: 5 });
  eq([s.x2.all.leadMinP25, s.x2.all.medianLeadMin, s.x2.all.leadMinP75], [3.5, 7, 12.5], 'spread over EARLY leads only (2, 4, 10, 20): P25 3.5, median 7, P75 12.5');
  eq([s.x2.STOCK.leadMinP25, s.x2.STOCK.leadMinP75], [null, null], 'no moves → null, never 0');
  ok(typeof C.buildDay === 'function' && (() => { try { C.buildDay('bad'); return false; } catch (e) { return /YYYY-MM-DD/.test(e.message); } })(), 'buildDay exported for the EOD step; a bad day throws');
}

(async () => {
  console.log('\nT55 route: GET /api/alerts-engine/capture(/days) on an ephemeral port');
  const express = require('express');
  const http = require('http');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-route-'));
  const doc = (day) => ({ day, generatedAt: '2026-10-09T10:30:00Z', brokerCalls: 0, definition: { WINDOW_FROM_MIN: 561, WINDOW_TO_MIN: 929 }, coverage: { missing: [] }, signSourcesMissing: ['move-watch'], summary: { x2: { all: { n: 1 } } }, moves: [{ id: 'm1' }] });
  fs.writeFileSync(path.join(tmp, '2026-10-08.json'), JSON.stringify(doc('2026-10-08')));
  fs.writeFileSync(path.join(tmp, '2026-10-09.json'), JSON.stringify(doc('2026-10-09')));
  fs.writeFileSync(path.join(tmp, 'notes.txt'), 'not a census');
  const engine = { status: () => ({ ok: true }) };
  const app = express(); require('../alerts-engine.mount.js').mount(app, { engine, noTimer: true, noBuild: true, captureDir: tmp });
  const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const get = async (p) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${p}`); return { status: r.status, body: await r.json() }; };
  try {
    const d = await get('/api/alerts-engine/capture/days');
    eq([d.status, d.body.ok, d.body.days, d.body.latest], [200, true, ['2026-10-08', '2026-10-09'], '2026-10-09'], '/days lists only <day>.json files, sorted, latest last');
    const latest = await get('/api/alerts-engine/capture');
    eq(latest.body, { ok: true, ...doc('2026-10-09') }, 'no day → the newest census, as-is + ok:true');
    const one = await get('/api/alerts-engine/capture?day=2026-10-08');
    eq([one.status, one.body.day, one.body.moves.length], [200, '2026-10-08', 1], '?day= picks that file');
    const miss = await get('/api/alerts-engine/capture?day=2026-10-07');
    eq([miss.status, miss.body.ok, miss.body.error, miss.body.available], [404, false, 'NO_CENSUS', ['2026-10-08', '2026-10-09']], 'unknown day → 404 NO_CENSUS + available days');
    const bad = await get('/api/alerts-engine/capture?day=../../.env');
    eq([bad.status, bad.body.error, bad.body.reason], [404, 'NO_CENSUS', 'day must be YYYY-MM-DD'], 'invalid day → 404, never a path');
    const app2 = express(); require('../alerts-engine.mount.js').mount(app2, { engine, noTimer: true, noBuild: true, captureDir: path.join(tmp, 'none') });
    const srv2 = http.createServer(app2); await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
    try {
      const r = await fetch(`http://127.0.0.1:${srv2.address().port}/api/alerts-engine/capture`); const b = await r.json();
      eq([r.status, b.error, b.available], [404, 'NO_CENSUS', []], 'no census directory → 404 with available []');
    } finally { srv2.close(); }
  } finally { srv.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
  console.log(`\n${n} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
