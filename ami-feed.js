'use strict';
/**
 * ami-feed — AmiBroker's signals INTO the bot (roadmap step 4, 03-10-2026).
 *
 * WHAT WAS THERE: AmiBroker's LIVE_DASHBOARD.afl writes Documents\ami_export\signals.json and
 * /ami-signals.html shows it. Nothing else in the bot used it, and nothing said when AmiBroker
 * had stopped writing (on 03-10 the file was 15 days old — still the v3 output of 18-09).
 *
 * WHAT THIS ADDS (read only, alert only — no order code):
 *   1. Freshness: when AmiBroker last wrote, which build, its own error — the Data Panel flags
 *      a file older than 20 min during market hours.
 *   2. One row per F&O underlying: AmiBroker's direction (stock rows and option rows both vote:
 *      BUY CE / SELL PE = up, BUY PE / SELL CE = down), set beside the bot's own EMA 9/21/50
 *      state on the same stock's 5-min candles (ema-cross). The AFL uses the same three EMAs,
 *      so agreement is a check of two independent data paths (ECG feed vs Dhan/Upstox).
 *   3. Every row carries a 1–10 score, + / − and CALL / PUT / WAIT (owner's rule for stock lists).
 *      THE SCORE IS A RULE, NOT A BACKTEST — the rule is in SCORE_RULE and shown on the page.
 *   4. Alert once per stock, direction and day when the score reaches 8 in market hours (page; Telegram removed by owner).
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const ymd = (t) => new Date(t + IST).toISOString().slice(0, 10);
const minIST = (t) => { const d = new Date(t + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const TF_W = { '5m': 1, '15m': 1.5, '60m': 2 };          // 1d rows are shown by /ami-signals, not scored here
const STALE_MIN = 20;
const ALERT_AT = 8;
const SCORE_RULE = [
  'start 5',
  '+2 the bot\'s EMA 9/21/50 on the same stock (5-min) points the same way · −3 it points the other way · 0 mixed or no prices yet',
  '+1 two or more AmiBroker timeframes agree and none disagrees · −2 AmiBroker rows disagree with each other',
  '+1 newest signal within 3 bars · −1 older than 12 bars',
  '−1 AmiBroker flagged the row (wide stop / target floor)',
  'kept between 1 and 10 · CALL / PUT only at 7 or more and no disagreement, otherwise WAIT',
].join(' · ');

/** "18-09-2026 13:34:00" or "2026-09-18 13:34:00" → { day, hm } (AmiBroker writes the Windows date format) */
function parseAmiTime(s) {
  const t = String(s || '').trim();
  let m = /^(\d{2})[-/.](\d{2})[-/.](\d{4})(?:\s+(\d{1,2}):(\d{2}))?/.exec(t);
  if (m) return { day: `${m[3]}-${m[2]}-${m[1]}`, hm: m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : null };
  m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(t);
  if (m) return { day: `${m[1]}-${m[2]}-${m[3]}`, hm: m[4] ? `${m[4].padStart(2, '0')}:${m[5]}` : null };
  return { day: null, hm: null };
}

/** +1 = the underlying should go up, −1 = down */
function dirOf(r) {
  const buy = r.side === 'BUY';
  if (r.opt_type === 'CE') return buy ? 1 : -1;
  if (r.opt_type === 'PE') return buy ? -1 : 1;
  return buy ? 1 : -1;
}

/** the bot's EMA 9/21/50 state on a stock: +1 all up, −1 all down, 0 mixed, null no prices */
function botState(it) {
  if (!it) return null;
  const { e9, e21, e50 } = it; const c = it.ltp;
  if (![e9, e21, e50, c].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  if (e9 > e21 && e21 > e50 && c > e50) return 1;
  if (e9 < e21 && e21 < e50 && c < e50) return -1;
  return 0;
}

function score({ dir, bot, tfsAgree, conflict, bars, flagged }) {
  let s = 5; const why = [];
  if (bot === dir) { s += 2; why.push('bot EMA agrees +2'); }
  else if (bot === -dir) { s -= 3; why.push('bot EMA opposite −3'); }
  else why.push(bot === 0 ? 'bot EMA mixed 0' : 'bot has no prices yet 0');
  if (conflict) { s -= 2; why.push('AmiBroker rows disagree −2'); }
  else if (tfsAgree >= 2) { s += 1; why.push(`${tfsAgree} timeframes agree +1`); }
  if (bars != null && bars <= 3) { s += 1; why.push('fresh (≤3 bars) +1'); }
  else if (bars != null && bars > 12) { s -= 1; why.push('old (>12 bars) −1'); }
  if (flagged) { s -= 1; why.push('flagged −1'); }
  s = Math.max(1, Math.min(10, s));
  const side = !conflict && s >= 7 ? (dir > 0 ? 'CALL' : 'PUT') : 'WAIT';
  return { score: s, sign: dir > 0 ? '+' : '−', side, why: why.join(' · ') };
}

function create(deps = {}) {
  const now = deps.now || Date.now;
  const loadRows = deps.loadRows || (() => require('./ami-signals').loadRows());
  const EX = deps.EX || null;
  const notify = deps.notify || null;
  const cal = (() => { try { return deps.calendar || require('./market-calendar'); } catch (_) { return null; } })();
  const isMarket = deps.isMarket || ((t) => { const m = minIST(t), w = new Date(t + IST).getUTCDay(); const hol = cal ? cal.isHoliday(ymd(t)) : false; return w > 0 && w < 6 && !hol && m >= 555 && m < 930; });
  const cfgFile = deps.cfgFile || path.join(__dirname, 'config', 'ema-cross-watchlist.json');
  const S = { alerted: new Map(), alerts: [], lastError: null, reads: 0 };

  /* the F&O stock universe: the 210 of the 2940 watchlist */
  let uni = null, uniAt = 0;
  function universe() {
    if (uni && now() - uniAt < 600e3) return uni;
    const set = new Set();
    try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); for (const L of j.lists || []) for (const s of L.stocks || []) if (s.symbol) set.add(String(s.symbol).toUpperCase()); } catch (_) {}
    uni = set; uniAt = now(); return set;
  }
  /* the session the page talks about: today on a trading day, else the last session */
  function sessionDay(t) {
    const d = ymd(t);
    try { if (cal && !cal.isTradingDay(d)) return cal.prevTradingDay(d); } catch (_) {}
    return d;
  }

  function status() {
    let meta = null, err = null;
    try { meta = loadRows().meta; } catch (e) { err = e.message; }
    const t = now(), mt = meta && meta.mtime ? meta.mtime : 0;
    const ageMin = mt ? Math.round((t - mt) / 60e3) : null, market = isMarket(t);
    return { file: meta ? meta.file : null, writtenAt: mt ? new Date(mt).toISOString() : null, ageMin, build: meta ? meta.build : null,
      v4: !!(meta && /^v4/.test(String(meta.build || ''))), rows: meta ? meta.count : 0, amiError: meta ? meta.error : null, readError: err,
      market, writing: !!(mt && ageMin != null && ageMin <= STALE_MIN), staleRule: `signals.json older than ${STALE_MIN} min during market hours` };
  }

  function view() {
    S.reads++;
    const t = now(), day = sessionDay(t), U = universe();
    let rows = [], meta = null;
    try { ({ rows, meta } = loadRows()); } catch (e) { S.lastError = e.message; }
    const by = new Map();
    let today = 0;
    for (const r of rows) {
      if (!TF_W[r.timeframe] || r.dead || r.status !== 'running') continue;
      const when = parseAmiTime(r.signal_time); if (when.day !== day) continue;
      const u = String(r.underlying || '').toUpperCase();
      if (!U.has(u) && r.segment !== 'index' && r.segment !== 'index_option') continue;
      today++;
      const g = by.get(u) || { sym: u, rows: [] }; g.rows.push({ ...r, hm: when.hm, dir: dirOf(r) }); by.set(u, g);
    }
    const out = [];
    for (const g of by.values()) {
      const w = g.rows.reduce((s, r) => s + r.dir * (TF_W[r.timeframe] || 1), 0);
      const up = g.rows.filter((r) => r.dir > 0), dn = g.rows.filter((r) => r.dir < 0);
      const dir = w > 0 ? 1 : w < 0 ? -1 : (up.length >= dn.length ? 1 : -1);
      const conflict = up.length > 0 && dn.length > 0;
      const tfsAgree = new Set(g.rows.filter((r) => r.dir === dir).map((r) => r.timeframe)).size;
      const newest = g.rows.slice().sort((a, b) => String(b.hm || '').localeCompare(String(a.hm || '')) || (a.bars ?? 99) - (b.bars ?? 99))[0];
      const it = EX && EX.S && EX.S.items ? EX.S.items.get('S:' + g.sym) : null;
      const bot = botState(it);
      const sc = score({ dir, bot, tfsAgree, conflict, bars: newest ? newest.bars : null, flagged: g.rows.some((r) => r.flags && r.flags.length) });
      out.push({ symbol: g.sym, dir, ...sc, conflict, bot: bot === 1 ? 'UP' : bot === -1 ? 'DOWN' : bot === 0 ? 'MIXED' : null, ltp: it && it.ltp != null ? it.ltp : null,
        ami: g.rows.map((r) => ({ tf: r.timeframe, contract: r.symbol, side: r.side, dir: r.dir, at: r.hm, bars: r.bars, entry: r.entry, stop: r.stop, target: r.target, ltp: r.ltp, flags: r.flags })),
        newestAt: newest ? newest.hm : null });
    }
    out.sort((a, b) => b.score - a.score || String(b.newestAt || '').localeCompare(String(a.newestAt || '')));
    return { ok: true, day, today: day === ymd(t), status: status(), counts: { amiRows: rows.length, forDay: today, stocks: out.length, call: out.filter((r) => r.side === 'CALL').length, put: out.filter((r) => r.side === 'PUT').length },
      rule: SCORE_RULE, alertAt: ALERT_AT, rows: out, alerts: S.alerts.slice(-20).reverse(), meta: meta ? { build: meta.build, error: meta.error, skipped: meta.skipped } : null };
  }

  /* alert once per stock, direction and day when the score reaches ALERT_AT in market hours */
  function tick() {
    const t = now(); if (!isMarket(t)) return;
    let v; try { v = view(); } catch (e) { S.lastError = e.message; return; }
    if (!v.today) return;
    for (const r of v.rows) {
      if (r.score < ALERT_AT || r.side === 'WAIT') continue;
      const k = `${v.day}|${r.symbol}|${r.dir}`; if (S.alerted.has(k)) continue;
      S.alerted.set(k, t);
      const a = { at: new Date(t).toISOString(), symbol: r.symbol, side: r.side, score: r.score, sign: r.sign, why: r.why, ami: r.ami.map((x) => `${x.tf} ${x.side} ${x.contract} @${x.at}`).join(', ') };
      S.alerts.push(a); if (S.alerts.length > 200) S.alerts.shift();
      if (notify) { try { notify(`AmiBroker + bot agree: ${r.symbol} ${r.side} ${r.score}/10 (${r.sign})\n${a.ami}\n${r.why}\nAlert only — no order.`); } catch (_) {} }
    }
    for (const k of S.alerted.keys()) if (!k.startsWith(v.day)) S.alerted.delete(k);
  }

  return { view, status, tick, S, universe };
}

function mount(app, deps = {}) {
  const AF = create(deps);
  if (app) {
    app.get('/api/ami-feed', (_req, res) => { try { res.json(AF.view()); } catch (e) { res.json({ ok: false, error: e.message }); } });
    app.get('/api/ami-feed/status', (_req, res) => res.json({ ok: true, ...AF.status() }));
  }
  if (!deps.noTimer) setInterval(() => AF.tick(), 60e3).unref?.();
  return AF;
}

module.exports = mount;
module.exports.create = create;
module.exports.parseAmiTime = parseAmiTime;
module.exports.dirOf = dirOf;
module.exports.botState = botState;
module.exports.score = score;
module.exports.SCORE_RULE = SCORE_RULE;
