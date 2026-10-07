'use strict';
/**
 * fo-eligibility — eligibility, lot and ban are facts about a DATE, taken from
 * the exchange's own files, written once a day, and diffed.
 * Run: node test/fo-eligibility.test.js
 *
 * @test:unit @test:regression @test:boundary @test:failure
 *
 * MEASURED 2026-09-16: the repo's lot/ban data was 36 days stale and its F&O
 * universe was a 2026-09-01 snapshot applied backwards. Both exchange files
 * answered first try. This test drives the parsers and the store on fixtures
 * shaped exactly like those files. No network.
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const M = require(path.join(__dirname, '..', 'fo-eligibility.js'));
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('fo-eligibility\n');

const LOTS = [
  'UNDERLYING                          ,SYMBOL    ,SEP-26     ,OCT-26     ,NOV-26     ,DEC-26     ,',
  'NIFTY 50                            ,NIFTY     ,65         ,65         ,65         ,65         ,',
  'NIFTY BANK                          ,BANKNIFTY ,30         ,30         ,30         ,30         ,',
  'ABB INDIA LIMITED                   ,ABB       ,125        ,125        ,125        ,125        ,',
  'RELIANCE INDUSTRIES LTD             ,RELIANCE  ,500        ,500        ,500        ,500        ,',
  'BANDHAN BANK LIMITED                ,BANDHANBNK,1800       ,1800       ,1800       ,1800       ,',
  'NEWCO LIMITED                       ,NEWCO     ,           ,1000       ,1000       ,1000       ,',
  'JUNK ROW WITH NO LOT                ,JUNK      ,           ,           ,           ,           ,',
].join('\n');
const BAN = 'Securities in Ban For Trade Date 16-SEP-2026:\n1,BANDHANBNK\n2,SAIL\n';

/* ── §1 the parsers read the exchange's own shapes ────────────────────────── */
{
  const l = M.parseLots(LOTS);
  ok(Object.keys(l.symbols).length === 4, 'four stocks carry a lot (JUNK with no lot at all is dropped)');
  ok(l.indices.join() === 'NIFTY,BANKNIFTY', 'indices are set apart, never counted as stocks');
  ok(l.symbols.RELIANCE.lot === 500 && l.symbols.RELIANCE.lotMonth === 'SEP-26', 'the current-month lot and its month are read');
  ok(l.symbols.NEWCO.lot === 1000 && l.symbols.NEWCO.lotMonth === 'OCT-26', 'a stock with no current-month contract takes the first month that has one, and says which');
  const b = M.parseBan(BAN);
  ok(b.banDate === '2026-09-16' && b.banned.join() === 'BANDHANBNK,SAIL', 'the ban file\'s own trade date and its symbols are read');
  ok(M.isoOf('16-SEP-2026') === '2026-09-16' && M.isoOf('garbage') === null, 'the file\'s date format is parsed; anything else is null');
  ok(M.parseLots('') === null && M.parseBan('') === null, 'an empty body is null, not an empty universe');
}

/* ── §2 the diff names every change ──────────────────────────────────────── */
{
  const prev = { day: '2026-09-15', symbols: { ABB: { lot: 125 }, RELIANCE: { lot: 500 }, OLDCO: { lot: 10 } }, banned: ['SAIL', 'OLDCO'] };
  const cur = { day: '2026-09-16', symbols: { ABB: { lot: 125 }, RELIANCE: { lot: 250 }, NEWCO: { lot: 1000 } }, banned: ['SAIL', 'NEWCO'] };
  const d = M.diffSnapshots(prev, cur);
  ok(d.added.join() === 'NEWCO' && d.removed.join() === 'OLDCO', 'an added and a removed name are listed by symbol');
  ok(d.lotChanged.length === 1 && d.lotChanged[0].symbol === 'RELIANCE' && d.lotChanged[0].from === 500 && d.lotChanged[0].to === 250, 'a lot change carries from and to');
  ok(d.banEntered.join() === 'NEWCO' && d.banExited.join() === 'OLDCO' && d.against === '2026-09-15', 'ban entries and exits are separate lists, against the named prior day');
  ok(M.diffSnapshots(null, cur).against === null && M.diffSnapshots(null, cur).added.length === 3, 'with no prior snapshot everything is "added" and against is null — a first day, not a change');
}

