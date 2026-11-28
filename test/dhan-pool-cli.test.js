'use strict';
// @test:integration @test:failure - generated public-master fixture, fake transport,
// native sockets forbidden, reports in an isolated temp directory only.
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert'),net=require('net');
const {cli}=require('../tools/dhan-pool-offline');
let n=0;const eq=(a,b)=>{assert.deepStrictEqual(a,b);n++;};
async function main(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dhan-pool-cli-')),master=path.join(dir,'master.csv'),output=path.join(dir,'report.json');
 const rows=['EXCH_ID,SEGMENT,SECURITY_ID,INSTRUMENT,UNDERLYING_SECURITY_ID,UNDERLYING_SYMBOL,LOT_SIZE,SM_EXPIRY_DATE,STRIKE_PRICE,OPTION_TYPE'];
 for(let i=0;i<218;i++)rows.push(`NSE,E,${i+1},EQUITY,NA,S${String(i).padStart(3,'0')},1,NA,0,NA`);
 for(let i=0;i<5000;i++)rows.push(`NSE,D,${100000+i},OPTSTK,${i%218+1},S${String(i%218).padStart(3,'0')},100,2026-11-23,${100+Math.floor(i/436)},${Math.floor(i/218)%2?'PE':'CE'}`);
 fs.writeFileSync(master,rows.join('\n')+'\n');
 const originalWrite=process.stdout.write,originalConnect=net.Socket.prototype.connect;
 let stdout='',sockets=0;
 net.Socket.prototype.connect=function(){sockets++;throw Error('NATIVE_NETWORK_FORBIDDEN');};
 process.stdout.write=function(value){stdout+=String(value);return true;};
 const oldClient=process.env.DHAN_CLIENT_CODE,oldFeed=process.env.DHAN_WS_FEED;
 try{
  await cli(['--master',master,'--day','2026-11-08','--out',output]);
  const report=JSON.parse(stdout),saved=fs.readFileSync(output,'utf8');eq(JSON.parse(saved),report);
  eq(report.stages.map(x=>x.optionContracts),[1,10,100,1000,5000]);eq(report.stages[4].distinctPlannedIds,5218);
  eq(report.stages[4].shardSizes,[2609,2609]);eq(report.stages[4].messageCount,54);
  eq(report.liveCapacityVerified,false);eq(report.liveFreshnessVerified,false);eq(report.networkAttempts,0);eq(sockets,0);
  eq(report.stages[4].configuredProjectGate.reasons.includes('ACCOUNT_INVENTORY_UNVERIFIED'),true);
  eq(process.env.DHAN_CLIENT_CODE,oldClient);eq(process.env.DHAN_WS_FEED,oldFeed);
  await assert.rejects(cli(['--master',master,'--day','2026-11-08','--out',output]),e=>e.code==='EEXIST');n++;
  eq(fs.readFileSync(output,'utf8'),saved);
  for(const args of [['--unknown','x'],['--day'],['--day','2026-11-08','--day','2026-11-08']]){await assert.rejects(cli(args),/INVALID_OFFLINE_OPTIONS/);n++;}
  await assert.rejects(cli(['--master',master,'--day','invalid']),/PUBLIC_MASTER_CSV_REQUIRED/);n++;
  eq(sockets,0);
 }finally{
  process.stdout.write=originalWrite;net.Socket.prototype.connect=originalConnect;
  if(!path.resolve(dir).toLowerCase().startsWith(path.resolve(os.tmpdir()).toLowerCase()+path.sep))throw Error('TEMP_CLEANUP_PATH_REQUIRED');
  fs.rmSync(dir,{recursive:true,force:true});
 }
 console.log(JSON.stringify({status:'PASS',assertions:n,scope:'Offline CLI,5218 distinct fixture IDs,no native socket,immutable output,env restoration',orders:0,realSockets:0}));
}
main().catch(e=>{console.error(e.stack);process.exitCode=1;});
