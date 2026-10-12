'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   paper-gate — ONE gate in front of every PAPER entry.   (T130, owner A17 2026-10-13; docs/244)

   Owner (APPROVALS A17, 13-10 00:30): "paper trading માં risk ના બધા નિયમ લાગુ કરો (એકસાથે 3,
   દિવસમાં 6). જૂના paper આંકડા અલગ રાખો, નવા નિયમ સાથે ફરી ગણો."

   WHAT IT DOES
     tryEnter({engine, symbol, key})  → { allow, id, reasons[] }   — called by an engine right before it
                                        opens a paper position. allow → the entry is recorded (write-ahead,
                                        before return) and the engine stores `id` on its position.
                                        refuse → the engine does NOT open; the refusal is counted per engine
                                        with its reason. Never throws.
     exit({engine, id, pnl, reason})  — called on every close. NEVER blocks and never throws: it only records.
                                        A position opened before the limits (no id) is counted as a
                                        "pre-limits exit", never as a gated trade.
     register(engine, openIdsFn)      — the engine's live open ids. A gated entry whose engine no longer holds
                                        it (memory-only engine restarted, bounce day reset, pop structure
                                        unwound) is RELEASED with P&L unknown (null, never 0) so a slot cannot
                                        leak forever.
     status()                         — limits vs current, per-engine allowed / refused / exits, recent
                                        refusals with reasons, released slots, pre-limits exits.

   RULES — config/option-system.json risk.* (owner-only keys; values unchanged by this task), all of them,
   SHARED by every paper book (one account):
     max_open_trades 3 · max_trades_per_day 6 (new entries per IST day) · max_daily_loss_rs (realised, gated
     trades) · stop_after_consecutive_losses 2 (today, gated trades, close-time order) ·
     one_position_per_underlying (true). Evaluated by risk-module.js canEnter(scope 'paper') over this gate's
     own ledger (data/paper-gate/ledger/<day>.json) — never over the engines' files (pre-limits history, and
     strangle / trend-ride keep open positions in memory only).

   FAIRNESS — first come, first served. Node runs one engine tick at a time and tryEnter decides and records
   in the same synchronous call, so two engines can never both take the last slot; whichever engine's tick
   reaches the gate first gets it, the other is refused with the reason and counted. No priority between
   engines (the owner did not set one) — documented in docs/244 §4.

   EXEMPT (not trades, listed in status): the low-signal book (index-%, a signal tracker, not ₹) and the
   gamma-blast-v2 random-entry CONTROL twin (a benchmark, not a strategy) — both already outside the ₹ totals
   of /api/paper/books.

   PAPER ONLY. This file has no broker import, no order code, and is only reached on paper entries.
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sw = require('./safe-write.js');
const { dataPath } = require('./data-paths.js');
const RM = require('./risk-module.js');

const IST_MS = 330 * 60000;
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const r2 = (v) => Math.round(v * 100) / 100;

const EXEMPT = Object.freeze({
  'low-signal-book': 'index-% signal tracker (no ₹ P&L) — a measurement, not a trade',
  'gamma-blast-v2-control': 'random-entry control twin — a benchmark for gamma-blast-v2, not a strategy',
});
const REFUSAL_ROWS = 300;          // distinct refusals kept per day file
const FLUSH_MS = 30000;            // repeat-refusal counters are flushed at most this often

