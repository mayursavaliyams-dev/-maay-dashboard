'use strict';
/**
 * blast-watch — the 2940 contracts watched minute by minute for a premium "blast", and every minute
 * RECORDED, so the bot learns at WHICH HOUR the big moves come (owner, 03-10-2026: "capture 400 % and
 * 2500 % — what should the bot get? at what time does it happen most?").
 *
 * WHY (measured, bt-big-multiplier.js, NSE bhavcopy 08-07-2024 … 01-10-2026, every stock option):
 *   a contract reaching 5x per session: expiry day 884 · 1 session before 307 · 2–4 before 239 ·
 *   5–9 before 106 · 10–14 before 82 · 15+ before 37. 63 % of all 5x and 81 % of all 26x came in the
 *   last 5 sessions before a stock expiry (24 % of the sessions). The daily file has NO time of day —
 *   so this module records the hour from now on.
 *
 * CONTRACTS (09-10-2026, docs/203): ema-cross's items, i.e. config/ema-cross-watchlist.json, which blast-ladder.js now
 *   re-centres on the last price before every session (ATM ±3) and moves to the next expiry the session after an
 *   expiry. The key set is fixed for a session; when it differs from the last one written (a new session, a restart)
 *   a new {keys, o, at} header line is written first — every reader maps prices by the latest header.
 *
 * WHAT IT DOES (read only, alert only — no order code):
 *   1. RECORD  every minute of market hours: last price, day volume and OI of every contract and stock
 *              ema-cross is already pricing → data/blast-watch/min/DAY.jsonl.gz (one gzip member per
 *              minute, about 10 kB). After 15:35 the day is read back into data/blast-watch/days/DAY.json:
 *              every contract that reached 2x / 3x / 5x of its first price, and the MINUTE it got there.
 *   2. WATCH   a contract whose premium at least doubled in the last 15 minutes is listed with a 1–10
 *              score, + / − and CALL / PUT / WAIT (owner's rule). THE SCORE IS A RULE (SCORE_RULE), NOT A
 *              BACKTEST — the recorded minutes are what will test it after an expiry or two.
 *   3. ALERT   once per contract and day (page; Telegram removed by owner): score 7+ ("blast"), and 3x / 5x of its first price
 *              ("book it" reminder — measured: 64 % of stock options are worth nothing at expiry).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { readJsonSync, writeFileAtomicSync } = require('./safe-write');
/* A catch that keeps its fallback still says what happened (PERF-DEBT T14): one line per site per minute. */
const _warnAt = new Map();
function warnOnce(where, e) {
  const now = Date.now(); if (now - (_warnAt.get(where) || 0) < 60e3) return; _warnAt.set(where, now);
  console.warn(`[blast-watch] ${where}: ${e && e.message ? e.message : e}`);
}

