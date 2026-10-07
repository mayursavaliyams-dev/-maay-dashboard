#!/usr/bin/env node
'use strict';
/**
 * bt-big-multiplier — how often does an F&O STOCK option make +400 % or +2500 %, and what did it
 * look like the evening before? (owner, 03-10-2026: "main goal: F&O stock CALL / PUT, capture 400 %
 * and 2500 % return — what should the bot get?")
 *
 *   node bt-big-multiplier.js --fetch 2024-07-08 2026-10-01   download the NSE F&O bhavcopies (once)
 *   node bt-big-multiplier.js                                  measure → data/research/big-multiplier.json
 *
 * WHAT IS MEASURED (every number below comes from NSE's own daily F&O bhavcopy, UDiFF format):
 *   ENTRY    a stock option (STO) bought at its OPEN (its first trade) on day T, decided the evening
 *            before. Only contracts with ≥ 5 trades on day T and an open of ₹0.05 or more.
 *            WHY NOT THE CLOSE: measured on the first run (03-10-2026) — an option's closing price is
 *            often its LAST trade, hours old; when the stock moved ≥ 3 % after it, buying at that stale
 *            close "returned" +84 % on average. No one could buy at that price. The open is a real trade.
 *   +400 %   the contract's HIGH from the entry on (day T … expiry) reached 5 × the entry   (5x)
 *   +2500 %  the HIGH reached 26 × the entry                                            (26x)
 *   "sure"   the same, counted only on a day the contract had ≥ 10 trades AND a high the stock's own
 *            range that day could pay (see plausible()) — a stray print is not a price anyone sold at.
 *   at close the CLOSING price (not the high) reached the multiple — a price that held to 15:30.
 *   EV       average result of a simple rule per ₹1 put in: sell at 5x (or 26x) if the high reached it,
 *            else hold to expiry and get what the option is worth at expiry (stock options settle at
 *            intrinsic value). NO brokerage, STT, bid-ask spread or slippage — on ₹0.05–₹1 options the
 *            spread alone can be 20–100 % of the price, so the real result is LOWER than shown.
 *   Every bucket is decided by what was known before day T opened (the stock's close and move on day
 *   T−1, the contract's OI change on T−1, days to expiry) plus the price paid — no look-ahead.
 *
 * It is a MEASUREMENT, not a strategy: it says where the big multiples came from and what buying
 * "everything like that" returned. Read only; no order code.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = __dirname;
const DIR = path.join(ROOT, 'bt-data', 'fo-bhav');
const OUT = path.join(ROOT, 'data', 'research', 'big-multiplier.json');
const URL = (ymd) => `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${ymd}_F_0000.csv.zip`;
const MIN_TR_ENTRY = 5, MIN_TR_SURE = 10, MIN_PRICE = 0.05;
const TARGETS = [5, 26];                       // +400 %, +2500 %

/* ── zip (one file inside): central directory → local header → inflateRaw ── */
function unzipFirst(buf) {
  let e = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a zip');
  const cd = buf.readUInt32LE(e + 16);
  if (buf.readUInt32LE(cd) !== 0x02014b50) throw new Error('bad zip directory');
  const method = buf.readUInt16LE(cd + 10), csize = buf.readUInt32LE(cd + 20), lho = buf.readUInt32LE(cd + 42);
  const nl = buf.readUInt16LE(lho + 26), xl = buf.readUInt16LE(lho + 28), start = lho + 30 + nl + xl;
  const data = buf.subarray(start, start + csize);
  return (method === 0 ? data : zlib.inflateRawSync(data)).toString('utf8');
}

