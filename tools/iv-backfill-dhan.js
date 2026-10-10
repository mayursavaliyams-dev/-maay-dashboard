'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   iv-backfill-dhan — ≥ 60 trading days of ATM IV at 15:15 IST from Dhan's
   EXPIRED-OPTIONS endpoint, into the same iv_history store as iv-snapshot.js.
                         (Phase 0 written 2026-10-09; Phase 3 measured + run 2026-10-09)

   SAFETY: with no flag this prints the PLAN and makes NO network call.
           `--yes-call-dhan` is required to send anything. It also refuses to
           run inside 08:55-15:35 IST on a weekday (the live bot owns the Dhan
           lane then), never mints a token (DHAN_TOKEN_REFRESH_BEFORE_H=0.4),
           paces ≥ 1.5 s between requests, and stops at --max-calls (30,000).

   MEASURED 2026-10-09 (docs/213, 11 probe requests, this account):
     POST /v2/charts/rollingoption WORKS for NIFTY / BANKNIFTY / FINNIFTY /
     MIDCPNIFTY (NSE_FNO), SENSEX (BSE_FNO, id 51) and stocks (OPTSTK, keyed by
     the underlying EQUITY security id, e.g. RELIANCE 2885).
     Response: { data: { ce: {...}, pe: {...} } }, the asked side filled, arrays
       timestamp (epoch s, bar START), open/high/low/close (₹ premium), iv
       (PERCENT, e.g. 12.03 = 12.03 %), oi, volume, spot, strike (the ATM strike
       of that bar — it rolls with spot).
     15-min bars 09:15 … 15:15 plus a 15:30 bar: 26 a day.
     toDate is INCLUSIVE (a request ending 2026-10-09 returned 2026-10-09 bars).
     Range limit: a 92-calendar-day request → 400 "Data for Option Charts can be
       fetched for 90 days at a time"; an 88-day one → 400 "bad values"; 45
       calendar days (32 trading days) → OK. So windows are ≤ 31 trading days
       AND ≤ 45 calendar days.
     expiryCode 1 + WEEK (NIFTY) on the Tuesday 2026-10-06 expiry day returned
       the EXPIRING contract (15:00 IV 44.7 %, CE 37.75) and the next week's on
       2026-10-07 → code 1 = nearest expiry INCLUDING one that expires that day,
       the same contract the live chain capture uses on an expiry day.
     Cross-check vs today's live row (NIFTY 2026-10-09): live CE IV 10.55 / PE
       10.80 / straddle 207.1 (15:11 snapshot) vs backfill 10.86 / 10.72 / 203.7
       (15:00-15:15 bar) — same contract, same units.

   METHOD
     For each underlying × side (CALL, PUT) × window: one request, interval 15,
     strike "ATM", expiryCode 1. The 15:00 IST bar (15:00-15:15) CLOSE is the
     price at 15:15 and its IV is the IV at 15:15. Straddle = CE close + PE
     close. spot and the ATM strike come from the same bar. Unknown → null.
     expiry = nearest listed expiry ≥ that day from exchange files the repo
     already holds (bt-data/bhav-stocks, bt-data/bhav-multi, the warehouse chain
     captures); unknown → null. expiryDay = expiry === date (null if unknown).
     Rows go through iv-snapshot.store(): an existing row with values (a live
     snapshot) is NEVER overwritten; only an all-null row is upgraded.

   RESUMABLE: data/iv-history/backfill-progress.json records each finished
     underlying for the window set; a re-run skips them. Every run appends one
     line (calls, saved, errors) to data/iv-history/backfill-runs.jsonl.

   USAGE
     node tools/iv-backfill-dhan.js                    # plan only, no calls
     node tools/iv-backfill-dhan.js --yes-call-dhan --only NIFTY --days 5
     node tools/iv-backfill-dhan.js --yes-call-dhan --days 61 --end 2026-10-09
     node tools/iv-backfill-dhan.js --from-cache bt-data/phase4/cache/ro --days 31 --end 2026-07-13   # 0 calls
   ═══════════════════════════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const ivs = require(path.join(ROOT, 'iv-snapshot.js'));
