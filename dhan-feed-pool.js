'use strict';
/**
 * dhan-feed-pool.js — N Dhan WebSocket connections (shards) behind the SAME surface as one DhanTickFeed.
 *
 * Owner decision 26-11-2026: "go to multiple connections — up to 5 × 5,000 = 25,000 instruments, launch-grade,
 * data on time". DORMANT: dhan-tick-feed.shared() returns this pool ONLY when config/subscriptions.json has
 * feedPool.enabled true; otherwise the single feed exactly as before. Rollback = feedPool.enabled false + restart.
 *
 * ROUTING   every 'SEG:id' is owned by exactly ONE shard. Shard 0 is today's primary and fills first, up to
 *           perShardCap (perConnection × budgetPct / 100 = 4,500). New ids go to the active shard with the most free
 *           room. Ownership is stable: an id never moves while it is wanted. Every shard full → the id is refused and
 *           counted (pool.refused); no socket ever holds more than perShardCap (Dhan's own ceiling is 5,000).
 * READS     last / wanted / sent / seen / full / sentMode are read-only unions over the shards (size, has, get,
 *           keys, values, entries, forEach, iteration). quote / snapshot / take route by the owner shard. 'tick' and
 *           'open' are re-emitted unchanged; 'close' carries { shard, keys } so ws-bars breaks only that shard's
 *           candles (a single feed emits 'close' with no argument, unchanged). connectionIdOf(key) gives the
 *           connection a key's quote must match (feed-quality / session-feed-quality use it when present).
 * SAFETY    maxConnections ≤ 5 (Dhan: 5 market-feed sockets per user; a 6th evicts the OLDEST with 805).
 *           Shards open staggered: shard 0 first, each next one only ≥ staggerMs after the previous one opened.
 *           A Dhan 805 (connection limit) on ANY shard while extra shards are active → the NEWEST active extra shard
 *           is stopped for the day, the pool is DEGRADED, its ids are reported as `unplaced` (never moved silently)
 *           and an 'alert' is emitted. Shard 0 keeps its own reconnect/pause behaviour unchanged.
 * No order code, no REST call, never logs the token.
 */
const EventEmitter = require('events');

const HARD_MAX_CONNECTIONS = 5;
const PROVIDER_MAX_PER_CONN = 5000;

/* read-only union views over the shards' Maps / Sets */
class UnionMap {
  constructor(parts) { this._parts = parts; }
  get size() { let n = 0; for (const m of this._parts()) n += m.size; return n; }
  has(k) { for (const m of this._parts()) if (m.has(k)) return true; return false; }
  get(k) { for (const m of this._parts()) if (m.has(k)) return m.get(k); return undefined; }
  *keys() { for (const m of this._parts()) yield* m.keys(); }
  *values() { for (const m of this._parts()) yield* m.values(); }
  *entries() { for (const m of this._parts()) yield* m.entries(); }
  forEach(fn, thisArg) { for (const m of this._parts()) m.forEach((v, k) => fn.call(thisArg, v, k, this)); }
  [Symbol.iterator]() { return this.entries(); }
}
class UnionSet {
  constructor(parts) { this._parts = parts; }
  get size() { let n = 0; for (const s of this._parts()) n += s.size; return n; }
  has(k) { for (const s of this._parts()) if (s.has(k)) return true; return false; }
  *keys() { for (const s of this._parts()) yield* s.keys(); }
  *values() { yield* this.keys(); }
  *entries() { for (const k of this.keys()) yield [k, k]; }
  forEach(fn, thisArg) { for (const k of this.keys()) fn.call(thisArg, k, k, this); }
  [Symbol.iterator]() { return this.keys(); }
}

const NUMERIC_STATS = ['connects', 'closes', 'packets', 'served', 'fellBack', 'overLimit', 'noDepth', 'depthRejected', 'fullRefused', 'fullResubscribed', 'unwanted'];

class DhanFeedPool extends EventEmitter {
  /**
   * @param {object} o  { connections (1..5), perShardCap, staggerMs, WebSocketImpl, tokenProvider, now, shardFactory }
   */
  constructor(o = {}) {
    super();
    this.isPool = true;
    this.now = o.now || (() => Date.now());
    this.connections = Math.max(1, Math.min(HARD_MAX_CONNECTIONS, Math.floor(Number(o.connections) || 1)));
    this.perShardCap = Math.max(1, Math.min(PROVIDER_MAX_PER_CONN, Math.floor(Number(o.perShardCap) || 4500)));
    this.staggerMs = Math.max(3000, Number(o.staggerMs) || 3000);
    const make = o.shardFactory || ((i) => new (require('./dhan-tick-feed').DhanTickFeed)({ WebSocketImpl: o.WebSocketImpl, tokenProvider: o.tokenProvider, now: this.now }));
    this.shards = [];
    this.owner = new Map();            // 'SEG:id' → shard index
    this.disabled = new Set();         // shard indexes stopped after an 805 (DEGRADED)
    this.unplaced = new Map();         // 'SEG:id' → { seg, id, shard, why }
    this.fullPending = new Set();      // setFull before the id was ever routed
    this.refused = 0;
    this.state = 'OK';
    this.alerts = [];
    this._tap = null;
    for (let i = 0; i < this.connections; i++) {
      const s = make(i);
      s.shardIndex = i;
      if (i > 0) s._gate = () => this._gateMs(i);
      s.on('tick', (k, q) => this.emit('tick', k, q));
      s.on('open', () => this.emit('open', { shard: i }));
      s.on('close', () => this.emit('close', { shard: i, keys: new Set(s.wanted.keys()) }));
      s.on('disconnect', (code) => this._onDisconnect(i, code));
      this.shards.push(s);
    }
    this.last = new UnionMap(() => this.shards.map((s) => s.last));
    this.wanted = new UnionMap(() => this.shards.map((s) => s.wanted));
    this.sentMode = new UnionMap(() => this.shards.map((s) => s.sentMode));
    this.sent = new UnionSet(() => this.shards.map((s) => s.sent));
    this.seen = new UnionSet(() => this.shards.map((s) => s.seen));
    this.full = new UnionSet(() => this.shards.map((s) => s.full));
  }

  /* ── scalar views (what single-feed consumers read) ── */
  get open() { return this.shards.some((s, i) => !this.disabled.has(i) && s.open); }
  get connecting() { return this.shards.some((s) => s.connecting); }
  get lastMsgAt() { let m = 0; for (const s of this.shards) if (s.lastMsgAt > m) m = s.lastMsgAt; return m; }
  get connectionId() { return this.shards[0].connectionId; }          // shard 0 = the primary; per key use connectionIdOf
  get tokenProvider() { return this.shards[0].tokenProvider; }
  set tokenProvider(fn) { for (const s of this.shards) s.tokenProvider = fn; }
  get tap() { return this._tap; }
  set tap(fn) { this._tap = fn; for (const s of this.shards) s.tap = fn; }
  get stats() {
    const out = {};
    for (const k of NUMERIC_STATS) out[k] = this.shards.reduce((a, s) => a + (Number(s.stats[k]) || 0), 0);
    const latest = (k) => { let best = null; for (const s of this.shards) { const v = s.stats[k]; if (v && (!best || String(v.at || '') > String(best.at || ''))) best = v; } return best; };
    out.lastDisconnect = latest('lastDisconnect'); out.lastClose = latest('lastClose');
    out.lastError = this.shards.map((s) => s.stats.lastError).filter(Boolean).pop() || null;
    out.closesLog = [].concat(...this.shards.map((s) => s.stats.closesLog || [])).sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-50);
    out.refused = this.refused; out.unplaced = this.unplaced.size;
    return out;
  }

  ownerOf(key) { return this.owner.has(key) ? this.owner.get(key) : null; }
  connectionIdOf(key) {
    const i = this.owner.get(key);
    if (i === undefined || this.disabled.has(i)) return null;
    const s = this.shards[i];
    return s.open ? s.connectionId : null;
  }
  live(t = this.now()) { return this.shards.some((s, i) => !this.disabled.has(i) && s.live(t)); }

  /* ── routing ── */
  _room(i) { return this.disabled.has(i) ? -1 : this.perShardCap - this.shards[i].wanted.size; }
  _pick(pendingBy) {
    const room = (i) => this._room(i) - (pendingBy.get(i) || 0);
    if (room(0) > 0) return 0;
    let best = -1, bestRoom = 0;
    for (let i = 1; i < this.shards.length; i++) { const r = room(i); if (r > bestRoom) { best = i; bestRoom = r; } }
    return best;
  }

  want(seg, ids) {
    seg = String(seg || '').toUpperCase();
    const bySh = new Map(), pendingBy = new Map();
    for (const raw of ids || []) {
      const id = Number(raw); if (!Number.isFinite(id)) continue;
      const k = `${seg}:${id}`;
      let i = this.owner.get(k);
      if (i === undefined) {
        i = this._pick(pendingBy);
        if (i < 0) { this.refused++; continue; }
        this.owner.set(k, i); pendingBy.set(i, (pendingBy.get(i) || 0) + 1);
        if (this.fullPending.has(k)) { this.fullPending.delete(k); this.shards[i].setFull(seg, [id]); }
      }
      if (this.disabled.has(i)) { if (!this.unplaced.has(k)) this.unplaced.set(k, { seg, id, shard: i, why: 'shard stopped after 805' }); continue; }
      if (!bySh.has(i)) bySh.set(i, []);
      bySh.get(i).push(id);
    }
    for (const [i, list] of bySh) this.shards[i].want(seg, list);
    if (!bySh.size) for (const s of this.shards) if (s.wanted.size) s.lastWantAt = this.now();   // a poll that wanted only known ids keeps the sockets warm
  }

  unwant(seg, ids) {
    seg = String(seg || '').toUpperCase();
    const out = { removed: 0, unsubscribed: 0 };
    const bySh = new Map();
    for (const raw of ids || []) {
      const id = Number(raw); if (!Number.isFinite(id)) continue;
      const k = `${seg}:${id}`;
      const i = this.owner.get(k); if (i === undefined) continue;
      if (!bySh.has(i)) bySh.set(i, []);
      bySh.get(i).push(id);
    }
    for (const [i, list] of bySh) {
      const r = this.shards[i].unwant(seg, list);
      out.removed += r.removed; out.unsubscribed += r.unsubscribed;
      for (const id of list) { const k = `${seg}:${id}`; if (!this.shards[i].wanted.has(k)) { this.owner.delete(k); this.unplaced.delete(k); } }
    }
    return out;
  }

  setFull(seg, ids) {
    seg = String(seg || '').toUpperCase();
    const out = { added: 0, resubscribed: 0, refused: 0 };
    const bySh = new Map(), pending = [];
    for (const raw of ids || []) {
      const id = Number(raw); if (!Number.isFinite(id)) continue;
      const i = this.owner.get(`${seg}:${id}`);
      if (i === undefined) { pending.push(id); continue; }
      if (!bySh.has(i)) bySh.set(i, []);
      bySh.get(i).push(id);
    }
    /* never-routed ids: shard 0 records the FULL wish exactly as the single feed would (refusals counted there) */
    if (pending.length) {
      const r = this.shards[0].setFull(seg, pending);
      out.added += r.added; out.resubscribed += r.resubscribed; out.refused += r.refused;
      if (r.added) for (const id of pending) { const k = `${seg}:${id}`; if (this.shards[0].full.has(k)) this.fullPending.add(k); }
    }
    for (const [i, list] of bySh) { const r = this.shards[i].setFull(seg, list); out.added += r.added; out.resubscribed += r.resubscribed; out.refused += r.refused; }
    return out;
  }

  _shardOf(seg, id) { const i = this.owner.get(`${String(seg).toUpperCase()}:${Number(id)}`); return i === undefined || this.disabled.has(i) ? null : this.shards[i]; }
  quote(seg, id, t = this.now(), opts = {}) { const s = this._shardOf(seg, id); return s ? s.quote(seg, id, t, opts) : null; }
  snapshot(seg, id, t = this.now()) {
    const i = this.owner.get(`${String(seg).toUpperCase()}:${Number(id)}`);
    if (i === undefined) return null;
    const snap = this.shards[i].snapshot(seg, id, t);
    if (snap && this.disabled.has(i)) { snap.connectionFresh = false; snap.priceCurrent = false; snap.oiCurrent = false; snap.depthCurrent = false; }
    return snap;
  }
  take(seg, ids, opts = {}) {
    const out = {}, need = [];
    const bySh = new Map();
    for (const raw of ids) {
      const s = this._shardOf(seg, raw);
      if (!s) { need.push(raw); continue; }
      if (!bySh.has(s)) bySh.set(s, []);
      bySh.get(s).push(raw);
    }
    for (const [s, list] of bySh) { const r = s.take(seg, list, opts); Object.assign(out, r.out); need.push(...r.need); }
    return { out, need };
  }

  status(t = this.now()) {
    const sh = this.shards.map((s, i) => {
      const st = s.status(t);
      return { id: i + 1, shard: i, disabled: this.disabled.has(i), open: s.open, live: s.live(t), wanted: s.wanted.size, sent: s.sent.size,
        withData: s.seen.size, cap: this.perShardCap, pct: Math.round((s.wanted.size / PROVIDER_MAX_PER_CONN) * 1000) / 10,
        lastMsgAt: s.lastMsgAt ? new Date(s.lastMsgAt).toISOString() : null, lastMsgAgeSec: st.lastMsgAgeSec, pausedUntil: st.pausedUntil,
        disconnects: s.stats.closes, lastDisconnect: s.stats.lastDisconnect || null };
    });
    const s0 = this.shards[0].status(t);
    return { ...this.stats, enabled: s0.enabled, live: this.live(t), open: this.open, wanted: this.wanted.size, subscribed: this.sent.size,
      withData: this.seen.size, fullForced: this.full.size, lastMsgAgeSec: this.lastMsgAt ? Math.round((t - this.lastMsgAt) / 100) / 10 : null,
      pausedUntil: s0.pausedUntil,
      pool: { connections: this.connections, active: this.connections - this.disabled.size, perShardCap: this.perShardCap, capacity: this.perShardCap * (this.connections - this.disabled.size),
        state: this.state, refused: this.refused, unplaced: this.unplaced.size, unplacedSample: [...this.unplaced.keys()].slice(0, 20), staggerMs: this.staggerMs, alerts: this.alerts.slice(-10) },
      shards: sh };
  }

  stop() { for (const s of this.shards) s.stop(); }

  /* shard i (> 0) may connect only after shard i-1 is open and staggerMs has passed since it opened */
  _gateMs(i) {
    if (this.disabled.has(i)) return Infinity;
    const prev = this.shards[i - 1];
    if (!prev.open || !prev.openedAt) return 1000;
    const wait = prev.openedAt + this.staggerMs - this.now();
    return wait > 0 ? wait : 0;
  }

  _onDisconnect(i, code) {
    if (code !== 805) return;
    const active = [];
    for (let j = 1; j < this.shards.length; j++) if (!this.disabled.has(j) && (this.shards[j].wanted.size || this.shards[j].open || this.shards[j].connecting)) active.push(j);
    if (!active.length) return;                                    // only the primary is in use: its own 805 pause applies, as today
    const victim = active[active.length - 1];
    this.disabled.add(victim);
    const s = this.shards[victim];
    for (const k of s.wanted.keys()) { const [seg, id] = k.split(':'); this.unplaced.set(k, { seg, id: Number(id), shard: victim, why: 'shard stopped after 805' }); }
    s.stop();
    this.state = 'DEGRADED';
    const a = { at: new Date(this.now()).toISOString(), code: 805, reportedBy: i, stopped: victim, unplaced: s.wanted.size,
      why: `Dhan 805 (connection limit) on shard ${i}: newest extra shard ${victim} stopped, ${s.wanted.size} ids unplaced (not moved)` };
    this.alerts.push(a); if (this.alerts.length > 50) this.alerts.shift();
    this.emit('alert', a);
    this.emit('close', { shard: victim, keys: new Set(s.wanted.keys()) });
  }
}

module.exports = { DhanFeedPool, UnionMap, UnionSet, HARD_MAX_CONNECTIONS };
