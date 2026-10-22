'use strict';
/**
 * ema-scanner/ivoi — the "IV + OI" inputs of the scanner, POINT-IN-TIME (docs/198 §15-16, §38;
 * docs/199 X10, fix round 2).
 *
 * WHAT IS OBSERVED (the bot already collects all of it — no new broker call is made here)
 *
 *   OI   the open interest of one CALL and one PUT contract per symbol: current expiry, the listed
 *        strike nearest the PREVIOUS session's close (known before the open; fixed for the day, so
 *        a restart quotes the same contracts and a change is always one contract against itself).
 *        Read from the Dhan quote the scanner already makes for its option legs (index.js
 *        pollQuotes → NSE_FNO quote, field `oi`; every optionChart.quoteSec = 20 s, every 2 s when
 *        the WebSocket feed is live) — the contracts are added to that same call. An observation
 *        is KNOWN when the quote answer arrived; it is filed under the END of that minute (the
 *        minute bucket), and a bucket holds the last answer inside it. So an observation counts
 *        for a decision only when its whole minute ended at or before the bar close, and a
 *        restart (a different polling phase) files the same minute under the same time.
 *        Why not the chain sweep: since the Dhan chain lane (2026-09-28) the sweep reads each
 *        stock every ~42 min (measured 2026-10-05: p50 42.1, p90 44.6 min), so a 15-minute change
 *        cannot be formed from it. Futures OI is not collected anywhere in the bot.
 *   IV   the ATM implied volatility (mean of ATM call and put IV) that the vendor chain carries:
 *        stocks → the bot's chain sweep (stock-options.js StockOptionsStore, `ind.atmIv`);
 *        indices → the connector's own index chain cache (dhan-connector `_chainCache`, NIFTY /
 *        BANKNIFTY / SENSEX are polled by the bot; FINNIFTY / MIDCPNIFTY are not → IV missing).
 *        Read from the host's memory every scanner tick (no call). The sweep stamps a record
 *        with the time its chain request STARTED, so a stock observation counts as known
 *        `ivoi.iv.knownLagSec` after that (Estimated: the request finishes inside that lag; the
 *        scanner's own seenAt is stored beside it and used instead when it is later). An index
 *        record is stamped when the chain ARRIVED (exact).
 *
 * POINT-IN-TIME RULE (one rule for live, restart, the last-session replay and every test)
 *
 *   A decision on a bar uses only observations KNOWN at or before the bar's CLOSE (T = barEnd),
 *   however late the decision itself is computed. Nothing after T is ever read, nothing is
 *   interpolated, a missing observation is never filled from a later one.
 *
 *   OI Δ15m (per side)  now  = the newest observation with t ≤ T, at most oi.maxAgeSec old;
 *                       prev = the newest observation of the SAME contract with t ≤ T − windowMin,
 *                              at most oi.maxAgeSec before T − windowMin; same day.
 *                       Either missing → "OI DATA MISSING".
 *   IV now              the newest observation with knownAt ≤ T, same day, at most iv.maxAgeMin
 *                       old → else "IV DATA MISSING".
 *   IV agoMin (30)      the newest with at ≤ T − 30 min (knownAt ≤ T), within iv.maxAgeMin of it.
 *   IV open             the first observation of the day known by T.
 *   IV avgDays (7)      mean of the last-observation IV of the previous 7 sessions in the store.
 *   IV percentile       rank of IV now among the previous sessions' last-observation IV
 *                       (sessions strictly before the decision day); null until
 *                       iv.percentileMinDays sessions exist in data/ema-scanner/iv-history/.
 *
 * STORAGE (written by the ledger-lock holder only): data/ema-scanner/iv-history/
 *   iv-<day>.jsonl   one line per kept IV observation {s, at, knownAt, seenAt, expiry, k, iv, ivCe, ivPe, src, bf}
 *   oi-<day>.jsonl   one line per OI answer {k: 'SYM|CE', id, strike, t (minute end), rawT, oi}; the last line of a minute wins
 *   close-<day>.json the last IV per symbol of a finished day (cache for the percentile)
 * A restart reloads today's files, so the same decision is computed from the same observations.
 */

const fs = require('fs');
const path = require('path');

const MIN = 60e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** newest element of a list sorted by `key` with list[i][key] <= x (binary search) */
function lastAtOrBefore(list, key, x) {
  let lo = 0, hi = list.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (list[m][key] <= x) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}

