'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   risk-module — ONE account-risk view over every paper engine.   (Phase 6, 2026-10-09)

   READ-ONLY FIRST (spec Phase 6; AUTOPILOT STOP #6). This module ENFORCES NOTHING by itself.
   No engine calls it directly. (T130, 2026-10-13: paper-gate.js holds a separate instance and calls
   canEnter(scope 'paper') before every PAPER entry — that is the only enforcement, and it lives there.) It does not require any engine module, never writes an
   engine's file, and never changes an engine's trading logic. It reads the files
   the engines already persist and answers two questions:

     status()            per rule: limit, current value, would-block yes/no, source files
     canEnter(candidate) allow / deny + reasons, for ONE proposed new entry

   Enforcing on paper (the option-system's Phase 5 executor calling canEnter before
   it opens a position) comes later and is the owner's decision — see docs/213.

   RULES — config/option-system.json `risk.*` (validated by option-config.js; no
   number lives in this file):
     max_daily_loss_rs              realised ₹ P&L of trades CLOSED today ≤ −limit → block
     max_open_trades                open positions now ≥ limit → block
     max_trades_per_day             trades today (closed today + open now) ≥ limit → block
     stop_after_consecutive_losses  trailing run of losing closed trades today ≥ limit → block
     one_position_per_underlying    the candidate's underlying already has an open position → block

   SCOPES
     'account' (default) — every paper ledger below + this module's own records.
     'own'               — only entries/exits recorded through recordEntry/recordExit
                            (the option-system's own paper trades, Phase 5).
     'paper'             — T130 (owner A17, 2026-10-13; docs/244): ENFORCED. The paper gate's own instance
                            (paper-gate.js, ownDir data/paper-gate/ledger) — every paper engine's gated entry
                            shares ONE set of limits; trades/day = new entries today; external ledgers not read.
                            This is the only scope that enforces; 'account' and 'own' stay as they were.

   HONESTY
     • A ledger with no ₹ P&L (low-signal-book is index points) counts as a trade
       but its P&L is null, never 0, and the daily-loss value says `partial`.
     • Engines that do not persist OPEN positions (strangle, trend-ride,
       execution/afternoon engines) are listed under `openUnknown` — their open
       count is unknown, not 0.
     • A ledger file that exists but cannot be parsed makes canEnter DENY
       (fail-closed) and is named. A missing file = that engine has no record.
     • Unrealised P&L is not on disk anywhere → not in the daily-loss value.
     • Engine-internal brakes (consecLosses, DAILY_LOSS halt in data/equity-*.json)
       are reported per engine with their own source; their limits live in the
       engine's memory (see /api/risk), so `limit` is null there.

   OWN COUNTERS — data/risk-module/<IST day>.json (RISK_MODULE_DIR overrides):
     { day, entries[], exits[], checks{total,allowed,denied,byReason}, lastDecision }
     written atomically (safe-write) BEFORE the call returns, so they survive a
     restart. canEnter() records the decision counts only; it never opens anything.
     Day roll-over: loss, streak, trades and decision counts restart at 0 each IST day;
     an own position still open at midnight stays OPEN (carried) until its exit.
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./data-paths.js');

const IST_MS = 330 * 60000;
const RULE_KEYS = ['max_daily_loss_rs', 'max_open_trades', 'max_trades_per_day', 'stop_after_consecutive_losses', 'one_position_per_underlying'];

const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const dayStartMs = (day) => Date.parse(`${day}T00:00:00Z`) - IST_MS;
const minsOn = (day, m) => (num(m) == null ? null : dayStartMs(day) + num(m) * 60000);
const hmsOn = (day, s) => { const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(s || '')); return m ? dayStartMs(day) + ((+m[1] * 60 + +m[2]) * 60 + (+m[3] || 0)) * 1000 : null; };
const isoMs = (s) => { const t = Date.parse(s); return Number.isFinite(t) ? t : null; };
const und = (t) => String((t && (t.inst ?? t.symbol ?? t.sym ?? t.underlying)) || '').toUpperCase() || null;
const rel = (dataDir, f) => path.relative(path.dirname(dataDir), f).split(path.sep).join('/');

/* ── the ledgers ─────────────────────────────────────────────────────────────
   Each adapter: (read, day) → { closed: [{underlying, pnl, at}], open: [{underlying}] | null }
   `read(file)` returns the parsed JSON, or undefined when the file is absent.
   open === null means "this engine does not persist open positions". */
const SOURCES = [
  { id: 'strangle-engine', files: ['strangle-trades.json'],
    get: (read, day) => ({ closed: (read('strangle-trades.json') || []).filter((t) => t && t.date === day).map((t) => ({ underlying: und(t), pnl: num(t.pnlAbs), at: num(t.closedAt) ?? hmsOn(day, t.exitAt) })), open: null }) },
  { id: 'gamma-blast-engine', files: ['gamma-blast-trades.json', 'gamma-blast-open.json'],
    get: (read, day) => ({ closed: (read('gamma-blast-trades.json') || []).filter((t) => t && t.date === day).map((t) => ({ underlying: und(t), pnl: num(t.pnl), at: minsOn(day, t.closeMins) })),
      open: (read('gamma-blast-open.json') || []).map((p) => ({ underlying: und(p) })) }) },
  { id: 'gamma-blast-v2', files: ['gamma-blast-v2-trades.json', 'gamma-blast-v2-open.json'],
    get: (read, day) => ({ closed: (read('gamma-blast-v2-trades.json') || []).filter((t) => t && t.date === day).map((t) => ({ underlying: und(t), pnl: num(t.pnl), at: minsOn(day, t.closeMins) })),
      open: (read('gamma-blast-v2-open.json') || []).map((p) => ({ underlying: und(p) })) }) },
  { id: 'gb2-stocks', files: ['gb2-stocks-trades.json', 'gb2-stocks-open.json'],
    get: (read, day) => ({ closed: (read('gb2-stocks-trades.json') || []).filter((t) => t && t.date === day).map((t) => ({ underlying: und(t), pnl: num(t.pnl), at: minsOn(day, t.closeMins) })),
      open: (read('gb2-stocks-open.json') || []).map((p) => ({ underlying: und(p) })) }) },
  { id: 'buylow', files: ['buylow-trades.json', 'buylow-open.json'],
    get: (read, day) => ({ closed: (read('buylow-trades.json') || []).filter((t) => t && (t.closeDate || (t.exitAt && istDay(isoMs(t.exitAt)))) === day).map((t) => ({ underlying: und(t), pnl: num(t.pnl), at: isoMs(t.exitAt) })),
      open: ((read('buylow-open.json') || {}).open || []).map((p) => ({ underlying: und(p) })) }) },
  { id: 'trend-ride-engine', files: ['trend-ride-trades.json'],
    get: (read, day) => ({ closed: (read('trend-ride-trades.json') || []).filter((t) => t && t.date === day).map((t) => ({ underlying: und(t), pnl: num(t.pnl), at: minsOn(day, t.closeMins) })), open: null }) },
  { id: 'ai-agents', files: ['ai-agents-trades.json', 'ai-agents-open.json'],
    get: (read, day) => { const o = read('ai-agents-open.json') || {};
      return { closed: (read('ai-agents-trades.json') || []).filter((t) => t && isoMs(t.exitAt) != null && istDay(isoMs(t.exitAt)) === day).map((t) => ({ underlying: und(t), pnl: num(t.pnl), at: isoMs(t.exitAt) })),
        open: [...(o.condors || []), ...(o.directional || [])].map((p) => ({ underlying: und(p) })) }; } },
  { id: 'signal-paper', files: ['signal-paper-positions.json'],
    get: (read, day) => { const j = read('signal-paper-positions.json') || {};
      return { closed: (j.closed || []).filter((t) => t && num(t.closedAt) != null && istDay(num(t.closedAt)) === day).map((t) => ({ underlying: und(t), pnl: num(t.pnl), at: num(t.closedAt) })),
        open: (j.positions || []).map((p) => ({ underlying: und(p) })) }; } },
  { id: 'pop-seller', files: ['pop-book.json'],
    get: (read, day) => { const b = (read('pop-book.json') || {}).book || [];
      return { closed: b.filter((t) => t && t.status === 'CLOSED' && isoMs(t.exitAt) != null && istDay(isoMs(t.exitAt)) === day).map((t) => ({ underlying: und(t), pnl: num(t.pnl), at: isoMs(t.exitAt) })),
        open: b.filter((t) => t && t.status === 'OPEN').map((p) => ({ underlying: und(p) })) }; } },
  /* T130 (2026-10-13): both one-day books keep only ONE day. Their OPEN rows count only when the file's day is the
     asked day — the engine clears them on its next day, so rows dated an earlier day are dead, not open. Before this,
     a bounce book still dated 2026-10-09 (engine off since) put 31 "open" into the 10-12 count (S2's "37 open"). */
  { id: 'bounce-book', files: ['bounce-book.json'],
    get: (read, day) => { const j = read('bounce-book.json') || {};
      return { closed: j.date === day ? (j.closed || []).map((t) => ({ underlying: und(t), pnl: num(t.pnlAbs ?? t.pnl), at: hmsOn(day, t.exitAt) })) : [],
        open: j.date === day || j.date === undefined ? (j.open || []).map((p) => ({ underlying: und(p) })) : [] }; } },
  { id: 'low-signal-book', files: ['low-signal-book.json'], note: 'index-level signal book: P&L is index %, not ₹ → pnl null',
    get: (read, day) => { const j = read('low-signal-book.json') || {};
      return { closed: j.day === day ? (j.closed || []).map((t) => ({ underlying: und(t), pnl: null, at: num(t.exitAt) })) : [],
        open: j.day === day || j.day === undefined ? (j.open || []).map((p) => ({ underlying: und(p) })) : [] }; } },
  { id: 'ema-scanner-paper', files: ['ema-scanner/paper-book.json'],
    get: (read, day) => { const d = ((read('ema-scanner/paper-book.json') || {}).days || {})[day] || {};
      return { closed: (d.closed || []).map((t) => ({ underlying: und(t), pnl: num(t.net), at: num(t.exitAt) ?? isoMs(t.exitAt) })),
        open: (d.open || []).map((p) => ({ underlying: und(p) })) }; } },
];
/* Engines that persist only their internal brake (no trade list on disk). */
const ENGINE_STATES = [
  { id: 'execution-engine NIFTY', file: 'equity-nifty.json' },
  { id: 'afternoon-engine NIFTY', file: 'equity-nifty-afternoon.json' },
  { id: 'execution-engine SENSEX', file: 'equity-sensex.json' },
];

function create(opts = {}) {
  const dataDir = opts.dataDir || process.env.RISK_MODULE_DATA_DIR || DATA_DIR;
  const ownDir = opts.ownDir || process.env.RISK_MODULE_DIR || path.join(dataDir, 'risk-module');
  const now = opts.now || (() => Date.now());
  const sw = require('./safe-write.js');

  function limits() {
    const r = opts.config ? opts.config.risk : require('./option-config.js').load(opts.configFile).risk;
    if (!r) throw new Error('config has no risk section');
    for (const k of RULE_KEYS) if (r[k] === undefined) throw new Error(`config risk.${k} missing`);
    return r;
  }

  /* ── own counters ── */
  const ownFile = (day) => path.join(ownDir, `${day}.json`);
  function ownLoad(day) {
    const j = sw.readJsonSync(ownFile(day), { fallback: null });
    return j && j.day === day ? j : { day, entries: [], exits: [], checks: { total: 0, allowed: 0, denied: 0, byReason: {} }, lastDecision: null };
  }
  function ownSave(rec) { fs.mkdirSync(ownDir, { recursive: true }); sw.writeJsonSync(ownFile(rec.day), rec, { pretty: true, backup: true }); priorCache.delete(rec.day); }
  /* PRIOR-DAY CACHE (T130). A day file is written only on its own day (an exit is booked on ITS day), so once a day
     is in the past its record cannot change — except through this instance's ownSave, which drops it from the cache.
     Without it every check re-read every earlier day file: the paper gate calls canEnter on every engine tick. */
  const priorCache = new Map();
  const ownLoadPrior = (day) => { if (!priorCache.has(day)) priorCache.set(day, ownLoad(day)); return priorCache.get(day); };
  /* Every own day record up to and including `day`, oldest first (today's last, fresh if absent).
     DAY ROLL-OVER (verified 2026-10-10): the day-scoped values (realised loss, closed trades, loss
     streak, decision counts) start from 0 on a new IST day, but a position still OPEN at midnight is
     NOT forgotten — it is carried into the open count and the one-per-underlying rule until its exit
     is recorded (on any later day). A corrupt day file with no usable .bak throws → canEnter denies. */
  const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.json$/;
  function ownLedger(day) {
    let names = [];
    try { names = fs.readdirSync(ownDir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const prior = names.map((f) => DAY_FILE.exec(f)).filter(Boolean).map((m) => m[1]).filter((d) => d < day).sort();
    return [...prior.map(ownLoadPrior), ownLoad(day)];
  }
  function ownView(day) {
    const recs = ownLedger(day);
    const rec = recs[recs.length - 1];
    const exitIds = new Set(recs.flatMap((r) => r.exits.map((x) => x.id)));
    const open = recs.flatMap((r) => r.entries.filter((e) => !exitIds.has(e.id)).map((e) => ({ underlying: e.underlying, id: e.id, since: r.day, source: e.source || null, at: e.at })));
    return {
      closed: rec.exits.map((x) => ({ underlying: x.underlying, pnl: num(x.pnl), at: num(x.at) })),
      open,
      carriedOpen: open.filter((o) => o.since !== day).map((o) => `${o.id} ${o.underlying} (since ${o.since})`),
      entriesToday: rec.entries.length,
    };
  }

  /** Read every ledger for one IST day. Never writes. */
  function collect(day) {
    const sources = [];
    const unreadable = [];
    for (const s of SOURCES) {
      const present = [];
      const read = (f) => {
        const full = path.join(dataDir, f);
        let txt; try { txt = fs.readFileSync(full, 'utf8'); } catch (_) { return undefined; }
        present.push(rel(dataDir, full));
        try { return JSON.parse(txt); } catch (e) { unreadable.push(`${rel(dataDir, full)}: ${e.message}`); return undefined; }
      };
      let v;
      try { v = s.get(read, day); } catch (e) { unreadable.push(`${s.id}: ${e.message}`); v = { closed: [], open: null }; }
      sources.push({ id: s.id, files: s.files.map((f) => rel(dataDir, path.join(dataDir, f))), present, note: s.note || null, ...v });
    }
    const own = ownView(day);
    sources.push({ id: 'risk-module (own)', files: [rel(dataDir, ownFile(day))], present: fs.existsSync(ownFile(day)) ? [rel(dataDir, ownFile(day))] : [], note: 'option-system entries recorded via recordEntry/recordExit', closed: own.closed, open: own.open.map((o) => ({ underlying: o.underlying })), carriedOpen: own.carriedOpen, entriesToday: own.entriesToday });
    const engines = ENGINE_STATES.map((e) => {
      const full = path.join(dataDir, e.file);
      let j;
      try { j = sw.readJsonSync(full, { fallback: undefined, onRecover: () => {} }); }
      catch (err) { unreadable.push(`${rel(dataDir, full)}: ${err.message}`); j = undefined; }
      if (j === undefined) return { id: e.id, file: rel(dataDir, full), present: fs.existsSync(full), consecLosses: null, dailyLossHaltToday: null, updatedAt: null };
      const h = j && j.dailyLossHalt;
      return { id: e.id, file: rel(dataDir, full), present: true, consecLosses: num(j && j.consecLosses), dailyLossHaltToday: h && h.day === day ? h : null, updatedAt: (j && j.updatedAt) || null };
    });
    return { sources, engines, unreadable };
  }

  /* scope 'paper' (T130): ONLY this instance's own records — the paper gate's ledger, where every paper engine's
     gated entry is recorded. The external ledgers are not read at all (they hold pre-limits history and two engines
     keep open positions in memory only), so a corrupt file of one engine cannot block the others. */
  function collectOwnOnly(day) {
    const own = ownView(day);
    return { sources: [{ id: 'risk-module (own)', files: [rel(dataDir, ownFile(day))], present: fs.existsSync(ownFile(day)) ? [rel(dataDir, ownFile(day))] : [], note: 'paper-gate ledger: every gated paper entry and its exit', closed: own.closed, open: own.open.map((o) => ({ underlying: o.underlying })), carriedOpen: own.carriedOpen, entriesToday: own.entriesToday }], engines: [], unreadable: [] };
  }

  function evaluate(day, scope) {
    const L = limits();
    const { sources: all, engines, unreadable } = scope === 'paper' ? collectOwnOnly(day) : collect(day);
    const sources = scope === 'own' ? all.filter((s) => s.id === 'risk-module (own)') : all;
    const closed = sources.flatMap((s) => s.closed.map((c) => ({ ...c, source: s.id })));
    const filesOf = (pred) => sources.filter(pred).flatMap((s) => (s.present.length ? s.present : []));

    // 1. daily loss
    const priced = closed.filter((c) => c.pnl != null);
    const realised = priced.length ? Math.round(priced.reduce((a, c) => a + c.pnl, 0) * 100) / 100 : (closed.length ? null : 0);
    const unpriced = closed.length - priced.length;
    // 2. open
    const openKnown = sources.filter((s) => Array.isArray(s.open));
    const openNow = openKnown.reduce((a, s) => a + s.open.length, 0);
    const openUnknown = sources.filter((s) => s.open === null).map((s) => s.id);
    // 3. trades today — scope 'paper': NEW entries recorded today (the owner's "દિવસમાં 6"); otherwise closed + open
    const tradesToday = scope === 'paper' ? sources.reduce((a, s) => a + (s.entriesToday || 0), 0) : closed.length + openNow;
    // 4. streak (trailing losses among priced trades, in close-time order)
    const ordered = priced.map((c, i) => ({ ...c, i })).sort((a, b) => ((a.at ?? Infinity) - (b.at ?? Infinity)) || (a.i - b.i));
    let streak = 0; for (let i = ordered.length - 1; i >= 0 && ordered[i].pnl < 0; i--) streak++;
    // 5. one per underlying
    const byU = {};
    for (const s of openKnown) for (const p of s.open) if (p.underlying) byU[p.underlying] = (byU[p.underlying] || 0) + 1;

    const perSource = sources.map((s) => ({
      id: s.id, files: s.files, present: s.present.length > 0, note: s.note,
      closedToday: s.closed.length, realisedPnlToday: s.closed.some((c) => c.pnl != null) ? Math.round(s.closed.reduce((a, c) => a + (c.pnl || 0), 0) * 100) / 100 : null,
      openNow: Array.isArray(s.open) ? s.open.length : null,
    }));
    const rules = {
      max_daily_loss_rs: {
        limit: L.max_daily_loss_rs, current: realised, unit: '₹ realised today',
        wouldBlock: realised != null && realised <= -L.max_daily_loss_rs,
        partial: unpriced > 0 ? `${unpriced} closed trade(s) have no ₹ P&L (not counted)` : null,
        note: 'unrealised P&L is not on disk → not included',
        sources: filesOf((s) => s.closed.length > 0),
      },
      max_open_trades: {
        limit: L.max_open_trades, current: openNow, unit: 'open positions now',
        wouldBlock: openNow >= L.max_open_trades,
        openUnknown: openUnknown.length ? openUnknown : null,
        carriedOpen: (() => { const c = sources.flatMap((s) => s.carriedOpen || []); return c.length ? c : null; })(),
        sources: filesOf((s) => Array.isArray(s.open) && s.open.length > 0),
      },
      max_trades_per_day: {
        limit: L.max_trades_per_day, current: tradesToday, unit: scope === 'paper' ? 'new entries today (IST)' : 'closed today + open now',
        wouldBlock: tradesToday >= L.max_trades_per_day,
        sources: filesOf((s) => s.closed.length > 0 || (Array.isArray(s.open) && s.open.length > 0)),
      },
      stop_after_consecutive_losses: {
        limit: L.stop_after_consecutive_losses, current: streak, unit: 'trailing losing trades today (all ledgers, close-time order)',
        wouldBlock: streak >= L.stop_after_consecutive_losses,
        engineStreaks: scope === 'own' ? null : engines.map((e) => ({ id: e.id, consecLosses: e.consecLosses, limit: null, dailyLossHaltToday: e.dailyLossHaltToday, file: e.file, updatedAt: e.updatedAt })),
        sources: filesOf((s) => s.closed.length > 0),
      },
      one_position_per_underlying: {
        limit: L.one_position_per_underlying, current: byU, unit: 'open positions per underlying',
        wouldBlock: L.one_position_per_underlying === true && Object.keys(byU).length > 0,
        wouldBlockFor: L.one_position_per_underlying === true ? Object.keys(byU).sort() : [],
        violations: Object.entries(byU).filter(([, n]) => n > 1).map(([u, n]) => `${u} × ${n}`),
        sources: filesOf((s) => Array.isArray(s.open) && s.open.length > 0),
      },
    };
    return { day, scope, rules, perSource, unreadable, L };
  }

  /** Per-rule status. Never writes anything. */
  function status({ scope = 'account', at = now() } = {}) {
    const day = istDay(at);
    try {
      const e = evaluate(day, scope);
      const own = ownLoad(day);
      return {
        ok: true, day, scope, enforced: scope === 'paper', mode: scope === 'paper' ? 'ENFORCED — every paper entry passes paper-gate.js (owner A17 2026-10-13, docs/244)' : 'read-only — no engine consults this module yet',
        asOf: new Date(at).toISOString(), rules: e.rules,
        anyWouldBlock: Object.values(e.rules).some((r) => r.wouldBlock === true) || e.unreadable.length > 0,
        unreadable: e.unreadable, perSource: e.perSource,
        checksToday: own.checks, lastDecision: own.lastDecision,
        config: 'config/option-system.json risk.*',
      };
    } catch (err) {
      return { ok: false, day, scope, enforced: scope === 'paper', error: err.message, anyWouldBlock: true };
    }
  }

  /** One proposed entry → { allow, reasons[] }. Fail-closed. Records only the decision counts. */
  /* Owner decision 2026-10-09: ENFORCE on scope 'own' (the new system's own trades); the account-wide view
     (every paper engine summed) stays a display — see docs/216. */
  function canEnter(candidate = {}, { scope = 'own', at = now(), record = true } = {}) {
    const day = istDay(at);
    const reasons = [];
    const u = und(candidate);
    let e = null;
    try { e = evaluate(day, scope); } catch (err) { reasons.push(`risk config/ledgers unreadable: ${err.message}`); }
    if (!u) reasons.push('candidate has no underlying');
    if (e) {
      const r = e.rules;
      if (e.unreadable.length) reasons.push(`ledger unreadable: ${e.unreadable.join('; ')}`);
      if (r.max_daily_loss_rs.wouldBlock) reasons.push(`daily loss ₹${r.max_daily_loss_rs.current} ≤ −₹${r.max_daily_loss_rs.limit}`);
      if (r.max_open_trades.wouldBlock) reasons.push(`${r.max_open_trades.current} open ≥ max ${r.max_open_trades.limit}`);
      if (r.max_trades_per_day.wouldBlock) reasons.push(`${r.max_trades_per_day.current} trades today ≥ max ${r.max_trades_per_day.limit}`);
      if (r.stop_after_consecutive_losses.wouldBlock) reasons.push(`${r.stop_after_consecutive_losses.current} losses in a row ≥ ${r.stop_after_consecutive_losses.limit}`);
      if (u && e.L.one_position_per_underlying === true && r.one_position_per_underlying.current[u]) reasons.push(`${u} already has ${r.one_position_per_underlying.current[u]} open position(s)`);
    }
    const out = { allow: reasons.length === 0, reasons, underlying: u, day, scope, enforced: scope === 'paper', asOf: new Date(at).toISOString() };
    if (record) {
      try {
        const rec = ownLoad(day);
        rec.checks.total++; rec.checks[out.allow ? 'allowed' : 'denied']++;
        for (const r of reasons) { const k = r.replace(/[\d.,₹−-]+/g, '#').slice(0, 60); rec.checks.byReason[k] = (rec.checks.byReason[k] || 0) + 1; }
        rec.lastDecision = { at: out.asOf, underlying: u, allow: out.allow, reasons };
        ownSave(rec);
      } catch (err) { out.recordError = err.message; }
    }
    return out;
  }

  /** The option-system's own paper entry (Phase 5). Persisted before return. */
  function recordEntry({ id, underlying, at = now(), source = 'option-system', meta = null } = {}) {
    const u = und({ underlying });
    if (!id || !u) throw new Error('recordEntry needs id and underlying');
    const day = istDay(at); const recs = ownLedger(day); const rec = recs[recs.length - 1];
    if (recs.some((r) => r.entries.some((x) => x.id === String(id)))) return { duplicate: true };   // any day, not only today
    rec.entries.push(meta ? { id: String(id), underlying: u, at, source, meta } : { id: String(id), underlying: u, at, source });
    ownSave(rec); return { ok: true, day };
  }
  /** Its exit. pnl in ₹ (net); unknown → null, never 0. */
  function recordExit({ id, underlying, pnl = null, at = now(), reason = null } = {}) {
    if (!id) throw new Error('recordExit needs id');
    /* the exit is booked on ITS day (realised P&L counts on the day it is realised); the entry may be
       from an earlier day (an overnight position) and is looked up across the own records */
    const day = istDay(at); const recs = ownLedger(day); const rec = recs[recs.length - 1];
    const ent = recs.flatMap((r) => r.entries).find((x) => x.id === String(id));
    if (recs.some((r) => r.exits.some((x) => x.id === String(id)))) return { duplicate: true };
    const x = { id: String(id), underlying: und({ underlying }) || (ent && ent.underlying) || null, pnl: num(pnl), at };
    if (reason) x.reason = String(reason).slice(0, 160);
    if (ent && ent.source) x.source = ent.source;
    rec.exits.push(x);
    ownSave(rec); return { ok: true, day };
  }

  /** T130: the own entries still open at `at` (carried ones included) → [{ id, underlying, since, source, at }]. Never writes. */
  function ownOpen({ at = now() } = {}) { return ownView(istDay(at)).open; }
  /** T130: every own day record from `fromDay` to `toDay` (inclusive), oldest first. Never writes. */
  function ownRecords({ fromDay = '0000-00-00', toDay = istDay(now()) } = {}) {
    let names = [];
    try { names = fs.readdirSync(ownDir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return names.map((f) => DAY_FILE.exec(f)).filter(Boolean).map((m) => m[1]).filter((d) => d >= fromDay && d <= toDay).sort().map((d) => (d < istDay(now()) ? ownLoadPrior(d) : ownLoad(d)));
  }

  return { status, canEnter, recordEntry, recordExit, ownOpen, ownRecords, collect, dataDir, ownDir };
}

let _default = null;
const dflt = () => (_default || (_default = create()));
module.exports = {
  create, SOURCES, ENGINE_STATES, RULE_KEYS,
  status: (o) => dflt().status(o),
  canEnter: (c, o) => dflt().canEnter(c, o),
  recordEntry: (x) => dflt().recordEntry(x),
  recordExit: (x) => dflt().recordExit(x),
};

if (require.main === module) {
  const s = module.exports.status({ scope: process.argv.includes('--own') ? 'own' : 'account' });
  console.log(JSON.stringify(s, null, 2));
}
