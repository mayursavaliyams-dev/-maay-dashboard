#!/usr/bin/env node
/**
 * bt-expiry-1200.js — the short strangle, across every index expiry we hold data for.
 *
 * WHAT IT READS
 *   bt-data/bhav-multi/idx-YYYYMMDD.csv — NSE's own F&O bhavcopy, 2014-09-01 to
 *   2026-09-24, for NIFTY, BANKNIFTY, FINNIFTY and MIDCPNIFTY. Real option OHLC,
 *   real underlying closes. 2965 trading days, 1.26 crore option rows, 1329 expiries
 *   that actually resolved inside the archive. Nothing here is simulated.
 *
 * THE RULE, AND WHY IT CANNOT SEE THE FUTURE
 *   Entry  — at the CLOSE of the trading day N sessions before expiry. The strikes are
 *            chosen from THAT SAME close, and both legs are filled at THAT SAME close,
 *            so every number in the decision and the fill exists at one instant.
 *            (bt-lib.js carries the scar: two earlier backtests were invalidated for
 *            choosing strikes from a close and filling at that morning's open.)
 *   Exit   — at expiry, at intrinsic value against the underlying's settlement close.
 *            A short strangle held to expiry does not get to choose its exit.
 *   No stop, no target, no adjustment. This measures the RAW premium edge; a stop is a
 *   separate question and adding one here would mix two measurements.
 *
 * THE UNIT IS ONE OPTION, NOT ONE LOT
 *   NIFTY's lot has been 25, 50, 65 and 75 across this period, and the legacy files
 *   (before 2024-07) do not carry it at all. Everything below is PREMIUM POINTS PER
 *   UNIT, which is lot-independent. Costs that are a percentage of premium are in
 *   those points. Brokerage is a flat rupee amount per order and therefore CANNOT be
 *   expressed per unit without a lot size, so it is reported separately, for the era
 *   whose files carry one.
 *
 * WHAT A GRID IS AND IS NOT
 *   Several offsets and OTM distances are run. Every cell is printed. Reading the best
 *   cell as "the edge" is selection bias — that is what bt-validate.js's deflated
 *   Sharpe exists to punish. The base case is declared BEFORE the grid is read.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DIR = process.env.BHAV_MULTI_DIR || path.join(__dirname, 'bt-data', 'bhav-multi');
const SYMBOLS = (process.env.BT_SYMBOLS || 'NIFTY,BANKNIFTY,FINNIFTY,MIDCPNIFTY').split(',');

/* columns, from the file's own header (see bt-lib.js) */
const C = { date: 0, sym: 7, expiry: 9, strike: 11, type: 12, open: 14, high: 15, low: 16, close: 17, under: 20, oi: 22, vol: 24, lot: 28 };

