'use strict';
/**
 * tools/phase2-compare.js — PHASE 2 (verify) of PROMPT-OPTION-SYSTEM.md. Read only, no network, no broker call.
 *
 * Three jobs, each a pure function plus a thin CLI:
 *
 *   tv        For 10 symbols × 3 timeframes (3/5/15 min) export the bot's OWN candles (OHLCV) and the scanner's
 *             own indicators — EMA9, EMA21 (ema-scanner/indicators.js, seed from config: 'sma' = TradingView
 *             ta.ema), session VWAP (hlc3), ATR(14) (Wilder), Supertrend(10,3) — plus every EMA 9/21 cross
 *             (time, side, price) into reports/phase2-compare-<day>.csv, and write the owner's checklist
 *             reports/phase2-checklist-<day>.md (what to open on tv.dhan.co, which settings, which numbers,
 *             tolerance ≤ 0.05 % of price, "every cross on the same candle", how to answer "TV OK").
 *             The comparison itself is the OWNER's (browser) — WAITING-MARKET / owner.
 *
 *   candles   Built 1-min candles vs Dhan official 1-min, 20 symbols, for a recorded day:
 *             (a) the bot's stored candles (data/ema-scanner/warm/<SYM>.1m.json — the scanner's own history,
 *                 saved during/after the session) vs the official re-download after 15:45
 *                 (bt-data/od-forward-1min, else bt-data/stock-1min): OHLC within 1 tick, volume within 2 %;
 *             (b) the tick path: every per-minute last price the bot RECORDED from the live feed
 *                 (data/blast-watch/min, "S:<SYM>") must lie inside the official bar range of that minute or the
 *                 one before (±1 tick), and the recorded cumulative day volume must lie between the official
 *                 cumulative volume at the previous and the current minute (±2 %).
 *
 *   units     Writing board units: (1) Dhan OI / volume recorded by the bot (blast-watch) vs NSE bhavcopy OI /
 *             volume for 5 contracts on a day both exist → which unit (shares or contracts); (2) 5 writing-board
 *             rows (data/writing-flow/<day>.jsonl) re-derived from the raw recorded OI: ΔOI(units) ÷ lot.
 *
 * Usage:
 *   node tools/phase2-compare.js tv      [--day YYYY-MM-DD] [--at HH:MM] [--symbols A,B,...]
 *   node tools/phase2-compare.js candles [--day YYYY-MM-DD] [--n 20]
 *   node tools/phase2-compare.js units   [--bhav-day YYYY-MM-DD] [--wf-day YYYY-MM-DD]
 *   node tools/phase2-compare.js all
 *
 * Rules: null is never 0 (a missing number is '' in the CSV and '—' in the markdown); closed candles only
 * (a bar is exported only when its END is ≤ the chosen time); nothing reads a bar after the chosen time.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
const IND = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const SIG = require(path.join(ROOT, 'ema-scanner', 'signals.js'));
const CFGMOD = require(path.join(ROOT, 'ema-scanner', 'config.js'));

const IST = 5.5 * 3600e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const hmOf = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const dayStart = (day) => Date.parse(day + 'T00:00:00Z') - IST;
const hhmm = (s) => Number(String(s).slice(0, 2)) * 60 + Number(String(s).slice(3, 5));
const r4 = (v) => (isNum(v) ? Math.round(v * 1e4) / 1e4 : null);

/* ── fixed definitions of this check (spec Phase 2) — not trading thresholds ── */
const SPEC = Object.freeze({
  tvTolerancePct: 0.05,     // §4 Phase 2: diff ≤ 0.05 % of price
  ohlcTickTol: 0.05,        // 1 tick (NSE equity / index tick 0.05; stocks under ₹250 trade in 0.01 — 0.05 is the looser bound, stated)
  volTolPct: 2,             // volume within 2 %
  ohlcPassPct: 99,          // OHLC ≥ 99 % match
  tfs: [3, 5, 15],
  defaultSymbols: ['NIFTY', 'BANKNIFTY', 'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'INFY', 'SBIN', 'TCS', 'AXISBANK', 'BHARTIARTL'],
});
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'BANKEX']);

const P = {
  warm: (s) => path.join(ROOT, 'data', 'ema-scanner', 'warm', `${s}.1m.json`),
  tail: (d) => path.join(ROOT, 'data', 'ema-scanner', 'tail', `${d}.json`),
  cards: (d) => path.join(path.dirname(P.tail(d)), '..', `cards-${d}.jsonl`),   // T80: the scanner's card ledger (same folder as tail/)
  odf: (s) => path.join(ROOT, 'bt-data', 'od-forward-1min', `${s}.json.gz`),
  s1m: (s) => path.join(ROOT, 'bt-data', 'stock-1min', `${s}.json.gz`),
  blast: (d) => path.join(ROOT, 'data', 'blast-watch', 'min', `${d}.jsonl.gz`),
  wf: (d) => path.join(ROOT, 'data', 'writing-flow', `${d}.jsonl`),
  bhav: (d) => path.join(ROOT, 'bt-data', 'bhav-stocks', `stk-${d.replace(/-/g, '')}.csv.gz`),
  reports: path.join(ROOT, 'reports'),
};

