'use strict';
// @test:unit @test:regression @test:failure — unsupported sessions and unchanged strategy cutoffs.
const assert=require('assert');
const {regularSession}=require('../strategy-session');
const base={yearCovered:true,tradingDay:true,special:false,openMin:555,closeMin:930,inMarketHours:true,status:'MARKET_OPEN',istMins:600};
assert.equal(regularSession(base).inMarketHours,true);
assert.equal(regularSession({...base,inMarketHours:false}).inMarketHours,false);
for(const change of [{special:true},{yearCovered:false},{openMin:860},{closeMin:900}]) {
 const s=regularSession({...base,...change});assert.equal(s.exchangeOpen,true);assert.equal(s.inMarketHours,false);assert.equal(s.status,'MARKET_OPEN_STRATEGY_WAIT');
}
assert.equal(regularSession(null).inMarketHours,false);
assert.equal(regularSession({...base,istMins:undefined}).inMarketHours,false);
assert.equal(regularSession({...base,closeMin:940,istMins:929}).inMarketHours,true);
assert.equal(regularSession({...base,closeMin:940,istMins:930}).inMarketHours,false);
assert.equal(regularSession({...base,closeMin:940,istMins:930}).exchangeOpen,true,'exchange extended close does not extend the strategy window');
assert.equal(regularSession({...base,cashClass:'UNKNOWN',possibleCloseMins:{CAS:915,NON_CAS:930},istMins:920}).inMarketHours,false);
const extended=regularSession({...base,closeMin:940,istMins:930,afterClose:false});
assert.equal(extended.afterClose,true,'legacy consumers still see the unchanged strategy close');
assert.equal(extended.exchangeAfterClose,false,'actual exchange close is separately available');
const special=regularSession({...base,special:true});
assert.equal(special.tradingDay,false,'legacy server consumers cannot run regular-day work on unsupported special sessions');
assert.equal(special.exchangeTradingDay,true,'actual exchange trading date remains visible');
console.log('strategy-session: 24 offline checks PASS');
