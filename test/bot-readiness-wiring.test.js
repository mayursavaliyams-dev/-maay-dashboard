'use strict';
// @test:integration @test:failure — actual host getter, isolated dependencies, no server boot.
const fs=require('fs'),path=require('path'),assert=require('assert'),vm=require('vm');
const src=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
const line=src.split(/\r?\n/).find(x=>x.trim().startsWith('getBackfill:'));
assert(line,'host supplies backfill getter');
const checkpoint={cursor:123,total:456,bars:789,failed:0,status:'DOWNLOADING',at:'2026-11-08T00:00:00Z'};
let readPath=null,fail=false;
const getter=vm.runInNewContext('({'+line+'}).getBackfill',{
  __dirname:'/fixture-bot',
  require:name=>{
    if(name==='path')return path;
    if(name==='fs')return {readFileSync:(f,encoding)=>{readPath=f;assert.equal(encoding,'utf8');if(fail)throw Error('fixture missing');return JSON.stringify(checkpoint);}};
    throw Error('Unexpected dependency '+name);
  }
});
assert.equal(JSON.stringify(getter()),JSON.stringify(checkpoint),'getter works without ambient fs/path globals');
assert.equal(readPath,path.join('/fixture-bot','public','stock-paper-backfill-status.json'));
fail=true;assert.equal(getter(),null,'missing mirror remains unavailable');
console.log('bot-readiness-wiring: actual host getter + missing mirror PASS');
