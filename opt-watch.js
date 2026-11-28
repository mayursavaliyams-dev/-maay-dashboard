'use strict';
/**
 * opt-watch — the Option Watchlist page (owner, 02-10-2026: "I want a watchlist like this
 * [broker screenshot: LTP, Change, Change %, Bid, Ask, Volume, OI, Open, Previous Close, High, Low,
 * UCL, LCL, 52 Wk High, 52 Wk Low, Average Price] with all 2940 strike prices").
 *
 * The 2940 contracts are config/ema-cross-watchlist.json (16 sector lists × 14 stocks × 7 strikes
 * × CE+PE) and ema-cross.js already reads a live price for every one of them each tick. This
 * module only SHOWS those prices as a table — it decides nothing and has no order code.
 *
 * When the market is shut (night, weekend, NSE holiday) ema-cross holds no items, so the table
 * served is the last snapshot saved during the session (data/opt-watch/last.json), labelled with
 * its time. A value the feed does not give (52-week high/low of an option, circuit limits when
 * the feed has none) is null and shown as "—" — never made up.
 */
const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const hm = (ms) => (ms ? new Date(ms + IST).toISOString().slice(11, 16) : null);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const r2 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const OF = require('./option-freshness');
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function rowOf(it, t = Date.now()) {
  const q = it.q || {}, ltp = it.ltp, pc = it.prevClose;
  /* 26-11 owner: FRESH / QUOTE_ONLY / STALE + ages (option-freshness.js); ref = LTP when FRESH, bid/ask mid when QUOTE_ONLY */
  const lttAgeMs = typeof q.lttAt === 'number' ? Math.max(0, t - q.lttAt) : null, recvAgeMs = typeof q.recvAt === 'number' ? Math.max(0, t - q.recvAt) : null;
  const fr = OF.classify({ recvAgeMs, lttAgeMs, ltp, bid: q.bid, ask: q.ask });
  const chg = ltp != null && pc != null ? r2(ltp - pc) : null;
  const name = it.kind === 'STOCK' ? it.sym : `${it.sym} ${it.expiry ? MON[+it.expiry.slice(5, 7) - 1] : ''} ${it.strike} ${it.type}`.replace(/\s+/g, ' ');
  return { key: it.key, name, sym: it.sym, list: it.list, kind: it.kind, strike: it.strike ?? null, type: it.type || null, expiry: it.expiry || null,
    ltp: r2(ltp), chg, chgPct: chg != null && pc ? r2((chg / pc) * 100) : null, bid: r2(q.bid), ask: r2(q.ask), vol: q.v ?? null, oi: q.oi ?? null,
    open: r2(q.o), prevClose: r2(pc), high: r2(q.h), low: r2(q.l), ucl: r2(q.ucl), lcl: r2(q.lcl), w52h: null, w52l: null, avg: r2(q.atp),
    at: it.at || null, src: q.src || null,
    fresh: fr.state, freshWhy: fr.why, ref: fr.ref, refSrc: fr.refSrc, lttAt: q.lttAt ?? null, lttAgeS: lttAgeMs === null ? null : Math.round(lttAgeMs / 1000), recvAgeS: recvAgeMs === null ? null : Math.round(recvAgeMs / 1000) };
}

