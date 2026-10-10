'use strict';
/**
 * PHASE 6 — ACCOUNT RISK, read-only (2026-10-09). docs/213-IV-BACKFILL-AND-RISK.md.
 *
 * @test:unit @test:integration @test:regression @test:failure
 *
 * §1 each rule: limit, current value, would-block, source file
 * §2 canEnter: allow / deny + reasons; fail-closed on unreadable ledger / missing underlying
 * §3 own counters persist under <dir>/risk-module/ and survive a "restart" (a new instance)
 * §4 read-only proof: no engine module required; ledgers byte-identical after use;
 *    the only files written are the module's own; the real data/ is not written by status()
 * §5 scope 'own' ignores the other engines
 * §6 iv-percentile: expiry days excluded, minimum days from config, null not 0
 *
 * Every write goes to a temp directory.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'risk-module-'));
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');

const RM = require('../risk-module.js');
const DAY = '2026-10-09';
const AT = Date.parse(`${DAY}T15:20:00+05:30`);
const at = (hhmm) => Date.parse(`${DAY}T${hhmm}:00+05:30`);
const CFG = { risk: { max_daily_loss_rs: 10000, max_open_trades: 3, max_trades_per_day: 6, stop_after_consecutive_losses: 2, one_position_per_underlying: true } };

function fixture(dir, o = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const w = (f, v) => fs.writeFileSync(path.join(dir, f), typeof v === 'string' ? v : JSON.stringify(v));
  w('strangle-trades.json', o.strangle || [{ date: DAY, inst: 'SENSEX', pnlAbs: -663.58, closedAt: at('10:12') }, { date: '2026-10-08', inst: 'NIFTY', pnlAbs: -99999, closedAt: at('10:00') - 86400e3 }]);
  w('gamma-blast-trades.json', o.gb || [{ date: DAY, inst: 'NIFTY', pnl: 500, closeMins: 900 }]);
  w('gamma-blast-open.json', o.gbOpen || []);
  w('buylow-trades.json', o.buylow || [{ inst: 'NIFTY', closeDate: DAY, exitAt: new Date(at('14:18')).toISOString(), pnl: -7030.65 }]);
  w('buylow-open.json', { open: o.buylowOpen || [] });
  w('pop-book.json', { book: o.pop || [], idSeq: 1 });
  w('low-signal-book.json', { day: DAY, open: [], closed: o.low || [] });
  w('equity-nifty.json', { capital: 99811, reserve: 0, consecLosses: 1, peakEquity: 100000, updatedAt: '2026-10-09T07:23:32.720Z' });
  return dir;
}
const files = (dir) => { const out = {}; const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else out[path.relative(dir, p)] = sha1(fs.readFileSync(p)); } }; walk(dir); return out; };

/* ── §1 ── */
console.log('\n§1 — each rule');
{
  const dir = fixture(path.join(TMP, 'd1'));
  const rm = RM.create({ dataDir: dir, config: CFG, now: () => AT });
  const s = rm.status();
  ok(s.ok && s.enforced === false, 'status ok and says it enforces nothing');
  eq(Object.keys(s.rules).sort(), [...RM.RULE_KEYS].sort(), 'one entry per config risk key');
  const r = s.rules;
  eq(r.max_daily_loss_rs.current, Math.round((-663.58 + 500 - 7030.65) * 100) / 100, 'daily loss = today\'s realised ₹ (yesterday excluded)');
  eq(r.max_daily_loss_rs.wouldBlock, false, 'daily loss −7,194 does not block at limit 10,000');
  ok(r.max_daily_loss_rs.sources.includes('d1/strangle-trades.json'), 'daily loss names its source files');
  eq(r.max_open_trades.current, 0, 'no open positions');
  ok(r.max_open_trades.openUnknown.includes('strangle-engine') && r.max_open_trades.openUnknown.includes('trend-ride-engine'), 'engines that do not persist open positions are listed as unknown, not 0');
  eq(r.max_trades_per_day.current, 3, 'trades today = 3 closed today');
  eq(r.stop_after_consecutive_losses.current, 0, 'trailing streak in close-time order: loss 10:12, loss 14:18, win 15:00 → 0');
  const eng = r.stop_after_consecutive_losses.engineStreaks.find((e) => e.id === 'execution-engine NIFTY');
  ok(eng.consecLosses === 1 && eng.file === 'd1/equity-nifty.json' && eng.limit === null, 'engine persisted streak reported with its file; its limit is in engine memory → null');
  eq(r.one_position_per_underlying.wouldBlock, false, 'no open underlying → nothing blocked');

  // daily loss breach
  const d2 = fixture(path.join(TMP, 'd2'), { buylow: [{ inst: 'NIFTY', closeDate: DAY, exitAt: new Date(at('14:18')).toISOString(), pnl: -12000 }] });
  const s2 = RM.create({ dataDir: d2, config: CFG, now: () => AT }).status();
  ok(s2.rules.max_daily_loss_rs.wouldBlock === true && s2.anyWouldBlock, 'realised ≤ −10,000 → would block');
  ok(s2.rules.stop_after_consecutive_losses.current === 0, 'streak still 0 (the 15:00 win is last)');

  // open trades + one per underlying + streak
  const d3 = fixture(path.join(TMP, 'd3'), {
    gbOpen: [{ inst: 'NIFTY' }, { inst: 'NIFTY' }], buylowOpen: [{ inst: 'BANKNIFTY' }],
    gb: [{ date: DAY, inst: 'NIFTY', pnl: -10, closeMins: 900 }, { date: DAY, inst: 'NIFTY', pnl: -20, closeMins: 901 }],
  });
  const s3 = RM.create({ dataDir: d3, config: CFG, now: () => AT }).status();
  eq(s3.rules.max_open_trades.current, 3, '3 open');
  eq(s3.rules.max_open_trades.wouldBlock, true, '3 open ≥ max 3 → would block');
  eq(s3.rules.max_trades_per_day.current, 7, '4 closed + 3 open = 7 trades');
  eq(s3.rules.max_trades_per_day.wouldBlock, true, '7 ≥ 6 → would block');
  eq(s3.rules.stop_after_consecutive_losses.current, 4, 'losses at 10:12, 14:18, 15:00, 15:01 → streak 4');
  eq(s3.rules.stop_after_consecutive_losses.wouldBlock, true, 'streak 4 ≥ 2 → would block');
  eq(s3.rules.one_position_per_underlying.violations, ['NIFTY × 2'], 'two open NIFTY positions are named as a violation');
  eq(s3.rules.one_position_per_underlying.wouldBlockFor, ['BANKNIFTY', 'NIFTY'], 'would block BANKNIFTY and NIFTY');

  // ₹-less ledger → partial, null not 0
  const d4 = fixture(path.join(TMP, 'd4'), { low: [{ inst: 'SENSEX', exitAt: at('15:20'), pnlPctGross: 3.08 }] });
  const s4 = RM.create({ dataDir: d4, config: CFG, now: () => AT }).status();
  ok(/1 closed trade/.test(s4.rules.max_daily_loss_rs.partial), 'a trade with no ₹ P&L makes the loss value partial');
  eq(s4.perSource.find((p) => p.id === 'low-signal-book').realisedPnlToday, null, 'its P&L is null, never 0');
}

