'use strict';
/**
 * T164 — characterization FIRST (2026-10-13, market hours, no live code changed).
 * Run: node test/outlook-missed-grade-t164.test.js
 *
 * @test:characterization @test:regression @test:unit
 *
 * Split from T48 (09:08): outlook.js fillActuals `continue`s SILENTLY when a published outlook's target is a past
 * TRADING day but the NIFTY bars have no bar for it — the record stays actual:null forever and nothing says so.
 * T164 wants a P5 outlookGradeMissed alert + missedGrades[] in /api/outlook/accuracy.
 * Records are written raw into a temp dir (only the fields fillActuals reads); the real market-calendar decides
 * trading days. §1 must survive the fix; §2 pins today's silence (the fix flips it).
 */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const O = require('../outlook.js');
const CAL = require('../market-calendar');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'outlook-t164-'));
const rec = (id, target, prevSession, lean = 'UP') => ({ id, target, prevSession, lean, candidate: null, actual: null });
const NOW = Date.parse('2026-10-13T20:00:00+05:30');

ok(CAL.isTradingDay('2026-10-09') && CAL.isTradingDay('2026-10-12') && !CAL.isTradingDay('2026-10-11'), 'calendar: 10-09 Fri and 10-12 Mon trade, 10-11 Sun does not');

O.writeAccuracy(dir, [
  rec('graded', '2026-10-09', '2026-10-08'),          // bar present → graded (§1)
  rec('sunday', '2026-10-11', '2026-10-09'),          // not a trading day → noSession (§1)
  rec('missed', '2026-10-12', '2026-10-09'),          // past TRADING day, no bar → the bug (§2)
  rec('future', '2026-10-14', '2026-10-13'),          // not due yet → pending, never "missed" (§1)
]);
const bars = [{ d: '2026-10-08', o: 25000, h: 25100, l: 24900, c: 25000, src: 'test' }, { d: '2026-10-09', o: 25100, h: 25200, l: 25000, c: 25150, src: 'test' }];
const r = O.fillActuals(dir, bars, NOW, CAL);
const back = Object.fromEntries(O.readAccuracy(dir).map((x) => [x.id, x]));

console.log('§1 must survive T164');
ok(back.graded.actual && back.graded.actual.gapPct === 0.4 && back.graded.actual.hit === true, 'a target with a bar is graded (gap +0.4 %, lean UP = hit)');
ok(back.sunday.actual && back.sunday.actual.noSession === true, 'a non-trading target is closed as noSession with a reason');
ok(back.future.actual === null, 'a target that is not over yet stays pending (never called missed)');

console.log('§2 after T164 step 1 (2026-10-13 16:2x; the P5 outlookGradeMissed alert is step 2)');
ok(back.missed.actual === null && r.filled === 2 && r.total === 4,
  'a past TRADING-day target with no bar stays actual:null (a later fill can still grade it; filled 2 of 4)');
ok(Object.keys(r).sort().join() === 'filled,missedGrades,total' && r.missedGrades.length === 1 && r.missedGrades[0].id === 'missed'
  && r.missedGrades[0].target === '2026-10-12' && /trading day but the NIFTY bars have no bar/.test(r.missedGrades[0].why),
  'T164: fillActuals names the missed grade in missedGrades[] (only the past trading day; not Sunday, not the future target)');

(async () => {
  console.log('§3 T164 step 2 (2026-10-13 17:1x): startup gradeCheck → P5 outlookGradeMissed, read only');
  const recs = O.readAccuracy(dir);
  const same = O.missedGradesOf(recs, bars, NOW, CAL);
  ok(same.length === 1 && same[0].id === 'missed' && same[0].why === r.missedGrades[0].why, 'missedGradesOf (read only) names the same record as fillActuals');
  const before = fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8');
  const emitted = []; const quiet = { warn: () => {}, log: () => {} };
  const eng = { emit: (c, t) => { emitted.push({ c, t }); return { id: 'a' + emitted.length, ...c }; } };
  const g = await O.gradeCheck({ engine: eng, dir, bars, now: NOW, cal: CAL, log: quiet });
  ok(emitted.length === 1 && emitted[0].c.rule === 'outlookGradeMissed' && emitted[0].c.priority === 'P5' && emitted[0].c.critical === true
    && emitted[0].c.onceKey === 'outlookGradeMissed|2026-10-12' && emitted[0].t === NOW && /2026-10-12/.test(emitted[0].c.title),
    'a past trading-day target with no bar → exactly 1 critical P5 alert (onceKey per target day); Sunday + future target raise nothing');
  ok(g.missedGrades.length === 1 && g.alerts.length === 1 && g.alerts[0].id === 'a1' && O.lastGradeCheck() === g, 'the check result is kept for GET /api/outlook/accuracy missedGrades[]');
  ok(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8') === before, 'gradeCheck writes nothing (the accuracy file is unchanged)');
  const early = await O.gradeCheck({ engine: eng, dir, bars, now: Date.parse('2026-10-12T15:00:00+05:30'), cal: CAL, log: quiet });
  ok(early.missedGrades.length === 0 && emitted.length === 1, 'the same target checked on its own day before 15:35 IST is not missed (no alert)');
  const late = await O.gradeCheck({ engine: eng, dir, bars, now: Date.parse('2026-10-12T17:05:00+05:30'), cal: CAL, log: quiet });
  ok(late.missedGrades.length === 0 && emitted.length === 1, 'today after 15:35 is not missed either: the daily bar comes with the evening job (the 10-13 17:05 boot raised 3 false P5 alerts for today)');
  O.writeAccuracy(dir, [...O.readAccuracy(dir), rec('missed-2', '2026-10-12', '2026-10-09', 'DOWN')]);
  const two = await O.gradeCheck({ engine: eng, dir, bars, now: NOW, cal: CAL, log: quiet });
  ok(two.missedGrades.length === 2 && emitted.length === 2 && emitted[1].c.fields.ids.join() === 'missed,missed-2' && /2 outlooks/.test(emitted[1].c.title), 'two editions for the same target day → ONE alert naming both records');
  const noEng = await O.gradeCheck({ dir, bars, now: NOW, cal: CAL, log: quiet });
  ok(noEng.alerts[0].notEmitted === 'no alerts engine', 'without an engine the miss is still listed, with the reason the alert was not raised');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\noutlook-missed-grade-t164: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
