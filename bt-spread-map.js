#!/usr/bin/env node
/*
 * bt-spread-map.js — ROUTE D of docs/195 (cost filter).
 *
 * From the live stock-option archive data/stock-options/YYYY-MM-DD.jsonl (one line per stock per sweep), per stock:
 * the ATM CE and PE quoted spread (ask - bid) / mid for snapshots 09:30-15:15 IST, the median per session, and the
 * share of sessions whose median is <= 1.0 %. Tradable = that share >= 80 % (docs/195, fixed before this ran).
 *
 * Fields used (record format as documented in bt-premove-intraday.js):
 *   symbol, at (ms, stamped before the chain fetch), day, ok,
 *   ind.spot.v / ind.spot.src (era: 'upstox-chain' to 2026-09-24, 'dhan-chain' from 09-25), ind.expiry.v,
 *   ind.atmStrike.v, ind.atmCeSpreadPct.v / ind.atmPeSpreadPct.v (logger's own (ask-bid)/mid, used only as a
 *   cross-check and as the fallback on 2026-09-17, whose strike rows carry no bid/ask columns),
 *   strikes[] with strikeCols [k, ceLtp, ceOi, cePrevOi, ceVol, ceIv, peLtp, peOi, pePrevOi, peVol, peIv,
 *                              ceBid, ceAsk, ceBidQty, ceAskQty, peBid, peAsk, peBidQty, peAskQty].
 *
 * Primary rule (stated before the run): a session PASSES when BOTH the CE median and the PE median are <= 1.0 %
 * (the direction of a trade is not known in advance, so a name is tradable only if either leg is cheap).
 * Sensitivity, not gated: the pooled CE+PE median, CE only, PE only.
 * A session counts only if each side has >= MIN_SNAPS valid snapshots; a stock is classified only with >= MIN_SESS
 * valid sessions, otherwise 'insufficient'.
 * Skipped: bid or ask missing / zero (counted), crossed book ask < bid (counted).
 * Round trip cost when crossing the full spread (buy at ask, sell at bid, spread unchanged) = (ask-bid)/mid of the
 * entry mid; docs/193 and docs/195 assume 4 % of premium.
 *
 * Today's file (being written by the live server) is excluded. Read-only on data/; writes bt-data/spread-map-result.json.
 * Usage: node bt-spread-map.js [--today YYYY-MM-DD] [--out path]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const DIR = ROOT + '/data/stock-options';
const argv = process.argv.slice(2);
const arg = (name, dflt) => { const i = argv.indexOf('--' + name); return i >= 0 && i + 1 < argv.length ? argv[i + 1] : dflt; };
const istDate = (t) => new Date(t + 5.5 * 3600e3).toISOString().slice(0, 10);
const TODAY = arg('today', istDate(Date.now()));
const OUT = arg('out', ROOT + '/bt-data/spread-map-result.json');

const T0 = 9 * 60 + 30, T1 = 15 * 60 + 15;              // 09:30 - 15:15 IST inclusive
const THRESH = 1.0;                                      // % spread
const SHARE = 0.80;                                      // of sessions
const MIN_SNAPS = 3;                                     // per side per session
const MIN_SESS = 5;                                      // per stock
const ASSUMED_RT = 4.0;                                  // % round trip, docs/193 / docs/195
const OTM_LO = 1.5, OTM_HI = 3.5, OTM_TARGET = 2.5;      // "2-3 % OTM" window, nearest strike to 2.5 %
const TICK = 0.05;
const TOD = [['09:30-10:00', 570, 600], ['10:00-12:00', 600, 720], ['12:00-14:00', 720, 840], ['14:00-15:15', 840, 916]];

/* ---- helpers (same conventions as bt-premove-intraday.js) ---- */
const num = (x) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
const iv = (ind, k) => (ind && ind[k] ? num(ind[k].v) : null);
const median = (a) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1) + 0.5)))] : null);
const r2 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const r4 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 1e4) / 1e4);
const istMinOfDay = (t) => ((t / 60000 + 330) % 1440 + 1440) % 1440;
function dist(a) {
  const s = a.slice().sort((x, y) => x - y);
  return { n: s.length, p10: r2(pct(s, 0.10)), p25: r2(pct(s, 0.25)), p50: r2(pct(s, 0.50)), p75: r2(pct(s, 0.75)), p90: r2(pct(s, 0.90)),
    shareLe1: r4(s.length ? s.filter((x) => x <= 1.0).length / s.length : null), shareLe2: r4(s.length ? s.filter((x) => x <= 2.0).length / s.length : null),
    shareLe4: r4(s.length ? s.filter((x) => x <= 4.0).length / s.length : null) };
}

