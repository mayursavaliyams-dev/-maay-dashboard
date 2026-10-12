#!/usr/bin/env node
'use strict';
/**
 * T130 counterfactual (REPORT ONLY — changes nothing): replay the paper entries of 2026-10-09 and 2026-10-12, in
 * time order, through the NEW shared paper gate (paper-gate.js, the real config risk.* limits) and compare what would
 * have been taken with what actually happened. docs/244-PAPER-RISK-LIMITS.md §6.
 *
 *   node tools/paper-gate-counterfactual.js [--archive <dir>] [--days 2026-10-09,2026-10-12] [--json]
 *
 * Reads the FROZEN pre-limits archive (data/paper-archive/2026-10-13-pre-A17/), never the live ledgers. The gate
 * runs in a temp directory. Writes counterfactual.json next to the archive manifest only with --write.
 *
 * LIMITS OF THE REPLAY (stated in the output):
 *   - an engine refused at time t would, live, have looked for ANOTHER entry later (bounce resets its low, strangle
 *     retries each tick); the replay cannot invent those, so it only drops the refused trades;
 *   - a position with no recorded exit (bounce rows still open when the engine stopped) holds its slot to the end of
 *     the day and has no realised P&L (its last mark is reported separately);
 *   - the low-signal book (index %) and the gamma-blast-v2 control twin are exempt, as in production.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DATA_DIR } = require('../data-paths.js');
const PG = require('../paper-gate.js');

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const ARCH = path.resolve(arg('--archive', path.join(DATA_DIR, 'paper-archive', '2026-10-13-pre-A17')));
const DAYS = String(arg('--days', '2026-10-09,2026-10-12')).split(',');
const IST = 330 * 60000;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const dayStart = (d) => Date.parse(`${d}T00:00:00Z`) - IST;
const hms = (d, s) => { const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(s || '')); return m ? dayStart(d) + ((+m[1] * 60 + +m[2]) * 60 + (+m[3] || 0)) * 1000 : null; };
const mins = (d, m) => (Number.isFinite(Number(m)) ? dayStart(d) + Number(m) * 60000 : null);
const iso = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const r2 = (v) => Math.round(v * 100) / 100;
const read = (f) => { try { return JSON.parse(fs.readFileSync(path.join(ARCH, f), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return undefined; throw new Error(`${f}: ${e.message}`); } };

/** every entry of `day`: { engine, symbol, key, at, exitAt|null, pnl|null, mark|null } */
function entriesOf(day) {
  const out = [];
  const add = (engine, symbol, key, at, exitAt, pnl, mark = null) => { if (at != null) out.push({ engine, symbol: String(symbol || '').toUpperCase(), key, at, exitAt, pnl: num(pnl), mark: num(mark) }); };
  for (const t of read('strangle-trades.json') || []) if (t.date === day) add('strangle-engine', t.inst, `${t.inst}|${t.expiry}`, hms(day, t.entryAt), num(t.closedAt) ?? hms(day, t.exitAt), t.pnlAbs);
  for (const t of read('gamma-blast-trades.json') || []) if (t.date === day) add('gamma-blast', t.inst, `${t.inst}|${t.side}|${t.strike}`, mins(day, t.openMins), mins(day, t.closeMins), t.pnl);
  for (const t of read('gamma-blast-v2-trades.json') || []) if (t.date === day && !t.control) add('gamma-blast-v2', t.inst, `${t.inst}|${t.strike}${t.side}`, mins(day, t.openMins), mins(day, t.closeMins), t.pnl);
  for (const t of read('buylow-trades.json') || []) if ((t.openDate || istDay(iso(t.openedAt))) === day) add('buylow', t.inst, `${t.inst}|${t.strike}|${t.type}`, iso(t.openedAt), iso(t.exitAt), t.pnl);
  for (const t of read('trend-ride-trades.json') || []) if (t.date === day) add('trend-ride', t.inst, `${t.inst}|${t.side}|${t.strike}`, mins(day, t.openMins), mins(day, t.closeMins), t.pnl);
  for (const t of read('ai-agents-trades.json') || []) if (iso(t.openedAt) != null && istDay(iso(t.openedAt)) === day) add('ai-agents', t.inst, `${t.inst}|${t.kind}`, iso(t.openedAt), iso(t.exitAt), t.pnl);
  const sp = read('signal-paper-positions.json') || {};
  for (const t of sp.closed || []) if (num(t.openedAt) && istDay(t.openedAt) === day) add('signal-paper', t.inst, `${t.inst}|${t.structure}`, t.openedAt, t.closedAt, t.pnl);
  for (const t of sp.positions || []) if (num(t.openedAt) && istDay(t.openedAt) === day) add('signal-paper', t.inst, `${t.inst}|${t.structure}`, t.openedAt, null, null, t.mtm);
  const book = (read('pop-book.json') || {}).book || [];
  const groups = new Map();
  for (const t of book) if (iso(t.openAt) != null && istDay(iso(t.openAt)) === day) { const k = t.structureId || `pop#${t.id}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); }
  for (const [k, legs] of groups) {
    const open = legs.some((l) => l.status === 'OPEN');
    const pnl = open ? null : legs.filter((l) => l.status === 'CLOSED').reduce((a, l) => a + (num(l.pnl) || 0), 0);
    add('pop-seller', legs[0].inst, k, Math.min(...legs.map((l) => iso(l.openAt))), open ? null : Math.max(...legs.map((l) => iso(l.exitAt) || 0)), pnl);
  }
  const bb = read('bounce-book.json') || {};
  if (bb.date === day) {
    for (const t of bb.closed || []) add('bounce-book', t.inst, t.key || `${t.inst}_${t.strike}_${t.type}`, hms(day, t.entryAt), hms(day, t.exitAt), t.pnlAbs ?? null);
    for (const t of bb.open || []) add('bounce-book', t.inst, t.key || `${t.inst}_${t.strike}_${t.type}`, hms(day, t.entryAt), null, null, t.pnl);
  }
  return out.sort((a, b) => a.at - b.at);
}

function replay(day, cfg) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `paper-gate-cf-${day}-`));
  const gate = PG.create({ dir, config: cfg, log: () => {}, enforce: true });
  const E = entriesOf(day);
  /* events: exits before entries at the same instant (a slot freed at t is free for an entry at t) */
  const ev = [];
  E.forEach((e, i) => { ev.push({ t: e.at, kind: 1, i }); if (e.exitAt != null) ev.push({ t: e.exitAt, kind: 0, i }); });
  ev.sort((a, b) => a.t - b.t || a.kind - b.kind || a.i - b.i);
  const taken = new Map();
  const refused = [];
  for (const x of ev) {
    const e = E[x.i];
    if (x.kind === 1) {
      const g = gate.tryEnter({ engine: e.engine, symbol: e.symbol, key: e.key, at: e.at });
      if (g.allow) taken.set(x.i, g.id); else refused.push({ ...e, reasons: g.reasons });
    } else if (taken.has(x.i)) gate.exit({ engine: e.engine, id: taken.get(x.i), pnl: e.pnl, at: e.exitAt });
  }
  const sum = (rows) => { const known = rows.filter((r) => r.pnl !== null); return { n: rows.length, realizedRs: r2(known.reduce((a, r) => a + r.pnl, 0)), pnlKnownN: known.length, noExitN: rows.filter((r) => r.exitAt == null).length, noExitLastMarkRs: r2(rows.filter((r) => r.exitAt == null && r.mark !== null).reduce((a, r) => a + r.mark, 0)) }; };
  const takenRows = [...taken.keys()].map((i) => E[i]);
  const byEngine = {};
  for (const e of E) { const b = byEngine[e.engine] = byEngine[e.engine] || { actual: 0, taken: 0, refused: 0 }; b.actual++; }
  for (const e of takenRows) byEngine[e.engine].taken++;
  for (const e of refused) byEngine[e.engine].refused++;
  const reasonCount = {};
  for (const r of refused) for (const why of r.reasons) { const k = why.replace(/[\d.,₹−-]+/g, '#'); reasonCount[k] = (reasonCount[k] || 0) + 1; }
  const st = gate.status({ at: dayStart(day) + 16 * 3600e3 });
  fs.rmSync(dir, { recursive: true, force: true });
  return {
    day, actual: sum(E), wouldTake: sum(takenRows), refusedN: refused.length, byEngine, refusedByReason: reasonCount,
    taken: takenRows.map((e) => ({ engine: e.engine, symbol: e.symbol, at: new Date(e.at + IST).toISOString().slice(11, 19), exit: e.exitAt ? new Date(e.exitAt + IST).toISOString().slice(11, 19) : null, pnl: e.pnl })),
    gateEndOfDay: { open: (st.openGated || []).length, rules: st.rules ? Object.fromEntries(Object.entries(st.rules).map(([k, v]) => [k, { limit: v.limit, current: v.current }])) : null },
  };
}

const cfg = { risk: require('../option-config.js').load().risk };
const res = { generatedAt: new Date().toISOString(), archive: ARCH, limits: cfg.risk, reportOnly: true,
  caveats: ['refused engines would have searched for other entries later — not modelled', 'a position with no recorded exit holds its slot all day and has no realised P&L (last mark shown separately)', 'low-signal book and gb2 control twin exempt (as in production)'],
  days: DAYS.map((d) => replay(d, cfg)) };
if (process.argv.includes('--write')) fs.writeFileSync(path.join(ARCH, 'counterfactual.json'), JSON.stringify(res, null, 2));
if (process.argv.includes('--json')) console.log(JSON.stringify(res, null, 2));
else for (const d of res.days) {
  console.log(`${d.day}: actual ${d.actual.n} entries, realised ₹${d.actual.realizedRs} (${d.actual.pnlKnownN} with P&L, ${d.actual.noExitN} never closed, last mark ₹${d.actual.noExitLastMarkRs})`);
  console.log(`   gate would take ${d.wouldTake.n}, realised ₹${d.wouldTake.realizedRs} (${d.wouldTake.noExitN} never closed, last mark ₹${d.wouldTake.noExitLastMarkRs}); refused ${d.refusedN}`);
  console.log(`   by engine ${JSON.stringify(d.byEngine)}`);
  console.log(`   refusals ${JSON.stringify(d.refusedByReason)}`);
  console.log(`   taken ${JSON.stringify(d.taken)}`);
}
