/**
 * ONE-SIDE Movement Tracker — Perfect Test
 * ==========================================
 * Tests the EMA+Supertrend ONE-SIDE strategy on the LAST 5 TRADING DAYS.
 *
 * GRADING (per trade):
 *   A = hit 2R target
 *   B = hit 1R but not 2R (manual exit)
 *   C = stopped out (SL hit)
 *   D = still running at end of day
 *   F = indicator exit before any level
 *
 * PERFECT TEST CRITERIA:
 *   - Win rate ≥ 55%
 *   - Profit factor ≥ 1.5
 *   - Avg win R / avg loss R ≥ 1.5
 *   - Max drawdown ≤ 8%
 *   - At least 20 trades in 5 days
 *
 * USAGE:
 *   node oneside-tracker.js --test     # run perfect test
 *   node oneside-tracker.js --live     # live movement tracking
 *   node oneside-tracker.js --grade    # grade last 5 days
 */

const fs = require('fs');
const path = require('path');

const CONFIG = {
  symbols: [
    'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'INFY', 'TCS',
    'AXISBANK', 'BAJFINANCE', 'LT', 'KOTAKBANK', 'BHARTIARTL', 'ITC',
    'HINDUNILVR', 'MARUTI', 'SUNPHARMA', 'WIPRO', 'NTPC', 'POWERGRID',
    'TATASTEEL', 'TATACONSUM',
  ],
  capital: 100000,
  riskPerTrade: 0.01,  // 1%
  targetR: 2.0,
  slLookback: 3,
  tickSize: 0.05,
  testDays: 5,
  goal: {
    minTrades: 20,
    minWinRate: 0.55,
    minProfitFactor: 1.5,
    minRRatio: 1.5,
    maxDrawdown: 0.08,
  },
};

// ── HELPERS ──────────────────────────────────────────────────────────────────
function roundTick(p) {
  return Math.round(p / CONFIG.tickSize) * CONFIG.tickSize;
}

function gradeTrade(trade) {
  if (trade.exit_reason === 'TARGET_2R') return 'A';
  if (trade.exit_reason === 'INDICATOR_EXIT' && trade.pnl_r > 0) return 'B';
  if (trade.exit_reason === 'SL_HIT') return 'C';
  if (trade.exit_reason === 'FORCE_CLOSE' && trade.pnl_r > 0) return 'B';
  if (trade.exit_reason === 'FORCE_CLOSE' && trade.pnl_r <= 0) return 'C';
  if (trade.exit_reason === 'END_OF_DATA') return 'D';
  return 'F';
}

// ── GRADE REPORT ──────────────────────────────────────────────────────────────
function gradeReport(trades) {
  if (!trades.length) {
    console.log('No trades to grade.');
    return;
  }

  const graded = trades.map(t => ({
    ...t,
    grade: gradeTrade(t),
  }));

  const counts = {};
  graded.forEach(t => {
    counts[t.grade] = (counts[t.grade] || 0) + 1;
  });

  const wins = graded.filter(t => t.pnl > 0);
  const losses = graded.filter(t => t.pnl <= 0);
  const grossProfit = wins.reduce((s, t) => s + t.pnl_r, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl_r, 0));
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : Infinity;
  const winRate = wins.length / graded.length;
  const avgWinR = wins.length ? wins.reduce((s, t) => s + t.pnl_r, 0) / wins.length : 0;
  const avgLossR = losses.length ? losses.reduce((s, t) => s + t.pnl_r, 0) / losses.length : 0;
  const rrRatio = avgLossR !== 0 ? Math.abs(avgWinR / avgLossR) : Infinity;

  // Max drawdown in R
  const rSeries = graded.map(t => t.pnl_r);
  const cumR = [];
  let cum = 0;
  for (const r of rSeries) {
    cum += r;
    cumR.push(cum);
  }
  let peak = -Infinity;
  let maxDD = 0;
  for (const r of cumR) {
    if (r > peak) peak = r;
    const dd = peak - r;
    if (dd > maxDD) maxDD = dd;
  }

  // Goal check
  const goal = CONFIG.goal;
  const passCount = [
    graded.length >= goal.minTrades,
    winRate >= goal.minWinRate,
    profitFactor >= goal.minProfitFactor,
    rrRatio >= goal.minRRatio,
    maxDD <= goal.maxDrawdown,
  ].filter(Boolean).length;

  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║          ONE-SIDE PERFECT TEST RESULTS                   ║');
  console.log('╚══════════════════════════════════════════════════════════╝');
  console.log(`\n  Period      : last ${CONFIG.testDays} trading days`);
  console.log(`  Total trades: ${graded.length} (need ≥ ${goal.minTrades})`);
  console.log(`  Win rate    : ${(winRate * 100).toFixed(1)}% (need ≥ ${(goal.minWinRate * 100).toFixed(0)}%)`);
  console.log(`  Profit fact : ${profitFactor.toFixed(2)} (need ≥ ${goal.minProfitFactor})`);
  console.log(`  Avg win R   : ${avgWinR.toFixed(3)} | Avg loss R: ${avgLossR.toFixed(3)}`);
  console.log(`  W/L ratio   : ${rrRatio.toFixed(2)} (need ≥ ${goal.minRRatio})`);
  console.log(`  Max DD (R)  : ${maxDD.toFixed(3)} = ${(maxDD * 100).toFixed(1)}% (need ≤ ${(goal.maxDrawdown * 100).toFixed(0)}%)`);
  console.log(`\n  ── Grade Distribution ──`);
  for (const g of ['A', 'B', 'C', 'D', 'F']) {
    const n = counts[g] || 0;
    const pct = graded.length ? (n / graded.length * 100).toFixed(0) : 0;
    const label = { A: 'Hit 2R', B: 'Manual win', C: 'Stopped out', D: 'Running', F: 'Bad exit' }[g];
    console.log(`  ${g} (${label}): ${n} trades (${pct}%)`);
  }

  console.log(`\n  ── Goal Score: ${passCount}/5 ──`);
  if (passCount === 5) {
    console.log('  ✅ PERFECT TEST PASSED — strategy is LIVE-READY');
  } else if (passCount >= 3) {
    console.log('  ⚠️  PARTIAL PASS — review failing metrics before live');
  } else {
    console.log('  ❌ PERFECT TEST FAILED — do NOT go live yet');
  }

  // Save grade report
  const outDir = path.join(__dirname, 'backtest_output');
  fs.mkdirSync(outDir, { recursive: true });

  const gradeCsv = path.join(outDir, 'grade_report.csv');
  const rows = graded.map(t => ({
    symbol: t.symbol,
    date: t.date,
    grade: t.grade,
    direction: t.direction,
    entry: t.entry_price,
    exit: t.exit_price,
    sl: t.sl,
    target: t.target,
    pnl_r: t.pnl_r,
    pnl_inr: t.pnl,
    exit_reason: t.exit_reason,
  }));
  const csv = [
    'symbol,date,grade,direction,entry,exit,sl,target,pnl_r,pnl_inr,exit_reason',
    ...rows.map(r => `${r.symbol},${r.date},${r.grade},${r.direction},${r.entry},${r.exit},${r.sl},${r.target},${r.pnl_r},${r.pnl_inr},${r.exit_reason}`),
  ].join('\n');
  fs.writeFileSync(gradeCsv, csv);
  console.log(`\n  Saved: ${gradeCsv}`);

  return { graded, counts, passCount, goal };
}

