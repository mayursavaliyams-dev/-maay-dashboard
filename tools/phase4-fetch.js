'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   phase4-fetch — data for the Phase 4 REAL-PREMIUM backtest (docs/218).

   SAFETY: with no flag it prints the PLAN and sends nothing. `--yes-call-dhan`
   is required. Every request goes through tools/phase4-dhan.js (counted before
   it is sent, never mints, refuses 08:55-15:35 IST on weekdays, day stop 36,000).
   Everything is cached under bt-data/phase4/cache/ — a re-run costs 0 calls.

   WHAT IT FETCHES (12 months 2025-10-10 → 2026-10-09, trading days only)
     ro-index  /v2/charts/rollingoption, 5-min, expiryCode 1 (nearest, incl. the
               expiry day — docs/213), NIFTY/SENSEX WEEK, BANKNIFTY/FINNIFTY/
               MIDCPNIFTY MONTH, strikes ATM-10 … ATM+10, CALL + PUT, windows of
               ≤ 15 trading days (measured: a 21-day index window took 18-30 s
               when the series was not recently asked — 1-2 s when it was).
     ro-stock  the same for every F&O stock (Dhan master OPTSTK, 213), MONTH,
               strikes ATM-1, ATM, ATM+1 (owner minimum; ±3 is Dhan's max,
               ATM+5 returns an empty series — measured), windows of ≤ 15
               trading days: a stock request costs ~1 s per trading day of 5-min
               bars server-side and the gateway answers 504 at 30 s (measured:
               45 days → 504). A 504 / timeout splits the window in two (once).
     spot      /v2/charts/intraday 1-min EQUITY for the 113 F&O stocks that have
               no bt-data/stock-1min file, 2025-09-22 → 2026-10-09, windows of
               ≤ 31 calendar days (measured OK: 8,625 bars in 1.4 s).
     Futures: NOT fetched. One call measured that Dhan serves no intraday bars
               for an expired future (NIFTY-Sep2026-FUT 68407, 2026-09-01..05:
               200 with 0 bars), and expired futures ids older than ~1 month are
               not in the scrip master anyway → spot is used (docs/218).

   USAGE
     node tools/phase4-fetch.js plan
     node tools/phase4-fetch.js run --kind ro-stock --worker 0 --of 8 --yes-call-dhan
     node tools/phase4-fetch.js status
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..'); // was old-PC hardcoded path
const OUT = path.join(ROOT, 'bt-data', 'phase4');
const CACHE = path.join(OUT, 'cache');
const FROM = '2025-10-10', TO = '2026-10-09', SPOT_FROM = '2025-09-22';
const INDICES = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];
const INDEX_ID = { NIFTY: 13, BANKNIFTY: 25, FINNIFTY: 27, MIDCPNIFTY: 442, SENSEX: 51 };
const WEEKLY = new Set(['NIFTY', 'SENSEX']);
const INDEX_OFFSETS = Array.from({ length: 21 }, (_, i) => i - 10);   // ATM-10 … ATM+10
const STOCK_OFFSETS = [-1, 0, 1];
/* second pass (same night): the IN-THE-MONEY side of a winning trade — CE ATM-2/-3 and PE ATM+2/+3 — so a stock
   contract bought ATM / OTM1 can be followed on REAL prices for up to 3.5 strikes of favourable move (with ±1 only a
   +60 % target is usually 2-3 strikes away and would leave the fetched band) */
const STOCK2 = [['CE', -2], ['CE', -3], ['PE', 2], ['PE', 3]];
const STOCK_WIN_TRADING_DAYS = 15, INDEX_WIN_TRADING_DAYS = 15, SPOT_WIN_CAL_DAYS = 31;

const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const calDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400e3);
const label = (k) => (k === 0 ? 'ATM' : k > 0 ? `ATM+${k}` : `ATM${k}`);

/** trading days: NSE bhavcopy files on disk (exchange-published) up to 2026-10-07, market-calendar after */
function tradingDays(from = FROM, to = TO) {
  const dir = path.join(ROOT, 'bt-data', 'bhav-stocks');
  const set = new Set();
  for (const f of fs.readdirSync(dir)) { const m = /^stk-(\d{4})(\d{2})(\d{2})\.csv\.gz$/.exec(f); if (m) set.add(`${m[1]}-${m[2]}-${m[3]}`); }
  const last = [...set].sort().pop();
  const cal = require(path.join(ROOT, 'market-calendar.js'));
  for (let d = plusDays(last, 1); d <= to; d = plusDays(d, 1)) if (cal.isTradingDay(d)) set.add(d);
  return [...set].filter((d) => d >= from && d <= to).sort();
}
function windowsTrading(days, n) { const out = []; for (let i = 0; i < days.length; i += n) { const w = days.slice(i, i + n); out.push({ from: w[0], to: w[w.length - 1], days: w.length }); } return out; }
function windowsCal(days, maxCal) {
  const out = []; let cur = [];
  for (const d of days) { if (cur.length && calDays(cur[0], d) >= maxCal) { out.push({ from: cur[0], to: cur[cur.length - 1], days: cur.length }); cur = []; } cur.push(d); }
  if (cur.length) out.push({ from: cur[0], to: cur[cur.length - 1], days: cur.length });
  return out;
}
function stocks() { return require(path.join(ROOT, 'iv-percentile.js')).specUniverse().filter((s) => !INDICES.includes(s)); }
function equityId(sym) { const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'dhan', 'instrument-map.json'), 'utf8')).map; return m[sym] && m[sym].equity ? String(m[sym].equity.securityId) : null; }

function roFile(sym, type, k, w) { return path.join(CACHE, 'ro', sym, `${type}_${label(k)}_${w.from}_${w.to}.json.gz`); }
function spotFile(sym, w) { return path.join(CACHE, 'spot1m', sym, `${w.from}_${w.to}.json.gz`); }
function writeGz(file, obj) { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(obj))); fs.renameSync(tmp, file); }
function readGz(file) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(file))); } catch (_) { return null; } }

/** every task of one kind, in a stable order */
function tasks(kind) {
  const days = tradingDays();
  const out = [];
  if (kind === 'ro-index') {
    const W = windowsTrading(days, INDEX_WIN_TRADING_DAYS);
    for (const sym of INDICES) for (const k of INDEX_OFFSETS) for (const type of ['CE', 'PE']) for (const w of W) out.push({ kind, sym, type, k, w, file: roFile(sym, type, k, w) });
  } else if (kind === 'ro-stock') {
    const W = windowsTrading(days, STOCK_WIN_TRADING_DAYS);
    for (const sym of stocks()) for (const k of STOCK_OFFSETS) for (const type of ['CE', 'PE']) for (const w of W) out.push({ kind, sym, type, k, w, file: roFile(sym, type, k, w) });
  } else if (kind === 'ro-stock2') {
    const W = windowsTrading(days, STOCK_WIN_TRADING_DAYS);
    for (const sym of stocks()) for (const [type, k] of STOCK2) for (const w of W) out.push({ kind, sym, type, k, w, file: roFile(sym, type, k, w) });
  } else if (kind === 'spot') {
    const have = new Set(fs.readdirSync(path.join(ROOT, 'bt-data', 'stock-1min')).map((f) => f.replace('.json.gz', '')));
    const W = windowsCal(tradingDays(SPOT_FROM, TO), SPOT_WIN_CAL_DAYS);
    for (const sym of stocks()) if (!have.has(sym)) for (const w of W) out.push({ kind, sym, w, file: spotFile(sym, w) });
  }
  return out;
}

