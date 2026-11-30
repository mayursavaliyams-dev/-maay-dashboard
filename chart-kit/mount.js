'use strict';
/**
 * chart-kit/mount — routes for the new Pro Chart (phase 0, docs/CHART-KIT-PLAN-2026-11-29.md).
 *   GET /api/bars?symbol=RELIANCE&tf=5[&to=<sec>][&limit=1500][&strike=&type=CE|PE&expiry=]
 *       → { ok, symbol, kind, tf, key, resolved, t[],o[],h[],l[],c[],v[]?,oi[]?, more, timing }  (gzip when asked)
 *   GET /api/chart-kit/status
 *   WS  /ws/chart-kit (attachWs, after listen)
 * Read only. Paper bot: no order code here.
 */
const path = require('path');
const express = require('express');
const zlib = require('zlib');
const { BarStore, compact, TFS, rollingBars, istDay } = require('./store');
const { LocalBars } = require('./local');
const DAILY = require('./daily');
const X = require('./xbars');
const OF = require('./orderflow');
const DAILY_TFS = Object.freeze(['D', 'W', 'M']);
let _daily = null;
function dailySrc() { return _daily || (_daily = require('../daily-candles.js').shared()); }
const _dailyCache = new Map();   // symbol → { at, out } (end-of-day data: 10 min is plenty)
const { LiveBars, attach } = require('./live');

let _store = null, _live = new LiveBars(), _ws = null, _hist = null, _local = null;
function local() { return _local || (_local = new LocalBars()); }

function hist() { return _hist || (_hist = new (require('../dhan-history'))({})); }
function store() {
  if (_store) return _store;
  let isTradingDay = null;
  try { const MC = require('../market-calendar'); isTradingDay = (d) => MC.isExchangeTradingDay(d, 'NSE_FNO') === true; } catch (_) { isTradingDay = null; }
  /* stock days the backtests already hold are read from bt-data first (owner 29-11: "backtesting માંથી data") */
  const held = (target, day) => (String(target.segment).toUpperCase() === 'NSE_EQ' && target.symbol ? local().stockDay(target.symbol, day) : null);
  _store = new BarStore({ hist: hist(), dir: path.join(__dirname, '..', 'data', 'chart-kit', '1m'), isTradingDay, local: held });
  return _store;
}

function sendJson(req, res, body) {
  const s = JSON.stringify(body);
  res.setHeader('Cache-Control', 'no-store');
  if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || '')) && s.length > 2048) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    return res.end(zlib.gzipSync(s, { level: 6 }));
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(s);
}

function resolveTarget(q) {
  const H = hist();
  const symbol = String(q.symbol || '').trim().toUpperCase();
  if (!/^[A-Z0-9&_-]{1,30}$/.test(symbol)) return { error: 'symbol required', code: 400 };
  const strike = q.strike === undefined || q.strike === '' ? null : Number(q.strike);
  const type = q.type ? String(q.type).toUpperCase() : null;
  if (strike !== null && (type === 'CE' || type === 'PE')) {
    const t = H.resolveOption(symbol, { expiry: q.expiry || null, strike, type });
    if (!t) return { error: 'contract not listed (the nearest strike is not substituted)', code: 404, symbol };
    return { symbol, target: t, kind: 'option' };
  }
  const t = H.resolve(symbol);
  if (!t) return { error: 'unknown symbol', code: 404, symbol };
  return { symbol, target: t, kind: t.kind || null };
}

/** non-minute bars for one instrument. Ticks come from the bot's own tick archive (data/ticks, the days it keeps);
 *  range/renko/LB/kagi/P&F fall back to 1-minute closes for a day the archive does not hold (labelled per day). */
