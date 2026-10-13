'use strict';
/**
 * backtest-s3/corp-actions.js — T194: which overnight stock gaps are EXCHANGE-VERIFIED corporate actions
 * (split / bonus / demerger) and their factor. 0 Dhan calls, local files only.
 *
 * Evidence = NSE's own F&O adjustment: on the ex-date the exchange re-prices every open stock option contract —
 * the strike ladder of an expiry that already traded the day before is multiplied by the adjustment factor and
 * open interest carries over. A plain price move (results, FPO, crash) leaves the old strikes unchanged.
 * Rule per gap (sym, date): previous real F&O session (bhav-stocks file before `date`, so a mock Saturday is
 * skipped), every expiry present on both days, strikes P (before) and X (ex-date):
 *   implied factor f̂ = the ratio x / p (pairs within 5 % of the gap ratio) that matches the most ex-date strikes
 *   (no pair at all → NOT_ADJUSTED);
 *   mF = share of X with a p where |x − p·f̂| ≤ 0.2 % of x;  m1 = share of X that is also in P;
 *   oiKeep = share of matched pairs whose ex-date OI is within ×/÷ 3 of (OI before ÷ f̂)  (positions carried over).
 * VERIFIED when mF ≥ 0.6, m1 ≤ 0.3, |f̂ − 1| ≥ 5 %, ≥ 5 matched pairs and oiKeep ≥ 0.5; NOT_ADJUSTED when m1 ≥ 0.6 or
 * mF < 0.3; else UNCLEAR. NO_FO_DATA when either bhav file has no rows for the symbol.
 * Board-meeting purpose (bt-data/board-meetings.json, Bonus/Split within 180 days before) is listed as context only.
 *
 * Input: gap list from the data-quality JSON (reports/s3/data-quality-*.json, und[].gaps, holes excluded).
 * Output: data-s3/corp-actions.json  {at, input, rule, rows[]}  — consumed by the T190 stock sensitivity.
 * Usage: node backtest-s3/corp-actions.js [--in reports/s3/data-quality-2026-10-13.json] [--out data-s3/corp-actions.json]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const BHAV = path.join(ROOT, 'bt-data', 'bhav-stocks');
/* usual split / bonus price factors: 1:10, 1:5, 1:4, 1:2 bonus, 1:1 bonus or 1:2 split, 2:3 (1:2 bonus), 4:5 (1:4 bonus) */
const STD = [0.1, 0.2, 0.25, +(1 / 3).toFixed(4), 0.5, +(2 / 3).toFixed(4), 0.8];
const RULE = { pairTol: 0.05, matchTol: 0.002, mF: 0.6, m1Max: 0.3, m1No: 0.6, mFNo: 0.3, minMove: 0.05, minPairs: 5, oiBand: 3, oiKeep: 0.5, stdShare: 0.9 };

const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** rows = [{expiry, strike, type, oi}] of one symbol on one day → Map expiry → Map 'strike|type' → oi */
function ladder(rows) {
  const m = new Map();
  for (const r of rows) {
    if (!(r.strike > 0)) continue;
    if (!m.has(r.expiry)) m.set(r.expiry, new Map());
    m.get(r.expiry).set(`${r.strike}|${r.type}`, r.oi || 0);
  }
  return m;
}

/** compare the ladder before (P) and on the ex-date (X) for one gap ratio → evidence + verdict */
function judge(before, ex, gapRatio) {
  const P = ladder(before), X = ladder(ex);
  const common = [...X.keys()].filter((e) => P.has(e));
  if (!before.length || !ex.length) return { verdict: 'NO_FO_DATA', factor: null, expiries: 0 };
  if (!common.length) return { verdict: 'UNCLEAR', factor: null, expiries: 0, why: 'no expiry traded on both days' };
  const implied = [];
  const pairs = (f, tol) => {   // per X contract: the P contract of the same type whose strike·f is nearest
    const out = [];
    for (const e of common) {
      const px = P.get(e), xx = X.get(e);
      for (const [kx, oix] of xx) {
        const [sx, tx] = kx.split('|'); const x = +sx;
        let best = null;
        for (const [kp, oip] of px) {
          const [sp, tp] = kp.split('|'); if (tp !== tx) continue;
          const d = Math.abs(x / (+sp * f) - 1);
          if (d <= tol && (!best || d < best.d)) best = { d, p: +sp, oip };
        }
        out.push({ x, oix, best });
      }
    }
    return out;
  };
  for (const r of pairs(gapRatio, RULE.pairTol)) if (r.best) implied.push(r.x / r.best.p);
  const nX = [...X.values()].reduce((a, m) => a + m.size, 0);
  const m1 = pairs(1, 1e-9).filter((r) => r.best).length / nX;
  // no strike carried over near the gap ratio → the exchange did not re-price the contracts
  if (!implied.length) return { verdict: 'NOT_ADJUSTED', factor: null, expiries: common.length, nX, pairs: 0, mF: 0, m1: +m1.toFixed(3), oiKeep: null };
  // factor = the implied ratio that matches the most ex-date strikes (a nearest-strike median is biased by fine ladders)
  // a tie goes to the smallest mean strike error; then a usual split/bonus ratio near the gap wins when it matches
  // ≥ 90 % as many strikes (HDFCBANK 2019: the ±10 % band shifts the new ladder one step, so 0.5046 matches 88 and
  // the true 0.5 matches 84)
  let f = null, matched = [], err = Infinity;
  for (const c of new Set(implied.map((v) => +v.toFixed(4)))) {
    const m = pairs(c, RULE.matchTol).filter((r) => r.best);
    const e = m.length ? m.reduce((a, r) => a + r.best.d, 0) / m.length : Infinity;
    if (m.length > matched.length || (m.length && m.length === matched.length && e < err)) { f = c; matched = m; err = e; }
  }
  for (const s of STD.filter((x) => Math.abs(x / gapRatio - 1) <= RULE.pairTol)) {
    const m = pairs(s, RULE.matchTol).filter((r) => r.best);
    if (m.length && m.length >= RULE.stdShare * matched.length && (!STD.includes(f) || m.length > matched.length)) { f = s; matched = m; }
  }
  if (f === null) return { verdict: 'NOT_ADJUSTED', factor: null, expiries: common.length, nX, pairs: 0, mF: 0, m1: +m1.toFixed(3), oiKeep: null };
  const mF = matched.length / nX;
  const withOi = matched.filter((r) => r.best.oip > 0);
  const kept = withOi.filter((r) => { const want = r.best.oip / f; return r.oix >= want / RULE.oiBand && r.oix <= want * RULE.oiBand; }).length;
  const oiKeep = withOi.length ? kept / withOi.length : 0;
  let verdict;
  if (mF >= RULE.mF && m1 <= RULE.m1Max && Math.abs(f - 1) >= RULE.minMove && matched.length >= RULE.minPairs && oiKeep >= RULE.oiKeep) verdict = 'VERIFIED';
  else if (m1 >= RULE.m1No || mF < RULE.mFNo) verdict = 'NOT_ADJUSTED';
  else verdict = 'UNCLEAR';
  return { verdict, factor: +f.toFixed(4), expiries: common.length, nX, pairs: matched.length, mF: +mF.toFixed(3), m1: +m1.toFixed(3), oiKeep: +oiKeep.toFixed(3) };
}

/* ---------- file access ---------- */
let _days = null;
function bhavDays() {
  if (!_days) _days = fs.readdirSync(BHAV).map((f) => /^stk-(\d{4})(\d{2})(\d{2})\.csv\.gz$/.exec(f)).filter(Boolean).map((m) => `${m[1]}-${m[2]}-${m[3]}`).sort();
  return _days;
}
const prevBhavDay = (day) => { const d = bhavDays(); let lo = null; for (const x of d) { if (x >= day) break; lo = x; } return lo; };
function readBhav(day, sym) {
  const f = path.join(BHAV, `stk-${day.replace(/-/g, '')}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = zlib.gunzipSync(fs.readFileSync(f)).toString().split('\n');
  const h = lines[0].split(','); const ix = (k) => h.indexOf(k);
  const iS = ix('sym'), iE = ix('expiry'), iK = ix('strike'), iT = ix('type'), iO = ix('oi');
  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',');
    if (c[iS] !== sym) continue;
    out.push({ expiry: c[iE], strike: +c[iK], type: c[iT], oi: +c[iO] || 0 });
  }
  return out;
}

function boardContext(sym, day) {
  let bm; try { bm = require(path.join(ROOT, 'bt-data', 'board-meetings.json')); } catch (_) { return null; }
  const lo = new Date(Date.parse(day) - 180 * 864e5).toISOString().slice(0, 10);
  const hit = bm.filter((r) => r.sym === sym && r.meetingDate >= lo && r.meetingDate <= day && /bonus|split|sub-?division|demerger|arrangement/i.test(r.purpose || ''));
  return hit.length ? hit.map((r) => `${r.meetingDate} ${String(r.purpose).slice(0, 80)}`) : null;
}

function main() {
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const input = arg('--in', path.join('reports', 's3', 'data-quality-2026-10-13.json'));
  const outF = arg('--out', path.join('data-s3', 'corp-actions.json'));
  const dq = JSON.parse(fs.readFileSync(path.join(ROOT, input), 'utf8'));
  const gaps = dq.und.flatMap((r) => r.gaps.filter((g) => !g.hole).map((g) => ({ sym: r.sym, ...g })));
  const rows = [];
  for (const g of gaps) {
    const prev = prevBhavDay(g.date);
    const before = prev ? readBhav(prev, g.sym) : null, ex = readBhav(g.date, g.sym);
    const j = (before && ex) ? judge(before, ex, g.ratio) : { verdict: 'NO_FO_DATA', factor: null, expiries: 0, why: !ex ? `no bhav file ${g.date}` : `no bhav file before ${g.date}` };
    const row = { sym: g.sym, exDate: g.date, prevSession1m: g.prevDate, prevBhav: prev, gapRatio: g.ratio, std: g.std, ...j, board: boardContext(g.sym, g.date) };
    rows.push(row);
    console.log(`${g.sym} ${g.date} gap ${g.ratio} → ${row.verdict} f ${row.factor} (mF ${row.mF} m1 ${row.m1} oiKeep ${row.oiKeep} pairs ${row.pairs})`);
  }
  fs.writeFileSync(path.join(ROOT, outF), JSON.stringify({ at: new Date().toISOString(), input, rule: RULE, rows }, null, 1));
  console.log(`wrote ${outF}: ${rows.length} gaps, VERIFIED ${rows.filter((r) => r.verdict === 'VERIFIED').length}`);
}

if (require.main === module) main();
module.exports = { judge, ladder, median, RULE };