module.exports = function mountOptWatch(app, deps = {}) {
  const EX = deps.EX;
  const dir = deps.dir || process.env.OPT_WATCH_DIR || path.join(__dirname, 'data', 'opt-watch');
  const now = deps.now || Date.now;
  const snapFile = path.join(dir, 'last.json');
  const S = { savedAt: null, lastError: null, w52: null, w52Day: null, w52Error: null, w52TriedAt: 0 };
  const fetchFn = deps.fetch || ((u, o) => fetch(u, o));

  /* 52-week high/low of the 210 STOCKS: NSE's own daily file (adjusted for corporate actions).
     Options have no 52-week figure — those cells stay empty. */
  const w52File = path.join(dir, 'w52.json');
  try { const j = JSON.parse(fs.readFileSync(w52File, 'utf8')); S.w52 = j.map; S.w52Day = j.day; } catch (_) {}
  function parseW52(csv) {
    const map = {};
    for (const line of String(csv).split(/\r?\n/)) {
      const c = line.split(',').map((x) => x.replace(/^"|"$/g, '').trim());
      if (c.length < 6 || c[1] !== 'EQ') continue;
      const h = Number(c[2]), l = Number(c[4]);
      map[c[0]] = [Number.isFinite(h) && h > 0 ? h : null, Number.isFinite(l) && l > 0 ? l : null];
    }
    return map;
  }
  async function refreshW52() {
    const t = now(); if (t - S.w52TriedAt < 3 * 3600e3) return; S.w52TriedAt = t;
    let day = null; try { day = require('./market-calendar').prevTradingDay(ymd(t)); } catch (_) { return; }
    if (S.w52Day === day) return;
    const u = `https://nsearchives.nseindia.com/content/CM_52_wk_High_low_${day.slice(8, 10)}${day.slice(5, 7)}${day.slice(0, 4)}.csv`;
    try {
      const r = await fetchFn(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', Accept: 'text/csv,*/*' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const map = parseW52(await r.text()); if (Object.keys(map).length < 100) throw new Error('file looked empty');
      S.w52 = map; S.w52Day = day; S.w52Error = null;
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(w52File, JSON.stringify({ day, map }));
    } catch (e) { S.w52Error = e.message; }
  }

  function liveRows() {
    if (!EX || !EX.S || !EX.S.items || !EX.S.items.size) return null;
    const t = now(); return [...EX.S.items.values()].map((it) => { const r = rowOf(it, t); if (r.kind === 'STOCK' && S.w52 && S.w52[r.sym]) { r.w52h = S.w52[r.sym][0]; r.w52l = S.w52[r.sym][1]; } return r; });
  }
  function saved() { try { return JSON.parse(fs.readFileSync(snapFile, 'utf8')); } catch (_) { return null; } }
  function save() {
    const rows = liveRows(); if (!rows || !rows.some((r) => r.ltp != null)) return;
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(snapFile + '.tmp', JSON.stringify({ day: EX.S.day, savedAt: now(), rows })); fs.renameSync(snapFile + '.tmp', snapFile); S.savedAt = now(); }
    catch (e) { S.lastError = e.message; }
  }

  function view(list) {
    let rows = liveRows(), source = 'live', savedAt = null, day = EX && EX.S ? EX.S.day : null;
    if (!rows || !rows.some((r) => r.ltp != null)) {
      const s = saved();
      if (s && Array.isArray(s.rows)) { rows = s.rows; source = s.basis ? 'bhavcopy' : 'saved'; savedAt = s.savedAt; day = s.day; } else rows = rows || [];
    }
    const lists = [...new Set(rows.filter((r) => r.kind !== 'STOCK').map((r) => r.list))];
    const counts = { stocks: rows.filter((r) => r.kind === 'STOCK').length, contracts: rows.filter((r) => r.kind !== 'STOCK').length, priced: rows.filter((r) => r.ltp != null).length };
    let out = rows;
    /* a saved / bhavcopy price is not a live price: no freshness state (the page says market closed) */
    if (source !== 'live') out = rows = rows.map((r) => ({ ...r, fresh: null, freshWhy: source === 'bhavcopy' ? 'market closed - NSE closing price' : 'market closed - saved price', ref: null, refSrc: null }));
    if (list === 'COMMON') out = rows.filter((r) => r.kind === 'STOCK');
    else if (list && list !== 'ALL') out = rows.filter((r) => r.kind !== 'STOCK' && r.list === list);
    else if (list === 'ALL') out = rows.filter((r) => r.kind !== 'STOCK');
    return { ok: true, source, day, savedAt, savedHm: hm(savedAt), at: now(), lists, counts, list: list || null, rows: out,
      note: source === 'saved' ? `Market closed — last prices saved ${savedAt ? ymd(savedAt) + ' ' + hm(savedAt) : ''}` : source === 'bhavcopy' ? `Market closed — closing prices of ${day} from the NSE bhavcopy (no bid/ask until the market opens)` : null,
      w52: { day: S.w52Day, error: S.w52Error },
      missing: '52 Wk High/Low are not given by the live feed for options (shown —); UCL/LCL show only when the feed carries them.' };
  }

  if (app && typeof app.get === 'function') {
    app.get('/api/opt-watch', (req, res) => {
      try { const l = String(req.query.list || 'COMMON'); res.json(view(l)); } catch (e) { res.json({ ok: false, error: e.message }); }
    });
  }
  /* save the table every 2 minutes while prices come in, so a closed market still shows the last session */
  if (!deps.noTimer) { setInterval(() => { try { save(); } catch (_) {} refreshW52().catch(() => {}); }, 120e3); setTimeout(() => refreshW52().catch(() => {}), 20e3); }
  return { view, save, rowOf, refreshW52, parseW52, S };
};
module.exports.rowOf = rowOf;
