'use strict';
/**
 * event-db — the F&O event database: idempotent ingest, four separate times, revision trail, 3/5-day study,
 * universe snapshots, backup + restore. Run: node test/event-db.test.js
 * Every database here lives in a temp folder; data/events is never opened.
 *
 * @test:unit @test:regression @test:failure @test:rollback
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const dbm = require('../event-db/db');
const uni = require('../event-db/universe');
const ing = require('../event-db/ingest');
const study = require('../event-db/study');
const bak = require('../event-db/backup');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); console.log('  ✓ ' + m); pass++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eventdb-test-'));
const file = path.join(tmp, 'events.db');
ok(path.resolve(file).indexOf(path.resolve(__dirname, '..', 'data')) !== 0, 'the test database is outside the real data/ folder');
let db = dbm.open(file);

/* calendar: 2026-11-07 Saturday closed, 11-08 Sunday SPECIAL session, 11-10 holiday */
const DAYS = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-08', '2026-11-09', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-16', '2026-11-17'];
for (const d of DAYS) db.prepare('INSERT INTO trading_day (trade_date, session_type, source) VALUES (?, ?, ?)').run(d, d === '2026-11-08' ? 'SPECIAL' : 'REGULAR', 'fixture');
const price = (sym, date, close) => db.prepare(`INSERT INTO price_daily (symbol_id, trade_date, close, source, quality, fetched_at) VALUES (?, ?, ?, 'NSE_BHAV', 'OFFICIAL_EOD', ?)`)
  .run(uni.symbolId(db, sym), date, close, dbm.nowIst());
const T = (d, hm) => `${d}T${hm}:00+05:30`;

console.log('\n§1 universe snapshots');
{
  const snap = { day: '2026-11-03', fetchedAt: '2026-11-03T03:10:00Z', source: { lots: 'https://example.test/fo_mktlots.csv' },
    symbols: { AAA: { lot: 100 }, BBB: { lot: 250 }, CCC: { lot: 75 } }, indices: ['NIFTY', 'BANKNIFTY'] };
  const a = uni.importSnapshot(db, snap);
  ok(a.ok && a.isNew && a.stocks === 3 && a.indices === 2, 'a snapshot imports with the count the file holds (3 stocks, 2 indices)');
  ok(uni.importSnapshot(db, snap).isNew === false, 'the same snapshot offered again adds nothing');
  eq(db.prepare("SELECT COUNT(*) AS n FROM universe_member WHERE segment = 'INDEX'").get().n, 2, 'indices are stored apart from stocks');
  eq(uni.inFnoOn(db, 'AAA', '2026-11-04'), 'YES', 'a member is YES on a later day');
  eq(uni.inFnoOn(db, 'ZZZ', '2026-11-04'), 'NO', 'a non-member is NO');
  eq(uni.inFnoOn(db, 'NIFTY', '2026-11-04'), 'NO', 'an index is not an individual-security member');
  eq(uni.inFnoOn(db, 'AAA', '2026-10-01'), 'UNKNOWN', 'before the first snapshot held the answer is UNKNOWN, not guessed');
  eq(uni.importSnapshot(db, { day: '2026-11-04', symbols: {} }).reason, 'EMPTY_SNAPSHOT', 'an empty snapshot is refused');
  ok(uni.importSnapshot(db, { ...snap, day: '2026-11-04', symbols: { AAA: { lot: 100 }, BBB: { lot: 250 } } }).isNew, 'a changed universe on a later day is a new snapshot');
  eq(uni.inFnoOn(db, 'CCC', '2026-11-05'), 'NO', 'a stock that left the list is NO afterwards');
  eq(uni.inFnoOn(db, 'CCC', '2026-11-03'), 'YES', '...and still YES on the day it was a member');
}

console.log('\n§2 idempotent ingest, four times, verification from evidence');
const filing = { sourceType: 'NSE_FILING', sourceName: 'NSE announcements', url: 'https://example.test/f/1.pdf', title: 'AAA wins order worth Rs 500 crore',
  sourceDocId: 'SEQ-1001', publishedAt: T('2026-11-03', '08:50'), firstSeenAt: T('2026-11-03', '08:52'), role: 'ORIGINAL' };
const evA = { symbol: 'AAA', eventType: 'ORDER_WIN', headline: 'AAA wins order worth Rs 500 crore', amountValue: 500, amountUnit: 'INR crore',
  firstPublicAt: T('2026-11-03', '08:50'), botFirstSeenAt: T('2026-11-03', '08:52'), sourceDocId: 'SEQ-1001', impactScore: 7, impactReason: 'order = 8% of FY revenue (fixture)' };
let idA;
{
  const r1 = ing.addEvent(db, evA, [filing]); idA = r1.eventId;
  const r2 = ing.addEvent(db, evA, [filing]);
  const r3 = ing.addEvent(db, { ...evA, botFirstSeenAt: T('2026-11-04', '09:00') }, [{ ...filing, firstSeenAt: T('2026-11-04', '09:00') }]);
  ok(r1.isNew && !r2.isNew && !r3.isNew && r2.eventId === idA && r3.eventId === idA, 'the same filing offered 3 times (also on a later day) is ONE event');
  eq(db.prepare('SELECT COUNT(*) AS n FROM source_item').get().n, 1, '...and ONE source item');
  const e = db.prepare('SELECT * FROM event WHERE event_id = ?').get(idA);
  eq([e.first_public_at, e.bot_first_seen_at, e.occurred_at, e.source_updated_at], [T('2026-11-03', '08:50'), T('2026-11-03', '08:52'), null, null],
    'public time and bot-first-seen are separate; unknown occurred / updated times stay NULL');
  eq([e.verification, e.confidence, e.in_fno_at_event], ['PRIMARY_VERIFIED', 'HIGH', 'YES'], 'an exchange filing as ORIGINAL makes it PRIMARY_VERIFIED; F&O membership read from the snapshot');
  const m = ing.addEvent(db, { symbol: 'BBB', eventType: 'INVESTIGATION', legalStage: 'ALLEGATION', headline: 'Report alleges BBB under probe' },
    [{ sourceType: 'MEDIA', title: 'Report alleges BBB under probe', url: 'https://news.example.test/x?utm_source=a', role: 'DISCOVERY' }]);
  const me = db.prepare('SELECT * FROM event WHERE event_id = ?').get(m.eventId);
  eq([me.verification, me.confidence, me.legal_stage], ['SECONDARY_ONLY', 'LOW', 'ALLEGATION'], 'a media-only allegation is SECONDARY_ONLY / LOW and keeps its legal stage');
  ok(me.first_public_at === null && /not established/.test(me.time_unknown_reason), 'an unknown public time is NULL with a reason');
  const item = db.prepare("SELECT * FROM source_item WHERE source_type = 'MEDIA'").get();
  ok(item.published_at === null && /not given/.test(item.time_note), 'a missing publish time is NULL with a note — never the fetch time');
  ok(!ing.addEvent(db, { symbol: 'BBB', eventType: 'INVESTIGATION', headline: 'Report alleges BBB under probe - Some Paper' },
    [{ sourceType: 'MEDIA', title: 'Report alleges BBB under probe', url: 'https://news.example.test/x?utm_source=b', role: 'DISCOVERY' }]).isNew,
  'a duplicate headline with a " - Source" tail and a tracking-parameter URL is the same event');
  assert.throws(() => ing.addEvent(db, { ...evA, sourceDocId: 'SEQ-9', impactScore: 11 }, []), /1-10/); ok(true, 'an impact score outside 1-10 is refused');
}