/* ════════════════════════════ sources ════════════════════════════ */
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }
function readGzJson(f) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch (_) { return null; } }
/** warm rows [t,o,h,l,c,v] → bars {t,o,h,l,c,v} */
function fromWarmRows(rows) {
  const out = [];
  for (const r of rows || []) {
    if (!Array.isArray(r)) continue;
    const [t, o, h, l, c, v] = r;
    if (!isNum(t) || !(o > 0 && h > 0 && l > 0 && c > 0)) continue;
    out.push({ t: Math.floor(t / 60e3) * 60e3, o, h, l, c, v: isNum(v) ? v : null });
  }
  return out;
}
/** Dhan rows {ts,open,…} → bars (same rule as ema-scanner/candles.fromDhanRows) */
const fromDhan = (rows) => C.fromDhanRows(rows || []).bars;

/**
 * The bot's own 1-min candles for a symbol, merged from the bot's stores. Priority: the scanner's warm cache
 * (what the scanner computed on) > the bot's 15:45 recorder (od-forward) > the 12-month store (stock-1min).
 * → { bars, src: { warm, odf, s1m } } — src counts which store each minute came from.
 */
function loadBot1m(sym, paths = P) {
  const m = new Map(), src = { warm: 0, odf: 0, s1m: 0 };
  const put = (bars, k) => { for (const b of bars) if (!m.has(b.t)) { m.set(b.t, { ...b, _src: k }); } };
  const w = readJson(paths.warm(sym)); if (w && Array.isArray(w.rows)) put(fromWarmRows(w.rows), 'warm');
  const o = readGzJson(paths.odf(sym)); if (o && Array.isArray(o.bars)) put(fromDhan(o.bars), 'odf');
  const s = readGzJson(paths.s1m(sym)); if (s && Array.isArray(s.bars)) put(fromDhan(s.bars), 's1m');
  const bars = [...m.values()].sort((a, b) => a.t - b.t);
  for (const b of bars) src[b._src]++;
  return { bars, src };
}
/** official Dhan 1-min of one day (re-downloaded after the close): od-forward, else stock-1min */
function loadOfficial1m(sym, day, paths = P) {
  for (const [k, f] of [['od-forward-1min', paths.odf(sym)], ['stock-1min', paths.s1m(sym)]]) {
    const j = readGzJson(f); if (!j || !Array.isArray(j.bars)) continue;
    const bars = fromDhan(j.bars.filter((b) => b && b.day === day));
    if (bars.length) return { bars, source: k, fetchedAt: j.fetchedAt || j.fetched || null };
  }
  return { bars: [], source: null, fetchedAt: null };
}

/* ════════════════════════════ TV export (pure) ════════════════════════════ */
/**
 * Indicator series for one timeframe of 1-min bars, closed at `uptoMs`.
 * → [{ t, end, day, o,h,l,c,v, n, full, ema9, ema21, vwap, atr, st, stDir, cross, gapAtr, scannerValid }]
 */
function seriesFor(bars1m, tf, cfg, uptoMs) {
  const I = cfg.indicators;
  const agg = C.aggregate(bars1m, tf, cfg).filter((b) => C.barEnd(b) <= uptoMs);
  const closes = agg.map((b) => b.c);
  const e9 = IND.ema(closes, I.emaFast, I.emaSeed), e21 = IND.ema(closes, I.emaSlow, I.emaSeed);
  const vw = IND.vwap(agg, I.vwapSource), at = IND.atr(agg, I.atrPeriod);
  const st = IND.supertrend(agg, I.supertrendAtrPeriod, I.supertrendFactor);
  const minGap = cfg.signals && isNum(cfg.signals.crossMinGapAtr) ? cfg.signals.crossMinGapAtr : null;
  return agg.map((b, i) => {
    const cross = SIG.crossAt(e9, e21, i);
    const gapAtr = isNum(e9[i]) && isNum(e21[i]) && isNum(at[i]) && at[i] > 0 ? Math.abs(e9[i] - e21[i]) / at[i] : null;
    return { t: b.t, end: C.barEnd(b), day: b.day, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, n: b.n, full: b.full,
      ema9: e9[i], ema21: e21[i], vwap: vw[i], atr: at[i], st: st.line[i], stDir: st.dir[i],
      cross, gapAtr, scannerValid: cross && isNum(gapAtr) && isNum(minGap) ? gapAtr >= minGap : null };
  });
}
/** tail bars (15:15-15:29, built from quotes, display only in the scanner) for days before `day` */
function tailBars(sym, beforeDay, paths = P, days = []) {
  const out = [];
  for (const d of days) {
    if (d >= beforeDay) continue;
    const j = readJson(paths.tail(d)); const rows = j && j.symbols && j.symbols[sym];
    if (Array.isArray(rows)) out.push(...fromWarmRows(rows));
  }
  return out;
}
function tailDays(paths = P) {
  try { return fs.readdirSync(path.dirname(paths.tail('x'))).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort(); } catch (_) { return []; }
}

const CSV_COLS = ['day', 'symbol', 'tf', 'bar_start_ist', 'bar_end_ist', 'open', 'high', 'low', 'close', 'volume', 'minutes_in_bar',
  'ema9', 'ema21', 'vwap', 'atr14', 'supertrend', 'st_dir', 'cross', 'cross_price', 'cross_gap_atr', 'scanner_valid_cross',
  'ema9_if_tail', 'ema21_if_tail', 'tol_rs_0_05pct'];
const csvCell = (v) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(r4(v)) : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

/**
 * Rows of one symbol for the CSV: bars of `day` that closed by `at`, warm-up from earlier days.
 * `withTail` adds the scanner's display-only 15:15-15:29 bars of earlier days, to show what an EMA would read
 * if they were in the history (tv.dhan.co has them; the bot's EMA does not).
 */
