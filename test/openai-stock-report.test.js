'use strict';
/** @test:unit @test:failure @test:regression @test:security */
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const ai=require('../openai-stock-report'), spending=require('../api-spend');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'stock-ai-test-'));
const at=Date.parse('2026-10-15T12:00:00Z');
const evidence={symbol:'TEST',expiry:'2026-10-27',sources:[{id:'S1',url:'https://www.nseindia.com/',title:'સત્તાવાર સમાચાર',kind:'FILING'}],news:[{id:'N1',sourceId:'S1',title:'કંપનીની જાહેરાત',summary:'નવી જાહેરાત ઉપલબ્ધ છે',kind:'FILING',details:{text:'વિગતવાર સત્તાવાર માહિતી'}}],futures:{rows:[{day:'2026-10-14',expiry:'2026-10-27',price:100,oi:1000,sourceIds:['S1']}]},options:{rows:[],daily:[]},coverage:{}};
const paragraph='સત્તાવાર જાહેરાતના આધારે કંપનીના સમાચારનું વિશ્લેષણ કરવામાં આવ્યું છે. ઉપલબ્ધ માહિતી અધૂરી હોવાથી ભાવની આગાહી કરી શકાતી નથી અને વધુ વિગતો તપાસવી જરૂરી છે.';
const item=(text=paragraph,sourceIds=['S1'],factIds=[])=>({text,sourceIds,factIds});
const valid=()=>({summary:item(),events:[item()],oiExplanation:[item('ઉપલબ્ધ futures માહિતી મુજબ {{F1}} છે અને અન્ય વિગતો અધૂરી છે.',['S1'],['F1'])],positives:[item()],negatives:[item()],uncertainties:[item()]});
const result=(value=valid())=>({status:'completed',usage:{input_tokens:1000,output_tokens:200,input_tokens_details:{cached_tokens:100}},output:[{type:'message',content:[{type:'output_text',text:JSON.stringify(value)}]}]});
let serial=0,checks=0;
const check=(value,message)=>{assert(value,message);checks++;};
// These fixtures deliberately test metered reservations. The owner's default
// runtime is capless; an explicit test budget keeps that separate contract.
function spend(){return spending.createSpend({budgetInr:4500,dir:path.join(temp,String(++serial)),now:()=>at,log:()=>{},keys:()=>({claude:false,openai:true}),rateSeriesFile:path.join(temp,'no-rate')});}
function adapter(s,transport){return ai.create({spend:s,transport,key:()=> 'fixture-key',now:()=>at});}
(async()=>{
  const p=ai.packetOf(evidence);check(p.news[0].details==='વિગતવાર સત્તાવાર માહિતી','structured news detail retained');
  const many=ai.packetOf({...evidence,news:Array.from({length:25},(_,i)=>({...evidence.news[0],id:'N'+i,kind:i===24?'FILING':'MEDIA'}))});check(many.news.length===20&&many.news[0].id==='N24'&&many.coverage.aiNewsOmitted===5,'official first, bounded news and omissions');
  const text=ai.validate(valid(),p);check(text.oiExplanation[0].text.includes('100 INR'),'numbers resolved with their context');
  for(const bad of [()=>{const v=valid();v.summary.sourceIds=['invented'];return v;},()=>{const v=valid();v.summary.text+=' 999';return v;},()=>{const v=valid();v.oiExplanation[0].factIds=['F999'];return v;},()=>{const v=valid();v.events[0].sourceIds=[];return v;},()=>{const v=valid();v.summary=item('English only');return v;},()=>({...valid(),extra:'unexpected'})]){assert.throws(()=>ai.validate(bad(),p));checks++;}
  let calls=[];const s=spend(), a=adapter(s,async(endpoint,body,key)=>{calls.push(endpoint);check(body.store===false&&body.service_tier==='default'&&body.reasoning.effort==='low'&&!body.tools,'private bounded Standard request');check(body.max_output_tokens===8000&&body.text.format.strict===true,'strict schema');return endpoint.endsWith('input_tokens')?{input_tokens:3000}:result();});
  const out=await a.generate(evidence,'request_success');check(out.status==='READY','valid Gujarati report');check(calls.length===2,'one count + one paid generation');check(Object.keys(s.reservations()).length===0,'actual usage releases reservation');check(s.readMonth('2026-10')[0].inputTokens===900,'cached tokens not charged twice');
  check(!s.reserve({id:'request_success',usd:.13,purpose:'stock-report'}).allowed,'recorded request cannot reserve and charge again');
  for(const extra of [' १२३',' ١٢٣',' ①',' સો ટકા']){const bad=valid();bad.summary.text+=extra;assert.throws(()=>ai.validate(bad,p),/MISMATCH/);checks++;}
  {const bad=valid();bad.positives[0].sourceIds=[];assert.throws(()=>ai.validate(bad,p),/WITHOUT_SOURCE/);checks++;}
  const t=spend(), timed=adapter(t,async endpoint=>{if(endpoint.endsWith('input_tokens'))return {input_tokens:1000};throw new Error('API_TIMEOUT');});
  check((await timed.generate(evidence,'request_timeout')).costUnknown===true,'timeout unknown cost');check(t.reservations().request_timeout.status==='UNKNOWN_COST','timeout hold persisted');check(t.summary().reservedInr>0,'shared monthly guard sees hold');
  const fresh=spending.createSpend({dir:t.dir,now:()=>at,log:()=>{}});check(fresh.summary().reservedInr>0,'restart retains unknown cost');
  const big=spend();let paid=0;const large=adapter(big,async endpoint=>{if(endpoint.endsWith('input_tokens'))return {input_tokens:20001};paid++;return result();});check((await large.generate(evidence,'request_biginput')).reason==='INPUT_TOKEN_LIMIT'&&paid===0,'token cap before payment');check(!Object.keys(big.reservations()).length,'count-only failure releases hold');
  for(const [name, response, reason] of [['refusal',{...result(),output:[{content:[{type:'refusal'}]}]},'API_REFUSAL'],['incomplete',{...result(),status:'incomplete'},'API_INCOMPLETE'],['numbers',result({...valid(),summary:item(paragraph+' 700')}),'AI_NUMERIC_OR_LINK_MISMATCH']]){
    const b=spend(), x=adapter(b,async endpoint=>endpoint.endsWith('input_tokens')?{input_tokens:1000}:response);check((await x.generate(evidence,'request_'+name)).reason===reason,name+' explicit fallback');check(b.summary().monthCalls===1&&Object.keys(b.reservations()).length===0,name+' still charges actual usage');
  }
  const forbidden=spend();const fail=adapter(forbidden,async endpoint=>{if(endpoint.endsWith('input_tokens'))return {input_tokens:1000};const e=new Error('API_HTTP_403');e.status=403;throw e;});check((await fail.generate(evidence,'request_forbidden')).reason==='API_HTTP_403'&&Object.keys(forbidden.reservations()).length===0,'definite rejection releases');
  let finish;const slow=adapter(spend(),endpoint=>endpoint.endsWith('input_tokens')?Promise.resolve({input_tokens:1000}):new Promise(r=>{finish=r;}));const pending=slow.generate(evidence,'request_parallel1');await new Promise(r=>setImmediate(r));check((await slow.generate(evidence,'request_parallel2')).reason==='GENERATION_BUSY','single generation');finish(result());await pending;
  const cap=spend();check(cap.reserve({id:'reserve_daily_a',usd:4.9,purpose:'stock-report'}).allowed,'initial reserve');const other=spending.createSpend({dir:cap.dir,now:()=>at,log:()=>{}});check(other.reserve({id:'reserve_daily_b',usd:.13,purpose:'stock-report'}).allowed===false,'independent instances cannot race daily cap');
  const monthly=spend();fs.mkdirSync(monthly.dir,{recursive:true});fs.writeFileSync(path.join(monthly.dir,'2026-10.jsonl'),JSON.stringify({at:new Date(at).toISOString(),inr:4049,usd:42})+'\n');check(!monthly.reserve({id:'reserve_monthly',usd:.13,purpose:'stock-report'}).allowed,'P3 worst case stays below ninety percent');
  const corrupt=spend();fs.mkdirSync(corrupt.dir,{recursive:true});fs.writeFileSync(path.join(corrupt.dir,'2026-10.jsonl'),JSON.stringify({at:new Date(at).toISOString(),inr:1,purpose:'stock-report'})+'\n');check(!corrupt.guard('P3').allowed,'report ledger missing USD fails closed');
  let crossAt=Date.parse('2026-10-15T18:29:50Z');const midnight=spending.createSpend({dir:path.join(temp,'midnight'),now:()=>crossAt,log:()=>{},rateSeriesFile:path.join(temp,'none')});midnight.reserve({id:'request_midnight',usd:.13,purpose:'stock-report'});crossAt+=30000;const cost=midnight.record('openai',ai.MODEL,1000,500,{purpose:'stock-report',priority:'P3',reservationId:'request_midnight'});check(cost.at==='2026-10-15T18:29:50.000Z'&&cost.completedAt==='2026-10-15T18:30:20.000Z','midnight reconciliation retains reservation IST day');
  check(ai.create({key:()=>'',spend:spend(),transport:()=>{throw Error('must not call');}}).status().available===false,'key boolean only');
  console.log('openai-stock-report: '+checks+' checks PASS');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(temp,{recursive:true,force:true}));
