'use strict';
/* @test:unit — 05-10-2026 (owner's START on the 04-10 audit): the AI Agents headline counts only rows that can be
   trades. Rows with one entry premium repeated across the ledger (39 NIFTY CE at exactly 100 → +₹4,09,195) are kept in
   the file, left out of the headline with the reason, and the raw total is still shown beside it. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('agents-plausible\n');
const A = require('../bt-paper-audit.js');
const real = [12.5, 48.2, 33.1, 91.4, 60.05, 22.9, 75.3, 18.6].map((e, i) => ({ inst: 'NIFTY', kind: 'DIR', side: 'PE', entry: e, pnl: i % 2 ? -900 : 400 }));
const fake = Array.from({ length: 6 }, (_, i) => ({ inst: 'NIFTY', kind: 'DIR', side: 'CE', entry: 100, pnl: 10000 + i }));
const s = A.splitPlausible([...real, ...fake]);
ok(s.good.length === 8 && s.bad.length === 6 && /100 repeated in 6 of 14/.test(s.why), `split: 8 real rows, 6 left out — ${s.why}`);
ok(A.splitPlausible(real).bad.length === 0 && A.splitPlausible(real).why === null, 'a ledger where every entry differs loses nothing');
ok(A.checkRepeatedEntry([...real, ...fake]) && A.checkRepeatedEntry([...real, ...fake]).carriedPnl === 60015, 'the audit check still finds the same rows (shared helper)');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agp-')); const f = path.join(dir, 'ai-agents-trades.json');
fs.writeFileSync(f, JSON.stringify([...real, ...fake]));
process.env.AI_AGENTS_TRADES_FILE = f; process.env.DATA_DIR = dir;
const { AgentsEngine } = require('../agents-engine.js');
const E = new AgentsEngine({ enabled: false });
E._allTrades = [...real, ...fake];
const st = E.status().allTime;
ok(st.trades === 8 && st.netPnl === -2000, `headline = real rows only: 8 trades, net ₹${st.netPnl}`);
ok(st.leftOut.trades === 6 && st.leftOut.netPnl === 60015 && /not a market price/.test(st.leftOut.why), 'left-out rows: count, their P&L and the reason');
ok(st.raw.trades === 14 && st.raw.netPnl === 58015, 'raw total kept beside it (14 rows, ₹58,015)');
ok(E._allTrades.length === 14, 'nothing is deleted from the ledger');
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'agents.html'), 'utf8');
ok(/fake rows left out/.test(html) && /real trades all-time/.test(html), 'the page shows real trades first and the left-out rows beside them');
console.log(`\n${n} assertions passed`);
