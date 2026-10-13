#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/report.js — STEP 3 output: reports/s3/orb-ema-<date>.md (Gujarati, 8 sections) + equity SVG + trade CSVs,
 * built ONLY from the result files (no number typed by hand).
 *   node backtest-s3/report.js --run data-s3/out/<tag> [--opt data-s3/out/<tag>-opt] [--date 2026-10-13] [--interim "<why>"]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const RUN = opt('--run'), OPT = opt('--opt', null), DATE = opt('--date', new Date(Date.now() + 19800e3).toISOString().slice(0, 10)), INTERIM = opt('--interim', null);
const OUTD = path.join(ROOT, 'reports', 's3');
const R = JSON.parse(fs.readFileSync(path.join(RUN, 'result.json'), 'utf8'));
const O = OPT && fs.existsSync(path.join(OPT, 'result.json')) ? JSON.parse(fs.readFileSync(path.join(OPT, 'result.json'), 'utf8')) : null;

const f2 = (x) => (x === null || x === undefined || Number.isNaN(x) ? '—' : x === Infinity ? '∞' : Number(x).toFixed(2));
const f1 = (x) => (x === null || x === undefined || Number.isNaN(x) ? '—' : Number(x).toFixed(1));
const int = (x) => (x === null || x === undefined ? '—' : Math.round(x).toLocaleString('en-IN'));
const GU = { index: 'Index', stocks: 'Stocks', PROMISING: 'PROMISING ✅', 'NOT PROMISING': 'NOT PROMISING ❌', '—': '— (n < 30)' };
const unit = (res) => (/OPTIONS/.test(res.label) ? '₹' : 'R');

