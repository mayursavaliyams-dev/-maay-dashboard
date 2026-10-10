'use strict';
/**
 * oi-panel — open interest of every F&O stock, in one page (owner, 03-10-2026: "OI updates" → OI Panel).
 *
 * END OF DAY (official, complete): NSE's F&O bhavcopy of the latest session (the same file the expiry roll
 * reads). For each stock:
 *   futures   all its futures added up: OI and the day's change in OI; the price move of the near month
 *   build-up  price ↑ OI ↑ LONG BUILD-UP · price ↓ OI ↑ SHORT BUILD-UP · price ↑ OI ↓ SHORT COVERING ·
 *             price ↓ OI ↓ LONG UNWINDING   (an OI change under 1% or no price move = NO CLEAR BUILD-UP)
 *   options   near-month expiry, all listed strikes: PCR (PUT OI ÷ CALL OI), the day's OI added on each
 *             side, the strike with the most PUT OI (support) and the most CALL OI (resistance)
 * LIVE (market hours, every 3 min): NSE's own OI of each stock against the previous day (live-analysis
 *   OI spurts) with the stock's price move now; and, from the bot's 2940 contracts (7 strikes × CE+PE),
 *   the PCR and the PUT / CALL OI added since the previous session's 15:25 snapshot (kept by BTST).
 *
 * Every row: 1–10, + / −, CALL / PUT / WAIT (owner's rule), as a table. THE SCORE IS A RULE (SCORE_RULE),
 * not a backtest. Read only — no order code.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const OI_MIN = 1;          // % — a smaller OI change is "no clear build-up"
const SCORE_RULE = 'Build-up from the stock\'s price move and its OI change: long build-up 5 (+), short build-up 5 (−), short covering 4 (+), long unwinding 4 (−), no clear build-up 2 (±). '
  + '+1 OI change 5% or more, +1 more at 10%; +1 price move 2% or more; +1 when the options agree (more PUT OI added than CALL OI for +, the reverse for −), −1 when they disagree. '
  + 'Kept between 1 and 10; CALL / PUT only at 7 or more, otherwise WAIT. A rule of thumb, not a backtest — research only.';

function build(priceChg, oiChgPct) {
  if (!isNum(priceChg) || !isNum(oiChgPct) || Math.abs(oiChgPct) < OI_MIN || priceChg === 0) return 'NO CLEAR BUILD-UP';
  return priceChg > 0 ? (oiChgPct > 0 ? 'LONG BUILD-UP' : 'SHORT COVERING') : (oiChgPct > 0 ? 'SHORT BUILD-UP' : 'LONG UNWINDING');
}
const BASE = { 'LONG BUILD-UP': [5, '+'], 'SHORT BUILD-UP': [5, '−'], 'SHORT COVERING': [4, '+'], 'LONG UNWINDING': [4, '−'], 'NO CLEAR BUILD-UP': [2, '±'] };
/** 1–10, +/−, CALL/PUT/WAIT for one stock */
function scoreOf({ buildUp, oiChgPct, priceChg, peAdded, ceAdded }) {
  let [score, sign] = BASE[buildUp] || [2, '±']; const why = [buildUp.toLowerCase()];
  if (sign !== '±') {
    if (isNum(oiChgPct) && Math.abs(oiChgPct) >= 5) { score++; why.push(`OI ${oiChgPct > 0 ? '+' : ''}${r2(oiChgPct)}%`); }
    if (isNum(oiChgPct) && Math.abs(oiChgPct) >= 10) score++;
    if (isNum(priceChg) && Math.abs(priceChg) >= 2) { score++; why.push(`price ${priceChg > 0 ? '+' : ''}${r2(priceChg)}%`); }
    if (isNum(peAdded) && isNum(ceAdded) && peAdded !== ceAdded) {
      const optUp = peAdded > ceAdded;                    // more PUT writing than CALL writing reads as support
      if (optUp === (sign === '+')) { score++; why.push('options agree'); } else { score--; why.push('options disagree'); }
    }
  }
  score = Math.max(1, Math.min(10, score));
  const side = score >= 7 && sign === '+' ? 'CALL' : score >= 7 && sign === '−' ? 'PUT' : 'WAIT';
  return { score, sign, side, why: why.join(' · ') };
}

