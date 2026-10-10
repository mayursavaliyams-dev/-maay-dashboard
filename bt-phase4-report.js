'use strict';
/**
 * bt-phase4-report.js — the owner's Gujarati Phase 4 report (PROMPT-OPTION-SYSTEM §11: 8 sections, tables, ends with
 * "મારું સૂચન") from bt-data/phase4/result-<date>.json. Numbers only from that file; nothing is typed by hand here.
 *
 *   node bt-phase4-report.js [--date YYYY-MM-DD]
 * Writes reports/phase-4-<date>.md (an existing file of that name is first copied to backups/phase-4_<date>/).
 */
const fs = require('fs');
const path = require('path');
const ROOT = 'C:/Users/Admin/Downloads/Expiry-Friday-5x';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const f1 = (v) => (isNum(v) ? v.toFixed(1) : '—');
const f2 = (v) => (isNum(v) ? v.toFixed(2) : '—');
const rs = (v) => (isNum(v) ? `${v < 0 ? '−' : ''}₹${Math.abs(Math.round(v)).toLocaleString('en-IN')}` : '—');

/* docs/214 (modelled prices) verdicts, Quoted, for the comparison table */
const MODELLED = {
  F1: 'T1 EMA scanner ATM option, BS model: n 808, PF 0.67 → FAIL',
  F2: 'spec 1B 2X candidate (recorded minutes, 21 underlying-days): n 167, PF 1.75 → Not enough data',
  F3: '5X candidate: spec rule 0 events; engine rule n 28, PF 0.06 → Not enough data',
  F4: 'daily mismatch types 1-9 (bhavcopy, next session): every type FAIL (type 1 near-miss)',
  F5: 'daily writing flow (bhavcopy): n 57,129, mean < 0 → FAIL',
};