const n = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };
const pct = (a, b) => (b ? (100 * a) / b : null);
const r2 = (x) => (x === null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

/* ── proportional round-trip cost of a SHORT option, in premium points per unit ──
 * STT is 0.1% of the SELL premium; exchange transaction 0.03503% and SEBI 0.0001% on
 * both sides; stamp 0.003% on the BUY side; GST 18% on the exchange and SEBI parts.
 * Brokerage is a flat rupee figure per order and is NOT here — see the header. */
function costPoints(sell, buy) {
  const stt = sell * 0.001;
  const exch = (sell + buy) * 0.0003503;
  const sebi = (sell + buy) * 0.000001;
  const stamp = buy * 0.00003;
  const gst = (exch + sebi) * 0.18;
  return stt + exch + sebi + stamp + gst;
}

/* ── pass 1: the calendar, the underlying, and where each expiry lands ─────────── */
function scan() {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.csv')).sort();
  const under = new Map();       // sym -> Map(date -> underlying close)
  const expiries = new Map();    // sym -> Set(expiry)
  const lotAt = new Map();       // sym|date -> lot, when the file carries one
  for (const f of files) {
    const text = fs.readFileSync(path.join(DIR, f), 'utf8');
    let pos = 0;
    while (pos < text.length) {
      let end = text.indexOf('\n', pos);
      if (end < 0) end = text.length;
      const line = text.slice(pos, end); pos = end + 1;
      if (!line) continue;
      const c = line.split(',');
      const sym = c[C.sym];
      if (!SYMBOLS.includes(sym)) continue;
      const date = c[C.date], exp = c[C.expiry];
      if (!under.has(sym)) { under.set(sym, new Map()); expiries.set(sym, new Set()); }
      const u = n(c[C.under]);
      if (u !== null && u > 0 && !under.get(sym).has(date)) under.get(sym).set(date, u);
      if (/^\d{4}-\d{2}-\d{2}$/.test(exp)) expiries.get(sym).add(exp);
      const L = n(c[C.lot]);
      if (L !== null && L > 0) lotAt.set(sym + '|' + date, L);
    }
  }
  return { files, under, expiries, lotAt };
}

/* ── pass 2: price the legs on the entry days the calendar picked out ──────────── */
function run({ offsets, otms }) {
  const { files, under, expiries, lotAt } = scan();

  /* every (symbol, expiry, offset) that we can both enter and settle */
  const want = new Map();        // entryDate -> [{sym, expiry, offset, spot, settle}]
  const calendar = {};
  let resolvable = 0, unresolved = 0;
  for (const sym of SYMBOLS) {
    const dates = [...(under.get(sym) || new Map()).keys()].sort();
    const idx = new Map(dates.map((d, i) => [d, i]));
    calendar[sym] = { tradingDays: dates.length, expiries: 0 };
    for (const exp of [...(expiries.get(sym) || new Set())].sort()) {
      const at = idx.get(exp);
      if (at === undefined) { unresolved++; continue; }   // the expiry day itself is not in the archive
      calendar[sym].expiries++;
      resolvable++;
      for (const off of offsets) {
        const e = dates[at - off];
        if (!e) continue;
        const spot = under.get(sym).get(e), settle = under.get(sym).get(exp);
        if (!(spot > 0) || !(settle > 0)) continue;
        if (!want.has(e)) want.set(e, []);
        want.get(e).push({ sym, expiry: exp, offset: off, entryDate: e, spot, settle });
      }
    }
  }

  const trades = [];
  const skipped = { noLeg: 0, noStrike: 0 };
  for (const f of files) {
    const date = f.slice(4, 8) + '-' + f.slice(8, 10) + '-' + f.slice(10, 12);
    const jobs = want.get(date);
    if (!jobs) continue;

    /* rows for this day, indexed by expiry -> type -> strike */
    const byExp = new Map();
    const text = fs.readFileSync(path.join(DIR, f), 'utf8');
    let pos = 0;
    while (pos < text.length) {
      let end = text.indexOf('\n', pos);
      if (end < 0) end = text.length;
      const line = text.slice(pos, end); pos = end + 1;
      if (!line) continue;
      const c = line.split(',');
      const sym = c[C.sym];
      if (!SYMBOLS.includes(sym)) continue;
      const k = sym + '|' + c[C.expiry];
      let m = byExp.get(k);
      if (!m) { m = { CE: new Map(), PE: new Map() }; byExp.set(k, m); }
      const t = c[C.type];
      if (t !== 'CE' && t !== 'PE') continue;
      const close = n(c[C.close]);
      if (close === null || close <= 0) continue;          // a leg with no close did not trade
      /* A CLOSE IS NOT PROOF THAT ANYONE TRADED.
         The bhavcopy prints a settlement price for contracts with no trades at all, and
         MIDCPNIFTY's first pass showed 3.83% of the index per expiry at a profit factor
         of 51 — a number that cannot be earned in a market anybody can get filled in.
         Volume and open interest are carried so the same result can be re-read with the
         untradeable legs removed. It is the live feed's untraded-leg defect wearing a
         twelve-year costume. */
      m[t].set(n(c[C.strike]), { close, vol: n(c[C.vol]) || 0, oi: n(c[C.oi]) || 0 });
    }

    for (const j of jobs) {
      const m = byExp.get(j.sym + '|' + j.expiry);
      if (!m) { skipped.noStrike++; continue; }
      for (const otm of otms) {
        /* the nearest LISTED strike beyond the target distance, on each side */
        const ceTarget = j.spot * (1 + otm / 100);
        const peTarget = j.spot * (1 - otm / 100);
        let ce = null, pe = null;
        for (const s of m.CE.keys()) if (s >= ceTarget && (ce === null || s < ce)) ce = s;
        for (const s of m.PE.keys()) if (s <= peTarget && (pe === null || s > pe)) pe = s;
        if (ce === null || pe === null) { skipped.noStrike++; continue; }
        const ceRow = m.CE.get(ce), peRow = m.PE.get(pe);
        const cePrem = ceRow.close, pePrem = peRow.close;
        if (!(cePrem > 0) || !(pePrem > 0)) { skipped.noLeg++; continue; }
        const traded = ceRow.vol > 0 && peRow.vol > 0;

        const ceExit = Math.max(0, j.settle - ce);
        const peExit = Math.max(0, pe - j.settle);
        const credit = cePrem + pePrem;
        const paidBack = ceExit + peExit;
        const cost = costPoints(cePrem, ceExit) + costPoints(pePrem, peExit);
        trades.push({
          sym: j.sym, expiry: j.expiry, entryDate: j.entryDate, offset: j.offset, otm,
          spot: j.spot, settle: j.settle, ce, pe, cePrem, pePrem, ceExit, peExit,
          credit, paidBack, gross: credit - paidBack, net: credit - paidBack - cost, cost,
          /* POINTS DO NOT COMPARE ACROSS INDICES.
             MIDCPNIFTY trades near 12,000 and NIFTY near 23,000, and their lots differ
             again, so "272 points on MIDCPNIFTY beats 12 on NIFTY" says almost nothing.
             The same result as a percentage of the underlying is comparable, and it is
             also what a capital-weighted portfolio would actually earn. */
          netPct: pct(credit - paidBack - cost, j.spot),
          movePct: pct(j.settle - j.spot, j.spot),
          traded, ceVol: ceRow.vol, peVol: peRow.vol, ceOi: ceRow.oi, peOi: peRow.oi,
          lot: lotAt.get(j.sym + '|' + j.entryDate) || null,
        });
      }
    }
  }
  return { trades, calendar, resolvable, unresolved, skipped };
}

/* ── statistics ─────────────────────────────────────────────────────────────── */
function stats(rows, key = 'net') {
  if (!rows.length) return null;
  const v = rows.map((r) => r[key]);
  const wins = v.filter((x) => x > 0), losses = v.filter((x) => x <= 0);
  const sum = v.reduce((a, b) => a + b, 0);
  const mean = sum / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, v.length - 1));
  const grossWin = wins.reduce((a, b) => a + b, 0);
  const grossLoss = -losses.reduce((a, b) => a + b, 0);
  return {
    trades: v.length,
    winPct: r2(pct(wins.length, v.length)),
    totalPts: r2(sum),
    meanPts: r2(mean),
    medianPts: r2([...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]),
    sd: r2(sd),
    sharpePerTrade: r2(sd ? mean / sd : null),
    profitFactor: r2(grossLoss ? grossWin / grossLoss : null),
    worst: r2(Math.min(...v)),
    best: r2(Math.max(...v)),
  };
}

