'use strict';
/* Offline rebuild; reads existing local evidence. No network or runtime data writes.
 * node tools/stock-learning.js [--out <directory>]
 */
const fs = require('fs');
const path = require('path');
const { loadLearning } = require('../stock-learning-store');
const { weights } = require('../stock-learning-context');

function markdown(result) {
  const o = result.report.official, f = result.report.forward3m;
  const s = o.diagnostic.summary, strict = o.strict3m.summary;
  const val = x => x === null || x === undefined ? 'ડેટા મળ્યો નથી' : typeof x === 'number' ? String(Math.round(x * 100) / 100) : String(x);
  return `# Stock-option + NIFTY learning\n\nતૈયાર: ${result.asOf}\n\n` +
    `આ botનું સ્થાનિક, ડેટા આધારિત learning report છે. Trading parameters આપમેળે બદલાતા નથી.\n\n` +
    `| ભાગ | પરિણામ |\n|---|---|\n` +
    `| Stock-option retrospective observations | ${s.n} |\n` +
    `| પૂર્ણ trading sessions | ${(s.days || []).join(', ') || 'ડેટા મળ્યો નથી'} |\n` +
    `| Simulated costed PF | ${val(s.pf)} |\n` +
    `| ચકાસેલી 3-minute costed observations | ${strict.n} |\n` +
    `| નવી frozen 3-minute FINAL-close observations | ${f.summary.n} |\n` +
    `| NIFTY context સાથે પૂર્ણ observations | ${f.withNiftyContext} |\n` +
    `| Auto-applied trading changes | 0 |\n\n` +
    `PF એટલે simulated નફો ÷ નુકસાન. આ પસંદ કરેલા alerts વારંવાર overlap થાય છે; independent trades અથવા portfolio return નથી. જૂના scorecardમાં measured expiry સચવાયેલી નથી, એટલે intended contractવાળા પરિણામો diagnostic માત્ર છે.\n\n` +
    `## Bot શું સચવે અને શીખે છે\n\n` +
    `- F&O eligibility, stock, CALL/PUT, strike, expiry, decision time અને confirmed timeframe અલગ ઓળખ સાથે.\n` +
    `- Rule/score પ્રમાણે પરિણામ; ભવિષ્યનાં maxMult/exit જેવા આંકડા માત્ર outcomeમાં, entry featuresમાં નહીં.\n` +
    `- 3-minute completed observationsમાં runScore, trend, VWAP, volume અને NIFTY context પ્રમાણે અલગ ગણતરી.\n` +
    `- Missing/unfinished/index observations stock trainingમાં ગણાતાં નથી; n < 30 પર ટકાવારી બતાવાતી નથી.\n\n` +
    `## NIFTY context\n\n` +
    `Stock contribution ≈ starting NIFTY × weight% × same-window stock return% ÷ 10000.\n\n` +
    `Source: [NSE Indices factsheet](${weights.source}), weights 30-Sep-2026, verified 15-Oct-2026. ફક્ત top 10 stocks / 52.27% weight ઉપલબ્ધ છે. બાકીના stocksને 0% ચાલ માનવામાં આવતાં નથી. આથી subtotal અંદાજિત છે; NIFTYની આગાહી નથી. Historical alertsમાં આજની જાણકારી પાછી નાખવામાં આવતી નથી.\n\n` +
    `## હાલનો નિર્ણય\n\n` +
    `Validated trading model તૈયાર: ${o.trainingReady === true ? 'હા' : 'ના'}. પૂરતા ચકાસેલા 3-minute trades, જુદા પૂર્ણ દિવસો અને અગાઉ ન જોયેલા આગળના દિવસો પર પરીક્ષણ બાકી છે. 200 overlapping alerts મળવા માત્રથી trading rules બદલાતા નથી.\n\n` +
    `Live integration માટે code તૈયાર છે; આ report બનાવવાથી running bot restart થતો નથી. Forward logging નવી code version load થયા પછી શરૂ થશે.\n\n` +
    `આગળનું પગલું: વધુ પૂર્ણ દિવસોનું 3-minute evidence અને actual option execution/cost data ભેગું કરવું; અલગ રાખેલા આગળના દિવસો પર ચકાસ્યા પછી જ rules બદલવાનો પ્રસ્તાવ.\n`;
}

function run(argv = process.argv.slice(2)) {
  if (argv.length && (argv[0] !== '--out' || argv.length !== 2)) throw new Error('usage: node tools/stock-learning.js [--out directory]');
  const out = path.resolve(argv[1] || path.join(__dirname, '..', 'outputs', 'stock-learning'));
  // Research artifacts must never replace bot-owned ledgers/configuration.
  const root = path.resolve(__dirname, '..');
  for (const dir of ['data', 'data-s3', 'bt-data', 'config']) {
    const protectedRoot = path.join(root, dir), relative = path.relative(protectedRoot, out);
    if (relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) throw new Error('output must not be a runtime/config/data directory');
  }
  const result = loadLearning();
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ ...result, records: undefined }, null, 2) + '\n');
  fs.writeFileSync(path.join(out, 'records.jsonl'), [...result.records.official, ...result.records.forward3m].map(r => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(path.join(out, 'LEARNING.md'), markdown(result));
  console.log(JSON.stringify({ out, official: result.report.official.diagnostic.summary, strict3m: result.report.official.strict3m.summary.n,
    forward3m: result.report.forward3m.summary.n, warnings: result.report.warnings.length, autoApplied: false }, null, 2));
  return result;
}
if (require.main === module) { try { run(); } catch (e) { console.error(e.message); process.exitCode = 1; } }
module.exports = { run, markdown };
