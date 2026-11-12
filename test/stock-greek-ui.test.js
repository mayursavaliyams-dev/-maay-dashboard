/* Stock Greek UI: pure rendering plus real page drawer flows with fake DOM/fetch.
 * @test:unit @test:failure @test:integration @test:regression @test:performance @test:memory-leak @test:rollback
 * No provider calls, production writes, browser settings or model calculations.
 */
'use strict';
const assert=require('assert'),fs=require('fs'),path=require('path'),vm=require('vm');
const ROOT=path.join(__dirname,'..'),PAGE=fs.readFileSync(path.join(ROOT,'public/option-chains.html'),'utf8');
const V=require(path.join(ROOT,'public/js/stock-option-greeks-view.js'));
let checks=0; const ok=(c,m)=>{checks++;assert.ok(c,m)},eq=(a,b,m)=>{checks++;assert.deepStrictEqual(a,b,m)};
const fields=['delta','gamma','theta','vega'],t=Date.parse('2026-11-06T04:00:02Z');
function fixture(provider='dhan') { return {ok:true,symbol:'RELIANCE',at:t-2000,spot:100,expiry:'2026-11-24',atmStrike:100,maxPain:100,
 greeksEvidence:{version:1,origin:'BROKER_SUPPLIED',provider,modelFallback:false,receivedAt:t,receivedAtBasis:'LOCAL_ADAPTER_RESPONSE_PROCESSING',providerAt:null},
 strikes:[{k:100,ce:{delta:0,gamma:0.0000000123,theta:-2.56789123,vega:12.34,greekSources:Object.fromEntries(fields.map(k=>[k,'broker']))},pe:{delta:-0.5,gamma:0,theta:0,vega:null,greekSources:{delta:'broker',gamma:'broker',theta:'broker',vega:null}}}],reads:[]}; }
