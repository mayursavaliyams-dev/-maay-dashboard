'use strict';
/**
 * running-strikes.mount.js — the LIVE side of Running Strikes (S1 T183 step 2, owner order 2026-10-13, docs/255).
 *
 * Every minute (at the minute + ws close grace + 2 s, market days 09:15–15:31 IST):
 *   1. SNAPSHOT, for every option contract ws-bars routes (stocks ATM ±3, indices ATM ±10): the Dhan feed's OI, the
 *      exchange's session VWAP (atp) and best bid / ask, as they stand at the close (feed FULL mode). Kept in memory
 *      for 2 h per contract (OI series → flow).
 *   2. At a closed 3-min boundary (09:18, 09:21, …): running-strikes.js build() over every contract's FINAL 1-min bars
 *      with now = the boundary (a forming minute is never read). The answer of that slot is FROZEN: a later minute
 *      never changes it (no repaint). Kept for the day; the latest is GET /api/running-strikes.
 *   3. H5 (LOG-ONLY hypothesis): a contract reaching runScore ≥ running.h5_log_score is logged ONCE a day with its
 *      entry = that close, plus ONE random control contract from the same slot (score below the line, picked by a
 *      hash of slot + key — reproducible). Each later FINAL 1-min close is checked: ≥ entry × h5_target_x → TARGET,
 *      ≤ entry × (1 − h5_stop_pct %) → STOP, still open at 15:30 → EOD with the multiple. Rows are appended to
 *      data/running-strikes/h5.jsonl; judged at n ≥ h5_min_n events against the controls (Wilson 95 %).
 *
 *   GET /api/running-strikes?minScore=&type=stock|index&dir=up|down   latest closed slot (INFO_ONLY)
 *   GET /api/running-strikes/slots                                     today's frozen slots (counts only)
 *   GET /api/running-strikes/h5                                        H5 events + verdict
 *   GET /api/running-strikes/status                                    timer, last run, errors
 *
 * No order code, no broker REST call (reads the in-process feed + ws-bars only).
 */
const fs = require('fs');
const path = require('path');
const RS = require('./running-strikes');
const { dataDir } = require('./data-paths');

const MIN = 60e3;
const IST = 5.5 * 3600e3;
const OPEN_MIN = 9 * 60 + 15, CLOSE_MIN = 15 * 60 + 30;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const dayOf = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOfDay = (ms) => Math.floor(((ms + IST) % 864e5) / MIN);
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const hashOf = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h; };

/** Additive, bounded decision metadata. Never infer a timeframe for historical H5 rows.
 * Only known inputs are copied; future outcome fields cannot enter through object spread.
 * The quote features were sampled after close grace, so evaluation time is separate from slotEnd.
 */
function learningSnapshot(row = {}, out = {}, slotEnd) {
  const num = (x) => isNum(x) ? x : null;
  const bool = (x) => typeof x === 'boolean' ? x : null;
  const str = (x, max = 80) => typeof x === 'string' && x.length > 0 && x.length <= max ? x : null;
  const time = (x) => { const t = typeof x === 'string' ? Date.parse(x) : x; return isNum(t) && Math.abs(t) <= 864e13 ? t : null; };
  const iso = (x) => x === null ? null : new Date(x).toISOString();
  const slot = time(slotEnd), observed = time(out.decisionAt);
  const decision = observed !== null && slot !== null && observed >= slot ? observed : slot;
  const closeAt = time(row.candleCloseAt), source = str(row.bars, 40);
  const continuity = row.continuity || {}, liquidity = row.liquidity || {};
  const features = {};
  for (const key of ['runScore', 'rawPoints', 'close', 'runningSinceMinutes', 'multipleFromDayLow', 'multipleFromDayHigh',
    'r2_30m', 'r2_60m', 'slope_30m', 'higherLows', 'lowerHighs', 'candlesRead', 'greenPct', 'vwap', 'oiChg', 'volRatio', 'barsUsed']) features[key] = num(row[key]);
  features.direction = ['UP', 'DOWN', 'FLAT'].includes(row.direction) ? row.direction : null;
  features.flow = ['BUYING', 'SHORT_COVERING', 'WRITING', 'LONG_UNWINDING', 'FLAT', 'UNKNOWN'].includes(row.flow) ? row.flow : null;
  features.vwapSource = ['exchange-atp', 'computed-from-ws-bars'].includes(row.vwapSource) ? row.vwapSource : null;
  features.ema9Above21 = bool(row.ema9Above21); features.aboveVwap = bool(row.aboveVwap);
  features.continuity = { windowMin: num(continuity.windowMin), tradedMinutes: num(continuity.tradedMinutes), missingMinutes: num(continuity.missingMinutes), ok: bool(continuity.ok) };
  features.liquidity = { spreadPct: num(liquidity.spreadPct), maxPct: num(liquidity.maxPct), known: bool(liquidity.known), ok: bool(liquidity.ok) };
  let niftyContext = null;
  const ctx = out.niftyContext;
  if (ctx && ctx.ok === true && ctx.input && Array.isArray(ctx.input.rows) && ctx.input.rows.length <= 50 && decision !== null) {
    const checked = require('./nifty-contribution').validateSnapshot(ctx.input, decision);
    const contextAt = time(ctx.decisionAt);
    if (checked.ok && contextAt !== null && contextAt <= decision && contextAt >= time(ctx.input.windowEnd)) {
      niftyContext = { ...checked.snapshot, at: iso(decision), observedIndexPoints: num(ctx.observedIndexPoints),
        source: str(ctx.source, 200), weightSource: str(ctx.weightSource, 1000) };
    }
  }
  const snapshot = {
    schema: 1, decisionAt: iso(decision), decisionAtSource: observed !== null && observed === decision ? 'evaluation-clock' : 'slot-boundary-fallback',
    slotEnd: iso(slot), tfMin: Number.isInteger(out.tf) && out.tf > 0 && out.tf <= 1440 ? out.tf : null,
    contract: { key: str(row.key, 256), securityId: str(row.securityId, 80), underlying: str(row.underlying),
      optionType: ['CE', 'PE'].includes(row.optionType) ? row.optionType : null, strike: isNum(row.strike) && row.strike > 0 ? row.strike : null,
      expiry: typeof row.expiry === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.expiry) ? row.expiry : null,
      segment: ['STOCK', 'INDEX'].includes(row.segment) ? row.segment : null },
    closedBar: { at: iso(closeAt), source, final: closeAt === null || source === null || slot === null ? null : source === 'ws-trades' && closeAt <= slot },
    features, niftyContext,
  };
  // Clone the validated context as well: caller-owned objects never remain reachable.
  const cloned = JSON.parse(JSON.stringify(snapshot));
  const freeze = (x) => { if (x && typeof x === 'object') { Object.freeze(x); for (const v of Object.values(x)) freeze(v); } return x; };
  return freeze(cloned);
}

function wilson(k, n, z = 1.96) {
  if (!n) return { p: null, lo: null, hi: null };
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return { p: Math.round(p * 1000) / 1000, lo: Math.round(((c - m) / d) * 1000) / 1000, hi: Math.round(((c + m) / d) * 1000) / 1000 };
}

class RunningLive {
  constructor({ cfgFn, wsBarsFn, feedFn, nameOf, now, dir, niftyContextFn, timer = false, log = console } = {}) {
    this.cfgFn = cfgFn || (() => require('./option-config').load().running);
    this.wsBarsFn = wsBarsFn || (() => { try { return require('./ema-scanner/ws-bars').peek(); } catch (e) { this._err('ws-bars', e); return null; } });
    this.feedFn = feedFn || (() => { try { return require('./dhan-tick-feed').peek(); } catch (e) { this._err('feed', e); return null; } });
    this.nameOf = nameOf || ((o) => require('./contract-name').nameOf(o));
    this.now = now || (() => Date.now());
    this.niftyContextFn = niftyContextFn || ((o) => require('./stock-learning-context').captureNifty(o));
    this.dir = dir || dataDir('running-strikes', 'RUNNING_STRIKES_DIR');
    this.log = log;
    this.day = null;
    this.snaps = new Map();          // key → { oi: [{t, oi}], vwap, bid, ask, at }
    this.bars = new Map();           // key → { next (minute start ms), list: closed 1-min bars } — collected one minute at a time
    this.slots = new Map();          // slot end ms → frozen build() answer
    this.latest = null;
    this.h5 = { open: new Map(), loadedDay: null };
    this.stats = { minuteRuns: 0, slotRuns: 0, lastRunAt: null, lastSlot: null, lastMs: null, contracts: 0, snapshots: 0, h5Opened: 0, h5Closed: 0, errors: 0, lastError: null, skippedRuns: 0, lastSkip: null };
    this._timer = null;
    if (timer) this._arm();
  }
  _err(where, e) { this.stats.errors++; this.stats.lastError = `${new Date(this.now()).toISOString()} ${where}: ${String((e && e.message) || e).slice(0, 200)}`; if (this.stats.errors <= 5 || this.stats.errors % 100 === 0) this.log.warn(`[running-strikes] ${where}: ${e && e.message}`); }
  _cfg() { return this.cfgFn(); }
  _h5File() { return path.join(this.dir, 'h5.jsonl'); }
  _append(row) { fs.mkdirSync(this.dir, { recursive: true }); fs.appendFileSync(this._h5File(), JSON.stringify(row) + '\n'); }

  _newDay(day) {
    this.day = day; this.snaps = new Map(); this.bars = new Map(); this.slots = new Map(); this.latest = null;
    this.h5.open = new Map(); this.h5.loadedDay = day;
    /* a restart keeps tracking today's still-open H5 events (from the file); minutes the bot was down are not seen */
    for (const r of this.readH5()) if (r.day === day && r.type === 'open' && !r._closed) this.h5.open.set(r.id, { ...r, resumed: true });
  }

  /** every option contract ws-bars routes: [{ key, seg, id, meta }] */
  contracts() {
    const W = this.wsBarsFn();
    if (!W || !W.opts) return [];
    return [...W.opts.values()].map((o) => ({ key: o.key, seg: o.seg, id: o.id, meta: o.meta, builder: o.builder }));
  }

  /** 1. what the feed says at the close: OI, session VWAP (atp), best bid / ask */
  snapshot(t, list) {
    const f = this.feedFn();
    if (!f || !f.last) return 0;
    let n = 0;
    for (const c of list) {
      const q = f.last.get(`${c.seg}:${c.id}`);
      if (!q) continue;
      let s = this.snaps.get(c.key); if (!s) { s = { oi: [], vwap: null, bid: null, ask: null, at: null }; this.snaps.set(c.key, s); }
      if (isNum(q.oi) && q.oi > 0) { s.oi.push({ t, oi: q.oi }); while (s.oi.length && s.oi[0].t < t - 120 * MIN) s.oi.shift(); }
      s.vwap = isNum(q.atp) && q.atp > 0 ? q.atp : null;
      const d = q.depth && q.depthOk ? q.depth : null;
      s.bid = d && d.buy[0] && d.buy[0].price > 0 ? d.buy[0].price : null;
      s.ask = d && d.sell[0] && d.sell[0].price > 0 ? d.sell[0].price : null;
      s.at = isNum(q.at) ? q.at : t;
      n++;
    }
    this.stats.snapshots = n;
    return n;
  }

  /** the newly closed 1-min answers of every contract (FINAL bar / NO_TRADE; an UNCOVERED minute is left out = a gap).
      Asked once per minute per contract (the builders keep no answer cache: rebuilding the whole day every slot would
      cost ~1,400 × 375 rebuilds). */
  collect(minuteEnd, list, now) {
    const open = dayStart(dayOf(minuteEnd)) + OPEN_MIN * MIN;
    for (const c of list) {
      if (!c.builder || typeof c.builder.wsFinal !== 'function') continue;
      let b = this.bars.get(c.key); if (!b) { b = { next: open, list: [] }; this.bars.set(c.key, b); }
      for (let t = b.next; t + MIN <= minuteEnd; t += MIN) {
        const r = c.builder.wsFinal(1, t, now);
        if (r.state === 'WAIT') break;
        if (r.state === 'FINAL') b.list.push({ t, state: 'FINAL', o: r.bar.o, h: r.bar.h, l: r.bar.l, c: r.bar.c, v: r.bar.v ?? null });
        else if (r.state === 'NO_TRADE') b.list.push({ t, untraded: true });
        b.next = t + MIN;
      }
    }
  }

