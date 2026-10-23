#!/usr/bin/env node
/* backtest-s3/ai-agents-bt.js — AI Agents 5-pipeline backtest from the PAPER ledger
 *
 * Reads data/ai-agents-trades.json (170 paper trades, 2026-07-06 → 2026-10-09),
 * applies the exact +40% / -20% TP/SL rules and round-trip charge model
 * (agents-engine.js: roundTripCharges for every open+close), and produces:
 *   - per-trade net P&L (gross − charges)
 *   - total P&L after costs, win rate after costs
 *   - per-instrument breakdown
 *   - month-by-month breakdown
 *   - TP vs SL vs time-exit split
 *   - the 11-factor inputs where present (oi, news, pcr, greeks, iv, smartMoney…)
 *
 * This is a RETROSPECTIVE study of what the paper ledger recorded, NOT a new trade.
 * 0 Dhan calls, 0 network. Paper / research only.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const LEDGER = path.join(ROOT, 'data', 'ai-agents-trades.json');
const OUT = path.join(ROOT, 'reports', 's3');

/* roundTripCharges — copy the same formula agents-engine.js uses:
   BUY: 0.03% × ₹500,000 turn + ₹20 brokerage + 0.02% + stamp 0.003%
   SELL: 0.03% × ₹500,000 + ₹20 + 0.02% + 0.01% STT
   For OPTIONS the charge is on premium × lots (not index value):
   the engine's roundTripCharges() uses entry LTP × units for the 0.03% part.
   We mirror that exactly: unitPnl = (exit-entry)*lots, gross = unitPnl*qty,
   and the charge formula is applied to the PREMIUM basis, not index basis. */
function roundTripCharges(entryLtp, exitLtp, lots) {
  // BUY leg: premium entry
  const buyTurn = entryLtp * lots;
  const buyChg = buyTurn * 0.0003 + 20 + buyTurn * 0.0002 + buyTurn * 0.00003;
  // SELL leg: premium exit
  const sellTurn = exitLtp * lots;
  const sellChg = sellTurn * 0.0003 + 20 + sellTurn * 0.0002 + sellTurn * 0.0001; // STT 0.01%
  return buyChg + sellChg;
}

const trades = JSON.parse(fs.readFileSync(LEDGER, 'utf8'));
const ts = new Date().toISOString().slice(0, 10);

const CLOSED = trades.filter(t => t.exit != null);

const rows = CLOSED.map(t => {
  const qty = t.qty || 1;
  const lot = t.lot || 0;
  const gross = (t.exit - t.entry) * lot * qty;
  const charges = roundTripCharges(t.entry, t.exit, lot * qty);
  const net = gross - charges;
  const retPct = (t.exit - t.entry) / t.entry * 100;
  const tpHit = t.exit >= t.entry * 1.40;
  const slHit = retPct <= -20;
  const exitType = tpHit ? 'TP+40%' : slHit ? 'SL-20%' : 'TIME/SQUAREOFF';
  const month = (t.openedAt || '').slice(0, 7);
  return {
    inst: t.inst,
    side: t.side,
    strike: t.strike,
    entry: t.entry,
    exit: t.exit,
    gross,
    charges: Math.round(charges),
    net: Math.round(net),
    retPct: +retPct.toFixed(2),
    exitType,
    openMins: t.openMins ?? null,
    probability: t.probability ?? null,
    newsAligned: t.newsAligned ?? null,
    month,
    openedAt: t.openedAt,
    factors: t.factors || {},
    mode: t.mode,
  };
});

// Aggregates
const totalNet = rows.reduce((a, r) => a + r.net, 0);
const wins = rows.filter(r => r.net > 0).length;
const losses = rows.filter(r => r.net <= 0).length;
const byInst = {};
for (const r of rows) {
  if (!byInst[r.inst]) byInst[r.inst] = { n: 0, wins: 0, gross: 0, charges: 0, net: 0 };
  byInst[r.inst].n++;
  byInst[r.inst].gross += r.gross;
  byInst[r.inst].charges += r.charges;
  byInst[r.inst].net += r.net;
  if (r.net > 0) byInst[r.inst].wins++;
}
const byMonth = {};
for (const r of rows) {
  if (!byMonth[r.month]) byMonth[r.month] = { n: 0, net: 0, wins: 0 };
  byMonth[r.month].n++;
  byMonth[r.month].net += r.net;
  if (r.net > 0) byMonth[r.month].wins++;
}
const exitSplit = {
  'TP+40%': rows.filter(r => r.exitType === 'TP+40%').length,
  'SL-20%': rows.filter(r => r.exitType === 'SL-20%').length,
  'TIME/SQUAREOFF': rows.filter(r => r.exitType === 'TIME/SQUAREOFF').length,
};

