#!/usr/bin/env node
'use strict';
/**
 * tools/l1-replay.js — step C of the WS switch plan (docs/258): would L1 change ANY scanner decision?
 *
 *   node tools/l1-replay.js --day 2026-10-13 [--symbols ABB,TCS]   → reports/l1-replay-<day>.{json,md}
 *
 * L1 = the scanner sweep skips its REST read when the WebSocket builder already holds the closed minute FINAL + covered.
 * The same session is decided twice, bar by bar, through the SAME engine path as the last-session replay
 * (ema-scanner/index.js replayStock: build → finality → computeAll → crossAt → SignalEngine.onBars, fresh engine per leg):
 *   A  REST   every minute of the day = Dhan's REST 1-min (the warm cache, data/ema-scanner/warm/<SYM>.1m.json)
 *   B  L1     a minute the WebSocket answered FINAL (covered, traded) = the WS bar; a covered minute with no trade = no
 *             minute; an uncovered minute = the REST minute (the REST door stays open there)
 * The WS minutes are rebuilt from the tick archive (data/ticks/<day>/NSE_EQ-*.jsonl.gz) through CandleBuilder.wsTick —
 * the live router's call — in arrival order, so sealing and late ticks behave as live. Feed reconnects are not in the
 * archive, so coverage runs from the first packet to the close (stated in the report).
 * History before the day, the daily context, ban / event / news / IV context are IDENTICAL in both legs: the only thing
 * that differs is the day's minutes, which is the only thing L1 changes.
 *
 * Gate C passes only at 100 % identical decisions: every cross (tf, bar, direction, state, score, abstain reason) and
 * every WAIT (DATA GAP). Read-only; no broker call (the warm cache already holds the day). Exit 0 pass · 1 fail · 3 n/a.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');

const ROOT = path.join(__dirname, '..');
const CFG = require(path.join(ROOT, 'ema-scanner', 'config.js'));
const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const S = require(path.join(ROOT, 'ema-scanner', 'signals.js'));

const WARM = path.join(ROOT, 'data', 'ema-scanner', 'warm');
const TICKS = path.join(ROOT, 'data', 'ticks');
const OUT = path.join(ROOT, 'reports');
const MIN = 60e3;

function args(argv) { const a = {}; for (let i = 2; i < argv.length; i++) { const k = argv[i]; if (k.startsWith('--')) a[k.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true; } return a; }
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };

/** NSE_EQ security id → symbol, from the Dhan master via contract-name (the F&O stocks the scanner watches) */
function idMap() {
  const CN = require(path.join(ROOT, 'contract-name.js'));
  const m = new Map();
  for (const s of CN.foStocks()) if (s.eqSecurityId) m.set(String(s.eqSecurityId), s.symbol);
  return m;
}

/** rebuild every stock's WS minutes of `day` from the tick archive → Map symbol → CandleBuilder (WS store filled) */
async function rebuildWs(day, cfg, ids, only) {
  const dir = path.join(TICKS, day);
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^NSE_EQ-\d\d\.jsonl\.gz$/.test(f)).sort() : [];
  const B = new Map(); const st = { files: files.length, rows: 0, routed: 0, noTime: 0, unrouted: 0, applied: 0, late: 0, lastRecv: 0, truncated: [] };
  for (const f of files) {
    const gz = zlib.createGunzip();
    const rl = readline.createInterface({ input: fs.createReadStream(path.join(dir, f)).pipe(gz), crlfDelay: Infinity });
    /* a file cut short (process stopped mid-write): the rows before the cut are kept, the file is counted */
    rl.on('error', () => {});
    const ended = new Promise((res) => { gz.on('error', (e) => { st.truncated.push(`${f}: ${e.message}`); rl.close(); res(); }); rl.on('close', res); });
    rl.on('line', (l) => {
      if (!l) return; let j; try { j = JSON.parse(l); } catch (e) { return; }
      st.rows++;
      const sym = ids.get(String(j.id));
      if (!sym || (only && !only.has(sym))) { st.unrouted++; return; }
      if (!Number.isFinite(j.t)) { st.noTime++; return; }
      let b = B.get(sym); if (!b) { b = new C.CandleBuilder(cfg, sym); B.set(sym, b); }
      const r = b.wsTick({ exch: j.t, recv: j.r, ltp: j.ltp, cum: j.vol ?? null });
      st.routed++; if (r === 'applied') st.applied++; if (r === 'late') st.late++;
      if (j.r > st.lastRecv) st.lastRecv = j.r;
    });
    await ended;
  }
  return { B, st };
}

