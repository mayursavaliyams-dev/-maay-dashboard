'use strict';
/* @test:unit @test:integration @test:failure @test:regression — T85 raw tick archive (tick-archive.js, docs/243)
 *
 *   1  the hook never throws into the feed (a broken archive: the packet is still emitted, the error is counted)
 *   2  real feed packets → rows { t, r, id, ltp, ltq, vol, oi, bid, ask }; unknown fields omitted (index: no vol)
 *   3  gzip round-trip: what was pushed is what readTicks returns; filters (seg, ids, from/to)
 *   4  hourly rotation (IST hour of receipt) and day rotation, one manifest per day
 *   5  crash: flushed rows are readable from an unclosed file; a restart never appends (-p2 file), counts carry on
 *   6  bounded queue + drop counter (queue full, backpressure, disk floor) — counted, never silent
 *   7  manifest: rows, bytes, drops, instruments, files; identical packets skipped and counted
 *   8  one writer: a second archive on the same directory writes nothing and says why (not counted as drops)
 *   9  disk guard: < 20 GB → P4 notify once an hour; < 2 GB → stop writing
 *  10  attach(): a test feed (DHAN_WS_URL not Dhan's) is not archived unless TICK_ARCHIVE_DIR is set; /api/ticks/status
 *  11  the tap is cheap: µs per packet on the live path
 * Every file goes to a temp directory; nothing touches data/ticks.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('tick-archive (T85)\n');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tick-archive-test-'));
process.env.TICK_ARCHIVE_DIR = path.join(TMP, 'shared');            // belt and braces: the shared archive never reaches data/
const TA = require('../tick-archive.js');
const { DhanTickFeed } = require('../dhan-tick-feed.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const at = (h, m, s = 0, day = '2026-10-13') => Date.parse(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);
const sec = (ms) => Math.floor(ms / 1000);

function quotePkt(segc, id, ltp, vol, ltq, lttSec) {
  const b = Buffer.alloc(50);
  b.writeUInt8(4, 0); b.writeUInt16LE(50, 1); b.writeUInt8(segc, 3); b.writeUInt32LE(id, 4);
  b.writeFloatLE(ltp, 8); b.writeUInt16LE(ltq, 12); b.writeUInt32LE(lttSec, 14); b.writeFloatLE(ltp, 18);
  b.writeUInt32LE(vol, 22); b.writeFloatLE(ltp, 34); b.writeFloatLE(0, 38); b.writeFloatLE(ltp + 1, 42); b.writeFloatLE(ltp - 1, 46);
  return b;
}
function fullPkt(segc, id, ltp, bid, ask, oi, vol, ltq, lttSec) {
  const b = Buffer.alloc(162);
  b.writeUInt8(8, 0); b.writeUInt16LE(162, 1); b.writeUInt8(segc, 3); b.writeUInt32LE(id, 4);
  b.writeFloatLE(ltp, 8); b.writeUInt16LE(ltq, 12); b.writeUInt32LE(lttSec, 14); b.writeFloatLE(ltp, 18);
  b.writeUInt32LE(vol, 22); b.writeUInt32LE(oi, 34); b.writeFloatLE(ltp - 5, 46); b.writeFloatLE(0, 50); b.writeFloatLE(ltp + 9, 54); b.writeFloatLE(ltp - 9, 58);
  for (let lv = 0; lv < 5; lv++) { const o = 62 + lv * 20; b.writeUInt32LE(750, o); b.writeUInt32LE(375, o + 4); b.writeUInt16LE(3, o + 8); b.writeUInt16LE(2, o + 10); b.writeFloatLE(bid - lv * 0.05, o + 12); b.writeFloatLE(ask + lv * 0.05, o + 16); }
  return b;
}
function tickerPkt(segc, id, ltp, lttSec) { const b = Buffer.alloc(16); b.writeUInt8(2, 0); b.writeUInt16LE(16, 1); b.writeUInt8(segc, 3); b.writeUInt32LE(id, 4); b.writeFloatLE(ltp, 8); b.writeUInt32LE(lttSec, 12); return b; }

async function collect(day, filter, dir, stats) { const out = []; for await (const r of TA.readTicks(day, filter, { dir, stats })) out.push(r); return out; }
function mk(dir, clock, extra = {}) { return new TA.TickArchive({ dir, now: () => clock.t, timer: false, diskFree: () => 150, ...extra }); }

(async () => {
  /* ── 1 the hook never throws into the feed ── */
  {
    const clock = { t: at(10, 0, 0) };
    const feed = new DhanTickFeed({ now: () => clock.t });
    const a = mk(path.join(TMP, 't1'), clock, { lock: false });
    a.push = () => { throw new Error('disk on fire'); };
    feed.tap = a.tap;
    let emitted = 0; feed.on('tick', () => emitted++);
    feed._onMessage(quotePkt(1, 2885, 1500.5, 1000, 10, sec(clock.t)));
    ok(emitted === 1 && feed.stats.packets === 1, 'a throwing archive: the packet is still emitted to the bot (tick listeners run)');
    ok(a.errors === 1 && /disk on fire/.test(a.lastError.msg) && a.lastError.where === 'tap', 'the archive error is counted and kept (status().lastError), never thrown');
    const plain = new DhanTickFeed({ now: () => clock.t }); let e2 = 0; plain.on('tick', () => e2++);
    plain._onMessage(quotePkt(1, 1, 10, 1, 1, sec(clock.t)));
    ok(e2 === 1 && plain.tap === undefined, 'a feed with no archive attached (every non-shared feed) is unchanged');
  }

  /* ── 2 + 3 rows from real packets; gzip round-trip; filters ── */
  const D2 = path.join(TMP, 't2');
  {
    const clock = { t: at(10, 15, 0) };
    const feed = new DhanTickFeed({ now: () => clock.t });
    const a = mk(D2, clock); feed.tap = a.tap; a._decideWriter();
    const lttIstAsUtc = sec(clock.t + 5.5 * 3600e3);                        // Dhan writes IST as if UTC on some segments
    feed._onMessage(Buffer.concat([
      tickerPkt(0, 13, 25010.5, lttIstAsUtc),
      quotePkt(1, 2885, 1500.5, 120000, 25, sec(clock.t - 1000)),
      fullPkt(2, 40001, 120.5, 120.25, 120.75, 456000, 98000, 75, sec(clock.t - 400)),
      fullPkt(2, 40002, 50, 80, 20, 1000, 500, 75, sec(clock.t - 400)),       // nonsense book: no bid/ask stored
    ]));
    clock.t += 250;
    feed._onMessage(fullPkt(2, 40001, 121, 120.95, 121.05, 456075, 98075, 75, sec(clock.t)));
    await a.flush(); await a.close();
    const rows = await collect('2026-10-13', {}, D2);
    ok(rows.length === 5, `5 packets → 5 rows read back (${rows.length})`);
    const idx = rows.find((r) => r.id === 13), stk = rows.find((r) => r.id === 2885), opt = rows.find((r) => r.id === 40001), bad = rows.find((r) => r.id === 40002);
    ok(idx.seg === 'IDX_I' && idx.ltp === 25010.5 && !('vol' in idx) && !('ltq' in idx) && !('oi' in idx), 'index row: ltp only — no volume, no ltq, no OI (absent, never 0)');
    ok(Math.abs(idx.t - at(10, 15, 0)) < 1000, 'index LTT written IST-as-UTC is aligned back to the real exchange time (5 h 30 m is the clock)');
    ok(stk.seg === 'NSE_EQ' && stk.ltq === 25 && stk.vol === 120000 && !('oi' in stk) && !('bid' in stk) && stk.r - stk.t === 1000, 'stock row: ltq 25, vol, t exchange ms, r receive ms (lag 1 s), no book');
    ok(opt.seg === 'NSE_FNO' && opt.oi === 456000 && opt.bid === 120.25 && opt.ask === 120.75 && opt.ltq === 75, 'option row: oi, best bid / ask, ltq from the FULL packet');
    ok(!('bid' in bad) && !('ask' in bad) && bad.oi === 1000, 'a book that failed the feed\'s sanity check is not stored (no misread bid/ask)');
    const raw = zlib.gunzipSync(fs.readFileSync(path.join(D2, '2026-10-13', 'NSE_FNO-10.jsonl.gz'))).toString().trim().split('\n').map((l) => JSON.parse(l));
    ok(raw.length === 3 && raw[0].id === 40001 && raw[2].ltp === 121, 'gzip round-trip with plain zlib.gunzipSync: 3 NSE_FNO rows in receive order');
    const f1 = await collect('2026-10-13', { seg: 'NSE_FNO', ids: [40001] }, D2);
    ok(f1.length === 2 && f1.every((r) => r.id === 40001), 'readTicks filter seg + ids');
    const f2 = await collect('2026-10-13', { from: at(10, 15, 0) + 100 }, D2);
    ok(f2.length === 1 && f2[0].ltp === 121, 'readTicks filter from (receive time)');
    const none = await collect('2026-10-14', {}, D2);
    ok(none.length === 0, 'a day with no folder yields nothing (no throw)');
  }

  /* ── 4 rotation: hour and day ── */
  const D4 = path.join(TMP, 't4');
  {
    const clock = { t: at(10, 59, 58) };
    const a = mk(D4, clock); a._decideWriter();
    const q = (ltp) => ({ last_price: ltp, ltt: sec(clock.t), at: clock.t, volume: 10 });
    a.push('NSE_EQ:1', q(100)); await a.flush();
    clock.t = at(11, 0, 1); a.push('NSE_EQ:1', q(101)); await a.flush();
    ok(a.streams.size === 1 && [...a.streams.values()][0].name === 'NSE_EQ-11.jsonl.gz', 'a new IST hour opens NSE_EQ-11 and ends NSE_EQ-10');
    clock.t = at(23, 59, 59); a.push('NSE_EQ:1', q(102)); await a.flush();
    clock.t = at(0, 0, 2, '2026-10-14'); a.push('NSE_EQ:1', q(103)); await a.flush();
    await a.close();
    const d13 = TA.dayFiles('2026-10-13', { dir: D4 }).map((f) => path.basename(f.file));
    const d14 = TA.dayFiles('2026-10-14', { dir: D4 }).map((f) => path.basename(f.file));
    ok(d13.join(',') === 'NSE_EQ-10.jsonl.gz,NSE_EQ-11.jsonl.gz,NSE_EQ-23.jsonl.gz' && d14.join(',') === 'NSE_EQ-00.jsonl.gz', `files per hour, per IST day (${d13.join(' ')} | ${d14.join(' ')})`);
    const m13 = JSON.parse(fs.readFileSync(path.join(D4, '2026-10-13', 'manifest.json'), 'utf8'));
    const m14 = JSON.parse(fs.readFileSync(path.join(D4, '2026-10-14', 'manifest.json'), 'utf8'));
    ok(m13.rows === 3 && m14.rows === 1 && Object.keys(m13.files).length === 3, 'one manifest per day: 3 rows on 13th, 1 on 14th (the midnight row went to the new day)');
    const all = (await collect('2026-10-13', {}, D4)).map((r) => r.ltp);
    ok(all.join(',') === '100,101,102', 'the day reads back in hour order');
  }

  /* ── 5 crash + restart ── */
  const D5 = path.join(TMP, 't5');
  {
    const clock = { t: at(13, 10, 0) };
    const a = mk(D5, clock); a._decideWriter();
    for (let i = 0; i < 50; i++) a.push('NSE_FNO:7', { last_price: 10 + i, ltt: sec(clock.t), at: clock.t + i, volume: i, oi: 5 });
    await a.flush();
    await sleep(150);                                                       // the gzip sync-flush reaches the file
    const st = {};
    const mid = await collect('2026-10-13', {}, D5, st);
    ok(mid.length === 50, `an UNCLOSED file (process killed after a flush) reads back every flushed row (${mid.length}/50)`);
    /* "restart": a fresh archive on the same directory, same hour — the dead process's lock is ours (same pid), so test the part naming */
    const abandoned = [...a.streams.values()]; a.streams.clear();           // the old process is gone — its streams are abandoned, not ended
    const b = mk(D5, clock); b.useLock = false; b.writer = true;
    for (let i = 0; i < 20; i++) b.push('NSE_FNO:7', { last_price: 100 + i, ltt: sec(clock.t), at: clock.t + 100 + i, volume: 100 + i, oi: 5 });
    await b.flush(); await b.close();
    const names = TA.dayFiles('2026-10-13', { dir: D5 }).map((f) => path.basename(f.file));
    ok(names.join(',') === 'NSE_FNO-13.jsonl.gz,NSE_FNO-13-p2.jsonl.gz', 'a restart never appends to an existing file: NSE_FNO-13-p2.jsonl.gz');
    const st2 = {};
    const both = await collect('2026-10-13', {}, D5, st2);
    ok(both.length === 70 && both[0].ltp === 10 && both[69].ltp === 119, `the truncated part + the new part read back: 70 rows in order (${both.length})`);
    const m = JSON.parse(fs.readFileSync(path.join(D5, '2026-10-13', 'manifest.json'), 'utf8'));
    ok(m.rows === 70 && m.writers.length === 2, 'the restart carries the day\'s counts on (rows 70, two writers listed)');
  }

  /* ── 6 bounded queue + drop counters ── */
  {
    const clock = { t: at(11, 0, 0) };
    const a = mk(path.join(TMP, 't6'), clock, { maxQueue: 10 }); a._decideWriter();
    for (let i = 0; i < 15; i++) a.push('NSE_EQ:9', { last_price: 1 + i, ltt: sec(clock.t), at: clock.t, volume: i });
    ok(a.queue.length === 10 && a.c.drops.queueFull === 5, 'queue bounded at 10: 5 packets dropped and counted (drops.queueFull)');
    ok(a.status().process.drops === 5 && a.status().process.dropsBy.queueFull === 5, 'status() reports the drops');
    await a.flush();
    ok(a.queue.length === 0 && a.c.rows === 10, 'the next flush empties the queue');
    await a.close();
    const m = JSON.parse(fs.readFileSync(path.join(TMP, 't6', '2026-10-13', 'manifest.json'), 'utf8'));
    ok(m.dropsTotal === 5 && m.drops.queueFull === 5 && m.rows === 10, 'the manifest carries the drops (dropsTotal 5) next to rows 10');

    /* backpressure: a stream that does not drain keeps its rows queued; past the bound they are dropped, counted */
    const bp = mk(path.join(TMP, 't6b'), clock, { maxQueue: 8, maxPendingBytes: -1 }); bp._decideWriter();
    for (let i = 0; i < 6; i++) bp.push('NSE_EQ:9', { last_price: 1 + i, ltt: sec(clock.t), at: clock.t, volume: i });
    await bp.flush();
    ok(bp.queue.length === 6 && bp.c.rows === 0, 'a stream over maxPendingBytes gets nothing: 6 rows stay queued (slow disk)');
    for (let i = 0; i < 6; i++) bp.push('NSE_EQ:9', { last_price: 10 + i, ltt: sec(clock.t), at: clock.t, volume: 10 + i });
    ok(bp.queue.length === 8 && bp.c.drops.queueFull === 4, 'the queue stays bounded while the disk is slow (4 more dropped, counted)');
    bp.maxPendingBytes = 32 * 1024 * 1024; await bp.flush(); await bp.close();
    ok(bp.c.rows === 8, 'the disk catches up: the 8 queued rows are written');

    const sd = mk(path.join(TMP, 't6d'), clock, { maxPendingBytes: -1, drainMs: 60 }); sd._decideWriter();
    for (let i = 0; i < 3; i++) sd.push('NSE_EQ:9', { last_price: 1 + i, ltt: sec(clock.t), at: clock.t, volume: i });
    await sd.close();
    ok(sd.c.drops.shutdown === 3 && sd.dropsTotal() === 3 && sd.queue.length === 0, 'close() waits for a slow disk (drainMs); what never drained is counted (drops.shutdown 3), not lost silently');

    const fl = mk(path.join(TMP, 't6c'), clock, { diskFree: () => 1.2 }); fl._decideWriter(); fl._diskCheck(clock.t);
    fl.push('NSE_EQ:9', { last_price: 1, ltt: sec(clock.t), at: clock.t, volume: 1 });
    ok(fl.c.drops.diskFloor === 1 && fl.queue.length === 0, 'below the 2 GB floor nothing is queued: drops.diskFloor counts it');
  }

  /* ── 7 manifest + dedupe ── */
  const D7 = path.join(TMP, 't7');
  {
    const clock = { t: at(12, 0, 0) };
    const a = mk(D7, clock); a._decideWriter();
    const q = { last_price: 50, ltt: sec(clock.t), at: clock.t, volume: 100, oi: 9 };
    a.push('NSE_FNO:1', q); a.push('NSE_FNO:1', { ...q }); a.push('NSE_FNO:2', { ...q }); a.push('BSE_FNO:1', { ...q }); a.push('IDX_I:13', { last_price: 25000, ltt: sec(clock.t), at: clock.t });
    await a.flush(); await a.close();
    const m = JSON.parse(fs.readFileSync(path.join(D7, '2026-10-13', 'manifest.json'), 'utf8'));
    ok(m.rows === 4 && m.same === 1, 'an identical repeat packet (same t, ltp, vol, oi, book) is skipped and counted: rows 4, same 1');
    ok(m.instruments.count === 4 && m.instruments.bySeg.NSE_FNO === 2 && m.instruments.bySeg.BSE_FNO === 1 && m.ids.NSE_FNO.join(',') === '1,2', 'manifest instruments: 4 (NSE_FNO 2, BSE_FNO 1, IDX_I 1) with ids per segment');
    ok(m.bytes > 0 && m.raw > 0 && Object.keys(m.files).length === 3 && Object.values(m.files).every((f) => f.closed && f.bytes > 0), 'manifest bytes (gzip) and raw, one entry per file, closed');
    const nd = mk(path.join(TMP, 't7b'), clock, { dedupe: false }); nd._decideWriter();
    nd.push('NSE_FNO:1', q); nd.push('NSE_FNO:1', { ...q }); await nd.flush(); await nd.close();
    ok(nd.c.rows === 2 && nd.c.same === 0, 'TICK_ARCHIVE_DEDUPE=0 (dedupe:false) writes every packet');
  }

  {
    const clock = { t: at(12, 0, 0) };
    const dir = path.join(TMP, 't7c'); fs.mkdirSync(path.join(dir, '2026-10-13'), { recursive: true });
    fs.writeFileSync(path.join(dir, '2026-10-13', 'manifest.json'), '{"rows": 12, broken');
    const a = mk(dir, clock); a._decideWriter();
    a.push('NSE_EQ:5', { last_price: 7, ltt: sec(clock.t), at: clock.t, volume: 1 }); await a.flush(); await a.close();
    const left = fs.readdirSync(path.join(dir, '2026-10-13'));
    ok(a.c.rows === 1 && a.errors >= 1 && left.some((x) => /^manifest\.corrupt-\d+\.json$/.test(x)) && JSON.parse(fs.readFileSync(path.join(dir, '2026-10-13', 'manifest.json'), 'utf8')).rows === 1,
      'a corrupt manifest never stops the archive: set aside as manifest.corrupt-<ms>.json (kept), the error counted, rows still written');
  }

  /* ── 8 one writer ── */
  {
    const clock = { t: at(12, 0, 0) };
    const dir = path.join(TMP, 't8');
    fs.mkdirSync(dir, { recursive: true });
    const other = process.ppid;                                            // a live pid that is not us (the test runner)
    fs.writeFileSync(path.join(dir, 'writer.lock'), JSON.stringify({ pid: other, startedAt: 'earlier' }));
    const b = mk(dir, clock); b._decideWriter();
    b.push('NSE_EQ:1', { last_price: 1, ltt: sec(clock.t), at: clock.t, volume: 1 });
    ok(b.writer === false && /holds data\/ticks\/writer\.lock/.test(b.lockWhy), `a second process does not archive: ${b.lockWhy.slice(0, 60)}…`);
    ok(b.c.notWriter === 1 && b.dropsTotal() === 0 && b.queue.length === 0, 'its packets are counted as notWriter, not as drops');
    fs.writeFileSync(path.join(dir, 'writer.lock'), JSON.stringify({ pid: 999999, startedAt: 'dead' }));
    const c = mk(dir, clock); c._decideWriter();
    ok(c.writer === true && /stale pid 999999/.test(c.lockWhy), 'a dead process\'s lock is taken over');

    /* T225 (10-14 measured): the bot's pid 26072 died ~09:55, Windows gave 26072 to another process at 09:56, the 13:06 boot
       saw a "live" pid and archived nothing all afternoon. A live pid whose lock was not refreshed for lockStaleMs is stale. */
    const lf = path.join(dir, 'writer.lock');
    fs.writeFileSync(lf, JSON.stringify({ pid: other, startedAt: 'reused' }));
    const old = new Date(Date.now() - 20 * 60e3); fs.utimesSync(lf, old, old);
    const logs = [];
    const d = mk(dir, clock, { log: (m) => logs.push(m) }); d._decideWriter();
    ok(d.writer === true && /pid reused/.test(d.lockWhy) && JSON.parse(fs.readFileSync(lf, 'utf8')).pid === process.pid && logs.length === 1,
      `a live pid that has not refreshed the lock for 20 min (> 15) is taken over and logged: ${d.lockWhy.slice(0, 70)}…`);

    /* a refused process asks again (what its retry timer calls) and becomes the writer once the holder stops refreshing */
    fs.writeFileSync(lf, JSON.stringify({ pid: other, startedAt: 'fresh' }));
    const e = mk(dir, clock); e._decideWriter();
    ok(e.writer === false, 'fresh lock of a live pid: refused');
    e._decideWriter();
    ok(e.writer === false, 'asking again while the holder still refreshes: still refused (one writer)');
    fs.utimesSync(lf, old, old); e._decideWriter();
    ok(e.writer === true && /pid reused/.test(e.lockWhy), 'asking again after the holder stopped refreshing: this process becomes the writer');

    /* the writer's beat refreshes the mtime only while the lock names it */
    fs.utimesSync(lf, old, old); e._lockBeat();
    ok(Date.now() - fs.statSync(lf).mtimeMs < 60e3, 'beat refreshes the lock mtime (rows or not)');
    fs.writeFileSync(lf, JSON.stringify({ pid: other, startedAt: 'took it' })); fs.utimesSync(lf, old, old); e._lockBeat();
    ok(Date.now() - fs.statSync(lf).mtimeMs > 15 * 60e3 && /now names pid/.test(e.lockWhy), 'beat never refreshes a lock that names another pid; status says so');

    /* timers: refused → retry timer; writer → beat timer (retry cleared); close() clears both */
    fs.writeFileSync(lf, JSON.stringify({ pid: other, startedAt: 'fresh' }));
    const g = mk(dir, clock, { timer: true }); g._decideWriter();
    ok(g.writer === false && g._retryTimer && !g._beatTimer, 'refused with timers on: a retry timer is armed');
    fs.utimesSync(lf, old, old); g._decideWriter();
    ok(g.writer === true && g._beatTimer && !g._retryTimer, 'became the writer: beat timer armed, retry timer cleared');
    await g.close();
    ok(!g._beatTimer && !g._retryTimer, 'close() clears the lock timers');
  }

  /* ── 9 disk guard ── */
  {
    const clock = { t: at(12, 0, 0) };
    const notes = [], logs = [];
    const a = mk(path.join(TMP, 't9'), clock, { diskFree: () => 12.34, notify: (x) => notes.push(x), log: (m) => logs.push(m) });
    a._diskCheck(clock.t);
    ok(a.disk.low && !a.disk.floor && notes.length === 1 && notes[0].p === 'P4' && /12\.3 GB < 20 GB/.test(notes[0].text), 'free 12.3 GB < 20 GB → one P4 notify + log; archiving continues');
    clock.t += 10 * 60e3; a._diskCheck(clock.t);
    ok(notes.length === 1, 'not repeated within the hour');
    clock.t += 60 * 60e3; a._diskCheck(clock.t);
    ok(notes.length === 2 && logs.length === 2, 'repeated after an hour');
    ok(a.status().disk.freeGb === 12.3 && a.status().disk.low === true, 'status().disk shows free GB and low');
  }

  /* ── 10 attach() + status + mount ── */
  {
    const saved = { url: process.env.DHAN_WS_URL, dir: process.env.TICK_ARCHIVE_DIR };
    delete process.env.TICK_ARCHIVE_DIR; process.env.DHAN_WS_URL = 'ws://127.0.0.1:9';
    const fake1 = {}; const a1 = TA.attach(fake1);
    ok(a1.enabled === false && /not Dhan's/.test(a1.disabledWhy) && typeof fake1.tap === 'function', 'a feed pointed at a local fake server is not archived (and the tap is still harmless)');
    a1.tap('NSE_EQ:1', { last_price: 1, at: 1, ltt: 1 });
    ok(a1.queue.length === 0 && a1.c.hooked === 1, 'disabled: counted as hooked, nothing queued');
    await TA._resetShared();
    process.env.TICK_ARCHIVE_DIR = path.join(TMP, 't10');
    const fake2 = {}; const a2 = TA.attach(fake2);
    ok(a2.enabled === true && a2.writer === true && a2.dir === path.join(TMP, 't10'), 'TICK_ARCHIVE_DIR set → archived there, lock taken at attach (not in the packet loop)');
    const routes = {}; const app = { get: (p, h) => { routes[p] = h; } };
    TA.mount(app);
    let body = null; routes['/api/ticks/status']({}, { json: (j) => { body = j; }, status() { return this; } });
    ok(body && body.attached === true && body.writer === true && body.disk && 'estBytesPerDay' in body && body.process.drops === 0, '/api/ticks/status answers: attached, writer, drops, estBytesPerDay, disk');
    await TA._resetShared();
    if (saved.url === undefined) delete process.env.DHAN_WS_URL; else process.env.DHAN_WS_URL = saved.url;
    process.env.TICK_ARCHIVE_DIR = saved.dir;
    let b2 = null; routes['/api/ticks/status']({}, { json: (j) => { b2 = j; }, status() { return this; } });
    ok(b2 && b2.attached === false && /not been created/.test(b2.why), 'no feed in the process → status says so (attached false + why), not zeros');
  }

  /* ── status estimate ── */
  {
    const clock = { t: at(9, 15, 0) };
    const a = mk(path.join(TMP, 't11'), clock); a._decideWriter();
    for (let i = 0; i < 2000; i++) a.push(`NSE_FNO:${i % 50}`, { last_price: 100 + (i % 37) * 0.05, ltt: sec(clock.t), at: clock.t + i, volume: i });
    await a.flush();
    clock.t = at(10, 15, 0);
    a.push('NSE_FNO:1', { last_price: 1, ltt: sec(clock.t), at: clock.t, volume: 99999 }); await a.flush(); await sleep(100);
    const s = a.status();
    ok(s.today.rows === 2001 && s.estBytesPerDay > s.today.bytes && /session minutes/.test(s.estWhy), `estBytesPerDay extrapolates over the session (${s.estBytesPerDay} B from ${s.today.bytes} B after 60 min)`);
    await a.close();
  }

  /* ── 11 the tap is cheap ── */
  {
    const clock = { t: at(10, 0, 0) };
    const a = mk(path.join(TMP, 't12'), clock, { maxQueue: 1e6 }); a._decideWriter();
    const q = { last_price: 123.45, ltt: sec(clock.t), at: clock.t, volume: 1, oi: 2, depthOk: true, depth: { buy: [{ price: 123.4 }], sell: [{ price: 123.5 }] } };
    const b = fullPkt(2, 1, 1, 1, 1, 1, 1, 1, 1);
    const N = 200000, t0 = process.hrtime.bigint();
    for (let i = 0; i < N; i++) a.tap('NSE_FNO:1', q, b);
    const us = Number(process.hrtime.bigint() - t0) / 1e3 / N;
    ok(us < 5, `tap() costs ${us.toFixed(2)} µs per packet (limit 5 µs; at 1,400 packets/s that is ${(us * 1400 / 1e4).toFixed(3)} % of one core)`);
    a.queue = [];
  }

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${n} assertions passed`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