/** NSE F&O UDiFF bhavcopy (CSV text) → one row per stock, ranked */
function eodFromBhav(csv, day) {
  const lines = String(csv).trim().split(/\r?\n/), H = lines[0].split(','), ix = Object.fromEntries(H.map((h, i) => [h.trim(), i]));
  for (const k of ['FinInstrmTp', 'TckrSymb', 'XpryDt', 'ClsPric', 'PrvsClsgPric', 'OpnIntrst', 'ChngInOpnIntrst']) if (!(k in ix)) throw new Error(`bhavcopy: column ${k} missing`);
  const fut = new Map(), opt = new Map();
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(','), tp = c[ix.FinInstrmTp]; if (tp !== 'STF' && tp !== 'STO') continue;
    const sym = c[ix.TckrSymb], x = c[ix.XpryDt], oi = Number(c[ix.OpnIntrst]), ch = Number(c[ix.ChngInOpnIntrst]);
    if (tp === 'STF') { const a = fut.get(sym) || []; a.push({ x, open: Number(c[ix.OpnPric]), close: Number(c[ix.ClsPric]), prev: Number(c[ix.PrvsClsgPric]), oi, ch, und: Number(c[ix.UndrlygPric]) }); fut.set(sym, a); }
    else { const a = opt.get(sym) || []; a.push({ x, k: Number(c[ix.StrkPric]), t: c[ix.OptnTp], oi, ch }); opt.set(sym, a); }
  }
  const rows = [];
  for (const [sym, F] of fut) {
    F.sort((a, b) => a.x.localeCompare(b.x)); const near = F[0];
    const oi = F.reduce((s, f) => s + (f.oi || 0), 0), ch = F.reduce((s, f) => s + (f.ch || 0), 0);
    const oiChgPct = oi - ch > 0 ? (ch / (oi - ch)) * 100 : null;
    const priceChg = near.prev > 0 ? ((near.close - near.prev) / near.prev) * 100 : null;
    const O = (opt.get(sym) || []).filter((o) => o.x === near.x);
    let ce = 0, pe = 0, ceAdded = 0, peAdded = 0, sup = null, res = null;
    /* support = the PUT strike with the most OI at or below the price; resistance = the CALL strike with the most OI at or above it */
    const px = near.und > 0 ? near.und : near.close;
    for (const o of O) {
      if (o.t === 'CE') { ce += o.oi || 0; ceAdded += o.ch || 0; if (o.k >= px && (!res || o.oi > res.oi)) res = o; }
      else if (o.t === 'PE') { pe += o.oi || 0; peAdded += o.ch || 0; if (o.k <= px && (!sup || o.oi > sup.oi)) sup = o; }
    }
    const buildUp = build(priceChg, oiChgPct);
    const gapPct = near.prev > 0 && near.open > 0 ? ((near.open - near.prev) / near.prev) * 100 : null;
    rows.push({ symbol: sym, day, price: r2(near.close), priceChg: r2(priceChg), gapPct: r2(gapPct), futOi: oi, futOiChg: ch, oiChgPct: r2(oiChgPct), buildUp, expiry: near.x,
      pcr: ce > 0 ? r2(pe / ce) : null, ceAdded, peAdded, support: sup ? sup.k : null, resistance: res ? res.k : null, underlying: r2(near.und),
      ...scoreOf({ buildUp, oiChgPct, priceChg, peAdded, ceAdded }) });
  }
  return rows.sort((a, b) => b.score - a.score || Math.abs(b.oiChgPct || 0) - Math.abs(a.oiChgPct || 0));
}

/* ── SCORECARD (owner, 03-10: "OI ma haju better" → first measure whether the OI score works) ─────────────
   Every stock's 1–10 / +/− / CALL/PUT of session D is checked against session D+1 in the next bhavcopy:
   the near-month future's opening gap and its close-to-close change. A CALL is right when the next close is
   higher, a PUT when it is lower. Measured, not assumed — and shown by side, by score and by build-up. */