function cell(html,name){return (html.match(new RegExp('<td data-greek="'+name+'"[^>]*>[\\s\\S]*?<\\/td>'))||[])[0]||''}
function view(c=fixture(),lang='en'){return V.render(c,lang)}
function controller(page=PAGE){
 const elements=new Map();let mounts=0,destroys=0;const calls=[],pending=[];
 const $=id=>{if(!elements.has(id))elements.set(id,{hidden:true,textContent:'',href:'',innerHTML:'',insertAdjacentHTML(_where,s){this.innerHTML+=s;}});return elements.get(id)};
 const chart={mount(){mounts++;return{destroy(){destroys++;}}}};
 const fetch=(url,opts)=>{calls.push({url,opts});if(url.startsWith('/api/stock-news/history'))return Promise.resolve({ok:true,json:async()=>({ok:true,rows:[],count:0,days:60})});return new Promise((resolve,reject)=>pending.push({url,resolve,reject}));};
 const context={document:{getElementById:$},window:{agStockGreeks:V,AGChart:chart},AGChart:chart,localStorage:{getItem:()=>null},fetch,console,URLSearchParams,setInterval:()=>{throw Error('unexpected timer')},clearInterval(){}};
 const src=page.match(/<script>\s*([\s\S]*?)<\/script>/)[1];const stop=src.indexOf("  $('head').addEventListener");assert(stop>0);
 vm.runInNewContext(src.slice(0,stop)+'\nthis.api={openChain,closeChain,setLanguage:(v)=>{OPT.lang=v;}};',context);
 return {...context.api,$,calls,pending,stats:()=>({mounts,destroys}),resolve(i,data){pending[i].resolve({json:async()=>data})}};
}
async function main(){
 const h=view();eq((h.match(/data-greek=/g)||[]).length,8,'eight cells');eq((h.match(/data-source="broker"/g)||[]).length,7,'available broker fields');
 ok(cell(h,'ce-delta').includes('>0</td>'),'zero kept');ok(cell(h,'ce-gamma').includes('1.23000e-8'),'tiny gamma not rounded to zero');ok(cell(h,'ce-theta').includes('>-2.5678912</td>'),'signed theta');ok(cell(h,'ce-theta').includes('-2.56789123'),'exact raw precision in title');ok(cell(h,'pe-vega').includes('>—</td>'),'missing not zero');
 for(const x of [null,undefined,'',' ',false,true,[],{},'0','1e-4',NaN,Infinity,-Infinity]){eq(V.format(x),'—','invalid format');for(const k of fields){const c=fixture();c.strikes[0].ce[k]=x;const s=cell(view(c),'ce-'+k);ok(s.includes('data-source="unknown"')&&s.includes('>—</td>'),'invalid Greek stays unknown');}}
 for(const n of [0,-0,1,-1,1e-100,-1e-100,1e100,Number.MIN_VALUE,-Number.MIN_VALUE,Number.MAX_VALUE]){const str=V.format(n);ok(str!=='—','valid number retained');if(n!==0)ok(!/^[-+]?0(?:\.0+)?$/.test(str),'nonzero never zero');}
 for(const provider of ['dhan','upstox']){const c=fixture(provider),s=view(c);ok(s.includes(provider==='dhan'?'Dhan':'Upstox'),'provider present');ok(s.includes('06 Nov 2026, 09:30:02 IST'),'date/time/IST receipt');ok(s.includes('Provider Greek observation time</b>Unknown'),'source timestamp unavailable');ok(!s.includes('09:30:00'),'request time never substituted');}
 for(const evidence of [undefined,null,{},[],{version:2},{...fixture().greeksEvidence,provider:'elsewhere'},{...fixture().greeksEvidence,origin:'UNVERIFIED_CHAIN'},{...fixture().greeksEvidence,modelFallback:null},{...fixture().greeksEvidence,version:'1'}]){const c=fixture();c.greeksEvidence=evidence;const s=view(c);eq((s.match(/data-source="broker"/g)||[]).length,0,'bad/unknown metadata cannot label broker');ok(cell(s,'ce-delta').includes('0'),'value retained explicitly unverified');ok(s.includes('Source unverified')||s.includes('Provenance not recorded'),'unknown status shown');}
 for(const marker of [{modelFallback:true},{unresolved:true},{origin:'MODEL'},{origin:'MODELED'},{origin:'BSM'},{origin:'UNAVAILABLE'}])for(const target of ['evidence','chain','leg']){const c=fixture();Object.assign(target==='evidence'?c.greeksEvidence:target==='chain'?c:c.strikes[0].ce,marker);const s=view(c);for(const k of fields)ok(cell(s,'ce-'+k).includes('>—</td>'),'explicit modeled/unresolved leg hidden');}
 for(const source of [null,undefined,'feed','BROKER',true,'<img src=x onerror=evil()>']){const c=fixture();c.strikes[0].ce.greekSources.delta=source;const s=cell(view(c),'ce-delta');ok(s.includes('data-source="unverified"')&&s.includes(' ?</span>'),'per-field marker required');}
 for(const marker of ['model','MODEL','Modeled','BSM','unresolved']){const c=fixture();c.strikes[0].ce.greekSources.delta=marker;const s=cell(view(c),'ce-delta');ok(s.includes('data-source="unknown"')&&s.includes('>—</td>'),'explicit per-field model hidden');}
 for(const time of [undefined,null,'2026-11-06T04:00:02Z',String(t),0,-1,NaN,Infinity,9e15,true,[],{}]){eq(V.receipt(time),null,'invalid receipt');const c=fixture();c.greeksEvidence.receivedAt=time;ok(view(c).includes('Received locally (response processing)</b>Unknown'),'invalid receipt no request fallback');}
 for(const basis of [null,undefined,'QUOTE_TIME','SWEEP_REQUEST_START']){const c=fixture();c.greeksEvidence.receivedAtBasis=basis;ok(!view(c).includes('09:30:02'),'receipt basis required');}
 {const c=fixture();c.greeksEvidence.providerAt=t+10000;ok(view(c).includes('Provider Greek observation time</b>Unknown'),'uncontracted provider time not trusted');}
 {const c=fixture();c.greeksEvidence.provider='<img src=x onerror=evil()>',c.strikes[0].k='<img src=x>',c.strikes[0].ce.delta='<script>evil()</script>';const s=view(c);ok(!/<img|<script|onerror=/.test(s),'no HTML injection');}
 for(const lang of ['en','gu']){const s=view(fixture(),lang);for(const name of ['Delta','Gamma','Theta','Vega'])ok(s.includes(name),'labels '+lang);ok(s.includes('IST'),'time zone '+lang);ok(s.includes(lang==='gu'?'ડેટા મળ્યો નથી':'Data unavailable'),'missing label '+lang);ok(s.includes(lang==='gu'?'રૂપાંતર':'conversion'),'no scaling claim '+lang);}
 for(const c of [null,undefined,{},[],{strikes:[]},{strikes:null},{strikes:[null,1,[],{}]}]){const s=V.render(c);ok(s.includes('Provenance not recorded'),'legacy unknown');ok(!s.includes('data-source="broker"'),'legacy not labelled broker');}
 {const c=fixture();delete c.greeksEvidence;for(const l of [c.strikes[0].ce,c.strikes[0].pe])for(const k of [...fields,'greekSources'])delete l[k];const s=view(c);eq((s.match(/data-source="unknown"/g)||[]).length,8,'old runtime eight unknowns');ok(s.includes('Older archives and older running versions'),'legacy reason');}
 {const SO=require('../stock-options'),T=require('../stock-option-table');const raw={ok:true,source:'dhan',receivedAt:t,expiry:'2026-11-24',rows:[{strike_price:100,underlying_spot_price:100,call_options:{market_data:{ltp:5},option_greeks:{delta:0,gamma:1.23e-8,theta:-2,vega:3}},put_options:{market_data:{ltp:4},option_greeks:{delta:-.5,gamma:0,theta:0,vega:null}}}]};const c=T.chainOf(SO.buildRecord('RELIANCE',raw,null,{now:t-2000}));const s=view(c);eq((s.match(/data-source="broker"/g)||[]).length,7,'actual backend to UI contract');ok(s.includes('1.23000e-8'),'actual backend tiny gamma');}
 // @test:integration @test:regression actual inline drawer: fake DOM and held synthetic GET only.
 {const d=controller();const p=d.openChain('RELIANCE');d.resolve(0,fixture());await p;ok(!d.$('detail').hidden,'drawer opens');ok(d.$('dbody').innerHTML.includes('stock-greeks'),'integrated Greek panel');ok(d.$('dbody').innerHTML.includes('id="hist"'),'history kept');eq(d.calls.length,2,'only original chain/history GETs');d.closeChain();ok(d.$('detail').hidden&&d.$('scrim').hidden,'close');const p2=d.openChain('TCS');d.resolve(1,{...fixture(),symbol:'TCS'});await p2;eq(d.stats(),{mounts:2,destroys:1},'old chart destroyed once on reopen');eq((d.$('dbody').innerHTML.match(/class="dsec stock-greeks"/g)||[]).length,1,'no duplicate panels');}
 {const d=controller();const a=d.openChain('RELIANCE'),b=d.openChain('TCS');d.resolve(1,{...fixture(),symbol:'TCS',spot:200});await b;const before=d.$('dbody').innerHTML;d.resolve(0,fixture());await a;eq(d.$('dbody').innerHTML,before,'older stock response cannot append Greeks to newer drawer');ok(d.$('dtitle').textContent.startsWith('TCS'),'new title preserved');}
 {const d=controller();const a=d.openChain('RELIANCE');d.closeChain();const before=d.$('dbody').innerHTML;d.resolve(0,fixture());await a;eq(d.$('dbody').innerHTML,before,'closed pending request ignored');ok(d.$('detail').hidden,'not reopened by response');}
 {const d=controller();const a=d.openChain('RELIANCE'),b=d.openChain('TCS');d.resolve(1,fixture());await b;const before=d.$('dwho').textContent;d.pending[0].reject(Error('old error'));await a;eq(d.$('dwho').textContent,before,'old failure ignored');}
 for(const reason of ['NOT_SWEPT','FAILED']){const d=controller();const p=d.openChain('RELIANCE');d.resolve(0,{ok:false,reason});await p;ok(!d.$('dbody').innerHTML.includes('stock-greeks'),'failed chain no invented data');ok(d.$('dbody').innerHTML.includes('id="hist"'),'failure history retained');}
 // @test:performance @test:memory-leak repeated pure rendering makes no persistent DOM/listener/timer state.
 {const c=fixture(),before=JSON.stringify(c),start=Date.now();for(let i=0;i<500;i++)eq(view(c),h,'repeat deterministic');eq(JSON.stringify(c),before,'input unmodified');ok(Date.now()-start<10000,'generous 10s smoke budget for 500 renders');}
 // @test:rollback baseline-compatible old payload; no new I/O or local storage use in the helper.
 const helper=fs.readFileSync(path.join(ROOT,'public/js/stock-option-greeks-view.js'),'utf8');ok(!/\b(fetch|XMLHttpRequest|WebSocket|setInterval|setTimeout|localStorage|sessionStorage)\b/.test(helper),'pure no new I/O or timers');
 ok(PAGE.includes("$('dclose').addEventListener('click', closeChain)")&&PAGE.includes("$('scrim').addEventListener('click', closeChain)")&&PAGE.includes("e.key === 'Escape') closeChain()"),'existing dismissal wiring retained');
 console.log('stock Greek UI: '+checks+' checks passed');
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1});module.exports={controller,fixture,view,main};
