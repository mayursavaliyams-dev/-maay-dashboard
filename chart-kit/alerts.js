'use strict';
/**
 * chart-kit/alerts — the owner's own chart alerts (Pro Chart phase 8, docs/CHART-KIT-PLAN-2026-11-29.md).
 * Owner 29-11: bot inbox + browser notification, no expiry, up to 1,000, evaluated on the SERVER (page closed is fine).
 *
 * RULE   { id, name, symbol | symbols[] (watchlist), strike?, type?, expiry?, tf, conds:[{left, op, right}], mode, cooldownSec,
 *          enabled, origin, createdAt, firedAt, fires }
 *   operand  {k:'price'}                     last traded price (live tick)
 *            {k:'value', v}                  a number
 *            {k:'chg'}                       % change vs previous close (feed's prevClose)
 *            {k:'dayHigh'} / {k:'dayLow'}    today's high / low (feed)
 *            {k:'close'}                     close of the last CLOSED tf bar
 *            {k:'ind', id, params, out}      indicator output on the last closed tf bar (same code as the chart)
 *            {k:'line', t1, p1, t2, p2, ray} a drawn line, its price at "now" (trend: only between t1..t2; ray: after t1)
 *   op       gt · lt · xup (crosses above) · xdn (crosses below) · x (crosses either way)
 *   All conditions must hold (AND). mode 'once' turns the rule off after it fires; 'every' waits cooldownSec.
 *
 * HOW IT IS EVALUATED (and what it costs)
 *   · price-type rules (no 'close' / 'ind') — on every live tick of that instrument from the bot's ONE Dhan feed
 *     (second-level; 0 extra Dhan calls). The feed only carries what the bot already streams (218 stocks, indices,
 *     option ladders). An instrument with no tick for 2 minutes is POLLED every 60 s (1 Dhan call, ≤ 20 instruments).
 *   · bar-type rules ('close' / 'ind') — once per closed tf bar, 5 s after the close, from the chart-kit store
 *     (past days from disk; today's 1-minute rows: one shared read, 15 s cache). ≤ 25 instruments.
 *   · only on NSE trading days 09:15–15:30 IST. Outside that nothing is asked.
 *   Over a cap → the rule's status says so (never silently dropped).
 * INFO_ONLY: an alert is a message. No order code here.
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomicSync } = require('../safe-write');

const MAX_RULES = 1000, MAX_WATCH = 250, MAX_CONDS = 5;
const CAP_BAR_INSTR = 25, CAP_POLL_INSTR = 20;
const OPS = ['gt', 'lt', 'xup', 'xdn', 'x'];
const KINDS = ['price', 'value', 'chg', 'dayHigh', 'dayLow', 'close', 'ind', 'line'];
const IST = 5.5 * 3600e3;
const istHm = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const istStamp = (ms) => new Date(ms + IST).toISOString().slice(0, 19).replace('T', ' ');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const fmt = (v) => (v == null ? '—' : Math.abs(v) >= 100 ? v.toFixed(2) : v.toFixed(4).replace(/0+$/, '').replace(/\.$/, ''));

function opText(op) { return { gt: 'ઉપર છે', lt: 'નીચે છે', xup: 'ઉપર ક્રોસ', xdn: 'નીચે ક્રોસ', x: 'ક્રોસ' }[op] || op; }
function operandText(o) {
  if (!o) return '?';
  switch (o.k) {
    case 'price': return 'ભાવ';
    case 'value': return String(o.v);
    case 'chg': return '% ફેરફાર';
    case 'dayHigh': return 'દિવસ high';
    case 'dayLow': return 'દિવસ low';
    case 'close': return 'close';
    case 'ind': return String(o.id).toUpperCase() + (o.params && Object.keys(o.params).length ? '(' + Object.values(o.params).join(',') + ')' : '') + (o.out ? '.' + o.out : '');
    case 'line': return o.ray ? 'ray line' : 'trend line';
    default: return o.k;
  }
}
function ruleText(r) { return r.conds.map((c) => operandText(c.left) + ' ' + opText(c.op) + ' ' + operandText(c.right)).join(' અને '); }
const isBarOperand = (o) => o && (o.k === 'close' || o.k === 'ind');
const isBarRule = (r) => r.conds.some((c) => isBarOperand(c.left) || isBarOperand(c.right));

/** validate + normalise a rule from the page. → { rule } | { error } */
function normalise(input, IND) {
  const x = input || {};
  const symOk = (s) => /^[A-Z0-9&_-]{1,30}$/.test(s);
  const symbol = x.symbol ? String(x.symbol).trim().toUpperCase() : null;
  let symbols = Array.isArray(x.symbols) ? [...new Set(x.symbols.map((s) => String(s).trim().toUpperCase()).filter(Boolean))] : null;
  if (symbols && !symbols.length) symbols = null;
  if (!symbol && !symbols) return { error: 'symbol required' };
  if (symbol && !symOk(symbol)) return { error: 'bad symbol' };
  if (symbols && (symbols.length > MAX_WATCH || !symbols.every(symOk))) return { error: `watchlist: up to ${MAX_WATCH} valid symbols` };
  const tf = x.tf == null ? 5 : Number(x.tf);
  if (![1, 2, 3, 5, 10, 15, 25, 30, 45, 60, 75, 125].includes(tf)) return { error: 'tf must be a minute timeframe' };
  const conds = Array.isArray(x.conds) ? x.conds : [];
  if (!conds.length || conds.length > MAX_CONDS) return { error: `1..${MAX_CONDS} conditions` };
  const opnd = (o) => {
    if (!o || !KINDS.includes(o.k)) return null;
    if (o.k === 'value') return num(Number(o.v)) == null ? null : { k: 'value', v: Number(o.v) };
    if (o.k === 'line') {
      const t1 = Number(o.t1), t2 = Number(o.t2), p1 = Number(o.p1), p2 = Number(o.p2);
      if (![t1, t2, p1, p2].every(Number.isFinite) || t1 === t2) return null;
      return t1 < t2 ? { k: 'line', t1, p1, t2, p2, ray: !!o.ray } : { k: 'line', t1: t2, p1: p2, t2: t1, p2: p1, ray: !!o.ray };
    }
    if (o.k === 'ind') {
      const def = IND && IND.LIST.find((d) => d.id === o.id); if (!def) return null;
      const out = o.out && def.outputs.some((q) => q.k === o.out) ? o.out : def.outputs[0].k;
      const params = {}; for (const inp of def.inputs) if (o.params && o.params[inp.k] !== undefined) params[inp.k] = o.params[inp.k];
      return { k: 'ind', id: def.id, params, out };
    }
    return { k: o.k };
  };
  const clean = [];
  for (const c of conds) {
    const left = opnd(c.left), right = opnd(c.right);
    if (!left || !right || !OPS.includes(c.op)) return { error: 'bad condition' };
    clean.push({ left, op: c.op, right });
  }
  if (symbols && clean.some((c) => isBarOperand(c.left) || isBarOperand(c.right) || c.left.k === 'line' || c.right.k === 'line'))
    return { error: 'watchlist alerts use price / % change / day high-low / numbers (no indicator or line on many symbols)' };
  const strike = x.strike == null || x.strike === '' ? null : Number(x.strike);
  const type = x.type ? String(x.type).toUpperCase() : null;
  if (strike != null && (!Number.isFinite(strike) || !['CE', 'PE'].includes(type))) return { error: 'option needs strike + CE|PE' };
  const mode = x.mode === 'every' ? 'every' : 'once';
  const cooldownSec = Math.max(10, Math.min(86400, Number(x.cooldownSec) || 300));
  const rule = { name: String(x.name || '').slice(0, 80), symbol: symbols ? null : symbol, symbols, strike, type: strike != null ? type : null,
    expiry: strike != null && x.expiry ? String(x.expiry).slice(0, 10) : null, tf, conds: clean, mode, cooldownSec,
    enabled: x.enabled !== false, origin: ['price', 'indicator', 'drawing', 'builder', 'watchlist'].includes(x.origin) ? x.origin : 'builder' };
  if (!rule.name) rule.name = (symbols ? symbols.length + ' stocks' : symbol + (strike != null ? ' ' + strike + ' ' + type : '')) + ': ' + ruleText(rule);
  return { rule };
}