function outcomeOf(dayRows, nextRows, day, next) {
  const N = new Map(nextRows.map((r) => [r.symbol, r]));
  /* the market itself: share of all F&O stocks that closed up next session — a pick must beat this, not 50% */
  const known = nextRows.filter((r) => isNum(r.priceChg)), baseUp = known.length ? known.filter((r) => r.priceChg > 0).length / known.length : null;
  const rows = [];
  for (const r of dayRows) {
    const n = N.get(r.symbol); if (!n || !isNum(n.priceChg)) continue;
    const dir = r.sign === '+' ? 1 : r.sign === '−' ? -1 : 0;
    rows.push({ symbol: r.symbol, side: r.side, sign: r.sign, score: r.score, buildUp: r.buildUp, nextGap: n.gapPct, nextChg: n.priceChg,
      hit: dir ? (n.priceChg * dir > 0) : null, gapHit: dir && isNum(n.gapPct) ? (n.gapPct * dir > 0) : null, move: dir ? r2(n.priceChg * dir) : null,
      chance: dir && baseUp !== null ? (dir > 0 ? baseUp : 1 - baseUp) : null });
  }
  return { day, next, baseUpPct: baseUp !== null ? r2(baseUp * 100) : null, rows };
}
function scorecard(outcomes) {
  const bucket = () => ({ n: 0, hits: 0, gapHits: 0, gapN: 0, moveSum: 0, chance: 0, chanceN: 0 });
  const add = (b, r) => { b.n++; if (r.hit) b.hits++; if (r.gapHit !== null) { b.gapN++; if (r.gapHit) b.gapHits++; } b.moveSum += r.move || 0; if (isNum(r.chance)) { b.chance += r.chance; b.chanceN++; } };
  /* edge = how many points better than simply following the market that day (positive = the rule helped) */
  const fin = (b) => { const hitPct = b.n ? (b.hits / b.n) * 100 : null, marketPct = b.chanceN ? (b.chance / b.chanceN) * 100 : null;
    return { n: b.n, hitPct: r2(hitPct), marketPct: r2(marketPct), edgePts: isNum(hitPct) && isNum(marketPct) ? r2(hitPct - marketPct) : null, gapHitPct: b.gapN ? r2((b.gapHits / b.gapN) * 100) : null, avgMovePct: b.n ? r2(b.moveSum / b.n) : null }; };
  const side = { CALL: bucket(), PUT: bucket() }, score = {}, build = {}, all = bucket();
  for (const o of outcomes) for (const r of o.rows) {
    if (r.hit === null) continue;                                  // ± rows say no direction — nothing to check
    add(all, r);
    if (side[r.side]) add(side[r.side], r);
    const sb = r.score >= 9 ? '9-10' : r.score >= 7 ? '7-8' : r.score >= 5 ? '5-6' : '1-4'; add(score[sb] || (score[sb] = bucket()), r);
    add(build[r.buildUp] || (build[r.buildUp] = bucket()), r);
  }
  const map = (o) => Object.fromEntries(Object.entries(o).map(([k, b]) => [k, fin(b)]));
  return { sessions: outcomes.length, from: outcomes.length ? outcomes[0].day : null, to: outcomes.length ? outcomes[outcomes.length - 1].next : null,
    all: fin(all), side: map(side), score: map(score), build: map(build) };
}