function mainTable(res) {
  const u = unit(res);
  const L = [`| Variant | Group | Years | n | Win % (range by year) | PF after costs | vs random pct (p95) | Max DD (${u}) | Avg ${u} | Decision |`, '|---|---|---|---|---|---|---|---|---|---|'];
  for (const m of res.main) L.push(`| ${m.variant} | ${GU[m.group]} | ${m.years} | ${int(m.n)} | ${f1(m.winPct)} (${f1(m.winRange[0])}–${f1(m.winRange[1])}) | ${f2(m.pf)} | ${f1(m.randomPct)} (${f2(m.randomP95)}) | ${u === '₹' ? int(m.maxDD) : f1(m.maxDD)} | ${u === '₹' ? int(m.avgR) : f2(m.avgR)} | ${GU[m.decision]} |`);
  return L.join('\n');
}
function wfTable(res) {
  const L = [];
  for (const [g, w] of Object.entries(res.walkForward)) {
    L.push(`**${GU[g]}** — out-of-sample કુલ: n ${int(w.total.n)}, PF ${f2(w.total.pf)}, random pct ${w.total.random ? f1(w.total.random.pct) : '—'}, ${f1(100 * w.yearsPositive)} % test વર્ષ નફામાં, PBO ${w.pbo === null ? '—' : f2(w.pbo)} (${w.pboN} વર્ષ) → **${GU[w.decision]}**`, '');
    L.push('| Test વર્ષ | પસંદ variant (3 train વર્ષ) | train PF (n) | test n | test PF | test win % | OOS ક્રમ |', '|---|---|---|---|---|---|---|');
    for (const s of w.series) L.push(s.pick ? `| ${s.year} | ${s.pick} | ${f2(s.trainPf)} (${int(s.trainN)}) | ${int(s.test.n)} | ${f2(s.test.pf)} | ${f1(s.test.winPct)} | ${s.oosRank || '—'} |` : `| ${s.year} | — | ${s.why} | | | | |`);
    L.push('');
  }
  return L.join('\n');
}
function yearTable(res) {
  const L = [];
  const years = [...new Set(res.perYear.flatMap((p) => p.rows.map((r) => r.year)))].sort();
  for (const g of ['index', 'stocks']) {
    const ps = res.perYear.filter((p) => p.group === g); if (!ps.length) continue;
    L.push(`**${GU[g]}** — PF after costs (n)`, '', `| Variant | ${years.join(' | ')} |`, `|---|${years.map(() => '---').join('|')}|`);
    for (const p of ps) L.push(`| ${p.variant} | ${years.map((y) => { const r = p.rows.find((x) => x.year === y); return r && r.n ? `${f2(r.pf)} (${r.n})` : '—'; }).join(' | ')} |`);
    L.push('');
  }
  return L.join('\n');
}
function regimeTable(res) {
  const L = [];
  const NAME = { trend: 'Trend (NIFTY vs daily EMA 200)', strength: 'Strength (daily ADX 14)', vol: 'Volatility (India VIX)', era: 'Expiry era (bhavcopy)', expiryDay: 'Expiry day', resultDay: 'Result day', budgetDay: 'Budget day' };
  for (const g of ['index', 'stocks']) for (const dim of Object.keys(NAME)) {
    const rows = res.regimes.filter((r) => r.group === g && r.dim === dim); if (!rows.length) continue;
    const vals = [...new Set(rows.map((r) => String(r.val)))];
    const variants = [...new Set(rows.map((r) => r.variant))];
    L.push(`**${GU[g]} — ${NAME[dim]}** — PF (n)${rows.some((r) => r.random) ? ', † = random p95 થી ઉપર' : ''}`, '', `| Variant | ${vals.join(' | ')} |`, `|---|${vals.map(() => '---').join('|')}|`);
    for (const v of variants) L.push(`| ${v} | ${vals.map((x) => { const r = rows.find((y) => y.variant === v && String(y.val) === x); return r && r.n ? `${r.n < 30 ? '—' : f2(r.pf)}${r.beatsRandom ? '†' : ''} (${r.n})` : '—'; }).join(' | ')} |`);
    L.push('');
  }
  return L.join('\n');
}
function equitySvg(dir, file, title) {
  const f = path.join(dir, 'equity.csv'); if (!fs.existsSync(f)) return null;
  const lines = fs.readFileSync(f, 'utf8').trim().split('\n'); const H = lines[0].split(',').slice(1);
  const rows = lines.slice(1).map((l) => l.split(',')); if (rows.length < 2) return null;
  const W = 900, Hh = 360, P = 50;
  const vals = rows.flatMap((r) => r.slice(1).map(Number)); const lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
  const x = (i) => P + ((W - 2 * P) * i) / (rows.length - 1), y = (v) => Hh - P - ((Hh - 2 * P) * (v - lo)) / (hi - lo || 1);
  const colors = ['#2a6fdb', '#d9822b', '#2f9e44', '#c92a2a', '#7048e8', '#0c8599', '#5c940d', '#a61e4d', '#495057', '#e67700', '#1864ab', '#862e9c'];
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${Hh}" font-family="sans-serif" font-size="11"><rect width="${W}" height="${Hh}" fill="#fff"/><text x="${P}" y="20" font-size="13">${title}</text>`;
  s += `<line x1="${P}" x2="${W - P}" y1="${y(0)}" y2="${y(0)}" stroke="#999" stroke-dasharray="3 3"/>`;
  H.forEach((h, k) => { const pts = rows.map((r, i) => `${x(i).toFixed(1)},${y(Number(r[k + 1])).toFixed(1)}`).join(' '); s += `<polyline fill="none" stroke="${colors[k % colors.length]}" stroke-width="1.4" points="${pts}"/><text x="${W - P + 4 - 120}" y="${40 + 13 * k}" fill="${colors[k % colors.length]}">${h}</text>`; });
  s += `<text x="${P}" y="${Hh - 18}">${rows[0][0]}</text><text x="${W - P - 60}" y="${Hh - 18}">${rows[rows.length - 1][0]}</text><text x="4" y="${y(hi) + 4}">${hi.toFixed(0)}</text><text x="4" y="${y(lo) + 4}">${lo.toFixed(0)}</text></svg>`;
  fs.writeFileSync(file, s); return path.basename(file);
}
function copyGz(src, dst) { if (!fs.existsSync(src)) return null; fs.writeFileSync(dst, zlib.gzipSync(fs.readFileSync(src))); return path.basename(dst); }

