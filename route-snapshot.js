'use strict';
/**
 * route-snapshot — serve the LAST COMPUTED answer of a slow route, with its age on it. (T40, 2026-10-12)
 *
 * WHY THIS EXISTS
 *   route-smoke measured, 2026-10-11/12: /api/regime 6.3-6.7 s, /api/event-filter 9.1 s,
 *   /api/confirmed-signals 6.1 s, /api/gamma-blast/detect 10.1 s. None of them is slow
 *   because of arithmetic. Each one waits, at request time, for the broker's option-chain
 *   lane (one call per 3.1 s, shared with the 210-stock sweep) or for five loopback calls.
 *   A browser should not queue behind a broker lane, so these routes now answer from the
 *   last computed result and refresh it in the background.
 *
 * WHAT IT PROMISES (and what the tests in test/route-snapshot.test.js hold it to)
 *   - Every answer carries computedAt (ISO), ageSec and stale. An old number is never
 *     served without its age: `stale` is true once ageSec passes maxAgeSec.
 *   - A stale read starts ONE background refresh (single-flight) and answers at once.
 *   - The first read, before anything was ever computed, waits at most `coldWaitMs`.
 *     If the computation is still running it answers PENDING — "not computed yet" —
 *     which is a third answer, never an empty list and never a made-up value.
 *   - A computation that never settles is abandoned after `hardTimeoutMs` and recorded
 *     as an error; the previous value stays, its age keeps growing, and lastError says why.
 *   - A late result that does arrive is real data and is kept, unless a NEWER computation
 *     already landed (an older start never overwrites a newer one).
 *   - The compute function decides what a failure looks like. This file never invents
 *     a value: no value + failed → FAILED (HTTP 503), not 200 with zeros.
 */

class RouteSnapshot {
  constructor({ name, compute, maxAgeMs = 60_000, coldWaitMs = 4_000, hardTimeoutMs = 60_000,
                now = Date.now, onError = null } = {}) {
    if (typeof compute !== 'function') throw new TypeError('route-snapshot: compute must be a function');
    this.name = String(name || 'snapshot');
    this._compute = compute;
    this.maxAgeMs = Math.max(1, Number(maxAgeMs) || 60_000);
    this.coldWaitMs = Math.max(0, Number(coldWaitMs) || 0);
    this.hardTimeoutMs = Math.max(1, Number(hardTimeoutMs) || 60_000);
    this._now = now;
    this._onError = typeof onError === 'function' ? onError : null;
    this._has = false;
    this._value = undefined;
    this._computedAt = null;        // ms — when the value in hand finished computing
    this._valueStartedAt = -Infinity;
    this._computeMs = null;
    this._lastError = null;
    this._lastErrorAt = null;
    this._inflight = null;
    this._inflightStartedAt = null;
    this._lastReadAt = null;
    this._runs = 0;
    this._fails = 0;
  }

  _accept(value, startedAt) {
    if (startedAt < this._valueStartedAt) return false;    // an older start never overwrites a newer one
    this._has = true;
    this._value = value;
    this._valueStartedAt = startedAt;
    this._computedAt = this._now();
    this._computeMs = this._computedAt - startedAt;
    this._runs++;
    return true;
  }

  _fail(err) {
    this._fails++;
    this._lastError = String((err && err.message) || err).slice(0, 240);
    this._lastErrorAt = this._now();
    if (this._onError) this._onError(err);
  }

  /** Start (or join) one computation. Never rejects: resolves {ok, value} or {ok:false, error}. */
  refresh() {
    if (this._inflight) return this._inflight;
    const startedAt = this._now();
    this._inflightStartedAt = startedAt;
    const p = new Promise((resolve) => {
      let settled = false;
      const finish = (r) => { if (settled) return; settled = true; clearTimeout(timer); resolve(r); };
      const timer = setTimeout(() => finish({ ok: false, timedOut: true,
        error: new Error(`${this.name}: no result within ${this.hardTimeoutMs}ms — abandoned, the previous value (if any) is kept with its age`) }),
      this.hardTimeoutMs);
      if (timer && typeof timer.unref === 'function') timer.unref();
      Promise.resolve().then(() => this._compute()).then(
        (v) => { this._accept(v, startedAt); finish({ ok: true, value: v }); },
        /* After an abandon, a late failure is still a fact about the source: record it. */
        (e) => { if (settled) this._fail(e); else finish({ ok: false, error: e }); },
      );
    }).then((r) => {
      if (!r.ok) this._fail(r.error);
      if (this._inflight === p) { this._inflight = null; this._inflightStartedAt = null; }
      return r;
    });
    this._inflight = p;
    return p;
  }

