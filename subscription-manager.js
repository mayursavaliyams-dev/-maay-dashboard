'use strict';
/**
 * subscription-manager.js — the WebSocket option set follows live prices all day (owner order 2026-10-14, docs/260).
 * Generalises reaction-ladder.js to every F&O stock + the 5 indices.
 *
 * EVERY intervalSec (60 s) and at once when an underlying moved ≥ moveTriggerPct (0.5 %) since its last plan:
 *   REQUIRED  ATM (nearest listed strike to the live LTP) ± stockStrikesEachSide (3) for every F&O stock (Dhan master
 *             NSE OPTSTK) and ± indexStrikesEachSide (10) for the indices, CE + PE, current expiry — plus the next expiry
 *             when the current one has ≤ nextExpiryIfDaysLeftLe (2) calendar days left.
 *   BUDGET    perConnection (5,000) × budgetPct (90 %) per connection, minus the ids other modules want. Over it, trim in
 *             the owner's order: remaining stocks ±3 → ±2 → ±1, then the A8 liquid 25, then results-day stocks; indices
 *             never. Still over → the BUDGET REPORT says how many connections it would take. A 2nd connection is opened
 *             only with allowExtraConnections true (default false: report only — the feed holds one connection and one
 *             token via the TokenManager; never a second token).
 *   ADD       required contracts nobody streams → ws-bars.registerOptions (candles + alerts) → the feed subscribes them;
 *             paced: ≤ batchSize (100) per message, ≤ maxMsgPerSec (1).
 *   DROP      ws-bars option contracts of a managed underlying that have been > dropBeyondStrikes (3) strikes outside the
 *             band (or on a non-required expiry) for ≥ dropAfterMin (15) min → ws-bars.unregisterOptions + feed.unwant.
 *             NEVER dropped: open paper positions, contracts with an alert in the last protectAlertMin (30) min, Running
 *             Strikes |runScore| ≥ 7, results-day stocks (reaction window). If the positions or alerts cannot be read,
 *             NOTHING is dropped that tick (fail closed).
 *   SAFETY    dryRun (plan + log only, nothing sent) · killSwitch (nothing at all) · after a feed reconnect the full set is
 *             checked resyncCheckSec later (the feed resends its whole list itself) · P5 alert (alerts-engine dataHealth)
 *             when a connection is > alertConnectionPct full or a required contract stays unsubscribed > 2 min (live only).
 * No order code. No REST call: prices from the feed packets, contracts from the Dhan master (contract-name).
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./data-paths');
const { readJsonSync } = require('./safe-write');

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const IST = 5.5 * 3600e3;
const dayOf = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => Math.floor(((ms + IST) % 864e5) / 60e3);
const BSE_U = new Set(['SENSEX', 'BANKEX']);
/* dhan-feed-pool.js (26-11): a pooled feed has N shards → capacity N × perShardCap; a single feed (or none) → 1 */
const poolN = (F) => (F && F.isPool && Number.isInteger(F.connections) ? Math.max(1, F.connections - (F.disabled ? F.disabled.size : 0)) : 0);
const TIER = { INDEX: 0, RESULTS: 1, A8: 2, PRIO: 3, STOCK: 4 };   // PRIO (kit STEP 4 T2): one-side RUNNING/STARTING, alerted in 30 min, held — trimmed after plain stocks

class SubscriptionManager {
  constructor(o = {}) {
    this.now = o.now || (() => Date.now());
    this.cfgFn = o.cfgFn || (() => readJsonSync(path.join(__dirname, 'config', 'subscriptions.json'), { fallback: null }));
    this.cn = o.cn || require('./contract-name');
    this.indexMeta = o.indexMeta || require('./dhan-connector').INDEX;
    this.feedFn = o.feedFn || (() => { try { return require('./dhan-tick-feed').peek(); } catch (e) { this._err('feed', e); return null; } });
    this.wsBarsFn = o.wsBarsFn || (() => { try { return require('./ema-scanner/ws-bars').peek(); } catch (e) { this._err('ws-bars', e); return null; } });
    this.a8Fn = o.a8Fn || (() => { try { const j = readJsonSync(path.join(__dirname, 'config', 'collect.json'), { fallback: null }); return new Set(((j && j.scope && j.scope.stocks) || []).map(String)); } catch (e) { this._err('a8', e); return new Set(); } });
    this.resultsFn = o.resultsFn || ((day) => { try { const RL = require('./reaction-ladder'); const r = new RL.ReactionLadder({ log: { log() {}, warn() {} } }); return new Set(r.active(day).map((x) => x.symbol)); } catch (e) { this._err('results', e); return null; } });
    /* protection inputs: each returns a Set of 'SYM|TYPE|STRIKE' or null = could not read (→ no drop this tick) */
    this.futKeys = new Set();   // stockFutures (26-11): FUTSTK feed keys this manager asked the feed for (not ws-bars options)
    this.prioFn = o.prioFn || (() => null);   // Set of underlying symbols ranked above plain stocks, or null (unknown → no ranking)
    this.positionsFn = o.positionsFn || null;
    this.alertsFn = o.alertsFn || null;
    this.runningFn = o.runningFn || (() => { try { const L = require('./running-strikes.mount').peek(); if (!L) return new Set(); const rows = (L.latest && L.latest.rows) || []; return new Set(rows.filter((r) => isNum(r.runScore) && Math.abs(r.runScore) >= 7).map((r) => `${r.underlying}|${r.optionType}|${r.strike}`)); } catch (e) { this._err('running', e); return null; } });
    this.emitFn = o.emitFn || ((c) => { try { const E = require('./alerts-engine.mount.js').peek(); return E ? E.emit(c, this.now()) : null; } catch (e) { this._err('alert emit', e); return null; } });
    this.logDir = o.logDir || dataDir('subscriptions', 'SUBSCRIPTIONS_DIR');
    this.log = o.log || console;
    this.anchors = new Map();       // stock → { ltp, at } the price its ladder was last centred on
    this.lastLtp = new Map();       // underlying → ltp at its last plan
    this.beyondSince = new Map();   // ws-bars key → ms first seen outside the band
    this.missingSince = new Map();  // feed key → ms first seen required-but-unsubscribed
    this.queue = [];                // pending add batches (live mode)
    this.events = [];               // { at, kind: 'add'|'drop'|'trim', n, dry } for "last hour"
    this.last = null;               // last plan summary
    this.resync = { lastOpenAt: null, lastCheckAt: null, missing: null };
    this.stats = { plans: 0, planMs: null, triggerMoves: 0, errors: 0, lastError: null, alerts: 0, sentBatches: 0 };
    this._timers = [];
    this.interests = new Map();    // exact contracts from manual paper/watch consumers; no direct feed.want
  }
  _err(where, e) { this.stats.errors++; this.stats.lastError = `${where}: ${String((e && e.message) || e).slice(0, 200)}`; if (this.stats.errors <= 5) this.log.warn(`[subscriptions] ${where}: ${e && e.message}`); }
  cfg() { const c = this.cfgFn(); if (!c) throw new Error('config/subscriptions.json missing'); return c; }

  /** Register a consumer's complete set. Configuration and the existing paced
   * queue still decide whether anything is sent; dry-run never subscribes. */
  setInterests(owner, rows) {
    if (!owner || !Array.isArray(rows) || rows.length > 100) return { ok: false, code: 'BAD_INTERESTS', reason: 'At most 100 exact contracts per consumer' };
    const set = new Map();
    for (const r of rows) {
      if (!r || r.seg !== 'NSE_FNO' || r.kind !== 'STOCK' || !Number.isSafeInteger(r.id) || r.id <= 0 || !r.sym || !['CE','PE'].includes(r.type) || !(r.strike > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(r.expiry)) return { ok: false, code: 'BAD_INTERESTS', reason: 'Invalid stock option identity' };
      set.set(`${r.seg}:${r.id}`, { ...r });
    }
    this.interests.set(owner, set);
    const c = this.cfg(), f = this.feedFn();
    const missing = [...set.keys()].filter((k) => !(f && f.sent && f.sent.has(k)));
    if (!missing.length) return { ok: true, status: 'STREAMING', reason: 'Existing subscriptions reused', missing: [] };
    const code = c.killSwitch ? 'SUBSCRIPTIONS_KILLED' : !c.enabled ? 'SUBSCRIPTIONS_OFF' : c.dryRun !== false ? 'SUBSCRIPTIONS_DRY_RUN' : 'WAIT_SUBSCRIPTION';
    return { ok: false, code, status: 'WAIT', reason: `${code}: ${missing.length} contract(s) await the existing subscription manager; no budget/config change`, missing };
  }

  /* ── inputs ── */
  underlyings() {
    const c = this.cfg();
    const out = [];
    for (const u of c.indices) { const m = this.indexMeta[u]; if (m) out.push({ symbol: u, kind: 'INDEX', ltpKey: `IDX_I:${m.id}`, exch: BSE_U.has(u) ? 'BSE' : 'NSE' }); }
    for (const s of this.cn.foStocks()) out.push({ symbol: s.symbol, kind: 'STOCK', ltpKey: `NSE_EQ:${Number(s.eqSecurityId)}`, exch: 'NSE' });
    return out;
  }
  ltpOf(feed, u) { const q = feed && feed.last ? feed.last.get(u.ltpKey) : null; return q && isNum(q.last_price) && q.last_price > 0 ? q.last_price : null; }
  /** current expiry (+ next when ≤ N calendar days left), only expiries with options on the underlying's exchange */
  _cached(key, fn) {
    const day = key.split('|')[0];
    if (!this._cache || this._cache.day !== day) this._cache = { day, map: new Map() };
    if (!this._cache.map.has(key)) this._cache.map.set(key, fn());
    return this._cache.map.get(key);
  }
  expiriesFor(u, day) { const c = this._pc || this.cfg(); const nm = this._nextMonth(u, c) ? 1 : 0; return this._cached(`${day}|exp|${u.symbol}|${c.nextExpiryIfDaysLeftLe}|${nm}`, () => this._expiriesFor(u, day)); }
  /* nextMonth (26-11, default off): every F&O STOCK also streams the next expiry at ± nextMonth.strikesEachSide */
  _nextMonth(u, c) { return !!(u.kind === 'STOCK' && c.nextMonth && c.nextMonth.enabled === true && Number.isInteger(c.nextMonth.strikesEachSide) && c.nextMonth.strikesEachSide >= 0); }
  _expiriesFor(u, day) {
    const c = this.cfg(); const out = [];
    for (const e of this.cn.expiriesOf(u.symbol)) {
      if (e < day) continue;
      if (!this.cn.contractsOf(u.symbol, e).some((x) => x.exchange === u.exch)) continue;
      out.push(e);
      if (out.length === 1) { const days = (Date.parse(e) - Date.parse(day)) / 864e5; if (days > c.nextExpiryIfDaysLeftLe && !this._nextMonth(u, c)) break; }
      else break;
    }
    return out;
  }

  /* stockFutures (26-11, default off): each F&O STOCK's near-month FUTSTK as a plain feed id (never a ws-bars option) */
  _futures(c) { return !!(c.stockFutures && c.stockFutures.enabled === true && typeof this.cn.futureOf === 'function'); }
  futureFor(u, day) { if (u.kind !== 'STOCK') return null; return this._cached(`${day}|fut|${u.symbol}`, () => { const f = this.cn.futureOf(u.symbol, day); return f && f.securityId ? { seg: 'NSE_FNO', id: Number(f.securityId), sym: u.symbol, type: 'FUT', strike: null, expiry: f.expiry, kind: 'STOCK', fut: true } : null; }); }

  /** the required set for one underlying at ±n: Map feedKey → contract */
  band(u, ltp, n, day, liveLtp = null) {
    const out = new Map(); const bands = [];
    const c = this._pc || this.cfg(); const nm = this._nextMonth(u, c);
    const exps = this.expiriesFor(u, day);
    for (let ei = 0; ei < exps.length; ei++) {
      const exp = exps[ei];
      /* next-month expiry under nextMonth: its own width; a budget trim (n below stockStrikesEachSide) narrows it too */
      const nE = nm && ei > 0 ? (n >= c.stockStrikesEachSide ? c.nextMonth.strikesEachSide : Math.min(n, c.nextMonth.strikesEachSide)) : n;
      const { cs, ks } = this._cached(`${day}|cs|${u.symbol}|${exp}`, () => { const cs0 = this.cn.contractsOf(u.symbol, exp).filter((x) => x.exchange === u.exch); return { cs: cs0, ks: [...new Set(cs0.map((x) => x.strike))].sort((a, b) => a - b) }; });
      if (!ks.length) continue;
      let i = 0; for (let j = 1; j < ks.length; j++) if (Math.abs(ks[j] - ltp) < Math.abs(ks[i] - ltp)) i = j;
      let lo = Math.max(0, i - nE), hi = Math.min(ks.length - 1, i + nE);
      /* RE-CENTRE RULE (ORDER-1845 C): the band stays on the anchored price; the live ATM±1 (T0/T1) is always added */
      if (isNum(liveLtp) && liveLtp !== ltp) { let j = 0; for (let q = 1; q < ks.length; q++) if (Math.abs(ks[q] - liveLtp) < Math.abs(ks[j] - liveLtp)) j = q; lo = Math.min(lo, Math.max(0, j - 1)); hi = Math.max(hi, Math.min(ks.length - 1, j + 1)); }
      bands.push({ expiry: exp, atm: ks[i], strikes: ks, lo: ks[lo], hi: ks[hi], loIdx: lo, hiIdx: hi });
      const want = new Set(ks.slice(lo, hi + 1));
      for (const x of cs) {
        if (!want.has(x.strike)) continue;
        const seg = u.exch === 'BSE' ? 'BSE_FNO' : 'NSE_FNO';
        out.set(`${seg}:${Number(x.securityId)}`, { seg, id: Number(x.securityId), sym: u.symbol, type: x.optionType, strike: x.strike, expiry: exp, kind: u.kind });
      }
    }
    return { set: out, bands };
  }

  /** the whole plan: required set after budget trimming, adds, drops, budget report.
   *  { preview: true } (GET /api/subscriptions/plan, T233) works on copies: last / lastLtp / beyondSince / missingSince / stats stay as they were */
  plan(t = this.now(), { preview = false } = {}) {
    const t0 = Date.now();
    const beyondSince = preview ? new Map(this.beyondSince) : this.beyondSince;
    const missingSince = preview ? new Map(this.missingSince) : this.missingSince;
    const c = this.cfg(); const day = dayOf(t); this._pc = c;   // one config read per plan (band / expiriesFor reuse it)
    const feed = this.feedFn(); const W = this.wsBarsFn();
    const a8 = this.a8Fn() || new Set(); const results = this.resultsFn(day);
    let prio = null; try { prio = this.prioFn(); } catch (e) { this._err('prio', e); prio = null; }
    prio = prio || new Set();
    const us = this.underlyings();
    const per = [];   // { u, ltp, tier, n }
    for (const u of us) {
      const ltp = this.ltpOf(feed, u);
      const tier = u.kind === 'INDEX' ? TIER.INDEX : results && results.has(u.symbol) ? TIER.RESULTS : a8.has(u.symbol) ? TIER.A8 : prio.has(u.symbol) ? TIER.PRIO : TIER.STOCK;
      /* anchor: re-centre a stock ladder at most once per recenterMin (default 5) minutes; indices follow live */
      let anchorLtp = ltp; const rm = isNum(c.recenterMin) ? c.recenterMin : 5;
      if (ltp !== null && u.kind !== 'INDEX' && rm > 0) {
        const an = this.anchors.get(u.symbol);
        if (an && t - an.at < rm * 60e3 && t >= an.at) anchorLtp = an.ltp;
        else if (!preview) this.anchors.set(u.symbol, { ltp, at: t });
      }
      per.push({ u, ltp, anchorLtp, tier, n: u.kind === 'INDEX' ? c.indexStrikesEachSide : c.stockStrikesEachSide });
    }
    const managed = new Set(us.map((x) => x.symbol));
    let useLive = false;
    const futOn = this._futures(c);
    const build = () => { const req = new Map(); const bands = new Map(); if (futOn) for (const p of per) { const fu = this.futureFor(p.u, day); if (fu) req.set(`${fu.seg}:${fu.id}`, { ...fu, tier: p.tier }); } for (const p of per) { if (p.ltp === null) continue; const b = useLive ? this.band(p.u, p.ltp, p.n, day) : this.band(p.u, p.anchorLtp, p.n, day, p.ltp); bands.set(p.u.symbol, b.bands); for (const [k, v] of b.set) req.set(k, { ...v, tier: p.tier }); } return { req, bands }; };
    /* ids other modules want (not ws-bars options of a managed underlying) — they share the connection */
    const wanted = feed && feed.wanted ? feed.wanted : new Map();
    const ownKeys = new Set();
    if (W && W.opts) for (const o of W.opts.values()) if (managed.has(o.meta && o.meta.sym)) ownKeys.add(`${o.seg}:${o.id}`);
    for (const k of this.futKeys) ownKeys.add(k);   // our own futures are not another module's ids
    const other = [...wanted.keys()].filter((k) => !ownKeys.has(k)).length;
    const perConn = Math.floor((c.perConnection * c.budgetPct) / 100);
    const conns = poolN(feed) || (c.allowExtraConnections ? c.maxConnections : 1);
    const budget = perConn * conns - other;
    let { req, bands } = build();
    if (req.size > budget && per.some((p) => p.anchorLtp !== p.ltp)) { useLive = true; ({ req, bands } = build()); }   // pressure: the live centre wins (T1 never starved)
    const trims = [];
    for (const tier of [TIER.STOCK, TIER.PRIO, TIER.A8, TIER.RESULTS]) {
      for (const n of [2, 1]) {
        if (req.size <= budget) break;
        const before = req.size;
        for (const p of per) if (p.tier === tier && p.n > n) p.n = n;
        ({ req, bands } = build());
        if (before - req.size > 0) trims.push({ tier: Object.keys(TIER).find((k) => TIER[k] === tier), to: n, removed: before - req.size });
      }
    }
    // Manual paper interests never expand the budget or create a connection.
    // Existing streams are always protected, even when new interests cannot fit.
    const interestKeys = new Set(), interestDenied = [];
    const actualCap = Math.min(perConn, c.perConnection) * (poolN(feed) || 1); // one connection, or every active pool shard
    let extra = 0;
    for (const set of this.interests.values()) for (const [k, v] of set) {
      interestKeys.add(k);
      if (req.has(k)) continue;
      if (wanted.has(k)) { req.set(k, { ...v, tier: TIER.STOCK }); continue; }
      if (req.size >= budget || wanted.size + extra >= actualCap) { interestDenied.push(k); continue; }
      req.set(k, { ...v, tier: TIER.STOCK }); extra++;
    }
    const over = req.size > budget;
    const needConnections = Math.ceil((other + req.size) / perConn);
    /* adds: required, nobody streams it */
    const atmOf = new Map(); for (const [sym, bs] of bands) for (const b of bs) atmOf.set(`${sym}|${b.expiry}`, b);
    const rankAdd = (v) => { if (v.fut) return v.tier === undefined ? 9 : v.tier; const b = atmOf.get(`${v.sym}|${v.expiry}`); const i = b ? b.strikes.indexOf(v.strike) : -1; const atmI = b ? b.strikes.indexOf(b.atm) : -1; return (i < 0 || atmI < 0 ? 99 : Math.abs(i - atmI)) * 10 + (v.tier === undefined ? 9 : v.tier); };
    const adds = [...req.entries()].filter(([k]) => !wanted.has(k)).map(([k, v]) => ({ key: k, ...v })).sort((a, b) => rankAdd(a) - rankAdd(b));
    /* drops: ws-bars options of managed underlyings outside the band */
    const prot = this.protection(day, results);
    /* BUDGET PRESSURE (kit STEP 4: T1 = ATM±1 is never starved): once stocks were trimmed, every own option outside the
       trimmed band is a drop candidate at once (no 3-strike / 15-min grace) — protected contracts stay as before. */
    const pressure = trims.length > 0;
    const dropCandidates = []; const drops = [];
    if (W && W.opts) {
      for (const o of W.opts.values()) {
        const sym = o.meta && o.meta.sym; if (!managed.has(sym)) continue;
        const fk = `${o.seg}:${o.id}`;
        if (req.has(fk)) { beyondSince.delete(o.key); continue; }
        const b = (bands.get(sym) || []).find((x) => x.expiry === o.meta.expiry) || ((bands.get(sym) || [])[0] && !o.meta.expiry ? bands.get(sym)[0] : null);
        let dist = Infinity;
        if (b) { const ix = b.strikes.indexOf(o.meta.strike); if (ix >= 0) dist = ix < b.loIdx ? b.loIdx - ix : ix > b.hiIdx ? ix - b.hiIdx : 0; }
        if (!(dist > (pressure ? 0 : c.dropBeyondStrikes))) { beyondSince.delete(o.key); continue; }
        if (!beyondSince.has(o.key)) beyondSince.set(o.key, t);
        const age = (t - beyondSince.get(o.key)) / 60e3;
        const pk = `${sym}|${o.meta.type}|${o.meta.strike}`;
        const why = interestKeys.has(fk) ? 'manual paper/watch interest' : prot.unknown ? `protection unknown (${prot.unknown}) — no drop this tick` : prot.symbols.has(sym) ? 'results-day stock' : prot.positions.has(pk) ? 'open paper position' : prot.alerts.has(pk) ? 'active alert' : prot.running.has(pk) ? 'running strike' : null;
        const row = { key: o.key, feedKey: fk, seg: o.seg, id: o.id, sym, type: o.meta.type, strike: o.meta.strike, expiry: o.meta.expiry || null, beyondStrikes: dist === Infinity ? 'expiry not required' : dist, ageMin: Math.round(age * 10) / 10, protectedBy: why };
        dropCandidates.push(row);
        if ((pressure || age >= c.dropAfterMin) && !why) drops.push(row);
      }
    }
    for (const k of [...beyondSince.keys()]) if (!W || !W.opts || !W.opts.has(k)) beyondSince.delete(k);
    const futDrops = [...this.futKeys].filter((k) => !req.has(k));   // stockFutures off / contract rolled → unwant (no grace: not an option band)
    /* required-but-unsubscribed age (feed.sent = actually subscribed on the open connection) */
    const sent = feed && feed.sent ? feed.sent : new Set();
    for (const k of req.keys()) { if (sent.has(k)) missingSince.delete(k); else if (!missingSince.has(k)) missingSince.set(k, t); }
    for (const k of [...missingSince.keys()]) if (!req.has(k)) missingSince.delete(k);
    const oldestMissingMin = missingSince.size ? Math.round(((t - Math.min(...missingSince.values())) / 60e3) * 10) / 10 : 0;
    if (!preview) { for (const p of per) if (p.ltp !== null) this.lastLtp.set(p.u.symbol, p.ltp); this.stats.plans++; this.stats.planMs = Date.now() - t0; }
    const summary = {
      at: new Date(t).toISOString(), day, required: req.size, adds: adds.length, drops: drops.length, dropCandidates: dropCandidates.length,
      noPrice: per.filter((p) => p.ltp === null).map((p) => p.u.symbol),
      budget: { perConnection: c.perConnection, budgetPct: c.budgetPct, perConnBudget: perConn, connectionsAllowed: conns, otherIds: other, available: budget, required: req.size, over, needConnections,
        report: over ? `required ${req.size} + other ${other} need ${needConnections} connection(s) of ${perConn}; ${c.allowExtraConnections ? `allowed up to ${c.maxConnections}` : 'extra connections are OFF (allowExtraConnections false) — owner decision after this report'}` : null },
      trims, missingRequired: missingSince.size, oldestMissingMin,
      futures: { enabled: futOn, required: [...req.values()].filter((v) => v.fut).length, held: this.futKeys.size, toDrop: futDrops.length },
      manualInterests: interestKeys.size, manualInterestDenied: interestDenied,
      protection: { positions: prot.positions.size, alerts: prot.alerts.size, running: prot.running.size, resultsDay: prot.symbols.size, unknown: prot.unknown },
      ...(preview ? { preview: true } : {}),
    };
    if (!preview) this.last = summary;
    return { req, adds, drops, dropCandidates, trims, summary, futDrops };
  }

  protection(day, results) {
    const pick = (fn, name) => { if (!fn) return { set: new Set(), unknown: `${name} reader not wired` }; try { const s = fn(day); return s === null ? { set: new Set(), unknown: `${name} unreadable` } : { set: s, unknown: null }; } catch (e) { this._err(name, e); return { set: new Set(), unknown: `${name}: ${e.message}` }; } };
    const p = pick(this.positionsFn, 'positions'), a = pick(this.alertsFn, 'alerts'), r = pick(this.runningFn, 'running strikes');
    return { positions: p.set, alerts: a.set, running: r.set, symbols: results || new Set(), unknown: p.unknown || a.unknown || r.unknown || (results === null ? 'results-day list unreadable' : null) };
  }

  /** one tick: plan, then log (dry-run) or apply (live); alerts */
  tick(t = this.now(), why = 'interval') {
    const c = this.cfg();
    if (c.killSwitch) { this.last = { at: new Date(t).toISOString(), killSwitch: true }; return null; }
    if (!c.enabled) return null;
    const P = this.plan(t);
    const dry = c.dryRun !== false;
    const rec = (kind, rows) => { if (!rows.length) return; this.events.push({ at: t, kind, n: rows.length, dry }); this._log({ at: new Date(t).toISOString(), why, dry, kind, n: rows.length, rows: rows.slice(0, 400).map((r) => ({ sym: r.sym, type: r.type, strike: r.strike, expiry: r.expiry, key: r.feedKey || r.key, ...(r.protectedBy !== undefined ? { beyond: r.beyondStrikes, ageMin: r.ageMin } : {}) })) }); };
    rec('add', P.adds); rec('drop', P.drops);
    if (P.trims.length) { this.events.push({ at: t, kind: 'trim', n: P.trims.reduce((s, x) => s + x.removed, 0), dry }); this._log({ at: new Date(t).toISOString(), why, dry, kind: 'trim', trims: P.trims, budget: P.summary.budget }); }
    if (!dry) this.apply(P, t);
    this.events = this.events.filter((e) => t - e.at <= 3600e3);
    this.alerts(t, dry);
    return P;
  }

  /** live mode: queue adds (paced by flush), drop now (ws-bars first, then the feed) */
  apply(P, t) {
    const c = this.cfg(); const W = this.wsBarsFn(); const F = this.feedFn();
    if (!W) return;
    const pendingKeys = new Set(this.queue.flat().map((x) => x.key));
    const fresh = P.adds.filter((a) => !pendingKeys.has(a.key));
    for (let i = 0; i < fresh.length; i += c.batchSize) this.queue.push(fresh.slice(i, i + c.batchSize));
    if (P.drops.length) {
      const removed = W.unregisterOptions(P.drops.map((d) => d.key));
      const bySeg = new Map(); for (const r of removed) { if (!bySeg.has(r.seg)) bySeg.set(r.seg, []); bySeg.get(r.seg).push(r.id); }
      if (F && typeof F.unwant === 'function') for (const [seg, ids] of bySeg) for (let i = 0; i < ids.length; i += c.batchSize) F.unwant(seg, ids.slice(i, i + c.batchSize));
      for (const d of P.drops) this.beyondSince.delete(d.key);
    }
    if (P.futDrops && P.futDrops.length && F && typeof F.unwant === 'function') {
      const ids = P.futDrops.map((k) => Number(k.split(':')[1]));
      for (let i = 0; i < ids.length; i += c.batchSize) F.unwant('NSE_FNO', ids.slice(i, i + c.batchSize));
      for (const k of P.futDrops) this.futKeys.delete(k);
    }
  }
  /** one paced batch (timer every 1000 / maxMsgPerSec ms) → ws-bars → the feed subscribes it */
  flush() {
    const c = this.cfg();
    if (!c.enabled || c.killSwitch || c.dryRun !== false) return 0;
    const W = this.wsBarsFn(); if (!W || !this.queue.length) return 0;
    const batch0 = this.queue.shift();
    const F = this.feedFn();
    // A queued add must still fit when sent; subscriptions may have changed
    // since the plan. This never raises the connection/budget configuration.
    const cap = Math.min(c.perConnection, Math.floor(c.perConnection * c.budgetPct / 100)) * (poolN(F) || 1);
    let slots = Math.max(0, cap - (F && F.wanted ? F.wanted.size : cap));
    const batch1 = batch0.filter((a) => F && F.wanted && F.wanted.has(a.key) || slots-- > 0);
    /* stockFutures: a FUTSTK is a plain feed id (F.want), never registered into ws-bars as an option */
    const futs = batch1.filter((a) => a.fut), batch = batch1.filter((a) => !a.fut);
    if (futs.length && F && typeof F.want === 'function') { try { F.want('NSE_FNO', futs.map((a) => a.id)); for (const a of futs) this.futKeys.add(a.key); } catch (e) { this._err('want futures', e); } }
    if (!batch.length) { this.stats.sentBatches++; return futs.length; }
    const list = batch.map((a) => ({ key: a.kind === 'INDEX' && a.expiry === this._idxExpiry(a.sym) ? `${a.sym}|${a.type}|${a.strike}` : `${a.sym}|${a.type}|${a.strike}|${a.expiry}`, seg: a.seg, id: a.id, sym: a.sym, type: a.type, strike: a.strike, expiry: a.expiry, src: a.kind === 'INDEX' ? 'INDEX' : 'STOCK' }));
    let n = 0; try { n = W.registerOptions(list); } catch (e) { this._err('registerOptions', e); }
    this.stats.sentBatches++;
    return n;
  }
  _idxExpiry(sym) { const W = this.wsBarsFn(); return W && W.index && W.index.expiry ? W.index.expiry[sym] || null : null; }

  alerts(t, dry) {
    const c = this.cfg(); const F = this.feedFn();
    const shards = poolN(F) && typeof F.status === 'function' ? (F.status(t).shards || []).filter((x) => !x.disabled) : null;
    const fullest = shards && shards.length ? shards.reduce((a, b) => (b.wanted > a.wanted ? b : a)) : null;
    const count = fullest ? fullest.wanted : F && F.wanted ? F.wanted.size : 0;
    const connName = fullest ? `connection ${fullest.id}` : 'connection 1';
    const pct = Math.round((count / c.perConnection) * 1000) / 10;
    const fire = (title, detail, key) => {
      if (dry) return;
      const cand = { rule: 'dataHealth', title, subject: 'WebSocket subscriptions', critical: true, onceKey: `subs|${key}|${dayOf(t)}|${Math.floor(minOf(t) / 30)}`, fields: { extra2: [detail] }, gu: detail };
      const a = this.emitFn(cand); if (a) this.stats.alerts++;
    };
    if (pct > c.alertConnectionPct) fire(`WS connection ${pct}% full`, `${connName}: ${count} of ${c.perConnection} instruments (alert line ${c.alertConnectionPct} %)`, 'conn');
    if (this.last && this.last.oldestMissingMin > c.alertRequiredMissingMin) fire(`${this.last.missingRequired} required contracts unsubscribed`, `oldest unsubscribed for ${this.last.oldestMissingMin} min (line ${c.alertRequiredMissingMin} min)`, 'missing');
  }

  _log(row) {
    try { fs.mkdirSync(this.logDir, { recursive: true }); fs.appendFileSync(path.join(this.logDir, `${dayOf(this.now())}-plan.jsonl`), JSON.stringify(row) + '\n'); }
    catch (e) { this._err('plan log', e); }
  }

  /** after a feed (re)connect: the feed resends its whole list itself; check it resyncCheckSec later */
  onFeedOpen() {
    const c = this.cfg(); this.resync.lastOpenAt = new Date(this.now()).toISOString();
    const tm = setTimeout(() => this.checkResync(), c.resyncCheckSec * 1000); if (tm.unref) tm.unref();
  }
  checkResync() {
    const F = this.feedFn(); const wanted = F && F.wanted ? [...F.wanted.keys()] : []; const sent = F && F.sent ? F.sent : new Set();
    const missing = wanted.filter((k) => !sent.has(k)).length;
    this.resync = { ...this.resync, lastCheckAt: new Date(this.now()).toISOString(), missing, wanted: wanted.length };
    return this.resync;
  }

  /** move trigger: any underlying moved ≥ moveTriggerPct since its last plan */
  moved() {
    const c = this.cfg(); const F = this.feedFn();
    for (const u of this.underlyings()) { const p = this.ltpOf(F, u), q = this.lastLtp.get(u.symbol); if (p && q && Math.abs(p / q - 1) * 100 >= c.moveTriggerPct) return u.symbol; }
    return null;
  }
  start() {
    const c = this.cfg();
    const market = (t) => { const m = minOf(t); const wd = new Date(t + IST).getUTCDay(); return wd >= 1 && wd <= 5 && m >= 9 * 60 + 15 && m <= 15 * 60 + 30; };
    let lastPlanAt = 0;
    /* the feed is created lazily (first quote of the day): hook its 'open' event as soon as it exists, once per feed object */
    const hook = () => { const F = this.feedFn(); if (F && F !== this._hooked && typeof F.on === 'function') { F.on('open', () => this.onFeedOpen()); this._hooked = F; } };
    const loop = () => { hook(); const t = this.now(); if (!market(t)) return; try { const mv = t - lastPlanAt >= c.intervalSec * 1000 ? 'interval' : this.moved() ? 'move' : null; if (mv) { if (mv === 'move') this.stats.triggerMoves++; lastPlanAt = t; this.tick(t, mv); } } catch (e) { this._err('tick', e); } };
    this._timers.push(setInterval(loop, c.moveCheckSec * 1000), setInterval(() => { try { this.flush(); } catch (e) { this._err('flush', e); } }, Math.ceil(1000 / c.maxMsgPerSec)));
    for (const tm of this._timers) if (tm.unref) tm.unref();
    hook();
  }
  stop() { for (const tm of this._timers) clearInterval(tm); this._timers = []; }

  status() {
    let c = {}; try { c = this.cfg(); } catch (e) { c = { error: e.message }; }
    const F = this.feedFn(); const count = F && F.wanted ? F.wanted.size : null;
    const t = this.now(); const hour = this.events.filter((e) => t - e.at <= 3600e3);
    const sum = (k) => hour.filter((e) => e.kind === k).reduce((s, e) => s + e.n, 0);
    return { ok: true, mode: { enabled: !!c.enabled, dryRun: c.dryRun !== false, killSwitch: !!c.killSwitch },
      connections: poolN(F) && typeof F.status === 'function'
        ? (F.status(t).shards || []).map((x) => ({ id: x.id, count: x.wanted, cap: c.perConnection, pct: Math.round((x.wanted / c.perConnection) * 1000) / 10, subscribed: x.sent, open: x.open, disabled: x.disabled }))
        : [{ id: 1, count, cap: c.perConnection, pct: count === null ? null : Math.round((count / c.perConnection) * 1000) / 10, subscribed: F && F.sent ? F.sent.size : null }],
      pool: poolN(F) && typeof F.status === 'function' ? F.status(t).pool : null,
      lastHour: { adds: sum('add'), drops: sum('drop'), trims: sum('trim'), dryRun: c.dryRun !== false }, lastResync: this.resync, plan: this.last, queue: this.queue.length, stats: { ...this.stats } };
  }
}

module.exports = { SubscriptionManager, TIER };
