'use strict';
/**
 * T130 — the shared PAPER risk gate (paper-gate.js; owner A17 2026-10-13; docs/244-PAPER-RISK-LIMITS.md).
 *
 * @test:unit @test:integration @test:regression @test:failure @test:rollback
 *
 * §1 limits: the 4th open is refused, the 7th entry of an IST day is refused, one per underlying, 2 losses in a row,
 *    daily loss — every refusal carries its reason and is counted per engine (distinct + repeats)
 * §2 exits are NEVER blocked: recorded while every limit is breached, and an unwritable ledger cannot stop a close
 * §3 persistence: a new instance on the same dir (a restart) sees the same open slots, day count and refusal counts
 * §4 fairness: two engines for the last slot → the first call wins, the second is refused and logged
 * §5 leak release: a slot the engine no longer holds (memory-only engine restarted) is released, P&L null (never 0)
 * §6 engines with a gate: bounce / strangle / pop-seller / signal-paper / agents stop at the shared limits; a pop
 *    structure is ONE slot; exempt books stay outside; no gate → old behaviour (characterization suite)
 * §7 pre / post split in /api/paper/books: frozen pre-limits archive vs gated post-limits stats
 * §8 wiring + safety: server.js wires every paper engine; every engine calls tryEnter before it opens and exit when it
 *    closes; the gate has no broker / order code; the live branch of the execution engines never reaches the gate
 *
 * Every file goes to a temp directory.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'paper-gate-'));
for (const [k, f] of Object.entries({
  POP_BOOK_FILE: 'pop-book.json', AI_AGENTS_TRADES_FILE: 'ai-trades.json', AI_AGENTS_OPEN_FILE: 'ai-open.json',
  AI_AGENTS_IMPACT_FILE: 'ai-impact.json', STRANGLE_TRADES_FILE: 'strangle-trades.json', STRANGLE_IV_FILE: 'strangle-iv.json',
  BOUNCE_BOOK_FILE: 'bounce-book.json', MIGRATIONS_DIR: 'migrations', PAPER_GATE_DIR: 'paper-gate-default',
})) process.env[k] = path.join(TMP, f);
for (const k of ['NIFTY_LOT_SIZE', 'BANKNIFTY_LOT_SIZE', 'SENSEX_LOT_SIZE']) delete process.env[k];

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };

const PG = require('../paper-gate.js');
const RISK = { max_daily_loss_rs: 10000, max_open_trades: 3, max_trades_per_day: 6, stop_after_consecutive_losses: 2, one_position_per_underlying: true };
const cfg = (o = {}) => ({ risk: { ...RISK, ...o } });
const DAY = '2026-10-14';
const at = (hhmm, day = DAY) => Date.parse(`${day}T${hhmm}:00+05:30`);
let clock = at('09:15');
const mk = (name, o = {}) => PG.create({ dir: path.join(TMP, name), config: cfg(o.risk), now: () => clock, log: () => {}, enforce: true, ...o.opts });
const SYMS = ['NIFTY', 'BANKNIFTY', 'SENSEX', 'MIDCPNIFTY', 'FINNIFTY', 'BANKEX', 'RELIANCE', 'TCS'];

console.log('\n§1 — the limits');
{
  const g = mk('s1-open', { risk: { one_position_per_underlying: false } });
  const a = [1, 2, 3].map((i) => g.tryEnter({ engine: 'strangle-engine', symbol: 'NIFTY', at: at(`09:2${i}`) }));
  ok(a.every((x) => x.allow && x.id), 'three entries allowed, each gets a gate id');
  const d = g.tryEnter({ engine: 'bounce-book', symbol: 'NIFTY', key: 'NIFTY_25000_CE', at: at('09:30') });
  ok(!d.allow && d.id === null, 'the 4th open is REFUSED');
  ok(d.reasons.some((r) => /3 open ≥ max 3/.test(r)), `reason names the rule: "${d.reasons[0]}"`);
  g.exit({ engine: 'strangle-engine', id: a[0].id, pnl: 500, at: at('09:40') });
  ok(g.tryEnter({ engine: 'bounce-book', symbol: 'NIFTY', at: at('09:41') }).allow, 'after one exit the next entry is allowed again');
}
{
  const g = mk('s1-day', { risk: { one_position_per_underlying: false } });
  for (let i = 0; i < 6; i++) {
    const x = g.tryEnter({ engine: 'gamma-blast', symbol: SYMS[i], at: at(`10:${10 + i}`) });
    ok(x.allow, `entry ${i + 1} of the day allowed`);
    g.exit({ engine: 'gamma-blast', id: x.id, pnl: 100, at: at(`10:${10 + i}`) + 30000 });
  }
  const seventh = g.tryEnter({ engine: 'gamma-blast', symbol: 'TCS', at: at('11:00') });
  ok(!seventh.allow && seventh.reasons.some((r) => /6 trades today ≥ max 6/.test(r)), `the 7th daily entry is REFUSED: "${seventh.reasons.join('; ')}"`);
  eq(g.status({ at: at('11:00') }).rules.max_trades_per_day.unit, 'new entries today (IST)', 'trades/day counts NEW entries today');
  clock = at('09:15', '2026-10-15');
  ok(g.tryEnter({ engine: 'gamma-blast', symbol: 'TCS', at: at('09:16', '2026-10-15') }).allow, 'next IST day: the day count starts again');
  clock = at('09:15');
}
{
  const g = mk('s1-und');
  ok(g.tryEnter({ engine: 'strangle-engine', symbol: 'NIFTY', at: at('09:20') }).allow, 'NIFTY strangle allowed');
  const b = g.tryEnter({ engine: 'bounce-book', symbol: 'NIFTY', key: 'NIFTY_25000_CE', at: at('09:21') });
  ok(!b.allow && /NIFTY already has 1 open/.test(b.reasons.join()), 'one position per underlying: a second NIFTY (another engine) is refused');
}
{
  const g = mk('s1-streak', { risk: { one_position_per_underlying: false } });
  for (const [i, p] of [[0, -400], [1, -300]].map(([i, p]) => [i, p])) {
    const x = g.tryEnter({ engine: 'trend-ride', symbol: SYMS[i], at: at(`11:0${i}`) });
    g.exit({ engine: 'trend-ride', id: x.id, pnl: p, at: at(`11:0${i}`) + 60000 });
  }
  const s = g.tryEnter({ engine: 'buylow', symbol: 'SENSEX', at: at('11:30') });
  ok(!s.allow && s.reasons.some((r) => /2 losses in a row ≥ 2/.test(r)), 'two losses in a row (any engines) → no new paper entry');
}
{
  const g = mk('s1-loss', { risk: { one_position_per_underlying: false, max_daily_loss_rs: 1000, stop_after_consecutive_losses: 99 } });
  const x = g.tryEnter({ engine: 'ai-agents', symbol: 'NIFTY', at: at('10:00') });
  g.exit({ engine: 'ai-agents', id: x.id, pnl: -1200, at: at('10:30') });
  const y = g.tryEnter({ engine: 'signal-paper', symbol: 'SENSEX', at: at('10:31') });
  ok(!y.allow && y.reasons.some((r) => /daily loss/.test(r)), 'realised daily loss beyond the limit → refused');
}
{
  const g = mk('s1-count', { risk: { one_position_per_underlying: false, max_open_trades: 1 } });
  g.tryEnter({ engine: 'strangle-engine', symbol: 'NIFTY', at: at('09:20') });
  for (let i = 0; i < 5; i++) g.tryEnter({ engine: 'bounce-book', symbol: 'NIFTY', key: 'NIFTY_25000_CE', at: at('09:21') + i * 1000 });
  g.tryEnter({ engine: 'bounce-book', symbol: 'NIFTY', key: 'NIFTY_25050_PE', at: at('09:22') });
  g.tryEnter({ engine: 'gamma-blast', symbol: 'SENSEX', at: at('09:23') });
  const st = g.status({ at: at('09:24') });
  eq([st.byEngine['bounce-book'].refused, st.byEngine['bounce-book'].refusedDistinct], [6, 2], 'bounce: 6 refused attempts, 2 distinct candidates (repeats are counted, not re-logged)');
  eq(st.byEngine['gamma-blast'].refused, 1, 'gamma-blast: 1 refusal counted separately');
  ok(st.refusals.length === 3 && st.refusals.every((r) => r.reasons.length && r.engine), 'every refusal row names the engine and its reasons');
  eq(st.refusals.find((r) => r.key === 'NIFTY_25000_CE').repeats, 4, 'a repeated refusal increments `repeats` on its row');
}

console.log('\n§2 — exits are never blocked');
{
  const g = mk('s2', { risk: { one_position_per_underlying: false, max_open_trades: 1, max_trades_per_day: 1, max_daily_loss_rs: 1 } });
  const x = g.tryEnter({ engine: 'strangle-engine', symbol: 'NIFTY', at: at('09:20') });
  ok(!g.tryEnter({ engine: 'strangle-engine', symbol: 'SENSEX', at: at('09:21') }).allow, 'every entry limit is breached now');
  const r = g.exit({ engine: 'strangle-engine', id: x.id, pnl: -5000, at: at('09:40') });
  ok(r.ok === true && !r.duplicate, 'the exit is still recorded (exits are never refused)');
  ok(g.exit({ engine: 'strangle-engine', id: x.id, pnl: -5000, at: at('09:41') }).duplicate === true, 'a repeated exit is idempotent');
  const pre = g.exit({ engine: 'pop-seller', id: null, pnl: 250, at: at('09:42') });
  ok(pre.preLimits === true, 'an exit of a position opened BEFORE the limits (no gate id) is counted as a pre-limits exit');
  eq(g.status({ at: at('09:43') }).preLimitsExits['pop-seller'], { n: 1, pnlRs: 250, pnlUnknown: 0 }, 'pre-limits exits are reported per engine, outside the gated stats');
  /* an unwritable ledger: the gate's exit fails soft — it returns, never throws */
  const blocker = path.join(TMP, 's2-file');
  fs.writeFileSync(blocker, 'not a dir');
  const bad = PG.create({ dir: path.join(blocker, 'x'), config: cfg(), now: () => clock, log: () => {} });
  let threw = false, res;
  const orig = console.error; console.error = () => {};
  try { res = bad.exit({ engine: 'strangle-engine', id: 'strangle-engine#1#a', pnl: 10, at: at('10:00') }); } catch (e) { threw = true; } finally { console.error = orig; }
  ok(!threw && res && res.ok === false, 'an unwritable gate ledger: exit() returns {ok:false}, never throws — the engine close goes on');
  console.error = () => {};
  const refused = bad.tryEnter({ engine: 'strangle-engine', symbol: 'NIFTY', at: at('10:01') });
  console.error = orig;
  ok(!refused.allow, 'and an ENTRY through an unwritable ledger is refused (fail-closed)');
}