/* ── §2 ── */
console.log('\n§2 — canEnter');
{
  const d = fixture(path.join(TMP, 'c1'), { buylowOpen: [{ inst: 'BANKNIFTY' }] });
  const rm = RM.create({ dataDir: d, config: CFG, now: () => AT });
  const a = rm.canEnter({ underlying: 'NIFTY' });
  ok(a.allow === true && a.reasons.length === 0 && a.enforced === false, 'NIFTY allowed (nothing breached)');
  /* account scope sees buylow's open BANKNIFTY; the DEFAULT scope is 'own' (owner decision
     2026-10-09, docs/216), which only counts the new system's own trades */
  const b = rm.canEnter({ underlying: 'banknifty' }, { scope: 'account' });
  ok(b.allow === false && /BANKNIFTY already has 1 open/.test(b.reasons.join()), 'BANKNIFTY denied on account scope: one position per underlying');
  const bOwn = rm.canEnter({ underlying: 'banknifty' }, { record: false });
  ok(bOwn.scope === 'own' && bOwn.allow === true, 'default scope is own: another engine\'s open BANKNIFTY does not block the new system');
  const c = rm.canEnter({});
  ok(!c.allow && c.reasons.includes('candidate has no underlying'), 'no underlying → deny (fail-closed)');
  const off = RM.create({ dataDir: d, config: { risk: { ...CFG.risk, one_position_per_underlying: false } }, now: () => AT });
  ok(off.canEnter({ underlying: 'BANKNIFTY' }, { scope: 'account', record: false }).allow, 'rule switched off in config → BANKNIFTY allowed');
  fs.writeFileSync(path.join(d, 'pop-book.json'), '{"book": [ torn');
  const e = rm.canEnter({ underlying: 'NIFTY' });
  ok(!e.allow && /ledger unreadable: c1\/pop-book.json/.test(e.reasons.join()), 'a corrupt ledger → deny and name the file');
  const bad = RM.create({ dataDir: d, config: { risk: { max_open_trades: 3 } }, now: () => AT });
  const f = bad.canEnter({ underlying: 'NIFTY' }, { scope: 'account', record: false });
  ok(!f.allow && /config risk\.max_daily_loss_rs missing/.test(f.reasons.join()), 'incomplete risk config → deny');
  const d5 = fixture(path.join(TMP, 'c2'), { gb: [{ date: DAY, inst: 'NIFTY', pnl: -10, closeMins: 900 }, { date: DAY, inst: 'NIFTY', pnl: -20, closeMins: 901 }] });
  const g = RM.create({ dataDir: d5, config: CFG, now: () => AT }).canEnter({ underlying: 'FINNIFTY' }, { scope: 'account' });
  ok(!g.allow && g.reasons.some((x) => /losses in a row/.test(x)) && g.reasons.some((x) => /trades today/.test(x)) === false, 'streak 4 → deny with the streak reason (4 trades < 6, so not the trades reason)');
}