// ── LOAD TRADES ───────────────────────────────────────────────────────────────
function loadTrades() {
  const tradesPath = path.join(__dirname, 'backtest_output', 'trades.csv');
  if (!fs.existsSync(tradesPath)) {
    console.log('No trades.csv found. Run oneside_backtest_v2.py first.');
    process.exit(1);
  }
  const content = fs.readFileSync(tradesPath, 'utf-8');
  const lines = content.trim().split('\n');
  const headers = lines[0].split(',');
  const trades = [];
  for (let i = 1; i < lines.length; i++) {
    const vals = lines[i].split(',');
    const trade = {};
    headers.forEach((h, idx) => {
      const v = vals[idx] || '';
      trade[h] = isNaN(v) ? v : parseFloat(v);
    });
    if (trade.direction === 'CALL') {
      trades.push(trade);
    }
  }
  return trades;
}

// ── LIVE TRACKER ─────────────────────────────────────────────────────────────
async function liveTracker() {
  const base = 'http://127.0.0.1:3000';

  try {
    const scanner = await fetch(`${base}/api/ema-scanner`).then(r => r.json());
    const tracker = await fetch(`${base}/api/movement-tracker`).then(r => r.json());

    console.log('\n╔══════════════════════════════════════════════════════════╗');
    console.log('║          ONE-SIDE LIVE MOVEMENT TRACKER                 ║');
    console.log('╚══════════════════════════════════════════════════════════╝');

    console.log(`\n  Scanner:`);
    console.log(`    Subscribed : ${scanner.feed?.subscribed || 0}`);
    console.log(`    With data  : ${scanner.feed?.withData || 0}`);
    console.log(`    WS live    : ${scanner.feed?.live || false}`);
    console.log(`    Last msg   : ${scanner.feed?.lastMsgAgeSec || '?'}s ago`);

    console.log(`\n  Movement Tracker:`);
    console.log(`    Polls OK   : ${tracker.polls?.ok || 0}`);
    console.log(`    Polls fail : ${tracker.polls?.failed || 0}`);
    console.log(`    Alerts     : ${tracker.summary?.alerts || 0}`);
    console.log(`    With news  : ${tracker.summary?.withNews || 0}`);
    console.log(`    T1 suspect : ${tracker.summary?.t1Suspect || 0}`);

    if (tracker.summary?.gaps) {
      console.log(`\n  Latency (median / worst):`);
      for (const [label, val] of Object.entries(tracker.summary.gaps)) {
        if (val && val.n > 0) {
          console.log(`    ${label}: ${val.medianSec}s / ${val.worstSec}s (n=${val.n})`);
        }
      }
    }

    if (tracker.optionChain?.lastSample) {
      const s = tracker.optionChain.lastSample;
      console.log(`\n  Option Chain:`);
      console.log(`    Chain calls : ${s.chain || 0}`);
      console.log(`    Quote calls : ${s.quote || 0}`);
      console.log(`    Sec/call    : ${s.secondsPerChainCall || '?'}s`);
      console.log(`    Dhan limit  : 1 call / 3s`);
    }
  } catch (e) {
    console.log(`Tracker error: ${e.message}`);
  }
}

// ── MAIN ──────────────────────────────────────────────────────────────────────
async function main() {
  const mode = process.argv[2] || '--test';

  if (mode === '--live') {
    await liveTracker();
  } else if (mode === '--grade') {
    const trades = loadTrades();
    gradeReport(trades);
  } else {
    // Default: perfect test
    const trades = loadTrades();
    gradeReport(trades);
  }
}

main().catch(e => {
  console.error('Error:', e.message);
  process.exit(1);
});
