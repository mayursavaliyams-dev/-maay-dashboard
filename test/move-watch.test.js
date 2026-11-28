'use strict';
/**
 * move-watch — the board behind /move-watch.html and /api/move-watch.
 *
 * @test:unit @test:integration @test:regression @test:performance
 * @test:memory-leak @test:failure @test:rollback
 *
 * Fixtures only, written to a temp dir: no broker, no network, no data/ file is read or
 * written. AmiBroker is an injected fake. Every rule that move-watch.js applies — stale
 * quotes give no IV, the reaction session is the first one AFTER a results meeting (a
 * weekend meeting moves Monday), cancelled meetings are not meetings, renamed symbols are
 * found through the symbol map, the upcoming window is seven sessions — is checked here
 * against a case built to break it.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const MW = require('../move-watch');
const { _internal: I } = MW;

let passed = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); passed++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); console.log('  ✓ ' + m); passed++; };

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'move-watch-'));
const SO = path.join(ROOT, 'data', 'stock-options');
const NEWS = path.join(ROOT, 'data', 'news-panel');
const BT = path.join(ROOT, 'bt-data');
for (const d of [SO, NEWS, path.join(BT, 'bhav-equity')]) fs.mkdirSync(d, { recursive: true });

/* the fixture's world: snapshot day Fri 2026-10-09, watched session Mon 2026-10-12 */
const DAY = '2026-10-09';
const SESSION = '2026-10-12';
const NOW = Date.parse('2026-10-11T06:00:00Z');        // Sunday 11:30 IST → default session = Monday
const T0 = Date.parse('2026-10-09T04:00:00Z');         // 09:30 IST

function rec(sym, at, o = {}) {
  const v = (x) => (x === undefined ? undefined : { v: x });
  const ind = {
    spot: v(o.spot ?? 100), atmStrike: v(o.atm ?? 100), expiry: v('2026-10-27'),
    atmCeLtp: v(o.ce ?? 5), atmPeLtp: v(o.pe ?? 5),
    atmCeSpreadPct: v(o.ceSpr ?? 1), atmPeSpreadPct: v(o.peSpr ?? 1),
    ceOi: v(o.ceOi ?? 1000), peOi: v(o.peOi ?? 1000), ceOiChgDay: v(o.ceChg ?? 0), peOiChgDay: v(o.peChg ?? 0),
  };
  if (o.iv !== undefined) ind.atmIv = { v: o.iv };
  for (const k of Object.keys(ind)) if (ind[k] === undefined) delete ind[k];
  return JSON.stringify({ v: 1, symbol: sym, at, day: DAY, ok: true, ind }) + '\n';
}
const SYMS = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'OLDSYM', 'FFF', 'GGG', 'HHH', 'STALE', 'GONE'];
let lines = '';
lines += rec('AAA', T0 + 3000, { iv: 20, spot: 105 });          // written out of time order on purpose
lines += rec('AAA', T0 + 1000, { iv: 19, spot: 101 });
lines += rec('AAA', T0 + 2000, { iv: 18, spot: 103, ceSpr: 40 }); // a stale sweep: IV must not appear
lines += rec('BBB', T0 + 1000, { iv: 30, ceChg: 200, peChg: 0 }); // OI +200 on 2000 → +11.1%
lines += rec('CCC', T0 + 1000, { iv: 40 });
lines += rec('STALE', T0 + 1000, { iv: 150, ceSpr: 60, peSpr: 200 });
for (const s of ['DDD', 'EEE', 'OLDSYM', 'FFF', 'GGG', 'HHH', 'GONE']) lines += rec(s, T0 + 1000, {});
lines += '{"not json\n';
lines += JSON.stringify({ v: 1, symbol: 'BAD', at: T0, ok: false, reason: 'no chain' }) + '\n';
fs.writeFileSync(path.join(SO, `${DAY}.jsonl`), lines);
fs.writeFileSync(path.join(SO, '2026-10-08.jsonl'), rec('AAA', T0 - 86400e3, { iv: 99 }));

