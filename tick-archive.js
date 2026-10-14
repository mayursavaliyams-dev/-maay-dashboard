'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   tick-archive — every Dhan WebSocket price packet the bot receives, kept on
   disk, per day, gzip-compressed.                    (T85, owner order 2026-10-12)

   WHY
     Owner, 2026-10-12: "save raw ticks from today, per day, compressed, so alert
     latency and the 2X/5X checks use real ticks". Until today no raw tick was
     ever persisted (the warehouse design, docs/H19, VERIFIED this): candles,
     1-minute samples and chain polls were kept, the packets they were built from
     were thrown away. A latency claim or a "this option did 2X" check could only
     be re-derived from a sample, never from what actually arrived.

   WHAT IS WRITTEN
     data/ticks/<YYYY-MM-DD>/<SEG>-<HH>.jsonl.gz      (IST day + IST hour of RECEIPT)
       one JSON row per packet: { t, r, id, ltp, ltq, vol, oi, bid, ask }
         t    exchange trade time, epoch ms (Dhan LTT, aligned exactly like
              the EMA scanner candle builder (candles.js lttMs) — Dhan writes IST as if it were UTC on
              some segments; a 5 h 30 m gap is the clock, not a delay)
         r    receive time, epoch ms (the feed's own clock, q.at)
         id   Dhan security id (the segment is the file name)
         ltp  last traded price · ltq last traded qty (quote/full packets only)
         vol  cumulative day volume · oi open interest (F&O) ·
         bid/ask best bid / best ask — only from a FULL packet whose order book
              passed the feed's own sanity check (q.depthOk); never a misread book
       a field that is unknown is OMITTED, never written as 0 (an index has no
       volume; a stock has no OI; a quote packet has no book).
     data/ticks/<day>/manifest.json — rows, raw bytes, gzip bytes, drops (by reason),
       identical packets skipped, instruments (count + ids per segment), files.

     A row that repeats the previous row of the same id in EVERY stored field
     (t, ltp, ltq, vol, oi, bid, ask) is not written — Dhan sends a FULL packet
     whenever any of the 5 book levels changes, and levels 2-5 are not stored.
     Skipped rows are COUNTED (manifest.same), never silent. TICK_ARCHIVE_DEDUPE=0
     writes every packet.

   HOW IT STAYS OFF THE LIVE PATH
     The feed calls tap(k, q, b) once per price packet, synchronously, inside its
     packet loop. tap() copies seven numbers into a small object and pushes it on
     an in-memory queue — that is all. Nothing is stringified, compressed or
     written there, and tap() can never throw into the feed (one try/catch, the
     error is counted and kept in status().lastError).
       · the queue is BOUNDED (maxQueue rows, default 300,000 ≈ 3.6 min at the
         measured 1,390 packets/s). A full queue DROPS the packet and counts it
         (drops.queueFull) — the feed is never slowed down to wait for the disk.
       · every flushMs (default 4 s, i.e. "≤ 5 s") the queue is stringified,
         written into one gzip stream per (segment, hour) and Z_SYNC_FLUSHed, so
         everything older than ~4 s is readable on disk even if the process dies.
         zlib compresses on the libuv thread pool, not the main thread.
       · a gzip stream whose unwritten backlog exceeds maxPendingBytes (default
         32 MB) gets nothing more until it drains: the rows stay queued, and if
         the queue fills, they are dropped and counted (drops.backpressure).
     Rotation: a new IST hour opens a new file and ends the previous hour's
     stream. A file is NEVER appended to by a second process or a restart: an
     existing <SEG>-<HH>.jsonl.gz gets a sibling <SEG>-<HH>-p2.jsonl.gz (a crash
     leaves the last gzip member without its trailer; appending a new member
     after it would make the rest unreadable).

   ONE WRITER
     data/ticks/writer.lock { pid, startedAt }, taken when the feed is created;
     held while that process is alive AND refreshes the lock's mtime (its own
     60 s beat, rows or not); a dead pid's lock, or one not refreshed for 15 min
     (a reused pid), is taken over. A non-writer asks again every 60 s (T225).
     A process that cannot take it (the bot already holds it) archives nothing
     and says so in status() — it does not count those packets as drops.
     A feed pointed at a non-Dhan URL (DHAN_WS_URL = a test's local fake server)
     archives nothing unless TICK_ARCHIVE_DIR is set explicitly.

   RETENTION
     Keep everything. Nothing in this file deletes a tick file. A disk guard
     (every 5 min) warns when free space < minFreeGb (20 GB): console.warn +
     the injected notify(P4) once an hour + status().disk.low. Below
     hardFloorGb (2 GB) it stops writing (drops.diskFloor, counted) so the
     bot's own ledgers keep the last 2 GB.

   API (mount(app), added to server.js by S1 — this file does not edit server.js)
     GET /api/ticks/status → today's rows, bytes, drops, est bytes/day, free disk.

   READER (for tools)
     for await (const row of readTicks('2026-10-13', { seg: 'NSE_FNO', ids: [..], from, to })) …
       row = { seg, t, r, id, ltp, ... }. Streams; tolerant of a crash-truncated
       last member (finishFlush Z_SYNC_FLUSH): every complete row is returned.

   No order code. No broker call. Paper and live are irrelevant here: it records.
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { dataDir } = require('./data-paths');
const { writeFileAtomicSync, readJsonSync } = require('./safe-write');

const IST_MS = 330 * 60e3;
const HOUR = 3600e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istHour = (ms) => new Date(ms + IST_MS).toISOString().slice(11, 13);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLICE = 1000;                    // rows per main-thread stretch inside a flush
const FILE_RE = /^([A-Z_]+)-(\d{2})(?:-p(\d+))?\.jsonl\.gz$/;
/* session clock used only for the bytes/day ESTIMATE (09:00 pre-open … 15:40) */
const SESSION_START_MIN = 9 * 60, SESSION_END_MIN = 15 * 60 + 40;

function defaultDir() { return dataDir('ticks', 'TICK_ARCHIVE_DIR'); }
function enabledByEnv() { return !/^(0|false|off|no)$/i.test(String(process.env.TICK_ARCHIVE ?? '1')); }

/** Dhan LTT (seconds) → epoch ms aligned to the receive clock — the same rule as the EMA scanner candle builder (candles.js lttMs). */
function lttMs(ltt, recv) {
  let t = Number(ltt);
  if (!Number.isFinite(t) || t <= 0) return null;
  if (t < 1e11) t *= 1000;
  const lag = recv - t;
  if (lag < -4 * HOUR && lag > -7 * HOUR) t -= 5.5 * HOUR;
  else if (lag > 4 * HOUR && lag < 7 * HOUR) t += 5.5 * HOUR;
  return t;
}

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/* T225 (2026-10-14): a live pid is not proof — Windows hands a dead bot's pid to an unrelated process (10-14: lock pid 26072
   died ~09:55, the pid was reused at 09:56, the 13:06 boot archived nothing). The writer refreshes the lock's mtime every
   LOCK_BEAT_MS on its own timer (rows or not), so a lock not refreshed for lockStaleMs is stale even when its pid answers;
   a process that is not the writer asks again every LOCK_RETRY_MS (off the packet loop) instead of giving up for its lifetime. */
const LOCK_BEAT_MS = 60e3, LOCK_RETRY_MS = 60e3, LOCK_STALE_MS = 15 * 60e3;

class TickArchive {
  constructor({ dir = defaultDir(), now, flushMs = 4000, maxQueue = 300000, maxPendingBytes = 32 * 1024 * 1024,
                manifestEveryMs = 60e3, diskEveryMs = 5 * 60e3, minFreeGb = 20, hardFloorGb = 2, dedupe,
                diskFree, notify, lock = true, timer = true, level = 6, log, drainMs = 10e3,
                prefix = '', manifestName = 'manifest.json', rowFormat = null, lockStaleMs = LOCK_STALE_MS } = {}) {
    this.dir = dir;
    this.lockStaleMs = lockStaleMs;
    this._beatTimer = null; this._retryTimer = null;
    /* T152 (docs/247): a second stream family in the same day folder (depth-<SEG>-<HH>.jsonl.gz + depth-manifest.json) */
    this.prefix = prefix;
    this.manifestName = manifestName;
    this.rowFormat = rowFormat;
    this.now = now || (() => Date.now());
    this.flushMs = Math.min(5000, Math.max(50, flushMs));          // "flushed every ≤ 5 s"
    this.maxQueue = maxQueue;
    this.drainMs = drainMs;
    this.maxPendingBytes = maxPendingBytes;
    this.manifestEveryMs = manifestEveryMs;
    this.diskEveryMs = diskEveryMs;
    this.minFreeGb = minFreeGb;
    this.hardFloorGb = hardFloorGb;
    this.dedupe = dedupe !== undefined ? !!dedupe : !/^(0|false|off|no)$/i.test(String(process.env.TICK_ARCHIVE_DEDUPE ?? '1'));
    this.diskFreeFn = diskFree || null;
    this.notify = notify || null;
    this.useLock = lock;
    this.useTimer = timer;
    this.level = level;
    this.log = log || ((m) => console.warn(m));
    this.enabled = true;
    this.disabledWhy = null;
    this.writer = null;              // null = not decided yet, true / false after the lock attempt
    this.lockWhy = null;
    this.queue = [];
    this.last = new Map();           // 'SEG:id' → last stored row (for dedupe)
    this.streams = new Map();        // 'day/SEG-HH' → { gz, out, file, name, day, hourKey, rows, raw, bytes, closing }
    this.day = null;                 // the manifest's day
    this.m = null;                   // the manifest of this.day
    this.ids = new Map();            // seg → Set(id) for this.day
    this.keyInfo = new Map();        // 'SEG:id' → { seg, id } (parsed once)
    this.c = this._zero();           // process-lifetime counters
    this.disk = { freeGb: null, checkedAt: null, low: false, floor: false, lastWarnAt: 0, error: null };
    this._flushTimer = null; this._busy = false; this._manifestAt = 0; this._manifestBusy = false; this._diskAt = 0;
    this.lastError = null; this.errors = 0;
    this.tap = (k, q, b) => {
      try { this.push(k, q, b); }
      catch (e) { this._err('tap', e); }
    };
  }

  _zero() { return { hooked: 0, queued: 0, rows: 0, same: 0, notWriter: 0, noTime: 0, drops: { queueFull: 0, backpressure: 0, diskFloor: 0, writeError: 0, shutdown: 0 }, flushes: 0, flushMsMax: 0, syncMsMax: 0, syncMsLast: 0, raw: 0, bytes: 0 }; }
  _err(where, e) { this.errors++; this.lastError = { where, msg: String((e && e.message) || e).slice(0, 200), at: new Date(this.now()).toISOString() }; }
  dropsTotal() { const d = this.c.drops; return d.queueFull + d.backpressure + d.diskFloor + d.writeError + d.shutdown; }

  /* ── the live path ── */
  /** One price packet: key 'SEG:id', the feed's quote object, the raw packet buffer (for LTQ). Never throws out of tap(). */
  push(k, q, b) {
    this.c.hooked++;
    if (!this.enabled) return;
    if (this.writer === null) this._decideWriter();
    if (!this.writer) { this.c.notWriter++; return; }
    if (this.disk.floor) { this.c.drops.diskFloor++; return; }
    if (this.queue.length >= this.maxQueue) { this.c.drops.queueFull++; return; }
    const r = q && isNum(q.at) ? q.at : this.now();
    const row = { k, t: lttMs(q.ltt, r), r, ltp: q.last_price };
    if (b && b.length >= 14) { const code = b[0]; if (code === 4 || code === 8) row.ltq = b.readUInt16LE(12); }
    if (isNum(q.volume)) row.vol = q.volume;
    if (isNum(q.oi)) row.oi = q.oi;
    if (q.depthOk && q.depth) {
      const bb = q.depth.buy && q.depth.buy[0] && q.depth.buy[0].price, ba = q.depth.sell && q.depth.sell[0] && q.depth.sell[0].price;
      if (bb > 0) row.bid = bb;
      if (ba > 0) row.ask = ba;
    }
    this.queue.push(row);
    this.c.queued++;
    if (this.useTimer && !this._flushTimer) this._arm();
  }

  _arm() {
    this._flushTimer = setInterval(() => { this.flush().catch((e) => this._err('flush', e)); }, this.flushMs);
    if (this._flushTimer.unref) this._flushTimer.unref();
  }

  _decideWriter() {
    if (!this.useLock) { this.writer = true; return; }
    try { fs.mkdirSync(this.dir, { recursive: true }); }
    catch (e) { this.writer = false; this.lockWhy = `cannot create ${this.dir}: ${e.message}`; this._err('mkdir', e); return; }
    const f = path.join(this.dir, 'writer.lock');
    const body = JSON.stringify({ pid: process.pid, startedAt: new Date(this.now()).toISOString() });
    try {
      const fd = fs.openSync(f, 'wx');
      try { fs.writeSync(fd, body); } finally { fs.closeSync(fd); }
      this.writer = true; this.lockWhy = 'held'; this.lockFile = f; this._lockArmed(); return;
    } catch (e) {
      if (e.code !== 'EEXIST') { this.writer = false; this.lockWhy = e.message; this._err('lock', e); this._lockArmed(); return; }
    }
    let held = null, ageMs = null;
    try { held = readJsonSync(f, { fallback: null }); } catch (e) { this._err('lock read (unreadable lock is replaced)', e); }
    try { ageMs = Date.now() - fs.statSync(f).mtimeMs; } catch (e) { this._err('lock stat', e); }
    /* held while its process is alive AND it refreshed the lock within lockStaleMs (the writer's beat runs rows or not) */
    const alive = held && held.pid && held.pid !== process.pid && pidAlive(held.pid);
    if (alive && !(ageMs > this.lockStaleMs)) {
      this.writer = false; this.lockWhy = `process ${held.pid} holds data/ticks/writer.lock (since ${held.startedAt}) — this process does not archive (asks again every ${LOCK_RETRY_MS / 1e3} s)`;
      this._lockArmed();
      return;
    }
    const why = !held ? 'held (unreadable lock replaced)'
      : alive ? `taken over from pid ${held.pid}: it answers but has not refreshed the lock for ${Math.round(ageMs / 60e3)} min (pid reused by another process?)`
      : `taken over from stale pid ${held.pid}`;
    try { writeFileAtomicSync(f, body); this.writer = true; this.lockFile = f; this.lockWhy = why; if (alive) this.log(`[tick-archive] ${why}`); }
    catch (e) { this.writer = false; this.lockWhy = e.message; this._err('lock takeover', e); }
    this._lockArmed();
  }

  /** writer → beat (refresh the lock mtime while the lock still names this pid); not the writer → ask again later */
  _lockArmed() {
    if (!this.useTimer) return;
    if (this.writer && !this._beatTimer) {
      if (this._retryTimer) { clearInterval(this._retryTimer); this._retryTimer = null; }
      this._beatTimer = setInterval(() => this._lockBeat(), LOCK_BEAT_MS);
      if (this._beatTimer.unref) this._beatTimer.unref();
    } else if (!this.writer && this.enabled && !this._retryTimer) {
      this._retryTimer = setInterval(() => { if (this.writer === false && this.enabled) this._decideWriter(); }, LOCK_RETRY_MS);
      if (this._retryTimer.unref) this._retryTimer.unref();
    }
  }

  _lockBeat() {
    if (!this.lockFile) return;
    try {
      const held = readJsonSync(this.lockFile, { fallback: null });
      if (held && held.pid !== process.pid) { this.lockWhy = `lock now names pid ${held.pid} — this process keeps its own open files, no longer refreshes the lock`; return; }
      const d = new Date(); fs.utimesSync(this.lockFile, d, d);
    } catch (e) { this._err('lock beat', e); }
  }

  /* ── off the live path: every flushMs ── */
  async flush() {
    if (this._busy || !this.writer) return { written: 0 };
    this._busy = true;
    const t0 = Date.now();
    let written = 0;
    try {
      const t = this.now();
      this._diskCheck(t);
      if (!this.queue.length) { this._rotateIdle(t); await this._maybeManifest(t, false); return { written: 0 }; }
      const batch = this.queue; this.queue = [];
      const keep = [];                    // rows held back (backpressure) — go back to the head of the queue
      /* SLICES: the batch is handled SLICE rows at a time and the event loop runs between slices, so a flush never
         holds the main thread for more than one slice */
      let syncMax = 0, handled = 0;
      try {
      for (let i0 = 0; i0 < batch.length; i0 += SLICE) {
        if (i0) await new Promise((res) => setImmediate(res));
        let tSync = Date.now();
        /* group by file (IST day + hour of receipt, segment); the 'SEG:id' key is parsed once per instrument */
        const groups = new Map();         // hk → Map(seg → rows)
        const end = Math.min(batch.length, i0 + SLICE);
        for (let i = i0; i < end; i++) {
          const row = batch[i];
          let ki = this.keyInfo.get(row.k);
          if (!ki) { const sep = row.k.indexOf(':'); ki = { seg: row.k.slice(0, sep), id: Number(row.k.slice(sep + 1)) }; this.keyInfo.set(row.k, ki); }
          row.seg = ki.seg; row.id = ki.id;
          const hk = Math.floor((row.r + IST_MS) / HOUR);
          let bySeg = groups.get(hk); if (!bySeg) { bySeg = new Map(); groups.set(hk, bySeg); }
          let rows = bySeg.get(ki.seg); if (!rows) { rows = []; bySeg.set(ki.seg, rows); }
          rows.push(row);
        }
        for (const [hk, bySeg] of groups) for (const [seg, rows] of bySeg) {
          const day = istDay(hk * HOUR - IST_MS), hh = istHour(hk * HOUR - IST_MS);
          if (this.day !== day) { syncMax = Math.max(syncMax, Date.now() - tSync); await this._openDay(day); tSync = Date.now(); }
          const s = this._stream(day, seg, hh, hk);
          if (!s) { this.c.drops.writeError += rows.length; continue; }
          if (s.gz.writableLength > this.maxPendingBytes) { for (const row of rows) keep.push(row); continue; }
          let text = '', n = 0;
          let set = this.ids.get(seg); if (!set) { set = new Set(); this.ids.set(seg, set); }
          for (const row of rows) {
            if (row.t === null) this.c.noTime++;
            if (this.dedupe) {
              const p = this.last.get(row.k);
              if (p && p.t === row.t && p.ltp === row.ltp && p.ltq === row.ltq && p.vol === row.vol && p.oi === row.oi && p.bid === row.bid && p.ask === row.ask) { this.c.same++; this.m.same++; continue; }
              this.last.set(row.k, row);
            }
            text += this._line(row);
            n++;
            set.add(row.id);
          }
          if (!n) continue;
          try { s.gz.write(text); } catch (e) { this.c.drops.writeError += n; this._err('gzip write', e); continue; }
          const raw = Buffer.byteLength(text);
          s.rows += n; s.raw += raw;
          this.c.rows += n; this.c.raw += raw; this.m.rows += n; this.m.raw += raw;
          if (this.m.firstAt === null) this.m.firstAt = rows[0].r;
          this.m.lastAt = rows[rows.length - 1].r;
          written += n;
        }
        syncMax = Math.max(syncMax, Date.now() - tSync);
        handled = end;
      }
      } catch (e) {
        /* a failure mid-batch: the rows not handed to a stream are counted as lost (writeError), never silent */
        this.c.drops.writeError += batch.length - handled;
        this._err('flush batch', e);
      }
      for (const s of this.streams.values()) if (!s.closing) s.gz.flush(zlib.constants.Z_SYNC_FLUSH);
      /* the longest main-thread stretch of this flush (one slice: grouping + stringify + handing text to zlib) */
      this.c.syncMsLast = syncMax; this.c.syncMsMax = Math.max(this.c.syncMsMax, syncMax);
      if (keep.length) {
        const room = this.maxQueue - this.queue.length;
        if (keep.length > room) { this.c.drops.backpressure += keep.length - Math.max(0, room); keep.length = Math.max(0, room); }
        this.queue = keep.concat(this.queue);
      }
      this._rotateIdle(t);
      await this._maybeManifest(t, false);
      return { written };
    } finally {
      this.c.flushes++;
      this.c.flushMsMax = Math.max(this.c.flushMsMax, Date.now() - t0);
      this._busy = false;
    }
  }

  _line(row) {
    let s = `{"t":${row.t === null ? 'null' : row.t},"r":${row.r},"id":${row.id},"ltp":${row.ltp}`;
    if (row.ltq !== undefined) s += `,"ltq":${row.ltq}`;
    if (row.vol !== undefined) s += `,"vol":${row.vol}`;
    if (row.oi !== undefined) s += `,"oi":${row.oi}`;
    if (row.bid !== undefined) s += `,"bid":${row.bid}`;
    if (row.ask !== undefined) s += `,"ask":${row.ask}`;
    return s + '}\n';
  }

  async _openDay(day) {
    const first = !this.m;
    if (this.m) { await Promise.all([...this.streams.values()].map((s) => this._close(s))); await this._writeManifest(true); }
    this.day = day;
    this.ids = new Map();
    this.last = new Map();
    const f = path.join(this.dir, day, this.manifestName);
    let old = null;
    try { old = readJsonSync(f, { fallback: null }); }
    catch (e) {
      /* a corrupt manifest never stops the archive: it is set aside (kept, renamed) and the day's counts restart */
      this._err('manifest read', e);
      try { fs.renameSync(f, f.replace(/\.json$/, `.corrupt-${this.now()}.json`)); } catch (e2) { this._err('manifest set aside', e2); }
    }
    this.m = { day, version: 1, rows: 0, raw: 0, bytes: 0, same: 0, drops: {}, notWriter: 0, firstAt: null, lastAt: null, files: {}, instruments: { count: 0, bySeg: {} }, ids: {}, writers: [] };
    if (old && old.day === day) {
      /* a restart in the same day: carry the counts on, keep the old files' entries */
      for (const k of ['rows', 'raw', 'bytes', 'same', 'firstAt', 'lastAt']) if (old[k] !== undefined) this.m[k] = old[k];
      this.m.files = old.files || {};
      this.m.writers = Array.isArray(old.writers) ? old.writers.slice(-20) : [];
      this.m.dropsBefore = old.dropsTotal || 0;
      for (const [seg, ids] of Object.entries(old.ids || {})) this.ids.set(seg, new Set(ids));
    }
    this.m.writers.push({ pid: process.pid, from: new Date(this.now()).toISOString() });
    /* the first day of this process counts every drop since start; a later day counts from its midnight */
    this.m.counterBase = first ? this._zero() : { ...this.c, drops: { ...this.c.drops } };
  }

  _stream(day, seg, hh, hk) {
    const key = `${day}/${seg}-${hh}`;
    const have = this.streams.get(key);
    if (have && !have.closing) return have;
    const ddir = path.join(this.dir, day);
    try { fs.mkdirSync(ddir, { recursive: true }); } catch (e) { this._err('mkdir day', e); return null; }
    let name = `${this.prefix}${seg}-${hh}.jsonl.gz`, part = 1;
    while (fs.existsSync(path.join(ddir, name))) { part++; name = `${this.prefix}${seg}-${hh}-p${part}.jsonl.gz`; }
    const file = path.join(ddir, name);
    let out, gz;
    try {
      out = fs.createWriteStream(file, { flags: 'wx' });
      gz = zlib.createGzip({ level: this.level });
    } catch (e) { this._err('open', e); return null; }
    const s = { gz, out, file, name, day, hk, rows: 0, raw: 0, bytes: 0, closing: false, closed: null };
    gz.on('data', (c) => { s.bytes += c.length; this.c.bytes += c.length; if (this.m && this.m.day === day) this.m.bytes += c.length; });
    gz.on('error', (e) => { this._err(`gzip ${name}`, e); });
    out.on('error', (e) => { this._err(`file ${name}`, e); s.closing = true; });
    gz.pipe(out);
    this.streams.set(key, s);
    return s;
  }

  /** end one stream; resolves when its file is closed (the gzip trailer is on disk and counted) */
  _close(s) {
    if (s.closed) return s.closed;
    s.closing = true;
    s.closed = new Promise((res) => {
      const done = () => { this._fileEntry(s, true); res(); };
      s.out.once('close', done); s.out.once('error', done);
    });
    this._fileEntry(s, false);
    try { s.gz.end(); } catch (e) { this._err('close', e); }
    for (const [k, v] of this.streams) if (v === s) this.streams.delete(k);
    return s.closed;
  }

  /** a stream from an earlier IST hour, or another day, is ended (the hour is over) */
  _rotateIdle(t) {
    const hk = Math.floor((t + IST_MS) / HOUR);
    for (const s of [...this.streams.values()]) if (s.hk < hk) this._close(s);
  }

  _fileEntry(s, closed = false) {
    if (!this.m || this.m.day !== s.day) return;
    this.m.files[s.name] = { rows: s.rows, raw: s.raw, bytes: s.bytes, closed };
  }

  async _maybeManifest(t, force) {
    if (!force && t - this._manifestAt < this.manifestEveryMs) return;
    await this._writeManifest(force);
  }

  _manifestBody() {
    const m = this.m;
    for (const s of this.streams.values()) this._fileEntry(s);
    const ids = {}, bySeg = {};
    let count = 0;
    for (const [seg, set] of this.ids) { ids[seg] = [...set].sort((a, b) => a - b); bySeg[seg] = set.size; count += set.size; }
    const base = m.counterBase || this._zero();
    const drops = {};
    for (const k of Object.keys(this.c.drops)) drops[k] = this.c.drops[k] - (base.drops[k] || 0);
    const dropsTotal = (m.dropsBefore || 0) + Object.values(drops).reduce((a, b) => a + b, 0);
    return { ...m, counterBase: undefined, drops, dropsTotal, notWriter: this.c.notWriter - (base.notWriter || 0),
             instruments: { count, bySeg }, ids, updatedAt: new Date(this.now()).toISOString(),
             rowFormat: this.rowFormat || '{t exchange ms, r receive ms, id, ltp, ltq?, vol?, oi?, bid?, ask?} — absent = unknown, never 0' };
  }

  async _writeManifest(force) {
    if (!this.m || this._manifestBusy) return false;
    this._manifestBusy = true;
    this._manifestAt = this.now();
    try {
      const body = JSON.stringify(this._manifestBody(), null, 1);
      const f = path.join(this.dir, this.m.day, this.manifestName);
      await fs.promises.mkdir(path.dirname(f), { recursive: true });
      const tmp = `${f}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, body);
      await fs.promises.rename(tmp, f);
      if (this.lockFile) { const d = new Date(this.now()); await fs.promises.utimes(this.lockFile, d, d); }
      return true;
    } catch (e) { this._err(`manifest${force ? ' (forced)' : ''}`, e); return false; }
    finally { this._manifestBusy = false; }
  }

  _diskCheck(t) {
    if (t - this._diskAt < this.diskEveryMs && this.disk.checkedAt) return;
    this._diskAt = t;
    let gb = null;
    try {
      if (this.diskFreeFn) gb = this.diskFreeFn();
      else { fs.mkdirSync(this.dir, { recursive: true }); const s = fs.statfsSync(this.dir); gb = (s.bavail * s.bsize) / 1e9; }
      this.disk.error = null;
    } catch (e) { this.disk.error = e.message; this._err('statfs', e); }
    this.disk.checkedAt = new Date(t).toISOString();
    if (!isNum(gb)) return;
    this.disk.freeGb = Math.round(gb * 10) / 10;
    this.disk.low = gb < this.minFreeGb;
    this.disk.floor = gb < this.hardFloorGb;
    if (this.disk.low && t - this.disk.lastWarnAt >= HOUR) {
      this.disk.lastWarnAt = t;
      const msg = `[tick-archive] free disk ${this.disk.freeGb} GB < ${this.minFreeGb} GB` + (this.disk.floor ? ` — BELOW the ${this.hardFloorGb} GB floor: tick archiving STOPPED (drops.diskFloor counts what is lost)` : ' — archiving continues; nothing is deleted');
      this.log(msg);
      if (this.notify) { try { this.notify({ p: 'P4', kind: 'tickArchiveDisk', text: msg, freeGb: this.disk.freeGb }); } catch (e) { this._err('notify', e); } }
    }
  }

  /** end every stream and write the manifest (tests, shutdown) — resolves when the files are closed */
  async close() {
    if (this._flushTimer) { clearInterval(this._flushTimer); this._flushTimer = null; }
    if (this._beatTimer) { clearInterval(this._beatTimer); this._beatTimer = null; }
    if (this._retryTimer) { clearInterval(this._retryTimer); this._retryTimer = null; }
    /* drain: a slow disk may have rows held back (backpressure) — wait for the streams, up to drainMs */
    const until = Date.now() + this.drainMs;
    do { await this.flush(); if (this.queue.length) await new Promise((res) => setTimeout(res, 20)); } while (this.queue.length && this.writer && Date.now() < until);
    if (this.queue.length) { this.c.drops.shutdown += this.queue.length; this.queue = []; }
    await Promise.all([...this.streams.values()].map((s) => this._close(s)));
    await this._writeManifest(true);
  }

  /** today's numbers for /api/ticks/status */
  status() {
    const t = this.now();
    const m = this.m && this.m.day === istDay(t) ? this._manifestBody() : null;
    const ist = new Date(t + IST_MS), min = ist.getUTCHours() * 60 + ist.getUTCMinutes();
    let est = null, estWhy = null;
    if (!m || !m.bytes) estWhy = 'no rows written today yet';
    else {
      const first = m.firstAt ? new Date(m.firstAt + IST_MS) : null;
      const fmin = first ? Math.max(SESSION_START_MIN, first.getUTCHours() * 60 + first.getUTCMinutes()) : SESSION_START_MIN;
      const elapsed = Math.min(min, SESSION_END_MIN) - fmin;
      if (min >= SESSION_END_MIN) { est = m.bytes; estWhy = 'session over: today\'s actual bytes'; }
      else if (elapsed < 5) estWhy = 'under 5 session minutes written — too early to extrapolate';
      else { est = Math.round(m.bytes * (SESSION_END_MIN - fmin) / elapsed); estWhy = `today's bytes × ${(SESSION_END_MIN - fmin)} / ${elapsed} session minutes (linear)`; }
    }
    return {
      ok: true, enabled: this.enabled, disabledWhy: this.disabledWhy, writer: this.writer, lock: this.lockWhy, dir: this.dir,
      day: istDay(t),
      today: m ? { rows: m.rows, rawBytes: m.raw, bytes: m.bytes, ratio: m.bytes ? Math.round((m.raw / m.bytes) * 10) / 10 : null,
                   drops: m.dropsTotal, dropsBy: m.drops, same: m.same, instruments: m.instruments, files: Object.keys(m.files).length,
                   firstAt: m.firstAt ? new Date(m.firstAt).toISOString() : null, lastAt: m.lastAt ? new Date(m.lastAt).toISOString() : null } : null,
      estBytesPerDay: est, estMBPerDay: est === null ? null : Math.round(est / 1e5) / 10, estWhy,
      disk: { freeGb: this.disk.freeGb, low: this.disk.low, floor: this.disk.floor, minFreeGb: this.minFreeGb, hardFloorGb: this.hardFloorGb,
              daysLeft: est && this.disk.freeGb !== null ? Math.floor(((this.disk.freeGb - this.minFreeGb) * 1e9) / est) : null, checkedAt: this.disk.checkedAt, error: this.disk.error },
      process: { hooked: this.c.hooked, queued: this.c.queued, rows: this.c.rows, same: this.c.same, notWriter: this.c.notWriter, noTime: this.c.noTime,
                 drops: this.dropsTotal(), dropsBy: { ...this.c.drops }, queue: this.queue.length, maxQueue: this.maxQueue, openFiles: this.streams.size,
                 flushes: this.c.flushes, flushMsMax: this.c.flushMsMax, syncMsMax: this.c.syncMsMax, syncMsLast: this.c.syncMsLast, flushMs: this.flushMs, dedupe: this.dedupe },
      errors: this.errors, lastError: this.lastError,
    };
  }
}

/* ── the process-wide archive, attached to the process-wide feed (dhan-tick-feed.shared) ── */
let _shared = null;
function shared(opts = {}) {
  if (!_shared) _shared = new TickArchive(opts);
  return _shared;
}
/** dhan-tick-feed.shared() calls this once: sets feed.tap. Returns the archive (or null when switched off). */
function attach(feed) {
  if (!feed) return null;
  const a = shared();
  if (!enabledByEnv()) { a.enabled = false; a.disabledWhy = 'TICK_ARCHIVE=0'; }
  const url = String(process.env.DHAN_WS_URL || '');
  if (url && !/dhan\.co/i.test(url) && !process.env.TICK_ARCHIVE_DIR) { a.enabled = false; a.disabledWhy = `DHAN_WS_URL is not Dhan's (${url.slice(0, 40)}) — a test feed is not archived`; }
  if (a.enabled && a.writer === null) a._decideWriter();     // the lock is taken here, never inside the packet loop
  feed.tap = a.tap;
  return a;
}
function peek() { return _shared; }
async function _resetShared() { if (_shared) { const a = _shared; _shared = null; await a.close(); } }

/* ── reader ── */
/** Files of one day in write order: [{ seg, hour, part, file }]. */
function dayFiles(day, { dir = defaultDir() } = {}) {
  if (!DAY_RE.test(String(day))) throw new TypeError(`readTicks: day must be YYYY-MM-DD, got ${day}`);
  let names = [];
  try { names = fs.readdirSync(path.join(dir, day)); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  return names.map((n) => { const m = FILE_RE.exec(n); return m ? { seg: m[1], hour: m[2], part: Number(m[3] || 1), file: path.join(dir, day, n) } : null; })
    .filter(Boolean).sort((a, b) => (a.hour < b.hour ? -1 : a.hour > b.hour ? 1 : a.seg < b.seg ? -1 : a.seg > b.seg ? 1 : a.part - b.part));
}

/**
 * Stream one day's ticks.  filter: { seg, ids (array|Set), from, to (ms, on r unless by:'t'), by }
 * Yields { seg, t, r, id, ltp, ltq?, vol?, oi?, bid?, ask? }. A crash-truncated last gzip member yields
 * every complete row it holds; a half-written last line is skipped and counted in stats.badLines.
 */
async function* readTicks(day, filter = {}, { dir = defaultDir(), stats = {} } = {}) {
  const segs = filter.seg ? new Set([].concat(filter.seg).map((s) => String(s).toUpperCase())) : null;
  const ids = filter.ids ? new Set([...filter.ids].map(Number)) : null;
  const by = filter.by === 't' ? 't' : 'r';
  const from = isNum(filter.from) ? filter.from : -Infinity, to = isNum(filter.to) ? filter.to : Infinity;
  stats.files = 0; stats.rows = 0; stats.badLines = 0;
  for (const f of dayFiles(day, { dir })) {
    if (segs && !segs.has(f.seg)) continue;
    if (isNum(filter.from) || isNum(filter.to)) {
      const hs = Date.parse(`${day}T${f.hour}:00:00Z`) - IST_MS;          // the file's IST hour, by receipt
      if (by === 'r' && (hs + HOUR <= from || hs > to)) continue;
    }
    stats.files++;
    const gun = zlib.createGunzip({ finishFlush: zlib.constants.Z_SYNC_FLUSH });
    const src = fs.createReadStream(f.file);
    src.on('error', (e) => gun.destroy(e));
    let gunErr = null;
    gun.on('error', (e) => { gunErr = e; });
    const rl = readline.createInterface({ input: src.pipe(gun), crlfDelay: Infinity });
    try {
      for await (const line of rl) {
        if (!line) continue;
        let row;
        try { row = JSON.parse(line); } catch (e) { stats.badLines++; stats.lastBad = e.message; continue; }
        if (ids && !ids.has(row.id)) continue;
        const v = row[by];
        if (v !== null && (v < from || v > to)) continue;
        stats.rows++;
        yield { seg: f.seg, ...row };
      }
    } catch (e) { stats.readErrors = (stats.readErrors || 0) + 1; stats.lastReadError = `${path.basename(f.file)}: ${e.message}`; }
    if (gunErr) { stats.gunzipErrors = (stats.gunzipErrors || 0) + 1; stats.lastGunzipError = `${path.basename(f.file)}: ${gunErr.message}`; }
  }
}

/** GET /api/ticks/status — mount from server.js: require('./tick-archive').mount(app) */
function mount(app) {
  app.get('/api/ticks/status', (_req, res) => {
    try {
      const a = peek();
      if (!a) return res.json({ ok: true, attached: false, why: 'the Dhan tick feed has not been created in this process yet (dhan-tick-feed.shared() attaches the archive)', day: istDay(Date.now()) });
      if (a.writer === null && a.enabled) a._decideWriter();
      a._diskCheck(a.now());
      res.json({ attached: true, ...a.status() });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
  return { routes: ['/api/ticks/status'] };
}

module.exports = { TickArchive, attach, shared, peek, _resetShared, readTicks, dayFiles, mount, lttMs, istDay, defaultDir };
