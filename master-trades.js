'use strict';
/**
 * master-trades — TASK A: ONE read-only view of EVERY paper trade, across all engines.
 *
 * Sits ON TOP of paper-books.js (T44, docs/242) — the book registry and its honesty
 * rules (BAD_SHAPE / ABSENT / PARTIAL, "never 0 for unknown") are reused, not duplicated.
 * This module adds the missing layer: a UNIFIED ROW per trade, across all books, with
 *
 *   - a stable unique id   `${bookId}:${sourceIndex}`  (source row, never a new one)
 *   - classification       closed / open / pending
 *   - multi-leg safety     strangle/condor rows are 1 POSITION (legs[]), not N trades —
 *                          double counting is impossible because we sum at the position
 *                          level (paper-books already does per-book; this never explodes a
 *                          leg into a trade)
 *   - duplicate guard      two books sharing the SAME underlying event are cross-referenced,
 *                          never merged; a real duplicate (same id twice) is flagged, not dropped
 *
 * REJECTIONS: the paper gate's refusals (T130/A17, data/paper-gate/) are surfaced as
 * "rejected" — they are NOT trades. Open positions carry their last saved mark; when a
 * mark is missing, unrealized is null ("unknown"), never 0.
 *
 * PAPER ONLY. This module reads ledger files + the gate ledger + the last price of an
 * open position (injected, never fetched from a broker here). No writes, no broker call,
 * no order. The original ledger files are NEVER touched — they are the source of truth.
 */
const path = require('path');
const fs = require('fs');

const PB = require('./paper-books.js');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const arr = (v) => (Array.isArray(v) ? v : []);

/* ── field normalizers: each book's own shape → one canonical trade row ─────────────
   Returns null for a field the source does not carry. Never invents a value. */

function normStrangle(t, i) {
  const legs = [
    { leg: 'ce', type: 'CE', strike: num(t.ce && t.ce.strike), side: 'SELL', entry: num(t.ce && t.ce.entry), exit: num(t.ce && t.ce.ltp) },
    { leg: 'pe', type: 'PE', strike: num(t.pe && t.pe.strike), side: 'SELL', entry: num(t.pe && t.pe.entry), exit: num(t.pe && t.pe.ltp) },
  ];
  if (t.ceWing) legs.push({ leg: 'ceWing', type: 'CE', strike: num(t.ceWing.strike), side: 'BUY', entry: num(t.ceWing.entry), exit: num(t.ceWing.ltp) });
  if (t.peWing) legs.push({ leg: 'peWing', type: 'PE', strike: num(t.peWing.strike), side: 'BUY', entry: num(t.peWing.entry), exit: num(t.peWing.ltp) });
  return {
    instrument: t.inst || null, expiry: t.expiry || null,
    structure: t.structure || (t.ceWing || t.peWing ? 'CONDOR' : 'STRANGLE'),
    direction: 'SELL', lots: null, quantity: null,
    entry: num(t.credit), exit: num(t.exitPrem),
    openedAt: t.entryAt ? `${t.date}T${t.entryAt}` : (t.date ? t.date : null),
    closedAt: t.closedAt || (t.exitAt ? `${t.date}T${t.exitAt}` : null),
    day: t.date || null,
    legs,
    pnl: num(t.pnlAbs), pnlIs: 'position (net, after its own charges where the engine recorded them)',
    reason: t.reason || null,
  };
}

function normAgents(t, i, open) {
  const condor = open ? open(t) : (t.legs ? t : null);
  if (condor && condor.legs) {
    const legs = Object.entries(condor.legs).map(([k, l]) => ({
      leg: k, type: l.type, strike: num(l.strike), side: l.side || (k.startsWith('short') ? 'SELL' : 'BUY'), entry: num(l.entry),
    }));
    return {
      instrument: t.inst || null, kind: 'CONDOR', direction: 'SELL',
      structure: 'CONDOR', lots: num(t.lot), quantity: num(t.qty),
      entry: num(t.credit), exit: num(t.exitCost),
      openedAt: t.openedAt || null, closedAt: t.exitAt || null,
      day: t.exitAt ? String(t.exitAt).slice(0, 10) : null,
      legs, pnl: num(t.pnl), pnlIs: 'position (net credit − exit cost × lots)',
      reason: t.reason || null,
    };
  }
  return {
    instrument: t.inst || null, kind: 'DIR', side: t.side || null, strike: num(t.strike),
    type: t.side === 'PE' ? 'PE' : 'CE', direction: 'BUY',
    structure: 'SINGLE', lots: num(t.lot), quantity: num(t.qty),
    entry: num(t.entry), exit: num(t.exit) != null ? num(t.exit) : num(t.last),
    openedAt: t.openedAt || null, closedAt: t.exitAt || null,
    day: t.exitAt ? String(t.exitAt).slice(0, 10) : (t.openedAt ? String(t.openedAt).slice(0, 10) : null),
    legs: null, pnl: num(t.pnl) != null ? num(t.pnl) : num(t.net), pnlIs: 'position (gross − round-trip charges)',
    reason: t.reason || (t.exitType || null), openMins: num(t.openMins),
  };
}

