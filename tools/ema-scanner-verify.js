#!/usr/bin/env node
'use strict';
/**
 * tools/ema-scanner-verify.js — Step 2's two live gates, run by the owner.
 *
 *   node tools/ema-scanner-verify.js --day 2026-09-25
 *   node tools/ema-scanner-verify.js --day 2026-09-25 --symbols NIFTY,RELIANCE,TCS --at 14:30
 *   node tools/ema-scanner-verify.js --day 2026-09-25 --tv tv-readings.json
 *
 * GATE A — candles. For each symbol: fetch Dhan 1-min for the day, build 5 and 15
 *   minute bars ourselves, fetch Dhan's OWN 5 and 15 minute bars, compare slot by slot.
 *   Pass: OHLC identical on >= verify.ohlcMatchMinPct of slots and volume within
 *   verify.volumeTolPct on the same share.
 *
 * GATE B — indicators. With --tv, compare our values at a bar against numbers read
 *   off tv.dhan.co for the same symbol, timeframe and bar START time. File format:
 *     [ { "symbol": "RELIANCE", "tf": 5, "at": "14:30",
 *         "emaFast": 1221.4, "emaSlow": 1219.8, "rsi": 55.1, "adx": 21.3 } ]
 *   Keys: emaFast emaSlow emaTrend rsi atr adx plusDI minusDI stLine chop vwap.
 *   Without --tv the tool prints our values so they can be checked by eye.
 *
 * STEP 3 — with --signals, replays the day bar by bar through the signal engine and
 *   prints every EMA cross with its state (ELIGIBLE / WATCH / BLOCKED), score and the
 *   gates that blocked it. Nothing is placed anywhere; it is a list to hold against
 *   the chart.
 *
 * It reads the EXISTING Dhan token through dhan-auth (never mints, never prints it),
 * uses dhan-history's paced 'data' lane, and places no order — there is no order
 * code on this path at all.
 *
 * Works on a closed-market day for any PAST session: Dhan's history endpoints are
 * available on weekends. Exit: 0 all gates pass · 1 a gate failed · 3 could not
 * evaluate (no token, no data) — the repo's UNEVALUABLE code, never reported as a pass.
 */

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'ema-scanner', 'config.js'));
const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const V = require(path.join(ROOT, 'ema-scanner', 'verify.js'));

const UNEVALUABLE = 3;
const TV_KEYS = ['emaFast', 'emaSlow', 'emaTrend', 'rsi', 'atr', 'adx', 'plusDI', 'minusDI', 'stLine', 'chop', 'vwap'];

function args(argv) {
  const a = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k.startsWith('--')) { a[k.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; }
  }
  return a;
}
const minusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') - n * 86400e3).toISOString().slice(0, 10);
const fmtT = (t, cfg) => new Date(t + cfg._derived.tzOffsetMs).toISOString().slice(11, 16);
const stripDerived = (c) => { const o = JSON.parse(JSON.stringify(c)); delete o._derived; return o; };
const fmt = (v) => (v === null || v === undefined ? '—' : typeof v === 'number' ? (Math.abs(v) >= 100 ? v.toFixed(2) : v.toFixed(3)) : String(v));

async function main() {
  const a = args(process.argv);
  const cfg = CFG.load();
  if (!a.day || !/^\d{4}-\d{2}-\d{2}$/.test(a.day)) {
    console.error('usage: node tools/ema-scanner-verify.js --day YYYY-MM-DD [--symbols A,B] [--at HH:MM] [--tv file.json] [--signals]');
    process.exit(2);
  }
  const day = a.day;
  const symbols = String(a.symbols || 'NIFTY,BANKNIFTY,RELIANCE,HDFCBANK,TCS').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const tv = a.tv ? JSON.parse(fs.readFileSync(path.resolve(a.tv), 'utf8')) : null;

  try { require('dotenv').config({ path: path.join(ROOT, '.env') }); } catch (_) { /* server.js loads it the same way; absent in a bare checkout */ }
  const DhanHistory = require(path.join(ROOT, 'dhan-history.js'));
  const hist = new DhanHistory();

  const report = { day, generatedAt: new Date().toISOString(), config: { verify: cfg.verify, indicators: cfg.indicators, warmup: cfg.warmup }, symbols: {} };
  let gateA = true, gateB = tv ? true : null, evaluated = 0;

  for (const sym of symbols) {
    const id = hist.resolve(sym);
    const rep = { kind: id ? id.kind : null, candles: {}, indicators: {}, tv: [] };
    report.symbols[sym] = rep;
    console.log(`\n── ${sym} ${id ? `(${id.kind}, ${id.segment} ${id.securityId})` : ''}`);
    if (!id) { rep.error = 'unresolved — no Dhan securityId'; console.log('   unresolved, skipped'); continue; }

    const plan = C.warmupPlan(cfg, id.kind === 'index' ? 'index' : 'equity');
    let rows;
    try { rows = await hist.intraday(id, { interval: '1', from: minusDays(day, plan.intradayCalendarDays), to: day }); }
    catch (e) {
      rep.error = `${e.code || ''} ${e.message}`.trim(); console.log('   ' + rep.error);
      if (e.code === 'NO_TOKEN') { console.error('\nDhan token not available — nothing was verified.'); process.exit(UNEVALUABLE); }
      continue;
    }
    const { bars: m1, dropped } = C.fromDhanRows(rows);
    const dayM1 = m1.filter((b) => C.istParts(b.t, cfg).day === day);
    rep.oneMin = { total: m1.length, onDay: dayM1.length, dropped, first: dayM1[0] ? C.istParts(dayM1[0].t, cfg).minOfDay : null };
    console.log(`   1-min: ${m1.length} bars over warmup, ${dayM1.length} on ${day}, dropped ${dropped}`);
    if (!dayM1.length) { rep.error = 'no 1-min bars on that day (holiday? wrong date?)'; console.log('   ' + rep.error); continue; }
    evaluated++;
    const endOfDay = C.istMs(day, cfg._derived.closeMin, cfg) + 3600e3;

    /* Gate A */
    for (const tf of cfg.verify.compareTfMin) {
      const ours = C.aggregate(dayM1, tf, cfg);
      let refRows;
      try { refRows = await hist.intraday(id, { interval: String(tf), from: day, to: day }); }
      catch (e) { rep.candles[tf] = { error: e.message }; gateA = false; console.log(`   ${tf}m: Dhan reference fetch failed — ${e.message}`); continue; }
      const ref = C.fromDhanRows(refRows).bars;
      const r = V.compareBars(ours, ref, cfg);
      rep.candles[tf] = { ...r, mismatches: r.mismatches.slice(0, 20), shortBars: ours.filter((b) => !b.full).map((b) => ({ t: b.t, n: b.n })) };
      if (!r.pass) gateA = false;
      console.log(`   ${tf}m: ${r.common} common slots · OHLC ${fmt(r.ohlcPct)}% · volume ${fmt(r.volPct)}%`
        + ` · only-ours ${r.onlyBuilt.length} · only-Dhan ${r.onlyRef.length} · ${r.pass ? 'PASS' : 'FAIL'}${r.reason ? ' — ' + r.reason : ''}`);
      for (const m of r.mismatches.slice(0, 3)) console.log(`      ${new Date(m.t).toISOString()} ${JSON.stringify(m.diffs)} v ${JSON.stringify(m.v)}`);
    }

    /* Indicators, on the full warmup history, closed bars only */
    for (const tf of [...new Set([...cfg.timeframes.signalMin, cfg.timeframes.trendMin])]) {
      const bars = C.closedBars(C.aggregate(m1, tf, cfg), endOfDay, cfg);
      const at = a.at ? C.istMs(day, Number(a.at.slice(0, 2)) * 60 + Number(a.at.slice(3, 5)), cfg) : null;
      let idx = bars.length - 1;
      while (idx >= 0 && C.istParts(bars[idx].t, cfg).day !== day) idx--;
      if (at !== null) idx = bars.findIndex((b) => b.t === at);
      if (idx < 0) { rep.indicators[tf] = { error: `no ${tf}m bar at ${a.at || 'day end'}` }; continue; }
      const out = I.computeAll(bars.slice(0, idx + 1), cfg);
      const barTime = new Date(bars[idx].t + cfg._derived.tzOffsetMs).toISOString().slice(11, 16);
      rep.indicators[tf] = { bar: barTime, bars: out.bars, warm: out.warm, ...out.last };
      console.log(`   ${tf}m @${barTime} (${out.bars} bars${out.warm ? '' : ', NOT WARM — values hidden'}): `
        + TV_KEYS.map((k) => `${k} ${fmt(out.last[k])}`).join(' · ') + ` · stDir ${fmt(out.last.stDir)} · relVol ${fmt(out.last.relVol)}`);

      /* Gate B */
      for (const row of (tv || []).filter((r) => String(r.symbol).toUpperCase() === sym && Number(r.tf) === tf)) {
        const rowAt = C.istMs(day, Number(String(row.at).slice(0, 2)) * 60 + Number(String(row.at).slice(3, 5)), cfg);
        const j = bars.findIndex((b) => b.t === rowAt);
        const mine = j >= 0 ? I.computeAll(bars.slice(0, j + 1), cfg).last : null;
        const res = V.compareIndicators(mine, TV_KEYS.filter((k) => k in row).map((k) => ({ key: k, value: row[k] })), cfg);
        rep.tv.push({ tf, at: row.at, ...res });
        if (!res.pass) gateB = false;
        console.log(`   TV ${tf}m @${row.at}: ${res.rows.map((x) => `${x.key} ${fmt(x.ours)} vs ${fmt(x.tv)} (${x.diffPct === null ? '—' : x.diffPct.toFixed(3) + '%'})${x.ok === false ? ' ✗' : ''}`).join(' · ')} → ${res.pass ? 'PASS' : 'FAIL'}`);
      }
    }

    /* Daily EMA50 */
    let dRows = null;
    try {
      const d = await hist.daily(id, { from: minusDays(day, plan.dailyCalendarDays), to: day });
      const closes = d.map((r) => r.close).filter((x) => typeof x === 'number');
      const e = I.ema(closes, cfg.indicators.emaTrend, cfg.indicators.emaSeed);
      dRows = d;
      rep.daily = { bars: closes.length, emaTrend: closes.length >= cfg.warmup.dailyBars ? e[e.length - 1] : null, lastDay: d.length ? d[d.length - 1].day : null };
      console.log(`   daily: ${closes.length} bars to ${rep.daily.lastDay} · EMA${cfg.indicators.emaTrend} ${fmt(rep.daily.emaTrend)}${closes.length < cfg.warmup.dailyBars ? ' (fewer than warmup.dailyBars — hidden)' : ''}`);
    } catch (e) { rep.daily = { error: e.message }; }

    /* Step 3 replay (--signals): every EMA cross of the day, bar by bar, as the live
       engine would have seen it. The ban list and results calendar are not known for
       a past day here, so those two gates run with policy 'warn' and are printed as
       UNKNOWN — the live engine blocks on unknown. Compare the cross times with the
       tv.dhan.co chart. */
    if (a.signals) {
      const S = require(path.join(ROOT, 'ema-scanner', 'signals.js'));
      const rcfg = CFG.validate({ ...JSON.parse(JSON.stringify(stripDerived(cfg))), gates: { ...cfg.gates, banListUnknown: 'warn', eventDayUnknown: 'warn' } });
      const daily = S.dailyContext(dRows || [], day, rcfg);
      const b15 = C.aggregate(m1, cfg.timeframes.trendMin, cfg);
      rep.signals = [];
      for (const tf of cfg.timeframes.signalMin) {
        const all = C.aggregate(m1, tf, cfg);
        const E = new S.SignalEngine(rcfg);
        for (let i = 1; i < all.length; i++) {
          if (C.istParts(all[i].t, cfg).day !== day) continue;
          const bars = all.slice(0, i + 1);
          const end = C.barEnd(bars[i]);
          const r = E.onBars({ symbol: sym, kind: id.kind, tf, bars, ind: I.computeAll(bars, rcfg),
            t15: S.trendContext(b15, end, rcfg), daily, nowMs: end + rcfg.candles.finalizeLagSec * 1000,
            ctx: { banned: null, eventToday: null } });
          if (!r) continue;
          const c = r.card;
          rep.signals.push({ tf, bar: fmtT(c.barT, cfg), cross: c.cross, leg: c.leg, state: c.state, score: c.score, coveragePct: c.coveragePct, blockedBy: c.blockedBy });
          console.log(`   ${tf}m ${fmtT(c.barT, cfg)} ${c.cross} → ${c.leg} ${c.state.padEnd(8)} score ${fmt(c.score)} cov ${c.coveragePct.toFixed(0)}%${c.blockedBy.length ? ' blocked: ' + c.blockedBy.join(',') : ''}`);
        }
      }
      if (!rep.signals.length) console.log('   no EMA cross on this day');
    }
  }

  report.gates = { candles: evaluated ? gateA : null, indicators: gateB, evaluatedSymbols: evaluated };
  const { dataPath } = require(path.join(ROOT, 'data-paths.js'));
  const out = dataPath(`ema-scanner/verify-${day}.json`, 'EMA_SCANNER_VERIFY_FILE');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  require(path.join(ROOT, 'safe-write.js')).writeJsonSync(out, report, { pretty: true });

  console.log(`\nGate A (candles vs Dhan's own bars): ${evaluated ? (gateA ? 'PASS' : 'FAIL') : 'NOT EVALUATED'}`);
  console.log(`Gate B (indicators vs tv.dhan.co):   ${gateB === null ? 'NOT RUN (no --tv file)' : gateB ? 'PASS' : 'FAIL'}`);
  console.log(`report: ${out}`);
  if (!evaluated) process.exit(UNEVALUABLE);
  process.exit(gateA && gateB !== false ? 0 : 1);
}

main().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(UNEVALUABLE); });
