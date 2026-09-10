'use strict';
/**
 * trend-verify — has any trend or momentum signal in this repository ever worked?
 *
 * WHY THIS FILE EXISTS
 *
 * Every other read-out in this system answers *"what is the trend saying?"* and
 * leaves *"was it ever right?"* unasked. That is how a live screen came to
 * publish an **83% hit rate that is five correct calls out of six**, next to a
 * **69.8% win rate that belongs to iron condors**, on a page about direction.
 *
 * So this module computes only the second question, from artefacts already on
 * disk, and it computes nothing that is not backed by a file:
 *
 *   live paper ledgers      data/trend-ride-trades.json, data/gamma-blast-trades.json
 *   the standing backtest   bt-data/result-intraday-{nifty,banknifty,sensex}.json
 *   the confluence learner  data/confluence-weights.json
 *   the confirmation gate   data/confirmed-signals.json
 *
 * THE RULE EVERY FIGURE OBEYS
 *
 * **A rate is never published without the count it came from, and never at all
 * below a minimum sample.** `fo-calibration.js` uses 30 and `calibration.js`
 * uses 200; `confirmed-signals.accuracy()` uses none, which is how six decided
 * calls became "83%". Below the minimum this file returns `UNDER_SAMPLE` and a
 * null rate — the count is still reported, because the count is a fact.
 *
 * AND ONE DISTINCTION THAT CHANGES THE ANSWER
 *
 * A signal that resolved FLAT did not resolve correctly. `confirmed-signals`
 * excludes flats from its denominator, so 41 resolutions with 35 flats become
 * "6 decided, 83%". Both numbers are reported here, side by side, because the
 * gap between them is the finding.
 */

const fs = require('fs');
const path = require('path');
const safeWrite = require('./safe-write');

const MIN_N = 30;          /* below this, no rate is published */
const ROOT = __dirname;

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const pf = (wins, losses) => {
  const w = wins, l = Math.abs(losses);
  if (l === 0) return w === 0 ? null : Infinity;
  return Math.round((w / l) * 100) / 100;
};

/* Through `safe-write.readJsonSync`, not a raw parse. It recovers from a `.bak`
   when a writer crashed mid-write, and it REFUSES to guess when both copies are
   corrupt — which is the behaviour this file needs, because a ledger that fails
   to parse must never be reported as an empty one. `test/perf-budget.test.js`
   ratchets raw `JSON.parse(readFileSync(...))` sites for the same reason. */
const SENTINEL = Symbol('absent');
function readJson(rel) {
  const file = path.join(ROOT, rel);
  try {
    const data = safeWrite.readJsonSync(file, { fallback: SENTINEL });
    if (data === SENTINEL) return { ok: false, error: 'ABSENT' };
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Summarise a closed-trade ledger. `rate` is null below MIN_N — deliberately,
 * and the reason travels with it.
 */
function summarise(label, rows, pnlKey) {
  const list = Array.isArray(rows) ? rows : [];
  const pnls = list.map((r) => num(r[pnlKey] ?? r.pnl ?? r.netPnl ?? r.pts)).filter((x) => x !== null);
  const n = pnls.length;
  if (!n) {
    return { label, n: 0, status: 'NO_ROWS', winRate: null, total: null, pf: null,
             note: 'the ledger holds no closed rows. That is not a zero result — nothing has been '
                 + 'recorded.' };
  }
  const wins = pnls.filter((x) => x > 0);
  const losses = pnls.filter((x) => x < 0);
  const total = Math.round(pnls.reduce((a, b) => a + b, 0) * 100) / 100;
  const factor = pf(wins.reduce((a, b) => a + b, 0), losses.reduce((a, b) => a + b, 0));
  const under = n < MIN_N;
  return {
    label, n, status: under ? 'UNDER_SAMPLE' : 'MEASURED',
    winRate: under ? null : Math.round((wins.length / n) * 1000) / 10,
    wins: wins.length, losses: losses.length,
    total, pf: factor,
    mean: Math.round((total / n) * 100) / 100,
    note: under
      ? `${n} closed trades, under the ${MIN_N} this file will publish a rate from. The total and `
      + 'the profit factor are still shown: they are sums, not estimates of a rate.'
      : `${n} closed paper trades`,
  };
}

/** The live forward tests of the two directional engines that are switched on. */
function liveRecord() {
  const out = [];
  for (const [label, file] of [['trend-ride', 'data/trend-ride-trades.json'],
                               ['gamma-blast', 'data/gamma-blast-trades.json']]) {
    const r = readJson(file);
    if (!r.ok) { out.push({ label, n: 0, status: r.error === 'ABSENT' ? 'NO_LEDGER' : 'UNREADABLE',
                            winRate: null, total: null, pf: null,
                            note: `${file} could not be read (${r.error}). NOT an empty result.` }); continue; }
    const rows = Array.isArray(r.data) ? r.data : (r.data.trades || r.data.rows || []);
    out.push(summarise(label, rows, 'pnl'));
  }
  return out;
}

/**
 * The standing backtest: multi-confirm intraday directional, on real 1-minute
 * index bars. Summarised from the trade arrays rather than from a remembered
 * headline, so the figure cannot drift from the file.
 */
function standingBacktest() {
  const out = [];
  for (const inst of ['nifty', 'banknifty', 'sensex']) {
    const r = readJson(`bt-data/result-intraday-${inst}.json`);
    if (!r.ok) { out.push({ inst: inst.toUpperCase(), status: 'ABSENT', n: 0,
                            note: 'no result artefact on disk' }); continue; }
    const rows = Array.isArray(r.data) ? r.data : (r.data.trades || []);
    const pts = rows.map((x) => num(x.pts)).filter((x) => x !== null);
    if (!pts.length) { out.push({ inst: inst.toUpperCase(), status: 'EMPTY', n: 0 }); continue; }
    const wins = pts.filter((x) => x > 0), losses = pts.filter((x) => x < 0);
    out.push({
      inst: inst.toUpperCase(), status: 'MEASURED', n: pts.length,
      winRate: Math.round((wins.length / pts.length) * 1000) / 10,
      netPoints: Math.round(pts.reduce((a, b) => a + b, 0) * 10) / 10,
      pf: pf(wins.reduce((a, b) => a + b, 0), losses.reduce((a, b) => a + b, 0)),
    });
  }
  return out;
}

/**
 * The confirmation gate's own record, with the flats put back.
 *
 * `confirmed-signals.accuracy()` divides correct calls by DECIDED ones and drops
 * every flat. On the live ledger that turns 41 resolutions into 6, and one
 * correct call out of one into "100%".
 */
function confirmationRecord() {
  const r = readJson('data/confirmed-signals.json');
  if (!r.ok) return { status: r.error === 'ABSENT' ? 'NO_LEDGER' : 'UNREADABLE', resolved: 0,
                      note: `data/confirmed-signals.json could not be read (${r.error}).` };
  /* Shape read from the file, not guessed: { pending[], resolved[], seq }.
     A resolved row carries `correct` and, when the move was under the threshold,
     `flat`. */
  const d = r.data || {};
  const resolved = Array.isArray(d.resolved) ? d.resolved : [];
  const pending = Array.isArray(d.pending) ? d.pending : [];
  const all = resolved.concat(pending);
  const flat = resolved.filter((x) => x && (x.flat === true || x.outcome === 'FLAT'
    || x.result === 'FLAT' || x.correct === null));
  const decided = resolved.filter((x) => !flat.includes(x));
  const correct = decided.filter((x) => x.correct === true || x.result === 'CORRECT'
    || x.outcome === 'CORRECT');
  const nDec = decided.length;
  return {
    status: nDec === 0 ? 'NOTHING_DECIDED' : (nDec < MIN_N ? 'UNDER_SAMPLE' : 'MEASURED'),
    stored: all.length, resolved: resolved.length, flat: flat.length, decided: nDec,
    correct: correct.length,
    /* Published only above the minimum. This is the exact figure the live route
       prints without a gate. */
    hitRate: nDec >= MIN_N ? Math.round((correct.length / nDec) * 1000) / 10 : null,
    note: nDec === 0
      ? 'nothing has resolved to a direction yet.'
      : `${resolved.length} resolutions, of which ${flat.length} were FLAT and are excluded from `
      + `the usual hit rate — leaving ${nDec} decided. A rate from ${nDec} is not a rate, so none `
      + `is published below ${MIN_N}. The raw count is ${correct.length} correct of ${nDec}.`,
  };
}

/**
 * What the learner found the TREND factor to be worth, against the weight it
 * gives it. These two numbers are usually in different files and are never read
 * together, which is how the worst-scoring factor came to carry the largest
 * weight on all three instruments.
 */
function factorRecord() {
  const r = readJson('data/confluence-weights.json');
  if (!r.ok) return { status: r.error === 'ABSENT' ? 'NO_LEDGER' : 'UNREADABLE', note: r.error };
  const d = r.data || {};
  const out = [];
  /* Shape read from the file: { byInst: { NIFTY: { weights{...}, stats{ factor:
     {correct,wrong,n} } } }, trades[], pending[], seq }. */
  const byInst = d.byInst || {};
  for (const inst of Object.keys(byInst)) {
    const blk = byInst[inst];
    if (!blk || typeof blk !== 'object') continue;
    const fac = blk.stats || null;
    const w = blk.weights || null;
    if (!fac && !w) continue;
    const t = fac && (fac.trend || fac.TREND);
    const n = t ? num(t.n ?? t.total ?? t.seen) : null;
    const c = t ? num(t.correct ?? t.hits) : null;
    out.push({
      inst,
      trendSeen: n, trendCorrect: c,
      trendAccuracy: (n && c !== null && n > 0) ? Math.round((c / n) * 1000) / 10 : null,
      trendWeight: w ? num(w.trend ?? w.TREND) : null,
      highestWeightedFactor: w ? Object.keys(w).reduce((a, b) => (num(w[b]) > num(w[a]) ? b : a), Object.keys(w)[0]) : null,
    });
  }
  return { status: out.length ? 'MEASURED' : 'NO_FACTORS', rows: out,
           note: 'accuracy is how often the factor pointed the right way on a closed trade; weight '
               + 'is how much the fusion trusts it. They are read together here on purpose.' };
}

function report() {
  const live = liveRecord();
  const back = standingBacktest();
  const conf = confirmationRecord();
  const fac = factorRecord();

  /* The headline is a count of evidence, not an opinion. */
  const measured = [...live.filter((x) => x.status === 'MEASURED'),
                    ...back.filter((x) => x.status === 'MEASURED')];
  const positive = measured.filter((x) => num(x.pf) !== null && num(x.pf) > 1);

  return {
    minN: MIN_N,
    live, standingBacktest: back, confirmation: conf, factors: fac,
    headline: {
      measuredSets: measured.length,
      withProfitFactorAboveOne: positive.length,
      statement: measured.length === 0
        ? 'nothing has been measured yet'
        : `${positive.length} of ${measured.length} measured directional sets have a profit factor `
        + 'above 1.0.',
    },
    caveat: 'Every figure here is a PAPER or BACKTEST result. A paper loss is real evidence of a '
          + 'problem; a paper profit is not evidence of an edge. No claim of edge is made in either '
          + 'direction by this file — it reports what the ledgers hold.',
  };
}

module.exports = { MIN_N, num, summarise, liveRecord, standingBacktest, confirmationRecord,
                   factorRecord, report };