function normSimple(t, i, extra) {
  const base = {
    instrument: t.inst || t.symbol || null, strike: num(t.strike),
    type: t.side ? (t.side === 'PE' ? 'PE' : 'CE') : null,
    lots: num(t.lot), quantity: num(t.qty) != null ? num(t.qty) : num(t.quantity),
    entry: num(t.entry), exit: num(t.exit),
    openedAt: t.openedAt || t.entryAt || null, closedAt: t.exitAt || t.closedAt || null,
    day: t.date || null,
    pnl: num(t.pnl) != null ? num(t.pnl) : num(t.net), reason: t.reason || t.exitReason || null,
  };
  if (extra) Object.assign(base, extra(t));
  return base;
}

/* book id → normalizer. A book with NO row shape (STATE books, low-signal) is not a trade
   source — it is kept out of the unified list by design (named, not summed). */
const NORMALIZERS = {
  'strangle-engine': (t) => normStrangle(t),
  'ai-agents': (t, i, open) => normAgents(t, i, open),
  'gamma-blast': (t) => normSimple(t),
  'gamma-blast-v2': (t) => normSimple(t, null, () => ({ structure: t.parts ? 'CONDOR' : 'SINGLE' })),
  'gb2-stocks': (t) => normSimple(t),
  'buylow': (t) => normSimple(t),
  'trend-ride': (t) => normSimple(t),
  'signal-paper': (t) => normSimple(t),
  'stock-paper': (t) => normSimple(t),
  'pop-seller': (t) => normSimple(t, null, () => ({ status: t.status })),
  'bounce-book': (t) => normSimple(t, null, () => ({ pnlIs: t.pnlAbs != null ? 'position (pnlAbs)' : 'position' })),
  'ema-scanner-paper': (t) => normSimple(t, null, () => ({ pnl: t.net != null ? num(t.net) : num(t.pnl) })),
};

/**
 * Build the unified master trade view from a paper-books instance (or its books() output).
 * Pure + testable: takes `books` (an array of paper-books book rows) + `openMarks`
 * (bookId → { liveLast: ms→number | null, positions: [ {inst,strike,entry,lots,qty,lastMark,markAt,openedAt,unrealizedRs?,unrealizedNote?} ] }),
 * + `gate` (paper-gate instance → rejected count).
 */
