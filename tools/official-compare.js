'use strict';
/**
 * tools/official-compare.js — T132: the alert scorecard and the 2X/5X capture census, SAMPLED vs OFFICIAL bars,
 * side by side, split INDEX / STOCK, per day and pooled. Reads the saved outputs only (0 broker calls):
 *   data/alerts-engine/scorecard.json            (node alert-scorecard.js --from D1 --to D2)              bars 'sampled'
 *   data/alerts-engine/scorecard-official.json   (node alert-scorecard.js --from D1 --to D2 --bars official)
 *   data/capture-census/<day>.json               (node tools/capture-census.js <day>)
 *   data/capture-census/official/<day>.json      (node tools/capture-census.js <day> --bars official)
 *   bt-data/official-opt-1min/<day>.json.gz      (tools/official-option-bars.js — coverage + the lower-bound estimate)
 *
 *   node tools/official-compare.js --days 2026-10-09,2026-10-12 [--out reports/official-compare-2026-10-13.json]
 *
 * Method identical on both sides (alert-scorecard.js groupStats: costs, seeded random side B0 / p95 / pct; census:
 * random-time recall). Added here only: Wilson 95 % intervals (bt-phase4-sim.wilson) on the % figures, and the
 * per-contract 2X agreement (sampled 2X vs official 2X on the contracts fetched).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };

function wil(k, n) { if (!n) return null; const w = require(path.join(ROOT, 'bt-phase4-sim.js')).wilson(k, n); return { k, n, pct: r1(w.pct), lo: r1(w.lo), hi: r1(w.hi) }; }

/** one scorecard group → the compared figures (groupStats is the scorecard's own code) */
function scoreGroup(S, rows, o, salt) {
  const g = S.groupStats(rows, o, salt);
  const own = rows.filter((r) => (r.priority === 'P1' || r.priority === 'P2') && r.own && r.own.measured).map((r) => r.own);
  const n = own.length;
  return {
    entryAlerts: g.entryAlerts, measuredPremium: g.measuredPremium, measuredUnderlying: g.measuredUnderlying, unmeasured: g.unmeasured,
    trades: g.trades, netRs: g.netRs, pf: g.pf, paired: g.paired,
    random: g.random ? { pairedPF: g.random.pairedPF, b0: g.random.b0, p95: g.random.p95, pct: g.random.pct, beats: g.random.beats } : null,
    pct40: wil(own.filter((x) => x.reached40).length, n), pctSL: wil(own.filter((x) => x.sl).length, n), pct2x: wil(own.filter((x) => x.reached2x).length, n), pct5x: wil(own.filter((x) => x.reached5x).length, n),
    underlying: g.underlying ? { n: g.underlying.n, signed: g.underlying.signed, pf: g.underlying.pf, random: g.underlying.random } : null,
    verdict: g.verdict,
  };
}

function scorecard(days) {
  const S = require(path.join(ROOT, 'alert-scorecard.js'));
  const files = { sampled: S.OUT_FILE, official: S.OUT_FILE_OFFICIAL };
  const out = {};
  for (const [bars, f] of Object.entries(files)) {
    const j = readJson(f);
    if (!j) { out[bars] = { ok: false, why: `${path.relative(ROOT, f)} not built` }; continue; }
    const o = { ...S.DEFAULTS, iter: 2000, seed: S.DEFAULTS.seed };
    const res = { ok: true, file: path.relative(ROOT, f).split(path.sep).join('/'), builtAt: j.builtAt, bars: j.bars || 'sampled', spotSource: j.spotSource || 'sampled', coverage: j.officialCoverage || null, days: {} };
    const scopes = [...days.map((d) => [d, [d]]), ['both', days]];
    let salt = 0;
    for (const [label, ds] of scopes) {
      const rows = j.rows.filter((r) => ds.includes(r.day));
      res.days[label] = {
        all: scoreGroup(S, rows, o, ++salt * 101),
        INDEX: scoreGroup(S, rows.filter((r) => INDICES.has(r.sym)), o, ++salt * 101),
        STOCK: scoreGroup(S, rows.filter((r) => r.sym && !INDICES.has(r.sym)), o, ++salt * 101),
        milestone: scoreGroup(S, rows.filter((r) => r.rule === 'milestone'), o, ++salt * 101),
      };
      if (j.days) { const cov = j.days.filter((d) => ds.includes(d.day) && d.officialCoverage).map((d) => d.officialCoverage); if (cov.length) res.days[label].coverage = cov; }
    }
    /* why an entry alert stayed unmeasured (top reasons) */
    res.unmeasuredReasons = (j.unmeasuredReasons || []).slice(0, 8);
    out[bars] = res;
  }
  /* per-alert agreement: rows priced on both sides */
  if (out.sampled.ok && out.official.ok) {
    const s = new Map(readJson(files.sampled).rows.filter((r) => r.own && r.own.measured).map((r) => [r.id, r.own]));
    const pairs = readJson(files.official).rows.filter((r) => r.own && r.own.measured && s.has(r.id) && days.includes(r.day)).map((r) => [s.get(r.id), r.own, r.sym]);
    const agree = (seg) => {
      const P = pairs.filter((p) => seg === 'all' || (seg === 'INDEX') === INDICES.has(p[2]));
      const both2x = P.filter((p) => p[0].reached2x && p[1].reached2x).length, sOnly = P.filter((p) => p[0].reached2x && !p[1].reached2x).length, oOnly = P.filter((p) => !p[0].reached2x && p[1].reached2x).length;
      const slFlip = P.filter((p) => p[0].sl !== p[1].sl).length;
      const sign = P.filter((p) => isNum(p[0].netRs) && isNum(p[1].netRs) && Math.sign(p[0].netRs) !== Math.sign(p[1].netRs)).length;
      return { n: P.length, twoXBoth: both2x, twoXSampledOnly: sOnly, twoXOfficialOnly: oOnly, slDiffers: slFlip, winLossFlips: sign, medianMaxMultSampled: r2(median(P.map((p) => p[0].maxMult))), medianMaxMultOfficial: r2(median(P.map((p) => p[1].maxMult))) };
    };
    out.agreement = { all: agree('all'), INDEX: agree('INDEX'), STOCK: agree('STOCK') };
  }
  return out;
}
function median(a) { const b = a.filter(isNum).sort((x, y) => x - y); if (!b.length) return null; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }

/** census side by side */
function censusPart(c, seg) {
  const p = c.summary.x2[seg]; const p5 = c.summary.x5[seg];
  const rnd = c.summary.random2x ? (seg === 'all' ? c.summary.random2x : c.summary.random2x[seg]) : null;
  return { moves2x: p.n, moves5x: p5.n, clusters: p.clusters, EARLY: p.EARLY, LATE: p.LATE, MISSED: p.MISSED, recallEarly: p.n ? wil(p.EARLY, p.n) : null, recall5x: p5.n ? wil(p5.EARLY, p5.n) : null, beforeHalf: p.beforeHalf, medianLeadMin: p.medianLeadMin, random: rnd ? { mean: rnd.mean, p95: rnd.p95 } : null, beatsRandomP95: rnd && p.n ? p.EARLY / p.n > rnd.p95 : null };
}
function census(days) {
  const out = {};
  for (const bars of ['sampled', 'official']) {
    const res = { days: {} };
    for (const d of days) {
      const f = bars === 'official' ? path.join(ROOT, 'data', 'capture-census', 'official', `${d}.json`) : path.join(ROOT, 'data', 'capture-census', `${d}.json`);
      const c = readJson(f);
      if (!c) { res.days[d] = { ok: false, why: `${path.relative(ROOT, f)} not built` }; continue; }
      res.days[d] = { ok: true, bars: c.bars || 'sampled', baseRate: c.summary.baseRate, coverage: c.officialCoverage || null, all: censusPart(c, 'all'), INDEX: censusPart(c, 'INDEX'), STOCK: censusPart(c, 'STOCK'), keys2x: c.moves.filter((m) => m.is2x).map((m) => m.key), keys5x: c.moves.filter((m) => m.is5x).map((m) => m.key) };
    }
    /* pooled: sums; random = move-weighted mean of the day means (not a new bootstrap — labelled) */
    const ok = days.filter((d) => res.days[d] && res.days[d].ok);
    const pool = (seg) => {
      const parts = ok.map((d) => res.days[d][seg]);
      const n = parts.reduce((s, p) => s + p.moves2x, 0), e = parts.reduce((s, p) => s + (p.EARLY || 0), 0);
      const w = parts.reduce((s, p) => s + (p.random && isNum(p.random.mean) ? p.random.mean * p.moves2x : 0), 0);
      return { moves2x: n, moves5x: parts.reduce((s, p) => s + p.moves5x, 0), EARLY: e, LATE: parts.reduce((s, p) => s + (p.LATE || 0), 0), MISSED: parts.reduce((s, p) => s + (p.MISSED || 0), 0), recallEarly: n ? wil(e, n) : null, randomMeanWeighted: n ? r2(w / n) : null, randomNote: 'move-weighted mean of the day means (Estimated, not a new bootstrap)' };
    };
    res.days.both = { all: pool('all'), INDEX: pool('INDEX'), STOCK: pool('STOCK') };
    out[bars] = res;
  }
  /* per-contract 2X agreement on the contracts that have official bars */
  const agree = {};
  for (const d of days) {
    const s = out.sampled.days[d], o = out.official.days[d];
    if (!s || !s.ok || !o || !o.ok) continue;
    const OB = require(path.join(ROOT, 'tools', 'official-option-bars.js')).loader(d);
    const has = (k) => { const p = k.split('|'); return p.length === 3 ? !!OB.get(p[0], p[2], Number(p[1]), null) : !!OB.get(p[0], p[1], Number(p[2]), p[3] || null); };
    const S2 = new Set(s.keys2x), O2 = new Set(o.keys2x);
    const fetchedS2 = [...S2].filter(has);
    agree[d] = { sampled2x: S2.size, sampled2xWithOfficialBars: fetchedS2.length, confirmed: fetchedS2.filter((k) => O2.has(k)).length, notConfirmed: fetchedS2.filter((k) => !O2.has(k)).length, officialOnly: [...O2].filter((k) => !S2.has(k)).length };
  }
  out.agreement2x = agree;
  return out;
}

/** lower-bound check: of the fetched contracts the census did NOT need (sampled best < 1.5X, fetched for the scorecard),
 *  how many reach 2X on official bars → an estimate for the unfetched rest */
function lowerBound(days) {
  const plan = readJson(path.join(ROOT, 'bt-data', 'official-opt-1min', `plan-${days.join('_')}.json`));
  if (!plan) return { ok: false, why: 'plan file missing' };
  const CC = require(path.join(ROOT, 'tools', 'capture-census.js'));
  const OB = require(path.join(ROOT, 'tools', 'official-option-bars.js'));
  const out = {};
  for (const d of days) {
    const L = OB.loader(d); if (!L.ok) continue;
    const off = (sym, type, strike, exp) => L.get(sym, type, strike, exp);
    const probe = plan.list.filter((n) => n.days.includes(d) && n.prio > 1);
    let k = 0, n = 0; const seg = { INDEX: [0, 0], STOCK: [0, 0] };
    for (const p of probe) {
      if (p.why.includes('census ≥1.5X sampled')) continue;
      const bars = off(p.sym, p.type, p.strike, p.expiry); if (!bars || !bars.length) continue;
      const isIdx = INDICES.has(p.sym);
      const b = isIdx ? CC.indexBars(d, bars.map((x) => [x.t, x.o, x.h, x.l, x.c]), null) : CC.officialStockBars(bars, 1);
      const mv = CC.bestMove(b);
      n++; seg[isIdx ? 'INDEX' : 'STOCK'][1]++;
      if (mv && mv.multiple >= 2) { k++; seg[isIdx ? 'INDEX' : 'STOCK'][0]++; }
    }
    out[d] = { probed: n, official2x: k, rate: wil(k, n), INDEX: wil(seg.INDEX[0], seg.INDEX[1]), STOCK: wil(seg.STOCK[0], seg.STOCK[1]), note: 'contracts fetched for the scorecard whose SAMPLED best move was < 1.5X; not a random sample of the unfetched (they sit near ATM / were alerted)' };
  }
  return out;
}

function main(argv) {
  const arg = (k, d = null) => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const days = String(arg('days', '')).split(',').filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  const res = { builtAt: new Date().toISOString(), tool: 'tools/official-compare.js (T132)', brokerCalls: 0, days, scorecard: scorecard(days), census: census(days), lowerBound: lowerBound(days) };
  const out = arg('out', null);
  if (out) { fs.mkdirSync(path.dirname(path.join(ROOT, out)), { recursive: true }); fs.writeFileSync(path.join(ROOT, out), JSON.stringify(res, null, 1)); console.log('written', out); }
  else console.log(JSON.stringify(res, null, 1));
  return res;
}

module.exports = { scorecard, census, lowerBound, wil };
if (require.main === module) main(process.argv.slice(2));