/* ── §3 ── */
console.log('\n§3 — own counters survive a restart');
{
  const d = fixture(path.join(TMP, 'r1'));
  const own = path.join(TMP, 'r1-own');
  const a = RM.create({ dataDir: d, ownDir: own, config: CFG, now: () => AT });
  a.recordEntry({ id: 'T1', underlying: 'RELIANCE', at: at('10:00') });
  a.recordEntry({ id: 'T2', underlying: 'TCS', at: at('10:05') });
  a.recordExit({ id: 'T1', pnl: -400, at: at('11:00') });
  a.canEnter({ underlying: 'TCS' });
  ok(fs.existsSync(path.join(own, `${DAY}.json`)), 'day file written under the module\'s own dir');
  const b = RM.create({ dataDir: d, ownDir: own, config: CFG, now: () => AT });     // "restart"
  const s = b.status({ scope: 'own' });
  eq(s.rules.max_open_trades.current, 1, 'after restart: T2 still open');
  eq(s.rules.max_trades_per_day.current, 2, 'after restart: 1 closed + 1 open');
  eq(s.rules.max_daily_loss_rs.current, -400, 'after restart: realised −400');
  ok(s.checksToday.total === 1 && s.checksToday.denied === 1 && s.lastDecision.underlying === 'TCS', 'decision counts survive (TCS was denied: already open)');
  eq(b.recordEntry({ id: 'T2', underlying: 'TCS', at: at('10:05') }), { duplicate: true }, 'same entry id is not counted twice');
  const st = b.status({ scope: 'own', at: at('10:00') + 86400e3 });
  eq(st.rules.max_daily_loss_rs.current, 0, 'next IST day: realised loss starts from 0');
  eq(st.rules.max_open_trades.current, 1, 'next IST day: T2 (still open at midnight) is CARRIED as open, not forgotten');
  eq(st.rules.max_open_trades.carriedOpen, [`T2 TCS (since ${DAY})`], 'the carried position is named with its entry day');
  eq(st.rules.max_trades_per_day.current, 1, 'next IST day: 0 closed + 1 carried open');
  eq(b.recordExit({ id: 'T2', pnl: null, at: at('12:00') }).ok, true, 'an exit with unknown P&L is accepted');
  eq(JSON.parse(fs.readFileSync(path.join(own, `${DAY}.json`), 'utf8')).exits[1].pnl, null, 'unknown P&L stored as null, never 0');
  eq(b.status({ scope: 'own', at: at('10:00') + 86400e3 }).rules.max_trades_per_day.current, 0, 'after T2\'s exit the next IST day starts from 0 (day-scoped counters)');
}