fs.writeFileSync(path.join(BT, 'board-meetings.json'), JSON.stringify([
  { sym: 'AAA', meetingDate: '2026-10-10', isResults: true, purpose: 'Financial Results' },          // Saturday → Monday
  { sym: 'BBB', meetingDate: '2026-10-09', isResults: true, purpose: 'Financial Results' },          // Friday (prev session)
  { sym: 'BBB', meetingDate: '2026-10-09', isResults: true, purpose: 'Financial Results (repeat)' }, // duplicate intimation
  { sym: 'CCC', meetingDate: '2026-10-12', isResults: true, purpose: 'Financial Results' },          // the session itself
  { sym: 'DDD', meetingDate: '2026-10-08', isResults: true, purpose: 'Financial Results' },          // reacted on Friday
  { sym: 'EEE', meetingDate: '2026-10-09', isResults: true, purpose: 'Financial Results', cancelledAt: '2026-10-08T10:00:00+05:30', movedTo: '2026-10-30' },
  { sym: 'NEWSYM', meetingDate: '2026-10-09', isResults: true, purpose: 'Financial Results' },       // filed under the new name
  { sym: 'FFF', meetingDate: '2026-10-22', isResults: true, purpose: 'Financial Results' },          // 7th trading session after → in (T19: 10-20 Dussehra is not a session)
  { sym: 'GGG', meetingDate: '2026-10-23', isResults: true, purpose: 'Financial Results' },          // 8th → out
  { sym: 'HHH', meetingDate: '2026-10-13', isResults: false, purpose: 'Fund raising' },              // not results
  { sym: 'GONE', meetingDate: '2026-10-09', isResults: true, purpose: 'Financial Results' },         // GONE renamed AWAY before today
  { sym: 'AAA', meetingDate: '2026-07-10', isResults: true, purpose: 'Financial Results' },
  { sym: 'AAA', meetingDate: '2026-04-10', isResults: true, purpose: 'Financial Results' },
  { sym: 'AAA', meetingDate: '2026-01-10', isResults: true, purpose: 'Financial Results' },
  { sym: 'AAA', meetingDate: '2025-10-10', isResults: true, purpose: 'Financial Results' },
  { sym: 'AAA', meetingDate: '2025-07-10', isResults: true, purpose: 'Financial Results' },
  { sym: 'AAA', meetingDate: '2027-01-10', isResults: true, purpose: 'Financial Results' },
]));
fs.writeFileSync(path.join(BT, 'board-meetings-symbol-map.json'), JSON.stringify({
  shareClassParent: { AAADVR: 'AAA' },
  map: {
    OLDSYM: [{ until: null, nseSym: 'NEWSYM' }],
    GONE: [{ until: '2026-01-01', nseSym: 'GONE' }, { until: null, nseSym: 'ELSEWHERE' }],
  },
}));
const bhav = (rows) => zlib.gzipSync('date,sym,open,high,low,close,prevClose\n' + rows.map((r) => `x,${r[0]},0,0,0,${r[1]},0`).join('\n') + '\n');
fs.writeFileSync(path.join(BT, 'bhav-equity', 'eq-20261007.csv.gz'), bhav([['AAA', 50]]));
fs.writeFileSync(path.join(BT, 'bhav-equity', 'eq-20261008.csv.gz'), bhav([['AAA', 100]]));
fs.writeFileSync(path.join(BT, 'bhav-equity', 'eq-20261009.csv.gz'), bhav([['AAA', 999]]));   // same day as the snapshot: not "previous"

fs.writeFileSync(path.join(NEWS, `${DAY}.jsonl`), [
  { title: 'AAA wins order', srcName: 'Wire', at: T0 + 100, link: 'https://example.com/a', symbols: ['AAA'], score: 3 },
  { title: 'AAA wins order (copy)', srcName: 'Wire2', at: T0 + 200, link: 'https://example.com/b', symbols: ['AAA'], score: 9, duplicateOf: 'x' },
  { title: 'AAA newer item', srcName: 'Wire', at: T0 + 900, link: 'javascript:alert(1)', symbols: ['AAA'], score: 1 },
  { title: 'market wrap', srcName: 'Wire', at: T0, symbols: [] },
].map((o) => JSON.stringify(o)).join('\n') + '\n');

let amiCalls = 0;
const AMI = { meta: { updated: '09-10-2026 15:14:00' }, rows: [
  { symbol: 'AAA', segment: 'stock', side: 'SELL', timeframe: '60m', signal_time: '08-10-2026 10:00:00', status: 'running' },
  { symbol: 'AAA', segment: 'stock', side: 'BUY', timeframe: '5m', signal_time: '09-10-2026 15:14:00', status: 'running', entry: 104, stop: 102, target: 110 },
  { symbol: 'NIFTY', segment: 'index', side: 'BUY', timeframe: '5m', signal_time: '09-10-2026 15:14:00' },
] };
const amiFetch = async () => { amiCalls++; return AMI; };