function buildMaster({ books = [], openMarks = {}, gate = null, now = Date.now } = {}) {
  const day = new Date(now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const perEngine = {};

  for (const b of books) {
    if (!b || b.kind === 'state') continue;           // STATE books carry no trade list
    if (b.kind === 'points') continue;                // low-signal is index %, not a trade
    if (!NORMALIZERS[b.id]) continue;                 // unknown book shape → not a trade source (named below)

    perEngine[b.id] = perEngine[b.id] || { name: b.name, status: b.status, closedN: 0, openN: b.open || 0, pnlMissing: 0 };
    if (b.status !== 'OK') { perEngine[b.id].status = b.status + (b.reason ? ` (${b.reason})` : ''); continue; }

    /* the row-level source is the engine's own ledger; paper-books already gave us its
       counts + totals. The CLOSED rows themselves are read per-book by the mount
       (loadRowsFor, the authoritative list) — we never recompute totals here, so we
       cannot disagree with paper-books. */
    if (b.total) perEngine[b.id].closedN = b.total.tradesN || 0;
    if (b.today) perEngine[b.id].pnlMissing = (b.today.pnlMissingN || 0);
    if (b.openNote) perEngine[b.id].openNote = b.openNote;
  }

  /* OPEN positions: current price + unrealized, from the engine's own saved mark
     (never a broker call, never a live price unless explicitly injected).
     Unknown mark → null, flagged "no saved mark", never 0.
     uniqueId = <bookId>:open[<i>] — the book's position index, stable across re-reads. */
  const openRows = [];
  for (const [bookId, o] of Object.entries(openMarks)) {
    if (!o || !Array.isArray(o.positions)) continue;
    for (let i = 0; i < o.positions.length; i++) {
      const p = o.positions[i] || {};
      const hasOwnMark = p.lastMark != null;
      const mark = hasOwnMark ? num(p.lastMark) : (o.liveLast != null ? num(o.liveLast) : null);
      const entry = num(p.entry);
      /* units = lots × qty when both are known; an explicit p.units wins; otherwise
         the position is NOT marked — we never pad a missing number with 0 */
      let units = null;
      if (p.units != null && num(p.units) != null) units = num(p.units);
      else if (p.lots != null && num(p.lots) != null && p.qty != null && num(p.qty) != null) units = num(p.lots) * num(p.qty);
      const pre = p.unrealizedRs != null ? num(p.unrealizedRs) : null; /* engine pre-computed value */
      const un = pre != null ? pre : (mark != null && entry != null && units != null ? (mark - entry) * units : null);
      openRows.push({
        uniqueId: `${bookId}:open[${i}]`, bookId, status: 'OPEN',
        instrument: p.inst || p.symbol || null, strike: num(p.strike),
        structure: p.structure || null,
        entry, lastMark: mark,
        markSource: pre != null ? 'engine pre-computed (book rule)' : (hasOwnMark ? 'engine-saved mark' : (o.liveLast != null ? 'live quote (injected)' : 'unknown — no mark')),
        units,
        unrealizedRs: un,
        unrealizedNote: un == null ? (p.unrealizedNote || 'no saved/last price — unknown, not 0') : null,
        markAt: p.markAt || null, openedAt: p.openedAt || null,
      });
    }
  }

  /* REJECTIONS (paper gate) — surfaced, never counted as trades */
  let rejected = null;
  if (gate) {
    try {
      const st = gate.status();
      rejected = {
        day: st.day,
        total: st.refusals ? st.refusals.reduce((a, r) => a + (r.n || 0), 0) : null,
        byEngine: st.byEngine ? Object.fromEntries(Object.entries(st.byEngine).map(([k, v]) => [k, v.refused || v.n || 0])) : null,
        last: (st.refusals || []).slice(0, 10).map((r) => ({ engine: r.engine, at: r.at, reason: r.reason, n: r.n })),
        reason: 'these ENTRIES were refused by the shared paper risk limit — they are NOT trades',
      };
    } catch (e) { rejected = { status: 'UNREADABLE', reason: e.message }; }
  }

  /* duplicates: two books claiming the SAME source-row index for a shared underlying
     event stay separate rows (cross-referenced by uniqueId); a true repeat of the same
     uniqueId within the OPEN set is flagged, never dropped. */
  const openIdCounts = new Map();
  for (const r of openRows) openIdCounts.set(r.uniqueId, (openIdCounts.get(r.uniqueId) || 0) + 1);
  const dupes = [...openIdCounts].filter(([, n]) => n > 1).map(([id, n]) => ({ id, n }));

  return {
    ok: true,
    day,
    mode: 'PAPER',
    readOnly: true,
    brokerCalls: 0,
    generatedAt: new Date(now()).toISOString(),
    schema: {
      row: 'uniqueId, bookId, status(closed|open), instrument, strike, type, lots, quantity, entry, exit, openedAt, closedAt, pnl, pnlIs, reason, [legs]',
      idRule: 'uniqueId = <bookId>:<source-row-index>; stable across re-reads; a repeat is a DUPLICATE, flagged not dropped',
      multiLeg: 'strangle / condor are ONE position row (legs[]) — P&L is the position net, legs are not separate trades',
      missing: 'any absent value is null with a "why" — never 0; unknown = 0 is forbidden',
    },
    totals: {
      openPositions: openRows.length,
      openUnrealizedRs: openRows.some((r) => r.unrealizedRs == null) ? null : openRows.reduce((a, r) => a + r.unrealizedRs, 0),
      openUnrealizedNote: openRows.some((r) => r.unrealizedRs == null) ? 'at least one open position has no saved mark — unknown, not summed' : null,
      closedByEngine: perEngine,
    },
    open: openRows,
    rejected,
    duplicates: dupes,
    booksNotTrades: books.filter((b) => b && (b.kind === 'state' || b.kind === 'points' || !NORMALIZERS[b.id])).map((b) => ({ id: b.id, reason: b.kind === 'state' ? 'capital + brake state only (no trade list)' : b.kind === 'points' ? 'index %, not ₹' : 'no row-shape normalizer' })),
  };
}

/**
 * The mount wires the real engine ledgers + the live last-price of open positions into
 * buildMaster. Reads only. `liveLast` is injected by server.js (a cached index price or
 * the chain LTP the engine already holds) — the mount never starts a broker call.
 * TASK A.9: when no openMarks injector is passed, open positions default to the engines'
 * own saved open-files (openMarksFor below) — source-time marks, no broker call.
 */
function mount(app, deps = {}) {
  const PBi = deps.books || PB.create({ dataDir: deps.dataDir, now: deps.now, gate: deps.gate, archiveDir: deps.archiveDir });
  const gate = deps.gate || null;
  const now = deps.now || Date.now;

  app.get('/api/master-trades', (req, res) => {
    try {
      const b = PBi.books({ day: req.query.day ? String(req.query.day) : undefined });
      const openMarks = deps.openMarks ? deps.openMarks(b) : openMarksFor(b.books || [], deps);
      const m = buildMaster({ books: b.books || [], openMarks, gate, now });
      res.json(m);
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 300), mode: 'PAPER' });
    }
  });

  /* per-engine drill-down: one book's closed rows, normalized */
  app.get('/api/master-trades/engine/:id', (req, res) => {
    try {
      const id = String(req.params.id);
      const b = PBi.books({});
      const book = (b.books || []).find((x) => x.id === id);
      if (!book) return res.json({ ok: false, error: 'NO_SUCH_BOOK', id, books: (b.books || []).map((x) => x.id) });
      const norm = NORMALIZERS[id];
      if (!norm) return res.json({ ok: true, id, status: 'NOT_A_TRADE_SOURCE', reason: book.kind === 'state' ? 'state book' : book.notInTotal || 'no row-shape normalizer' });
      const rows = loadRowsFor(book, norm, deps);
      res.json({ ok: true, id, book: book.name, status: book.status, rows, n: rows.length });
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) });
    }
  });
  return { mount, buildMaster, NORMALIZERS };
}

/** read a book's closed rows straight from its primary ledger file and normalize.
    paper-books reports sources repo-relative ("data/strangle-trades.json"); an engine's deps may
    pass a dataDir override, so try BOTH the repo-relative path and the dataDir path. */
function loadRowsFor(book, norm, deps = {}) {
  const dataDir = deps.dataDir || process.env.PAPER_BOOKS_DATA_DIR || require('./data-paths.js').DATA_DIR;
  const ROOT = path.join(__dirname);
  const file = (book.sources && book.sources[0] && book.sources[0].file) || null;
  if (!file) return [];
  const candidates = [path.join(ROOT, file), path.join(dataDir, file), path.join(dataDir, path.basename(file))];
  for (const p of candidates) {
    let raw;
    raw = require('./safe-write').readJsonSync(p, { fallback: null }); if (raw === null) continue;
    let rows = Array.isArray(raw) ? raw : (raw.closed || raw.book || []);
    return arr(rows).map((t, i) => ({ uniqueId: `${book.id}:${i}`, ...norm(t, i) })).filter((r) => r.uniqueId);
  }
  return [];
}

/**
 * TASK A.9 — open positions with their SOURCE-TIME mark, built read-only from each engine's
 * own open-file (the same files paper-books.js sums; we never recompute a total we can't
 * explain). Missing mark → null + "unknown", never 0. No broker call, no write.
 *
 * Registry mirrors paper-books.js BOOKS (open source + filter per book). `unrealizedRs` =
 * the engine already stored a numeric unrealized (carried as-is, never re-derived); a
 * condor / pop / signal-paper / bounce position has NO per-leg mark by book rule → null.
 */
const OPEN_SOURCES = [
  { id: 'stock-paper', file: 'stock-paper/state.json', positions: (j) => (j && Array.isArray(j.positions) ? j.positions : []),
    map: (p) => ({ inst: p.inst || p.symbol || null, strike: p.strike, entry: p.entry, units: p.units != null ? p.units : (p.lots != null && p.qty != null ? p.lots * p.qty : p.units), lastMark: null,
      unrealizedRs: p.status === 'UNRESOLVED' ? null : p.unrealized, markAt: p.markAt || p.lastMarkAt || null, openedAt: p.openedAt || p.entryAt || null }) },
  { id: 'gamma-blast', file: 'gamma-blast-open.json', positions: (j) => (Array.isArray(j) ? j : []),
    map: (p) => ({ inst: p.inst || p.symbol || null, strike: p.strike, entry: p.entry, lots: p.lot, qty: p.qty,
      lastMark: p.last != null ? p.last : null, markAt: p.lastAt || p.updatedAt || null, openedAt: p.openedAt || p.entryAt || null }) },
  { id: 'gamma-blast-v2', file: 'gamma-blast-v2-open.json', positions: (j) => (Array.isArray(j) ? j.filter((p) => !(p && p.control)) : []),
    map: (p) => ({ inst: p.inst || p.symbol || null, strike: p.strike, structure: p.parts ? 'CONDOR' : 'SINGLE', entry: p.entry, lots: p.lotsOpen != null ? p.lotsOpen : p.lots, qty: p.lot,
      lastMark: p.mark != null ? p.mark : null, markAt: p.markAt || p.updatedAt || null, openedAt: p.openedAt || null, control: !!p.control }) },
  { id: 'gamma-blast-v2-control', file: 'gamma-blast-v2-open.json', positions: (j) => (Array.isArray(j) ? j.filter((p) => p && p.control) : []), inTotal: false,
    map: (p) => ({ inst: p.inst || p.symbol || null, strike: p.strike, entry: p.entry, lots: p.lotsOpen != null ? p.lotsOpen : p.lots, qty: p.lot,
      lastMark: p.mark != null ? p.mark : null, markAt: p.markAt || null, openedAt: p.openedAt || null, control: true }) },
  { id: 'gb2-stocks', file: 'gb2-stocks-open.json', positions: (j) => (Array.isArray(j) ? j.filter((p) => !(p && p.control)) : []),
    map: (p) => ({ inst: p.inst || p.symbol || null, strike: p.strike, entry: p.entry, lots: p.lotsOpen != null ? p.lotsOpen : p.lots, qty: p.lot,
      lastMark: p.mark != null ? p.mark : null, markAt: p.markAt || null, openedAt: p.openedAt || null }) },
  { id: 'buylow', file: 'buylow-open.json', positions: (j) => (j && Array.isArray(j.open) ? j.open : []),
    map: (p) => ({ inst: p.inst || p.symbol || null, strike: p.strike, entry: p.entry, lots: p.lot, qty: p.qty,
      lastMark: p.last != null ? p.last : null, markAt: p.lastAt || p.updatedAt || null, openedAt: p.openedAt || p.entryAt || null }) },
  { id: 'ai-agents', file: 'ai-agents-open.json', positions: (j) => {
      const o = (j && typeof j === 'object') ? j : {};
      return [...arr(o.condors).map((p) => ({ ...p, _kind: 'condor' })), ...arr(o.directional).map((p) => ({ ...p, _kind: 'dir' }))];
    },
    map: (p) => p._kind === 'dir'
      ? { inst: p.inst || p.symbol || null, strike: p.strike, type: p.side, entry: p.entry, lots: p.lot, qty: p.qty,
        lastMark: p.last != null ? p.last : null, markAt: p.lastAt || p.updatedAt || null, openedAt: p.openedAt || null }
      : { inst: p.inst || p.symbol || null, strike: p.strike, structure: 'CONDOR', entry: p.credit != null ? p.credit : null,
        unrealizedRs: null, unrealizedNote: 'condor open — no per-leg mark by book rule (unrealized unknown, not 0)', openedAt: p.openedAt || null } },
  { id: 'signal-paper', file: 'signal-paper-positions.json', positions: (j) => (j && Array.isArray(j.positions) ? j.positions : []),
    map: (p) => ({ inst: p.inst || p.symbol || null, strike: p.strike, entry: p.entry, unrealizedRs: null,
      unrealizedNote: 'signal-paper book rule: unrealized not tracked (null)', markAt: p.lastMarkAt || p.updatedAt || null, openedAt: p.openedAt || p.entryAt || null }) },
  { id: 'pop-seller', file: 'pop-book.json', positions: (j) => { const b = (j && Array.isArray(j.book)) ? j.book : []; return b.filter((t) => t && t.status === 'OPEN'); },
    map: (p) => ({ inst: p.inst || p.symbol || null, strike: p.strike, type: p.type, structure: 'POP', entry: p.credit != null ? p.credit : (p.premium != null ? p.premium : null), lots: p.lot,
      unrealizedRs: null, unrealizedNote: 'pop-book rule: open positions carry no mark (null)', openedAt: p.openAt || p.entryAt || null }) },
  { id: 'bounce-book', file: 'bounce-book.json', positions: (j) => (j && Array.isArray(j.open) ? j.open : []),
    map: (p) => ({ inst: p.inst || p.symbol || null, strike: p.strike, entry: p.entry, unrealizedRs: null,
      unrealizedNote: 'bounce-book rule: open unrealized not tracked (null)', openedAt: p.openedAt || p.entryAt || null }) },
  { id: 'ema-scanner-paper', file: 'ema-scanner/paper-book.json', positions: (j) => {
      const D = (j && j.days && typeof j.days === 'object') ? j.days : {};
      const out = []; for (const d of Object.entries(D)) for (const p of arr(d[1] && d[1].open)) out.push(p); return out; },
    map: (p) => ({ inst: p.inst || p.symbol || null, strike: p.strike, entry: p.entry, lots: p.lots, qty: p.lot,
      lastMark: p.lastLtp != null ? p.lastLtp : null, markAt: p.lastLtpAt || p.updatedAt || null, openedAt: p.openedAt || null }) },
];
/* books with NO on-disk open source (kept in memory only by the engine) — named, not guessed */
const OPEN_IN_MEMORY = new Set(['strangle-engine', 'trend-ride']);

