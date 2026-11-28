'use strict';
/**
 * tools/one-side-study.js — what, AT THE MOMENT OF A ONE-SIDE SIGNAL, separates the signals that fall on a 4-20 % day
 * from the rest?  Owner-approved 2026-11-12 ("Yes, study it").  Offline: reads the replay's events CSV and the held
 * 1-minute bars only.  No network, no broker, nothing in the bot is changed.
 *
 *   node tools/one-side-study.js --events outputs/one-side-backtest/one-side-2026-10-13_2026-11-12-events.csv --split 2026-11-02
 *
 * Protocol (fixed before looking at the second half):
 *   - Unit: ONE_SIDE_TRANSITION signals with an entry price.
 *   - Label BIG: the stock's session (09:15..15:14) finished 4-20 % from its open IN THE SIGNAL'S DIRECTION.
 *   - Features use only information available at the decision time (listed in FEATURES).
 *   - LEARN = days before --split, TEST = days from --split. Bins and the rule are chosen on LEARN only; TEST is read once.
 *   - Outcome reported next to the label: the stock's move from entry to the 15:14 bar, signed by the signal.
 * Not option P&L, no costs, one month. A rule that looks good here is a hypothesis for another month, not a strategy.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const B = require('./one-side-backtest');

const ROOT = path.join(__dirname, '..');
const MIN = 60000, IST = 330 * MIN, OPEN_MIN = 555, CLOSE_MIN = 915;
const at = (d, m) => Date.parse(d + 'T00:00:00+05:30') + m * MIN;
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

const FEATURES = {
  minutesFromOpen: 'minutes from 09:15 to the decision',
  fromOpenPct: 'entry price vs the 09:15 open, signed by the signal direction (%)',
  gapPct: 'the 09:15 open vs the previous close in the NSE daily file, signed by the signal direction (%)',
  relVol: 'volume from 09:15 to the decision / average of the same window over the previous sessions held (needs 3+)',
  nth: 'which one-side signal of the day this is for the stock (1 = first)',
  breadth: 'how many OTHER stocks already had a one-side signal in the same direction earlier that day',
  movePct: 'the detector\'s own six-candle move at the signal, signed by direction (%)',
  efficiency: 'the detector\'s own efficiency at the signal (0-1)',
  prevDayPct: 'previous session\'s open-to-last move, signed by the signal direction (%)',
};

function readCsv(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean), head = lines[0].split(',');
  return lines.slice(1).map((l) => { const c = l.split(','), o = {}; head.forEach((h, i) => { o[h] = c[i] === '' || c[i] === undefined ? null : c[i]; }); return o; });
}

function prevCloseMap(day) {
  const f = path.join(ROOT, 'bt-data', 'bhav-equity', `eq-${day.split('-').join('')}.csv.gz`);
  if (!fs.existsSync(f)) return null;
  const lines = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8').split('\n').map((x) => x.trim()).filter(Boolean), h = lines[0].split(',');
  const iS = h.indexOf('sym'), iP = h.indexOf('prevClose'), iD = h.indexOf('date'), m = new Map();
  for (const l of lines.slice(1)) { const c = l.split(','); if (c[iD] !== day) continue; const v = Number(c[iP]); if (c[iP] !== '' && Number.isFinite(v) && v > 0) m.set(c[iS].trim().toUpperCase(), v); }
  return m;
}

/** All features for one stock's signals; rows = that stock's 1-minute bars. */
function featuresFor(sym, signals, rows, prevClose) {
  const byDay = new Map();
  for (const r of rows) { const d = new Date(r.t + IST).toISOString().slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(r); }
  const days = [...byDay.keys()].sort();
  const cumVol = (d, untilMs) => { let v = 0; for (const r of byDay.get(d) || []) { if (r.t < at(d, OPEN_MIN) || r.t >= untilMs) continue; if (!Number.isFinite(r.v)) return null; v += r.v; } return v; };
  const out = [];
  const perDay = new Map();
  for (const s of signals) { if (!perDay.has(s.day)) perDay.set(s.day, []); perDay.get(s.day).push(s); }
  for (const [day, list] of perDay) {
    const st = B.dayStats(rows, at(day, OPEN_MIN), at(day, CLOSE_MIN));
    if (!st) continue;
    const idx = days.indexOf(day), prior = days.slice(Math.max(0, idx - 5), idx), prevDay = idx > 0 ? days[idx - 1] : null;
    const prevSt = prevDay ? B.dayStats(rows, at(prevDay, OPEN_MIN), at(prevDay, CLOSE_MIN)) : null;
    list.sort((a, b) => (a.decisionIst < b.decisionIst ? -1 : 1));
    list.forEach((s, i) => {
      const sign = s.direction === 'UP' ? 1 : -1, entry = Number(s.entry), decisionMs = Date.parse(s.decisionIst + '+05:30');
      const mins = (decisionMs - at(day, OPEN_MIN)) / MIN, offset = decisionMs - at(day, OPEN_MIN);
      const now = cumVol(day, decisionMs), past = prior.map((d) => cumVol(d, at(d, OPEN_MIN) + offset)).filter((v) => v != null && v > 0);
      const pc = prevClose[day] ? prevClose[day].get(sym) : null;
      const net = sign * st.netPct;
      out.push({ sym, day, direction: s.direction, decisionIst: s.decisionIst, eod: s.eod == null ? null : Number(s.eod), mfe: s.mfe == null ? null : Number(s.mfe), mae: s.mae == null ? null : Number(s.mae),
        big: net >= B.BIG.minPct && net <= B.BIG.maxPct, dayNetSigned: r2(net),
        minutesFromOpen: Math.round(mins), fromOpenPct: r2(sign * (entry / st.open - 1) * 100), gapPct: pc ? r2(sign * (st.open / pc - 1) * 100) : null,
        relVol: now != null && past.length >= 3 ? r2(now / mean(past)) : null, nth: i + 1, breadth: null,
        movePct: s.movePct == null ? null : r2(sign * Number(s.movePct)), efficiency: s.efficiency == null ? null : Number(s.efficiency),
        prevDayPct: prevSt ? r2(sign * prevSt.netPct) : null });
    });
  }
  return out;
}

