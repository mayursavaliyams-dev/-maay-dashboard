'use strict';
// Offline verification using the inspected pure liquidity function only.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const dir = __dirname, root = path.resolve(dir, '../../..');
const check = require(path.join(root, 'liquidity-gate.js')).check;
let assertions = 0;
function ok(x, message) { assertions++; if (!x) throw Error(message); }
const report = JSON.parse(fs.readFileSync(path.join(dir, 'report.json')));
const lines = fs.readFileSync(path.join(dir, 'candidate-gates.csv'), 'utf8').trim().split(/\r?\n/);
const fields = lines.shift().split(',');
ok(!lines.some(x => x.includes('"')), 'This bounded CSV verifier expects no quoted fields');
const rows = lines.map(l => Object.fromEntries(l.split(',').map((v,i) => [fields[i],v])));
const cfg = { EXEC_MAX_REL_SPREAD:.025, EXEC_MIN_TOP_QTY_MULTIPLE:2,
  EXEC_MAX_QUOTE_AGE_MS:5000, EXEC_LIQUIDITY_BAND_STEPS:12, EXEC_MIN_PREMIUM:1 };
const counts = { book:0, relSpread:0, depth:0, premiumFloor:0, staleness:0, band:0 };
for (const r of rows) {
  const book = Object.fromEntries(['bid','ask','bidQty','askQty'].map(k => [k, Number(r[k])]));
  // Neither historical depthAt nor as-of ATM/strike-step is invented.
  const got = check({book, quantity:Number(r.lot), side:'BUY', cfg,
    quoteAt:null, now:Number(r.entryTarget), strike:null, atmStrike:null, strikeStep:null});
  const verdict = Object.fromEntries(got.checks.map(x => [x.name,x.pass]));
  for (const [k,v] of Object.entries(verdict)) if (!v) counts[k]++;
  for (const [gate,column] of [['book','positiveUncrossedBook'],['relSpread','spreadPass'],['depth','askQtyPass'],['premiumFloor','midPremiumPass']])
    ok(verdict[gate] === (r[column] === 'True'), `${r.signalId}: ${gate} mismatch`);
  ok(!verdict.staleness && !verdict.band && !got.pass, 'Missing evidence cannot pass liquidity');
  ok(r.depthTimestampStatus==='UNKNOWN' && r.connectionStatus==='UNKNOWN', 'Provenance unknown');
  ok(r.certifiedFill==='False', 'No certified fill');
}
ok(rows.length===69, '69 unique entries');
ok(new Set(rows.map(r=>r.signalId)).size===69,'No doubled horizons');
ok(counts.depth===40 && counts.relSpread===0 && counts.premiumFloor===0,'Counts');
ok(counts.staleness===69 && counts.band===69,'Missing-input refusals are diagnostic only');
ok(report.fullGateRejectionCount===null && report.certifiedFills===0,'No historical execution claim');
for (const [file,sha] of Object.entries(report.sources)) {
  const actual=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex');
  ok(actual===sha,`Source changed: ${file}`);
}
const result = {status:'PASS', assertions, rows:rows.length, sourceHashes:Object.keys(report.sources).length,
  pureLiquidityGateFailures:counts,
  limits:'Pure current-source arithmetic verification, not historical runtime, master, risk, raw quote provenance or P&L test. Missing-input gate refusals do not mean quotes were observed stale.'};
fs.writeFileSync(path.join(dir,'verification.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
