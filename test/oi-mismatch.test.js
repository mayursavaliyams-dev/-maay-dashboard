'use strict';
/* @test:unit @test:integration — oi-mismatch (docs/204): the nine OI–price mismatch types on
   fixtures, point-in-time (a future snapshot or baseline sample is never used), missing data → no
   alert with a counted reason, strength scaling from z-scores, the stock sweep archive read
   incrementally, NSE-OI types 3-5, outcomes 15/30/60/close and the n ≥ 30 scorecard gate, restart
   restore, the seed, and the alerts-engine wiring with its dedupe. No network; temp dirs only. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const MM = require('../oi-mismatch.js');
const { MismatchDetector, strengthOf, statsOf, deltasOf, snapFromSweep, seedFromArchives, TYPES } = MM;

console.log('oi-mismatch\n');
const D = '2026-10-13';
const T = (hh, mm, ss = 0) => Date.parse(`${D}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-test-'));
let clock = T(10, 0);
const det = (extra = {}) => new MismatchDetector({ dir: fs.mkdtempSync(path.join(tmp, 'd-')), sweepDir: path.join(tmp, 'sweeps'), noSpawn: true, now: () => clock, ...extra });

/* an index chain: 13 strikes 24800…25400, every leg 1e5 OI unless a function says otherwise */
const K = Array.from({ length: 13 }, (_, i) => 24800 + i * 50);
const chain = (t, spot, ce = () => 1e5, pe = () => 1e5) => ({ at: t, spot, rows: K.map((k) => ({ strike: k, ce: { oi: ce(k) }, pe: { oi: pe(k) } })) });
/* a baseline with mean 0 and σ = s per metric (30 samples, all before 09:00) */
const S0 = { dP: 0.05, dCEz: 1, dPEz: 1, dOI: 0.5, dPCR: 0.005, dMP: 0, dCEW: 0, dPEW: 0 };
function seedBase(M, src = 'chain', sym = 'NIFTY', n0 = 30, scale = 1) {
  for (let i = 0; i < n0; i++) for (const [m, s] of Object.entries(S0)) M.addSample(src, sym, m, T(9, 0) - (n0 - i) * 15 * 60e3, (i % 2 ? s : -s) * scale);
}
/* run one 15-min pair through the detector; returns the detections at strength ≥ 1 */
function pair(thenCh, nowCh, { minStrength = 1, M = null } = {}) {
  const X = M || det(); if (!M) seedBase(X);
  X.ingestChain('NIFTY', thenCh); X.ingestChain('NIFTY', nowCh);
  clock = nowCh.at + 20e3;
  return { X, hits: X.evaluate(clock, { minStrength }) };
}
const types = (r) => [...new Set(r.hits.map((h) => h.type))].sort((a, b) => a - b);
const UP = 25115, DN = 24865, BASE = 24990;     // +0.5 % and −0.5 % from 24,990

/* ════ 1. the nine types, each on its own fixture ═════════════════════════════════════════════ */
{
  ok(TYPES.length === 9 && TYPES.every((t, i) => t.n === i + 1 && t.name && t.read && t.gu && t.variants.length), 'nine types, each with a name, a reading, a Gujarati line and its legs');
  let r = pair(chain(T(10, 0), BASE), chain(T(10, 15), UP, (k) => (k >= 25000 ? 1.2e5 : 1e5)));
  ok(types(r).includes(1), `T1 CALL writing into a rally: price +0.5%, CE OI above spot +20% (types ${types(r)})`);
  const t1 = r.hits.find((h) => h.type === 1);
  ok(t1.expect === -1 && t1.gapMin === 15 && t1.legs.length === 2 && t1.legs[0].m === 'dP' && t1.legs[1].m === 'dCEz' && t1.legs[1].raw === 20, 'T1 carries its legs (raw +20%), the 15-min window and the reading\'s direction (fade: −1)');
  r = pair(chain(T(10, 0), BASE), chain(T(10, 15), DN, undefined, (k) => (k <= 25000 ? 1.2e5 : 1e5)));
  ok(types(r).includes(2) && r.hits.find((h) => h.type === 2).expect === 1, `T2 PUT writing into a fall: price −0.5%, PE OI below spot +20% (types ${types(r)})`);
  r = pair(chain(T(10, 0), BASE), chain(T(10, 15), UP, () => 0.9e5, () => 0.9e5));
  ok(types(r).includes(3), `T3 short covering: price +0.5%, total OI −10% (types ${types(r)})`);
  r = pair(chain(T(10, 0), BASE), chain(T(10, 15), DN, () => 0.9e5, () => 0.9e5));
  ok(types(r).includes(4), `T4 long unwinding: price −0.5%, total OI −10% (types ${types(r)})`);
  r = pair(chain(T(10, 0), BASE), chain(T(10, 15), BASE + 1, () => 1.1e5, () => 1.1e5));
  ok(types(r).join() === '5' && r.hits[0].expect === 0 && r.hits[0].legs.some((l) => l.flat), `T5 silent build-up: price flat (+0.004%), total OI +10% — and nothing else (types ${types(r)})`);
  r = pair(chain(T(10, 0), BASE), chain(T(10, 15), UP, undefined, (k) => (k <= 25000 ? 0.8e5 : 1e5)));
  ok(types(r).includes(6), `T6 support leaving: price +0.5%, PE OI below spot −20% (types ${types(r)})`);
  r = pair(chain(T(10, 0), BASE), chain(T(10, 15), DN, (k) => (k >= 25000 ? 0.8e5 : 1e5)));
  ok(types(r).includes(7), `T7 resistance leaving: price −0.5%, CE OI above spot −20% (types ${types(r)})`);
  r = pair(chain(T(10, 0), BASE), chain(T(10, 15), UP, (k) => (k < 25000 ? 1.3e5 : 1e5)));
  ok(types(r).includes(8) && !types(r).includes(1), `T8 PCR against price: price +0.5%, PCR down (CE OI added BELOW spot, so not T1) (types ${types(r)})`);
  r = pair(chain(T(10, 0), BASE, (k) => (k === 25300 ? 3e5 : 1e5)), chain(T(10, 15), UP, (k) => (k === 25150 ? 3e5 : 1e5)));
  const t9 = r.hits.find((h) => h.type === 9);
  ok(t9 && t9.legs.some((l) => l.m === 'dCEW' && l.raw === -3), `T9 wall against price: price +0.5% while the CALL wall moved 25300 → 25150 (−3 strikes) (types ${types(r)})`);
  r = pair(chain(T(10, 0), BASE), chain(T(10, 15), BASE));
  ok(r.hits.length === 0, 'nothing changed → no type');
}

