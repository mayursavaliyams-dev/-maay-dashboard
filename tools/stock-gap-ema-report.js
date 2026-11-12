'use strict';

/** Pure presentation of precomputed historical facts. No I/O or live controls.
 * view: { generatedAt, days, status, unitLabel, baseline:{label,signals},
 *   arms:[{id,label,candidateCount,matchedBaselineCount,
 *     lead:{earlier,same,later,medianMinutes},
 *     cohorts:{candidateOnly,baselineOnly,neither,ineligible,total},
 *     stockReturns:{9:{meanDirectionalPct,samples},18:{meanDirectionalPct,samples}},
 *     paired18:{samples,candidateMeanPct,baselineMeanPct}}],
 *   crossArm:{samples,earlier,equal,later,medianMinutes},
 *   diagnostics:{eligibilityLateDays,coverageText,missingText},
 *   sources:[{path,sha256}],notes:[] }
 * Signed lead = baseline decision minus candidate decision. Positive = earlier.
 * paired18 contains exactly the same measured cohort for both alternatives.
 */
const MISSING = 'ડેટા મળ્યો નથી';
const finite = x => typeof x === 'number' && Number.isFinite(x);
const validCount = x => Number.isInteger(x) && x >= 0;
const esc = x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = x => esc(x).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
const count = x => validCount(x) ? x.toLocaleString('en-IN') : MISSING;
const timingCount = (x, pairs) => validCount(pairs) && validCount(x) && x <= pairs ? count(x) : MISSING;
const pct = (x, samples) => validCount(samples) && samples > 0 && finite(x) ? `${x > 0 ? '+' : ''}${x.toFixed(3)}%` : MISSING;
const lead = (x, pairs) => validCount(pairs) && pairs > 0 && finite(x) ? `${x > 0 ? '+' : ''}${x.toFixed(1)} મિનિટ` : MISSING;
const timestamp = x => {
  const d = new Date(x);
  return x && Number.isFinite(d.getTime()) ? d.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour12: false }) + ' IST' : MISSING;
};
const table = (head, rows) => '<div class="table-scroll" tabindex="0"><table><thead><tr>' + head.map(x => '<th scope="col">' + esc(x) + '</th>').join('') + '</tr></thead><tbody>' + rows.map(row => '<tr>' + row.map(x => '<td>' + esc(x) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>';
const mdTable = (head, rows) => ['| ' + head.map(md).join(' | ') + ' |', '| ' + head.map(() => '---').join(' | ') + ' |', ...rows.map(row => '| ' + row.map(md).join(' | ') + ' |')].join('\n');

function renderReport(view) {
  if (!view || typeof view !== 'object' || !Array.isArray(view.arms) || view.arms.length !== 2) throw new TypeError('Two precomputed GAP/EMA comparison arms required');
  const arms = view.arms.map((a, i) => {
    if (!a || typeof a !== 'object') throw new TypeError('Invalid comparison arm');
    return { ...a, label: a.label || (i === 0 ? 'GAP + EMA9/21' : 'GAP + EMA5/13'), lead: a.lead || {}, cohorts: a.cohorts || {}, stockReturns: a.stockReturns || {}, paired18: a.paired18 || {} };
  });
  const days = Array.isArray(view.days) ? view.days : [];
  const range = days.length ? days[0] + ' → ' + days.at(-1) : MISSING;
  const baseline = view.baseline || {}, diagnostics = view.diagnostics || {};
  const baselineLabel = baseline.label || 'EMA9/21 + SuperTrend10/2';
  const sources = Array.isArray(view.sources) ? view.sources : [];
  const notes = Array.isArray(view.notes) ? view.notes : [];
  const lateDays = Array.isArray(diagnostics.eligibilityLateDays) ? diagnostics.eligibilityLateDays : [];
  const when = timestamp(view.generatedAt), status = view.status || 'ચકાસવાનું બાકી';
  const cross = view.crossArm || {};
  const crossKnown = validCount(cross.samples) && cross.samples > 0 && [cross.earlier, cross.equal, cross.later].every(validCount) && cross.earlier + cross.equal + cross.later === cross.samples && finite(cross.medianMinutes);
  const crossText = crossKnown
    ? `સીધી 5/13 vs 9/21 સરખામણી — એ જ ${count(cross.samples)} Stock × session: 5/13 વહેલું ${count(cross.earlier)}, સમાન ${count(cross.equal)}, મોડું ${count(cross.later)}; મધ્યમ સમયલાભ ${lead(cross.medianMinutes, cross.samples)}. આ સમાન નમૂનાની સરખામણી છે; Baseline સામેની medians અલગ નમૂના પર છે.`
    : `સીધી 5/13 vs 9/21 સરખામણી — સમાન Stock × sessionના માપ: ${MISSING}.`;
  const comparisonHeaders = ['નિયમ', 'Candidate', 'Baseline સાથે જોડાયેલા', 'વહેલા / સમાન / મોડા', 'મધ્યમ સમયનો ફરક'];
  const comparisonRows = arms.map(a => [a.label, count(a.candidateCount), count(a.matchedBaselineCount), [a.lead.earlier, a.lead.same, a.lead.later].map(x => timingCount(x, a.matchedBaselineCount)).join(' / '), lead(a.lead.medianMinutes, a.matchedBaselineCount)]);
  const separateHeaders = ['નિયમ', 'ફક્ત Candidate', 'ફક્ત Baseline', 'બંનેમાં signal નહીં', 'બાકાત (INELIGIBLE)', 'કુલ Stock × session'];
  const separateRows = arms.map(a => {
    const pieces = [a.candidateCount, a.cohorts.baselineOnly, a.cohorts.neither, a.cohorts.ineligible];
    const calculated = pieces.every(validCount) ? pieces.reduce((sum, value) => sum + value, 0) : null;
    const total = a.cohorts.total === undefined || a.cohorts.total === calculated ? calculated : null;
    return [a.label, count(a.cohorts.candidateOnly), count(a.cohorts.baselineOnly), count(a.cohorts.neither), count(a.cohorts.ineligible), count(total)];
  });
  const returnHeaders = ['નિયમ', '+9m stock ફેરફાર', 'માપેલા નમૂના', '+18m stock ફેરફાર', 'માપેલા નમૂના'];
  const returnRows = arms.map(a => {
    const nine = a.stockReturns[9] || {}, eighteen = a.stockReturns[18] || {};
    return [a.label, pct(nine.meanDirectionalPct, nine.samples), count(nine.samples), pct(eighteen.meanDirectionalPct, eighteen.samples), count(eighteen.samples)];
  });
  const pairedHeaders = ['નિયમ', 'એ જ જોડાયેલા નમૂના', 'Candidate: +18m', 'Baseline: +18m'];
  const pairedRows = arms.map(a => {
    const p = a.paired18, pairedKnown = finite(p.candidateMeanPct) && finite(p.baselineMeanPct);
    return [a.label, count(p.samples), pairedKnown ? pct(p.candidateMeanPct, p.samples) : MISSING, pairedKnown ? pct(p.baselineMeanPct, p.samples) : MISSING];
  });
  const diagram = 'Raw gap ≥ +0.5% + બંધ 3m candle પર EMA UP\n  → CALL અભ્યાસ · સૌથી વહેલી સૈદ્ધાંતિક પુષ્ટિ 09:18 પછી\n\nRaw gap ≤ −0.5% + બંધ 3m candle પર EMA DOWN\n  → PUT અભ્યાસ · નીચેનો stock ફેરફાર હકારાત્મક ગણાય\n\nGap અને EMA વિરુદ્ધ / ખૂટતો data / eligibility અજાણી\n  → WAIT\n\nINFO_ONLY observation → ખરેખર entry માટે હાલનો 09:30 gate યથાવત્';
  const rules = 'પુષ્ટિ: બંધ ભાવ opening અને fast EMAની યોગ્ય બાજુ; બંને EMAની ઢાળ એ જ દિશામાં. Extension > 2×ATR10 અથવા સત્રની ચાલ > 4% → WAIT.';
  const limitations = [
    'Raw opening gapનો નિશ્ચિત threshold 0.5% છે. ફક્ત બંધ થયેલા 3-minute candlesનો અભ્યાસ છે.',
    'જૂનું SuperTrend + EMA observation સાત 3m candles સુધી રાહ જુએ છે: આશરે 09:36 પછી. વહેલી candidate confirmationમાં openingની શરતો પણ ઓછી છે; આખો સમયલાભ ફક્ત EMA બદલવાથી થયો એવો દાવો નથી.',
    'Timingની ગણતરી ફક્ત જોડાયેલા Candidate અને Baseline પર છે. + મિનિટ = Candidate વહેલું, − મિનિટ = મોડું. Baseline સાથે ન જોડાયેલો signal “વહેલો” ગણાતો નથી.',
    'Stock directional returnમાં UP માટે ભાવનો વધારો અને DOWN માટે ભાવનો ઘટાડો હકારાત્મક ગણાય. આ CALL/PUT premium, option P&L, profit કે જીતવાની સંભાવના નથી.',
    'Corporate actionsથી raw gap બદલાઈ શકે; corporate-action adjustment ચકાસાયેલ નથી.',
    'Eligibility snapshots ત્રણ દિવસ મોડાં મળ્યાં હતાં; snapshot ઉપલબ્ધ ન હોય તે પહેલાં live entry યોગ્ય હતી એવો પુરાવો નથી.',
    'આ પાંચ sessionsનો exploratory અભ્યાસ છે; અલગ અજમાવ્યા વગરના data પરનું out-of-sample પરિણામ નથી. એકબીજા સાથે overlap થતા નમૂના સ્વતંત્ર trades નથી.'
  ];
  const coverage = diagnostics.coverageText || MISSING, missing = diagnostics.missingText || MISSING;
  const markdown = [
    '# GAP + EMA — વહેલો signal અભ્યાસ', '', `સમય: ${md(when)} · ${md(range)} · **${md(status)}**`,
    '', '**INFO_ONLY · actual entry 09:30 પહેલાં નહીં · option P&L: ડેટા મળ્યો નથી**',
    '', `Baseline: ${md(baselineLabel)} · Signals: ${count(baseline.signals)} · ગણતરીનું એકમ: ${md(view.unitLabel || 'Stock × session')}`,
    '', '## કયો નિયમ કેટલો વહેલો?', '', mdTable(comparisonHeaders, comparisonRows),
    '', '+ મિનિટ = Candidate વહેલું; − = મોડું. ફક્ત જોડાયેલા signalsની સરખામણી.',
    '', crossText,
    '', mdTable(separateHeaders, separateRows),
    '', 'કુલ = Candidate (જોડાયેલા + ફક્ત Candidate) + ફક્ત Baseline + બંનેમાં signal નહીં + બાકાત. બાકાત Stock × session અલગ બતાવ્યાં છે.',
    'બાકાતમાં gap 0.5%થી નાનું, eligibility અયોગ્ય/અજાણી અને જરૂરી સમયસર data ન મળ્યો હોય તેવા cases સામેલ છે.',
    '', '## પછી stockમાં શું થયું?', '', mdTable(returnHeaders, returnRows),
    '', 'દિશા પ્રમાણે stock ભાવનો સરેરાશ ફેરફાર; અલગ સમયના નમૂના અલગ બતાવ્યા છે.',
    '', '**એ જ જોડાયેલા નમૂના પર +18m સરખામણી:**', '', mdTable(pairedHeaders, pairedRows),
    '', '## જો આવું થાય તો…', '', '```text', diagram, '```',
    '', rules,
    '', '## મર્યાદા અને data', '', ...limitations.map(x => '- ' + md(x)),
    '', `Coverage: ${md(coverage)}`, `Missing: ${md(missing)}`, `મોડા eligibility snapshots: ${md(lateDays.length ? lateDays.join(', ') : MISSING)}`,
    ...notes.map(x => '- ' + md(x)),
    '', '## Sources', '', ...sources.map(x => '- ' + md(x.path || MISSING) + ' — SHA256 ' + md(x.sha256 || MISSING)),
    '', '**આગળનું પગલું:** સમયલાભ અને stock outcome બંને તપાસો; corporate actions તથા સમયસર eligibility ચકાસીને અલગ sessions પર ફરી પરીક્ષણ કરો. હાલના live signal/order નિયમો બદલાયા નથી.', ''
  ].join('\n');
  const html = `<!doctype html><html lang="gu"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GAP + EMA — Stock અભ્યાસ</title><style>
  :root{color-scheme:light;--ink:#173048;--muted:#50677a;--teal:#087f82;--line:#d8e4eb}*{box-sizing:border-box}body{margin:0;background:#eef4f7;color:var(--ink);font:16px/1.65 "Nirmala UI",system-ui,sans-serif}main{max-width:1220px;margin:auto;padding:28px}nav{display:flex;flex-wrap:wrap;gap:9px;margin-bottom:22px}nav a,button{font:inherit;padding:7px 13px;border:1px solid #9eb6c5;background:#fff;color:#174b67;border-radius:8px;text-decoration:none;cursor:pointer}a:focus-visible,button:focus-visible,.table-scroll:focus-visible{outline:3px solid #e29319;outline-offset:2px}.hero{border-top:5px solid var(--teal);background:#fff;padding:25px;border-radius:14px;box-shadow:0 7px 22px #1730480a}.eyebrow{font-size:12px;font-weight:800;letter-spacing:.13em;color:var(--teal)}h1{font-size:clamp(25px,4vw,38px);line-height:1.3;margin:10px 0}h2{font-size:21px;margin:0 0 12px}p{margin:8px 0}.muted,small{color:var(--muted)}.pills{display:flex;flex-wrap:wrap;gap:7px;margin-top:17px}.pill{padding:4px 10px;border-radius:20px;background:#edf7f6;color:#176362;font-size:13px;font-weight:700}.pill.caution{background:#fff3dc;color:#7b510c}section{background:white;border:1px solid var(--line);border-radius:12px;padding:22px;margin-top:18px}.table-scroll{max-width:100%;overflow-x:auto}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:left;vertical-align:top;padding:12px 11px;border-bottom:1px solid var(--line);white-space:nowrap}th{font-size:13px;color:#4c6476;background:#f3f7fa}tbody tr:last-child td{border-bottom:none}td:first-child{font-weight:700}.hint{border-left:3px solid var(--teal);padding:8px 13px;background:#f0f8f7;font-size:14px}.subhead{font-weight:800;margin:24px 0 9px}.diagram{background:#102f42;color:#edf9fd;border-radius:10px;padding:20px;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;line-height:1.85}.next{border-left:5px solid var(--teal)}details{margin-top:18px;background:white;border:1px solid var(--line);padding:18px 22px;border-radius:12px}summary{cursor:pointer;font-weight:800}li{margin:10px 0}.source{overflow-wrap:anywhere;font:13px/1.6 ui-monospace,monospace}.source li{word-break:break-word}.meta{overflow-wrap:anywhere}footer{padding:18px 4px;font-size:13px;color:var(--muted)}@media(max-width:600px){main{padding:12px}.hero,section,details{padding:16px}nav a,button{font-size:14px}th,td{padding:10px 9px}h2{font-size:19px}.diagram{padding:15px}}@media print{nav{display:none}body{background:white;font-size:11px}main{max-width:none;padding:0}.hero,section,details{box-shadow:none;padding:12px;margin-top:10px}section,.hero{break-inside:avoid}.table-scroll{overflow:visible}th,td{white-space:normal;padding:6px}details{display:block}details>summary{display:none}.diagram{background:white;color:#173048;border:1px solid #9eb6c5}h1{font-size:24px}h2{font-size:17px}}
  .source-print-note{display:none}@media print{.source{display:none}.source-print-note{display:block}}
  </style></head><body><main><nav aria-label="Report actions"><a href="/stock-weekly-backtest.html">Stock Backtest</a><a href="/stock-paper.html">Stock Paper</a><a href="/stock-gap-ema-study.md" download>Download Markdown</a><button type="button" onclick="document.querySelectorAll('details').forEach(d=>d.open=true);window.print()">Print / PDF</button></nav>
  <header class="hero"><div class="eyebrow">HISTORICAL · EXPLORATORY · INFO_ONLY</div><h1>GAP + EMA<br>વહેલો signal કેટલો ઉપયોગી?</h1><p class="muted">${esc(range)} · ${esc(when)} · ${esc(status)}</p><div class="pills"><span class="pill">Raw gap ≥ 0.5%</span><span class="pill">બંધ 3m candle</span><span class="pill caution">Entry gate: 09:30 યથાવત્</span><span class="pill caution">Option P&amp;L: ડેટા મળ્યો નથી</span></div></header>
  <section><h2>કયો નિયમ કેટલો વહેલો?</h2><p class="muted">Baseline: ${esc(baselineLabel)} · Signals: ${esc(count(baseline.signals))} · એકમ: ${esc(view.unitLabel || 'Stock × session')}</p>${table(comparisonHeaders, comparisonRows)}<p class="hint">+ મિનિટ = Candidate વહેલું · − મિનિટ = મોડું. સમયનો ફરક ફક્ત જોડાયેલા signals પર છે.</p><p class="hint">${esc(crossText)}</p><p class="subhead">ન જોડાયેલા અને બાકાત observations અલગ રાખ્યાં છે</p>${table(separateHeaders, separateRows)}<p class="muted">કુલ = Candidate (જોડાયેલા + ફક્ત Candidate) + ફક્ત Baseline + બંનેમાં signal નહીં + બાકાત. બાકાતમાં gap 0.5%થી નાનું, eligibility અયોગ્ય/અજાણી અને જરૂરી સમયસર data ન મળ્યો હોય તેવા cases સામેલ છે.</p></section>
  <section><h2>પછી stockમાં શું થયું?</h2>${table(returnHeaders, returnRows)}<p class="muted">દિશા પ્રમાણે stock ભાવનો સરેરાશ ફેરફાર. +9m અને +18mના માપેલા નમૂના અલગ છે.</p><p class="subhead">એ જ જોડાયેલા નમૂના પર +18m સરખામણી</p>${table(pairedHeaders, pairedRows)}<p class="hint">આ stockનો ફેરફાર છે; CALL/PUT premium, profit કે જીતવાની સંભાવના નથી.</p></section>
  <section><h2>જો આવું થાય તો…</h2><pre class="diagram">${esc(diagram)}</pre><p class="hint">${esc(rules)}</p><p class="muted">વહેલી theoretical observation 09:18 પછી છે. હાલના actual entry/risk નિયમો બદલાતા નથી.</p></section>
  <details><summary>મર્યાદા, coverage અને sources</summary><ul>${limitations.map(x => '<li>' + esc(x) + '</li>').join('')}</ul><p class="meta"><strong>Coverage:</strong> ${esc(coverage)}</p><p class="meta"><strong>Missing:</strong> ${esc(missing)}</p><p class="meta"><strong>મોડા eligibility snapshots:</strong> ${esc(lateDays.length ? lateDays.join(', ') : MISSING)}</p>${notes.length ? '<ul>' + notes.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : ''}<p class="source-print-note">સંપૂર્ણ source paths અને SHA256 hashes Download Markdownમાં છે.</p><ul class="source">${sources.length ? sources.map(x => '<li>' + esc(x.path || MISSING) + '<br>SHA256 ' + esc(x.sha256 || MISSING) + '</li>').join('') : '<li>' + MISSING + '</li>'}</ul></details>
  <section class="next"><h2>આગળનું પગલું</h2><p>સમયલાભ અને stock outcome બંને તપાસો. Corporate actions તથા સમયસર eligibility ચકાસીને અલગ sessions પર ફરી પરીક્ષણ કરો.</p></section><footer>આ ઐતિહાસિક અભ્યાસ છે. Live signal, order, schedule અથવા strategyમાં ફેરફાર નથી.</footer></main></body></html>`;
  return { html, markdown };
}

module.exports = { renderReport };