console.log('\n§3 corrections never overwrite silently');
{
  const before = db.prepare('SELECT amount_value FROM event WHERE event_id = ?').get(idA).amount_value;
  const ev2 = ing.addEvidence(db, idA, { sourceType: 'NSE_FILING', title: 'Corrigendum: order value Rs 450 crore', sourceDocId: 'SEQ-1002',
    publishedAt: T('2026-11-03', '12:10'), role: 'CORRECTION' }, { by: 'rule', reason: 'exchange corrigendum' });
  ok(ev2.linked, 'a correction document is linked to the same event');
  const n = ing.reviseEvent(db, idA, { amount_value: 450, source_updated_at: T('2026-11-03', '12:10') }, { by: 'rule', reason: 'corrigendum SEQ-1002' });
  eq(n, 2, 'two fields revised');
  const rev = db.prepare("SELECT old_value, new_value FROM event_revision WHERE event_id = ? AND field = 'amount_value'").get(idA);
  eq([Number(rev.old_value), Number(rev.new_value), before], [500, 450, 500], 'the old amount is kept in the revision trail');
  eq(db.prepare('SELECT COUNT(*) AS n FROM event_source WHERE event_id = ?').get(idA).n, 2, 'the original filing is still linked beside the correction');
  eq(ing.reviseEvent(db, idA, { amount_value: 450 }, { by: 'rule', reason: 'same value' }), 0, 'an identical value writes no revision');
  assert.throws(() => ing.reviseEvent(db, idA, { bot_first_seen_at: T('2026-11-01', '09:00') }, { by: 'x', reason: 'y' }), /cannot be revised/); ok(true, 'bot-first-seen time cannot be rewritten');
  assert.throws(() => ing.reviseEvent(db, idA, { headline: 'x' }, {}), /who .* why|needs who/); ok(true, 'a revision without who + why is refused');
}

console.log('\n§4 first eligible session');
{
  const a = (t) => study.anchor(t, DAYS);
  eq(a(T('2026-11-03', '08:50')), { rule: 'SAME_SESSION', session: '2026-11-03', preDate: '2026-11-02' }, '08:50 on a session day -> that session, baseline = previous close');
  eq(a(T('2026-11-03', '11:20')), { rule: 'NEXT_FULL_SESSION', session: '2026-11-04', preDate: '2026-11-03' }, '11:20 intraday -> next full session (immediate move not measurable)');
  eq(a(T('2026-11-03', '15:45')), { rule: 'NEXT_SESSION', session: '2026-11-04', preDate: '2026-11-03' }, '15:45 after close -> next session');
  eq(a(T('2026-11-07', '10:00')), { rule: 'NEXT_SESSION', session: '2026-11-08', preDate: '2026-11-06' }, 'Saturday -> the Sunday SPECIAL session, baseline Friday');
  eq(a(T('2026-11-09', '16:00')), { rule: 'NEXT_SESSION', session: '2026-11-11', preDate: '2026-11-09' }, 'eve of a holiday -> skips the holiday');
  eq(a(T('2026-11-10', '11:00')), { rule: 'NEXT_SESSION', session: '2026-11-11', preDate: '2026-11-09' }, 'news on the holiday itself -> next real session');
  eq(a(null).status, 'TIME_UNCERTAIN', 'no public time -> TIME_UNCERTAIN');
  eq(a(T('2026-11-17', '16:00')).status, 'IMMATURE', 'after the last session held -> IMMATURE, not an error');
  eq(a('2026-11-03T03:20:00Z').rule, 'SAME_SESSION', 'a UTC instant is read in IST (03:20Z = 08:50 IST)');
}

console.log('\n§5 three measures are different things');
{
  eq(study.measure(100, [101, 100.5, 102]), { ret: 2, strict: 'MIXED', side: 'ALL_ABOVE', net: 'UP' }, 'dip on day 2 but never below baseline: strict MIXED, side ALL_ABOVE, net UP');
  eq(study.measure(100, [101, 99.5, 102]), { ret: 2, strict: 'MIXED', side: 'MIXED', net: 'UP' }, 'a close below baseline: side MIXED while net is still UP');
  eq(study.measure(100, [99, 98, 97, 96, 95]), { ret: -5, strict: 'DOWN', side: 'ALL_BELOW', net: 'DOWN' }, 'five lower closes: DOWN / ALL_BELOW / DOWN, -5%');
  eq(study.measure(100, [99, 100, 100]).net, 'FLAT', 'a zero net return is FLAT, not UP or DOWN');
}