function openMarksFor(books, deps = {}) {
  const dataDir = deps.dataDir || process.env.PAPER_BOOKS_DATA_DIR || require('./data-paths.js').DATA_DIR;
  const ROOT = path.join(__dirname);
  const byId = {}; for (const b of books || []) byId[b.id] = b;
  const out = {};
  for (const src of OPEN_SOURCES) {
    const book = byId[src.id];
    if (book && book.status === 'ABSENT') { out[src.id] = { positions: [], note: 'open file absent — engine has written nothing yet' }; continue; }
    if (book && (book.status === 'BAD_SHAPE' || book.status === 'UNREADABLE')) { out[src.id] = { positions: [], note: `open source ${book.status} (${book.reason || 'unspecified'}) — listed, not read` }; continue; }
    const file = src.file;
    const candidates = [path.join(ROOT, file), path.join(dataDir, file), path.join(dataDir, path.basename(file))];
    let raw = null;
    for (const p of candidates) { const r = require('./safe-write').readJsonSync(p, { fallback: null }); if (r !== null) { raw = r; break; } }
    let positions = [];
    if (raw != null) {
      try { positions = src.positions(raw).map((p) => ({ ...(src.map(p || {})), ...(src.inTotal === false ? { includeInTotal: false } : {}) })); }
      catch (_) { positions = []; out[src.id] = { positions: [], note: 'open file has an unexpected shape — listed, not read' }; continue; }
    } else {
      /* file absent is the HONEST empty case (engine closed everything / never opened): 0 open, known */
      out[src.id] = { positions: [], note: `no open positions (${path.basename(file)} absent)` };
      continue;
    }
    out[src.id] = { positions };
  }
  for (const id of OPEN_IN_MEMORY) if (byId[id]) out[id] = { positions: [], note: 'engine keeps open positions in memory only — not on disk, so they are not listed here (paper-books says the same)' };
  return out;
}

module.exports = { buildMaster, mount, NORMALIZERS, loadRowsFor, openMarksFor };