/* ── one day: stock option rows that traded, plus each stock's closing price ── */
function parseDay(csv) {
  const lines = csv.split('\n'); const h = lines[0].trim().split(',');
  const ix = (n) => { const i = h.indexOf(n); if (i < 0) throw new Error('column missing: ' + n); return i; };
  const I = { d: ix('TradDt'), tp: ix('FinInstrmTp'), s: ix('TckrSymb'), x: ix('XpryDt'), k: ix('StrkPric'), t: ix('OptnTp'), o: ix('OpnPric'), h: ix('HghPric'), l: ix('LwPric'), c: ix('ClsPric'), u: ix('UndrlygPric'), oi: ix('OpnIntrst'), coi: ix('ChngInOpnIntrst'), v: ix('TtlTradgVol'), n: ix('TtlNbOfTxsExctd') };
  const rows = [], und = new Map(), fut = new Map(), listed = []; let day = null;
  for (let i = 1; i < lines.length; i++) {
    const r = lines[i].split(','); if (r.length < 20) continue;
    if (r[I.tp] === 'STF') {                                   // the stock's day range, from its nearest future
      const f = fut.get(r[I.s]), h = +r[I.h], l = +r[I.l];
      if (h > 0 && l > 0 && (!f || r[I.x] < f.exp)) fut.set(r[I.s], { exp: r[I.x], h, l });
      continue;
    }
    if (r[I.tp] !== 'STO') continue;
    day = day || r[I.d];
    const sym = r[I.s], u = +r[I.u]; if (u > 0 && !und.has(sym)) und.set(sym, u);
    const tr = +r[I.n] || 0; if (tr <= 0) { listed.push(`${sym}|${r[I.x]}|${+r[I.k]}|${r[I.t]}`); continue; }
    rows.push({ key: `${sym}|${r[I.x]}|${+r[I.k]}|${r[I.t]}`, sym, exp: r[I.x], k: +r[I.k], typ: r[I.t], o: +r[I.o], h: +r[I.h], l: +r[I.l], c: +r[I.c], oi: +r[I.oi] || 0, coi: +r[I.coi] || 0, v: +r[I.v] || 0, tr });
  }
  return { day, rows, und, fut, listed };
}

/* A day's HIGH is believed only if the stock's own range that day could have paid it: worth at the stock's
   extreme (from its nearest future's high / low) + the time value the option still had at the close,
   with 50 % and ₹1 of room. Measured on 2024-11-28: BHARATFORG 1180 PE printed a high of ₹5.00 while the
   stock was 11 % above the strike on expiry day — a stray trade nobody could have sold into. */
function plausible(r, S, f) {
  if (!S || !f) return true;                                   // no future that day: cannot check, kept
  const ext = r.typ === 'CE' ? Math.max(0, f.h - r.k) : Math.max(0, r.k - f.l);
  const atClose = r.typ === 'CE' ? Math.max(0, S - r.k) : Math.max(0, r.k - S);
  return r.h <= 1.5 * (ext + Math.max(0, r.c - atClose)) + 1;
}

