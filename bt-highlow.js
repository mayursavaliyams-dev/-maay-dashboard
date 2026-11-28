#!/usr/bin/env node
'use strict';
/**
 * bt-highlow.js — HIGH-LOW ZONES on REAL option premiums (owner's high-low spec STEP 3; docs/222). Paper / research
 * only: no order code, no broker call — every series is read from the Phase 4 cache (bt-data/phase4/cache, docs/218).
 *
 *   node bt-highlow.js run [--jobs 6] [--only NIFTY,RELIANCE] [--force]
 *   node bt-highlow.js report
 *
 * REUSED, NOT COPIED: bt-phase4-data.js (spot, rollingoption, expiry, lot, spreads, events), bt-phase4-sim.js (fills,
 * exits, charges.js costs, Wilson, PF, drawdown), bt-phase4.js (5-min aggregation, B0 seeding, the decision rule,
 * folds, the Black-Scholes fill of missing candles), bt-phase4-run.js (family statistics, B0 statistics),
 * highlow-zones.js (the rule), iv-oi-ema.js (the live gates), reversal-engine.js (the live market filter).
 *
 * PRE-REGISTERED (docs/222 §2, written before the run):
 *   window      simulated = the three out-of-sample test folds of docs/218: 2026-04-10 → 2026-10-09. Nothing is fitted,
 *               so the train months (6) only define the folds; every number in the decision is out-of-sample.
 *   coverage    the docs/218 rule over 2026-03-10 → 2026-10-09 (< 80 % covered sessions → excluded).
 *   HL          the decision family: confirmed signal AND every gate PASS → Side CALL / PUT; trades the ATM leg
 *               (OTM1 = breakdown). Decision: PAPER ON = PF ≥ 1.3 AND n ≥ 30 AND beats B0 (PF and ₹/trade) AND ≥ 30
 *               underlying-days; else INFO ONLY.
 *   HLC         context only (never a decision): every confirmed signal inside the entry window, gates NOT applied —
 *               "do the zones themselves carry an edge?"
 *   B0          per trade 20 seeded coin flips of the SIDE (seed 222), same entry candle, same moneyness, same exits.
 *   IV history  the 15:00 ATM IV of prior days; stocks from 2026-03-10 only (the cache the docs/218 run used), so a
 *               fetch of older months that lands during this run cannot change it.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const DATA = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-data.js');
const SIM = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-sim.js');
const H = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4.js');
const HL = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/highlow-zones.js');
const OUT = path.join(ROOT, 'bt-data', 'highlow');
const OUTD = process.env.HIGHLOW_OUT || path.join(OUT, 'out');
const IST = 330 * 60000;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minOf = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const hhmm = (s) => Number(String(s).slice(0, 2)) * 60 + Number(String(s).slice(3, 5));
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r3 = (v) => (isNum(v) ? Math.round(v * 1000) / 1000 : null);

const STUDY = Object.freeze({
  from: '2026-04-10', to: '2026-10-09', covFrom: '2026-03-10', stockIvFrom: '2026-03-10',
  folds: H.STUDY.folds, minCoverage: 0.80, b0Draws: 20, b0Seed: 222, minN: 30, minPf: 1.3, minClusters: 30,
});

let L = null;
function live() {
  if (L) return L;
  const IOE = require(path.join(ROOT, 'iv-oi-ema.js'));
  const RE = require(path.join(ROOT, 'reversal-engine.js'));
  const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
  L = { IOE, RE, I, cfg: HL.loadConfig(), ocfg: HL.optionSystem(), C: RE.conf() };
  return L;
}
/** 15-min market context (NIFTY, or an index itself) for reversal-engine.marketState */
function marketContext(sym) {
  const { RE, C } = live();
  const spot = DATA.loadSpot1m(sym);
  const all = []; for (const d of [...spot.keys()].sort()) for (const r of spot.get(d)) all.push(r);
  const b15 = H.agg(all, C.candles.confirm_tf).map((b) => ({ ...b, day: ymd(b.t) }));
  return RE.prepareMarket(null, C, null, sym, b15);
}