  /** 2. one closed slot → the frozen answer */
  evaluate(slotEnd, list) {
    const cfg = this._cfg();
    const input = [];
    for (const c of list) {
      const b = this.bars.get(c.key);
      if (!b || !b.list.length) continue;
      const bars = b.list;
      const m = c.meta || {};
      const s = this.snaps.get(c.key) || {};
      const fresh = isNum(s.at) && slotEnd - s.at <= 2 * MIN;
      input.push({ key: c.key, securityId: String(c.id), underlying: m.sym, expiry: m.expiry || null, strike: m.strike, optionType: m.type, segment: m.src,
        contractName: this.nameOf({ underlying: m.sym, optionType: m.type, strike: m.strike, expiry: m.expiry, securityId: c.id }),
        bars, oiSeries: s.oi || [],
        bid: fresh ? s.bid : null, ask: fresh ? s.ask : null, vwap: fresh ? s.vwap : null, src: 'ws-trades' });
    }
    const out = RS.build(input, { now: slotEnd, cfg });
    out.slot = new Date(slotEnd).toISOString(); out.tf = cfg.tf_min; out.contractsSeen = list.length; out.contractsWithBars = input.length;
    const decisionAt = this.now();
    out.decisionAt = new Date(decisionAt).toISOString();
    try { out.niftyContext = this.niftyContextFn({ wsBars: this.wsBarsFn(), slotEnd, decisionAt }); }
    catch (e) { this._err('learning context', e); out.niftyContext = null; }
    this.slots.set(slotEnd, out);
    this.latest = out;
    this.stats.slotRuns++; this.stats.lastSlot = out.slot; this.stats.contracts = input.length;
    return out;
  }

  /** 3a. H5: open events for runScore ≥ the line (once a day per contract) + one control each */
  openH5(out, slotEnd) {
    const cfg = this._cfg();
    const day = dayOf(slotEnd);
    const hits = out.rows.filter((r) => r.runScore >= cfg.h5_log_score);
    const pool = out.rows.filter((r) => r.runScore < cfg.h5_log_score && isNum(r.close) && r.close > 0);
    for (const r of hits) {
      const id = `${day}|${r.key}`;
      if (this.h5.open.has(id) || this._loggedToday(id)) continue;
      const ev = { type: 'open', kind: 'EVENT', id, day, at: out.slot, key: r.key, contractName: r.contractName, segment: r.segment, runScore: r.runScore, entry: r.close,
        target: Math.round(r.close * cfg.h5_target_x * 100) / 100, stop: Math.round(r.close * (1 - cfg.h5_stop_pct / 100) * 100) / 100, rule: `TARGET ≥ ${cfg.h5_target_x}× · STOP ≤ −${cfg.h5_stop_pct}% · FINAL 1-min closes`, controlId: null,
        learning: learningSnapshot(r, out, slotEnd) };
      if (pool.length) {
        const k = pool[hashOf(out.slot + '|' + r.key) % pool.length];
        const cid = `${day}|${r.key}|control|${k.key}`;
        ev.controlId = cid;
        const cev = { type: 'open', kind: 'CONTROL', id: cid, day, at: out.slot, key: k.key, contractName: k.contractName, segment: k.segment, runScore: k.runScore, entry: k.close,
          target: Math.round(k.close * cfg.h5_target_x * 100) / 100, stop: Math.round(k.close * (1 - cfg.h5_stop_pct / 100) * 100) / 100, forEvent: id,
          learning: learningSnapshot(k, out, slotEnd) };
        this._append(cev); this.h5.open.set(cid, cev);
      }
      this._append(ev); this.h5.open.set(id, ev);
      this.stats.h5Opened++;
    }
  }
  _loggedToday(id) { return this.readH5().some((r) => r.id === id); }

  /** 3b. each newly closed minute: TARGET / STOP; 15:30 → EOD */
  trackH5(t) {
    if (!this.h5.open.size) return;
    const W = this.wsBarsFn();
    const mins = W && typeof W.optionMinutes === 'function' ? W.optionMinutes(this.day) : new Map();
    const open = dayStart(this.day) + OPEN_MIN * MIN;
    const eod = minOfDay(t) >= CLOSE_MIN;
    for (const [id, ev] of [...this.h5.open]) {
      const s = mins.get(ev.key);
      const from = Math.floor((Date.parse(ev.at) - open) / MIN);
      let res = null, last = null;
      if (s && s.p) {
        for (let i = Math.max(0, from); i < s.p.length; i++) {
          if (s.st[i] !== 1 || !isNum(s.p[i])) continue;
          last = s.p[i];
          if (s.p[i] >= ev.target) { res = { outcome: 'TARGET', at: new Date(open + (i + 1) * MIN).toISOString(), price: s.p[i] }; break; }
          if (s.p[i] <= ev.stop) { res = { outcome: 'STOP', at: new Date(open + (i + 1) * MIN).toISOString(), price: s.p[i] }; break; }
        }
      }
      if (!res && eod) res = { outcome: 'EOD', at: new Date(t).toISOString(), price: last, why: last === null ? 'no FINAL close after the event (contract not on the feed after a restart / untraded)' : null };
      if (res) {
        const row = { type: 'close', kind: ev.kind, id, day: ev.day, key: ev.key, contractName: ev.contractName, entry: ev.entry, ...res, multiple: isNum(res.price) && ev.entry > 0 ? Math.round((res.price / ev.entry) * 100) / 100 : null, resumed: !!ev.resumed };
        this._append(row); this.h5.open.delete(id); this.stats.h5Closed++;
      }
    }
  }

