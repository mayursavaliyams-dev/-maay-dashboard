'use strict';
/**
 * oneside/tracker.js — LIVE paper tracker per strategy (kit MASTER STEP 4 MVP-2; Claude chat 24-11 10:45).
 * INFO_ONLY paper bookkeeping: no order code, no broker call, no AI call. Reads held files only.
 *
 * Signals (config/strategies.json):
 *   oneside-ledger  data/continuous/<day>-alerts.jsonl rows type 'alert' of the lane (live scanner; sent or capped —
 *                   the signal is the same, the phone cap is delivery only)
 *   early915-result data/early915/<day>.jsonl last 'result' row → WATCH CALL / WATCH PUT (entry 09:30)
 *   combos          data/combos/<day>.jsonl rows {strategy, symbol, dir, closeT} (not written yet → n 0)
 * Trade (same for every strategy): entry = open of the first bar at/after the signal close; stock trend trade in the
 *   signal direction; stop = entry ∓ 0.5 × daily ATR (Wilder 14 from the day's early915 daily15); exit at the stop
 *   (gap through → the bar open) or at the 15:14 bar close (15:15); cost 0.06 % round trip. One trade per
 *   symbol per strategy per day (the first signal). R = net move / (0.5 ATR).
 * Option result (when the opt1m store holds the contract): ATM CE (up) / PE (down) of the day's expiry month,
 *   bought at the same minute's open, sold at the stock exit minute's close, 1 % cost. Else null (not estimated here).
 * Random: per trade, the same stock-day and direction with a random entry minute inside the strategy window;
 *   200 sims (seeded) → randomPct = percentile of the real PF among sim PFs (K.stats.percentile).
 * Output per day: data/edge/tracker/<day>.json. summary() → StrategyRow[] for /api/edge/strategies.
 */
const fs = require('fs');
const path = require('path');
const K = require('../vendor/oneside-kit');
const sw = require('../safe-write');

