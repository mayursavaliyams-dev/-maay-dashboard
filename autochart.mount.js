'use strict';
/**
 * autochart.mount — the HTTP surface of autochart.js (docs/223-AUTO-CHART-PACK.md). server.js calls
 * mount(app, deps) once, from ONE guarded block (the exact lines are in docs/223 §9). Nothing else in
 * server.js changes.
 *
 *   GET /api/autochart?symbol=&tf=3|5|15|60|D&at=<epoch s|ms>&layers=ema,pivots,zigzag,trendlines,fib,cpr
 *                     [&strike=&type=CE|PE&expiry=YYYY-MM-DD][&src=auto|live|recorded][&since=<epoch>]
 *                     [&sessions=N][&candles=1]
 *   GET /api/autochart/config      the pack's config + the scanner values it borrows
 *
 * INFO_ONLY. No order code. No broker call of its own: live candles come from the existing
 * /api/chart/candles route in-process (deps.fetch → its 30 s cache and its rate lane), recorded candles
 * from bt-data/ and data/opt-candles (read only). Writes nothing.
 *
 * deps (all optional): fetch(pathStr) → JSON (server's _stFetch), now(), configFile, scannerConfigFile,
 *   root (for recorded paths — tests), loadRecorded (override — tests).
 */
const AC = require('./autochart.js');

const SYM = /^[A-Z0-9&_-]{1,30}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** epoch seconds or milliseconds → ms (seconds below 1e12). null when absent or not a number. */
function epochMs(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return NaN;
  return n < 1e12 ? n * 1000 : n;
}

