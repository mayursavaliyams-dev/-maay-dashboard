'use strict';
/**
 * T139 (S2 request MAILBOX 2026-10-13 00:31) — per-INDEX chain outages of the IST day, for /api/feed/index-chains.
 *
 * feed-health.js keeps outages for the poll as a whole (consecutive poll failures) and only the last 20. S2's feed
 * card needs, per index, every stretch today in which that index's chain was STALE, with the full count.
 *
 * DEFINITION (written before wiring, 2026-10-13 11:1x, T68 lane rule):
 *   an index is STALE when its newest chain arrival is more than `staleSec` (15 s) old. One outage = one stretch of
 *   staleness between two arrivals, inside the session 09:15–15:30 IST only.
 *     at          ISO time it became stale = max(previous arrival + staleSec, 09:15)
 *     durationSec how long it stayed stale = min(next arrival, 15:30) − at   (> 0, else no outage)
 *     gapSec      the whole gap between the two arrivals
 *     reason      'no chain for <gapSec> s' + the lane's own words when `causeOf()` gives them (it never decides)
 *   An index that is stale NOW has an `open` outage (to = null, durationSec so far) that is not in the count yet.
 * Pure bookkeeping: no broker call, no timer, no disk. Bounded: the newest `keep` rows per index; `count` is exact.
 */

const IST = 5.5 * 3600e3;
const MIN = 60e3;
const OPEN_MIN = 9 * 60 + 15;
const CLOSE_MIN = 15 * 60 + 30;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const dayStart = (day) => Date.parse(`${day}T00:00:00+05:30`);
const r1 = (x) => Math.round(x * 10) / 10;

class IndexOutages {
  constructor(opts = {}) {
    this.staleMs = (isNum(opts.staleSec) ? opts.staleSec : 15) * 1000;
    this.keep = isNum(opts.keep) ? opts.keep : 500;
    this.now = opts.now || (() => Date.now());
    this.causeOf = opts.causeOf || null;
    this.day = null;
    this.by = new Map();                       // inst → { last, count, rows[], arrivals }
  }

  _roll(day) {
    if (this.day === day) return;
    this.day = day;
    for (const r of this.by.values()) { r.count = 0; r.rows = []; r.arrivals = 0; }
  }

  _session(day) { const d0 = dayStart(day); return { open: d0 + OPEN_MIN * MIN, close: d0 + CLOSE_MIN * MIN }; }

  /** stale stretch between two arrivals (prev, next) on `day`, clipped to the session; null when none */
  _stretch(prev, next, day) {
    const s = this._session(day);
    const from = Math.max(prev + this.staleMs, s.open);
    const to = Math.min(next, s.close);
    return to > from ? { from, to } : null;
  }

  _reason(inst, gapMs) {
    let why = `no chain for ${r1(gapMs / 1000)} s`;
    if (this.causeOf) {
      try { const c = this.causeOf(inst); if (c) why += ` — ${String(c).slice(0, 200)}`; }
      catch (e) { why += ` — cause unknown (${e.message})`; }
    }
    return why;
  }

  /** one chain of `inst` arrived at epoch ms `at` (call where feed-health.noteChainArrival is called) */
  note(inst, at) {
    const k = String(inst || '').toUpperCase();
    if (!k || !isNum(at)) return null;
    const day = istDay(at);
    this._roll(day);
    let r = this.by.get(k);
    if (!r) { r = { last: null, count: 0, rows: [], arrivals: 0 }; this.by.set(k, r); }
    r.arrivals++;
    let row = null;
    if (isNum(r.last) && at > r.last) {
      const st = this._stretch(r.last, at, day);          // a previous-day arrival → stale from 09:15 if today's first is late
      if (st) {
        row = { at: new Date(st.from).toISOString(), to: new Date(st.to).toISOString(), durationSec: r1((st.to - st.from) / 1000),
          gapSec: r1((at - r.last) / 1000), reason: this._reason(k, at - r.last) };
        r.count++;
        r.rows.push(row);
        if (r.rows.length > this.keep) r.rows.splice(0, r.rows.length - this.keep);
      }
    }
    if (!isNum(r.last) || at > r.last) r.last = at;
    return row;
  }

  /** today's view per index: { day, staleSec, rule, byIndex: { NIFTY: { count, rows, open, truncated, arrivals, lastChainAt } } } */
  view(t = this.now()) {
    const day = istDay(t);
    this._roll(day);
    const out = {};
    for (const [k, r] of this.by) {
      let open = null;
      if (isNum(r.last)) {
        const st = this._stretch(r.last, t, day);
        if (st && st.to === t) open = { at: new Date(st.from).toISOString(), to: null, durationSec: r1((t - st.from) / 1000), reason: this._reason(k, t - r.last) };
      }
      out[k] = { count: r.count, rows: r.rows.slice(), truncated: r.count > r.rows.length, open, arrivals: r.arrivals,
        lastChainAt: isNum(r.last) ? new Date(r.last).toISOString() : null };
    }
    return { day, staleSec: this.staleMs / 1000, session: '09:15–15:30 IST',
      rule: `an index is an outage while its newest chain is more than ${this.staleMs / 1000} s old, inside the session; count is exact, rows keep the newest ${this.keep}; open = stale now, not counted yet`,
      byIndex: out };
  }
}

module.exports = { IndexOutages, istDay };