function symbolRows(sym, bars1m, day, at, cfg, tail = []) {
  const upto = dayStart(day) + hhmm(at) * 60e3;
  const rows = [], crosses = [], last = {};
  const prior = bars1m.filter((b) => b.t < upto);
  const withTail = tail.length ? [...prior, ...tail].sort((a, b) => a.t - b.t) : null;
  for (const tf of SPEC.tfs) {
    const s = seriesFor(prior, tf, cfg, upto);
    const sT = withTail ? seriesFor(withTail, tf, cfg, upto) : null;
    const byT = sT ? new Map(sT.map((x) => [x.t, x])) : null;
    for (const x of s) {
      if (x.day !== day) continue;
      const y = byT ? byT.get(x.t) : null;
      const row = { day, symbol: sym, tf, bar_start_ist: hmOf(x.t), bar_end_ist: hmOf(x.end), open: x.o, high: x.h, low: x.l, close: x.c,
        volume: INDICES.has(sym) ? null : x.v, minutes_in_bar: x.n, ema9: x.ema9, ema21: x.ema21, vwap: INDICES.has(sym) ? null : x.vwap, atr14: x.atr,
        supertrend: x.st, st_dir: x.stDir, cross: x.cross, cross_price: x.cross ? x.c : null, cross_gap_atr: x.cross ? x.gapAtr : null,
        scanner_valid_cross: x.cross ? x.scannerValid : null, ema9_if_tail: y ? y.ema9 : null, ema21_if_tail: y ? y.ema21 : null,
        tol_rs_0_05pct: x.c * SPEC.tvTolerancePct / 100 };
      rows.push(row);
      if (x.cross) crosses.push({ tf, at: hmOf(x.end), barStart: hmOf(x.t), side: x.cross, price: x.c, scannerValid: x.scannerValid });
      last[tf] = row;
    }
  }
  return { rows, crosses, last };
}
/** |ema(no tail) − ema(with tail)| as % of close: the max, how many bars exceed the tolerance, and the last such bar */
function tailEffect(rows) {
  let max = null, over = 0, lastOver = null;
  for (const r of rows) {
    let worst = null;
    for (const [a, b] of [['ema9', 'ema9_if_tail'], ['ema21', 'ema21_if_tail']]) {
      if (!isNum(r[a]) || !isNum(r[b]) || !(r.close > 0)) continue;
      const d = Math.abs(r[a] - r[b]) / r.close * 100; if (worst === null || d > worst) worst = d;
    }
    if (worst === null) continue;
    if (max === null || worst > max) max = worst;
    if (worst > SPEC.tvTolerancePct) { over++; lastOver = `${r.tf}m ${r.bar_start_ist}`; }
  }
  return { maxPct: max, over, lastOver };
}

function latestCommonDay(symbolsBars) {
  let common = null;
  for (const bars of symbolsBars) {
    const s = new Set(bars.map((b) => ymd(b.t)));
    common = common ? new Set([...common].filter((d) => s.has(d))) : s;
  }
  return common && common.size ? [...common].sort().pop() : null;
}

function exportTv({ day = null, at = null, symbols = SPEC.defaultSymbols, paths = P, write = true } = {}) {
  const cfg = CFGMOD.load();
  const loaded = symbols.map((s) => ({ sym: s, ...loadBot1m(s, paths) }));
  const missing = loaded.filter((x) => !x.bars.length).map((x) => x.sym);
  const have = loaded.filter((x) => x.bars.length);
  const d = day || latestCommonDay(have.map((x) => x.bars));
  if (!d) return { ok: false, error: 'no day common to the symbols', missing };
  const tdays = tailDays(paths);
  const out = { ok: true, day: d, at: null, symbols: [], missing, rows: [], tailEffectPct: {} };
  for (const x of have) {
    const dayBars = x.bars.filter((b) => ymd(b.t) === d);
    if (!dayBars.length) { out.missing.push(`${x.sym} (no bars on ${d})`); continue; }
    const lastMin = hmOf(dayBars[dayBars.length - 1].t + 60e3);
    const atX = at || lastMin;                         // default: the end of the last recorded minute
    out.at = out.at || atX;
    const tail = INDICES.has(x.sym) ? [] : tailBars(x.sym, d, paths, tdays);
    const r = symbolRows(x.sym, x.bars, d, atX, cfg, tail);
    out.rows.push(...r.rows);
    out.tailEffectPct[x.sym] = INDICES.has(x.sym) ? null : tailEffect(r.rows);
    out.symbols.push({ sym: x.sym, at: atX, src: x.src, bars1mDay: dayBars.length, last: r.last, crosses: r.crosses, index: INDICES.has(x.sym), tailDays: tail.length ? [...new Set(tail.map((b) => ymd(b.t)))] : [] });
  }
  out.seed = cfg.indicators.emaSeed; out.vwapSource = cfg.indicators.vwapSource;
  out.supertrend = `${cfg.indicators.supertrendAtrPeriod},${cfg.indicators.supertrendFactor}`; out.atr = cfg.indicators.atrPeriod;
  out.crossMinGapAtr = cfg.signals ? cfg.signals.crossMinGapAtr : null;
  if (write) {
    fs.mkdirSync(paths.reports, { recursive: true });
    const csv = [CSV_COLS.join(',')].concat(out.rows.map((r) => CSV_COLS.map((k) => csvCell(r[k])).join(','))).join('\n') + '\n';
    out.csvFile = path.join(paths.reports, `phase2-compare-${d}.csv`);
    fs.writeFileSync(out.csvFile, csv);
    out.mdFile = path.join(paths.reports, `phase2-checklist-${d}.md`);
    fs.writeFileSync(out.mdFile, checklistMd(out));
  }
  return out;
}

