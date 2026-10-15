'use strict';
/**
 * iv-oi-ema.mount — the HTTP surface of iv-oi-ema.js (docs/212-IV-OI-EMA-PAGE.md). server.js calls
 * mount(app, deps) once, from ONE guarded block after the writing-flow mount (the lines are written
 * in docs/212 §9 before they were added). Nothing else in server.js changes.
 *
 *   GET /api/iv-oi-ema/table?type=stock|index&side=CALL|PUT|WAIT&minScore=1..10[&force=1]
 *   GET /api/iv-oi-ema/chart/:symbol?tf=3|5|15&at=<epoch seconds>
 *   GET /api/iv-oi-ema/option/:symbol[?tf=]
 *   GET /api/iv-oi-ema/boards/:name          multiplier | mismatch | writing | lottery | reversal
 *   GET /api/iv-oi-ema/reversal[?day=YYYY-MM-DD|live]  Phase 1E rows (reversal-engine.js; family verdict applied)
 *   GET /api/iv-oi-ema/reversal/stats[?rows=1]  only when reversal-engine.js exists (else 404 pending); T70: stats.paper.trades[]
 *                                            in decision order; backtest.realPrices.rows only with ?rows=1 (rowsOmitted otherwise)
 *   GET /api/iv-oi-ema/learning              T73, read only: paper vs backtest gap per family (gapLimitPct 20, minN 30),
 *                                            learning-log outcomes, Phase 8 proposals after 200 outcomes (never applied)
 *   GET /api/iv-oi-ema/stream                Server-Sent Events: `rows` = the rows that changed, pushed
 *                                            after each CLOSED 5-minute candle (+ close_grace_ms), and once
 *                                            more a minute later when the scanner's decisions have landed
 *   GET /api/iv-oi-ema/status
 *
 * READ ONLY. No order code, no broker call of its own (see iv-oi-ema.js header). The table / boards /
 * SSE read the host's memory routes and recorded files; only /chart reads /api/chart/candles, and only
 * because a person opened a chart.
 *
 * deps: fetch (server's _stFetch), engine (an IvOiEma — tests), noTimer, now, plus anything IvOiEma takes.
 */
const { IvOiEma } = require('./iv-oi-ema.js');

const SYM = /^[A-Z0-9&_-]{1,30}$/;
const BOARDS = new Set(['multiplier', 'mismatch', 'writing', 'lottery', 'reversal']);

function mount(app, deps = {}) {
  const E = deps.engine || new IvOiEma(deps);
  const fail = (res, e, code = 500) => {
    const msg = String((e && e.message) || e).slice(0, 300);
    /* a broken option-system config is a refusal, not a crash (fail closed) */
    res.status(/option-system/.test(msg) ? 503 : code).json({ ok: false, error: msg });
  };
  const clients = new Set();
  const last = new Map();                                    // symbol → row fingerprint last pushed
  const fp = (r) => JSON.stringify([r.side, r.score.shown, r.score.raw, r.ema.crossEnd, r.ema.barsSince, r.iv.now, r.oi.d15Pct, r.legs.atm.premium, r.flags, r.stale, r.gates.map((g) => g.status)]);
  function push(event, data) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) { try { res.write(msg); } catch (_) { clients.delete(res); } }
  }
  async function rebuildAndPush(candleEnd) {
    let t; try { t = await E.table({ force: true }); } catch (e) { push('error', { error: String(e.message).slice(0, 200) }); return 0; }
    const changed = [];
    for (const r of t.rows) { const f = fp(r); if (last.get(r.symbol) !== f) { last.set(r.symbol, f); changed.push(r); } }
    if (changed.length) push('rows', { at: t.at, candle: candleEnd ? new Date(candleEnd).toISOString() : null, count: changed.length, rows: changed });
    return changed.length;
  }

  app.get('/api/iv-oi-ema/table', async (req, res) => {
    try {
      const type = /^(stock|index)$/.test(String(req.query.type || '')) ? String(req.query.type) : null;
      const side = /^(CALL|PUT|WAIT)$/.test(String(req.query.side || '').toUpperCase()) ? String(req.query.side).toUpperCase() : null;
      const ms = Number(req.query.minScore);
      res.json(await E.table({ type, side, minScore: Number.isFinite(ms) && ms >= 1 && ms <= 10 ? ms : null, force: req.query.force === '1' }));
    } catch (e) { fail(res, e); }
  });
  app.get('/api/iv-oi-ema/chart/:symbol', async (req, res) => {
    try {
      const s = String(req.params.symbol || '').trim().toUpperCase();
      if (!SYM.test(s)) return res.status(400).json({ ok: false, error: 'bad symbol' });
      const tf = Number(req.query.tf) || 5;
      if (![3, 5, 15].includes(tf)) return res.status(400).json({ ok: false, error: 'tf must be 3 | 5 | 15' });
      const at = req.query.at !== undefined && Number.isFinite(Number(req.query.at)) ? Number(req.query.at) : null;
      res.json(await E.chart(s, { tf, at }));
    } catch (e) { fail(res, e); }
  });
  app.get('/api/iv-oi-ema/option/:symbol', async (req, res) => {
    try {
      const s = String(req.params.symbol || '').trim().toUpperCase();
      if (!SYM.test(s)) return res.status(400).json({ ok: false, error: 'bad symbol' });
      const tf = [3, 5, 15].includes(Number(req.query.tf)) ? Number(req.query.tf) : null;
      const r = await E.option(s, { tf });
      res.status(r.ok ? 200 : 404).json(r);
    } catch (e) { fail(res, e); }
  });
  app.get('/api/iv-oi-ema/boards/:name', async (req, res) => {
    try {
      const n = String(req.params.name || '').toLowerCase();
      if (!BOARDS.has(n)) return res.status(400).json({ ok: false, error: `board must be one of ${[...BOARDS].join(' | ')}` });
      const limit = Math.max(1, Math.min(2000, Number(req.query.limit) || 300));
      if (n === 'multiplier') return res.json(await E.boardMultiplier({ limit }));
      if (n === 'lottery') return res.json(await E.boardLottery({ limit }));
      if (n === 'mismatch') return res.json(E.boardMismatch());
      if (n === 'writing') return res.json(E.boardWriting({ limit }));
      return res.json(await E.boardReversal({ day: req.query.day ? String(req.query.day) : null }));
    } catch (e) { fail(res, e); }
  });
  /* Phase 1E rows (reversal-engine.js, guarded) — the route the 1E agent suggested; same answer as /boards/reversal */
  app.get('/api/iv-oi-ema/reversal', async (req, res) => {
    try { const r = await E.boardReversal({ day: req.query.day ? String(req.query.day) : null }); res.status(r.pending ? 404 : 200).json(r); } catch (e) { fail(res, e); }
  });
  /* T70: stats.paper.trades[] (decision order); backtest.realPrices.rows only with ?rows=1 */
  app.get('/api/iv-oi-ema/reversal/stats', (req, res) => {
    try { const r = E.reversalStats({ rows: /^(1|true|yes)$/i.test(String((req.query && req.query.rows) || '')) }); res.status(r.ok ? 200 : (r.pending ? 404 : 500)).json(r); } catch (e) { fail(res, e); }
  });
  /* T73: Phase 5/8 learning view (read only) — paper vs backtest gap per family, learning-log outcomes, proposals */
  app.get('/api/iv-oi-ema/learning', (_req, res) => {
    try { res.json(E.learning()); } catch (e) { fail(res, e); }
  });
  // Owner 15-Oct: stock-only evidence and NIFTY context. Separate from legacy mixed learning.
  // Reader caches for one minute; GET never writes data or changes any learned weights.
  const stockLearning = deps.stockLearning || require('./stock-learning-store').createReader({ now: deps.now });
  app.get('/api/iv-oi-ema/learning/stocks', (_req, res) => {
    try { res.json(stockLearning()); } catch (e) { fail(res, e); }
  });
  app.get('/api/iv-oi-ema/learning/nifty', (_req, res) => {
    try {
      const live = deps.runningLive ? deps.runningLive() : require('./running-strikes.mount').peek();
      const context = live && live.latest && live.latest.niftyContext;
      res.json({ ok: true, readOnly: true, info: 'CONTEXT_ONLY', context: context || null,
        why: context ? null : 'No frozen three-minute NIFTY context yet; data not available.',
        weights: require('./stock-learning-context').weights });
    } catch (e) { fail(res, e); }
  });
  app.get('/api/iv-oi-ema/status', (_req, res) => { try { res.json({ ...E.status(), sseClients: clients.size }); } catch (e) { fail(res, e); } });
  app.get('/api/iv-oi-ema/stream', (req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 5000\n\n');
    clients.add(res);
    const hb = setInterval(() => { try { res.write(`: hb ${Date.now()}\n\n`); } catch (_) { /* closed */ } }, 25000);
    if (hb.unref) hb.unref();
    req.on('close', () => { clearInterval(hb); clients.delete(res); });
  });

  /* ── the closed-candle clock: one rebuild per closed main-tf candle (+ grace), one more 60 s later ── */
  let timer = null;
  if (!deps.noTimer) {
    let lastEnd = null, second = null;
    const tick = async () => {
      try {
        const cfg = E.cfg(), now = (deps.now || Date.now)(), tf = cfg.candles.main_tf * 60e3;
        const ist = new Date(now + 5.5 * 3600e3), m = ist.getUTCHours() * 60 + ist.getUTCMinutes(), wd = ist.getUTCDay();
        const open = Number(cfg.session.open.slice(0, 2)) * 60 + Number(cfg.session.open.slice(3)), close = Number(cfg.session.close.slice(0, 2)) * 60 + Number(cfg.session.close.slice(3));
        /* weekends AND listed holidays (market-calendar via the engine) — the weekday test alone pushed on holidays */
        const session = E.cal && typeof E.cal.isTradingDay === 'function' ? E.cal.isTradingDay(now) : !(wd === 0 || wd === 6);
        if (!session || m < open + cfg.candles.main_tf || m > close + cfg.candles.main_tf) return;
        const end = Math.floor((now - cfg.candles.close_grace_ms) / tf) * tf;
        if (end !== lastEnd) { lastEnd = end; second = end; if (clients.size) await rebuildAndPush(end); return; }
        if (second && now - second >= 60e3 + cfg.candles.close_grace_ms) { const e = second; second = null; if (clients.size) await rebuildAndPush(e); }
      } catch (_) { /* a failed tick waits for the next candle */ }
    };
    timer = setInterval(tick, 15000);
    if (timer.unref) timer.unref();
  }
  return { engine: E, push, rebuildAndPush, stop: () => { if (timer) clearInterval(timer); for (const r of clients) { try { r.end(); } catch (_) { /* gone */ } } clients.clear(); } };
}

module.exports = { mount };
