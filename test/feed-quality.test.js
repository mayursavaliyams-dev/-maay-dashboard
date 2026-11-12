'use strict';
// @test:unit @test:regression @test:failure — field provenance, stale/future/malformed packets.
// Fixtures only; deliberately no feed constructor, network or production files.
const assert = require('assert');
const {summarize} = require('../feed-quality');
const now = Date.parse('2026-11-06T05:00:00Z');
const feed = {open:true,lastMsgAt:now,connectionId:2,wanted:new Map(),sent:new Set(),last:new Map()};
const quote = extra => ({last_price:100,priceAt:now-1000,priceConnection:2,ltt:(now-1000)/1000,oi:0,oiAt:now-1000,oiConnection:2,depthAt:now-1000,depthConnection:2,depthOk:true,depth:{buy:[{price:99,quantity:1}],sell:[{price:101,quantity:1}]},...extra});
function add(id,q,sent=true){const key='NSE_FNO:'+id;feed.wanted.set(key,{seg:'NSE_FNO',id});if(sent)feed.sent.add(key);if(q)feed.last.set(key,q);}
add(1,quote({}));
add(2,quote({ltt:(now-60000)/1000})); // fresh receipt is not a fresh exchange trade
add(3,quote({priceAt:now-60000,depthAt:now-60000,oiAt:now-60000}));
add(4,quote({priceConnection:1}));
add(5,quote({ltt:null,depth:{buy:[],sell:[]}}));
add(6,quote({}),false);
add(7,null);
add(8,quote({priceAt:now+1,ltt:(now+1000)/1000}));
add(9,{oi:123,oiAt:now-1000,oiConnection:2}); // standalone OI after reconnect, no price yet
const depthOnly={depthAt:now-1000,depthConnection:2,depthOk:true,priceConnection:1,
  depth:{buy:[{price:99,quantity:2}],sell:[{price:101,quantity:3}]}};
add(10,depthOnly); // current book, old price provenance
const before=JSON.stringify([...feed.last]);
const r=summarize(feed,now);
assert.equal(r.wanted,10);assert.equal(r.subscribed,9);assert.equal(r.received,5);
assert.equal(r.recentPriceReceipt,3);assert.equal(r.freshTradePrice,1);
assert.equal(r.oldConnection,3,'price provenance only; independent OI/depth may be current');assert.equal(r.missingExchangeTime,1);assert.equal(r.staleExchangeTime,2);
assert.equal(r.freshOiReceipt,6,'zero OI and standalone current OI are known even when the price is absent/old');
assert.equal(r.executableDepth,5,'current depth is counted independently; empty books and stale depth are excluded');
assert.equal(JSON.stringify([...feed.last]),before,'read never mutates cache');
for (const invalid of [
 {price:Infinity,quantity:2}, {price:99,quantity:Infinity}, {price:'99',quantity:2}, {price:99,quantity:'2'}
]) {
 feed.last.set('NSE_FNO:10',{...depthOnly,depth:{buy:[invalid],sell:[{price:101,quantity:3}]}});
 assert.equal(summarize(feed,now).executableDepth,4,'nonfinite/string best bid or quantity cannot be executable');
}
feed.last.set('NSE_FNO:10',{...depthOnly,depth:{buy:[{price:99,quantity:2}],sell:[{price:Infinity,quantity:3}]}});
assert.equal(summarize(feed,now).executableDepth,4,'infinite ask cannot be executable');
feed.last.set('NSE_FNO:10',{...depthOnly,depth:{buy:[{price:99,quantity:2}],sell:[{price:101,quantity:Infinity}]}});
assert.equal(summarize(feed,now).executableDepth,4,'infinite ask quantity cannot be executable');
feed.last.set('NSE_FNO:10',depthOnly);
feed.open=false;const disconnected=summarize(feed,now);assert.equal(disconnected.freshTradePrice,0);assert.equal(disconnected.executableDepth,0);
feed.open=true;feed.lastMsgAt=now-21000;assert.equal(summarize(feed,now).freshTradePrice,0);
assert.equal(summarize(null,now),null);
console.log('feed-quality: independent field provenance, freshness and finite depth checks PASS');
