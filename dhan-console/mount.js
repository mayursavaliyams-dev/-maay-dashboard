'use strict';
/**
 * dhan-console/mount.js — the owner's Dhan console (owner 29-11: "Dhan nu alag table — ketla call thaya enu
 * calculation, koi stock nu naam nakhi API call kari detail mangavi shakie, deep detail, news, chat ni jem command").
 *
 *   GET  /api/dhan-console/calls          today's Dhan call count (shared counter api-calls.js) + last 7 days
 *   POST /api/dhan-console/ask {text}     one chat command → one answer
 *
 * Commands (case does not matter):
 *   SBIN                 everything: quote + 5-level depth (1 Dhan call) + option chain ATM±5 (1 call) + news (0 calls)
 *   SBIN quote | depth   quote + depth only (1 call)
 *   SBIN chain [YYYY-MM-DD]  option chain ATM±5 of the nearest (or given) expiry (1 call)
 *   SBIN news            news held by the bot for the stock (0 Dhan calls)
 *   calls                today's call count
 *   help
 *
 * Every Dhan request goes through the bot's own connector (dhan-rate lanes → api-calls.js), so it is COUNTED in the
 * shared daily counter like every other bot call. Read-only: quote / option chain only — no order, position or funds
 * endpoint is reachable from here. Own guard: at most CONSOLE_CAP Dhan calls per IST day from this console.
 * Every ask is logged to data/dhan-console/log.jsonl (command, calls used, status — no token, no key).
 */
const fs = require('fs');
const path = require('path');
const { readJsonSync } = require('../safe-write');

const CONSOLE_CAP = Number(process.env.DHAN_CONSOLE_CAP || 300);
const istDay = (ms) => new Date((ms || Date.now()) + 19800e3).toISOString().slice(0, 10);
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const num = (x) => (x === null || x === undefined || x === '' ? null : (isNum(Number(x)) ? Number(x) : null));
/* named catch (perf-budget: no silent catch): best-effort reads/logs are counted, never thrown */
const quiet = { n: 0, last: null };
const gone = (why) => { quiet.n++; quiet.last = why; };
const SYM_RE = /^[A-Z][A-Z0-9&-]{0,19}$/;

