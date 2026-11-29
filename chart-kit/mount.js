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
const zlib = require('zlib');
const { BarStore, compact, TFS, rollingBars, istDay } = require('./store');
const { LocalBars } = require('./local');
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

function mount(app, opts = {}) {
  if (opts.prewarm !== false) startPrewarm();
  if (opts.localIndex !== false) local().index();          // background build of the backtest-store index
  app.get('/api/bars', async (req, res) => {
    const t0 = Date.now();
    try {
      /* ROLLING nearest-month ATM±k CALL/PUT from the backtest store (no Dhan): ?symbol=X&rolling=CE|PE&offset=0 */
      if (req.query.rolling) {
        const sym = String(req.query.symbol || '').trim().toUpperCase(), type = String(req.query.rolling).toUpperCase(), off = Number(req.query.offset || 0);
        if (!/^[A-Z0-9&_-]{1,30}$/.test(sym) || !['CE', 'PE'].includes(type) || !Number.isInteger(off) || Math.abs(off) > 3) return res.status(400).json({ ok: false, error: 'rolling needs symbol, CE|PE and offset -3..3' });
        const tf = parseInt(req.query.tf, 10) || 5;
        if (!TFS.includes(tf)) return res.status(400).json({ ok: false, error: 'tf must be one of ' + TFS.join(','), tfs: TFS });
        const to = req.query.to ? Number(req.query.to) : null;
        if (!local().idx) { await local().ready(); }
        const out = rollingBars(local(), sym, type, off, tf, { to: Number.isFinite(to) && to > 0 ? to : null, limit: parseInt(req.query.limit, 10) || 1500 });
        return sendJson(req, res, { ok: true, symbol: sym, kind: 'rolling-option', tf, key: null, rolling: { type, offset: off, identity: 'ROLLING_MONTH_NEAREST_ATM — the strike follows spot; not one contract' },
          ...compact(out.bars), count: out.bars.length, more: out.more, oldestDay: out.oldestDay, heldDays: out.heldDays,
          timing: { serverMs: Date.now() - t0, dhanCalls: 0 }, source: 'bt-data backtest store (Dhan rollingoption, fetched earlier)', at: new Date().toISOString() });
      }
      const r = resolveTarget(req.query);
      if (r.error) return res.status(r.code).json({ ok: false, error: r.error, symbol: r.symbol || null });
      const tf = parseInt(req.query.tf, 10) || 5;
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
  /* what the 3-chart panel needs for one stock: expiries, the ATM strike near the last price, the CE/PE contracts,
     and what the backtest store holds for it */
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
  app.get('/api/chart-kit/status', (_req, res) => {
    const S = _store;
    res.json({ ok: true, tfs: TFS, store: S ? { ...S.stats, memDays: S.mem.size, todayKeys: S.today.size } : null,
      prewarm: { days: PREWARM_DAYS, window: '08:40-09:00 IST, trading days', lastDay: _prewarm.lastDay, running: _prewarm.running, startedAt: _prewarm.startedAt, doneAt: _prewarm.doneAt, symbols: _prewarm.symbols, done: _prewarm.done, failed: _prewarm.failed, lastError: _prewarm.lastError },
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
      try { await S.minutes(t, days); _prewarm.done++; }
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
    if (m < 8 * 60 + 40 || m > 9 * 60 || _prewarm.lastDay === day || _prewarm.running) return;
    let trading = true; try { trading = require('../market-calendar').isExchangeTradingDay(day, 'NSE_FNO') === true; } catch (_) { trading = true; }
    if (!trading) { _prewarm.lastDay = day; return; }
    prewarmRun(day).catch(() => { /* recorded in _prewarm.lastError */ });
  }, 60e3);
  if (_prewarm.timer.unref) _prewarm.timer.unref();
}

function attachWs(server) { _ws = attach(server, _live); return _ws; }

module.exports = { _setLocal: (l) => { _local = l; }, mount, attachWs, prewarmRun, _prewarm, _live: () => _live, _setStore: (s) => { _store = s; }, _setHist: (h) => { _hist = h; } };
