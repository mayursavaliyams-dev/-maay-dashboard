'use strict';
/**
 * ami-export.mount.js — the free (delayed) data export into AmiBroker (owner 2026-10-15, docs/AMIBROKER-FREE-DATA.md):
 * PART A intraday closed 1-min (stocks / indices from the scanner's REST minutes, options + near futures from the
 * WebSocket stream), PART B the end-of-day bhavcopy. Read-only, 0 new Dhan calls, no order code.
 *
 *   mount(app)      the routes + the market-hours loop + the EOD / morning jobs + the stock-futures tap
 *
 * The 60 s passes run only while market data is flowing (an in-session read, 0 broker calls: the source objects
 * live in the running process). Outside market hours, on the SAME trading day until the EOD window, late REST
 * minutes (e.g. after a restart) are still exported every 10 min. The EOD job starts after `eod.from` (default 18:30)
 * and retries until the file is published; a morning window re-runs it to add the index daily rows (which NSE posts
 * late at night) and bumps the rev in eod-index.txt.
 */
const path = require('path');
const A = require('./ami-export');
const CAL = require('./market-calendar.js');

let M = null;

function mount(app, { fetch: _fetch, now = () => Date.now() } = {}) {
  const cfg = A.loadConfig();
  const log = (m) => console.log(`[ami-export] ${m}`);
  const fut = new A.FutureTap({ cfg });
  let X = new A.AmiExporter({
    cfg,
    now,
    log,
    sources: { underlyings: new A.UnderlyingSource({ cfg }), options: new A.OptionSource({ cfg }), futures: fut },
  });
  M = X;
  attachFeed(fut, log);

  let running = false;
  const doPass = async () => {
    if (running) return;
    running = true;
    try {
      const t = now(); const day = A.istDay(t);
      if (day !== X.day) X = new A.AmiExporter({
        cfg, now, log,
        sources: { underlyings: new A.UnderlyingSource({ cfg }), options: new A.OptionSource({ cfg }), futures: fut },
      });
      attachFeed(fut, log);
      const r = X.pass(t);
      if (r.rows) log(`pass ${r.seq}: ${r.rows} new rows (${Object.entries(r.byPart).map(([k, v]) => `${k} ${v}`).join(', ')}); ${X.status().tickersWritten} tickers`);
    } catch (e) { log('pass: ' + String((e && e.message) || e)); }
    running = false;
  };
  const doEod = async (reason) => {
    try {
      const t = now(); const day = A.istDay(t);
      const r = await A.runEod(day, { cfg });
      if (r.ok) { log(`eod ${day}: ${r.status} — ${r.rows} rows (${Object.entries(r.counts).map(([k, v]) => `${k} ${v}`).join(', ')}), ${r.indicesMissing ? 'index rows missing: ' + r.indicesMissing.join(' ') + ' (they arrive in the morning window)' : 'index rows present'}`); M.lastEod = r; }
      else if (r.status === 'NOT_YET_PUBLISHED') log(`eod ${day}: ${r.why} — retry in ${cfg.eod.retryMin} min`);
      else log(`eod ${day}: ${r.status} — ${r.why}`);
    } catch (e) { log('eod: ' + String((e && e.message) || e)); }
  };
  setInterval(() => {
    const t = now(); const day = A.istDay(t);
    if (!CAL.isTradingDay(day)) return;
    const min = A.istMinOfDay(t);
    const eodFrom = A.hhmmToMin(cfg.eod.from), eodUntil = A.hhmmToMin(cfg.eod.until);
    const mFrom = A.hhmmToMin(cfg.eod.morningFrom), mUntil = A.hhmmToMin(cfg.eod.morningUntil);
    if (min >= mFrom && min < mUntil) { doEod('morning index rows'); return; }
    if (min >= eodFrom && min < eodUntil) {
      const last = M.lastEod && M.lastEod.day === day ? M.lastEod.at : null;
      if (!last || Date.parse(last) < Date.parse(day + 'T' + cfg.eod.from + ':00+05:30') || !M.lastEod.ok || (Date.now() - Date.parse(last)) >= cfg.eod.retryMin * 60e3) doEod('evening');
      return;
    }
    if (min >= A.OPEN_MIN && min < A.CLOSE_MIN) doPass();
    else if (min < 9 * 60 && Date.now() - (M.last ? Date.parse(M.last.at) : 0) < 6 * 3600e3) doPass();   // the same trading day, within 6 h of the close
  }, 1000);

  app.get('/api/ami-export/status', (req, res) => res.json({
    ok: true, day: M.day, intraday: M.status(),
    eod: M.lastEod || { status: 'NOT_RUN_YET', why: cfg.eod.enabled ? 'starts at ' + cfg.eod.from : 'eod disabled' },
    config: { outDir: cfg.outDir, enabled: cfg.enabled, eod: cfg.eod.from + '-' + cfg.eod.until, parts: { underlyings: cfg.underlyings, options: cfg.options, futures: cfg.futures }, excludes: cfg.excludeUnderlyings },
    limits: 'intraday: the bot\'s own delay (REST p50 ≈ 4 min); options = WS-trade bars (docs/258 §6), not the official bars; EOD = the public bhavcopy',
  }));
  app.get('/api/ami-export/map', (req, res) => { try { res.json(A.symbolMap(A.istDay(now()), { cfg })); } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); } });
  app.get('/api/ami-export/kit', (req, res) => { try { res.json(A.writeKit(cfg)); } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); } });
  app.get('/api/ami-export/eod', (req, res) => { res.json({ ok: true, ...(M.lastEod || { status: 'NOT_RUN_YET', at: null }) }); });
  app.post('/api/ami-export/eod', async (req, res) => {
    try { const r = await A.runEod(A.istDay(now()), { cfg, indexRows: null }); M.lastEod = r; res.json(r); }
    catch (e) { res.status(500).json({ ok: false, error: String(e.message || e) }); }
  });
  log(`mounted — out ${cfg.outDir} · intraday ${cfg.enabled ? 'ON' : 'off'} · eod ${cfg.eod.enabled ? cfg.eod.from + '–' + cfg.eod.until : 'off'} · futures tap ${fut.stats.listed} ids · 0 new Dhan calls`);
  return M;
}

function attachFeed(fut, log) {
  let feed = null;
  try { feed = require('./dhan-tick-feed').peek(); }
  catch (e) { log('dhan-tick-feed not available yet: ' + e.message); }
  if (!feed) {
    /* the feed is created lazily on first subscribe: watch its module once */
    let hooked = false;
    const orig = Object.getOwnPropertyDescriptor(require('./dhan-tick-feed'), 'peek');
    const iv = setInterval(() => {
      if (hooked) return;
      const f = require('./dhan-tick-feed').peek();
      if (f && fut.attach(f)) { hooked = true; clearInterval(iv); log('stock-futures tap armed (' + fut.stats.listed + ' ids)'); }
    }, 5000);
    if (iv.unref) iv.unref();
    return;
  }
  if (fut.attach(feed)) log('stock-futures tap armed (' + fut.stats.listed + ' ids)');
}

module.exports = { mount, peek: () => M };