function mount(app, deps = {}) {
  const acfg = AC.loadConfig(deps.configFile);
  const scfg = AC.scannerConfig(deps.scannerConfigFile);
  const now = deps.now || Date.now;
  const loadRec = deps.loadRecorded || ((q) => AC.loadRecorded(q, acfg, scfg, deps.root));
  const liveCache = new Map();                                      // path -> { at, bars, meta }
  const answers = new Map();                                        // query -> { at, body }
  const fail = (res, e, code = 500) => res.status(code).json({ ok: false, info: AC.INFO, error: String((e && e.message) || e).slice(0, 300) });

  async function liveBars(q, tf) {
    const days = (acfg.live.days || {})[tf] || 15;
    let p = `/api/chart/candles?symbol=${encodeURIComponent(q.symbol)}&tf=1&days=${days}`;
    if (q.strike !== null) p += `&strike=${q.strike}&type=${q.type}${q.expiry ? `&expiry=${q.expiry}` : ''}`;
    const hit = liveCache.get(p);
    if (hit && now() - hit.at < acfg.cacheMs) return hit.v;
    const d = await deps.fetch(p);
    if (!d || d.ok === false) return { error: (d && (d.error || d.note)) || 'the chart candle route answered nothing' };
    const v = { bars: AC.fromChartCandles(d), detail: `/api/chart/candles tf=1 days=${days} (${d.source || 'chart route'})`, kind: d.kind || null,
      coverage: d.coverage || null, resolved: d.resolved || null, windowAnchored: false };
    liveCache.set(p, { at: now(), v });
    if (liveCache.size > 100) liveCache.delete(liveCache.keys().next().value);
    return v;
  }

  app.get('/api/autochart/config', (_req, res) => {
    const I = scfg.indicators;
    res.json({ ok: true, info: AC.INFO, config: acfg, layers: AC.LAYERS,
      fromScanner: { emaPeriods: [I.emaFast, I.emaSlow, I.emaTrend], emaSeed: I.emaSeed, atrPeriod: I.atrPeriod,
        warmupBars: scfg.warmup.minBars, finalizeLagSec: scfg.candles.finalizeLagSec, session: [scfg.session.openHHMM, scfg.session.closeHHMM] } });
  });

  app.get('/api/autochart', async (req, res) => {
    try {
      const symbol = String(req.query.symbol || req.query.inst || '').trim().toUpperCase();
      if (!SYM.test(symbol)) return fail(res, 'symbol required (A-Z 0-9 & _ -)', 400);
      const tf = String(req.query.tf || '5').toUpperCase();
      if (!acfg.timeframes.includes(tf) || !AC.tfSpec(tf, scfg)) return fail(res, `tf must be one of ${acfg.timeframes.join('|')}`, 400);
      const at = epochMs(req.query.at);
      if (Number.isNaN(at)) return fail(res, 'at must be an epoch (seconds or milliseconds)', 400);
      const since = epochMs(req.query.since);
      if (Number.isNaN(since)) return fail(res, 'since must be an epoch (seconds or milliseconds)', 400);
      const layers = req.query.layers ? String(req.query.layers).toLowerCase().split(',').map((s) => s.trim()).filter(Boolean) : [];
      const badL = layers.filter((l) => !AC.LAYERS.includes(l));
      if (badL.length) return fail(res, `unknown layer(s) ${badL.join(',')}; known: ${AC.LAYERS.join(',')}`, 400);
      let strike = null, type = null, expiry = null;
      if (req.query.strike !== undefined && req.query.strike !== '') {
        strike = Number(req.query.strike);
        type = String(req.query.type || '').toUpperCase();
        if (!(strike > 0) || !['CE', 'PE'].includes(type)) return fail(res, 'an option needs strike>0 and type=CE|PE', 400);
        expiry = req.query.expiry ? String(req.query.expiry) : null;
        if (expiry && !DAY.test(expiry)) return fail(res, 'expiry must be YYYY-MM-DD', 400);
      }
      const srcQ = String(req.query.src || 'auto').toLowerCase();
      if (!['auto', 'live', 'recorded'].includes(srcQ)) return fail(res, 'src must be auto|live|recorded', 400);
      const sessions = req.query.sessions === undefined ? undefined : Math.max(0, Math.min(250, parseInt(req.query.sessions, 10) || 0));
      const nowMs = at === null ? now() : at;
      const q = { symbol, strike, type, expiry, nowMs };

      const key = JSON.stringify([symbol, strike, type, expiry, tf, at, since, layers, srcQ, sessions, !!req.query.candles]);
      const hit = answers.get(key);
      if (hit && now() - hit.at < acfg.cacheMs) return res.json({ ...hit.body, cached: true });

      /* auto: a replay (`at` given) that the recorded files cover → recorded (fixed history start, so the
         EMA seed and the first swings never move); otherwise the live chart route; recorded if no route. */
      let src = null, used = null;
      if (srcQ === 'recorded' || (srcQ === 'auto' && (!deps.fetch || at !== null))) {
        const r = loadRec(q);
        if (!r.error && (srcQ === 'recorded' || !deps.fetch || (r.bars.length && r.bars[r.bars.length - 1].t + 60e3 >= nowMs))) { src = r; used = 'recorded'; }
        else if (srcQ === 'recorded' || !deps.fetch) return res.json({ ok: false, info: AC.INFO, error: r.error || 'recorded data does not reach `at`', symbol, tf });
      }
      if (!src) {
        if (!deps.fetch) return fail(res, 'live source not wired (mount without fetch)', 503);
        src = await liveBars(q, tf);
        used = 'live';
        if (src.error) return res.json({ ok: false, info: AC.INFO, error: src.error, symbol, tf, source: { kind: 'live' } });
      }
      const label = strike !== null ? `${symbol} ${strike} ${type}` : symbol;
      const body = AC.build(src.bars, {
        symbol: label, tf, nowMs, layers, since, sessions, candles: !!req.query.candles, scfg, acfg,
        source: { kind: used, detail: src.detail, instrument: src.kind || null,
          windowAnchored: used === 'recorded' && strike === null,
          coverage: src.coverage || null, resolved: src.resolved || null,
          firstMinute: src.bars.length ? src.bars[0].t : null, lastMinute: src.bars.length ? src.bars[src.bars.length - 1].t : null },
      });
      body.servedAt = now();
      if (answers.size > 200) answers.clear();
      answers.set(key, { at: now(), body });
      res.json(body);
    } catch (e) { fail(res, e); }
  });
  return { acfg, scfg };
}

module.exports = { mount, epochMs };