/** the day's minutes for leg B: WS FINAL → WS bar, covered no-trade → none, uncovered → the REST minute */
function l1Minutes(wsB, restDay, day, cfg, endMs, noTradeToRest = false) {
  const open = C.istMs(day, cfg._derived.openMin, cfg), close = C.istMs(day, cfg._derived.closeMin, cfg);
  const rest = new Map(restDay.map((b) => [b.t, b]));
  const out = []; const n = { ws: 0, noTrade: 0, noTradeRestTraded: 0, uncoveredRest: 0, uncoveredNone: 0 };
  for (let t = open; t < close; t += MIN) {
    const r = wsB ? wsB.wsFinal(1, t, endMs) : { state: 'UNCOVERED' };
    if (r.state === 'FINAL') { out.push({ t, o: r.bar.o, h: r.bar.h, l: r.bar.l, c: r.bar.c, v: r.bar.v ?? null }); n.ws++; }
    else if (r.state === 'NO_TRADE') { n.noTrade++; const x = rest.get(t); if (x && x.v > 0) n.noTradeRestTraded++; if (noTradeToRest && x) out.push(x); }
    else if (rest.has(t)) { out.push(rest.get(t)); n.uncoveredRest++; }
    else n.uncoveredNone++;
  }
  return { rows: out, n };
}

const toRows = (bars) => bars.map((b) => ({ ts: b.t, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v }));

/** decide `day` on a builder holding history + the day's minutes — replayStock's path, one fresh engine */
function decide(sym, builder, day, dailyRows, cfg) {
  const lagMs = cfg.candles.finalizeLagSec * 1000, lastDecMin = cfg._derived.equityEndMin;
  const tfs = [...cfg.timeframes.signalMin].sort((a, b) => a - b);
  const t = C.istMs(day, cfg._derived.closeMin, cfg) + 3600e3;
  const daily = S.dailyContext(dailyRows, day, cfg);
  const eng = new S.SignalEngine(cfg);
  const ctx = { banned: false, eventToday: false, news: null, orb: C.orb(builder.bars1m(), day, cfg), ivoi: null };
  const out = [];
  for (const tf of tfs) {
    const bars = builder.build(tf, t).filter((b) => b.day <= day);
    if (bars.length < 2) continue;
    const full = I.computeAll(bars, cfg);
    for (let i = 1; i < bars.length; i++) {
      const b = bars[i];
      if (b.day !== day) continue;
      const end = C.barEnd(b), mOfDay = C.istParts(end, cfg).minOfDay;
      if (mOfDay > lastDecMin) continue;
      const fin = builder.finality(b);
      if (!fin.final) { out.push({ sym, tf, t: b.t, kind: 'WAIT', reason: fin.reason }); continue; }
      if (fin.gap) { out.push({ sym, tf, t: b.t, kind: 'WAIT', reason: 'DATA GAP' }); continue; }
      if (!S.crossAt(full.series.emaFast, full.series.emaSlow, i)) continue;
      const t15 = S.trendContext(builder.build(cfg.timeframes.trendMin, end + lagMs), end, cfg);
      const r = eng.onBars({ symbol: sym, kind: 'stock', tf, bars: bars.slice(0, i + 1),
        ind: { series: full.series, warm: i + 1 >= cfg.warmup.minBars, bars: i + 1, last: {} }, t15, daily, nowMs: end + lagMs, ctx });
      if (!r) { out.push({ sym, tf, t: b.t, kind: 'CROSS', state: 'NO_RESULT' }); continue; }
      out.push({ sym, tf, t: b.t, kind: 'CROSS', cross: r.card && r.card.cross, state: r.card && r.card.state,
        score: r.verdict && r.verdict.score, abstain: (r.verdict && r.verdict.abstainReason) || null });
    }
  }
  return out;
}

const keyOf = (d) => `${d.sym}|${d.tf}|${d.t}`;
const sig = (d) => (d.kind === 'WAIT' ? `WAIT ${d.reason}` : `CROSS ${d.cross} ${d.state} ${d.score} ${d.abstain || ''}`);

async function main() {
  const a = args(process.argv);
  const day = a.day;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) { console.error('usage: --day YYYY-MM-DD [--symbols A,B]'); process.exit(2); }
  const cfg = CFG.load();
  /* --lenient: a covered minute with no WS trade takes the REST minute (L1 reads REST for any bar with an untraded minute) */
  const lenient = !!a.lenient, tag = lenient ? '-lenient' : '';
  const only = a.symbols ? new Set(String(a.symbols).toUpperCase().split(',')) : null;
  const ids = idMap();
  const { B: wsBuilders, st } = await rebuildWs(day, cfg, ids, only);
  if (!st.files) { console.log(`L1 replay ${day}: n/a — no tick archive data/ticks/${day}`); process.exit(3); }
  const endMs = C.istMs(day, cfg._derived.closeMin, cfg) + 3600e3;
  const syms = [...new Set(ids.values())].filter((s) => !only || only.has(s)).sort();
  const res = { day, generatedAt: new Date().toISOString(), ticks: st, symbols: 0, skipped: [], variant: lenient ? 'lenient (no-trade minute → REST)' : 'strict (no-trade minute → none)', minutes: { ws: 0, noTrade: 0, noTradeRestTraded: 0, uncoveredRest: 0, uncoveredNone: 0 },
    decisions: { A: 0, B: 0, union: 0, same: 0, diff: 0, onlyA: 0, onlyB: 0 }, crosses: { A: 0, B: 0, same: 0 }, byTf: {}, diffs: [], minuteCheck: { compared: 0, closeDiff: 0 } };
  for (const sym of syms) {
    const w = readJson(path.join(WARM, `${sym}.1m.json`)), dly = readJson(path.join(WARM, `${sym}.daily.json`));
    if (!w || !Array.isArray(w.rows) || !(w.lastDay >= day) || !dly || !Array.isArray(dly.rows)) { res.skipped.push({ sym, why: 'warm cache lacks the day' }); continue; }
    const all = C.fromDhanRows(w.rows.map((r) => ({ ts: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] }))).bars;
    const before = all.filter((b) => C.istParts(b.t, cfg).day < day), ofDay = all.filter((b) => C.istParts(b.t, cfg).day === day);
    if (!ofDay.length) { res.skipped.push({ sym, why: 'no REST minute that day' }); continue; }
    const L1 = l1Minutes(wsBuilders.get(sym), ofDay, day, cfg, endMs, lenient);
    for (const k of Object.keys(L1.n)) res.minutes[k] += L1.n[k];
    const restAt = new Map(ofDay.map((b) => [b.t, b]));
    for (const m of L1.rows) { const r = restAt.get(m.t); if (r && r !== m) { res.minuteCheck.compared++; if (Math.abs(r.c - m.c) > 0.05 + 1e-9) res.minuteCheck.closeDiff++; } }
    const bA = new C.CandleBuilder(cfg, sym); bA.upsert1m(toRows(before.concat(ofDay)));
    const bB = new C.CandleBuilder(cfg, sym); bB.upsert1m(toRows(before.concat(L1.rows)));
    const dA = decide(sym, bA, day, dly.rows, cfg), dB = decide(sym, bB, day, dly.rows, cfg);
    res.symbols++;
    const mA = new Map(dA.map((d) => [keyOf(d), d])), mB = new Map(dB.map((d) => [keyOf(d), d]));
    res.decisions.A += mA.size; res.decisions.B += mB.size;
    res.crosses.A += dA.filter((d) => d.kind === 'CROSS').length; res.crosses.B += dB.filter((d) => d.kind === 'CROSS').length;
    for (const k of new Set([...mA.keys(), ...mB.keys()])) {
      const x = mA.get(k), y = mB.get(k), tf = (x || y).tf;
      const T = res.byTf[tf] || (res.byTf[tf] = { union: 0, same: 0 });
      res.decisions.union++; T.union++;
      if (x && y && sig(x) === sig(y)) { res.decisions.same++; T.same++; if (x.kind === 'CROSS') res.crosses.same++; continue; }
      res.decisions.diff++; if (!y) res.decisions.onlyA++; if (!x) res.decisions.onlyB++;
      if (res.diffs.length < 400) res.diffs.push({ sym, tf, bar: new Date(x ? x.t : y.t).toISOString(), rest: x ? sig(x) : '—', l1: y ? sig(y) : '—' });
    }
  }
  const pct = res.decisions.union ? +((res.decisions.same / res.decisions.union) * 100).toFixed(2) : null;
  res.matchPct = pct;
  res.verdict = pct === null ? 'UNKNOWN' : res.decisions.diff === 0 ? 'PASS' : 'FAIL';
  res.line = `L1 replay ${day}${tag}: gate C ${res.verdict} — ${res.decisions.same}/${res.decisions.union} decisions identical (${pct}%), crosses REST ${res.crosses.A} vs L1 ${res.crosses.B}, ${res.symbols} stocks; L1 stays ${res.verdict === 'PASS' ? 'eligible (owner decides D)' : 'OFF'}`;
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `l1-replay-${day}${tag}.json`), JSON.stringify(res, null, 2));
  const md = [`# L1 replay — ${day}`, '', `Generated ${res.generatedAt} by tools/l1-replay.js (read-only, no broker call).`, '', `**${res.line}**`, '',
    '| Measure | Value |', '|---|---:|',
    `| Stocks replayed | ${res.symbols} (skipped ${res.skipped.length}) |`,
    `| Day minutes from WS (leg B) | ${res.minutes.ws} |`, `| Covered minutes with no WS trade | ${res.minutes.noTrade} (REST shows volume in ${res.minutes.noTradeRestTraded}) |`, `| Variant | ${res.variant} |`,
    `| Uncovered minutes → REST | ${res.minutes.uncoveredRest} |`,
    `| WS minutes whose close differs from REST (> 0.05) | ${res.minuteCheck.closeDiff} of ${res.minuteCheck.compared} |`,
    `| Decisions (crosses + WAITs), union | ${res.decisions.union} |`, `| Identical | ${res.decisions.same} (${pct}%) |`,
    `| Only in REST / only in L1 | ${res.decisions.onlyA} / ${res.decisions.onlyB} |`, '',
    '| TF | Decisions | Identical | % |', '|---|---:|---:|---:|',
    ...Object.entries(res.byTf).map(([tf, x]) => `| ${tf} min | ${x.union} | ${x.same} | ${x.union ? ((x.same / x.union) * 100).toFixed(2) : '—'} |`), '',
    '## First differences (max 40)', '', '| Stock | TF | Bar (UTC) | REST | L1 |', '|---|---|---|---|---|',
    ...res.diffs.slice(0, 40).map((d) => `| ${d.sym} | ${d.tf} | ${d.bar.slice(11, 16)} | ${d.rest} | ${d.l1} |`), '',
    'Limits: feed reconnects are not in the tick archive, so leg B treats every stock as covered from its first packet; ban / event / news / IV context are held identical (null / false) in both legs.', ''];
  fs.writeFileSync(path.join(OUT, `l1-replay-${day}${tag}.md`), md.join('\n'));
  console.log(md.join('\n'));
  process.exit(res.verdict === 'PASS' ? 0 : res.verdict === 'FAIL' ? 1 : 3);
}

if (require.main === module) main().catch((e) => { console.error(e.stack || e.message); process.exit(3); });
module.exports = { l1Minutes, decide };