/* ════ 2. point in time ══════════════════════════════════════════════════════════════════════ */
{
  const X = det(); seedBase(X);
  X.ingestChain('NIFTY', chain(T(10, 0), BASE));
  X.ingestChain('NIFTY', chain(T(10, 30), UP, (k) => (k >= 25000 ? 1.5e5 : 1e5)));      // a FUTURE snapshot
  clock = T(10, 1);
  ok(X.evaluate(T(10, 1), { minStrength: 1 }).length === 0, 'a snapshot after the decision time is ignored (at 10:01 the 10:30 move does not exist)');
  ok(Object.keys(X.skips).some((k) => /no snapshot ≥ # min before/.test(k)), 'and the reason is counted: no earlier snapshot for the 10:00 one');
  ok(X.evaluate(T(10, 15), { minStrength: 1 }).length === 0 && Object.keys(X.skips).some((k) => /newest snapshot # min old/.test(k)) === false, 'at 10:15 the 10:00 snapshot was already judged — it is not judged again (and the 10:30 one is still in the future)');
  const st = statsOf([[1, 1], [2, 3], [100, 1000], [50, 7]], 50);
  ok(st.n === 2 && st.mean === 2, 'baseline samples stamped at or after the newer snapshot are excluded from the z-score');
  /* the same pair, judged with and without 30 extreme samples stamped in the future */
  const a = pair(chain(T(10, 0), BASE), chain(T(10, 15), BASE + 10, (k) => (k >= 25000 ? 1.02e5 : 1e5)));
  const Y = det(); seedBase(Y); for (let i = 0; i < 30; i++) Y.addSample('chain', 'NIFTY', 'dP', T(14, 0) + i * 60e3, 50);
  const b = pair(chain(T(10, 0), BASE), chain(T(10, 15), BASE + 10, (k) => (k >= 25000 ? 1.02e5 : 1e5)), { M: Y });
  ok(JSON.stringify(a.hits.map((h) => [h.type, h.strength])) === JSON.stringify(b.hits.map((h) => [h.type, h.strength])), 'future baseline samples change nothing');
}

/* ════ 3. missing data → no alert, reason counted ═════════════════════════════════════════════ */
{
  const X = det();                                              // no baseline at all
  let r = pair(chain(T(10, 0), BASE), chain(T(10, 15), UP, (k) => (k >= 25000 ? 1.5e5 : 1e5)), { M: X });
  ok(r.hits.length === 0 && Object.keys(X.skips).some((k) => /baseline n=# < #/.test(k)), 'no baseline → no strength, no alert ("baseline n=0 < 20")');
  const Y = det(); seedBase(Y, 'chain', 'NIFTY', 19);
  r = pair(chain(T(10, 0), BASE), chain(T(10, 15), UP, (k) => (k >= 25000 ? 1.5e5 : 1e5)), { M: Y });
  ok(r.hits.length === 0, '19 baseline samples (< minHist 20) → still no alert');
  const Z = det(); seedBase(Z);
  Z.ingestChain('NIFTY', chain(T(9, 30), BASE)); Z.ingestChain('NIFTY', chain(T(10, 0), UP, (k) => (k >= 25000 ? 1.5e5 : 1e5)));
  clock = T(10, 0, 20);
  ok(Z.evaluate(clock, { minStrength: 1 }).length === 0 && Object.keys(Z.skips).some((k) => /nearest earlier snapshot is # min old \(> #\)/.test(k)), 'index "then" 30 min old (> 20) → no alert, reason counted');
  const W = det(); seedBase(W);
  W.ingestChain('NIFTY', chain(T(10, 0), BASE)); W.ingestChain('NIFTY', chain(T(10, 15), UP, (k) => (k >= 25000 ? 1.5e5 : 1e5)));
  clock = T(10, 25);
  ok(W.evaluate(clock, { minStrength: 1 }).length === 0 && Object.keys(W.skips).some((k) => /newest snapshot # min old/.test(k)), 'the newest chain is 10 min old at the decision (> 3) → stale, no alert');
  const V = det(); seedBase(V);
  r = pair(chain(T(10, 0), BASE, () => null, () => null), chain(T(10, 15), UP, () => null, () => null), { M: V });
  ok(r.hits.length === 0 && Object.keys(V.skips).some((k) => /fewer than # strikes with CE OI above spot/.test(k)), 'a chain without OI → no alert, the reason names the missing input');
  ok(snapFromSweep({ ok: false, symbol: 'X', at: 1 }) === null && snapFromSweep({ ok: true, symbol: 'X', at: 1, ind: { spot: { v: null } }, strikes: [[1, 2, 3]] }) === null, 'a failed sweep or one without a spot is not a snapshot');
}

/* ════ 4. strength scaling ═══════════════════════════════════════════════════════════════════ */
{
  ok(strengthOf([1, 1]) === 3 && strengthOf([2, 2]) === 5 && strengthOf([2.6, 2.6]) === 7 && strengthOf([4, 4]) === 10 && strengthOf([9, 9]) === 10, 'strength = round(2.5 × geometric mean z): z 1 → 3, 2 → 5, 2.6 → 7, 4+ → 10');
  ok(strengthOf([25, 1.2]) === 5, 'each z is capped at 4: one extreme leg (z 25) cannot carry a weak one (z 1.2) past 5');
  ok(strengthOf([3, -0.5]) === null && strengthOf([]) === null, 'a leg in the wrong direction gives no strength (the zMin gate itself is applied per leg in judge())');
  const s = [0.06, 0.1, 0.13, 0.2].map((p) => {
    const sp = BASE * (1 + p / 100);
    const r = pair(chain(T(10, 0), BASE), chain(T(10, 15), sp, (k) => (k >= 25000 ? 1.03e5 : 1e5)));
    const h = r.hits.find((x) => x.type === 1); return h ? h.strength : null;
  });
  ok(s.every((v) => v !== null) && s.every((v, i) => i === 0 || v >= s[i - 1]) && s[0] < s[3], `a bigger price move (same OI change) never scores lower: ${s.join(' → ')}`);
  const X = det(); seedBase(X, 'chain', 'NIFTY', 30, 3);        // a symbol that usually moves 3× as much
  const loud = pair(chain(T(10, 0), BASE), chain(T(10, 15), UP, (k) => (k >= 25000 ? 1.2e5 : 1e5))).hits.find((h) => h.type === 1);
  const quiet = pair(chain(T(10, 0), BASE), chain(T(10, 15), UP, (k) => (k >= 25000 ? 1.2e5 : 1e5)), { M: X }).hits.find((h) => h.type === 1);
  ok(loud.strength === 10 && quiet && quiet.strength < loud.strength, `the same move is weaker for a symbol whose own history is 3× noisier (${loud.strength} vs ${quiet && quiet.strength}) — z against its OWN history`);
}

/* ════ 5. the stock sweep archive (compact lines, strikeCols), read incrementally ═══════════ */
const COLS = ['k', 'ceLtp', 'ceOi', 'cePrevOi', 'ceVol', 'ceIv', 'peLtp', 'peOi', 'pePrevOi', 'peVol', 'peIv'];
const sweepLine = (sym, at, spot, ceMul = 1) => JSON.stringify({ v: 1, symbol: sym, at, day: D, ok: true, ind: { spot: { v: spot } }, strikeCols: COLS,
  strikes: [90, 95, 100, 105, 110, 115].map((k) => [k, 1, k >= 100 ? 1000 * ceMul : 1000, 900, 10, 30, 1, 1000, 900, 10, 30]) });
{
  const sd = path.join(tmp, 'sweeps'); fs.mkdirSync(sd, { recursive: true });
  const X = det(); seedBase(X, 'sweep', 'ABC');
  fs.writeFileSync(path.join(sd, `${D}.jsonl`), sweepLine('ABC', T(10, 0), 100) + '\n' + '{broken\n');
  let r = X.readSweeps(D);
  ok(r.ok && r.added === 1 && r.bad === 1, 'the archive is read; a broken line is counted, not fatal');
  fs.appendFileSync(path.join(sd, `${D}.jsonl`), sweepLine('ABC', T(10, 42), 100.6, 1.25) + '\n');
  r = X.readSweeps(D);
  ok(r.added === 1 && X.hist.sweep.get('ABC').length === 2, 'an appended sweep is picked up from the byte offset');
  clock = T(10, 43);
  const h = X.evaluate(clock, { minStrength: 1 });
  const t1 = h.find((x) => x.type === 1);
  ok(t1 && t1.src === 'sweep' && t1.gapMin === 42, 'a stock\'s window is its previous sweep — 42 min, as measured since 2026-10-01 — and the alert says so');
  ok(Math.abs(deltasOf(snapFromSweep(JSON.parse(sweepLine('ABC', T(10, 0), 100))), snapFromSweep(JSON.parse(sweepLine('ABC', T(10, 42), 100.6))), 15).norm.dP - 0.6 * Math.sqrt(15 / 42)) < 1e-9, 'a 42-min change is scaled by √(15/42) to a 15-min equivalent before its z-score');
  fs.appendFileSync(path.join(sd, `${D}.jsonl`), sweepLine('ABC', T(11, 45), 101.5, 1.6) + '\n');
  X.readSweeps(D); clock = T(11, 46);
  ok(X.evaluate(clock, { minStrength: 1 }).length === 0 && Object.keys(X.skips).some((k) => /^sweep: nearest earlier snapshot is # min old \(> #\)/.test(k)) && /63 min old \(> 50\)/.test(X.lastSkip.ABC), 'a sweep 63 min after the previous one (> 50) → no alert, reason counted');
}

/* ════ 6. NSE OI (futures + options) answers types 3-5 for a stock; the sweep then answers the rest ═ */
{
  const X = det();
  for (let i = 0; i < 30; i++) { X.addSample('oiu', 'ABC', 'dP', T(9, 0) - (30 - i) * 15 * 60e3, i % 2 ? 0.05 : -0.05); X.addSample('oiu', 'ABC', 'dOI', T(9, 0) - (30 - i) * 15 * 60e3, i % 2 ? 0.5 : -0.5); }
  X.ingestOiU('ABC', T(10, 0), 100, 1e6); X.ingestOiU('ABC', T(10, 3), 100, 1e6); X.ingestOiU('ABC', T(10, 15), 100.6, 0.95e6);
  clock = T(10, 15, 30);
  const h = X.evaluate(clock, { minStrength: 1 });
  ok(h.length === 1 && h[0].type === 3 && h[0].src === 'oiu' && h[0].gapMin === 15, 'NSE OI: price +0.6% with futures+options OI −5% in 15 min → T3 short covering, a true 15-min window');
  seedBase(X, 'sweep', 'ABC');
  X.ingestSweepRecord(JSON.parse(sweepLine('ABC', T(9, 33), 100, 1))); X.ingestSweepRecord(JSON.parse(sweepLine('ABC', T(10, 15), 100.6, 0.9)));
  clock = T(10, 16);
  const s = X.evaluate(clock, { minStrength: 1 });
  const Y = det(); seedBase(Y, 'sweep', 'ABC');
  Y.ingestSweepRecord(JSON.parse(sweepLine('ABC', T(9, 33), 100, 1))); Y.ingestSweepRecord(JSON.parse(sweepLine('ABC', T(10, 15), 100.6, 0.9)));
  const alone = Y.evaluate(clock, { minStrength: 1 });
  ok(alone.some((x) => x.type === 3 && x.src === 'sweep') && !s.some((x) => [3, 4, 5].includes(x.type)), `the same sweep pair is T3 on its own, but with NSE OI fresh the sweep does not also answer types 3-5 (one source per type; with NSE OI: ${s.map((x) => 'T' + x.type).join(' ') || 'none'})`);
}

/* ════ 7. outcomes 15 / 30 / 60 / close, restart restore, scorecard gate ═════════════════════ */
{
  const X = det();
  const base = { sym: 'ABC', src: 'sweep', typeName: 'x', strength: 8, legs: [], gapMin: 42 };
  clock = T(11, 0);
  X.recordAlert({ ...base, id: 'a1', type: 1, at: T(11, 0), price: 100, expect: -1, sigmaP15: 0.2 });
  X.recordAlert({ ...base, id: 'a5', type: 5, at: T(11, 0), price: 100, expect: 0, sigmaP15: 0.2 });
  X.observePrice('ABC', T(11, 16), 99.5); X.observePrice('ABC', T(11, 31), 100.4);
  let rows = X.resolveOutcomes(T(11, 32));
  const o15 = rows.find((r) => r.id === 'a1' && r.h === '15'), o30 = rows.find((r) => r.id === 'a1' && r.h === '30');
  ok(o15 && o15.known && o15.movePct === -0.5 && o15.hit === true && o30.hit === false, 'T1 (fade reading): 15 min later −0.5% = read right; 30 min later +0.4% = read wrong');
  ok(rows.find((r) => r.id === 'a5' && r.h === '15').hit === true, 'T5 (no direction): |−0.5%| ≥ its own 1σ (0.2%) = a move happened');
  X.observePrice('ZZZ', T(11, 20), 5);
  ok(!X.prices.has('ZZZ'), 'prices are kept only for symbols with a pending outcome');
  /* restart before 12:00: a new detector on the same folder restores the pending alert */
  const Y = new MismatchDetector({ dir: X.dir, sweepDir: path.join(tmp, 'sweeps'), noSpawn: true, now: () => clock });
  Y.setDay(D);
  ok(Y.pending.size === 2 && Y.pending.get('a1').done.has('15') && Y.recent.get('ABC|1') === T(11, 0), 'after a restart the pending outcomes and the 15-min dedupe are restored from the file');
  rows = Y.resolveOutcomes(T(12, 20));
  ok(rows.filter((r) => r.h === '60').every((r) => r.known === false && /no price seen/.test(r.why)), 'no price seen around 12:00 (bot down) → the 60-min outcome is recorded as unknown, with why');
  Y.observePrice('ABC', T(15, 28), 98);
  rows = Y.resolveOutcomes(T(15, 32));
  ok(rows.filter((r) => r.h === 'close').length === 2 && rows.find((r) => r.id === 'a1' && r.h === 'close').hit === true && Y.pending.size === 0, 'the close outcome (15:28 price) resolves after 15:30, and nothing stays pending');
  const lines = fs.readFileSync(path.join(X.dir, `mismatch-outcomes-${D}.jsonl`), 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l));
  ok(lines.filter((l) => l.kind === 'alert').length === 2 && lines.filter((l) => l.kind === 'outcome').length === 8, `one alert line and four outcome lines per detection in mismatch-outcomes-${D}.jsonl`);

  /* scorecard: type 2 with 30 known 60-min outcomes (18 right), type 1 with 29 */
  const Z = det(); const f = path.join(Z.dir, 'mismatch-outcomes-2026-10-12.jsonl'); const out = [];
  for (let i = 0; i < 30; i++) { out.push({ kind: 'alert', id: 'b' + i, day: '2026-10-12', type: 2, sym: 'S' + i, at: 0, price: 100, expect: 1 }); out.push({ kind: 'outcome', id: 'b' + i, h: '60', known: true, movePct: i < 18 ? 0.5 : -0.5, dirMovePct: i < 18 ? 0.5 : -0.5, hit: i < 18 }); }
  for (let i = 0; i < 29; i++) { out.push({ kind: 'alert', id: 'c' + i, day: '2026-10-12', type: 1, sym: 'S' + i, at: 0, price: 100, expect: -1 }); out.push({ kind: 'outcome', id: 'c' + i, h: '60', known: true, movePct: -0.1, dirMovePct: 0.1, hit: true }); }
  fs.writeFileSync(f, out.map((x) => JSON.stringify(x)).join('\n') + '\n');
  const sc = Z.scorecard({ force: true });
  ok(sc.types[2].measured && sc.types[2].horizons['60'].hitPct === 60 && sc.types[2].horizons['60'].avgMoveInReadingDirPct === 0.1, 'type 2 with n = 30: hit-rate shown (60%) with the average move in the reading\'s direction');
  ok(!sc.types[1].measured && sc.types[1].horizons['60'].hitPct === null && /n=29 < 30/.test(sc.types[1].horizons['60'].note), 'type 1 with n = 29: no hit-rate, "unmeasured"');
  ok(Z.measuredOf(2).measured === true && Z.measuredOf(1).measured === false && Z.measuredOf(1).n === 29, 'measuredOf() is what the alert tags: measured / unmeasured with n');
}

/* ════ 8. baseline persistence and the seed from previous sessions ═══════════════════════════ */
{
  const X = det(); seedBase(X); seedBase(X, 'sweep', 'ABC'); X.addSample('oiu', 'ABC', 'dOI', T(9, 0), 1.5);
  X.persistBaseline();
  const j = JSON.parse(fs.readFileSync(X.baseFile(), 'utf8'));
  ok(Object.keys(j.keys).some((k) => k.startsWith('chain|')) && Object.keys(j.keys).some((k) => k.startsWith('oiu|')) && !Object.keys(j.keys).some((k) => k.startsWith('sweep|')), 'the live baseline file keeps chain + NSE-OI samples (the sweep ones come from the archive)');
  const Y = new MismatchDetector({ dir: X.dir, sweepDir: path.join(tmp, 'sweeps'), noSpawn: true });
  ok(Y.base.get('chain|NIFTY|dP').length === 30 && Y.base.get('oiu|ABC|dOI')[0][1] === 1.5, 'a restarted detector reads it back');
  const sd = path.join(tmp, 'seed-sweeps'); fs.mkdirSync(sd, { recursive: true });
  const day2 = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
  for (const d of ['2026-10-08', '2026-10-09', D]) fs.writeFileSync(path.join(sd, `${d}.jsonl`), [sweepLine('ABC', day2(d, 10, 0), 100), sweepLine('ABC', day2(d, 10, 42), 101), sweepLine('ABC', day2(d, 11, 24), 100.5)].join('\n') + '\n');
  const s = seedFromArchives(sd, D, 10);
  ok(s.days.join() === '2026-10-08,2026-10-09' && s.keys['sweep|ABC|dP'].length === 4 && s.keys['sweep|ABC|dP'].every((x) => x[0] < Date.parse(`${D}T00:00:00+05:30`)), 'the seed reads only sessions BEFORE the day (2 days × 2 pairs = 4 samples), never the day itself');
}

/* ════ 9. alerts-engine wiring: rule 7 on/off, once per snapshot, 15-min dedupe ══════════════ */
{
  const { AlertsEngine } = require('../alerts-engine.js');
  const dir = fs.mkdtempSync(path.join(tmp, 'eng-'));
  const E = new AlertsEngine({ now: () => clock, dir, configFile: path.join(dir, 'alerts.json'), noBuild: true, telegram: { send: () => ({ queued: true }), status: () => ({}) }, inbox: { send: async () => ({}) },
    dirs: { optCandles: path.join(tmp, 'oc'), blastMin: path.join(tmp, 'bm'), newsPanel: path.join(tmp, 'np'), boardMeetings: path.join(tmp, 'bm.json'), ledgers: [], stockOptions: path.join(tmp, 'none') } });
  seedBase(E.mm);
  const ctx = (t, ch) => { clock = t; const m = new Date(t + 5.5 * 3600e3); if (E.day !== D) E._resetDay(D); return { t, day: D, m: m.getUTCHours() * 60 + m.getUTCMinutes(), chains: { NIFTY: ch }, stock: null, index: null, cards: [], news: [], positions: null, trades: null, ban: null, candles: {}, oiU: null, health: {}, blast: null }; };
  const fire = (c) => E.runRules(c).map((x) => E.emit(x, c.t)).filter(Boolean).filter((a) => a.rule === 'oiPriceMismatch');
  E.cfg.rules.oiPriceMismatch.on = false;
  fire(ctx(T(10, 0, 20), chain(T(10, 0, 20), BASE)));
  ok(fire(ctx(T(10, 15, 20), chain(T(10, 15, 20), UP, (k) => (k >= 25000 ? 1.2e5 : 1e5)))).length === 0 && E.mm.stats.ingested.chain === 2, 'rule 7 off: nothing fires, but the chains are still ingested (the baseline keeps learning)');
  E.cfg.rules.oiPriceMismatch.on = true;
  const a = fire(ctx(T(10, 16, 20), chain(T(10, 16, 20), UP + 5, (k) => (k >= 25000 ? 1.21e5 : 1e5))));
  ok(a.length >= 1 && a.every((x) => x.priority === 'P2' && /strength (7|8|9|10)\/10/.test(x.title) && x.fields.mismatch && x.fields.mismatch.measured === false), `rule 7 on: P2 alerts at strength ≥ 7, tagged unmeasured (${a.map((x) => x.title).join('; ')})`);
  ok(fire(ctx(T(10, 16, 50), chain(T(10, 16, 20), UP + 5, (k) => (k >= 25000 ? 1.21e5 : 1e5)))).length === 0, 'the same snapshot is judged once (no repeat on the next tick)');
  ok(fire(ctx(T(10, 20, 20), chain(T(10, 20, 20), UP + 15, (k) => (k >= 25000 ? 1.25e5 : 1e5)))).length === 0, 'a new snapshot 4 min later with the same types → deduped for 15 min');
  const later = fire(ctx(T(10, 32, 20), chain(T(10, 32, 20), UP + 140, (k) => (k >= 25000 ? 1.5e5 : 1e5))));
  ok(later.length >= 1, 'after 15 min the same symbol + type may alert again');
  const st = E.status();
  ok(st.mismatch && st.mismatch.detections >= 2 && st.mismatch.scorecard && st.mismatch.scorecard.types[1], 'GET /status carries the detector state and its forward scorecard');
  ok(E.inputs.oiMismatch && E.inputs.oiMismatch.ok && Array.isArray(E.inputs.oiMismatch.topSkipReasons), 'the settings page sees the input with its counted skip reasons');
}

{
  /* Sat 2026-10-10 (docs/207 §12): live baseline samples stamped on a non-trading day are moved to a quarantine
     file on load — never into the baseline, never deleted */
  const dq = fs.mkdtempSync(path.join(tmp, 'q-'));
  const fri = Date.parse('2026-10-09T10:00:00+05:30'), sat = Date.parse('2026-10-10T11:20:00+05:30');
  fs.writeFileSync(path.join(dq, 'mismatch-baseline.json'), JSON.stringify({ version: 1, keys: { 'chain|NIFTY|dP': [[fri, 0.1], [fri + 60e3, -0.2], [sat, 0], [sat + 60e3, 0]], 'chain|NIFTY|dOI': [[sat, 5.5]] } }));
  const Q = new MismatchDetector({ dir: dq, sweepDir: path.join(tmp, 'sweeps'), noSpawn: true, now: () => Date.parse('2026-10-10T23:30:00+05:30') });
  const qf = path.join(dq, 'mismatch-baseline.quarantine-2026-10-10.json');
  const qj = JSON.parse(fs.readFileSync(qf, 'utf8'));
  ok(Q.stats.liveSamples === 2 && Q.stats.nonTradingQuarantined === 3 && Q.base.get('chain|NIFTY|dP').length === 2 && Q.base.get('chain|NIFTY|dOI').length === 0
    && qj.keys['chain|NIFTY|dP'].length === 2 && qj.keys['chain|NIFTY|dOI'].length === 1 && /non-trading day/.test(qj.reason), 'Saturday samples (3) leave the live baseline for a quarantine file with the reason; Friday samples (2) stay');
  const Q2 = new MismatchDetector({ dir: dq, sweepDir: path.join(tmp, 'sweeps'), noSpawn: true, now: () => Date.parse('2026-10-10T23:40:00+05:30') });
  ok(JSON.parse(fs.readFileSync(qf, 'utf8')).keys['chain|NIFTY|dP'].length === 2 && Q2.stats.liveSamples === 2, 'a second load (baseline not yet rewritten) adds no duplicate to the quarantine');
  Q.persistBaseline();
  const after = JSON.parse(fs.readFileSync(path.join(dq, 'mismatch-baseline.json'), 'utf8'));
  ok(after.keys['chain|NIFTY|dP'].length === 2 && after.keys['chain|NIFTY|dP'].every((x) => x[0] < sat), 'the next persist writes the baseline without the Saturday samples');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${n} passed`);