class ChartAlerts {
  /**
   * @param {object} o
   * @param {string} o.file              rules file
   * @param {function} o.resolve        (rule, symbol) → target {segment, securityId, …} | null
   * @param {object} o.store            chart-kit BarStore (bars, todayRows)
   * @param {function} o.peekFeed       () → the shared dhan-tick-feed or null
   * @param {object} o.alerts           bot inbox sender (alerts.js: send({id,title,body,kind}))
   * @param {object} o.IND              indicator module (public/js/chart-kit/indicators.js)
   * @param {function} [o.isTradingDay] (day) → boolean
   */
  constructor(o) {
    this.o = o; this.now = o.now || Date.now;
    this.rules = []; this.deleted = []; this.fires = [];
    this.st = new Map();          // ruleId|symbol → { prev: {condIndex: diff}, lastEvalAt, lastBar, status, value }
    this.lastTick = new Map();    // key → { at, q }
    this.keyRules = new Map();    // key → Set(ruleId|symbol)   (price-type rules)
    this.targets = new Map();     // ruleId|symbol → target | null
    this.feed = null; this.timer = null; this.saveT = null;
    this.stats = { ticks: 0, evals: 0, barEvals: 0, polls: 0, fired: 0, sendErrors: 0, lastError: null, overCap: 0 };
    this._onTick = (k, q) => { try { this.onTick(k, q); } catch (e) { this.stats.lastError = String(e.message || e).slice(0, 160); } };
    this.load();
  }
  /* ── storage ── */
  load() {
    try {
      const text = fs.readFileSync(this.o.file, 'utf8');
      const j = JSON.parse(text); /* validated on the next lines: arrays of rule objects */
      if (j && Array.isArray(j.rules)) this.rules = j.rules.filter((r) => r && r.id && Array.isArray(r.conds));
      if (j && Array.isArray(j.deleted)) this.deleted = j.deleted.slice(-500);
      if (j && Array.isArray(j.fires)) this.fires = j.fires.slice(-300);
    } catch (e) { if (e.code !== 'ENOENT') this.stats.lastError = 'load ' + e.message; }
    this.reindex();
  }
  save() {
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => {
      try { fs.mkdirSync(path.dirname(this.o.file), { recursive: true }); writeFileAtomicSync(this.o.file, JSON.stringify({ savedAt: new Date(this.now()).toISOString(), rules: this.rules, deleted: this.deleted, fires: this.fires }, null, 1)); }
      catch (e) { this.stats.lastError = 'save ' + e.message; }
    }, 300);
  }
  /* ── rules ── */
  add(input) {
    if (this.rules.length >= MAX_RULES) return { error: `up to ${MAX_RULES} alerts` };
    const r = normalise(input, this.o.IND); if (r.error) return r;
    const rule = { id: 'a' + this.now().toString(36) + Math.random().toString(36).slice(2, 6), ...r.rule, createdAt: new Date(this.now()).toISOString(), firedAt: null, fires: 0 };
    this.rules.push(rule); this.reindex(); this.save();
    return { rule };
  }
  update(id, patch) {
    const i = this.rules.findIndex((r) => r.id === id); if (i < 0) return { error: 'not found' };
    const cur = this.rules[i];
    const merged = { ...cur, ...patch, conds: patch && patch.conds ? patch.conds : cur.conds };
    const r = normalise(merged, this.o.IND); if (r.error) return r;
    this.rules[i] = { ...cur, ...r.rule, id: cur.id, createdAt: cur.createdAt, firedAt: cur.firedAt, fires: cur.fires, updatedAt: new Date(this.now()).toISOString() };
    for (const k of [...this.st.keys()]) if (k.startsWith(id + '|')) this.st.delete(k);    // new levels start a fresh cross state
    this.reindex(); this.save();
    return { rule: this.rules[i] };
  }
  /** soft delete: kept in `deleted` (last 500) — owner's no-hard-delete rule */
  remove(id) {
    const i = this.rules.findIndex((r) => r.id === id); if (i < 0) return { error: 'not found' };
    const [r] = this.rules.splice(i, 1); this.deleted.push({ ...r, deletedAt: new Date(this.now()).toISOString() }); this.deleted = this.deleted.slice(-500);
    this.reindex(); this.save();
    return { ok: true };
  }
  list(symbol) {
    const s = symbol ? String(symbol).toUpperCase() : null;
    const rows = this.rules.filter((r) => !s || r.symbol === s || (r.symbols && r.symbols.includes(s)));
    return rows.map((r) => ({ ...r, text: ruleText(r), status: this.statusOf(r) }));
  }
  statusOf(r) {
    const syms = r.symbols || [r.symbol], out = { kind: isBarRule(r) ? 'bar' : 'tick', items: [] };
    for (const s of syms.slice(0, 5)) { const x = this.st.get(r.id + '|' + s); out.items.push({ symbol: s, how: x ? x.how : 'રાહ', value: x ? x.value : null, at: x ? x.at : null }); }
    return out;
  }
  pairs(r) { return (r.symbols || [r.symbol]).map((s) => [r, s]); }
  reindex() {
    this.keyRules.clear();
    for (const r of this.rules) {
      if (!r.enabled || isBarRule(r)) continue;
      for (const [, s] of this.pairs(r)) {
        const tg = this.targetOf(r, s); if (!tg) continue;
        const k = `${String(tg.segment).toUpperCase()}:${Number(tg.securityId)}`;
        if (!this.keyRules.has(k)) this.keyRules.set(k, new Set());
        this.keyRules.get(k).add(r.id + '|' + s);
      }
    }
  }
  targetOf(r, s) {
    const key = r.id + '|' + s;
    if (!this.targets.has(key)) { let t = null; try { t = this.o.resolve(r, s); } catch (e) { t = null; this.stats.lastError = 'resolve ' + e.message; } this.targets.set(key, t); }
    return this.targets.get(key);
  }
  ruleById(id) { return this.rules.find((r) => r.id === id) || null; }

  /* ── evaluation ── */
  inSession(ms) {
    const day = istDay(ms);
    let td = true; try { td = this.o.isTradingDay ? this.o.isTradingDay(day) : true; } catch (e) { td = true; this.stats.lastError = 'calendar ' + e.message; }
    const m = istHm(ms);
    return td && m >= 9 * 60 + 15 && m <= 15 * 60 + 30;
  }
  ensureFeed() {
    const f = this.o.peekFeed ? this.o.peekFeed() : null;
    if (!f || f === this.feed || typeof f.on !== 'function') return;
    if (this.feed && this.feed.removeListener) this.feed.removeListener('tick', this._onTick);
    this.feed = f; f.on('tick', this._onTick);
  }
  onTick(k, q) {
    this.stats.ticks++;
    this.lastTick.set(k, { at: this.now(), q });
    const set = this.keyRules.get(k); if (!set) return;
    if (!this.inSession(this.now())) return;
    for (const rs of set) {
      const [id, s] = rs.split('|'); const r = this.ruleById(id); if (!r || !r.enabled) continue;
      const st = this.state(r, s);
      if (this.now() - (st.tickAt || 0) < 200) continue;      // ≤ 5 evaluations per second per rule
      st.tickAt = this.now();
      this.evalRule(r, s, this.quoteCtx(q), 'tick');
    }
  }
  state(r, s) { const k = r.id + '|' + s; let x = this.st.get(k); if (!x) { x = { prev: {}, how: 'રાહ' }; this.st.set(k, x); } return x; }
  quoteCtx(q) {
    const p = num(Number(q && q.last_price)), pc = q && q.ohlc ? num(Number(q.ohlc.close)) : null;
    return { price: p, chg: p != null && pc > 0 ? (p / pc - 1) * 100 : null, dayHigh: q && q.ohlc ? num(Number(q.ohlc.high)) || null : null, dayLow: q && q.ohlc ? num(Number(q.ohlc.low)) || null : null, nowSec: Math.floor(this.now() / 1000) };
  }
  valueOf(o, ctx, idx) {
    switch (o.k) {
      case 'value': return o.v;
      case 'price': return ctx.price;
      case 'chg': return ctx.chg;
      case 'dayHigh': return ctx.dayHigh;
      case 'dayLow': return ctx.dayLow;
      case 'close': return ctx.bars ? ctx.bars.c[idx] : null;
      case 'ind': return ctx.ind ? (ctx.ind[JSON.stringify(o)] || [])[idx] ?? null : null;
      case 'line': {
        const t = ctx.bars ? ctx.bars.t[idx] : ctx.nowSec;
        if (t < o.t1 || (!o.ray && t > o.t2)) return null;
        return o.p1 + (o.p2 - o.p1) * (t - o.t1) / (o.t2 - o.t1);
      }
      default: return null;
    }
  }
  /** ctx: tick context, or bar context {bars:{t,c}, ind, idx, prevIdx}. Cross = sign of (left−right) changed since the last evaluation. */
  evalRule(r, s, ctx, how) {
    this.stats.evals++;
    const st = this.state(r, s);
    let all = true, shown = null;
    r.conds.forEach((c, i) => {
      const L = this.valueOf(c.left, ctx, ctx.idx), R = this.valueOf(c.right, ctx, ctx.idx);
      if (shown == null) shown = L;
      if (L == null || R == null) { all = false; return; }
      const d = L - R;
      let prevD = st.prev[i];
      if (ctx.bars && ctx.prevIdx != null) {      // bar rules: the previous closed bar, not the previous evaluation
        const L0 = this.valueOf(c.left, ctx, ctx.prevIdx), R0 = this.valueOf(c.right, ctx, ctx.prevIdx);
        prevD = L0 == null || R0 == null ? undefined : L0 - R0;
      }
      st.prev[i] = d;
      let okc;
      if (c.op === 'gt') okc = d > 0;
      else if (c.op === 'lt') okc = d < 0;
      else if (prevD === undefined || prevD === null) okc = false;     // the first look only sets the side
      else if (c.op === 'xup') okc = prevD <= 0 && d > 0;
      else if (c.op === 'xdn') okc = prevD >= 0 && d < 0;
      else okc = (prevD <= 0 && d > 0) || (prevD >= 0 && d < 0);
      if (!okc) all = false;
    });
    st.how = how === 'tick' ? 'live tick' : how === 'poll' ? 'poll 60 s' : 'bar close'; st.value = shown; st.at = new Date(this.now()).toISOString();
    if (!all) return false;
    if (r.mode === 'every' && st.firedAt && this.now() - st.firedAt < r.cooldownSec * 1000) return false;
    /* watchlist + once = once per stock per day (the rule stays on for the other stocks and the next day) */
    if (r.symbols && r.mode === 'once') { const today = istDay(this.now()); if (this.fires.some((f) => f.rule === r.id && f.symbol === s && istDay(Date.parse(f.at)) === today)) return false; }
    st.firedAt = this.now();
    this.fire(r, s, shown);
    return true;
  }
  fire(r, s, value) {
    this.stats.fired++;
    const at = this.now();
    r.firedAt = new Date(at).toISOString(); r.fires = (r.fires || 0) + 1;
    if (r.mode === 'once' && !r.symbols) { r.enabled = false; this.reindex(); }
    const title = `🔔 ${s}${r.strike != null ? ' ' + (r.expiry || 'expiry ?') + ' ' + r.type + ' ' + r.strike : ''}: ${ruleText(r)}`.slice(0, 160);   // full contract: symbol expiry type strike
    const body = [`${r.name}`, `હાલ: ${fmt(value)} · ${istStamp(at)} IST · ${r.tf}m`, r.mode === 'once' ? (r.symbols ? 'watchlist: આ stock માટે આજે એક વાર' : 'એક વાર — alert હવે બંધ') : `ફરી: ${r.cooldownSec} s પછી`, 'INFO_ONLY — chart alert, કોઈ order નહીં'].join('\n');
    const row = { id: `chart-alert:${r.id}:${s}:${at}`, rule: r.id, symbol: s, at: new Date(at).toISOString(), value, title };
    this.fires.push(row); this.fires = this.fires.slice(-300);
    this.save();
    if (this.o.alerts && typeof this.o.alerts.send === 'function') {
      Promise.resolve(this.o.alerts.send({ id: row.id, title, body, kind: 'chart-alert' })).catch((e) => { this.stats.sendErrors++; this.stats.lastError = 'send ' + e.message; });
    }
    if (typeof this.o.onFire === 'function') this.o.onFire(row);
  }
  /* bar rules (and polled price rules), every 5 s */
  async tick() {
    this.ensureFeed();
    const now = this.now(); if (!this.inSession(now)) return;
    const barRules = [], pollPairs = [];
    for (const r of this.rules) {
      if (!r.enabled) continue;
      if (isBarRule(r)) barRules.push(r);
      else for (const [, s] of this.pairs(r)) {
        const tg = this.targetOf(r, s); if (!tg) { this.state(r, s).how = 'symbol મળ્યો નથી'; continue; }
        const k = `${String(tg.segment).toUpperCase()}:${Number(tg.securityId)}`, lt = this.lastTick.get(k);
        if (!lt || now - lt.at > 120e3) pollPairs.push([r, s, tg, k]);
      }
    }
    /* bar rules: instruments within the cap, each tf evaluated once per closed bar */
    const instr = new Map();
    for (const r of barRules) { const tg = this.targetOf(r, r.symbol); if (!tg) { this.state(r, r.symbol).how = 'symbol મળ્યો નથી'; continue; } const k = `${String(tg.segment).toUpperCase()}:${Number(tg.securityId)}`; if (!instr.has(k)) instr.set(k, { tg, rules: [] }); instr.get(k).rules.push(r); }
    let n = 0;
    for (const [k, x] of instr) {
      if (++n > CAP_BAR_INSTR) { for (const r of x.rules) this.state(r, r.symbol).how = `cap ${CAP_BAR_INSTR} instruments પાર — evaluate થતું નથી`; this.stats.overCap++; continue; }
      const byTf = new Map(); for (const r of x.rules) { if (!byTf.has(r.tf)) byTf.set(r.tf, []); byTf.get(r.tf).push(r); }
      for (const [tf, rules] of byTf) {
        const mark = k + '|' + tf, last = this._barMark && this._barMark.get(mark);
        if (!this._barMark) this._barMark = new Map();
        try {
          const out = await this.o.store.bars(x.tg, tf, { limit: 400 });
          const bars = out.bars.filter((b) => b.t + tf * 60 <= now / 1000 - 5);   // closed bars only (closed ≥ 5 s ago; no forming bar)
          if (bars.length < 2) continue;
          const lastT = bars[bars.length - 1].t; if (last === lastT) continue;
          this._barMark.set(mark, lastT); this.stats.barEvals++;
          const data = { t: bars.map((b) => b.t), o: bars.map((b) => b.o), h: bars.map((b) => b.h), l: bars.map((b) => b.l), c: bars.map((b) => b.c), v: bars.map((b) => b.v), oi: null };
          for (const r of rules) {
            const ind = {};
            for (const c of r.conds) for (const o of [c.left, c.right]) if (o.k === 'ind') {
              try { const res = this.o.IND.compute(o.id, data, o.params || {}); ind[JSON.stringify(o)] = res[o.out] || []; } catch (e) { ind[JSON.stringify(o)] = []; this.state(r, r.symbol).how = 'indicator error: ' + e.message; }
            }
            const lt = this.lastTick.get(k);
            this.evalRule(r, r.symbol, { ...this.quoteCtx(lt && lt.q), bars: data, ind, idx: bars.length - 1, prevIdx: bars.length - 2 }, 'bar');
          }
        } catch (e) { this.stats.lastError = 'bars ' + String(e.message || e).slice(0, 120); for (const r of rules) this.state(r, r.symbol).how = 'data મળ્યો નથી: ' + String(e.message || e).slice(0, 60); }
      }
    }
    /* price rules with no live tick: poll each instrument once per 60 s (cap) */
    if (!this._pollAt) this._pollAt = new Map();
    const pollKeys = [...new Set(pollPairs.map((p) => p[3]))];
    pollKeys.forEach((k, i) => { if (i >= CAP_POLL_INSTR) for (const p of pollPairs) if (p[3] === k) this.state(p[0], p[1]).how = `feed નથી, poll cap ${CAP_POLL_INSTR} પાર`; });
    for (const k of pollKeys.slice(0, CAP_POLL_INSTR)) {
      if (now - (this._pollAt.get(k) || 0) < 60e3) continue;
      this._pollAt.set(k, now); this.stats.polls++;
      const pairs = pollPairs.filter((p) => p[3] === k);
      try {
        const rows = await this.o.store.todayRows(pairs[0][2]);
        const lastRow = rows && rows.length ? rows[rows.length - 1] : null; if (!lastRow) continue;
        const hi = Math.max(...rows.map((x) => x.high)), lo = Math.min(...rows.map((x) => x.low));
        for (const [r, s] of pairs) this.evalRule(r, s, { price: lastRow.close, chg: null, dayHigh: hi, dayLow: lo, nowSec: Math.floor(now / 1000) }, 'poll');
      } catch (e) { this.stats.lastError = 'poll ' + String(e.message || e).slice(0, 120); }
    }
  }
  start() { if (this.timer) return; this.timer = setInterval(() => { this.tick().catch((e) => { this.stats.lastError = 'tick ' + e.message; }); }, 5000); if (this.timer.unref) this.timer.unref(); }
  stop() { clearInterval(this.timer); this.timer = null; if (this.feed && this.feed.removeListener) this.feed.removeListener('tick', this._onTick); }
  status() {
    return { rules: this.rules.length, enabled: this.rules.filter((r) => r.enabled).length, max: MAX_RULES, tickKeys: this.keyRules.size, caps: { barInstruments: CAP_BAR_INSTR, pollInstruments: CAP_POLL_INSTR },
      feedAttached: !!this.feed, inSession: this.inSession(this.now()), stats: this.stats, fires: this.fires.slice(-20).reverse() };
  }
}

module.exports = { ChartAlerts, normalise, ruleText, isBarRule, MAX_RULES };