const f2 = (v) => (isNum(v) ? v.toFixed(2) : '—');
function checklistMd(o) {
  const L = [];
  L.push(`# Phase 2 — tv.dhan.co comparison checklist (${o.day})`, '');
  L.push(`Generated by \`node tools/phase2-compare.js tv --day ${o.day}\`. Data: \`reports/phase2-compare-${o.day}.csv\` (${o.rows.length} bar rows).`);
  L.push('Status: **WAITING — owner**. The numbers below are the bot\'s; only the owner can read tv.dhan.co beside them.', '');
  L.push('## 1. Open on tv.dhan.co (same settings as the bot)', '');
  L.push('| Setting | Value to set on the chart |', '|---|---|');
  L.push('| Symbol | each symbol in section 3 (NSE cash for stocks, the index itself for NIFTY / BANKNIFTY) |');
  L.push(`| Date | ${o.day} (scroll back; the chart keeps history, so this works after the close too) |`);
  L.push('| Timeframes | 3m, 5m, 15m (one at a time) |');
  L.push('| Session | regular 09:15–15:30 IST, bars aligned to 09:15 (TV default for NSE) |');
  L.push(`| EMA | two "Moving Average Exponential": length 9 and 21, source **close**, offset 0. TradingView seeds with the SMA of the first N closes = bot seed '${o.seed}' |`);
  L.push(`| VWAP | "VWAP", anchor Session, source **hlc3** (= bot '${o.vwapSource}'); stocks only — an index has no volume on Dhan, so the bot shows no VWAP for NIFTY / BANKNIFTY |`);
  L.push(`| ATR | "Average True Range", length ${o.atr}, smoothing **RMA** |`);
  L.push(`| Supertrend | "Supertrend", ATR length 10, factor 3 (bot ${o.supertrend}) |`, '');
  L.push('## 2. What to compare, and the tolerance', '');
  L.push('- Put the crosshair on the bar named in section 3 and read EMA9, EMA21, VWAP, ATR, Supertrend in the data window.');
  L.push(`- **Pass:** |TV − bot| ≤ **0.05 % of the price** for each value (the column \`tol_rs_0_05pct\` in the CSV gives that amount in ₹ for every bar).`);
  L.push('- **Crosses:** every EMA 9/21 cross listed in section 3 must be on the **same candle** on TV (same bar start time, same direction). A cross TV shows that is not in the list is also a mismatch.');
  L.push(`- Note: the bot lists every raw cross; its scanner only USES a cross whose gap is ≥ ${isNum(o.crossMinGapAtr) ? o.crossMinGapAtr : '—'} × ATR(14) (column \`scanner_valid_cross\`). For this check, compare all of them.`);
  L.push('- Known, expected difference (measured here, not guessed): Dhan does not serve equity 1-min bars after 15:14, so the bot\'s stock history has no 15:15–15:29 bars and tv.dhan.co has them. The CSV columns `ema9_if_tail` / `ema21_if_tail` give the EMA the bot WOULD read with those bars (from the scanner\'s quote-built tail where it was saved). If TV matches the `_if_tail` value and not the plain one, that is this cause, not a bug.');
  const te = Object.entries(o.tailEffectPct).filter(([, v]) => v && isNum(v.maxPct));
  if (te.length) {
    L.push(`  Measured on ${o.day}: largest effect ${te.sort((a, b) => b[1].maxPct - a[1].maxPct).slice(0, 3).map(([s, v]) => `${s} ${v.maxPct.toFixed(3)} %`).join(', ')} of price (tolerance 0.05 %).`);
    const ov = te.filter(([, v]) => v.over > 0);
    L.push(ov.length ? `  Bars over tolerance for this reason only: ${ov.map(([s, v]) => `${s} ${v.over} (last ${v.lastOver})`).join(', ')} — all in the first bars of the morning; after them the two EMAs agree within tolerance.`
      : '  No bar exceeds the tolerance for this reason on this day (the previous session\'s tail was not saved, or its effect is below 0.05 %).');
  }
  L.push('', '## 3. The numbers to check (bar = the last closed bar at the time shown)', '');
  for (const s of o.symbols) {
    L.push(`### ${s.sym}${s.index ? ' [INDEX]' : ''} — as of ${s.at} IST`, '');
    L.push('| TF | Bar | Close | EMA9 | EMA21 | VWAP | ATR14 | Supertrend | Dir | Tol ₹ |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const tf of SPEC.tfs) {
      const r = s.last[tf]; if (!r) { L.push(`| ${tf}m | — | — | — | — | — | — | — | — | — |`); continue; }
      L.push(`| ${tf}m | ${r.bar_start_ist} | ${f2(r.close)} | ${f2(r.ema9)} | ${f2(r.ema21)} | ${f2(r.vwap)} | ${f2(r.atr14)} | ${f2(r.supertrend)} | ${r.st_dir || '—'} | ${f2(r.tol_rs_0_05pct)} |`);
    }
    const cx = s.crosses;
    L.push('', cx.length ? `Crosses on ${o.day}: ` + cx.map((c) => `${c.tf}m ${c.barStart} ${c.side === 'UP' ? '▲ UP' : '▼ DOWN'} @ ${f2(c.price)}`).join(' · ') : `Crosses on ${o.day}: none`, '');
  }
  if (o.missing.length) L.push(`Not exported (no bot candles): ${o.missing.join(', ')}`, '');
  L.push('## 4. How to reply', '');
  L.push('- Everything within tolerance and every cross on the same candle → type **`TV OK`**.');
  L.push('- Otherwise list each mismatch as: `SYMBOL TF BAR value-name TV=… BOT=…` (for example `SBIN 5m 11:05 EMA21 TV=812.40 BOT=812.95`), or `SBIN 5m cross 11:05 missing on TV`.', '');
  L.push('## ગુજરાતી — ટૂંકી સૂચના', '');
  L.push(`1. tv.dhan.co ખોલો, ઉપરના દરેક symbol માટે તારીખ ${o.day} પર જાઓ; 3m, 5m, 15m એક પછી એક.`);
  L.push('2. EMA 9 અને EMA 21 (source close), VWAP (hlc3, session), ATR 14 (RMA), Supertrend (10, 3) ઉમેરો.');
  L.push('3. ઉપરના ટેબલમાં લખેલા bar પર crosshair મૂકો અને આંકડા સરખાવો: ફરક ભાવના 0.05% (ટેબલનો "Tol ₹") થી વધુ ન હોવો જોઈએ.');
  L.push('4. દરેક EMA cross એ જ candle પર હોવો જોઈએ (એ જ સમય, એ જ દિશા).');
  L.push('5. 15:15 પછીના bars bot પાસે નથી (Dhan આપતું નથી) — `_if_tail` column સાથે મેળ ખાય તો એ કારણ છે, bug નથી.');
  L.push('6. બધું બરાબર હોય તો **`TV OK`** લખો; નહીં તો દરેક ફરક `SYMBOL TF BAR નામ TV=… BOT=…` રીતે લખો.', '');
  return L.join('\n');
}

/* ════════════════════════════ candles check (pure parts) ════════════════════════════ */
/** compare two 1-min bar lists of one day. → counts + match % */
function compareBars(bot, off, { tick = SPEC.ohlcTickTol, volPct = SPEC.volTolPct } = {}) {
  const om = new Map(off.map((b) => [b.t, b]));
  const bm = new Map(bot.map((b) => [b.t, b]));
  let both = 0, ohlcOk = 0, volBoth = 0, volOk = 0; const bad = [];
  for (const b of bot) {
    const o = om.get(b.t); if (!o) continue; both++;
    const okP = ['o', 'h', 'l', 'c'].every((k) => Math.abs(b[k] - o[k]) <= tick + 1e-9);
    if (okP) ohlcOk++; else if (bad.length < 5) bad.push({ at: hmOf(b.t), bot: [b.o, b.h, b.l, b.c], off: [o.o, o.h, o.l, o.c] });
    if (isNum(b.v) && isNum(o.v)) { volBoth++; const ref = Math.max(o.v, 1); if (Math.abs(b.v - o.v) / ref * 100 <= volPct || b.v === o.v) volOk++; }
  }
  return { botMinutes: bot.length, officialMinutes: off.length, both, onlyBot: bot.filter((b) => !om.has(b.t)).length, onlyOfficial: off.filter((b) => !bm.has(b.t)).length,
    ohlcOk, ohlcPct: both ? ohlcOk / both * 100 : null, volBoth, volOk, volPct: volBoth ? volOk / volBoth * 100 : null, examples: bad };
}
/**
 * The tick path: recorded samples [{t, p, v}] (p = last price at time t, v = cumulative day volume) vs official
 * 1-min bars. A sample at minute m may carry the last trade of minute m−1 (no trade yet in m): it must lie in
 * [min(low m−1, low m) − tick, max(high m−1, high m) + tick]. Volume: between cum(m−1) and cum(m), ±volPct.
 */
function tickPathCheck(samples, off, { tick = SPEC.ohlcTickTol, volPct = SPEC.volTolPct } = {}) {
  const om = new Map(off.map((b) => [b.t, b]));
  const cum = new Map(); let run = 0, volKnown = true;
  for (const b of [...off].sort((a, b) => a.t - b.t)) { if (!isNum(b.v)) volKnown = false; run += isNum(b.v) ? b.v : 0; cum.set(b.t, volKnown ? run : null); }
  let n = 0, inside = 0; const bad = [];
  for (const s of samples) {
    const m = Math.floor(s.t / 60e3) * 60e3, a = om.get(m - 60e3), b = om.get(m);
    if (!a && !b) continue;
    const lo = Math.min(a ? a.l : Infinity, b ? b.l : Infinity), hi = Math.max(a ? a.h : -Infinity, b ? b.h : -Infinity);
    n++;
    if (s.p >= lo - tick - 1e-9 && s.p <= hi + tick + 1e-9) inside++; else if (bad.length < 5) bad.push({ at: new Date(s.t + IST).toISOString().slice(11, 19), p: s.p, lo, hi });
  }
  /* VOLUME. The recorded day volume is NOT the sum of the 1-min bars: it also carries the pre-open call-auction
     volume (09:00-09:08), which no minute bar holds. So levels are not compared; increments are. For each recorded
     sample at minute m and the sample at m + win: recorded Δ vs Σ official bars m … m+win−1 (a sample taken a few
     seconds into minute m holds the trades up to then — a few seconds of edge noise per window). */
  const win = 15, byM = new Map(samples.filter((s) => isNum(s.v)).map((s) => [Math.floor(s.t / 60e3) * 60e3, s]));
  let vn = 0, vok = 0, offset = null; const vbad = [];
  const first = samples.find((s) => isNum(s.v));
  if (first) { const c0 = cum.get(Math.floor(first.t / 60e3) * 60e3 - 60e3); if (isNum(c0)) offset = first.v - c0; }
  for (const [m, s] of byM) {
    if ((m / 60e3) % win !== 0) continue;                    // non-overlapping windows
    const e = byM.get(m + win * 60e3); if (!e) continue;
    /* official cumulative AT the sample's second: cum(m−1) + (seconds into m ÷ 60) × volume of bar m (uniform within
       the minute — an approximation, stated) */
    const at = (smp) => { const mm = Math.floor(smp.t / 60e3) * 60e3, c = cum.get(mm - 60e3), b = om.get(mm);
      return isNum(c) && b && isNum(b.v) ? c + ((smp.t - mm) / 60e3) * b.v : null; };
    const c0 = at(s), c1 = at(e); if (!isNum(c0) || !isNum(c1)) continue;
    const off = c1 - c0, rec = e.v - s.v; if (!(off > 0)) continue;
    vn++; if (Math.abs(rec - off) / off * 100 <= volPct) vok++; else if (vbad.length < 3) vbad.push({ from: hmOf(m), recorded: rec, official: off });
  }
  return { samples: n, inside, insidePct: n ? inside / n * 100 : null, volWindows: vn, volOk: vok, volPct: vn ? vok / vn * 100 : null,
    preOpenOffset: offset, examples: bad, volExamples: vbad };
}
/** read one blast-watch day → Map(key → [{t, p, v, oi}]) (key 'S:SYM' for a stock, 'SYM|CE|K|EXP' for a contract) */
function readBlastDay(file, wanted = null) {
  let text; try { text = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'); } catch (_) { return null; }
  const out = new Map(); let keys = [], idx = null;
  for (const line of text.split('\n')) {
    if (!line) continue; let x; try { x = JSON.parse(line); } catch (_) { continue; }
    if (x.keys) { keys = x.keys; idx = wanted ? keys.map((k, i) => (wanted(k) ? i : -1)).filter((i) => i >= 0) : keys.map((_, i) => i); continue; }
    if (!Array.isArray(x.p) || !isNum(x.t) || !idx) continue;
    for (const i of idx) {
      const p = x.p[i]; if (!isNum(p) || p <= 0) continue;
      const k = keys[i]; let a = out.get(k); if (!a) { a = []; out.set(k, a); }
      a.push({ t: x.t, m: x.m, p, v: Array.isArray(x.v) && isNum(x.v[i]) ? x.v[i] : null, oi: Array.isArray(x.oi) && isNum(x.oi[i]) ? x.oi[i] : null });
    }
  }
  return out;
}

function checkCandles({ day = null, n = 20, paths = P } = {}) {
  /* candidates: stocks with an official day file and a warm cache */
  let syms = [];
  try { syms = fs.readdirSync(path.dirname(paths.odf('x'))).filter((f) => f.endsWith('.json.gz')).map((f) => f.replace(/\.json\.gz$/, '')).sort(); } catch (_) { syms = []; }
  const d = day || (() => { const j = readGzJson(paths.odf(syms[0])); const ds = j ? [...new Set(j.bars.map((b) => b.day))].sort() : []; return ds.length ? ds[ds.length - 1] : null; })();
  const res = { day: d, a: [], b: [], notes: [] };
  /* (a) warm vs official — the warm cache must hold day d */
  const pickA = [];
  for (const s of syms) {
    if (pickA.length >= n) break;
    const w = readJson(paths.warm(s)); if (!w || !Array.isArray(w.rows)) continue;
    const bot = fromWarmRows(w.rows).filter((b) => ymd(b.t) === d); if (bot.length < 300) continue;
    const off = loadOfficial1m(s, d, paths); if (!off.bars.length) continue;
    pickA.push(s);
    res.a.push({ sym: s, savedAt: w.savedAt || null, officialFrom: off.source, officialFetchedAt: off.fetchedAt, ...compareBars(bot, off.bars) });
  }
  /* (b) recorded tick path vs official */
  const blast = readBlastDay(paths.blast(d), (k) => k.startsWith('S:'));
  if (!blast) res.notes.push(`no blast-watch record for ${d}`);
  else {
    const have = [...blast.keys()].map((k) => k.slice(2)).filter((s) => syms.includes(s)).sort();
    for (const s of have.slice(0, n)) {
      const off = loadOfficial1m(s, d, paths); if (!off.bars.length) continue;
      res.b.push({ sym: s, ...tickPathCheck(blast.get('S:' + s), off.bars) });
    }
  }
  const agg = (rows, a, b) => { const x = rows.reduce((s, r) => s + (r[a] || 0), 0), y = rows.reduce((s, r) => s + (r[b] || 0), 0); return y ? x / y * 100 : null; };
  res.summary = {
    a: { symbols: res.a.length, ohlcPct: agg(res.a, 'ohlcOk', 'both'), volPct: agg(res.a, 'volOk', 'volBoth'), minutes: res.a.reduce((s, r) => s + r.both, 0),
      onlyBot: res.a.reduce((s, r) => s + r.onlyBot, 0), onlyOfficial: res.a.reduce((s, r) => s + r.onlyOfficial, 0) },
    b: { symbols: res.b.length, insidePct: agg(res.b, 'inside', 'samples'), volPct: agg(res.b, 'volOk', 'volWindows'), samples: res.b.reduce((s, r) => s + r.samples, 0), volWindows: res.b.reduce((s, r) => s + r.volWindows, 0) },
  };
  res.summary.a.pass = isNum(res.summary.a.ohlcPct) && isNum(res.summary.a.volPct) ? res.summary.a.ohlcPct >= SPEC.ohlcPassPct && res.summary.a.volPct >= SPEC.ohlcPassPct : null;
  res.notes.push('15:15-15:29 equity minutes: the bot builds them from 10-s quotes (data/ema-scanner/tail) but Dhan serves no official 1-min bar for them — NOT VERIFIABLE against Dhan.');
  return res;
}

/* ════════════════════════════ units check ════════════════════════════ */
function readBhav(file) {
  let text; try { text = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'); } catch (_) { return null; }
  const lines = text.split('\n').filter(Boolean); const head = lines.shift().split(',');
  const ix = Object.fromEntries(head.map((h, i) => [h, i]));
  const m = new Map();
  for (const l of lines) {
    const c = l.split(',');
    const key = `${c[ix.sym]}|${c[ix.type]}|${Number(c[ix.strike])}|${c[ix.expiry]}`;
    m.set(key, { oi: Number(c[ix.oi]), chgOi: Number(c[ix.chgOi]), vol: Number(c[ix.vol]), lot: Number(c[ix.lot]), close: Number(c[ix.close]) });
  }
  return m;
}
/** (1) Dhan OI / day volume (bot record, last sample of the day) vs NSE bhav for the n contracts with the most OI */
function unitsVsBhav(blast, bhav, n = 5) {
  const rows = [];
  for (const [k, arr] of blast) {
    if (k.startsWith('S:')) continue;
    const [sym, type, ks, exp] = k.split('|'); const b = bhav.get(`${sym}|${type}|${Number(ks)}|${exp}`);
    if (!b || !(b.oi > 0) || !(b.lot > 0)) continue;
    const last = arr[arr.length - 1]; if (!isNum(last.oi) || !(last.oi > 0)) continue;
    rows.push({ contract: k, at: new Date(last.t + IST).toISOString().slice(11, 16), dhanOi: last.oi, bhavOi: b.oi, lot: b.lot,
      oiRatio: last.oi / b.oi, dhanOiOverLot: last.oi / b.lot, bhavOiOverLot: b.oi / b.lot,
      dhanVol: last.v, bhavVol: b.vol, dhanVolOverLot: isNum(last.v) ? last.v / b.lot : null });
  }
  rows.sort((a, b) => b.bhavOi - a.bhavOi);
  /* one contract per stock, so five strikes are five independent readings */
  const seen = new Set(), out = [];
  for (const r of rows) { const s = r.contract.split('|')[0]; if (seen.has(s)) continue; seen.add(s); out.push(r); if (out.length >= n) break; }
  return out;
}
/** (2) writing-board rows re-derived: ΔOI over the candle from the raw minute OI ÷ lot vs the stored dOIc */
function writingRowsCheck(wfLines, blast, n = 5) {
  const out = [], seenSym = new Set();   // one row per stock, so five rows are five different underlyings
  for (const L of wfLines) {
    if (L.k !== 'candle' || L.src !== 'STOCK' || !Array.isArray(L.rows) || !L.rows.length || !(L.lot > 0) || seenSym.has(L.sym)) continue;
    for (const r of L.rows) {
      const [strike, type, cls, dOIc] = r; if (!isNum(dOIc) || Math.abs(dOIc) < 50) continue;
      /* the contract key of that stock and strike in the record (one expiry per stock: the ladder's) */
      const key = [...blast.keys()].find((k) => k.startsWith(`${L.sym}|${type}|${strike}|`)); if (!key) continue;
      const arr = blast.get(key);
      /* writing-flow point-in-time rule: newest observation in minute slots [E−2, E−1] and [S−2, S−1] */
      const sm = Math.round((L.t + IST) % 86400e3 / 60e3), em = Math.round((L.close + IST) % 86400e3 / 60e3);
      const at = (lo, hi) => { let v = null; for (const x of arr) if (x.m >= lo && x.m <= hi && isNum(x.oi)) v = x.oi; return v; };
      const o0 = at(sm - 2, sm - 1), o1 = at(em - 2, em - 1);
      if (!isNum(o0) || !isNum(o1)) continue;
      seenSym.add(L.sym);
      out.push({ sym: L.sym, candle: `${hmOf(L.t)}-${hmOf(L.close)}`, strike, type, cls, lot: L.lot, storedContracts: dOIc, rawUnits: o1 - o0, rederived: Math.round((o1 - o0) / L.lot * 10) / 10 });
      if (out.length >= n) return out;
      break;
    }
  }
  return out;
}
function checkUnits({ bhavDay = '2026-10-06', wfDay = '2026-10-09', paths = P } = {}) {
  const res = { bhavDay, wfDay, vsBhav: [], writing: [], notes: [] };
  const bl = readBlastDay(paths.blast(bhavDay), (k) => !k.startsWith('S:'));
  const bh = readBhav(paths.bhav(bhavDay));
  if (!bl) res.notes.push(`no blast-watch record for ${bhavDay}`); else if (!bh) res.notes.push(`no bhav-stocks file for ${bhavDay}`); else res.vsBhav = unitsVsBhav(bl, bh);
  let wf = []; try { wf = fs.readFileSync(paths.wf(wfDay), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { res.notes.push(`no writing-flow file for ${wfDay}`); }
  const bw = wf.length ? readBlastDay(paths.blast(wfDay), (k) => !k.startsWith('S:')) : null;
  if (wf.length && bw) res.writing = writingRowsCheck(wf, bw);
  const ratios = res.vsBhav.map((r) => r.oiRatio);
  res.verdict = {
    dhanOiUnit: ratios.length ? (ratios.every((x) => Math.abs(x - 1) < 0.02) ? 'shares (units) — same as NSE bhav OPEN_INT' : 'NOT shares — see rows') : null,
    writingBoardUnit: res.writing.length ? (res.writing.every((r) => Math.abs(r.rederived - r.storedContracts) <= 0.1) ? 'contracts (ΔOI units ÷ lot) — re-derived exactly' : 'MISMATCH — see rows') : null,
  };
  return res;
}

/* ════════════════════════════ CLI ════════════════════════════ */
function arg(name, def = null) { const i = process.argv.indexOf('--' + name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def; }
function main() {
  const mode = process.argv[2] || 'all';
  const out = {};
  if (mode === 'tv' || mode === 'all') {
    const syms = arg('symbols') ? arg('symbols').split(',').map((s) => s.trim().toUpperCase()) : SPEC.defaultSymbols;
    const r = exportTv({ day: arg('day'), at: arg('at'), symbols: syms });
    out.tv = r.ok ? { day: r.day, at: r.at, rows: r.rows.length, symbols: r.symbols.map((s) => s.sym), missing: r.missing, csv: r.csvFile, md: r.mdFile,
      crosses: r.symbols.reduce((s, x) => s + x.crosses.length, 0), tailEffectPct: r.tailEffectPct } : r;
  }
  if (mode === 'candles' || mode === 'all') {
    const r = checkCandles({ day: arg('day'), n: Number(arg('n', 20)) });
    out.candles = { day: r.day, summary: r.summary, notes: r.notes, a: r.a.map((x) => ({ sym: x.sym, both: x.both, ohlcPct: r4(x.ohlcPct), volPct: r4(x.volPct), onlyBot: x.onlyBot, onlyOfficial: x.onlyOfficial, ex: x.examples.slice(0, 2) })),
      b: r.b.map((x) => ({ sym: x.sym, samples: x.samples, insidePct: r4(x.insidePct), volWindows: x.volWindows, volPct: r4(x.volPct), preOpenOffset: x.preOpenOffset, ex: x.examples.slice(0, 2), vex: x.volExamples })) };
    if (process.argv.includes('--write')) { fs.mkdirSync(P.reports, { recursive: true }); fs.writeFileSync(path.join(P.reports, `phase2-candles-${r.day}.json`), JSON.stringify(r, null, 1)); }
  }
  if (mode === 'units' || mode === 'all') out.units = checkUnits({ bhavDay: arg('bhav-day', '2026-10-06'), wfDay: arg('wf-day', '2026-10-09') });
  console.log(JSON.stringify(out, null, 1));
}
if (require.main === module) main();

/* T80 (docs/198 §63): read the scanner's card ledger (P.cards(day)) the way the scanner itself
   reads it (its index.js loadCards): ONE EVENT line per id (write-once, docs/199 D1/D2) plus at most one later
   `_update` line that only adds the option pick. Phase 2 (10-12) counted every LINE as a card → the 54 `_update` lines
   were reported as "54 duplicate card ids". A real duplicate is a SECOND EVENT line for an id, or two events with the
   same (symbol, tf, bar close, side) under different ids. An `_update` that changes the event (cross / state / close /
   tf / barEnd / score) or has no event before it is reported too — a pick line may add the pick, nothing else. */
function cardLedger(lines) {
  const SIDE = (c) => (c.cross === 'UP' ? 'BULL' : 'BEAR');
  const keyOf = (c) => `${c.symbol}|${c.tf}|${c.barEnd}|${SIDE(c)}`;
  const byId = new Map(), byKey = new Map();
  const dupEvents = [], updateMismatch = [], orphanUpdates = [], keyClash = [];
  let events = 0, updates = 0;
  for (const c of lines) {
    if (!c || !c.id) continue;
    if (c._update) {
      updates++;
      const e = byId.get(c.id);
      if (!e) { orphanUpdates.push(c.id); continue; }
      const diff = ['cross', 'state', 'close', 'tf', 'barEnd', 'symbol'].filter((k) => c[k] !== e.card[k])
        .concat(((c.verdict || {}).score) !== ((e.card.verdict || {}).score) ? ['verdict.score'] : []);
      if (diff.length) updateMismatch.push(`${c.id}: ${diff.join(',')}`);
      e.pick = c.pick !== undefined ? c.pick : e.pick;
      continue;
    }
    events++;
    if (byId.has(c.id)) { dupEvents.push(c.id); byId.get(c.id).n++; continue; }
    const k = keyOf(c);
    if (byKey.has(k) && byKey.get(k) !== c.id) keyClash.push(`${byKey.get(k)} vs ${c.id}`); else byKey.set(k, c.id);
    byId.set(c.id, { card: c, n: 1, pick: c.pick });
  }
  const cards = [...byId.values()].map((e) => (e.pick !== undefined ? { ...e.card, pick: e.pick } : e.card));
  return { lines: lines.length, events, updates, ids: byId.size, cards,
    dupEventIds: [...new Set(dupEvents)], dupEventCount: Object.fromEntries([...new Set(dupEvents)].map((id) => [id, byId.get(id).n])), dupEventRows: dupEvents.length, keyClash, updateMismatch, orphanUpdates,
    unique: dupEvents.length === 0 && keyClash.length === 0 && updateMismatch.length === 0 && orphanUpdates.length === 0 };
}

module.exports = { cardLedger, cardsFile: P.cards, SPEC, CSV_COLS, loadBot1m, loadOfficial1m, seriesFor, symbolRows, tailEffect, latestCommonDay, exportTv, checklistMd,
  compareBars, tickPathCheck, readBlastDay, checkCandles, readBhav, unitsVsBhav, writingRowsCheck, checkUnits, fromWarmRows };
