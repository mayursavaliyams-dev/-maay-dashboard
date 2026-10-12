# 243 — Raw tick archive (T85)

Owner order, 2026-10-12: *"save raw ticks from today, per day, compressed, so alert latency and the 2X/5X checks use real ticks; tell me the daily disk estimate."*

Status: built and tested; **not live yet**. It starts on the next bot restart (the hook is in `dhan-tick-feed.js`). The status API needs one mount line in `server.js` (§7). Paper only: this module records data. It places no orders and makes no broker calls.

## 1. Why

Until now the bot never saved a raw tick. The warehouse design (H19) found this and marked it VERIFIED. What the bot kept was candles, 1-minute samples and chain polls. The packets those were built from were dropped. So any claim about alert latency, and any "this option did 2X / 5X" check, could only be rebuilt from a sample. Nobody could check it against what actually arrived. From the first restart after this change, every price packet the bot receives is saved.

## 2. What is written

```
data/ticks/
  writer.lock                         { pid, startedAt } — one writer per machine
  <YYYY-MM-DD>/                       IST day of RECEIPT
    <SEG>-<HH>.jsonl.gz               one gzip file per segment per IST hour (IDX_I, NSE_EQ, NSE_FNO, BSE_FNO, …)
    <SEG>-<HH>-p2.jsonl.gz            a second part of the same hour, after a restart (never appended — §4)
    manifest.json                     rows, bytes, drops, instruments, files
```

One JSON row per packet. A field is left out when its value is unknown. It is never written as 0.

| field | meaning | source |
|---|---|---|
| `t` | exchange trade time, epoch ms | Dhan LTT in seconds, aligned exactly as `ema-scanner/candles.js lttMs` does it. On some segments Dhan writes IST as if it were UTC, so a 5 h 30 m gap is the clock, not a delay. `null` if the packet has no LTT |
| `r` | receive time, epoch ms | the feed's own clock (`q.at`) |
| `id` | Dhan security id | the segment is in the file name |
| `ltp` | last traded price | every price packet |
| `ltq` | last traded quantity | QUOTE (code 4) and FULL (code 8) packets, bytes 12-13. Index TICKER packets have none |
| `vol` | cumulative day volume | stocks and options. An index has no volume, so the field is absent |
| `oi` | open interest | F&O (FULL packet, or the last OI packet) |
| `bid` / `ask` | best bid / best ask | FULL packets only, and only when the order book passed the feed's own sanity check (`q.depthOk`). A misread book is never stored |

Example: `{"t":1791863099000,"r":1791863100006,"id":67292,"ltp":398.95,"ltq":500,"vol":761789,"oi":3798848,"bid":398.9,"ask":399}`

**Identical repeats are skipped and counted.** Dhan sends a FULL packet whenever any of the 5 book levels changes. Levels 2-5 are not stored. So a packet can match the previous stored row of the same id in every field (`t, ltp, ltq, vol, oi, bid, ask`). Such a packet is not written, and it is counted in `manifest.same` / `status().today.same`. Set `TICK_ARCHIVE_DEDUPE=0` to write every packet.

**Manifest** (`<day>/manifest.json`, written about every 60 s, at every hour rotation and at shutdown, via an atomic temp-file + rename):
`rows, raw (bytes before gzip), bytes (gzip), same, drops {queueFull, backpressure, diskFloor, writeError, shutdown}, dropsTotal, notWriter, instruments {count, bySeg}, ids {SEG: [...]}, files {name: {rows, raw, bytes, closed}}, firstAt, lastAt, writers [{pid, from}], updatedAt, rowFormat`.
If the process restarts during the same day, the counts carry on from the existing manifest. A corrupt manifest is renamed to `manifest.corrupt-<ms>.json` and kept, and the error is counted. It never stops the archive.

## 3. How it stays off the live tick path

The edit in `dhan-tick-feed.js` is one call inside the packet loop, plus the attach call in `shared()`:

```js
if (price && q.last_price > 0) { this.seen.add(k); this.stats.packets++; if (this.tap) this.tap(k, q, b); this.emit('tick', k, q); }
```

- `tap()` copies at most 9 numbers into a small object and pushes it onto an in-memory queue. That is all it does. **Measured: 0.13-0.41 µs per packet.** At 1,390 packets/s that is under 0.06 % of one core. `tap()` cannot throw into the feed: one try/catch counts the error and keeps it in `status().lastError` (tested with an archive that throws: the packet still reaches every `'tick'` listener).
- The queue is **bounded** (`maxQueue` 300,000 rows, about 3.6 min at the measured rate). When it is full, the packet is **dropped and counted** (`drops.queueFull`). The feed never waits for the disk.
- **Flush every 4 s (≤ 5 s).** The queue is turned into text 1,000 rows at a time, and the event loop runs between slices. Each slice goes into one gzip stream per (segment, hour), then `Z_SYNC_FLUSH`. zlib compresses on the libuv thread pool. **Measured main-thread time per flush: p50 1 ms, p99 3-4 ms, max 5-6 ms** (synthetic full-rate hour, 899 flushes). Everything older than about 4 s can be read on disk even if the process is killed.
- **Slow disk:** a gzip stream whose unwritten backlog is over `maxPendingBytes` (32 MB) gets no more rows until it drains. The rows stay queued. If the queue fills, they are dropped and counted. `close()` waits up to 10 s for a slow disk. Anything still left is counted as `drops.shutdown`.
- **Accounting is closed:** `hooked = rows + same + drops` (the bench checks this: `reconciles: true`). `notWriter` and `disabled` are reported separately, because those packets are not lost data (§5).

## 4. Rotation, crash safety, one writer

- A new IST hour opens `<SEG>-<HH+1>.jsonl.gz` and ends the previous hour's stream, which writes the gzip trailer. A new IST day opens a new folder and finishes the old day's manifest.
- **The archive never appends to an existing file.** A crash leaves the last gzip member without its trailer, and a new member appended after it would make the rest of the file unreadable. So on a restart within the same hour, a second part file is created: `<SEG>-<HH>-p2.jsonl.gz`. The reader reads both, in order.
- After a crash, the reader (`finishFlush: Z_SYNC_FLUSH`) returns every complete row from the unclosed file (tested: 50/50 rows read back from a file whose process was "killed" after a flush). A half-written last line is skipped and counted (`stats.badLines`).
- **One writer:** `data/ticks/writer.lock` is taken when the feed is created, never inside the packet loop. It stays held while that process is alive. A lock left by a dead pid is taken over. A second process (a tool that creates the shared feed while the bot runs) archives nothing: `writer:false`, the reason is in `status().lock`, and its packets are counted as `notWriter`, not as drops.
- **Tests never write here.** `test/run.js` redirects `TICK_ARCHIVE_DIR` for every suite. In addition, a feed pointed at a non-Dhan `DHAN_WS_URL` (a test's local fake server) is not archived unless `TICK_ARCHIVE_DIR` is set explicitly.

## 5. Disk estimate (the owner's question)

| input | value | grade |
|---|---|---|
| packets per day | **32.0 M** on 2026-10-12 (31.2 M between 09:15 and 15:30; 1,386/s on average). 10-08: 33.7 M, 10-09: 30.3 M | **Measured** (`data/data-panel/<day>.jsonl`, Dhan feed `msgsPerMin` × minutes; `msgs` = the feed's `stats.packets`, the same count the tap sees) |
| instruments subscribed | 3,966 (213 stocks, 2,982 stock-option legs, 126 index-option legs, 645 other ids) | **Estimated** (`option-config wsEstimate`; the live session count is not logged) |
| bytes per row after gzip | **24.0 B** (120 B raw, ratio 5.0) | **Measured on synthetic load**: `node tools/tick-archive-bench.js --minutes 60` drives the real `TickArchive` at 1,386 packets/s over 3,966 instruments (60 % trades, 40 % book-only changes). Cross-checked: one-shot `gzip` of the same files gives the same size, so the streaming flushes add no measurable overhead |

**Result: about 770 MB per day** (32.0 M rows × 24 B). This is conservative because it counts every packet as a written row; skipped identical repeats would lower it. **About 190 GB per 250 trading days.**
**Free space now: 170.6 GB. That is about 196 trading days before the 20 GB warning line** (about 9 months), with no deletion.

Honesty notes:
- The 24 B/row figure comes from synthetic data with random prices, volumes and receive-time milliseconds. Real ticks repeat more (quiet strikes, unchanged OI, round lots), so they will probably compress better. **The real number is UNKNOWN until the first full session is recorded.** After that, `GET /api/ticks/status` shows it (`today.bytes`, `today.ratio`, `estBytesPerDay`), and the 2026-10-13 manifest is the measured answer.
- The share of identical repeats (`same`) in real data is UNKNOWN. In the synthetic load it was 9 %.
- Retention is "keep everything", as ordered. If 770 MB/day turns out to be true, the cheapest later lever is to recompress closed days (xz/zstd usually gives 2-3× more on JSON lines). That needs an owner decision and is not built.

## 6. Disk guard

Every 5 min `fs.statfsSync` checks the archive's volume:
- free < **20 GB**: `console.warn` plus the injected `notify({ p: 'P4', kind: 'tickArchiveDisk', text, freeGb })`, at most once an hour. `status().disk.low = true`. Archiving continues and nothing is deleted.
- free < **2 GB** (hard floor): archiving **stops**, so the bot's own ledgers keep the last 2 GB. Every packet that is not written is counted (`drops.diskFloor`).

## 7. API and mount (for the coordinator; this module does not edit server.js)

Add to `server.js` next to the other mounts:

```js
try { require('./tick-archive').mount(app); } catch (e) { console.warn('[tick-archive] mount failed:', e.message); }
```

`GET /api/ticks/status` →
`{ attached, enabled, writer, lock, dir, day, today: { rows, rawBytes, bytes, ratio, drops, dropsBy, same, instruments, files, firstAt, lastAt }, estBytesPerDay, estMBPerDay, estWhy, disk: { freeGb, low, floor, minFreeGb, hardFloorGb, daysLeft, checkedAt }, process: { hooked, queued, rows, same, notWriter, noTime, drops, dropsBy, queue, maxQueue, openFiles, flushes, flushMsMax, syncMsMax, syncMsLast, flushMs, dedupe }, errors, lastError }`.
If no feed exists yet in the process, it returns `attached:false` with a reason. It never returns zeros in place of "unknown".
`estBytesPerDay` = today's bytes × (session minutes ÷ minutes elapsed), straight-line over 09:00-15:40. It is `null` (with `estWhy`) for the first 5 minutes. After 15:40 it is the day's actual bytes.

The P4 disk notice goes to the console only until the mount passes a `notify`. The shared archive is created inside `dhan-tick-feed.shared()`, so wiring the alerts inbox means one more line after the mount: `require('./tick-archive').shared().notify = (x) => <alerts inbox add>`. That is optional.

## 8. Reader (for tools)

```js
const { readTicks, dayFiles } = require('./tick-archive');
const stats = {};
for await (const row of readTicks('2026-10-13', { seg: 'NSE_FNO', ids: [35012, 35025], from: Date.parse('2026-10-13T09:15:00+05:30'), to: Date.parse('2026-10-13T10:15:00+05:30') }, { stats })) {
  // row = { seg, t, r, id, ltp, ltq?, vol?, oi?, bid?, ask? }
}
console.log(stats);   // { files, rows, badLines, gunzipErrors?, readErrors? }
```

- `filter`: `seg` (string or array), `ids` (array or Set), `from` / `to` in ms, on `r` by default or on `t` with `by:'t'`. Whole hour files outside the window are skipped without being opened.
- Rows stream in file order (hour, segment, part), and within a file in receive order. Nothing is loaded whole. A full day is about 32 M rows, so filter by segment and id.
- `dayFiles(day)` lists the files. Plain `zcat` / `gzip -dc` also works on any file.

## 9. Tests and checks

`test/tick-archive.test.js`: 49 assertions. Every file goes to a temp directory.
1. the hook never throws into the feed
2. real feed packets become rows (index, stock, option, bad book)
3. gzip round-trip, plus reader filters
4. hour and day rotation, one manifest per day
5. crash: unclosed file readable, restart writes `-p2`, counts carry on
6. bounded queue, backpressure, disk floor, shutdown drops, all counted
7. manifest contents, dedupe on/off, corrupt manifest set aside
8. one writer (live pid refused and counted `notWriter`; dead pid taken over)
9. disk guard: P4 once an hour
10. `attach()` refuses a test feed; `/api/ticks/status` with and without a feed
11. tap cost < 5 µs per packet

Also run: `perf-budget` (61/94/304 unchanged: the module has no raw `writeFileSync`, no unvalidated read, no silent catch), `dhan-tick-feed`, `repo-integrity` (passes once `tick-archive.js` is tracked; with it untracked it fails C1c-0a by design, because `dhan-tick-feed.js` now requires it), and `npm test`.

## 10. Files

- `tick-archive.js` (new): archive, reader, `/api/ticks/status` mount
- `dhan-tick-feed.js`: `this.tap` call in the packet loop and `attach()` in `shared()` (backup: `backups/tick-archive_2026-10-12/`)
- `test/run.js`: `TICK_ARCHIVE_DIR` redirect (backup in the same folder)
- `test/tick-archive.test.js` (new)
- `tools/tick-archive-bench.js` (new): the disk estimate, reproducible

## 11. Not done here (next steps)

- Alert latency and the 2X/5X checks do not read the archive yet. `readTicks` is the door for them; rewiring `alerts-engine` / `blast-watch` / `tools/phase2-verify-day.js` is a separate task.
- Upstox / 5paisa feeds are not archived. Only the Dhan feed is live today.
- The live instrument count is not logged per minute. The estimate uses `wsEstimate` (Estimated).
