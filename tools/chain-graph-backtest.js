#!/usr/bin/env node
'use strict';
/**
 * tools/chain-graph-backtest.js — CHAIN TO CHAIN, 2001 → today (owner order 29-11-2026).
 *
 * The owner's model: a move in a TRACK (crude, copper, gold, rupee, yields, Nasdaq, China …) first moves the
 * GLOBAL PEER stocks of that topic abroad, then the INDIAN stock group; and an Indian move can feed back to the
 * peers abroad. Every edge of config/chain-graph.json is measured, then every 2-hop path track → peer → India,
 * and finally the BIG EVENTS (the owner: "મોટી event અલગ બતાવો — એ જ પકડવાની વાત છે") are catalogued with the
 * chains that were active the night before.
 *
 * DATA (0 broker calls)
 *   India   bt-data/bhav-equity/eq-YYYYMMDD.csv.gz — every stock that had a stock future that day (2001-11 →), so the
 *           universe is survivorship-free. Return = close / prevClose − 1; NSE's prevClose is RAW, so a day whose move
 *           is explained by a futures-OI rescale (split / bonus) or is beyond ±30 % is dropped, never read as a move.
 *           Old symbols are mapped to today's names with bt-data/nse-symbolchange.csv (INFOSYSTCH → INFY …).
 *   Abroad  bt-data/world-max/<KEY>.json (tools/world-history.js, daily since 2000; stocks use adjusted close).
 * TIMING (no look-ahead)
 *   A foreign close dated D (US, Europe, commodities, FX) is AFTER India's close on D → it is paired with India's
 *   first session after D. Asian closes (HSI, Shanghai, Nikkei, KOSPI) end before India's close: tested both
 *   same-day (concurrent, labelled) and next-day. India → abroad: India's close on D is BEFORE the US open → paired
 *   with the US return dated D.
 * MEASURES per edge (source move s → target move t, sign-adjusted by the edge's claimed sign)
 *   corr       Pearson correlation of daily moves (all days)
 *   z ≥ 1      days with a normal-size source move: hit % (target moved the claimed way), mean target move
 *   z ≥ 2      BIG source moves (2 σ, σ from the previous 250 days only): hit %, mean, n
 *   eras       hit % on z ≥ 1 in each era of the config — an edge that flips between eras is not a chain
 *   Target = India group EXCESS over the equal-weight F&O market; a US peer's move EXCESS over the S&P 500.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const BHAV = path.join(ROOT, 'bt-data', 'bhav-equity');
const WORLD = path.join(ROOT, 'bt-data', 'world-max');
const GRAPH = path.join(ROOT, 'config', 'chain-graph.json');
const CHAINS = path.join(ROOT, 'config', 'impact-chains.json');
const ASIA = new Set(['HSI', 'SHANGHAI', 'NIKKEI', 'KOSPI']);

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
function tstat(a) { if (a.length < 3) return null; const m = mean(a), sd = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); return sd > 0 ? m / (sd / Math.sqrt(a.length)) : null; }
function corr(x, y) { const n = x.length; if (n < 30) return null; const mx = mean(x), my = mean(y); let a = 0, b = 0, c = 0; for (let i = 0; i < n; i++) { a += (x[i] - mx) * (y[i] - my); b += (x[i] - mx) ** 2; c += (y[i] - my) ** 2; } return b > 0 && c > 0 ? a / Math.sqrt(b * c) : null; }
const r3 = (x) => (x == null ? null : Math.round(x * 1000) / 1000);

/* ── India ─────────────────────────────────────────────────────────────────── */
function symbolMap() {
  const m = new Map();
  try {
    const lines = fs.readFileSync(path.join(ROOT, 'bt-data', 'nse-symbolchange.csv'), 'utf8').split(/\r?\n/).slice(1);
    for (const l of lines) { const p = l.split(','); if (p.length >= 4) { const o = p[p.length - 3].trim(), n = p[p.length - 2].trim(); if (o && n && o !== n) m.set(o, n); } }
  } catch (_) { /* no file: names stay as printed */ }
  /* BAJAJAUTO 2001-2008 was the old (pre-demerger) Bajaj Auto; mapping it to BAJAJHLDNG would mislabel it — keep it apart */
  m.delete('BAJAJAUTO');
  const resolve = (s) => { let x = s, g = 0; while (m.has(x) && g++ < 6) x = m.get(x); return x; };
  return resolve;
}

