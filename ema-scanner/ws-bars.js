'use strict';
/**
 * ema-scanner/ws-bars — the Dhan WebSocket trades → the scanner's CandleBuilders (T83 / T84, owner order 2026-10-12).
 *
 * WHY
 *   T83: an ema-cross stock alert fired ~3 min after its 5-min candle closed (p90 4.6 min, 2026-10-12): the scanner's FINAL
 *        door waits for Dhan's REST 1-min bars, read in a paced sweep. Owner: fire ≤ 30 s after the close (target ≤ 5 s),
 *        from a candle built from the live WebSocket trades and closed at the boundary + close_grace_ms (1.5 s).
 *   T84: option alerts (multiplier milestones, 2X / 5X candidates) priced options from 1-minute SAMPLES (blast-watch) and
 *        REST chain polls. Owner: 1-min and 5-min option candles from the WebSocket trades, same no-repaint rule.
 *
 * WHAT THIS FILE IS — a ROUTER, not a second candle implementation. Every bar is built, sealed, answered and reconciled by
 * ema-scanner/candles.js CandleBuilder (wsTick / wsFinal / wsAdvance / wsReconcile). This file
 *   · listens to the ONE process-wide Dhan feed (dhan-tick-feed.js 'tick' / 'close'), and hands each packet to the builder of
 *     its id: the scanner's own builders for stocks + indices (registerUnderlying), one builder per option contract
 *     (registerOptions: ema-cross's stock ladder ATM ±3; ensureIndexLadder: NIFTY / BANKNIFTY / SENSEX ATM ± ws.indexStrikesEachSide);
 *   · keeps the option ids subscribed (feed.want) under the budget: never above ws.budgetPct of ws.perConnection on the live
 *     feed, and never when option-config's wsEstimate is over its 90 % line — refused ids are counted and reported;
 *   · breaks every builder's coverage when the feed closes or goes silent for ws.staleMs (those bars go to the REST door);
 *   · at every minute + grace: advances each option builder's FINAL 1-min and 5-min answers into day series (closes, volume,
 *     untraded minutes) for alerts-engine, and appends the FINAL 1-min bars to <dir>/<day>-1m.jsonl.gz (lock holder only);
 *   · reconciles after the close: stock builders against their own REST minutes, ema-cross's ladder contracts against the
 *     evening cache rows ema-cross already reads (reconcileKey), index options with one governed REST read each after 15:35.
 * No order code. No REST call during the session.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const C = require('./candles');
const SESSION = require('./session');

const MIN = 60e3;
const LIVE = { current: null };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const pct = (arr, q) => { if (!arr.length) return null; const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };

class WsBars {
  constructor({ cfg, now, dir = null, writer = false, feed, estimate, calendar, timer = false } = {}) {
    this.cfg = cfg;
    this.now = now || (() => Date.now());
    this.dir = dir;
    this.writer = !!writer;
    this.feedFn = feed || (() => { try { return require('../dhan-tick-feed').peek(); } catch (e) { this._err('feed', e); return null; } });
    /* before the open nobody may have asked the connector for a quote yet, so the process-wide feed may not exist: it is
       created here (the connector hands it its token provider on its first quote; until then it retries every 60 s) */
    this.ensureFeed = feed ? () => null : () => { try { return require('../dhan-tick-feed').shared(); } catch (e) { this._err('feed create', e); return null; } };
    this.estimateFn = estimate || (() => { const OC = require('../option-config.js'); return OC.wsEstimate(OC.load()); });
    this.cal = calendar !== undefined ? calendar : (() => { try { return require('../market-calendar'); } catch (e) { this._err('market-calendar', e); return null; } })();
    this.routes = new Map();          // 'SEG:id' → { builder, key, kind: 'STOCK'|'INDEX'|'OPTION', seg, id }
    this.opts = new Map();            // option key → { key, builder, meta, seg, id }
    this.attached = null;
    /* the feed calls this synchronously inside its packet loop: a throw here would drop the rest of that socket frame */
    this._onTick = (k, q) => { try { this.onPacket(k, q); } catch (e) { this._err('packet', e); } };
    /* dhan-feed-pool.js: a shard close carries { shard, keys } → only that shard's candles break; the single feed's
       'close' has no argument → every candle breaks, exactly as before */
    this._onClose = (info) => (info && info.keys && typeof info.keys.has === 'function' ? this.breakKeys(info.keys, `feed shard ${info.shard} closed`) : this.breakAll('feed closed'));
    this.day = null;
    this.series = new Map();          // option key → { p, v, st, lastM } (FINAL 1-min closes; st 1 traded, 2 untraded)
    this.subs = { lastWantAt: 0, wanted: 0, refused: 0, reason: null, indexRefused: null };
    this.index = { day: null, built: false, reason: null, legs: 0, expiry: {} };
    this.rec = { day: null, underlyings: null, options: new Map(), indexQueue: null, indexDone: 0, indexFailed: 0 };
    this.stats = { packets: 0, routed: 0, unrouted: 0, noLtt: 0, results: {}, breaks: 0, lastBreak: null, minuteJobs: 0, minuteMs: null, written: 0, lateLogged: 0, errors: 0, lastError: null };
    this.brokenAt = null;
    this._late = [];
    this._timer = null;
    if (timer) this._arm();
  }

  _err(where, e) { this.stats.errors++; this.stats.lastError = `${where}: ${String((e && e.message) || e).slice(0, 160)}`; }
  _dayOf(ms) { return C.istParts(ms, this.cfg).day; }
  _minOf(ms) { return C.istParts(ms, this.cfg).minOfDay; }
  _trading(day) {
    try { return SESSION.forDay(day, this.cfg, this.cal).tradingDay; } catch (e) { this._err('holiday', e); return false; }
  }
  graceMs() { return this.cfg.candles.wsCloseGraceMs; }

  /* ── registration ── */
  _route(seg, id, entry) {
    const k = `${String(seg).toUpperCase()}:${Number(id)}`;
    if (!Number.isFinite(Number(id))) return null;
    this.routes.set(k, { ...entry, seg: String(seg).toUpperCase(), id: Number(id) });
    return k;
  }
  /** A stock / index the scanner already builds: its WebSocket trades go into the SAME builder (its WS layer). */
  registerUnderlying(seg, id, builder, { symbol, kind } = {}) {
    if (!builder || typeof builder.wsTick !== 'function') return null;
    builder.segment = ['SENSEX', 'BANKEX'].includes(String(symbol).toUpperCase()) ? 'BSE_INDEX' : String(seg).toUpperCase();
    return this._route(seg, id, { builder, key: symbol, kind: kind === 'index' ? 'INDEX' : 'STOCK' });
  }
  /** Option contracts: [{ key, seg, id, sym, type, strike, expiry, src: 'STOCK'|'INDEX' }]. One builder each, kept for the day. */
  registerOptions(list, { replace = null } = {}) {
    let added = 0;
    if (replace) {                                          // the day's set for that source: contracts not in it are dropped
      const keep = new Set((list || []).map((o) => o && o.key));
      for (const [k, o] of this.opts) if (o.meta.src === replace && !keep.has(k)) { this.opts.delete(k); this.routes.delete(`${o.seg}:${o.id}`); this.series.delete(k); }
    }
    for (const o of list || []) {
      if (!o || !o.key || !Number.isFinite(Number(o.id)) || !o.seg) continue;
      const have = this.opts.get(o.key);
      if (have && have.id === Number(o.id)) continue;
      const builder = new C.CandleBuilder(this.cfg, o.key, o.seg, this.cal);
      builder.wsCache = false;                              // ~3,100 contracts × 450 slots a day: answers rebuilt from sealed minutes, not kept
      builder.onLate = (e) => this.late(o.key, e);
      const meta = { sym: o.sym, type: o.type, strike: o.strike, expiry: o.expiry || null, src: o.src || 'STOCK' };
      if (have) this.routes.delete(`${have.seg}:${have.id}`);
      this.opts.set(o.key, { key: o.key, builder, meta, seg: String(o.seg).toUpperCase(), id: Number(o.id) });
      this._route(o.seg, o.id, { builder, key: o.key, kind: 'OPTION' });
      added++;
    }
    if (added) this.subs.lastWantAt = 0;                   // subscribe the new ids on the next tick
    return added;
  }

  /** subscription-manager (docs/260): stop building these option contracts (routes + builders + today's series).
      → [{ seg, id }] of the removed ones, for the caller to unwant on the feed. */
  unregisterOptions(keys) {
    const out = [];
    for (const k of keys || []) {
      const o = this.opts.get(k); if (!o) continue;
      this.opts.delete(k); this.routes.delete(`${o.seg}:${o.id}`); this.series.delete(k);
      out.push({ seg: o.seg, id: o.id });
    }
    return out;
  }

  /* ── the feed ── */
  attach() {
    const f = this.feedFn();
    if (!f || f === this.attached || typeof f.on !== 'function') return !!f;
    if (this.attached && typeof this.attached.removeListener === 'function') { this.attached.removeListener('tick', this._onTick); this.attached.removeListener('close', this._onClose); }
    f.on('tick', this._onTick); f.on('close', this._onClose);
    this.attached = f;
    return true;
  }
  feedAt() { const f = this.attached; return f && isNum(f.lastMsgAt) && f.lastMsgAt > 0 ? f.lastMsgAt : (this.lastMsgAt || null); }
  /** one price packet from dhan-tick-feed ('tick', key 'SEG:id', the feed's quote object) */
  onPacket(k, q) {
    this.stats.packets++;
    const recv = q && isNum(q.at) ? q.at : this.now();
    this.lastMsgAt = recv;
    const r = this.routes.get(k);
    if (!r) { this.stats.unrouted++; return null; }
    const exch = C.lttMs(q.ltt, recv);
    if (exch === null) { this.stats.noLtt++; return null; }
    this.stats.routed++;
    const res = r.builder.wsTick({ exch, recv, ltp: q.last_price, cum: r.kind === 'INDEX' ? null : q.volume });
    this.stats.results[res] = (this.stats.results[res] || 0) + 1;
    return res;
  }
  breakKeys(keys, why) {
    const at = this.now(); let n = 0;
    for (const [k, r] of this.routes) if (keys.has(k)) { r.builder.wsBreak(at, why); n++; }
    if (n) { this.stats.breaks++; this.stats.lastBreak = { at: new Date(at).toISOString(), why, keys: n }; }
    return n;
  }
  breakAll(why) {
    const at = this.now();
    for (const r of this.routes.values()) r.builder.wsBreak(at, why);
    this.stats.breaks++; this.stats.lastBreak = { at: new Date(at).toISOString(), why };
  }
  /** keep every registered id subscribed — the budget is checked against the live feed and option-config's estimate */
  want(t) {
    const f = this.attached;
    if (!f || typeof f.want !== 'function') return;
    if (t - this.subs.lastWantAt < this.cfg.ws.wantEverySec * 1000) return;
    this.subs.lastWantAt = t;
    const limit = Math.floor((this.cfg.ws.perConnection * this.cfg.ws.budgetPct) / 100);
    let est = null; try { est = this.estimateFn(); } catch (e) { this._err('wsEstimate', e); }
    const indexOk = !(est && est.over);
    this.subs.indexRefused = indexOk ? null : `option-config wsEstimate ${est.count} is over its ${est.refusePct}% line (${est.limit}) — index options not subscribed`;
    const cur = f.wanted && typeof f.wanted.has === 'function' ? f.wanted : new Map();
    let n = cur.size, refused = 0;
    const bySeg = new Map();
    /* the stocks / indices first (subscribed BEFORE the open, so their first packet — the baseline — comes before 09:15 and the
       09:15 bar is covered), then the stock ladder, then the index options */
    const under = [...this.routes.values()].filter((r) => r.kind !== 'OPTION').map((r) => ({ seg: r.seg, sessionSegment:r.builder?.segment || r.seg, id: r.id, meta: { src: 'UNDERLYING' } }));
    const order = under.concat([...this.opts.values()].sort((a, b) => (a.meta.src === 'STOCK' ? 0 : 1) - (b.meta.src === 'STOCK' ? 0 : 1)));
    for (const o of order) {
      if (!SESSION.forDay(this._dayOf(t), this.cfg, this.cal, o.sessionSegment || o.seg).tradingDay) continue;
      if (o.meta.src === 'INDEX' && !indexOk) { refused++; continue; }
      const k = `${o.seg}:${o.id}`;
      if (!cur.has(k)) { if (n + 1 > limit) { refused++; continue; } n++; }
      if (!bySeg.has(o.seg)) bySeg.set(o.seg, []);
      bySeg.get(o.seg).push(o.id);
    }
    for (const [seg, ids] of bySeg) { try { f.want(seg, ids); } catch (e) { this._err('want', e); } }
    this.subs.wanted = n; this.subs.refused = refused;
    this.subs.reason = refused ? `${refused} id(s) not subscribed: ${n} of the ${limit} allowed (${this.cfg.ws.budgetPct}% of ${this.cfg.ws.perConnection})${this.subs.indexRefused ? ' · ' + this.subs.indexRefused : ''}` : null;
  }

  /* ── the index option ladder (T84): ATM ± n for each of ws.indexOptions, fixed for the day ── */
  ensureIndexLadder(t, { hist, spotOf }) {
    const day = this._dayOf(t);
    if (this.index.day === day && this.index.built) return this.index;
    if (!hist || typeof hist.strikes !== 'function' || typeof hist.resolveOption !== 'function') { this.index = { day, built: false, reason: 'no contract master reader', legs: 0, expiry: {} }; return this.index; }
    const n = this.cfg.ws.indexStrikesEachSide, list = [], why = [], expiry = {};
    let prob = null; try { prob = require('../alerts-prob.js'); } catch (e) { this._err('alerts-prob', e); }
    for (const inst of this.cfg.ws.indexOptions) {
      if (SESSION.forDay(day, this.cfg, this.cal).special && ['SENSEX', 'BANKEX'].includes(inst)) { why.push(`${inst}: BSE special session not verified`); continue; }
      const spot = spotOf ? spotOf(inst) : null;
      if (!isNum(spot)) { why.push(`${inst}: no spot yet`); continue; }
      const listed = (typeof hist.expiries === 'function' ? hist.expiries(inst) : []).filter((e) => e >= day).sort();
      let exp = null; try { exp = prob ? prob.indexExpiry(inst, day, this.cal) : null; } catch (e) { this._err('indexExpiry', e); }
      if (!exp || !listed.includes(exp)) exp = listed[0] || null;
      if (!exp) { why.push(`${inst}: no listed expiry`); continue; }
      const ks = hist.strikes(inst, exp);
      if (!ks.length) { why.push(`${inst}: no listed strike`); continue; }
      let i = 0; for (let j = 1; j < ks.length; j++) if (Math.abs(ks[j] - spot) < Math.abs(ks[i] - spot)) i = j;
      expiry[inst] = exp;
      for (const k of ks.slice(Math.max(0, i - n), i + n + 1)) for (const type of ['CE', 'PE']) {
        const o = hist.resolveOption(inst, { expiry: exp, strike: k, type });
        if (!o || !o.securityId) { why.push(`${inst} ${k} ${type}: not in the contract master`); continue; }
        list.push({ key: `${inst}|${type}|${k}`, seg: o.segment, id: o.securityId, sym: inst, type, strike: k, expiry: exp, src: 'INDEX' });
      }
    }
    const missingSpot = why.some((w) => /no spot/.test(w));
    if (list.length) this.registerOptions(list, { replace: 'INDEX' });
    this.index = { day, built: !missingSpot && list.length > 0, reason: why.length ? why.slice(0, 10).join(' · ') : null, legs: list.length, expiry, at: new Date(t).toISOString() };
    return this.index;
  }

  /* ── the minute job: FINAL 1-min / 5-min option answers → day series + the 1m file ── */
  _newDay(day) {
    this.day = day; this.series = new Map(); this._late = [];
    if (this.index.day !== day) this.index = { day: null, built: false, reason: null, legs: 0, expiry: {} };
  }
  closeMinute(t = this.now()) {
    const day = this._dayOf(t);
    if (this.day !== day) this._newDay(day);
    const t0 = Date.now();
    const span = SESSION.forDay(day, this.cfg, this.cal);
    if (!span.tradingDay || this._minOf(t) < span.openMin) return;
    const open = Math.min(this.cfg._derived.openMin, span.openMin), N = Math.max(this.cfg._derived.closeMin, span.closeMin) - open + 1;
    const feedAt = this.feedAt();
    const lines = new Map();                                   // slot t → { bars, untraded, uncovered }
    for (const o of this.opts.values()) {
      const got = o.builder.wsAdvance(1, t, { feedAt });
      if (got.length) {
        let s = this.series.get(o.key);
        if (!s) { s = { p: new Float64Array(N).fill(NaN), v: new Float64Array(N).fill(NaN), st: new Uint8Array(N), lastM: null }; this.series.set(o.key, s); }
        for (const r of got) {
          const i = this._minOf(r.t) - open; if (i < 0 || i >= N) continue;
          let L = lines.get(r.t); if (!L) { L = { bars: {}, untraded: 0, uncovered: 0 }; lines.set(r.t, L); }
          if (r.state === 'FINAL') { s.p[i] = r.bar.c; s.v[i] = isNum(r.bar.v) ? r.bar.v : NaN; s.st[i] = 1; s.lastM = open + i; L.bars[o.key] = [r.bar.o, r.bar.h, r.bar.l, r.bar.c, r.bar.v ?? null, r.bar.ticks]; }
          else if (r.state === 'NO_TRADE') { s.st[i] = 2; s.lastM = open + i; L.untraded++; }
          else L.uncovered++;
        }
      }
      /* the 5-min bars are not stored: optionBars(key, 5) answers them on demand from the same sealed minutes */
    }
    this.stats.minuteJobs++; this.stats.minuteMs = Date.now() - t0;
    if (lines.size && this.dir && this.writer && this.cfg.ws.writeBars) this._write(day, lines);
    this._flushLate(day);
    return lines.size;
  }
  _write(day, lines) {
    let out = '';
    for (const [slot, L] of [...lines.entries()].sort((a, b) => a[0] - b[0])) out += JSON.stringify({ t: slot, m: new Date(slot + this.cfg._derived.tzOffsetMs).toISOString().slice(11, 16), tf: 1, bars: L.bars, untraded: L.untraded, uncovered: L.uncovered }) + '\n';
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(path.join(this.dir, `${day}-1m.jsonl.gz`), zlib.gzipSync(out)); this.stats.written += lines.size; }
    catch (e) { this._err('write 1m', e); }
  }
  /** a WebSocket trade for a SEALED minute (candles.js WS_LATE_TICK): logged, never applied */
  late(key, e) {
    this.stats.lateLogged++;
    if (this._late.length < 20000) this._late.push({ at: new Date(this.now()).toISOString(), kind: e.kind, key, minute: new Date(e.minute + this.cfg._derived.tzOffsetMs).toISOString().slice(0, 16),
      exchTs: e.ts, recvAt: e.recv, ltp: e.ltp, vol: e.vol ?? null, minuteBar: e.old || null, applied: false, reason: 'the minute was sealed at its end + close grace — not applied (the bar and any alert on it are unchanged)' });
  }
  _flushLate(day) {
    if (!this._late.length) return;
    const rows = this._late; this._late = [];
    if (!this.dir || !this.writer) return;
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(path.join(this.dir, `${day}-late-ticks.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); }
    catch (e) { this._err('late-ticks log', e); }
  }

  /** the scanner's loop (every poll): attach, subscribe, stale check, index ladder, the minute job */
  tick(t = this.now(), ctx = {}) {
    if (!this.cfg.ws.enabled) return;
    const day = this._dayOf(t), m = this._minOf(t), D = SESSION.forDay(day, this.cfg, this.cal);
    if (!this._trading(day)) return;
    this.attach();
    if (m >= D.openMin - 15 && m <= D.closeMin + 1) {
      if (!this.attached && this.routes.size) { this.ensureFeed(); this.attach(); }
      if (ctx.hist && !(this.index.day === day && this.index.built) && !(t - (this._indexTriedAt || 0) < MIN)) {
        this._indexTriedAt = t;
        try { this.ensureIndexLadder(t, ctx); } catch (e) { this._err('index ladder', e); }
      }
      this.want(t);
      const f = this.attached;
      const live = !!(f && typeof f.live === 'function' && f.live(t));
      const silent = this.feedAt() !== null && t - this.feedAt() > this.cfg.ws.staleMs;
      if ((!live || silent) && this.brokenAt === null) { this.breakAll(!f ? 'no feed' : silent ? `no feed message for ${this.cfg.ws.staleMs} ms` : 'feed not live'); this.brokenAt = t; }
      else if (live && !silent) this.brokenAt = null;
    }
    if (m >= D.openMin) { try { this.closeMinute(t); } catch (e) { this._err('minute job', e); } }
  }
  _arm() {
    const g = this.graceMs() + 250;
    const wait = MIN - (Date.now() % MIN) + g;
    this._timer = setTimeout(() => { try { this.closeMinute(this.now()); } catch (e) { this._err('minute timer', e); } this._arm(); }, wait);
    if (this._timer.unref) this._timer.unref();
  }
  stop() { if (this._timer) clearTimeout(this._timer); this._timer = null; if (this.attached && this.attached.removeListener) { this.attached.removeListener('tick', this._onTick); this.attached.removeListener('close', this._onClose); } this.attached = null; }

  /* ── readers ── */
  /** alerts-engine: option key → { key, ...meta, p (FINAL 1-min closes, NaN = none), v, st (1 traded, 2 untraded), lastM } */
  optionMinutes(day) {
    if (this.day !== day) return new Map();
    const out = new Map();
    for (const [k, s] of this.series) { const o = this.opts.get(k); out.set(k, { key: k, ...(o ? o.meta : {}), p: s.p, v: s.v, st: s.st, lastM: s.lastM }); }
    return out;
  }
  /** one contract's answered bars of today (tf 1 or 5): FINAL with OHLCV, NO_TRADE marked untraded; uncovered slots left out */
  optionBars(key, tf = 1) {
    const o = this.opts.get(key); if (!o) return null;
    const t = this.now();
    return o.builder.wsAnswers(tf, this.day || this._dayOf(t), t).filter((r) => r.state !== 'UNCOVERED')
      .map((r) => (r.state === 'FINAL' ? { t: r.t, state: r.state, o: r.bar.o, h: r.bar.h, l: r.bar.l, c: r.bar.c, v: r.bar.v ?? null, untradedMinutes: r.bar.untradedMinutes } : { t: r.t, state: r.state, untraded: true }));
  }

  /* ── reconcile (after the close) ── */
  _recLog(day, rows) {
    if (!rows.length || !this.dir || !this.writer) return;
    try { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(path.join(this.dir, `${day}-reconcile.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); }
    catch (e) { this._err('reconcile log', e); }
  }
  _sum(rows) { const s = { bars: rows.length, match: 0, mismatch: 0, unverifiable: 0 }; for (const r of rows) s[r.status === 'MATCH' ? 'match' : r.status === 'MISMATCH' ? 'mismatch' : 'unverifiable']++; return s; }
  /** one option contract against official 1-minute rows (Dhan rows shape) — called by ema-cross's evening cache lanes */
  reconcileKey(key, rows, vendor = null, day = this.day) {
    const o = this.opts.get(key);
    if (!o || !day || this.rec.options.has(key)) return null;
    const out = [];
    for (const tf of [1, 5]) for (const r of o.builder.wsReconcile(tf, day, rows, { now: this.now() })) out.push({ ...r, key, vendor, src: o.meta.src });
    this.rec.day = day;
    const sum = { ...this._sum(out), vendor };
    this.rec.options.set(key, sum);
    this._recLog(day, out.filter((r) => r.status === 'MISMATCH').map((r) => ({ at: new Date(this.now()).toISOString(), kind: 'OPTION', ...r })));
    return sum;
  }
  /** the stocks / indices: their builders' own REST minutes are the official reference (read by the scanner's sweep) */
  reconcileUnderlyings(day) {
    if (this.rec.underlyings && this.rec.underlyings.day === day) return this.rec.underlyings;
    const tot = { day, at: new Date(this.now()).toISOString(), symbols: 0, bars: 0, match: 0, mismatch: 0, unverifiable: 0 };
    const log = [];
    for (const r of this.routes.values()) {
      if (r.kind === 'OPTION') continue;
      const rows = r.builder.wsReconcile(5, day, null);
      if (!rows.length) continue;
      tot.symbols++;
      for (const x of rows) { tot.bars++; tot[x.status === 'MATCH' ? 'match' : x.status === 'MISMATCH' ? 'mismatch' : 'unverifiable']++; if (x.status === 'MISMATCH') log.push({ at: tot.at, kind: r.kind, key: r.key, ...x }); }
    }
    this._recLog(day, log);
    this.rec.underlyings = tot;
    return tot;
  }
  /** index options: one governed REST read each, only after the close (≥ 15:35), one per call */
  async reconcileIndexStep(t, hist) {
    const day = this._dayOf(t), m = this._minOf(t);
    if (m < SESSION.forDay(day, this.cfg, this.cal).closeMin + 5 || this.day !== day || !hist || typeof hist.intraday !== 'function') return false;
    if (!this.rec.indexQueue || this.rec.indexQueue.day !== day) this.rec.indexQueue = { day, keys: [...this.opts.values()].filter((o) => o.meta.src === 'INDEX').map((o) => o.key) };
    const k = this.rec.indexQueue.keys.shift(); if (!k) return false;
    const o = this.opts.get(k);
    try { const rows = await hist.intraday({ securityId: String(o.id), segment: o.seg, instrument: 'OPTIDX', kind: 'option' }, { interval: '1', from: day, to: day }); this.reconcileKey(k, rows, 'dhan-rest', day); this.rec.indexDone++; }
    catch (e) { this.rec.indexFailed++; this._err(`index reconcile ${k}`, e); }
    return true;
  }

  /** T79: option contracts per exchange segment (SENSEX = BSE_FNO) — subscribed routes, contracts with ≥ 1 trade today,
      and FINAL traded minutes / untraded minutes of today's series. bars: 'ws-trades'. */
  segmentCoverage() {
    const out = {};
    for (const o of this.opts.values()) {
      const k = `${o.seg}:${o.meta.src}`;
      const s = out[k] || (out[k] = { segment: o.seg, src: o.meta.src, bars: 'ws-trades', contracts: 0, withTrades: 0, tradedMinutes: 0, untradedMinutes: 0, contractsWithFinalBar: 0 });
      s.contracts++;
      const w = o.builder.wsStatus();
      if (w.trades > 0) s.withTrades++;
      const ser = this.series.get(o.key);
      if (ser) { let tr = 0, un = 0; for (let i = 0; i < ser.st.length; i++) { if (ser.st[i] === 1) tr++; else if (ser.st[i] === 2) un++; } s.tradedMinutes += tr; s.untradedMinutes += un; if (tr) s.contractsWithFinalBar++; }
    }
    return { day: this.day, indexLadder: { built: this.index.built, legs: this.index.legs, expiry: this.index.expiry, reason: this.index.reason },
      refused: this.subs.refused, indexRefused: this.subs.indexRefused, bySegment: Object.values(out) };
  }

  status(t = this.now()) {
    const f = this.attached;
    const fs_ = f && typeof f.status === 'function' ? (() => { try { const s = f.status(t); return { live: s.live, wanted: s.wanted, subscribed: s.subscribed, withData: s.withData, overLimit: s.overLimit, lastMsgAgeSec: s.lastMsgAgeSec }; } catch (e) { this._err('feed status', e); return null; } })() : null;
    let armed = 0, covering = 0, late = 0, trades = 0, uOpts = 0;
    for (const r of this.routes.values()) { const s = r.builder.wsStatus(); if (s.armed) armed++; if (s.covering) covering++; late += s.late; trades += s.trades; if (r.kind === 'OPTION') uOpts++; }
    const recOpt = { contracts: this.rec.options.size, bars: 0, match: 0, mismatch: 0, unverifiable: 0 };
    for (const s of this.rec.options.values()) for (const k of ['bars', 'match', 'mismatch', 'unverifiable']) recOpt[k] += s[k];
    return { enabled: this.cfg.ws.enabled, closeGraceMs: this.graceMs(), feed: fs_, attached: !!f, feedAgeMs: this.feedAt() ? t - this.feedAt() : null,
      routes: { total: this.routes.size, options: uOpts, underlyings: this.routes.size - uOpts, armed, covering }, trades, lateTicks: late,
      subscription: { ...this.subs, limit: Math.floor((this.cfg.ws.perConnection * this.cfg.ws.budgetPct) / 100), estimate: (() => { try { const e = this.estimateFn(); return e ? { count: e.count, pct: e.pct, over: e.over, limit: e.limit } : null; } catch (e) { this._err('wsEstimate', e); return null; } })() },
      indexLadder: this.index, day: this.day, optionSeries: this.series.size,
      reconcile: { day: this.rec.day, underlyings: this.rec.underlyings, options: recOpt, indexDone: this.rec.indexDone, indexFailed: this.rec.indexFailed },
      stats: { ...this.stats, results: { ...this.stats.results } } };
  }
}

/** Latency summary of a list of ms values: p50 / p90 / max in seconds (null when empty). */
function latencySummary(ms) {
  const v = ms.filter(isNum);
  return { n: v.length, p50Sec: v.length ? r2(pct(v, 0.5) / 1000) : null, p90Sec: v.length ? r2(pct(v, 0.9) / 1000) : null, maxSec: v.length ? r2(Math.max(...v) / 1000) : null };
}

function create(opts) { const w = new WsBars(opts); LIVE.current = w; return w; }
module.exports = { sessionAt: SESSION.at, WsBars, create, peek: () => LIVE.current, latencySummary, _reset: () => { if (LIVE.current) LIVE.current.stop(); LIVE.current = null; } };
