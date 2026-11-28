'use strict';
/**
 * tools/phase4-owner-table.js — the owner's Phase 4 table (work order 2026-10-11 STEP 2), read only, 0 Dhan calls:
 *   Family | n | Win % (range) | PF after costs | vs random pct | Max DD | % reached 2X/5X | Decision | change vs <prev>
 * Sources: bt-data/phase4/result-<date>.json (F1-F5, F7; bt-phase4-run.js report), bt-data/highlow/result-<date>.json
 * (F6 High-Low: HL gated = the decision, HLC ungated = context) and the same files of the previous run.
 * "vs random pct" for HL / HLC is computed here from the High-Low out dir with bt-phase4-run.js b0Percentile (the
 * same bootstrap the Phase 4 report uses); Phase 4 families carry it in their result file.
 *
 *   node tools/phase4-owner-table.js --date 2026-10-11 --prev 2026-10-10 [--hl-out bt-data/highlow/out-2026-10-11] [--json]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const R = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4-run.js');
const H = require('C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-phase4.js');
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const f1 = (v) => (isNum(v) ? v.toFixed(1) : '—');
const f2 = (v) => (isNum(v) ? v.toFixed(2) : '—');
const rs = (v) => (isNum(v) ? `₹${Math.abs(Math.round(v)).toLocaleString('en-IN')}` : '—');
const rd = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } };
const MIN_PF = 1.3, MIN_N = 30, ALPHA = 0.05;
/* decision families pre-registered in docs/218 §2 + docs/222 (F7 and the OTM1 / ungated rows are never decisions) */
const DECISION = ['F1', 'F2', 'F3', 'F4.1', 'F4.2', 'F4.3', 'F4.4', 'F4.5', 'F4.6', 'F4.7', 'F4.8', 'F4.9', 'F5', 'HL'];

function hlPercentiles(outDir) {
  const res = {}; if (!outDir || !fs.existsSync(outDir)) return res;
  const T = { HL: [], HLC: [] };
  for (const f of fs.readdirSync(outDir).filter((x) => x.endsWith('.json.gz'))) {
    const r = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(outDir, f))));
    if (r.error || r.excluded) continue;
    if (r.b0.length !== r.trades.length * 20) { res.alignError = (res.alignError || []).concat(r.sym); continue; }
    r.trades.forEach((t, i) => { if (!T[t.family] || !(H.foldOf(t.day) > 0) || !t.sim || t.sim.skipped || !isNum(t.sim.netRs)) return; t.b0Net = r.b0.slice(i * 20, i * 20 + 20).map((b) => (isNum(b.netRs) ? b.netRs : null)); T[t.family].push(t); });
  }
  for (const id of Object.keys(T)) { const pf = R.famStats(T[id]).pf; res[id] = R.b0Percentile(T[id], pf); }
  return res;
}