const cal = require(path.join(ROOT, 'market-calendar.js'));

const IST_MS = 330 * 60000;
const WEEKLY = new Set(['NIFTY', 'SENSEX']);           // instrument registry: BANKNIFTY / FINNIFTY / MIDCPNIFTY are monthly-only
const BSE = new Set(['SENSEX', 'BANKEX']);
const SOURCE = 'backfill-rollingoption';
const MAX_TRADING_DAYS_PER_REQ = 31;                   // measured: 32 trading days / 45 calendar days OK
const MAX_CAL_DAYS_PER_REQ = 45;                       // measured: 88 → 400, 92 → 400 "90 days at a time"
const DEFAULT_MAX_CALLS = 30000;                       // owner's stop line (budget 40,000/day)
const P = {
  progress: () => path.join(path.dirname(ivs.P.history()), 'backfill-progress.json'),
  runs: () => path.join(path.dirname(ivs.P.history()), 'backfill-runs.jsonl'),
};

const istToday = (now = Date.now()) => new Date(now + IST_MS).toISOString().slice(0, 10);
const calDays = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400e3);

/** Inside the live bot's Dhan window (weekday 08:55-15:35 IST)? */
function marketWindow(now = Date.now()) {
  const d = new Date(now + IST_MS);
  if (d.getUTCDay() === 0 || d.getUTCDay() === 6) return false;
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return m >= 8 * 60 + 55 && m < 15 * 60 + 35;
}

/** n trading days ending at `end` (inclusive when `end` is a trading day), oldest first.
    Default end = yesterday (back-compat); the CLI passes today after the close. */
function lastTradingDays(n, from = istToday(), { includeFrom = false } = {}) {
  const out = []; let d = from;
  if (!(includeFrom && cal.isTradingDay(d))) d = cal.prevTradingDay(d);
  while (out.length < n) { out.push(d); d = cal.prevTradingDay(d); }
  return out.reverse();
}

/** Split days into request windows: ≤ size trading days AND ≤ maxCal calendar days each. */
function windows(days, size = MAX_TRADING_DAYS_PER_REQ, maxCal = MAX_CAL_DAYS_PER_REQ) {
  const out = []; let cur = [];
  for (const d of days) {
    if (cur.length && (cur.length >= size || calDays(cur[0], d) > maxCal)) { out.push({ from: cur[0], to: cur[cur.length - 1] }); cur = []; }
    cur.push(d);
  }
  if (cur.length) out.push({ from: cur[0], to: cur[cur.length - 1] });
  return out;
}

function requestBody(sym, kind, securityId, side, win, expiryCode = 1) {
  return {
    exchangeSegment: BSE.has(sym) ? 'BSE_FNO' : 'NSE_FNO',
    interval: '15',
    securityId: String(securityId),
    instrument: kind === 'index' ? 'OPTIDX' : 'OPTSTK',
    expiryFlag: kind === 'index' && WEEKLY.has(sym) ? 'WEEK' : 'MONTH',
    expiryCode: Number(expiryCode),
    strike: 'ATM',
    drvOptionType: side,
    requiredData: ['open', 'high', 'low', 'close', 'iv', 'volume', 'oi', 'spot', 'strike'],
    fromDate: win.from,
    toDate: win.to,                                       // MEASURED inclusive (docs/213)
  };
}

/** Parse one rollingoption response side → Map(day → { close, iv, spot, strike }) at the 15:00 IST bar. */
function barsAt1500(json, side) {
  const out = new Map();
  const d = json && json.data && json.data[side === 'CALL' ? 'ce' : 'pe'];
  if (!d || !Array.isArray(d.timestamp)) return out;
  for (let i = 0; i < d.timestamp.length; i++) {
    const t = Number(d.timestamp[i]) * 1000;
    const ist = new Date(t + IST_MS).toISOString();
    if (ist.slice(11, 16) !== '15:00') continue;
    out.set(ist.slice(0, 10), {
      close: ivs.pos(d.close && d.close[i]), iv: ivs.pos(d.iv && d.iv[i]),
      spot: ivs.pos(d.spot && d.spot[i]), strike: ivs.pos(d.strike && d.strike[i]),
    });
  }
  return out;
}