function create(opts = {}) {
  const dir = opts.dir || dataPath('paper-gate', 'PAPER_GATE_DIR');
  const now = opts.now || (() => Date.now());
  const enforce = opts.enforce !== undefined ? !!opts.enforce : String(process.env.PAPER_GATE_ENFORCE ?? 'true').toLowerCase() !== 'false';
  const log = opts.log || ((m) => console.log(m));
  const rm = RM.create({ ownDir: path.join(dir, 'ledger'), config: opts.config, configFile: opts.configFile, now, dataDir: opts.dataDir || dir });
  const providers = new Map();     // engine → () => [open gate ids]

  /* ── the per-day gate record (counts + refusals) ── */
  const gateFile = (day) => path.join(dir, `gate-${day}.json`);
  const epochFile = path.join(dir, 'epoch.json');
  let cur = null;                  // { day, rec, seen: Map(dedupeKey → row), dirty, lastFlush }
  const fresh = (day) => ({ day, byEngine: {}, refusals: [], released: [], preLimitsExits: {}, writeErrors: 0 });
  function recOf(day) {
    if (cur && cur.day === day) return cur.rec;
    if (cur && cur.dirty) flush(true);
    let rec = null;
    try { rec = sw.readJsonSync(gateFile(day), { fallback: null }); }
    catch (e) { console.error(`[paper-gate] gate-${day}.json unreadable (${e.message}) — counts restart from 0 for this day; the ledger (limits) is unaffected`); }
    if (!rec || rec.day !== day) rec = fresh(day);
    const seen = new Map();
    for (const row of rec.refusals) seen.set(row.k, row);
    cur = { day, rec, seen, dirty: false, lastFlush: now() };
    return rec;
  }
  function flush(force = false) {
    if (!cur) return;
    if (!force && now() - cur.lastFlush < FLUSH_MS) return;
    try { fs.mkdirSync(dir, { recursive: true }); sw.writeJsonSync(gateFile(cur.day), cur.rec, { pretty: true, backup: true }); cur.dirty = false; cur.lastFlush = now(); }
    catch (e) { cur.rec.writeErrors++; console.error(`[paper-gate] cannot write gate-${cur.day}.json: ${e.message}`); }
  }
  const eng = (rec, e) => (rec.byEngine[e] = rec.byEngine[e] || { attempts: 0, allowed: 0, refused: 0, refusedDistinct: 0, exits: 0, released: 0, lastReason: null, lastRefusedAt: null, lastAllowedAt: null });

  function readEpoch() { try { return sw.readJsonSync(epochFile, { fallback: null }); } catch (e) { console.error(`[paper-gate] epoch.json unreadable: ${e.message}`); return null; } }
  let epoch = readEpoch();

  /* ── release slots the engine no longer holds ── */
  function sweep(t) {
    if (!providers.size) return [];
    const out = [];
    for (const o of rm.ownOpen({ at: t })) {
      const fn = providers.get(o.source);
      if (!fn) continue;
      let live;
      try { live = new Set((fn() || []).filter(Boolean).map(String)); }
      catch (e) { console.error(`[paper-gate] open-ids of ${o.source} unreadable (${e.message}) — slot kept`); continue; }
      if (live.has(o.id)) continue;
      const why = 'GONE_FROM_ENGINE — the engine no longer holds this position (restart of a memory-only engine, day reset or unwind); P&L unknown';
      rm.recordExit({ id: o.id, pnl: null, at: t, reason: why });
      const rec = recOf(istDay(t));
      eng(rec, o.source).released++;
      rec.released.push({ id: o.id, engine: o.source, underlying: o.underlying, since: o.since, at: t, why });
      if (rec.released.length > REFUSAL_ROWS) rec.released.splice(0, rec.released.length - REFUSAL_ROWS);
      cur.dirty = true;
      out.push(o.id);
      log(`[paper-gate] released ${o.id} (${o.source} ${o.underlying}) — ${why}`);
    }
    if (out.length) flush(true);
    return out;
  }

  function tryEnter({ engine, symbol, key = null, at = null, meta = null } = {}) {
    const t = num(at) ?? now();
    if (!engine) return { allow: false, id: null, reasons: ['paper gate: no engine named'], enforced: true };
    if (EXEMPT[engine]) return { allow: true, id: null, reasons: [], exempt: EXEMPT[engine], enforced: false };
    if (!enforce) return { allow: true, id: null, reasons: [], enforced: false };
    const day = istDay(t);
    const rec = recOf(day);
    const E = eng(rec, engine);
    E.attempts++;
    let d;
    try { sweep(t); d = rm.canEnter({ underlying: symbol }, { scope: 'paper', at: t, record: false }); }
    catch (e) { d = { allow: false, reasons: [`paper gate error: ${e.message}`] }; }
    if (d.allow) {
      const id = `${engine}#${t}#${crypto.randomBytes(3).toString('hex')}`;
      try { rm.recordEntry({ id, underlying: symbol, at: t, source: engine, meta: key ? { key: String(key).slice(0, 120), ...(meta || {}) } : meta }); }
      catch (e) { d = { allow: false, reasons: [`cannot persist the entry (fail-closed): ${e.message}`] }; }
      if (d.allow) {
        E.allowed++; E.lastAllowedAt = t;
        if (!epoch) {
          epoch = { firstEntryAt: t, firstEntryIso: new Date(t).toISOString(), engine, id, rule: 'post-limits stats start at the first gated entry (A17)' };
          try { fs.mkdirSync(dir, { recursive: true }); sw.writeJsonSync(epochFile, epoch, { pretty: true }); }
          catch (e) { console.error(`[paper-gate] cannot write epoch.json: ${e.message}`); }
        }
        cur.dirty = true; flush(true);
        log(`[paper-gate] ALLOW ${engine} ${symbol} → ${id}`);
        return { allow: true, id, reasons: [], enforced: true };
      }
    }
    /* REFUSED — counted on every attempt; one row per distinct (engine, key, reason) per day */
    const reasons = (d.reasons && d.reasons.length) ? d.reasons : ['refused (no reason given)'];
    const rk = reasons.map((r) => r.replace(/[\d.,₹−-]+/g, '#')).join(' | ');
    const k = `${engine}|${key || symbol}|${rk}`;
    E.refused++; E.lastReason = reasons.join('; '); E.lastRefusedAt = t;
    let row = cur.seen.get(k);
    if (!row) {
      E.refusedDistinct++;
      row = { k, at: t, engine, symbol: symbol || null, key: key || null, reasons, repeats: 0, lastAt: t };
      rec.refusals.push(row); cur.seen.set(k, row);
      if (rec.refusals.length > REFUSAL_ROWS) { const gone = rec.refusals.splice(0, rec.refusals.length - REFUSAL_ROWS); for (const g of gone) cur.seen.delete(g.k); }
      cur.dirty = true; flush(true);
      log(`[paper-gate] REFUSE ${engine} ${symbol} — ${reasons.join('; ')}`);
    } else {
      row.repeats++; row.lastAt = t; row.reasons = reasons;
      cur.dirty = true; flush(false);
    }
    return { allow: false, id: null, reasons, enforced: true, gateReason: `risk gate: ${reasons.join('; ')}` };
  }

  function exit({ engine, id = null, pnl = null, at = null, reason = null } = {}) {
    const t = num(at) ?? now();
    try {
      if (engine && EXEMPT[engine]) return { ok: true, exempt: true };
      const rec = recOf(istDay(t));
      if (!id) {
        const P = rec.preLimitsExits[engine || '?'] = rec.preLimitsExits[engine || '?'] || { n: 0, pnlRs: 0, pnlUnknown: 0 };
        P.n++; if (num(pnl) === null) P.pnlUnknown++; else P.pnlRs = r2(P.pnlRs + num(pnl));
        cur.dirty = true; flush(true);
        return { ok: true, preLimits: true };
      }
      const r = rm.recordExit({ id, pnl, at: t, reason });
      if (!r.duplicate) { eng(rec, engine || String(id).split('#')[0]).exits++; cur.dirty = true; flush(true); }
      return { ok: true, ...r };
    } catch (e) {
      console.error(`[paper-gate] exit record failed for ${id || '(pre-limits)'} (${engine}): ${e.message} — the exit itself is NOT affected`);
      return { ok: false, error: e.message };
    }
  }

  function register(engine, openIdsFn) { if (engine && typeof openIdsFn === 'function') providers.set(engine, openIdsFn); return providers.size; }

  function status({ at = null } = {}) {
    const t = num(at) ?? now();
    const day = istDay(t);
    try { if (enforce) sweep(t); } catch (e) { console.error(`[paper-gate] sweep failed: ${e.message}`); }
    const rec = recOf(day);
    const s = rm.status({ scope: 'paper', at: t });
    let open = [];
    try { open = rm.ownOpen({ at: t }); } catch (e) { open = null; }
    return {
      ok: s.ok !== false, day, enforced: enforce, scope: 'paper',
      mode: enforce ? 'ENFORCED on every paper entry (A17)' : 'NOT enforced (PAPER_GATE_ENFORCE=false)',
      fairness: 'first come, first served — decided and recorded in one synchronous call; refusals counted per engine',
      rules: s.rules || null, anyWouldBlock: s.anyWouldBlock, error: s.error || null,
      openGated: open, byEngine: rec.byEngine, refusals: rec.refusals.slice(-50).reverse().map(({ k, ...x }) => x),
      released: rec.released.slice(-50).reverse(), preLimitsExits: rec.preLimitsExits,
      registeredEngines: [...providers.keys()].sort(), exempt: EXEMPT, epoch,
      files: { ledger: path.join(dir, 'ledger'), gate: gateFile(day) },
    };
  }

  /** post-limits stats from the gate ledger: per engine entries / exits / ₹ / wins / losses / unknown */
  function postLimits({ at = null } = {}) {
    const t = num(at) ?? now();
    const recs = rm.ownRecords({ toDay: istDay(t) });
    const entries = recs.flatMap((r) => r.entries);
    const exits = recs.flatMap((r) => r.exits);
    const exitOf = new Map(exits.map((x) => [x.id, x]));
    const by = {};
    const blank = () => ({ entries: 0, open: 0, closed: 0, realizedRs: 0, wins: 0, losses: 0, pnlUnknown: 0, released: 0 });
    for (const e of entries) {
      const b = by[e.source || '?'] = by[e.source || '?'] || blank();
      b.entries++;
      const x = exitOf.get(e.id);
      if (!x) { b.open++; continue; }
      b.closed++;
      if (num(x.pnl) === null) { b.pnlUnknown++; if (/^GONE_FROM_ENGINE/.test(x.reason || '')) b.released++; continue; }
      b.realizedRs = r2(b.realizedRs + num(x.pnl));
      if (x.pnl > 0) b.wins++; else if (x.pnl < 0) b.losses++;
    }
    const tot = blank();
    for (const b of Object.values(by)) for (const k of Object.keys(tot)) tot[k] = r2(tot[k] + b[k]);
    const daysN = new Set(entries.map((e) => istDay(e.at))).size;
    return { since: epoch, days: daysN, byEngine: by, totals: tot, source: 'data/paper-gate/ledger/*.json (gated entries only)',
      note: 'counts start at the first gated entry; a trade with unknown P&L (released slot / exit price unknown) is counted, never as 0' };
  }

  return { tryEnter, exit, register, status, postLimits, sweep, enforce, dir, risk: rm, flush: () => flush(true) };
}

let _default = null;
const dflt = () => (_default || (_default = create()));
module.exports = { create, EXEMPT, default: dflt };