function roBody(t, w) {
  const isIdx = INDICES.includes(t.sym);
  return {
    exchangeSegment: t.sym === 'SENSEX' ? 'BSE_FNO' : 'NSE_FNO', interval: '5',
    securityId: String(isIdx ? INDEX_ID[t.sym] : equityId(t.sym)), instrument: isIdx ? 'OPTIDX' : 'OPTSTK',
    expiryFlag: isIdx && WEEKLY.has(t.sym) ? 'WEEK' : 'MONTH', expiryCode: 1, strike: label(t.k),
    drvOptionType: t.type === 'CE' ? 'CALL' : 'PUT',
    requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'oi', 'spot', 'strike'], fromDate: w.from, toDate: w.to,   // toDate inclusive (docs/213)
  };
}
/** compact a rollingoption side into parallel arrays (nulls kept as null, never 0-filled) */
function compactRo(json, type) {
  const d = json && json.data && json.data[type === 'CE' ? 'ce' : 'pe'];
  const z = { t: [], o: [], h: [], l: [], c: [], iv: [], oi: [], v: [], s: [], k: [] };
  if (!d || !Array.isArray(d.timestamp)) return z;
  const g = (a, i) => (Array.isArray(a) && a[i] !== undefined && a[i] !== null && Number.isFinite(Number(a[i])) ? Number(a[i]) : null);
  for (let i = 0; i < d.timestamp.length; i++) {
    z.t.push(Number(d.timestamp[i])); z.o.push(g(d.open, i)); z.h.push(g(d.high, i)); z.l.push(g(d.low, i)); z.c.push(g(d.close, i));
    z.iv.push(g(d.iv, i)); z.oi.push(g(d.oi, i)); z.v.push(g(d.volume, i)); z.s.push(g(d.spot, i)); z.k.push(g(d.strike, i));
  }
  return z;
}
function compactSpot(json) {
  const d = (json && json.data) || json || {};
  const z = { t: [], o: [], h: [], l: [], c: [], v: [] };
  const ts = d.timestamp || [];
  for (let i = 0; i < ts.length; i++) { z.t.push(Number(ts[i])); z.o.push(Number(d.open[i])); z.h.push(Number(d.high[i])); z.l.push(Number(d.low[i])); z.c.push(Number(d.close[i])); z.v.push(d.volume ? Number(d.volume[i]) : null); }
  return z;
}