console.log('\n§3 — persistence across a restart');
{
  const dir = 's3';
  const g1 = mk(dir);
  const ids = ['NIFTY', 'BANKNIFTY', 'SENSEX'].map((s, i) => g1.tryEnter({ engine: 'strangle-engine', symbol: s, at: at(`09:1${6 + i}`) }).id);
  g1.tryEnter({ engine: 'bounce-book', symbol: 'MIDCPNIFTY', at: at('09:20') });
  const g2 = mk(dir);                                              // the restart
  const r = g2.tryEnter({ engine: 'bounce-book', symbol: 'FINNIFTY', at: at('09:21') });
  ok(!r.allow && /3 open ≥ max 3/.test(r.reasons.join()), 'after a restart the 3 open slots are still held → the 4th is refused');
  const st = g2.status({ at: at('09:22') });
  eq(st.byEngine['strangle-engine'].allowed, 3, 'allowed counts survive the restart');
  eq(st.byEngine['bounce-book'].refused, 2, 'refusal counts survive the restart (1 before + 1 after)');
  g2.exit({ engine: 'strangle-engine', id: ids[1], pnl: 900, at: at('09:30') });
  ok(mk(dir).tryEnter({ engine: 'bounce-book', symbol: 'FINNIFTY', at: at('09:31') }).allow, 'an exit after the restart frees the slot');
  ok(fs.existsSync(path.join(TMP, dir, 'ledger', `${DAY}.json`)) && fs.existsSync(path.join(TMP, dir, `gate-${DAY}.json`)), 'ledger and gate-day files are on disk (write-ahead)');
  ok(JSON.parse(fs.readFileSync(path.join(TMP, dir, 'epoch.json'), 'utf8')).firstEntryAt === at('09:16'), 'epoch.json = the first gated entry (post-limits stats start there)');
}

