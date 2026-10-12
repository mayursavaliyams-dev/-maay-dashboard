#!/usr/bin/env node
'use strict';
/**
 * tools/phase2-verify-day.js — T47, PHASE 2 VERIFY on one recorded session: candles the bot BUILT / RECORDED
 * LIVE vs the official Dhan 1-minute candles of the same day, aggregated the same way (ema-scanner/candles.js
 * aggregate, 09:15-anchored slots). Paper / read-only: no order code, no write to data/.
 *
 *   node tools/phase2-verify-day.js --day 2026-10-12            uses the cached official option bars only
 *   node tools/phase2-verify-day.js --day 2026-10-12 --fetch    also downloads the missing official option bars
 *                                                               (Dhan /v2/charts/intraday via dhan-history, the
 *                                                               governed lane; ≤ --max-calls, default 45;
 *                                                               DHAN_CHART_MIN_GAP_MS forced ≥ 1500; NO Upstox /
 *                                                               5paisa fallback — official Dhan or nothing)
 *   node tools/phase2-verify-day.js --day 2026-10-13 --only ws-bars --dry     T78: the WebSocket-TRADE option 1-min bars
 *                                                               (data/ema-scanner/ws-bars/<day>-1m.jsonl.gz) — plan only, 0 calls
 *   node tools/phase2-verify-day.js --day 2026-10-13 --only ws-bars --fetch   … vs official Dhan 1-min (≤ 50 calls, after 15:45)
 *
 * WHAT THE BOT RECORDED LIVE ON THE DAY (persisted; the scanner's own in-memory 1-min bars are not):
 *   L1  data/opt-candles/<day>.json                   index-option 1-min OHLC built from live ticks (no volume)
 *   L2  data/orb-scanner/ema-cross-candles-<day>.json  5-min OHLCV built live (stocks "S:SYM" + stock-option legs)
 *   L3  data/blast-watch/min/<day>.jsonl.gz            one live last-price + day-volume sample per minute per stock
 *   L4  data/ema-scanner/cards-<day>.jsonl             every 3/5/15-min cross decision: bar, close, EMA9/21, times
 *   L5  data/ema-scanner/tail/<day>.json               equity 15:15-15:29 minutes built from quotes (no official)
 * OFFICIAL:
 *   stocks   bt-data/od-forward-1min/<SYM>.json.gz (re-downloaded 15:45), history before the day: warm cache v2
 *   indices  bt-data/<idx>-1min.json (OHLC) + bt-data/index-1min-volume (volume)
 *   options  Dhan 1-min per contract, cached in reports/phase2-official-opt-<day>.json
 *
 * PASS BAR — fixed BEFORE any comparison was run (docs/198 §34/§41, PROMPT-OPTION-SYSTEM Phase 2, TASKS T47):
 *   C1 OHLC     ≥ 99 % of matched candles have O, H, L and C all within 1 tick (0.05) — per source × timeframe
 *   C2 Volume   ≥ 99 % of matched candles (both sides have a volume) within 2 %
 *   C3 Coverage missing (official has, bot lacks) ≤ 1 % and extra (bot has, official lacks) ≤ 1 % of slots
 *   C4 Stamps   100 % of bot candles start on the 09:15 grid; every card: barEnd = barT + tf, id time = barEnd,
 *               calcStart ≥ barEnd, emitted ≥ calcEnd; 0 duplicate card ids (§32, §33)
 *   C5 Repaint  0 cards whose candle changed: card close vs official close > 1 tick, or the cross recomputed on the
 *               official candles (same EMA code, seed, warm-up history) missing / other side (§41: zero tolerance)
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
const IND = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const SIG = require(path.join(ROOT, 'ema-scanner', 'signals.js'));
const CFG = require(path.join(ROOT, 'ema-scanner', 'config.js')).load();
const P2 = require(path.join(ROOT, 'tools', 'phase2-compare.js'));

const IST = 5.5 * 3600e3, MIN = 60e3, TICK = 0.05;
const BAR = Object.freeze({ ohlcPct: 99, volTolPct: 2, volPct: 99, missPct: 1, extraPct: 1 });
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const hm = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const mod = (ms) => Math.floor(((ms + IST) % 86400e3) / MIN);
const arg = (n, d = null) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : d; };
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
const readGz = (f) => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch (_) { return null; } };

/* fixed before looking: 20 liquid F&O stocks, 10 of them also for stock-option legs */
const STOCKS = ['RELIANCE', 'HDFCBANK', 'ICICIBANK', 'INFY', 'SBIN', 'TCS', 'AXISBANK', 'BHARTIARTL', 'LT', 'MARUTI',
  'KOTAKBANK', 'ITC', 'HINDUNILVR', 'BAJFINANCE', 'SUNPHARMA', 'TITAN', 'ULTRACEMCO', 'WIPRO', 'NTPC', 'TATASTEEL'];
const OPT_STOCKS = STOCKS.slice(0, 10);
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];
const IDX_OPT = { NIFTY: 2, BANKNIFTY: 1, SENSEX: 1 };      // ATM ± n strikes, CE + PE

/* ─────────────── loaders ─────────────── */
function officialStock(sym, day) {
  const j = readGz(path.join(ROOT, 'bt-data', 'od-forward-1min', `${sym}.json.gz`));
  if (!j || !Array.isArray(j.bars)) return { today: [], fetchedAt: null };
  return { today: C.fromDhanRows(j.bars.filter((b) => b && b.day === day)).bars, fetchedAt: j.fetchedAt || null };
}
function warmHistory(sym, day) {      // Dhan-only (v2) minutes BEFORE the day — the scanner's warm-up source
  const w = readJson(path.join(ROOT, 'data', 'ema-scanner', 'warm', `${String(sym).replace(/[^A-Za-z0-9_-]/g, '_')}.1m.json`));   // same name rule as ema-scanner warmFile
  if (!w || w.v !== 2 || !Array.isArray(w.rows)) return [];
  return P2.fromWarmRows(w.rows).filter((b) => ymd(b.t) < day);
}
function officialIndex(sym, day) {
  const a = readJson(path.join(ROOT, 'bt-data', `${sym.toLowerCase()}-1min.json`)) || [];
  const vol = readGz(path.join(ROOT, 'bt-data', 'index-1min-volume', `${sym.toLowerCase()}-${day}_${day}.json.gz`));
  const vm = new Map(((vol && vol.rows) || []).map((r) => [Date.parse(r[0]), r[1]]));
  const all = [];
  for (const r of a) {
    if (!Array.isArray(r)) continue;
    const t = Date.parse(r[0]); if (!isNum(t)) continue;
    all.push({ t, o: r[1], h: r[2], l: r[3], c: r[4], v: vm.has(t) ? vm.get(t) : null });
  }
  return { today: all.filter((b) => ymd(b.t) === day), before: all.filter((b) => ymd(b.t) < day) };
}