async function xbarsAnswer(r, spec, q, t0) {
  const tg = r.target, seg = String(tg.segment).toUpperCase(), id = Number(tg.securityId);
  const to = q.to ? Number(q.to) : null;
  /* `to` pages back by whole days: the days strictly before the day of `to` */
  const prevDay = (d) => new Date(Date.parse(d + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10);
  const endDay = Number.isFinite(to) && to > 0 ? prevDay(istDay(to * 1000)) : istDay(Date.now());
  const held = X.tickDays().filter((d) => d <= endDay);
  const maxDays = spec.needTicks ? (seg === 'NSE_FNO' ? 2 : 5) : 20;
  const nDays = Math.max(1, Math.min(maxDays, parseInt(q.days, 10) || (spec.needTicks ? 1 : 5)));
  const S = store();
  /* tick days: trading days only (a weekend folder holds a few stray packets), newest first until nDays have ticks */
  const tday = (d) => { try { return S.isTradingDay(d); } catch (_) { return true; } };
  const heldT = held.filter(tday);
  const got = spec.needTicks ? await daysWithTicks(heldT, nDays, seg, id) : null;
  const days = spec.needTicks ? got.days : S.tradingDaysBack(endDay, nDays).reverse();
  const base = { ok: true, symbol: r.symbol, kind: r.kind, tf: tfLabel(spec), spec: { kind: spec.kind, n: spec.n, rev: spec.rev ?? null, label: spec.label },
    key: `${seg}:${id}`, heldTickDays: { count: X.tickDays().length, first: X.tickDays()[0] || null, last: X.tickDays().slice(-1)[0] || null } };
  if (!days.length) return { ...base, ok: false, error: 'ડેટા મળ્યો નથી — tick archive માં આ દિવસ નથી', ...compact([]), count: 0, more: false, days: [] };
  const ticks = [], prices = [], sources = [];
  const minuteDays = [];
  for (const d of days) {
    const tk = got ? got.ticks.get(d) : held.includes(d) && !spec.closes ? await X.ticksFor(seg, id, d) : null;   // line break is drawn on closes, not on every tick
    if (tk && tk.length) { for (const a of tk) { ticks.push(a); prices.push([Math.floor(a[0] / 1000), a[1]]); } sources.push({ day: d, from: 'ticks', n: tk.length, truncated: !!tk.truncated }); }
    else if (spec.needTicks) sources.push({ day: d, from: null, n: 0, note: 'ડેટા મળ્યો નથી' });
    else minuteDays.push(d);
  }
  if (minuteDays.length) {
    /* today's 1-minute rows are one Dhan read: before 09:15 there is nothing to read, and a failed read of today must
       not sink the past days (measured 30-11 00:48: a 502 on RENKO from today's read) */
    const todayD = istDay(Date.now()), m0 = new Date(Date.now() + 5.5 * 3600e3), preOpen = m0.getUTCHours() * 60 + m0.getUTCMinutes() < 9 * 60 + 15;
    if (preOpen) { const k = minuteDays.indexOf(todayD); if (k >= 0) minuteDays.splice(k, 1); }
    let map;
    try { map = await S.minutes(tg, minuteDays); }
    catch (e) { const past = minuteDays.filter((d) => d !== todayD); map = await S.minutes(tg, past); minuteDays.splice(0, minuteDays.length, ...past); sources.push({ day: todayD, from: null, n: 0, note: 'આજનો data મળ્યો નથી: ' + String(e.message || e).slice(0, 60) }); }
    for (const d of minuteDays) {
      const rows = map.get(d) || [];
      sources.push({ day: d, from: rows.length ? '1-minute closes' : null, n: rows.length });
      for (const row of rows) if (row.close > 0) prices.push([Math.round(row.ts / 1000), row.close]);
    }
    prices.sort((a, b) => a[0] - b[0]);
    sources.sort((a, b) => (a.day < b.day ? -1 : 1));
  }
  const out = X.build(spec, ticks, prices);
  const bars = out.bars.map((b) => ({ ...b, oi: null }));
  /* paging back: time-like bars (seconds, ticks) page by whole held tick days. Price-built bars (range/renko/LB/kagi/P&F)
     carry state from their first price, so they are one series of `days` (no paging: no stitched boxes, no Dhan walk) */
  const more = spec.needTicks ? heldT.some((d) => d < days[0]) : false;
  return { ...base, ...compact(bars), count: bars.length, more, days, sources, line: !!out.line, box: out.box ?? null,
    timeIsOrder: !['sec'].includes(spec.kind), oldestDay: days[0] || null,
    timing: { serverMs: Date.now() - t0, dhanCalls: 0 },
    source: spec.needTicks ? 'bot tick archive data/ticks (Dhan feed packets the bot recorded; kept ~30 days)' : 'tick archive where held, else 1-minute closes (chart-kit store)',
    note: spec.kind === 'sec' ? null : 'times only rise; several bricks in one second are 1 s apart (order, not clock)', at: new Date().toISOString() };
}
/* the newest `n` held days that really have ticks for this instrument (a day that has just started, or a stock that
   did not trade, is skipped instead of showing an empty chart). Looks at most n + 3 days back. → { days, ticks: Map } */
async function daysWithTicks(heldDays, n, seg, id) {
  const days = [], ticks = new Map();
  for (let i = heldDays.length - 1, looked = 0; i >= 0 && days.length < n && looked < n + 3; i--, looked++) {
    const tk = await X.ticksFor(seg, id, heldDays[i]);
    if (tk && tk.length) { days.unshift(heldDays[i]); ticks.set(heldDays[i], tk); }
  }
  return { days, ticks };
}
function tfLabel(spec) { return { sec: spec.n + 'S', tick: 'T' + spec.n, range: 'R' + spec.n, renko: 'RENKO' + spec.n, lb: 'LB' + spec.n, kagi: 'KAGI' + spec.n, pnf: 'PNF' + spec.n + 'X' + spec.rev }[spec.kind]; }

/* phase 10 screener helpers: F&O universe + last ~400 daily bars per symbol (30 min cache; end-of-day data) */
const _screenCache = new Map();
function screenUniverse() {
  let l = [];
  try { l = require('../nse-sources').foSymbols() || []; } catch (e) { l = []; }
  if (!l.length) { try { l = (require('../safe-write').readJsonSync(path.join(__dirname, '..', 'data', 'stock-universe.json'), { fallback: { stocks: [] } }).stocks || []).filter((r) => r && r.f === 1).map((r) => r.s); } catch (e) { l = []; } }
  return [...new Set(l.map((x) => String(x).toUpperCase()))].sort();
}
async function screenBars(sym) {
  const hit = _screenCache.get(sym);
  if (hit && Date.now() - hit.at < 6 * 3600e3 && hit.day === istDay(Date.now())) return hit.bars;   // end-of-day data: once a day
  const dc = _dailyCache.get(sym);
  const out = dc && Date.now() - dc.at < 6 * 3600e3 ? dc.out : await DAILY.series(dailySrc(), sym);
  const bars = out.ok ? DAILY.aggregate(out.bars, 'D').slice(-400).map((b) => ({ ...b, day: istDay(b.t * 1000) })) : null;
  _screenCache.set(sym, { at: Date.now(), day: istDay(Date.now()), bars });
  return bars;
}
/* the first screen of a day would read ~218 symbols' history (≈ 2 min inside the busy bot): warm it in the
   background — 2 min after start, then once a day after 08:45 IST (the cache is per day; today's bar comes from the live feed) — one symbol at a time, yielding */
let _screenWarm = { running: false, done: 0, at: null, error: null };
async function warmScreen() {
  if (_screenWarm.running) return; _screenWarm = { running: true, done: 0, at: new Date().toISOString(), error: null };
  try { for (const s of screenUniverse()) { await screenBars(s); _screenWarm.done++; await new Promise((r) => setTimeout(r, 25)); } }
  catch (e) { _screenWarm.error = String(e.message || e).slice(0, 160); }
  _screenWarm.running = false;
}
function startScreenWarm() {
  const t1 = setTimeout(warmScreen, 120e3); if (t1.unref) t1.unref();
  let lastDay = null;
  const t2 = setInterval(() => { const now = Date.now(), d = istDay(now), m = new Date(now + 5.5 * 3600e3); const hm = m.getUTCHours() * 60 + m.getUTCMinutes();
    if (hm >= 8 * 60 + 45 && lastDay !== d) { lastDay = d; warmScreen(); } }, 10 * 60e3);
  if (t2.unref) t2.unref();
}
const _chainCache = new Map();   // symbol|expiry → { at, out }
let _chain = null;
function chainSrc() { return _chain || (_chain = new (require('../dhan-chain').DhanChain)()); }
let _alerts = null;
function chartAlerts(opts = {}) {
  if (_alerts) return _alerts;
  const { ChartAlerts } = require('./alerts');
  let isTradingDay = null;
  try { const MC = require('../market-calendar'); isTradingDay = (d) => MC.isExchangeTradingDay(d, 'NSE_FNO') === true; } catch (e) { isTradingDay = null; }
  _alerts = new ChartAlerts({
    file: path.join(__dirname, '..', 'data', 'chart-kit', 'alerts.json'),
    resolve: (r, sym) => { const t = resolveTarget({ symbol: sym, strike: r.strike, type: r.type, expiry: r.expiry }); return t.error ? null : t.target; },
    store: store(), peekFeed: () => { try { return require('../dhan-tick-feed').peek(); } catch (e) { return null; } },
    alerts: opts.alerts || null, IND: require('../public/js/chart-kit/indicators.js'), isTradingDay,
  });
  if (opts.alertsRun !== false) _alerts.start();
  return _alerts;
}

/* phase 8: the owner's chart alerts (server-evaluated; bot inbox + browser notification).
   Mounted AFTER route-guard (server.js) so its POST routes are gated like every other mutating route. */
function mountAlerts(app, opts = {}) {
  const AL = chartAlerts(opts);
  /* phase 11: AI rule maker + chart explain (POST, so here behind route-guard) + the mapping tables */
  const AI = require('./ai');
  const aiDeps = () => {
    const C = require('../claude-ai');
    if (AI.pickProvider() === 'gemini') {
      return { provider: 'gemini', ask: (x) => AI.askGemini({ ...x, json: /^chart-ai-(screen|alert)$/.test(x.purpose || '') }), why: () => 'Gemini: ' + (AI.geminiLastError() || 'no answer'),
        compile: (f) => require('../public/js/chart-kit/formula.js').compile(f),
        normalise: (r) => require('./alerts').normalise(r, require('../public/js/chart-kit/indicators.js')) };
    }
    return { provider: 'anthropic', ask: C.ask, model: process.env.AI_GU_MODEL || undefined, why: () => { const a = C.aiAvailable(); return a.reason || 'gateway / budget guard'; },
      compile: (f) => require('../public/js/chart-kit/formula.js').compile(f),
      normalise: (r) => require('./alerts').normalise(r, require('../public/js/chart-kit/indicators.js')) };
  };
  app.get('/api/chart-kit/ai/map', (_req, res) => { let av = null; try { av = require('../claude-ai').aiAvailable(); } catch (e) { av = { reason: e.message }; }
    const prov = AI.pickProvider();
    res.json({ ok: true, cap: AI.capState(Date.now()), provider: prov, model: prov === 'gemini' ? AI.GEMINI_MODEL() : (av && av.model), ai: prov === 'gemini' ? { enabled: true, model: AI.GEMINI_MODEL(), reason: null } : av, phrases: AI.MAP, apis: AI.API_MAP }); });
  app.post('/api/chart-kit/ai/rule', express.json({ limit: '16kb' }), async (req, res) => {
    try { const d = aiDeps(); res.json({ ...(await AI.ruleFromText(req.body || {}, d)), provider: d.provider }); } catch (e) { res.status(500).json({ ok: false, error: String(e && e.message || e).slice(0, 200) }); }
  });
  app.post('/api/chart-kit/ai/explain', express.json({ limit: '64kb' }), async (req, res) => {
    try { const d = aiDeps(); res.json({ ...(await AI.explain(req.body || {}, d)), provider: d.provider }); } catch (e) { res.status(500).json({ ok: false, error: String(e && e.message || e).slice(0, 200) }); }
  });
  const alertRoute = (fn) => (req, res) => { try { const out = fn(req); res.status(out.error ? 400 : 200).json(out.error ? { ok: false, error: out.error } : { ok: true, ...out }); } catch (e) { res.status(500).json({ ok: false, error: String(e && e.message || e).slice(0, 200) }); } };
  app.get('/api/chart-alerts', (req, res) => res.json({ ok: true, rules: AL.list(req.query.symbol), status: AL.status() }));
  app.post('/api/chart-alerts', express.json({ limit: '64kb' }), alertRoute((req) => AL.add(req.body)));
  app.post('/api/chart-alerts/:id', express.json({ limit: '64kb' }), alertRoute((req) => AL.update(String(req.params.id), req.body || {})));
  app.post('/api/chart-alerts/:id/delete', alertRoute((req) => AL.remove(String(req.params.id))));
  return AL;
}

function mount(app, opts = {}) {
  if (opts.prewarm !== false) { startPrewarm(); startScreenWarm(); }
  if (opts.localIndex !== false) local().index();          // background build of the backtest-store index
  app.get('/api/bars', async (req, res) => {
    const t0 = Date.now();
    try {
      /* ROLLING nearest-month ATM±k CALL/PUT from the backtest store (no Dhan): ?symbol=X&rolling=CE|PE&offset=0 */
      if (req.query.rolling) {
        const sym = String(req.query.symbol || '').trim().toUpperCase(), type = String(req.query.rolling).toUpperCase(), off = Number(req.query.offset || 0);
        if (!/^[A-Z0-9&_-]{1,30}$/.test(sym) || !['CE', 'PE'].includes(type) || !Number.isInteger(off) || Math.abs(off) > 3) return res.status(400).json({ ok: false, error: 'rolling needs symbol, CE|PE and offset -3..3' });
        const tf = /^\d*$/.test(String(req.query.tf || '')) ? (parseInt(req.query.tf, 10) || 5) : NaN;
        if (!TFS.includes(tf)) return res.status(400).json({ ok: false, error: 'rolling history has minute bars only; tf must be one of ' + TFS.join(','), tfs: TFS });
        const to = req.query.to ? Number(req.query.to) : null;
        if (!local().idx) { await local().ready(); }
        const out = rollingBars(local(), sym, type, off, tf, { to: Number.isFinite(to) && to > 0 ? to : null, limit: parseInt(req.query.limit, 10) || 1500 });
        return sendJson(req, res, { ok: true, symbol: sym, kind: 'rolling-option', tf, key: null, rolling: { type, offset: off, identity: 'ROLLING_MONTH_NEAREST_ATM — the strike follows spot; not one contract' },
          ...compact(out.bars), count: out.bars.length, more: out.more, oldestDay: out.oldestDay, heldDays: out.heldDays,
          timing: { serverMs: Date.now() - t0, dhanCalls: 0 }, source: 'bt-data backtest store (Dhan rollingoption, fetched earlier)', at: new Date().toISOString() });
      }
      const r = resolveTarget(req.query);
      if (r.error) return res.status(r.code).json({ ok: false, error: r.error, symbol: r.symbol || null });
      /* phase 1: D / W / M from end-of-day files (2001→ stocks, renames joined, plain split/bonus gaps back-adjusted) */
      const tfRaw = String(req.query.tf || '').toUpperCase();
      /* phase 5: seconds / ticks / range / renko / line break / kagi / P&F (docs/CHART-KIT-PLAN-2026-11-29.md) */
      const spec = X.parseSpec(tfRaw);
      if (spec) return sendJson(req, res, await xbarsAnswer(r, spec, req.query, t0));
      if (DAILY_TFS.includes(tfRaw)) {
        if (r.kind === 'option') return res.status(400).json({ ok: false, error: 'D / W / M are for stocks and indices; an option contract uses minute bars' });
        let hit = _dailyCache.get(r.symbol);
        if (!hit || Date.now() - hit.at > 10 * 60e3) { hit = { at: Date.now(), out: await DAILY.series(dailySrc(), r.symbol) }; _dailyCache.set(r.symbol, hit); }
        const out = hit.out;
        if (!out.ok) return res.status(404).json({ ok: false, error: out.error, symbol: r.symbol });
        let bars = DAILY.aggregate(out.bars, tfRaw);
        const to = req.query.to ? Number(req.query.to) : null;
        if (Number.isFinite(to) && to > 0) bars = bars.filter((b) => b.t < to);
        const lim = Math.max(10, Math.min(10000, parseInt(req.query.limit, 10) || 10000));
        const more = bars.length > lim; if (more) bars = bars.slice(bars.length - lim);
        const tg = r.target;
        return sendJson(req, res, { ok: true, symbol: r.symbol, kind: r.kind, tf: tfRaw, key: `${String(tg.segment).toUpperCase()}:${Number(tg.securityId)}`,
          ...compact(bars), count: bars.length, more, joined: out.joined, adjustments: out.adjustments, unadjusted: out.unadjusted,
          timing: { serverMs: Date.now() - t0, dhanCalls: 0 },
          source: 'end-of-day files on disk (NSE bhavcopy 2001→ / NSE index archive; Yahoo daily before 2014 for NIFTY/SENSEX). Split/bonus gaps back-adjusted only for plain ratios — listed in adjustments.',
          at: new Date().toISOString() });
      }
      const tf = /^\d*$/.test(tfRaw) ? (parseInt(req.query.tf, 10) || 5) : NaN;
      if (!TFS.includes(tf)) return res.status(400).json({ ok: false, error: 'tf must be one of ' + TFS.join(','), tfs: TFS });
      const to = req.query.to ? Number(req.query.to) : null;
      const limit = parseInt(req.query.limit, 10) || 1500;
      const S = store(), before = { ...S.stats };
      const out = await S.bars(r.target, tf, { to: Number.isFinite(to) && to > 0 ? to : null, limit });
      const tg = r.target;
      return sendJson(req, res, {
        ok: true, symbol: r.symbol, kind: r.kind, tf,
        key: `${String(tg.segment).toUpperCase()}:${Number(tg.securityId)}`,
        resolved: { securityId: tg.securityId, segment: tg.segment, instrument: tg.instrument || null, expiry: tg.expiry || null, strike: tg.strike ?? null, type: tg.type || null, lot: tg.lot ?? null },
        ...compact(out.bars), count: out.bars.length, more: out.more, oldestDay: out.oldestDay, lastMinT: out.lastMinT,
        timing: { serverMs: Date.now() - t0, fetchedDays: S.stats.fetchedDays - before.fetchedDays, dhanCalls: S.stats.fetchCalls - before.fetchCalls,
          diskDays: S.stats.diskHits - before.diskHits, memDays: S.stats.memHits - before.memHits },
        source: 'chart-kit store: past days on disk (asked from Dhan once), today 15 s cache; live forming bar on WS /ws/chart-kit',
        at: new Date().toISOString(),
      });
    } catch (e) {
      return res.status(e && e.code === 'BAD_TF' ? 400 : 502).json({ ok: false, error: String(e && e.message || e).slice(0, 200), code: e && e.code || null });
    }
  });
  /* phase 10: formula screener over the F&O stocks on D / W bars (end-of-day files 2001→, 0 Dhan) + today's bar from the
     bot's live feed when the market is open. GET /api/chart-kit/screen?f=<formula>&sort=<formula>&tf=D|W */
  app.get('/api/chart-kit/screen', async (req, res) => {
    const t0 = Date.now();
    try {
      const F = require('../public/js/chart-kit/formula.js');
      const f = F.compile(String(req.query.f || '').slice(0, 600));
      if (!f.ok) return res.status(400).json({ ok: false, error: f.error });
      const sortF = req.query.sort ? F.compile(String(req.query.sort).slice(0, 300)) : null;
      if (sortF && !sortF.ok) return res.status(400).json({ ok: false, error: 'sort: ' + sortF.error });
      const tf = String(req.query.tf || 'D').toUpperCase() === 'W' ? 'W' : 'D';
      const syms = screenUniverse();
      const feed = (() => { try { return require('../dhan-tick-feed').peek(); } catch (e) { return null; } })();
      const today = istDay(Date.now());
      /* a live bar only on an NSE trading day after 09:15 IST (a weekend feed still holds Friday's quote) */
      let liveOk = false;
      try { const MC = require('../market-calendar'); const m = new Date(Date.now() + 5.5 * 3600e3); liveOk = MC.isExchangeTradingDay(today, 'NSE_FNO') === true && m.getUTCHours() * 60 + m.getUTCMinutes() >= 9 * 60 + 15; } catch (e) { liveOk = false; }
      const rows = [], errors = [];
      let live = 0;
      for (const sym of syms) {
        let bars;
        try { bars = await screenBars(sym); } catch (e) { errors.push({ symbol: sym, error: String(e.message || e).slice(0, 80) }); continue; }
        if (!bars || bars.length < 2) { errors.push({ symbol: sym, error: 'ડેટા મળ્યો નથી' }); continue; }
        bars = bars.slice();
        /* today's forming daily bar from the live feed (open/high/low/last/volume) */
        if (liveOk && feed && typeof feed.quote === 'function' && bars[bars.length - 1].day < today) {
          const tg = hist().resolve(sym), q = tg ? feed.quote(tg.segment, tg.securityId) : null;
          if (q && q.last_price > 0 && q.ohlc && q.ohlc.open > 0) { bars.push({ day: today, t: Math.floor(Date.parse(today + 'T09:15:00+05:30') / 1000), o: q.ohlc.open, h: Math.max(q.ohlc.high || 0, q.last_price), l: Math.min(q.ohlc.low || q.last_price, q.last_price), c: q.last_price, v: q.volume ?? null, live: true }); live++; }
        }
        const use = tf === 'W' ? DAILY.aggregate(bars, 'W') : bars;
        try {
          const pass = f.run(use), sv = sortF ? sortF.run(use) : null, n = use.length;
          const c = use[n - 1].c, pc = n > 1 ? use[n - 2].c : null;
          rows.push({ symbol: sym, pass: !!pass, value: typeof pass === 'number' && pass !== 0 && pass !== 1 ? pass : null, sort: sv, close: c, chg: pc ? (c / pc - 1) * 100 : null,
            day: bars[bars.length - 1].day, live: !!bars[bars.length - 1].live });
        } catch (e) { errors.push({ symbol: sym, error: String(e.message || e).slice(0, 80) }); }
      }
      const matched = rows.filter((r) => r.pass);
      matched.sort((a, b) => (b.sort ?? -Infinity) - (a.sort ?? -Infinity) || (b.chg ?? -Infinity) - (a.chg ?? -Infinity));
      return sendJson(req, res, { ok: true, tf, universe: syms.length, scanned: rows.length, matched: matched.length, rows: matched, all: req.query.all === '1' ? rows : undefined,
        heat: rows.map((r) => [r.symbol, r.chg == null ? null : Math.round(r.chg * 100) / 100, r.pass ? 1 : 0]), liveBars: live, errors: errors.slice(0, 30), errorCount: errors.length,
        warm: _screenWarm, timing: { serverMs: Date.now() - t0, dhanCalls: 0 }, source: 'end-of-day files (NSE bhavcopy, split/bonus back-adjusted) + live feed bar for today', at: new Date().toISOString() });
    } catch (e) { return res.status(502).json({ ok: false, error: String(e && e.message || e).slice(0, 200) }); }
  });
  /* phase 9: one stock's option chain for the chart (expected move, OI profile, strategy premiums).
     Dhan /v2/optionchain through the shared chain lane (1 call per 3 s for the whole process); 60 s cache per
     symbol + expiry. Indices: the page reads the bot's /api/option-chain-full instead (already cached there). */
  app.get('/api/chart-kit/chain', async (req, res) => {
    const t0 = Date.now();
    try {
      const sym = String(req.query.symbol || '').trim().toUpperCase();
      if (!/^[A-Z0-9&_-]{1,30}$/.test(sym)) return res.status(400).json({ ok: false, error: 'symbol required' });
      const expiry = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.expiry || '')) ? String(req.query.expiry) : null;
      const ck = sym + '|' + (expiry || ''), hit = _chainCache.get(ck);
      if (hit && Date.now() - hit.at < 60e3) return sendJson(req, res, { ...hit.out, cached: true, ageSec: Math.round((Date.now() - hit.at) / 1000), timing: { serverMs: Date.now() - t0, dhanCalls: 0 } });
      const C = chainSrc();
      const r = await C.getFull(sym, { expiry });
      if (!r.ok) return res.json({ ok: false, symbol: sym, error: 'ડેટા મળ્યો નથી — ' + r.reason + (r.detail ? ': ' + String(r.detail).slice(0, 120) : '') });
      const leg = (s) => { const m = (s && s.market_data) || {}, g = (s && s.option_greeks) || {};
        return m.ltp == null && m.oi == null ? null : { ltp: m.ltp, oi: m.oi, changeOI: m.oi != null && m.prev_oi != null ? m.oi - m.prev_oi : null, volume: m.volume, iv: g.iv ?? null, delta: g.delta ?? null, prevClose: m.close_price }; };
      const rows = r.rows.map((x) => ({ strike: x.strike_price, ce: leg(x.call_options), pe: leg(x.put_options) }));
      const ids = C.ids(sym);
      const out = { ok: true, symbol: sym, expiry: r.expiry, spot: r.rows.length ? r.rows[0].underlying_spot_price : null, lot: ids ? ids.lot : null, rows,
        source: 'Dhan option chain (shared chain lane, 1 call / 3 s)', at: new Date().toISOString() };
      _chainCache.set(ck, { at: Date.now(), out });
      return sendJson(req, res, { ...out, cached: false, timing: { serverMs: Date.now() - t0, dhanCalls: 1 } });
    } catch (e) { return res.status(502).json({ ok: false, error: String(e && e.message || e).slice(0, 200) }); }
  });
  /* phase 7: footprint + delta per minute bar from the tick archive (APPROXIMATE side: quote rule, else tick rule) */
  app.get('/api/chart-kit/orderflow', async (req, res) => {
    const t0 = Date.now();
    try {
      const r = resolveTarget(req.query);
      if (r.error) return res.status(r.code).json({ ok: false, error: r.error });
      const tf = parseInt(req.query.tf, 10) || 5;
      if (!TFS.includes(tf) || tf > 60) return res.status(400).json({ ok: false, error: 'footprint: minute timeframe 1..60' });
      const tg = r.target, seg = String(tg.segment).toUpperCase(), id = Number(tg.securityId);
      const S = store(), tday = (d) => { try { return S.isTradingDay(d); } catch (e) { return d.length === 10; } };
      const to = req.query.to ? Number(req.query.to) : null;
      const endDay = Number.isFinite(to) && to > 0 ? istDay(to * 1000 - 1) : istDay(Date.now());
      const held = X.tickDays().filter((d) => d <= endDay && tday(d));
      const nDays = Math.max(1, Math.min(seg === 'NSE_FNO' ? 2 : 5, parseInt(req.query.days, 10) || 1));
      const got = await daysWithTicks(held, nDays, seg, id), days = got.days;
      if (!days.length) return res.json({ ok: false, error: 'ડેટા મળ્યો નથી — tick archive માં દિવસ નથી', days: [] });
      const ticks = [];
      for (const d of days) for (const a of got.ticks.get(d)) ticks.push(a);
      const step = Number(req.query.step) > 0 ? Number(req.query.step) : null;
      const fp = OF.footprint(ticks, tf, step);
      return sendJson(req, res, { ok: true, symbol: r.symbol, key: `${seg}:${id}`, tf, days, step: fp.step, bars: fp.bars, rules: fp.rules,
        profile: OF.profile(ticks, fp.step || 1),
        approximate: true, method: 'side = quote rule (price ≥ ask BUY, ≤ bid SELL) when the packet has bid/ask, else tick rule; a packet\'s whole volume goes to its last price',
        timing: { serverMs: Date.now() - t0, dhanCalls: 0, ticks: ticks.length }, source: 'bot tick archive data/ticks', at: new Date().toISOString() });
    } catch (e) { return res.status(502).json({ ok: false, error: String(e && e.message || e).slice(0, 200) }); }
  });
  app.get('/api/chart-kit/options', async (req, res) => {
    try {
      const H = hist(), sym = String(req.query.symbol || '').trim().toUpperCase();
      if (!/^[A-Z0-9&_-]{1,30}$/.test(sym)) return res.status(400).json({ ok: false, error: 'symbol required' });
      const t = H.resolve(sym); if (!t) return res.status(404).json({ ok: false, error: 'unknown symbol', symbol: sym });
      const today = istDay(Date.now());
      const expiries = (H.expiries(sym) || []).filter((e) => e >= today);
      const expiry = req.query.expiry && expiries.includes(String(req.query.expiry)) ? String(req.query.expiry) : (expiries[0] || null);
      const strikes = expiry ? (H.strikes(sym, expiry) || []).map(Number).filter(Number.isFinite).sort((a, b) => a - b) : [];
      let spot = Number(req.query.spot);
      if (!(spot > 0)) { try { const b = await store().bars(t, 1, { limit: 10 }); spot = b.bars.length ? b.bars[b.bars.length - 1].c : null; } catch (_) { spot = null; } }
      let atm = null; if (spot > 0 && strikes.length) atm = strikes.reduce((a, b) => (Math.abs(b - spot) < Math.abs(a - spot) ? b : a));
      res.json({ ok: true, symbol: sym, kind: t.kind, spot, expiry, expiries: expiries.slice(0, 6), atm, strikes,
        held: local().coverage(sym), note: atm === null ? 'ATM not known (no listed strikes or no last price)' : undefined });
    } catch (e) { res.status(500).json({ ok: false, error: String(e && e.message || e).slice(0, 200) }); }
  });
  /* phase 1 symbol search: indices + every F&O stock (+ display name) and option contracts typed as
     "RELIANCE 1380 CE [2026-12-29]" — resolved from the broker contract master, the nearest strike is never substituted */
  let _names = null;
  const names = () => {
    if (_names) return _names;
    _names = new Map();
    try { for (const s of (JSON.parse(require('fs').readFileSync(path.join(__dirname, '..', 'data', 'stock-universe.json'), 'utf8')).stocks || [])) if (s && s.s && (s.e === 'NSE' || !_names.has(String(s.s).toUpperCase()))) _names.set(String(s.s).toUpperCase(), s.n || s.name || ''); } catch (e) { _names.skipped = String(e && e.message || e).slice(0, 120); /* names are a convenience */ }
    return _names;
  };
  app.get('/api/chart-kit/search', (req, res) => {
    try {
      const H = hist(), q = String(req.query.q || '').trim().toUpperCase().replace(/\s+/g, ' ').slice(0, 60);
      const idx = Object.keys(require('../dhan-history').INDEX || {});
      const stocks = H.symbols ? H.symbols() : [];
      const out = [];
      const m = /^([A-Z0-9&-]+)\s+(\d+(?:\.\d+)?)\s*(CE|PE)(?:\s+(\d{4}-\d{2}-\d{2}))?$/.exec(q);
      if (m) {
        const t = H.resolveOption(m[1], { expiry: m[4] || null, strike: Number(m[2]), type: m[3] });
        if (t) out.push({ kind: 'option', symbol: m[1], strike: Number(m[2]), type: m[3], expiry: t.expiry || m[4] || null, label: `${m[1]} ${m[2]} ${m[3]} ${t.expiry || ''}`.trim() });
        else out.push({ kind: 'none', label: `${m[1]} ${m[2]} ${m[3]}: not listed (the nearest strike is not substituted)` });
      }
      const word = q.split(' ')[0];
      const score = (s) => (s === word ? 0 : s.startsWith(word) ? 1 : s.includes(word) ? 2 : (names().get(s) || '').toUpperCase().includes(word) ? 3 : 9);
      for (const s of idx) { const sc = q ? score(s) : 1; if (sc < 9) out.push({ kind: 'index', symbol: s, label: s, sc }); }
      for (const s of stocks) { const sc = q ? score(s) : 9; if (sc < 9) out.push({ kind: 'stock', symbol: s, name: names().get(s) || null, label: s, sc }); }
      out.sort((a, b) => (a.sc ?? -1) - (b.sc ?? -1));
      res.json({ ok: true, q, results: out.slice(0, 30).map(({ sc, ...x }) => x), total: idx.length + stocks.length });
    } catch (e) { res.status(500).json({ ok: false, error: String(e && e.message || e).slice(0, 200) }); }
  });
  app.get('/api/chart-kit/status', (_req, res) => {
    const S = _store;
    res.json({ ok: true, tfs: TFS, store: S ? { ...S.stats, memDays: S.mem.size, todayKeys: S.today.size } : null,
      prewarm: { days: PREWARM_DAYS, window: '08:40 IST (catch-up until 15:30 when started late), trading days', lastDay: _prewarm.lastDay, running: _prewarm.running, startedAt: _prewarm.startedAt, doneAt: _prewarm.doneAt, symbols: _prewarm.symbols, done: _prewarm.done, failed: _prewarm.failed, lastError: _prewarm.lastError },
      local: _local ? _local.stats : null,
      live: _live.status(), ws: _ws ? { attached: _ws.attached, path: _ws.path, reason: _ws.reason, clients: _ws.attached ? _ws.clients() : 0 } : null });
  });
}

