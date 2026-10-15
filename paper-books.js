'use strict';
/**
 * paper-books — ONE read-only view of every PAPER book the bot keeps on disk (T44; docs/242-PAPER-BOOKS.md).
 * Answers GET /api/paper/books (paper-books.mount.js). It reads the ledger files the engines already persist; it
 * never requires an engine, never writes, never places or changes anything. 0 broker calls.
 *
 * PER BOOK: name, mode (paper), open positions, today realized ₹ / unrealized ₹, week realized ₹, total realized ₹,
 * trades n, lastUpdated (file mtime), source files.
 *
 * HONESTY (the rules S2's Home card relies on):
 *   - A ledger that exists but cannot be parsed (or has the wrong shape, or was recovered from its .bak) →
 *     that book's numbers are null + reason, and totals.status = 'PARTIAL'. Never 0 for unknown.
 *   - A trade whose ₹ P&L is not a number is counted (pnlMissingN) and makes the realized totals PARTIAL.
 *   - Engines that keep open positions in memory only (strangle, trend-ride) → open = null ("not persisted"), and
 *     the open / unrealized totals say PARTIAL with the book named. Realized totals are not affected.
 *   - Unrealized ₹ = gross mark-to-market from the LAST mark the engine saved (entry vs last / mark × qty × lot, no
 *     exit charges). A book with open positions but no saved mark → null. 0 open → 0 (known).
 *   - A ledger file that does not exist → status ABSENT, numbers null (the engine has written nothing), listed in
 *     totals.absent; it is not a read failure.
 *   - Books that are not ₹ P&L by design are listed but kept OUT of the ₹ totals (inTotal false + reason): the
 *     low-signal book (index %), the execution / afternoon engines (capital + brake state only, no trade list) and the
 *     gamma-blast-v2 random-entry CONTROL twin (a benchmark, not a strategy).
 *   - Files keep a bounded history (strangle / trend-ride / gamma-blast 5,000 trades, pop-seller 2,000 closed, the
 *     bounce and low-signal books ONE day): total = what the file holds, with its from..to.
 *
 * Field knowledge per ledger is the same as risk-module.js SOURCES (Phase 6), extended to all-time totals.
 */
const fs = require('fs');
const path = require('path');
const sw = require('./safe-write.js');
const { DATA_DIR } = require('./data-paths.js');

const IST = 330 * 60000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const istDay = (ms) => (isNum(ms) ? new Date(ms + IST).toISOString().slice(0, 10) : null);
const isoMs = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const weekStart = (day) => plusDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
const arr = (v) => (Array.isArray(v) ? v : null);
const NOT_PERSISTED = 'the engine keeps open positions in memory only — not on disk';

/** buy-side mark: (mark − entry) × units; null when a field is missing */
const mtm = (mark, entry, units) => (isNum(num(mark)) && isNum(num(entry)) && isNum(units) ? (num(mark) - num(entry)) * units : null);

/* ── the books. get(read) → { closed: [{pnl, day}], open: [..] | null, openNote?, unrealized(p) → ₹ | null, extra? }
   read(file) → parsed JSON | undefined (absent); throws BadShape for the wrong shape. ── */