function create(deps = {}) {
  const now = deps.now || Date.now;
  const dir = deps.dir || process.env.OI_PANEL_DIR || path.join(__dirname, 'data', 'oi-panel');
  const btstDir = deps.btstDir || process.env.BTST_DIR || path.join(__dirname, 'data', 'btst');
  const fetchFn = deps.fetch || ((u, o) => fetch(u, o));
  const EX = deps.EX || null;
  const cal = (() => { try { return deps.calendar || require('./market-calendar'); } catch (_) { return null; } })();
  const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6; };
  const prevTrading = (d) => { let x = plusDays(d, -1); for (let i = 0; i < 15 && !isTrading(x); i++) x = plusDays(x, -1); return x; };
  const isMarket = deps.isMarket || ((t) => isTrading(ymd(t)) && minIST(t) >= 555 && minIST(t) < 930);
  const futOi = deps.futOi || (async () => { try { return await require('./nse-sources').oiUnderlyings(); } catch (e) { return { ok: false, error: e.message, map: new Map() }; } });
  const S = { eod: null, eodDay: null, eodAt: null, eodError: null, eodTriedAt: 0, live: null, liveAt: null, liveError: null };

  async function bhav(day) {
    if (deps.bhav) return deps.bhav(day);
    const u = `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${day.replace(/-/g, '')}_F_0000.csv.zip`;
    const r = await fetchFn(u, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`bhavcopy ${day}: HTTP ${r.status}`);
    return require('./expiry-roll').unzipFirst(Buffer.from(await r.arrayBuffer()));
  }
  const eodFile = (d) => path.join(dir, `eod-${d}.json`);
  /* the newest session whose bhavcopy is out (today after ~18:00, else the one before), kept on disk */
  async function loadEod({ force = false } = {}) {
    const t = now(); if (!force && t - S.eodTriedAt < 20 * 60e3 && S.eod) return S.eod;
    S.eodTriedAt = t;
    let d = isTrading(ymd(t)) && minIST(t) >= 18 * 60 ? ymd(t) : prevTrading(ymd(t));
    for (let i = 0; i < 6; i++) {
      if (S.eodDay === d && S.eod) return S.eod;
      try { const j = JSON.parse(fs.readFileSync(eodFile(d), 'utf8')); S.eod = j.rows; S.eodDay = d; S.eodAt = j.at; S.eodError = null; return S.eod; } catch (_) {}
      try {
        const rows = eodFromBhav(await bhav(d), d);
        S.eod = rows; S.eodDay = d; S.eodAt = new Date(now()).toISOString(); S.eodError = null;
        try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: S.eodAt, rows })); } catch (_) {}
        return rows;
      } catch (e) { S.eodError = e.message; d = prevTrading(d); }
    }
    return S.eod;
  }

  /* live: NSE OI of each stock vs yesterday + the stock's move now; and PCR / OI added on the bot's 14 contracts */
  function liveRef(day) {
    try { const files = fs.readdirSync(btstDir).filter((x) => /^oi-\d{4}-\d{2}-\d{2}\.json$/.test(x) && x.slice(3, 13) < day).sort(); const f = files.pop(); if (!f) return null; return { day: f.slice(3, 13), oi: JSON.parse(fs.readFileSync(path.join(btstDir, f), 'utf8')).oi || {} }; } catch (_) { return null; }
  }
  async function loadLive() {
    const t = now(), day = ymd(t);
    if (!isMarket(t)) { S.live = null; S.liveError = 'market closed — the end-of-day list is shown'; return null; }
    let F = null; try { F = await futOi(); } catch (e) { F = { ok: false, error: e.message }; }
    const ref = liveRef(day);
    const items = EX && EX.S && EX.S.items ? [...EX.S.items.values()] : [];
    const by = new Map();
    for (const it of items) {
      if (it.kind === 'STOCK') { const b = by.get(it.sym) || {}; b.ltp = it.ltp; b.prev = it.prevClose; by.set(it.sym, b); continue; }
      const oi = it.q && isNum(it.q.oi) ? it.q.oi : null; if (oi === null) continue;
      const b = by.get(it.sym) || {}; const k = it.type === 'CE' ? 'ce' : 'pe';
      b[k] = (b[k] || 0) + oi; const r = ref && isNum(ref.oi[it.key]) ? ref.oi[it.key] : null; if (r !== null) b[k + 'Added'] = (b[k + 'Added'] || 0) + (oi - r);
      const st = EX.S.items.get('S:' + it.sym), px = st && isNum(st.ltp) ? st.ltp : null;
      const side = px === null || (k === 'pe' ? it.strike <= px : it.strike >= px);
      if (side && (!b[k + 'Top'] || oi > b[k + 'Top'].oi)) b[k + 'Top'] = { oi, strike: it.strike };
      by.set(it.sym, b);
    }
    const rows = [];
    for (const [sym, b] of by) {
      const fr = F && F.ok && F.map ? F.map.get(sym) : null;
      const oiChgPct = fr && Number(fr.prevOI) > 0 ? (Number(fr.changeInOI) / Number(fr.prevOI)) * 100 : null;
      const priceChg = isNum(b.ltp) && isNum(b.prev) && b.prev > 0 ? ((b.ltp - b.prev) / b.prev) * 100 : null;
      const buildUp = build(priceChg, oiChgPct);
      rows.push({ symbol: sym, price: r2(b.ltp), priceChg: r2(priceChg), oiChgPct: r2(oiChgPct), buildUp, pcr: b.ce > 0 ? r2(b.pe / b.ce) : null,
        ceAdded: b.ceAdded ?? null, peAdded: b.peAdded ?? null, support: b.peTop ? b.peTop.strike : null, resistance: b.ceTop ? b.ceTop.strike : null,
        ...scoreOf({ buildUp, oiChgPct, priceChg, peAdded: b.peAdded, ceAdded: b.ceAdded }) });
    }
    rows.sort((a, b) => b.score - a.score || Math.abs(b.oiChgPct || 0) - Math.abs(a.oiChgPct || 0));
    S.live = rows; S.liveAt = new Date(t).toISOString();
    S.liveError = F && F.ok ? null : `NSE OI: ${(F && F.error) || 'not read'}`;
    S.liveNote = `NSE OI as of ${(F && F.at) || '?'} · options: the bot's 7 strikes × CE+PE per stock${ref ? `, OI added since ${ref.day} 15:25` : ' (no previous snapshot yet)'}`;
    return rows;
  }

  /* every session's end-of-day list, kept on disk; missing ones fetched once (a 404 = no session that day) */
  async function ensureDay(d) {
    try { return JSON.parse(fs.readFileSync(eodFile(d), 'utf8')).rows; } catch (_) {}
    const rows = eodFromBhav(await bhav(d), d);
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: new Date(now()).toISOString(), rows })); } catch (_) {}
    return rows;
  }
  const SC_SESSIONS = deps.scSessions || 20;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let scBusy = false;
  async function buildScorecard() {
    if (scBusy || !S.eodDay) return S.scorecard || null;
    if (S.scorecard && S.scorecard.to === S.eodDay) return S.scorecard;
    scBusy = true;
    try {
      const days = []; let d = S.eodDay;
      for (let i = 0; i < SC_SESSIONS + 1 && d; i++) { days.unshift(d); d = prevTrading(d); }
      const have = [];
      for (const day of days) { try { have.push({ day, rows: await ensureDay(day) }); } catch (_) { /* no bhavcopy that day */ } await sleep(deps.noTimer ? 0 : 1500); }
      const outs = [];
      for (let i = 1; i < have.length; i++) outs.push(outcomeOf(have[i - 1].rows, have[i].rows, have[i - 1].day, have[i].day));
      S.scorecard = { ...scorecard(outs), at: new Date(now()).toISOString(), last: outs.length ? outs[outs.length - 1] : null };
      try { fs.writeFileSync(path.join(dir, 'scorecard.json'), JSON.stringify(S.scorecard)); } catch (_) {}
      return S.scorecard;
    } catch (e) { S.scError = e.message; return S.scorecard || null; } finally { scBusy = false; }
  }
  try { S.scorecard = JSON.parse(fs.readFileSync(path.join(dir, 'scorecard.json'), 'utf8')); } catch (_) {}

  function counts(rows) { const c = { 'LONG BUILD-UP': 0, 'SHORT BUILD-UP': 0, 'SHORT COVERING': 0, 'LONG UNWINDING': 0, 'NO CLEAR BUILD-UP': 0 }; for (const r of rows || []) c[r.buildUp]++; c.call = (rows || []).filter((r) => r.side === 'CALL').length; c.put = (rows || []).filter((r) => r.side === 'PUT').length; return c; }
  function view(q = {}) {
    const which = q.view === 'live' ? 'live' : q.view === 'score' ? 'score' : 'eod';
    let rows = (which === 'live' ? S.live : which === 'score' ? [] : S.eod) || [];
    if (q.build) rows = rows.filter((r) => r.buildUp === String(q.build).toUpperCase());
    if (q.q) { const t = String(q.q).toUpperCase(); rows = rows.filter((r) => r.symbol.includes(t)); }
    return { ok: true, view: which, rule: SCORE_RULE, market: isMarket(now()),
      eod: { day: S.eodDay, at: S.eodAt, error: S.eodError, counts: counts(S.eod) },
      live: { at: S.liveAt, error: S.liveError, note: S.liveNote || null, counts: counts(S.live) },
      scorecard: q.view === 'score' ? (S.scorecard || null) : (S.scorecard ? { sessions: S.scorecard.sessions, all: S.scorecard.all, side: S.scorecard.side } : null),
      rows: rows.slice(0, Math.min(Number(q.limit) || 400, 1000)) };
  }
  async function tick() { try { await loadEod(); } catch (e) { S.eodError = e.message; } try { await loadLive(); } catch (e) { S.liveError = e.message; } try { await buildScorecard(); } catch (e) { S.scError = e.message; } }
  return { tick, loadEod, loadLive, buildScorecard, view, S };
}

function mount(app, deps = {}) {
  const P = create(deps);
  if (app) {
    app.get('/api/oi-panel', (req, res) => { try { res.json(P.view(req.query || {})); } catch (e) { res.json({ ok: false, error: e.message }); } });
    app.post('/api/oi-panel/refresh', async (_req, res) => { try { await P.loadEod({ force: true }); await P.loadLive(); res.json(P.view({})); } catch (e) { res.json({ ok: false, error: e.message }); } });
  }
  if (!deps.noTimer) { setTimeout(() => P.tick(), 20e3).unref?.(); setInterval(() => P.tick(), 3 * 60e3).unref?.(); }
  return P;
}

module.exports = mount;
module.exports.create = create;
module.exports.eodFromBhav = eodFromBhav;
module.exports.build = build;
module.exports.scoreOf = scoreOf;
module.exports.SCORE_RULE = SCORE_RULE;
module.exports.outcomeOf = outcomeOf;
module.exports.scorecard = scorecard;