/* ---- quote of one side at one strike row ---- */
function quote(row, col, side, counts) {
  const b = num(row[col[side + 'Bid']]), a = num(row[col[side + 'Ask']]);
  if (!(b > 0) || !(a > 0)) { counts.missing++; return null; }
  if (a < b) { counts.crossed++; return null; }
  const mid = (a + b) / 2;
  return { sp: (a - b) / mid * 100, mid, ticks: Math.round((a - b) / TICK), bidQty: num(row[col[side + 'BidQty']]), askQty: num(row[col[side + 'AskQty']]) };
}

function main() {
  const t0 = Date.now();
  const files = fs.readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort();
  const used = files.filter((f) => f.slice(0, 10) < TODAY);
  const excluded = files.filter((f) => f.slice(0, 10) >= TODAY);

  const C = { lines: 0, bad: 0, notOk: 0, dayMismatch: 0, outsideWindow: 0, inWindow: 0, noAtmRow: 0, indFallback: 0, frozenDayRecords: 0 };
  const frozenDays = [];
  const side = { ce: { missing: 0, crossed: 0, ok: 0 }, pe: { missing: 0, crossed: 0, ok: 0 } };
  const sideEra = {};                               // era -> {ce:{missing,crossed,ok}, pe:...}
  const otmCounts = { ce: { missing: 0, crossed: 0, ok: 0, noStrike: 0 }, pe: { missing: 0, crossed: 0, ok: 0, noStrike: 0 } };
  const xcheck = { n: 0, agree: 0, diffs: [] };     // strike-level vs ind.atm*SpreadPct
  const snaps = [];                                 // {sym, day, era, tod, side, sp, mid, ticks, kind:'atm'|'otm'}
  const dayInfo = {};

  for (const f of used) {
    const day = f.slice(0, 10);
    const txt = fs.readFileSync(path.join(DIR, f), 'utf8');
    const di = dayInfo[day] = { file: f, lines: 0, inWindow: 0, eras: {}, hasBidAskCols: false, expiry: {} };
    const recs = [];
    for (const ln of txt.split('\n')) {
      if (!ln.trim()) continue;
      C.lines++; di.lines++;
      let r; try { r = JSON.parse(ln); } catch (e) { C.bad++; continue; }
      if (!r || !r.ok || !r.ind || !r.symbol || !Number.isFinite(Number(r.at))) { C.notOk++; continue; }
      if (r.day !== day) { C.dayMismatch++; continue; }
      const m = istMinOfDay(Number(r.at));
      if (m < T0 || m > T1) { C.outsideWindow++; continue; }
      recs.push(r);
    }
    /* frozen-session check: a market holiday (e.g. 2026-10-02 Gandhi Jayanti) still gets swept, but every stock's spot
       and day volume are identical across its sweeps — a stale book, not a session. Day is frozen when >= 90 % of the
       stocks with >= 2 in-window sweeps never change spot or volume. */
    const fz = new Map();
    for (const r of recs) {
      const k = String(r.symbol), sig = iv(r.ind, 'spot') + '|' + iv(r.ind, 'ceVol') + '|' + iv(r.ind, 'peVol');
      if (!fz.has(k)) fz.set(k, new Set()); fz.get(k).add(sig);
    }
    const multi = recs.reduce((acc, r) => { acc[r.symbol] = (acc[r.symbol] || 0) + 1; return acc; }, {});
    const eligible = [...fz.keys()].filter((k) => multi[k] >= 2);
    const frozenShare = eligible.length ? eligible.filter((k) => fz.get(k).size === 1).length / eligible.length : null;
    di.frozenShare = r4(frozenShare); di.frozen = frozenShare !== null && frozenShare >= 0.9;
    if (di.frozen) { C.frozenDayRecords += recs.length; frozenDays.push(day); continue; }
    for (const r of recs) {
      const m = istMinOfDay(Number(r.at));
      C.inWindow++; di.inWindow++;
      const ind = r.ind, spot = iv(ind, 'spot');
      const era = String((ind.spot && ind.spot.src) || 'unknown').split('-')[0];
      di.eras[era] = (di.eras[era] || 0) + 1;
      const exp = ind.expiry ? ind.expiry.v : null; di.expiry[exp] = (di.expiry[exp] || 0) + 1;
      const dte = exp && /^\d{4}-\d{2}-\d{2}$/.test(exp) ? Math.round((Date.parse(exp) - Date.parse(day)) / 864e5) : null;   // calendar days
      if (!sideEra[era]) sideEra[era] = { ce: { missing: 0, crossed: 0, ok: 0 }, pe: { missing: 0, crossed: 0, ok: 0 } };
      const tod = (TOD.find(([, a, b]) => m >= a && m < b) || [null])[0];
      const sym = String(r.symbol);
      const cols = Array.isArray(r.strikeCols) ? r.strikeCols : [];
      const col = {}; cols.forEach((c, i) => { col[c] = i; });
      const hasBA = col.ceBid !== undefined && col.ceAsk !== undefined && col.peBid !== undefined && col.peAsk !== undefined;
      if (hasBA) di.hasBidAskCols = true;
      const atmK = iv(ind, 'atmStrike');
      const rows = Array.isArray(r.strikes) ? r.strikes : [];

      if (!hasBA) {
        /* 2026-09-17: no per-strike bid/ask; the logger's ATM spread is the only source (it is (ask-bid)/mid) */
        C.indFallback++;
        for (const s of ['ce', 'pe']) {
          const v = iv(ind, s === 'ce' ? 'atmCeSpreadPct' : 'atmPeSpreadPct');
          const ltp = iv(ind, s === 'ce' ? 'atmCeLtp' : 'atmPeLtp');
          if (v === null || !(v > 0)) { side[s].missing++; sideEra[era][s].missing++; continue; }
          side[s].ok++; sideEra[era][s].ok++;
          snaps.push({ sym, day, era, tod, dte, side: s, sp: v, mid: ltp, ticks: null, kind: 'atm', src: 'ind' });
        }
        continue;
      }

      const atmRow = rows.find((x) => num(x[0]) === atmK);
      if (!atmRow) { C.noAtmRow++; continue; }
      for (const s of ['ce', 'pe']) {
        const cnt = { missing: 0, crossed: 0 };
        const q = quote(atmRow, col, s, cnt);
        side[s].missing += cnt.missing; side[s].crossed += cnt.crossed; sideEra[era][s].missing += cnt.missing; sideEra[era][s].crossed += cnt.crossed;
        if (!q) continue;
        side[s].ok++; sideEra[era][s].ok++;
        snaps.push({ sym, day, era, tod, dte, side: s, sp: q.sp, mid: q.mid, ticks: q.ticks, kind: 'atm', src: 'strike' });
        const indV = iv(ind, s === 'ce' ? 'atmCeSpreadPct' : 'atmPeSpreadPct');
        if (indV !== null) { xcheck.n++; const d = Math.abs(indV - q.sp); xcheck.diffs.push(d); if (d <= 0.02) xcheck.agree++; }
      }
      /* 2-3 % OTM: CE above spot, PE below; nearest strike to 2.5 % within 1.5-3.5 % */
      if (spot > 0) {
        for (const s of ['ce', 'pe']) {
          let best = null, bd = Infinity;
          for (const x of rows) {
            const k = num(x[0]); if (!(k > 0)) continue;
            const o = s === 'ce' ? (k / spot - 1) * 100 : (1 - k / spot) * 100;
            if (o < OTM_LO || o > OTM_HI) continue;
            const d = Math.abs(o - OTM_TARGET); if (d < bd) { bd = d; best = x; }
          }
          if (!best) { otmCounts[s].noStrike++; continue; }
          const cnt = { missing: 0, crossed: 0 };
          const q = quote(best, col, s, cnt);
          otmCounts[s].missing += cnt.missing; otmCounts[s].crossed += cnt.crossed;
          if (!q) continue;
          otmCounts[s].ok++;
          snaps.push({ sym, day, era, tod, dte, side: s, sp: q.sp, mid: q.mid, ticks: q.ticks, kind: 'otm', src: 'strike' });
        }
      }
    }
  }

  const atm = snaps.filter((x) => x.kind === 'atm');
  const otm = snaps.filter((x) => x.kind === 'otm');
  const eras = [...new Set(atm.map((x) => x.era))].sort();

  /* ---- distributions ---- */
  const distribution = {
    atmAll: dist(atm.map((x) => x.sp)),
    atmCe: dist(atm.filter((x) => x.side === 'ce').map((x) => x.sp)),
    atmPe: dist(atm.filter((x) => x.side === 'pe').map((x) => x.sp)),
    byEra: Object.fromEntries(eras.map((e) => [e, dist(atm.filter((x) => x.era === e).map((x) => x.sp))])),
    byTimeOfDay: Object.fromEntries(TOD.map(([n]) => [n, dist(atm.filter((x) => x.tod === n).map((x) => x.sp))])),
    byTimeOfDayEra: Object.fromEntries(eras.map((e) => [e, Object.fromEntries(TOD.map(([n]) => [n, dist(atm.filter((x) => x.tod === n && x.era === e).map((x) => x.sp))]))])),
    byMoneyness: { atm: dist(atm.filter((x) => x.src === 'strike').map((x) => x.sp)), otm2to3pct: dist(otm.map((x) => x.sp)),
      note: 'ATM here = strike-level rows only (excludes the 09-17 ind fallback) so both columns cover the same records' },
    byDte: Object.fromEntries([['0-1', 0, 1], ['2-7', 2, 7], ['8-14', 8, 14], ['15+', 15, 999]].map(([n, a, b]) => [n, dist(atm.filter((x) => x.dte !== null && x.dte >= a && x.dte <= b).map((x) => x.sp))])),
    byDay: Object.fromEntries(Object.keys(dayInfo).map((d) => [d, dist(atm.filter((x) => x.day === d).map((x) => x.sp))])),
  };

  /* ---- sessions ---- */
  const sess = new Map();                     // sym|day -> {ce:[], pe:[], mid:{ce:[],pe:[]}, era}
  for (const x of atm) {
    const key = x.sym + '|' + x.day;
    if (!sess.has(key)) sess.set(key, { sym: x.sym, day: x.day, era: x.era, dte: x.dte, ce: [], pe: [], midCe: [], midPe: [], ticks: [] });
    const s = sess.get(key); s[x.side].push(x.sp); (x.side === 'ce' ? s.midCe : s.midPe).push(x.mid); if (x.ticks !== null) s.ticks.push(x.ticks);
  }
  const sessions = [];
  let sessThin = 0;
  for (const s of sess.values()) {
    if (s.ce.length < MIN_SNAPS || s.pe.length < MIN_SNAPS) { sessThin++; continue; }
    const mCe = median(s.ce), mPe = median(s.pe), mPool = median(s.ce.concat(s.pe));
    sessions.push({ sym: s.sym, day: s.day, era: s.era, dte: s.dte, nCe: s.ce.length, nPe: s.pe.length, mCe, mPe, mPool, mWorse: Math.max(mCe, mPe),
      midCe: median(s.midCe.filter((v) => v > 0)), midPe: median(s.midPe.filter((v) => v > 0)), oneTickShare: s.ticks.length ? s.ticks.filter((t) => t <= 1).length / s.ticks.length : null });
  }
  const sessionMedianDist = { worseSide: dist(sessions.map((s) => s.mWorse)), pooled: dist(sessions.map((s) => s.mPool)),
    byEra: Object.fromEntries(eras.map((e) => [e, dist(sessions.filter((s) => s.era === e).map((s) => s.mWorse))])) };

  /* ---- per stock ---- */
  function classify(list) {
    const bySym = new Map();
    for (const s of list) { if (!bySym.has(s.sym)) bySym.set(s.sym, []); bySym.get(s.sym).push(s); }
    const out = [];
    for (const [sym, a] of bySym) {
      const n = a.length;
      const share = (f) => a.filter(f).length / n;
      const row = {
        sym, sessions: n,
        shareBoth: r4(share((s) => s.mCe <= THRESH && s.mPe <= THRESH)),
        sharePooled: r4(share((s) => s.mPool <= THRESH)),
        shareCe: r4(share((s) => s.mCe <= THRESH)), sharePe: r4(share((s) => s.mPe <= THRESH)),
        medCe: r2(median(a.map((s) => s.mCe))), medPe: r2(median(a.map((s) => s.mPe))), medPool: r2(median(a.map((s) => s.mPool))),
        premCe: r2(median(a.map((s) => s.midCe).filter((v) => v > 0))), premPe: r2(median(a.map((s) => s.midPe).filter((v) => v > 0))),
        oneTickShare: r4(median(a.map((s) => s.oneTickShare).filter((v) => v !== null))),
      };
      row.status = n < MIN_SESS ? 'insufficient' : (row.shareBoth >= SHARE ? 'TRADABLE' : 'not');
      row.statusPooled = n < MIN_SESS ? 'insufficient' : (row.sharePooled >= SHARE ? 'TRADABLE' : 'not');
      row.statusCe = n < MIN_SESS ? 'insufficient' : (row.shareCe >= SHARE ? 'TRADABLE' : 'not');
      row.statusPe = n < MIN_SESS ? 'insufficient' : (row.sharePe >= SHARE ? 'TRADABLE' : 'not');
      out.push(row);
    }
    out.sort((x, y) => (x.medPool ?? 1e9) - (y.medPool ?? 1e9));
    return out;
  }
  const perStock = classify(sessions);
  const perStockFar = classify(sessions.filter((s) => s.dte === null || s.dte >= 2));   // sensitivity: drop expiry day and the day before
  const perStockEra = Object.fromEntries(eras.map((e) => [e, classify(sessions.filter((s) => s.era === e))]));
  const count = (list, k) => ({ tradable: list.filter((r) => r[k] === 'TRADABLE').length, not: list.filter((r) => r[k] === 'not').length, insufficient: list.filter((r) => r[k] === 'insufficient').length });
  const tradable = perStock.filter((r) => r.status === 'TRADABLE');

  /* ---- round trip cost ---- */
  const classified = perStock.filter((r) => r.status !== 'insufficient');
  const top = (n) => classified.slice(0, n);
  const rtOf = (list) => { const v = list.map((r) => r.medPool).filter((x) => x !== null).sort((a, b) => a - b); return { n: v.length, p10: r2(pct(v, 0.1)), median: r2(median(v)), p90: r2(pct(v, 0.9)) }; };
  const roundTrip = {
    definition: 'buy at ask, sell at bid, spread unchanged at exit: cost = (ask - bid) / mid of entry, % of premium. Brokerage/STT/exchange fees NOT included.',
    assumedPct: ASSUMED_RT,
    allSnapshots: distribution.atmAll,
    stockMedians_all: rtOf(classified),
    stockMedians_top10: rtOf(top(10)), stockMedians_top25: rtOf(top(25)), stockMedians_top50: rtOf(top(50)),
    stockMedians_tradable: rtOf(tradable),
    shareOfStocksMedianBelowAssumed: r4(classified.length ? classified.filter((r) => r.medPool <= ASSUMED_RT).length / classified.length : null),
  };

  const xd = xcheck.diffs.sort((a, b) => a - b);
  const result = {
    route: 'D (docs/195) — ATM option quoted-spread cost filter',
    generatedAt: new Date().toISOString(), runtimeSec: r2((Date.now() - t0) / 1000),
    rules: { window: '09:30-15:15 IST (record `at`)', thresholdPct: THRESH, shareOfSessions: SHARE, primary: 'session passes when BOTH CE and PE median <= 1.0 %',
      sensitivity: ['pooled CE+PE median', 'CE only', 'PE only'], minSnapsPerSidePerSession: MIN_SNAPS, minSessionsPerStock: MIN_SESS,
      otmWindow: `${OTM_LO}-${OTM_HI} % OTM, nearest strike to ${OTM_TARGET} %`, tick: TICK },
    files: { used, excluded, excludedReason: 'today / being written by the live server' },
    days: dayInfo,
    counts: { ...C, ce: side.ce, pe: side.pe, byEra: sideEra, otm: otmCounts, sessionsTotal: sess.size, sessionsThin: sessThin, sessionsValid: sessions.length,
      stocks: count(perStock, 'status'), stocksPooled: count(perStock, 'statusPooled'), stocksCeOnly: count(perStock, 'statusCe'), stocksPeOnly: count(perStock, 'statusPe'),
      stocksExclDte01: count(perStockFar, 'status'), stocksExclDte01Pooled: count(perStockFar, 'statusPooled'), frozenDays,
      stocksByEra: Object.fromEntries(eras.map((e) => [e, { both: count(perStockEra[e], 'status'), pooled: count(perStockEra[e], 'statusPooled') }])) },
    crossCheck: { n: xcheck.n, agreeWithin0_02pp: r4(xcheck.n ? xcheck.agree / xcheck.n : null), absDiffP50: r4(pct(xd, 0.5)), absDiffP99: r4(pct(xd, 0.99)) },
    distribution, sessionMedianDist, roundTrip,
    tradable: tradable.map((r) => ({ sym: r.sym, sessions: r.sessions, shareBoth: r.shareBoth, medCe: r.medCe, medPe: r.medPe, premCe: r.premCe, premPe: r.premPe, oneTickShare: r.oneTickShare })),
    tradableExclDte01: perStockFar.filter((r) => r.status === 'TRADABLE').map((r) => ({ sym: r.sym, sessions: r.sessions, shareBoth: r.shareBoth, medCe: r.medCe, medPe: r.medPe, premCe: r.premCe, premPe: r.premPe, oneTickShare: r.oneTickShare })),
    perStockExclDte01: perStockFar,
    tradableByEra: Object.fromEntries(eras.map((e) => [e, perStockEra[e].filter((r) => r.status === 'TRADABLE').map((r) => r.sym)])),
    perStock, perStockEra,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(result, null, 1));

  /* ---- console ---- */
  const L = console.log;
  const fd = (d) => `n=${d.n} p10=${d.p10} p50=${d.p50} p90=${d.p90} <=1%:${(d.shareLe1 * 100).toFixed(1)}% <=4%:${(d.shareLe4 * 100).toFixed(1)}%`;
  L(`ROUTE D spread map — ${used.length} files (${used[0]} .. ${used[used.length - 1]}), excluded: ${excluded.join(',') || 'none'}`);
  L(`  records ${C.lines}, in 09:30-15:15 ${C.inWindow}, outside ${C.outsideWindow}, notOk ${C.notOk}, bad ${C.bad}, noAtmRow ${C.noAtmRow}, ind-fallback(09-17) ${C.indFallback}`);
  L(`  ATM skipped missing/zero bid|ask: CE ${side.ce.missing}, PE ${side.pe.missing}; crossed: CE ${side.ce.crossed}, PE ${side.pe.crossed}; ok: CE ${side.ce.ok}, PE ${side.pe.ok}`);
  for (const e of eras) L(`    ${e}: CE ok ${sideEra[e].ce.ok} missing ${sideEra[e].ce.missing} | PE ok ${sideEra[e].pe.ok} missing ${sideEra[e].pe.missing}`);
  L(`  cross-check strike vs ind spread: n=${xcheck.n}, agree<=0.02pp ${result.crossCheck.agreeWithin0_02pp}`);
  L(`ATM spread % (all snapshots): ${fd(distribution.atmAll)}`);
  L(`  CE ${fd(distribution.atmCe)}`); L(`  PE ${fd(distribution.atmPe)}`);
  for (const e of eras) L(`  era ${e}: ${fd(distribution.byEra[e])}`);
  for (const [n] of TOD) L(`  ${n}: ${fd(distribution.byTimeOfDay[n])}`);
  L(`  moneyness ATM: ${fd(distribution.byMoneyness.atm)}`); L(`  moneyness 2-3% OTM: ${fd(distribution.byMoneyness.otm2to3pct)}`);
  for (const d of Object.keys(distribution.byDay)) L(`  ${d} [${Object.keys(dayInfo[d].eras).join('/')}]: ${fd(distribution.byDay[d])}`);
  L(`Sessions: ${sess.size} total, ${sessThin} thin (<${MIN_SNAPS} snaps a side), ${sessions.length} valid; session median (worse side): ${fd(sessionMedianDist.worseSide)}`);
  L(`Stocks (primary, both sides): ${JSON.stringify(result.counts.stocks)}; pooled: ${JSON.stringify(result.counts.stocksPooled)}; CE-only: ${JSON.stringify(result.counts.stocksCeOnly)}; PE-only: ${JSON.stringify(result.counts.stocksPeOnly)}`);
  for (const e of eras) L(`  era ${e}: both ${JSON.stringify(result.counts.stocksByEra[e].both)} pooled ${JSON.stringify(result.counts.stocksByEra[e].pooled)}`);
  L(`Round trip (full spread) — stock medians: all ${JSON.stringify(roundTrip.stockMedians_all)}; top10 ${JSON.stringify(roundTrip.stockMedians_top10)}; top25 ${JSON.stringify(roundTrip.stockMedians_top25)}; top50 ${JSON.stringify(roundTrip.stockMedians_top50)}; share of stocks <= 4%: ${roundTrip.shareOfStocksMedianBelowAssumed}`);
  L(`TRADABLE (${tradable.length}):`);
  L('frozen (non-trading) days excluded: ' + (frozenDays.join(',') || 'none'));
  for (const k of Object.keys(distribution.byDte)) L('  dte ' + k + ': ' + fd(distribution.byDte[k]));
  const tf = perStockFar.filter((r) => r.status === 'TRADABLE');
  L('SENSITIVITY excl. dte 0-1 sessions: both ' + JSON.stringify(result.counts.stocksExclDte01) + ' pooled ' + JSON.stringify(result.counts.stocksExclDte01Pooled));
  for (const r of tf) L('   ' + r.sym.padEnd(12) + ' sess ' + r.sessions + ' share ' + r.shareBoth + '  CE ' + r.medCe + '% @' + r.premCe + '  PE ' + r.medPe + '% @' + r.premPe + '  1-tick ' + r.oneTickShare);
  for (const r of tradable) L(`  ${r.sym.padEnd(12)} sess ${r.sessions} share ${r.shareBoth}  CE ${r.medCe}% @${r.premCe}  PE ${r.medPe}% @${r.premPe}  1-tick ${r.oneTickShare}`);
  L(`Most liquid 15 by pooled median:`);
  for (const r of classified.slice(0, 15)) L(`  ${r.sym.padEnd(12)} sess ${r.sessions} both ${r.shareBoth} pooled ${r.sharePooled}  CE ${r.medCe}% @${r.premCe}  PE ${r.medPe}% @${r.premPe}  1-tick ${r.oneTickShare}  ${r.status}`);
  L(`  result -> ${OUT}  (${result.runtimeSec}s)`);
}

main();
