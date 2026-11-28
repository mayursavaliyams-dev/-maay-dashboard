'use strict';
// @test:unit @test:regression -- source-isolated; no network, credentials or runtime writes.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const mode = process.argv[3] || 'all';
let assertions = 0;
const eq = (a,b,m) => { assert.strictEqual(a,b,m); assertions++; };
const at = (day, time) => Date.parse(`${day}T${time}:00+05:30`);
if (mode !== 'board') {
  const M = require(path.join(root, 'market-calendar.js'));
  const regularSession = require(path.join(root, 'strategy-session.js')).regularSession;
  eq(typeof M.exchangeSessionAt, 'function', 'verified exchange-session API exists');
  const info = M.exchangeSessionAt(at('2026-11-08','14:20'));
  eq(info.tradingDay, true, 'Muhurat Sunday is an exchange trading day');
  eq(info.special, true, 'special session is explicit');
  eq(info.open, '14:20', 'F&O open uses official circular');
  eq(info.close, '15:40', 'F&O close uses official circular');
  eq(info.circular, 'NSE/FAOP/76940', 'official provenance is retained');
  for (const [time, expected] of [['09:15',false],['14:05',false],['14:19',false],['14:20',true],['15:29',true],['15:30',true],['15:39',true],['15:40',false],['15:50',false]])
    eq(M.exchangeSessionAt(at('2026-11-08',time)).inMarketHours, expected, `exchange boundary ${time}`);
  eq(info.strategySupported,false,'special session does not promote unvalidated strategies');
  eq(M.isTradingDay('2026-11-08'),false,'legacy strategy calendar is deliberately unchanged');
  eq(M.today(at('2026-11-08','14:20')).exchangeSession.inMarketHours,true,'calendar API exposes special session');
  eq(M.today(at('2026-11-08','14:20')).tradingDay,false,'legacy API strategy flag remains conservative');
  eq(M.exchangeSessionAt(at('2026-11-06','10:00')).inMarketHours,true,'regular Friday unaffected');
  // Official NSE/FAOP/74467 + 75472 changed exchange close from03-Aug.
  // The strategy cutoff remains15:30; exchange metadata must not misstate it.
  eq(M.exchangeSessionAt(at('2026-11-06','15:30')).inMarketHours,true,'verified current F&O exchange remains open at15:30');
  eq(M.exchangeSessionAt(at('2026-11-06','15:40')).inMarketHours,false,'verified current F&O exchange closes at15:40');
  const regularPolicy=regularSession(M.sessionAt(at('2026-11-06','15:30')));
  eq(regularPolicy.exchangeOpen,true,'exchange openness survives strategy policy');
  eq(regularPolicy.inMarketHours,false,'existing regular strategy15:30 cutoff remains unchanged');
  const specialPolicy=regularSession(M.sessionAt(at('2026-11-08','14:20')));
  eq(specialPolicy.exchangeOpen,true,'special exchange is actually open');
  eq(specialPolicy.strategySessionSupported,false,'special remains unsupported by regular strategy');
  eq(specialPolicy.inMarketHours,false,'special does not enable regular strategy');
  eq(M.exchangeSessionAt(at('2026-11-07','14:20')).tradingDay,false,'ordinary Saturday stays closed');
  eq(M.exchangeSessionAt(at('2026-11-10','14:20')).tradingDay,false,'holiday stays closed');
  eq(M.nextTradingDay('2026-11-06'),'2026-11-09','legacy strategy session stepping unchanged');
  assert.throws(()=>M.exchangeSessionAt(NaN),TypeError);assertions++;
}
async function boardWith(row) {
  const module = {exports:{}};
  const report = {ok:true,rows:[{status:'CONFIRMED', featureNo:'F26',bucket:'yes',feature:'results',label:'yes',liftConfirm:2,direction:'+'}]};
  const fakeFs = {
    existsSync: p => /reports[\\/]s3$/.test(p),
    readdirSync: () => ['d1-discovery-2026-11-06.json'],
    readFileSync: () => JSON.stringify(report)
  };
  const req = name => {
    if (name==='fs') return fakeFs;
    if (name==='path') return path;
    if (name==='./big-move-facts') return require(path.join(root,'big-move-facts.js'));
    if (name==='./move-watch.js') return {build:async()=>({session:'2026-11-06',rows:[{sym:'TEST',...row}]})};
    if (name==='./contract-name.js') return {foStocks:()=>[{symbol:'TEST'}],expiriesOf:()=>[],resolveContract:()=>null};
    if (name==='./safe-write') return {readJsonSync:(f)=>JSON.parse(fakeFs.readFileSync(f,'utf8'))}; // data-explorer-mount reads reports via safe-write since 430d30496 (harness follows, 2026-11-29)
    throw Error(`Unexpected dependency ${name}`);
  };
  const context={module,exports:module.exports,require:req,__dirname:root,console};
  vm.runInNewContext(fs.readFileSync(path.join(root,'data-explorer-mount.js'),'utf8'), context);
  const answer = await module.exports.bigMoveWatch();
  eq(answer.ok,true,'board fixture succeeds');eq(answer.rows.length,1,'fixture reaches producer row');
  return answer.rows[0];
}
(async()=>{
  if (mode !== 'calendar') {
    for (const input of [{chgPct:2,oiChgPct:126},{chgPct:2,oiChgPct:-12},{chgPct:-2,oiChgPct:12},{chgPct:-2,oiChgPct:-12},{chgPct:null,oiChgPct:5},{}]) {
      const row=await boardWith(input);
      eq(row.volRatio,null,'option OI percent is never exposed as volume ratio');
      eq(row.oiQuadrant,null,'aggregate option OI cannot establish a futures build-up quadrant');
      eq(row.sideIs,'INFO_ONLY','observation-only scope preserved');
    }
  }
  console.log(JSON.stringify({mode,root,assertions,status:'PASS'}));
})().catch(e=>{console.error(e.message);process.exitCode=1;});
