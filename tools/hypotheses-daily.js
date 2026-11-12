'use strict';
/**
 * tools/hypotheses-daily.js — T154 (S1, 2026-10-13): the 15:45 IST daily job of the LOG-ONLY hypotheses forward
 * test (docs/249-HYPOTHESES-LOG.md §4). Paper / research only: no order code, no alert, no inbox.
 *
 *   node tools/hypotheses-daily.js                         today (IST)
 *   node tools/hypotheses-daily.js --day 2026-10-16        a given session
 *     --fetch-official [--max 1500]   Dhan official option 1-min bars for the day first (tools/official-option-bars.js,
 *                                     governed lane; a child process, so its .env read stays inside that tool)
 *     --no-miss-study                 skip step 3        --weekly   write the weekly report even if not Sunday
 *     --iter N                        random draws (default PREREG 1,000; tests use fewer)
 *
 * Steps (each prints + stores its own status; one failing step never hides the others):
 *   1 sampled capture census for the day (tools/capture-census.js) — what /api serves
 *   2 optional official fetch, then the OFFICIAL census when bt-data/official-opt-1min/<day>.json.gz exists
 *   3 tools/miss-study.js on the growing forward sample (census days ≥ evalFrom, official preferred, sampled marked)
 *       → data/hypotheses/miss-study-forward.json
 *   4 re-derive rows the live logger missed (same as-of rule, loggedBy 'eod-rederive'), fill outcomes:
 *       H1–H3 2X hit within 60 min, H3 fast lane (first ≥ k % 1-min move, media delay), H4 fallback outcome
 *   5 evaluate H1–H4 (+ H4V) on every evaluation day → data/hypotheses/eval-latest.json (+ eval-history.jsonl)
 *   6 Sunday (or --weekly): reports/miss-study-weekly-<ISO week>.md
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const H = require(path.join(ROOT, 'hypotheses.js'));
const sw = require(path.join(ROOT, 'safe-write.js'));
const P = H.PREREG;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r3 = (v) => (isNum(v) ? Math.round(v * 1000) / 1000 : null);

let _ms = null, _cc = null;
const MS = () => _ms || (_ms = require(path.join(ROOT, 'tools', 'miss-study.js')));
const CC = () => _cc || (_cc = require(path.join(ROOT, 'tools', 'capture-census.js')));
const calendar = () => require(path.join(ROOT, 'market-calendar.js'));

/* ─────────────────────────── inputs of one day ─────────────────────────── */

function defaultDirs(over = {}) {
  return {
    hyp: H.dirOf(over.hyp),
    blast: over.blast || path.join(ROOT, 'data', 'blast-watch', 'min'),
    alerts: over.alerts || path.join(ROOT, 'data', 'alerts-engine'),
    filings: over.filings || path.join(ROOT, 'data', 'nse-filings'),
    news: over.news || path.join(ROOT, 'data', 'news-panel'),
    fo: over.fo || path.join(ROOT, 'data', 'fo-eligibility'),
    bhavStk: over.bhavStk || path.join(ROOT, 'bt-data', 'bhav-stocks'),
    bhavEq: over.bhavEq || path.join(ROOT, 'bt-data', 'bhav-equity'),
    stock1m: over.stock1m || path.join(ROOT, 'bt-data', 'stock-1min'),
  };
}

function foSetFn(foDir) {
  const cache = new Map();
  return (day) => {
    if (cache.has(day)) return cache.get(day);
    let set = null;
    try {
      const files = fs.readdirSync(foDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) <= day).sort();
      const j = files.length ? sw.readJsonSync(path.join(foDir, files[files.length - 1]), { fallback: null }) : null;
      if (j && j.symbols) set = new Set(Object.keys(j.symbols));
    } catch (e) { if (e.code !== 'ENOENT') throw e; }
    cache.set(day, set);
    return set;
  };
}

const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

/** filings that can belong to `day`'s session: received from the previous trading day to the day itself */
function filingsFor(day, dirs) {
  const prev = calendar().prevTradingDay(day), out = [];
  for (let d = prev; d <= day; d = plusDays(d, 1)) out.push(...H.readJsonl(path.join(dirs.filings, `${d}.jsonl`)));
  return out;
}

function prevCloseMap(day, dirs) {
  const f = path.join(dirs.bhavEq, `eq-${day.replace(/-/g, '')}.csv.gz`);
  let buf; try { buf = fs.readFileSync(f); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const lines = zlib.gunzipSync(buf).toString('utf8').split('\n'); const h = lines[0].split(',');
  const iS = h.indexOf('sym'), iP = h.indexOf('prevClose'), m = new Map();
  for (const l of lines.slice(1)) { const c = l.split(','); const v = Number(c[iP]); if (c[iS] && isNum(v) && v > 0) m.set(c[iS], v); }
  return m;
}

/** official stock 1-min bars for the day when bt-data/stock-1min holds it: [{t, c}] (t = minute start) */
function officialStockBars(sym, day, dirs) {
  const f = path.join(dirs.stock1m, `${sym}.json.gz`);
  let buf; try { buf = fs.readFileSync(f); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const j = JSON.parse(zlib.gunzipSync(buf).toString('utf8'));
  const bars = (j.bars || []).filter((b) => b && b.day === day && isNum(b.close)).map((b) => ({ t: b.ts, c: b.close }));
  return bars.length ? bars : null;
}

function censusMoves(day) {
  const cf = MS().censusFileOf(day, { allowSampled: true });
  if (!cf) return null;
  const cen = sw.readJsonSync(cf.file);
  return { bars: cf.bars, moves: (cen.moves || []).filter((m) => m.is2x && m.src === 'STOCK' && m.start && isNum(m.start.t)).map((m) => ({ sym: m.sym, side: m.side, strike: m.strike, expiry: m.expiry, day, start: m.start, peak: m.peak })) };
}

/* ─────────────────────────── step 4: re-derive + outcomes ─────────────────────────── */

function fillDay(day, dirs, opts = {}) {
  const rep = { day, rederived: { H1: 0, H2: 0, H3: 0 }, outcomes: { H1: 0, H2: 0, H3: 0, H4: 0 }, notes: [] };
  const snaps = H.loadSnapFile(path.join(dirs.blast, `${day}.jsonl.gz`), { ring: Infinity, retainBefore: [H.atHms(day, P.H2.cutoffHms)] });
  if (!snaps) rep.notes.push('no blast-watch minute file — H1 / H2 re-derive and sampled bars unavailable');
  const endT = H.atMin(day, 24 * 60) - 1;
  const add = (rows, h) => { const w = H.appendRows(day, rows, dirs.hyp); rep.rederived[h] += w.length; };
  if (snaps) {
    add(H.deriveH1({ day, asOf: endT, alerts: H.readJsonl(path.join(dirs.alerts, `alerts-${day}.jsonl`)), snaps, loggedBy: 'eod-rederive' }), 'H1');
    const prior = H.priorVolumes(calendar().prevTradingDay(day), dirs.bhavStk);
    const r2_ = H.deriveH2({ day, asOf: endT, snaps, priorVol: prior, loggedBy: 'eod-rederive' });
    if (r2_.why) rep.notes.push(`H2: ${r2_.why}`);
    add(r2_.rows, 'H2');
  }
  add(H.deriveH3({ day, asOf: endT, filings: filingsFor(day, dirs), foSet: foSetFn(dirs.fo), loggedBy: 'eod-rederive' }), 'H3');

  const rows = H.readDay(day, dirs.hyp);
  const cm = opts.censusMoves !== undefined ? opts.censusMoves : censusMoves(day);
  if (!cm) rep.notes.push('no capture census for the day — 2X outcomes left empty');
  const byCl = new Map();
  if (cm) for (const m of cm.moves) { const k = `${m.sym}|${m.side}`; (byCl.get(k) || byCl.set(k, []).get(k)).push(m.start.t); }
  const pc = prevCloseMap(day, dirs);
  const news = [];
  for (let d = plusDays(day, -5); d <= plusDays(day, 1); d = plusDays(d, 1)) news.push(...H.readJsonl(path.join(dirs.news, `${d}.jsonl`)));
  let foIdx = null;
  const f0945 = sw.readJsonSync(H.preopenFile(day, dirs.hyp, '-0945'), { fallback: null });
  if (f0945 && Array.isArray(f0945.rows)) foIdx = new Map(f0945.rows.map((r) => [r.sym, r]));
  const now = Date.now();
  for (const r of rows) {
    if (r.hypothesis === 'H4') {
      if (r.outcome && isNum(r.outcome.r)) continue;
      const q = foIdx && foIdx.get(r.symbol) ? foIdx.get(r.symbol) : snaps ? (() => { const o = snaps.openOf(r.symbol, Infinity), x = snaps.at('S:' + r.symbol, H.atHms(day, [9, 45, 59])); return o && x ? { open: o, last: x.p } : null; })() : null;
      r.outcome = H.h4Outcome(r, q, foIdx && foIdx.get(r.symbol) ? 'nse-0945' : 'blast-watch-sampled');
      rep.outcomes.H4++;
      continue;
    }
    if (!cm) continue;
    const hz = P.HORIZON_MIN * 60e3, starts = [];
    for (const side of r.sides) for (const s of byCl.get(`${r.symbol}|${side}`) || []) if (s > r.t && s <= r.t + hz) starts.push({ side, t: s });
    starts.sort((a, b) => a.t - b.t);
    const o = { filledAt: now, censusBars: cm.bars, hit2x: starts.length > 0, firstStart: starts[0] ? { side: starts[0].side, time: H.hms(starts[0].t), minAfter: r2((starts[0].t - r.t) / 60e3) } : null, starts: starts.length };
    if (r.hypothesis === 'H3') {
      const f = r.features, from = Math.max(isNum(f.filingAt) ? f.filingAt : f.receivedAt, H.atMin(day, 9 * 60 + 15)), to = H.atMin(day, 15 * 60 + 30);
      let bars = officialStockBars(r.symbol, day, dirs), src = 'official stock 1-min';
      if (!bars) { bars = snaps ? snaps.series(r.symbol).map((x) => ({ t: x.t, c: x.c })) : []; src = 'sampled blast-watch minute LTP'; }
      const fm = H.firstMove(bars, from, to, P.H3.k, pc ? pc.get(r.symbol) : null);
      o.fastLane = {
        k: P.H3.k, bars: bars.length ? src : null, filingAt: isNum(f.filingAt) ? H.hms(f.filingAt) : null, receivedAt: H.hms(f.receivedAt), receiveLagSec: f.receiveLagSec,
        firstMove: fm ? { ...fm, minFromFiling: isNum(f.filingAt) ? r2((fm.t - f.filingAt) / 60e3) : null, minFromReceive: r2((fm.t - f.receivedAt) / 60e3), beforeReceive: fm.t < f.receivedAt } : null,
        why: fm ? null : bars.length ? `no 1-min bar with |return| ≥ ${P.H3.k * 100} % from ${H.hms(from)} to 15:30` : 'no stock bars for the day',
        media: H.mediaFor(r, news),
      };
      if (!o.fastLane.media) o.fastLane.mediaWhy = 'UNMEASURED: no same-event MEDIA item stored within -15 min … +24 h';
    }
    r.outcome = o; rep.outcomes[r.hypothesis]++;
  }
  H.rewriteDay(day, rows, dirs.hyp);
  return rep;
}

/* ─────────────────────────── step 5: evaluation ─────────────────────────── */

const CLASS = {
  H1: (m) => m.start.price < P.H1.classMaxStartPremium,
  H2: (m) => { const x = H.istMin(m.start.t); return x >= P.H2.classStartFromMin && x <= P.H2.classStartToMin; },
  H3: () => true,
};

/** H1 / H2 / H3 on the evaluation days. ctx = { rowsOf(day), censusOf(day), universeOf(day), iter } */
function evaluate2x(h, days, ctx) {
  const M = MS();
  const moves = [], allStock = [], events = [], universe = new Map(), used = [], notes = [];
  for (const day of days) {
    const cm = ctx.censusOf(day);
    if (!cm) { notes.push(`${day}: no census`); continue; }
    used.push({ day, bars: cm.bars });
    allStock.push(...cm.moves);
    moves.push(...cm.moves.filter(CLASS[h]));
    universe.set(day, ctx.universeOf(day));
    for (const r of ctx.rowsOf(day)) if (r.hypothesis === h) for (const side of r.sides) events.push({ cluster: `${r.symbol}|${side}`, sym: r.symbol, side, t: r.t, day, src: 'STOCK' });
  }
  const EV = M.bucketise(events), ix = M.startsIndex(allStock);
  const prec = M.precisionOf(EV, ix, universe, P.HORIZON_MIN);
  const rec = M.recallGroups(moves, EV, P.LOOKBACK_MIN, universe, { all: moves.map((_, i) => i) }, { iter: ctx.iter, seed: P.GATE.seed2x }).all;
  const clusters = new Set(moves.map((m) => `${m.day}|${m.sym}|${m.side}`)).size;
  const s = { n: moves.length, clusters, rows: EV.length, recall: rec.recall, timeP95: rec.timeP95, clusterP95: rec.clusterP95, precision: prec.precision, base: prec.base, liftLo: prec.liftLo };
  const v = H.verdictOf(s);
  return { verdict: v.verdict, why: v.why, checks: v.checks, n: s.n, clusters, predictions: events.length, buckets: EV.length, hits: prec.hits,
    recall: rec.recall, recallCI: [rec.lo, rec.hi], randomP95: { time: rec.timeP95, cluster: rec.clusterP95 }, randomMean: { time: rec.timeMean, cluster: rec.clusterMean },
    precision: prec.precision, precisionCI: [prec.lo, prec.hi], base: prec.base, lift: prec.lift, liftLo: prec.liftLo, days: used, notes };
}

function wilson(k, n) { return MS().wilson(k, n); }

/**
 * H4 per direction (docs/249 §1.4). dayData(day) → { universe: Map(sym → r), preds: [{sym, dir, v}] } or null.
 * variant 'H4V' keeps only predictions whose volume check is measured AND passes.
 */
function evaluateH4(days, ctx, variant = 'H4') {
  const A = P.H4.moveAbs, R = CC().rng(P.GATE.seedH4 + (variant === 'H4V' ? 1 : 0)), iter = ctx.iter;
  const D = [];
  for (const day of days) {
    const x = ctx.h4Of(day); if (!x || !x.universe.size) continue;
    const preds = variant === 'H4V' ? x.preds.filter((p) => p.v === true) : x.preds;
    if (variant === 'H4V' && !x.preds.some((p) => p.v !== null && p.v !== undefined)) continue;
    D.push({ day, U: x.universe, syms: [...x.universe.keys()], preds: preds.filter((p) => x.universe.has(p.sym)) });
  }
  if (variant === 'H4V' && !D.length) return { verdict: 'UNMEASURED', why: `pre-open volume needs ${P.H4.volDays} stored pre-open days`, byDirection: null };
  const moveOf = (r) => (r >= A ? 'UP' : r <= -A ? 'DOWN' : null);
  const out = {};
  for (const d of ['UP', 'DOWN']) {
    let n = 0, k = 0, np = 0, hp = 0, baseSum = 0; const clusterDays = new Set();
    for (const x of D) {
      const mv = x.syms.filter((s) => moveOf(x.U.get(s)) === d);
      n += mv.length; if (mv.length) clusterDays.add(x.day);
      const pd = new Set(x.preds.filter((p) => p.dir === d).map((p) => p.sym));
      k += mv.filter((s) => pd.has(s)).length;
      const base = mv.length / x.syms.length;
      for (const s of pd) { np++; baseSum += base; if (moveOf(x.U.get(s)) === d) hp++; }
    }
    /* shuffles */
    const symR = [], dirR = [];
    for (let it = 0; it < iter; it++) {
      let ks = 0, kd = 0;
      for (const x of D) {
        const pd = x.preds.filter((p) => p.dir === d).length;
        const pool = x.syms.slice(); const chosen = new Set();
        for (let q = 0; q < pd && pool.length; q++) { const j = Math.floor(R() * pool.length); chosen.add(pool[j]); pool.splice(j, 1); }
        const upShare = x.preds.length ? x.preds.filter((p) => p.dir === 'UP').length / x.preds.length : 0.5;
        const dirSet = new Set(x.preds.filter(() => (R() < upShare ? 'UP' : 'DOWN') === d).map((p) => p.sym));
        for (const s of x.syms) if (moveOf(x.U.get(s)) === d) { if (chosen.has(s)) ks++; if (dirSet.has(s)) kd++; }
      }
      if (n) { symR.push(ks / n); dirR.push(kd / n); }
    }
    const p95 = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return r3(s[Math.floor(0.95 * (s.length - 1))]); };
    const w = wilson(hp, np), base = np ? baseSum / np : null, wr = wilson(k, n);
    const s = { n, clusters: clusterDays.size, rows: np, recall: n ? wr.p : null, timeP95: p95(symR), clusterP95: p95(dirR), precision: w.p, base: r3(base), liftLo: base > 0 && isNum(w.lo) ? r2(w.lo / base) : null };
    const v = H.verdictOf(s);
    out[d] = { verdict: v.verdict, why: v.why, checks: v.checks, n, clusters: clusterDays.size, predictions: np, hits: hp, recall: s.recall, recallCI: [wr.lo, wr.hi], randomP95: { symbol: s.timeP95, direction: s.clusterP95 },
      precision: w.p, precisionCI: [w.lo, w.hi], base: s.base, lift: base > 0 && np ? r2(hp / np / base) : null, liftLo: s.liftLo };
  }
  const vs = [out.UP.verdict, out.DOWN.verdict];
  const verdict = vs.includes('FAIL') ? 'FAIL' : vs.every((x) => x === 'PASS') ? 'PASS' : 'COLLECTING';
  let sr = 0, sn = 0; for (const x of D) for (const p of x.preds) { const r = x.U.get(p.sym); if (isNum(r) && r !== 0) { sn++; if ((r > 0) === (p.dir === 'UP')) sr++; } }
  const sw_ = wilson(sr, sn);
  return { verdict, why: `UP ${out.UP.verdict} · DOWN ${out.DOWN.verdict} (both must pass)`, byDirection: out, days: D.map((x) => x.day), signAccuracy: { n: sn, right: sr, p: sw_.p, ci: [sw_.lo, sw_.hi], note: 'information only, not a gate' } };
}

/** H4 day data from the stored pre-open + 09:45 files (fallback: blast-watch minute LTP) */
function h4DayData(day, dirs, rowsOf) {
  const pre = sw.readJsonSync(H.preopenFile(day, dirs.hyp), { fallback: null });
  if (!pre || pre.late || !Array.isArray(pre.rows)) return null;
  const q = sw.readJsonSync(H.preopenFile(day, dirs.hyp, '-0945'), { fallback: null });
  const qm = q && Array.isArray(q.rows) ? new Map(q.rows.map((r) => [r.sym, r])) : null;
  let snaps;
  const U = new Map();
  for (const r of pre.rows) {
    let x = qm && qm.get(r.sym);
    if (!x) {
      if (snaps === undefined) snaps = H.loadSnapFile(path.join(dirs.blast, `${day}.jsonl.gz`), { ring: Infinity });
      if (snaps) { const o = snaps.openOf(r.sym, Infinity), l = snaps.at('S:' + r.sym, H.atHms(day, [9, 45, 59])); x = o && l ? { open: o, last: l.p } : null; }
    }
    if (x && isNum(x.open) && x.open > 0 && isNum(x.last)) U.set(r.sym, x.last / x.open - 1);
  }
  const preds = rowsOf(day).filter((r) => r.hypothesis === 'H4').map((r) => ({ sym: r.symbol, dir: r.features.direction, v: r.features.h4v }));
  return { universe: U, preds };
}

function evaluateAll(asOfDay, dirs, opts = {}) {
  const days = [];
  let files = [];
  try { files = fs.readdirSync(dirs.hyp).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(0, 10)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const d of files.sort()) if (d >= P.evalFrom && d <= asOfDay && calendar().isTradingDay(d)) days.push(d);
  const rowsCache = new Map(), uCache = new Map(), cCache = new Map();
  const rowsOf = (d) => rowsCache.get(d) || rowsCache.set(d, H.readDay(d, dirs.hyp)).get(d);
  const ctx = {
    iter: opts.iter == null ? P.GATE.randomIter : opts.iter,
    rowsOf,
    censusOf: opts.censusOf || ((d) => (cCache.has(d) ? cCache.get(d) : cCache.set(d, censusMoves(d)).get(d))),
    universeOf: opts.universeOf || ((d) => uCache.get(d) || uCache.set(d, MS().universeOf(d).clusters).get(d)),
    h4Of: opts.h4Of || ((d) => h4DayData(d, dirs, rowsOf)),
  };
  const ev = { generatedAt: new Date().toISOString(), info: H.INFO, evalFrom: P.evalFrom, asOfDay, days, prereg: P };
  for (const h of ['H1', 'H2', 'H3']) ev[h] = days.length ? evaluate2x(h, days, ctx) : { verdict: 'COLLECTING', why: `no evaluation day yet (evaluation starts ${P.evalFrom})` };
  ev.H4 = days.length ? evaluateH4(days, ctx, 'H4') : { verdict: 'COLLECTING', why: `no evaluation day yet (evaluation starts ${P.evalFrom})` };
  ev.H4V = days.length ? evaluateH4(days, ctx, 'H4V') : { verdict: 'UNMEASURED', why: `pre-open volume needs ${P.H4.volDays} stored pre-open days` };
  return ev;
}

/* ─────────────────────────── step 6: weekly report ─────────────────────────── */

function isoWeek(day) {
  const d = new Date(day + 'T00:00:00Z'); const wd = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - wd + 3);
  const y = d.getUTCFullYear(), first = new Date(Date.UTC(y, 0, 4));
  const w = 1 + Math.round(((d - first) / 864e5 - 3 + ((first.getUTCDay() + 6) % 7)) / 7);
  return `${y}-W${String(w).padStart(2, '0')}`;
}

function weeklyReport(day, ev, ms, steps) {
  const pct = (v) => (isNum(v) ? `${r2(v * 100)} %` : '—');
  const line = (h, x) => {
    if (!x) return `| ${h} | — | | | | | | |`;
    if (h.startsWith('H4')) {
      if (!x.byDirection) return `| ${h} | **${x.verdict}** | ${x.why || ''} | | | | | |`;
      return ['UP', 'DOWN'].map((d) => { const y = x.byDirection[d]; return `| ${h} ${d} | **${y.verdict}** | ${y.n} / ${y.clusters} દિવસ | ${pct(y.recall)} | ${pct(y.randomP95.symbol)} / ${pct(y.randomP95.direction)} | ${pct(y.precision)} | ${pct(y.base)} | ${y.liftLo == null ? '—' : y.liftLo} |`; }).join('\n');
    }
    if (x.n == null) return `| ${h} | **${x.verdict}** | ${x.why || ''} | | | | | |`;
    return `| ${h} | **${x.verdict}** | ${x.n} / ${x.clusters} | ${pct(x.recall)} | ${pct(x.randomP95.time)} / ${pct(x.randomP95.cluster)} | ${pct(x.precision)} | ${pct(x.base)} | ${x.liftLo == null ? '—' : x.liftLo} |`;
  };
  const msLine = ms && ms.n && ms.n.STOCK ? `STOCK 2X ચાલ ${ms.n.STOCK.all} (ચૂકી/મોડી ${ms.n.STOCK.missedLate}, સમૂહ ${ms.n.STOCK.clusters}); INDEX ${ms.n.INDEX ? ms.n.INDEX.all : 0}.` : 'હજી forward census દિવસ નથી.';
  return `# ધારણા-લૉગ — અઠવાડિક સારાંશ ${isoWeek(day)} (લખ્યું ${day})

**ફક્ત લૉગ (LOG-ONLY). કોઈ એલર્ટ નહીં, કોઈ ઓર્ડર નહીં.** નિયમો પહેલાંથી નક્કી: docs/249-HYPOTHESES-LOG.md. ગણતરીના દિવસ ${P.evalFrom} થી.

## સાદી ભાષામાં
- PASS = પાંચેય કસોટી પાસ (≥ 30 ચાલ, ≥ 10 સમૂહ, રેન્ડમ કરતાં વધુ recall, lift ની નીચલી સીમા > 1, precision ≥ 2 × base). PASS થાય તો પણ ફક્ત APPROVALS માં પૂછાશે.
- COLLECTING = હજી પૂરતા દાખલા નથી. FAIL = પૂરતા દાખલા છે પણ કસોટી નિષ્ફળ — એ ધારણા બંધ (ફેરફાર નહીં).
- ગણતરીના દિવસ: ${ev.days.length ? ev.days.join(', ') : 'હજી નથી'}.

## પરિણામ (Measured)
| ધારણા | ચુકાદો | ચાલ n / સમૂહ | recall | રેન્ડમ p95 (સમય-શેર / સમૂહ-દિશા) | precision | base | lift નીચલી |
|---|---|---|---|---|---|---|---|
${line('H1', ev.H1)}
${line('H2', ev.H2)}
${line('H3', ev.H3)}
${line('H4', ev.H4)}
${line('H4V', ev.H4V)}

## T135 અભ્યાસ (વધતો નમૂનો)
${msLine}

## સાધનની સ્થિતિ
${steps.map((s) => `- ${s.step}: ${s.ok ? 'OK' : 'UNAVAILABLE'}${s.note ? ' — ' + s.note : ''}`).join('\n')}
`;
}

/* ─────────────────────────── main ─────────────────────────── */

function run(argv = [], over = {}) {
  const arg = (k, d = null) => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const day = arg('day') || H.istDay(Date.now());
  const dirs = defaultDirs(over.dirs || {});
  const iter = arg('iter') != null ? Number(arg('iter')) : P.GATE.randomIter;
  const trading = calendar().isTradingDay(day);
  const steps = [];
  const step = (name, fn) => { try { const note = fn(); steps.push({ step: name, ok: true, note: note || null }); } catch (e) { steps.push({ step: name, ok: false, note: e.message }); } };
  if (trading && !over.skipCensus) {
    step('1 sampled census', () => { const c = CC().census(day, undefined, { bars: 'sampled' }); CC().publishReport(c, path.join(ROOT, 'data', 'capture-census')); return `2X ${c.summary.baseRate.moves2x}`; });
    if (argv.includes('--fetch-official')) step('2a official fetch', () => { const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'official-option-bars.js'), '--days', day, '--fetch', '--max', String(arg('max', 1500))], { cwd: ROOT, encoding: 'utf8', timeout: 90 * 60e3 }); if (r.status !== 0) throw new Error(`official-option-bars exit ${r.status}: ${(r.stderr || '').slice(-200)}`); return 'done'; });
    step('2b official census', () => {
      if (!fs.existsSync(path.join(ROOT, 'bt-data', 'official-opt-1min', `${day}.json.gz`))) return 'skipped: no official option bars for the day (sampled census is used, marked)';
      const c = CC().census(day, undefined, { bars: 'official' }); CC().publishReport(c, path.join(ROOT, 'data', 'capture-census', 'official')); return `2X ${c.summary.baseRate.moves2x}`;
    });
  }
  let ms = null;
  if (!argv.includes('--no-miss-study') && !over.skipMissStudy) step('3 miss-study forward', () => {
    const days = MS().censusDaysSince(P.evalFrom, { allowSampled: true }).filter((d) => d <= day);
    if (!days.length) { ms = { days: [], why: 'no census day ≥ ' + P.evalFrom + ' yet' }; sw.writeJsonSync(path.join(dirs.hyp, 'miss-study-forward.json'), ms); return ms.why; }
    const S = MS().study(days, { allowSampled: true });
    ms = { generatedAt: new Date().toISOString(), censusBars: S.censusBars, ...MS().summarise(S, { iter }) };
    sw.writeJsonSync(path.join(dirs.hyp, 'miss-study-forward.json'), ms);
    return `${days.length} day(s)`;
  });
  let fill = null;
  if (trading) step('4 re-derive + outcomes', () => {
    if (steps.some((s) => !s.ok && (s.step === '1 sampled census' || s.step === '2b official census'))) {
      throw new Error('CENSUS_NOT_PUBLISHED: outcomes left unchanged after census publication failure');
    }
    fill = fillDay(day, dirs, over.fillOpts || {});
    return JSON.stringify({ rederived: fill.rederived, outcomes: fill.outcomes, notes: fill.notes });
  });
  let ev = null;
  step('5 evaluate', () => {
    ev = evaluateAll(day, dirs, { iter, ...(over.evalOpts || {}) });
    ev.steps = steps.slice();
    sw.writeJsonSync(path.join(dirs.hyp, 'eval-latest.json'), ev);
    fs.appendFileSync(path.join(dirs.hyp, 'eval-history.jsonl'), JSON.stringify({ at: ev.generatedAt, day, verdicts: { H1: ev.H1.verdict, H2: ev.H2.verdict, H3: ev.H3.verdict, H4: ev.H4.verdict, H4V: ev.H4V.verdict } }) + '\n');
    return `H1 ${ev.H1.verdict} · H2 ${ev.H2.verdict} · H3 ${ev.H3.verdict} · H4 ${ev.H4.verdict} · H4V ${ev.H4V.verdict}`;
  });
  const sunday = new Date(day + 'T00:00:00Z').getUTCDay() === 0;
  let weekly = null;
  if (ev && (sunday || argv.includes('--weekly'))) step('6 weekly report', () => {
    const f = path.join(over.reportsDir || path.join(ROOT, 'reports'), `miss-study-weekly-${isoWeek(day)}.md`);
    sw.writeFileAtomicSync(f, weeklyReport(day, ev, ms, steps));
    weekly = f; return path.relative(ROOT, f);
  });
  for (const s of steps) console.log(`${s.ok ? 'OK ' : 'ERR'} ${s.step}${s.note ? ' — ' + s.note : ''}`);
  return { day, trading, steps, fill, ev, weekly };
}

if (require.main === module) {
  const result = run(process.argv.slice(2));
  // Keep independent steps running, but let schedulers detect any failed step.
  if (result.steps.some((step) => !step.ok)) process.exitCode = 1;
}

module.exports = { run, fillDay, evaluate2x, evaluateH4, evaluateAll, h4DayData, isoWeek, weeklyReport, defaultDirs, CLASS };