  /** the minute job */
  onMinute(t = this.now()) {
    const day = dayOf(t);
    const m = minOfDay(t);
    const cfg = this._cfg();
    if (!cfg.enabled) { this.stats.skippedRuns++; this.stats.lastSkip = 'running.enabled = false'; return null; }
    if (m < OPEN_MIN + 1 || m > CLOSE_MIN + 1) return null;
    const W = this.wsBarsFn();
    if (!W || W.day !== day) { this.stats.skippedRuns++; this.stats.lastSkip = !W ? 'ws-bars not mounted' : `ws-bars day ${W.day} ≠ ${day} (holiday / not started)`; return null; }
    if (this.day !== day) this._newDay(day);
    const t0 = Date.now();
    const list = this.contracts();
    const minuteEnd = dayStart(day) + m * MIN;                  // the minute that just closed ends here
    this.snapshot(minuteEnd, list);
    this.collect(minuteEnd, list, t);
    let out = null;
    const sinceOpen = m - OPEN_MIN;
    if (sinceOpen > 0 && sinceOpen % cfg.tf_min === 0 && !this.slots.has(minuteEnd)) {
      out = this.evaluate(minuteEnd, list);
      try { this.openH5(out, minuteEnd); } catch (e) { this._err('H5 open', e); }
    }
    try { this.trackH5(minuteEnd); } catch (e) { this._err('H5 track', e); }
    this.stats.minuteRuns++; this.stats.lastRunAt = new Date(t).toISOString(); this.stats.lastMs = Date.now() - t0;
    return out;
  }
  _arm() {
    let grace = 1500; try { grace = require('./ema-scanner/config').load().candles.wsCloseGraceMs; } catch (e) { this._err('ema-scanner config (grace)', e); }
    const wait = MIN - (Date.now() % MIN) + grace + 2000;
    this._timer = setTimeout(() => { try { this.onMinute(this.now()); } catch (e) { this._err('minute job', e); } this._arm(); }, wait);
    if (this._timer.unref) this._timer.unref();
  }
  stop() { if (this._timer) clearTimeout(this._timer); this._timer = null; }

  readH5() {
    let text = '';
    try { text = fs.readFileSync(this._h5File(), 'utf8'); } catch (e) { if (e.code !== 'ENOENT') this._err('h5 read', e); return []; }
    const rows = [];
    for (const line of text.split('\n')) { if (!line.trim()) continue; try { rows.push(JSON.parse(line)); } catch (e) { this.stats.h5BadLines = (this.stats.h5BadLines || 0) + 1; } }
    const closed = new Set(rows.filter((r) => r.type === 'close').map((r) => r.id));
    for (const r of rows) if (r.type === 'open') r._closed = closed.has(r.id);
    return rows;
  }

  /** H5 verdict: events' TARGET-before-STOP rate vs the controls' */
  h5Summary() {
    const cfg = this._cfg();
    const rows = this.readH5();
    const closes = new Map(rows.filter((r) => r.type === 'close').map((r) => [r.id, r]));
    const tally = (kind) => {
      const opened = rows.filter((r) => r.type === 'open' && r.kind === kind);
      const done = opened.map((r) => closes.get(r.id)).filter(Boolean);
      const hit = done.filter((r) => r.outcome === 'TARGET').length;
      return { opened: opened.length, resolved: done.length, target: hit, stop: done.filter((r) => r.outcome === 'STOP').length, eod: done.filter((r) => r.outcome === 'EOD').length, hitRate: wilson(hit, done.length) };
    };
    const ev = tally('EVENT'), ct = tally('CONTROL');
    let verdict = 'PENDING', why = `${ev.resolved} of ${cfg.h5_min_n} resolved events — judged at n ≥ ${cfg.h5_min_n}`;
    if (ev.resolved >= cfg.h5_min_n) {
      const pass = ct.resolved >= 10 && ev.hitRate.lo !== null && ct.hitRate.p !== null && ev.hitRate.lo > ct.hitRate.p;
      verdict = pass ? 'PASS' : 'FAIL';
      why = `events hit ${ev.hitRate.p} (95% CI ${ev.hitRate.lo}–${ev.hitRate.hi}, n ${ev.resolved}) vs random controls ${ct.hitRate.p} (n ${ct.resolved}); PASS needs the events' lower bound above the controls' rate`;
    }
    return { hypothesis: 'H5', info: 'LOG-ONLY', rule: `runScore ≥ ${cfg.h5_log_score} → hit = a FINAL 1-min close ≥ ${cfg.h5_target_x}× entry before one ≤ −${cfg.h5_stop_pct}% (EOD = miss); vs one random contract below the line at the same slot`, events: ev, controls: ct, verdict, why, file: path.relative(__dirname, this._h5File()).replace(/\\/g, '/') };
  }

  status() {
    return { day: this.day, slots: this.slots.size, latestSlot: this.latest ? this.latest.slot : null, h5Open: this.h5.open.size, timer: !!this._timer, stats: { ...this.stats } };
  }
}

let LIVE = null;

function mount(app, opts = {}) {
  const L = new RunningLive({ timer: opts.timer !== false, ...opts });
  LIVE = L;
  try {
    require('./option-config').registerConsumer('running-strikes', Object.keys(require('./option-config').SCHEMA).filter((k) => k.startsWith('running.'))
      .map((key) => ({ key, status: 'wired', target: 'running-strikes.js / running-strikes.mount.js', applies: 'next closed candle', note: 'T183 (docs/255)' })));
  } catch (e) { L._err('registerConsumer', e); }

  app.get('/api/running-strikes', (req, res) => {
    const q = req.query || {};
    const minScore = Number.isFinite(Number(q.minScore)) ? Number(q.minScore) : 1;
    const type = String(q.type || '').toLowerCase();
    const dir = String(q.dir || '').toLowerCase();
    const L0 = L.latest;
    if (!L0) {
      // asOf = when this empty answer was made (S2 18:37: the age chip needs one); lastRunAt null = never evaluated in this process
      return res.json({ ok: true, info: 'INFO_ONLY', rows: [], n: 0, slot: null, bars: 'ws-trades',
        asOf: new Date(L.now()).toISOString(), asOfIs: 'answer time — no candle evaluated yet', lastRunAt: L.stats.lastRunAt,
        why: L.stats.lastSkip || 'no closed 3-min candle evaluated yet today (market closed, the feed not live, or the bot started after the close)', h5: L.h5Summary() });
    }
    let rows = L0.rows.filter((r) => (dir === 'up' ? r.runScore >= minScore : dir === 'down' ? r.runScore <= -minScore : Math.abs(r.runScore) >= minScore));
    if (type === 'stock') rows = rows.filter((r) => r.segment === 'STOCK'); else if (type === 'index') rows = rows.filter((r) => r.segment === 'INDEX');
    const why = {}; for (const s of L0.skipped) { const k = String(s.why).replace(/^\d+ /, 'N '); why[k] = (why[k] || 0) + 1; }
    res.json({ ok: true, info: 'INFO_ONLY', rule: L0.rule, slot: L0.slot, tf: L0.tf, asOf: L0.asOf, bars: 'ws-trades', filter: { minScore, type: type || 'all', dir: dir || 'both' },
      universe: { contracts: L0.contractsSeen, withBars: L0.contractsWithBars, scored: L0.n, skipped: L0.skipped.length, skippedWhy: why },
      n: rows.length, rows, h5: L.h5Summary() });
  });
  app.get('/api/running-strikes/slots', (req, res) => {
    res.json({ ok: true, day: L.day, slots: [...L.slots.values()].map((s) => ({ slot: s.slot, scored: s.n, ge7: s.rows.filter((r) => r.runScore >= 7).length, le7: s.rows.filter((r) => r.runScore <= -7).length, top: s.rows[0] ? { contractName: s.rows[0].contractName, runScore: s.rows[0].runScore } : null })) });
  });
  app.get('/api/running-strikes/h5', (req, res) => {
    const rows = L.readH5();
    res.json({ ok: true, ...L.h5Summary(), recent: rows.slice(-60).map(({ _closed, ...r }) => r) });
  });
  app.get('/api/running-strikes/status', (req, res) => res.json({ ok: true, ...L.status() }));
  return L;
}

module.exports = { RunningLive, learningSnapshot, mount, wilson, peek: () => LIVE };