module.exports = function mountDhanConsole(app, deps = {}) {
  const root = deps.root || path.join(__dirname, '..');
  const logDir = deps.logDir || path.join(root, 'data', 'dhan-console');
  const callsDir = deps.callsDir || path.join(root, 'data', 'api-calls');
  const counter = deps.counter || (() => { try { return require(path.join(root, 'api-calls.js')).status(); } catch (_) { return null; } });
  const mapFile = deps.mapFile || path.join(root, 'data', 'dhan', 'instrument-map.json');
  const now = deps.now || Date.now;
  let used = { day: istDay(), n: 0 };

  function mapOf() { try { const j = readJsonSync(mapFile); return j && typeof j.map === 'object' && j.map ? j.map : {}; } catch (_) { return {}; } }
  function total() { const s = counter(); return s && isNum(s.total) ? s.total : null; }
  function log(row) { try { fs.mkdirSync(logDir, { recursive: true }); fs.appendFileSync(path.join(logDir, 'log.jsonl'), JSON.stringify({ at: new Date(now()).toISOString(), ...row }) + '\n'); } catch (_) { gone("log is best-effort"); } }
  function budget(n) {
    const d = istDay(now()); if (used.day !== d) used = { day: d, n: 0 };
    if (used.n + n > CONSOLE_CAP) return false;
    used.n += n; return true;
  }

  /* ---- call count: today (by group / source / endpoint) + the last 7 day files ---- */
  function calls() {
    const s = counter() || {};
    const days = [];
    try {
      fs.readdirSync(callsDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().slice(-7).forEach((f) => {
        try { const j = readJsonSync(path.join(callsDir, f)); if (!j || typeof j !== 'object') throw new Error('bad day file'); days.push({ day: f.slice(0, 10), total: num(j.total), refused: j.refused ? num(j.refused.total) : null, bySource: j.bySource || {} }); } catch (_) { days.push({ day: f.slice(0, 10), total: null }); }
      });
    } catch (_) { gone("no history dir"); }
    return { ok: true, day: s.day || istDay(now()), total: num(s.total), limit: num(s.limit), byGroup: s.byGroup || {}, bySource: s.bySource || {},
      byEndpoint: s.byEndpoint || {}, refused: s.refused || null, updatedAt: s.updatedAt || null, console: { day: used.day, used: used.n, cap: CONSOLE_CAP }, days };
  }

  /* ---- one stock: quote + depth ---- */
  async function quote(sym, m) {
    if (!deps.quoteRest && !deps.quoteBatch) return { ok: false, error: 'quote lane not wired on this boot' };
    const id = m.equity && m.equity.securityId; if (!id) return { ok: false, error: 'no Dhan equity id for ' + sym };
    if (!budget(1)) return { ok: false, error: 'console daily cap ' + CONSOLE_CAP + ' reached' };
    /* the REST quote carries every field (avg price, buy/sell totals, circuits, 52-week); the batch path may answer from
       the WebSocket feed, which has only price + depth — REST first, batch as the fallback (both: one counted quote call) */
    let q = null, via = null;
    if (deps.quoteRest) { try { const r = await deps.quoteRest('NSE_EQ', [Number(id)]); q = r && r.data && r.data.NSE_EQ && (r.data.NSE_EQ[String(id)] || r.data.NSE_EQ[id]); via = 'REST /v2/marketfeed/quote'; } catch (_) { q = null; } }
    if (!q && deps.quoteBatch) { try { const r = await deps.quoteBatch('NSE_EQ', [id]); q = r && (r[String(id)] || r[id]); via = 'bot quote lane (feed or REST)'; } catch (e) { return { ok: false, error: String(e && e.message || e).slice(0, 160) }; } }
    if (!q) return { ok: false, error: 'Dhan sent no quote for ' + sym + ' (' + id + ')' };
    const o = q.ohlc || {}, dp = q.depth || {};
    /* off-hours Dhan sends empty depth levels as 0 — a 0 price is no order, shown as null (—), not a price */
    const side = (a) => (Array.isArray(a) ? a : []).slice(0, 5).map((x) => { const pr = num(x.price); return pr ? { price: pr, qty: num(x.quantity), orders: num(x.orders) } : { price: null, qty: null, orders: null }; });
    const ltp = num(q.last_price), close = num(o.close);
    return { ok: true, symbol: sym, securityId: id, via, ltp, change: num(q.net_change) ?? (ltp !== null && close ? +(ltp - close).toFixed(2) : null),
      changePct: ltp !== null && close ? +(((ltp / close) - 1) * 100).toFixed(2) : null,
      open: num(o.open), high: num(o.high), low: num(o.low), prevClose: close, avgPrice: num(q.average_price), volume: num(q.volume),
      buyQty: num(q.buy_quantity), sellQty: num(q.sell_quantity), lastTradeTime: q.last_trade_time || null,
      upperCircuit: num(q.upper_circuit_limit), lowerCircuit: num(q.lower_circuit_limit),
      w52High: num(q['52_week_high']), w52Low: num(q['52_week_low']), depth: { buy: side(dp.buy), sell: side(dp.sell) } };
  }

  /* ---- one stock: option chain ATM ± 5 ---- */
  async function chain(sym, m, expiry) {
    if (!deps.chain || typeof deps.chain.getFull !== 'function') return { ok: false, error: 'option chain lane not wired on this boot' };
    const exps = (m.options && m.options.expiries) || [];
    const today = istDay(now());
    const exp = expiry || exps.find((e) => e >= today) || null;
    if (!budget(1)) return { ok: false, error: 'console daily cap ' + CONSOLE_CAP + ' reached' };
    let ch; try { ch = await deps.chain.getFull(sym, { expiry: exp }); } catch (e) { ch = { ok: false, reason: e.message }; }
    if (!ch || !ch.ok || !Array.isArray(ch.rows) || !ch.rows.length) return { ok: false, error: (ch && (ch.reason || ch.detail)) || 'no chain from Dhan', expiry: exp };
    const strikes = [...new Set(ch.rows.map((r) => Number(r.strike_price)))].filter(isNum).sort((a, b) => a - b);
    const spot = num(ch.rows[0].underlying_spot_price);
    let atm = null; strikes.forEach((k) => { if (atm === null || Math.abs(k - spot) < Math.abs(atm - spot)) atm = k; });
    const i = strikes.indexOf(atm), pick = i < 0 ? strikes.slice(0, 11) : strikes.slice(Math.max(0, i - 5), i + 6);
    const leg = (raw) => { if (!raw) return null; const md = raw.market_data || {}, g = raw.option_greeks || {};
      const oi = num(md.oi), poi = num(md.prev_oi);
      return { ltp: num(md.ltp), bid: num(md.bid_price), ask: num(md.ask_price), volume: num(md.volume), oi, oiChange: oi !== null && poi !== null ? oi - poi : null,
        iv: num(g.iv), delta: num(g.delta) }; };
    const rows = pick.map((k) => { const raw = ch.rows.find((r) => Number(r.strike_price) === k) || {}; return { strike: k, atm: k === atm, ce: leg(raw.call_options), pe: leg(raw.put_options) }; });
    const lot = m.options && m.options.lotSizes ? num(m.options.lotSizes[0]) : null;
    return { ok: true, symbol: sym, expiry: ch.expiry || exp, expiries: exps, spot, atm, lot, rows, source: 'Dhan option chain (snapshot)' };
  }

  /* ---- one stock: news the bot already holds (0 Dhan calls) ---- */
  async function news(sym) {
    const out = { ok: true, symbol: sym, items: [], sources: [] };
    try {
      const j = readJsonSync(path.join(root, 'public', 'dhan-news.json'));
      (j && Array.isArray(j.rows) ? j.rows : []).filter((x) => x.sym === sym || x.fno === sym).slice(0, 15).forEach((x) => out.items.push({ src: 'Dhan news + bot reading', day: x.d, title: x.h, sentiment: x.s, why: x.x ? String(x.x).slice(0, 300) : null }));
      out.sources.push('public/dhan-news.json');
    } catch (_) { gone("mirror missing"); }
    if (deps.fetchLocal) {
      const get = async (p) => { try { const r = await deps.fetchLocal(p); return r && (r.json || r.body || r); } catch (_) { return null; } };
      const ai = await get('/api/news-ai/stock/' + encodeURIComponent(sym));
      if (ai && Array.isArray(ai.items)) {
        ai.items.slice(0, 15).forEach((x) => out.items.push({ src: 'News → Stock (AI) · ' + (x.source || '—'), day: x.publishedAt || x.taggedAt || null, title: x.title || null,
          sentiment: [x.eventType, x.importance != null ? 'importance ' + x.importance : null, x.eventDate ? 'event ' + x.eventDate : null].filter(Boolean).join(' · ') || null, why: x.why || null, url: x.url || null }));
        out.sources.push('/api/news-ai/stock/' + sym);
      }
      const nse = await get('/api/sources/stock/' + encodeURIComponent(sym));
      if (nse && typeof nse === 'object') {
        out.ban = { inBan: nse.inBan === true, entered: nse.banEntered === true, exited: nse.banExited === true };
        (nse.filings || []).slice(0, 10).forEach((x) => out.items.push({ src: 'NSE filing', day: x.date || x.at || x.time || null, title: x.subject || x.title || x.desc || null, sentiment: x.category || x.kind || null, why: null, url: x.url || x.attachment || null }));
        (nse.deals || []).slice(0, 10).forEach((x) => out.items.push({ src: 'NSE deal', day: x.date || null, title: [x.client || x.name, x.type || x.buySell, x.qty || x.quantity, x.price].filter((v) => v != null && v !== '').join(' · ') || null, sentiment: null, why: null }));
        (nse.research || []).slice(0, 5).forEach((x) => out.items.push({ src: 'Broker research · ' + (x.broker || '—'), day: x.date || null, title: (x.stock || sym) + ' — ' + (x.rating || '—') + (x.target != null ? ' · target ' + x.target : ''), sentiment: x.rating || null, why: null, url: x.pdf || null }));
        out.sources.push('/api/sources/stock/' + sym);
      }
    }
    out.items = out.items.filter((x) => x.title);
    return out;
  }

  function parse(text) {
    const t = String(text || '').trim().toUpperCase().replace(/\s+/g, ' ');
    if (!t || t === 'HELP' || t === '?') return { cmd: 'help' };
    if (/^(CALLS?|COUNT|CALL COUNT|API CALLS?)$/.test(t)) return { cmd: 'calls' };
    const p = t.split(' '), sym = p[0];
    if (!SYM_RE.test(sym)) return { cmd: 'bad', why: 'first word must be a stock symbol, e.g. SBIN' };
    const w = p[1] || 'ALL';
    if (w === 'ALL' || w === 'FULL' || w === 'DEEP') return { cmd: 'all', sym };
    if (w === 'QUOTE' || w === 'DEPTH' || w === 'PRICE' || w === 'LTP') return { cmd: 'quote', sym };
    if (w === 'CHAIN' || w === 'OPTIONS' || w === 'OPTION' || w === 'OC') return { cmd: 'chain', sym, expiry: /^\d{4}-\d{2}-\d{2}$/.test(p[2] || '') ? p[2] : null };
    if (w === 'NEWS') return { cmd: 'news', sym };
    return { cmd: 'bad', why: 'unknown word "' + w + '" — use quote, chain, news or nothing' };
  }

  async function ask(text) {
    const c = parse(text), before = total(), t0 = now();
    let out;
    if (c.cmd === 'help') out = { ok: true, kind: 'help', commands: ['SBIN  — everything (quote + depth + chain + news, 2 Dhan calls)', 'SBIN quote  — price + 5-level depth (1 call)', 'SBIN chain  — option chain ATM ± 5 (1 call); SBIN chain 2026-12-29 for another expiry', 'SBIN news  — news the bot already has (0 calls)', 'calls  — how many Dhan calls today'] };
    else if (c.cmd === 'calls') out = { kind: 'calls', ...calls() };
    else if (c.cmd === 'bad') out = { ok: false, kind: 'error', error: c.why };
    else {
      const m = mapOf()[c.sym];
      if (!m) out = { ok: false, kind: 'error', error: c.sym + ' is not in the Dhan F&O instrument map (' + Object.keys(mapOf()).length + ' stocks)' };
      else {
        out = { ok: true, kind: c.cmd, symbol: c.sym };
        if (c.cmd === 'all' || c.cmd === 'quote') out.quote = await quote(c.sym, m);
        if (c.cmd === 'all' || c.cmd === 'chain') out.chain = await chain(c.sym, m, c.expiry);
        if (c.cmd === 'all' || c.cmd === 'news') out.news = await news(c.sym);
      }
    }
    const after = total();
    out.text = String(text || ''); out.at = new Date(now()).toISOString(); out.ms = now() - t0;
    out.dhanCalls = before !== null && after !== null ? after - before : null;   // whole-account delta during this ask (other lanes may add)
    out.consoleUsed = used.n; out.consoleCap = CONSOLE_CAP; out.infoOnly = true;
    log({ text: out.text.slice(0, 60), kind: out.kind, ok: out.ok !== false, dhanCalls: out.dhanCalls, ms: out.ms });
    return out;
  }

  if (app) {
    app.get('/api/dhan-console/calls', (_req, res) => { try { res.json(calls()); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
    app.post('/api/dhan-console/ask', async (req, res) => {
      const text = req.body && typeof req.body.text === 'string' ? req.body.text.slice(0, 80) : '';
      try { res.json(await ask(text)); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 160) }); }
    });
  }
  return { ask, parse, calls, quote, chain, news };
};
