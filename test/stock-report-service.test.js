'use strict';
/** @test:unit @test:integration @test:failure @test:regression */
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path');
const mod=require('../stock-report-service');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'stock-reports-test-'));
let calls=0,builds=0;
const facts={symbol:'TEST',expiry:'2026-10-27',asOf:'2026-10-15T10:00:00Z',newsWindow:{from:'2026-10-09',to:'2026-10-15T10:00:00Z'},news:[{title:'<script>bad</script>',sourceId:'S1'}],sources:[{id:'S1',url:'javascript:alert(1)',title:'unsafe'}],futures:{rows:[]},options:{daily:[],rows:[]},missing:['history missing']};
const service=mod.create({dir:temp,data:{build:async()=>{builds++;return {...facts};}},ai:{status:()=>({available:true}),generate:async()=>{calls++;return {status:'UNAVAILABLE',reason:'API_TIMEOUT'};}}});
const args={symbol:'TEST',expiry:'2026-10-27',newsDays:7,requestId:'report_request_1'};
const done=async id=>{for(let i=0;i<100;i++){const r=service.get(id);if(r.status!=='GENERATING')return r;await new Promise(r=>setTimeout(r,5));}throw Error('job timeout');};
(async()=>{
  assert.equal(service.get('../secret'),null);assert.equal(service.submit({...args,requestId:'bad'}).ok,false);
  const first=service.submit(args);assert(first.ok);assert.equal(service.submit(args).id,first.id);assert.equal(service.submit({...args,symbol:'OTHER'}).code,'REQUEST_ID_CONFLICT');assert.equal(service.submit({...args,requestId:'different_req'}).code,'GENERATION_BUSY');
  const r=await done(first.id);assert.equal(r.status,'PARTIAL');assert.equal(r.news.length,1);assert.equal(calls,1);
  const second=service.submit({...args,requestId:'report_request_2'});await done(second.id);assert.equal(calls,1,'unchanged evidence never automatically retries paid failure');assert.equal(builds,2);assert.equal(service.get(second.id).reusedFrom,first.id);
  assert.equal(service.latest({symbol:'TEST',expiry:'2026-10-27'}).id,second.id,'latest matching saved report is restored after reload');
  assert.equal(service.latest({symbol:'OTHER',expiry:'2026-10-27'}),null);assert.equal(service.latest({symbol:'../TEST',expiry:'bad'}),null);
  const before=fs.statSync(path.join(temp,second.id+'.json')).mtimeMs;service.get(second.id);service.markdown(second.id);assert.equal(fs.statSync(path.join(temp,second.id+'.json')).mtimeMs,before,'GETs do not mutate');
  const md=service.markdown(first.id);assert(!md.includes('](javascript:'));assert(md.includes('\\<script\\>'));assert(md.includes('API\\_TIMEOUT')&&md.includes('history missing'));
  assert.equal(mod.evidenceHash(facts),mod.evidenceHash({...facts,asOf:'2026-10-15T11:00:00Z',newsWindow:{...facts.newsWindow,to:'2026-10-15T11:00:00Z'}}),'unchanged evidence time does not bust cache');assert.notEqual(mod.evidenceHash(facts),mod.evidenceHash({...facts,news:[]}));
  fs.writeFileSync(path.join(temp,'index.json'),JSON.stringify({requests:{},hashes:{},active:{id:first.id,pid:2147483647}}));fs.writeFileSync(path.join(temp,first.id+'.json'),JSON.stringify({...r,status:'GENERATING'}));service.recover();assert.equal(service.get(first.id).ai.reason,'RESTART_INTERRUPTED_NO_AUTOMATIC_RETRY');
  console.log('stock-report-service: 24 checks PASS');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>fs.rmSync(temp,{recursive:true,force:true}));
