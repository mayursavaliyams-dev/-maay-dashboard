'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const HERE = __dirname, ROOT = path.resolve(HERE,'../../..');
const report = JSON.parse(fs.readFileSync(path.join(HERE,'result.json'),'utf8'));
let checks = 0;
function eq(a,b,msg) { checks++; if (JSON.stringify(a)!==JSON.stringify(b)) throw Error(msg); }
function sha(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
const replays = report.q15.frozenReplays.map(r => ({path:r.path, value:JSON.parse(fs.readFileSync(path.join(ROOT,r.path),'utf8'))}));
eq(sha(path.join(ROOT,replays[0].path)),sha(path.join(ROOT,replays[1].path)),'Duplicate replay bytes');
const rows = replays[0].value.signals;
let up=0, down=0;
for (const r of rows) {
  eq(['UP','DOWN'].includes(r.direction),true,'Direction is defined');
  eq(r.direction,r.snapshot.direction,'Nested direction agrees');
  eq(r.studySide,r.direction==='UP'?'CALL':'PUT','Side corresponds');
  if (r.direction==='UP') up++; else down++;
}
eq([rows.length,up,down],[10629,6053,4576],'Direction counts');
const safe=JSON.parse(fs.readFileSync(path.join(HERE,'safe-live-identifiers.json'),'utf8'));
eq(safe.length>0,true,'Live identifiers exist');
eq([...new Set(safe.map(r=>r.id.split(':')[2]))],['2026-11-09'],'Live date');
eq(safe.some(r=>/^stock-paper-supertrend-ema:WIPRO:2026-11-09:/.test(r.id)),true,'Named stock event exists');
eq(report.q15.additionalIdentifierScan.length,31,'Bounded file scope');
eq(report.q15.additionalIdentifierScan.every(r=>Object.values(r.identifierMatches).every(n=>n===0)),true,'No same-family scan matches');
eq(report.q15.observedDates,['2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06','2026-11-09'],'Discovered dates');
eq(report.q15.earliestEverSignalDate,null,'No earliest-ever claim');
const frozenSources=report.q15.frozenReplays.map(r=>r.path).concat(['stock-paper-alerts.js','alerts.js','liquidity-gate.js','stock-paper-engine.js']);
for(const p of frozenSources) eq(sha(path.join(ROOT,p)),report.sourceCaptures[p].sha256,'Frozen/source bytes unchanged');
const output={status:'PASS',checksPassed:checks,verifiedAt:new Date().toISOString(),providerRequests:0,
  scope:'Q11 whole-row agreement and Q15 retained snapshot/date boundaries. Runtime files may change naturally after capture.',
  artifactHashes:Object.fromEntries(['inspect.py','result.json','safe-live-identifiers.json','REPORT.md','verify.js'].map(p=>[p,sha(path.join(HERE,p))]))};
fs.writeFileSync(path.join(HERE,'verification.json'),JSON.stringify(output,null,2)+'\n');
console.log(JSON.stringify(output,null,2));