class BadShape extends Error {}
const need = (v, what) => { if (!v) throw new BadShape(`unexpected shape: ${what}`); return v; };
const BOOKS = [
  { id: 'stock-paper', name: 'Stock Paper (manual stock CALL/PUT)', engine: 'stock-paper-engine.js', files: ['stock-paper/state.json'],
    get: (read) => { const j = read('stock-paper/state.json') ?? { positions: [], closed: [] }; need(j && typeof j === 'object', 'stock-paper/state.json is not an object');
      return { closed: need(arr(j.closed), 'stock-paper closed is not an array').map(t => ({ pnl: num(t && t.pnl), day: istDay(num(t && t.closedAt)) || istDay(isoMs(t && t.closedAt)) })),
        open: need(arr(j.positions), 'stock-paper positions is not an array'), unrealized: p => p.status === 'UNRESOLVED' ? null : num(p.unrealized) }; } },
  { id: 'strangle-engine', name: 'Short strangle / condor (index selling)', engine: 'strangle-engine.js', files: ['strangle-trades.json'],
    get: (read) => ({ closed: need(arr(read('strangle-trades.json') ?? []), 'strangle-trades.json is not an array').map((t) => ({ pnl: num(t && t.pnlAbs), day: t && t.date })), open: null, openNote: NOT_PERSISTED }) },
  { id: 'gamma-blast', name: 'Gamma blast (expiry-day buying)', engine: 'gamma-blast-engine.js', files: ['gamma-blast-trades.json', 'gamma-blast-open.json'],
    get: (read) => ({ closed: need(arr(read('gamma-blast-trades.json') ?? []), 'gamma-blast-trades.json is not an array').map((t) => ({ pnl: num(t && t.pnl), day: t && t.date })),
      open: need(arr(read('gamma-blast-open.json') ?? []), 'gamma-blast-open.json is not an array'),
      unrealized: (p) => mtm(p.last, p.entry, num(p.qty) * num(p.lot)) }) },
  { id: 'gamma-blast-v2', name: 'Gamma blast v2 (scored expiry buying)', engine: 'gamma-blast-v2.js', files: ['gamma-blast-v2-trades.json', 'gamma-blast-v2-open.json'],
    get: (read) => ({ closed: need(arr(read('gamma-blast-v2-trades.json') ?? []), 'gamma-blast-v2-trades.json is not an array').filter((t) => !(t && t.control)).map((t) => ({ pnl: num(t && t.pnl), day: t && t.date })),
      open: need(arr(read('gamma-blast-v2-open.json') ?? []), 'gamma-blast-v2-open.json is not an array').filter((p) => !(p && p.control)),
      unrealized: (p) => { const m = mtm(p.mark, p.entry, num(p.lotsOpen) * num(p.lot)); const parts = Array.isArray(p.parts) ? p.parts.map((x) => num(x && x.pnl)) : []; return m === null || parts.some((x) => x === null) ? null : m + parts.reduce((a, b) => a + b, 0); } }) },
  { id: 'gamma-blast-v2-control', name: 'Gamma blast v2 — random-entry CONTROL twin', engine: 'gamma-blast-v2.js', files: ['gamma-blast-v2-control.json', 'gamma-blast-v2-open.json'], inTotal: false,
    notInTotal: 'random-entry control twin: a benchmark for gamma-blast-v2, not a strategy',
    get: (read) => ({ closed: need(arr(read('gamma-blast-v2-control.json') ?? []), 'gamma-blast-v2-control.json is not an array').map((t) => ({ pnl: num(t && t.pnl), day: t && t.date })),
      open: need(arr(read('gamma-blast-v2-open.json') ?? []), 'gamma-blast-v2-open.json is not an array').filter((p) => p && p.control),
      unrealized: (p) => { const m = mtm(p.mark, p.entry, num(p.lotsOpen) * num(p.lot)); const parts = Array.isArray(p.parts) ? p.parts.map((x) => num(x && x.pnl)) : []; return m === null || parts.some((x) => x === null) ? null : m + parts.reduce((a, b) => a + b, 0); } }) },
  { id: 'gb2-stocks', name: 'Gamma blast v2 — stocks', engine: 'gamma-blast-v2.js', files: ['gb2-stocks-trades.json', 'gb2-stocks-open.json'],
    get: (read) => ({ closed: need(arr(read('gb2-stocks-trades.json') ?? []), 'gb2-stocks-trades.json is not an array').filter((t) => !(t && t.control)).map((t) => ({ pnl: num(t && t.pnl), day: t && t.date })),
      open: need(arr(read('gb2-stocks-open.json') ?? []), 'gb2-stocks-open.json is not an array').filter((p) => !(p && p.control)),
      unrealized: (p) => mtm(p.mark, p.entry, num(p.lotsOpen) * num(p.lot)) }) },
  { id: 'buylow', name: 'Buy-low (old low + confirm)', engine: 'buylow-engine.js', files: ['buylow-trades.json', 'buylow-open.json'],
    get: (read) => ({ closed: need(arr(read('buylow-trades.json') ?? []), 'buylow-trades.json is not an array').map((t) => ({ pnl: num(t && t.pnl), day: (t && t.closeDate) || istDay(isoMs(t && t.exitAt)) })),
      open: need(arr((read('buylow-open.json') ?? { open: [] }).open), 'buylow-open.json has no open[]'),
      unrealized: (p) => mtm(p.last, p.entry, num(p.qty) * num(p.lot)) }) },
  { id: 'trend-ride', name: 'Trend ride', engine: 'trend-ride-engine.js', files: ['trend-ride-trades.json'],
    get: (read) => ({ closed: need(arr(read('trend-ride-trades.json') ?? []), 'trend-ride-trades.json is not an array').map((t) => ({ pnl: num(t && t.pnl), day: t && t.date })), open: null, openNote: NOT_PERSISTED }) },
  { id: 'ai-agents', name: 'AI agents (directional + condor)', engine: 'agents-engine.js', files: ['ai-agents-trades.json', 'ai-agents-open.json'],
    get: (read) => { const o = read('ai-agents-open.json') ?? { condors: [], directional: [] }; need(o && typeof o === 'object', 'ai-agents-open.json is not an object');
      return { closed: need(arr(read('ai-agents-trades.json') ?? []), 'ai-agents-trades.json is not an array').map((t) => ({ pnl: num(t && t.pnl), day: istDay(isoMs(t && t.exitAt)) })),
        open: [...(arr(o.condors) || []).map((p) => ({ ...p, _kind: 'condor' })), ...(arr(o.directional) || []).map((p) => ({ ...p, _kind: 'dir' }))],
        unrealized: (p) => (p._kind === 'dir' ? mtm(p.last, p.entry, num(p.qty) * num(p.lot)) : null) }; } },
  { id: 'signal-paper', name: 'Signal paper (probability structures)', engine: 'server.js (signal-paper)', files: ['signal-paper-positions.json'],
    get: (read) => { const j = read('signal-paper-positions.json') ?? { positions: [], closed: [] }; need(j && typeof j === 'object', 'signal-paper-positions.json is not an object');
      return { closed: need(arr(j.closed ?? []), 'signal-paper-positions.json closed is not an array').map((t) => ({ pnl: num(t && t.pnl), day: istDay(num(t && t.closedAt)) })),
        open: need(arr(j.positions ?? []), 'signal-paper-positions.json positions is not an array'), unrealized: () => null }; } },
  { id: 'pop-seller', name: 'PoP seller (option selling book)', engine: 'pop-seller.js', files: ['pop-book.json'],
    get: (read) => { const b = need(arr((read('pop-book.json') ?? { book: [] }).book), 'pop-book.json has no book[]');
      return { closed: b.filter((t) => t && t.status === 'CLOSED').map((t) => ({ pnl: num(t.pnl), day: istDay(isoMs(t.exitAt)) })),
        open: b.filter((t) => t && t.status === 'OPEN'), unrealized: () => null }; } },
  { id: 'bounce-book', name: 'Bounce book (one day per file)', engine: 'bounce-engine.js', files: ['bounce-book.json'],
    get: (read) => { const j = read('bounce-book.json') ?? { open: [], closed: [] }; need(j && typeof j === 'object', 'bounce-book.json is not an object');
      return { closed: need(arr(j.closed ?? []), 'bounce-book.json closed is not an array').map((t) => ({ pnl: num(t && (t.pnlAbs ?? t.pnl)), day: j.date || null })),
        open: need(arr(j.open ?? []), 'bounce-book.json open is not an array'), unrealized: () => null, bookDay: j.date || null }; } },
  { id: 'low-signal-book', name: 'Low-signal book (index %, not ₹)', engine: 'low-signal.js', files: ['low-signal-book.json'], inTotal: false, kind: 'points',
    notInTotal: 'P&L is index % (pnlPctGross), not ₹ — cannot be added to ₹ books',
    get: (read) => { const j = read('low-signal-book.json') ?? { open: [], closed: [] }; need(j && typeof j === 'object', 'low-signal-book.json is not an object');
      return { closed: need(arr(j.closed ?? []), 'low-signal-book.json closed is not an array').map(() => ({ pnl: null, day: j.day || null })), open: need(arr(j.open ?? []), 'low-signal-book.json open is not an array'), unrealized: () => null, bookDay: j.day || null }; } },
  { id: 'ema-scanner-paper', name: 'EMA scanner paper book', engine: 'scanner paper-book.js', files: ['ema-scanner/paper-book.json'], get: (read) => { const j = read('ema-scanner/paper-book.json') ?? { days: {} }; const D = need(j && j.days && typeof j.days === 'object' ? j.days : null, 'paper-book.json has no days{}'); const closed = [], open = []; for (const [d, b] of Object.entries(D)) { for (const t of arr(b && b.closed) || []) closed.push({ pnl: num(t && t.net), day: d }); for (const p of arr(b && b.open) || []) open.push(p); } return { closed, open, unrealized: (p) => mtm(p.lastLtp, p.entry, num(p.lots) * num(p.lot)) }; } },
];
/* engines that persist only capital + brake state (no trade list): listed, never summed */
const STATE_BOOKS = [
  { id: 'execution-engine NIFTY', engine: 'execution-engine', file: 'equity-nifty.json' },
  { id: 'afternoon-engine NIFTY', engine: 'afternoon-engine', file: 'equity-nifty-afternoon.json' },
  { id: 'execution-engine SENSEX', engine: 'execution-engine', file: 'equity-sensex.json' },
];

/* T130 (owner A17, 2026-10-13; docs/244): the paper results are split in two.
   preLimits  — the FROZEN snapshot of every book taken before the shared risk limits started
                (data/paper-archive/2026-10-13-pre-A17/, written once by tools/paper-archive-pre-a17.js; read-only here).
   postLimits — recomputed from the paper gate's own ledger (data/paper-gate/ledger/): only entries that passed the
                limits, from the first gated entry on. Refusals per engine come from the gate.
   `books` / `totals` stay what they were (the ledger files as they now hold: pre-limits history + any new trades). */
const PRE_A17 = 'paper-archive/2026-10-13-pre-A17';

function create(opts = {}) {
  const dataDir = opts.dataDir || process.env.PAPER_BOOKS_DATA_DIR || DATA_DIR;
  const now = opts.now || Date.now;
  const archiveDir = opts.archiveDir || path.join(dataDir, PRE_A17);
  const gate = opts.gate || null;
  let preCache = null;
  const relOf = (f) => `data/${f}`;

  function readBook(def, day) {
    const files = [], problems = [];
    let recovered = null;
    const read = (f) => {
      const full = path.join(dataDir, f);
      let st = null; try { st = fs.statSync(full); } catch (e) { if (e.code !== 'ENOENT') problems.push(`${relOf(f)}: ${e.message}`); }
      if (!files.some((x) => x.file === relOf(f))) files.push({ file: relOf(f), present: !!st, mtime: st ? st.mtimeMs : null, size: st ? st.size : null });
      if (!st) return undefined;
      return sw.readJsonSync(full, { onRecover: (why, bak) => { recovered = `${relOf(f)} was corrupt (${why}); figures would come from ${path.basename(bak)} — possibly stale`; } });
    };
    const base = { id: def.id, name: def.name, engine: def.engine, mode: 'paper', kind: def.kind || 'rs', inTotal: def.inTotal !== false, notInTotal: def.notInTotal || null };
    let v;
    try { v = def.get(read); }
    catch (e) {
      return { ...base, status: e instanceof BadShape ? 'BAD_SHAPE' : 'UNREADABLE', reason: e.message, open: null, today: null, week: null, total: null, lastUpdated: lastOf(files), sources: files };
    }
    if (problems.length) return { ...base, status: 'UNREADABLE', reason: problems.join('; '), open: null, today: null, week: null, total: null, lastUpdated: lastOf(files), sources: files };
    if (recovered) return { ...base, status: 'RECOVERED_FROM_BAK', reason: recovered, open: null, today: null, week: null, total: null, lastUpdated: lastOf(files), sources: files };
    if (!files.some((f) => f.present)) return { ...base, status: 'ABSENT', reason: 'no ledger file — the engine has written nothing yet', open: null, today: null, week: null, total: null, lastUpdated: null, sources: files };

    const ws = weekStart(day);
    const sum = (rows) => { let s = 0, miss = 0; for (const r of rows) { if (isNum(r.pnl)) s += r.pnl; else miss++; } return { rs: base.kind === 'rs' ? r2(s) : null, n: rows.length, pnlMissingN: base.kind === 'rs' ? miss : null }; };
    const closed = v.closed;
    const tToday = sum(closed.filter((c) => c.day === day));
    const tWeek = sum(closed.filter((c) => c.day && c.day >= ws && c.day <= day));
    const tAll = sum(closed);
    const days = closed.map((c) => c.day).filter(Boolean).sort();
    let openN = null, unreal = null, unrealNote = null;
    if (v.open) {
      openN = v.open.length;
      if (!openN) unreal = 0;
      else if (base.kind !== 'rs') { unreal = null; unrealNote = 'not ₹'; }
      else { const u = v.open.map((p) => (v.unrealized ? v.unrealized(p) : null)); unreal = u.some((x) => x === null) ? null : r2(u.reduce((a, b) => a + b, 0)); if (unreal === null) unrealNote = 'open positions carry no saved mark (last price) on disk'; }
    } else unrealNote = v.openNote || NOT_PERSISTED;
    const notes = [];
    if (v.bookDay && v.bookDay !== day && openN) notes.push(`${openN} open position(s) dated ${v.bookDay} — the book has not rolled to ${day} (engine idle?)`);
    return { ...base, status: 'OK', reason: null,
      open: openN, openNote: v.open ? null : (v.openNote || NOT_PERSISTED),
      today: { day, realizedRs: tToday.rs, closedN: tToday.n, pnlMissingN: tToday.pnlMissingN, unrealizedRs: unreal, unrealizedNote: unrealNote },
      week: { from: ws, to: day, realizedRs: tWeek.rs, closedN: tWeek.n, pnlMissingN: tWeek.pnlMissingN },
      total: { realizedRs: tAll.rs, tradesN: tAll.n, pnlMissingN: tAll.pnlMissingN, from: days[0] || null, to: days[days.length - 1] || null, scope: 'what the ledger file holds (bounded history)' },
      notes, lastUpdated: lastOf(files), sources: files };
  }

  function readState(def) {
    const full = path.join(dataDir, def.file);
    let st = null; try { st = fs.statSync(full); } catch (e) { if (e.code !== 'ENOENT') return { id: def.id, engine: def.engine, mode: 'paper', kind: 'state', inTotal: false, status: 'UNREADABLE', reason: e.message, source: relOf(def.file) }; }
    const base = { id: def.id, engine: def.engine, mode: 'paper', kind: 'state', inTotal: false, notInTotal: 'persists capital + brake state only (no trade list) — ₹ P&L cannot be summed', source: relOf(def.file) };
    if (!st) return { ...base, status: 'ABSENT', reason: 'no state file', lastUpdated: null };
    try {
      let recovered = null;
      const j = sw.readJsonSync(full, { onRecover: (why) => { recovered = why; } });
      if (recovered) return { ...base, status: 'RECOVERED_FROM_BAK', reason: `${relOf(def.file)} was corrupt (${recovered})`, lastUpdated: { ms: st.mtimeMs, iso: new Date(st.mtimeMs).toISOString() } };
      return { ...base, status: 'OK', reason: null, capitalRs: num(j && j.capital), consecLosses: num(j && j.consecLosses), engineUpdatedAt: (j && j.updatedAt) || null, lastUpdated: { ms: st.mtimeMs, iso: new Date(st.mtimeMs).toISOString() } };
    } catch (e) { return { ...base, status: 'UNREADABLE', reason: e.message, lastUpdated: { ms: st.mtimeMs, iso: new Date(st.mtimeMs).toISOString() } }; }
  }

  /** → { day, books[], stateBooks[], totals } — read only */
  function books({ day = istDay(now()) } = {}) {
    const B = BOOKS.map((d) => readBook(d, day));
    const S = STATE_BOOKS.map(readState);
    const inT = B.filter((b) => b.inTotal);
    const failed = inT.filter((b) => b.status !== 'OK' && b.status !== 'ABSENT');
    /* value = the sum of the books whose figure is KNOWN; null when none is (never 0 for unknown); PARTIAL names every
       book left out or only partly counted */
    const measure = (pick, extraMissing = () => null) => {
      let value = 0, known = 0; const missing = [];
      for (const b of inT) {
        if (b.status === 'ABSENT') continue;
        if (b.status !== 'OK') { missing.push({ id: b.id, reason: `${b.status}: ${b.reason}` }); continue; }
        const x = pick(b); const why = extraMissing(b);
        if (isNum(x)) { value += x; known++; }
        if (why) missing.push({ id: b.id, reason: why });
        else if (!isNum(x)) missing.push({ id: b.id, reason: 'not known' });
      }
      return { value: known ? r2(value) : null, status: missing.length ? 'PARTIAL' : 'COMPLETE', booksCounted: known, missing };
    };
    const pnlMiss = (sel) => (b) => (b[sel] && b[sel].pnlMissingN ? `${b[sel].pnlMissingN} trade(s) without a ₹ P&L` : null);
    const totals = {
      todayRealizedRs: measure((b) => b.today.realizedRs, pnlMiss('today')),
      weekRealizedRs: measure((b) => b.week.realizedRs, pnlMiss('week')),
      totalRealizedRs: measure((b) => b.total.realizedRs, pnlMiss('total')),
      todayUnrealizedRs: measure((b) => b.today.unrealizedRs, (b) => (b.today.unrealizedRs === null ? b.today.unrealizedNote : null)),
      openPositions: measure((b) => b.open, (b) => (b.open === null ? b.openNote : null)),
      tradesN: measure((b) => b.total.tradesN),
    };
    const realizedPartial = ['todayRealizedRs', 'weekRealizedRs', 'totalRealizedRs'].some((k) => totals[k].status === 'PARTIAL');
    return {
      ok: true, day, mode: 'paper', readOnly: true, brokerCalls: 0, generatedAt: now(),
      booksScope: 'the ledger files as they now hold — pre-limits history plus any trade after the limits started; see preLimits / postLimits (A17)',
      preLimits: preLimits(), postLimits: postLimits(),
      totals: { status: failed.length || realizedPartial ? 'PARTIAL' : 'COMPLETE',
        statusRule: 'PARTIAL when a ₹ book cannot be read (null + reason) or a trade has no ₹ P&L; open / unrealized carry their own status',
        unreadable: failed.map((b) => ({ id: b.id, status: b.status, reason: b.reason })),
        absent: inT.filter((b) => b.status === 'ABSENT').map((b) => b.id),
        notInTotal: [...B.filter((b) => !b.inTotal).map((b) => ({ id: b.id, reason: b.notInTotal })), ...S.map((s) => ({ id: s.id, reason: s.notInTotal || s.reason }))],
        booksInTotal: inT.length, ...totals },
      books: B, stateBooks: S,
    };
  }
  /** frozen pre-limits snapshot (manifest written once by the archive tool) — never recomputed from live files */
  function preLimits() {
    if (preCache) return preCache;
    const mf = path.join(archiveDir, 'manifest.json');
    let m;
    try { m = sw.readJsonSync(mf, { fallback: null }); }
    catch (e) { return { label: 'pre-limits', status: 'UNREADABLE', reason: `${relOf(path.join(PRE_A17, 'manifest.json'))}: ${e.message}` }; }
    if (!m) return { label: 'pre-limits', status: 'ABSENT', reason: 'no archive yet — run tools/paper-archive-pre-a17.js' };
    let cf = null;
    try { cf = sw.readJsonSync(path.join(archiveDir, 'counterfactual.json'), { fallback: null }); }
    catch (e) { cf = { error: e.message }; }
    preCache = { label: 'pre-limits', status: 'FROZEN', archivedAt: m.archivedAt, lastDay: m.lastDay, dir: relOf(PRE_A17), rule: m.rule,
      totals: { realizedRs: m.totals.totalRealizedRs, tradesN: m.totals.tradesN, status: m.totals.status },
      books: m.books, counterfactual: cf && cf.days ? cf.days.map((d) => ({ day: d.day, actualN: d.actual.n, actualRealizedRs: d.actual.realizedRs, wouldTakeN: d.wouldTake.n, wouldTakeRealizedRs: d.wouldTake.realizedRs, refusedN: d.refusedN })) : null };
    return preCache;
  }
  /** post-limits stats from the gate ledger; refusals per engine from the gate's day record */
  function postLimits() {
    if (!gate) return { label: 'post-limits', status: 'NO_GATE', reason: 'the paper gate is not wired in this process' };
    try {
      const p = gate.postLimits();
      const st = gate.status();
      return { label: 'post-limits', status: p.since ? 'COUNTING' : 'NO_ENTRY_YET', enforced: st.enforced, since: p.since, ...p,
        today: { day: st.day, byEngine: st.byEngine, refusals: st.refusals.slice(0, 20), released: st.released.slice(0, 20), preLimitsExits: st.preLimitsExits },
        limits: st.rules ? Object.fromEntries(Object.entries(st.rules).map(([k, v]) => [k, { limit: v.limit, current: v.current, wouldBlock: v.wouldBlock }])) : null };
    } catch (e) { return { label: 'post-limits', status: 'UNREADABLE', reason: e.message }; }
  }
  return { books, preLimits, postLimits, dataDir };
}
function lastOf(files) { const m = files.map((f) => f.mtime).filter(isNum); if (!m.length) return null; const x = Math.max(...m); return { ms: x, iso: new Date(x).toISOString() }; }

module.exports = { create, BOOKS, STATE_BOOKS };
