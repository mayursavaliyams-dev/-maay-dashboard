'use strict';
/* tools/tick-archive-bench.js — the disk estimate for the raw tick archive (T85, docs/243 §5).
 *
 * Drives the REAL TickArchive (tick-archive.js) with a synthetic session into a temp directory and
 * measures gzip bytes per row, then scales to a day. Nothing is written under data/.
 *
 *   node tools/tick-archive-bench.js [--minutes 60] [--rate 1386] [--instruments 3966] [--dayRows 32000000]
 *
 * Defaults (grade in brackets):
 *   rate 1,386 packets/s      [Measured] data/data-panel/2026-10-12.jsonl, Dhan feed msgsPerMin summed 09:15-15:30
 *                                        (31.2 M in session, 32.0 M for the whole day; 10-08 33.7 M, 10-09 30.3 M)
 *   instruments 3,966         [Estimated] option-config wsEstimate (213 stocks, 2,982 stock-option legs,
 *                                        126 index-option legs, 645 other ids) — the session's live count is not logged
 *   packet mix                [Opinion]  each instrument equally likely; options = FULL packets (ltq, vol, oi, bid, ask),
 *                                        stocks = QUOTE (ltq, vol), indices = TICKER (ltp); 60 % of packets are trades,
 *                                        40 % are book-only changes (ltp/vol same, bid or ask moves) — no packet is an exact
 *                                        repeat, so the dedupe saves nothing here (real days: some saving, UNKNOWN until measured)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const TA = require('../tick-archive.js');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const MINUTES = arg('minutes', 60), RATE = arg('rate', 1386), INSTR = arg('instruments', 3966), DAY_ROWS = arg('dayRows', 32000000);

/* deterministic PRNG so two runs give the same bytes */
let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);

const N_IDX = 5, N_STK = 213, N_OPT = INSTR - N_IDX - N_STK;
const inst = [];
for (let i = 0; i < INSTR; i++) {
  const kind = i < N_IDX ? 'IDX' : i < N_IDX + N_STK ? 'STK' : 'OPT';
  const seg = kind === 'IDX' ? 'IDX_I' : kind === 'STK' ? 'NSE_EQ' : (i % 9 === 0 ? 'BSE_FNO' : 'NSE_FNO');
  const id = kind === 'IDX' ? 13 + i : kind === 'STK' ? 1000 + i * 7 : 35000 + i * 13;
  const px = kind === 'IDX' ? 25000 + i * 10000 : kind === 'STK' ? 200 + rnd() * 3000 : 2 + rnd() * 400;
  inst.push({ kind, k: `${seg}:${id}`, px: Math.round(px * 20) / 20, vol: Math.floor(rnd() * 1e6), oi: Math.floor(rnd() * 5e6), lot: kind === 'OPT' ? 25 + Math.floor(rnd() * 40) * 25 : 1, spread: 0.05 * (1 + Math.floor(rnd() * 4)) });
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tick-bench-'));
  const start = Date.parse('2026-10-13T09:15:00+05:30');
  const clock = { t: start };
  const a = new TA.TickArchive({ dir, now: () => clock.t, timer: false, lock: false, diskFree: () => 150, maxQueue: 1e7, log: () => {} });
  a.writer = true;
  const steps = MINUTES * 60 * 4;                 // a flush every 250 ms of simulated time → then every 4 s really matters only for latency
  const perStep = RATE / 4;
  let carry = 0, flushAt = start + 4000, pushNs = 0n, pushes = 0; const syncMs = [];
  const wall0 = Date.now();
  for (let s = 0; s < steps; s++) {
    clock.t = start + s * 250;
    carry += perStep; const k = Math.floor(carry); carry -= k;
    for (let j = 0; j < k; j++) {
      const x = inst[Math.floor(rnd() * INSTR)];
      const recv = clock.t + Math.floor(rnd() * 250);
      const trade = x.kind === 'IDX' || rnd() < 0.6;
      if (trade) {
        x.px = Math.max(0.05, Math.round((x.px + (Math.floor(rnd() * 5) - 2) * 0.05 * (x.kind === 'IDX' ? 10 : 1)) * 20) / 20);
        if (x.kind !== 'IDX') { x.ltq = x.lot * (1 + Math.floor(rnd() * 6)); x.vol += x.ltq; }
        if (x.kind === 'OPT' && rnd() < 0.3) x.oi += (Math.floor(rnd() * 5) - 2) * x.lot;
      }
      const q = { last_price: x.px, ltt: Math.floor((recv - 50 - Math.floor(rnd() * 900)) / 1000), at: recv };
      if (x.kind !== 'IDX') q.volume = x.vol;
      let b = null;
      if (x.kind === 'OPT') {
        q.oi = x.oi; q.depthOk = true;
        const bid = Math.max(0.05, Math.round((x.px - x.spread * (rnd() < 0.5 ? 1 : 2)) * 20) / 20), ask = Math.round((x.px + x.spread * (rnd() < 0.5 ? 1 : 2)) * 20) / 20;
        q.depth = { buy: [{ price: bid }], sell: [{ price: ask }] };
        b = Buffer.alloc(14); b[0] = 8; b.writeUInt16LE(x.ltq || x.lot, 12);
      } else if (x.kind === 'STK') { b = Buffer.alloc(14); b[0] = 4; b.writeUInt16LE(x.ltq || 1, 12); }
      const p0 = process.hrtime.bigint(); a.tap(x.k, q, b); pushNs += process.hrtime.bigint() - p0; pushes++;
    }
    if (clock.t >= flushAt) {
      await a.flush(); syncMs.push(a.c.syncMsLast); flushAt += 4000;
      /* the bot's event loop runs between flushes (zlib finishes on the thread pool and its output reaches the file);
         a bench that never yields would only measure its own backlog */
      await new Promise((r) => setImmediate(r));
    }
  }
  await a.close();
  const m = JSON.parse(fs.readFileSync(path.join(dir, '2026-10-13', 'manifest.json'), 'utf8'));
  const bpr = m.bytes / m.rows, rawPr = m.raw / m.rows;
  const dayBytes = bpr * DAY_ROWS;
  let freeGb = null; try { const s = fs.statfsSync(path.join(__dirname, '..')); freeGb = (s.bavail * s.bsize) / 1e9; } catch (e) { console.warn('statfs:', e.message); }
  const out = {
    simulated: { minutes: MINUTES, ratePerSec: RATE, instruments: INSTR, packets: a.c.hooked, rows: m.rows, same: m.same, drops: m.dropsTotal, reconciles: a.c.hooked === m.rows + m.same + m.dropsTotal, files: Object.keys(m.files).length },
    measured: { gzipBytes: m.bytes, rawBytes: m.raw, bytesPerRow: Math.round(bpr * 100) / 100, rawBytesPerRow: Math.round(rawPr * 10) / 10, ratio: Math.round((m.raw / m.bytes) * 10) / 10,
                tapUsPerPacket: Math.round(Number(pushNs / BigInt(pushes)) / 10) / 100,
                flushSyncMs: (() => { const v = syncMs.slice().sort((x, y) => x - y); return { p50: v[Math.floor(v.length / 2)], p99: v[Math.floor(v.length * 0.99)], max: v[v.length - 1], flushes: v.length }; })(), wallSec: Math.round((Date.now() - wall0) / 100) / 10 },
    day: { rows: DAY_ROWS, MB: Math.round(dayBytes / 1e6), GBper250Days: Math.round((dayBytes * 250) / 1e8) / 10 },
    disk: { freeGb: freeGb === null ? null : Math.round(freeGb * 10) / 10, daysToFloor20GB: freeGb === null ? null : Math.floor(((freeGb - 20) * 1e9) / dayBytes) },
  };
  console.log(JSON.stringify(out, null, 1));
  fs.rmSync(dir, { recursive: true, force: true });
})().catch((e) => { console.error(e); process.exit(1); });
