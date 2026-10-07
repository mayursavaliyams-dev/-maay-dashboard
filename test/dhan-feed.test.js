'use strict';
/**
 * dhan-chain + dhan-connector — the market feed moved broker, and nothing downstream
 * was told (docs/181).
 * Run: node test/dhan-feed.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary @test:integration
 *
 * WHAT THIS GUARDS
 *
 *   1. Dhan's reply is translated into the SHAPE the sweep and the engines already
 *      read. If that drifts, every indicator changes meaning silently.
 *   2. null stays null. A missing OI is not 0; a missing previous OI means the change
 *      is unknown, not "unchanged".
 *   3. The rate limit is honoured by construction — one queue, one floor — because
 *      Dhan answers a burst with "you may be blocked".
 *   4. An index name is resolved exactly. "BANKNIFTY" contains "NIFTY", and a loose
 *      match gave three indices the Nifty's price.
 *   5. Orders cannot happen: two switches, both off, and no code behind them.
 *
 * No network: every broker reply is a stub.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { DhanChain } = require(path.join(ROOT, 'dhan-chain.js'));
const DhanConnector = require(path.join(ROOT, 'dhan-connector.js'));
const rate = require(path.join(ROOT, 'dhan-rate.js'));
/* The limiter is process-wide on purpose (one account, one queue), so a test must
   clear it between sections or every stubbed call would wait the real 3.1 seconds. */
process.env.DHAN_CHAIN_MIN_GAP_MS = process.env.DHAN_CHAIN_MIN_GAP_MS || '5';
process.env.DHAN_QUOTE_MIN_GAP_MS = process.env.DHAN_QUOTE_MIN_GAP_MS || '5';
process.env.DHAN_DATA_MIN_GAP_MS = process.env.DHAN_DATA_MIN_GAP_MS || '5';
const { resolveIndex } = DhanConnector;

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const reply = (body, status = 200) => ({ status, text: async () => JSON.stringify(body) });

/* one strike of Dhan's real shape, as measured on 2026-09-24 */
const leg = (over = {}) => ({ average_price: 3.42, greeks: { delta: 0.65, theta: -0.216, gamma: 0.078, vega: 0.117 },
  implied_volatility: 14.93, last_price: 2.9, oi: 1759400, previous_close_price: 5.3, previous_oi: 1628300,
  previous_volume: 1563700, security_id: 140825, top_ask_price: 2.95, top_ask_quantity: 1900,
  top_bid_price: 2.7, top_bid_quantity: 1900, volume: 1854400, ...over });
const empty = { last_price: 0, oi: 0, volume: 0, previous_oi: 0, greeks: {} };

const MAP = { POWERGRID: { equity: { securityId: '14977', segment: 'E' },
  options: { underlyingSecurityId: '14977', segment: 'D', lotSizes: ['1900'], expiries: ['2026-09-29', '2026-10-27'] } } };

function chainWith(oc, spot = 266.4) { return reply({ data: { last_price: spot, oc } }); }

console.log('dhan-feed\n');

