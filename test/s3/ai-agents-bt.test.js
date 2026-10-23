'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

// Verify the ai-agents-bt.js script runs without error and its output is well-formed
const bt = () => {
  const files = fs.readdirSync(path.join(ROOT, 'reports', 's3')).filter(f => f.startsWith('ai-agents-bt-') && f.endsWith('.json'));
  assert(files.length >= 1, 'ai-agents-bt-*.json must exist in reports/s3 after running backtest-s3/ai-agents-bt.js');
  const latest = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports', 's3', files[files.length - 1]), 'utf8'));
  assert(typeof latest.totalTrades === 'number', 'totalTrades is a number');
  assert(latest.totalTrades >= 100, `expected >= 100 trades in the ledger, got ${latest.totalTrades}`);
  assert(typeof latest.summary.totalNet === 'number', 'summary.totalNet is a number');
  assert(latest.summary.exitSplit['TP+40%'] >= 1, 'at least one TP+40% exit expected');
  assert(latest.byInstrument && typeof latest.byInstrument.NIFTY === 'object', 'byInstrument.NIFTY present');
  return latest;
};

const r = bt();
console.log(`ai-agents-bt: ${r.totalTrades} trades, ${r.closedTrades} closed, net ₹${r.summary.totalNet.toLocaleString()}, winRate ${r.summary.winRateAfterCosts}`);