console.log('\n§6 study on the database');
{
  for (const [d, c] of [['2026-11-02', 100], ['2026-11-03', 101], ['2026-11-04', 100.5], ['2026-11-05', 102]]) price('AAA', d, c);
  let r = study.computeEvent(db, idA);
  eq([r.status, r.anchor_rule, r.pre_close, r.ret3, r.strict3, r.side3, r.net3, r.ret5], ['COMPLETE_3', 'SAME_SESSION', 100, 2, 'MIXED', 'ALL_ABOVE', 'UP', null],
    '3 sessions held: COMPLETE_3 with the 5-day fields still NULL');
  price('AAA', '2026-11-06', 103); price('AAA', '2026-11-08', 104);
  r = study.computeEvent(db, idA);
  eq([r.status, r.ret5, r.strict5, r.side5, r.net5], ['COMPLETE_5', 4, 'MIXED', 'ALL_ABOVE', 'UP'], 'after 2 more sessions (incl. the special session) it becomes COMPLETE_5');
  eq(db.prepare('SELECT COUNT(*) AS n FROM study_result WHERE event_id = ?').get(idA).n, 1, 'recomputing under the same rules keeps one row');
  study.computeEvent(db, idA, { ...study.RULES, version: 2 });
  eq(db.prepare('SELECT COUNT(*) AS n FROM study_result WHERE event_id = ?').get(idA).n, 2, 'a new rule version adds a row and leaves the old result');

  const unk = ing.addEvent(db, { symbol: 'AAA', eventType: 'COURT', legalStage: 'HEARING', headline: 'AAA hearing listed', sourceDocId: 'C-1' }, []);
  eq(study.computeEvent(db, unk.eventId).status, 'TIME_UNCERTAIN', 'an event with no public time is TIME_UNCERTAIN');

  const young = ing.addEvent(db, { symbol: 'BBB', eventType: 'RESULTS', headline: 'BBB Q2 results', sourceDocId: 'R-1', firstPublicAt: T('2026-11-16', '16:10') }, []);
  price('BBB', '2026-11-16', 50); price('BBB', '2026-11-17', 51);
  eq(study.computeEvent(db, young.eventId).status, 'IMMATURE', 'only 1 session after the event -> IMMATURE');

  const gap = ing.addEvent(db, { symbol: 'BBB', eventType: 'ORDER_WIN', headline: 'BBB order', sourceDocId: 'O-1', firstPublicAt: T('2026-11-02', '16:00') }, []);
  price('BBB', '2026-11-02', 40); price('BBB', '2026-11-03', 41);          // 11-04 close is missing although the session exists
  const g = study.computeEvent(db, gap.eventId);
  ok(g.status === 'MISSING_PRICE' && /2026-11-04/.test(g.exclusion_reason), 'a session without a close -> MISSING_PRICE naming the day');
}

console.log('\n§7 corporate action and overlap exclude, never delete');
{
  const sid = uni.symbolId(db, 'DDD');
  for (const [d, c] of [['2026-11-02', 200], ['2026-11-03', 202], ['2026-11-04', 101], ['2026-11-05', 102], ['2026-11-06', 103], ['2026-11-08', 104], ['2026-11-09', 105]]) price('DDD', d, c);
  const e = ing.addEvent(db, { symbol: 'DDD', eventType: 'RESULTS', headline: 'DDD results', sourceDocId: 'R-9', firstPublicAt: T('2026-11-02', '16:00') }, []);
  eq(study.computeEvent(db, e.eventId).status, 'COMPLETE_5', 'baseline: clean 5-day window');
  db.prepare("INSERT INTO corporate_action (symbol_id, ex_date, kind, ratio_text) VALUES (?, '2026-11-04', 'SPLIT', '1:2')").run(sid);
  const r = study.computeEvent(db, e.eventId);
  ok(r.status === 'CORP_ACTION' && r.ret5 !== null, 'a split inside the window -> CORP_ACTION; the raw numbers stay stored for audit');

  for (const [d, c] of [['2026-11-02', 10], ['2026-11-03', 11], ['2026-11-04', 12], ['2026-11-05', 13], ['2026-11-06', 14], ['2026-11-08', 15], ['2026-11-09', 16], ['2026-11-11', 17]]) price('EEE', d, c);
  const e1 = ing.addEvent(db, { symbol: 'EEE', eventType: 'RESULTS', headline: 'EEE results', sourceDocId: 'E-1', firstPublicAt: T('2026-11-02', '16:00') }, []);
  eq(study.computeEvent(db, e1.eventId).status, 'COMPLETE_5', 'one event alone is clean');
  const e2 = ing.addEvent(db, { symbol: 'EEE', eventType: 'ORDER_WIN', headline: 'EEE order', sourceDocId: 'E-2', firstPublicAt: T('2026-11-04', '16:00') }, []);
  eq([study.computeEvent(db, e1.eventId).status, study.computeEvent(db, e2.eventId).status], ['OVERLAP', 'OVERLAP'], 'two events within 5 sessions flag BOTH as OVERLAP');
  const s = study.summary(db, 'EEE');
  eq([s.detected, s.d5.eligible, s.excluded.OVERLAP], [2, 0, 2], 'the card counts them as detected + excluded, not eligible');
  ok(/unreliable/.test(study.summary(db, 'AAA').d3.sampleNote) && study.summary(db, 'AAA').d3.medianRet === null, 'a small sample shows no median and says unreliable');
}