function build(date) {
  const R = JSON.parse(fs.readFileSync(path.join(process.env.PHASE4_OUT || path.join(ROOT, 'bt-data', 'phase4'), `result-${date}.json`), 'utf8'));
  const F = R.families;
  const order = ['F1', 'F1-OTM1', 'F2', 'F3', ...Array.from({ length: 9 }, (_, i) => `F4.${i + 1}`), 'F5', 'F6', 'F7'];
  const L = [];
  const p = (s = '') => L.push(s);
  const cov = R.coverage;
  const calls = R.dhanCalls;
  const decided = order.map((id) => F[id]).filter((f) => f && f.oos && !['MEASURE ONLY', 'BREAKDOWN (decision on F1 ATM)'].includes(f.decision));
  const pass = R.paperOn;
  /* 1 */
  p(`# Phase 4 — બધા signal family નો સાચા option ભાવ (real premium) પર backtest`);
  p('');
  p(`## 1. હેડર`);
  p('');
  p(`- તારીખ: ${date} · Phase 4 (PROMPT-OPTION-SYSTEM §4) · ફક્ત paper / research — કોઈ order નથી`);
  p(`- સમય ગાળો: ${R.study.from} → ${R.study.to} (12 મહિના) · walk-forward: train 6 મહિના / test 2 મહિના × 3 · અહીં ફક્ત **out-of-sample** (2026-04-10 → 2026-10-09)`);
  p(`- Universe: ${cov.underlyings} underlying (5 index + F&O stocks) · સમાવેલા ${cov.included} · બાકાત (coverage < 80 %) ${cov.excluded.length}`);
  p(`- ભાવ: Dhan rollingoption 5-min (open/high/low/close, IV, OI) — model નહીં`);
  if (R.runWindow && R.runWindow.note) p(`- **આ run ${R.runWindow.from} થી ચાલ્યો:** stock ના train મહિનાનો (2025-10-10 → 2026-03-09) option ડેટા દૈનિક Dhan મર્યાદાને લીધે હજુ આવે છે (Sunday). Train મહિનામાં કોઈ threshold ગોઠવાતો નથી, એટલે out-of-sample આંકડા પર અસર ફક્ત IV ઇતિહાસની લંબાઈ જેટલી. Index માટે આખા 12 મહિના છે. Coverage % આ run ના ગાળા પર ગણ્યો છે.`);
  p('');
  /* 2 */
  p(`## 2. ટૂંકો સાર`);
  p('');
  if (!pass.length) p(`- **એક પણ family પાસ નથી** (PF ≥ 1.3, n ≥ 30, luck B0 કરતાં સારું, ≥ 30 underlying-days). એટલે Phase 5 (paper) શરૂ નહીં થાય — owner ના નિયમ મુજબ અહીં અટકીએ છીએ.`);
  else p(`- પાસ થયેલી family: **${pass.join(', ')}** → PAPER ON (ફક્ત paper).`);
  const best = decided.slice().sort((a, b) => (b.oos.pf || 0) - (a.oos.pf || 0))[0];
  if (best) p(`- સૌથી ઊંચો PF: ${best.id} = ${f2(best.oos.pf)} (n=${best.oos.n}); luck B0 PF ${f2(best.b0.pf)}.`);
  p(`- સાચા ભાવ + ખર્ચ (charges.js + spread + 2 tick) પછીનું પરિણામ; model (docs/214) કરતાં ફરક વિભાગ 7 માં.`);
  p(`- Dhan calls: કુલ ${calls.total.toLocaleString('en-IN')} (દિવસ દીઠ ≤ 40,000) · 429/805 refusals: ${Object.values(calls.byIstDay).reduce((a, d) => a + d.rate429or805, 0)}.`);
  p('');
  /* 3 */
  p(`## 3. ડેટા ટેબલ (coverage અને calls)`);
  p('');
  p(`| વસ્તુ | કિંમત |`);
  p(`|---|---|`);
  p(`| Underlying સમાવેલા / કુલ | ${cov.included} / ${cov.underlyings} |`);
  p(`| બાકાત (coverage < 80 %) | ${cov.excluded.length ? cov.excluded.map((e) => `${e.sym} ${f1(e.pct)}%`).join(', ') : '—'} |`);
  p(`| Error થી અટકેલા | ${cov.errors.length ? cov.errors.map((e) => e.sym).join(', ') : '—'} |`);
  p(`| કુલ simulated trades (બધા fold) / out-of-sample | ${R.trades.total.toLocaleString('en-IN')} / ${R.trades.oos.toLocaleString('en-IN')} |`);
  for (const [d, v] of Object.entries(calls.byIstDay)) p(`| Dhan calls ${d} (IST) | ${v.calls.toLocaleString('en-IN')} (ok ${v.ok.toLocaleString('en-IN')}, 429/805 ${v.rate429or805}, 5xx ${v.http5xx}) |`);
  p('');
  /* 4 */
  p(`## 4. મુખ્ય ટેબલ (out-of-sample, ₹25,000 દીઠ trade, ખર્ચ પછી)`);
  p('');
  p(`| Family | n | Win % (Wilson 95%) | Avg R | ₹/trade | PF | Max DD ₹ | સતત નુકસાન | 2X સુધી % | 5X સુધી % | 2X સુધી મિનિટ (median) | Luck B0 PF / ₹ | Close-only PF | નિર્ણય |`);
  p(`|---|---|---|---|---|---|---|---|---|---|---|---|---|---|`);
  for (const id of order) {
    const f = F[id]; if (!f) continue;
    if (!f.oos) { p(`| ${f.name} | — | — | — | — | — | — | — | — | — | — | — | — | ${f.decision} |`); continue; }
    const o = f.oos;
    p(`| ${f.name} | ${o.n} | ${f1(o.winPct)} (${f1(o.winLo)}-${f1(o.winHi)}) | ${f2(o.avgR)} | ${rs(o.exp)} | ${f2(o.pf)} | ${rs(o.maxDD)} | ${o.longestLosing} | ${f1(o.reached2x)} | ${f1(o.reached5x)} | ${f1(o.medMin2x)} | ${f2(f.b0.pf)} / ${rs(f.b0.exp)} | ${f2(o.closeOnlyPf)} | **${f.decision}** |`);
  }
  p('');
  p(`n < 30 હોય ત્યાં % ભરોસાપાત્ર નથી ("Not enough data"). "2X / 5X સુધી %" = 5-min candle ના CLOSE પરથી (illiquid strike ની candle ની high માં ક્યારેક ખોટો ભાવ હોય છે — high પરથી ગણેલો આંકડો result JSON માં). "Close-only PF" = એ જ exits, ફક્ત candle close પર. Max DD ₹ = બધા trades ભેગા (દરેક ₹25,000), એક ખાતાનો DD નહીં. Equity chart: \`reports/phase4-charts/<family>-equity.svg\`.`);
  if (R.f1diag) {
    const d = R.f1diag, sh = Object.entries(d.shown).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, v]) => `${k}/10: ${v}`).join(', ');
    const w = Object.entries(d.wait).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · ');
    p('');
    p(`**F1 કેમ 0?** Out-of-sample માં valid EMA cross વાળી ${d.validCrossRows.toLocaleString('en-IN')} row (5-min) તપાસી. Score વહેંચણી: ${sh}. સૌથી ઊંચો score ${Math.max(...Object.keys(d.shown).map(Number))}/10 (જરૂરી 8). WAIT ના કારણ (એક row માં અનેક): ${w}.`);
  }
  p('');
  /* 5 */
  p(`## 5. ટોચની 3 family ની વિગત (breakdown, out-of-sample)`);
  p('');
  for (const f of decided.filter((x) => x.oos.n > 0).sort((a, b) => (b.oos.pf || 0) - (a.oos.pf || 0)).slice(0, 3)) {
    p(`### ${f.name}`);
    p('');
    p(`Walk-forward test fold: ${[1, 2, 3].map((k) => `fold ${k}: n ${f.folds[k].n}, PF ${f2(f.folds[k].pf)}, ₹/trade ${rs(f.folds[k].exp)}`).join(' · ')}`);
    p(`Model-ભરેલી candle વગરના trades: n ${f.withoutModelled.n}, PF ${f2(f.withoutModelled.pf)} · model candle વાળા trades ${f1(f.oos.modelledShare)} %`);
    p('');
    p(`| ભાગ | જૂથ | n | Win % | PF | ₹/trade |`);
    p(`|---|---|---|---|---|---|`);
    const lab = { kind: 'stock / index', side: 'CE / PE', moneyness: 'ATM / OTM', timeOfDay: 'સમય', score: 'score / strength', dte: 'expiry સુધી દિવસ', ivPct: 'IV percentile' };
    for (const [k, g] of Object.entries(f.breakdowns)) {
      if (k === 'top10' || k === 'worst10') continue;
      for (const [b, s] of Object.entries(g)) p(`| ${lab[k] || k} | ${b} | ${s.n} | ${f1(s.winPct)} | ${f2(s.pf)} | ${rs(s.exp)} |`);
    }
    if (f.breakdowns.top10.length) p(`\nTop-10 underlying (n ≥ 30): ${f.breakdowns.top10.map((x) => `${x.sym} ${rs(x.total)} (n ${x.n})`).join(', ')}`);
    if (f.breakdowns.worst10.length) p(`Worst-10 underlying (n ≥ 30): ${f.breakdowns.worst10.map((x) => `${x.sym} ${rs(x.total)} (n ${x.n})`).join(', ')}`);
    if (!f.breakdowns.top10.length) p(`\nTop/worst-10: n ≥ 30 વાળું એક પણ underlying નથી.`);
    p('');
    p(`Exit plan (spec): 50 % lots +40 % પર બુક, બાકી EMA21 / Supertrend(10,3) trail, SL −30 %, target +60 %, 15:15 square-off.`);
    p('');
  }
  /* 6 */
  p(`## 6. ટાળવાની યાદી (INFO ONLY — કારણ સાથે)`);
  p('');
  p(`| Family | કારણ |`);
  p(`|---|---|`);
  for (const id of order) { const f = F[id]; if (!f || f.decision !== 'INFO ONLY') continue; p(`| ${f.name} | ${f.why.join('; ')} |`); }
  p(`| F6 High-Low zones | બન્યું જ નથી — pending |`);
  p('');
  /* 7 */
  p(`## 7. Model ભાવ (docs/214) સામે સાચા ભાવ — નિર્ણય બદલાયો?`);
  p('');
  p(`| Family | પહેલાં (model, docs/214) | હવે (real premium, OOS) |`);
  p(`|---|---|---|`);
  const now = (id) => { const f = F[id]; return f && f.oos ? `n ${f.oos.n}, PF ${f2(f.oos.pf)} → ${f.decision}` : '—'; };
  p(`| F1 EMA + IV + OI | ${MODELLED.F1} | ${now('F1')} |`);
  p(`| F2 2X candidate | ${MODELLED.F2} | ${now('F2')} |`);
  p(`| F3 5X candidate | ${MODELLED.F3} | ${now('F3')} |`);
  p(`| F4 mismatch | ${MODELLED.F4} | ${Array.from({ length: 9 }, (_, i) => `T${i + 1} ${F[`F4.${i + 1}`] && F[`F4.${i + 1}`].oos ? `PF ${f2(F[`F4.${i + 1}`].oos.pf)} (n ${F[`F4.${i + 1}`].oos.n})` : '—'}`).join(', ')} |`);
  p(`| F5 writing (covering) | ${MODELLED.F5} | ${now('F5')} |`);
  p('');
  p(`કેલેન્ડર (results / events): આ backtest report છે, live દિવસ નહીં — લાગુ નથી. Monday 2026-10-12 નું calendar \`reports/monday-preflight-2026-10-12.md\` માં.`);
  p('');
  /* 8 */
  p(`## 8. ચકાસ્યા વગરની બાબતો + ચેતવણી`);
  p('');
  p(`- Bid/ask નો ઇતિહાસ નથી: spread માપેલા median (route D stocks, chain captures indices) પરથી; FINNIFTY / MIDCPNIFTY નો spread માપ્યો નથી (ત્રણ index માંથી સૌથી ખરાબ લીધો).`);
  p(`- F&O ban નો ઇતિહાસ નથી; News નો ઇતિહાસ નથી; futures OI નથી (Dhan expired futures આપતું નથી — 1 call થી માપ્યું).`);
  p(`- Stock માટે Dhan ફક્ત ATM±3 આપે છે; band બહાર ગયેલા contract ની candle Black-Scholes થી ભરી (ગણી છે, અને તે વગરનું પરિણામ પણ આપ્યું છે).`);
  p(`- SENSEX lot: registry (20) આખા વર્ષ માટે — BSE ફાઇલ નથી.`);
  p(`- આ ભૂતકાળનો હિસાબ છે; આગળ એવું જ થશે એવી ખાતરી નથી.`);
  p('');
  p(`**માહિતી માટે છે, રોકાણ સલાહ નથી.**`);
  p('');
  p(`## મારું સૂચન`);
  p('');
  if (!pass.length) {
    p(`એક પણ family પાસ નથી, એટલે **Phase 5 (paper trading) શરૂ ન કરો** — owner એ આ જ કહ્યું હતું. Alerts માહિતી (INFO ONLY) તરીકે ચાલુ રહે, CALL/PUT trade alert નહીં. \`config/alerts-families.json\` માં \`enabled_families: []\` લખ્યું છે.`);
  } else {
    p(`ફક્ત **${pass.join(', ')}** ને paper (Phase 5) માં ચલાવો — 4 અઠવાડિયા અથવા 100 trades, અને paper vs backtest ફરક 20 % થી વધે તો તપાસ. \`config/alerts-families.json\` માં યાદી લખી છે; option-system.json માં key ઉમેરવી owner નો નિર્ણય (validator અજાણી key ના પાડે છે).`);
  }
  p(`આગળનું પગલું: Monday ના live session માં Phase 1/2 ની બાકી ચકાસણી; F6 (High-Low zones) બને પછી એ જ backtest ફરી (cache હોવાથી 0 Dhan call).`);
  return L.join('\n') + '\n';
}

function main() {
  const a = process.argv.slice(2); const i = a.indexOf('--date');
  const date = i >= 0 ? a[i + 1] : new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const out = path.join(ROOT, 'reports', `phase-4-${date}.md`);
  if (fs.existsSync(out)) { const bk = path.join(ROOT, 'backups', `phase-4_${date}`); fs.mkdirSync(bk, { recursive: true }); fs.copyFileSync(out, path.join(bk, `phase-4-${date}.md`)); }
  fs.writeFileSync(out, build(date));
  console.log(`wrote ${out}`);
}
module.exports = { build };
if (require.main === module) main();
