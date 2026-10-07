#!/usr/bin/env node
/* ═══════════════════════════════════════════════════════════════════════════
   bt-btst-otm-grid — buy a grid of OTM calls AND OTM puts at today's close,
   sell tomorrow. Measure how often that made money.

   THE QUESTION
     "OTM ni alag alag strike na OTM 1-1 lot buy kariye, 3x3 ni pair ma, CE PE,
      to BTST levana hoy to profitable chance ketla hoy?"

     Six legs: three OTM calls and three OTM puts, one lot each, bought at the
     close of day T and sold on day T+1. What fraction of days profit?

   THE DATA
     bt-data/bhav — 2,959 NSE bhavcopy files, 2014-09 to 2026-09. Real
     settlement data: per strike, per expiry, open/high/low/close and open
     interest, plus the underlying's close and the contract size that actually
     traded that day.

   WHY THE CLOSE IS NOT LOOK-AHEAD HERE
     bt-lib.js:24 carries a warning: column 20 is the underlying's CLOSING
     level, and two earlier backtests were invalidated by treating it as
     available at the open. This strategy BUYS AT THE CLOSE, so reading the
     close to choose strikes and to price the entry is simultaneous, not
     look-ahead. The exit is strictly the NEXT day. Nothing here reads a price
     from before it existed.

   WHAT THIS CANNOT TELL YOU
     A bhavcopy close is a settlement print, not a fill. Deep OTM options have
     wide bid-ask spreads, and a buyer crosses that spread twice. The run
     therefore reports every figure at several spread assumptions, and the
     zero-spread column should be read as an upper bound that no one can trade.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const fs = require('fs');
const path = require('path');
const { BHAV, loadDay, leg } = require('./bt-lib.js');
const { roundTripCharges } = require('./charges.js');

const args = Object.fromEntries(process.argv.slice(2)
  .filter((a) => a.startsWith('--'))
  .map((a) => { const [k, v] = a.slice(2).split('='); return [k, v === undefined ? 'true' : v]; }));

/* OTM distance as a PERCENTAGE of spot, not a fixed number of points. NIFTY ran
   from ~8,000 to ~24,000 over this window; "three strikes out" means something
   different at each end, and a fixed offset would quietly compare different
   trades across the twelve years. */
const OTM_PCTS = (args.otm || '0.5,1.0,1.5').split(',').map(Number);
const STRIKE_STEP = Number(args.step || 50);
const EXIT = args.exit === 'close' ? 'close' : 'open';   // sell at T+1 open (true BTST) or T+1 close
const SPREAD_PCTS = (args.spreads || '0,2,5').split(',').map(Number);  // half-spread, % of premium, each way
const MIN_OI = Number(args.minOi === undefined ? 0 : args.minOi);
const MIN_PREM = Number(args.minPrem === undefined ? 0.05 : args.minPrem);
/* Used ONLY to turn a charge schedule into a number on days whose bhavcopy does
   not carry the contract size (every file before 2025). It scales both legs of
   the trade identically, so it cannot move the win rate; it is stated because it
   does slightly affect the flat per-order brokerage component. */
const NOMINAL_LOT = Number(args.nominalLot || 75);

const pct = (n, d) => (d > 0 ? (100 * n / d) : null);
const fmt = (x, p = 2) => (x === null || x === undefined || !Number.isFinite(x) ? 'n/a' : x.toFixed(p));

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/* Pick the strike closest to `spot * (1 ± pct)`, snapped to the step, and never
   at or inside the money — an "OTM" leg that is actually ITM is a different
   trade wearing the same name. */
function otmStrike(spot, type, p) {
  const target = type === 'CE' ? spot * (1 + p / 100) : spot * (1 - p / 100);
  let k = Math.round(target / STRIKE_STEP) * STRIKE_STEP;
  if (type === 'CE' && k <= spot) k += STRIKE_STEP;
  if (type === 'PE' && k >= spot) k -= STRIKE_STEP;
  return k;
}

function main() {
  const files = fs.readdirSync(BHAV)
    .filter((f) => f.startsWith('nifty-') && f.endsWith('.csv')).sort();

  const rows = [];
  const skips = { noDay: 0, expiryChanged: 0, legMissing: 0, illiquid: 0, noLot: 0, badUnderlying: 0 };

  let prev = null;
  for (const f of files) {
    let day = null;
    try { day = loadDay(path.join(BHAV, f)); }
    catch (e) { day = null; }
    if (!day) { skips.noDay++; prev = null; continue; }

    const today = prev;
    prev = day;
    if (!today) continue;

    /* The position must be the SAME contracts on both days. When the near
       expiry rolls between T and T+1, day T's legs no longer exist as the near
       series and comparing them is comparing two different instruments. */
    if (today.nearExp !== day.nearExp) { skips.expiryChanged++; continue; }

    /* DATA QUALITY GATE. Nine files in this archive carry 0 in column 20 — the
       underlying's close is simply missing. Left in, they produce a -100%
       overnight "move" and a row whose every derived figure is meaningless.
       A corrupt day is excluded and COUNTED, never averaged in. */
    if (!(today.underlyingClose > 0) || !(day.underlyingClose > 0)) { skips.badUnderlying++; continue; }

    /* THE CONTRACT SIZE IS NOT REQUIRED TO ANSWER THE QUESTION.
       An earlier version of this script skipped every day whose bhavcopy left
       column 28 blank — which is every file before 2025 — and threw away 1,991
       of 2,959 days for a field the headline number does not use. Win rate is
       decided entirely by premium paid versus premium received; the lot only
       scales both sides and cancels.

       So the lot is now OPTIONAL. Days with a real lot get rupee figures. Every
       day, lot or not, counts toward the win rate. The two populations are
       reported separately and never merged. */
    const hasLot = !!today.lot;
    if (!hasLot) skips.noLot++;

    const spot = today.underlyingClose;
    const legs = [];
    let bad = null;
    for (const p of OTM_PCTS) {
      for (const type of ['CE', 'PE']) {
        const strike = otmStrike(spot, type, p);
        const entry = leg(today, type, strike);
        const exitLeg = leg(day, type, strike);
        if (!entry || !exitLeg) { bad = 'legMissing'; break; }
        if (entry.c < MIN_PREM) { bad = 'illiquid'; break; }
        if (MIN_OI > 0 && !(entry.oi >= MIN_OI)) { bad = 'illiquid'; break; }
        legs.push({
          type, strike, otmPct: p,
          entry: entry.c,
          exit: EXIT === 'open' ? exitLeg.o : exitLeg.c,
        });
      }
      if (bad) break;
    }
    if (bad) { skips[bad]++; continue; }

    const lot = today.lot || NOMINAL_LOT;
    const dte = Math.round((Date.parse(today.nearExp) - Date.parse(today.date)) / 86400000);

    rows.push({
      date: today.date, exitDate: day.date, spot, lot, hasLot, dte,
      expiryTomorrow: day.date === day.nearExp,
      legs,
      grossEntry: legs.reduce((s, l) => s + l.entry, 0) * lot,
      grossExit: legs.reduce((s, l) => s + l.exit, 0) * lot,
      move: day.underlyingClose - spot,
      movePct: 100 * (day.underlyingClose - spot) / spot,
    });
  }

  /* ── Apply a spread and charges, then score ───────────────────────────────
     The buyer pays the ask and sells the bid, so a half-spread is charged on
     BOTH ends. Charges are the real Indian option round trip from charges.js —
     brokerage, STT on premium, exchange, SEBI, stamp, GST. */
  function score(list, spreadPct) {
    const s = spreadPct / 100;
    const pnls = [];
    let wins = 0;
    let totalCost = 0, totalNet = 0;
    for (const r of list) {
      const cost = r.grossEntry * (1 + s);
      const proceeds = r.grossExit * (1 - s);
      /* PER LEG. Found in review 2026-09-15: this was ONE roundTripCharges call
         on the basket's average price, so six legs — twelve orders — paid one
         pair of flat brokerage (₹40) instead of six (₹240). Every percentage
         charge is scale-free and unaffected; the flat brokerage was understated
         by ₹200 a day, which flattered every win rate in docs/140. The Python
         port copied the same call, so the parity test could not see it. */
      let charges = 0;
      for (const l of r.legs) charges += roundTripCharges(l.entry, l.exit, r.lot).total;
      const net = proceeds - cost - charges;
      pnls.push(net);
      totalCost += cost;
      totalNet += net;
      if (net > 0) wins++;
    }
    const sorted = pnls.slice().sort((a, b) => a - b);
    return {
      n: list.length,
      wins,
      winPct: pct(wins, list.length),
      totalNet,
      totalCost,
      meanNet: list.length ? totalNet / list.length : null,
      medianNet: quantile(sorted, 0.5),
      p10: quantile(sorted, 0.10),
      p90: quantile(sorted, 0.90),
      worst: sorted[0] ?? null,
      best: sorted[sorted.length - 1] ?? null,
      returnOnCost: totalCost > 0 ? pct(totalNet, totalCost) : null,
    };
  }

  /* MACHINE-READABLE OUTPUT, for the Python research port.
     research/btst_otm_grid.py re-implements this script, and a port is not
     trusted until it reproduces these exact counts and totals. Comparing the
     printed report would compare rounding, not arithmetic. */
  if (args.json) {
    const withLotJ = rows.filter((r) => r.hasLot);
    const bucketOf = (dte) => (dte <= 1 ? '0-1' : dte <= 3 ? '2-3' : dte <= 7 ? '4-7' : '8+');
    const pick = (r) => ({ n: r.n, wins: r.wins, totalNet: +r.totalNet.toFixed(6), totalCost: +r.totalCost.toFixed(6) });
    const byDte = {};
    for (const k of ['0-1', '2-3', '4-7', '8+']) {
      const list = rows.filter((r) => bucketOf(r.dte) === k);
      if (list.length) byDte[k] = pick(score(list, 2));
    }
    console.log(JSON.stringify({
      params: { otm: OTM_PCTS, step: STRIKE_STEP, exit: EXIT, spreads: SPREAD_PCTS,
                minOi: MIN_OI, minPrem: MIN_PREM, nominalLot: NOMINAL_LOT },
      files: files.length,
      usableDays: rows.length,
      withLotDays: withLotJ.length,
      skips,
      all: Object.fromEntries(SPREAD_PCTS.map((sp) => [sp, pick(score(rows, sp))])),
      withLot: Object.fromEntries(SPREAD_PCTS.map((sp) => [sp, pick(score(withLotJ, sp))])),
      byDte2pct: byDte,
      firstDate: rows.length ? rows[0].date : null,
      lastDate: rows.length ? rows[rows.length - 1].date : null,
    }));
    return;
  }

  const out = [];
  const P = (s) => { out.push(s); console.log(s); };

  P('');
  P('═══ BTST 3×3 OTM GRID — three OTM calls + three OTM puts, one lot each ═══');
  P('');
  P(`data        : ${files.length} bhavcopy files, ${files[0]} → ${files[files.length - 1]}`);
  P(`OTM legs    : ${OTM_PCTS.map((p) => p + '%').join(', ')} either side of spot, snapped to ${STRIKE_STEP}`);
  P(`entry       : close of day T   (simultaneous — not look-ahead)`);
  P(`exit        : ${EXIT} of day T+1`);
  P(`usable days : ${rows.length}`);
  P(`skipped     : expiry rolled ${skips.expiryChanged} · leg missing ${skips.legMissing} · `
    + `illiquid ${skips.illiquid} · unreadable ${skips.noDay} · `
    + `underlying missing ${skips.badUnderlying}`);
  P('');

  const withLot = rows.filter((r) => r.hasLot);
  P(`  of which the bhavcopy carried a real contract size: ${withLot.length} `
    + `(${fmt(pct(withLot.length, rows.length), 0)}%) — column 28 is blank before 2025`);
  P('');

  P('── WIN RATE, FULL SAMPLE ───────────────────────────────────────────────');
  P('   Independent of contract size: the lot scales the money paid and the money');
  P('   received identically, so it cancels out of "did this day profit".');
  P('');
  P('half-spread   n      win%     return on premium paid');
  for (const sp of SPREAD_PCTS) {
    const r = score(rows, sp);
    P(`${String(sp + '%').padStart(9)}  ${String(r.n).padStart(5)}  ${fmt(r.winPct, 1).padStart(7)}  `
      + `${fmt(r.returnOnCost, 1).padStart(22)}%`);
  }
  P('');

  P('── RUPEE FIGURES, ONLY THE DAYS WITH A REAL CONTRACT SIZE ──────────────');
  P('   A separate, smaller population. Not merged with the rates above.');
  P('');
  P('half-spread   n      win%      mean ₹     median ₹        p10 ₹       p90 ₹');
  for (const sp of SPREAD_PCTS) {
    const r = score(withLot, sp);
    P(`${String(sp + '%').padStart(9)}  ${String(r.n).padStart(5)}  ${fmt(r.winPct, 1).padStart(7)}  `
      + `${fmt(r.meanNet, 0).padStart(10)}  ${fmt(r.medianNet, 0).padStart(11)}  `
      + `${fmt(r.p10, 0).padStart(11)}  ${fmt(r.p90, 0).padStart(10)}`);
  }
  P('');

  P('── BY DAYS TO EXPIRY, FULL SAMPLE (at 2% half-spread) ──────────────────');
  P('  DTE      n      win%   return on premium paid');
  const buckets = new Map();
  for (const r of rows) {
    const k = r.dte <= 1 ? '0-1' : r.dte <= 3 ? '2-3' : r.dte <= 7 ? '4-7' : '8+';
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(r);
  }
  for (const k of ['0-1', '2-3', '4-7', '8+']) {
    const list = buckets.get(k) || [];
    if (!list.length) continue;
    const r = score(list, 2);
    P(`${k.padStart(5)}  ${String(r.n).padStart(5)}  ${fmt(r.winPct, 1).padStart(7)}  `
      + `${fmt(r.returnOnCost, 1).padStart(21)}%`);
  }
  P('');

  /* How big a move does this actually need? The honest version of "what are my
     chances" is "how often did the market move far enough". */
  P('── HOW BIG A MOVE WAS NEEDED (at 2% half-spread) ───────────────────────');
  const withMove = rows.map((r) => {
    const s = 0.02;
    const cost = r.grossEntry * (1 + s);
    const proceeds = r.grossExit * (1 - s);
    return { abs: Math.abs(r.movePct), net: proceeds - cost };
  });
  const winMoves = withMove.filter((x) => x.net > 0).map((x) => x.abs).sort((a, b) => a - b);
  const loseMoves = withMove.filter((x) => x.net <= 0).map((x) => x.abs).sort((a, b) => a - b);
  P(`  profitable days : n=${winMoves.length}, median overnight move ${fmt(quantile(winMoves, 0.5))}%, `
    + `smallest ${fmt(winMoves[0])}%`);
  P(`  losing days     : n=${loseMoves.length}, median overnight move ${fmt(quantile(loseMoves, 0.5))}%, `
    + `largest ${fmt(loseMoves[loseMoves.length - 1])}%`);
  P('');

  P('── WHAT THIS RUN CANNOT TELL YOU ───────────────────────────────────────');
  P('  A bhavcopy close is a settlement print, not a fill. The 0% half-spread');
  P('  row is an upper bound nobody can trade. Deep OTM options routinely quote');
  P('  wider than 5% of premium, and the buyer crosses it twice.');
  P('  Overnight gap risk is IN this data. Liquidity is not.');
  P('');

  const outFile = args.out || null;
  if (outFile) {
    fs.writeFileSync(outFile, out.join('\n') + '\n');
    console.log(`written: ${outFile}`);
  }
}

main();
