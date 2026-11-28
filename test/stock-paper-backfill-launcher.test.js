'use strict';
/** @test:integration @test:regression @test:failure
 * Runs the actual launcher in an isolated temp project containing ONLY a fake
 * worker. No production worker, network, Dhan, credentials or scheduler access.
 */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const {spawnSync} = require('child_process');
if (process.platform !== 'win32') { console.log('stock-paper-backfill-launcher: Windows PowerShell fixture skipped'); process.exit(0); }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-paper-backfill-launcher-'));
const source = fs.readFileSync(path.join(__dirname, '../scripts/run-stock-paper-backfill.ps1'));
let checks = 0;
const check = (value, label) => { assert.ok(value, label); checks++; };
try {
  for (const [name, code, warning] of [['warning-success',0,true],['warning-failure',23,true],['quiet-success',0,false]]) {
    const root = path.join(tmp, name), script = path.join(root,'scripts/run-stock-paper-backfill.ps1');
    const log = path.join(root,'bt-data/stock-paper-1m-20261020/worker-console.log');
    for(const d of ['scripts','tools','bt-data/stock-paper-1m-20261020']) fs.mkdirSync(path.join(root,d),{recursive:true});
    fs.writeFileSync(script,source); fs.writeFileSync(log,'EXISTING_FIXTURE_HISTORY\n');
    fs.writeFileSync(path.join(root,'tools/stock-paper-backfill.js'), `
      const fs=require('fs');
      ${warning ? "console.error('FIXTURE_ONLY_NATIVE_STDERR');" : ''}
      setTimeout(()=>{
        console.log('FIXTURE_WORKER_FINISHED');
        fs.writeFileSync('finished.json',JSON.stringify({args:process.argv.slice(2),cwd:process.cwd()}));
        process.exitCode=${code};
      },150);
    `);
    const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',script],
      {cwd:root,encoding:'utf8',windowsHide:true,timeout:15000});
    check(!r.error,name+': launcher completed without timeout');
    check(r.status===code,name+': actual worker exit code propagated, got '+r.status+' '+(r.stderr||'').slice(0,250));
    const history=fs.readFileSync(log,'utf8');
    check(history.startsWith('EXISTING_FIXTURE_HISTORY'),name+': existing history preserved');
    check(history.includes('FIXTURE_WORKER_FINISHED'),name+': worker survives stderr through completion');
    if(warning)check(history.includes('FIXTURE_ONLY_NATIVE_STDERR'),name+': native warning retained in log');
    check(history.includes('code='+code),name+': completion/exit logged');
    const done=JSON.parse(fs.readFileSync(path.join(root,'finished.json'),'utf8'));
    check(JSON.stringify(done.args)===JSON.stringify(['run','--yes-call-dhan']),name+': original worker invocation unchanged');
    check(path.resolve(done.cwd)===path.resolve(root),name+': isolated fixture root used');
  }
  // Actual worker lock function, but only an isolated lock directory and a completed dummy PID.
  const F=require('../tools/stock-paper-backfill');
  const dead=spawnSync(process.execPath,['-e',''],{windowsHide:true,timeout:5000});
  check(dead.status===0&&dead.pid>0,'dummy process has exited');
  assert.throws(()=>process.kill(dead.pid,0),e=>e.code==='ESRCH','fixture PID is confirmed absent'); checks++;
  const lockDir=path.join(tmp,'lock-fixture');fs.mkdirSync(lockDir);
  const oldLock=JSON.stringify({pid:dead.pid,at:'2026-11-01T00:00:00Z'});
  fs.writeFileSync(path.join(lockDir,'worker.lock'),oldLock);
  const release=F.acquire(lockDir);
  const archived=fs.readdirSync(lockDir).find(f=>f.startsWith('worker.lock.stale-'));
  check(archived&&fs.readFileSync(path.join(lockDir,archived),'utf8')===oldLock,'dead lock is archived verbatim, not deleted');
  check(JSON.parse(fs.readFileSync(path.join(lockDir,'worker.lock'),'utf8')).pid===process.pid,'new lock belongs to current worker');
  assert.throws(()=>F.acquire(lockDir),/WORKER_ALREADY_RUNNING/,'live lock refuses a second worker'); checks++;
  release();
  console.log('stock-paper-backfill-launcher: '+checks+' checks PASS (fake workers only)');
} finally {
  const target=path.resolve(tmp), allowed=path.resolve(os.tmpdir())+path.sep;
  if(!target.startsWith(allowed)||!path.basename(target).startsWith('stock-paper-backfill-launcher-'))throw Error('Refusing unexpected fixture cleanup target');
  fs.rmSync(target,{recursive:true,force:true});
}