/* ── §3 the store: written once, stale when not today, never an empty day ─── */
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fo-elig-'));
  let clock = Date.parse('2026-09-16T04:00:00Z');   // 09:30 IST
  const fake = (lots, ban, status = 200) => async (url) => ({ status, ok: status >= 200 && status < 300, text: async () => (/mktlots/.test(url) ? lots : ban), headers: { getSetCookie: () => [] } });

  const e0 = new M.FoEligibility({ dir, fetch: fake(LOTS, BAN), now: () => clock, minGapMs: 0 });
  ok(e0.stale === true && /never fetched/.test(e0.staleWhy) && e0.isEligible('ABB') === null, 'before any fetch the answer to "is ABB eligible" is NULL, not false');
  const r = await e0.fetch();
  ok(r.ok && r.rows.length === 4, 'a fetch reads four eligible stocks');
  ok(e0.stale === false && e0.isEligible('ABB') === true && e0.isEligible('EQUITASBNK') === false, 'after it, eligibility is true/false');
  ok(e0.lot('RELIANCE') === 500 && e0.lot('NOPE') === null, 'lot by symbol, null when unknown — never 0');
  ok(e0.banned('BANDHANBNK') === true && e0.banned('ABB') === false, 'ban is a separate fact from eligibility');
  ok(fs.existsSync(e0.file('2026-09-16')), 'today\'s snapshot is written to disk');
  const snap = JSON.parse(fs.readFileSync(e0.file('2026-09-16'), 'utf8'));
  ok(snap.banDateMatchesDay === true && snap.diff.against === null, 'the snapshot records that the ban date matched today, and that there was no prior day');
  ok(snap.indices.join() === 'NIFTY,BANKNIFTY', 'indices are stored apart');

  /* a second fetch the same day must not rewrite history */
  const LOTS2 = LOTS.replace('RELIANCE  ,500', 'RELIANCE  ,250');
  const e1 = new M.FoEligibility({ dir, fetch: fake(LOTS2, BAN), now: () => clock + 3600e3, minGapMs: 0 });
  await e1.fetch();
  const again = JSON.parse(fs.readFileSync(e1.file('2026-09-16'), 'utf8'));
  ok(again.symbols.RELIANCE.lot === 500, 'a later fetch the same day does NOT rewrite the day\'s snapshot');
  ok(e1.status().laterFetch && e1.status().laterFetch.diffFromSnapshot.lotChanged.length === 1, 'but the difference it saw is recorded beside it');

  /* next day: diff against yesterday, ban date mismatch flagged */
  clock += 86400e3;
  const BAN_OLD = BAN;   // still says 16-SEP on the 17th (a Monday-morning file, say)
  const e2 = new M.FoEligibility({ dir, fetch: fake(LOTS2, BAN_OLD), now: () => clock, minGapMs: 0 });
  ok(e2.stale === true && /newest snapshot is for 2026-09-16, and today is 2026-09-17/.test(e2.staleWhy), 'a fresh process on the 17th loads the 16th and calls itself STALE until it fetches, naming both dates');
  await e2.fetch();
  const s2 = e2.status();
  ok(s2.day === '2026-09-17' && s2.diff.against === '2026-09-16' && s2.diff.lotChanged[0].symbol === 'RELIANCE', 'the 17th is diffed against the 16th and the lot change is named');
  ok(s2.banDate === '2026-09-16' && s2.banDateMatchesDay === false, 'a ban file still dated the 16th is recorded as NOT matching the 17th — never read as "no bans today"');

  /* a failed fetch leaves the previous snapshot in force and says so */
  const e3 = new M.FoEligibility({ dir, fetch: fake('', '', 503), now: () => clock + 7200e3, minGapMs: 0 });
  const r3 = await e3.fetch();
  ok(r3.ok === false && r3.reason === 'HTTP_503', 'a refused file is ok:false with its reason');
  ok(e3.isEligible('ABB') === true && e3.status().day === '2026-09-17', 'and the last snapshot on disk still answers');
  /* ASSERTION REPLACED 2026-09-16. The old line read
       ok(e3.stale === false || e3.status().day === '2026-09-17', ...)
     whose right-hand side had already been asserted true on the line above, so
     the whole expression was true no matter what `stale` held. It could not
     fail. An adversarial review of this suite found it, and it was hiding a
     real defect: `stale` was a FIELD, set once, so it never noticed the clock. */
  ok(e3.stale === false && e3.staleWhy === null, 'that snapshot IS today\'s, so it is not stale and there is no reason to give');
  /* THE REGRESSION: the same object, same snapshot, no new fetch — only the
     clock moves. A process that runs overnight must not go on calling
     yesterday's file fresh. */
  clock += 86400e3;
  ok(e3.stale === true && /today is 2026-09-18/.test(e3.staleWhy),
     'and the SAME object goes stale on its own when the IST day rolls over — staleness is answered against the clock, not remembered from the last fetch');
  /* Two independent reasons this cannot be answered, and bannedWhy() names the
     more specific one: the ban file we hold states 16-SEP while the snapshot it
     was stored under is 17-SEP. Either way the answer is NULL, never false —
     false here would read as "cleared to open a position". */
  ok(e3.banned('BANDHANBNK') === null && /ban file we hold states trade date 2026-09-16/.test(e3.bannedWhy()),
     'once the held ban file is not for the snapshot day, "is it banned" answers NULL and names the mismatch');
  ok(e3.status().bannedAnswerable === false, 'and the status says plainly that the ban question is not answerable right now');
  clock -= 86400e3;

  const codeOnly = fs.readFileSync(path.join(__dirname, '..', 'fo-eligibility.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  ok(/\b210\b/.test(codeOnly) === false, 'the number 210 appears nowhere in the module\'s CODE (comments stripped) - no count is hard-coded');

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