/** breadth: other stocks whose FIRST same-direction signal of the day came earlier. */
function addBreadth(rows) {
  const first = new Map();
  for (const r of rows) { const k = r.day + '|' + r.direction + '|' + r.sym; if (!first.has(k) || r.decisionIst < first.get(k)) first.set(k, r.decisionIst); }
  const lists = new Map();
  for (const [k, t] of first) { const [day, dir] = k.split('|'); const g = day + '|' + dir; if (!lists.has(g)) lists.set(g, []); lists.get(g).push({ sym: k.split('|')[2], t }); }
  for (const l of lists.values()) l.sort((a, b) => (a.t < b.t ? -1 : 1));
  for (const r of rows) { const l = lists.get(r.day + '|' + r.direction) || []; let n = 0; for (const x of l) { if (x.t >= r.decisionIst) break; if (x.sym !== r.sym) n++; } r.breadth = n; }
}

function describe(rows) {
  const e = rows.map((r) => r.eod).filter((x) => x != null);
  return { n: rows.length, big: rows.filter((r) => r.big).length, bigPct: rows.length ? r2((rows.filter((r) => r.big).length / rows.length) * 100) : null,
    eodMean: r2(mean(e)), eodMedian: r2(median(e)), eodUpPct: e.length ? r2((e.filter((x) => x > 0).length / e.length) * 100) : null,
    days: new Set(rows.map((r) => r.day)).size };
}

/** Quartile edges from LEARN, then the same edges applied to any set. */
function edgesOf(rows, f) { const v = rows.map((r) => r[f]).filter((x) => x != null).sort((a, b) => a - b); if (v.length < 40) return null; return [0.25, 0.5, 0.75].map((q) => v[Math.floor(q * (v.length - 1))]); }
function binTable(rows, f, edges) {
  const lab = (i) => (i === 0 ? `<= ${edges[0]}` : i === 3 ? `> ${edges[2]}` : `${edges[i - 1]} .. ${edges[i]}`), bins = [[], [], [], []], missing = [];
  for (const r of rows) { const x = r[f]; if (x == null) { missing.push(r); continue; } bins[x <= edges[0] ? 0 : x <= edges[1] ? 1 : x <= edges[2] ? 2 : 3].push(r); }
  return { bins: bins.map((b, i) => ({ range: lab(i), ...describe(b) })), missing: missing.length };
}

function main() {
  const a = B.argsOf(process.argv.slice(2));
  if (!a.events || !a.split) throw new Error('usage: one-side-study.js --events <events.csv> --split YYYY-MM-DD');
  const all = readCsv(path.resolve(a.events)).filter((e) => e.kind === 'ONE_SIDE_TRANSITION' && e.entry != null);
  const bySym = new Map(); for (const e of all) { if (!bySym.has(e.sym)) bySym.set(e.sym, []); bySym.get(e.sym).push(e); }
  const days = [...new Set(all.map((e) => e.day))].sort(), prevClose = {}; for (const d of days) prevClose[d] = prevCloseMap(d);
  let rows = [];
  for (const [sym, list] of bySym) rows = rows.concat(featuresFor(sym, list, B.loadRows(sym).rows, prevClose));
  addBreadth(rows);
  const learn = rows.filter((r) => r.day < a.split), test = rows.filter((r) => r.day >= a.split);
  const result = { v: 1, generatedAt: new Date(Date.now() + IST).toISOString().replace('Z', '+05:30'), events: path.basename(a.events), split: a.split, features: FEATURES,
    label: 'BIG = session finished 4-20 % from its open in the signal direction (bars 09:15..15:14)',
    sets: { all: describe(rows), learn: describe(learn), test: describe(test) }, learnBins: {}, testBinsSameEdges: {} };
  for (const f of Object.keys(FEATURES)) {
    const edges = f === 'nth' ? [1, 2, 3] : edgesOf(learn, f);
    if (!edges) { result.learnBins[f] = null; continue; }
    result.learnBins[f] = { edges, ...binTable(learn, f, edges) };
    result.testBinsSameEdges[f] = { edges, ...binTable(test, f, edges) };
  }
  /* The rule: chosen on LEARN only, from the single strongest bins — the top quartile of the two features with the widest
     BIG-rate spread between their top and bottom quartile. No grid search; one rule, read once on TEST. */
  const spread = Object.entries(result.learnBins).filter(([, t]) => t).map(([f, t]) => ({ f, top: t.bins[3].bigPct, bottom: t.bins[0].bigPct, diff: r2(Math.abs(t.bins[3].bigPct - t.bins[0].bigPct)), high: t.bins[3].bigPct >= t.bins[0].bigPct, cut: t.bins[3].bigPct >= t.bins[0].bigPct ? t.edges[2] : t.edges[0] }))
    .sort((x, y) => y.diff - x.diff);
  result.learnRanking = spread;
  const pass = (r, s) => r[s.f] != null && (s.high ? r[s.f] > s.cut : r[s.f] <= s.cut);
  const rules = { top1: spread.slice(0, 1), top2: spread.slice(0, 2), top3: spread.slice(0, 3) };
  result.rules = {};
  for (const [name, parts] of Object.entries(rules)) {
    const sel = (set) => set.filter((r) => parts.every((s) => pass(r, s)));
    const firstPerStockDay = (set) => { const seen = new Set(); return sel(set).sort((x, y) => (x.decisionIst < y.decisionIst ? -1 : 1)).filter((r) => { const k = r.sym + '|' + r.day; if (seen.has(k)) return false; seen.add(k); return true; }); };
    const bigDays = (set) => new Set(set.filter((r) => r.big).map((r) => r.sym + '|' + r.day)).size;
    result.rules[name] = { rule: parts.map((s) => `${s.f} ${s.high ? '>' : '<='} ${s.cut}`).join(' AND '),
      learn: { ...describe(sel(learn)), firstPerStockDay: describe(firstPerStockDay(learn)), bigDaysCaught: bigDays(sel(learn)), bigDaysWithAnySignal: bigDays(learn) },
      test: { ...describe(sel(test)), firstPerStockDay: describe(firstPerStockDay(test)), bigDaysCaught: bigDays(sel(test)), bigDaysWithAnySignal: bigDays(test) } };
  }
  const out = path.join(ROOT, 'outputs', 'one-side-backtest', `study-${a.split}.json`);
  fs.writeFileSync(out, JSON.stringify(result, null, 1));
  const cols = ['sym', 'day', 'direction', 'decisionIst', 'big', 'dayNetSigned', 'eod', 'mfe', 'mae', ...Object.keys(FEATURES)];
  fs.writeFileSync(out.replace('.json', '-features.csv'), cols.join(',') + '\n' + rows.map((r) => cols.map((c) => (r[c] == null ? '' : r[c])).join(',')).join('\n') + '\n');
  const d = (s) => `n ${s.n} · big ${s.big} (${s.bigPct}%) · to 15:14 mean ${s.eodMean}% med ${s.eodMedian}% right ${s.eodUpPct}%`;
  console.log('ALL  ', d(result.sets.all)); console.log('LEARN', d(result.sets.learn), 'days', result.sets.learn.days); console.log('TEST ', d(result.sets.test), 'days', result.sets.test.days);
  console.log('\nLEARN ranking (BIG rate, bottom quartile -> top quartile):');
  for (const s of spread) console.log(' ', s.f.padEnd(16), String(s.bottom).padStart(6), '->', String(s.top).padStart(6), ' diff', s.diff);
  for (const f of spread.slice(0, 4).map((s) => s.f)) {
    console.log(`\n${f} — ${FEATURES[f]}`);
    result.learnBins[f].bins.forEach((b, i) => console.log('  LEARN', b.range.padEnd(18), d(b), '   | TEST', d(result.testBinsSameEdges[f].bins[i])));
  }
  console.log('\nRULES (chosen on LEARN, read once on TEST):');
  for (const [name, r] of Object.entries(result.rules)) {
    console.log(`\n${name}: ${r.rule}`);
    for (const k of ['learn', 'test']) console.log(' ', k.toUpperCase().padEnd(5), d(r[k]), `· big days caught ${r[k].bigDaysCaught}/${r[k].bigDaysWithAnySignal}`, '\n        first signal per stock-day:', d(r[k].firstPerStockDay));
  }
  console.log('\nwrote ' + path.relative(ROOT, out).split(path.sep).join('/'));
}

if (require.main === module) { try { main(); } catch (e) { console.error('[one-side-study] FAILED: ' + e.message); process.exitCode = 1; } }
module.exports = { featuresFor, addBreadth, describe, edgesOf, binTable, FEATURES };
