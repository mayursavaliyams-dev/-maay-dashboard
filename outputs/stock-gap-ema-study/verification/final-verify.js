'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict');
const root=path.resolve(__dirname,'../../..'),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(path.join(root,f)));
(async()=>{
  const original='outputs/stock-gap-ema-study/2026-11-08T19-13-12-803Z-38228/study.json';
  const originalStudy=read(original),latest=read('outputs/stock-gap-ema-study/latest.json');
  const bytes=fs.readFileSync(path.join(latest.runDir,'study.json')),study=JSON.parse(bytes);
  assert.equal(hash(bytes),latest.sha256);
  assert.equal(JSON.stringify(study.result),JSON.stringify(originalStudy.result),'presentation update must not change any research result');
  assert.deepEqual(study.view.crossArm,{samples:260,earlier:142,equal:110,later:8,medianMinutes:3});
  const driver=require(path.join(root,'tools/stock-gap-ema-study'));
  driver.verify(root,study.manifest);
  for(const s of study.toolsManifest)assert.equal(hash(fs.readFileSync(s.path)),s.sha256,s.path);
  const baseline=read('outputs/stock-gap-ema-study/verification/pre-integration.json');
  const protectedFiles=baseline.files.filter(f=>f.path!=='public/js/rail.js');
  for(const f of protectedFiles)assert.equal(hash(fs.readFileSync(path.join(root,f.path))),f.sha256,f.path);
  const rail=fs.readFileSync(path.join(root,'public/js/rail.js'),'utf8');
  assert.equal(rail.split(/(?<=\n)/).filter(l=>!l.includes('/stock-gap-ema-study.html')).join(''),fs.readFileSync(path.join(__dirname,'rail-before.js'),'utf8'));
  const served=[];
  for(const file of ['stock-gap-ema-study.html','stock-gap-ema-study.md','stock-gap-ema-study.json','js/rail.js']){
    const r=await fetch('http://127.0.0.1:3000/'+file),body=Buffer.from(await r.arrayBuffer());
    assert.equal(r.status,200,file);assert(body.equals(fs.readFileSync(path.join(root,'public',file))),file);
    served.push({file,http:r.status,byteMatch:true,sha256:hash(body)});
  }
  const before=read('outputs/stock-gap-ema-study/verification/runtime-before.json');
  const res=await fetch('http://127.0.0.1:3000/healthz'),j=await res.json();
  assert.equal(res.status,200);assert.equal(j.status,'ok');assert.equal(j.bootId,before.bootId);
  const evidence={checkedAt:new Date().toISOString(),originalStudy:original,currentRun:latest.runDir,numericResultSha256:hash(JSON.stringify(study.result)),
    identicalToIndependentlyAuditedResult:true,crossArm:study.view.crossArm,protectedFiles:protectedFiles.length,railExactlyOneAddition:true,
    inputManifest:study.manifest.length,sourceHashes:study.toolsManifest.length,studySha256:hash(bytes),served,
    health:{http:res.status,status:j.status,bootId:j.bootId,uptimeSec:j.uptimeSec,unchanged:true}};
  fs.writeFileSync(path.join(__dirname,'final-checks-v2.json'),JSON.stringify(evidence,null,2),{flag:'wx'});
  console.log(JSON.stringify(evidence));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
