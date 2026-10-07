/**
 * two-side.js — data manager for "buy CE + PE together" (straddle / strangle)
 * on stock options. Filters the 210 F&O stocks on the numbers that decided the
 * result in the 18/21-Sep study, and back-tests any filter on every archived day.
 *
 * What the study found (415 straddles, 2 days): breakeven after spread + charges
 * median 3.3%; holding to the close lost in 89% of cases; a profit chance came
 * in 93% of cases only when the stock moved 3%+ in the day. So the filters are:
 * spread, cost to break even, opening gap, move so far, IV, liquidity and
 * events (ban in/out, filings today, bulk/block deals, fresh broker reports).
 *
 * Prices: entry = ASK of both legs, exit = BID of both legs, charges from
 * charges.js for 1 lot. Reads are the sweep's (~every 14 min), so an intraday
 * best is a best AT OUR READS, not the exchange's true high.
 * Nothing here places an order or says what to buy.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { roundTripCharges } = require('./charges.js');

const IST = 5.5 * 3600e3;
const hm = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const q = (a, p) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

module.exports = function mountTwoSide(app, deps) {
  const dir = deps.dir, sources = deps.sources;
  const lotOf = deps.lotOf, nameOf = deps.nameOf || (() => null), sectorOf = deps.sectorOf || (() => null);

  const days = () => { try { return fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(0, 10)).sort(); } catch (_) { return []; } };
  const cache = new Map();
  function load(day) {
    const f = path.join(dir, day + '.jsonl');
    let st; try { st = fs.statSync(f); } catch (_) { return null; }
    const hit = cache.get(day);
    if (hit && hit.mtime === st.mtimeMs) return hit.v;
    const by = new Map(); let hasQuotes = false;
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line) continue;
      let r; try { r = JSON.parse(line); } catch (_) { continue; }
      if (!r || !r.ok || !r.strikes || !r.strikes.length) continue;
      const cols = r.strikeCols; const m = new Map();
      for (const x of r.strikes) {
        const o = Array.isArray(x) ? Object.fromEntries(cols.map((c, i) => [c, x[i]])) : {
          k: x.k, ceLtp: x.ce && x.ce.ltp, ceBid: x.ce && x.ce.bid, ceAsk: x.ce && x.ce.ask, ceOi: x.ce && x.ce.oi, ceVol: x.ce && x.ce.vol, ceIv: x.ce && x.ce.iv,
          ceBidQty: x.ce && x.ce.bidQty, ceAskQty: x.ce && x.ce.askQty,
          peLtp: x.pe && x.pe.ltp, peBid: x.pe && x.pe.bid, peAsk: x.pe && x.pe.ask, peOi: x.pe && x.pe.oi, peVol: x.pe && x.pe.vol, peIv: x.pe && x.pe.iv,
          peBidQty: x.pe && x.pe.bidQty, peAskQty: x.pe && x.pe.askQty };
        if (o.ceAsk > 0) hasQuotes = true;
        m.set(Number(o.k), o);
      }
      const iv = (k) => (r.ind && r.ind[k] ? r.ind[k].v : null);
      if (!by.has(r.symbol)) by.set(r.symbol, []);
      by.get(r.symbol).push({ at: r.at, spot: iv('spot'), expiry: iv('expiry'), atmIv: iv('atmIv'), m });
    }
    for (const a of by.values()) a.sort((x, y) => x.at - y.at);
    const v = { by, hasQuotes };
    cache.set(day, { mtime: st.mtimeMs, v });
    while (cache.size > 6) cache.delete(cache.keys().next().value);
    return v;
  }
  const nearest = (m, spot) => { let b = null; for (const k of m.keys()) if (b == null || Math.abs(k - spot) < Math.abs(b - spot)) b = k; return b; };
  const sortedKeys = (m) => [...m.keys()].sort((a, b) => a - b);

  /* one position: legs at kc (CE) and kp (PE), bought at `e` asks, valued at `x` bids */
  function legs(e, kc, kp) {
    const c = e.m.get(kc), p = e.m.get(kp);
    if (!c || !p || !(c.ceAsk > 0) || !(p.peAsk > 0) || !(c.ceBid > 0) || !(p.peBid > 0)) return null;
    return { ceAsk: c.ceAsk, peAsk: p.peAsk, ceBid: c.ceBid, peBid: p.peBid };
  }
  function pnl1(entry, cb, pb, lot) {
    return (cb + pb - entry.ceAsk - entry.peAsk) * lot - roundTripCharges(entry.ceAsk, cb, lot).total - roundTripCharges(entry.peAsk, pb, lot).total;
  }

  /* ── live screen ── */
  let _screen = null;
  async function screen(opts = {}) {
    const all = days();
    const today = new Date(Date.now() + IST).toISOString().slice(0, 10);
    const day = opts.day || (all.includes(today) ? today : all[all.length - 1]);
    const prevDay = all.filter((d) => d < day).pop();
    if (!day) return { ok: false, error: 'no archive' };
    if (_screen && _screen.day === day && Date.now() - _screen.at < 60000 && !opts.fresh) return _screen.v;
    const N = load(day).by, P = prevDay ? load(prevDay).by : new Map();

    let ban = null, dealsAll = null, research = null;
    try { ban = await sources.banList(); } catch (_) {}
    try { dealsAll = await sources.deals(); } catch (_) {}
    try { research = await sources.research(); } catch (_) {}

    const universe = deps.universe ? deps.universe() : [...N.keys()];
    const rows = [], missing = [];
    for (const sym of universe) {
      const reads = N.get(sym);
      if (!reads || !reads.length) { missing.push({ symbol: sym, why: 'no read today' }); continue; }
      const first = reads[0], now = reads[reads.length - 1];
      const prevR = P.get(sym); const prev = prevR && prevR.length ? prevR[prevR.length - 1] : null;
      if (!(now.spot > 0)) { missing.push({ symbol: sym, why: 'no spot' }); continue; }
      const lot = lotOf(sym);
      const k = nearest(now.m, now.spot); const ks = sortedKeys(now.m); const i = ks.indexOf(k);
      const L = legs(now, k, k);
      const row = { symbol: sym, name: nameOf(sym), sector: sectorOf(sym), lot, expiry: now.expiry, spot: now.spot, atm: k,
        readAt: hm(now.at), reads: reads.length,
        gapPct: prev && prev.spot > 0 && first.spot > 0 ? r2((first.spot - prev.spot) / prev.spot * 100) : null,
        movePct: first.spot > 0 ? r2((now.spot - first.spot) / first.spot * 100) : null,
        rangePct: first.spot > 0 ? r2(Math.max(...reads.map((r) => Math.abs((r.spot - first.spot) / first.spot * 100)))) : null,
        atmIv: now.atmIv, atmIvPrev: prev ? prev.atmIv : null };
      row.ivChg = row.atmIv != null && row.atmIvPrev != null ? r2(row.atmIv - row.atmIvPrev) : null;
      if (L && lot) {
        const cost = L.ceAsk + L.peAsk, back = L.ceBid + L.peBid;
        const ch = roundTripCharges(L.ceAsk, L.ceBid, lot).total + roundTripCharges(L.peAsk, L.peBid, lot).total;
        const c = now.m.get(k);
        Object.assign(row, { ceAsk: L.ceAsk, peAsk: L.peAsk, ceBid: L.ceBid, peBid: L.peBid,
          cost: r2(cost), capital: Math.round(cost * lot),
          spreadPct: r2((cost - back) / ((cost + back) / 2) * 100),
          breakevenPct: r2((cost - back) / cost * 100 + ch / (cost * lot) * 100),
          impliedMovePct: r2(cost / now.spot * 100),
          atmVolContracts: Math.round(((Number(c.ceVol) || 0) + (Number(c.peVol) || 0)) / lot),
          minDepth: Math.min(Number(c.ceBidQty) || 0, Number(c.ceAskQty) || 0, Number(c.peBidQty) || 0, Number(c.peAskQty) || 0),
          lotsAtTop: null });
        row.lotsAtTop = Math.floor(row.minDepth / lot);
        // "if bought at the first read" — the same ATM strike as then
        const k0 = nearest(first.m, first.spot); const E = legs(first, k0, k0); const X = now.m.get(k0);
        if (E && X && X.ceBid > 0 && X.peBid > 0) {
          const pl = pnl1(E, X.ceBid, X.peBid, lot);
          row.sinceOpenPnl = Math.round(pl); row.sinceOpenPct = r2(pl / ((E.ceAsk + E.peAsk) * lot) * 100); row.openStrike = k0;
        }
        // strangle 1 strike OTM each side
        if (i > 0 && i < ks.length - 1) {
          const S = legs(now, ks[i + 1], ks[i - 1]);
          if (S) { const sc = S.ceAsk + S.peAsk, sb = S.ceBid + S.peBid;
            row.strangle = { ce: ks[i + 1], pe: ks[i - 1], cost: r2(sc), capital: Math.round(sc * lot), spreadPct: r2((sc - sb) / ((sc + sb) / 2) * 100) }; }
        }
      } else row.noQuote = true;
      // events
      row.inBan = ban && ban.ok ? ban.symbols.includes(sym) : null;
      row.banEntered = ban && ban.ok && ban.entered ? ban.entered.includes(sym) : null;
      row.banExited = ban && ban.ok && ban.exited ? ban.exited.includes(sym) : null;
      const fil = sources.filingsOfDay(day, sym);
      row.filings = fil.length; row.lastFiling = fil.length ? { time: fil[fil.length - 1].time, subject: fil[fil.length - 1].subject, file: fil[fil.length - 1].file } : null;
      row.deals = dealsAll && dealsAll.ok ? dealsAll.rows.filter((d) => d.symbol === sym).length : null;
      const rs = research && research.ok ? sources.researchFor(research.rows, sym, row.name) : [];
      row.research = rs.length; row.lastResearch = rs[0] ? { broker: rs[0].broker, rating: rs[0].rating, target: rs[0].target, date: rs[0].date } : null;
      row.event = !!(row.banEntered || row.banExited || row.filings || row.deals || row.research);
      rows.push(row);
    }
    const v = { ok: true, day, previous: prevDay || null, count: rows.length, total: universe.length, missing, rows,
      ban: ban && ban.ok ? { tradeDate: ban.tradeDate, symbols: ban.symbols } : null,
      notes: ['entry = ask of both legs, exit = bid of both legs, charges for 1 lot',
        'reads ~every 14 min; nearest expiry only', 'filings count starts from when the filings log began'] };
    _screen = { day, at: Date.now(), v };
    return v;
  }

  /* ── back-test a filter on every archived day that has bid/ask ── */
  const _bt = new Map();
  function backtest(f) {
    const key = JSON.stringify(f);
    const hit = _bt.get(key); if (hit && Date.now() - hit.at < 10 * 60000) return hit.v;
    const all = days(); const trades = []; const used = [];
    for (let di = 1; di < all.length; di++) {
      const D = load(all[di]); if (!D || !D.hasQuotes) continue;
      const P = load(all[di - 1]).by; used.push(all[di]);
      for (const [sym, reads] of D.by) {
        const lot = lotOf(sym); if (!lot || reads.length < 3) continue;
        const pr = P.get(sym); const prev = pr && pr.length ? pr[pr.length - 1] : null;
        // entry at the first read at or after the entry time, and only if the move-so-far rule holds
        const entryIdx = reads.findIndex((r) => {
          const mins = Number(hm(r.at).slice(0, 2)) * 60 + Number(hm(r.at).slice(3));
          if (mins < f.entryMins) return false;
          if (f.minMove > 0) return Math.abs((r.spot - reads[0].spot) / reads[0].spot * 100) >= f.minMove;
          return true;
        });
        if (entryIdx < 0 || entryIdx >= reads.length - 1) continue;
        const e = reads[entryIdx];
        const gap = prev && prev.spot > 0 ? (reads[0].spot - prev.spot) / prev.spot * 100 : null;
        if (f.minGap > 0 && !(gap != null && Math.abs(gap) >= f.minGap)) continue;
        const ks = sortedKeys(e.m); const k = nearest(e.m, e.spot); const i = ks.indexOf(k);
        const kc = f.kind === 'strangle' ? ks[i + 1] : k, kp = f.kind === 'strangle' ? ks[i - 1] : k;
        if (kc == null || kp == null) continue;
        const E = legs(e, kc, kp); if (!E) continue;
        const cost = E.ceAsk + E.peAsk, back = E.ceBid + E.peBid;
        const sp = (cost - back) / ((cost + back) / 2) * 100;
        if (f.maxSpread > 0 && sp > f.maxSpread) continue;
        if (f.maxCapital > 0 && cost * lot > f.maxCapital) continue;
        if (f.ivMax > 0 && !(e.atmIv > 0 && e.atmIv <= f.ivMax)) continue;
        const cap = cost * lot; let exit = null, best = -Infinity, why = 'close';
        for (let j = entryIdx + 1; j < reads.length; j++) {
          const c = reads[j].m.get(kc), p = reads[j].m.get(kp);
          if (!c || !p || !(c.ceBid > 0) || !(p.peBid > 0)) continue;
          const pl = pnl1(E, c.ceBid, p.peBid, lot); const pct = pl / cap * 100; best = Math.max(best, pct);
          exit = { pl, pct, at: reads[j].at };
          if (f.tp > 0 && pct >= f.tp) { why = 'target'; break; }
          if (f.sl > 0 && pct <= -f.sl) { why = 'stop'; break; }
          if (f.maxHoldMin > 0 && (reads[j].at - e.at) / 60000 >= f.maxHoldMin) { why = 'time'; break; }
        }
        if (!exit) continue;
        trades.push({ day: all[di], symbol: sym, strikes: kc + '/' + kp, entryAt: hm(e.at), exitAt: hm(exit.at), why,
          cost: r2(cost), capital: Math.round(cap), spreadPct: r2(sp), gapPct: r2(gap), pnl: Math.round(exit.pl), pct: r2(exit.pct), bestPct: r2(best) });
      }
    }
    const n = trades.length, wins = trades.filter((t) => t.pnl > 0).length;
    const v = { ok: true, filter: f, daysUsed: used, trades: n, wins, winPct: n ? r2(wins / n * 100) : null,
      netPnl: trades.reduce((s, t) => s + t.pnl, 0), avgPct: n ? r2(trades.reduce((s, t) => s + t.pct, 0) / n) : null,
      medianPct: q(trades.map((t) => t.pct), 0.5), bestMedianPct: q(trades.map((t) => t.bestPct), 0.5),
      byExit: trades.reduce((o, t) => (o[t.why] = (o[t.why] || 0) + 1, o), {}),
      top: trades.slice().sort((a, b) => b.pct - a.pct).slice(0, 8), worst: trades.slice().sort((a, b) => a.pct - b.pct).slice(0, 5),
      caution: used.length < 20 ? `only ${used.length} day(s) with bid/ask in the archive - far too few to trust; the number grows every trading day` : null };
    _bt.set(key, { at: Date.now(), v });
    return v;
  }
  const num = (x, d) => { const n = Number(x); return Number.isFinite(n) ? n : d; };

  app.get('/api/two-side/screen', async (req, res) => {
    try { res.json(await screen({ day: req.query.day, fresh: req.query.fresh === '1' })); }
    catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
  app.get('/api/two-side/backtest', (req, res) => {
    try {
      const Q = req.query;
      const hhmm = String(Q.entry || '09:15').split(':').map(Number);
      res.json(backtest({ kind: Q.kind === 'strangle' ? 'strangle' : 'straddle', maxSpread: num(Q.maxSpread, 0), minGap: num(Q.minGap, 0),
        minMove: num(Q.minMove, 0), maxCapital: num(Q.maxCapital, 0), ivMax: num(Q.ivMax, 0),
        entryMins: (hhmm[0] || 9) * 60 + (hhmm[1] || 0), tp: num(Q.tp, 0), sl: num(Q.sl, 0), maxHoldMin: num(Q.maxHold, 0) }));
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
  console.log('[two-side] mounted: /api/two-side/screen, /api/two-side/backtest');
  return { screen, backtest };
};