/* ── expiry calendar from exchange files already on disk (no network) ── */
function _csvExpiries(text, symCol, expCol, into, filterSym) {
  for (const line of text.split('\n')) {
    const c = line.split(',');
    const s = c[symCol], e = c[expCol];
    if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(e || '')) continue;
    if (filterSym && !filterSym.has(s)) continue;
    if (!into.has(s)) into.set(s, new Set());
    into.get(s).add(e);
  }
}
/** Map(underlying → sorted expiries) for the days asked, plus where each came from. */
function expiryCalendar(days, { root = ROOT } = {}) {
  const sets = new Map(); const from = new Map();
  const first = days[0].replace(/-/g, ''), last = days[days.length - 1].replace(/-/g, '');
  const note = (s, src) => { if (!from.has(s)) from.set(s, new Set()); from.get(s).add(src); };
  const bs = path.join(root, 'bt-data', 'bhav-stocks');
  try {
    for (const f of fs.readdirSync(bs)) {
      const m = /^stk-(\d{8})\.csv\.gz$/.exec(f); if (!m || m[1] < first || m[1] > last) continue;
      const tmp = new Map(); _csvExpiries(zlib.gunzipSync(fs.readFileSync(path.join(bs, f))).toString(), 1, 2, tmp);
      for (const [s, es] of tmp) { if (!sets.has(s)) sets.set(s, new Set()); for (const e of es) sets.get(s).add(e); note(s, 'bt-data/bhav-stocks'); }
    }
  } catch (_) { /* no bhav-stocks → stocks get expiry null */ }
  const bm = path.join(root, 'bt-data', 'bhav-multi');
  const idx = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY']);
  try {
    for (const f of fs.readdirSync(bm)) {
      const m = /^idx-(\d{8})\.csv$/.exec(f); if (!m || m[1] < first || m[1] > last) continue;
      const tmp = new Map(); _csvExpiries(fs.readFileSync(path.join(bm, f), 'utf8'), 7, 9, tmp, idx);
      for (const [s, es] of tmp) { if (!sets.has(s)) sets.set(s, new Set()); for (const e of es) sets.get(s).add(e); note(s, 'bt-data/bhav-multi'); }
    }
  } catch (_) { /* none */ }
  // warehouse chain captures: the expiry the live capture used that day (exchange data via the broker)
  const ch = ivs.P.chainDir();
  try {
    for (const inst of fs.readdirSync(ch)) {
      for (const d of days) {
        const file = path.join(ch, inst, `${d}.jsonl`);
        if (!fs.existsSync(file)) continue;
        const txt = fs.readFileSync(file, 'utf8');
        const lastLine = txt.trimEnd().split('\n').pop();
        try { const j = JSON.parse(lastLine); if (j && /^\d{4}-\d{2}-\d{2}$/.test(j.expiry || '')) { if (!sets.has(inst)) sets.set(inst, new Set()); sets.get(inst).add(j.expiry); note(inst, 'warehouse chain capture'); } } catch (_) { /* torn */ }
      }
    }
  } catch (_) { /* none */ }
  const out = new Map();
  for (const [s, es] of sets) out.set(s, { expiries: [...es].sort(), from: [...(from.get(s) || [])].join(' + ') });
  return out;
}
/** Nearest expiry ≥ day, or null. SENSEX before its first captured day is null (only captures cover it). */
function nearExpiry(calRow, day) {
  if (!calRow) return null;
  const e = calRow.expiries.find((x) => x >= day) || null;
  if (e && /chain capture/.test(calRow.from) && !/bhav/.test(calRow.from)) {
    // captures only: trust it only when no earlier expiry could be missing (an expiry ≤ 7 days before day is listed)
    const prior = calRow.expiries.filter((x) => x < day);
    if (!prior.length || calDays(prior[prior.length - 1], day) > 7) return null;
  }
  return e;
}

function toRows(sym, kind, days, ce, pe, expiryFlag, expiryCode, calRow = null) {
  const r2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
  return days.map((day) => {
    const c = ce.get(day) || {}, p = pe.get(day) || {};
    const expiry = nearExpiry(calRow, day);
    const row = {
      date: day, underlying: sym, kind,
      atmStrike: c.strike ?? p.strike ?? null,
      atmCeIv: r2(c.iv ?? null), atmPeIv: r2(p.iv ?? null),
      atmStraddle: c.close != null && p.close != null ? r2(c.close + p.close) : null,
      spot: c.spot ?? p.spot ?? null,
      expiry, expiryDay: expiry == null ? null : expiry === day,
      expiryFrom: expiry == null ? null : calRow.from,
      expiryRule: `${expiryFlag} expiryCode ${expiryCode} (rolling, nearest incl. expiring today)`,
      ivSource: 'dhan /v2/charts/rollingoption iv (percent)', snapAt: null, snapIst: '15:15 (15:00-15:15 bar close)',
      source: SOURCE, reason: null,
    };
    if (c.strike != null && p.strike != null && c.strike !== p.strike) row.reason = `CE ATM ${c.strike} ≠ PE ATM ${p.strike} at 15:00`;
    if (!ivs.hasValues(row)) row.reason = 'Dhan returned no 15:00 bar for this day';
    return row;
  });
}

/* ── ZERO-CALL source: the Phase 4 rollingoption cache (S1, 2026-10-10) ─────────────────────────────
   bt-data/phase4/cache/ro/<SYM>/<CE|PE>_ATM_<from>_<to>.json.gz holds the SAME endpoint's answers
   (/v2/charts/rollingoption, strike ATM, expiryCode 1, WEEK for NIFTY/SENSEX else MONTH — tools/phase4-fetch.js
   roBody) at 5-min interval, arrays t/o/h/l/c/iv/oi/v/s/k. The bar that CLOSES at 15:15 (start 15:10) is the
   15-min 15:00 bar's close. MEASURED 2026-10-10 on the overlap 2026-07-14..10-09: IV identical (|diff| < 0.005)
   in 25,581 / 25,581 CE+PE pairs, ATM strike identical in 99.85 %. Files named *.failed.json.gz are skipped. */
const CACHE_VIA = 'bt-data/phase4/cache/ro (rollingoption 5-min, bar closing 15:15; IV identical to the 15-min 15:00 bar in 25,581/25,581 overlap pairs, measured 2026-10-10)';
function cacheBarsAt1515(cacheDir, sym, side, days) {
  const out = new Map();
  const dir = path.join(cacheDir, sym);
  const want = new Set(days);
  const pre = `${side === 'CALL' ? 'CE' : 'PE'}_ATM_`;
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.startsWith(pre) && /^[A-Z]{2}_ATM_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.json\.gz$/.test(f)); } catch (_) { return out; }
  for (const f of files) {
    const m = /_(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(f);
    if (m[2] < days[0] || m[1] > days[days.length - 1]) continue;
    let j; try { j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f)))); } catch (_) { continue; }
    if (!j || !Array.isArray(j.t) || !(Number(j.interval) > 0)) continue;
    const startHm = (() => { const mm = 15 * 60 + 15 - Number(j.interval); return `${String(Math.floor(mm / 60)).padStart(2, '0')}:${String(mm % 60).padStart(2, '0')}`; })();
    for (let i = 0; i < j.t.length; i++) {
      const ist = new Date(Number(j.t[i]) * 1000 + IST_MS).toISOString();
      if (ist.slice(11, 16) !== startHm || !want.has(ist.slice(0, 10))) continue;
      out.set(ist.slice(0, 10), { close: ivs.pos(j.c && j.c[i]), iv: ivs.pos(j.iv && j.iv[i]), spot: ivs.pos(j.s && j.s[i]), strike: ivs.pos(j.k && j.k[i]) });
    }
  }
  return out;
}

/* ── SENSEX expiry repair (S1, 2026-10-10) ──────────────────────────────────────────────────────────
   No BSE exchange file is held, so SENSEX rows dated before the first warehouse chain capture got expiry null —
   and iv-percentile KEEPS a row whose expiry is unknown, so 14 Thursday expiry sessions (IV 1.8 … 115.8 vs
   ~10-20 around them) sat inside SENSEX's percentile base. The instrument registry's weekday rule, moved to the
   previous trading day on a holiday (the rule bt-phase4-data.js expiryOn uses), agrees with 24 / 24 SENSEX rows
   whose expiry came from a capture (MEASURED 2026-10-10). Only rows THIS tool wrote with expiry null are touched;
   expiryFrom names the rule (Estimated, not exchange data). */
const REG_RULE = 'instrument-registry weekday rule, holiday → previous trading day (Estimated; agreed with 24/24 capture-dated SENSEX rows, 2026-10-10)';
function registryExpiry(sym, day) {
  const reg = require(path.join(ROOT, 'instrument-registry.js'));
  let e = reg.nextExpiry(sym, new Date(Date.parse(day + 'T00:00:00Z') - IST_MS + 9 * 3600e3));
  for (let i = 0; i < 6 && e && !cal.isTradingDay(e); i++) e = cal.prevTradingDay(e);
  return e || null;
}
function repairExpiry(syms = ['SENSEX'], file = ivs.P.history()) {
  const have = ivs.loadHistory(file);
  let fixed = 0, flagged = 0;
  for (const [k, r] of have) {
    if (!syms.includes(r.underlying) || r.source !== SOURCE || r.expiry != null) continue;
    const e = registryExpiry(r.underlying, r.date); if (!e) continue;
    have.set(k, { ...r, expiry: e, expiryDay: e === r.date, expiryFrom: REG_RULE }); fixed++; if (e === r.date) flagged++;
  }
  if (fixed) {
    const all = [...have.values()].sort((a, b) => (a.date === b.date ? (a.underlying < b.underlying ? -1 : 1) : (a.date < b.date ? -1 : 1)));
    require(path.join(ROOT, 'safe-write.js')).writeFileAtomicSync(file, all.map((r) => JSON.stringify(r)).join('\n') + '\n');
  }
  return { fixed, expiryDaysFlagged: flagged };
}

function readJson(file, dflt) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return dflt; } }

const FIELDS = ['atmStrike', 'atmCeIv', 'atmPeIv', 'atmStraddle', 'spot'];
const filled = (r) => FIELDS.filter((k) => r && r[k] != null).length;
/**
 * iv-snapshot.store() plus ONE extra rule for resumability: a row this tool wrote
 * earlier (source === SOURCE) may be replaced by a row with MORE observed fields
 * (e.g. the CE request timed out on the first run, PE did not). A row from any
 * other source with values — a live snapshot — is never touched.
 */
function storeBackfill(rows, file = ivs.P.history()) {
  const have = ivs.loadHistory(file);
  const better = rows.filter((r) => { const o = have.get(`${r.date}|${r.underlying}`); return o && o.source === SOURCE && ivs.hasValues(o) && filled(r) > filled(o); });
  if (!better.length) return ivs.store(rows, file);
  const keys = new Set(better.map((r) => `${r.date}|${r.underlying}`));
  for (const r of better) have.set(`${r.date}|${r.underlying}`, r);
  const all = [...have.values()].sort((a, b) => (a.date === b.date ? (a.underlying < b.underlying ? -1 : 1) : (a.date < b.date ? -1 : 1)));
  require(path.join(ROOT, 'safe-write.js')).writeFileAtomicSync(file, all.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const st = ivs.store(rows.filter((r) => !keys.has(`${r.date}|${r.underlying}`)), file);
  return { ...st, replacedPartial: better.length };
}

async function main() {
  const a = process.argv.slice(2);
  const arg = (k, dflt) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : dflt; };
  const live = a.includes('--yes-call-dhan');
  const nDays = Math.max(1, Math.min(250, Number(arg('--days', 60))));
  const expiryCode = Number(arg('--expiry-code', 1));
  const only = arg('--only', null);
  const maxCalls = Number(arg('--max-calls', DEFAULT_MAX_CALLS));
  const today = istToday();
  const end = arg('--end', null);
  // after 15:35 on a trading day, today's bars are final → today is included
  const includeToday = !marketWindow() && cal.isTradingDay(today) && new Date(Date.now() + IST_MS).getUTCHours() * 60 + new Date(Date.now() + IST_MS).getUTCMinutes() >= 15 * 60 + 35;
  const days = end ? lastTradingDays(nDays, end, { includeFrom: true }) : lastTradingDays(nDays, today, { includeFrom: includeToday });
  const wins = windows(days);
  const syms = require(path.join(ROOT, 'iv-percentile.js')).specUniverse().map((s) => [s, ivs.INDICES.includes(s) ? 'index' : 'stock']).filter(([s]) => !only || only.split(',').includes(s));
  const winKey = `${days[0]}..${days[days.length - 1]}|code${expiryCode}`;
  const prog = readJson(P.progress(), {});
  const done = new Set(Object.keys((prog[winKey] && prog[winKey].done) || {}));
  const todo = syms.filter(([s]) => !done.has(s));
  const calls = todo.length * 2 * wins.length;
  if (a.includes('--repair-expiry')) {   // 0 calls: fill unknown SENSEX expiries from the registry rule (see repairExpiry)
    const r = repairExpiry((arg('--repair-expiry', 'SENSEX') || 'SENSEX').split(','));
    fs.appendFileSync(P.runs(), JSON.stringify({ at: new Date().toISOString(), repairExpiry: true, dhanCalls: 0, rule: REG_RULE, ...r }) + '\n');
    console.log(`[iv-backfill] repair-expiry: ${r.fixed} rows got an expiry, ${r.expiryDaysFlagged} flagged as expiry days — 0 Dhan calls`);
    return;
  }
  const fromCache = arg('--from-cache', null);
  if (fromCache) {
    // ZERO Dhan calls: read the Phase 4 rollingoption cache (see cacheBarsAt1515). No token, no network.
    const cacheDir = path.resolve(ROOT, fromCache);
    console.log(`[iv-backfill] FROM CACHE ${cacheDir}: ${days.length} trading days ${days[0]} → ${days[days.length - 1]}, ${todo.length} underlyings (${done.size} already done) — 0 Dhan requests`);
    const calMap = expiryCalendar(days);
    let saved = 0, nulls = 0; const perSym = {};
    for (const [sym, kind] of todo) {
      const ce = cacheBarsAt1515(cacheDir, sym, 'CALL', days), pe = cacheBarsAt1515(cacheDir, sym, 'PUT', days);
      const flag = requestBody(sym, kind, 0, 'CALL', wins[0], expiryCode).expiryFlag;
      const rows = toRows(sym, kind, days, ce, pe, flag, expiryCode, calMap.get(sym)).map((r) => ({ ...r, via: CACHE_VIA, snapIst: '15:15 (5-min bar closing 15:15)', reason: ivs.hasValues(r) ? r.reason : 'no cached 15:15 bar for this day (not listed / no trade / not cached)' }));
      const ok = rows.filter(ivs.hasValues).length;
      if (!ok) { perSym[sym] = { days: rows.length, withValues: 0, note: 'nothing in the cache for these days — nothing stored' }; nulls += rows.length; continue; }
      const st = storeBackfill(rows);
      saved += ok; nulls += rows.length - ok;
      perSym[sym] = { days: rows.length, withValues: ok, added: st.added, upgraded: st.upgraded, replacedPartial: st.replacedPartial || 0, kept: st.kept };
      if (ok === rows.length) { prog[winKey] = prog[winKey] || { done: {} }; prog[winKey].done[sym] = `${new Date().toISOString()} (phase4 cache)`; }
    }
    require(path.join(ROOT, 'safe-write.js')).writeFileAtomicSync(P.progress(), JSON.stringify(prog, null, 1));
    const run = { at: new Date().toISOString(), window: winKey, days: days.length, underlyingsAsked: todo.length, dhanCalls: 0, source: CACHE_VIA, saved, failedNullDays: nulls,
      perSymbolProblems: Object.fromEntries(Object.entries(perSym).filter(([, v]) => v.withValues < v.days)) };
    fs.appendFileSync(P.runs(), JSON.stringify(run) + '\n');
    console.log(`[iv-backfill] FROM CACHE done — 0 Dhan calls, saved ${saved}, null days ${nulls}, underlyings with gaps ${Object.keys(run.perSymbolProblems).length}`);
    return;
  }
  console.log(`[iv-backfill] ${days.length} trading days ${days[0]} → ${days[days.length - 1]}, ${syms.length} underlyings (${done.size} already done), ${wins.length} window(s) ${wins.map((w) => `${w.from}..${w.to}`).join(', ')} → ${calls} Dhan requests`);
  if (!live) {
    const DhanHistory = require(path.join(ROOT, 'dhan-history.js'));
    const h = new DhanHistory();
    const unresolved = syms.filter(([s]) => !h.resolve(s)).map(([s]) => s);
    console.log(`[iv-backfill] PLAN ONLY — no request sent. ${unresolved.length} underlying(s) have no Dhan security id: ${unresolved.slice(0, 20).join(', ')}`);
    console.log('[iv-backfill] example body:', JSON.stringify(requestBody('NIFTY', 'index', 13, 'CALL', wins[0], expiryCode)));
    console.log('[iv-backfill] add --yes-call-dhan to run. Try --only NIFTY --days 5 first and check the response.');
    return;
  }
  if (marketWindow()) { console.log('[iv-backfill] 08:55-15:35 IST on a weekday — the live bot owns the Dhan lane. NOT calling. Re-run after 15:35.'); return; }
  try { require(path.join(ROOT, 'node_modules', 'dotenv')).config({ path: path.join(ROOT, '.env'), quiet: true }); } catch (_) { /* env from the shell */ }
  process.env.DHAN_CHART_MIN_GAP_MS = String(Math.max(1500, Number(process.env.DHAN_CHART_MIN_GAP_MS) || 0));
  process.env.DHAN_TOKEN_REFRESH_BEFORE_H = '0.4';         // never mint a token from this tool
  // MEASURED: ~15% of 31-day stock requests exceeded the default 20 s (abort = a wasted call) → 60 s
  process.env.DHAN_TIMEOUT_MS = String(Math.max(60000, Number(process.env.DHAN_TIMEOUT_MS) || 0));
  const DhanHistory = require(path.join(ROOT, 'dhan-history.js'));
  const h = new DhanHistory();
  h.noUpstoxFallback = true;
  const calMap = expiryCalendar(days);
  // every request is counted on disk the moment it is sent, so a killed run still has its count
  const callsFile = path.join(path.dirname(ivs.P.history()), `backfill-calls-${today}.json`);
  const callRec = readJson(callsFile, { day: today, calls: 0 });
  const countCall = () => { callRec.calls++; callRec.updatedAt = new Date().toISOString(); try { fs.writeFileSync(callsFile, JSON.stringify(callRec)); } catch (_) { /* count stays in the run line */ } };
  const t0 = Date.now();
  let saved = 0, failed = 0, errors = 0, sent = 0, consecErr = 0, stopped = null;
  const perSym = {};
  const saveProg = () => {
    prog[winKey] = prog[winKey] || { done: {} };
    require(path.join(ROOT, 'safe-write.js')).writeFileAtomicSync(P.progress(), JSON.stringify(prog, null, 1));
  };
  for (const [sym, kind] of todo) {
    if (sent + 2 * wins.length > maxCalls) { stopped = `call cap ${maxCalls} reached`; break; }
    if (marketWindow()) { stopped = 'market window reached'; break; }
    const id = h.resolve(sym);
    if (!id) { perSym[sym] = 'no Dhan security id'; console.warn(`[iv-backfill] ${sym}: no Dhan security id — skipped`); continue; }
    const ce = new Map(), pe = new Map();
    let symErr = 0;
    for (const win of wins) {
      for (const side of ['CALL', 'PUT']) {
        const body = requestBody(sym, kind, id.securityId, side, win, expiryCode);
        let attempt = 0;
        for (;;) {
          sent++; countCall();
          try {
            for (const [d, v] of barsAt1500(await h._post('/v2/charts/rollingoption', body), side)) (side === 'CALL' ? ce : pe).set(d, v);
            consecErr = 0; break;
          } catch (e) {
            errors++; consecErr++;
            console.warn(`[iv-backfill] ${sym} ${side} ${win.from}..${win.to}: ${e.code || ''} ${e.message}`);
            if (e.code === 'NO_TOKEN' || e.code === 'DHAN_AUTH' || e.status === 401 || e.status === 403) { stopped = `auth: ${e.message}`; break; }
            if (e.code === 'DHAN_RATE' && attempt === 0 && sent < maxCalls) { attempt++; await new Promise((r) => setTimeout(r, 30000)); continue; }
            if (/timeout|aborted/i.test(String(e.message)) && attempt === 0 && sent < maxCalls) { attempt++; continue; }
            symErr++; break;
          }
        }
        if (stopped || consecErr >= 6) break;
      }
      if (stopped || consecErr >= 6) break;
    }
    if (stopped) break;
    if (consecErr >= 6) { stopped = `${consecErr} errors in a row (last: ${h._stats.lastError})`; break; }
    const flag = requestBody(sym, kind, 0, 'CALL', wins[0], expiryCode).expiryFlag;
    const rows = toRows(sym, kind, days, ce, pe, flag, expiryCode, calMap.get(sym));
    const st = storeBackfill(rows);
    const ok = rows.filter(ivs.hasValues).length;
    saved += ok; failed += rows.length - ok;
    perSym[sym] = { days: rows.length, withValues: ok, added: st.added, upgraded: st.upgraded, kept: st.kept, requestErrors: symErr };
    if (!symErr) { prog[winKey] = prog[winKey] || { done: {} }; prog[winKey].done[sym] = new Date().toISOString(); saveProg(); }
    console.log(`[iv-backfill] ${sym}: ${ok}/${rows.length} days with values; stored +${st.added}, upgraded ${st.upgraded}, replaced-partial ${st.replacedPartial || 0}, kept ${st.kept}; calls so far ${sent}`);
  }
  const run = {
    at: new Date().toISOString(), window: winKey, days: days.length, underlyingsAsked: todo.length,
    dhanCalls: sent, ok: h._stats.ok, failedRequests: h._stats.failed, errors, saved, failedNullDays: failed,
    stopped, seconds: Math.round((Date.now() - t0) / 1000), gapMs: Number(process.env.DHAN_CHART_MIN_GAP_MS),
    perSymbolProblems: Object.fromEntries(Object.entries(perSym).filter(([, v]) => typeof v === 'string' || v.requestErrors || v.withValues < v.days)),
  };
  fs.mkdirSync(path.dirname(P.runs()), { recursive: true });
  fs.appendFileSync(P.runs(), JSON.stringify(run) + '\n');
  console.log(`[iv-backfill] done — Dhan calls ${sent}, saved ${saved}, null days ${failed}, request errors ${errors}${stopped ? `, STOPPED: ${stopped}` : ''}`);
}

module.exports = { lastTradingDays, windows, requestBody, barsAt1500, cacheBarsAt1515, CACHE_VIA, repairExpiry, registryExpiry, toRows, storeBackfill, expiryCalendar, nearExpiry, marketWindow, SOURCE, P };
if (require.main === module) main().catch((e) => { console.error(`[iv-backfill] ${e.message}`); process.exitCode = 1; });