  /** Age + staleness, in the shape every route spreads into its answer. */
  meta() {
    const now = this._now();
    const ageMs = this._computedAt == null ? null : Math.max(0, now - this._computedAt);
    return {
      name: this.name,
      computedAt: this._computedAt == null ? null : new Date(this._computedAt).toISOString(),
      ageSec: ageMs == null ? null : Math.round(ageMs / 100) / 10,
      stale: ageMs == null ? true : ageMs > this.maxAgeMs,
      maxAgeSec: this.maxAgeMs / 1000,
      refreshing: !!this._inflight,
      refreshingForSec: this._inflightStartedAt == null ? null : Math.round((now - this._inflightStartedAt) / 100) / 10,
      computeMs: this._computeMs,
      lastError: this._lastError,
      lastErrorAt: this._lastErrorAt == null ? null : new Date(this._lastErrorAt).toISOString(),
      runs: this._runs,
      fails: this._fails,
    };
  }

  /**
   * One read. Answers at once when a value exists (starting a background refresh when it
   * is stale); otherwise waits up to `waitMs` for the first computation.
   * @returns {Promise<{state:'FRESH'|'STALE'|'PENDING'|'FAILED', value:any, meta:object, error?:string}>}
   */
  async read({ waitMs = this.coldWaitMs, force = false } = {}) {
    this._lastReadAt = this._now();
    if (this._has && !force) {
      const m = this.meta();
      if (m.stale) this.refresh();
      return { state: m.stale ? 'STALE' : 'FRESH', value: this._value, meta: this.meta() };
    }
    const p = this.refresh();
    let timer;
    const r = await Promise.race([p, new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, waitMs));
      if (timer && typeof timer.unref === 'function') timer.unref();
    })]);
    clearTimeout(timer);
    if (r && r.ok) return { state: 'FRESH', value: r.value, meta: this.meta() };
    if (this._has) {               // forced read that failed or timed out: the old value, aged
      const m = this.meta();
      return { state: 'STALE', value: this._value, meta: m };
    }
    if (r && !r.ok) return { state: 'FAILED', value: undefined, meta: this.meta(), error: this._lastError };
    return { state: 'PENDING', value: undefined, meta: this.meta() };
  }

  /** Keep a WATCHED snapshot warm: refresh when someone read it recently and it is half-way to stale. */
  keepWarm({ recentMs = 10 * 60_000 } = {}) {
    if (this._lastReadAt == null || this._now() - this._lastReadAt > recentMs) return false;
    if (this._inflight) return false;
    const age = this._computedAt == null ? Infinity : this._now() - this._computedAt;
    if (age < this.maxAgeMs / 2) return false;
    this.refresh();
    return true;
  }
}

/** A keyed family of snapshots (one per instrument). Keys must be a bounded set — the caller validates them. */
class SnapshotGroup {
  constructor(opts) { this._opts = opts; this._map = new Map(); }
  get(key) {
    let s = this._map.get(key);
    if (!s) {
      const o = this._opts;
      s = new RouteSnapshot({ ...o, name: `${o.name}:${key}`, compute: () => o.compute(key) });
      this._map.set(key, s);
    }
    return s;
  }
  all() { return [...this._map.values()]; }
}

/**
 * Write a read() result as an HTTP answer.
 *   FRESH / STALE → 200, body(value) + computedAt/ageSec/stale + snapshot meta
 *   PENDING       → 202, ok:false, pending:true, reason COMPUTING, + `empty` (the route's usual empty containers)
 *   FAILED        → 503, ok:false, reason COMPUTE_FAILED, error, + `empty`
 * `empty` exists so a page that reads `regimes` or `signals` does not crash — `ok:false` and
 * `pending`/`reason` are what say the containers are empty because nothing was computed.
 */
function respond(res, r, { body, empty = {} } = {}) {
  const m = r.meta;
  const stamp = { computedAt: m.computedAt, ageSec: m.ageSec, stale: m.stale, snapshot: m };
  if (r.state === 'FRESH' || r.state === 'STALE') return res.json({ ...body(r.value), ...stamp });
  if (r.state === 'PENDING') {
    return res.status(202).json({ ok: false, pending: true, reason: 'COMPUTING', ...empty, ...stamp,
      detail: `${m.name}: the first computation is still running (${m.refreshingForSec ?? 0}s so far). `
        + 'Nothing has been computed yet — this is NOT an empty answer. Ask again in a few seconds.' });
  }
  return res.status(503).json({ ok: false, reason: 'COMPUTE_FAILED', error: r.error || m.lastError, ...empty, ...stamp,
    detail: `${m.name}: the computation failed and no earlier result exists to show.` });
}

/** Run `fn` with a deadline. Resolves {ok, value} / {ok:false, timedOut, error}; never rejects. */
function withDeadline(promiseOrFn, ms, label = 'task') {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => finish({ ok: false, timedOut: true, error: new Error(`${label}: no answer within ${ms}ms`) }), ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
    Promise.resolve().then(() => (typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn))
      .then((value) => finish({ ok: true, value }), (error) => finish({ ok: false, error }));
  });
}

module.exports = { RouteSnapshot, SnapshotGroup, respond, withDeadline };