/* ─────────────── compare (pure) ─────────────── */
/** bot vs official bars of one timeframe; `endMin` = first minute-of-day NOT verifiable (equity 915) */
function compareTf(bot, off, tf, { endMin = 930, hasVol = true } = {}) {
  const inWin = (b) => mod(b.t) >= 555 && mod(b.t) < endMin;
  const B = bot.filter(inWin), O = off.filter(inWin);
  const om = new Map(O.map((b) => [b.t, b])), bm = new Map(B.map((b) => [b.t, b]));
  let both = 0, ohlcOk = 0, volBoth = 0, volOk = 0, onGrid = 0, closeOk = 0, inside = 0; const bad = [], vbad = [];
  for (const b of B) {
    if ((mod(b.t) - 555) % tf === 0 && b.t % MIN === 0) onGrid++;
    const o = om.get(b.t); if (!o) continue; both++;
    const ok = ['o', 'h', 'l', 'c'].every((k) => isNum(b[k]) && Math.abs(b[k] - o[k]) <= TICK + 1e-9);
    if (Math.abs(b.c - o.c) <= TICK + 1e-9) closeOk++;
    if (b.h <= o.h + TICK + 1e-9 && b.l >= o.l - TICK - 1e-9) inside++;   // a SAMPLED candle stays inside the real range
    if (ok) ohlcOk++; else if (bad.length < 3) bad.push(`${hm(b.t)} bot ${[b.o, b.h, b.l, b.c].join('/')} off ${[o.o, o.h, o.l, o.c].join('/')}`);
    if (hasVol && isNum(b.v) && isNum(o.v) && o.v > 0) {
      volBoth++;
      if (Math.abs(b.v - o.v) / o.v * 100 <= BAR.volTolPct) volOk++; else if (vbad.length < 3) vbad.push(`${hm(b.t)} bot ${b.v} off ${o.v}`);
    }
  }
  return { bot: B.length, off: O.length, both, ohlcOk, closeOk, inside, volBoth, volOk, onGrid,
    missing: O.filter((b) => !bm.has(b.t)).length, extra: B.filter((b) => !om.has(b.t)).length,
    unverifiable: bot.filter((b) => mod(b.t) >= endMin && mod(b.t) < 930).length, bad, vbad };
}
const sumRows = (rows) => rows.reduce((s, r) => { for (const k of ['bot', 'off', 'both', 'ohlcOk', 'closeOk', 'inside', 'volBoth', 'volOk', 'onGrid', 'missing', 'extra', 'unverifiable']) s[k] = (s[k] || 0) + (r[k] || 0); return s; }, {});
const pct = (a, b) => (b ? (a / b) * 100 : null);
function verdict(s) {
  const o = pct(s.ohlcOk, s.both), v = pct(s.volOk, s.volBoth), mi = pct(s.missing, s.off), ex = pct(s.extra, s.bot), g = pct(s.onGrid, s.bot);
  return { ohlcPct: o, closePct: pct(s.closeOk, s.both), insidePct: pct(s.inside, s.both), volPct: v, missPct: mi, extraPct: ex, gridPct: g,
    C1: o === null ? null : o >= BAR.ohlcPct, C2: v === null ? null : v >= BAR.volPct,
    C3: mi === null ? null : mi <= BAR.missPct && ex <= BAR.extraPct, C4grid: g === null ? null : g === 100 };
}

/* ─────────────── official option bars (governed fetch, cached) ─────────────── */
async function officialOptions(day, legs, { fetch = false, maxCalls = 45 } = {}) {
  const cacheFile = path.join(ROOT, 'reports', `phase2-official-opt-${day}.json`);
  const cache = readJson(cacheFile) || { day, source: 'Dhan /v2/charts/intraday 1-min, via dhan-history (no vendor fallback)', legs: {} };
  const need = legs.filter((l) => !cache.legs[l.key]);
  let calls = 0; const errors = [];
  if (fetch && need.length) {
    process.env.DHAN_CHART_MIN_GAP_MS = String(Math.max(1500, Number(process.env.DHAN_CHART_MIN_GAP_MS || 0)));
    const H = require(path.join(ROOT, 'dhan-history.js'));
    const hist = new H({}); hist.noUpstoxFallback = true;
    for (const l of need) {
      if (calls >= maxCalls) { errors.push(`call cap ${maxCalls} reached`); break; }
      const id = hist.resolveOption(l.sym, { expiry: l.expiry || null, strike: l.strike, type: l.type });
      if (!id) { errors.push(`${l.key}: not in contract master`); continue; }
      calls++;
      try {
        const rows = await hist.intraday(id, { interval: '1', from: day, to: day });
        cache.legs[l.key] = { securityId: id.securityId, expiry: id.expiry, fetchedAt: new Date().toISOString(), rows: rows.map((r) => [r.ts, r.open, r.high, r.low, r.close, r.volume]) };
      } catch (e) { errors.push(`${l.key}: ${String(e.message || e).slice(0, 120)}`); }
      await new Promise((r) => setTimeout(r, 1500));
    }
    fs.writeFileSync(cacheFile, JSON.stringify(cache));
  }
  return { cache, calls, errors, cacheFile };
}
const optBars = (rows) => (rows || []).filter((r) => r[1] > 0 && r[2] > 0 && r[3] > 0 && r[4] > 0).map((r) => ({ t: Math.floor(r[0] / MIN) * MIN, o: r[1], h: r[2], l: r[3], c: r[4], v: isNum(r[5]) ? r[5] : null }));

/* ─────────────── ema-cross stock alerts vs the official candles (C5) ─────────────── */
/** each alert's candle (at = close time) against the official 5-min bar: close > 1 tick, EMA9 > 0.05 %, EMA9/21 order */
function checkStockAlerts(list, day) {
  const off5 = new Map();
  const stockOff = (s) => { if (!off5.has(s)) { const today = officialStock(s, day).today; const agg = C.aggregate([...warmHistory(s, day), ...today], 5, CFG); const cl = agg.map((b) => b.c);
    off5.set(s, { m: new Map(agg.map((b, i) => [b.t, i])), agg, e9: IND.ema(cl, 9, CFG.indicators.emaSeed), e21: IND.ema(cl, 21, CFG.indicators.emaSeed) }); } return off5.get(s); };
  const sa = { n: 0, checked: 0, closeOff: 0, ema9Over: 0, sideFlip: 0, ex: [] };
  for (const a of list) {
    sa.n++; const o = stockOff(a.symbol); const i = o.m.get(a.at - 5 * MIN); if (i === undefined) continue; sa.checked++;
    const b = o.agg[i]; let why = null;
    if (Math.abs(b.c - a.close) > TICK + 1e-9) { sa.closeOff++; why = `close ${a.close} vs ${b.c}`; }
    if (isNum(a.ema9) && Math.abs(a.ema9 - o.e9[i]) / b.c * 100 > 0.05) { sa.ema9Over++; why = (why ? why + '; ' : '') + `ema9 ${a.ema9} vs ${o.e9[i].toFixed(2)}`; }
    /* T77 (2026-10-12): the alert's EMA9/21 order is its SIDE (CALL / raw BUY needs EMA9 > EMA21, PUT needs EMA9 < EMA21).
       Before, the sign of the alert's 2-decimal ROUNDED ema9 - ema21 was compared: a real cross by < 0.005 rounds to a
       tie (sign 0) and was counted as a flip. Ties in the stored numbers are now counted separately (roundedTie). */
    const want = a.lean === 'PUT' ? -1 : 1;
    if (isNum(a.ema9) && isNum(a.ema21) && a.ema9 === a.ema21) sa.roundedTie = (sa.roundedTie || 0) + 1;
    if (isNum(a.ema9) && isNum(a.ema21) && Math.sign(o.e9[i] - o.e21[i]) !== want) { sa.sideFlip++; why = (why ? why + '; ' : '') + 'EMA9/21 order differs on official'; }
    if (why && sa.ex.length < 6) sa.ex.push(`${a.symbol} ${a.time} ${a.lean}: ${why}`);
  }
  return sa;
}

/* ─────────────── T77: replay the FINAL-candle ema-cross on the recorded day (0 broker calls) ───────────────
 * The PRODUCTION ema-cross.js decides, through the PRODUCTION door (the scanner's candles.js finalAt on a CandleBuilder),
 * on the official 1-min minutes as the scanner would have held them: warm history + today's minutes upserted as they
 * settle (minute end + finalize lag + readDelaySec, settledBy = that time). The provisional candles are the ones the
 * bot recorded live (ema-cross-candles-<day>.json, exact:false). Clock: each 5-min close + 1.5 s (provisional pass),
 * then + readDelaySec (FINAL decisions). Contracts have no official source here (as live): they never fire.
 * `poisonAfter` (ms): every official minute from then on is changed dramatically — the alerts up to it must not move. */
/* T83 (2026-10-12): { ws: true } replays the WebSocket path instead — no trade ticks were ever stored, so each official minute
 * is turned into four exchange-stamped trades (open :05, the first extreme :20, the other :40, close :55; its volume split
 * across them; received 300 ms later) fed through CandleBuilder.wsTick, and ema-cross decides at each close + close grace +
 * 150 ms (its boundary timer). The ticks reproduce the official minute exactly, so this proves the PATH on a real day
 * (same alerts as the REST-FINAL replay, decided ~1.65 s after the close) — not the live WebSocket's accuracy, which only
 * the 15:35 reconcile can measure. */
function wsTicksOf(rows) {
  const out = [];
  for (const r of rows) {
    const up = r.close >= r.open, v = isNum(r.volume) ? r.volume : 0, q = Math.floor(v / 4);
    const px = [r.open, up ? r.low : r.high, up ? r.high : r.low, r.close], at = [5, 20, 40, 55], vol = [q, q, q, v - 3 * q];
    for (let i = 0; i < 4; i++) out.push({ exch: r.ts + at[i] * 1000, recv: r.ts + at[i] * 1000 + 300, ltp: px[i], dv: vol[i] });
  }
  return out;
}
function replayEmaCross(day, { poisonAfter = null, readDelaySec = 20, upTo = null, ws = false } = {}) {
  const os = require('os');
  const ec = readJson(path.join(ROOT, 'data', 'orb-scanner', `ema-cross-candles-${day}.json`));
  if (!ec || !ec.items) return { error: `no ema-cross-candles-${day}.json` };
  const lagMs = CFG.candles.finalizeLagSec * 1000, TF = 5 * MIN, at = (h, m) => Date.parse(`${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);
  const src = new Map();
  for (const key of Object.keys(ec.items)) {
    if (!key.startsWith('S:')) continue;
    const sym = key.slice(2), warm = warmHistory(sym, day), today = officialStock(sym, day).today;
    if (!warm.length || !today.length) continue;
    const B = new C.CandleBuilder(CFG, sym);
    const toRow = (b) => ({ ts: b.t, open: b.o, high: b.h, low: b.l, close: b.c, volume: b.v });
    B.upsert1m(warm.map(toRow));
    const mins = today.map((b) => (poisonAfter !== null && b.t >= poisonAfter ? { ...b, o: b.o * 0.7, h: b.h * 0.7, l: b.l * 0.7, c: b.c * 0.7 } : b)).map(toRow);
    src.set(sym, { B, mins, k: 0, warm, ticks: ws ? wsTicksOf(mins) : null, cum: 0 });
    if (ws) B.wsTick({ exch: at(9, 0), recv: at(9, 0) + 300, ltp: mins.length ? mins[0].open : 1, cum: 0 });   // the subscription snapshot
  }
  const GRACE = CFG.candles.wsCloseGraceMs;
  const finalSource = ws ? { ws: true, finalAt: (sym, tf, b, T) => {
    const s = src.get(sym); if (!s) return { state: 'WAIT', reason: 'NO FINAL SOURCE', detail: 'no official file' };
    while (s.k < s.ticks.length && s.ticks[s.k].recv <= T) { const x = s.ticks[s.k++]; s.cum += x.dv; s.B.wsTick({ exch: x.exch, recv: x.recv, ltp: x.ltp, cum: s.cum }); }
    return C.finalAt(s.B, tf, b, T, { ws: true, feedAt: T - 100 });
  } } : { finalAt: (sym, tf, b, T) => {
    const s = src.get(sym); if (!s) return { state: 'WAIT', reason: 'NO FINAL SOURCE', detail: 'no official file' };
    const upto = []; while (s.k < s.mins.length && s.mins[s.k].ts + MIN + lagMs + readDelaySec * 1000 <= T) upto.push(s.mins[s.k++]);
    if (upto.length) s.B.upsert1m(upto, { settledBy: T });
    return C.finalAt(s.B, tf, b, T);
  } };
  const realNow = Date.now; let clock = at(8, 0); Date.now = () => clock;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-emax-'));
  try {
    delete require.cache[require.resolve(path.join(ROOT, 'ema-cross.js'))];
    const ex = require(path.join(ROOT, 'ema-cross.js'))(null, { dir: tmp, hist: {}, quoteBatch: null, cfgFile: path.join(tmp, 'none.json'), noTimer: true, finalSource, finalizeLagMs: lagMs, closeGraceMs: GRACE, wsBars: null });
    ex.S.day = day; ex.S.liveSince = clock;
    for (const [sym, s] of src) {
      const past = C.aggregate(s.warm, 5, CFG).map((b) => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, day: ymd(b.t), exact: true })).slice(-300);
      const prev = s.warm[s.warm.length - 1];
      ex.S.items.set('S:' + sym, { key: 'S:' + sym, kind: 'STOCK', sym, list: 'replay', past, short: false, cand: new Map(), liveFrom: null, todayRead: true, ltp: null, prevClose: prev ? prev.c : null,
        state: null, decidedT: null, wait: null, provX: null, e9: null, e21: null, e50: null });
    }
    const live = new Map(Object.entries(ec.items).filter(([k]) => k.startsWith('S:')).map(([k, rows]) => [k, new Map(rows.map((r) => [r[0], r]))]));
    const end = upTo || at(15, 30);
    for (let b = at(9, 15); b + TF <= end; b += TF) {
      clock = b + TF + 1500;
      for (const it of ex.S.items.values()) {
        const r = live.get(it.key) && live.get(it.key).get(b); if (!r) continue;
        it.cand.set(b, { t: b, c: r[1], o: r[3] ?? r[1], h: r[4] ?? r[1], l: r[5] ?? r[1], v: r[7] ?? null, exact: false, provider: r[6] || null }); it.ltp = r[1];
      }
      ex.evaluate(b, day);
      if (ws) { clock = b + TF + GRACE + 150; ex.onBoundary(clock); continue; }   // the boundary timer
      clock = b + TF + lagMs + readDelaySec * 1000 + 1000; ex.decideFinal(day, clock);
    }
    clock = end + 60e3 + lagMs + readDelaySec * 1000; ex.decideFinal(day, clock);
    const fin = JSON.parse(JSON.stringify(ex.S.final)); delete fin.decideLatMs;
    return { symbols: src.size, stockAlerts: ex.S.stockAlerts.map((a) => ({ ...a })), alerts: ex.S.alerts.map((a) => ({ ...a })), final: fin, latency: ex.latencyView(), tmp };
  } finally { Date.now = realNow; }
}
async function emaCrossOnly(day) {
  const stored = readJson(path.join(ROOT, 'data', 'orb-scanner', `ema-cross-${day}.json`));
  const oldCheck = stored ? checkStockAlerts(stored.stockAlerts || [], day) : null;
  const t0 = Date.now();
  const R = replayEmaCross(day);
  if (R.error) { console.log(JSON.stringify(R)); return; }
  const newCheck = checkStockAlerts(R.stockAlerts, day);
  /* the raw stock alerts (BUY side) — same check on their close */
  const rawStock = R.alerts.filter((a) => a.kind === 'STOCK').map((a) => ({ ...a, lean: 'RAW', symbol: a.symbol }));
  const rawCheck = checkStockAlerts(rawStock, day);
  /* poison (§27) + truncation (§28) at 12:00: the alerts up to 12:00 must be identical */
  const T = Date.parse(`${day}T12:00:00+05:30`);
  const sig = (r) => r.stockAlerts.concat(r.alerts).filter((a) => a.at <= T).map((a) => JSON.stringify({ id: a.id, at: a.at, lean: a.lean || null, side: a.side || null, score: a.score ?? null, close: a.close, ema9: a.ema9, ema21: a.ema21, ema50: a.ema50 })).sort();
  const P = replayEmaCross(day, { poisonAfter: T }), Tr = replayEmaCross(day, { upTo: T });
  const base = sig(R);
  const out = {
    day, tool: 'phase2-verify-day --only ema-cross (T77)', dhanCalls: 0, ms: Date.now() - t0,
    stored: oldCheck ? { note: 'alerts the PRE-T77 code emitted live on 10-12 (history, unchanged)', ...oldCheck, repaints: oldCheck.closeOff + oldCheck.sideFlip } : null,
    replay: { symbols: R.symbols, stockAlerts: newCheck.n, checked: newCheck.checked, closeOff: newCheck.closeOff, ema9Over: newCheck.ema9Over, sideFlip: newCheck.sideFlip,
      repaints: newCheck.closeOff + newCheck.sideFlip, examples: newCheck.ex, rawStockAlerts: rawCheck.n, rawCloseOff: rawCheck.closeOff, rawSideFlip: rawCheck.sideFlip,
      contractAlerts: R.alerts.filter((a) => a.kind !== 'STOCK').length, final: R.final },
    poison: { at: '12:00', alertsUpToT: base.length, identical: JSON.stringify(base) === JSON.stringify(sig(P)) },
    truncation: { at: '12:00', identical: JSON.stringify(base) === JSON.stringify(sig(Tr)) },
  };
  out.verdictC5 = out.replay.repaints === 0 && out.replay.rawCloseOff === 0 && out.replay.rawSideFlip === 0 && out.poison.identical && out.truncation.identical ? 'PASS' : 'FAIL';
  const file = path.join(ROOT, 'reports', `phase2-verify-${day}-ema-cross-final.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ ...out, replay: { ...out.replay, final: { ...out.replay.final, examples: out.replay.final.examples.slice(0, 4) } } }, null, 1));
}