/**
 * The IV + OI inputs at time T (pure). src = { ivObs, ceObs, peObs, priorCloses, day }:
 *   ivObs  [{ at, knownAt, day, iv, ivCe, ivPe, k, expiry, src }] sorted by at
 *   ceObs / peObs  [{ t, id, strike, oi, day }] sorted by t
 *   priorCloses   [{ day, iv }] of sessions BEFORE `day`, oldest first (or null)
 * Returns { asOf, iv: {...} | null, oi: {...} | null, ivMissing, oiMissing } — every value with
 * its timestamp.
 */
function snapshot(src, T, cfg, day) {
  const C = cfg.ivoi;
  const out = { asOf: T, iv: null, oi: null, ivMissing: null, oiMissing: null };
  /* ── IV ── */
  {
    const all = (src && src.ivObs) || [];
    /* known by T: an observation's knownAt ≥ its at, so filter on knownAt, then take the newest */
    const known = all.filter((o) => o.day === day && o.knownAt <= T && isNum(o.iv) && o.iv > 0);
    const now = known.length ? known[known.length - 1] : null;
    const maxAge = C.iv.maxAgeMin * MIN;
    if (!now) out.ivMissing = `no ATM IV observation of ${day} known by ${iso(T)}`;
    else if (T - now.at > maxAge) out.ivMissing = `the newest ATM IV (${now.iv} at ${iso(now.at)}) is ${Math.round((T - now.at) / MIN)} min old (max ${C.iv.maxAgeMin})`;
    else {
      const agoT = T - C.iv.agoMin * MIN;
      const ai = lastAtOrBefore(known, 'at', agoT);
      const ago = ai >= 0 && agoT - known[ai].at <= maxAge ? known[ai] : null;
      const open = known[0];
      const pc = (src && src.priorCloses) || [];
      const prior = pc.filter((r) => r.day < day && isNum(r.iv) && r.iv > 0);
      const lastN = prior.slice(-C.iv.avgDays);
      const pct = prior.length >= C.iv.percentileMinDays ? (100 * prior.filter((r) => r.iv <= now.iv).length) / prior.length : null;
      out.iv = {
        now: now.iv, at: now.at, knownAt: now.knownAt, k: now.k ?? null, expiry: now.expiry ?? null, src: now.src || null, backfilled: !!now.bf,
        ago: ago ? { v: ago.iv, at: ago.at, min: C.iv.agoMin } : null,
        chgAgo: ago ? round4(now.iv - ago.iv) : null,
        open: { v: open.iv, at: open.at }, chgOpen: round4(now.iv - open.iv),
        avg: lastN.length >= C.iv.avgDays ? round4(lastN.reduce((a, r) => a + r.iv, 0) / lastN.length) : null,
        avgDays: lastN.length, avgFrom: lastN.length ? lastN[0].day : null, avgTo: lastN.length ? lastN[lastN.length - 1].day : null,
        percentile: pct === null ? null : round4(pct), pctDays: prior.length, pctMinDays: C.iv.percentileMinDays,
      };
    }
  }
  /* ── OI Δ windowMin, ATM call and ATM put ── */
  {
    const side = (list, name) => {
      const L = (list || []).filter((o) => o.day === day && isNum(o.oi) && o.oi >= 0);
      const ni = lastAtOrBefore(L, 't', T);
      if (ni < 0) return { miss: `no ATM ${name} OI observation of ${day} by ${iso(T)}` };
      const now = L[ni];
      if (T - now.t > C.oi.maxAgeSec * 1000) return { miss: `the newest ATM ${name} OI (${iso(now.t)}) is ${Math.round((T - now.t) / 1000)} s old (max ${C.oi.maxAgeSec})` };
      const pT = T - C.oi.windowMin * MIN;
      const same = L.filter((o) => o.id === now.id);
      const pi = lastAtOrBefore(same, 't', pT);
      const prev = pi >= 0 ? same[pi] : null;
      if (!prev) return { miss: `no ATM ${name} OI observation of contract ${now.id} at or before ${iso(pT)} (${C.oi.windowMin} min before the close)` };
      if (pT - prev.t > C.oi.maxAgeSec * 1000) return { miss: `the ATM ${name} OI ${C.oi.windowMin} min ago is ${Math.round((pT - prev.t) / 1000)} s older than ${iso(pT)} (max ${C.oi.maxAgeSec})` };
      /* securityId (T177): id IS the Dhan security id (index.js observeOi) — named so contract-name finds the expiry in the master */
      return { id: now.id, securityId: now.id, strike: now.strike ?? null, now: now.oi, at: now.t, prev: prev.oi, prevAt: prev.t, delta: now.oi - prev.oi };
    };
    const ce = side(src && src.ceObs, 'CE'), pe = side(src && src.peObs, 'PE');
    const miss = [ce.miss, pe.miss].filter(Boolean);
    if (miss.length) out.oiMissing = miss.join('; ');
    else if (!(ce.now + pe.now > 0)) out.oiMissing = 'ATM CE + PE open interest is 0';
    else {
      out.oi = { windowMin: C.oi.windowMin, ce, pe,
        /* + = call OI built faster than put OI (call writing / resistance), − = put OI faster */
        tiltPct: round4((100 * (ce.delta - pe.delta)) / (ce.now + pe.now)),
        at: Math.max(ce.at, pe.at), prevAt: Math.max(ce.prevAt, pe.prevAt) };
    }
  }
  return out;
}
const round4 = (v) => Math.round(v * 1e4) / 1e4;
const iso = (ms) => new Date(ms + 19800e3).toISOString().slice(0, 19) + '+05:30';

/** The two gates (pure). dir 'UP'|'DOWN'. Returns { oi: {pass, note, missing}, iv: {...} } */
function judge(snap, dir, cfg) {
  const C = cfg.ivoi;
  const up = dir === 'UP';
  const res = {};
  if (!snap || snap.oiMissing || !snap.oi) {
    res.oi = { pass: null, missing: true, note: `OI DATA MISSING: ${snap ? snap.oiMissing || 'no OI snapshot' : 'no OI source'}` };
  } else {
    const t = snap.oi.tiltPct;
    const against = up ? t : -t;      // > contradictPct = the side's opposite OI built faster
    res.oi = { pass: against <= C.oi.contradictPct, missing: false,
      note: `ATM OI ${C.oi.windowMin}m: CE ${fmtD(snap.oi.ce.delta)}, PE ${fmtD(snap.oi.pe.delta)} → tilt ${t.toFixed(2)}% of CE+PE OI (${up ? 'UP blocked above' : 'DOWN blocked below'} ${up ? '+' : '−'}${C.oi.contradictPct}%)` };
  }
  if (!snap || snap.ivMissing || !snap.iv) {
    res.iv = { pass: null, missing: true, note: `IV DATA MISSING: ${snap ? snap.ivMissing || 'no IV snapshot' : 'no IV source'}` };
  } else {
    const v = snap.iv, why = [];
    if (v.now >= C.iv.absMax) why.push(`ATM IV ${v.now} ≥ ${C.iv.absMax}`);
    if (isNum(v.percentile) && v.percentile >= C.iv.percentileMax) why.push(`IV percentile ${v.percentile.toFixed(0)} ≥ ${C.iv.percentileMax}`);
    if (isNum(v.chgAgo) && v.chgAgo >= C.iv.spikeMaxPts) why.push(`IV +${v.chgAgo.toFixed(1)} pts in ${C.iv.agoMin} min ≥ ${C.iv.spikeMaxPts}`);
    res.iv = { pass: why.length === 0, missing: false,
      note: why.length ? `IV EXTREME: ${why.join('; ')}` : `ATM IV ${v.now} (${Math.round((snap.asOf - v.at) / MIN)} min old), Δ${C.iv.agoMin}m ${v.chgAgo === null ? '—' : v.chgAgo.toFixed(1)}, vs open ${v.chgOpen.toFixed(1)}, percentile ${v.percentile === null ? `— (${v.pctDays} of ${v.pctMinDays} sessions)` : v.percentile.toFixed(0)}` };
  }
  return res;
}
const fmtD = (d) => (d > 0 ? '+' : '') + d;

