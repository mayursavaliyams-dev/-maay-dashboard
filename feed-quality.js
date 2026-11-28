'use strict';
// Read-only coverage of the existing socket cache. No subscription, quote or REST call.
function summarize(feed, now = Date.now(), options = {}) {
  if (!feed || !(feed.wanted instanceof Map) || !(feed.sent instanceof Set) || !(feed.last instanceof Map)) return null;
  const ageMs = Number.isFinite(options.ageMs) && options.ageMs > 0 ? options.ageMs : 5000;
  const fresh = t => Number.isFinite(t) && t > 0 && t <= now && now - t <= ageMs;
  const zero = () => ({ wanted:0, subscribed:0, received:0, recentPriceReceipt:0, freshTradePrice:0, freshOiReceipt:0, executableDepth:0, missingExchangeTime:0, staleExchangeTime:0, oldConnection:0 });
  const total = zero(), segments = {};
  const connected = feed.open === true && Number.isFinite(feed.lastMsgAt) && feed.lastMsgAt <= now && now - feed.lastMsgAt <= 20000;
  for (const [key, contract] of feed.wanted) {
    const segment = String(contract.seg || key.split(':')[0]);
    const row = segments[segment] || (segments[segment] = zero());
    const inc = field => { total[field]++; row[field]++; };
    inc('wanted');
    if (!feed.sent.has(key)) continue;
    inc('subscribed');
    const q = feed.last.get(key);
    if (!q) continue;
    /* dhan-feed-pool.js: each key belongs to one shard; its quote must match THAT shard's current connection */
    const cid = typeof feed.connectionIdOf === 'function' ? feed.connectionIdOf(key) : feed.connectionId;
    // OI and depth can arrive independently of a price packet after reconnect.
    // Their current connection and receipt times must be checked separately.
    if (connected && q.oiConnection === cid && Number.isFinite(q.oi) && q.oi >= 0 && fresh(q.oiAt)) inc('freshOiReceipt');
    const bid = q.depth?.buy?.[0], ask = q.depth?.sell?.[0];
    const positive = value => Number.isFinite(value) && value > 0;
    if (connected && q.depthConnection === cid && q.depthOk === true && fresh(q.depthAt)
      && positive(bid?.price) && positive(ask?.price) && ask.price >= bid.price
      && positive(bid?.quantity) && positive(ask?.quantity)) inc('executableDepth');
    const currentPrice = q.priceConnection === cid;
    // oldConnection describes the price provenance only, not independent OI/depth.
    if (!currentPrice) { inc('oldConnection'); continue; }
    if (!(Number.isFinite(q.last_price) && q.last_price > 0)) continue;
    inc('received');
    const priceFresh = connected && fresh(q.priceAt);
    if (priceFresh) inc('recentPriceReceipt');
    const exchangeAt = Number.isFinite(q.ltt) && q.ltt > 0 ? q.ltt * 1000 : null;
    if (exchangeAt === null) inc('missingExchangeTime');
    else if (!fresh(exchangeAt)) inc('staleExchangeTime');
    if (priceFresh && fresh(exchangeAt)) inc('freshTradePrice');
  }
  return { asOf:new Date(now).toISOString(), thresholdMs:ageMs, socketConnected:connected, ...total, segments,
    source:'Dhan current-connection cache; no upstream request',
    note:'Receipt age and exchange trade age are separate. OI/depth are counted independently by their own connection and receipt times, not exchange timestamps. oldConnection counts price provenance only. Counts do not verify account limits, liquidity, CE/PE identity, or strategy readiness. Closed-market values are not a live-session acceptance test.' };
}
module.exports = { summarize };