const MIN = 60e3;
const MIN_LIVE_DAYS = 20;   // ORDER-1715 (b): live trading days before any WORKING label
const IST = 330 * MIN;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const hhmm = (t) => { const d = new Date(t + IST); return d.getUTCHours() * 100 + d.getUTCMinutes(); };
const istMs = (day, h, m) => Date.parse(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const r4 = (x) => (isNum(x) ? Math.round(x * 1e4) / 1e4 : null);

function readJsonl(f) {
  let txt;
  try { txt = fs.readFileSync(f, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const out = [];
  for (const l of txt.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch (e) { out.tornLines = (out.tornLines || 0) + 1; /* torn last line skipped, counted */ } }
  return out;
}

function loadConfig(file) {
  const c = sw.readJsonSync(file, { fallback: null });
  if (!c || !Array.isArray(c.strategies) || !c.trade) throw new Error(`tracker: bad strategies config ${file}`);
  return c;
}

/** signals of one strategy on one day → [{ symbol, dir, closeT }] (first per symbol) */
function signalsFor(day, strat, p, lv) {
  const s = strat.signal || {};
  let xs = [];
  if (s.source === 'oneside-ledger') {
    xs = readJsonl(path.join(p.contDir, `${day}-alerts.jsonl`)).filter((a) => a.type === 'alert' && (s.anyLane || a.lane === s.lane) && (a.dir === 1 || a.dir === -1) && isNum(a.closeT) && (!s.state || a.state === s.state) && (!isNum(s.minRel) || (isNum(a.relVolume) && a.relVolume >= s.minRel)) && (!isNum(s.hhmmFrom) || a.closeHHMM >= s.hhmmFrom) && (!isNum(s.hhmmTo) || a.closeHHMM < s.hhmmTo))
      .map((a) => ({ symbol: a.symbol, dir: a.dir, closeT: a.closeT }));
  } else if (s.source === 'early915-result') {
    const res = readJsonl(path.join(p.early915Dir, `${day}.jsonl`)).filter((r) => r.type === 'result').pop();
    xs = ((res && res.rows) || []).filter((r) => r.result === 'WATCH CALL' || r.result === 'WATCH PUT')
      .map((r) => ({ symbol: r.symbol, dir: r.result === 'WATCH CALL' ? 1 : -1, closeT: istMs(day, 9, 30) }));
  } else if (s.source === 'combos') {
    xs = readJsonl(path.join(p.combosDir, `${day}.jsonl`)).filter((r) => r.strategy === s.id && (r.dir === 1 || r.dir === -1) && isNum(r.closeT))
      .map((r) => ({ symbol: r.symbol, dir: r.dir, closeT: r.closeT }));
  } else if (s.source === 'random') {
    /* RANDOM baseline (order 1140b): seeded, one random minute + side per stock inside [from,to) (deviation: 1 draw, not 3 — one trade per symbol per day) */
    const rows = (lv && lv.rows) || {};
    const rnd = K.stats.rng((s.seed || 1) + (Number(day.replace(/-/g, '')) % 100000));
    const m0 = Math.floor((s.hhmmFrom || 930) / 100) * 60 + ((s.hhmmFrom || 930) % 100), m1 = Math.floor((s.hhmmTo || 1100) / 100) * 60 + ((s.hhmmTo || 1100) % 100);
    for (const sym of Object.keys(rows).sort()) {
      const m = m0 + Math.floor(rnd() * (m1 - m0)), dir = rnd() < 0.5 ? -1 : 1;
      xs.push({ symbol: sym, dir, closeT: istMs(day, Math.floor(m / 60), m % 60) });
    }
  } else if (s.source === 'nifty-sign') {
    /* E20_NIFTY (order 1140b): NIFTY 09:15 open -> 09:45 close (last bar 09:44) sign = side for every stock, entry at hhmmFrom (default 15:00) */
    const nb = ((p.storeRoot && lv && lv.rows) ? new (require('./store').Store)(p.storeRoot).readDay('NIFTY', day) : null) || [];
    const w = nb.filter((b) => hhmm(b.t) >= 915 && hhmm(b.t) < 945);
    if (w.length >= 25 && isNum(w[0].o) && isNum(w[w.length - 1].c) && w[w.length - 1].c !== w[0].o) {
      const dir = w[w.length - 1].c > w[0].o ? 1 : -1, h = s.hhmmFrom || 1500;
      for (const sym of Object.keys(lv.rows).sort()) xs.push({ symbol: sym, dir, closeT: istMs(day, Math.floor(h / 100), h % 100) });
    }
  } else if (s.source === 'orb' || s.source === 'noise') {
    /* E18_ORB / E19_NOISE (order 1635): rv5 top-20 opening-range breakout; noise-area breakout. Held 1-min store only.
       Deviation (documented): exits use the common 0.5 ATR stop / 15:15 time exit, not the OR-side / band-return exit. */
    const store = new (require('./store').Store)(p.storeRoot);
    const syms = Object.keys((lv && lv.rows) || {}).sort();
    const win = (bars, a, b) => bars.filter((x) => hhmm(x.t) >= a && hhmm(x.t) <= b);
    if (s.source === 'orb') {
      const cand = [];
      for (const sym of syms) {
        const b = store.readDay(sym, day); if (!b) continue;
        const w = win(b, 915, 919); if (w.length < 5) continue;
        const pri = store.priorSessions(sym, day, 14).map((d) => win(d, 915, 919).reduce((a, x) => a + (x.v || 0), 0)).filter((v) => v > 0);
        if (pri.length < 5) continue;
        const rv5 = w.reduce((a, x) => a + (x.v || 0), 0) / (pri.reduce((a, v) => a + v, 0) / pri.length);
        cand.push({ sym, b, rv5, hi: Math.max(...w.map((x) => x.h)), lo: Math.min(...w.map((x) => x.l)) });
      }
      cand.sort((a, c) => c.rv5 - a.rv5 || (a.sym < c.sym ? -1 : 1));
      for (const c of cand.slice(0, s.top || 20)) {
        const hit = c.b.find((x) => hhmm(x.t) >= 920 && hhmm(x.t) <= 1029 && (x.c > c.hi || x.c < c.lo));
        if (hit) xs.push({ symbol: c.sym, dir: hit.c > c.hi ? 1 : -1, closeT: hit.t + MIN });
      }
    } else {
      for (const sym of syms) {
        const b = store.readDay(sym, day); if (!b || b.length < 40 || !(b[0].o > 0)) continue;
        const pri = store.priorSessions(sym, day, 14).filter((d) => d[0] && d[0].o > 0);
        if (pri.length < 5) continue;
        for (let i = 30; i < b.length; i++) {
          const h = hhmm(b[i].t); if (h < 945) continue; if (h > 1430) break;
          const ds = pri.filter((d) => d[i] && d[i].c > 0).map((d) => Math.abs(d[i].c / d[0].o - 1));
          if (ds.length < 5) continue;
          const band = ds.reduce((a, v) => a + v, 0) / ds.length, mv = b[i].c / b[0].o - 1;
          if (Math.abs(mv) > band) { xs.push({ symbol: sym, dir: mv > 0 ? 1 : -1, closeT: b[i].t + MIN }); break; }
        }
      }
    }
  } else if (s.source === 'list') xs =(p.signals && p.signals[strat.id]) || [];
  const seen = new Set();
  return xs.sort((a, b) => a.closeT - b.closeT).filter((x) => { const k = String(x.symbol).toUpperCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}

/** one stock trend trade on the day's 1-min bars */
function simulate(bars, { dir, entryT, atr, cfg }) {
  if (!isNum(atr) || atr <= 0 || !bars || !bars.length) return null;
  const exitT = (() => { const h = Math.floor(cfg.exitHHMM / 100), m = cfg.exitHHMM % 100; return h * 60 + m - 1; })(); // bar that closes at exit time
  const i0 = bars.findIndex((b) => b.t >= entryT);
  if (i0 < 0) return null;
  const e = bars[i0];
  const minOf = (t) => { const x = hhmm(t); return Math.floor(x / 100) * 60 + (x % 100); };
  if (minOf(e.t) > exitT) return null;
  const entry = e.o, stop = entry - dir * cfg.stopDailyATR * atr;
  let exit = null, xt = null, why = null;
  for (let i = i0; i < bars.length; i++) {
    const b = bars[i];
    if (minOf(b.t) > exitT) break;
    const hit = dir > 0 ? b.l <= stop : b.h >= stop;
    if (hit) { exit = i === i0 ? stop : (dir > 0 ? Math.min(b.o, stop) : Math.max(b.o, stop)); xt = b.t; why = 'STOP'; break; }
    exit = b.c; xt = b.t; why = 'TIME';
  }
  if (!isNum(exit)) return null;
  const gross = ((exit - entry) * dir / entry) * 100;
  const net = gross - cfg.costPct;
  return { entryT: e.t, entry, stop: r4(stop), exitT: xt, exit, why, pnlPct: r4(net), R: r4((net / 100) * entry / (cfg.stopDailyATR * atr)) };
}

/** ATM option of the move side from the opt1m store; null when the contract was not streamed */
function optionResult(p, day, sym, dir, expiry, spot, entryT, exitT, cfg) {
  if (!expiry || !isNum(spot)) return null;
  const dirP = path.join(p.storeRoot, 'opt1m', day);
  let files;
  try { files = fs.readdirSync(dirP); } catch (_) { return null; }
  const ex = new Date(expiry + 'T00:00:00Z');
  const pre = `${sym}${String(ex.getUTCFullYear()).slice(2)}${MON[ex.getUTCMonth()]}`, type = dir > 0 ? 'CE' : 'PE';
  const cands = files.filter((f) => f.startsWith(pre) && f.endsWith(`${type}.json`))
    .map((f) => ({ f, k: Number(f.slice(pre.length, -(type.length + 5))) })).filter((x) => isNum(x.k));
  if (!cands.length) return null;
  const atm = cands.reduce((a, b) => (Math.abs(b.k - spot) < Math.abs(a.k - spot) ? b : a));
  const ob = sw.readJsonSync(path.join(dirP, atm.f), { fallback: null });
  if (!Array.isArray(ob) || !ob.length) return null;
  const a = ob.find((b) => b.t >= entryT && b.t <= exitT);
  const z = [...ob].reverse().find((b) => b.t <= exitT && b.t >= entryT);
  if (!a || !z || !(a.o > 0)) return null;
  return { name: atm.f.slice(0, -5), entry: a.o, exit: z.c, pnlPct: r4(((z.c / a.o) - 1) * 100 - cfg.optionCostPct), source: 'opt1m' };
}

/** build one day: real trades + random sims per strategy */
function buildDay(day, p, cfgArg) {
  const cfg = cfgArg || loadConfig(p.configFile);
  const T = cfg.trade;
  const lv = sw.readJsonSync(path.join(p.early915Dir, `levels-${day}.json`), { fallback: null });
  const { Store } = require('./store');
  const store = new Store(p.storeRoot);
  const barsOf = new Map();
  const bars = (s) => { if (!barsOf.has(s)) barsOf.set(s, store.readDay(s, day) || null); return barsOf.get(s); };
  const atrOf = (s) => { const r = lv && lv.rows && lv.rows[s]; return r && Array.isArray(r.daily15) && r.daily15.length >= 15 ? K.atrWilder(r.daily15, 14) : null; };
  const out = { v: 1, day, builtAt: new Date().toISOString(), kitVersion: K.VERSION, levels: !!lv, strategies: {} };
  for (const st of cfg.strategies) {
    const sig = signalsFor(day, st, p, lv);
    const trades = [], missing = [];
    for (const x of sig) {
      const sym = String(x.symbol).toUpperCase(), b = bars(sym), atr = atrOf(sym);
      if (!b) { missing.push({ symbol: sym, why: 'no 1-min bars in the store' }); continue; }
      if (!isNum(atr)) { missing.push({ symbol: sym, why: 'daily ATR missing (levels)' }); continue; }
      const tr = simulate(b, { dir: x.dir, entryT: x.closeT, atr, cfg: T });
      if (!tr) { missing.push({ symbol: sym, why: 'no entry bar before 15:15' }); continue; }
      const exp = lv && lv.rows && lv.rows[sym] ? lv.rows[sym].expiry : null;
      trades.push({ symbol: sym, dir: x.dir, signalT: x.closeT, ...tr, option: optionResult(p, day, sym, x.dir, exp, tr.entry, tr.entryT, tr.exitT, T) });
    }
    /* random baseline: same stock-day + direction, random entry minute in the strategy window */
    const rnd = K.stats.rng((T.randomSeed || 1) + Number(day.replace(/-/g, '')) % 100000 + st.id.length);
    const [w0, w1] = st.randomWindow || [930, 1500];
    const m0 = Math.floor(w0 / 100) * 60 + (w0 % 100), m1 = Math.floor(w1 / 100) * 60 + (w1 % 100);
    const sims = [];
    if (trades.length) {
      for (let k = 0; k < (T.randomSims || 200); k++) {
        const row = [];
        for (const tr of trades) {
          const m = m0 + Math.floor(rnd() * (m1 - m0 + 1));
          const r = simulate(bars(tr.symbol), { dir: tr.dir, entryT: istMs(day, Math.floor(m / 60), m % 60), atr: atrOf(tr.symbol), cfg: T });
          if (r) row.push(r.pnlPct);
        }
        sims.push(row);
      }
    }
    out.strategies[st.id] = { signals: sig.length, trades, missing, sims };
  }
  return out;
}

function saveDay(p, o) {
  fs.mkdirSync(p.outDir, { recursive: true });
  sw.writeFileAtomicSync(path.join(p.outDir, `${o.day}.json`), JSON.stringify(o));
}

function perf(days, id, s3) {
  const tr = days.flatMap((d) => ((d.strategies[id] || {}).trades || []));
  const pn = tr.map((t) => t.pnlPct);
  if (!pn.length) return { n: 0, winPct: null, pfAfterCosts: null, avgR: null, maxDD: null, randomPct: null, option: { n: 0, avgPct: null, winPct: null } };
  const pf = K.stats.profitFactor(pn);
  /* random: sim k of every day joined → one PF per k */
  const simsBy = days.map((d) => ((d.strategies[id] || {}).sims || []));
  const nk = Math.min(...simsBy.filter((s) => s.length).map((s) => s.length));
  const simPF = [];
  for (let k = 0; isFinite(nk) && k < nk; k++) { const v = K.stats.profitFactor(simsBy.flatMap((s) => s[k] || [])); if (v !== null) simPF.push(v === Infinity ? 1e9 : v); }
  const op = tr.map((t) => t.option).filter((o) => o && isNum(o.pnlPct)).map((o) => o.pnlPct);
  return {
    n: pn.length, winPct: Math.round((1000 * pn.filter((x) => x > 0).length) / pn.length) / 10,
    pfAfterCosts: pf === null || pf === Infinity ? null : Math.round(pf * 100) / 100,
    ...(pf === Infinity ? { pfNoLosses: true } : {}),   // every trade won: PF has no finite value (JSON null), the label sees Infinity
    avgR: Math.round((tr.reduce((a, t) => a + t.R, 0) / tr.length) * 100) / 100,
    maxDD: Math.round(K.stats.maxDrawdown(pn) * 100) / 100,
    randomPct: simPF.length && pf !== null ? Math.round(K.stats.percentile(pf === Infinity ? 1e9 : pf, simPF) * 10) / 10 : null,
    option: { n: op.length, avgPct: op.length ? Math.round((op.reduce((a, b) => a + b, 0) / op.length) * 100) / 100 : null,
      winPct: op.length ? Math.round((1000 * op.filter((x) => x > 0).length) / op.length) / 10 : null },
  };
}

/** StrategyRow[] (API.yaml) from the saved day files: today = newest day, d5 / d20 = newest 5 / 20 tracked days */
function summary(p, cfgArg) {
  const cfg = cfgArg || loadConfig(p.configFile);
  let files = [];
  try { files = fs.readdirSync(p.outDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort(); } catch (_) { files = []; }
  const days = files.slice(-20).map((f) => sw.readJsonSync(path.join(p.outDir, f), { fallback: null })).filter((d) => d && d.strategies);
  const last = days.slice(-1), d5 = days.slice(-5);
  return cfg.strategies.map((s) => {
    const live = { today: perf(last, s.id), d5: perf(d5, s.id), d20: perf(days, s.id) };
    const kitLabel = K.stats.strategyLabel({ n20: live.d20.n, pf20: live.d20.pfNoLosses ? Infinity : live.d20.pfAfterCosts, randomPct: live.d20.randomPct, s3Status: s.s3Status });
    /* ORDER-20261124-1715 (b): WORKING needs BOTH ≥ MIN_LIVE_DAYS live trading days AND the kit rule (n ≥ 30, PF ≥ 1.3,
       random pct ≥ 95, S3 PROMISING). Fewer days → HOT-UNPROVEN (never a manual override). */
    const label = kitLabel === 'WORKING' && days.length < MIN_LIVE_DAYS ? 'HOT-UNPROVEN' : kitLabel;
    const why = live.d20.n === 0
      ? `no live paper trades yet (${days.length} tracked day${days.length === 1 ? '' : 's'}${s.signal && s.signal.source === 'combos' ? '; combo signals not logged yet' : ''}); S3: ${s.s3Status}`
      : `20d live n ${live.d20.n}, PF ${live.d20.pfAfterCosts ?? '—'}, random pct ${live.d20.randomPct ?? '—'}; S3: ${s.s3Status}${label === 'WORKING' ? '' : ` (WORKING needs ≥ ${MIN_LIVE_DAYS} live days [${days.length}], n ≥ 30, PF ≥ 1.3, random ≥ 95 and S3 PROMISING)`}`;
    return { id: s.id, description: s.description, label, why, s3Status: s.s3Status, live,
      info: !!s.info, trackedDays: days.map((d) => d.day), asOf: days.length ? days[days.length - 1].builtAt : null };
  });
}


/** ORDER-20261125-1140b: daily scoreboard — per strategy over the newest <days> tracker day files (paper, INFO_ONLY).
    Writes data/scoreboard/<newest day>.json when p.scoreboardDir is set. */
function scoreboard(p, cfgArg, daysArg) {
  const cfg = cfgArg || loadConfig(p.configFile);
  const want = Number(daysArg) === 20 ? 20 : 1;
  let files = [];
  try { files = fs.readdirSync(p.outDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort(); } catch (_) { files = []; }
  const days = files.slice(-want).map((f) => sw.readJsonSync(path.join(p.outDir, f), { fallback: null })).filter((d) => d && d.strategies);
  const rows = cfg.strategies.map((s) => {
    const tr = days.flatMap((d) => ((d.strategies[s.id] || {}).trades || []));
    const pn = tr.map((t) => t.pnlPct);
    const pf = pn.length ? K.stats.profitFactor(pn) : null;
    return { id: s.id, n: tr.length, up: tr.filter((t) => t.dir > 0).length, down: tr.filter((t) => t.dir < 0).length,
      winPct: tr.length ? Math.round((1000 * pn.filter((x) => x > 0).length) / tr.length) / 10 : null,
      avgR: tr.length ? Math.round((tr.reduce((a, t) => a + t.R, 0) / tr.length) * 100) / 100 : null,
      pf: pf === null || pf === Infinity ? null : Math.round(pf * 100) / 100, ...(pf === Infinity ? { pfNoLosses: true } : {}),
      rolling20: days.map((d) => { const t = ((d.strategies[s.id] || {}).trades || []).map((x) => x.pnlPct); const f = t.length ? K.stats.profitFactor(t) : null; return { date: d.day, pf: f === null || f === Infinity ? null : Math.round(f * 100) / 100, n: t.length }; }),
      s3Status: s.s3Status, info: !!s.info };
  });
  const out = { v: 1, days: days.length, dayList: days.map((d) => d.day), rows, note: 'paper, INFO_ONLY, after costs; generators E18/E19/E20/RANDOM not built yet' };
  if (p.scoreboardDir && days.length && want === 1) { fs.mkdirSync(p.scoreboardDir, { recursive: true }); sw.writeFileAtomicSync(path.join(p.scoreboardDir, days[days.length - 1].day + '.json'), JSON.stringify(out)); }
  return out;
}

module.exports = { scoreboard, MIN_LIVE_DAYS, loadConfig, signalsFor, simulate, optionResult, buildDay, saveDay, summary, perf };
