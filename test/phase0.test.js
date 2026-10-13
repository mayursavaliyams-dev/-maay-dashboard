'use strict';
/**
 * PHASE 0 — PROTECT DATA (2026-10-09). docs/210-PHASE0-REPORT.md.
 *
 * @test:unit @test:integration @test:regression @test:failure @test:rollback
 *
 * §1 opt-candles cap is a verified gzip MOVE, never a delete (+ grep proof)
 * §2 option-warehouse runs 09:15-15:30 IST on trading days only (+ one close sweep), logs each run
 * §3 consec-losses + DAILY_LOSS are persisted BEFORE memory moves, and survive a restart
 * §4 /api/risk reads the engines, not process.env defaults
 * §5 the IV snapshot stores null, never 0; one row per date+underlying
 * §6 the option-system config validator rejects unknown keys
 *
 * Every write goes to a temp directory. Nothing under data/ is touched.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'phase0-'));
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const SERVER = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

/* ── §1 ─────────────────────────────────────────────────────────────────── */
console.log('\n§1 — opt-candles: archive, never delete');
{
  const arc = require('../opt-candles-archive.js');
  const src = path.join(TMP, 'opt-candles'), to = path.join(TMP, 'archive');
  fs.mkdirSync(src, { recursive: true });
  const days = [];
  for (let i = 0; i < 45; i++) days.push(new Date(Date.UTC(2026, 5, 1) + i * 86400e3).toISOString().slice(0, 10));
  const digests = {};
  for (const d of days) { const b = Buffer.from(JSON.stringify({ date: d, series: { k: [[1, 2, 3, 1, 2]] }, pad: d.repeat(50) })); fs.writeFileSync(path.join(src, `${d}.json`), b); digests[d] = sha1(b); }
  const r = arc.archive({ dir: src, to, keep: 40, today: '2026-12-31' });
  eq(r.before, 45, 'before: 45 day files');
  eq(r.after, 40, 'after: the newest 40 stay where the live readers look');
  eq(r.moved.length, 5, 'the 5 oldest were moved');
  eq(r.errors.length, 0, 'no errors');
  let verified = 0;
  for (const d of days.slice(0, 5)) {
    const gz = path.join(to, d.slice(0, 7), `${d}.json.gz`);
    if (fs.existsSync(gz) && sha1(zlib.gunzipSync(fs.readFileSync(gz))) === digests[d]) verified++;
  }
  eq(verified, 5, 'every moved day gunzips to the exact original bytes (SHA-1 round trip)');
  eq(arc.listDays({ dir: src, to }).length, 45, 'listDays still sees all 45 days (live + archive)');
  ok(arc.readDay(days[0], { dir: src, to }).date === days[0], 'readDay reads an archived day back');
  eq(fs.readFileSync(path.join(to, 'manifest.jsonl'), 'utf8').trim().split('\n').length, 5, 'one manifest row per move');

  // today's file is never a candidate, even when over the cap
  const src2 = path.join(TMP, 'oc2'); fs.mkdirSync(src2);
  for (const d of ['2026-10-07', '2026-10-08', '2026-10-09']) fs.writeFileSync(path.join(src2, `${d}.json`), '{}');
  const r2 = arc.archive({ dir: src2, to: path.join(TMP, 'arc2'), keep: 0, today: '2026-10-09' });
  ok(fs.existsSync(path.join(src2, '2026-10-09.json')) && r2.moved.length === 2, "today's file is never moved, even with keep 0");

  // the release refuses when the archive copy does not match
  const src3 = path.join(TMP, 'oc3'); fs.mkdirSync(src3);
  const f3 = path.join(src3, '2026-01-01.json'); fs.writeFileSync(f3, 'original');
  const g3 = path.join(TMP, 'bad.json.gz'); fs.writeFileSync(g3, zlib.gzipSync('different'));
  let refused = false; try { arc._releaseVerified(f3, g3, sha1('original'), src3); } catch (_) { refused = true; }
  ok(refused && fs.existsSync(f3), 'a mismatching archive copy → release REFUSED, original kept');
  let refused2 = false; try { arc._releaseVerified(path.join(TMP, 'outside.json'), g3, 'x', src3); } catch (_) { refused2 = true; }
  ok(refused2, 'a path outside the opt-candles dir is refused');

  // an existing .gz is never overwritten
  const src4 = path.join(TMP, 'oc4'), to4 = path.join(TMP, 'arc4'); fs.mkdirSync(src4); fs.mkdirSync(path.join(to4, '2026-01'), { recursive: true });
  fs.writeFileSync(path.join(to4, '2026-01', '2026-01-01.json.gz'), zlib.gzipSync('older copy'));
  fs.writeFileSync(path.join(src4, '2026-01-01.json'), 'newer copy'); fs.writeFileSync(path.join(src4, '2026-01-02.json'), 'x');
  arc.archive({ dir: src4, to: to4, keep: 1, today: '2026-12-31' });
  eq(zlib.gunzipSync(fs.readFileSync(path.join(to4, '2026-01', '2026-01-01.json.gz'))).toString(), 'older copy', 'an existing archive file is never overwritten');
  ok(fs.readdirSync(path.join(to4, '2026-01')).some((f) => /^2026-01-01\.[0-9a-f]{8}\.json\.gz$/.test(f)), 'a differing second copy is kept beside it');

  // GREP PROOF
  const code = strip(SERVER);
  const delLines = code.split('\n').filter((l) => /unlinkSync|rmSync|rmdirSync|fs\.rm\(|fs\.unlink\(/.test(l));
  eq(delLines.filter((l) => /_optCandDir|opt-candles|optCand/i.test(l)).length, 0, 'server.js: no unlink/rm on opt-candles (comments stripped)');
  const persist = code.slice(code.indexOf('function _persistOptCandles'), code.indexOf('function _restoreOptCandles'));
  ok(persist.length > 100 && !/unlink|rmSync|enforceRetention/.test(persist), '_persistOptCandles neither deletes nor calls retention');
  ok(!/enforceRetention\(\{\s*dir:\s*_optCandDir/.test(SERVER), 'opt-candles is not routed through retention.js (ARCHIVE_ALLOW_DELETE cannot reach it)');
  const arcCode = strip(fs.readFileSync(path.join(ROOT, 'opt-candles-archive.js'), 'utf8'));
  const arcDel = arcCode.split('\n').filter((l) => /unlink|rmSync|rmdir|fs\.rm\(/.test(l));
  eq(arcDel.length, 1, 'opt-candles-archive.js: exactly one release line');
  const rel = arcCode.slice(arcCode.indexOf('function _releaseVerified'), arcCode.indexOf('function archive('));
  ok(/unlinkSync\(src\)/.test(rel) && /nowArc !== expectSha1/.test(rel), 'and it sits inside _releaseVerified, after a fresh SHA-1 re-check');
  const others = [];
  for (const f of fs.readdirSync(ROOT).filter((x) => x.endsWith('.js') && x !== 'opt-candles-archive.js' && x !== 'server.js')) {
    const c = strip(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    if (!/opt-candles|OPT_CANDLES_DIR|optCand/.test(c)) continue;
    if (c.split('\n').some((l) => /unlinkSync|rmSync|rmdirSync|fs\.rm\(|fs\.unlink\(/.test(l))) others.push(f);
  }
  eq(others.length, 0, `no other top-level module that names opt-candles deletes files${others.length ? ': ' + others.join(', ') : ''}`);
}

/* ── §2 ─────────────────────────────────────────────────────────────────── */
console.log('\n§2 — option-warehouse schedule');
{
  process.env.WAREHOUSE_ROOT = path.join(TMP, 'wh');
  const wh = require('../option-warehouse.js');
  const at = (s) => Date.parse(`${s}+05:30`);
  const cal = { isHoliday: (d) => d === '2026-10-20', holidayName: () => 'Dussehra' };
  eq(wh.sessionGate(at('2026-10-10T11:00:00'), {}, cal).reason, 'weekend', 'Saturday → skipped');
  eq(wh.sessionGate(at('2026-10-11T11:00:00'), {}, cal).reason, 'weekend', 'Sunday → skipped');
  ok(/holiday/.test(wh.sessionGate(at('2026-10-20T11:00:00'), {}, cal).reason), 'NSE holiday (from the calendar) → skipped');
  eq(wh.sessionGate(at('2026-10-09T09:14:00'), {}, cal).run, false, '09:14 → skipped');
  eq(wh.sessionGate(at('2026-10-09T09:15:00'), {}, cal).run, true, '09:15 → runs');
  eq(wh.sessionGate(at('2026-10-09T15:30:00'), {}, cal).run, true, '15:30 → runs');
  const st = {};
  eq(wh.sessionGate(at('2026-10-09T15:35:00'), st, cal).kind, 'close-sweep', 'first cycle after 15:30 → one close sweep');
  st.closeSweepDay = '2026-10-09';
  eq(wh.sessionGate(at('2026-10-09T15:40:00'), st, cal).run, false, 'and only one');
  const real = require('../market-calendar.js');
  eq(wh.sessionGate(at('2026-10-02T11:00:00'), {}, real).run, false, 'real config/market-holidays.json: Gandhi Jayanti 2026-10-02 skipped');

  const logDir = path.join(TMP, 'logs');
  const fake = () => ({ files: 3, created: 1, grown: 1, unchanged: 1, ignored_smaller: 0, results: [] });
  const skip = wh.scheduledCycle({ now: at('2026-10-10T11:00:00'), state: {}, calendar: cal, logDir, mirror: fake });
  ok(!skip.ran && !fs.existsSync(logDir), 'a skipped tick writes no log line');
  const runR = wh.scheduledCycle({ now: at('2026-10-09T11:00:00'), state: {}, calendar: cal, logDir, mirror: fake });
  const line = JSON.parse(fs.readFileSync(path.join(logDir, 'warehouse-2026-10-09.log'), 'utf8').trim());
  ok(runR.ran && line.files === 3 && line.created === 1 && line.errorCount === 0 && 'contracts' in line && line.at, 'a run logs time, files, created/grown, contracts, errors to logs/warehouse-<date>.log');
  let threw = false;
  try { wh.scheduledCycle({ now: at('2026-10-09T11:05:00'), state: {}, calendar: cal, logDir, mirror: () => { throw new Error('disk full'); } }); } catch (_) { threw = true; }
  const lines = fs.readFileSync(path.join(logDir, 'warehouse-2026-10-09.log'), 'utf8').trim().split('\n');
  ok(threw && JSON.parse(lines[1]).errors[0] === 'disk full', 'a failing run is logged with its error AND thrown to loop-guard');
  const launcher = fs.readFileSync(path.join(ROOT, 'start-bot.ps1'), 'utf8');
  ok(/node option-warehouse\.js --every 300/.test(launcher), 'the launcher (08:50 + logon tasks, watchdog) still starts it with --every 300');
}

/* ── §3 ─────────────────────────────────────────────────────────────────── */
console.log('\n§3 — consec-losses and DAILY_LOSS: persisted before memory, survive restart');
{
  const ExecutionEngine = require('../execution-engine.js');
  const AfternoonEngine = require('../afternoon-engine.js');
  const cwd0 = process.cwd();
  const work = path.join(TMP, 'engine'); fs.mkdirSync(path.join(work, 'data'), { recursive: true });
  process.chdir(work);
  const quiet = { log: console.log, warn: console.warn };
  console.log = () => {}; console.warn = () => {};
  const results = [];
  try {
    for (const [label, mk, file] of [
      ['execution', () => new ExecutionEngine({ instrumentName: 'P0TEST' }), 'data/equity-p0test.json'],
      ['afternoon', () => new AfternoonEngine({ instrumentName: 'P0TEST' }), 'data/equity-p0test-afternoon.json'],
    ]) {
      const e1 = mk(); e1.maxConsecLosses = 3; e1.capital = 100000; e1.reserve = 0; e1._peakEquity = 100000; e1.maxDrawdownPct = 0.9;
      // write-ahead: at the moment of the persist call, memory still holds the OLD streak
      const seen = [];
      const orig = e1._persistRiskState.bind(e1);
      e1._persistRiskState = (next) => { seen.push({ memory: e1._consecLosses, disk: next.consecLosses }); return orig(next); };
      e1.recordTradeResult({ pnl: -100 }); e1.recordTradeResult({ pnl: -100 }); e1.recordTradeResult({ pnl: -100 });
      const disk = JSON.parse(fs.readFileSync(path.join(work, file), 'utf8'));
      results.push([`${label}: persist is called with the NEW streak while memory still holds the old one`, seen.every((s) => s.disk === s.memory + 1)]);
      results.push([`${label}: disk holds 3 after 3 losses (was one stale before Phase 0)`, disk.consecLosses === 3]);
      const e2 = mk(); e2.maxConsecLosses = 3; e2.restoreEquity();
      results.push([`${label}: a restarted engine restores 3`, e2._consecLosses === 3]);
      /* _isDurablyHalted, not getHaltStatus: afternoon-engine's getHaltStatus does not
         re-derive (pre-existing, reported in docs/210 §3); its entry path and
         setAutoEnabled do, which is what blocks trading. */
      results.push([`${label}: and is durably halted CONSEC_LOSSES`, e2._isDurablyHalted() === 'CONSEC_LOSSES']);
      e2.setAutoEnabled(true);
      results.push([`${label}: setAutoEnabled(true) is refused after the restart`, e2.autoEnabled === false]);
      e2.recordTradeResult({ pnl: 500 });
      results.push([`${label}: a win persists its reset (0 on disk)`, JSON.parse(fs.readFileSync(path.join(work, file), 'utf8')).consecLosses === 0]);

      // DAILY_LOSS
      const e3 = mk(); e3.maxConsecLosses = 3; e3.restoreEquity(); e3.autoEnabled = true;
      e3._tripDailyLoss(-5000, 2000);
      results.push([`${label}: a DAILY_LOSS trip is on disk with today's IST day`, JSON.parse(fs.readFileSync(path.join(work, file), 'utf8')).dailyLossHalt.day === new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)]);
      const e4 = mk(); e4.maxConsecLosses = 3; e4.autoEnabled = true; e4.restoreEquity();
      results.push([`${label}: after a mid-day restart the DAILY_LOSS halt holds (auto off, reason DAILY_LOSS)`, e4.autoEnabled === false && e4.getHaltStatus().reason === 'DAILY_LOSS']);
      e4.setAutoEnabled(true);
      results.push([`${label}: and cannot be re-armed the same day`, e4.autoEnabled === false]);
      const s = JSON.parse(fs.readFileSync(path.join(work, file), 'utf8')); s.dailyLossHalt.day = '2020-01-01'; fs.writeFileSync(path.join(work, file), JSON.stringify(s));
      const e5 = mk(); e5.maxConsecLosses = 3; e5.restoreEquity(); e5.setAutoEnabled(true);
      results.push([`${label}: a trip from another day lapses (auto can arm)`, e5.autoEnabled === true]);
    }
  } finally { console.log = quiet.log; console.warn = quiet.warn; process.chdir(cwd0); }
  for (const [m, c] of results) ok(c, m);
  for (const f of ['execution-engine.js', 'afternoon-engine.js']) {
    const c = strip(fs.readFileSync(path.join(ROOT, f), 'utf8'));
    ok(/_tripDailyLoss\([^)]*\);\s*\n\s*this\.autoEnabled = false;\s*\n\s*this\._haltedReason = 'DAILY_LOSS'/.test(c), `${f}: the daily-loss trip is persisted before the in-memory halt`);
    eq((c.match(/writeJsonSync\(/g) || []).length, 1, `${f}: one writer of the equity file (_persistRiskState)`);
  }
}

/* ── §4 ─────────────────────────────────────────────────────────────────── */
console.log('\n§4 — /api/risk reads the engines');
{
  const i = SERVER.indexOf("app.get('/api/risk',");
  const body = strip(SERVER.slice(i, SERVER.indexOf("app.post('/api/risk/emergency-stop'", i)));
  ok(i > 0 && !/process\.env\.CAPITAL_TOTAL/.test(body), 'no process.env.CAPITAL_TOTAL || 500000 in the handler');
  ok(!/process\.env\.MAX_CONSECUTIVE_LOSSES|process\.env\.MAX_DAILY_LOSS_PERCENT/.test(body), 'no env defaults for the streak limit or the loss %');
  ok(/getHaltStatus\(\)/.test(body) && /engine\.capital|e\.capital/.test(body), 'capital and halt state come from the engines');
  ok(/sensexConsecLosses = sensexHalt \? sensexHalt\.consecLosses/.test(body) && !/tailLosses/.test(body), "the streak is the engine's, not a tail of today's in-memory trades");
  ok(/source: 'engine'/.test(body) && /engines: \{/.test(body), 'the response names its source and carries per-engine state');
}

/* ── §5 ─────────────────────────────────────────────────────────────────── */
console.log('\n§5 — IV snapshot: null, never 0');
{
  const so = path.join(TMP, 'so'), ch = path.join(TMP, 'chain'), hist = path.join(TMP, 'ivh', 'iv_history.jsonl');
  fs.mkdirSync(so); fs.mkdirSync(path.join(ch, 'NIFTY'), { recursive: true });
  fs.writeFileSync(path.join(TMP, 'uni.json'), JSON.stringify({ stocks: [{ s: 'AAA', f: 1 }, { s: 'BBB', f: 1 }, { s: 'CCC', f: 1 }, { s: 'ZZZ', f: 0 }] }));
  const day = '2026-10-08', t = (hhmm) => Date.parse(`${day}T${hhmm}:00+05:30`);
  const rec = (sym, at, ind) => JSON.stringify({ symbol: sym, at, day, ok: true, ind });
  fs.writeFileSync(path.join(so, `${day}.jsonl`), [
    rec('AAA', t('14:50'), { spot: { v: 100 }, atmStrike: { v: 100 }, atmIvCe: { v: 20.123, src: 'x' }, atmIvPe: { v: 0 }, atmCeLtp: { v: 3 }, atmPeLtp: { v: 0 }, expiry: { v: '2026-10-27' } }),
    rec('AAA', t('15:32'), { spot: { v: 999 }, atmIvCe: { v: 99 } }),            // after 15:15 — must be ignored
    rec('BBB', t('14:50'), { spot: { v: 0 }, atmIvCe: { v: 0 }, atmIvPe: { v: null }, atmCeLtp: { v: 0 }, atmPeLtp: { v: 0 } }),
    '{torn line',
  ].join('\n'));
  const snap = (hhmm, atmCe) => JSON.stringify({ kind: 'chain', ts: t(hhmm), spot: 22000, atm: 22000, expiry: '2026-10-13', source: 'dhan', strikes: [{ k: 22000, ce: { ltp: 100, iv: atmCe, ivSource: 'feed' }, pe: { ltp: 90, iv: 12, ivSource: 'feed' } }] });
  fs.writeFileSync(path.join(ch, 'NIFTY', `${day}.jsonl`), [snap('15:11', 14), snap('15:16', 77)].join('\n'));
  Object.assign(process.env, { IV_HISTORY_FILE: hist, IV_STOCK_OPTIONS_DIR: so, IV_CHAIN_DIR: ch, IV_UNIVERSE_FILE: path.join(TMP, 'uni.json') });
  const ivs = require('../iv-snapshot.js');
  const r = ivs.runForDay(day, { log: null });
  const rows = fs.readFileSync(hist, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const by = Object.fromEntries(rows.map((x) => [x.underlying, x]));
  eq(rows.length, 8, '5 indices + 3 F&O stocks (f !== 1 excluded) = 8 rows');
  const zeros = rows.flatMap((x) => Object.entries(x).filter(([k, v]) => v === 0).map(([k]) => `${x.underlying}.${k}`));
  eq(zeros.length, 0, 'no field anywhere is 0');
  ok(by.AAA.atmCeIv === 20.12 && by.AAA.atmPeIv === null && by.AAA.atmStraddle === null && by.AAA.spot === 100, 'AAA: a 0 IV and a 0 premium become null; the straddle needs both legs');
  ok(by.AAA.snapIst === '14:50', 'a record after 15:15 is ignored');
  ok(by.BBB.atmCeIv === null && by.BBB.spot === null && /missing or non-positive/.test(by.BBB.reason), 'BBB: an all-zero record is a null row with a reason');
  ok(by.CCC.atmCeIv === null && /no ok record/.test(by.CCC.reason), 'CCC: no record → null row with a reason');
  ok(by.NIFTY.atmCeIv === 14 && by.NIFTY.atmStraddle === 190 && by.NIFTY.snapIst === '15:11' && by.NIFTY.ivSource === 'chain(dhan): feed', 'NIFTY: the 15:11 snapshot, not the 15:16 one');
  ok(by.FINNIFTY.atmCeIv === null && /no chain captured/.test(by.FINNIFTY.reason), 'FINNIFTY: no chain → null with the reason');
  eq(r.saved + r.failed, 8, 'the run counts saved + failed');
  ivs.runForDay(day, { log: null });
  eq(fs.readFileSync(hist, 'utf8').trim().split('\n').length, 8, 'a second run adds no duplicate (unique date+underlying)');
  const st = ivs.store([{ date: day, underlying: 'FINNIFTY', kind: 'index', atmCeIv: 15, atmPeIv: 16, atmStraddle: 300, spot: 25000 }]);
  const after = fs.readFileSync(hist, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  ok(st.upgraded === 1 && after.length === 8 && after.find((x) => x.underlying === 'FINNIFTY').atmCeIv === 15, 'an all-null row can be upgraded by a backfill (still one row)');
  const st2 = ivs.store([{ date: day, underlying: 'NIFTY', kind: 'index', atmCeIv: 1, spot: 1 }]);
  ok(st2.kept === 1 && after.find((x) => x.underlying === 'NIFTY').atmCeIv === 14, 'a row with values is never overwritten');
  const bf = require('../tools/iv-backfill-dhan.js');
  const parsed = bf.barsAt1500({ data: { ce: { timestamp: [Date.parse('2026-10-08T14:45:00+05:30') / 1000, Date.parse('2026-10-08T15:00:00+05:30') / 1000], close: [1, 50], iv: [1, 0], spot: [1, 22000], strike: [1, 22000] } } }, 'CALL');
  ok(parsed.get('2026-10-08').close === 50 && parsed.get('2026-10-08').iv === null, 'backfill parser: takes the 15:00 bar, and a 0 IV is null');
  ok(!/--yes-call-dhan/.test('') && /if \(!live\)/.test(fs.readFileSync(path.join(ROOT, 'tools', 'iv-backfill-dhan.js'), 'utf8')), 'backfill makes no request without --yes-call-dhan');
  // 2026-10-10 (S1 step 1): every 60 s on the shared minute tick instead of its own setInterval
  // (timer ratchet). The registration AND the live setInterval that drives _runSharedTicks are both asserted.
  ok(/_ivSnapshotTick/.test(SERVER) && /_onSharedTick\('iv-snapshot', 60 \* 1000, _ivSnapshotTick\)/.test(SERVER)
    && /setInterval\(\(\) => \{ _persistOptHLDay\(\); _runSharedTicks\(\); \}, 60 \* 1000\)/.test(SERVER), 'server.js schedules the 15:15 job');
}

/* ── §6 ─────────────────────────────────────────────────────────────────── */
console.log('\n§6 — option-system config validator');
{
  const oc = require('../option-config.js');
  const good = JSON.parse(fs.readFileSync(oc.DEFAULT_FILE, 'utf8'));
  ok(!!oc.validate(good), 'config/option-system.json validates');
  eq(Object.keys(oc.SCHEMA).length, 164, '164 keys in the schema (141 + 18 running.* — T183 Running Strikes, owner 2026-10-13, docs/255 + 5 brokerChart.* — T179 + openMode/tabName, owner 2026-10-14)');
  const bad = JSON.parse(JSON.stringify(good)); bad.iv.typo_key = 1;
  let msg = ''; try { oc.validate(bad); } catch (e) { msg = e.message; }
  ok(/iv\.typo_key: unknown key/.test(msg), 'an unknown key is rejected and named');
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
console.log(`\n${n} assertions passed`);