function rows({ date, prev, hlOut }) {
  const P = rd(path.join(ROOT, 'bt-data', 'phase4', `result-${date}.json`));
  const Pp = rd(path.join(ROOT, 'bt-data', 'phase4', `result-${prev}.json`));
  const L = rd(path.join(ROOT, 'bt-data', 'highlow', `result-${date}.json`));
  const Lp = rd(path.join(ROOT, 'bt-data', 'highlow', `result-${prev}.json`));
  if (!P) throw new Error(`bt-data/phase4/result-${date}.json missing`);
  const hlPct = hlPercentiles(hlOut);
  const NAME = { F1: 'F1 EMA 9/21 + IV + OI (ATM)', F2: 'F2 2X candidate', F3: 'F3 5X candidate', F5: 'F5 writers covering', F7: 'F7 25X lottery (measure only)', HL: 'F6 High-Low (gated, decision)', HLC: 'F6 High-Low ungated (context)' };
  for (let i = 1; i <= 9; i++) NAME[`F4.${i}`] = `F4 mismatch T${i}`;
  const out = [];
  const add = (id, cur, old, vsR, decisionOverride) => {
    const s = cur && cur.oos; const B = cur && cur.b0;
    const so = old && old.oos;
    const beats = s && B && isNum(s.pf) && isNum(B.pf) && isNum(s.exp) && isNum(B.exp) && s.pf > B.pf && s.exp > B.exp;
    const pass = DECISION.includes(id) && s && s.n >= MIN_N && isNum(s.pf) && s.pf >= MIN_PF && beats && s.days >= 30;
    const decision = decisionOverride || (DECISION.includes(id) ? (pass ? 'PAPER ON' : 'INFO ONLY') : (cur && cur.decision) || '—');
    const dN = s && so ? s.n - so.n : null, dPf = s && so && isNum(s.pf) && isNum(so.pf) ? s.pf - so.pf : null;
    out.push({ id, name: NAME[id] || id, n: s ? s.n : null, winPct: s ? s.winPct : null, winLo: s ? s.winLo : null, winHi: s ? s.winHi : null, pf: s ? s.pf : null, exp: s ? s.exp : null,
      b0pf: B ? B.pf : null, b0exp: B ? B.exp : null, beats: !!beats, pct: vsR ? vsR.pct : null, b0p95: vsR ? vsR.b0PfP95 : null, maxDD: s ? s.maxDD : null, r2: s ? s.reached2x : null, r5: s ? s.reached5x : null, days: s ? s.days : null,
      decision, prevN: so ? so.n : null, prevPf: so ? so.pf : null, prevDecision: old ? old.decision : null, dN, dPf });
  };
  for (const id of ['F1', 'F2', 'F3', ...Array.from({ length: 9 }, (_, i) => `F4.${i + 1}`), 'F5']) add(id, P.families[id], Pp && Pp.families[id], P.families[id] && P.families[id].vsRandom);
  if (L) { add('HL', L.families.HL, Lp && Lp.families.HL, hlPct.HL); add('HLC', L.families.HLC, Lp && Lp.families.HLC, hlPct.HLC, 'CONTEXT (no decision)'); }
  add('F7', P.families.F7, Pp && Pp.families.F7, P.families.F7 && P.families.F7.vsRandom, 'MEASURE ONLY');
  const m = DECISION.length;
  return { date, prev, rows: out, bonferroni: { m, alpha: ALPHA, pctNeeded: Math.round(1000 * 100 * (1 - ALPHA / m)) / 1000 }, hlAlignError: hlPct.alignError || null, config: P.configSha256, strikeBand: P.strikeBand, paperOn: out.filter((r) => r.decision === 'PAPER ON').map((r) => r.id) };
}

function markdown(T) {
  const Lines = ['| Family | n | Win % (Wilson 95 % range) | PF after costs | vs random: B0 PF · pct of family PF in B0 bootstrap | Max DD (₹, sum of ₹25k trades) | % reached 2X / 5X | Decision | change vs ' + T.prev + ' |', '|---|---|---|---|---|---|---|---|---|'];
  for (const r of T.rows) {
    const win = isNum(r.winPct) ? `${f1(r.winPct)} (${f1(r.winLo)}-${f1(r.winHi)})` : '—';
    const vs = isNum(r.b0pf) ? `${f2(r.b0pf)} · ${isNum(r.pct) ? f1(r.pct) : '—'}` : '—';
    const reach = isNum(r.r2) ? `${f1(r.r2)} / ${f1(r.r5)}` : '—';
    const ch = r.prevN === null || r.prevN === undefined ? 'new' : (r.dN === 0 && (r.dPf === 0 || r.dPf === null) ? 'none (n, PF same)' : `n ${r.dN >= 0 ? '+' : ''}${r.dN}, PF ${isNum(r.dPf) ? (r.dPf >= 0 ? '+' : '') + r.dPf.toFixed(3) : '—'}`);
    Lines.push(`| ${r.name} | ${r.n === null ? '—' : r.n.toLocaleString('en-IN')} | ${win} | ${f2(r.pf)} | ${vs} | ${isNum(r.maxDD) ? rs(r.maxDD) : '—'} | ${reach} | **${r.decision}** | ${ch} |`);
  }
  return Lines.join('\n');
}
if (require.main === module) {
  const a = process.argv.slice(2); const arg = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
  const T = rows({ date: arg('--date'), prev: arg('--prev'), hlOut: arg('--hl-out', null) && path.resolve(ROOT, arg('--hl-out')) });
  console.log(a.includes('--json') ? JSON.stringify(T, null, 1) : markdown(T));
}
module.exports = { rows, markdown, hlPercentiles };
