'use strict';
/**
 * data-panel — which broker / data source is slow, measured (owner, 02-10-2026: "add a data panel
 * for the broker APIs: which one works slow, what else needs improving, and what can be built
 * better next for every task").
 *
 * Every 30 s it reads the counters the feeds and lanes already keep — nothing is asked from a
 * broker for this page:
 *   Dhan tick feed   (dhan-tick-feed)    live?, coverage, last message age, exchange→bot delay
 *   Upstox tick feed (upstox-tick-feed)  same, per connection
 *   5paisa feed      (fivepaisa)         third backup — set up or not
 *   Dhan REST lanes  (dhan-rate)         calls, 429 refusals, time spent waiting, rest periods
 *   2940 scanner     (ema-cross)         polls a minute, prices from feeds vs REST, priced share
 *   NSE / news       (news-speed origin) each source ok or refused
 * The exchange→bot delay is the trade time the exchange stamps on a tick against the moment the
 * bot received it, over ticks received in the last 15 s (a quiet contract's old trade is not a
 * delay). One line a minute is kept per day (data/data-panel/DAY.jsonl), so a slow hour shows.
 *
 * Every verdict comes from a measured number with its rule written next to it. Read only.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const hm = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const pct = (a, q) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };
const r1 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const peek = (m) => { try { return require(m).peek(); } catch (_) { return null; } };

/** exchange trade time → ms. Upstox sends ms; Dhan sends seconds (IST-based on some segments: a 5h30 gap is the clock, not a delay) */
function lagMs(q) {
  if (!q || !q.at || !q.ltt) return null;
  let t = Number(q.ltt); if (!Number.isFinite(t) || t <= 0) return null;
  if (t < 1e11) t *= 1000;
  let lag = q.at - t;
  if (lag > 4 * 3600e3 && lag < 7 * 3600e3) lag -= IST;            // trade time written in UTC+0 vs IST
  else if (lag < -4 * 3600e3 && lag > -7 * 3600e3) lag += IST;     // Dhan: IST written as if it were UTC (5 h 30 m ahead)
  return lag >= -5000 && lag < 3600e3 ? Math.max(0, lag) : null;
}
/** delay stats over the ticks received in the last `winMs` */
function lagStats(last, now, winMs = 15000) {
  const v = []; let fresh = 0;
  if (last && typeof last.values === 'function') for (const q of last.values()) { if (!q || !q.at || now - q.at > winMs) continue; fresh++; const l = lagMs(q); if (l !== null) v.push(l); }
  return { ticks15s: fresh, p50ms: pct(v, 0.5), p90ms: pct(v, 0.9) };
}

/* the rules that turn numbers into a verdict — shown on the page next to each verdict */
const RULES = {
  coverage: 'coverage under 90% of wanted contracts during market hours',
  stalled: 'no message for more than 10 s during market hours',
  slow: 'exchange→bot delay p90 above 3 s',
  refusals: 'broker answered 429 (too many requests) today',
  rest: 'more than 10% of the 2940 prices had to be asked over REST (feeds missing them)',
  polls: '2940 scanner: fewer than 6 price rounds a minute',
  auth: 'login / token refused by the feed',
  ami: 'AmiBroker signals.json older than 20 min during market hours',
};

module.exports = function mountDataPanel(app, deps = {}) {
  const dir = deps.dir || process.env.DATA_PANEL_DIR || path.join(__dirname, 'data', 'data-panel');
  const now = deps.now || Date.now;
  const EX = deps.EX || null;
  const origin = deps.originStatus || (() => []);
  const isMarket = deps.isMarket || ((t) => { const m = minIST(t), w = new Date(t + IST).getUTCDay(); let hol = false; try { hol = require('./market-calendar').isHoliday(ymd(t)); } catch (_) {} return w > 0 && w < 6 && !hol && m >= 9 * 60 + 15 && m < 15 * 60 + 30; });
  const S = { last: null, prev: null, day: null, lines: 0, lastError: null };

  function snapshot() {
    const t = now(), market = isMarket(t);
    const D = deps.dhanFeed !== undefined ? deps.dhanFeed : peek('./dhan-tick-feed');
    const U = deps.upstoxFeed !== undefined ? deps.upstoxFeed : peek('./upstox-tick-feed');
    /* 03-10-2026: 5paisa cancelled by the owner — not shown unless switched back on (FIVEPAISA_ENABLED=1) */
    const F = deps.fivepaisa !== undefined ? deps.fivepaisa : (() => { try { const m = require('./fivepaisa'); if (m.configured().cancelled) return null; const p = m.peek(); return p ? p.status() : { enabled: m.configured().ok, missing: m.configured().missing }; } catch (_) { return null; } })();
    const lanes = deps.lanes ? deps.lanes() : (() => { try { return require('./dhan-rate').stats(); } catch (_) { return {}; } })();
    const feed = (name, f) => {
      if (!f) return { name, present: false };
      const st = f.status(t), lg = lagStats(f.last, t);
      const wanted = st.wanted || 0, withData = st.withData || 0;
      return { name, present: true, enabled: st.enabled !== false, live: !!st.live, connections: st.connections ?? (st.open ? 1 : 0), wanted, withData,
        coverage: wanted ? r1((withData / wanted) * 100) : null, lastMsgAgeSec: st.lastMsgAgeSec ?? null, msgs: st.packets ?? st.messages ?? 0,
        served: st.served || 0, fellBack: st.fellBack || 0, overLimit: st.overLimit || 0, authFails: st.authFails || 0, lastError: st.lastError || null,
        lastDisconnect: st.lastDisconnect || null, ...lg };
    };
    const ex = EX && EX.S ? { day: EX.S.day, items: EX.S.items ? EX.S.items.size : 0, priced: EX.S.items ? [...EX.S.items.values()].filter((x) => x.ltp !== null).length : 0,
      polls: EX.S.polls || 0, fromFeeds: EX.S.fromFeeds || 0, restAsked: EX.S.restAsked || 0, restSkipped: EX.S.restSkipped || 0, restError: EX.S.restError || null, lastPollAt: EX.S.lastPollAt || null, bySrc: { ...(EX.S.bySrc || {}) } } : null;
    const candleCache = deps.candleCache ? deps.candleCache() : (() => { try { return require('./candle-day-cache').shared().stats(); } catch (_) { return null; } })();
    const ami = deps.ami ? (() => { try { return deps.ami(); } catch (_) { return null; } })() : null;
    return { t, hm: hm(t), market, feeds: [feed('Dhan feed', D), feed('Upstox feed', U)], fivepaisa: F, lanes, ex, origin: origin(), candleCache, ami };
  }

  /* per-minute deltas from two snapshots */
  function deltas(a, b) {
    if (!a || !b) return null;
    const mins = Math.max(0.25, (b.t - a.t) / 60e3), out = { mins: r1(mins), feeds: {}, lanes: {}, ex: null };
    for (const f of b.feeds) { const p = a.feeds.find((x) => x.name === f.name); if (f.present && p && p.present) out.feeds[f.name] = { msgsPerMin: Math.max(0, Math.round((f.msgs - p.msgs) / mins)) }; }
    for (const [k, L] of Object.entries(b.lanes || {})) { const p = (a.lanes || {})[k]; if (p) out.lanes[k] = { callsPerMin: r1((L.calls - p.calls) / mins), refusals: L.refusals - p.refusals, waitedSec: r1(L.waitedSec - p.waitedSec) }; }
    if (b.ex && a.ex && b.ex.day === a.ex.day) {
      const fromFeeds = b.ex.fromFeeds - a.ex.fromFeeds, rest = b.ex.restAsked - a.ex.restAsked;
      out.ex = { pollsPerMin: r1((b.ex.polls - a.ex.polls) / mins), restShare: fromFeeds + rest > 0 ? r1((rest / (fromFeeds + rest)) * 100) : null };
    }
    return out;
  }

  function verdicts(s, d) {
    const out = [], add = (sev, source, what, rule, fix) => out.push({ sev, source, what, rule, fix });
    if (!s) return out;
    for (const f of s.feeds) {
      if (!f.present) { add('info', f.name, 'not started (it starts when a scanner asks for prices — normal outside market hours)', null, null); continue; }
      if (f.authFails > 0) add('high', f.name, `${f.authFails} login refusals`, RULES.auth, 'renew the access token in .env yourself (the bot never logs in for you), then restart');
      if (!s.market) continue;
      if (!f.live) add('high', f.name, 'not live during market hours', RULES.stalled, 'check internet / token; the other feed and REST cover meanwhile');
      else if (f.lastMsgAgeSec != null && f.lastMsgAgeSec > 10) add('high', f.name, `last message ${f.lastMsgAgeSec} s ago`, RULES.stalled, 'feed stalled — it reconnects by itself; if it repeats, restart the bot');
      if (f.coverage != null && f.coverage < 90) add('mid', f.name, `${f.withData} of ${f.wanted} contracts have data (${f.coverage}%)${f.overLimit ? ` · ${f.overLimit} over the subscribe limit` : ''}`, RULES.coverage, f.overLimit ? 'more instruments than one connection allows — add a connection or split lists' : 'illiquid contracts may not trade yet; if it stays low, check the subscription');
      if (f.p90ms != null && f.p90ms > 3000) add('mid', f.name, `delay p90 ${r1(f.p90ms / 1000)} s (median ${r1(f.p50ms / 1000)} s)`, RULES.slow, 'slow source — prefer the other feed for this segment');
    }
    for (const [k, L] of Object.entries(s.lanes || {})) {
      if (L.refusals > 0) add(L.restingForSec > 0 ? 'high' : 'mid', `Dhan REST · ${k}`, `${L.refusals} refusals (429) since start${L.restingForSec > 0 ? ` · resting ${L.restingForSec} s now` : ''}${L.waitedSec ? ` · ${L.waitedSec} s spent waiting in queue` : ''}`, RULES.refusals, 'too many calls: take prices from the feeds, keep REST for history only');
    }
    if (s.ex && s.market && d && d.ex) {
      if (d.ex.restShare != null && d.ex.restShare > 10) add('mid', '2940 scanner', `${d.ex.restShare}% of prices came over REST in the last minute`, RULES.rest, 'feeds are missing contracts — see feed coverage above');
      if (d.ex.pollsPerMin != null && d.ex.pollsPerMin < 6) add('mid', '2940 scanner', `${d.ex.pollsPerMin} price rounds a minute`, RULES.polls, 'the loop is slow — usually REST waiting; fix the feed coverage first');
    }
    /* 03-10-2026: AmiBroker's signal file (ami-feed.js) — the bot cannot see AmiBroker's signals if it stops writing */
    if (s.ami) {
      if (s.market && !s.ami.writing) add('mid', 'AmiBroker · signals.json', s.ami.writtenAt ? `last written ${s.ami.ageMin} min ago (${s.ami.build || 'build ?'})` : 'file not found', RULES.ami, 'open AmiBroker and keep LIVE_DASHBOARD.afl (v4) on a chart — it rewrites the file on every new bar');
      if (s.ami.amiError) add('mid', 'AmiBroker · signals.json', String(s.ami.amiError).slice(0, 160), null, 'AmiBroker says why it wrote no signals — see the message');
      else if (s.ami.writtenAt && !s.ami.v4) add('low', 'AmiBroker · signals.json', `old engine output (${String(s.ami.build || '').slice(0, 40)})`, null, 'run LIVE_DASHBOARD.afl v4 once; v3 rows carried the chart symbol\'s prices');
    }
    if (s.fivepaisa && !s.fivepaisa.enabled) add('info', '5paisa feed', 'third backup feed is off (keys not in .env)', null, 'optional: add the 5paisa keys to .env yourself for a third live feed');
    for (const o of s.origin || []) if (o.ok === false) add('low', `News · ${o.name}`, String(o.error || 'refused'), null, 'the site refused or timed out; the next read retries');
    const rank = { high: 0, mid: 1, low: 2, info: 3 };
    return out.sort((a, b) => rank[a.sev] - rank[b.sev]);
  }

  /* one line a minute in market hours, every 5 minutes otherwise */
  function keep(s, d) {
    const t = s.t, m = minIST(t), every = s.market ? 1 : 5;
    if (S.lastKeepAt && t - S.lastKeepAt < every * 60e3 - 2000) return;
    S.lastKeepAt = t;
    const line = { t, hm: s.hm, market: s.market,
      feeds: s.feeds.map((f) => (f.present ? { n: f.name, live: f.live, cov: f.coverage, age: f.lastMsgAgeSec, p50: f.p50ms, p90: f.p90ms, mpm: d && d.feeds[f.name] ? d.feeds[f.name].msgsPerMin : null } : { n: f.name, off: true })),
      lanes: Object.fromEntries(Object.entries(s.lanes || {}).map(([k, L]) => [k, { calls: L.calls, ref: L.refusals, rest: L.restingForSec, cpm: d && d.lanes[k] ? d.lanes[k].callsPerMin : null }])),
      ex: s.ex ? { priced: s.ex.priced, items: s.ex.items, ppm: d && d.ex ? d.ex.pollsPerMin : null, rest: d && d.ex ? d.ex.restShare : null } : null };
    try { fs.mkdirSync(dir, { recursive: true }); fs.appendFileSync(path.join(dir, `${ymd(t)}.jsonl`), JSON.stringify(line) + '\n'); S.lines++; void m; } catch (e) { S.lastError = e.message; }
  }
  function lines(day) { const out = []; try { for (const l of fs.readFileSync(path.join(dir, `${day}.jsonl`), 'utf8').split('\n')) if (l) try { out.push(JSON.parse(l)); } catch (_) {} } catch (_) {} return out; }
  function days() { try { return fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(0, 10)).sort().reverse(); } catch (_) { return []; } }

  /* the day's summary per source: how often live, delay, refusals — "which one is slow" */
  function summary(day) {
    const L = lines(day).filter((x) => x.market), feeds = {};
    for (const x of L) for (const f of x.feeds || []) {
      const s = feeds[f.n] || (feeds[f.n] = { name: f.n, minutes: 0, live: 0, p50: [], p90: [], cov: [], mpm: [] });
      s.minutes++; if (f.live) s.live++; if (f.p50 != null) s.p50.push(f.p50); if (f.p90 != null) s.p90.push(f.p90); if (f.cov != null) s.cov.push(f.cov); if (f.mpm != null) s.mpm.push(f.mpm);
    }
    const lanes = {}; const firstL = L[0], lastL = L[L.length - 1];
    if (firstL && lastL) for (const k of Object.keys(lastL.lanes || {})) { const a = (firstL.lanes || {})[k] || { calls: 0, ref: 0 }, b = lastL.lanes[k]; lanes[k] = { calls: b.calls - a.calls, refusals: b.ref - a.ref }; }
    const exPpm = L.map((x) => x.ex && x.ex.ppm).filter((v) => v != null), exRest = L.map((x) => x.ex && x.ex.rest).filter((v) => v != null);
    const rows = Object.values(feeds).map((s) => ({ name: s.name, minutes: s.minutes, livePct: s.minutes ? r1((s.live / s.minutes) * 100) : null,
      delayP50s: r1((pct(s.p50, 0.5) ?? NaN) / 1000), delayP90s: r1((pct(s.p90, 0.9) ?? NaN) / 1000), coverage: pct(s.cov, 0.5), msgsPerMin: pct(s.mpm, 0.5) }));
    const ranked = rows.filter((r) => r.delayP50s != null).sort((a, b) => b.delayP50s - a.delayP50s);
    return { day, marketMinutes: L.length, feeds: rows, lanes, scanner: { pollsPerMinP50: pct(exPpm, 0.5), restShareP50: pct(exRest, 0.5) }, slowest: ranked[0] ? ranked[0].name : null };
  }

  async function tick() {
    try {
      const s = snapshot(); const d = deltas(S.prev, s);
      S.prev = s; S.last = s; S.lastDelta = d; keep(s, d);
    } catch (e) { S.lastError = e.message; }
  }
  function view(day) {
    const s = S.last, d = S.lastDelta;
    return { ok: true, now: s, perMin: d, issues: verdicts(s, d), rules: RULES, today: summary(ymd(now())), day: day ? summary(day) : null, days: days(), lastError: S.lastError,
      note: 'Measured from the feeds\' own counters; nothing is asked from a broker for this page. Delay = exchange trade time → bot receive time, ticks of the last 15 s.' };
  }

  if (app && typeof app.get === 'function') {
    app.get('/api/data-panel', (req, res) => { try { const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? req.query.day : null; res.json(view(day)); } catch (e) { res.json({ ok: false, error: e.message }); } });
  }
  if (!deps.noTimer) { setTimeout(tick, 3000); setInterval(tick, 30e3); }
  return { tick, view, snapshot, deltas, verdicts, summary, S, RULES };
};
module.exports.lagMs = lagMs;
module.exports.lagStats = lagStats;