console.log('\n§4 — fairness: the last slot');
{
  const g = mk('s4', { risk: { one_position_per_underlying: false } });
  g.tryEnter({ engine: 'strangle-engine', symbol: 'NIFTY', at: at('09:20') });
  g.tryEnter({ engine: 'strangle-engine', symbol: 'SENSEX', at: at('09:20') });
  const first = g.tryEnter({ engine: 'gamma-blast', symbol: 'BANKNIFTY', at: at('09:21') });
  const second = g.tryEnter({ engine: 'ai-agents', symbol: 'NIFTY', at: at('09:21') });
  ok(first.allow && !second.allow, 'two engines in the same minute: the FIRST call takes the last slot, the second is refused');
  ok(g.status({ at: at('09:22') }).refusals[0].engine === 'ai-agents', 'the loser is logged with its reason (first come, first served — no hidden priority)');
}

console.log('\n§5 — a slot the engine no longer holds is released');
{
  const g = mk('s5', { risk: { one_position_per_underlying: false } });
  const live = new Set();
  g.register('strangle-engine', () => [...live]);
  const a = g.tryEnter({ engine: 'strangle-engine', symbol: 'NIFTY', at: at('09:20') }); live.add(a.id);
  const b = g.tryEnter({ engine: 'strangle-engine', symbol: 'SENSEX', at: at('09:21') });             // engine "lost" it
  const c = g.tryEnter({ engine: 'pop-seller', symbol: 'BANKNIFTY', at: at('09:22') });                 // no provider → kept
  ok(a.allow && b.allow && c.allow, '3 slots taken');
  const d = g.tryEnter({ engine: 'gamma-blast', symbol: 'MIDCPNIFTY', at: at('09:23') });
  ok(d.allow, 'the slot the strangle engine no longer holds was released, so the 4th entry fits');
  const st = g.status({ at: at('09:24') });
  ok(st.released.length === 1 && st.released[0].id === b.id && /GONE_FROM_ENGINE/.test(st.released[0].why), 'the release is recorded with its reason');
  const post = g.postLimits({ at: at('09:24') });
  eq([post.byEngine['strangle-engine'].pnlUnknown, post.byEngine['strangle-engine'].realizedRs], [1, 0], 'its P&L is UNKNOWN (counted as unknown, never as ₹0)');
}

