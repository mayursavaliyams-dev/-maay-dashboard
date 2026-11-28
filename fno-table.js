/**
 * fno-table.js — one table for every F&O stock, like a broker's grid view, built
 * only from what the bot already holds (no broker call on page load):
 *
 *   stock   LTP = latest chain spot; prev close, day volume = last completed
 *           sweep's quote; open/high/low = first/high/low of TODAY's reads
 *           (read-based, about every 14 min — not the exchange's tick OHLC)
 *   options total CE/PE OI and today's OI change (vs vendor prev_oi), option
 *           volume in contracts, PCR, ATM IV and its change since the first
 *           read, ATM bid/ask and spread
 *   extra   F&O ban flag, lot size, an ACTIVITY score 1-10 with a direction
 *
 * The score measures how much is happening and which way price and OI lean.
 * It is not a forecast and not a buy/sell call.
 *
 *   GET /api/fno-table                 all rows
 *   GET /api/fno-table/chain?s=SYM     6 CE (ATM and up) + 6 PE (ATM and down)
 */
'use strict';

const IST = 5.5 * 3600e3;
const OF = require('./option-freshness');   // 26-11: chain-leg freshness (a REST read is never FRESH)
const hm = (ms) => (ms ? new Date(Number(ms) + IST).toISOString().slice(11, 16) : null);
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const r2 = (v) => (v === null ? null : Math.round(v * 100) / 100);

