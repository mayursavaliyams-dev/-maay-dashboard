'use strict';
/**
 * T26 — AI agents condor path FAILS CLOSED (owner approval A3, 2026-10-11). docs/228 §T26.
 *
 * Written in two stages, as TEAM-PROTOCOL §5 requires for order/risk code:
 *   STAGE 1 (characterization, run 2026-10-11 on the UNFIXED agents-engine.js, 12 assertions
 *     passed; kept verbatim in backups/T26-condor-failclosed_2026-10-11/test/
 *     agents-condor-failclosed.characterization.test.js, output in characterization-run.txt)
 *     pinned what tick() did. Every "WAS:" below quotes that pinned behaviour.
 *   STAGE 2 (this file) asserts the fail-closed behaviour, and that the paths which were
 *     already safe — and the all-inputs-present GO path — did not move.
 *
 * Paper only: the engine is constructed with every ledger redirected to a temp dir.
 *
 * @test:characterization @test:failure @test:regression @test:unit
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-condor-t26-'));
process.env.AI_AGENTS_TRADES_FILE = path.join(TMP, 'trades.json');
process.env.AI_AGENTS_OPEN_FILE = path.join(TMP, 'open.json');
process.env.AI_AGENTS_IMPACT_FILE = path.join(TMP, 'impact.json');
delete process.env.AGENTS_SELL_ENABLED;

const ag = require(path.join(ROOT, 'agents-engine.js'));

let n = 0;
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); console.log('  ✓ ' + m); };
const ok = (c, m) => { n++; assert.ok(c, m); console.log('  ✓ ' + m); };

const CHAIN = { atm: 24000, step: 50, rows: [
  { strike: 24000, ce: { ltp: 100 }, pe: { ltp: 95 } },
  { strike: 24100, ce: { ltp: 60 } }, { strike: 23900, pe: { ltp: 55 } },
  { strike: 24200, ce: { ltp: 25 } }, { strike: 23800, pe: { ltp: 22 } },
] };
let k = 0;
function engine(cfg = { sellEnabled: 'true' }) {
  const e = new ag.AgentsEngine({ enabled: 'true', instruments: ['NIFTY'], ...cfg });
  e._ist = () => ({ date: '2026-10-12', mins: 600 });          // 10:00 IST, inside the entry window
  k++; e._tradesFile = path.join(TMP, `t-${k}.json`); e._openFile = path.join(TMP, `o-${k}.json`);
  e._allTrades = [];
  return e;
}
const DEPS = () => ({ newsItems: [], masters: {}, chains: { NIFTY: CHAIN }, inMarketHours: true,
  vix: { value: 14 }, ivp: 62, eventRisk: 10, regimes: { NIFTY: 'SELL-ON' } });
const opened = (out) => (out.actions || []).some((a) => a.strategy === 'IRON_CONDOR' && a.action === 'OPEN');
const logs = [];
function run(mut, cfg) {
  const e = engine(cfg);
  if (cfg && cfg.after) cfg.after(e);
  const d = DEPS(); mut(d);
  const w = console.warn; console.warn = (...a) => logs.push(a.join(' '));
  try { return { e, out: e.tick(d) }; } finally { console.warn = w; }
}
function blocked(mut, reason, label, cfg) {
  logs.length = 0;
  const { e, out } = run(mut, cfg);
  eq(opened(out), false, `${label} → NO condor`);
  eq(e._openCondor.size, 0, `${label} → no paper position held`);
  eq(out.sellGates.NIFTY.go, false, `${label} → sellGate.go false`);
  eq(out.sellGates.NIFTY.blocked, reason, `${label} → blocked reason '${reason}'`);
  ok((e.status().condorFailClosed.blockedReasons[reason] || 0) >= 1, `${label} → counted in status().condorFailClosed.blockedReasons.${reason}`);
  ok(logs.some((l) => l.includes(`condor FAIL-CLOSED (${reason})`)), `${label} → logged`);
  return { e, out };
}

console.log('T26 STAGE 2 — the condor fails closed');

// ── unchanged: explicit true flag + every input present ──
{
  const { e, out } = run(() => {});
  eq(opened(out), true, 'UNCHANGED: flag true + regime SELL-ON + event risk + VIX → condor OPEN');
  eq(out.sellGates.NIFTY.blocked, undefined, 'UNCHANGED: no blocked reason on the GO path');
  eq(Object.keys(e.status().condorFailClosed.blockedReasons).length, 0, 'UNCHANGED: nothing counted on the GO path');
}

// ── the four fail-open holes, now closed ──
blocked((d) => { delete d.regimes; }, 'regime-missing', 'regimes missing (WAS: OPEN)');
blocked((d) => { d.regimes = {}; }, 'regime-missing', 'regime undefined for the instrument (WAS: OPEN)');
blocked((d) => { delete d.eventRisk; }, 'event-risk-missing', 'event risk missing (WAS: OPEN)');
blocked((d) => { d.eventRisk = NaN; }, 'event-risk-missing', 'event risk NaN (WAS: OPEN)');
blocked(() => {}, 'flag-off', "flag mutated to truthy non-boolean 'yes' (WAS: OPEN)",
  { sellEnabled: 'true', after: (e) => { e.sellEnabled = 'yes'; } });
{
  // WAS: the error escaped tick(). Now the condor decision is refused, tick() completes.
  const { e, out } = blocked((d) => { d.regimes = new Proxy({}, { get() { throw new Error('regime source exploded'); } }); },
    'gate-error', 'error while building the gate (WAS: threw out of tick)');
  eq(out.sellGates.NIFTY.error, 'regime source exploded', 'gate-error: the error message is kept on the gate');
  eq(e.status().condorFailClosed.last['gate-error'].detail, 'regime source exploded', 'gate-error: last detail in status');
}

// ── already closed before T26, now also counted with a reason ──
blocked((d) => { d.regimes = { NIFTY: 'UNKNOWN' }; }, 'regime-missing', 'regime UNKNOWN (WAS: blocked, uncounted)');
blocked((d) => { d.regimes = { NIFTY: 'n/a' }; }, 'regime-missing', "regime 'n/a' (WAS: blocked, uncounted)");
blocked((d) => { delete d.vix; }, 'vix-missing', 'VIX missing (WAS: blocked, uncounted)');
blocked(() => {}, 'flag-off', 'enable flag absent (WAS: off, uncounted)', { sellEnabled: undefined });

// ── a KNOWN regime that is not SELL-ON is a normal "no", not missing data ──
{
  const { e, out } = run((d) => { d.regimes = { NIFTY: 'REDUCE' }; });
  eq(opened(out), false, 'regime REDUCE → no condor (unchanged)');
  eq(out.sellGates.NIFTY.blocked, undefined, 'regime REDUCE is not a fail-closed reason');
  eq(Object.keys(e.status().condorFailClosed.blockedReasons).length, 0, 'regime REDUCE → nothing counted');
}

// ── outside market hours: no entry, missing regime NOT counted (server skips regimes then) ──
{
  const { e, out } = run((d) => { d.inMarketHours = false; delete d.regimes; });
  eq(opened(out), false, 'market closed → no condor');
  eq(e.status().condorFailClosed.blockedReasons['regime-missing'], undefined, 'market closed → missing regime not counted');
}

// ── rate limit: two ticks in a row log one line, count two ──
{
  logs.length = 0;
  const e = engine();
  const w = console.warn; console.warn = (...a) => logs.push(a.join(' '));
  try { const d = DEPS(); delete d.eventRisk; e.tick(d); e.tick(d); } finally { console.warn = w; }
  eq(e.status().condorFailClosed.blockedReasons['event-risk-missing'], 2, 'rate limit: both decisions counted');
  eq(logs.filter((l) => l.includes('FAIL-CLOSED (event-risk-missing)')).length, 1, 'rate limit: one log line per reason per 15 min');
}

// ── pure helper ──
eq(JSON.stringify(ag.condorMissingInputs({ regime: 'SELL-ON', eventRisk: 0, vix: 12 })), '[]', 'eventRisk 0 is a real score, not missing');
eq(JSON.stringify(ag.condorMissingInputs({})), '["regime-missing","event-risk-missing","vix-missing"]', 'empty ctx → all three missing');

console.log(`\n${n} assertions passed (T26 stage 2)`);