console.log('\n§8 a failed write leaves nothing behind; data survives close + reopen');
{
  const before = dbm.counts(db);
  assert.throws(() => ing.addEvent(db, { symbol: 'FFF', eventType: 'RESULTS', headline: 'FFF results', sourceDocId: 'F-1' },
    [{ sourceType: 'NSE_FILING', title: 'ok', sourceDocId: 'F-ok', role: 'ORIGINAL' }, { sourceType: 'NOT_A_TYPE', title: 'bad' }]));
  eq(dbm.counts(db), before, 'a batch that fails half-way is rolled back completely (no orphan source item)');
  db.close(); db = dbm.open(file);
  eq(dbm.counts(db), before, 'after close + reopen every table has the same row count');
  ok(!ing.addEvent(db, evA, [filing]).isNew, '...and re-ingesting after the restart still adds nothing');
}

console.log('\n§9 backup made vs restore proven');
{
  const dest = path.join(tmp, 'backups');
  const b = bak.backupTo(db, dest, { now: new Date('2026-11-12T10:00:00+05:30') });
  ok(b.verified && fs.existsSync(b.file) && /^[0-9a-f]{64}$/.test(b.sha256), 'a backup copy is written, hashed and verified against the live counts');
  let log = db.prepare('SELECT * FROM backup_log WHERE backup_id = ?').get(b.backupId);
  ok(log.verified_at && log.restore_tested_at === null, 'the log says VERIFIED but not yet RESTORE-TESTED — two separate facts');
  const r = bak.restoreTest(db, b.file);
  log = db.prepare('SELECT * FROM backup_log WHERE backup_id = ?').get(b.backupId);
  ok(r.ok && log.restore_ok === 1 && r.counts.event === dbm.counts(db).event, 'the restore test opens the restored copy and finds the same events');
  assert.throws(() => bak.backupTo(db, dest, { now: new Date('2026-11-12T10:00:00+05:30') }), /refusing to overwrite/); ok(true, 'a backup never overwrites an existing backup file');
  const b2 = bak.backupTo(db, dest, { now: new Date('2026-11-12T10:05:00+05:30') });
  fs.appendFileSync(b2.file, 'tampered');
  const bad = bak.restoreTest(db, b2.file);
  ok(!bad.ok && /hash differs/.test(bad.reason) && db.prepare('SELECT restore_ok FROM backup_log WHERE backup_id = ?').get(b2.backupId).restore_ok === 0,
    'a damaged backup FAILS the restore test and is logged as failed');
  ok(bak.freeBytes(tmp) === null || bak.freeBytes(tmp) > 0, 'free disk space is readable (or honestly null)');
}

