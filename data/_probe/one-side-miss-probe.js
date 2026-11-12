const path=require('path');const ROOT='C:/Users/Admin/Downloads/Expiry-Friday-5x';
const {loadRows,membershipFor}=require(ROOT+'/tools/one-side-backtest');const {replay}=require(ROOT+'/tools/stock-weekly-replay');
const cm=require(ROOT+'/ema-scanner/config.js');const raw=p=>JSON.parse(require('fs').readFileSync(ROOT+'/'+p,'utf8'));
const cfg=cm.validate(cm.applyOptionSystem(raw('config/ema-scanner.json'),raw('config/option-system.json')).raw);
const calendar=require(ROOT+'/market-calendar.js').create(raw('config/market-holidays.json'));
const sym=process.argv[2], days=process.argv.slice(3);
const {rows}=loadRows(sym);const e={};for(const d of days){const m=membershipFor(d);e[d]={asOf:new Date(Date.parse(d+'T09:00:00+05:30')).toISOString(),eligible:m.symbols.has(sym),banned:m.banned?m.banned.has(sym):false,basis:m.basis}}
console.log(JSON.stringify(e));
const p=replay({days,symbols:{[sym]:{rows,eligibilityByDay:e,provenance:{vendor:'dhan',kind:'OFFICIAL_1M'}}},config:cfg,projectRoot:ROOT,calendar,includeDecisions:true});
const c={};p.decisions.forEach(d=>{const k=d.day+' '+(d.reasons||[]).join('|').slice(0,80);c[k]=(c[k]||0)+1});console.log(c);