(async () => {
  console.log('move-watch');

  /* ── @test:unit — calendar and parsing ─────────────────────────────────── */
  console.log('\n§1 unit');
  eq(I.meetingRelation('2026-10-10', SESSION), 'after-meeting', 'a Saturday results meeting moves the Monday session');
  eq(I.meetingRelation('2026-10-09', SESSION), 'after-meeting', 'a Friday meeting (the previous session) moves Monday');
  eq(I.meetingRelation('2026-10-12', SESSION), 'meeting-day', 'a meeting ON the session is the meeting day (2.9x, not 11.5x)');
  eq(I.meetingRelation('2026-10-08', SESSION), null, 'Thursday\'s meeting reacted on Friday — nothing for Monday');
  eq(I.defaultSession(NOW), SESSION, 'on a Sunday the watched session is Monday');
  eq(I.defaultSession(Date.parse('2026-10-09T03:00:00Z')), '2026-10-09', 'before the open on a weekday it is today');
  eq(I.defaultSession(Date.parse('2026-10-09T10:30:00Z')), '2026-10-12', 'after the 15:30 close on Friday it is Monday');
  ok(I.marketOpen(Date.parse('2026-10-09T05:00:00Z')) && !I.marketOpen(Date.parse('2026-10-09T03:00:00Z')) && !I.marketOpen(NOW),
    'market hours are 09:15-15:30 IST on weekdays only');
  eq(I.parseAmiTime('09-10-2026 15:14:00'), Date.parse('2026-10-09T09:44:00Z'), 'an AmiBroker "DD-MM-YYYY HH:MM:SS" is read as IST');
  eq(I.parseAmiTime('garbage'), null, 'and an unreadable time is null, not a guess');
  const oiFixture = values => Object.fromEntries(Object.entries(values).map(([k,v])=>[k,{v}]));
  const oiComplete = {ceOi:1000,peOi:1000,ceOiChgDay:0,peOiChgDay:0};
  eq(I.oiChgPct(oiFixture(oiComplete)),0,'both measured OI deltas zero gives a genuine zero change');
  for (const key of Object.keys(oiComplete)) {
    const incomplete = {...oiComplete}; delete incomplete[key];
    eq(I.oiChgPct(oiFixture(incomplete)),null,'missing '+key+' cannot be treated as zero');
  }
  for (const bad of [null,undefined,'',' ',false,NaN,Infinity]) {
    eq(I.oiChgPct(oiFixture({...oiComplete,ceOi:bad})),null,'invalid CE OI value is unavailable');
  }
  eq(I.oiChgPct(oiFixture({...oiComplete,ceOi:-1})),null,'negative current OI is invalid');
  eq(I.oiChgPct(oiFixture({...oiComplete,ceOiChgDay:1500})),null,'negative implied baseline of one leg is invalid even if total baseline is positive');
  eq(I.oiChgPct(oiFixture({ceOi:0,peOi:0,ceOiChgDay:0,peOiChgDay:0})),null,'zero total baseline has no defined percentage');
  eq(I.oiChgPct(oiFixture({ceOi:90,peOi:90,ceOiChgDay:-10,peOiChgDay:-10})),-10,'negative OI change uses both valid previous-leg baselines');
  eq(I.oiChgPct(oiFixture({ceOi:1e308,peOi:1,ceOiChgDay:1e308,peOiChgDay:0})),null,'overflowing percentage is unavailable, not Infinity');
  const bs = I.makeBoardSym({ shareClassParent: { X1: 'X' }, map: { OLD: [{ until: '2026-01-01', nseSym: 'A' }, { until: null, nseSym: 'B' }] } });
  ok(bs('OLD', '2025-06-01') === 'A' && bs('OLD', '2026-10-12') === 'B' && bs('X1', '2026-10-12') === 'X' && bs('PLAIN', '2026-10-12') === 'PLAIN',
    'symbol map: the first segment whose until is after the date; share classes use the parent board; others unchanged');

  /* ── @test:integration — the board on fixture files ────────────────────── */
  console.log('\n§2 integration');
  const mw = MW.createMoveWatch({ root: ROOT, amiFetch });
  const b = await mw.build({ now: NOW });
  const row = (s) => b.rows.find((r) => r.sym === s);
  ok(b.ok && b.session === SESSION && b.meta.optionSnapshotDay === DAY, 'the board watches Monday from Friday\'s option archive (latest day on or before the session)');
  ok(row('AAA') && row('AAA').meeting.when === 'after-meeting' && row('AAA').meeting.reaction === SESSION, 'weekend meeting → AAA flagged for its Monday reaction');
  ok(row('BBB') && row('BBB').meeting.when === 'after-meeting', 'previous-session meeting → BBB flagged');
  ok(row('CCC') && row('CCC').meeting.when === 'meeting-day' && row('CCC').tags.some((t) => t.k === 'meeting-day'), 'session-day meeting → CCC meeting-day');
  ok(!row('DDD'), 'a meeting whose reaction already happened gives nothing');
  ok(!row('EEE'), 'a CANCELLED meeting is excluded');
  ok(row('OLDSYM') && row('OLDSYM').meeting.when === 'after-meeting', 'OLDSYM is found through the symbol map (board files it as NEWSYM)');
  ok(!row('GONE'), 'a symbol that mapped AWAY does not inherit the old name\'s meeting');
  eq(b.meta.meetings, 4, 'four results-linked stocks: AAA, BBB, CCC, OLDSYM');

  console.log('\n§3 stale quotes');
  const all = await mw.detail('STALE', { now: NOW });
  ok(all.ok && all.row.iv === null && all.row.ivStale === true && all.row.ivPct === null, 'STALE (spreads 60%/200%) has NO IV — a 150 off a stale quote is not a price');
  ok(!all.row.tags.some((t) => /^iv/.test(t.k)), 'and earns no IV points');
  eq(b.meta.ivQuoted, 3, 'the percentile population is the 3 quoted IVs only');
  eq(b.meta.ivStaleExcluded, 1, 'and the exclusion is counted, not hidden');
  eq([row('AAA').ivPct, row('BBB').ivPct, row('CCC').ivPct], [33, 67, 100], 'percentiles over quoted names: 20→33, 30→67, 40→100');
  ok(row('CCC').tags.some((t) => t.k === 'iv90') && row('CCC').score === 3 + 2, 'CCC: meeting day 3 + IV top 10% 2 = 5');
  ok(row('BBB').tags.some((t) => t.k === 'oi' && t.v === 11) && row('BBB').score === 5 + 1, 'BBB: reaction session 5 + OI +11% 1 = 6');
  ok(b.rows[0].sym === 'BBB' || b.rows[0].score >= b.rows[1].score, 'rows are ranked by score');

  console.log('\n§4 close, news, AmiBroker, upcoming');
  eq([row('AAA').prevClose, row('AAA').chgPct], [100, 5], 'previous close = latest bhavcopy strictly BEFORE the snapshot day (10-08: 100), so 105 is +5%');
  eq(b.meta.prevCloseDay, '2026-10-08', 'and the page is told which day that close is from');
  eq(row('AAA').news, 2, 'news: duplicates dropped, symbol-less items ignored');
  ok(row('AAA').ami.side === 'BUY' && row('AAA').ami.tf === '5m' && row('AAA').ami.others.length === 1, 'AmiBroker: the NEWEST stock signal leads, older timeframes listed');
  eq(b.meta.ami.ageDays, 1.84, 'export age in days from its own IST timestamp');
  const detached = MW.createMoveWatch({ root:ROOT, amiFetch:async()=>({ rows:AMI.rows, meta:{disabled:true,reason:'AMIBROKER_TEMPORARILY_DISABLED'} }) });
  const detachedBoard = await detached.build({now:NOW});
  ok(detachedBoard.meta.ami.disabled && !detachedBoard.meta.ami.ok && detachedBoard.meta.ami.count === 0, 'detached Ami source is explicitly unavailable, not healthy-empty');
  ok(detachedBoard.rows.every(r=>r.ami === null), 'disabled source contributes no saved Ami signals even if rows are supplied');
  const up = b.upcoming.map((u) => `${u.sym}:${u.meetingDate}>${u.reaction}`);
  ok(up.includes('FFF:2026-10-22>2026-10-23') && !up.some((u) => u.startsWith('GGG')), 'upcoming = seven sessions ahead: the 7th in, the 8th out');
  ok(up.includes('AAA:2026-10-10>2026-10-12') && up.includes('BBB:2026-10-09>2026-10-12'), 'meetings reacting ON this session are on the timeline too');
  ok(!up.some((u) => /^(HHH|DDD|EEE)/.test(u)), 'not results, already reacted, or cancelled → not upcoming');
  ok(b.upcoming.find((u) => u.sym === 'AAA').weekend === true, 'a weekend meeting is marked so the gap to its reaction is explained');

  console.log('\n§5 detail');
  const d = await mw.detail('aaa', { now: NOW });
  eq(d.series.map((p) => p.t), [T0 + 1000, T0 + 2000, T0 + 3000], 'the per-sweep series is in time order whatever the file order');
  eq(d.series.map((p) => p.atmIv), [19, null, 20], 'a sweep with a stale ATM quote has a gap, not a fake IV');
  eq(d.row.spark, [101, 103, 105], 'the row sparkline is the same series\' spot');
  eq(d.news.map((n) => n.title), ['AAA newer item', 'AAA wins order'], 'news newest first');
  ok(d.news[0].link === null && d.news[1].link === 'https://example.com/a', 'only http(s) links survive — a javascript: link is dropped');
  const past = d.meetings.filter((m) => m.when === 'past').map((m) => m.meetingDate);
  eq(past, ['2026-01-10', '2026-04-10', '2026-07-10', '2026-10-10'], 'meetings: the last four before the session (2025 ones dropped)');
  ok(d.meetings.some((m) => m.when === 'upcoming' && m.meetingDate === '2027-01-10'), 'plus every announced one ahead');
  ok(d.facts.length >= 5 && /11\.5/.test(d.facts[0].en) && /193/.test(d.facts[0].src), 'the measured facts travel with the detail, with their source');
  ok(/દિશા નહીં/.test(d.note.gu), 'and the honest note says: chance of a move, not direction');
  const nf = await mw.detail('NOPE', { now: NOW });
  ok(!nf.ok && /not in the stock-options archive/.test(nf.error), 'an unknown symbol is a clear error');

  /* ── @test:performance — generous, order-of-magnitude limits ───────────── */
  console.log('\n§6 performance + cache');
  const callsBefore = amiCalls;
  const b2 = await mw.build({ now: NOW });
  ok(amiCalls === callsBefore && mw.stats.cacheHits >= 1, 'a second build inside 30 s is served from the cache (no second AmiBroker call)');
  ok(b2.meta.cachedAgeMs >= 0, 'and says how old the cached board is');
  const nc = MW.createMoveWatch({ root: ROOT, amiFetch, cacheMs: 0 });
  await nc.build({ now: NOW }); await nc.build({ now: NOW });
  ok(nc.stats.builds === 2, 'with the cache off every call rebuilds');
  {
    const big = fs.mkdtempSync(path.join(os.tmpdir(), 'move-watch-big-'));
    fs.mkdirSync(path.join(big, 'data', 'stock-options'), { recursive: true });
    let txt = '';
    for (let k = 0; k < 25; k++) for (let i = 0; i < 210; i++) txt += rec('S' + i, T0 + k * 60000, { iv: 10 + (i % 50), spot: 100 + k });
    fs.writeFileSync(path.join(big, 'data', 'stock-options', `${DAY}.jsonl`), txt);
    const pm = MW.createMoveWatch({ root: big, amiFetch, cacheMs: 0 });
    let t = Date.now(); await pm.build({ now: NOW, session: DAY }); const first = Date.now() - t;
    t = Date.now(); await pm.build({ now: NOW, session: DAY }); const second = Date.now() - t;
    ok(first < 5000, `first read of 210 symbols x 25 sweeps in ${first} ms (generous: < 5000 ms)`);
    ok(pm._optionDays.values().next().value.tail.reads === 1, 'the second build reads ZERO new bytes — the file is not re-parsed');
    console.log(`      (second build ${second} ms)`);
    fs.rmSync(big, { recursive: true, force: true });
  }

  /* ── incremental reads, the live case ─────────────────────────────────── */
  console.log('\n§7 incremental tail (live file)');
  const lm = MW.createMoveWatch({ root: ROOT, amiFetch, cacheMs: 0 });
  await lm.build({ now: NOW });
  const st = lm._optionDays.values().next().value;
  const off1 = st.tail.offset, lines1 = st.tail.lines;
  const f = path.join(SO, `${DAY}.jsonl`);
  const half = rec('AAA', T0 + 4000, { iv: 21, spot: 106 });
  fs.appendFileSync(f, half.slice(0, 40));                  // a line still being written
  await lm.build({ now: NOW });
  ok(st.tail.lines === lines1, 'a half-written line is NOT consumed');
  fs.appendFileSync(f, half.slice(40));
  const d2 = await lm.detail('AAA', { now: NOW });
  ok(st.tail.lines === lines1 + 1 && st.tail.offset > off1, 'once its newline lands it is read — and only the new bytes are');
  eq(d2.series.length, 4, 'the new sweep is in the series');
  eq(st.tail.bad, 1, 'the one corrupt line in the archive is counted, not fatal');

  /* ── @test:rollback — a replaced/truncated archive resets cleanly ─────── */
  console.log('\n§8 rollback');
  fs.writeFileSync(f, rec('AAA', T0 + 5000, { iv: 22, spot: 107 }));
  const d3 = await lm.detail('AAA', { now: NOW });
  ok(st.tail.lines === 1 && d3.series.length === 1 && d3.series[0].spot === 107, 'a truncated file resets the state instead of mixing old and new sweeps');
  fs.writeFileSync(f, lines);                                // restore the fixture

  /* ── @test:failure — sources missing or broken ────────────────────────── */
  console.log('\n§9 failure');
  const fm = MW.createMoveWatch({ root: ROOT, cacheMs: 0, amiFetch: async () => { throw new Error('ECONNREFUSED'); } });
  const fb = await fm.build({ now: NOW });
  ok(fb.ok && fb.meta.ami.ok === false && /ECONNREFUSED/.test(fb.meta.ami.error) && fb.rows.every((r) => r.ami === null),
    'AmiBroker down: the board still builds and SAYS the column is unavailable');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'move-watch-empty-'));
  const em = MW.createMoveWatch({ root: empty, cacheMs: 0, amiFetch });
  const eb = await em.build({ now: NOW });
  ok(eb.ok === false && /no stock-options archive/.test(eb.error), 'no option archive: ok:false with the reason, no throw');
  fs.mkdirSync(path.join(empty, 'data', 'stock-options'), { recursive: true });
  fs.copyFileSync(path.join(SO, `${DAY}.jsonl`), path.join(empty, 'data', 'stock-options', `${DAY}.jsonl`));
  const eb2 = await em.build({ now: NOW });
  ok(eb2.ok && eb2.meta.meetings === 0 && eb2.upcoming.length === 0 && eb2.meta.prevCloseDay === null,
    'no board-meetings / bhavcopy files: IV-only board, no meetings claimed, no change % invented');
  fs.rmSync(empty, { recursive: true, force: true });

  /* ── @test:memory-leak — deterministic, not heap-sampled ──────────────── */
  console.log('\n§10 memory');
  const mm = MW.createMoveWatch({ root: ROOT, amiFetch, cacheMs: 0 });
  for (const s of ['2026-10-08', '2026-10-09', '2026-10-12', '2026-10-08', '2026-10-12']) await mm.build({ now: NOW, session: s });
  ok(mm._optionDays.size === 1, 'switching sessions keeps ONE option-day state, never one per day visited');
  if (global.gc) { global.gc(); ok(true, 'gc available'); } else console.log('      heap sampling skipped (no --expose-gc); the deterministic check above is the assertion');

  /* ── @test:regression — the wiring other files depend on ──────────────── */
  console.log('\n§11 regression');
  const cli = fs.readFileSync(path.join(__dirname, '..', 'tools', 'move-watch-board.js'), 'utf8');
  ok(/require\([^)]*move-watch\.js/.test(cli) && !/board-meetings\.json'\)/.test(cli), 'the CLI is a thin shell over move-watch.js — one implementation, not two');
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  ok(/app\.get\('\/api\/move-watch'/.test(srv) && /app\.get\('\/api\/move-watch\/:sym'/.test(srv), 'server.js mounts both routes');
  const rail = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rail.js'), 'utf8');
  ok(/h: '\/move-watch\.html'[^}]*k: 'options'/.test(rail), 'the page is in the rail under Options');
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'move-watch.html'), 'utf8');
  ok(page.indexOf('/js/links.js') < page.indexOf('<script>'), 'links.js loads before the first inline script');
  ok((page.match(/<[a-z][^>]*\sdata-fit(?=[\s>=])/gi) || []).length === 1, 'exactly one fitted region');
  ok(/30000/.test(page) && /300000/.test(page), 'polls 30 s in market hours, 5 min otherwise');

  fs.rmSync(ROOT, { recursive: true, force: true });
  console.log(`\n${passed} assertions passed`);
})().catch((e) => { console.error(e); try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_) { /* temp dir */ } process.exit(1); });