/* PREWARM (phase 0): once per trading day at 08:40-09:00 IST, the past PREWARM_DAYS trading days of 1-minute bars
   for the indices + every F&O stock are put on disk, so the first chart of the day opens from disk. First run
   ~1,300 Dhan candle calls (5-day windows); after that one new day per symbol (~225 calls). Sequential, through
   dhan-history's own rate lane; it stops at the first Dhan refusal and tries again the next day. Read only. */
const PREWARM_DAYS = 25;
const _prewarm = { lastDay: null, running: false, startedAt: null, doneAt: null, symbols: 0, done: 0, failed: 0, lastError: null, timer: null };
async function prewarmRun(day) {
  if (_prewarm.running) return _prewarm;
  _prewarm.running = true; _prewarm.lastDay = day; _prewarm.startedAt = new Date().toISOString(); _prewarm.done = 0; _prewarm.failed = 0; _prewarm.lastError = null;
  try {
    const H = hist(), S = store();
    const names = Object.keys(require('../dhan-history').INDEX || {}).concat(H.symbols ? H.symbols() : []);
    _prewarm.symbols = names.length;
    const days = S.tradingDaysBack(require('./store').istDay(Date.now() - 86400e3), PREWARM_DAYS);
    for (const n of names) {
      const t = H.resolve(typeof n === 'string' ? n : n.symbol);
      if (!t) { _prewarm.failed++; continue; }
      /* during market hours (a catch-up after a late start) go gently: one symbol every 1.5 s */
      const mm = new Date(Date.now() + 5.5 * 3600e3), mins = mm.getUTCHours() * 60 + mm.getUTCMinutes();
      if (mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30) await new Promise((r) => setTimeout(r, 1500));
      try { await S.minutes(t, days); try { await DAILY.series(dailySrc(), typeof n === 'string' ? n : n.symbol); } catch (_) { _prewarm.dailyFailed = (_prewarm.dailyFailed || 0) + 1; } _prewarm.done++; }
      catch (e) { _prewarm.failed++; _prewarm.lastError = String(e && e.message || e).slice(0, 160); if (/RATE|RESTING|refus/i.test(_prewarm.lastError)) break; }
    }
  } catch (e) { _prewarm.lastError = String(e && e.message || e).slice(0, 160); }
  _prewarm.running = false; _prewarm.doneAt = new Date().toISOString();
  return _prewarm;
}
function startPrewarm() {
  if (_prewarm.timer) return;
  _prewarm.timer = setInterval(() => {
    const now = Date.now(), d = new Date(now + 5.5 * 3600e3), day = d.toISOString().slice(0, 10), m = d.getUTCHours() * 60 + d.getUTCMinutes();
    /* 08:40 normally; when the bot (or the PC) starts later — measured 30-11: the PC booted 09:15 — catch up until 15:30 */
    if (m < 8 * 60 + 40 || m > 15 * 60 + 30 || _prewarm.lastDay === day || _prewarm.running) return;
    let trading = true; try { trading = require('../market-calendar').isExchangeTradingDay(day, 'NSE_FNO') === true; } catch (_) { trading = true; }
    if (!trading) { _prewarm.lastDay = day; return; }
    prewarmRun(day).catch(() => { /* recorded in _prewarm.lastError */ });
  }, 60e3);
  if (_prewarm.timer.unref) _prewarm.timer.unref();
}

function attachWs(server) { _ws = attach(server, _live); return _ws; }

module.exports = { chartAlerts, mountAlerts, _setLocal: (l) => { _local = l; }, mount, attachWs, prewarmRun, _prewarm, _live: () => _live, _setStore: (s) => { _store = s; }, _setHist: (h) => { _hist = h; } };