function main() {
  fs.mkdirSync(OUTD, { recursive: true });
  const base = `orb-ema-${DATE}`;
  const svgU = equitySvg(RUN, path.join(OUTD, `${base}-equity-underlying.svg`), 'Cumulative R — underlying (net of slippage)');
  const svgO = O ? equitySvg(OPT, path.join(OUTD, `${base}-equity-options.svg`), 'Cumulative ₹ — options (after charges)') : null;
  const csvU = copyGz(path.join(RUN, 'trades.csv'), path.join(OUTD, `${base}-trades-underlying.csv.gz`));
  const csvO = O ? copyGz(path.join(OPT, 'trades-options.csv'), path.join(OUTD, `${base}-trades-options.csv.gz`)) : null;
  const g = R.gaps;
  const all = [...R.main, ...(O ? O.main : [])];
  const promising = all.filter((m) => m.decision === 'PROMISING');
  const wfAll = [...Object.entries(R.walkForward).map(([k, w]) => ['underlying ' + k, w]), ...(O ? Object.entries(O.walkForward).map(([k, w]) => ['options ' + k, w]) : [])];
  const best = (res) => res.main.filter((m) => m.n >= 30).sort((a, b) => b.pf - a.pf)[0];
  const bU = best(R), bO = O ? best(O) : null;
  const inst = g.instruments.filter((x) => x.group === 'index');
  const L = [];
  L.push(`# ORB + High/Low + EMA (3-minute) — backtest report ${DATE}${INTERIM ? ' — INTERIM' : ''}`, '');
  L.push(`Session S3 (backtest only). Rules: STRATEGY-S3 v1 (SHA-1 \`${R.strategySha1.slice(0, 12)}\`, frozen before the run). Random baseline ${R.sims} sims, seed ${R.seed}. Trials ${R.trials}${O ? ` + ${O.trials} (options)` : ''}. Paper research only — no order, no live config.`, '');
  if (INTERIM) L.push(`> **INTERIM:** ${INTERIM}`, '');
  L.push('## 1. સાદી ભાષામાં', '');
  L.push(promising.length ? `- **${promising.length} variant PROMISING નીકળ્યા:** ${promising.map((m) => `${m.variant} ${GU[m.group]}`).join(', ')}. નિયમ મુજબ S1 ને INFO_ONLY ટ્રેકિંગ માટે મોકલાશે.`
    : `- **એક પણ variant PROMISING નથી.** PROMISING = PF ≥ 1.3, n ≥ 100, random ના 95% કરતાં સારું અને ≥ 70% test વર્ષમાં નફો — આ ચારેય એકસાથે કોઈ variant પૂરા કરતો નથી.`);
  if (bU) L.push(`- Underlying માં સૌથી સારો: **${bU.variant} ${GU[bU.group]}** — PF ${f2(bU.pf)} (n ${int(bU.n)}), random pct ${f1(bU.randomPct)}. PF 1 થી ${bU.pf >= 1 ? 'ઉપર' : 'નીચે'} = ખર્ચ પછી ${bU.pf >= 1 ? 'નફો' : 'નુકસાન'}.`);
  if (bO) L.push(`- Options (ખરા ભાવ, 2020-08 થી) માં સૌથી સારો: **${bO.variant}** — PF ${f2(bO.pf)} (n ${int(bO.n)}), random pct ${f1(bO.randomPct)}.`);
  for (const [k, w] of wfAll) L.push(`- Walk-forward (${k}, ફક્ત out-of-sample): PF ${f2(w.total.pf)}, n ${int(w.total.n)} → ${GU[w.decision]}.`);
  L.push(`- Random કરતાં સારું હોવું ≠ નફો: random entries એ જ ખર્ચ ભરે છે, એટલે random PF પણ 1 થી ઘણો નીચે છે.`, '');
  L.push('## 2. મુખ્ય table — underlying (2017 / 2021 → 2026)', '', `_${R.label}_`, '', mainTable(R), '');
  if (O) L.push('### Options — ખરા premium (Dhan rollingoption 1-min)', '', `_${O.label}_`, '', mainTable(O), '');
  L.push('## 3. Walk-forward (train 3 વર્ષ → test 1 વર્ષ, ફક્ત OUT-OF-SAMPLE)', '', wfTable(R));
  if (O) L.push('### Options', '', wfTable(O));
  L.push('## 4. વર્ષ પ્રમાણે', '', yearTable(R));
  if (O) L.push('### Options', '', yearTable(O));
  L.push('## 5. Regime પ્રમાણે', '', 'Regime = આગલા દિવસની કિંમત (look-ahead નહીં). n < 30 → "—".', '', regimeTable(R));
  L.push('## 6. Statistics — ઘણા trial નો દોષ', '');
  L.push(`- Trials: ${R.trials} underlying${O ? ` + ${O.trials} options` : ''} (6 variants × groups). Deflated Sharpe = trial ની સંખ્યા ગણીને "ખરો Sharpe 0 થી ઉપર" ની સંભાવના:`, '');
  L.push('| Variant | Group | Sharpe/trade | SR0 (trials) | DSR |', '|---|---|---|---|---|');
  for (const m of all) if (m.dsr) L.push(`| ${m.variant} | ${GU[m.group]}${R.main.includes(m) ? '' : ' (opt)'} | ${f2(m.dsr.sr)} | ${f2(m.dsr.sr0)} (${m.dsr.trials}) | ${f2(m.dsr.dsr)} |`);
  L.push('', `- PBO (train-best variant test વર્ષમાં median થી નીચે): ${wfAll.map(([k, w]) => `${k} ${w.pbo === null ? '—' : f2(w.pbo)}`).join(' · ')}.`, '');
  L.push('## 7. ડેટા અને ખામી (પ્રામાણિક)', '');
  L.push('| Instrument | 1-min દિવસ | થી → સુધી | trades (બધા variants) |', '|---|---|---|---|');
  for (const x of inst) L.push(`| ${x.sym} | ${int(x.days)} | ${x.from} → ${x.to} | ${int(x.trades)} |`);
  const st = g.instruments.filter((x) => x.group === 'stocks');
  if (st.length) L.push(`| Stocks (${st.length}) | ${int(st.reduce((a, x) => a + x.domainDays, 0))} stock-દિવસ universe માં | — | ${int(st.reduce((a, x) => a + (x.trades || 0), 0))} |`);
  L.push('', `- **Dhan index 1-min ક્યારથી (માપેલું 2026-10-13):** NIFTY 2017-04, BANKNIFTY / FINNIFTY / SENSEX 2021-06, MIDCPNIFTY 2021-12. એટલે 12 વર્ષ નહીં; index માટે ~5-9 વર્ષ.`);
  L.push(`- **Index VWAP:** expired index futures નો 1-min ડેટા Dhan પાસે નથી (0 bars, માપેલું) → નિયમ મુજબ VWAP શરત છોડી "VWAP n/a": index ${int(g.vwapNaDays.index)} દિવસ / ${int(g.daysTested.index)}; stocks ${int(g.vwapNaDays.stocks)} / ${int(g.daysTested.stocks)}.`);
  L.push(`- **Survivorship:** આજે Dhan id ન હોય તેવા stocks (merge / delist) fetch ન થઈ શક્યા: ${Object.entries(g.survivorship || {}).map(([s, y]) => `${s} (${y.length} વર્ષ)`).join(', ') || 'none'}.`);
  L.push(`- SL entry ની ખોટી બાજુએ (gap) → trade નહીં: ${int(g.slWrongSide)}. 15:15 bar ન હોય (stocks Aug-2026 થી 15:14 cut) → છેલ્લા bar ના close પર exit: ${int(g.eodLastBar)}. 3 મિનિટથી ઓછા bucket: ${int(g.partialBuckets)}. Daily ડેટા ન હોય તેવા દિવસ: ${int(g.noDaily)}.`);
  const rb = g.rebasedDaily || [];
  if (st.length) L.push(`- **Stock ભાવનો આધાર (T195, માપેલું):** Dhan stock 1-min કેટલાક નવા split/bonus માટે આખો જૂનો ભાવ ગોઠવે છે, જૂના માટે નહીં; bhav raw છે. એટલે આગલા દિવસ/અઠવાડિયાના સ્તર 1-min ના આધાર પર ખસેડ્યા: ${rb.length} stocks (${rb.map((x) => x.sym).join(', ') || 'none'}). પાકા split/bonus gap માટે sensitivity: \`*-adjca\` run (reports/s3/corp-actions-price-basis-2026-10-13.md). Slippage 2 tick (આજના રૂપિયા) ગોઠવેલા સમયગાળામાં સાપેક્ષ રીતે મોટું → PF નીચું (કડક બાજુ), અંદાજિત નાનું.`);
  if (O) L.push(`- **Options:** ${int(O.gaps.tradesIn)} index trades માંથી ${int(O.main.reduce((a, m) => a + m.n, 0))} માપ્યા. ન માપ્યા: ${Object.entries(O.gaps.unmeasured).map(([k, v]) => `${k} ${int(v)}`).join(' · ') || '0'}. Premium વગરના instrument-વર્ષ: ${(O.gaps.noPremiumsYear || []).join(', ') || 'none'}.`);
  L.push('- Underlying ખર્ચ = ફક્ત slippage (charges.js options નું schedule છે; index level પર લગાડવું ખોટું ગણાય). Options ખર્ચ = charges.js + 1% slippage દરેક બાજુ (rollingoption માં spread history નથી).', '');
  L.push('## 8. નિર્ણય અને આગળ શું', '');
  L.push(promising.length ? `- PROMISING → MAILBOX માં S1 ને ચોક્કસ નિયમ સાથે INFO_ONLY live tracking ની વિનંતી.` : `- કોઈ variant PROMISING નથી → S1 ને કંઈ મોકલવાનું નથી; live માં આ strategy ઉમેરવાની ભલામણ **નથી**.`);
  L.push('- નિયમ બદલીને ફરી ચલાવવું = નવું version (v2) + નવો trial count; એ જ ડેટા પર ઘણા પ્રયત્ન કરવાથી નસીબદાર variant મળે (DSR / PBO ઉપર).');
  L.push(`- Files: ${[csvU, csvO, svgU, svgO].filter(Boolean).map((f) => `\`reports/s3/${f}\``).join(', ')}; raw results \`${path.relative(ROOT, RUN).replace(/\\/g, '/')}/result.json\`${O ? `, \`${path.relative(ROOT, OPT).replace(/\\/g, '/')}/result.json\`` : ''}.`);
  fs.writeFileSync(path.join(OUTD, `${base}.md`), L.join('\n') + '\n');
  console.log('wrote', path.join(OUTD, `${base}.md`));
}
main();
