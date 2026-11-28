'use strict';
/**
 * rss-feeds/scheduler.js — Feeder-scale poll scheduler (owner 26-11: 5,000–15,000 feeds, no Feeder subscription).
 * Pure: the caller injects fetchFeed(feed, {etag,lastModified}) and a clock; nothing here touches the network.
 *
 *   QUEUE       binary min-heap on nextDueAt (lazy delete by version). Only due feeds are ever looked at.
 *   BUDGETS     global concurrency (default 32) · per-host concurrency (default 2) · per-host min gap between starts
 *               (default 1 s) · optional per-host hourly cap (news.google.com: 1 every 5 s, 1 at a time) ·
 *               429 / 503 → host cool-down (Retry-After, default 15 min) for EVERY feed on that host.
 *   INTERVAL    tier base (min/max clamp) → adaptive: new items ⇒ interval moves toward half the observed new-item gap
 *               (EMA), never below the tier min; 304 / nothing new ⇒ ×1.25 up to the tier max. A host with many feeds
 *               stretches every interval to what the host can actually serve (feedsOnHost × hostGap ÷ share).
 *   ERRORS      exponential back-off ×2 per failure (cap 6 h); `parkAfter` (8) failures in a row ⇒ PARKED, re-checked
 *               once per `parkRecheckMs` (24 h); one success un-parks.
 *   STATE       toJSON()/load() — compact per-feed state (etag, lastModified, interval, fails, counters) so a restart
 *               resumes where it stopped (no thundering herd: due times are kept, overdue ones are spread).
 */

const MIN = 60e3, HOUR = 3600e3;

/* tier → base / min / max poll interval. T0 = exchange & filings, T1 = majors, T2 = fast aggregator queries,
   T3 = general, T4 = slow aggregator queries, T5 = dormant / reference (NAV, annual). */
const TIERS = Object.freeze({
  T0: { base: 2 * MIN, min: 1 * MIN, max: 10 * MIN },
  T1: { base: 5 * MIN, min: 3 * MIN, max: 30 * MIN },
  T2: { base: 60 * MIN, min: 30 * MIN, max: 4 * HOUR },
  T3: { base: 30 * MIN, min: 10 * MIN, max: 2 * HOUR },
  T4: { base: 6 * HOUR, min: 2 * HOUR, max: 24 * HOUR },
  T5: { base: 24 * HOUR, min: 6 * HOUR, max: 72 * HOUR },
});
const HOST_DEFAULT = Object.freeze({ concurrency: 2, gapMs: 1000 });
const HOST_RULES = Object.freeze({ 'news.google.com': { concurrency: 1, gapMs: 5000 } });

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch (_) { return ''; } };

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  peek() { return this.a[0]; }
  push(x) { const a = this.a; a.push(x); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p].at <= a[i].at) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() {
    const a = this.a; if (!a.length) return undefined; const top = a[0], last = a.pop();
    if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l].at < a[m].at) m = l; if (r < a.length && a[r].at < a[m].at) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
    return top;
  }
}

class FeedScheduler {
  /**
   * @param {object} o
   * @param {(feed, cond) => Promise<{ok, notModified?, status?, kind?, error?, retryAfterMs?, headers?, newItems?}>} o.fetchFeed
   *        newItems = number of NEW items the caller found (after its own dedupe); the scheduler learns cadence from it
   */
  constructor(o = {}) {
    this.now = o.now || (() => Date.now());
    this.fetchFeed = o.fetchFeed;
    this.concurrency = o.concurrency || 32;
    this.hostRules = { ...HOST_RULES, ...(o.hostRules || {}) };
    this.hostDefault = { ...HOST_DEFAULT, ...(o.hostDefault || {}) };
    this.tiers = { ...TIERS, ...(o.tiers || {}) };
    this.parkAfter = o.parkAfter || 8;
    this.parkRecheckMs = o.parkRecheckMs || 24 * HOUR;
    this.maxBackoffMs = o.maxBackoffMs || 6 * HOUR;
    this.cooldownMs = o.cooldownMs || 15 * MIN;
    this.timeFactor = o.timeFactor || null;
    this.feeds = new Map();      // id → state
    this.hosts = new Map();      // host → { running, lastStartAt, coolUntil, feeds }
    this.heap = new Heap();
    this.running = 0;
    this.stats = { started: 0, ok: 0, notModified: 0, newItems: 0, errors: 0, parked: 0, cooldowns: 0, lastError: null };
    this.window = [];            // [{at, kind}] last hour, for per-minute rates
    this._timer = null; this._stopped = true; this._inflight = new Set();
  }

  _host(h) { let x = this.hosts.get(h); if (!x) { x = { running: 0, lastStartAt: 0, coolUntil: 0, feeds: 0 }; this.hosts.set(h, x); } return x; }
  _rule(h) { return this.hostRules[h] || this.hostDefault; }

  /** add or update a feed. feed: {id, url, tier, enabled} (+ any metadata the caller keeps). Returns state. */
  upsert(feed, saved) {
    const id = String(feed.id), h = hostOf(feed.url);
    let s = this.feeds.get(id);
    const tier = this.tiers[feed.tier] ? feed.tier : 'T3';
    if (!s) {
      s = { id, url: feed.url, host: h, tier, enabled: feed.enabled !== false, parked: false, fails: 0, etag: null, lastModified: null,
        intervalMs: this.tiers[tier].base, gapEma: null, lastNewAt: null, lastOkAt: null, lastTryAt: null, nextDueAt: 0, v: 0,
        n: { fetch: 0, ok: 0, notModified: 0, newItems: 0, err: 0 }, lastError: null, busy: false };
      if (saved && typeof saved === 'object') {
        for (const k of ['parked', 'fails', 'etag', 'lastModified', 'intervalMs', 'gapEma', 'lastNewAt', 'lastOkAt', 'lastTryAt', 'nextDueAt', 'lastError']) if (saved[k] !== undefined) s[k] = saved[k];
        if (saved.n) Object.assign(s.n, saved.n);
      }
      this.feeds.set(id, s); this._host(h).feeds++;
    } else {
      if (s.host !== h) { this._host(s.host).feeds--; this._host(h).feeds++; s.host = h; s.url = feed.url; }
      s.tier = tier; s.enabled = feed.enabled !== false;
    }
    s.meta = feed;
    if (s.enabled) this._schedule(s, s.nextDueAt || this.now());
    return s;
  }
  remove(id) { const s = this.feeds.get(String(id)); if (!s) return; s.enabled = false; s.v++; this._host(s.host).feeds--; this.feeds.delete(String(id)); }

  /** host load factor: demand (Σ 1/interval of its enabled feeds) ÷ what the host can serve (concurrency ÷ gap), ≥ 1.
   *  Every interval on an over-subscribed host is stretched by the same factor, so a fast tier stays relatively faster. */
  _hostFactor(h) {
    const hs = this._host(h), t = this.now();
    if (hs.factorAt && t - hs.factorAt < 30e3) return hs.factor;
    let demand = 0;
    for (const s of this.feeds.values()) if (s.host === h && s.enabled && !s.parked) { const tr = this.tiers[s.tier]; demand += 1 / (clamp(s.intervalMs, tr.min, tr.max) * this._timeFactor(s)); }
    const r = this._rule(h), capacity = (Math.max(1, r.concurrency) / r.gapMs) * 0.85;     // keep 15 % head-room for retries
    hs.factor = Math.max(1, demand / capacity); hs.factorAt = t;
    return hs.factor;
  }
  /** optional time-of-day shaping (e.g. ×3 at night for fast tiers) — injected, default 1 */
  _timeFactor(s) { return this.timeFactor ? Math.max(1, this.timeFactor(this.now(), s) || 1) : 1; }
  effectiveInterval(s) { const t = this.tiers[s.tier]; return Math.round(clamp(s.intervalMs, t.min, t.max) * this._timeFactor(s) * this._hostFactor(s.host)); }

  _schedule(s, at) { s.v++; s.nextDueAt = at; this.heap.push({ at, id: s.id, v: s.v }); }

  /** start as many due fetches as the budgets allow; returns the number started */
  pump() {
    const t = this.now(); let started = 0; const deferred = []; const queued = new Map();   // host → feeds deferred this pump
    while (this.running < this.concurrency && this.heap.size) {
      const top = this.heap.peek(); if (top.at > t) break;
      this.heap.pop();
      const s = this.feeds.get(top.id);
      if (!s || s.v !== top.v || !s.enabled || s.busy) continue;      // stale heap entry
      const hs = this._host(s.host), r = this._rule(s.host);
      const ready = Math.max(hs.coolUntil, hs.lastStartAt + r.gapMs);
      if (hs.running >= r.concurrency || ready > t) {
        /* line the host's waiting feeds up one gap apart, so a busy host is not re-scanned every pump */
        const q = queued.get(s.host) || 0; queued.set(s.host, q + 1);
        deferred.push([s, Math.max(ready, t + 50) + Math.floor((q * r.gapMs) / Math.max(1, r.concurrency))]); continue;
      }
      hs.running++; hs.lastStartAt = t; this.running++; s.busy = true; s.lastTryAt = t; started++;
      this.stats.started++; s.n.fetch++;
      const p = this._run(s).finally(() => { this._inflight.delete(p); });
      this._inflight.add(p);
    }
    for (const [s, at] of deferred) this._schedule(s, at);
    return started;
  }

  async _run(s) {
    const hs = this._host(s.host);
    let r;
    try { r = await this.fetchFeed(s.meta || s, { etag: s.etag, lastModified: s.lastModified }); }
    catch (e) { r = { ok: false, kind: 'EXCEPTION', error: String(e && e.message || e) }; }
    const t = this.now();
    hs.running--; this.running--; s.busy = false;
    this._record(s, r || { ok: false, kind: 'EMPTY', error: 'no result' }, t);
    if (!this._stopped) setImmediate(() => this.pump());
  }

  _record(s, r, t) {
    const tier = this.tiers[s.tier];
    this.window.push({ at: t, kind: r.ok ? (r.notModified ? '304' : 'ok') : 'err', newItems: r.newItems || 0 });
    if (r.ok) {
      const was = s.fails; s.fails = 0; s.lastError = null; s.lastOkAt = t; s.n.ok++;
      if (s.parked) { s.parked = false; this.stats.parked = Math.max(0, this.stats.parked - 1); }
      if (r.headers) { if (r.headers.etag) s.etag = r.headers.etag; if (r.headers.lastModified) s.lastModified = r.headers.lastModified; }
      if (r.notModified) { s.n.notModified++; this.stats.notModified++; s.intervalMs = clamp(s.intervalMs * 1.25, tier.min, tier.max); }
      else {
        this.stats.ok++;
        const k = r.newItems || 0;
        if (k > 0) {
          s.n.newItems += k; this.stats.newItems += k;
          if (s.lastNewAt) { const gap = (t - s.lastNewAt) / k; s.gapEma = s.gapEma == null ? gap : 0.7 * s.gapEma + 0.3 * gap; }
          s.lastNewAt = t;
          s.intervalMs = clamp(s.gapEma != null ? s.gapEma / 2 : s.intervalMs * 0.8, tier.min, tier.max);
        } else s.intervalMs = clamp(s.intervalMs * 1.25, tier.min, tier.max);
      }
      void was;
      return this._schedule(s, t + this.effectiveInterval(s));
    }
    s.fails++; s.n.err++; this.stats.errors++; s.lastError = `${r.kind || 'ERR'}: ${String(r.error || '').slice(0, 160)}`; this.stats.lastError = `${s.id}: ${s.lastError}`;
    if (r.status === 429 || r.status === 503) {
      const hs = this._host(s.host); hs.coolUntil = t + (r.retryAfterMs > 0 ? Math.min(r.retryAfterMs, 6 * HOUR) : this.cooldownMs); this.stats.cooldowns++;
    }
    if (s.fails >= this.parkAfter) {
      if (!s.parked) { s.parked = true; this.stats.parked++; }
      return this._schedule(s, t + this.parkRecheckMs);
    }
    const back = Math.min(this.maxBackoffMs, this.effectiveInterval(s) * Math.pow(2, s.fails));
    return this._schedule(s, t + back);
  }

  /** feeds overdue after a restart are spread over `spreadMs` instead of all starting at once */
  spreadOverdue(spreadMs = 5 * MIN) {
    const t = this.now(); const over = [...this.feeds.values()].filter((s) => s.enabled && s.nextDueAt <= t);
    over.sort((a, b) => (a.tier < b.tier ? -1 : a.tier > b.tier ? 1 : a.nextDueAt - b.nextDueAt));
    over.forEach((s, i) => this._schedule(s, t + Math.floor((i / Math.max(1, over.length)) * spreadMs)));
    return over.length;
  }

  start(tickMs = 250) { this._stopped = false; if (this._timer) return; this._timer = setInterval(() => this.pump(), tickMs); if (this._timer.unref) this._timer.unref(); this.pump(); }
  async stop() { this._stopped = true; if (this._timer) clearInterval(this._timer); this._timer = null; await Promise.allSettled([...this._inflight]); }

  status() {
    const t = this.now(); this.window = this.window.filter((x) => t - x.at <= HOUR);
    const last = (ms) => this.window.filter((x) => t - x.at <= ms);
    const m10 = last(10 * MIN), byTier = {};
    let due = 0, parked = 0, enabled = 0;
    for (const s of this.feeds.values()) {
      const b = byTier[s.tier] || (byTier[s.tier] = { feeds: 0, enabled: 0, parked: 0, due: 0, newItems: 0, err: 0 });
      b.feeds++; if (s.enabled) { b.enabled++; enabled++; } if (s.parked) { b.parked++; parked++; }
      if (s.enabled && !s.busy && s.nextDueAt <= t) { b.due++; due++; }
      b.newItems += s.n.newItems; b.err += s.n.err;
    }
    const cool = [...this.hosts.entries()].filter(([, h]) => h.coolUntil > t).map(([h, x]) => ({ host: h, until: new Date(x.coolUntil).toISOString() }));
    return { feeds: this.feeds.size, enabled, running: this.running, due, parked, concurrency: this.concurrency, hosts: this.hosts.size, coolingHosts: cool,
      perMin10: { fetch: +(m10.length / 10).toFixed(2), notModified: +(m10.filter((x) => x.kind === '304').length / 10).toFixed(2),
        errors: +(m10.filter((x) => x.kind === 'err').length / 10).toFixed(2), newItems: +(m10.reduce((a, x) => a + x.newItems, 0) / 10).toFixed(2) },
      lastHour: { fetch: this.window.length, newItems: this.window.reduce((a, x) => a + x.newItems, 0) }, totals: { ...this.stats }, byTier };
  }

  toJSON() {
    const o = {};
    for (const s of this.feeds.values()) o[s.id] = { parked: s.parked, fails: s.fails, etag: s.etag, lastModified: s.lastModified, intervalMs: Math.round(s.intervalMs),
      gapEma: s.gapEma == null ? null : Math.round(s.gapEma), lastNewAt: s.lastNewAt, lastOkAt: s.lastOkAt, lastTryAt: s.lastTryAt, nextDueAt: s.nextDueAt, lastError: s.lastError, n: s.n };
    return o;
  }
}

module.exports = { FeedScheduler, TIERS, HOST_RULES, HOST_DEFAULT, hostOf, Heap };
