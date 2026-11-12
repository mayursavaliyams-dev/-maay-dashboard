'use strict';
// @test:unit @test:integration @test:failure — rendering, fake-browser polling/export, retained stale snapshot.
// Pure builders + fake browser: zero network, production writes or paid calls.
const assert=require('assert'),fs=require('fs'),path=require('path');
const UI=require('../public/js/bot-readiness');
const R=require('../bot-readiness');
const NOW=Date.parse('2026-11-08T04:00:00Z');
const sample=R.build({market:{open:false,status:'CLOSED'},feed:{wanted:0,subscribed:0,withData:0},ami:{enabled:false},openai:{available:true},backfill:{status:'DOWNLOADING',at:NOW-1000000}},NOW);
sample.markdown=R.markdown(sample);
const h=UI.render(sample);
assert(h.includes('ડેટા મળ્યો નથી'));assert(h.includes('STALE_SNAPSHOT'));assert(h.includes('AUTH_NOT_VERIFIED'));assert(h.includes('<td>0</td>'));assert(h.includes('સમય + contract તપાસ'));assert(h.includes('આગળનું પગલું'));
const unsafe=JSON.parse(JSON.stringify(sample));unsafe.summary='<img src=x onerror=alert(1)>';unsafe.coverage[0].source='<script>bad()</script>';
assert(!UI.render(unsafe).includes('<img'));assert(!UI.render(unsafe).includes('<script>'));assert(UI.render(unsafe).includes('&lt;img'));
const html=fs.readFileSync(path.join(__dirname,'../public/bot-readiness.html'),'utf8');
assert(html.includes('lang="gu"'));assert(html.includes('@media(max-width:750px)'));assert(html.includes('@media print'));assert(html.includes('aria-live="polite"'));assert(html.includes('Print / PDF'));
const missing=R.build({market:{open:false,status:'CLOSED'}},NOW);missing.markdown=R.markdown(missing);
const mirror={at:new Date(NOW-601000).toISOString(),generatedAt:new Date(NOW).toISOString(),status:'DOWNLOADING',cursor:1486,total:428370,bars:4986526,failed:0};
const original=JSON.stringify(missing),originalMirror=JSON.stringify(mirror);
const overlaid=UI.withBackfillEvidence(missing,mirror,NOW);
assert.equal(overlaid.backfill.status,'STALE_SNAPSHOT');assert.equal(overlaid.backfill.checkedAt,mirror.at);
assert.equal(overlaid.backfill.stale,true);assert.equal(overlaid.backfill.ageSec,601);assert.equal(overlaid.generatedAt,missing.generatedAt);assert.equal(overlaid.composedAt,new Date(NOW).toISOString());
assert.equal(overlaid.backfill.source,'/stock-paper-backfill-status.json');assert.equal(JSON.stringify(missing),original);assert.equal(JSON.stringify(mirror),originalMirror);
assert(overlaid.markdown.includes('| Backfill tasks | 1486 / 428370 (STALE_SNAPSHOT) |'));
assert(overlaid.markdown.includes('| Backfill bars / failed tasks | 4986526 / 0 |'));assert(overlaid.markdown.includes(mirror.at));assert(overlaid.markdown.includes('Panel composed at'));
assert(!overlaid.markdown.includes('| Backfill tasks | ડેટા મળ્યો નથી'));assert(UI.render(overlaid).includes('4986526 / 0'));assert(UI.render(overlaid).includes(mirror.at));
assert.equal(UI.normalizeBackfill({...mirror,at:new Date(NOW+1000).toISOString()},NOW).status,'UNVERIFIED');
assert.equal(UI.normalizeBackfill({...mirror,at:'invalid'},NOW).checkedAt,null);
assert.equal(UI.normalizeBackfill({...mirror,bars:Infinity,failed:'0'},NOW).bars,null);assert.equal(UI.normalizeBackfill({...mirror,failed:'0'},NOW).failed,null);
assert.strictEqual(UI.withBackfillEvidence(missing,{},NOW),missing);
const elements={};for(const id of ['report','refresh','download','print','connection'])elements[id]={id,disabled:false,innerHTML:'',textContent:'',className:'',events:{},addEventListener(n,fn){this.events[n]=fn;}};
let downloads=[],printed=0,fetches=[],failing=false,intervalCallback=null,cleared=false,blobParts=null;
const doc={hidden:false,getElementById:id=>elements[id],body:{appendChild(){}},createElement:()=>({click(){downloads.push(this.download);},remove(){}})};
const win={
 fetch:async(url,o)=>{fetches.push({url,method:o.method});if(failing)throw Error('offline');return {ok:true,json:async()=>sample};},
 setInterval:fn=>{intervalCallback=fn;return 3;},clearInterval:()=>{cleared=true;},setTimeout:()=>4,clearTimeout(){},addEventListener(){},
 Blob:function(parts){blobParts=parts;},URL:{createObjectURL:()=> 'blob:fixture',revokeObjectURL(){}},print(){printed++;}
};
const settle=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 const instance=UI.start(doc,win);await settle();
 assert.equal(fetches.length,1);assert.deepEqual(fetches[0],{url:'/api/bot-readiness',method:'GET'});assert.equal(elements.download.disabled,false);assert(elements.report.innerHTML.includes('WAIT_MARKET'));
 elements.download.events.click();assert.deepEqual(blobParts,[sample.markdown]);assert.equal(downloads[0],'bot-readiness-2026-11-08.md');
 elements.print.events.click();assert.equal(printed,1);
 doc.hidden=true;intervalCallback();await settle();assert.equal(fetches.length,1);
 failing=true;await instance.refresh();assert(elements.connection.textContent.includes('છેલ્લો સફળ report'));assert(elements.report.innerHTML.includes('WAIT_MARKET'));
 instance.stop();assert(cleared);await instance.refresh();assert.equal(fetches.length,2);
 fetches=[];failing=false;win.Date={now:()=>NOW};
 win.fetch=async(url,o)=>{fetches.push({url,method:o.method});return {ok:true,json:async()=>url==='/api/bot-readiness'?missing:mirror};};
 const composed=UI.start(doc,win);await settle();
 assert.deepEqual(fetches,[{url:'/api/bot-readiness',method:'GET'},{url:'/stock-paper-backfill-status.json',method:'GET'}]);
 assert(elements.report.innerHTML.includes('1486 / 428370'));assert(elements.report.innerHTML.includes('4986526 / 0'));assert(elements.report.innerHTML.includes('STALE_SNAPSHOT'));assert(elements.report.innerHTML.includes(mirror.at));
 elements.download.events.click();assert.deepEqual(blobParts,[overlaid.markdown]);composed.stop();
 fetches=[];win.fetch=async(url,o)=>{fetches.push({url,method:o.method});if(url==='/stock-paper-backfill-status.json')throw Error('offline');return {ok:true,json:async()=>missing};};
 const failedMirror=UI.start(doc,win);await settle();
 assert.equal(fetches.length,2);assert(elements.report.innerHTML.includes('Static checkpoint મળ્યો નથી'));assert(elements.report.innerHTML.includes('UNVERIFIED'));assert(!elements.report.innerHTML.includes('4986526'));
 elements.download.events.click();assert(blobParts[0].includes('| Backfill tasks | ડેટા મળ્યો નથી / ડેટા મળ્યો નથી (UNVERIFIED) |'));assert(blobParts[0].includes('Static checkpoint મળ્યો નથી'));failedMirror.stop();
 let checkpointDeadline=null;
 win.setTimeout=(fn,ms)=>{if(ms===3000)checkpointDeadline=fn;return ms;};
 win.fetch=async(url)=>url==='/api/bot-readiness'?{ok:true,json:async()=>missing}:new Promise(()=>{});
 const stalledMirror=UI.start(doc,win);await settle();assert.equal(typeof checkpointDeadline,'function');checkpointDeadline();await settle();
 assert.equal(elements.refresh.disabled,false);assert(elements.report.innerHTML.includes('Static checkpoint મળ્યો નથી'));stalledMirror.stop();
 console.log('PASS: Gujarati missing/zero/stale states, escaped data, responsive/print rules, GET-only polling, hidden-tab pause, failed refresh disclosure, exact snapshot Markdown, static checkpoint fallback, source/composition timestamps, independent timeout and mirror failure');
})().catch(e=>{console.error(e);process.exitCode=1;});
