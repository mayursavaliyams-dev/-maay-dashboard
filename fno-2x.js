/**
 * fno-2x.js — every stock CE/PE whose premium is 2X+ its previous session's
 * close, straight from the bot's own option-chain archive, with the reason
 * sources attached (F&O ban, NSE filings with time, bulk/block deals, brokerage
 * reports). Starts from option data, never from news.
 *
 * DATA, and what it is NOT:
 *   now   = the latest read of today's sweep (data/stock-options/<today>.jsonl)
 *   prev  = the LAST read of the previous trading day's file — about 15:00-15:30,
 *           not NSE's official close. A last read that sits far from that day's
 *           final-hour median is marked SUSPECT and kept out of the 2X list
 *           (BAJAJHLDNG 12500 CE on 18-09: last read 2.25, hour median 7.35).
 *   expiry = the nearest expiry only; the sweep does not read next month.
 *   volume = broker units / lot size = contracts.
 *
 * FILTER (from the owner's rules): volume >= 100 contracts, previous premium
 * >= 0.50, strike within 15% of spot, and the contract must have traded today.
 * 2X-3X = chaal, 3X-5X = bhaari chaal, 5X+ = moti chaal.
 * No buy/sell call, strike pick, target or stop is produced here.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const IST = 5.5 * 3600e3;
const hm = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const med = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

module.exports = function mountFno2x(app, deps) {
  const dir = deps.dir;                          // data/stock-options
  const sources = deps.sources;                  // nse-sources.js
  const lotOf = deps.lotOf;                      // symbol -> lot size or null
  const nameOf = deps.nameOf || (() => null);

  function days() {
    try { return fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(0, 10)).sort(); }
    catch (_) { return []; }
  }
  /* one parse per file per mtime; keeps per symbol every read (strikes as maps) */
  const cache = new Map();
  function load(day) {
    const f = path.join(dir, day + '.jsonl');
    let st; try { st = fs.statSync(f); } catch (_) { return null; }
    const hit = cache.get(day);
    if (hit && hit.mtime === st.mtimeMs) return hit.v;
    const by = new Map();
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line) continue;
      let r; try { r = JSON.parse(line); } catch (_) { continue; }
      if (!r || !r.ok || !r.strikes || !r.strikes.length) continue;
      const cols = r.strikeCols;
      const m = new Map();
      for (const x of r.strikes) {
        const o = Array.isArray(x) ? Object.fromEntries(cols.map((c, i) => [c, x[i]])) : {
          k: x.k, ceLtp: x.ce && x.ce.ltp, ceOi: x.ce && x.ce.oi, ceVol: x.ce && x.ce.vol, ceIv: x.ce && x.ce.iv,
          peLtp: x.pe && x.pe.ltp, peOi: x.pe && x.pe.oi, peVol: x.pe && x.pe.vol, peIv: x.pe && x.pe.iv };
        m.set(Number(o.k), o);
      }
      const iv = (k) => (r.ind && r.ind[k] ? r.ind[k].v : null);
      const rec = { at: r.at, strikes: m, spot: iv('spot'), expiry: iv('expiry'), pcr: iv('pcrOi'), atmIv: iv('atmIv') };
      if (!by.has(r.symbol)) by.set(r.symbol, []);
      by.get(r.symbol).push(rec);
    }
    for (const a of by.values()) a.sort((x, y) => x.at - y.at);
    cache.set(day, { mtime: st.mtimeMs, v: by });
    for (const k of cache.keys()) if (k !== day && cache.size > 3) cache.delete(k);
    return by;
  }
  const maxOi = (rec, side) => { let b = null; for (const x of rec.strikes.values()) { const v = Number(x[side + 'Oi']) || 0; if (!b || v > b.oi) b = { k: x.k, oi: v }; } return b; };

  let _scanCache = null;
  async function scan(opts = {}) {
    const all = days();
    const today = new Date(Date.now() + IST).toISOString().slice(0, 10);
    const nowDay = opts.day || (all.includes(today) ? today : all[all.length - 1]);
    const prevDay = all.filter((d) => d < nowDay).pop();
    if (!nowDay || !prevDay) return { ok: false, error: 'need two days of archive', days: all };
    const key = nowDay + '|' + prevDay;
    if (_scanCache && _scanCache.key === key && Date.now() - _scanCache.at < 3 * 60000 && !opts.fresh) return _scanCache.v;

    const N = load(nowDay), P = load(prevDay);
    const universe = deps.universe ? deps.universe() : [...new Set([...N.keys(), ...P.keys()])];
    const failed = [], flagged = [], outFilter = [], suspect = [], perStock = new Map();
    for (const sym of universe) {
      const nr = N.get(sym), pr = P.get(sym);
      if (!nr || !nr.length || !pr || !pr.length) { failed.push({ symbol: sym, why: !nr || !nr.length ? `no ${nowDay} read` : `no ${prevDay} read` }); continue; }
      const now = nr[nr.length - 1], prev = pr[pr.length - 1];
      if (!(now.spot > 0) || !(prev.spot > 0)) { failed.push({ symbol: sym, why: 'no spot' }); continue; }
      const lot = lotOf(sym);
      for (const [k, n] of now.strikes) {
        const p = prev.strikes.get(k); if (!p) continue;
        for (const side of ['ce', 'pe']) {
          const pl = Number(p[side + 'Ltp']), nl = Number(n[side + 'Ltp']);
          if (!(pl > 0) || !(nl > 0) || nl / pl < 2) continue;
          const vol = Number(n[side + 'Vol']) || 0;
          const volC = lot ? Math.round(vol / lot) : null;
          const dist = Math.abs(k - now.spot) / now.spot * 100;
          const hour = pr.slice(-6, -1).map((r) => Number((r.strikes.get(k) || {})[side + 'Ltp'])).filter((v) => v > 0);
          const hm_ = hour.length >= 2 ? med(hour) : null;
          const row = {
            symbol: sym, type: side.toUpperCase(), strike: k, expiry: now.expiry, prev: pl, now: nl, multiple: +(nl / pl).toFixed(2),
            band: nl / pl >= 5 ? '5X+' : nl / pl >= 3 ? '3X-5X' : '2X-3X',
            volContracts: volC, lot, strikeDistPct: +dist.toFixed(1), spotPct: +((now.spot - prev.spot) / prev.spot * 100).toFixed(2),
            oiPrev: Number(p[side + 'Oi']) || 0, oiNow: Number(n[side + 'Oi']) || 0,
            moneyness: dist < 1 ? 'ATM' : ((k < now.spot) === (side === 'ce') ? 'ITM' : 'OTM'),
            prevReadAt: hm(prev.at), nowReadAt: hm(now.at),
          };
          row.buildup = row.oiNow > row.oiPrev ? 'Long buildup' : 'Short covering';
          if (hm_ && (pl < 0.6 * hm_ || pl > 1.6 * hm_)) { suspect.push(Object.assign(row, { why: `prev ${pl} vs last-hour median ${hm_}`, realMultiple: +(nl / hm_).toFixed(2) })); continue; }
          const why = [];
          if (volC == null) why.push('lot size unknown');
          else if (volC < 100) why.push(`volume ${volC} contracts < 100`);
          if (pl < 0.5) why.push(`prev premium ${pl} < 0.50`);
          if (dist > 15) why.push(`strike ${dist.toFixed(1)}% from spot`);
          if (!vol) why.push('no trade today');
          if (why.length) { outFilter.push(Object.assign(row, { why })); continue; }
          // first read of today at which it was >=1.5X and >=2X
          for (const r of nr) {
            const l = Number((r.strikes.get(k) || {})[side + 'Ltp']);
            if (!(l > 0)) continue;
            if (!row.first15 && l / pl >= 1.5) row.first15 = hm(r.at);
            if (!row.first2 && l / pl >= 2) { row.first2 = hm(r.at); row.first2Ms = r.at; break; }
          }
          flagged.push(row);
          if (!perStock.has(sym)) {
            const cN = maxOi(now, 'ce'), cP = maxOi(prev, 'ce'), pN = maxOi(now, 'pe'), pP = maxOi(prev, 'pe');
            perStock.set(sym, { symbol: sym, name: nameOf(sym), spotPrev: prev.spot, spotNow: now.spot,
              spotPct: row.spotPct, pcr: [prev.pcr, now.pcr], atmIv: [prev.atmIv, now.atmIv],
              maxCallOi: [cP && cP.k, cN && cN.k], maxPutOi: [pP && pP.k, pN && pN.k],
              firstRead: hm(nr[0].at), gapPct: +((nr[0].spot - prev.spot) / prev.spot * 100).toFixed(2), contracts: 0, ce: 0, pe: 0, best: null });
          }
          const s = perStock.get(sym); s.contracts++; s[side]++;
          if (!s.best || row.multiple > s.best.multiple) s.best = row;
        }
      }
    }

    /* reasons sources, per flagged stock */
    let ban = null, research = null, dealsAll = null;
    try { ban = await sources.banList(); } catch (_) {}
    try { research = await sources.research(); } catch (_) {}
    try { dealsAll = await sources.deals(); } catch (_) {}
    for (const s of perStock.values()) {
      const f = sources.filingsOfDay(nowDay, s.symbol).concat(sources.filingsOfDay(prevDay, s.symbol));
      const firstMove = s.best && s.best.first2Ms;
      s.filings = f.map((x) => {
        const t = Date.parse(String(x.sortTime || '').replace(' ', 'T') + '+05:30');
        return { time: x.time, subject: x.subject, file: x.file,
          vsMove: firstMove && Number.isFinite(t) ? (t < firstMove ? 'before' : 'after') : 'unknown' };
      });
      s.inBan = ban && ban.ok ? ban.symbols.includes(s.symbol) : null;
      s.banEntered = ban && ban.ok && ban.entered ? ban.entered.includes(s.symbol) : null;
      s.banExited = ban && ban.ok && ban.exited ? ban.exited.includes(s.symbol) : null;
      s.deals = dealsAll && dealsAll.ok ? dealsAll.rows.filter((d) => d.symbol === s.symbol) : null;
      s.research = research && research.ok ? sources.researchFor(research.rows, s.symbol, s.name).slice(0, 5) : null;
      s.reasonFound = !!((s.filings && s.filings.length) || (s.deals && s.deals.length) || s.banEntered || s.banExited);
    }
    /* sector check: 3+ flagged stocks of one sector moving the same way */
    const bySector = {};
    for (const s of perStock.values()) {
      const sec = deps.sectorOf ? deps.sectorOf(s.symbol) : null;
      s.sector = sec;
      if (!sec) continue;
      const k = sec + (s.spotPct >= 0 ? ' ▲' : ' ▼');
      (bySector[k] = bySector[k] || []).push(s.symbol);
    }
    const sectorMoves = Object.entries(bySector).filter(([, v]) => v.length >= 3).map(([k, v]) => ({ sector: k, stocks: v }));

    const stocks = [...perStock.values()].sort((a, b) => b.best.multiple - a.best.multiple);
    const v = {
      ok: true, session: nowDay, previous: prevDay, scanned: universe.length - failed.length, total: universe.length,
      failed, flaggedCount: flagged.length, stocks, contracts: flagged.sort((a, b) => b.multiple - a.multiple),
      suspect, filteredOut: outFilter.sort((a, b) => b.multiple - a.multiple),
      bands: flagged.reduce((o, r) => (o[r.band] = (o[r.band] || 0) + 1, o), {}),
      sectorMoves, ban: ban && ban.ok ? { tradeDate: ban.tradeDate, symbols: ban.symbols, entered: ban.entered, exited: ban.exited } : null,
      sourceStatus: sources.status(), filingsLog: sources.logStats,
      notes: [
        'prev = last read of the previous day (~15:00-15:30), not the official NSE close',
        'nearest expiry only; next month is not in the sweep',
        'filings come from the bot\'s own log, which starts from the time the logger first ran',
        'no advice: no buy/sell, strike pick, target or stop',
      ],
    };
    _scanCache = { key, at: Date.now(), v };
    return v;
  }

  app.get('/api/fno-2x', async (req, res) => {
    try { res.json(await scan({ day: req.query.day, fresh: req.query.fresh === '1' })); }
    catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
  console.log('[fno-2x] mounted at /api/fno-2x');
  return { scan };
};
