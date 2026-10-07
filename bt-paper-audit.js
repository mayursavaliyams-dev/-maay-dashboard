#!/usr/bin/env node
/**
 * bt-paper-audit — what the paper engines actually did, and whether the number
 * can be trusted at all.
 * Run:  npm run audit:paper
 *
 * WHY THIS EXISTS
 *
 * Four engines have been writing paper trades for months. 221 closed trades sit
 * in `data/`, every one carrying a `pnl` and a `charges`. Nobody had ever added
 * them up.
 *
 * Adding them up takes ten lines. The reason this file is longer is the thing
 * that happened when they were added up: **the one profitable engine's profit
 * lived entirely in rows with an impossible entry price.** [MEASURED 2026-09-09]
 *
 *     ai-agents   136 trades   40.4% win   +396,238   mean +2,914   median -504
 *
 * A mean of +2,914 against a median of -504 is the signature of a few enormous
 * winners carrying everything, and those are the rows to distrust first, not last.
 * They were:
 *
 *     NIFTY CE          61 trades, only 25 DISTINCT entry prices    +408,547
 *     everything else   75 trades, every entry distinct              -12,310
 *
 * `entry` was exactly `100` in 37 of them. Every other entry price in the whole
 * ledger occurs once. A repeated identical option premium is not a market
 * distribution.
 *
 * So this file does not just total a ledger. **It refuses to report a total for a
 * ledger whose rows fail a plausibility check**, because a P&L computed from
 * fabricated-looking inputs is worse than no P&L: it is a number someone will act
 * on.
 *
 * THREE VERDICTS
 *
 *   MEASURED       the rows look like trades, and here is the total
 *   UNTRUSTWORTHY  the rows contain an impossibility; the total is withheld
 *   EMPTY          there is nothing to measure. Not a zero P&L
 *
 * WHAT IS NOT CLAIMED ANYWHERE
 *
 * That any of this is an edge. These are PAPER fills at the chain's LTP, with no
 * slippage, no queue position, and no partial fills. A paper loss is real evidence
 * of a problem; a paper profit is not evidence of an edge.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { dataPath } = require('./data-paths');

const c = (n, s) => `\x1b[${n}m${s}\x1b[0m`;

const LEDGERS = [
  { id: 'ai-agents', file: 'ai-agents-trades.json', env: 'AI_AGENTS_TRADES_FILE',
    label: 'AI agents — 5-stage deal pipeline', targetPct: 40 },
  /* A condor has four legs and therefore no single `entry` or `side`. Saying so
     here is what stops the malformed-row check condemning every row of the one
     engine with a claimed edge — which is exactly what it did on the first run. */
  { id: 'strangle', file: 'strangle-trades.json', env: 'STRANGLE_TRADES_FILE',
    label: 'Strangle / condor — the selling edge', legs: 'multi' },
  { id: 'trend-ride', file: 'trend-ride-trades.json', env: 'TREND_RIDE_TRADES_FILE',
    label: 'Trend ride — directional buying' },
  { id: 'gamma-blast', file: 'gamma-blast-trades.json', env: 'GAMMA_BLAST_TRADES_FILE',
    label: 'Gamma blast — expiry-day buying' },
];

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Both shapes in use: `pnl` (three engines) and `pnlAbs` (strangle). */
const pnlOf = (t) => num(t.pnl) ?? num(t.pnlAbs);

function load(spec) {
  let f;
  try { f = dataPath(spec.file, spec.env); } catch (e) { return { rows: null, error: e.message }; }
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const rows = Array.isArray(j) ? j : (j.trades || j.rows || j.closed || []);
    return { rows: Array.isArray(rows) ? rows : [], error: null, file: f };
  } catch (e) {
    if (e.code === 'ENOENT') return { rows: [], error: null, file: f, absent: true };
    /* Unreadable is not empty. Reporting 0 trades for a file full of them would
       be the same failure this repository keeps finding. */
    return { rows: null, error: `${e.code || 'ERR'}: ${e.message}`, file: f };
  }
}

/* ── the plausibility checks ─────────────────────────────────────────────────
 *
 * Each returns a finding or null. None of them is clever; all of them are things
 * a real ledger cannot contain. */

/** The one entry premium repeated so often it cannot be a market price (or null). Shared by
    checkRepeatedEntry and splitPlausible so the audit and the AI Agents page never disagree. */
function repeatedEntry(rows) {
  const counts = new Map();
  for (const t of rows) {
    const e = num(t.entry);
    if (e === null) continue;
    counts.set(e, (counts.get(e) || 0) + 1);
  }
  if (!counts.size) return null;
  const [price, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  const withEntry = [...counts.values()].reduce((a, b) => a + b, 0);
  /* One repeated price is normal for a round number in a thin book. A price that
     is a fifth of the whole ledger, while every other price occurs once, is not. */
  if (n < 5 || n / withEntry < 0.1) return null;
  return { price, n, withEntry, counts };
}

/**
 * 05-10-2026 (owner's "START" on the 04-10 audit): the AI Agents page headline showed
 * +₹3,85,591 — 39 NIFTY CE rows with entry exactly 100 carried +₹4,09,195 and the 122 real
 * trades were −₹23,604. Split a ledger into the rows that can be trades and the rows that
 * cannot, so a page can show the real number first and the rest beside it. Rows are never
 * deleted — only kept out of the headline, with the reason.
 */
function splitPlausible(rows) {
  const r = repeatedEntry(rows || []);
  if (!r) return { good: rows || [], bad: [], why: null };
  const good = [], bad = [];
  for (const t of rows) (num(t.entry) === r.price ? bad : good).push(t);
  return { good, bad, why: `entry premium ${r.price} repeated in ${r.n} of ${r.withEntry} rows — not a market price` };
}

function checkRepeatedEntry(rows) {
  const r = repeatedEntry(rows);
  if (!r) return null;
  const { price, n, withEntry, counts } = r;
  const singles = [...counts.values()].filter((x) => x === 1).length;
  const pnl = rows.filter((t) => num(t.entry) === price).reduce((a, t) => a + (pnlOf(t) || 0), 0);
  return {
    id: 'repeated-entry-price',
    detail: `entry price ${price} occurs ${n} times out of ${withEntry} rows that have one, while `
          + `${singles} other prices occur exactly once. A repeated identical option premium is not `
          + `a market distribution. Those ${n} rows carry ${pnl.toFixed(0)} of the P&L.`,
    carriedPnl: Math.round(pnl),
  };
}

/**
 * A trade whose exit precedes its entry is not a trade.
 *
 * This check finds NOTHING in data/ai-agents-trades.json today, and the reason is
 * worth writing down.
 *
 * While investigating the 37 frozen rows below, their timestamps looked like
 * "opened 18:31, closed 09:31" and "opened 23:15, closed 09:41" — an exit before
 * its own entry. That reading was WRONG: it compared the time of day and dropped
 * the date. Those are positions held overnight, which is forward in time and
 * perfectly ordinary. This check, which compares whole timestamps, says so.
 *
 * It is kept because the impossibility is real even where the ledger is clean,
 * and because it is the check that corrected the person writing it. Causality is
 * not a heuristic.
 */
function checkTimeOrder(rows) {
  const bad = [];
  for (const t of rows) {
    const a = Date.parse(t.openedAt || t.at || '');
    const b = Date.parse(t.exitAt || t.closedAt || '');
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (b <= a) bad.push(t);
  }
  if (!bad.length) return null;
  const pnl = bad.reduce((s, t) => s + (pnlOf(t) || 0), 0);
  return {
    id: 'exit-before-entry',
    detail: `${bad.length} of ${rows.length} rows close at or before the moment they open. A trade `
          + 'whose exit precedes its entry did not happen, whatever else the row says. Those rows '
          + `carry ${pnl.toFixed(0)} of the P&L.`,
    carriedPnl: Math.round(pnl),
  };
}

/**
 * Four fields identical across a large share of a ledger.
 *
 * One repeated entry price can be a round number in a thin book. An entry price,
 * a strike, an open-minute and a stated probability all identical across dozens of
 * rows spanning weeks is one position being reopened, not many trades.
 */
function checkFrozenFields(rows) {
  const FIELDS = ['entry', 'strike', 'openMins', 'probability'];
  const present = rows.filter((t) => FIELDS.every((f) => t[f] !== undefined && t[f] !== null));
  if (present.length < 10) return null;
  const key = (t) => FIELDS.map((f) => String(t[f])).join('|');
  const counts = new Map();
  for (const t of present) counts.set(key(t), (counts.get(key(t)) || 0) + 1);
  const [combo, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (n < 10 || n / present.length < 0.15) return null;
  const rowsIn = present.filter((t) => key(t) === combo);
  const pnl = rowsIn.reduce((s, t) => s + (pnlOf(t) || 0), 0);
  const days = new Set(rowsIn.map((t) => String(t.exitAt || t.openedAt || '').slice(0, 10))).size;
  return {
    id: 'frozen-fields',
    detail: `${n} of ${present.length} rows share the same ${FIELDS.join(', ')} — ${combo} — across `
          + `${days} distinct days. Four fields identical over weeks is one position reopened, not `
          + `${n} trades. Those rows carry ${pnl.toFixed(0)} of the P&L.`,
    carriedPnl: Math.round(pnl),
  };
}

function checkMalformed(rows, legs) {
  /* A multi-leg row (a condor, a strangle) legitimately has no single `entry` or
     `side` — those live per leg. The first version of this check required both of
     every row and so condemned all 27 strangle trades, withholding the result of
     the one engine with a claimed edge for a reason that was mine, not the
     ledger's. A usable P&L is required of every shape; the rest is not. */
  const bad = rows.filter((t) => pnlOf(t) === null
    || (legs !== 'multi' && (num(t.entry) === null || t.side === undefined || t.side === null)));
  if (!bad.length) return null;
  return {
    id: 'malformed-rows',
    detail: `${bad.length} row(s) carry no usable P&L${legs === 'multi' ? '' : ', entry or side'}. `
          + 'They are counted here rather than skipped: a row the engine could not complete is '
          + 'evidence about the engine.',
    carriedPnl: Math.round(bad.reduce((a, t) => a + (pnlOf(t) || 0), 0)),
  };
}

function checkTargetOvershoot(rows, targetPct) {
  if (!targetPct) return null;
  const want = 1 + targetPct / 100;
  const tg = rows.filter((t) => String(t.reason || '').toUpperCase() === 'TARGET'
                                && num(t.entry) > 0 && num(t.exit) !== null);
  if (tg.length < 5) return null;
  /* A TARGET exit books at the target. Booking at several times the target means
     the exit price did not come from the rule the row says it came from. */
  const over = tg.filter((t) => num(t.exit) / num(t.entry) > want * 1.5);
  if (!over.length) return null;
  const mult = tg.map((t) => num(t.exit) / num(t.entry)).sort((a, b) => a - b);
  return {
    id: 'target-overshoot',
    detail: `${over.length} of ${tg.length} TARGET exits booked at more than 1.5x the stated `
          + `+${targetPct}% target. exit/entry ranges ${mult[0].toFixed(2)}x to `
          + `${mult[mult.length - 1].toFixed(2)}x, median ${mult[Math.floor(mult.length / 2)].toFixed(2)}x. `
          + 'A row that says TARGET should have booked at the target.',
    carriedPnl: Math.round(over.reduce((a, t) => a + (pnlOf(t) || 0), 0)),
  };
}

function checkConcentration(rows) {
  const p = rows.map(pnlOf).filter((x) => x !== null);
  if (p.length < 20) return null;
  const total = p.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  const top5 = [...p].sort((a, b) => b - a).slice(0, 5).reduce((a, b) => a + b, 0);
  if (top5 / total < 0.5) return null;
  return {
    id: 'profit-concentration',
    detail: `the top 5 trades of ${p.length} carry ${(100 * top5 / total).toFixed(1)}% of all profit. `
          + 'Without them the rest totals ' + (total - top5).toFixed(0) + '. That is not a defect by '
          + 'itself, but it means the headline is a statement about five rows.',
    carriedPnl: Math.round(top5),
  };
}

/* ── the audit ──────────────────────────────────────────────────────────────*/

function audit(spec, rows) {
  const p = rows.map(pnlOf).filter((x) => x !== null);
  const findings = [checkMalformed(rows, spec.legs), checkRepeatedEntry(rows),
                    checkTimeOrder(rows), checkFrozenFields(rows),
                    checkTargetOvershoot(rows, spec.targetPct), checkConcentration(rows)]
    .filter(Boolean);
  /* Concentration alone does not withhold a total — it is a shape, not an
     impossibility. The other three are impossibilities. */
  const blocking = findings.filter((f) => f.id !== 'profit-concentration');

  if (!rows.length) {
    return { id: spec.id, label: spec.label, verdict: 'EMPTY', n: 0, findings,
             note: 'no closed trades. That is not a zero P&L — nothing has been measured.' };
  }

  const n = p.length;
  const wins = p.filter((x) => x > 0).length;
  const total = p.reduce((a, b) => a + b, 0);
  const sorted = [...p].sort((a, b) => a - b);
  const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const charges = rows.map((t) => num(t.charges) || 0).reduce((a, b) => a + b, 0);
  const gains = p.filter((x) => x > 0).reduce((a, b) => a + b, 0);
  const losses = -p.filter((x) => x < 0).reduce((a, b) => a + b, 0);

  const stats = {
    n, wins, winPct: +(100 * wins / n).toFixed(1),
    total: Math.round(total), mean: Math.round(total / n), median: Math.round(median),
    charges: Math.round(charges),
    profitFactor: losses > 0 ? +(gains / losses).toFixed(2) : null,
  };

  return {
    id: spec.id, label: spec.label,
    verdict: blocking.length ? 'UNTRUSTWORTHY' : 'MEASURED',
    ...stats,
    findings,
    /* Withheld, not zeroed. A caller that wants the number anyway can read
       `stats`, but the verdict travels with it. */
    reportedTotal: blocking.length ? null : Math.round(total),
    note: blocking.length
      ? `the total is WITHHELD. ${blocking.length} plausibility check(s) failed, and a P&L computed `
        + 'from rows that cannot be real is worse than no P&L — it is a number someone will act on.'
      : 'PAPER fills at the chain LTP: no slippage, no queue position, no partial fills. A paper '
        + 'loss is real evidence of a problem; a paper profit is not evidence of an edge.',
  };
}

function run() {
  const out = [];
  for (const spec of LEDGERS) {
    const { rows, error, absent } = load(spec);
    if (rows === null) {
      out.push({ id: spec.id, label: spec.label, verdict: 'UNREADABLE', n: null, error,
                 note: 'the ledger could not be read. That is NOT an empty ledger.' });
      continue;
    }
    if (absent) {
      out.push({ id: spec.id, label: spec.label, verdict: 'EMPTY', n: 0, findings: [],
                 note: 'no ledger file. Nothing has been measured.' });
      continue;
    }
    out.push(audit(spec, rows));
  }
  return out;
}

if (require.main === module) {
  const rows = run();
  console.log('\n  paper audit — what the engines actually did\n');
  const COL = { MEASURED: 32, UNTRUSTWORTHY: 31, EMPTY: 90, UNREADABLE: 33 };

  console.log('  engine        n    win%    total       mean    median    PF    verdict');
  for (const r of rows) {
    console.log(`  ${r.id.padEnd(13)}${String(r.n ?? '—').padStart(3)}`
      + `${(r.winPct == null ? '—' : r.winPct + '%').padStart(8)}`
      + `${String(r.reportedTotal ?? 'withheld').padStart(11)}`
      + `${String(r.mean ?? '—').padStart(11)}${String(r.median ?? '—').padStart(10)}`
      + `${String(r.profitFactor ?? '—').padStart(7)}   ${c(COL[r.verdict], r.verdict)}`);
  }

  for (const r of rows) {
    if (!r.findings || !r.findings.length) continue;
    console.log(`\n  ${c(COL[r.verdict], r.verdict)} — ${r.label}`);
    for (const f of r.findings) {
      console.log(`    · ${c(1, f.id)}: ${f.detail}`);
      if (f.carriedPnl) console.log(`      those rows carry ${f.carriedPnl} of the P&L.`);
    }
    console.log(`    ${r.note}`);
  }

  const trusted = rows.filter((r) => r.verdict === 'MEASURED');
  const net = trusted.reduce((a, r) => a + (r.reportedTotal || 0), 0);
  console.log(`\n  ${trusted.length} of ${rows.length} ledgers are trustworthy. `
    + `Their combined paper total: ${net}`);
  console.log('  ' + c(90, 'PAPER. No slippage, no queue, no partial fills. A paper profit is not an edge.\n'));
  process.exit(rows.some((r) => r.verdict === 'UNTRUSTWORTHY') ? 1 : 0);
}

module.exports = { LEDGERS, load, audit, run, pnlOf, num, checkTimeOrder, checkFrozenFields,
                   checkRepeatedEntry, checkMalformed, checkTargetOvershoot, checkConcentration, repeatedEntry, splitPlausible };