console.log('\n§6 — engines with a gate stop at the shared limits');
function chainOf(atm, step, priceAt, expiry = '2099-01-01') {
  const rows = [];
  for (let k = atm - 20 * step; k <= atm + 20 * step; k += step) rows.push({ strike: k, ce: { ltp: priceAt(k, 'ce') }, pe: { ltp: priceAt(k, 'pe') } });
  return { atm, interval: step, expiry, rows };
}
{
  clock = Date.now();
  const g = PG.create({ dir: path.join(TMP, 's6'), config: cfg(), log: () => {} });
  const BounceEngine = require('../bounce-engine.js');
  const b = new BounceEngine({ enabled: true }); b.paperGate = g;
  b.update('NIFTY', chainOf(25000, 50, () => 100));
  b.update('NIFTY', chainOf(25000, 50, () => 106));
  eq(b._open.size, 1, 'bounce WITH the gate: 22 candidates → 1 open (one per underlying); without it 22 (characterization)');
  ok([...b._open.values()][0].gateId, 'the open bounce position carries its gate id (persisted with the book)');
  const StrangleEngine = require('../strangle-engine.js');
  const e = new StrangleEngine({ enabled: true, ivPctMin: 0, tailSafePct: 2, qtyPerLeg: 1 });
  e._allTrades = []; e._logMigration = () => {}; e._ftLogger = { logTrade() {}, status() { return {}; } }; e._saveTrades = () => {};
  e.paperGate = g;
  for (const [inst, atm, step] of [['NIFTY', 24000, 50], ['BANKNIFTY', 52000, 100], ['SENSEX', 80000, 100]]) e.update(inst, chainOf(atm, step, (k) => (k === atm ? 200 : 60)));
  eq([...e._open.keys()].sort(), ['BANKNIFTY', 'SENSEX'], 'strangle: NIFTY refused (bounce holds NIFTY), BANKNIFTY + SENSEX open → 3 open across engines');
  const pop = require('../pop-seller.js');
  pop.setPaperGate(g);
  const p = pop.sellPoP({ inst: 'MIDCPNIFTY', side: 'SELL_CE', strike: 13000, type: 'CE', premium: 20, lot: 120, tradeMode: 'paper' });
  ok(!p.ok && p.code === 'RISK_GATE' && /3 open ≥ max 3/.test(p.reason), 'pop-seller: the 4th open is refused with code RISK_GATE and the reason');
  /* free a slot: strangle SENSEX takes profit */
  e.update('SENSEX', chainOf(80000, 100, () => 0.05));
  ok(!e._open.has('SENSEX'), 'strangle SENSEX closed (exit recorded through the gate)');
  const sid = 'S-1';
  const l1 = pop.sellPoP({ inst: 'MIDCPNIFTY', side: 'SELL_CE', strike: 13000, type: 'CE', premium: 20, lot: 120, tradeMode: 'paper', structureId: sid });
  const l2 = pop.sellPoP({ inst: 'MIDCPNIFTY', side: 'SELL_PE', strike: 12000, type: 'PE', premium: 18, lot: 120, tradeMode: 'paper', structureId: sid });
  ok(l1.ok && l2.ok && l1.position.gateId === l2.position.gateId, 'a 2-leg pop structure takes ONE slot (both legs share the gate id)');
  pop.closePoP(l1.position.id, 10);
  ok(g.risk.ownOpen().some((o) => o.id === l1.position.gateId), 'one leg closed → the structure still holds its slot');
  pop.closePoP(l2.position.id, 8);
  const x = g.risk.ownRecords().flatMap((r) => r.exits).find((r) => r.id === l1.position.gateId);
  eq(x && x.pnl, (20 - 10) * 120 + (18 - 8) * 120, 'last leg closed → slot freed, P&L = the legs\' sum');
  pop.setPaperGate(null);
  const st = g.status();
  ok(st.byEngine['strangle-engine'].refused >= 1 && st.byEngine['pop-seller'].refused >= 1, 'refusals are counted per engine in status');
  const ex = g.tryEnter({ engine: 'low-signal-book', symbol: 'NIFTY' });
  ok(ex.allow && ex.exempt && ex.id === null, 'exempt book (low-signal, index %) passes without taking a slot');
  ok(g.tryEnter({ engine: 'gamma-blast-v2-control', symbol: 'NIFTY' }).exempt, 'gb2 random-entry control twin is exempt (a benchmark)');
}
{
  const g = PG.create({ dir: path.join(TMP, 's6b'), config: cfg({ one_position_per_underlying: false }), log: () => {} });
  const { SignalPaperEngine } = require('../signal-paper-engine.js');
  const s = new SignalPaperEngine({ enabled: true }); s.paperGate = g;
  const plan = { structure: 'BULL_PUT_SPREAD', legs: [{ strike: 100, type: 'PE', action: 'SELL', qty: 1 }, { strike: 90, type: 'PE', action: 'BUY', qty: 1 }], sizing: { lots: 1 } };
  for (const inst of ['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY']) s.open(inst, plan, (k) => (k === 100 ? 10 : 4), { now: Date.now(), lotSize: 1, probability: 70 });
  eq(s.positions.length, 3, 'signal-paper WITH the gate: 4 structures wanted → 3 open');
  ok(s._gateRefused && s._gateRefused.inst === 'FINNIFTY', 'the refused one is noted on the engine with its reasons');
  const { AgentsEngine } = require('../agents-engine.js');
  const a = new AgentsEngine(); a.paperGate = g;
  const r = a._enter('NIFTY', { decision: 'BUY', probability: 70, aligned: true }, { atm: 24000, rows: [{ strike: 24000, ce: { ltp: 100 }, pe: { ltp: 90 } }] }, 600, {});
  ok(r === null && a._open.size === 0, 'agents WITH the gate (3 already open): directional entry refused, nothing opened');
}