function processUnderlying(sym, NIFTYM) {
  const { IOE, RE, I, cfg, ocfg, C } = live();
  const isIndex = DATA.INDICES.includes(sym);
  const t0 = Date.now();
  const spot = DATA.loadSpot1m(sym);
  const opt = DATA.loadOptions(sym);
  const covDays = DATA.tradingDays().filter((d) => d >= STUDY.covFrom && d <= STUDY.to);
  const covered = covDays.filter((d) => {
    const s = spot.get(d), D = opt.days.get(d); if (!s || s.length < 300 || !D) return false;
    let ce = 0, pe = 0; for (const [t, k] of D.atm) { const c = D.legs.get(`CE|${k}`), p = D.legs.get(`PE|${k}`); if (c && c.some((b) => b.t === t)) ce++; if (p && p.some((b) => b.t === t)) pe++; }
    return ce >= 40 && pe >= 40;
  });
  const coverage = { sym, kind: isIndex ? 'index' : 'stock', sessions: covDays.length, covered: covered.length, pct: covDays.length ? covered.length / covDays.length : 0 };
  const out = { sym, coverage, trades: [], b0: [], events: { signal: 0, broken: 0, brokenCovering: 0, failed: {}, hlSide: 0, wait: {} }, avail: { signals: 0, writersNull: 0, volumeNull: 0, marketNull: 0, byFold: {} }, skips: {}, ms: 0 };
  const skip = (k) => { out.skips[k] = (out.skips[k] || 0) + 1; };
  if (coverage.pct < STUDY.minCoverage) { out.excluded = true; out.ms = Date.now() - t0; return out; }
  const covSet = new Set(covered);

  /* daily ATM IV history (15:00 candle), prior days only at use */
  const ivHist = [];
  for (const d of [...opt.days.keys()].sort()) {
    if (!isIndex && d < STUDY.stockIvFrom) continue;
    const D = opt.days.get(d); const t1500 = dayStart(d) + 900 * 60e3; const k = D.atm.get(t1500); if (!isNum(k)) continue;
    const c = (D.legs.get(`CE|${k}`) || []).find((b) => b.t === t1500), p = (D.legs.get(`PE|${k}`) || []).find((b) => b.t === t1500);
    const ce = c && c.iv > 0 ? c.iv : null, pe = p && p.iv > 0 ? p.iv : null;
    ivHist.push({ date: d, iv: ce && pe ? (ce + pe) / 2 : (ce || pe || null), ce, pe, straddle: c && p ? c.c + p.c : null });
  }
  /* underlying 5-/15-min series across days; trail = EMA21 / Supertrend(10,3) on the 5-min (option_trade.trail) */
  const allRows = []; for (const d of [...spot.keys()].sort()) for (const r of spot.get(d)) allRows.push(r);
  const u5 = H.agg(allRows, 5).map((b) => ({ ...b, day: ymd(b.t) }));
  const u5i = new Map(u5.map((b, i) => [b.t, i]));
  const u15 = H.agg(allRows, 15);
  const ema21 = I.ema(u5.map((b) => b.c), ocfg.ema.slow, ocfg.ema.seed);
  const st = I.supertrend(u5.map((b) => ({ h: b.h, l: b.l, c: b.c })), ocfg.indicators.supertrend_period, ocfg.indicators.supertrend_mult);
  const trailFor = (type) => (bar) => {
    const i = u5i.get(bar.t); if (i === undefined) return false;
    const c = u5[i].c, e = ema21[i], d = st.dir[i];
    return (isNum(e) ? (type === 'CE' ? c < e : c > e) : false) || (d ? (type === 'CE' ? d === 'DOWN' : d === 'UP') : false);
  };
  const M = isIndex ? marketContext(sym) : NIFTYM;
  const idxDaily = isIndex ? DATA.dailyBefore(sym, '2099-01-01', spot) : null;
  const days = DATA.tradingDays().filter((d) => d >= STUDY.from && d <= STUDY.to && !DATA.MUHURAT.has(d));

  for (const D of days) {
    const Dopt = opt.days.get(D), rowsD = spot.get(D);
    if (!covSet.has(D) || !Dopt || !rowsD) { skip('session not covered'); continue; }
    const ex = DATA.expiryOn(sym, D), lt = DATA.lotOn(sym, D);
    const expiry = ex.expiry, lot = lt.lot;
    if (!expiry) { skip('expiry unknown'); continue; }
    if (!(lot > 0)) { skip('lot unknown'); continue; }
    const sessionsLeft = DATA.sessionsTo(D, expiry);
    const calDte = Math.round((Date.parse(expiry) - Date.parse(D)) / 86400e3);
    const daily = isIndex ? idxDaily.filter((r) => r.day < D) : DATA.dailyBefore(sym, D);
    const atrDaily = IOE.atrWilder(daily.slice(-60).map((r) => ({ h: r.high, l: r.low, c: r.close })), cfg.atr_period);
    if (!(atrDaily > 0)) { skip('daily ATR unknown'); continue; }
    const i0 = u5.findIndex((b) => b.day === D); if (i0 < 0) { skip('no 5-min bars'); continue; }
    let i1 = i0; while (i1 + 1 < u5.length && u5[i1 + 1].day === D) i1++;
    const bars5 = u5.slice(Math.max(0, i0 - cfg.vol_avg - 5), i1 + 1);
    let eod = null;
    if (!isIndex) { const p = DATA.prevDayOi(sym, D); if (p && p.expiry === expiry) eod = p.strikes; }
    const strikes = Dopt.strikes;
    let step = null; for (let i = 1; i < strikes.length; i++) { const d = strikes[i] - strikes[i - 1]; if (d > 0 && (step === null || d < step)) step = d; }
    const inp = { sym, day: D, isIndex, bars5, rows1m: rowsD, daily, atrDaily, legs: Dopt.legs, strikes, eod, lot, market: (ms) => RE.marketState(M, ms, D, C) };
    let scan;
    try { scan = HL.scanDay(inp, cfg, ocfg); } catch (e) { skip(`scanDay threw: ${String(e.message).slice(0, 80)}`); continue; }
    const u5day = new Map(u5.slice(i0, i1 + 1).map((b) => [b.t, b]));
    const atmAt = (t) => { const k = Dopt.atm.get(t - 5 * 60e3); if (isNum(k)) return k; const s = H.spotAt(rowsD, t); if (!isNum(s) || !strikes.length) return null; return strikes.reduce((a, k2) => (Math.abs(k2 - s) < Math.abs(a - s) ? k2 : a), strikes[0]); };
    const otmSteps = (type, k, t) => { const a = atmAt(t); if (!isNum(a) || !step) return 0; return Math.round((type === 'CE' ? k - a : a - k) / step); };
    const evDays = isIndex ? Infinity : DATA.eventDays(sym, D);
    const simCache = new Map();
    const trade = (family, type, k, t, extra) => {
      const ck = `${type}|${k}|${t}`;
      if (!simCache.has(ck)) {
        const legBars = Dopt.legs.get(`${type}|${k}`) || [];
        const sig = H.barEndingAt(legBars, t);
        if (!sig || !(sig.c > 0)) simCache.set(ck, { skipped: `no candle of ${type} ${k} ending at the signal` });
        else if (!(sig.v > 0)) simCache.set(ck, { skipped: 'signal candle not traded (stale price)' });
        else {
          const p = H.pathWithModel(legBars, sig, type, k, expiry, u5day, IOE, ocfg);
          const sp = DATA.spreadPct(sym, { otmSteps: otmSteps(type, k, t), calendarDte: calDte, tradingDte: sessionsLeft });
          const a = { ref: sig.c, half: sp.pct / 200, tick: 0.05, slipTicks: ocfg.option_trade.slippage_ticks, lot, capital: ocfg.option_trade.capital_per_trade,
            cfg: { slPct: ocfg.option_trade.sl_pct, targetPct: ocfg.option_trade.target_pct, partialPct: ocfg.option_trade.partial_book_pct, partialQtyPct: ocfg.option_trade.partial_book_qty_pct, squareOffMin: hhmm(ocfg.session.square_off), tfMin: 5 },
            trail: trailFor(type), entryMs: t };
          const r = SIM.simulate({ ...a, path: p.path });
          const rc = SIM.simulate({ ...a, path: p.path.map((b) => ({ ...b, o: b.c, h: b.c, l: b.c })) });
          simCache.set(ck, { sim: r, closeOnly: rc.skipped ? null : { netRs: rc.netRs }, modelledBars: p.modelled, spreadPct: r2(sp.pct), moneyness: otmSteps(type, k, t) });
        }
      }
      const c = simCache.get(ck);
      if (c.skipped) { skip(`${family}: ${c.skipped}`); return null; }
      return { sym, kind: isIndex ? 'index' : 'stock', day: D, t, hm: hm(minOf(t)), expiry, sessionsLeft, lot, family, type, strike: k, ...c, ...extra };
    };
    const addTrade = (family, type, k, t, extra, ak) => {
      const tr = trade(family, type, k, t, extra); if (!tr) return;
      const slimSim = (s) => ({ ...s, legs: s.legs.map((l) => [l.lots, l.ref, l.px, l.why, l.t]) });
      out.trades.push({ ...tr, sim: slimSim(tr.sim) });
      const sides = H.b0Sides(`${family}|${sym}|${D}|${minOf(t)}|${k}`, STUDY.b0Draws, STUDY.b0Seed);
      const alt = { [type]: tr };
      for (const sd of sides) {
        if (!(sd in alt)) { const k2 = isNum(ak) && step ? (sd === 'CE' ? ak + tr.moneyness * step : ak - tr.moneyness * step) : null; alt[sd] = isNum(k2) ? trade(`B0:${family}`, sd, k2, t, {}) : null; }
        const b = alt[sd];
        out.b0.push({ family, sym, day: D, t, side: sd, kind: tr.kind, netRs: b && b.sim && !b.sim.skipped ? b.sim.netRs : null, closeNetRs: b && b.closeOnly ? b.closeOnly.netRs : null, skipped: b ? (b.sim ? b.sim.skipped : null) : 'no contract' });
      }
    };

    for (const ev of scan.events) {
      if (ev.kind === 'broken') { out.events.broken++; if (ev.covering) out.events.brokenCovering++; continue; }
      if (ev.kind === 'failed') { const k = String(ev.why).split(';')[0].replace(/[\d.]+/g, '#'); out.events.failed[k] = (out.events.failed[k] || 0) + 1; continue; }
      if (ev.kind !== 'signal') continue;
      const t = ev.t, m = minOf(t);
      out.events.signal++;
      const fold = H.foldOf(D);
      out.avail.signals++; if (ev.checks.writers.ok === null) out.avail.writersNull++; if (ev.checks.volume.ok === null) out.avail.volumeNull++; if (ev.checks.market.ok === null) out.avail.marketNull++;
      const bf = out.avail.byFold[fold] || (out.avail.byFold[fold] = { signals: 0, writersNull: 0 }); bf.signals++; if (ev.checks.writers.ok === null) bf.writersNull++;
      const type = ev.side === 'CALL' ? 'CE' : 'PE';
      const ak = atmAt(t); if (!isNum(ak)) { skip('ATM unknown'); continue; }
      const otm1 = isNum(step) ? (type === 'CE' ? ak + step : ak - step) : null;
      /* the option context of the ATM leg at the decision (what live would read at B's close) */
      const legBars = Dopt.legs.get(`${type}|${ak}`) || [];
      const sigBar = H.barEndingAt(legBars, t);
      const T = IOE.yearsToExpiry(t, expiry, ocfg);
      const g = sigBar && sigBar.iv > 0 && isNum(T) ? IOE.bs({ S: ev.spot, K: ak, T, iv: sigBar.iv, type }) : null;
      const sp = DATA.spreadPct(sym, { otmSteps: 0, calendarDte: calDte, tradingDte: sessionsLeft });
      const half = isNum(sp.pct) ? sp.pct / 200 : null;
      let volUnits = null; if (sigBar) { volUnits = 0; for (const b of legBars) { if (b.t > sigBar.t) break; if (isNum(b.v)) volUnits += b.v; } }
      const ce = H.barEndingAt(Dopt.legs.get(`CE|${ak}`) || [], t), pe = H.barEndingAt(Dopt.legs.get(`PE|${ak}`) || [], t);
      const ivs = [ce && ce.iv > 0 ? ce.iv : null, pe && pe.iv > 0 ? pe.iv : null].filter(isNum);
      const ivNow = ivs.length ? ivs.reduce((a, b) => a + b, 0) / ivs.length : null;
      const ivc = IOE.ivContext(ivHist.filter((r) => r.date < D), D, ivNow, ocfg.iv.pctile_min_days);
      const c15 = u15.filter((b) => b.t + 15 * 60e3 <= t).slice(-60);
      const atr15 = IOE.atrWilder(c15.map((b) => ({ h: b.h, l: b.l, c: b.c })), ocfg.indicators.atr);
      const zones = HL.zonesAt({ ...inp, spot: ev.spot }, t, cfg, ocfg).zones;
      const o = { spot: ev.spot, premium: sigBar ? sigBar.c : null, delta: g ? g.delta : null, bid: sigBar && half !== null ? sigBar.c * (1 - half) : null, ask: sigBar && half !== null ? sigBar.c * (1 + half) : null,
        volUnits, lot, ivNow, ivc, eventDays: evDays, eventToday: isIndex ? false : evDays === 0, isIndex, banned: isIndex ? null : false, sessionsLeft, atr15, atrDaily, zones };
      const dec = HL.decide(ev, o, cfg, ocfg);
      for (const r of dec.reasons) { const k = r.split(':')[0]; out.events.wait[k] = (out.events.wait[k] || 0) + 1; }
      const extra = { role: ev.role, zoneStrength: ev.zone.strength, zoneTypes: ev.zone.types, zoneLo: ev.zone.lo, zoneHi: ev.zone.hi, writers: ev.checks.writers.ok, writersCls: ev.checks.writers.cls,
        volumeOk: ev.checks.volume.ok, volX: ev.checks.volume.x, marketOk: ev.checks.market.ok, wickPct: ev.checks.rejection.wickPct, score: dec.score.shown, scoreSigned: dec.score.signed, decision: dec.side, ivPct: ivc.pct };
      const inWindow = m >= hhmm(ocfg.session.entry_start) && m <= hhmm(ocfg.session.entry_end);
      if (inWindow) {
        addTrade('HLC', type, ak, t, { ...extra, leg: 'ATM' }, ak);
        if (isNum(otm1)) addTrade('HLC-OTM1', type, otm1, t, { ...extra, leg: 'OTM1' }, ak);
      }
      if (dec.side !== 'WAIT') {
        out.events.hlSide++;
        addTrade('HL', type, ak, t, { ...extra, leg: 'ATM' }, ak);
        if (isNum(otm1)) addTrade('HL-OTM1', type, otm1, t, { ...extra, leg: 'OTM1' }, ak);
      }
    }
  }
  out.ms = Date.now() - t0;
  return out;
}

