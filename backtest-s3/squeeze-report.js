#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/squeeze-report.js — Gujarati report for STRATEGY-S3-SQUEEZE v1 (A squeeze, B H2), built only from the
 * result files. → reports/s3/squeeze-h2-<date>.md (+ events CSV gz, equity SVG via report-style polyline)
 *   node backtest-s3/squeeze-report.js --A data-s3/out/squeeze-A-<d> --B data-s3/out/squeeze-B-<d> [--date <d>]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DATE = opt('--date', new Date(Date.now() + 19800e3).toISOString().slice(0, 10));
const OUTD = path.join(ROOT, 'reports', 's3');
const load = (dir, sub = '') => { const f = path.join(dir, sub, 'result.json'); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
const A = opt('--A') ? load(opt('--A')) : null, Ao = opt('--A') ? load(opt('--A'), 'options') : null;
const B = opt('--B') ? load(opt('--B')) : null, Bo = opt('--B') ? load(opt('--B'), 'options') : null;

const f2 = (x) => (x === null || x === undefined || Number.isNaN(x) ? '—' : x === Infinity ? '∞' : Number(x).toFixed(2));
const f1 = (x) => (x === null || x === undefined || Number.isNaN(x) ? '—' : Number(x).toFixed(1));
const int = (x) => (x === null || x === undefined ? '—' : Math.round(x).toLocaleString('en-IN'));
const G = { index: '5 indices', live3: 'Live 3 (NIFTY/BANKNIFTY/SENSEX)' };
const DEC = { PROMISING: 'PROMISING ✅', 'NOT PROMISING': 'NO EDGE ❌', '—': '— (n < 30)' };

function mainT(res, unit) {
  const L = [`| Variant | Group | Years | n events | Win % (range) | PF after costs | random pct (p95) | Max DD (${unit}) | Avg ${unit} | Years + | Decision |`, '|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const m of res.main) L.push(`| ${m.variant} | ${G[m.group]} | ${m.years} | ${int(m.n)} | ${f1(m.winPct)} (${f1(m.winRange[0])}–${f1(m.winRange[1])}) | ${f2(m.pf)} | ${f1(m.randomPct)} (${f2(m.randomP95)}) | ${unit === '₹' ? int(m.maxDD) : f1(m.maxDD)} | ${unit === '₹' ? int(m.avgR) : f2(m.avgR)} | ${f1(100 * m.yearsPositive)} % | ${DEC[m.decision]} |`);
  return L.join('\n');
}
function hitT(res) {
  const L = ['| Variant | Group | n | Hit % (±0.5 % first) | random median / p95 | pct | Lead time min (p25 / median / p75) | Direction right at 15:15 % |', '|---|---|---|---|---|---|---|---|'];
  for (const h of res.hitRate) L.push(`| ${h.variant} | ${G[h.group]} | ${int(h.n)} | ${f1(h.hitPct)} | ${f1(h.randomMedianPct)} / ${f1(h.randomP95Pct)} | ${f1(h.pct)} | ${h.leadMin.p25 ?? '—'} / ${h.leadMin.median ?? '—'} / ${h.leadMin.p75 ?? '—'} | ${f1(h.dirRightPct)} |`);
  return L.join('\n');
}
function wfT(res) {
  const L = [];
  for (const [g, w] of Object.entries(res.walkForward)) {
    L.push(`**${G[g]}** — OOS કુલ n ${int(w.total.n)}, PF ${f2(w.total.pf)}, random pct ${w.total.random ? f1(w.total.random.pct) : '—'}, ${f1(100 * w.yearsPositive)} % test વર્ષ નફામાં, PBO ${w.pbo === null ? '—' : f2(w.pbo)} → **${DEC[w.decision]}**`, '');
    L.push('| Test વર્ષ | પસંદ | train PF (n) | test n | test PF |', '|---|---|---|---|---|');
    for (const s of w.series) L.push(s.pick ? `| ${s.year} | ${s.pick} | ${f2(s.trainPf)} (${int(s.trainN)}) | ${int(s.test.n)} | ${f2(s.test.pf)} |` : `| ${s.year} | — | ${s.why} | | |`);
    L.push('');
  }
  return L.join('\n');
}
function yearT(res) {
  const years = [...new Set(res.perYear.flatMap((p) => p.rows.map((r) => r.year)))].sort();
  const L = [`| Variant | Group | ${years.join(' | ')} |`, `|---|---|${years.map(() => '---').join('|')}|`];
  for (const p of res.perYear) L.push(`| ${p.variant} | ${G[p.group]} | ${years.map((y) => { const r = p.rows.find((x) => x.year === y); return r && r.n ? `${f2(r.pf)} (${r.n})` : '—'; }).join(' | ')} |`);
  return L.join('\n');
}
function regT(res) {
  const NAME = { trend: 'Trend', strength: 'ADX', vol: 'VIX', era: 'Expiry era' };
  const L = [];
  for (const dim of Object.keys(NAME)) {
    const rows = res.regimes.filter((r) => r.group === 'index' && r.dim === dim); if (!rows.length) continue;
    const vals = [...new Set(rows.map((r) => String(r.val)))]; const vs = [...new Set(rows.map((r) => r.variant))];
    L.push(`**${NAME[dim]}** — PF (n), † = random p95 થી ઉપર`, '', `| Variant | ${vals.join(' | ')} |`, `|---|${vals.map(() => '---').join('|')}|`);
    for (const v of vs) L.push(`| ${v} | ${vals.map((x) => { const r = rows.find((y) => y.variant === v && String(y.val) === x); return r && r.n ? `${r.n < 30 ? '—' : f2(r.pf)}${r.beatsRandom ? '†' : ''} (${r.n})` : '—'; }).join(' | ')} |`);
    L.push('');
  }
  return L.join('\n');
}
function dsrT(res, ores) {
  const L = ['| Variant | Group | Sharpe/event | SR0 (trials) | DSR |', '|---|---|---|---|---|'];
  for (const [r, tag] of [[res, ''], [ores, ' (opt)']]) if (r) for (const m of r.main) if (m.dsr) L.push(`| ${m.variant}${tag} | ${G[m.group]} | ${f2(m.dsr.sr)} | ${f2(m.dsr.sr0)} (${m.dsr.trials}) | ${f2(m.dsr.dsr)} |`);
  return L.join('\n');
}
/** §A/§C sensitivities from events.csv (never decisive, no random baseline): hit at M 0.25 / 0.5 / 1.0 % on the
 *  tradeable events, and the whole-session events (first alert outside 09:30–14:45 included) underlying PF. */
function sensRows(csvText) {
  const lines = csvText.split('\n'); const H = lines[0].split(','); const ix = (k) => H.indexOf(k);
  const iV = ix('variant'), iS = ix('sym'), iT = ix('tradeable'), iH = ix('hit'), iR = ix('rNet'), i25 = ix('hit025'), i100 = ix('hit100');
  const acc = new Map();
  const get = (k) => { if (!acc.has(k)) acc.set(k, { n: 0, h25: 0, h50: 0, h100: 0, all: 0, pos: 0, neg: 0 }); return acc.get(k); };
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(','); if (c.length < H.length || c[iR] === '') continue;
    const r = Number(c[iR]);
    for (const g of ['index', ...(['NIFTY', 'BANKNIFTY', 'SENSEX'].includes(c[iS]) ? ['live3'] : [])]) {
      const a = get(`${c[iV]}|${g}`);
      a.all++; if (r > 0) a.pos += r; else a.neg -= r;
      if (c[iT] === 'true') { a.n++; if (c[i25] === 'true') a.h25++; if (c[iH] === 'true') a.h50++; if (c[i100] === 'true') a.h100++; }
    }
  }
  return [...acc].map(([k, a]) => { const [variant, group] = k.split('|'); return { variant, group, ...a, pfAll: a.neg ? a.pos / a.neg : null }; });
}
function sensT(rows) {
  const L = ['| Variant | Group | n tradeable | Hit % M 0.25 % | Hit % M 0.5 % | Hit % M 1.0 % | n whole session | PF whole session (R, after slippage) |', '|---|---|---|---|---|---|---|---|'];
  const p = (h, n) => (n ? f1((100 * h) / n) : '—');
  for (const r of rows) L.push(`| ${r.variant} | ${G[r.group]} | ${int(r.n)} | ${p(r.h25, r.n)} | ${p(r.h50, r.n)} | ${p(r.h100, r.n)} | ${int(r.all)} | ${f2(r.pfAll)} |`);
  return L.join('\n');
}
function verdictLine(name, res, ores) {
  const best = res.main.filter((m) => m.group === 'index').sort((a, b) => b.pf - a.pf)[0];
  const w = res.walkForward.index;
  const prom = res.main.filter((m) => m.decision === 'PROMISING');
  const ob = ores ? ores.main.filter((m) => m.group === 'index' && m.n >= 30).sort((a, b) => b.pf - a.pf)[0] : null;
  return `- **${name}:** ${prom.length ? `PROMISING: ${prom.map((m) => `${m.variant} ${G[m.group]}`).join(', ')}` : 'PROMISING નથી'} — શ્રેષ્ઠ ${best.variant} PF ${f2(best.pf)} (n ${int(best.n)} events, random pct ${f1(best.randomPct)}), walk-forward OOS PF ${f2(w.total.pf)} (${f1(100 * w.yearsPositive)} % વર્ષ નફામાં)${ob ? `; options PF ${f2(ob.pf)} (n ${int(ob.n)}, random pct ${f1(ob.randomPct)})` : ''}.`;
}

function main() {
  fs.mkdirSync(OUTD, { recursive: true });
  const L = [];
  L.push(`# Index squeeze-breakout (live rule) + H2 open-drive — event backtest ${DATE}`, '');
  L.push(`Session S3. Rules: STRATEGY-S3-SQUEEZE v1 (SHA-1 \`${(A || B).strategySha1.slice(0, 12)}\`, frozen before any outcome). Live rule called, not copied (\`alerts-engine.js evSqueeze\`, params hash \`${A ? A.rule.hash : '—'}\`). Random baseline ${(A || B).sims} sims. 0 Dhan calls. Paper research only.`, '');
  L.push('## 1. સાદી ભાષામાં', '');
  if (A) L.push(verdictLine('Squeeze breakout (A)', A, Ao));
  if (B) L.push(verdictLine('H2 open-drive (B)', B, Bo));
  if (A) { const h = A.hitRate.find((x) => x.group === 'index' && x.variant === 'SQZ-5'); if (h) L.push(`- Live tf 5: ±0.5 % ની ચાલ પહેલાં સાચી બાજુ **${f1(h.hitPct)} %** (random ${f1(h.randomMedianPct)} %, p95 ${f1(h.randomP95Pct)} %); સાચી પડે ત્યારે સંકેત પછી median **${h.leadMin.median ?? '—'} મિનિટે**. 15:15 સુધી દિશા સાચી ${f1(h.dirRightPct)} %.`); }
  L.push('- PROMISING = PF ≥ 1.3 ખર્ચ પછી, n ≥ 100, random p95 થી ઉપર, ≥ 70 % test વર્ષ નફામાં — ચારેય એકસાથે.', '');
  for (const [name, res, ores] of [['A — Squeeze breakout (tf 5 live, tf 3 variant)', A, Ao], ['B — H2 open-drive (09:15–09:20, 0.5 %)', B, Bo]]) {
    if (!res) continue;
    L.push(`## ${name === A ? '' : ''}${name.startsWith('A') ? '2' : '5'}. ${name}`, '', `_${res.label}_`, '', mainT(res, 'R'), '', '**Hit rate અને lead time (±0.5 %, 15:15 પહેલાં)**', '', hitT(res), '');
    if (ores && ores.main.length) L.push('**Options (ATM, ખરા premium, 2020+)**', '', `_${ores.label}_`, '', mainT(ores, '₹'), '', `ન માપ્યા: ${Object.entries((ores.gaps && ores.gaps.unmeasured) || {}).map(([k, v]) => `${k} ${int(v)}`).join(' · ') || '0'}`, '');
    if (res.classMetric) {
      L.push('**H2 class metric — ATM option 09:21–10:20 માં 2× થયો? (options 2020+, ખરા premium)**', '', '| Variant | Group | n measured | 2× થયા | % | random median / p95 | pct | ન માપ્યા |', '|---|---|---|---|---|---|---|---|');
      for (const c of res.classMetric) L.push(`| ${c.variant} | ${G[c.group]} | ${int(c.n)} | ${int(c.doubled)} | ${c.n < 30 ? `${f1(c.pct2x)} (n < 30)` : f1(c.pct2x)} | ${f1(c.randomMedianPct)} / ${f1(c.randomP95Pct)} | ${f1(c.pct)} | ${int(c.unmeasured)} |`);
      L.push('');
    }
    if (res.sensitivity) L.push(`Sensitivity (નિર્ણય માટે નહીં): ${Object.entries(res.sensitivity).map(([k, v]) => `${k}: n ${int(v.n)}, hit ${f1((100 * v.h) / v.n)} %`).join(' · ')}`, '');
    L.push(`### ${name.startsWith('A') ? '3' : '6'}. Walk-forward + વર્ષ પ્રમાણે`, '', wfT(res), yearT(res), '');
    L.push(`### ${name.startsWith('A') ? '4' : '7'}. Regime પ્રમાણે (5 indices)`, '', regT(res));
  }
  L.push('## 8. Deflated Sharpe + sensitivity (નિર્ણય માટે નહીં)', '');
  L.push('Deflated Sharpe = trial ની સંખ્યા ગણીને "ખરો Sharpe 0 થી ઉપર" ની સંભાવના (STRATEGY-S3-SQUEEZE §D; trials A = 2, B = 1).', '');
  for (const [k, res, ores] of [['A', A, Ao], ['B', B, Bo]]) if (res) L.push(`**${k}**`, '', dsrT(res, ores), '');
  L.push('Sensitivity (§A whole session, §C M = 0.25 % / 1.0 %) — ફક્ત બતાવવા, random baseline વગર, નિર્ણય §2/§5 ના 0.5 % tradeable આંકડા પર જ:', '');
  for (const [k, dir] of [['A', opt('--A')], ['B', opt('--B')]]) {
    const f = dir && path.join(dir, 'events.csv'); if (!f || !fs.existsSync(f)) continue;
    L.push(`**${k}**`, '', sensT(sensRows(fs.readFileSync(f, 'utf8'))), '');
  }
  L.push('## 9. ડેટા, ખામી, નિર્ણય', '');
  const R0 = A || B;
  L.push('| Index | 1-min દિવસ | થી → સુધી |', '|---|---|---|');
  for (const x of R0.gaps.instruments) L.push(`| ${x.sym} | ${int(x.days)} | ${x.from} → ${x.to} |`);
  L.push('', '- Underlying ખર્ચ = 1 index point slippage દરેક બાજુ (charges.js options નું schedule છે). Options = charges.js + 1 % slippage દરેક બાજુ.');
  L.push('- Options નો ડેટા (Dhan rollingoption) હજી fetch થાય છે — options ના આંકડા ત્યાં સુધી અધૂરા (n ઓછું); underlying નિર્ણય પૂરા ડેટા પર.');
  L.push('- H2: index નું volume નથી → H2 ની option-volume શરત લાગુ ન થઈ શકે (ફક્ત ભાવ ભાગ).');
  L.push('- કોઈ PROMISING નહીં → S1 ને live માટે કંઈ મોકલવાનું નથી. PROMISING હોય તો જ MAILBOX માં ચોક્કસ નિયમ સાથે INFO_ONLY tracking.');
  const name = `squeeze-h2-${DATE}.md`;
  fs.writeFileSync(path.join(OUTD, name), L.join('\n') + '\n');
  for (const [k, dir] of [['A', opt('--A')], ['B', opt('--B')]]) if (dir && fs.existsSync(path.join(dir, 'events.csv'))) fs.writeFileSync(path.join(OUTD, `squeeze-h2-${DATE}-events-${k}.csv.gz`), zlib.gzipSync(fs.readFileSync(path.join(dir, 'events.csv'))));
  console.log('wrote', path.join(OUTD, name));
}
if (require.main === module) main();
module.exports = { sensRows };