function table(title, groups) {
  console.log(`\n  ${title}`);
  console.log('    ' + 'group'.padEnd(14) + 'trades'.padStart(7) + 'win%'.padStart(7) + 'mean'.padStart(9) + 'median'.padStart(9) + 'total'.padStart(11) + 'PF'.padStart(7) + 'worst'.padStart(10));
  for (const [name, rows] of groups) {
    const s = stats(rows);
    if (!s) { console.log('    ' + String(name).padEnd(14) + '        —'); continue; }
    console.log('    ' + String(name).padEnd(14)
      + String(s.trades).padStart(7) + String(s.winPct).padStart(7) + String(s.meanPts).padStart(9)
      + String(s.medianPts).padStart(9) + String(s.totalPts).padStart(11)
      + String(s.profitFactor === null ? '—' : s.profitFactor).padStart(7) + String(s.worst).padStart(10));
  }
}

const groupBy = (rows, f) => {
  const m = new Map();
  for (const r of rows) { const k = f(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
  return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
};

if (require.main === module) {
  const OFFSETS = (process.env.BT_OFFSETS || '1,2,3,5').split(',').map(Number);
  const OTMS = (process.env.BT_OTMS || '1,1.5,2,3').split(',').map(Number);
  const BASE_OFF = Number(process.env.BT_BASE_OFFSET || 2);
  const BASE_OTM = Number(process.env.BT_BASE_OTM || 1.5);

  console.log('\n  SHORT STRANGLE, every index expiry in the archive');
  console.log(`  data      : ${DIR}`);
  console.log(`  symbols   : ${SYMBOLS.join(', ')}`);
  console.log(`  base case : sell ${BASE_OTM}% OTM at the close ${BASE_OFF} sessions before expiry, held to settlement`);
  console.log('  unit      : premium POINTS per option, net of percentage costs (brokerage reported separately)\n');

  const t0 = Date.now();
  const { trades, calendar, resolvable, unresolved, skipped } = run({ offsets: OFFSETS, otms: OTMS });
  console.log(`  read in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  console.log('\n  THE ARCHIVE');
  for (const [sym, c] of Object.entries(calendar)) {
    console.log(`    ${sym.padEnd(11)} ${String(c.tradingDays).padStart(5)} trading days, ${String(c.expiries).padStart(4)} expiries resolved here`);
  }
  console.log(`    ${'TOTAL'.padEnd(11)} ${String(resolvable).padStart(5)} expiries usable · ${unresolved} listed but never settled inside the archive`);
  console.log(`    legs unavailable: ${skipped.noLeg} · strike not listed: ${skipped.noStrike}`);

  const base = trades.filter((t) => t.offset === BASE_OFF && t.otm === BASE_OTM);
  const s = stats(base);
  const g = stats(base, 'gross');
  console.log('\n  THE BASE CASE');
  console.log(`    expiries traded : ${s.trades}`);
  console.log(`    win rate        : ${s.winPct}%`);
  console.log(`    mean per expiry : ${s.meanPts} points   (gross ${g.meanPts}, so costs took ${r2(g.meanPts - s.meanPts)})`);
  console.log(`    median          : ${s.medianPts} points`);
  console.log(`    total           : ${s.totalPts} points`);
  console.log(`    profit factor   : ${s.profitFactor}`);
  console.log(`    best / worst    : +${s.best} / ${s.worst} points on one expiry`);
  console.log(`    per-trade Sharpe: ${s.sharpePerTrade}  (mean ÷ standard deviation, not annualised)`);

  /* the same base case, measured in a unit that compares across indices */
  const tableP = (title, groups) => {
    console.log(`\n  ${title}  (net result as a % of the underlying — comparable across indices)`);
    console.log('    ' + 'group'.padEnd(14) + 'trades'.padStart(7) + 'win%'.padStart(7) + 'mean%'.padStart(9) + 'median%'.padStart(9) + 'total%'.padStart(10) + 'PF'.padStart(7) + 'worst%'.padStart(9));
    for (const [name, rows] of groups) {
      const s = stats(rows, 'netPct');
      console.log('    ' + String(name).padEnd(14)
        + String(s.trades).padStart(7) + String(s.winPct).padStart(7) + String(s.meanPts).padStart(9)
        + String(s.medianPts).padStart(9) + String(s.totalPts).padStart(10)
        + String(s.profitFactor === null ? '—' : s.profitFactor).padStart(7) + String(s.worst).padStart(9));
    }
  };
  tableP('BY SYMBOL', groupBy(base, (t) => t.sym));
  tableP('BY YEAR', groupBy(base, (t) => t.expiry.slice(0, 4)));

  /* ── the same study, with the untradeable legs removed ──────────────────── */
  const liquid = base.filter((t) => t.traded);
  console.log(`\n  ONLY THE LEGS THAT ACTUALLY TRADED THAT DAY  (${liquid.length} of ${base.length} expiries keep both legs; ${base.length - liquid.length} are dropped because a leg had zero volume and only a settlement print)`);
  tableP('BY SYMBOL, tradeable only', groupBy(liquid, (t) => t.sym));

  /* THE WORST RUN, NOT THE WORST TRADE.
     A profit factor of 4 and a 86% win rate say nothing about how deep the hole gets
     between the wins, and the hole is what ends an account. */
  {
    const seq = [...liquid].sort((a, b) => a.expiry.localeCompare(b.expiry));
    let eq = 0, peak = 0, dd = 0, ddAt = null, run = 0, worstRun = 0, worstRunAt = null;
    for (const t of seq) {
      eq += t.netPct;
      if (eq > peak) { peak = eq; run = 0; }
      if (peak - eq > dd) { dd = peak - eq; ddAt = t.expiry; }
      if (t.netPct <= 0) { run++; if (run > worstRun) { worstRun = run; worstRunAt = t.expiry; } } else run = 0;
    }
    console.log(`\n  THE HOLE BETWEEN THE WINS  (tradeable legs only, ${seq.length} expiries)`);
    console.log(`    deepest drawdown : ${r2(dd)}% of underlying, bottoming at the ${ddAt} expiry`);
    console.log(`    against a total of ${r2(eq)}% over the whole period — the drawdown is ${r2(100 * dd / Math.abs(eq || 1))}% of everything ever made`);
    console.log(`    longest losing run: ${worstRun} expiries in a row, ending ${worstRunAt}`);
  }

  table('BY SYMBOL', groupBy(base, (t) => t.sym));
  table('BY YEAR', groupBy(base, (t) => t.expiry.slice(0, 4)));
  table('BY MOVE INTO EXPIRY', groupBy(base, (t) => {
    const a = Math.abs(t.movePct);
    return a < 0.5 ? 'quiet <0.5%' : a < 1 ? '0.5-1%' : a < 2 ? '1-2%' : a < 3 ? '2-3%' : 'violent 3%+';
  }));

  console.log('\n  THE GRID — every cell, so the best one cannot be mistaken for the finding');
  console.log('    ' + 'offset/OTM'.padEnd(12) + OTMS.map((o) => (o + '%').padStart(12)).join(''));
  for (const off of OFFSETS) {
    let line = '    ' + (off + ' sessions').padEnd(12);
    for (const otm of OTMS) {
      const cell = stats(trades.filter((t) => t.offset === off && t.otm === otm));
      line += (cell ? `${cell.meanPts}/${cell.winPct}%` : '—').padStart(12);
    }
    console.log(line);
  }
  console.log('    each cell: mean points per expiry / win rate');

  /* brokerage, for the era whose files carry a contract size */
  const withLot = base.filter((t) => t.lot > 0);
  if (withLot.length) {
    const rupeeNet = withLot.reduce((a, t) => a + t.net * t.lot - 80, 0);   // 4 orders x Rs 20
    const rupeeGross = withLot.reduce((a, t) => a + t.net * t.lot, 0);
    console.log('\n  IN RUPEES, where the file carries a lot size (the UDiFF era only)');
    console.log(`    expiries        : ${withLot.length} of ${base.length}`);
    console.log(`    one lot per leg : Rs ${Math.round(rupeeGross).toLocaleString('en-IN')} before brokerage`);
    console.log(`    less Rs 80 per expiry (4 orders at Rs 20): Rs ${Math.round(rupeeNet).toLocaleString('en-IN')}`);
    console.log(`    brokerage is ${r2(100 * (rupeeGross - rupeeNet) / Math.abs(rupeeGross || 1))}% of the result — this is why it is not folded into the points`);
  }

  /* ── THE REPO'S OWN GATE ────────────────────────────────────────────────────
   * A high win rate and a fat profit factor are exactly what an overfitted strategy
   * looks like. bt-validate.js exists to refuse that: the Probabilistic Sharpe asks
   * whether the Sharpe survives the sample size, the skew and the fat tails, and the
   * DEFLATED Sharpe then charges for how many variants were tried — and this run tried
   * every cell of the grid, so the number of trials is not one, it is the grid. */
  {
    const V = require('./bt-validate.js');
    /* The gate runs on the TRADEABLE set. Grading the whole set would be grading
       settlement prints nobody could have been filled at — and it is exactly those
       prints that turned MIDCPNIFTY's profit factor into 51. */
    const seq = [...liquid].sort((a, b) => a.expiry.localeCompare(b.expiry)).map((t) => t.netPct / 100);
    const trials = OFFSETS.length * OTMS.length;
    const psr = V.probabilisticSharpe(seq, 0);
    const dsr = V.deflatedSharpe(seq, trials);
    const wf = V.walkForward(seq, (x) => x, { trainWin: 200, testWin: 50 });
    const kf = V.purgedKFold(seq, 5, 1);
    console.log('\n  DOES IT SURVIVE THE REPO\'S OWN VALIDATION GATE?');
    console.log(`    per-expiry Sharpe      : ${psr.sr}   (skew ${psr.skew}, kurtosis ${psr.kurt} — a short strangle's return is not a bell curve, and the gate is told so)`);
    console.log(`    probabilistic Sharpe   : ${r2(psr.psr * 100)}%  — confidence the true Sharpe is above zero given ${psr.n} expiries, the skew and the fat tail`);
    console.log(`    DEFLATED Sharpe        : ${r2(dsr.dsr * 100)}%  — the same question after charging for the ${trials} grid variants tried`);
    console.log(`    verdict                : ${dsr.verdict}   (the benchmark it had to beat was a Sharpe of ${dsr.srBenchmark}, which is what the best of ${trials} random variants would show)`);
    console.log(`    walk-forward           : ${wf.folds.length} rolling out-of-sample folds, ${wf.oosTrades} expiries, OOS Sharpe ${wf.oosSharpe}, OOS win ${wf.oosWinRate}%`);
    console.log(`    purged 5-fold          : fold Sharpes ${kf.foldSharpes.join(', ')} (mean ${kf.meanFoldSharpe}, spread ${kf.stdFoldSharpe})`);
  }

  const out = path.join(__dirname, 'bt-data', 'expiry-1200-trades.json');
  fs.writeFileSync(out, JSON.stringify({
    builtAt: new Date().toISOString(),
    rule: { entry: 'close, N sessions before expiry', exit: 'intrinsic at settlement', base: { offset: BASE_OFF, otm: BASE_OTM } },
    archive: { dir: DIR, calendar, resolvable, unresolved, skipped },
    grid: OFFSETS.flatMap((off) => OTMS.map((otm) => ({ offset: off, otm, ...stats(trades.filter((t) => t.offset === off && t.otm === otm)) }))),
    base: stats(base), baseGross: stats(base, 'gross'),
    trades: base,
  }));
  console.log(`\n  every base-case trade written to ${path.relative(__dirname, out)}\n`);
}

module.exports = { run, stats, costPoints };
