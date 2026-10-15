'use strict';
/** Cached market inputs only. No REST request, new connection or config change. */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./data-paths');
const IST = 330 * 60000;
const dayOf = (t) => new Date(t + IST).toISOString().slice(0, 10);
const num = (v) => typeof v === 'number' && Number.isFinite(v) ? v : null;
const INDEX = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', 'SENSEX', 'BANKEX']);
const fail = (code, reason) => ({ ok: false, code, reason });
const identity = ['symbol', 'securityId', 'segment', 'instrument', 'expiry', 'strike', 'type', 'lot', 'tick'];
const clone = (x) => JSON.parse(JSON.stringify(x));

function create(o = {}) {
  const now = o.now || (() => Date.now());
  const master = o.master || require('./dhan-contracts');
  const cn = o.cn || require('./contract-name');
  const feedFn = o.feedFn || (() => require('./dhan-tick-feed').peek());
  const managerFn = o.managerFn || (() => require('./subscription-manager.mount').peek());
  const eligibilityDir = o.eligibilityDir || dataDir('fo-eligibility', 'FO_ELIGIBILITY_DIR');
  const watches = new Map(); let protectedContracts = [];
  let snapshotCache = { at: -Infinity, day: null, data: null };
  function eligibility(symbol, at = now()) {
    if (o.eligibility) return o.eligibility(symbol, at);
    const day = dayOf(at);
    if (snapshotCache.day !== day || at - snapshotCache.at > 1000) {
      let data = null;
      try { data = require('./safe-write').readJsonSync(path.join(eligibilityDir, `${day}.json`), { fallback:null, onRecover:()=>{throw new Error('Eligibility backup may be stale');} }); } catch (_) { data = null; }
      snapshotCache = { at, day, data };
    }
    const s = snapshotCache.data;
    if (!s || s.day !== day || !(Date.parse(s.fetchedAt) <= at)) return { eligible: null, banned: null, day, reason: 'Today\'s F&O eligibility snapshot is unavailable' };
    const eligible = !!(s.symbols && Object.prototype.hasOwnProperty.call(s.symbols, symbol)) && !INDEX.has(symbol);
    const knownBan = s.banDate === day && s.banDateMatchesDay === true && Array.isArray(s.banned);
    return { eligible, banned: knownBan ? s.banned.includes(symbol) : null, day, asOf: s.fetchedAt,
      reason: !eligible ? 'Not an NSE F&O stock' : !knownBan ? 'Today\'s F&O ban status is unknown' : null };
  }
  function rows(symbol) {
    if (INDEX.has(symbol)) return [];
    return master.contracts(symbol, { today: dayOf(now()) }).filter((r) => r.exchange === 'NSE' && r.instrument === 'OPTSTK')
      .map((r) => ({ symbol, securityId: String(r.securityId), segment: 'NSE_FNO', instrument: 'OPTSTK',
        expiry: r.expiry, strike: num(r.strike_price), type: r.option_type, lot: num(r.lot_size), tick: num(r.tick_size) === null ? null : r.tick_size / 100 }))
      .filter((r) => /^\d+$/.test(r.securityId) && ['CE', 'PE'].includes(r.type) && r.strike > 0 && Number.isInteger(r.lot) && r.lot > 0 && r.tick > 0);
  }
  function universe() {
    try { return { ok: true, symbols: master.symbols().filter((s) => !INDEX.has(s) && rows(s).length > 0).sort() }; }
    catch (e) { return { ...fail('MASTER_UNAVAILABLE', e.message), symbols: [] }; }
  }
  function spotOf(symbol) {
    const u = cn.foStocks().find((r) => r.symbol === symbol), f = feedFn();
    const q = u && f && typeof f.snapshot === 'function' ? f.snapshot('NSE_EQ', u.eqSecurityId, now()) : null;
    return q && q.priceCurrent && num(q.priceAt) !== null && now() >= q.priceAt && now() - q.priceAt <= 5000 ? num(q.last_price) : null;
  }
  function contracts(symbol, expiry) {
    symbol = String(symbol || '').trim().toUpperCase();
    try {
      const all = rows(symbol), expiries = [...new Set(all.map((r) => r.expiry))].filter((d) => d > dayOf(now())).sort();
      const selected = expiry || expiries[0] || null;
      return { ok: true, symbol, expiries, expiry: selected, spot: spotOf(symbol), contracts: clone(all.filter((r) => r.expiry === selected && r.expiry > dayOf(now()))) };
    } catch (e) { return { ...fail('MASTER_UNAVAILABLE', e.message), symbol, expiries: [], expiry: null, spot: null, contracts: [] }; }
  }
  function resolve(input) {
    if (!input || typeof input !== 'object' || !identity.every((k) => input[k] !== undefined)) return fail('CONTRACT_IDENTITY', 'Complete contract identity is required');
    if (input.segment !== 'NSE_FNO' || input.instrument !== 'OPTSTK' || INDEX.has(input.symbol)) return fail('STOCK_OPTIONS_ONLY', 'Only NSE F&O stock CALL/PUT options are permitted');
    try {
      const matches = rows(input.symbol).filter((r) => r.securityId === String(input.securityId));
      if (matches.length !== 1 || identity.some((k) => (k === 'securityId' ? String(input[k]) : input[k]) !== matches[0][k])) return fail('CONTRACT_MISMATCH', 'Contract identity, lot or tick differs from the authoritative master');
      return { ok: true, contract: clone(matches[0]) };
    } catch (e) { return fail('MASTER_UNAVAILABLE', e.message); }
  }
  function quote(contract) {
    const f = feedFn(), t = now();
    const q = f && typeof f.snapshot === 'function' ? f.snapshot(contract.segment, contract.securityId, t) : null;
    const depth = q && q.depthCurrent && q.depthOk ? q.depth : null;
    const top = (side, key) => {
      const v = depth && depth[side] && depth[side][0] ? num(depth[side][0][key]) : null;
      // Dhan binary prices are float32. Remove representation noise only;
      // genuinely off-tick quotes remain off-tick and are refused by the engine.
      if (key === 'price' && v > 0 && contract.tick > 0) {
        const aligned = Math.round(v / contract.tick) * contract.tick;
        if (Math.abs(v - aligned) <= Math.max(1e-7, v * 2e-7)) return Number(aligned.toFixed(8));
      }
      return v;
    };
    const depthAt = q && q.depthCurrent ? num(q.depthAt) : null;
    const priceAt = q && q.priceCurrent ? num(q.priceAt) : null;
    const oiAt = q && q.oiCurrent ? num(q.oiAt) : null;
    let spot = null, atmStrike = null, strikeStep = null;
    try {
      spot = spotOf(contract.symbol);
      const strikes = [...new Set(rows(contract.symbol).filter((r) => r.expiry === contract.expiry).map((r) => r.strike))].sort((a,b) => a-b);
      if (spot > 0 && strikes.length) {
        atmStrike = strikes.reduce((best, k) => Math.abs(k - spot) < Math.abs(best - spot) ? k : best, strikes[0]);
        const diffs = strikes.slice(1).map((k, i) => k - strikes[i]).filter((v) => v > 0); strikeStep = diffs.length ? Math.min(...diffs) : null;
      }
    } catch (_) { spot = null; atmStrike = null; strikeStep = null; }
    let masterFresh = false;
    try { const a = master.age(), ts = Date.parse(a.builtAt); masterFresh = a.exists === true && ts <= t && dayOf(ts) === dayOf(t); } catch (_) { masterFresh = false; }
    return { bid: top('buy','price'), ask: top('sell','price'), bidQty: top('buy','quantity'), askQty: top('sell','quantity'),
      ltp: priceAt === null ? null : num(q.last_price), priceAt, oi: oiAt === null ? null : num(q.oi), oiAt, depthAt,
      ageMs: depthAt === null ? null : t - depthAt, source: 'Dhan WS FULL', connectionFresh: !!(q && q.connectionFresh),
      masterFresh, spot, atmStrike, strikeStep };
  }
  function syncInterests() {
    const t = now(); for (const [key, r] of watches) if (r.until <= t) watches.delete(key);
    const all = [...protectedContracts, ...[...watches.values()].map((r) => r.contract)];
    const unique = [...new Map(all.map((c) => [c.securityId, c])).values()];
    const m = managerFn();
    if (!m || typeof m.setInterests !== 'function') return fail('SUBSCRIPTIONS_UNAVAILABLE', 'Subscription manager is unavailable; existing books remain usable');
    return m.setInterests('stock-paper', unique.map((c) => ({ seg: c.segment, id: Number(c.securityId), sym: c.symbol, type: c.type, strike: c.strike, expiry: c.expiry, kind: 'STOCK' })));
  }
  function watch(contract) {
    const r = resolve(contract); if (!r.ok) return r;
    watches.set(r.contract.securityId, { contract: r.contract, until: now() + 60000 });
    return syncInterests();
  }
  function protect(contracts) { protectedContracts = clone(contracts || []); return syncInterests(); }
  return { universe, contracts, resolve, quote, eligibility, watch, protect };
}
module.exports = { create, dayOf };