/* ── buckets: all decided at the close of day T ── */
const B = {
  premium: [[0.05, 1, '₹0.05–1'], [1, 3, '₹1–3'], [3, 10, '₹3–10'], [10, 30, '₹10–30'], [30, Infinity, '₹30+']],
  distance: [[-Infinity, -0.01, 'ITM'], [-0.01, 0.01, 'ATM ±1%'], [0.01, 0.03, 'OTM 1–3%'], [0.03, 0.06, 'OTM 3–6%'], [0.06, 0.10, 'OTM 6–10%'], [0.10, 0.20, 'OTM 10–20%'], [0.20, Infinity, 'OTM 20%+']],
  daysLeft: [[0, 1, 'expiry day'], [1, 4, '1–3 days'], [4, 8, '4–7 days'], [8, 15, '8–14 days'], [15, 31, '15–30 days'], [31, Infinity, '31+ days']],
  stockMove: [[-Infinity, -0.03, 'against ≥3%'], [-0.03, -0.01, 'against 1–3%'], [-0.01, 0.01, 'flat ±1%'], [0.01, 0.03, 'with 1–3%'], [0.03, Infinity, 'with ≥3%']],
  oiChange: [[-Infinity, -0.1, 'OI fell ≥10%'], [-0.1, 0.1, 'OI ±10%'], [0.1, 0.5, 'OI +10–50%'], [0.5, Infinity, 'OI +50%+ / new']],
};
const pick = (dim, v) => { for (const [a, b, name] of B[dim]) if (v >= a && v < b) return name; return null; };
const newAgg = () => ({ n: 0, n1_5: 0, e5: 0, e5sure: 0, e5close: 0, n1_26: 0, e26: 0, e26sure: 0, e26close: 0, ev5: 0, ev26: 0, evHold: 0, ev5Pos: 0, zero: 0, half: 0 });
function addAgg(a, x) {
  a.n++; if (x.n1 >= 5) a.n1_5++; if (x.mh >= 5) a.e5++; if (x.mhs >= 5) a.e5sure++; if (x.mc >= 5) a.e5close++;
  if (x.n1 >= 26) a.n1_26++; if (x.mh >= 26) a.e26++; if (x.mhs >= 26) a.e26sure++; if (x.mc >= 26) a.e26close++;
  const r5 = x.mhs >= 5 ? 4 : x.fin - 1, r26 = x.mhs >= 26 ? 25 : x.fin - 1;
  a.ev5 += r5; a.ev26 += r26; a.evHold += x.fin - 1; if (r5 > 0) a.ev5Pos++; if (x.fin <= 0) a.zero++; if (r5 <= -0.5) a.half++;
}
const pct = (a, b) => (b ? Math.round((a / b) * 1e5) / 1e3 : null);   // % with 3 decimals
function finish(a) {
  return { entries: a.n, next5x: pct(a.n1_5, a.n), hit5x: pct(a.e5, a.n), hit5xSure: pct(a.e5sure, a.n), close5x: pct(a.e5close, a.n),
    next26x: pct(a.n1_26, a.n), hit26x: pct(a.e26, a.n), hit26xSure: pct(a.e26sure, a.n), close26x: pct(a.e26close, a.n),
    oneIn5x: a.e5sure ? Math.round(a.n / a.e5sure) : null, oneIn26x: a.e26sure ? Math.round(a.n / a.e26sure) : null,
    ev5: a.n ? Math.round((a.ev5 / a.n) * 1000) / 10 : null, ev26: a.n ? Math.round((a.ev26 / a.n) * 1000) / 10 : null, evHold: a.n ? Math.round((a.evHold / a.n) * 1000) / 10 : null,
    winRate5: pct(a.ev5Pos, a.n), zeroAtExpiry: pct(a.zero, a.n), lostHalf5: pct(a.half, a.n) };
}
const qs = (arr, q) => { if (!arr.length) return null; const s = arr.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };

function measure({ dir = DIR, files = null, read = (f) => unzipFirst(fs.readFileSync(f)), log = console.log } = {}) {
  const list = files || fs.readdirSync(dir).filter((f) => /^fo-\d{8}\.zip$/.test(f)).sort().map((f) => path.join(dir, f));
  if (!list.length) throw new Error(`no bhavcopy files in ${dir} — run with --fetch first`);
  const days = [], undBy = [];                                // per day index: Map sym → close
  const live = new Map();                                     // contract key → { meta, s: [ {di,o,h,l,c,tr,oi,coi} ] }
  const ALL = newAgg(), BY = {}, CROSS = { 'premium×daysLeft': {}, 'distance×daysLeft': {}, 'premium×distance': {}, 'side×period': {}, 'side×distance': {} };
  for (const d of ['side', ...Object.keys(B), 'period']) BY[d] = {};
  const events26 = [], events5 = [], perSym = new Map(), hitsByDay = new Map(), moves5 = [], daysToPeak5 = [], dayHits = new Map(), expiries = new Set();
  let adjustedLeftOut = 0, entriesTotal = 0, contractsSeen = 0, contracts5x = 0, contracts26x = 0;

  const settle = (k, c) => {                                    // the contract has expired: score every entry on it
    const s = c.s, n = s.length; if (!n) return;
    let expDi = -1; for (let j = days.length - 1; j >= 0; j--) if (days[j] <= c.exp) { expDi = j; break; }   // the expiry, or the last session before it
    /* a contract that vanished before its expiry was re-struck for a split / bonus / dividend: the stock's
       later price is no longer comparable with its strike, so its outcome is unknown — left out, counted */
    expiries.add(c.exp);
    if (c.seen < expDi) { adjustedLeftOut++; return; }
    const uExp = expDi >= 0 ? undBy[expDi].get(c.sym) : null;
    const intrinsic = uExp == null ? null : c.typ === 'CE' ? Math.max(0, uExp - c.k) : Math.max(0, c.k - uExp);
    /* suffix maxima over LATER days: any high, high on a "sure" day (≥10 trades), close */
    const sufH = new Array(n + 1).fill(0), sufHS = new Array(n + 1).fill(0), sufC = new Array(n + 1).fill(0), sufHdi = new Array(n + 1).fill(-1);
    for (let i = n - 1; i >= 0; i--) {
      sufH[i] = Math.max(sufH[i + 1], s[i].h); sufC[i] = Math.max(sufC[i + 1], s[i].c);
      if (s[i].ok && s[i].h >= sufHS[i + 1]) { sufHS[i] = s[i].h; sufHdi[i] = s[i].di; } else { sufHS[i] = sufHS[i + 1]; sufHdi[i] = sufHdi[i + 1]; }
    }
    let best = null; contractsSeen++;
    for (let i = 0; i < n; i++) {
      const e = s[i]; if (e.tr < MIN_TR_ENTRY || !(e.o >= MIN_PRICE) || e.di < 1 || days[e.di] > c.exp) continue;
      /* known before the open: yesterday's stock close and move, yesterday's OI change of this contract */
      const S = undBy[e.di - 1].get(c.sym), Sp = e.di > 1 ? undBy[e.di - 2].get(c.sym) : null; if (!S) continue;
      const y = i > 0 && s[i - 1].di === e.di - 1 ? s[i - 1] : null;
      const P = e.o;                                                            // the price paid: the day's first trade
      const fin = intrinsic != null ? intrinsic / P : (s[n - 1].c / P);         // worth at expiry, per ₹1
      const x = { n1: e.ok ? e.h / P : 0, mh: sufH[i] / P, mhs: sufHS[i] / P, mc: sufC[i] / P, fin };
      const side = c.typ === 'CE' ? 1 : -1;
      const dist = side * (c.k - S) / S;
      const dte = Math.round((Date.parse(c.exp) - Date.parse(days[e.di])) / 86400e3);
      const mv = Sp ? side * (S / Sp - 1) : 0;
      const oic = !y ? null : (y.oi - y.coi) > 0 ? y.coi / (y.oi - y.coi) : y.oi > 0 ? 9 : 0;
      const dt = days[e.di];
      const keys = { side: c.typ === 'CE' ? 'CALL (CE)' : 'PUT (PE)', premium: pick('premium', P), distance: pick('distance', dist), daysLeft: pick('daysLeft', dte), stockMove: pick('stockMove', mv), oiChange: oic == null ? 'no trade yesterday' : pick('oiChange', oic),
        period: `${dt.slice(0, 4)} Q${Math.floor((+dt.slice(5, 7) - 1) / 3) + 1}` };
      addAgg(ALL, x); entriesTotal++;
      for (const d of Object.keys(keys)) if (keys[d]) addAgg(BY[d][keys[d]] || (BY[d][keys[d]] = newAgg()), x);
      const cr = (name, a, b) => { if (a && b) { const t = CROSS[name]; addAgg(t[`${a} | ${b}`] || (t[`${a} | ${b}`] = newAgg()), x); } };
      cr('side×period', keys.side, keys.period); cr('side×distance', keys.side, keys.distance); cr('premium×daysLeft', keys.premium, keys.daysLeft); cr('distance×daysLeft', keys.distance, keys.daysLeft); cr('premium×distance', keys.premium, keys.distance);
      const ps = perSym.get(c.sym) || { n: 0, h5: 0, h26: 0 }; ps.n++; perSym.set(c.sym, ps);
      /* a contract is ONE event, however many evenings it could have been bought: its best entry is kept */
      if (x.mhs >= 5 && (!best || x.mhs > best.mult)) {
        const pdi = sufHdi[i]; const Spk = pdi >= 0 ? undBy[pdi].get(c.sym) : null;
        best = { mult: x.mhs, pdi, move: Spk ? side * (Spk / S - 1) * 100 : null, sessions: pdi - e.di, ev: { day: days[e.di], sym: c.sym, strike: c.k, type: c.typ, expiry: c.exp, entry: P, entryTrades: e.tr, peak: Math.round(sufHS[i] * 100) / 100, multiple: Math.round(x.mhs * 10) / 10, peakDay: days[pdi], sessions: pdi - e.di,
          stockAtEntry: S, stockAtPeak: Spk, stockMovePct: Spk ? Math.round(side * (Spk / S - 1) * 1000) / 10 : null, distancePct: Math.round(dist * 1000) / 10, daysLeft: dte, atExpiry: Math.round(fin * P * 100) / 100 } };
      }
    }
    if (best) {
      contracts5x++; if (best.mult >= 26) contracts26x++;
      const ps = perSym.get(c.sym); ps.h5++; if (best.mult >= 26) ps.h26++;
      hitsByDay.set(best.pdi, (hitsByDay.get(best.pdi) || 0) + 1);
      const dh = dayHits.get(best.pdi) || { h5: 0, h26: 0, ce: 0, pe: 0, ce26: 0, pe26: 0 }; dh.h5++; if (best.mult >= 26) dh.h26++;
      if (c.typ === 'CE') { dh.ce++; if (best.mult >= 26) dh.ce26++; } else { dh.pe++; if (best.mult >= 26) dh.pe26++; } dayHits.set(best.pdi, dh);
      if (best.move != null) moves5.push(best.move);
      daysToPeak5.push(best.sessions);
      (best.mult >= 26 ? events26 : events5).push(best.ev);
    }
  };

  for (let fi = 0; fi < list.length; fi++) {
    let P; try { P = parseDay(read(list[fi])); } catch (e) { log(`skip ${path.basename(list[fi])}: ${e.message}`); continue; }
    if (!P.day) continue;
    const di = days.length; days.push(P.day); undBy.push(P.und);
    for (const r of P.rows) {
      let c = live.get(r.key); if (!c) { c = { sym: r.sym, exp: r.exp, k: r.k, typ: r.typ, s: [] }; live.set(r.key, c); }
      c.seen = di; c.s.push({ di, o: r.o, h: r.h, l: r.l, c: r.c, tr: r.tr, oi: r.oi, coi: r.coi, ok: r.tr >= MIN_TR_SURE && plausible(r, P.und.get(r.sym), P.fut.get(r.sym)) });
    }
    for (const k of P.listed) { const c = live.get(k); if (c) c.seen = di; }   // still listed today (no trades)
    /* contracts whose expiry is today are complete after today */
    for (const [k, c] of live) if (c.exp <= P.day) { settle(k, c); live.delete(k); }
    if (fi % 50 === 0) log(`${P.day}  day ${di + 1}/${list.length}  live contracts ${live.size}  entries ${entriesTotal}`);
  }
  const lastDay = days[days.length - 1];
  const open = [...live.values()].filter((c) => c.exp > lastDay).length;   // not yet expired: left out of the rates (their outcome is not known)
  /* …but a 5x they ALREADY made is a fact: counted for WHEN it happens (days, months, latest sessions), marked open */
  let openReached5x = 0;
  for (const c of live.values()) {
    if (c.exp <= lastDay) continue;
    expiries.add(c.exp);
    const s = c.s, n = s.length; let bestM = 0, bestPdi = -1, bestI = -1; let mx = 0, mxDi = -1;
    for (let i = n - 1; i >= 0; i--) {
      if (s[i].ok && s[i].h >= mx) { mx = s[i].h; mxDi = s[i].di; }
      const e = s[i]; if (e.tr < MIN_TR_ENTRY || !(e.o >= MIN_PRICE) || e.di < 1 || !undBy[e.di - 1].get(c.sym)) continue;
      const m = mx / e.o; if (m >= 5 && m > bestM) { bestM = m; bestPdi = mxDi; bestI = i; }
    }
    if (bestPdi < 0) continue;
    openReached5x++;
    const dh = dayHits.get(bestPdi) || { h5: 0, h26: 0, ce: 0, pe: 0, ce26: 0, pe26: 0 }; dh.h5++; if (bestM >= 26) dh.h26++;
    if (c.typ === 'CE') { dh.ce++; if (bestM >= 26) dh.ce26++; } else { dh.pe++; if (bestM >= 26) dh.pe26++; } dayHits.set(bestPdi, dh);
    if (bestM >= 26) { const e = s[bestI], S = undBy[e.di - 1].get(c.sym), side = c.typ === 'CE' ? 1 : -1, Spk = undBy[bestPdi].get(c.sym);
      events26.push({ day: days[e.di], sym: c.sym, strike: c.k, type: c.typ, expiry: c.exp, entry: e.o, entryTrades: e.tr, peak: Math.round(bestM * e.o * 100) / 100, multiple: Math.round(bestM * 10) / 10, peakDay: days[bestPdi], sessions: bestPdi - e.di,
        stockAtEntry: S, stockAtPeak: Spk, stockMovePct: Spk ? Math.round(side * (Spk / S - 1) * 1000) / 10 : null, distancePct: Math.round(side * (c.k - S) / S * 1000) / 10, daysLeft: Math.round((Date.parse(c.exp) - Date.parse(days[e.di])) / 86400e3), atExpiry: null, open: true }); }
  }

  const fin = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, finish(v)]));
  const order = (dim, obj) => { const names = B[dim] ? B[dim].map((b) => b[2]) : []; const rest = Object.keys(obj).filter((n) => !names.includes(n)).sort(); return Object.fromEntries([...names, ...rest].filter((n) => obj[n]).map((n) => [n, obj[n]])); };
  const by = {}; for (const d of Object.keys(BY)) by[d] = order(d, fin(BY[d]));
  const cross = {}; for (const [k, v] of Object.entries(CROSS)) cross[k] = fin(v);
  const hd = [...hitsByDay.entries()].filter(([d]) => d >= 0).sort((a, b) => b[1] - a[1]);
  const totalHits = hd.reduce((a, [, v]) => a + v, 0);
  const top5pct = hd.slice(0, Math.max(1, Math.ceil(days.length * 0.05))).reduce((a, [, v]) => a + v, 0);
  const sym = [...perSym.entries()].map(([s, v]) => ({ symbol: s, entries: v.n, contracts5x: v.h5, contracts26x: v.h26 })).filter((r) => r.contracts5x > 0).sort((a, b) => b.contracts5x - a.contracts5x || b.contracts26x - a.contracts26x);
  events26.sort((a, b) => (a.day < b.day ? 1 : -1)); events5.sort((a, b) => b.multiple - a.multiple);

  /* ── WHEN: weekday, month, place in the monthly expiry cycle, and the latest sessions (each contract once, on its peak day) ── */
  const wkdays = (a, b) => { let n = 0; for (let t = Date.parse(a + 'T00:00:00Z') + 86400e3; t <= Date.parse(b + 'T00:00:00Z'); t += 86400e3) { const d = new Date(t).getUTCDay(); if (d && d < 6) n++; } return n; };
  /* an expiry after the last file: the sessions to it are counted as weekdays (holidays not known) */
  const expDis = [...expiries].sort().map((x) => { if (x > lastDay) return days.length - 1 + wkdays(lastDay, x); let j = -1; for (let i = days.length - 1; i >= 0; i--) if (days[i] <= x) { j = i; break; } return j; }).filter((j) => j >= 0);
  const toExp = (di) => { for (const j of expDis) if (j >= di) return j - di; return null; };   // sessions to the next stock expiry
  const CYC = [[0, 0, 'expiry day'], [1, 1, '1 session before'], [2, 4, '2–4 before'], [5, 9, '5–9 before'], [10, 14, '10–14 before'], [15, 99, '15+ before']];
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const grp = () => ({ sessions: 0, h5: 0, h26: 0, ce: 0, pe: 0 });
  const byWd = {}, byMonth = {}, byCycle = {}, perDay = [];
  for (let di = 0; di < days.length; di++) {
    const h = dayHits.get(di) || { h5: 0, h26: 0, ce: 0, pe: 0, ce26: 0, pe26: 0 };
    const wd = WD[new Date(days[di] + 'T00:00:00Z').getUTCDay()], mo = days[di].slice(0, 7), te = toExp(di);
    const cy = te == null ? null : (CYC.find(([a, b]) => te >= a && te <= b) || [])[2];
    for (const [o, k] of [[byWd, wd], [byMonth, mo], [byCycle, cy]]) { if (!k) continue; const g = o[k] || (o[k] = grp()); g.sessions++; g.h5 += h.h5; g.h26 += h.h26; g.ce += h.ce; g.pe += h.pe; }
    perDay.push({ day: days[di], weekday: wd, toExpiry: te, ...h });
  }
  const avg = (o) => Object.fromEntries(Object.entries(o).map(([k, g]) => [k, { ...g, per5: g.sessions ? Math.round((g.h5 / g.sessions) * 10) / 10 : null, per26: g.sessions ? Math.round((g.h26 / g.sessions) * 100) / 100 : null }]));
  const when = {
    unit: 'contracts that reached 5x (26x), each counted once on the day of its peak; per5 = per session',
    byWeekday: Object.fromEntries(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].filter((k) => byWd[k]).map((k) => [k, avg(byWd)[k]])),
    byMonth: avg(byMonth),
    byExpiryCycle: Object.fromEntries(CYC.map((c) => c[2]).filter((k) => byCycle[k]).map((k) => [k, avg(byCycle)[k]])),
    lastSessions: perDay.slice(-40).reverse(),
    note: 'daily NSE bhavcopy has no time of day: WHICH HOUR the high came is not in this data',
  };

  return {
    builtAt: new Date().toISOString(), source: 'NSE F&O bhavcopy (UDiFF), stock options only',
    range: [days[0], lastDay], sessions: days.length, entries: entriesTotal, openContractsLeftOut: open,
    contracts: { adjustedLeftOut, traded: contractsSeen, reached5x: contracts5x, reached26x: contracts26x, openReached5x },
    rules: { entry: `the OPEN (first trade) of day T, decided the evening before; ≥ ${MIN_TR_ENTRY} trades that day; ₹${MIN_PRICE} or more`, plus400: 'HIGH from the entry to expiry ≥ 5 × entry', plus2500: 'HIGH from the entry to expiry ≥ 26 × entry', sameDay: 'the same day\'s high ≥ the multiple', sure: `counted only on a day with ≥ ${MIN_TR_SURE} trades AND a high the stock's own range that day could pay (worth at the stock's high / low from its nearest future + the close's time value, ×1.5 + ₹1)`, unit: 'rates are per evening-and-contract (every evening a contract could have been bought counts once); events, symbols and days count each contract once', ev: 'sell at the target if the sure high reached it, else hold to expiry (intrinsic value); per ₹1, NO costs, NO spread — the real result is lower', note: 'a measurement, not a backtest of a tradable rule' },
    all: finish(ALL), by, cross,
    when,
    hitDays: { unit: 'contracts, each counted once on the day of its highest sure high', totalHits5x: totalHits, daysWithHits: hd.length, top5pctDaysShare: pct(top5pct, totalHits), top: hd.slice(0, 20).map(([d, v]) => ({ day: days[d], hits5x: v })) },
    stockMoveForHit5x: { n: moves5.length, p10: qs(moves5, 0.1), p25: qs(moves5, 0.25), median: qs(moves5, 0.5), p75: qs(moves5, 0.75), p90: qs(moves5, 0.9) },
    sessionsToPeak5x: { median: qs(daysToPeak5, 0.5), p25: qs(daysToPeak5, 0.25), p75: qs(daysToPeak5, 0.75), sameDay: pct(daysToPeak5.filter((x) => x === 0).length, daysToPeak5.length), nextDay: pct(daysToPeak5.filter((x) => x === 1).length, daysToPeak5.length) },
    symbols: sym.slice(0, 60),
    events26x: events26.slice(0, 150), biggest5x: events5.slice(0, 60),
  };
}

async function fetchRange(from, to, { dir = DIR, log = console.log } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 86400e3) {
    const d = new Date(t), dow = d.getUTCDay(); if (dow === 0 || dow === 6) continue;
    const ymd = d.toISOString().slice(0, 10).replace(/-/g, ''), f = path.join(dir, `fo-${ymd}.zip`);
    if (fs.existsSync(f) || fs.existsSync(f + '.none')) continue;
    try {
      const r = await fetch(URL(ymd), { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124', Referer: 'https://www.nseindia.com/' }, signal: AbortSignal.timeout(60000) });
      if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); unzipFirst(b); fs.writeFileSync(f, b); log(`${ymd} ok`); } else { fs.writeFileSync(f + '.none', String(r.status)); }
    } catch (e) { log(`${ymd} ${e.message}`); }
    await new Promise((z) => setTimeout(z, 400));
  }
}

if (require.main === module) {
  (async () => {
    const a = process.argv.slice(2);
    if (a[0] === '--fetch') { await fetchRange(a[1] || '2024-07-08', a[2] || new Date().toISOString().slice(0, 10)); return; }
    const dirArg = a.indexOf('--dir'); const dir = dirArg >= 0 ? a[dirArg + 1] : DIR;
    const R = measure({ dir });
    fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(R, null, 1));
    console.log(`saved ${OUT}\n${R.sessions} sessions, ${R.entries} entries — +400% sure ${R.all.hit5xSure}% (1 in ${R.all.oneIn5x}), +2500% sure ${R.all.hit26xSure}% (1 in ${R.all.oneIn26x}); EV@5x ${R.all.ev5}% per trade before costs`);
  })().catch((e) => { console.error(e); process.exit(1); });
}

/* the bot serves the saved result to the Research page (public/big-multiplier.html); read only */
function mount(app, { file = OUT } = {}) {
  if (app && typeof app.get === 'function') app.get('/api/research/big-multiplier', (_req, res) => {
    try { res.json({ ok: true, ...JSON.parse(fs.readFileSync(file, 'utf8')) }); }
    catch (_) { res.json({ ok: false, error: 'not measured yet — run: node bt-big-multiplier.js --fetch, then node bt-big-multiplier.js' }); }
  });
}

module.exports = { measure, parseDay, unzipFirst, fetchRange, mount, OUT, B, pick, finish, newAgg, addAgg };