async function runWorker({ kind, worker, of, gapMs, log, priorityOnly = false }) {
  const D = require(path.join(ROOT, 'tools', 'phase4-dhan.js'));
  D.init({ worker: `${kind}-w${worker}`, gapMs, timeoutMs: 60000 });
  const all = tasks(kind);
  const syms = [...new Set(all.map((t) => t.sym))];
  const mine = new Set(syms.filter((_, i) => i % of === worker));
  /* PRIORITY (2026-10-09 23:20 IST, measured server throughput ≈ 750 option candles / s for this account): the windows
     the decision needs come first — the out-of-sample months (2026-04-10 →) plus one month before them for the IV
     history (≥ 20 prior sessions) — then the older train-only months. Stable order inside each group. */
  const PRIORITY_FROM = '2026-03-10';
  const todo = all.filter((t) => mine.has(t.sym) && !fs.existsSync(t.file))
    .map((t, i) => [t.w.to >= PRIORITY_FROM ? 0 : 1, i, t]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).filter((x) => !priorityOnly || x[0] === 0).map((x) => x[2]);
  log(`[${kind} w${worker}/${of}] ${todo.length} tasks to fetch of ${all.filter((t) => mine.has(t.sym)).length} (symbols ${mine.size})`);
  let sent = 0, errors = 0, rateStreak = 0;
  const t0 = Date.now();
  /* ADAPTIVE SPLIT (measured 2026-10-09 22:50 IST: 28 % of 15-day stock windows answered 504 at the 30-s gateway limit,
     each wasting 30 s before the split): once a symbol has been slow (a 504 / timeout, or an answer > 22 s), its later
     windows are asked as two halves straight away */
  const slowSym = new Set();
  const halves = (w) => { const days = tradingDays(w.from, w.to); const h = Math.ceil(days.length / 2); return [{ from: days[0], to: days[h - 1], days: h }, { from: days[h], to: days[days.length - 1], days: days.length - h }]; };
  const fetchOne = async (t, w, depth = 0) => {
    const isSpot = kind === 'spot';
    if (!isSpot && depth === 0 && slowSym.has(t.sym) && w.days > 7) {
      const [a, b] = halves(w); const za = await fetchOne(t, a, 1), zb = za ? await fetchOne(t, b, 1) : null;
      if (!za || !zb) return null; for (const key of Object.keys(za)) za[key].push(...zb[key]); return za;
    }
    const ep = isSpot ? '/v2/charts/intraday' : '/v2/charts/rollingoption';
    const body = isSpot ? { securityId: equityId(t.sym), exchangeSegment: 'NSE_EQ', instrument: 'EQUITY', interval: '1', oi: false, fromDate: w.from, toDate: w.to } : roBody(t, w);
    for (let attempt = 0; attempt < 3; attempt++) {
      sent++;
      const r = await D.post(ep, body, { key: `${t.sym}|${t.type || 'EQ'}|${t.k === undefined ? '' : label(t.k)}|${w.from}..${w.to}`, sym: t.sym });
      if (r.ok && r.ms > 22000) slowSym.add(t.sym);
      if (r.ok) { rateStreak = 0; return isSpot ? compactSpot(r.json) : compactRo(r.json, t.type); }
      errors++;
      if (r.rate) {
        rateStreak++;
        if (rateStreak >= 3) throw Object.assign(new Error('3 rate refusals in a row — worker stops'), { code: 'STOP' });
        log(`  rate refusal ${t.sym} — resting 60 s`); await new Promise((res) => setTimeout(res, 60000)); continue;
      }
      const slow = r.status === 504 || /timeout|aborted/i.test(String(r.error));
      if (slow) slowSym.add(t.sym);
      if (slow && depth === 0 && w.days > 3) {
        const days = tradingDays(w.from, w.to); const h = Math.ceil(days.length / 2);
        const a = { from: days[0], to: days[h - 1], days: h }, b = { from: days[h], to: days[days.length - 1], days: days.length - h };
        const za = await fetchOne(t, a, 1), zb = await fetchOne(t, b, 1);
        if (!za || !zb) return null;
        for (const key of Object.keys(za)) za[key].push(...zb[key]);
        return za;
      }
      if (slow && attempt === 0) continue;
      if (r.status >= 500 && attempt < 2) { await new Promise((res) => setTimeout(res, 5000)); continue; }
      log(`  FAILED ${t.sym} ${t.type || ''} ${t.k === undefined ? '' : label(t.k)} ${w.from}..${w.to}: ${r.status} ${String(r.error).slice(0, 100)}`);
      return null;
    }
    return null;
  };
  let done = 0, failed = 0;
  for (const t of todo) {
    let z;
    try { z = await fetchOne(t, t.w); }
    catch (e) { if (e.code === 'STOP') { log(`[${kind} w${worker}] STOP: ${e.message}`); break; } throw e; }
    if (z) { writeGz(t.file, { sym: t.sym, type: t.type || null, strike: t.k === undefined ? null : label(t.k), from: t.w.from, to: t.w.to, interval: kind === 'spot' ? 1 : 5, fetchedAt: new Date().toISOString(), bars: z.t.length, ...z }); done++; }
    else { failed++; writeGz(t.file.replace(/\.json\.gz$/, '.failed.json.gz'), { at: new Date().toISOString() }); }
    if ((done + failed) % 20 === 0) log(`[${kind} w${worker}] ${done + failed}/${todo.length} done (${failed} failed), sent ${sent}, errors ${errors}, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  }
  log(`[${kind} w${worker}] finished: ${done} ok, ${failed} failed, sent ${sent}, errors ${errors}, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
}

function status() {
  for (const kind of ['ro-index', 'ro-stock', 'ro-stock2', 'spot']) {
    const all = tasks(kind);
    const have = all.filter((t) => fs.existsSync(t.file)).length;
    const failed = all.filter((t) => fs.existsSync(t.file.replace(/\.json\.gz$/, '.failed.json.gz')) && !fs.existsSync(t.file)).length;
    console.log(`${kind}: ${have}/${all.length} cached, ${failed} failed, ${all.length - have} to go`);
  }
  const D = require(path.join(ROOT, 'tools', 'phase4-dhan.js'));
  console.log(JSON.stringify(callSummary()));
}
/** calls per IST day (the call ledger, one line per request written BEFORE it is sent) and outcomes (results/ + the
    first-run lines, which were written after completion and carry their own status) */
function callSummary() {
  const byDay = {};
  const add = (day, k) => { byDay[day] = byDay[day] || { calls: 0, ok: 0, rate429or805: 0, http5xx: 0, otherErr: 0 }; byDay[day][k]++; };
  const dir = path.join(OUT, 'calls');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl'))) {
    const day = f.slice(0, 10);
    for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!l) continue; add(day, 'calls');
      let r; try { r = JSON.parse(l); } catch (_) { continue; }
      if (r.status === undefined) continue;                     // new format: the outcome is in results/
      if (r.status === 200) add(day, 'ok'); else if (r.code === 'DHAN_RATE') add(day, 'rate429or805'); else if (r.status >= 500) add(day, 'http5xx'); else if (r.status !== null || r.err) add(day, 'otherErr');
    }
  }
  const rdir = path.join(OUT, 'results');
  let rf = []; try { rf = fs.readdirSync(rdir).filter((x) => x.endsWith('.jsonl')); } catch (_) { /* none */ }
  for (const f of rf) {
    const day = f.slice(0, 10);
    for (const l of fs.readFileSync(path.join(rdir, f), 'utf8').split('\n')) {
      if (!l) continue; let r; try { r = JSON.parse(l); } catch (_) { continue; }
      if (r.status === 200) add(day, 'ok'); else if (r.code === 'DHAN_RATE') add(day, 'rate429or805'); else if (r.status >= 500) add(day, 'http5xx'); else add(day, 'otherErr');
    }
  }
  const total = Object.values(byDay).reduce((a, d) => a + d.calls, 0);
  return { byIstDay: byDay, total };
}

async function main() {
  const a = process.argv.slice(2);
  const arg = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const cmd = a[0] || 'plan';
  if (cmd === 'plan') {
    for (const kind of ['ro-index', 'ro-stock', 'ro-stock2', 'spot']) { const all = tasks(kind); const todo = all.filter((t) => !fs.existsSync(t.file)); console.log(`${kind}: ${all.length} requests (${todo.length} not cached), symbols ${new Set(all.map((t) => t.sym)).size}`); }
    console.log(`trading days ${tradingDays().length} (${FROM} → ${TO}); add --yes-call-dhan with run to fetch`);
    return;
  }
  if (cmd === 'status') return status();
  if (cmd === 'run') {
    if (!a.includes('--yes-call-dhan')) { console.log('PLAN ONLY — add --yes-call-dhan'); return; }
    const kind = arg('--kind', 'ro-index'), worker = Number(arg('--worker', 0)), of = Number(arg('--of', 1)), gapMs = Number(arg('--gap', 2000));
    if (arg('--slot', null)) process.env.PHASE4_SLOT = arg('--slot', null);
    const logf = path.join(OUT, 'logs', `fetch-${kind}-w${worker}.log`); fs.mkdirSync(path.dirname(logf), { recursive: true });
    const log = (s) => { const line = `${new Date().toISOString()} ${s}`; console.log(line); fs.appendFileSync(logf, line + '\n'); };
    await runWorker({ kind, worker, of, gapMs, log, priorityOnly: a.includes('--priority-only') });
  }
}
module.exports = { callSummary, tradingDays, windowsTrading, windowsCal, tasks, roBody, compactRo, compactSpot, roFile, spotFile, readGz, label, FROM, TO, INDICES, STOCK_OFFSETS, INDEX_OFFSETS, CACHE };
if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });
