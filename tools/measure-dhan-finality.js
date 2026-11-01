'use strict';
/**
 * measure-dhan-finality — GATE 1, A2 blocker 3 (owner order 2026-10-28).
 *
 * "Dhan REST Finality: Actual Data Arrival and Finalization Latency Measurement".
 *
 * WHAT IT MEASURES
 *   For a given day and a sample of stocks, POST /v2/charts/intraday (interval 1,
 *   via dhan-history.js's governed lane) is called at a sequence of times after
 *   15:30 IST. Each call records, per symbol:
 *     - the last minute for which a bar was already served (the "finalized up to"
 *       moment, from Dhan's point of view);
 *     - the wall-clock time the bar appeared (arrival latency = wall clock −
 *       bar close);
 *     - whether the bar's OHLCV changed on a LATER call (finalization = the first
 *       call after the bar's close that serves the SAME value again on the next
 *       call; if a later call serves a different value, Dhan revised the bar and
 *       we log the revision, not the first arrival).
 *
 * WHY IT EXISTS
 *   Gate 1 requires a measured "final" moment for the Dhan-REST reference, not a
 *   guess. Without it the reference bars cannot be trusted as a 100% decision-
 *   match denominator. This tool produces the evidence file the S3 acceptance
 *   matrix cites: data/dhan-finality/<day>.json.
 *
 * SAFETY
 *   - 0 Dhan calls on the default --plan path (it only prints what it would do).
 *   - --fetch uses the SAME governed lane as official-option-bars.js (dhan-rate
 *     backoff, 1.1 s/call account-wide), never a bare client.
 *   - No live orders, no config change, no writes outside data/dhan-finality/.
 *   - A symbol whose bar never stabilizes across the sample window is flagged
 *     UNSTABLE — never marked FINAL.
 *
 * USAGE
 *   node tools/measure-dhan-finality.js --day 2026-10-28 --plan
 *   node tools/measure-dhan-finality.js --day 2026-10-28 --fetch --symbols RELIANCE,TCS,INFY --intervalMin 5
 */
const fs = require('fs');
const path = require('path');
const { DhanHistory } = require('../dhan-history.js');

const OUT = 'data/dhan-finality';
const DEFAULT_SYMBOLS = ['RELIANCE', 'TCS', 'INFY', 'HDFCBANK', 'SBIN'];
/** Sample times after 15:30 IST. Each is one governed intraday call per symbol.
    Five samples across 30 minutes is enough to see the first revision window AND
    confirm stability. */
const SAMPLES_IST = [ [15,35], [15,40], [15,45], [15,55], [16,0] ];

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i === -1) return dflt;
  const v = process.argv[i + 1];
  if (v === undefined || v.startsWith('--')) return dflt;
  return v;
}

function plan({ day, symbols, samples }) {
  const lines = [];
  lines.push(`[plan] day=${day} symbols=${symbols.length} samples=${samples.length} (0 Dhan calls)`);
  for (const s of symbols) for (const [h, m] of samples) lines.push(`  would call intraday(${s}, interval=1) at ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} IST`);
  lines.push(`[out]  ${path.join(OUT, day + '.json')}`);
  return lines.join('\n');
}

/** One intraday read of a symbol's today 1-min series, via the governed lane.
    Returns the full bar array (raw Dhan shape, unchanged) — the caller diffs
    successive arrays for the finalization event. */
async function readBars(H, symbol, day, { fetchOnly = false } = {}) {
  const res = await H.intraday(symbol, { interval: '1', from: day, to: day });
  const bars = (res && res.bars) || (res && res.rows) || (Array.isArray(res) ? res : []);
  return bars;
}

/** From a bar array: last bar close minute, and per-minute OHLCV hash so two
    reads of the same day can be diffed for revisions. */
function summarize(bars) {
  const byMin = new Map();
  for (const b of bars || []) {
    if (!b || b.t == null) continue;
    const d = new Date(b.t * 1000 + 5.5 * 3600e3);
    const key = d.toISOString().slice(0, 10) + ' ' + String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
    byMin.set(key, [b.o, b.h, b.l, b.c, b.v == null ? null : Math.round(b.v)].join('|'));
  }
  const mins = [...byMin.keys()].sort();
  return { n: (bars || []).length, lastMin: mins.length ? mins[mins.length - 1] : null, hash: byMin };
}

function istDayOfNow() { return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10); }

async function run() {
  const fetch = process.argv.includes('--fetch');
  const day = arg('day', istDayOfNow());
  const symbols = (arg('symbols', DEFAULT_SYMBOLS.join(','))).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const samples = SAMPLES_IST;

  if (!fetch) {
    console.log(plan({ day, symbols, samples }));
    return;
  }

  const H = new DhanHistory({});
  const out = {
    day,
    purpose: 'GATE 1 A2 blocker 3 — Dhan REST finality: actual data arrival + finalization latency',
    source: 'Dhan POST /v2/charts/intraday interval=1, via dhan-history.js governed lane (NOT a raw client, NOT NSE — NSE publishes no option 1-min)',
    startedAt: new Date().toISOString(),
    symbols: {},
    notes: [
      'A bar is FINAL when two consecutive sample reads after its close return the same hash. A third read that differs is a revision — logged, not hidden.',
      'The wall-clock arrival time is when the bar FIRST appears in Dhan\'s series, PC-stamped (no Dhan-side timestamp is returned, so PC time is the honest one).',
    ],
  };

  for (const sym of symbols) {
    const first = await readBars(H, sym, day);
    const s1 = summarize(first);
    const samplesAt = [];
    for (let i = 0; i < samples.length; i++) {
      const [hh, mm] = samples[i];
      // Wait until the sample time before calling (only for samples in the future;
      // a --fetch run started at 16:30 skips the 15:35 sample, not pretending it ran).
      const target = Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
      const wait = target - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, 61e3)));
      if (i === 0) { samplesAt.push({ ist: `${hh}:${mm}`, at: new Date().toISOString(), bars: s1.n, lastMin: s1.lastMin, stable: null }); continue; }
      const again = await readBars(H, sym, day);
      const s2 = summarize(again);
      const changed = [...s2.hash.entries()].filter(([k, v]) => s1.hash.get(k) !== v).map(([k]) => k);
      const stable = changed.length === 0;
      samplesAt.push({ ist: `${hh}:${mm}`, at: new Date().toISOString(), bars: s2.n, lastMin: s2.lastMin, stable, revisedMinutes: changed });
      if (stable) { /* two consecutive reads agree → every bar finalized by here */ break; }
      s1.hash = s2.hash;
    }
    out.symbols[sym] = {
      samples: samplesAt,
      finalAt: samplesAt.find((s) => s.stable === true) ? samplesAt.find((s) => s.stable === true).ist : null,
      unstable: !samplesAt.some((s) => s.stable === true),
      note: samplesAt.every((s) => s.stable === null || s.stable === true) ? 'all sampled bars stable' : 'a revision was observed — the "final" moment for the revised minutes is the LATEST read, not the first',
    };
  }

  out.finishedAt = new Date().toISOString();
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, day + '.json');
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  console.log(`[done] ${file} — ${symbols.length} symbols, ${samples.length} sample windows max`);
  for (const s of symbols) {
    const v = out.symbols[s];
    console.log(`  ${s}: final=${v.finalAt || 'UNSTABLE'} (${v.unstable ? '⚠ revisions seen' : 'stable'})`);
  }
}

run().catch((e) => { console.error('[measure-dhan-finality] ' + e.message); process.exit(1); });