console.log('\n§7 — pre-limits / post-limits split');
{
  const PB = require('../paper-books.js');
  const D = path.join(TMP, 's7-data'); const A = path.join(D, 'paper-archive', '2026-10-13-pre-A17');
  fs.mkdirSync(A, { recursive: true });
  fs.writeFileSync(path.join(A, 'manifest.json'), JSON.stringify({ archivedAt: '2026-10-12T19:13:20Z', lastDay: '2026-10-12', rule: 'pre', totals: { totalRealizedRs: { value: 319312.62, status: 'COMPLETE' }, tradesN: { value: 655, status: 'COMPLETE' }, status: 'COMPLETE' }, books: [{ id: 'bounce-book', total: { realizedRs: -15028 } }] }));
  fs.writeFileSync(path.join(A, 'counterfactual.json'), JSON.stringify({ days: [{ day: '2026-10-09', actual: { n: 180, realizedRs: -15715.04 }, wouldTake: { n: 6, realizedRs: 3109.77 }, refusedN: 174 }] }));
  const g = PG.create({ dir: path.join(TMP, 's7-gate'), config: cfg(), now: () => at('10:00'), log: () => {} });
  const x = g.tryEnter({ engine: 'strangle-engine', symbol: 'NIFTY', at: at('09:20') });
  g.exit({ engine: 'strangle-engine', id: x.id, pnl: 1500, at: at('09:50') });
  g.tryEnter({ engine: 'gamma-blast', symbol: 'SENSEX', at: at('09:55') });
  g.exit({ engine: 'pop-seller', id: null, pnl: -700, at: at('09:56') });          // a pre-limits position closing now
  const b = PB.create({ dataDir: D, gate: g, now: () => at('10:00') }).books({ day: DAY });
  eq([b.preLimits.label, b.preLimits.status, b.preLimits.totals.realizedRs.value], ['pre-limits', 'FROZEN', 319312.62], 'preLimits = the frozen archive (its own section, never recomputed)');
  eq(b.preLimits.counterfactual[0].wouldTakeN, 6, 'the counterfactual is carried in the pre-limits section (report only)');
  eq([b.postLimits.label, b.postLimits.totals.entries, b.postLimits.totals.closed, b.postLimits.totals.open, b.postLimits.totals.realizedRs], ['post-limits', 2, 1, 1, 1500], 'postLimits = gated entries only (2 entries, 1 closed ₹1,500, 1 open)');
  ok(b.postLimits.today.preLimitsExits['pop-seller'].pnlRs === -700 && b.postLimits.totals.realizedRs === 1500, 'a pre-limits position closing after the start stays OUT of the post-limits ₹ (reported separately)');
  ok(b.postLimits.since && b.postLimits.since.firstEntryAt === at('09:20'), 'post-limits counting starts at the first gated entry');
  eq(PB.create({ dataDir: D }).books({ day: DAY }).postLimits.status, 'NO_GATE', 'no gate wired → postLimits says so (never a fake 0)');
  eq(PB.create({ dataDir: path.join(TMP, 'empty') }).books({ day: DAY }).preLimits.status, 'ABSENT', 'no archive → preLimits ABSENT with the tool to run');
}

console.log('\n§8 — wiring and safety');
{
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
  const src = (f) => strip(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  const srv = src('server.js');
  for (const [id, v] of [['strangle-engine', 'strangleEngine'], ['gamma-blast', 'gammaBlastEngine'], ['gamma-blast-v2', 'gb2Engine'], ['gb2-stocks', 'gb2Stocks'], ['buylow', 'buylowEngine'], ['trend-ride', 'trendRideEngine'], ['bounce-book', 'bounceEngine'], ['ai-agents', 'agentsEngine'], ['signal-paper', 'signalPaperEngine']]) {
    ok(srv.includes(`_wire('${id}', ${v},`), `server.js wires ${id} (${v}) to the gate`);
  }
  ok(/popSeller\.setPaperGate\(_paperGate\)/.test(srv), 'server.js wires pop-seller');
  ok(/\['execution-engine SENSEX', engine\], \['execution-engine NIFTY', niftyEngine\], \['afternoon-engine SENSEX', afternoonEngine\], \['afternoon-engine NIFTY', niftyAfternoonEngine\]/.test(srv), 'server.js wires the 4 execution / afternoon engines');
  ok(/paperGate: require\('\.\/paper-gate\.js'\)\.default\(\)/.test(srv), 'server.js hands the gate to the EMA scanner paper book');
  ok(/mount\(app, \{ gate: _paperGate \}\)/.test(srv), '/api/paper/books gets the gate (post-limits section)');
  ok(/app\.get\('\/api\/paper\/gate'/.test(srv), 'GET /api/paper/gate serves the gate status');
  for (const f of ['strangle-engine.js', 'gamma-blast-engine.js', 'gamma-blast-v2.js', 'buylow-engine.js', 'trend-ride-engine.js', 'bounce-engine.js', 'agents-engine.js', 'signal-paper-engine.js', 'pop-seller.js', 'execution-engine.js', 'afternoon-engine.js', 'ema-scanner/paper-book.js']) {
    const s = src(f);
    ok(/[Gg]ate\.tryEnter\(/.test(s) && /[Gg]ate\.exit\(/.test(s), `${f}: tryEnter before opening, exit when closing`);
  }
  const pg = src('paper-gate.js');
  ok(!/placeOrder|placeGuarded|broker|require\(['"]\.\/(dhan|upstox|risk-guard|place-guarded)/i.test(pg), 'paper-gate.js has no broker / order code');
  for (const f of ['execution-engine.js', 'afternoon-engine.js']) {
    const s = src(f);
    ok(/if \(this\.paperGate && !\(!this\.paperMode && _perm\.allowed && securityId\)\)/.test(s), `${f}: the gate is consulted only when the entry is PAPER (the live branch never reaches it)`);
    ok(s.indexOf('this.paperGate.tryEnter') < s.indexOf('placeGuarded({'), `${f}: gate check sits before the (unchanged) live branch`);
  }
  const run = fs.readFileSync(path.join(ROOT, 'test', 'run.js'), 'utf8');
  ok(/PAPER_GATE_DIR:\s+path\.join\(LEDGER_TMP, 'paper-gate'\)/.test(run), 'test/run.js redirects PAPER_GATE_DIR (no suite can use the owner\'s real daily slots)');
}

console.log(`\npaper-gate: ${n} checks passed`);