/* ═════════════════════════ run (parallel children) ═════════════════════════ */
function universe() { return require(path.join(ROOT, 'bt-phase4-run.js')).universe(); }
const outFile = (sym) => path.join(OUTD, `${sym}.json.gz`);
async function child(list) {
  const NIFTYM = marketContext('NIFTY');
  for (const sym of list) {
    const t0 = Date.now(); let res;
    try { res = processUnderlying(sym, NIFTYM); } catch (e) { res = { sym, error: String(e.stack || e.message).slice(0, 2000) }; }
    fs.mkdirSync(OUTD, { recursive: true });
    const tmp = outFile(sym) + '.tmp'; fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(res))); fs.renameSync(tmp, outFile(sym));
    console.log(`${sym}: ${res.error ? 'ERROR ' + res.error.split('\n')[0] : `${res.excluded ? 'EXCLUDED' : 'ok'} cov ${(res.coverage.pct * 100).toFixed(1)}% signals ${res.events.signal} HL ${res.events.hlSide} trades ${res.trades.length}`} ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}
async function run({ jobs = 6, only = null, force = false }) {
  const all = (only || universe()).filter((s) => force || !fs.existsSync(outFile(s)));
  console.log(`[highlow] ${all.length} underlyings with ${jobs} processes`);
  const queues = Array.from({ length: jobs }, () => []); all.forEach((s, i) => queues[i % jobs].push(s));
  await Promise.all(queues.filter((q) => q.length).map((q) => new Promise((res) => {
    const p = spawn(process.execPath, ['--max-old-space-size=4096', __filename, 'child', '--list', q.join(',')], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => process.stdout.write(d)); p.stderr.on('data', (d) => process.stderr.write(d)); p.on('exit', res);
  })));
}

/* ═════════════════════════ report ═════════════════════════ */
function decideHL(s, B) {
  const why = [];
  if (!(s.n >= STUDY.minN)) why.push(`n ${s.n} < ${STUDY.minN}`);
  if (!(isNum(s.pf) && s.pf >= STUDY.minPf)) why.push(`PF ${isNum(s.pf) ? s.pf.toFixed(2) : '—'} < ${STUDY.minPf}`);
  if (!(B && isNum(s.pf) && isNum(B.pf) && isNum(s.exp) && isNum(B.exp) && s.pf > B.pf && s.exp > B.exp)) why.push(`does not beat B0 (PF ${isNum(s.pf) ? s.pf.toFixed(2) : '—'} vs ${B && isNum(B.pf) ? B.pf.toFixed(2) : '—'}, ₹/trade ${isNum(s.exp) ? Math.round(s.exp) : '—'} vs ${B && isNum(B.exp) ? Math.round(B.exp) : '—'})`);
  if (!(s.days >= STUDY.minClusters)) why.push(`${s.days} underlying-days < ${STUDY.minClusters}`);
  return { decision: why.length ? 'INFO ONLY' : 'PAPER ON', why };
}
function report() {
  const R = require(path.join(ROOT, 'bt-phase4-run.js'));
  const files = fs.readdirSync(OUTD).filter((f) => f.endsWith('.json.gz'));
  const res = files.map((f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(OUTD, f)))));
  const trades = [], b0 = [], excluded = [], errors = [], cov = [];
  const ev = { signal: 0, broken: 0, brokenCovering: 0, hlSide: 0, failed: {}, wait: {} };
  const avail = { stock: { signals: 0, writersNull: 0, volumeNull: 0, marketNull: 0 }, index: { signals: 0, writersNull: 0, volumeNull: 0, marketNull: 0 }, byFold: {}, perSym: [] };
  const skips = {};
  for (const r of res) {
    if (r.error) { errors.push({ sym: r.sym, error: r.error.split('\n')[0] }); continue; }
    cov.push(r.coverage);
    if (r.excluded) { excluded.push({ sym: r.sym, pct: r1(r.coverage.pct * 100) }); continue; }
    for (const t of r.trades) { t.fold = H.foldOf(t.day); trades.push(t); }
    for (const b of r.b0) { b.fold = H.foldOf(b.day); b0.push(b); }
    for (const k of ['signal', 'broken', 'brokenCovering', 'hlSide']) ev[k] += r.events[k];
    for (const g of ['failed', 'wait']) for (const [k, v] of Object.entries(r.events[g])) ev[g][k] = (ev[g][k] || 0) + v;
    const a = avail[r.coverage.kind]; for (const k of ['signals', 'writersNull', 'volumeNull', 'marketNull']) a[k] += r.avail[k];
    for (const [f, x] of Object.entries(r.avail.byFold)) { const y = avail.byFold[f] || (avail.byFold[f] = { signals: 0, writersNull: 0 }); y.signals += x.signals; y.writersNull += x.writersNull; }
    if (r.avail.signals) avail.perSym.push({ sym: r.sym, kind: r.coverage.kind, signals: r.avail.signals, writersPct: r1(100 * (1 - r.avail.writersNull / r.avail.signals)) });
    for (const [k, v] of Object.entries(r.skips)) skips[k] = (skips[k] || 0) + v;
  }
  const ok = (t) => t.sim && !t.sim.skipped && isNum(t.sim.netRs);
  const strengthB = (t) => (t.zoneStrength >= 6 ? '6+' : String(t.zoneStrength));
  const tod = (t) => { const m = hhmm(t.hm); return m < 660 ? '09:30-11:00' : m < 780 ? '11:00-13:00' : '13:00-14:45'; };
  const group = (T, f) => { const g = new Map(); for (const t of T) { const k = f(t); if (!g.has(k)) g.set(k, []); g.get(k).push(t); } return Object.fromEntries([...g.entries()].sort().map(([k, v]) => { const s = R.famStats(v); return [k, { n: s.n, winPct: s.winPct, winLo: s.winLo, winHi: s.winHi, avgR: s.avgR, pf: s.pf, exp: s.exp }]; })); };
  const fam = {};
  for (const id of ['HL', 'HL-OTM1', 'HLC', 'HLC-OTM1']) {
    const oos = trades.filter((t) => t.family === id && t.fold > 0);
    const s = R.famStats(oos);
    const B = R.b0Stats(b0.filter((b) => b.family === id && b.fold > 0));
    const T = oos.filter(ok);
    const byType = {}; for (const ty of HL.LEVEL_TYPES) { const x = R.famStats(T.filter((t) => (t.zoneTypes || []).includes(ty))); byType[ty] = { n: x.n, winPct: x.winPct, pf: x.pf, exp: x.exp, avgR: x.avgR }; }
    const d = id === 'HL' ? decideHL(s, B) : { decision: id === 'HLC' ? 'CONTEXT (no decision)' : 'BREAKDOWN', why: [] };
    fam[id] = { id, oos: s, b0: B, decision: d.decision, why: d.why,
      folds: Object.fromEntries([1, 2, 3].map((f) => { const x = R.famStats(oos.filter((t) => t.fold === f)); return [f, { n: x.n, pf: x.pf, exp: x.exp, winPct: x.winPct }]; })),
      withoutModelled: (() => { const x = R.famStats(oos.filter((t) => !(t.modelledBars > 0))); return { n: x.n, pf: x.pf, exp: x.exp }; })(),
      skipped: oos.filter((t) => t.sim && t.sim.skipped).length,
      by: { strength: group(T, strengthB), timeOfDay: group(T, tod), kind: group(T, (t) => t.kind), side: group(T, (t) => (t.role === 'LOW' ? 'CALL @ LOW zone' : 'PUT @ HIGH zone')),
        writers: group(T, (t) => (t.writers === true ? 'writers adding (confirmed)' : 'writers null (no OI at strike)')), volume: group(T, (t) => (t.volumeOk === true ? 'volume confirmed' : 'volume null (index)')),
        dte: group(T, (t) => (!isNum(t.sessionsLeft) ? '—' : t.sessionsLeft <= 1 ? '0-1' : t.sessionsLeft <= 3 ? '2-3' : t.sessionsLeft <= 7 ? '4-7' : '8+')),
        index: group(T.filter((t) => t.kind === 'index'), (t) => t.sym), levelType: byType } };
  }
  const result = { generatedAt: new Date().toISOString(), study: STUDY, configHighlow: HL.loadConfig(), optionSystemSha1: H.cfgHash(), families: fam, events: ev, availability: avail, skips,
    coverage: { underlyings: cov.length, included: cov.length - excluded.length, excluded, errors }, trades: { total: trades.length, b0Rows: b0.length } };
  const date = new Date(Date.now() + IST).toISOString().slice(0, 10);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `result-${date}.json`), JSON.stringify(result, null, 1));
  const cols = ['family', 'fold', 'sym', 'kind', 'day', 'time', 'role', 'type', 'strike', 'moneyness', 'zone_lo', 'zone_hi', 'zone_strength', 'zone_types', 'wick_pct', 'vol_x', 'writers', 'writers_cls', 'market_ok', 'score', 'decision', 'sessions_left', 'lot', 'lots', 'fill', 'spread_pct', 'exit_why', 'gross_rs', 'charges_rs', 'net_rs', 'R', 'close_only_net_rs', 'modelled_bars', 'skipped'];
  const esc = (v) => { if (v === null || v === undefined) return ''; const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [cols.join(',')];
  for (const t of trades.sort((a, b) => a.t - b.t)) { const s = t.sim || {}; lines.push([t.family, t.fold, t.sym, t.kind, t.day, t.hm, t.role, t.type, t.strike, t.moneyness, t.zoneLo, t.zoneHi, t.zoneStrength, (t.zoneTypes || []).join('+'), t.wickPct, t.volX, t.writers, t.writersCls, t.marketOk, t.scoreSigned, t.decision, t.sessionsLeft, t.lot, s.lots, s.fill, t.spreadPct, s.exitWhy, r2(s.grossRs), r2(s.chargesRs), r2(s.netRs), r3(s.R), t.closeOnly ? r2(t.closeOnly.netRs) : null, t.modelledBars, s.skipped].map(esc).join(',')); }
  fs.writeFileSync(path.join(OUT, `trades_${date}.csv`), lines.join('\n') + '\n');
  const chartDir = path.join(ROOT, 'reports', 'highlow-charts'); fs.mkdirSync(chartDir, { recursive: true });
  for (const id of ['HL', 'HLC']) {
    const T = trades.filter((t) => t.family === id && t.fold > 0 && ok(t)).sort((a, b) => a.t - b.t);
    let c = 0; const pts = T.map((t) => [t.t, (c += t.sim.netRs)]);
    const byKey = new Map(); for (const b of b0) if (b.family === id && b.fold > 0 && isNum(b.netRs)) { const k = `${b.sym}|${b.t}`; if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(b.netRs); }
    let cb = 0; const bpts = T.map((t) => { const a = byKey.get(`${t.sym}|${t.t}`); if (a && a.length) cb += a.reduce((s, x) => s + x, 0) / a.length; return [t.t, cb]; });
    fs.writeFileSync(path.join(chartDir, `${id}-equity.svg`), R.svgCurve(`High-Low zones ${id === 'HL' ? '(decision: confirmed + all gates)' : '(context: confirmed, no gates)'} — out-of-sample equity, net ₹ (₹25,000 per trade)`, pts, bpts));
  }
  return result;
}

async function main() {
  const a = process.argv.slice(2);
  const arg = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const cmd = a[0] || 'run';
  if (cmd === 'child') return child(String(arg('--list', '')).split(',').filter(Boolean));
  if (cmd === 'run') return run({ jobs: Number(arg('--jobs', 6)), only: arg('--only', null) ? arg('--only').split(',') : null, force: a.includes('--force') });
  if (cmd === 'report') { const r = report(); console.log(JSON.stringify({ families: Object.fromEntries(Object.values(r.families).map((f) => [f.id, { n: f.oos.n, winPct: f.oos.winPct, pf: f.oos.pf, exp: f.oos.exp, avgR: f.oos.avgR, maxDD: f.oos.maxDD, b0pf: f.b0.pf, b0exp: f.b0.exp, days: f.oos.days, decision: f.decision, why: f.why }])), events: r.events, coverage: { included: r.coverage.included, excluded: r.coverage.excluded.length, errors: r.coverage.errors.length } }, null, 1)); }
}
module.exports = { STUDY, processUnderlying, report, decideHL };
if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });
