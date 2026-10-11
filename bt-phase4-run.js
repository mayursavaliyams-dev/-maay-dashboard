'use strict';
/**
 * bt-phase4-run.js — runs bt-phase4.js over every underlying (parallel child processes, one result file per
 * underlying under bt-data/phase4/out/) and builds the report inputs: per-family OOS statistics, B0, walk-forward
 * folds, breakdowns, the decision, the trade CSV and the equity-curve SVGs. Read only on the data; writes only under
 * bt-data/phase4/, reports/phase4-charts/ and config/alerts-families.json (the decision list, new file).
 *
 *   node bt-phase4-run.js run [--jobs 6] [--only A,B]      simulate (skips underlyings already done unless --force)
 *   node bt-phase4-run.js report                           statistics + CSV + charts + decision from out/
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');

const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const P4 = path.join(ROOT, 'bt-data', 'phase4');
const OUTD = process.env.PHASE4_OUT || path.join(P4, 'out');   // override for smoke tests only
const H = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4.js');
const SIM = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-sim.js');
const DATA = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-data.js');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const r3 = (v) => (isNum(v) ? Math.round(v * 1000) / 1000 : null);
const median = (a) => { const b = a.filter(isNum).sort((x, y) => x - y); if (!b.length) return null; const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

function universe() { return [...DATA.INDICES, ...require(path.join(ROOT, 'iv-percentile.js')).specUniverse().filter((s) => !DATA.INDICES.includes(s))]; }
const outFile = (sym) => path.join(OUTD, `${sym}.json.gz`);

/* ── one child: a list of underlyings ── */
async function child(list) {
  const IDX = {};
  for (const ix of ['NIFTY', 'BANKNIFTY', 'FINNIFTY']) IDX[ix] = H.indexContext(ix);
  for (const sym of list) {
    const t0 = Date.now();
    let res;
    try { res = H.processUnderlying(sym, IDX); }
    catch (e) { res = { sym, error: String(e.stack || e.message).slice(0, 2000) }; }
    const slim = (tr) => tr && { ...tr, sim: tr.sim ? { ...tr.sim, legs: tr.sim.legs.map((l) => [l.lots, l.ref, l.px, l.why, l.t]) } : null };
    if (res.trades) res.trades = res.trades.map(slim);
    if (res.b0) res.b0 = res.b0.map((b) => ({ family: b.family, sym: b.sym, day: b.day, t: b.t, side: b.side, kind: b.kind, netRs: b.sim && !b.sim.skipped ? b.sim.netRs : null, R: b.sim && !b.sim.skipped ? b.sim.R : null, closeNetRs: b.closeOnly ? b.closeOnly.netRs : null, skipped: b.sim ? b.sim.skipped : 'no contract' }));
    fs.mkdirSync(OUTD, { recursive: true });
    const tmp = outFile(sym) + '.tmp'; fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(res))); fs.renameSync(tmp, outFile(sym));
    console.log(`${sym}: ${res.error ? 'ERROR ' + res.error.split('\n')[0] : `${res.excluded ? 'EXCLUDED' : 'ok'} cov ${(res.coverage.pct * 100).toFixed(1)}% trades ${res.trades.length} b0 ${res.b0.length}`} ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}

async function run({ jobs = 6, only = null, force = false }) {
  const all = (only || universe()).filter((s) => force || !fs.existsSync(outFile(s)));
  console.log(`[phase4] ${all.length} underlyings to simulate with ${jobs} processes`);
  const queues = Array.from({ length: jobs }, () => []);
  all.forEach((s, i) => queues[i % jobs].push(s));
  await Promise.all(queues.filter((q) => q.length).map((q) => new Promise((res) => {
    const p = spawn(process.execPath, ['--max-old-space-size=4096', __filename, 'child', '--list', q.join(',')], { stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.on('data', (d) => process.stdout.write(d)); p.stderr.on('data', (d) => process.stderr.write(d));
    p.on('exit', res);
  })));
}

/* ═════════════════════════ statistics ═════════════════════════ */
function famStats(trades) {
  const T = trades.filter((t) => t.sim && !t.sim.skipped && isNum(t.sim.netRs)).sort((a, b) => a.t - b.t);
  const n = T.length;
  const net = T.map((t) => t.sim.netRs);
  const wins = net.filter((x) => x > 0).length;
  const w = SIM.wilson(wins, n);
  const dd = SIM.drawdown(net);
  /* reach on candle CLOSES (bad intra-candle prints, docs/218 §3); the high-based reach is kept beside it */
  const k2 = T.filter((t) => t.sim.reached2xClose).length, k5 = T.filter((t) => t.sim.reached5xClose).length;
  const k2h = T.filter((t) => t.sim.reached2x).length, k5h = T.filter((t) => t.sim.reached5x).length;
  const co = T.filter((t) => t.closeOnly && isNum(t.closeOnly.netRs)).map((t) => t.closeOnly.netRs);
  const days = new Set(T.map((t) => `${t.sym}|${t.day}`)).size;
  return { n, wins, winPct: r1(w.pct), winLo: r1(w.lo), winHi: r1(w.hi), avgR: r3(n ? T.reduce((s, t) => s + t.sim.R, 0) / n : null), exp: r2(n ? net.reduce((s, x) => s + x, 0) / n : null),
    pf: r3(SIM.profitFactor(net)), maxDD: r2(dd.maxDD), total: r2(dd.total), longestLosing: dd.longestLosing,
    reached2x: r1(n ? 100 * k2 / n : null), reached2xLo: r1(SIM.wilson(k2, n).lo), reached2xHi: r1(SIM.wilson(k2, n).hi), reached5x: r1(n ? 100 * k5 / n : null),
    medMin2x: r1(median(T.filter((t) => t.sim.reached2xClose).map((t) => t.sim.min2xClose))), medMaxMult: r3(median(T.map((t) => t.sim.maxMultClose))), days,
    reached2xHigh: r1(n ? 100 * k2h / n : null), reached5xHigh: r1(n ? 100 * k5h / n : null), medMaxMultHigh: r3(median(T.map((t) => t.sim.maxMult))),
    closeOnlyPf: r3(SIM.profitFactor(co)), closeOnlyExp: r2(co.length ? co.reduce((a, x) => a + x, 0) / co.length : null),
    modelledShare: r1(n ? 100 * T.filter((t) => t.modelledBars > 0).length / n : null) };
}
function b0Stats(rows) {
  const R = rows.filter((b) => isNum(b.netRs));
  const net = R.map((b) => b.netRs);
  const co = rows.filter((b) => isNum(b.closeNetRs)).map((b) => b.closeNetRs);
  return { n: R.length, winPct: r1(R.length ? 100 * net.filter((x) => x > 0).length / R.length : null), exp: r2(R.length ? net.reduce((s, x) => s + x, 0) / R.length : null), pf: r3(SIM.profitFactor(net)), closeOnlyPf: r3(SIM.profitFactor(co)) };
}
/**
 * vs random (2026-10-11): where the family's PF falls in the distribution of RANDOM-SIDE portfolios on the same entries.
 * Each family trade carries its 20 seeded B0 draws (same candle, same moneyness, side by coin); one bootstrap
 * iteration picks one draw per trade at random (seeded) and computes the portfolio PF. pct = % of iterations whose PF
 * is below the family's (ties count half). 95th = the B0 PF the family would have to beat at a one-sided 5 % level.
 */
function b0Percentile(T, famPf, iters = 2000, seed = 218) {
  const opts = T.map((t) => (t.b0Net || []).filter(isNum)).filter((a) => a.length);
  if (!opts.length || !isNum(famPf)) return { pct: null, iters: 0, trades: opts.length };
  const rnd = SIM.mulberry32(seed); const pfs = [];
  for (let it = 0; it < iters; it++) { let w = 0, l = 0; for (const a of opts) { const x = a[Math.floor(rnd() * a.length)]; if (x > 0) w += x; else l -= x; } pfs.push(l > 0 ? w / l : (w > 0 ? Infinity : 0)); }
  pfs.sort((a, b) => a - b);
  let below = 0, eq = 0; for (const p of pfs) { if (p < famPf) below++; else if (p === famPf) eq++; }
  const q = (p) => pfs[Math.min(pfs.length - 1, Math.floor(p * pfs.length))];
  return { pct: r1(100 * (below + 0.5 * eq) / iters), iters, trades: opts.length, b0PfP05: r3(q(0.05)), b0PfMedian: r3(q(0.5)), b0PfP95: r3(q(0.95)), b0PfP99: r3(q(0.99)) };
}
const BUCKETS = {
  kind: (t) => t.kind,
  side: (t) => t.type,
  moneyness: (t) => (t.moneyness === 0 ? 'ATM' : t.moneyness === 1 ? 'OTM1' : t.moneyness > 1 ? `OTM${t.moneyness}` : `ITM${-t.moneyness}`),
  timeOfDay: (t) => { const m = Number(t.hm.slice(0, 2)) * 60 + Number(t.hm.slice(3, 5)); return m < 660 ? '09:30-11:00' : m < 780 ? '11:00-13:00' : '13:00-14:45'; },
  score: (t) => (isNum(t.score) ? `score ${t.score >= 9 ? '9-10' : t.score}` : isNum(t.strength) ? `strength ${t.strength >= 9 ? '9-10' : t.strength}` : isNum(t.px1) ? `potential ${t.px1 >= 5 ? '5+' : t.px1 >= 3 ? '3-5' : '2-3'}X` : '—'),
  dte: (t) => (!isNum(t.sessionsLeft) ? '—' : t.sessionsLeft <= 1 ? '0-1' : t.sessionsLeft <= 3 ? '2-3' : t.sessionsLeft <= 7 ? '4-7' : '8+'),
  ivPct: (t) => (!isNum(t.ivPct) ? 'n/a' : t.ivPct < 20 ? '<20' : t.ivPct <= 60 ? '20-60' : t.ivPct <= 80 ? '60-80' : '>80'),
};
function breakdowns(trades) {
  const out = {};
  for (const [name, f] of Object.entries(BUCKETS)) {
    const g = new Map(); for (const t of trades) { const k = f(t); if (!g.has(k)) g.set(k, []); g.get(k).push(t); }
    out[name] = Object.fromEntries([...g.entries()].sort().map(([k, v]) => { const s = famStats(v); return [k, { n: s.n, winPct: s.winPct, pf: s.pf, exp: s.exp, avgR: s.avgR }]; }));
  }
  const bySym = new Map(); for (const t of trades) { if (!bySym.has(t.sym)) bySym.set(t.sym, []); bySym.get(t.sym).push(t); }
  const syms = [...bySym.entries()].map(([s, v]) => ({ sym: s, ...famStats(v) })).filter((x) => x.n >= 30);
  out.top10 = syms.slice().sort((a, b) => b.total - a.total).slice(0, 10).map((x) => ({ sym: x.sym, n: x.n, total: x.total, pf: x.pf, exp: x.exp }));
  out.worst10 = syms.slice().sort((a, b) => a.total - b.total).slice(0, 10).map((x) => ({ sym: x.sym, n: x.n, total: x.total, pf: x.pf, exp: x.exp }));
  return out;
}

/* ═════════════════════════ report ═════════════════════════ */
function svgCurve(title, pts, b0pts) {
  /* dataviz skill reference palette: series-1 blue (family), series-2 orange dashed (B0) — validated light + dark
     (scripts/validate_palette.js: all checks PASS); text in ink tokens; recessive grid; dark mode via media query;
     both lines direct-labelled at their end + a legend; <title> on sampled points = the hover tooltip */
  const W = 760, Hh = 320, padL = 78, padR = 120, padT = 40, padB = 48;
  const all = [...pts.map((p) => p[1]), ...(b0pts || []).map((p) => p[1]), 0];
  let lo = Math.min(...all), hi = Math.max(...all); if (lo === hi) { lo -= 1; hi += 1; }
  const X = (i, len) => padL + (W - padL - padR) * (len > 1 ? i / (len - 1) : 0);
  const Y = (v) => padT + (Hh - padT - padB) * (1 - (v - lo) / (hi - lo));
  const line = (p) => p.map((q, i) => `${X(i, p.length).toFixed(1)},${Y(q[1]).toFixed(1)}`).join(' ');
  const fmt = (v) => `${v < 0 ? '−' : ''}₹${Math.abs(Math.round(v)).toLocaleString('en-IN')}`;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const ticks = [lo, (lo + hi) / 2, hi].map((v) => `<line x1="${padL}" x2="${W - padR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="grid"/><text x="${padL - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end" class="ax">${fmt(v)}</text>`).join('');
  const day = (ms) => new Date(ms + 330 * 60000).toISOString().slice(0, 16).replace('T', ' ');
  const tips = (p, cls) => { const step = Math.max(1, Math.ceil(p.length / 60)); let s = ''; for (let i = 0; i < p.length; i += step) s += `<circle cx="${X(i, p.length).toFixed(1)}" cy="${Y(p[i][1]).toFixed(1)}" r="6" class="hit"><title>${cls} · trade ${i + 1} · ${day(p[i][0])} IST · cumulative ${fmt(p[i][1])}</title></circle>`; return s; };
  const endLab = (p, cls, name) => (p.length > 1 ? `<text x="${W - padR + 6}" y="${(Y(p[p.length - 1][1]) + 4).toFixed(1)}" class="lab">${name} ${fmt(p[p.length - 1][1])}</text>` : '');
  const empty = pts.length < 2 ? `<text x="${(W / 2).toFixed(0)}" y="${(Hh / 2).toFixed(0)}" text-anchor="middle" class="ax">fewer than 2 out-of-sample trades — no curve</text>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" role="img" aria-label="${esc(title)}">
<style>
.bg{fill:#fcfcfb}.t{font:600 13px sans-serif;fill:#0b0b0b}.ax{font:11px sans-serif;fill:#52514e}.lab{font:11px sans-serif;fill:#0b0b0b}
.grid{stroke:#e6e5e0;stroke-width:1}.zero{stroke:#8a8984;stroke-width:1}
.fam{fill:none;stroke:#2a78d6;stroke-width:2;stroke-linejoin:round}.b0{fill:none;stroke:#eb6834;stroke-width:2;stroke-dasharray:6 4;stroke-linejoin:round}
.hit{fill:transparent;stroke:none}
@media (prefers-color-scheme: dark){.bg{fill:#1a1a19}.t,.lab{fill:#ffffff}.ax{fill:#c3c2b7}.grid{stroke:#383835}.zero{stroke:#8a8984}.fam{stroke:#3987e5}.b0{stroke:#d95926}}
</style>
<rect width="100%" height="100%" class="bg"/>
<text x="${padL}" y="22" class="t">${esc(title)}</text>
${ticks}<line x1="${padL}" x2="${W - padR}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" class="zero"/>
${b0pts && b0pts.length > 1 ? `<polyline class="b0" points="${line(b0pts)}"/>` : ''}
${pts.length > 1 ? `<polyline class="fam" points="${line(pts)}"/>` : ''}${empty}
${endLab(pts, 'fam', 'family')}${b0pts ? endLab(b0pts, 'b0', 'B0') : ''}
${pts.length > 1 ? tips(pts, 'family') : ''}${b0pts && b0pts.length > 1 ? tips(b0pts, 'B0 luck') : ''}
<text x="${padL}" y="${Hh - 14}" class="ax">${pts.length} out-of-sample trades in time order →</text>
<line x1="${W - 330}" x2="${W - 306}" y1="${Hh - 18}" y2="${Hh - 18}" class="fam"/><text x="${W - 300}" y="${Hh - 14}" class="lab">family, cumulative net ₹</text>
<line x1="${W - 160}" x2="${W - 136}" y1="${Hh - 18}" y2="${Hh - 18}" class="b0"/><text x="${W - 130}" y="${Hh - 14}" class="lab">B0 luck (mean of 20)</text>
</svg>
`;
}
function csvEscape(v) { if (v === null || v === undefined) return ''; const s = String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }

function report() {
  const SMOKE = !!process.env.PHASE4_OUT;          // a smoke run writes everything under its own out dir, never config/ or reports/
  const RD = SMOKE ? OUTD : P4;
  const files = fs.readdirSync(OUTD).filter((f) => f.endsWith('.json.gz'));
  const res = files.map((f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(OUTD, f)))));
  const cov = [], excluded = [], errors = [];
  const trades = [], b0 = [];
  const events = {}; const skips = {}; const f1diag = { validCrossRows: 0, shown: {}, wait: {} }; const mmSkips = {};
  const band = { stock: { n: null, events: {}, contracts: {} }, index: { n: null, events: {}, contracts: {} } }; const asOf = { newerFiles: 0, symsWithNewer: 0 }; const b0Align = { ok: 0, bad: [] };
  for (const r of res) {
    if (r.error) { errors.push({ sym: r.sym, error: r.error.split('\n')[0] }); continue; }
    cov.push(r.coverage);
    if (r.excluded) { excluded.push({ sym: r.sym, pct: r1(r.coverage.pct * 100) }); continue; }
    if (r.coverage && r.coverage.newerThanAsOf) { asOf.newerFiles += r.coverage.newerThanAsOf; asOf.symsWithNewer++; }
    /* each trade pushed exactly H.STUDY.b0Draws B0 rows right after itself (bt-phase4.js addTrade) → align by position */
    const nb = H.STUDY.b0Draws;
    if (r.b0.length === r.trades.length * nb) { b0Align.ok++; r.trades.forEach((t, i) => { t.b0Net = r.b0.slice(i * nb, i * nb + nb).map((b) => (isNum(b.netRs) ? b.netRs : null)); }); }
    else b0Align.bad.push({ sym: r.sym, trades: r.trades.length, b0: r.b0.length });
    if (r.band) { const g = band[r.coverage.kind]; g.n = r.band.n; for (const [k, v] of Object.entries(r.band.events)) g.events[k] = (g.events[k] || 0) + v;
      for (const [k, v] of Object.entries(r.band.contracts)) { const c = g.contracts[k] || (g.contracts[k] = { total: 0, oos: 0, tradedLaterInBand: 0, neverTraded: 0, neverTradedOos: 0, bySteps: {} }); for (const x of ['total', 'oos', 'tradedLaterInBand', 'neverTraded', 'neverTradedOos']) c[x] += v[x]; for (const [st, m] of Object.entries(v.bySteps)) c.bySteps[st] = (c.bySteps[st] || 0) + m; } }
    for (const t of r.trades) { t.fold = H.foldOf(t.day); trades.push(t); }
    for (const b of r.b0) { b.fold = H.foldOf(b.day); b0.push(b); }
    for (const [k, v] of Object.entries(r.events)) { if (typeof v === 'number') events[k] = (events[k] || 0) + v; else { events[k] = events[k] || {}; for (const [a, c] of Object.entries(v)) events[k][a] = (events[k][a] || 0) + c; } }
    for (const [k, v] of Object.entries(r.skips)) skips[k] = (skips[k] || 0) + v;
    if (r.f1diag) { f1diag.validCrossRows += r.f1diag.validCrossRows; for (const [k, v] of Object.entries(r.f1diag.shown)) f1diag.shown[k] = (f1diag.shown[k] || 0) + v; for (const [k, v] of Object.entries(r.f1diag.wait)) f1diag.wait[k] = (f1diag.wait[k] || 0) + v; }
    for (const [k, v] of Object.entries(r.mmSkips || {})) mmSkips[k] = (mmSkips[k] || 0) + v;
  }
  const famIds = ['F1', 'F1-OTM1', 'F2', 'F3', ...Array.from({ length: 9 }, (_, i) => `F4.${i + 1}`), 'F5', 'F7'];
  const NAMES = { F1: 'F1 EMA 9/21 + IV + OI (score ≥ 8, all gates) — ATM', 'F1-OTM1': 'F1 same signals — OTM1 leg', F2: 'F2 2X candidate (X ≥ 2, prob ≥ 0.30)', F3: 'F3 5X candidate (X ≥ 5, prob ≥ 0.10)',
    F5: 'F5 writers covering near spot (CSC → CE, PSC → PE, strength ≥ 7)', F6: 'F6 High-Low zones', F7: 'F7 25X LOTTERY (measure only)' };
  for (let i = 1; i <= 9; i++) NAMES[`F4.${i}`] = `F4 mismatch type ${i} (strength ≥ 7)`;
  const fam = {};
  for (const id of famIds) {
    const all = trades.filter((t) => t.family === id);
    const oos = all.filter((t) => t.fold > 0);
    const skippedOos = oos.filter((t) => t.sim && t.sim.skipped);
    const s = famStats(oos);
    const b0rows = b0.filter((b) => b.family === id && b.fold > 0);
    const B = b0Stats(b0rows);
    const folds = Object.fromEntries([1, 2, 3].map((f) => { const x = famStats(oos.filter((t) => t.fold === f)); return [f, { n: x.n, pf: x.pf, exp: x.exp, winPct: x.winPct }]; }));
    const noModel = famStats(oos.filter((t) => !(t.modelledBars > 0)));
    const measureOnly = id === 'F7' || id === 'F1-OTM1';
    const d = measureOnly ? { decision: id === 'F7' ? 'MEASURE ONLY' : 'BREAKDOWN (decision on F1 ATM)', why: [] } : H.decide({ n: s.n, pf: s.pf, exp: s.exp, days: s.days }, B);
    const okT = oos.filter((t) => t.sim && !t.sim.skipped && isNum(t.sim.netRs));
    const vsRandom = b0Percentile(okT, s.pf);
    fam[id] = { id, name: NAMES[id], oos: s, b0: B, vsRandom, folds, withoutModelled: { n: noModel.n, pf: noModel.pf, exp: noModel.exp }, skipped: skippedOos.length,
      skippedWhy: skippedOos.reduce((o, t) => { o[t.sim.skipped] = (o[t.sim.skipped] || 0) + 1; return o; }, {}), decision: d.decision, why: d.why, breakdowns: breakdowns(oos.filter((t) => t.sim && !t.sim.skipped)),
      trainReferenceOnly: (() => { const x = famStats(all.filter((t) => t.fold === 0)); return { n: x.n, pf: x.pf, note: 'not used for any decision (no threshold is fitted)' }; })() };
  }
  fam.F6 = { id: 'F6', name: NAMES.F6, decision: 'PENDING (not built)', oos: null };
  const paperOn = Object.values(fam).filter((f) => f.decision === 'PAPER ON').map((f) => f.id);
  const date = process.env.PHASE4_TAG || new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const sha256 = (p) => { try { return require('crypto').createHash('sha256').update(fs.readFileSync(path.join(ROOT, p))).digest('hex'); } catch (_) { return null; } };
  const calls = require(path.join(ROOT, 'tools', 'phase4-fetch.js')).callSummary();
  const result = { generatedAt: new Date().toISOString(), study: H.STUDY, runWindow: { from: process.env.PHASE4_FROM || H.STUDY.from, to: process.env.PHASE4_TO || H.STUDY.to, note: process.env.PHASE4_FROM ? "simulated from this day: option data for the stock train months (2025-10-10 → 2026-03-09) was still being fetched (day budget); indices hold all 12 months" : null }, optionSystemSha1: H.cfgHash(), configSha256: { 'config/option-system.json': sha256('config/option-system.json'), 'config/highlow.json': sha256('config/highlow.json') },
    strikeBand: { stock_strikes_each_side: DATA.INDICES && require(path.join(ROOT, 'iv-oi-ema.js')).loadConfig().universe.stock_strikes_each_side, index_strikes_each_side: require(path.join(ROOT, 'iv-oi-ema.js')).loadConfig().universe.index_strikes_each_side, excluded: band },
    cacheAsOf: process.env.PHASE4_CACHE_ASOF || null, cacheNewerFilesLeftOut: asOf, b0Align, families: fam, paperOn, events, skips, f1diag, mmSkips,
    coverage: { underlyings: cov.length, included: cov.length - excluded.length, excluded, errors, perUnderlying: cov.map((c) => ({ sym: c.sym, kind: c.kind, pct: r1(c.pct * 100), covered: c.covered, sessions: c.sessions })) },
    trades: { total: trades.length, oos: trades.filter((t) => t.fold > 0).length, b0Rows: b0.length }, dhanCalls: calls };
  fs.writeFileSync(path.join(RD, `result-${date}.json`), JSON.stringify(result, null, 1));
  /* CSV: every simulated trade (all folds; B0 draws in their own gz file) */
  const cols = ['family', 'fold', 'oos', 'sym', 'kind', 'day', 'time', 'type', 'strike', 'moneyness', 'atm', 'expiry', 'sessions_left', 'lot', 'lots', 'qty', 'ref_close', 'fill', 'spread_pct', 'exit_why', 'exit_time', 'legs', 'gross_rs', 'charges_rs', 'net_rs', 'R', 'max_mult', 'reached_2x', 'min_to_2x', 'reached_5x', 'min_to_5x', 'max_mult_close', 'reached_2x_close', 'min_to_2x_close', 'reached_5x_close', 'close_only_net_rs', 'modelled_bars', 'skipped', 'score', 'score_raw', 'potential_x', 'prob', 'strength', 'mismatch_type', 'writing_class', 'iv_pctile'];
  const hmOf = (ms) => (isNum(ms) ? new Date(ms + 330 * 60000).toISOString().slice(11, 16) : '');
  const lines = [cols.join(',')];
  for (const t of trades.sort((a, b) => a.t - b.t)) {
    const s = t.sim || {};
    lines.push([t.family, t.fold, t.fold > 0 ? 1 : 0, t.sym, t.kind, t.day, t.hm, t.type, t.strike, t.moneyness, t.atm, t.expiry, t.sessionsLeft, t.lot, s.lots, s.qty, s.ref, s.fill, t.spreadPct, s.exitWhy, hmOf(s.exitAt),
      (s.legs || []).map((l) => `${l[0]}@${l[2]}(${l[3]})`).join(' | '), r2(s.grossRs), r2(s.chargesRs), r2(s.netRs), r3(s.R), r3(s.maxMult), s.reached2x ? 1 : 0, s.min2x, s.reached5x ? 1 : 0, s.min5x, r3(s.maxMultClose), s.reached2xClose ? 1 : 0, s.min2xClose, s.reached5xClose ? 1 : 0, t.closeOnly ? r2(t.closeOnly.netRs) : null, t.modelledBars, s.skipped,
      t.score, t.scoreRaw, t.px1, t.prob, t.strength, t.mmType, t.cls, r1(t.ivPct)].map(csvEscape).join(','));
  }
  fs.writeFileSync(path.join(RD, `backtest_trades_${date}.csv`), lines.join('\n') + '\n');
  const bl = ['family,fold,sym,day,time,side,net_rs,R,skipped'];
  for (const b of b0) bl.push([b.family, b.fold, b.sym || '', b.day, hmOf(b.t), b.side, r2(b.netRs), r3(b.R), b.skipped || ''].map(csvEscape).join(','));
  fs.writeFileSync(path.join(RD, `backtest_b0_${date}.csv.gz`), zlib.gzipSync(bl.join('\n') + '\n'));
  /* equity curves (OOS) */
  const chartDir = SMOKE ? path.join(OUTD, 'charts') : path.join(ROOT, 'reports', 'phase4-charts'); fs.mkdirSync(chartDir, { recursive: true });
  for (const id of famIds) {
    const T = trades.filter((t) => t.family === id && t.fold > 0 && t.sim && !t.sim.skipped && isNum(t.sim.netRs)).sort((a, b) => a.t - b.t);
    let c = 0; const pts = T.map((t) => [t.t, (c += t.sim.netRs)]);
    /* B0 curve: the mean B0 result per family trade, cumulated in the same order */
    const byKey = new Map(); for (const b of b0) if (b.family === id && b.fold > 0 && isNum(b.netRs)) { const k = `${b.day}|${b.t}`; if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(b.netRs); }
    let cb = 0; const bpts = T.map((t) => { const a = byKey.get(`${t.day}|${t.t}`); if (a && a.length) cb += a.reduce((s, x) => s + x, 0) / a.length; return [t.t, cb]; });
    fs.writeFileSync(path.join(chartDir, `${id.replace(/\./g, '_')}-equity.svg`), svgCurve(`${NAMES[id]} — out-of-sample equity, net ₹ (₹25,000 per trade)`, pts, bpts));
  }
  /* the decision list (STEP 6) — a new file; option-system.json is NOT touched (its validator refuses unknown keys) */
  const famFile = SMOKE ? path.join(OUTD, 'alerts-families.json') : path.join(ROOT, 'config', 'alerts-families.json');
  if (!SMOKE && fs.existsSync(famFile)) { const bk = path.join(ROOT, 'backups', `phase-4_${date}`); fs.mkdirSync(bk, { recursive: true }); fs.copyFileSync(famFile, path.join(bk, 'alerts-families.json')); }
  fs.writeFileSync(famFile, JSON.stringify({ enabled_families: paperOn, decidedAt: new Date().toISOString(), source: `bt-data/phase4/result-${date}.json (docs/218)`,
    rule: 'PAPER ON = out-of-sample PF after costs ≥ 1.3 AND n ≥ 30 AND beats B0 (PF and ₹/trade) AND ≥ 30 underlying-days; else INFO ONLY',
    note: 'config/option-system.json has no alerts.enabled_families key and its validator refuses unknown keys — adding it there needs the owner.',
    families: Object.fromEntries(Object.values(fam).map((f) => [f.id, f.decision])) }, null, 1) + '\n');
  return result;
}

async function main() {
  const a = process.argv.slice(2);
  const arg = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const cmd = a[0] || 'run';
  if (cmd === 'child') return child(String(arg('--list', '')).split(',').filter(Boolean));
  if (cmd === 'run') return run({ jobs: Number(arg('--jobs', 6)), only: arg('--only', null) ? arg('--only').split(',') : null, force: a.includes('--force') });
  if (cmd === 'report') { const r = report(); console.log(JSON.stringify({ paperOn: r.paperOn, families: Object.fromEntries(Object.values(r.families).map((f) => [f.id, f.oos ? { n: f.oos.n, winPct: f.oos.winPct, pf: f.oos.pf, exp: f.oos.exp, b0pf: f.b0.pf, b0exp: f.b0.exp, decision: f.decision } : f.decision])), coverage: { included: r.coverage.included, excluded: r.coverage.excluded.length } }, null, 1)); }
}
module.exports = { main, famStats, b0Stats, b0Percentile, breakdowns, svgCurve, report, universe };
if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });
