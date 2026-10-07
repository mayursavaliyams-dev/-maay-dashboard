#!/usr/bin/env node
/**
 * bt-hl-audit — re-derive today's option high/low from the candle archive and
 * compare it against what the live tracker claims.
 * Run:  npm run audit:hl          (today, against the running server)
 *       node bt-hl-audit.js 2026-09-09
 *
 * WHY THIS EXISTS
 *
 * The whole "Buy Low → Sell High" page rests on one number per leg: today's low.
 * Everything else — how far above the low it is, the entry zone, the sell ladder,
 * the Low→High truth flag — is derived from it. Nothing checked it.
 *
 * The page's own TRUTH column cannot: it asks whether a high arrived after the
 * latest low **inside the same tracker**, so a tracker holding a wrong low
 * answers that question happily and consistently.
 *
 * `data/opt-candles/<date>.json` is written by a different path — the warehouse
 * capture, on its own timer — and holds per-minute OHLC for every leg. So the
 * archive can answer the same question independently, which is the only kind of
 * check worth having.
 *
 * ── WHAT A DISAGREEMENT MEANS, AND WHAT IT DOES NOT ─────────────────────────
 *
 * The two sources do not see the same ticks. The tracker updates on every poll;
 * the archive stores one candle a minute. So:
 *
 *   · the tracker can hold a LOWER low than any candle — it saw a tick between
 *     two candle closes. That is expected and is NOT an error.
 *   · the tracker holding a HIGHER low than the archive's minimum is a real
 *     problem: the archive proves the price traded lower and the tracker missed
 *     it, so "distance above the low" is overstated on that leg.
 *
 * Those two are counted SEPARATELY and never summed into one "mismatch" figure.
 * Merging them would report the tracker's finer resolution as a defect.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const { dataPath } = require('./data-paths');

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Per-leg min of candle LOWS and max of candle HIGHS, plus when they happened. */
const { feedSpikes, cleanBars } = require('./spike-filter');
function fromCandles(dateISO) {
  const f = path.join(dataPath('opt-candles', 'OPT_CANDLES_DIR'), `${dateISO}.json`);
  let day;
  try { day = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) {
    return { ok: false, reason: e.code === 'ENOENT'
      ? `no candle archive for ${dateISO} — nothing to check against, which is NOT the same as agreement`
      : `candle archive unreadable: ${e.message}` };
  }
  const out = new Map();
  let spikeBars = 0;
  /* INVENTED BARS OUT BEFORE ANYTHING IS BELIEVED. (2026-09-14)
     The SENSEX analytics route wrote option-analyzer's SIMULATED chain into the
     tracker whenever Sensibull failed — every OTM leg exactly 5.00 — and those
     bars are in these files. The reconcile below takes the LOWER low, so without
     this `--reconcile --write` would copy them back into data/opthl.
     Judged across the whole day, not leg by leg: an invented chain knocks calls
     AND puts the same way in one minute; a real spot move pushes them apart. */
  const feed = feedSpikes(day.series || {});
  for (const [key, raw] of Object.entries(day.series || {})) {
    if (!Array.isArray(raw) || !raw.length) continue;
    const { bars: series, removed } = cleanBars(key, raw, feed);
    spikeBars += removed;
    let lo = null, hi = null, loAt = null, hiAt = null, bars = 0;
    for (const [ts, , h, l] of series) {
      const H = num(h), L = num(l);
      if (L !== null) { bars++; if (lo === null || L < lo) { lo = L; loAt = ts; } }
      if (H !== null && (hi === null || H > hi)) { hi = H; hiAt = ts; }
    }
    if (lo === null) continue;
    out.set(key, { low: lo, high: hi, lowAt: loAt, highAt: hiAt, bars });
  }
  return { ok: true, legs: out, file: f, spikeBarsCleaned: spikeBars };
}

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 20000 }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode}`));
        try { resolve(JSON.parse(d)); } catch (e) { reject(new Error('not JSON')); }
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('timed out')); });
    req.on('error', reject);
  });
}

/* A tick between two candle closes is real. A tolerance below this is noise, and
   flagging noise as a defect is how a check becomes one people switch off. */
const TOL_PCT = 0.5;

function compare(trackerRows, candleLegs) {
  const rows = [];
  for (const r of trackerRows) {
    const key = `${r.inst}|${r.strike}|${r.type}`;
    const c = candleLegs.get(key);
    const tLow = num(r.low), tHigh = num(r.high);

    if (!c) {
      rows.push({ key, verdict: 'NO_ARCHIVE', trackerLow: tLow, archiveLow: null,
        note: 'the archive has no candles for this leg, so the tracker cannot be checked. '
            + 'Not agreement.' });
      continue;
    }
    if (tLow === null) {
      rows.push({ key, verdict: 'NO_TRACKER_LOW', trackerLow: null, archiveLow: c.low,
        note: 'the tracker reports no low at all' });
      continue;
    }

    const dLow = ((tLow - c.low) / c.low) * 100;
    const dHigh = (tHigh !== null && c.high) ? ((tHigh - c.high) / c.high) * 100 : null;

    let verdict = 'AGREES';
    let note = 'within tolerance of the archive';
    if (dLow > TOL_PCT) {
      verdict = 'LOW_TOO_HIGH';
      note = `the archive shows this leg traded at ${c.low}, below the tracker's ${tLow}. `
           + 'The tracker missed a lower print, so "above low" is overstated for this row.';
    } else if (dLow < -TOL_PCT) {
      verdict = 'LOW_BELOW_ARCHIVE';
      note = `the tracker saw ${tLow}, under the archive's ${c.low}. Expected: it polls faster `
           + 'than one candle a minute. This is finer resolution, NOT an error.';
    } else if (dHigh !== null && dHigh < -TOL_PCT) {
      verdict = 'HIGH_TOO_LOW';
      note = `the archive shows a high of ${c.high}, above the tracker's ${tHigh}. The Low→High `
           + 'truth flag and the sell ladder are both computed from that high.';
    }
    rows.push({ key, verdict, trackerLow: tLow, archiveLow: c.low, lowDiffPct: +dLow.toFixed(2),
      trackerHigh: tHigh, archiveHigh: c.high, highDiffPct: dHigh === null ? null : +dHigh.toFixed(2),
      bars: c.bars, note });
  }
  return rows;
}

async function run({ date, base } = {}) {
  const d = date || new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  const cand = fromCandles(d);
  if (!cand.ok) return { ok: false, date: d, reason: cand.reason };

  let api;
  try {
    api = await getJson(`${base || 'http://127.0.0.1:3000'}/api/opt-at-low?min=0&minRangePct=0`);
  } catch (e) {
    return { ok: false, date: d,
      reason: `the tracker did not answer (${e.message}). The archive was read fine, so this is a `
            + 'server problem, not a data problem — and it is UNCHECKED, not agreeing.' };
  }

  const rows = compare(api.rows || [], cand.legs);
  const tally = rows.reduce((m, r) => { m[r.verdict] = (m[r.verdict] || 0) + 1; return m; }, {});
  const checkable = rows.filter((r) => r.verdict !== 'NO_ARCHIVE' && r.verdict !== 'NO_TRACKER_LOW');
  const wrong = rows.filter((r) => r.verdict === 'LOW_TOO_HIGH' || r.verdict === 'HIGH_TOO_LOW');

  return {
    ok: true, date: d,
    trackerRows: (api.rows || []).length,
    archiveLegs: cand.legs.size,
    checkable: checkable.length,
    tally,
    wrongPct: checkable.length ? +(100 * wrong.length / checkable.length).toFixed(1) : null,
    worst: [...wrong].sort((a, b) => Math.abs(b.lowDiffPct || 0) - Math.abs(a.lowDiffPct || 0)).slice(0, 12),
    rows,
    tolerancePct: TOL_PCT,
    note: 'LOW_BELOW_ARCHIVE is NOT counted as wrong: the tracker polls faster than one candle a '
        + 'minute, so seeing a lower tick than any candle close is finer resolution, not an error. '
        + 'Only the tracker being ABOVE the archive is a miss.',
  };
}

/**
 * The same check against the PERSISTED daily archive rather than the live
 * tracker — `data/opthl/<date>.json`, which is what every historical claim on
 * the Buy Low page is read from once the day is over.
 *
 * This is the one that can cover a day with a capture gap. The live tracker only
 * ever holds today, so it can never be asked about a morning it missed.
 */
function auditArchiveDay(dateISO) {
  const cand = fromCandles(dateISO);
  if (!cand.ok) return { ok: false, date: dateISO, reason: cand.reason };

  let hl;
  try {
    hl = JSON.parse(fs.readFileSync(path.join(dataPath('opthl', 'OPTHL_DIR'), `${dateISO}.json`), 'utf8'));
  } catch (e) {
    return { ok: false, date: dateISO,
      reason: e.code === 'ENOENT' ? 'no persisted high/low for this day' : `unreadable: ${e.message}` };
  }

  const rows = [];
  for (const [inst, legs] of Object.entries(hl.strikes || {})) {
    for (const [leg, v] of Object.entries(legs || {})) {
      const m = String(leg).match(/^(\d+)_(CE|PE)$/);
      if (!m) continue;
      const key = `${inst}|${m[1]}|${m[2]}`;
      const c = cand.legs.get(key);
      const sLow = num(v.low), sHigh = num(v.high);
      if (!c) { rows.push({ key, verdict: 'NO_ARCHIVE', storedLow: sLow, candleLow: null }); continue; }
      if (sLow === null) { rows.push({ key, verdict: 'NO_STORED_LOW', storedLow: null, candleLow: c.low }); continue; }

      const dLow = ((sLow - c.low) / c.low) * 100;
      const dHigh = (sHigh !== null && c.high) ? ((sHigh - c.high) / c.high) * 100 : null;
      let verdict = 'AGREES';
      if (dLow > TOL_PCT) verdict = 'LOW_TOO_HIGH';
      else if (dLow < -TOL_PCT) verdict = 'LOW_BELOW_ARCHIVE';
      else if (dHigh !== null && dHigh < -TOL_PCT) verdict = 'HIGH_TOO_LOW';
      rows.push({ key, verdict, storedLow: sLow, candleLow: c.low, lowDiffPct: +dLow.toFixed(2),
        storedHigh: sHigh, candleHigh: c.high, highDiffPct: dHigh === null ? null : +dHigh.toFixed(2),
        bars: c.bars });
    }
  }

  const tally = rows.reduce((m, r) => { m[r.verdict] = (m[r.verdict] || 0) + 1; return m; }, {});
  const checkable = rows.filter((r) => r.verdict !== 'NO_ARCHIVE' && r.verdict !== 'NO_STORED_LOW');
  const wrong = rows.filter((r) => r.verdict === 'LOW_TOO_HIGH' || r.verdict === 'HIGH_TOO_LOW');
  return {
    ok: true, date: dateISO, storedLegs: rows.length, candleLegs: cand.legs.size,
    checkable: checkable.length, tally,
    wrongPct: checkable.length ? +(100 * wrong.length / checkable.length).toFixed(1) : null,
    worst: [...wrong].sort((a, b) => Math.abs(b.lowDiffPct || 0) - Math.abs(a.lowDiffPct || 0)).slice(0, 8),
  };
}

/**
 * RECONCILE — merge the candle extremes into the persisted daily high/low.
 *
 * Measured 2026-09-10: the tracker SAMPLES the chain on a poll; the candle file
 * AGGREGATES every tick inside a minute. On an ordinary day the two agree to
 * within a rupee. On SENSEX expiry they do not, because an out-of-the-money
 * option collapses inside the final minute:
 *
 *     SENSEX 73900 PE   tracker low 4.95   candle low 0.20   at 15:29
 *     SENSEX 74100 PE   tracker low 9.40   candle low 0.20   at 15:29
 *
 * 95 of 216 SENSEX legs disagreed that day; NIFTY and BANKNIFTY, which did not
 * expire, disagreed on ZERO of 352. It is not a defect in the tracker's logic —
 * a sampler cannot see between its own samples — but the number the page prints
 * is wrong all the same, and everything derived from it (distance above the low,
 * the entry zone, the sell ladder) is wrong with it.
 *
 * Both sources are real observations, so the reconciled extreme is simply the
 * lower low and the higher high. Nothing is invented and nothing is discarded:
 * every changed leg keeps what it said before, in `wasLow` / `wasHigh`.
 *
 * DRY RUN unless `--write` is passed. This is the owner's record of what the
 * market did, and rewriting it is a decision, not a cleanup.
 */
function reconcileDay(dateISO, { write = false } = {}) {
  const cand = fromCandles(dateISO);
  if (!cand.ok) return { ok: false, date: dateISO, reason: cand.reason };

  const f = path.join(dataPath('opthl', 'OPTHL_DIR'), `${dateISO}.json`);
  let hl;
  try { hl = JSON.parse(fs.readFileSync(f, 'utf8')); }
  catch (e) { return { ok: false, date: dateISO, reason: `high/low file unreadable: ${e.message}` }; }

  let lows = 0, highs = 0, legs = 0;
  const changed = [];
  for (const [inst, legMap] of Object.entries(hl.strikes || {})) {
    for (const [leg, v] of Object.entries(legMap || {})) {
      const m = String(leg).match(/^(\d+)_(CE|PE)$/);
      if (!m) continue;
      const c = cand.legs.get(`${inst}|${m[1]}|${m[2]}`);
      if (!c) continue;
      legs++;
      const sLow = num(v.low), sHigh = num(v.high);
      let hit = false;
      if (c.low !== null && (sLow === null || c.low < sLow)) {
        if (v.wasLow === undefined) v.wasLow = sLow;
        v.low = c.low; v.lowAt = c.lowAt; v.lowFrom = 'candles'; lows++; hit = true;
      }
      if (c.high !== null && (sHigh === null || c.high > sHigh)) {
        if (v.wasHigh === undefined) v.wasHigh = sHigh;
        v.high = c.high; v.highAt = c.highAt; v.highFrom = 'candles'; highs++; hit = true;
      }
      if (hit && changed.length < 8) {
        changed.push({ key: `${inst}|${m[1]}|${m[2]}`, wasLow: sLow, nowLow: v.low,
                       wasHigh: sHigh, nowHigh: v.high });
      }
    }
  }

  if (write && (lows || highs)) {
    hl.reconciledAt = new Date().toISOString();
    hl.reconciledFrom = 'data/opt-candles — the lower low and the higher high of the two sources';
    require('./safe-write').writeJsonSync(f, hl, { backup: true });
  }
  return { ok: true, date: dateISO, legs, lowsFixed: lows, highsFixed: highs, changed, wrote: !!write && !!(lows || highs) };
}

/**
 * Repair archived lows that are INVENTED prices. (2026-09-14, docs/143)
 *
 * `reconcileDay` can only LOWER a low, so it cannot undo a 5.00 low written by the
 * simulated SENSEX chain — the real minimum is higher. This does the opposite, for
 * those rows only: a saved low is raised when it equals an invented bar in that
 * day's candles, to the minimum of that leg's bars once invented bars are removed.
 *
 * DRY RUN unless `write`. Every changed row keeps `wasLow`, `lowFrom:
 * 'invented-removed'`, and the file records when and by what rule. A second run
 * never overwrites the original `wasLow`.
 */
function repairInventedDay(dateISO, { write = false } = {}) {
  const cf = path.join(dataPath('opt-candles', 'OPT_CANDLES_DIR'), `${dateISO}.json`);
  const hf = path.join(dataPath('opthl', 'OPTHL_DIR'), `${dateISO}.json`);
  let day, hl;
  try { day = JSON.parse(fs.readFileSync(cf, 'utf8')); }
  catch (e) { return { ok: false, date: dateISO, reason: `candles unreadable: ${e.message}` }; }
  try { hl = JSON.parse(fs.readFileSync(hf, 'utf8')); }
  catch (e) { return { ok: false, date: dateISO, reason: `high/low file unreadable: ${e.message}` }; }

  const series = day.series || {};
  const feed = feedSpikes(series);
  const rows = [];
  for (const [key, raw] of Object.entries(series)) {
    if (!Array.isArray(raw)) continue;
    const invented = raw.filter((b) => Array.isArray(b) && feed.has(`${key}|${b[0]}`));
    if (!invented.length) continue;
    const [inst, strike, type] = key.split('|');
    const rec = (hl.strikes && hl.strikes[inst] || {})[`${strike}_${type}`];
    if (!rec) continue;
    const saved = num(rec.low);
    if (saved === null) continue;
    if (!invented.some((b) => Math.abs(num(b[3]) - saved) < 1e-9)) continue;
    const clean = cleanBars(key, raw, feed).bars;
    let lo = null, loAt = null;
    for (const b of clean) { const L = num(b[3]); if (L !== null && L > 0 && (lo === null || L < lo)) { lo = L; loAt = b[0]; } }
    if (lo === null || lo <= saved) continue;
    rows.push({ key, saved, clean: lo });
    if (write) {
      if (rec.wasLow === undefined) rec.wasLow = saved;
      rec.low = lo; rec.lowAt = loAt; rec.lowFrom = 'invented-removed';
    }
  }
  if (write && rows.length) {
    hl.inventedRepairedAt = new Date().toISOString();
    hl.inventedRepairRule = 'docs/143 — a low equal to a simulated-chain bar is raised to the leg minimum with those bars removed';
    require('./safe-write').writeJsonSync(hf, hl, { backup: true });
  }
  return { ok: true, date: dateISO, repaired: rows.length, rows, wrote: !!write && rows.length > 0 };
}

if (require.main === module && process.argv.includes('--repair-invented')) {
  const write = process.argv.includes('--write');
  const dir = dataPath('opthl', 'OPTHL_DIR');
  const days = fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).map((x) => x.slice(0, 10)).sort();
  console.log(`\n  invented-low repair — ${write ? 'WRITING' : 'DRY RUN (pass --write to apply)'}\n`);
  let total = 0;
  for (const d of days) {
    const r = repairInventedDay(d, { write });
    if (!r.ok || !r.repaired) continue;
    total += r.repaired;
    const worst = r.rows.slice().sort((a, b) => (b.clean - b.saved) - (a.clean - a.saved))[0];
    console.log(`  ${d}  ${String(r.repaired).padStart(4)} lows   worst ${worst.key} ${worst.saved} → ${worst.clean}`);
  }
  console.log(`\n  total ${total} archived low(s) ${write ? 'repaired' : 'would be repaired'}\n`);
}

if (require.main === module && process.argv.includes('--reconcile')) {
  const write = process.argv.includes('--write');
  const dir = dataPath('opthl', 'OPTHL_DIR');
  const days = fs.readdirSync(dir).filter((x) => x.endsWith('.json')).map((x) => x.replace('.json', '')).sort();
  console.log(`\n  high/low reconcile — ${write ? 'WRITING' : 'DRY RUN (pass --write to apply)'}\n`);
  console.log('  date         legs   lows fixed   highs fixed');
  let tl = 0, th = 0;
  for (const d of days) {
    const r = reconcileDay(d, { write });
    if (!r.ok) { console.log(`  ${d}   ${r.reason}`); continue; }
    tl += r.lowsFixed; th += r.highsFixed;
    console.log(`  ${d}  ${String(r.legs).padStart(5)}${String(r.lowsFixed).padStart(13)}${String(r.highsFixed).padStart(14)}`);
    /* Print only the side that actually moved. The first version printed the low
       every time a leg changed, so a leg whose HIGH moved rendered as
       `low 0.1 -> 0.1` — a change with no change in it. */
    for (const c of r.changed.slice(0, 2)) {
      const parts = [];
      if (c.nowLow !== c.wasLow) parts.push(`low ${c.wasLow} -> ${c.nowLow}`);
      if (c.nowHigh !== c.wasHigh) parts.push(`high ${c.wasHigh} -> ${c.nowHigh}`);
      console.log(`      ${c.key.padEnd(20)} ${parts.join('  ·  ')}`);
    }
  }
  console.log(`\n  ${tl} lows and ${th} highs would${write ? ' (and did)' : ''} move.`);
  console.log('  Every changed leg keeps its previous value in wasLow / wasHigh — nothing is discarded.\n');
  process.exit(0);
}

if (require.main === module && process.argv.includes('--archive')) {
  const dir = dataPath('opthl', 'OPTHL_DIR');
  const days = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')).sort();
  console.log('\n  high/low audit — the PERSISTED archive, every day on disk\n');
  console.log('  date         stored  checkable   AGREES  LOW_TOO_HIGH  HIGH_TOO_LOW  finer   wrong%');
  let tw = 0, tc = 0;
  for (const d of days) {
    const r = auditArchiveDay(d);
    if (!r.ok) { console.log(`  ${d}   ${r.reason}`); continue; }
    const t = r.tally;
    tw += (t.LOW_TOO_HIGH || 0) + (t.HIGH_TOO_LOW || 0); tc += r.checkable;
    console.log(`  ${d}  ${String(r.storedLegs).padStart(6)}${String(r.checkable).padStart(11)}`
      + `${String(t.AGREES || 0).padStart(9)}${String(t.LOW_TOO_HIGH || 0).padStart(14)}`
      + `${String(t.HIGH_TOO_LOW || 0).padStart(14)}${String(t.LOW_BELOW_ARCHIVE || 0).padStart(7)}`
      + `${String(r.wrongPct).padStart(9)}%`);
    if (r.worst.length) {
      for (const w of r.worst.slice(0, 3)) {
        console.log(`      ${w.key.padEnd(20)} stored ${String(w.storedLow).padStart(9)} `
          + `candles ${String(w.candleLow).padStart(9)}  ${w.lowDiffPct > 0 ? '+' : ''}${w.lowDiffPct}%  ${w.verdict}`);
      }
    }
  }
  console.log(`\n  across every day: ${tw} of ${tc} checkable legs disagree in the direction that `
    + `matters = ${tc ? (100 * tw / tc).toFixed(1) : '—'}%`);
  console.log('  "finer" = the stored low is BELOW every candle. Expected, not an error.\n');
  process.exit(tw ? 1 : 0);
}

/* The live audit runs only when no other mode was asked for. It used to run after
   `--repair-invented` too, appending an unrelated report to the repair output. */
if (require.main === module && !process.argv.some((a) => ['--repair-invented', '--reconcile', '--archive'].includes(a))) {
  (async () => {
    const date = process.argv.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
    const r = await run({ date });
    if (!r.ok) { console.log(`\n  UNCHECKED — ${r.reason}\n`); process.exit(2); }

    console.log(`\n  high/low audit — ${r.date}`);
    console.log(`  tracker rows ${r.trackerRows} · archive legs ${r.archiveLegs} · checkable ${r.checkable}\n`);
    for (const [k, v] of Object.entries(r.tally).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${String(v).padStart(5)}  ${k}`);
    }
    console.log(`\n  disagreements that matter: ${r.wrongPct}% of checkable rows`);
    if (r.worst.length) {
      console.log('\n  worst:');
      for (const w of r.worst) {
        console.log(`    ${w.key.padEnd(22)} tracker ${String(w.trackerLow).padStart(9)} `
          + `archive ${String(w.archiveLow).padStart(9)}  ${w.lowDiffPct > 0 ? '+' : ''}${w.lowDiffPct}%  ${w.verdict}`);
      }
    }
    console.log(`\n  ${r.note}\n`);
    process.exit(r.wrongPct > 0 ? 1 : 0);
  })();
}

module.exports = { run, fromCandles, compare, auditArchiveDay, reconcileDay, repairInventedDay, TOL_PCT };