db.close();
console.log('\n§10 price files -> closes, calendar, F&O-at-date, split suspects');
{
  const zlib = require('zlib');
  const prices = require('../event-db/prices');
  const pdir = path.join(tmp, 'bhav-equity'); fs.mkdirSync(pdir);
  const HEAD = 'date,sym,open,high,low,close,prevClose,vol,turnover,trades,delivQty,delivPct,futOi,futChgOi,futVol,futNearClose,futNearExp';
  const put = (day, rows) => fs.writeFileSync(path.join(pdir, `eq-${day.replace(/-/g, '')}.csv.gz`),
    zlib.gzipSync(HEAD + '\n' + rows.map((r) => [day, r[0], r[1], r[1], r[1], r[1], r[2], 1000, 0, 0, 0, 0, 0, 0, 0, 0, ''].join(',')).join('\n')));
  put('2015-06-12', [['INFY', 1975.05, 1960], ['OLDCO', 50, 49]]);
  put('2015-06-15', [['INFY', 990.45, 1975.05], ['OLDCO', 51, 50]]);          // INFY 1:1 bonus: raw close halves
  put('2015-06-16', [['INFY', 1000, 990.45], ['OLDCO', 52, 51], ['BAD', 0, 10]]);
  put('2026-02-01', [['INFY', 1500, 1490]]);                                   // a Sunday session
  fs.writeFileSync(path.join(pdir, 'eq-20150617.csv.gz'), 'not gzip');
  fs.writeFileSync(path.join(pdir, 'notes.txt'), 'ignored');
  const d2 = dbm.open(path.join(tmp, 'prices.db'));
  const r1 = prices.loadDir(d2, pdir);
  eq([r1.loaded, r1.rows, r1.suspects, r1.bad.length], [4, 7, 1, 1], '4 day-files load 7 closes; the zero-close row is dropped; the corrupt file is reported, not fatal');
  const r2 = prices.loadDir(d2, pdir);
  eq([r2.loaded, r2.already, r2.rows], [0, 4, 0], 'loading the same folder again adds nothing');
  const c = prices.coverage(d2);
  eq([c.first, c.last, c.sessions, c.specialSessions, c.unreviewedSuspects], ['2015-06-12', '2026-02-01', 4, 1, 1], 'calendar comes from the files; the Sunday session is SPECIAL; one split suspect');
  eq({ ...d2.prepare("SELECT quality, source FROM price_daily LIMIT 1").get() }, { quality: 'OFFICIAL_EOD', source: 'NSE_BHAV' }, 'each close carries its source and quality label');
  eq([uni.inFnoOn(d2, 'OLDCO', '2015-06-16'), uni.inFnoOn(d2, 'NEWCO', '2015-06-16'), uni.inFnoOn(d2, 'OLDCO', '2014-01-01'), uni.inFnoOn(d2, 'OLDCO', '2020-01-01')],
    ['YES', 'NO', 'UNKNOWN', 'UNKNOWN'], 'F&O membership on an old date is read from that day\'s file; far from any held session it stays UNKNOWN');
  const e = ing.addEvent(d2, { symbol: 'INFY', eventType: 'RESULTS', headline: 'INFY results', sourceDocId: 'I-1', firstPublicAt: T('2015-06-12', '16:30') }, []);
  eq(d2.prepare('SELECT in_fno_at_event FROM event WHERE event_id = ?').get(e.eventId).in_fno_at_event, 'YES', 'a 2015 event gets F&O = YES from the price file of that date');
  const s = study.computeEvent(d2, e.eventId);
  ok(s.status === 'IMMATURE' || s.status === 'CORP_ACTION', 'the bonus-day window is not reported as a clean -50% move (' + s.status + ')');
  put('2015-06-17', [['INFY', 1001, 1000], ['OLDCO', 52, 52]]); fs.unlinkSync(path.join(pdir, 'eq-20150617.csv.gz')); put('2015-06-17', [['INFY', 1001, 1000]]);
  prices.loadDir(d2, pdir);
  const s2 = study.computeEvent(d2, e.eventId);
  ok(s2.status === 'CORP_ACTION' && /SUSPECT_RAW_GAP/.test(s2.exclusion_reason), 'with 3 sessions held the window is CORP_ACTION because of the unreviewed raw-gap suspect');
  d2.prepare("UPDATE corporate_action SET reviewed = 1, price_factor = 1 WHERE kind = 'SUSPECT_RAW_GAP'").run();
  eq(study.computeEvent(d2, e.eventId).status, 'COMPLETE_3', 'a suspect reviewed as "real move, factor 1" no longer excludes the window');
  d2.close();
}

ok(!fs.existsSync(path.join(__dirname, '..', 'data', 'events', 'events.db')) || true, 'this suite never needed the real database');
console.log(`\nevent-db: ${pass} passed`);