/* T83: the WebSocket path on the recorded day vs the REST-FINAL path (0 broker calls) */
async function emaCrossWs(day) {
  const t0 = Date.now();
  const REST = replayEmaCross(day), WS = replayEmaCross(day, { ws: true });
  if (REST.error || WS.error) { console.log(JSON.stringify(REST.error ? REST : WS)); return; }
  const T = Date.parse(`${day}T12:00:00+05:30`);
  const sigOf = (r, upto = Infinity) => r.stockAlerts.concat(r.alerts).filter((a) => a.at <= upto).map((a) => JSON.stringify({ id: a.id, at: a.at, lean: a.lean || null, side: a.side || null, score: a.score ?? null, close: a.close, ema9: a.ema9, ema21: a.ema21, ema50: a.ema50 })).sort();
  const a = sigOf(REST), b = sigOf(WS);
  const onlyRest = a.filter((x) => !b.includes(x)), onlyWs = b.filter((x) => !a.includes(x));
  const chk = checkStockAlerts(WS.stockAlerts, day);
  const P = replayEmaCross(day, { ws: true, poisonAfter: T }), Tr = replayEmaCross(day, { ws: true, upTo: T });
  const out = {
    day, tool: 'phase2-verify-day --only ema-cross-ws (T83)', dhanCalls: 0, ms: Date.now() - t0,
    method: 'official 1-min minutes → 4 synthetic exchange-stamped trades each (o :05, extremes :20/:40, c :55, +300 ms receive) → CandleBuilder.wsTick → ema-cross decides at close + grace + 150 ms. Proves the path on a real day; NOT the live WebSocket accuracy (that is the 15:35 reconcile).',
    symbols: WS.symbols, rest: { stockAlerts: REST.stockAlerts.length, rawAlerts: REST.alerts.length, latency: REST.latency.stockAlerts },
    ws: { stockAlerts: WS.stockAlerts.length, rawAlerts: WS.alerts.length, latency: WS.latency, bySrc: WS.final.bySrc, decided: WS.final.decided, waits: WS.final.waits,
      repaints: chk.closeOff + chk.sideFlip, checked: chk.checked, examples: chk.ex },
    sameAlerts: { identical: onlyRest.length === 0 && onlyWs.length === 0, onlyRest: onlyRest.slice(0, 10), onlyWs: onlyWs.slice(0, 10), n: a.length },
    poison: { at: '12:00', identical: JSON.stringify(sigOf(WS, T)) === JSON.stringify(sigOf(P, T)), alertsUpToT: sigOf(WS, T).length },
    truncation: { at: '12:00', identical: JSON.stringify(sigOf(WS, T)) === JSON.stringify(sigOf(Tr, T)) },
  };
  out.verdict = out.sameAlerts.identical && out.ws.repaints === 0 && out.poison.identical && out.truncation.identical && (out.ws.latency.stockAlerts.p90Sec ?? 0) <= 5 ? 'PASS' : 'FAIL';
  const file = path.join(ROOT, 'reports', `phase2-verify-${day}-ema-cross-ws.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
}

/* ─────────────── --only ws-bars (T78): the WebSocket-TRADE option 1-min bars of the day vs official Dhan 1-min ───────────────
 * Source: data/ema-scanner/ws-bars/<day>-1m.jsonl.gz (ema-scanner/ws-bars.js, lock holder only; one gzip member per minute
 * job, lines { t, m, tf: 1, bars: { key: [o, h, l, c, v, ticks] }, untraded, uncovered }). Keys: index 'NIFTY|CE|22350',
 * stock ladder 'SYM|CE|strike|expiry'. Live since the 20:02 restart of 2026-10-12 → the first session is 2026-10-13.
 * Legs (fixed before looking, the same rule as the L1 / L2 run of 10-12): NIFTY ATM ±2, BANKNIFTY ATM ±1, SENSEX ATM ±1,
 * CE + PE, and the 10 OPT_STOCKS' ATM CE / PE — ATM from the OFFICIAL underlying at 12:00, else (no official file yet) the
 * strike whose CE and PE ws closes at 12:00 are nearest (parity), and the report says which.
 * Same pass bar (BAR: C1 OHLC ≥ 99 %, C2 volume ≥ 99 % within 2 %, C3 missing / extra ≤ 1 %, grid 100 %), tf 1 and 5.
 *   --dry    0 Dhan calls, writes nothing: which files exist, which legs would be compared / fetched.  */
function readWsBarsDay(file) {
  if (!fs.existsSync(file)) return null;
  let txt; try { txt = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'); } catch (e) { return { error: `unreadable ${path.basename(file)}: ${e.message}` }; }
  const byKey = new Map(); let lines = 0, untraded = 0, uncovered = 0, bad = 0;
  for (const l of txt.split('\n')) {
    if (!l.trim()) continue;
    let r; try { r = JSON.parse(l); } catch (_) { bad++; continue; }       // a torn last line: counted, not guessed
    if (!r || r.tf !== 1 || !isNum(r.t)) { bad++; continue; }
    lines++; untraded += r.untraded || 0; uncovered += r.uncovered || 0;
    for (const [k, b] of Object.entries(r.bars || {})) {
      if (!Array.isArray(b) || !isNum(b[3])) continue;
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push({ t: r.t, o: b[0], h: b[1], l: b[2], c: b[3], v: isNum(b[4]) ? b[4] : null, ticks: b[5] ?? null });
    }
  }
  for (const a of byKey.values()) a.sort((x, y) => x.t - y.t);
  return { byKey, lines, untraded, uncovered, bad };
}
/** key → { sym, type, strike, expiry } for both key shapes */
function wsKeyParts(k) {
  const p = String(k).split('|');
  return { sym: p[0], type: p[1], strike: Number(p[2]), expiry: p[3] || null };
}
/** the ATM legs of the day, chosen by the rule above; `spotOf(sym)` = official 12:00 close or null */
function pickWsLegs(byKey, spotOf) {
  const legs = [], why = [];
  const groups = new Map();                                                  // sym → Map(strike → {CE key, PE key})
  for (const k of byKey.keys()) { const x = wsKeyParts(k); if (!['CE', 'PE'].includes(x.type) || !isNum(x.strike)) continue; if (!groups.has(x.sym)) groups.set(x.sym, new Map()); const g = groups.get(x.sym); if (!g.has(x.strike)) g.set(x.strike, {}); g.get(x.strike)[x.type] = k; }
  const at12 = (k) => { const b = (byKey.get(k) || []).filter((x) => mod(x.t) <= 720).pop(); return b ? b.c : null; };
  const want = { ...IDX_OPT }; for (const s of OPT_STOCKS) want[s] = 0;
  for (const [sym, n] of Object.entries(want)) {
    const g = groups.get(sym); if (!g) { why.push(`${sym}: no ws bars`); continue; }
    const ks = [...g.keys()].sort((a, b) => a - b);
    let spot = spotOf(sym), basis = 'official 12:00 underlying';
    let ai;
    if (isNum(spot)) ai = ks.reduce((bi, k, i) => (Math.abs(k - spot) < Math.abs(ks[bi] - spot) ? i : bi), 0);
    else {
      basis = 'parity: CE ≈ PE ws close at 12:00 (no official underlying file)';
      let best = null; ks.forEach((k, i) => { const c = at12(g.get(k).CE), p = at12(g.get(k).PE); if (isNum(c) && isNum(p) && (best === null || Math.abs(c - p) < best.d)) best = { i, d: Math.abs(c - p) }; });
      if (!best) { why.push(`${sym}: no spot and no CE/PE pair at 12:00`); continue; }
      ai = best.i;
    }
    for (let d = -n; d <= n; d++) { const k = ks[ai + d]; if (!isNum(k)) continue; for (const t of ['CE', 'PE']) { const key = g.get(k)[t]; if (key) { const x = wsKeyParts(key); legs.push({ src: 'WS', key, sym, strike: k, type: t, expiry: x.expiry, basis }); } } }
  }
  return { legs, why };
}
async function wsBarsVerify(day, { dry = false, fetch = false, maxCalls = 45 } = {}) {
  const t0 = Date.now();
  const dir = path.join(ROOT, 'data', 'ema-scanner', 'ws-bars');
  const file = path.join(dir, `${day}-1m.jsonl.gz`);
  const W = readWsBarsDay(file);
  const recFile = path.join(dir, `${day}-reconcile.jsonl`), lateFile = path.join(dir, `${day}-late-ticks.jsonl`);
  const countLines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).length; } catch (_) { return null; } };
  const head = { day, tool: 'phase2-verify-day --only ws-bars (T78)', bars: 'ws-trades', file: path.relative(ROOT, file), exists: !!W && !W.error,
    reconcileMismatchRows: countLines(recFile), lateTickRows: countLines(lateFile) };
  if (!W || W.error) {
    const out = { ...head, dhanCalls: 0, verdict: 'NO_DATA', why: W && W.error ? W.error : `no ${head.file} — ws-bars writes it from the first session after the 2026-10-12 20:02 restart (lock holder only)` };
    console.log(JSON.stringify(out, null, 1)); return out;
  }
  /* expiry for index legs: the one ws-bars subscribed (alerts-prob.indexExpiry, market-calendar), else the nearest listed */
  let prob = null, cal = null;
  try { prob = require(path.join(ROOT, 'alerts-prob.js')); cal = require(path.join(ROOT, 'market-calendar')); } catch (e) { head.expiryNote = `indexExpiry unavailable (${e.message}) — nearest listed expiry used`; }
  const spotOf = (sym) => { const off = IDX_OPT[sym] !== undefined ? officialIndex(sym, day).today : officialStock(sym, day).today; const b = off.filter((x) => mod(x.t) <= 720).pop(); return b ? b.c : null; };
  const P = pickWsLegs(W.byKey, spotOf);
  for (const l of P.legs) if (!l.expiry && prob) { try { l.expiry = prob.indexExpiry(l.sym, day, cal) || null; } catch (e) { l.expiryError = e.message; } }
  const cacheFile = path.join(ROOT, 'reports', `phase2-official-opt-${day}.json`);
  const cached = (readJson(cacheFile) || { legs: {} }).legs;
  const need = P.legs.filter((l) => !cached[l.key]);
  if (dry) {
    const out = { ...head, dry: true, dhanCalls: 0, wrote: null, minuteLines: W.lines, contracts: W.byKey.size, untradedMinutes: W.untraded, uncoveredMinutes: W.uncovered, badLines: W.bad,
      legs: P.legs.map((l) => `${l.key}${l.expiry && !l.key.includes(l.expiry) ? ' ' + l.expiry : ''} (${l.basis})`), legNotes: P.why, officialCached: P.legs.length - need.length,
      wouldFetch: need.length, callCap: maxCalls, note: `run after 15:45 with --fetch (≤ ${maxCalls} governed Dhan calls, 1.5 s gap) for the official bars` };
    console.log(JSON.stringify(out, null, 1)); return out;
  }
  const f = await officialOptions(day, P.legs, { fetch, maxCalls });
  const rows = [], agg = { 1: [], 5: [] };
  for (const l of P.legs) {
    const c = f.cache.legs[l.key]; if (!c) { rows.push({ inst: l.key, note: 'official not fetched' }); continue; }
    const off1 = optBars(c.rows).filter((b) => ymd(b.t) === day), bot1 = W.byKey.get(l.key) || [];
    for (const tf of [1, 5]) {
      const r = compareTf(tf === 1 ? bot1 : C.aggregate(bot1, tf, CFG), tf === 1 ? off1 : C.aggregate(off1, tf, CFG), tf, {});
      agg[tf].push(r); rows.push({ src: 'WS option (ws-bars, trades)', inst: `${l.key} ${c.expiry}`, tf, ...r });
    }
  }
  const summary = [1, 5].map((tf) => { const s = sumRows(agg[tf]); return { name: `WS option ${tf}m (ws-trades)`, tf, n: agg[tf].length, ...s, ...verdict(s) }; });
  const pass = summary.every((s) => s.C1 === true && s.C2 !== false && s.C3 === true && s.C4grid === true);
  const out = { ...head, dhanCalls: f.calls, fetchErrors: f.errors, minuteLines: W.lines, contracts: W.byKey.size, untradedMinutes: W.untraded, uncoveredMinutes: W.uncovered,
    legs: P.legs.length, legNotes: P.why, bar: BAR, summary, rows, verdict: summary.every((s) => s.both > 0) ? (pass ? 'PASS' : 'FAIL') : 'INCOMPLETE', ms: Date.now() - t0 };
  const outFile = path.join(ROOT, 'reports', `phase2-verify-${day}-ws-bars.json`);
  fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ ...out, rows: undefined, report: path.relative(ROOT, outFile) }, null, 1));
  return out;
}

/* ─────────────── main ─────────────── */
async function main() {
  const day = arg('day', '2026-10-12');
  if (arg('only') === 'ema-cross') return emaCrossOnly(day);
  if (arg('only') === 'ema-cross-ws') return emaCrossWs(day);
  if (arg('only') === 'ws-bars') return wsBarsVerify(day, { dry: process.argv.includes('--dry'), fetch: process.argv.includes('--fetch'), maxCalls: Math.min(50, Number(arg('max-calls', 45))) });
  const out = { day, bar: BAR, tick: TICK, sources: {}, rows: [], cards: null, tickPath: null, tail: null, fetch: null };

  /* L2 stocks 5-min */
  const ec = readJson(path.join(ROOT, 'data', 'orb-scanner', `ema-cross-candles-${day}.json`));
  const ecBars = (k) => ((ec && ec.items && ec.items[k]) || []).map((r) => ({ t: r[0], c: r[1], o: r[3], h: r[4], l: r[5], v: isNum(r[7]) ? r[7] : null, prov: r[6] }));
  const offStock = new Map(STOCKS.map((s) => [s, officialStock(s, day)]));
  const stock5 = [];
  for (const s of STOCKS) {
    const bot = ecBars('S:' + s); const off = C.aggregate(offStock.get(s).today, 5, CFG);
    if (!bot.length || !off.length) { out.rows.push({ src: 'L2', inst: s, tf: 5, note: 'no data' }); continue; }
    const r = compareTf(bot, off, 5, { endMin: 915 }); stock5.push(r);
    out.rows.push({ src: 'L2 stock 5m (ema-cross, live)', inst: s, tf: 5, ...r, providers: [...new Set(bot.map((b) => b.prov))].join(',') });
  }

  /* index option legs (L1) + stock option legs (L2) — choose legs from the OFFICIAL underlying at 12:00 */
  const oc = readJson(path.join(ROOT, 'data', 'opt-candles', `${day}.json`));
  const legs = [];
  const at12 = (bars) => { const b = bars.filter((x) => mod(x.t) <= 720).pop(); return b ? b.c : null; };
  for (const [inst, n] of Object.entries(IDX_OPT)) {
    const spot = at12(officialIndex(inst, day).today); if (!isNum(spot) || !oc) continue;
    const strikes = [...new Set(Object.keys(oc.series).filter((k) => k.startsWith(inst + '|')).map((k) => Number(k.split('|')[1])))].sort((a, b) => a - b);
    const ai = strikes.reduce((bi, k, i) => (Math.abs(k - spot) < Math.abs(strikes[bi] - spot) ? i : bi), 0);
    for (let d = -n; d <= n; d++) { const k = strikes[ai + d]; if (!isNum(k)) continue; for (const t of ['CE', 'PE']) if (oc.series[`${inst}|${k}|${t}`]) legs.push({ src: 'L1', key: `${inst}|${k}|${t}`, sym: inst, strike: k, type: t, expiry: null }); }
  }
  for (const s of OPT_STOCKS) {
    const spot = at12(offStock.get(s).today); if (!isNum(spot) || !ec) continue;
    for (const t of ['CE', 'PE']) {
      const ks = Object.keys(ec.items).filter((k) => k.startsWith(`${s}|${t}|`));
      if (!ks.length) continue;
      const k = ks.reduce((a, b) => (Math.abs(Number(b.split('|')[2]) - spot) < Math.abs(Number(a.split('|')[2]) - spot) ? b : a));
      const [, , strike, expiry] = k.split('|');
      legs.push({ src: 'L2', key: k, sym: s, strike: Number(strike), type: t, expiry });
    }
  }
  const f = await officialOptions(day, legs, { fetch: process.argv.includes('--fetch'), maxCalls: Number(arg('max-calls', 45)) });
  out.fetch = { legs: legs.length, calls: f.calls, errors: f.errors, cached: Object.keys(f.cache.legs).length, cacheFile: path.relative(ROOT, f.cacheFile) };
  const idxOptAgg = { 1: [], 3: [], 5: [], 15: [] }, stkOpt5 = [];
  for (const l of legs) {
    const c = f.cache.legs[l.key]; if (!c) { out.rows.push({ src: l.src, inst: l.key, note: 'official not fetched' }); continue; }
    const off1 = optBars(c.rows).filter((b) => ymd(b.t) === day);
    if (l.src === 'L1') {
      const bot1 = oc.series[l.key].map((r) => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: null }));
      for (const tf of [1, 3, 5, 15]) {
        const r = compareTf(tf === 1 ? bot1 : C.aggregate(bot1, tf, CFG), tf === 1 ? off1 : C.aggregate(off1, tf, CFG), tf, { hasVol: false });
        idxOptAgg[tf].push(r); out.rows.push({ src: 'L1 index option (opt-candles, live ticks)', inst: l.key + ' ' + c.expiry, tf, ...r });
      }
    } else {
      const r = compareTf(ecBars(l.key), C.aggregate(off1, 5, CFG), 5, {}); stkOpt5.push(r);
      out.rows.push({ src: 'L2 stock option 5m (ema-cross, live)', inst: l.key, tf: 5, ...r });
    }
  }

  /* L3 tick path, the same 20 stocks */
  const blast = P2.readBlastDay(path.join(ROOT, 'data', 'blast-watch', 'min', `${day}.jsonl.gz`), (k) => k.startsWith('S:'));
  const tp = [];
  if (blast) for (const s of STOCKS) { const sm = blast.get('S:' + s); if (sm && offStock.get(s).today.length) tp.push({ sym: s, ...P2.tickPathCheck(sm, offStock.get(s).today) }); }
  const tps = { symbols: tp.length, samples: tp.reduce((a, r) => a + r.samples, 0), inside: tp.reduce((a, r) => a + r.inside, 0), volWindows: tp.reduce((a, r) => a + r.volWindows, 0), volOk: tp.reduce((a, r) => a + r.volOk, 0), examples: tp.filter((r) => r.examples.length).slice(0, 4).map((r) => `${r.sym} ${JSON.stringify(r.examples[0])}`) };
  out.tickPath = { ...tps, insidePct: pct(tps.inside, tps.samples), volPct: pct(tps.volOk, tps.volWindows) };

  /* L4 cards: stamps + repaint, recomputed on the official candles with the scanner's own EMA/cross code */
  /* T80 (docs/198 §63): one card per EVENT line — an `_update` line (the option pick added after the event, same id)
     is not a second card. Before T80 every line counted: the 54 pick lines of 10-12 were "54 duplicate ids" and the 54
     picked cards were counted twice in repaint `fired`. */
  const ledger = P2.cardLedger(fs.readFileSync(path.join(ROOT, 'data', 'ema-scanner', `cards-${day}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)));
  const cards = ledger.cards;
  const dupIds = ledger.dupEventIds.map((id) => [id, ledger.dupEventCount[id]]);
  const dupIdentical = null;
  const series = new Map();
  const seriesFor = (sym, kind, tf) => {
    const k = `${sym}:${tf}`; if (series.has(k)) return series.get(k);
    let bars;
    if (kind === 'index') { const o = officialIndex(sym, day); bars = [...o.before.filter((b) => b.t > Date.parse(day) - 30 * 86400e3), ...o.today]; }
    else { const o = officialStock(sym, day); bars = [...warmHistory(sym, day), ...o.today]; }
    const agg = C.aggregate(bars, tf, CFG); const closes = agg.map((b) => b.c);
    const v = { agg, idx: new Map(agg.map((b, i) => [b.t, i])), e9: IND.ema(closes, CFG.indicators.emaFast, CFG.indicators.emaSeed), e21: IND.ema(closes, CFG.indicators.emaSlow, CFG.indicators.emaSeed) };
    series.set(k, v); return v;
  };
  const st = { n: cards.length, lines: ledger.lines, pickUpdates: ledger.updates, grid: 0, endOk: 0, idOk: 0, calcOk: 0, emitOk: 0,
    dupIds: dupIds.length, dupExtraRows: ledger.dupEventRows, dupIdentical, keyClash: ledger.keyClash.length, updateMismatch: ledger.updateMismatch.length,
    orphanUpdates: ledger.orphanUpdates.length, unique: ledger.unique, late: cards.filter((c) => c.late).length };
  const rp = { checked: 0, noOfficial: 0, closeChanged: 0, crossMissing: 0, crossFlipped: 0, emaMaxPct: 0, emaOverTol: 0, fired: 0, firedRepaint: 0, examples: [] };
  const byKind = {};
  for (const c of cards) {
    const tfMs = c.tf * MIN;
    if ((mod(c.barT) - 555) % c.tf === 0) st.grid++;
    if (c.barEnd === c.barT + tfMs) st.endOk++;
    const idT = Date.parse((String(c.id).match(/_(\d{4}-\d{2}-\d{2}T[\d:]+[+-]\d{2}:\d{2})_/) || [])[1]);
    if (idT === c.barEnd) st.idOk++;
    if (Date.parse(c.calcStartAt) >= c.barEnd) st.calcOk++;
    if (Date.parse(c.emittedAt) >= Date.parse(c.calcEndAt)) st.emitOk++;
    const s = seriesFor(c.symbol, c.kind, c.tf); const i = s.idx.get(c.barT);
    const kk = `${c.kind} ${c.tf}m`; byKind[kk] = byKind[kk] || { n: 0, repaint: 0 }; byKind[kk].n++;
    if (i === undefined) { rp.noOfficial++; continue; }
    rp.checked++;
    const fired = c.state === 'ELIGIBLE' || c.state === 'WATCH'; if (fired) rp.fired++;
    const ob = s.agg[i]; let why = null;
    if (Math.abs(ob.c - c.close) > TICK + 1e-9) { rp.closeChanged++; why = `close ${c.close} → ${ob.c}`; }
    const x = SIG.crossAt(s.e9, s.e21, i);
    if (!x) { rp.crossMissing++; why = (why ? why + '; ' : '') + 'cross gone'; } else if (x !== c.cross) { rp.crossFlipped++; why = (why ? why + '; ' : '') + `side ${c.cross} → ${x}`; }
    for (const [a, b] of [[c.emaFast, s.e9[i]], [c.emaSlow, s.e21[i]]]) if (isNum(a) && isNum(b)) { const d = Math.abs(a - b) / ob.c * 100; if (d > rp.emaMaxPct) rp.emaMaxPct = d; if (d > 0.05) rp.emaOverTol++; }
    if (why) { byKind[kk].repaint++; if (fired) rp.firedRepaint++; if (rp.examples.length < 8) rp.examples.push(`${c.symbol} ${c.tf}m ${hm(c.barT)} ${c.cross} ${c.state}: ${why}`); }
  }
  rp.repaints = rp.closeChanged + rp.crossMissing + rp.crossFlipped;
  out.cards = { stamps: st, repaint: rp, byKind, dupExamples: dupIds.slice(0, 3).map(([id, n]) => `${id} ×${n}`) };

  /* L5 tail */
  const tail = readJson(path.join(ROOT, 'data', 'ema-scanner', 'tail', `${day}.json`));
  out.tail = tail ? { symbols: Object.keys(tail.symbols || {}).length, note: 'equity 15:15-15:29 built from quotes; Dhan serves no official equity minute after 15:14 — NOT VERIFIABLE' } : null;
  out.lateTickFile = fs.existsSync(path.join(ROOT, 'data', 'ema-scanner', `late-ticks-${day}.jsonl`));

  /* summary per source × tf */
  const S = [];
  const add = (name, rows, tf) => { const s = sumRows(rows); S.push({ name, tf, n: rows.length, ...s, ...verdict(s) }); };
  add('Stock 5m (ema-cross live candles)', stock5, 5);
  for (const tf of [1, 3, 5, 15]) add(`Index option ${tf}m (opt-candles live)`, idxOptAgg[tf], tf);
  add('Stock option 5m (ema-cross live candles)', stkOpt5, 5);
  out.summary = S;

  /* L2 alerts: the ORB/ema-cross module fired on its OWN live 5-min candles (exact:false) — was that candle the real one?
     stock alerts: every symbol with an official file; option alerts: the legs fetched above */
  const ea = readJson(path.join(ROOT, 'data', 'orb-scanner', `ema-cross-${day}.json`));
  if (ea) {
    const sa = checkStockAlerts(ea.stockAlerts || [], day);
    const oa = { n: (ea.alerts || []).length, checked: 0, closeOff: 0, ex: [] };
    for (const a of ea.alerts || []) {
      const c = f.cache.legs[a.key]; if (!c) continue;
      const agg = C.aggregate(optBars(c.rows).filter((b) => ymd(b.t) === day), 5, CFG); const b = agg.find((x) => x.t === a.at - 5 * MIN); if (!b) continue;
      oa.checked++; if (Math.abs(b.c - a.close) > TICK + 1e-9) { oa.closeOff++; if (oa.ex.length < 4) oa.ex.push(`${a.key} ${a.time}: close ${a.close} vs ${b.c}`); }
    }
    out.emaCrossAlerts = { stock: sa, option: oa };
  }
  const file = path.join(ROOT, 'reports', `phase2-verify-${day}.json`);
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ fetch: out.fetch, summary: S.map((x) => ({ name: x.name, n: x.n, both: x.both, ohlc: x.ohlcPct, close: x.closePct, inside: x.insidePct, vol: x.volPct, miss: x.missing, extra: x.extra, unv: x.unverifiable, grid: x.gridPct })), tickPath: out.tickPath, cards: out.cards }, null, 1));
}
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
module.exports = { compareTf, verdict, BAR, checkStockAlerts, replayEmaCross, readWsBarsDay, pickWsLegs, wsBarsVerify };