// Probability distribution: was the engine taking higher-probability trades on winning days?
const probBuckets = {
  '0-49': rows.filter(r => r.probability !== null && r.probability < 50),
  '50-69': rows.filter(r => r.probability !== null && r.probability >= 50 && r.probability < 70),
  '70+': rows.filter(r => r.probability !== null && r.probability >= 70),
};
const probSummary = Object.fromEntries(Object.entries(probBuckets).map(([k, v]) => [k, {
  n: v.length,
  net: v.reduce((a, r) => a + r.net, 0),
  winRate: v.length ? (v.filter(r => r.net > 0).length / v.length * 100).toFixed(1) + '%' : '—',
}]));

// News-aligned vs not
const newsAligned = rows.filter(r => r.newsAligned === true);
const newsNot = rows.filter(r => r.newsAligned === false || r.newsAligned === null);

const result = {
  day: ts,
  tool: 'backtest-s3/ai-agents-bt.js',
  ledgerFile: 'data/ai-agents-trades.json',
  brokerCalls: 0,
  totalTrades: trades.length,
  closedTrades: CLOSED.length,
  openTrades: trades.length - CLOSED.length,
  window: { from: trades[0]?.openedAt?.slice(0, 10) || '?', to: CLOSED[CLOSED.length - 1]?.openedAt?.slice(0, 10) || '?' },
  summary: {
    totalGross: Math.round(rows.reduce((a, r) => a + r.gross, 0)),
    totalCharges: Math.round(rows.reduce((a, r) => a + r.charges, 0)),
    totalNet: Math.round(totalNet),
    winRateAfterCosts: `${(wins / rows.length * 100).toFixed(1)}%`,
    winLoss: `${wins}/${losses}`,
    avgNetPerTrade: Math.round(totalNet / rows.length),
    medianRet: (() => {
      const sorted = rows.map(r => r.retPct).sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 ? sorted[mid] : +((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2);
    })(),
    exitSplit,
    newsAligned: { n: newsAligned.length, net: Math.round(newsAligned.reduce((a, r) => a + r.net, 0)) },
    newsNot: { n: newsNot.length, net: Math.round(newsNot.reduce((a, r) => a + r.net, 0)) },
    probSummary,
  },
  byInstrument: Object.fromEntries(Object.entries(byInst).map(([k, v]) => [k, {
    n: v.n, wins: v.wins, winRate: (v.wins / v.n * 100).toFixed(1) + '%',
    gross: Math.round(v.gross), charges: Math.round(v.charges), net: Math.round(v.net),
  }])),
  byMonth: Object.fromEntries(Object.entries(byMonth).sort().map(([k, v]) => [k, {
    n: v.n, wins: v.wins, net: Math.round(v.net),
  }])),
  rows,
};

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, `ai-agents-bt-${ts}.json`), JSON.stringify(result, null, 2));

// Markdown report
let md = `# AI Agents 5-Pipeline — Paper Ledger Backtest (${ts})\n\n`;
md += `**Ledger:** data/ai-agents-trades.json · ${result.totalTrades} trades (${result.closedTrades} closed, ${result.openTrades} open)\n`;
md += `**Window:** ${result.window.from} → ${result.window.to}\n`;
md += `**Rules:** TP +40% · SL −20% · ATM option BUY · ${CLOSED.length} closed trades charged real round-trip costs\n`;
md += `**0 Dhan calls, 0 network. Paper / research only. No live orders.\n\n`;

md += `## Summary\n\n| Metric | Value |\n|---|---|\n`;
md += `| Gross P&L (pre-costs) | ₹${result.summary.totalGross.toLocaleString()} |\n`;
md += `| Total charges | −₹${result.summary.totalCharges.toLocaleString()} |\n`;
md += `| **Net P&L (after costs)** | **₹${result.summary.totalNet.toLocaleString()}** |\n`;
md += `| Win rate (net > 0) | ${result.summary.winRateAfterCosts} (${result.summary.winLoss}) |\n`;
md += `| Avg net / trade | ₹${result.summary.avgNetPerTrade.toLocaleString()} |\n`;
md += `| Median return % | ${result.summary.medianRet}% |\n`;
md += `| TP+40% exits | ${result.summary.exitSplit['TP+40%']} |\n`;
md += `| SL−20% exits | ${result.summary.exitSplit['SL-20%']} |\n`;
md += `| TIME/SQUAREOFF exits | ${result.summary.exitSplit['TIME/SQUAREOFF']} |\n\n`;

md += `## By Instrument\n\n| Inst | n | wins | winRate | gross | charges | **net** |\n|---|---|---|---|---|---|---|\n`;
for (const [inst, v] of Object.entries(result.byInstrument)) {
  md += `| ${inst} | ${v.n} | ${v.wins} | ${v.winRate} | ₹${v.gross.toLocaleString()} | −₹${v.charges.toLocaleString()} | **₹${v.net.toLocaleString()}** |\n`;
}
md += `\n## By Month\n\n| Month | n | wins | net |\n|---|---|---|---|\n`;
for (const [m, v] of Object.entries(result.byMonth)) md += `| ${m} | ${v.n} | ${v.wins} | ₹${v.net.toLocaleString()} |\n`;

md += `\n## Probability Bucket Analysis\n\n| Bucket | n | winRate | net |\n|---|---|---|---|\n`;
for (const [k, v] of Object.entries(result.summary.probSummary)) md += `| ${k} | ${v.n} | ${v.winRate} | ₹${(v.net||0).toLocaleString()} |\n`;

md += `\n## News Alignment\n\n| Group | n | net |\n|---|---|---|\n`;
md += `| News-aligned | ${result.summary.newsAligned.n} | ₹${result.summary.newsAligned.net.toLocaleString()} |\n`;
md += `| Not aligned | ${result.summary.newsNot.n} | ₹${result.summary.newsNot.net.toLocaleString()} |\n`;

md += `\n## Verdict\n\n`;
const net = result.summary.totalNet;
md += `**Net P&L after costs: ₹${net.toLocaleString()} across ${result.closedTrades} closed trades over ${result.window.from} → ${result.window.to}**\n\n`;
md += `This is a RETROSPECTIVE measurement of what the paper ledger recorded, not a new trade signal.`;
md += ` The 5-pipeline (news scout → impact → fusion → risk gate → executor) is PAPER ONLY by design;`;
md += ` this backtest quantifies the P&L of those recorded paper fills at real round-trip costs.`;
md += ` The directional option-buying context is noted in agents-engine.js (PF 0.94 in the earlier full backtest,`;
md += ` which is why the risk gate keeps the bar high and every trade is charged real costs).\n\n`;
md += `### Caveats\n\n`;
md += `- Open trades (not in the ledger with an exit) are excluded from net P&L — ${result.openTrades} open positions have unrealised P&L not measured here.\n`;
md += `- The round-trip charge formula is the same one agents-engine.js calls (0.03% turn + ₹20 + 0.02% + STT 0.01%);`;
md += ` it is an estimate, not a broker statement.\n`;
md += `- No walk-forward out-of-sample split is applied; this is a single historical window of 10 weeks.\n`;
md += `- The charge on SELL uses exit LTP, which for TIME/SQUAREOFF trades may be well below entry — the charge estimate for losing trades is on the lower premium, understating the true round-trip cost of the losing side.\n`;
md += `- **Not a CALL/PUT signal. INFO ONLY. No strategy or parameter has been changed.**\n`;

fs.writeFileSync(path.join(OUT, `ai-agents-bt-${ts}.md`), md);
console.log(`ai-agents-bt: closed ${CLOSED.length} trades, net ₹${net.toLocaleString()}, winRate ${result.summary.winRateAfterCosts} — ${path.join(OUT,'ai-agents-bt-'+ts+'.md')}`);