function loadIndia() {
  const resolve = symbolMap();
  const files = fs.readdirSync(BHAV).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)).sort();
  const days = [], ret = new Map(), oc = new Map(), stats = { files: files.length, rows: 0, caDropped: 0, extremeDropped: 0 };
  const lastFoi = new Map();
  for (const f of files) {
    const lines = zlib.gunzipSync(fs.readFileSync(path.join(BHAV, f))).toString('utf8').split('\n');
    const head = lines[0].split(','), ix = (k) => head.indexOf(k);
    const iS = ix('sym'), iO = ix('open'), iC = ix('close'), iP = ix('prevClose'), iFoi = ix('futOi'), iFchg = ix('futChgOi');
    const d = f.slice(3, 7) + '-' + f.slice(7, 9) + '-' + f.slice(9, 11);
    const m = new Map(), m2 = new Map();
    for (let i = 1; i < lines.length; i++) {
      const p = lines[i].split(','); if (p.length < 7) continue;
      const sym = resolve(p[iS]), c = Number(p[iC]), pc = Number(p[iP]), o = Number(p[iO]);
      stats.rows++;
      const foi = Number(p[iFoi]), fchg = Number(p[iFchg]), lf = lastFoi.get(sym);
      if (foi > 0) lastFoi.set(sym, foi);
      if (!(c > 0 && pc > 0)) continue;
      const r = c / pc - 1;
      if (Math.abs(r) >= 0.30) { stats.extremeDropped++; continue; }
      /* a split / bonus rescales the futures OI by the same factor: (OI − change) / yesterday's OI ≠ 1 */
      if (Math.abs(r) >= 0.12 && lf > 0 && foi > 0 && Number.isFinite(fchg) && Math.abs((foi - fchg) / lf - 1) > 0.05) { stats.caDropped++; continue; }
      m.set(sym, r);
      if (o > 0) { const x = c / o - 1; if (Math.abs(x) < 0.3) m2.set(sym, x); }
    }
    if (m.size >= 10) { days.push(d); ret.set(d, m); oc.set(d, m2); }
  }
  const avg = (mm) => { let s = 0; for (const v of mm.values()) s += v; return mm.size ? s / mm.size : 0; };
  const mkt = new Map(days.map((d) => [d, avg(ret.get(d))]));
  return { days, ret, oc, mkt, stats };
}

/* ── abroad ────────────────────────────────────────────────────────────────── */
function loadWorld(key) {
  const j = JSON.parse(fs.readFileSync(path.join(WORLD, key + '.json'), 'utf8'));
  const rows = (j.rows || []).filter((r) => r[4] > 0);
  const level = new Set(['US10Y', 'US3M', 'VIX']);
  const out = [];   // [date, move] — % change, or level change (bp) for yields
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1], b = rows[i];
    const pa = a[5] > 0 ? a[5] : a[4], pb = b[5] > 0 ? b[5] : b[4];
    const mv = level.has(key) ? (key === 'VIX' ? pb / pa - 1 : (b[4] - a[4]) / 100) : pb / pa - 1;
    if (Number.isFinite(mv) && Math.abs(mv) < 0.6) out.push([b[0], mv]);
  }
  return out;
}

/** rolling z: move / σ of the previous 250 moves (no look-ahead) */
function zScores(series) {
  const out = new Map(); const w = []; let s = 0, s2 = 0;
  for (const [d, x] of series) {
    if (w.length >= 60) { const m = s / w.length, sd = Math.sqrt(Math.max(1e-12, s2 / w.length - m * m)); out.set(d, { x, z: (x - m) / sd }); }
    w.push(x); s += x; s2 += x * x;
    if (w.length > 250) { const y = w.shift(); s -= y; s2 -= y * y; }
  }
  return out;
}

function main() {
  const t0 = Date.now();
  const G = JSON.parse(fs.readFileSync(GRAPH, 'utf8'));
  const C = JSON.parse(fs.readFileSync(CHAINS, 'utf8'));
  const groups = { ...C.groups, ...(G.extraGroups || {}) };
  const I = loadIndia();
  const idays = I.days;
  const nextIdx = (d) => { let lo = 0, hi = idays.length - 1, a = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (idays[m] > d) { a = m; hi = m - 1; } else lo = m + 1; } return a; };
  const sameIdx = new Map(idays.map((d, i) => [d, i]));
  const groupEx = (g, i) => {
    if (i < 0 || i >= idays.length) return null;
    const d = idays[i], m = I.ret.get(d);
    if (g === 'MARKET') return I.mkt.get(d);
    const syms = groups[g]; if (!syms) return null;
    const rs = syms.map((s) => m.get(s)).filter((x) => x !== undefined);
    return rs.length ? mean(rs) - I.mkt.get(d) : null;
  };
  /* open → close of the India session: what is left after the 09:15 gap (research: US → India works mostly through the gap) */
  const mktOC = new Map(idays.map((d) => { const m = I.oc.get(d); let t = 0; for (const v of m.values()) t += v; return [d, m.size ? t / m.size : 0]; }));
  const groupOC = (g, i) => {
    if (i < 0 || i >= idays.length) return null;
    const d = idays[i], m = I.oc.get(d);
    if (g === 'MARKET') return mktOC.get(d);
    const syms = groups[g]; if (!syms) return null;
    const rs = syms.map((s) => m.get(s)).filter((x) => x !== undefined);
    return rs.length ? mean(rs) - mktOC.get(d) : null;
  };
  const worldCache = new Map();
  const W = (k) => { if (!worldCache.has(k)) { try { worldCache.set(k, loadWorld(k)); } catch (_) { worldCache.set(k, null); } } return worldCache.get(k); };
  const spx = new Map(W('SPX') || []);
  const peerEx = (k, d) => { const s = W(k); if (!s) return null; const m = moveOn(k, d); const b = spx.get(d); return m == null || b == null ? null : m - b; };
  const moveMaps = new Map();
  const moveOn = (k, d) => { if (!moveMaps.has(k)) moveMaps.set(k, new Map(W(k) || [])); return moveMaps.get(k).get(d) ?? null; };
  const isPeer = (k) => !!(G.globalPeers[k] || G.indiaAbroad[k]);
  const eraOf = (d) => { const e = G.eras.findIndex(([a, b]) => d >= a && d <= b); return e; };

  function measure(edge, mode) {
    const src = edge.from, dst = edge.to, sign = edge.sign;
    const pairs = [];   // { d, x, z, y }
    if (edge.kind === 'india-peer') {
      // India group move on D → US peer excess on the same date D
      for (let i = 250; i < idays.length; i++) {
        const d = idays[i], x = groupEx(src, i); if (x == null) continue;
        const y = isPeer(dst) || dst === 'EEM' ? peerEx(dst, d) : moveOn(dst, d); if (y == null) continue;   // abroad targets net of the S&P 500 (INDA/EEM overnight moves are mostly US beta)
        pairs.push({ d, x, y });
      }
      // z of the India move from its own past
      const zs = zScores(pairs.map((p) => [p.d, p.x]));
      pairs.forEach((p) => { const z = zs.get(p.d); p.z = z ? z.z : null; });
    } else {
      const ser = W(src); if (!ser) return { error: 'no data for ' + src };
      const zs = zScores(ser);
      for (const [d, x] of ser) {
        const z = zs.get(d); if (!z) continue;
        let y = null;
        if (edge.kind === 'track-peer') y = isPeer(dst) ? peerEx(dst, d) : moveOn(dst, d);
        else {
          const i = mode === 'same' ? (sameIdx.has(d) ? sameIdx.get(d) : -1) : nextIdx(d);
          if (i < 0) continue;
          y = groups[dst] || dst === 'MARKET' ? groupEx(dst, i) : null;
          if (y != null) { const oc = groupOC(dst, i); pairs.push({ d, x, z: z.z, y, oc }); }
          continue;
        }
        if (y == null) continue;
        pairs.push({ d, x, z: z.z, y });
      }
    }
    const sel = (zmin) => pairs.filter((p) => p.z != null && Math.abs(p.z) >= zmin);
    const stat = (list) => {
      if (!list.length) return { n: 0 };
      const adj = list.map((p) => Math.sign(p.x) * sign * p.y);
      return { n: list.length, hit: Math.round(100 * adj.filter((v) => v > 0).length / list.length), mean: r3(mean(adj) * 100), t: r3(tstat(adj)) };
    };
    const z1 = sel(1), z2 = sel(2);
    const ocStat = (list) => { const a = list.filter((p) => p.oc != null).map((p) => Math.sign(p.x) * sign * p.oc); return a.length ? { n: a.length, hit: Math.round(100 * a.filter((v) => v > 0).length / a.length), mean: r3(mean(a) * 100), t: r3(tstat(a)) } : null; };
    const eras = G.eras.map((_, e) => stat(z1.filter((p) => eraOf(p.d) === e)));
    const okEras = eras.filter((e) => e.n >= 20);
    const stable = okEras.length >= 2 && okEras.every((e) => e.hit > 50);
    return { from: src, to: dst, kind: edge.kind, mode: mode || null, sign, first: pairs[0] ? pairs[0].d : null, days: pairs.length,
      corr: r3(corr(pairs.map((p) => p.x), pairs.map((p) => p.y)) * (sign || 1)), z1: stat(z1), z2: stat(z2), z2AfterOpen: ocStat(z2), eras, stable,
      bigDays: z2.slice(-6).map((p) => ({ d: p.d, srcPct: r3(p.x * 100), dstPct: r3(p.y * 100) })) };
  }

  const edges = [];
  for (const e of G.edges) {
    if (ASIA.has(e.from) && (e.kind === 'track-india')) { edges.push(measure(e, 'same')); edges.push(measure(e, 'next')); }
    else edges.push(measure(e, e.kind === 'india-peer' ? null : 'next'));
  }
  // the impact-chains triggers too, from 2000 (direct track → India group), with the world-max names
  const MAP = { BZ_F: 'BRENT', INR_X: 'USDINR', _TNX: 'US10Y', DX_Y_NYB: 'DXY', HG_F: 'COPPER', ALI_F: 'ALUMINIUM', _HSI: 'HSI', GC_F: 'GOLD', SI_F: 'SILVER', NG_F: 'NATGAS', SB_F: 'SUGAR', _IXIC: 'NASDAQ', _SOX: 'SOX', XPH: 'XPH' };
  const seen = new Set(G.edges.map((e) => e.from + '>' + e.to));
  for (const ch of C.chains) {
    if (ch.trigger.all) continue;
    const src = MAP[ch.trigger.series]; if (!src) continue;
    const dir = ch.trigger.pctMax != null || ch.trigger.absMax != null ? -1 : 1;
    for (const [g, s] of ch.targets) {
      const k = src + '>' + g; if (seen.has(k)) continue; seen.add(k);
      edges.push({ ...measure({ from: src, to: g, kind: 'track-india', sign: s * dir }, ASIA.has(src) ? 'same' : 'next'), fromChain: ch.id });
    }
  }

  /* 2-hop: track → peer → India group. On days the track made a z ≥ 1.5 move: did the peer CONFIRM (moved the
     claimed way) or DIVERGE? India's next-session group excess (sign-adjusted) in each case. */
  const twoHop = [];
  for (const a of G.edges.filter((e) => e.kind === 'track-peer')) {
    for (const b of G.edges.filter((e) => e.kind === 'peer-india' && e.from === a.to)) {
      const ser = W(a.from); if (!ser) continue;
      const zs = zScores(ser), conf = [], div = [], all = [];
      for (const [d, x] of ser) {
        const z = zs.get(d); if (!z || Math.abs(z.z) < 1.5) continue;
        const pm = peerEx(a.to, d); const i = nextIdx(d); if (pm == null || i < 0) continue;
        const y = groupEx(b.to, i); if (y == null) continue;
        const dirIndia = Math.sign(x) * a.sign * b.sign;          // the way the chain says India should go
        const v = dirIndia * y;
        all.push(v);
        (Math.sign(pm) === Math.sign(x) * a.sign ? conf : div).push(v);
      }
      const st = (l) => ({ n: l.length, hit: l.length ? Math.round(100 * l.filter((v) => v > 0).length / l.length) : null, mean: r3(mean(l) * 100), t: r3(tstat(l)) });
      twoHop.push({ path: `${a.from} → ${a.to} → ${b.to}`, track: a.from, peer: a.to, group: b.to, all: st(all), confirmed: st(conf), diverged: st(div) });
    }
  }

  /* BIG EVENTS: India days the F&O market moved ≥ 3 %, and group days with |excess| ≥ 3 σ; for each, the tracks /
     peers that made a 2 σ move on the foreign close just before (the "chain that was active that night"). */
  const sources = Object.keys(G.tracks).concat(Object.keys(G.globalPeers), Object.keys(G.indiaAbroad));
  const zAll = new Map(sources.map((k) => { const s = W(k); return [k, s ? zScores(s) : new Map()]; }));
  const prevForeign = (i) => idays[i - 1] || null;     // foreign closes dated on/after India's previous session
  const activeBefore = (i) => {
    const from = prevForeign(i), to = idays[i]; if (!from) return [];
    const act = [];
    for (const k of sources) {
      for (const [d, z] of zAll.get(k)) { if (d >= from && d < to && Math.abs(z.z) >= 2) act.push({ src: k, d, pct: r3(z.x * 100), z: r3(z.z) }); }
    }
    return act.sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, 8);
  };
  const bigMarket = [];
  for (let i = 1; i < idays.length; i++) { const m = I.mkt.get(idays[i]); if (Math.abs(m) >= 0.03) bigMarket.push({ d: idays[i], pct: r3(m * 100), stocks: I.ret.get(idays[i]).size, before: activeBefore(i) }); }
  bigMarket.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  // per group: how often a big excess day was preceded by a big move in a source the graph links to it (vs base rate)
  const linkedSrc = (g) => {
    const s = new Set();
    for (const e of G.edges) if ((e.kind === 'peer-india' || e.kind === 'track-india' || e.kind === 'adr-india') && e.to === g) s.add(e.from);
    for (const e of G.edges) if (e.kind === 'track-peer' && G.edges.some((x) => x.kind === 'peer-india' && x.from === e.to && x.to === g)) s.add(e.from);
    for (const ed of edges) if (ed.to === g && ed.fromChain) s.add(ed.from);
    return [...s];
  };
  const bigGroups = [];
  for (const g of Object.keys(groups)) {
    const ex = []; for (let i = 1; i < idays.length; i++) { const v = groupEx(g, i); if (v != null) ex.push([idays[i], v, i]); }
    if (ex.length < 300) continue;
    const zs = zScores(ex.map((e) => [e[0], e[1]]));
    const big = ex.filter((e) => zs.get(e[0]) && Math.abs(zs.get(e[0]).z) >= 3);
    const srcs = linkedSrc(g);
    const hasLinked = (i) => { const from = prevForeign(i), to = idays[i]; if (!from) return false; return srcs.some((k) => { for (const [d, z] of zAll.get(k) || []) if (d >= from && d < to && Math.abs(z.z) >= 2) return true; return false; }); };
    const sample = ex.filter((_, j) => j % 7 === 0);
    const base = sample.length ? sample.filter((e) => hasLinked(e[2])).length / sample.length : null;
    const expl = big.length ? big.filter((e) => hasLinked(e[2])).length / big.length : null;
    bigGroups.push({ group: g, bigDays: big.length, linkedSources: srcs, linkedBeforeBig: expl == null ? null : Math.round(expl * 100), linkedBaseRate: base == null ? null : Math.round(base * 100),
      top: big.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 10).map((e) => ({ d: e[0], excessPct: r3(e[1] * 100), before: activeBefore(e[2]).slice(0, 4) })) });
  }

  const R = { generatedAt: new Date().toISOString(), india: { from: idays[0], to: idays[idays.length - 1], sessions: idays.length, ...I.stats },
    eras: G.eras, edges, twoHop, bigMarket: bigMarket.slice(0, 60), bigMarketCount: bigMarket.length, bigGroups, ms: Date.now() - t0 };
  const out = path.join(ROOT, 'outputs', 'chain-graph'); fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(R, null, 1));
  fs.writeFileSync(path.join(ROOT, 'public', 'chain-graph.json'), JSON.stringify(R));
  return R;
}

if (require.main === module) {
  const R = main();
  console.log(`chain graph: India ${R.india.from} → ${R.india.to} (${R.india.sessions} sessions, CA dropped ${R.india.caDropped}), ${R.edges.length} edges, ${R.twoHop.length} 2-hop paths, ${R.bigMarketCount} big market days, ${R.ms} ms`);
}
module.exports = { main, zScores, loadWorld, loadIndia, corr, tstat };