/* ═══════════════════════ the store (live + replay) ═══════════════════════ */
class IvOiStore {
  /** opts { cfg, dir (data/ema-scanner) | null, writer: bool, now, dayOf(ms) } */
  constructor(opts) {
    this.cfg = opts.cfg;
    this.dir = opts.dir ? path.join(opts.dir, 'iv-history') : null;
    this.writer = !!opts.writer;
    this.now = opts.now || (() => Date.now());
    this.dayOf = opts.dayOf;
    this.iv = new Map();          // symbol → [obs] sorted by at
    this.oi = new Map();          // 'SYM|CE' → [obs] sorted by t
    this.loaded = new Set();      // days read back from disk
    this.closes = new Map();      // day → { sym: iv } (prior-day last IV)
    this.pending = [];            // [file, line] waiting for flush()
    this.stats = { ivKept: 0, oiKept: 0, ivBackfilled: 0, lagExceeded: 0, writeErrors: 0, loadedLines: 0 };
    if (this.dir && this.writer) { try { fs.mkdirSync(this.dir, { recursive: true }); } catch (_) { /* reported on first write */ } }
  }
  _file(kind, day) { return this.dir ? path.join(this.dir, `${kind}-${day}.jsonl`) : null; }
  _insert(list, o, key) {
    const i = lastAtOrBefore(list, key, o[key]);
    if (i >= 0 && list[i][key] === o[key] && key === 'at') return false;                    // IV: already held
    if (i >= 0 && list[i][key] === o[key] && list[i].id === o.id) { list[i] = o; return true; } // OI: the later answer of a minute wins
    list.splice(i + 1, 0, o);
    return true;
  }
  /** read one day's files back (restart today; the last-session replay) — merged, never duplicated */
  ensureDay(day) {
    if (this.loaded.has(day)) return;
    this.loaded.add(day);
    if (!this.dir) return;
    for (const kind of ['iv', 'oi']) {
      const f = this._file(kind, day);
      if (!f || !fs.existsSync(f)) continue;
      for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
        if (!line) continue;
        let o; try { o = JSON.parse(line); } catch (_) { continue; }      // a torn last line is skipped
        this.stats.loadedLines++;
        if (kind === 'iv') {
          if (!o.s || !isNum(o.at)) continue;
          if (!this.iv.has(o.s)) this.iv.set(o.s, []);
          this._insert(this.iv.get(o.s), { ...o, day }, 'at');
        } else {
          if (!o.k || !isNum(o.t)) continue;
          if (!this.oi.has(o.k)) this.oi.set(o.k, []);      // the later line of the same minute replaces the earlier
          this._insert(this.oi.get(o.k), { ...o, day }, 't');
        }
      }
    }
  }
  _write(kind, day, rec) { const f = this._file(kind, day); if (f && this.writer) this.pending.push([f, JSON.stringify(rec)]); }
  flush() {
    if (!this.pending.length) return;
    const by = new Map();
    for (const [f, l] of this.pending) { if (!by.has(f)) by.set(f, []); by.get(f).push(l); }
    this.pending = [];
    for (const [f, ls] of by) { try { fs.appendFileSync(f, ls.join('\n') + '\n'); } catch (e) { this.stats.writeErrors++; this.stats.lastError = e.message; } }
  }
  /**
   * One IV record from the host. snap = { at, knownAt?, atmIv, atmIvCe?, atmIvPe?, atmStrike?, expiry?, src }.
   * Kept when it is newer than the last kept one by at least iv.sampleSec (the index chain cache
   * refreshes every few seconds; a stock record comes every ~42 min).
   */
  observeIv(sym, snap, { backfill = false } = {}) {
    if (!snap || !isNum(Number(snap.at)) || !isNum(Number(snap.atmIv)) || Number(snap.atmIv) <= 0) return false;
    const at = Number(snap.at), day = this.dayOf(at);
    this.ensureDay(day);
    if (!this.iv.has(sym)) this.iv.set(sym, []);
    const list = this.iv.get(sym);
    const i = lastAtOrBefore(list, 'at', at);
    if (i >= 0 && (list[i].at === at || (!backfill && at - list[i].at < this.cfg.ivoi.iv.sampleSec * 1000))) return false;
    if (i + 1 < list.length && list[i + 1].at === at) return false;
    const hostKnown = isNum(Number(snap.knownAt)) && snap.knownAt !== null ? Number(snap.knownAt) : at + this.cfg.ivoi.iv.knownLagSec * 1000;
    const seenAt = backfill ? null : this.now();
    if (seenAt !== null && seenAt > hostKnown) this.stats.lagExceeded++;
    const o = { s: sym, at, knownAt: seenAt !== null ? Math.max(hostKnown, seenAt) : hostKnown, seenAt, day,
      expiry: snap.expiry ?? null, k: isNum(Number(snap.atmStrike)) && snap.atmStrike !== null ? Number(snap.atmStrike) : null,
      iv: Number(snap.atmIv), ivCe: isNum(Number(snap.atmIvCe)) && snap.atmIvCe !== null ? Number(snap.atmIvCe) : null,
      ivPe: isNum(Number(snap.atmIvPe)) && snap.atmIvPe !== null ? Number(snap.atmIvPe) : null, src: snap.src || null, bf: backfill || undefined };
    list.splice(i + 1, 0, o);
    this.stats.ivKept++; if (backfill) this.stats.ivBackfilled++;
    const { day: _d, ...rec } = o;
    this._write('iv', day, rec);
    return true;
  }
  /** One OI answer for a contract (key 'SYM|CE' / 'SYM|PE'); rawT = when the quote answer arrived.
      Filed under the end of its minute; a later answer in the same minute replaces the earlier one. */
  observeOi(key, id, strike, rawT, oi) {
    const v = Number(oi);
    if (oi === null || oi === undefined || !isNum(v) || v < 0 || !isNum(rawT)) return false;
    const t = Math.ceil(rawT / MIN) * MIN;
    const day = this.dayOf(t - 1);
    this.ensureDay(day);
    if (!this.oi.has(key)) this.oi.set(key, []);
    const list = this.oi.get(key);
    const last = list.length ? list[list.length - 1] : null;
    if (last && (rawT <= (last.rawT ?? last.t) || t < last.t)) return false;          // out of order: never rewritten
    const o = { k: key, id: String(id), strike: isNum(Number(strike)) ? Number(strike) : null, t, rawT, oi: v, day };
    if (last && last.t === t && last.id === o.id) list[list.length - 1] = o; else { list.push(o); this.stats.oiKept++; }
    const { day: _d, ...rec } = o;
    this._write('oi', day, rec);
    return true;
  }
  /** last IV per symbol of each day before `day` that the store has files for */
  priorCloses(sym, day) {
    if (!this.dir || !fs.existsSync(this.dir)) return [];
    if (!this._days || this._daysFor !== day) {
      this._daysFor = day;
      this._days = fs.readdirSync(this.dir).map((f) => /^iv-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(f)).filter(Boolean).map((m) => m[1]).filter((d) => d < day).sort().slice(-260);
    }
    const out = [];
    for (const d of this._days) {
      let c = this.closes.get(d);
      if (!c) {
        const cf = path.join(this.dir, `close-${d}.json`);
        try { c = fs.existsSync(cf) ? require('../safe-write').readJsonSync(cf, { fallback: null }) : null; } catch (_) { c = null; }
        if (!c) {
          c = {};
          try {
            for (const line of fs.readFileSync(this._file('iv', d), 'utf8').split('\n')) {
              if (!line) continue; let o; try { o = JSON.parse(line); } catch (_) { continue; }
              if (o && o.s && isNum(o.iv) && o.iv > 0 && (!c[o.s] || c[o.s].at <= o.at)) c[o.s] = { iv: o.iv, at: o.at };
            }
          } catch (_) { /* unreadable day: no closes from it */ }
          if (this.writer) { try { fs.writeFileSync(cf, JSON.stringify(c)); } catch (_) { /* cache only */ } }
        }
        this.closes.set(d, c);
      }
      if (c[sym] && isNum(c[sym].iv)) out.push({ day: d, iv: c[sym].iv });
    }
    return out;
  }
  /** the inputs of a decision on a bar of `sym` closing at T */
  snapshot(sym, T) {
    const day = this.dayOf(T);
    this.ensureDay(day);
    return snapshot({ ivObs: this.iv.get(sym) || [], ceObs: this.oi.get(`${sym}|CE`) || [], peObs: this.oi.get(`${sym}|PE`) || [],
      priorCloses: this.priorCloses(sym, day) }, T, this.cfg, day);
  }
  /** drop in-memory observations of days before `keepFrom` (files stay) */
  prune(keepFrom) {
    for (const m of [this.iv, this.oi]) for (const [k, list] of m) { const kept = list.filter((o) => o.day >= keepFrom); if (kept.length) m.set(k, kept); else m.delete(k); }
    for (const d of [...this.loaded]) if (d < keepFrom) this.loaded.delete(d);
  }
  status() { return { ...this.stats, symbolsWithIv: this.iv.size, legsWithOi: this.oi.size, dir: this.dir }; }
}

module.exports = { snapshot, judge, IvOiStore, lastAtOrBefore };
