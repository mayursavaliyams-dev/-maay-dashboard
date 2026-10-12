'use strict';
/**
 * T131 — tools/bhav-daily.js: daily NSE bhavcopy catch-up (holiday-aware, idempotent, every gap has a reason).
 *
 * @test:unit @test:regression @test:failure
 *
 * Offline: temp bt-data dir, a fake calendar and a fake downloader (spawn) — 0 network requests; nothing under
 * bt-data/ or data/ is read or written.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const B = require('../tools/bhav-daily.js');

const HOL = { '2026-10-20': 'Dussehra' };
const isWeekend = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w === 0 || w === 6; };
const cal = { isWeekend, isTradingDay: (d) => !isWeekend(d) && !HOL[d], holidayName: (d) => HOL[d] || null, yearCovered: () => true };
const IST = 5.5 * 3600e3;
const atIst = (day, h, m) => Date.parse(day + 'T00:00:00Z') - IST + (h * 60 + m) * 60e3;

console.log('\ngaps: trading days vs weekend / named holiday');
{
  const g = B.gaps(['2026-10-15', '2026-10-16'], '2026-10-21', cal);
  eq(g.map((x) => `${x.day} ${x.kind}`), ['2026-10-17 HOLIDAY', '2026-10-18 HOLIDAY', '2026-10-19 TRADING', '2026-10-20 HOLIDAY', '2026-10-21 TRADING'], 'Sat/Sun + Dussehra are holidays, Mon/Wed are trading days');
  eq(g.find((x) => x.day === '2026-10-20').why, 'NSE holiday: Dussehra', 'the holiday carries its name');
  eq(B.gaps(['2026-10-12'], '2026-10-12', cal), [], 'nothing to do when the last file is the target');
  eq(B.gaps([], '2026-10-12', cal), [], 'an empty store is not walked from the epoch');
  eq(B.gaps(['2026-10-05', '2026-10-06', '2026-10-08'], '2026-10-08', cal).map((x) => x.day), ['2026-10-07'], 'a hole BEFORE the last file (inside 30 days) is still a gap');
  eq(B.gaps(['2026-08-03', '2026-08-05', '2026-10-07', '2026-10-08'], '2026-10-08', cal).filter((x) => x.day < '2026-09-01'), [], 'a hole older than the 30-day lookback is not retried');
}

console.log('\nreasonFor: today is NOT_YET_PUBLISHED, a past day is MISSING');
{
  eq(B.reasonFor('2026-10-13', '2026-10-13').status, 'NOT_YET_PUBLISHED', 'today without a file at 16:00 → not yet published');
  eq(B.reasonFor('2026-10-12', '2026-10-13').status, 'MISSING', 'yesterday without a file → MISSING');
}

console.log('\nmergeManifest: the 12-year range and tally survive a one-day run');
{
  const before = { builtAt: 'old', range: ['2014-09-01', '2026-10-07'], tally: { udiff: 680, legacy: 2298 }, note: 'keep' };
  const after = { builtAt: 'new', range: ['2026-10-08', '2026-10-08'], tally: { udiff: 1 }, errors: [] };
  const m = B.mergeManifest(before, after, ['2014-09-01', '2026-10-08']);
  eq(m.range, ['2014-09-01', '2026-10-08'], 'range end = the last held file, start kept');
  eq(m.tally, { udiff: 680, legacy: 2298 }, 'the full-build tally is kept');
  eq(m.lastDailyRun.tally, { udiff: 1 }, 'the one-day run goes under lastDailyRun');
  eq(m.note, 'keep', 'other fields kept');
}

console.log('\nrun: one child per missing TRADING day, holidays never asked, idempotent, reasons written');
{
  const bt = fs.mkdtempSync(path.join(os.tmpdir(), 'bhav-daily-'));
  for (const s of B.STORES) fs.mkdirSync(path.join(bt, s.dir), { recursive: true });
  const put = (s, day) => { const st = day.replace(/-/g, ''); const name = s.id === 'eq' ? `eq-${st}.csv.gz` : s.id === 'stk' ? `stk-${st}.csv.gz` : s.id === 'idx' ? `idx-${st}.csv` : `nifty-${st}.csv`; fs.writeFileSync(path.join(bt, s.dir, name), 'x'); };
  for (const s of B.STORES) { put(s, '2026-10-16'); fs.writeFileSync(path.join(bt, s.manifest), JSON.stringify({ builtAt: 'old', range: ['2014-09-01', '2026-10-16'], tally: { udiff: 9 } })); }
  const asked = [];
  /* fake downloader: serves every asked day except 2026-10-22 for the eq store (archive gap) */
  const spawn = (_node, args, opts) => {
    const script = path.basename(args[0]); const day = args[1];
    const store = B.STORES.find((s) => s.script === script && (!s.env.BHAV_OUTDIR || s.env.BHAV_OUTDIR === opts.env.BHAV_OUTDIR));
    asked.push(`${store.id} ${day} pause=${opts.env.BHAV_PAUSE_MS}`);
    if (!(store.id === 'eq' && day === '2026-10-22')) put(store, day);
    fs.writeFileSync(path.join(bt, store.manifest), JSON.stringify({ builtAt: 'new', range: [day, day], tally: { udiff: 1 } }));
    return { status: 0 };
  };
  const r = B.run({ to: '2026-10-23', now: atIst('2026-10-23', 16, 0), bt, cal, spawn });
  const eqAsked = asked.filter((a) => a.startsWith('eq '));
  eq(eqAsked.map((a) => a.split(' ')[1]), ['2026-10-19', '2026-10-21', '2026-10-22', '2026-10-23'], 'eq: only trading days asked (weekend + Dussehra never)');
  ok(asked.every((a) => a.endsWith('pause=1100')), 'every child runs with BHAV_PAUSE_MS 1100 (≥ 1 request / s)');
  eq(r.stores.eq.gaps.filter((g) => g.status !== 'HOLIDAY').map((g) => `${g.day} ${g.status}`), ['2026-10-22 MISSING'], 'a past trading day the archive did not serve → MISSING with a reason');
  eq(r.ok, false, 'a MISSING day makes the run not ok (the slot reports it)');
  eq(r.stores.idx.added, ['2026-10-19', '2026-10-21', '2026-10-22', '2026-10-23'], 'idx store: every trading day added');
  const man = JSON.parse(fs.readFileSync(path.join(bt, 'bhav-multi-manifest.json'), 'utf8'));
  eq([man.range, man.tally], [['2014-09-01', '2026-10-23'], { udiff: 9 }], 'manifest merged (range extended, tally kept)');
  ok(fs.existsSync(path.join(bt, 'bhav-daily-status.json')) && fs.readFileSync(path.join(bt, 'logs', 'bhav-daily.jsonl'), 'utf8').trim().split('\n').length === 1, 'status file + one log line written');

  /* second run the same day: idempotent — only the still-missing eq day is asked again */
  asked.length = 0;
  B.run({ to: '2026-10-23', now: atIst('2026-10-23', 21, 0), bt, cal, spawn });
  eq(asked.map((a) => a.split(' ').slice(0, 2).join(' ')), ['eq 2026-10-22'], 'second run asks only the missing day again');

  /* today without a file → NOT_YET_PUBLISHED, still ok */
  const bt2 = fs.mkdtempSync(path.join(os.tmpdir(), 'bhav-daily-'));
  for (const s of B.STORES) { fs.mkdirSync(path.join(bt2, s.dir), { recursive: true }); }
  const put2 = (s, day) => { const st = day.replace(/-/g, ''); const name = s.id === 'eq' ? `eq-${st}.csv.gz` : s.id === 'stk' ? `stk-${st}.csv.gz` : s.id === 'idx' ? `idx-${st}.csv` : `nifty-${st}.csv`; fs.writeFileSync(path.join(bt2, s.dir, name), 'x'); };
  for (const s of B.STORES) put2(s, '2026-10-22');
  const r2 = B.run({ to: null, now: atIst('2026-10-23', 16, 0), bt: bt2, cal, spawn: () => ({ status: 0 }) });
  eq(r2.target, '2026-10-23', 'default target = today (IST)');
  eq(r2.stores.eq.gaps.map((g) => g.status), ['NOT_YET_PUBLISHED'], 'today at 16:00 → NOT_YET_PUBLISHED');
  eq([r2.ok, r2.notYetPublished], [true, 4], 'not-yet-published is ok (picked up next run), counted per store');

  /* dry: no child, no file */
  const before = asked.length;
  const r3 = B.run({ to: '2026-10-23', dry: true, now: atIst('2026-10-23', 16, 0), bt: bt2, cal, spawn });
  eq([asked.length - before, r3.stores.eq.gaps[0].status], [0, 'TO_FETCH'], '--dry asks nothing and says TO_FETCH');
  fs.rmSync(bt, { recursive: true, force: true }); fs.rmSync(bt2, { recursive: true, force: true });
}

console.log(`\nbhav-daily: ${n} checks passed`);