/* ── §4 ── */
console.log('\n§4 — read-only proof');
{
  const src = strip(fs.readFileSync(path.join(ROOT, 'risk-module.js'), 'utf8'));
  const reqs = [...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  eq([...new Set(reqs)].sort(), ['./data-paths.js', './option-config.js', './safe-write.js', 'fs', 'path'].sort(), 'requires only fs, path, data-paths, safe-write, option-config — no engine module');
  ok(!/engine['"]\s*\)|-engine\.js/.test(src.replace(/id: '[^']*'/g, '')), 'no engine file is loaded');
  ok(!/writeFileSync|appendFileSync|unlinkSync|renameSync|rmSync/.test(src), 'no raw write/delete call; the only writer is safe-write to the own dir');
  const d = fixture(path.join(TMP, 'p1'), { buylowOpen: [{ inst: 'NIFTY' }] });
  const before = files(d);
  const rm = RM.create({ dataDir: d, config: CFG, now: () => AT });
  rm.status(); rm.status({ scope: 'own' }); rm.canEnter({ underlying: 'NIFTY' }); rm.canEnter({ underlying: 'SBIN' });
  const after = files(d);
  const changed = Object.keys(after).filter((f) => before[f] !== after[f]);
  eq(changed.map((f) => f.split(path.sep).join('/')).sort(), [`risk-module/${DAY}.json`, `risk-module/${DAY}.json.bak`], 'after status + canEnter the ONLY new/changed files are risk-module/<day>.json (+ its safe-write .bak); every ledger byte-identical');
  // the real data/: status() reads it and writes nothing
  const realDir = path.join(ROOT, 'data');
  const watch = RM.SOURCES.flatMap((s) => s.files).concat(RM.ENGINE_STATES.map((e) => e.file)).map((f) => path.join(realDir, f)).filter((f) => fs.existsSync(f));
  const h0 = watch.map((f) => sha1(fs.readFileSync(f)));
  const ownReal = path.join(TMP, 'real-own');
  const real = RM.create({ ownDir: ownReal, now: () => AT }).status();
  ok(real.ok === true, `status() over the real data/ works (${watch.length} ledger files read)`);
  eq(watch.map((f) => sha1(fs.readFileSync(f))), h0, 'every real ledger is byte-identical after status()');
  ok(!fs.existsSync(ownReal), 'status() writes nothing at all (not even its own dir)');
}

/* ── §5 ── */
console.log('\n§5 — scope');
{
  const d = fixture(path.join(TMP, 's1'), { buylowOpen: [{ inst: 'NIFTY' }, { inst: 'BANKNIFTY' }, { inst: 'SENSEX' }] });
  const rm = RM.create({ dataDir: d, config: CFG, now: () => AT });
  ok(!rm.canEnter({ underlying: 'SBIN' }, { scope: 'account', record: false }).allow, 'account scope: 3 open elsewhere → SBIN denied');
  ok(rm.canEnter({ underlying: 'SBIN' }, { scope: 'own', record: false }).allow, 'own scope: other engines ignored → SBIN allowed');
}

/* ── §6 ── */
console.log('\n§6 — iv-percentile');
{
  const hist = path.join(TMP, 'iv', 'iv_history.jsonl');
  fs.mkdirSync(path.dirname(hist), { recursive: true });
  process.env.IV_HISTORY_FILE = hist;
  const rows = [];
  const d0 = Date.parse('2026-07-01T00:00:00Z');
  for (let i = 0; i < 25; i++) {
    const date = new Date(d0 + i * 86400e3).toISOString().slice(0, 10);
    rows.push({ date, underlying: 'XYZ', atmCeIv: 10 + i, atmPeIv: 10 + i, source: 'backfill-rollingoption', expiry: null, expiryDay: i === 3 });
  }
  rows.push({ date: '2026-07-26', underlying: 'XYZ', atmCeIv: 20, atmPeIv: null, source: 'live', expiry: '2026-07-28' });
  rows.push({ date: '2026-07-20', underlying: 'ABC', atmCeIv: 99, atmPeIv: 99, source: 'bhav-implied' });
  fs.writeFileSync(hist, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const P = require('../iv-percentile.js');
  const cfg = { iv: { pctile_min_days: 20 } };
  const p = P.percentile('XYZ', '2026-07-26', { cfg });
  eq(p.priorDays, 24, 'expiry-day row excluded from the 25 prior days');
  eq(p.ivBasis, 'CE only', 'one side missing → the other side, labelled');
  eq(p.pct, Math.round((100 * 10 / 24) * 100) / 100, 'percentile = share of prior days with IV ≤ now');
  const q = P.percentile('XYZ', '2026-07-26', { cfg: { iv: { pctile_min_days: 30 } } });
  ok(q.pct === null && q.status === 'insufficient', 'fewer prior days than iv.pctile_min_days → null, not 0');
  eq(P.percentile('ABC', '2026-07-20', { cfg }).status, 'no-iv-today', 'bhav-implied rows are never mixed in');
  delete process.env.IV_HISTORY_FILE;
}

/* ── §7 ── (S1 step 7, 2026-10-10): the limits the Phase 5 executor will rely on, on the DEFAULT scope,
   each checked again on a NEW instance over the same dataDir (= a bot restart). */
console.log('\n§7 — own-scope limits survive a restart; day roll-over');
{
  const fresh = (name) => { const d = fixture(path.join(TMP, name)); return { d, own: path.join(TMP, `${name}-own`) }; };
  const mk = (x, now = AT) => RM.create({ dataDir: x.d, ownDir: x.own, config: CFG, now: () => now });
  const D2 = '2026-10-10';
  const at2 = (hhmm) => Date.parse(`${D2}T${hhmm}:00+05:30`);

  // default scope
  const x0 = fresh('q0');
  eq(mk(x0).canEnter({ underlying: 'SBIN' }, { record: false }).scope, 'own', 'canEnter default scope is own');

  // daily loss stop
  const x1 = fresh('q1');
  const a = mk(x1);
  a.recordEntry({ id: 'L1', underlying: 'SBIN', at: at('09:30') }); a.recordExit({ id: 'L1', pnl: -6000, at: at('09:45') });
  a.recordEntry({ id: 'W1', underlying: 'INFY', at: at('10:00') }); a.recordExit({ id: 'W1', pnl: 500, at: at('10:30') });
  ok(mk(x1).canEnter({ underlying: 'TCS' }, { record: false }).allow, 'realised −5,500 > −10,000 → allowed');
  a.recordEntry({ id: 'L2', underlying: 'ITC', at: at('11:00') }); a.recordExit({ id: 'L2', pnl: -4500, at: at('11:30') });
  const b1 = mk(x1).canEnter({ underlying: 'TCS' });                               // new instance = restart
  ok(!b1.allow && b1.reasons.some((r) => /daily loss ₹-10000 ≤ −₹10000/.test(r)), 'realised exactly −10,000 → DAILY LOSS STOP (≤ limit), after a restart');
  ok(!mk(x1).canEnter({ underlying: 'HDFCBANK' }, { record: false }).allow, 'still stopped on a second restart (state is on disk, not in memory)');
  const n1 = mk(x1, at2('09:20')).canEnter({ underlying: 'TCS' }, { record: false });
  ok(n1.allow, 'day roll-over: the next IST day the loss stop is lifted');
  eq(mk(x1, at2('09:20')).status({ scope: 'own' }).checksToday.total, 0, 'day roll-over: decision counts start from 0');
  eq(mk(x1).status({ scope: 'own' }).checksToday.denied, 1, 'the stop day keeps its recorded denial');

  // 2-consecutive-loss stop
  const x2 = fresh('q2');
  const c = mk(x2);
  c.recordEntry({ id: 'A', underlying: 'SBIN', at: at('09:30') }); c.recordExit({ id: 'A', pnl: -100, at: at('09:40') });
  ok(mk(x2).canEnter({ underlying: 'TCS' }, { record: false }).allow, '1 loss → allowed');
  c.recordEntry({ id: 'B', underlying: 'INFY', at: at('09:50') }); c.recordExit({ id: 'B', pnl: -50, at: at('10:00') });
  const s2 = mk(x2).canEnter({ underlying: 'TCS' }, { record: false });
  ok(!s2.allow && s2.reasons.some((r) => /2 losses in a row ≥ 2/.test(r)), '2 losses in a row → STOP, after a restart');
  eq(s2.reasons.length, 1, 'only the streak reason (loss −150, 0 open, 2 trades)');
  ok(mk(x2, at2('09:20')).canEnter({ underlying: 'TCS' }, { record: false }).allow, 'day roll-over: the streak restarts at 0 next IST day');
  const x3 = fresh('q3');
  const e3 = mk(x3);
  e3.recordEntry({ id: 'A', underlying: 'SBIN', at: at('09:30') }); e3.recordExit({ id: 'A', pnl: -100, at: at('09:40') });
  e3.recordEntry({ id: 'B', underlying: 'INFY', at: at('09:50') }); e3.recordExit({ id: 'B', pnl: 10, at: at('10:00') });
  e3.recordEntry({ id: 'C', underlying: 'ITC', at: at('10:10') }); e3.recordExit({ id: 'C', pnl: -100, at: at('10:20') });
  eq(mk(x3).status({ scope: 'own' }).rules.stop_after_consecutive_losses.current, 1, 'loss, win, loss → streak 1 (a win resets it)');
  ok(mk(x3).canEnter({ underlying: 'TCS' }, { record: false }).allow, 'loss, win, loss → allowed');

  // open / one-per-underlying / max trades across a restart and a day roll-over
  const x4 = fresh('q4');
  const f = mk(x4);
  f.recordEntry({ id: 'O1', underlying: 'SBIN', at: at('15:00') });
  const g = mk(x4, at2('09:20'));
  const g1 = g.canEnter({ underlying: 'sbin' }, { record: false });
  ok(!g1.allow && /SBIN already has 1 open/.test(g1.reasons.join()), 'day roll-over + restart: yesterday\'s still-open SBIN blocks a second SBIN today');
  eq(g.recordEntry({ id: 'O1', underlying: 'SBIN', at: at2('09:21') }), { duplicate: true }, 'the same id on the next day is a duplicate, not a second entry');
  g.recordExit({ id: 'O1', pnl: -300, at: at2('09:30') });
  const g2 = mk(x4, at2('09:31')).status({ scope: 'own' });
  eq([g2.rules.max_open_trades.current, g2.rules.max_daily_loss_rs.current], [0, -300], 'overnight exit: closed, P&L booked on the exit day');
  eq(JSON.parse(fs.readFileSync(path.join(x4.own, `${D2}.json`), 'utf8')).exits[0].underlying, 'SBIN', 'the exit finds the entry\'s underlying on the earlier day');
  eq(mk(x4, at2('09:31')).recordExit({ id: 'O1', pnl: -300, at: at2('09:40') }), { duplicate: true }, 'a second exit of the same id is refused');
  eq(mk(x4).status({ scope: 'own' }).rules.max_daily_loss_rs.current, 0, 'the entry day shows no realised loss (exit belongs to the next day)');

  // corrupt own file: no .bak → fail-closed; with .bak → recovered
  const x5 = fresh('q5');
  mk(x5).recordEntry({ id: 'Z', underlying: 'SBIN', at: at('09:30') });
  mk(x5).recordEntry({ id: 'Z2', underlying: 'INFY', at: at('09:35') });          // second write → .bak holds the Z-only state
  ok(fs.existsSync(path.join(x5.own, `${DAY}.json.bak`)), 'safe-write kept a .bak of the previous state');
  fs.writeFileSync(path.join(x5.own, `${DAY}.json`), '{"day": torn');
  const hs = RM.create({ dataDir: x5.d, ownDir: x5.own, config: CFG, now: () => AT });
  const hst = hs.status({ scope: 'own' });
  eq(hst.rules.max_open_trades.current, 1, 'a torn own file with a .bak is recovered from the .bak (one write behind: Z open, Z2 lost — stated limit)');
  fs.rmSync(path.join(x5.own, `${DAY}.json.bak`), { force: true });
  const h2 = mk(x5).canEnter({ underlying: 'TCS' }, { record: false });
  ok(!h2.allow && /risk config\/ledgers unreadable/.test(h2.reasons.join()), 'a torn own file with no .bak → DENY (fail-closed), never a silent reset to 0');
  const x6 = fresh('q6');
  mk(x6).recordEntry({ id: 'Y', underlying: 'SBIN', at: at('09:30') });
  fs.writeFileSync(path.join(x6.own, `${DAY}.json`), '{"day": torn');
  fs.rmSync(path.join(x6.own, `${DAY}.json.bak`), { force: true });
  ok(!mk(x6, at2('09:20')).canEnter({ underlying: 'TCS' }, { record: false }).allow, 'a torn PREVIOUS-day own file → deny next day too (an open position may hide in it)');
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
console.log(`\n${n} assertions passed`);