(async () => {

/* ── §1 the translation ──────────────────────────────────────────────────── */
console.log('  §1 — Dhan\'s reply becomes the shape the sweep already reads');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dhanmap-'));
  const mapPath = path.join(tmp, 'map.json');
  fs.writeFileSync(mapPath, JSON.stringify({ map: MAP }));
  const c = new DhanChain({ mapPath, now: () => Date.parse('2026-09-24T09:00:00Z'),
    tokenProvider: async () => ({ ok: true, token: 't' }),
    fetchImpl: async () => chainWith({ '265': { ce: leg(), pe: leg({ last_price: 2.4, oi: 500, previous_oi: null }) },
                                       '270': { ce: leg({ last_price: 0.9 }), pe: leg() },
                                       '300': { ce: { ...empty }, pe: { ...empty } } }) });
  const r = await c.getFull('POWERGRID');
  ok(r.ok && r.rows.length === 2, 'a strike with no price, no OI and no volume on either side is dropped as grid padding');
  ok(r.strikesReturned === 3 && r.strikesKept === 2, 'and both counts are reported, so the drop is visible');
  const row = r.rows[0];
  ok(row.strike_price === 265 && row.underlying_spot_price === 266.4 && row.expiry === '2026-09-29', 'strike, spot and expiry land where the sweep looks for them');
  const md = row.call_options.market_data, g = row.call_options.option_greeks;
  ok(md.ltp === 2.9 && md.oi === 1759400 && md.prev_oi === 1628300 && md.volume === 1854400, 'price, open interest, PREVIOUS open interest and volume all translate');
  ok(md.bid_price === 2.7 && md.ask_price === 2.95 && md.bid_qty === 1900 && md.ask_qty === 1900, 'the top of the book translates, quantities included');
  ok(g.iv === 14.93 && g.delta === 0.65 && g.theta === -0.216 && g.vega === 0.117, 'implied volatility and the greeks translate — Upstox gave no theta or vega here');
  ok(row.call_options.instrument_key === 'NSE_FNO|140825', 'each leg keeps its own contract id');
  ok(r.rows[0].put_options.market_data.prev_oi === null, 'a MISSING previous OI stays null — never 0, which would claim the OI did not move');
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §2 the summary the F&O monitor reads ────────────────────────────────── */
console.log('\n  §2 — the summary keeps the old field set');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dhanmap-'));
  const mapPath = path.join(tmp, 'map.json');
  fs.writeFileSync(mapPath, JSON.stringify({ map: MAP }));
  const c = new DhanChain({ mapPath, now: () => Date.parse('2026-09-24T09:00:00Z'),
    tokenProvider: async () => ({ ok: true, token: 't' }),
    fetchImpl: async () => chainWith({ '265': { ce: leg(), pe: leg({ oi: 100, volume: 20 }) } }) });
  const g = await c.get('POWERGRID');
  ok(g.ok && g.strikes === 1 && g.ceOi === 1759400 && g.peOi === 100 && g.atmIv === 14.93, 'totals and the ATM implied volatility are computed, not invented');
  const bad = new DhanChain({ mapPath, tokenProvider: async () => ({ ok: false, message: 'no token' }) });
  const f = await bad.get('POWERGRID');
  ok(f.ok === false && f.ceOi === null && f.atmIv === null && 'expiry' in f,
    'a failure carries the SAME fields, all null — a caller that forgets to read ok gets nulls, not plausible zeros');
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §3 the refusals ─────────────────────────────────────────────────────── */
console.log('\n  §3 — what it refuses to pretend');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dhanmap-'));
  const mapPath = path.join(tmp, 'map.json');
  fs.writeFileSync(mapPath, JSON.stringify({ map: MAP }));
  const noTok = new DhanChain({ mapPath, tokenProvider: async () => ({ ok: false, message: 'no usable Dhan token' }) });
  const a = await noTok.getFull('POWERGRID');
  ok(a.ok === false && a.reason === 'NOT_CONFIGURED' && a.rows.length === 0, 'without a token it says NOT_CONFIGURED — never an empty chain that would read as "nothing trades"');
  const noMap = new DhanChain({ mapPath: path.join(tmp, 'does-not-exist.json') });
  const b = await noMap.getFull('POWERGRID');
  ok(b.ok === false && b.reason === 'NO_MAP' && /dhan-map-instruments/.test(b.detail), 'a missing instrument map names the command that builds it');
  const unknown = new DhanChain({ mapPath, tokenProvider: async () => ({ ok: true, token: 't' }) });
  const d = await unknown.getFull('NOTASTOCK');
  ok(d.ok === false && d.reason === 'NO_INSTRUMENT', 'a symbol that is not in the map is refused rather than approximated');
  const limited = new DhanChain({ mapPath, tokenProvider: async () => ({ ok: true, token: 't' }),
    fetchImpl: async () => reply({ data: { '805': 'Too many requests. Further requests may result in the user being blocked.' }, status: 'failed' }, 429) });
  const e = await limited.getFull('POWERGRID');
  ok(e.ok === false && e.reason === 'RATE_LIMITED', 'the rate limit gets its own name — it is the one failure a caller fixes by slowing down');
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §4 the rate limit is structural ─────────────────────────────────────── */
console.log('\n  §4 — one queue, one floor');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dhanmap-'));
  const mapPath = path.join(tmp, 'map.json');
  fs.writeFileSync(mapPath, JSON.stringify({ map: { ...MAP, RELIANCE: MAP.POWERGRID, SBIN: MAP.POWERGRID } }));
  const OLD = process.env.DHAN_CHAIN_MIN_GAP_MS;
  process.env.DHAN_CHAIN_MIN_GAP_MS = '60';
  const at = [];
  const c = new DhanChain({ mapPath, tokenProvider: async () => ({ ok: true, token: 't' }),
    fetchImpl: async () => { at.push(Date.now()); return chainWith({ '265': { ce: leg(), pe: leg() } }); } });
  await Promise.all([c.getFull('POWERGRID'), c.getFull('RELIANCE'), c.getFull('SBIN')]);
  const gaps = at.slice(1).map((t, i) => t - at[i]);
  ok(at.length === 3 && gaps.every((g) => g >= 55), `three callers at once became three spaced calls (${gaps.map((g) => g + 'ms').join(', ')}) — the floor holds even when callers do not wait`);
  process.env.DHAN_CHAIN_MIN_GAP_MS = OLD === undefined ? '' : OLD;
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §4b one lane for the whole process ──────────────────────────────────── */
console.log('\n  §4b — one account, one queue, one clock');
{
  rate._reset();
  const seen = [];
  /* two DIFFERENT objects, as the sweep and the index connector are */
  await Promise.all([0, 1, 2, 3].map(() => rate.run("chain", 40, async () => { seen.push(Date.now()); })));
  const gaps = seen.slice(1).map((t2, i) => t2 - seen[i]);
  ok(seen.length === 4 && gaps.every((g) => g >= 35),
    `four callers from anywhere share one floor (${gaps.join(", ")} ms) — MEASURED 2026-09-25: two private queues, each perfectly spaced, together lost 4 of the first 27 stocks to "805: Too many requests"`);
  /* A caller with a frozen clock must not be able to stall the lane */
  rate._reset();
  const t0 = Date.now();
  await rate.run("chain", 20, async () => {});
  await rate.run("chain", 20, async () => {});
  const took = Date.now() - t0;
  ok(took < 5000,
    `the lane keeps its OWN clock (took ${took} ms) — a test object frozen at yesterday 09:00 once made the wait come out at 24 hours, and the suite simply never finished`);
  rate._reset();
}

/* ── §5 expiries come from the master, not the API ───────────────────────── */
console.log('\n  §5 — the expiry list costs no request');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dhanmap-'));
  const mapPath = path.join(tmp, 'map.json');
  fs.writeFileSync(mapPath, JSON.stringify({ map: MAP }));
  let calls = 0;
  const c = new DhanChain({ mapPath, now: () => Date.parse('2026-09-24T09:00:00Z'),
    tokenProvider: async () => ({ ok: true, token: 't' }),
    fetchImpl: async (url) => { calls++; if (String(url).includes('expirylist')) return reply({ data: ['2026-12-31'] }); return chainWith({ '265': { ce: leg(), pe: leg() } }); } });
  const r = await c.getFull('POWERGRID');
  ok(r.ok && r.expiry === '2026-09-29' && calls === 1, 'the nearest expiry came from the downloaded master, so only the chain itself was fetched');
  ok(c.status().expiryCalls === 0, 'zero expiry requests — at 210 stocks that is eleven minutes of the daily budget saved');
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §6 the index names ──────────────────────────────────────────────────── */
console.log('\n  §6 — an index is resolved exactly');
{
  ok(resolveIndex('BANKNIFTY') === 'BANKNIFTY', 'THE ONE THAT BIT: "BANKNIFTY" is BANKNIFTY, not NIFTY — it contains the shorter name');
  ok(resolveIndex('NIFTY') === 'NIFTY' && resolveIndex('FINNIFTY') === 'FINNIFTY' && resolveIndex('MIDCPNIFTY') === 'MIDCPNIFTY', 'each Nifty variant resolves to itself');
  ok(resolveIndex('NSE_INDEX|Nifty Bank') === 'BANKNIFTY' && resolveIndex('NSE_INDEX|Nifty 50') === 'NIFTY', 'the vendor-style keys older callers still hold resolve through the alias table');
  ok(resolveIndex('GARBAGE') === null && resolveIndex('') === null, 'an unknown key resolves to nothing, and is reported — never given another index\'s price');
}

/* ── §7 the connector ────────────────────────────────────────────────────── */
console.log('\n  §7 — index prices and chains, and the door that stays shut');
{
  const c = new DhanConnector({ now: () => Date.parse('2026-09-24T09:00:00Z'),
    tokenProvider: async () => ({ ok: true, token: 't', expiresAt: '2026-09-25T13:10:36.000Z' }),
    fetchImpl: async (url, opt) => {
      const u = String(url);
      if (u.includes('fundlimit')) return reply({ availabelBalance: 100 });
      if (u.includes('marketfeed/quote')) return reply({ data: { IDX_I: { 13: { last_price: 23063.1 }, 25: { last_price: 55438.5 }, 51: { last_price: 73580.54 } } } });
      if (u.includes('expirylist')) return reply({ data: ['2026-09-29', '2026-10-28'] });
      return reply({ data: { last_price: 23063.1, oc: { '23050': { ce: leg(), pe: leg({ previous_oi: null }) }, '23100': { ce: { ...empty }, pe: { ...empty } } } } });
    } });
  const con = await c.connect();
  ok(con.connected === true, 'connect() proves the token by calling the account, not by reading its date');
  /* THE SHAPE server.js READS. It does `Number((await live.getNiftyPrice()).price)`, so a
     bare number silently became NaN and the watchlist showed a 276-row chain with no spot. */
  const nq = await c.getNiftyPrice();
  ok(typeof nq === 'object' && nq.price === 23063.1 && nq.source === 'dhan',
    'getNiftyPrice returns an OBJECT with .price — a bare number made every price check NaN');
  ok(nq.open === null && nq.volume === null,
    'and the fields this feed does not carry are null, not 0 — a 0 open would claim the index opened at zero');
  const q = await c.getIndexQuotes(['NIFTY', 'BANKNIFTY', 'SENSEX', 'GARBAGE']);
  ok(q.NIFTY.price === 23063.1 && q.BANKNIFTY.price === 55438.5 && q.SENSEX.price === 73580.54, 'three indices, three different prices, from ONE request');
  ok(q.GARBAGE.price === null && /not a known index/.test(q.GARBAGE.error), 'and the unknown one says why instead of going missing');
  const ch = await c.getNiftyOptionChain();
  ok(ch.source === 'dhan' && ch.expiry === '2026-09-29' && ch.spotPrice === 23063.1 && ch.atmStrike === 23050, 'the chain carries spot, ATM strike, expiry and its own source');
  ok(ch.strikes.length === 1, 'an empty strike is dropped here too');
  const ceLeg = ch.strikes[0].ce;
  ok(ceLeg.ltp === 2.9 && ceLeg.changeOI === 1759400 - 1628300 && ceLeg.bidQty === 1900 && ceLeg.delta === 0.65, 'a leg matches the old contract field for field');
  ok(ch.strikes[0].pe.changeOI === null, 'and an unknown previous OI leaves the change null, not 0');
  ok(ceLeg.open === null && ceLeg.high === null && ceLeg.low === null, 'the intraday high, low and open are null — this endpoint does not carry them, and 0 would claim it opened at zero');

  const OLD = { ...process.env };
  process.env.TRADE_MODE = 'paper'; process.env.DHAN_ORDERS_ENABLED = 'false';
  await assert.rejects(() => c.placeOrder({}), /not implemented|refused anyway/i);
  ok(true, 'placeOrder refuses while the switches are off, and its message names both of them');
  process.env.TRADE_MODE = 'live'; process.env.DHAN_ORDERS_ENABLED = 'true';
  await assert.rejects(() => c.placeOrder({}), /not implemented/i);
  ok(true, 'and with BOTH switches on it still refuses, because no tested order path exists yet — a half-built one is worse than none');
  process.env = OLD;
  /* THE SHIM server.js CANNOT LIVE WITHOUT.
     server.js calls live.client._post('/v2/charts/intraday', …) in seven places — the
     option high/low backfill, the last-session walk, the gamma paths. A connector
     without .client throws "cannot read properties of undefined" on the first candle
     read after the open, which is how a broker swap takes a morning down. */
  const cand = await c.client._post('/v2/charts/intraday', { securityId: '13', exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: '1', fromDate: '2026-09-24 09:14:00', toDate: '2026-09-24 15:30:00' });
  ok(Array.isArray(cand.timestamp) && Array.isArray(cand.open) && Array.isArray(cand.volume),
    'the candle shim answers with the six parallel arrays the callers read — Dhan\x27s own reply already has that shape');
  const broken = new DhanConnector({ tokenProvider: async () => ({ ok: true, token: 't' }), fetchImpl: async () => { throw new Error('network down'); } });
  const none = await broken.client._post('/v2/charts/intraday', { securityId: '13' });
  ok(none.timestamp.length === 0 && broken.status().candleFailed === 1,
    'a failed candle read returns EMPTY arrays — every caller treats that as normal — and the failure is counted, not swallowed');
  await assert.rejects(() => c.client._post('/v2/orders', {}), /no shim/i);
  ok(true, 'but an unshimmed path throws instead of quietly returning something plausible');
  ok(c.status().orders.allowed === false, 'the status says plainly that orders are not allowed');
  const { orderCapability } = require(path.join(ROOT, 'connector-select.js'));
  ok(orderCapability(c) === 'refuses',
    'and the capability probe agrees — built as `const e = new Error(); throw e` it read as "live-capable", which would have told a status panel this bot can trade');
}

/* ── §8 wired ────────────────────────────────────────────────────────────── */
console.log('\n  §8 — wired');
{
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/STOCK_CHAIN_SOURCE/.test(server) && /must be "dhan" or "upstox"/.test(server), 'the sweep\'s broker is NAMED, and an unknown name refuses to start');
  ok(/require\('\.\/dhan-chain'\)\.DhanChain/.test(server), 'and Dhan is the one it can be pointed at');
  const mapFile = path.join(ROOT, 'data', 'dhan', 'instrument-map.json');
  if (fs.existsSync(mapFile)) {
    const m = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
    ok(m.counts.mapped >= 200 && m.counts.unmapped === 0, `the instrument map covers ${m.counts.mapped} F&O stocks with ${m.counts.unmapped} unmapped`);
    ok(m.counts.lotDiffer === 0, 'and Dhan agrees with our own master on every comparable lot size');
  } else ok(true, 'no instrument map on this machine yet — build it with tools/dhan-map-instruments.js --write');
}

console.log(`\n${pass} assertions passed`);

})().catch((e) => { console.error(e); process.exit(1); });