module.exports = function mountFnoTable(app, deps) {
  const latest = deps.latest;           // () => Map symbol -> record
  const dayFirst = deps.dayFirst;       // () => Map symbol -> first record today
  const seriesOf = deps.seriesOf;       // symbol -> { day, reads:[{at,spot,...}] }
  const sweepQuotes = deps.quotes;      // () => Map symbol -> { price, changePct, volume, avgVolume, prevClose, at }
  const fetchQuotes = deps.fetchQuotes; // async (symbols) => { quotes: Map, missing, error } — used only when the sweep holds none
  let own = { at: 0, map: new Map(), error: null, busy: null };
  /* The sweep's quote map is empty after a restart and stays empty outside market
     hours (no sweep completes), which left Change % blank. Then this table asks
     for one batched quote itself, cached 5 minutes. */
  async function ensureQuotes(syms) {
    const q = sweepQuotes();
    if (q && q.size) return { map: q, src: 'sweep', error: null };
    if (!fetchQuotes) return { map: new Map(), src: 'none', error: 'no quote source' };
    if (Date.now() - own.at < 5 * 60e3 && own.map.size) return { map: own.map, src: 'table', error: own.error };
    if (!own.busy) own.busy = (async () => {
      try { const r = await fetchQuotes(syms); own = { at: Date.now(), map: r.quotes || new Map(), error: r.error || null, busy: null }; }
      catch (e) { own = { at: Date.now(), map: own.map, error: e.message, busy: null }; }
    })();
    await own.busy;
    return { map: own.map, src: 'table', error: own.error };
  }
  let Qcur = new Map(), OAcur = new Map();
  const quotes = () => Qcur;
  const lotOf = deps.lotOf || (() => null);
  const nameOf = deps.nameOf || (() => null);
  const sectorOf = deps.sectorOf || (() => null);
  const universe = deps.universe;       // () => [symbols]
  const sources = deps.sources;         // nse-sources.js (banList)

  let ban = { at: 0, set: new Set(), tradeDate: null, error: null };
  async function banSet() {
    if (Date.now() - ban.at < 10 * 60e3) return ban;
    try {
      const b = await sources.banList();
      ban = b.ok ? { at: Date.now(), set: new Set(b.symbols), tradeDate: b.tradeDate, error: null }
                 : { at: Date.now(), set: ban.set, tradeDate: ban.tradeDate, error: b.error };
    } catch (e) { ban = { at: Date.now(), set: ban.set, tradeDate: ban.tradeDate, error: e.message }; }
    return ban;
  }

  const ind = (rec, k) => (rec && rec.ind && rec.ind[k] ? num(rec.ind[k].v) : null);
  function atmRow(rec) {
    const k = ind(rec, 'atmStrike');
    return (rec && Array.isArray(rec.strikes) ? rec.strikes : []).find((x) => x && Number(x.k) === k) || null;
  }

  function scoreOf(r) {
    const parts = [];
    let s = 0;
    const a = Math.abs(r.chgPct || 0);
    const mv = a >= 3 ? 3 : a >= 2 ? 2 : a >= 1 ? 1 : 0; s += mv; parts.push(`move ${mv}/3`);
    /* all-contract OI moves less than one expiry's option OI, so its bar is lower */
    const useAll = r.oiAllChgPct !== null && r.oiAllChgPct !== undefined;
    const oiAbs = Math.abs(useAll ? r.oiAllChgPct : (r.oiChgPct || 0));
    const oi = useAll ? (oiAbs >= 10 ? 2 : oiAbs >= 4 ? 1 : 0) : (oiAbs >= 20 ? 2 : oiAbs >= 8 ? 1 : 0); s += oi; parts.push(`OI ${oi}/2${useAll ? '' : ' (option OI)'}`);
    const vr = r.optVolRank;              // 0..1 among all rows
    const vol = vr === null ? 0 : vr >= 0.9 ? 2 : vr >= 0.7 ? 1 : 0; s += vol; parts.push(`opt vol ${vol}/2`);
    const ivu = r.atmIvChg !== null && r.atmIvChg >= 1 ? 1 : 0; s += ivu; parts.push(`IV up ${ivu}/1`);
    /* PE OI added faster than CE OI = writers under the price (leans up), and the reverse. */
    const oiLean = r.ceOiChg !== null && r.peOiChg !== null ? Math.sign(r.peOiChg - r.ceOiChg) : 0;
    const priceLean = Math.sign(r.chgPct || 0);
    const agree = oiLean !== 0 && priceLean !== 0 && oiLean === priceLean ? 1 : 0; s += agree; parts.push(`price+OI agree ${agree}/1`);
    const liq = r.atmSpreadPct !== null && r.atmSpreadPct <= 2 ? 1 : 0; s += liq; parts.push(`liquid ${liq}/1`);
    const score = Math.max(1, Math.min(10, s));
    let dir = '·';
    if (priceLean > 0 && oiLean >= 0) dir = '+';
    else if (priceLean < 0 && oiLean <= 0) dir = '−';
    else if (priceLean !== 0 && oiLean !== 0 && priceLean !== oiLean) dir = '±';
    else if (priceLean > 0) dir = '+'; else if (priceLean < 0) dir = '−';
    return { score, dir, why: parts.join(', ') };
  }

  function rows(banInfo) {
    const L = latest(), F = dayFirst(), Q = quotes();
    /* exactly NSE's F&O stock list (fo_mktlots, today 210); the sweep's own list only if that file is not loaded */
    const syms = [...new Set(universe() || [])].sort();
    const out = [];
    for (const sym of syms) {
      const rec = L.get(sym) || null;
      const q = Q.get(sym) || null;
      const oa = OAcur.get(sym) || null;
      const lot = lotOf(sym);
      const base = { symbol: sym, name: nameOf(sym), sector: sectorOf(sym), lot, ban: banInfo.set.has(sym) };
      if (!rec || !rec.ok) { out.push(Object.assign(base, { status: rec ? 'READ_FAILED' : 'NOT_READ_YET' })); continue; }
      /* the newer of the two: the chain's spot, or the quote's price when the quote
         was taken after the chain read (after hours, or after a restart) */
      const qPrice = q ? num(q.price) : null, qAt = q && q.at ? Date.parse(q.at) : 0;
      const useQuote = qPrice > 0 && qAt > Number(rec.at);
      const spot = useQuote ? qPrice : ind(rec, 'spot');
      const ltpSrc = useQuote ? 'quote' : 'chain';
      const prevClose = q ? num(q.prevClose) : null;
      const ser = seriesOf(sym);
      const spots = ser && Array.isArray(ser.reads) ? ser.reads.map((x) => num(x.spot)).filter((x) => x > 0) : [];
      const first = F.get(sym) || null;
      const ceOi = ind(rec, 'ceOi'), peOi = ind(rec, 'peOi');
      const ceOiChg = ind(rec, 'ceOiChgDay'), peOiChg = ind(rec, 'peOiChgDay');
      const totOi = ceOi !== null || peOi !== null ? (ceOi || 0) + (peOi || 0) : null;
      const totChg = ceOiChg !== null || peOiChg !== null ? (ceOiChg || 0) + (peOiChg || 0) : null;
      const prevTot = totOi !== null && totChg !== null ? totOi - totChg : null;
      const ceVol = ind(rec, 'ceVol'), peVol = ind(rec, 'peVol');
      const optVol = ceVol !== null || peVol !== null ? (ceVol || 0) + (peVol || 0) : null;
      const atm = atmRow(rec);
      const sp = [ind(rec, 'atmCeSpreadPct'), ind(rec, 'atmPeSpreadPct')].filter((x) => x !== null);
      const atmIv = ind(rec, 'atmIv'), atmIv0 = ind(first, 'atmIv');
      const r = Object.assign(base, {
        status: 'OK', readAt: hm(rec.at), ageMin: Math.round((Date.now() - Number(rec.at)) / 60000),
        ltp: spot, ltpSrc, prevClose,
        chg: spot !== null && prevClose > 0 ? r2(spot - prevClose) : null,
        chgPct: spot !== null && prevClose > 0 ? r2((spot - prevClose) / prevClose * 100) : (q ? r2(num(q.changePct)) : null),
        open: spots.length ? spots[0] : ind(first, 'spot'), high: spots.length ? Math.max(...spots) : null, low: spots.length ? Math.min(...spots) : null,
        reads: spots.length,
        volume: q ? num(q.volume) : null, volRatio: q ? num(q.volumeRatio) : null,
        ceOi, peOi, totOi, ceOiChg, peOiChg, totOiChg: totChg,
        /* OI across every futures and options contract of the stock, all expiries
           (NSE OI-spurts underlyings, in contracts) x lot = shares — the broker's OI column */
        oiAll: oa && num(oa.latestOI) !== null && lot ? num(oa.latestOI) * lot : null,
        oiAllChg: oa && num(oa.changeInOI) !== null && lot ? num(oa.changeInOI) * lot : null,
        oiAllChgPct: oa && num(oa.prevOI) > 0 && num(oa.changeInOI) !== null ? r2(num(oa.changeInOI) / num(oa.prevOI) * 100) : null,
        oiChgPct: prevTot > 0 ? r2(totChg / prevTot * 100) : null,
        optVolContracts: optVol !== null && lot ? Math.round(optVol / lot) : null,
        pcr: ind(rec, 'pcrOi'), atmStrike: ind(rec, 'atmStrike'), atmIv, atmIvChg: atmIv !== null && atmIv0 !== null ? r2(atmIv - atmIv0) : null,
        atmCe: atm && atm.ce ? { ltp: num(atm.ce.ltp), bid: num(atm.ce.bid), ask: num(atm.ce.ask) } : null,
        atmPe: atm && atm.pe ? { ltp: num(atm.pe.ltp), bid: num(atm.pe.bid), ask: num(atm.pe.ask) } : null,
        atmSpreadPct: sp.length ? r2(Math.max(...sp)) : null,
        maxPain: ind(rec, 'maxPain'), expiry: rec.ind && rec.ind.expiry ? rec.ind.expiry.v : null,
      });
      out.push(r);
    }
    /* option-volume rank, then the score */
    const vols = out.filter((r) => r.optVolContracts !== null && r.optVolContracts !== undefined).map((r) => r.optVolContracts).sort((a, b) => a - b);
    for (const r of out) {
      if (r.status !== 'OK') continue;
      r.optVolRank = r.optVolContracts === null || !vols.length ? null
        : vols.filter((v) => v <= r.optVolContracts).length / vols.length;
      Object.assign(r, scoreOf(r));
    }
    return out;
  }

  app.get('/api/fno-table', async (_req, res) => {
    try {
      const b = await banSet();
      const qq = await ensureQuotes([...new Set(universe() || [])]);
      Qcur = qq.map;
      let oa = { ok: false, error: 'no source', map: new Map() };
      try { if (sources.oiUnderlyings) oa = await sources.oiUnderlyings(); } catch (e) { oa = { ok: false, error: e.message, map: new Map() }; }
      OAcur = oa.map;
      const all = rows(b);
      const ok = all.filter((r) => r.status === 'OK');
      const Q = quotes();
      let qAt = null; for (const q of Q.values()) { if (q && q.at) { qAt = q.at; break; } }
      res.json({
        ok: true, at: new Date().toISOString(), count: all.length, read: ok.length,
        notRead: all.filter((r) => r.status !== 'OK').map((r) => r.symbol),
        ban: { tradeDate: b.tradeDate, symbols: [...b.set], error: b.error },
        quotesAt: qAt, quotesCount: Q.size, quotesSource: qq.src, quotesError: qq.error,
        oiAll: { ok: oa.ok, at: oa.at || null, count: oa.map.size, error: oa.error || null },
        rows: all,
        notes: [
          'LTP = latest option-chain spot read (each stock re-read about every 14 min in market hours); the row shows its own read time.',
          'Prev close and stock volume come from the last completed sweep quote (Yahoo); blank until a sweep completes.',
          'Open / High / Low are from the bot\'s own reads today, not exchange ticks — a spike between two reads is missed.',
          'OI = every futures + options contract of the stock, all expiries (NSE OI spurts, x lot = shares) — same as a broker\'s OI column. Opt OI = options of the nearest expiry only, from the bot\'s own chain read.',
          'Score 1-10 = activity (move 3 + OI change 2 + option volume 2 + IV rising 1 + price/OI agree 1 + liquid ATM 1). Direction: + up, − down, ± price and OI disagree. Not a forecast, not a buy/sell call.',
        ],
      });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });

  app.get('/api/fno-table/chain', (req, res) => {
    const sym = String(req.query.s || '').toUpperCase();
    const rec = latest().get(sym) || null;
    if (!rec || !rec.ok) return res.json({ ok: false, error: rec ? 'last read failed' : 'not read yet', symbol: sym });
    const first = dayFirst().get(sym) || null;
    const lot = lotOf(sym);
    const st = (rec.strikes || []).filter((x) => x && num(x.k) !== null).sort((a, b) => a.k - b.k);
    const atmK = ind(rec, 'atmStrike');
    const i = st.findIndex((x) => Number(x.k) === atmK);
    if (i < 0) return res.json({ ok: false, error: 'ATM strike not in the read', symbol: sym });
    const firstLeg = (k, side) => {
      const f = first && Array.isArray(first.strikes) ? first.strikes.find((x) => x && Number(x.k) === k) : null;
      return f && f[side] ? num(f[side].ltp) : null;
    };
    /* 26-11 owner: a chain leg is a REST read (rec.at), not a live trade — its freshness says so (option-freshness.js);
       last-trade time is unknown here, so a leg is never FRESH: QUOTE_ONLY while the read is young, STALE after staleRecvMs */
    const readAgeMs = Number.isFinite(Number(rec.at)) ? Math.max(0, Date.now() - Number(rec.at)) : null;
    const leg = (x, side) => {
      const L = x[side] || {};
      const fr = OF.classify({ recvAgeMs: readAgeMs, lttAgeMs: null, ltp: num(L.ltp), bid: num(L.bid), ask: num(L.ask) });
      const ltp = num(L.ltp), f0 = firstLeg(Number(x.k), side);
      return { strike: Number(x.k), type: side === 'ce' ? 'CE' : 'PE', ltp, bid: num(L.bid), ask: num(L.ask),
        oi: num(L.oi), oiChg: num(L.oi) !== null && num(L.prevOi) !== null ? num(L.oi) - num(L.prevOi) : null,
        volContracts: num(L.vol) !== null && lot ? Math.round(num(L.vol) / lot) : null, iv: num(L.iv),
        firstLtp: f0, chgSinceFirstPct: ltp > 0 && f0 > 0 ? r2((ltp - f0) / f0 * 100) : null,
        fresh: fr.state, freshWhy: `chain read ${readAgeMs === null ? '?' : Math.round(readAgeMs / 1000)} s ago; ${fr.why}`, ref: fr.ref, refSrc: fr.refSrc };
    };
    res.json({ ok: true, symbol: sym, spot: ind(rec, 'spot'), atmStrike: atmK, lot, readAt: hm(rec.at),
      expiry: rec.ind && rec.ind.expiry ? rec.ind.expiry.v : null,
      ce: st.slice(i, i + 6).map((x) => leg(x, 'ce')),
      pe: st.slice(Math.max(0, i - 5), i + 1).reverse().map((x) => leg(x, 'pe')),
      note: '"since first" compares with the first read of today (about 09:15-09:30), not the previous close' });
  });

  console.log('[fno-table] mounted');
};
