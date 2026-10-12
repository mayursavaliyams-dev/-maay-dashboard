'use strict';
/**
 * T130 CHARACTERIZATION (written FIRST, before the paper gate existed — TEAM-PROTOCOL §5:
 * "characterization test first for order/risk"). docs/244-PAPER-RISK-LIMITS.md.
 *
 * @test:characterization @test:regression @test:unit
 *
 * WHAT IT PINS
 *   §1  With NO gate injected, the paper engines open entries without consulting any account
 *       limit: one bounce tick opens 22 positions at once (limit 3); seven pop-seller sells on one
 *       day all open (limit 6); four strangle instruments → 4 open; four agents directional
 *       entries → 4 open; four signal-paper structures → 4 open. This behaviour is KEPT for any
 *       caller that does not pass a gate (unit tests, backtests, tools) — only server.js wires the
 *       gate — so these pins stay true after T130.
 *   §2  The 10-12 measurement that started A17 ("37 open vs 3, 39 trades/day vs 6"), re-derived
 *       from fixture ledgers shaped like the real ones: 31 of the "open" were a STALE 2026-10-09
 *       bounce book (the bounce engine was off on 10-12 and its file still held 10-09's open
 *       rows); risk-module counted them because its bounce adapter ignored the file's date.
 *       Pinned here as the bug, fixed in the same task (risk-module bounce/low-signal adapters).
 *
 * Every file goes to a temp directory; nothing under data/ is read for writing.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'paper-risk-char-'));
for (const [k, f] of Object.entries({
  POP_BOOK_FILE: 'pop-book.json', AI_AGENTS_TRADES_FILE: 'ai-trades.json', AI_AGENTS_OPEN_FILE: 'ai-open.json',
  AI_AGENTS_IMPACT_FILE: 'ai-impact.json', STRANGLE_TRADES_FILE: 'strangle-trades.json', STRANGLE_IV_FILE: 'strangle-iv.json',
  BOUNCE_BOOK_FILE: 'bounce-book.json', MIGRATIONS_DIR: 'migrations', PAPER_GATE_DIR: 'paper-gate',
})) process.env[k] = path.join(TMP, f);
for (const k of ['NIFTY_LOT_SIZE', 'BANKNIFTY_LOT_SIZE', 'SENSEX_LOT_SIZE']) delete process.env[k];

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };

function chainOf(atm, step, priceAt, expiry = '2099-01-01') {
  const rows = [];
  for (let k = atm - 20 * step; k <= atm + 20 * step; k += step) rows.push({ strike: k, ce: { ltp: priceAt(k, 'ce') }, pe: { ltp: priceAt(k, 'pe') } });
  return { atm, interval: step, expiry, rows };
}

console.log('\n§1 — no gate injected: engines open entries without any account limit');
{
  const BounceEngine = require('../bounce-engine.js');
  const b = new BounceEngine({ enabled: true });
  b.update('NIFTY', chainOf(25000, 50, () => 100));
  b.update('NIFTY', chainOf(25000, 50, () => 106));
  eq(b._open.size, 22, 'bounce: one +6% tick opens 22 positions at once (ATM±5 × CE/PE) — limit 3 is not consulted');
}
{
  const StrangleEngine = require('../strangle-engine.js');
  const e = new StrangleEngine({ enabled: true, ivPctMin: 0, tailSafePct: 2, qtyPerLeg: 1 });
  e._allTrades = []; e._logMigration = () => {}; e._ftLogger = { logTrade() {}, status() { return {}; } };
  for (const [inst, atm, step] of [['NIFTY', 24000, 50], ['BANKNIFTY', 52000, 100], ['SENSEX', 80000, 100], ['FINNIFTY', 23000, 50]]) {
    e.update(inst, chainOf(atm, step, (k) => (k === atm ? 200 : 60)));
  }
  eq(e._open.size, 4, 'strangle: four instruments → 4 open structures — limit 3 is not consulted');
}
{
  const pop = require('../pop-seller.js');
  let opened = 0;
  for (let i = 0; i < 7; i++) {
    const r = pop.sellPoP({ inst: 'NIFTY', side: 'SELL_CE', strike: 26000 + i * 50, type: 'CE', premium: 20, tradeMode: 'paper' });
    if (r.ok) opened++;
  }
  eq(opened, 7, 'pop-seller: seven paper sells in one day all open — limit 6/day is not consulted');
}
{
  const { AgentsEngine } = require('../agents-engine.js');
  const a = new AgentsEngine();
  let opened = 0;
  for (const [inst, atm] of [['NIFTY', 24000], ['BANKNIFTY', 52000], ['SENSEX', 80000]]) {
    const r = a._enter(inst, { decision: 'BUY', probability: 70, aligned: true }, { atm, rows: [{ strike: atm, ce: { ltp: 100 }, pe: { ltp: 90 } }] }, 600, {});
    if (r && r.action === 'OPEN') opened++;
  }
  const c = a._enterCondor('NIFTY', chainOf(24000, 50, (k) => Math.max(1, 200 - Math.abs(k - 24000) / 5)), '2026-10-13', 600, {});
  if (c && c.action === 'OPEN') opened++;
  eq(opened, 4, 'agents: 3 directional entries + 1 condor all open');
  eq(a._open.size + a._openCondor.size, 4, 'agents: 4 positions open at once — limit 3 is not consulted');
}
{
  const { SignalPaperEngine } = require('../signal-paper-engine.js');
  const s = new SignalPaperEngine({ enabled: true });
  const plan = { structure: 'BULL_PUT_SPREAD', legs: [{ strike: 100, type: 'PE', action: 'SELL', qty: 1 }, { strike: 90, type: 'PE', action: 'BUY', qty: 1 }], sizing: { lots: 1 } };
  const quote = (k) => (k === 100 ? 10 : 4);
  for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY']) s.open(inst, plan, quote, { now: 1, lotSize: 1, probability: 70 });
  eq(s.positions.length, 4, 'signal-paper: four structures open at once — limit 3 is not consulted');
}

console.log('\n§2 — the 10-12 "37 open" measurement: a stale 10-09 bounce book counted as open');
{
  const RM = require('../risk-module.js');
  const D = path.join(TMP, 'ledgers');
  fs.mkdirSync(D, { recursive: true });
  const w = (f, v) => fs.writeFileSync(path.join(D, f), JSON.stringify(v));
  const open31 = Array.from({ length: 31 }, (_, i) => ({ inst: 'NIFTY', strike: 22000 + i * 50, type: 'CE', entry: 100, entryAt: '13:40:15', key: `NIFTY_${22000 + i * 50}_CE` }));
  w('bounce-book.json', { date: '2026-10-09', open: open31, closed: [] });           // the engine was OFF on 10-12
  w('pop-book.json', { book: [1, 2, 3].map((id) => ({ id, inst: 'NIFTY', status: 'OPEN', openAt: '2026-10-11T13:29:40Z' })), idSeq: 4 });
  const cfg = { risk: { max_daily_loss_rs: 10000, max_open_trades: 3, max_trades_per_day: 6, stop_after_consecutive_losses: 2, one_position_per_underlying: true } };
  const rm = RM.create({ dataDir: D, ownDir: path.join(TMP, 'rm-own'), config: cfg });
  const s = rm.status({ at: Date.parse('2026-10-12T11:19:00+05:30') });
  const bounce = s.perSource.find((p) => p.id === 'bounce-book');
  ok(bounce.openNow === 0, `a bounce book dated 2026-10-09 contributes 0 open on 2026-10-12 (fixed; before T130 it contributed 31 — the bulk of the "37 open")`);
  eq(s.rules.max_open_trades.current, 3, 'what is really open on 10-12 in this fixture: the 3 carried pop-seller rows');
}

console.log(`\npaper-risk-characterization: ${n} checks passed`);