const IST = 5.5 * 3600e3;
const ymd = (t) => new Date(t + IST).toISOString().slice(0, 10);
const minIST = (t) => { const d = new Date(t + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hmOf = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const OPEN = 9 * 60 + 15, CLOSE = 15 * 60 + 30, SUMMARY_AT = 15 * 60 + 35;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ALERT_AT = 7, WINDOW = 15;
const SCORE_RULE = [
  'listed only when the premium at least doubled in the last 15 minutes',
  'start 5',
  '+1 up 150 % or more in 15 min',
  '+1 volume of the last 15 min ≥ 3 × its average 15 min today',
  '+1 the stock moved ≥ 1 % the option\'s way in the same 15 min · −2 it moved against (≥ 0.3 %)',
  '+1 OI rising in the 15 min (fresh positions, not only exits)',
  '+2 expiry day · +1 1–4 sessions before expiry (measured: most 5x / 26x come then)',
  '−2 no bid, or bid-ask gap over 30 % of the price (cannot be sold)',
  'kept 1–10 · CALL (CE) / PUT (PE) at 7 or more, else WAIT — a rule, not a backtest',
].join(' · ');

function sessionsTo(day, expiry, cal) {
  if (!expiry || !cal) return null;
  if (expiry < day) return null;
  let n = 0, d = day; for (let i = 0; i < 40 && d < expiry; i++) { d = cal.nextTradingDay(d); n++; }
  return d === expiry ? n : null;
}

/** one contract, one minute: is it blasting, and how strong (pure — used by the tests) */
function judge({ type, p, v, oi, bid, ask, past, stockNow, stockPast, avg15, toExpiry }) {
  if (!past || !isNum(p) || !isNum(past.p) || past.p <= 0) return null;
  const jump = p / past.p - 1; if (jump < 1) return null;
  const side = type === 'CE' ? 1 : -1;
  const vol15 = isNum(v) && isNum(past.v) ? Math.max(0, v - past.v) : null;
  const volX = vol15 != null && isNum(avg15) && avg15 > 0 ? vol15 / avg15 : null;
  const mv = isNum(stockNow) && isNum(stockPast) && stockPast > 0 ? side * (stockNow / stockPast - 1) : null;
  const oiUp = isNum(oi) && isNum(past.oi) ? oi > past.oi : null;
  const spread = isNum(bid) && isNum(ask) && bid > 0 ? (ask - bid) / ((ask + bid) / 2) : null;
  let score = 5; const why = [`+${Math.round(jump * 100)}% in 15 min`];
  if (jump >= 1.5) { score += 1; }
  if (volX != null && volX >= 3) { score += 1; why.push(`volume ${volX.toFixed(1)}× its 15-min average`); }
  if (mv != null && mv >= 0.01) { score += 1; why.push(`stock ${(mv * 100).toFixed(1)}% its way`); }
  else if (mv != null && mv <= -0.003) { score -= 2; why.push(`stock moved AGAINST (${(mv * 100).toFixed(1)}%)`); }
  if (oiUp) { score += 1; why.push('OI rising'); }
  if (toExpiry === 0) { score += 2; why.push('expiry day'); } else if (toExpiry != null && toExpiry <= 4) { score += 1; why.push(`${toExpiry} session(s) to expiry`); }
  if (!(bid > 0) || (spread != null && spread > 0.3)) { score -= 2; why.push(!(bid > 0) ? 'no bid' : `bid-ask gap ${Math.round(spread * 100)}%`); }
  score = Math.max(1, Math.min(10, score));
  return { score, sign: side > 0 ? '+' : '−', side: score >= ALERT_AT ? (side > 0 ? 'CALL' : 'PUT') : 'WAIT', jumpPct: Math.round(jump * 100), vol15, volX: volX == null ? null : Math.round(volX * 10) / 10,
    stockMovePct: mv == null ? null : Math.round(mv * 1000) / 10, oiUp, spreadPct: spread == null ? null : Math.round(spread * 100), why: why.join(' · ') };
}

/** a recorded day → every contract that reached 2x / 3x / 5x of its first price, with the minute */
function summarise(gzBuf) {
  const text = zlib.gunzipSync(gzBuf).toString('utf8');
  let keys = [], opens = []; const first = new Map(), best = new Map();
  for (const line of text.split('\n')) {
    if (!line) continue; let x; try { x = JSON.parse(line); } catch (_) { continue; }
    if (x.keys) { keys = x.keys; opens = x.o || []; continue; }
    if (!Array.isArray(x.p)) continue;
    for (let i = 0; i < x.p.length && i < keys.length; i++) {
      const k = keys[i], p = x.p[i]; if (!isNum(p) || p <= 0 || k.startsWith('S:')) continue;
      if (!first.has(k)) first.set(k, { p: isNum(opens[i]) && opens[i] > 0 ? opens[i] : p, m: x.m });
      const f = first.get(k), mult = p / f.p;
      const b = best.get(k) || { peak: p, peakM: x.m, at2: null, at3: null, at5: null };
      if (p > b.peak) { b.peak = p; b.peakM = x.m; }
      if (mult >= 2 && b.at2 == null) b.at2 = x.m; if (mult >= 3 && b.at3 == null) b.at3 = x.m; if (mult >= 5 && b.at5 == null) b.at5 = x.m;
      best.set(k, b);
    }
  }
  const events = [];
  for (const [k, b] of best) { const f = first.get(k); const mult = b.peak / f.p; if (mult >= 2) events.push({ key: k, first: f.p, firstAt: hmOf(f.m), peak: b.peak, peakAt: hmOf(b.peakM), multiple: Math.round(mult * 10) / 10, at2: b.at2 == null ? null : hmOf(b.at2), at3: b.at3 == null ? null : hmOf(b.at3), at5: b.at5 == null ? null : hmOf(b.at5) }); }
  events.sort((a, b) => b.multiple - a.multiple);
  return { contracts: first.size, reached2x: events.length, reached3x: events.filter((e) => e.at3).length, reached5x: events.filter((e) => e.at5).length, events };
}
const SLOTS = []; for (let m = OPEN; m < CLOSE; m += 30) SLOTS.push(m);
const slotOf = (hm) => { const [h, mm] = hm.split(':').map(Number); const m = h * 60 + mm; let s = SLOTS[0]; for (const x of SLOTS) if (m >= x) s = x; return `${hmOf(s)}–${hmOf(Math.min(CLOSE, s + 30))}`; };

function create(deps = {}) {
  const EX = deps.EX, now = deps.now || Date.now, notify = deps.notify || null;
  const dir = deps.dir || process.env.BLAST_WATCH_DIR || path.join(__dirname, 'data', 'blast-watch');
  const cal = deps.calendar || (() => { try { return require('./market-calendar'); } catch (_) { return null; } })();
  const minDir = path.join(dir, 'min'), dayDir = path.join(dir, 'days');
  const S = { day: null, keysSig: null, keys: [], ring: new Map(), first: new Map(), list: [], alerts: [], alerted: new Set(), minutes: 0, lastAt: null, lastError: null, bytes: 0, summarised: new Set(), headers: 0 };

  const items = () => (EX && EX.S && EX.S.items ? [...EX.S.items.values()] : []);
  /* the contracts' expiry: from the live items, else (weekend / night — ema-cross holds none) from the watchlist file */
  const cfgFile = deps.cfgFile || path.join(__dirname, 'config', 'ema-cross-watchlist.json');
  const expiryOf = () => { const it = items().find((x) => x.kind !== 'STOCK' && x.expiry); if (it) return it.expiry; if (EX && EX.S && EX.S.cfg && EX.S.cfg.expiry) return EX.S.cfg.expiry; try { return readJsonSync(cfgFile).expiry || null; } catch (_) { return null; } };
  const tradingDay = (d) => (cal && cal.isTradingDay ? cal.isTradingDay(d) : true);
  /* the ladder the contracts come from (blast-ladder.js, docs/203): which session it was centred for */
  let ladderCache = { mtime: null, v: null };
  const ladderInfo = () => {
    try {
      const st = fs.statSync(cfgFile); if (ladderCache.mtime === st.mtimeMs) return ladderCache.v;
      const j = readJsonSync(cfgFile);
      ladderCache = { mtime: st.mtimeMs, v: { for: j.ladder ? j.ladder.for : null, expiry: j.expiry || null, builtAt: j.builtAt || null, basis: j.basis || null, rolledFrom: j.rolledFrom || null } };
      return ladderCache.v;
    } catch (_) { return null; }
  };

  function record(t, m, list) {
    const sig = list.map((x) => x.key).join(',');
    let out = '';
    if (sig !== S.keysSig) { S.keysSig = sig; S.headers++; S.keys = list.map((x) => x.key); out += JSON.stringify({ keys: S.keys, o: list.map((x) => (x.q && isNum(x.q.o) ? x.q.o : null)), at: t }) + '\n'; }
    out += JSON.stringify({ m, t, p: list.map((x) => (isNum(x.ltp) ? x.ltp : null)), v: list.map((x) => (x.q && isNum(x.q.v) ? x.q.v : null)), oi: list.map((x) => (x.q && isNum(x.q.oi) ? x.q.oi : null)) }) + '\n';
    try { fs.mkdirSync(minDir, { recursive: true }); const z = zlib.gzipSync(out); fs.appendFileSync(path.join(minDir, `${S.day}.jsonl.gz`), z); S.bytes += z.length; }
    catch (e) { S.lastError = `record: ${e.message}`; }
  }

  function send(text, key) { if (!notify || S.alerted.has(key)) return false; S.alerted.add(key); try { notify(text, { key: 'blast:' + key }); } catch (e) { warnOnce('notify', e); } return true; }

  function tick() {
    const t = now(), day = ymd(t), m = minIST(t);
    if (S.day !== day) { S.day = day; S.keysSig = null; S.ring.clear(); S.first.clear(); S.list = []; S.alerts = []; S.alerted = new Set(); S.minutes = 0; S.bytes = 0; S.headers = 0; }
    if (m >= SUMMARY_AT && !S.summarised.has(day)) { try { summariseDay(day); } catch (e) { S.lastError = `summary: ${e.message}`; } }
    if (!tradingDay(day) || m < OPEN || m > CLOSE) return null;
    const list = items().filter((x) => isNum(x.ltp) && x.at && t - x.at < 5 * 60e3);
    if (!list.length) return null;
    S.minutes++; S.lastAt = t;
    record(t, m, list);
    const stock = new Map(list.filter((x) => x.kind === 'STOCK').map((x) => [x.sym, x.ltp]));
    const toExp = sessionsTo(day, expiryOf(), cal);
    const found = [];
    for (const x of list) {
      const r = S.ring.get(x.key) || []; r.push({ m, p: x.ltp, v: x.q && x.q.v, oi: x.q && x.q.oi, s: x.kind === 'STOCK' ? x.ltp : stock.get(x.sym) });
      while (r.length && r[0].m < m - WINDOW - 2) r.shift(); S.ring.set(x.key, r);
      if (x.kind === 'STOCK') continue;
      if (!S.first.has(x.key)) S.first.set(x.key, x.q && isNum(x.q.o) && x.q.o > 0 ? x.q.o : x.ltp);
      const past = r.find((y) => y.m <= m - WINDOW) || (r[0] && r[0].m <= m - 10 ? r[0] : null);
      const before = past && isNum(past.v) ? past.v : null, minsBefore = past ? past.m - OPEN : 0;
      const avg15 = before != null && minsBefore >= WINDOW ? before / (minsBefore / WINDOW) : null;
      const j = judge({ type: x.type, p: x.ltp, v: x.q && x.q.v, oi: x.q && x.q.oi, bid: x.q && x.q.bid, ask: x.q && x.q.ask, past, stockNow: stock.get(x.sym), stockPast: past && past.s, avg15, toExpiry: toExp });
      const first = S.first.get(x.key), mult = first > 0 ? x.ltp / first : null;
      const name = `${x.sym} ${x.strike} ${x.type}`;
      if (j) {
        found.push({ key: x.key, name, sym: x.sym, strike: x.strike, type: x.type, expiry: x.expiry, ltp: x.ltp, first, fromOpen: mult == null ? null : Math.round(mult * 10) / 10, ...j, at: t });
        if (j.score >= ALERT_AT && send(`💥 BLAST ${name} — ${j.side} ${j.score}/10 (${j.sign})\nPremium ${past.p} → ${x.ltp} (+${j.jumpPct}% in 15 min) · ${j.why}\nAlert only — no order. A rule, not a backtest.`, `${x.key}|blast`))
          S.alerts.push({ at: t, kind: 'BLAST', name, side: j.side, score: j.score, sign: j.sign, text: j.why });
      }
      for (const lv of [3, 5]) if (mult != null && mult >= lv && send(`🎯 ${name} is ${lv}x of its first price today (${first} → ${x.ltp}).\nMeasured: 64 % of stock options are worth nothing at expiry — booking is your call. Alert only.`, `${x.key}|${lv}x`))
        S.alerts.push({ at: t, kind: `${lv}x`, name, side: x.type === 'CE' ? 'CALL' : 'PUT', score: null, sign: x.type === 'CE' ? '+' : '−', text: `${first} → ${x.ltp}` });
    }
    S.list = found.sort((a, b) => b.score - a.score || b.jumpPct - a.jumpPct);
    return S.list;
  }

  function summariseDay(day) {
    const f = path.join(minDir, `${day}.jsonl.gz`); S.summarised.add(day);
    if (!fs.existsSync(f)) return null;
    const out = { day, builtAt: now(), ...summarise(fs.readFileSync(f)) };
    fs.mkdirSync(dayDir, { recursive: true }); writeFileAtomicSync(path.join(dayDir, `${day}.json`), JSON.stringify(out));
    return out;
  }
  function recordedDays() { try { return fs.readdirSync(dayDir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).map((x) => x.slice(0, 10)).sort().reverse(); } catch (_) { return []; } }
  function hours() {
    const h = Object.fromEntries(SLOTS.map((s) => [`${hmOf(s)}–${hmOf(Math.min(CLOSE, s + 30))}`, { x3: 0, x5: 0, peaks: 0 }])); const days = [];
    for (const d of recordedDays()) {
      let j; try { j = readJsonSync(path.join(dayDir, `${d}.json`)); } catch (_) { continue; }
      days.push({ day: d, contracts: j.contracts, reached2x: j.reached2x, reached3x: j.reached3x, reached5x: j.reached5x, top: (j.events || []).slice(0, 5) });
      for (const e of j.events || []) { if (e.at3) h[slotOf(e.at3)].x3++; if (e.at5) h[slotOf(e.at5)].x5++; if (e.multiple >= 3) h[slotOf(e.peakAt)].peaks++; }
    }
    return { slots: h, days };
  }
  function status() {
    const t = now(), day = ymd(t);
    /* on a closed day, count from the next trading day (the session the alerts will run in) */
    const from = tradingDay(day) || !cal ? day : cal.nextTradingDay(day);
    return { day, market: tradingDay(day) && minIST(t) >= OPEN && minIST(t) <= CLOSE, expiry: expiryOf(), sessionsToExpiry: sessionsTo(from, expiryOf(), cal), nextSession: from, minutesRecorded: S.minutes, bytesToday: S.bytes, lastAt: S.lastAt, lastError: S.lastError, contractsWatched: items().filter((x) => x.kind !== 'STOCK').length, ladder: ladderInfo(), keyHeadersToday: S.headers };
  }
  function view() { return { ok: true, bars: 'sampled', status: status(), rule: SCORE_RULE, alertAt: ALERT_AT, blasts: S.list, alerts: S.alerts.slice().reverse(), hours: hours() }; }
  return { tick, view, status, summariseDay, hours, S };
}

function mount(app, deps = {}) {
  const B = create(deps);
  if (app && typeof app.get === 'function') {
    app.get('/api/blast-watch', (_req, res) => { try { res.json(B.view()); } catch (e) { res.json({ ok: false, error: e.message }); } });
  }
  if (!deps.noTimer) { const go = () => { try { B.tick(); } catch (e) { warnOnce('tick', e); } }; setTimeout(() => { go(); setInterval(go, 60e3).unref?.(); }, 60e3 - (Date.now() % 60e3) + 2000).unref?.(); }
  return B;
}

module.exports = mount;
module.exports.create = create;
module.exports.judge = judge;
module.exports.summarise = summarise;
module.exports.sessionsTo = sessionsTo;
module.exports.SCORE_RULE = SCORE_RULE;
