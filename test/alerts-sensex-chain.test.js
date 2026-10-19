'use strict';
/* @test:unit — T86 (docs/198 §61): where alerts-engine's SENSEX option chain comes from, and how fresh it is.
   STEP 1 (characterization, run BEFORE the change — output kept in backups/T86_2026-10-12/characterization-before.txt):
     SENSEX was read from /api/options/analytics (Sensibull), stamped with the POLL time (age invisible), IV as strings.
   STEP 2 (this file now): SENSEX comes from the Dhan chain the bot loop already fetched (/api/index-chain/latest —
   never fetches), with chainAt / stale / source / bars like NIFTY; unavailable, stale or undated → fail CLOSED
   ("SENSEX input unavailable — no SENSEX alerts"), never last-close data, no minute-record fallback. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const AE = require('../alerts-engine.js');
const { AlertsEngine, CHAIN_SOURCES, CHAIN_MAX_AGE_MS, NMIN, OPEN } = AE;
const ROOT = path.join(__dirname, '..');

console.log('alerts-sensex-chain (T86)\n');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-sx-'));
const T = Date.parse('2026-10-13T10:00:20+05:30');   // a Tuesday session minute

/* the Sensibull route as the running bot served it at 21:35 IST on 2026-10-12 (the fields below copied from the full
   probe in backups/T86_2026-10-12/sensibull-analytics-probe-2026-10-12T2135IST.json — backups/ is not in git) */
const PROBE = { spotPrice: 71924.68, atmStrike: 71900, dataSource: 'Sensibull/BFO', expiry: '2026-10-15',
  lastUpdated: '2026-10-12T15:32:00+05:30', priceAt: '2026-10-12T16:04:59.861Z',
  priceSource: { vendor: 'sensibull', note: 'last market close per sensibull-fetcher.js, not the broker chain', writesTracker: false },
  optionChain: [{ strike: 71900, ce: { ltp: '412.15', oi: 389140, volume: 6546480, iv: '15.33' }, pe: { ltp: '459.00', oi: 256780, volume: 14385200, iv: '19.63' } }] };
const dhanSensex = (chainAt, extra = {}) => ({ ok: true, inst: 'SENSEX', source: 'dhan', segment: 'BSE_FNO', fetched: false, bars: 'sampled',
  expiry: '2026-10-15', spotPrice: 71925, atmStrike: 71900, chainAt, chainAgeSec: chainAt == null ? null : (T - chainAt) / 1000,
  optionChain: [71800, 71900, 72000].map((k) => ({ strike: k, ce: { ltp: 410.5, oi: 389140, changeOI: 1200, volume: 6546480, iv: 15.33 }, pe: { ltp: 380.1, oi: 412000, changeOI: -300, volume: 5120000, iv: 15.1 } })), ...extra });
const nifty = (chainAt) => ({ spotPrice: 25000, atmStrike: 25000, ...(chainAt === undefined ? {} : { chainAt, source: 'dhan' }),
  optionChain: [{ strike: 25000, ce: { ltp: 100, oi: 1, volume: 1, iv: 12 }, pe: { ltp: 90, oi: 1, volume: 1, iv: 12 } }] });

function engine(routes) {
  const asked = [];
  const E = new AlertsEngine({ now: () => T, dir: fs.mkdtempSync(path.join(tmp, 'e-')), configFile: path.join(tmp, 'alerts.json'), noBuild: true,
    fetch: async (u) => { asked.push(u); for (const [re, v] of routes) if (re.test(u)) { if (v instanceof Error) throw v; return typeof v === 'function' ? v() : v; } throw new Error('no fixture for ' + u); } });
  return { E, asked };
}

(async () => {
  /* ── the facts STEP 1 measured, kept as data ── */
  {
    const ageMin = Math.round((Date.parse(PROBE.priceAt) - Date.parse(PROBE.lastUpdated)) / 60e3);
    ok(PROBE.dataSource === 'Sensibull/BFO' && /last market close/.test(PROBE.priceSource.note) && ageMin === 363,
      `MEASURED 21:35 IST 2026-10-12: the Sensibull chain's own stamp was 15:32 IST (${ageMin} min old) — the route says "last market close"; intraday age UNKNOWN (market closed when measured)`);
    ok(typeof PROBE.optionChain[0].ce.iv === 'string', 'MEASURED: Sensibull IV is a string → the engine\'s isNum() refused it → SENSEX IV rules never had an IV before T86');
  }

  /* ── 1. the route: SENSEX is the Dhan chain, never the Sensibull route ── */
  {
    ok(CHAIN_SOURCES.find((s) => s[0] === 'SENSEX')[1] === '/api/index-chain/latest?inst=SENSEX' && CHAIN_SOURCES.find((s) => s[0] === 'SENSEX')[2] === true,
      'SENSEX input = /api/index-chain/latest?inst=SENSEX, chainAt required');
    const src = fs.readFileSync(path.join(ROOT, 'alerts-engine.js'), 'utf8');
    ok(!/['"`]\/api\/options\/analytics['"`]/.test(src), 'alerts-engine.js names the Sensibull route nowhere (no fallback to last-close data)');
    const { E, asked } = engine([[/index-chain\/latest/, dhanSensex(T - 5e3)], [/nifty\/options/, nifty(T - 2e3)], [/banknifty\/options/, nifty(T - 2e3)], [/options\/analytics/, PROBE]]);
    const out = await E.readChains(T);
    ok(!asked.some((u) => /^\/api\/options\/analytics/.test(u)), 'a tick never asks the Sensibull route');
    ok(out.SENSEX && out.SENSEX.chainAt === T - 5e3 && out.SENSEX.stale === false && out.SENSEX.source === 'dhan' && out.SENSEX.bars === 'sampled' && out.SENSEX.at === T,
      'fresh Dhan SENSEX chain (5 s old) → used; chainAt / stale:false / source dhan / bars sampled; at = poll time (history grid unchanged)');
    ok(out.SENSEX.rows[0].ce.iv === 15.33 && out.SENSEX.spot === 71925, 'SENSEX IV is now a number (the IV rules can read it) and spot is the broker underlying');
    const inp = E.inputs['chain:SENSEX'];
    ok(inp.ok && inp.ageSec === 5 && inp.stale === false && inp.url === '/api/index-chain/latest?inst=SENSEX' && inp.bars === 'sampled', 'the input panel shows url, age 5 s, stale:false, bars sampled');
    ok(out.NIFTY && out.NIFTY.chainAt === T - 2e3 && E.inputs['chain:NIFTY'].stale === false, 'NIFTY carries the same labels (chainAt from its analytics route)');
  }

  /* ── 2. fail closed ── */
  {
    const cases = [
      ['stale (120 s old)', dhanSensex(T - 120e3), /stale: the chain arrived 120 s ago/],
      ['no chainAt', dhanSensex(null), /no chainAt/],
      ['route 503 (no chain held)', { ok: false, inst: 'SENSEX', code: 'NO_CHAIN', optionChain: [], error: 'no SENSEX chain has arrived from the broker yet (this route never fetches)' }, /no SENSEX chain has arrived/],
      ['route missing (old server: 404 not JSON)', new Error('Unexpected token < in JSON'), /Unexpected token/],
    ];
    for (const [name, fx, re] of cases) {
      const { E, asked } = engine([[/index-chain\/latest/, fx], [/nifty\/options/, nifty(T - 2e3)], [/banknifty\/options/, nifty(T - 2e3)], [/options\/analytics/, PROBE]]);
      const out = await E.readChains(T);
      const inp = E.inputs['chain:SENSEX'];
      ok(out.SENSEX === null && !inp.ok && /^SENSEX input unavailable — no SENSEX alerts/.test(inp.error) && re.test(inp.error) && !asked.some((u) => /^\/api\/options\/analytics/.test(u)),
        `${name} → SENSEX null, "SENSEX input unavailable — no SENSEX alerts", Sensibull NOT asked`);
    }
    ok(CHAIN_MAX_AGE_MS === 60e3, 'the stale limit is 60 s (bot loop reads SENSEX every ~4.5 s + lane wait)');
    const { E } = engine([[/index-chain\/latest/, dhanSensex(T - 5e3)], [/banknifty\/options/, nifty(T - 61e3)], [/nifty\/options/, nifty()]]);
    const out = await E.readChains(T);
    ok(out.NIFTY && out.NIFTY.chainAt === null && E.inputs['chain:NIFTY'].stale === null, 'NIFTY without chainAt (server before the restart) is still read — stale:null = unknown, as before');
    ok(out.BANKNIFTY === null && E.inputs['chain:BANKNIFTY'].stale === true && !/SENSEX/.test(E.inputs['chain:BANKNIFTY'].error), 'the same 60 s rule applies to BANKNIFTY / NIFTY when they carry a chainAt');
  }

  /* ── 3. no SENSEX contracts without its chain (no minute-record parity fallback); NIFTY keeps its fallback ── */
  {
    const { E } = engine([]);
    const ser = (v) => { const p = new Float32Array(NMIN).fill(NaN); for (let i = 0; i <= 45; i++) p[i] = v; return p; };
    const c = new Map();
    for (const [sym, k, ce, pe] of [['SENSEX', 71900, 410, 385], ['NIFTY', 25000, 100, 90]]) {
      c.set(`${sym}|CE|${k}`, { sym, type: 'CE', strike: k, p: ser(ce) });
      c.set(`${sym}|PE|${k}`, { sym, type: 'PE', strike: k, p: ser(pe) });
    }
    const ctx = { t: T, day: '2026-10-13', m: OPEN + 45, chains: { NIFTY: null, BANKNIFTY: null, SENSEX: null }, index: { c }, stock: null, ws: null };
    const C = E.contracts(ctx);
    ok(!C.some((x) => x.sym === 'SENSEX'), 'SENSEX chain null → zero SENSEX contracts (fail closed, the minute record is NOT used)');
    ok(C.some((x) => x.sym === 'NIFTY' && x.fromMinutes), 'NIFTY chain null → the existing minute-record fallback is unchanged');
  }

  /* ── 4. the route never fetches; the connector peek never fetches ── */
  {
    const s = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
    const i = s.indexOf("app.get('/api/index-chain/latest'"); const body = s.slice(i, s.indexOf('\n});', i));
    ok(i > 0 && /live\.peekChain\(inst\)/.test(body) && !/getOptionChain|getNiftyOptionChain|getBankNiftyOptionChain|_chain\(|_fetchChain|getIndexOptionChain|await /.test(body),
      'server.js /api/index-chain/latest reads live.peekChain only — no chain fetch, no await (zero extra chain-lane load)');
    ok(/chainAt/.test(body) && /bars: 'sampled'/.test(body) && /status\(503\)/.test(body), 'the route returns chainAt + bars, and 503 when no chain is held');
    const { DhanConnector } = (() => { try { return require('../dhan-connector.js'); } catch (e) { return {}; } })();
    const proto = DhanConnector ? DhanConnector.prototype : null;
    if (proto && typeof proto.peekChain === 'function') {
      let fetched = 0;
      const fake = { _chainCache: { SENSEX: { at: T - 3e3, data: { strikes: [{ strike: 1 }] }, promise: null } }, _fetchChain: () => { fetched++; }, _chain: () => { fetched++; } };
      const p = proto.peekChain.call(fake, 'sensex'), none = proto.peekChain.call(fake, 'NIFTY');
      ok(p && p.at === T - 3e3 && none === null && fetched === 0, 'connector.peekChain returns the cached {at,data} or null and never fetches');
    } else {
      const src = fs.readFileSync(path.join(ROOT, 'dhan-connector.js'), 'utf8');
      const j = src.indexOf('  peekChain(inst) {'); const b = src.slice(j, src.indexOf('\n  }', j));
      ok(j > 0 && /_chainCache/.test(b) && !/_fetchChain|_chain\(|await/.test(b), 'connector.peekChain reads _chainCache only and never fetches');
    }
    /* T88 (docs/198 §62): gamma-blast moved to the Dhan chain; /api/options/analytics was the one Sensibull route
       left (stale:true). T136 (docs/198 §66): that one is retired too — 410 ROUTE_RETIRED, no Sensibull read. */
    const retired = ['app.get("/api/options/analytics"'].every((r) => {
      const k = s.indexOf(r); const b = s.slice(k, s.indexOf('\n});', k)); return k > 0 && /status\(410\)/.test(b) && /ROUTE_RETIRED/.test(b) && !/getChainAroundATM\(/.test(b);
    });
    ok(retired, 'the last Sensibull route (analytics) is retired: 410 ROUTE_RETIRED, no getChainAroundATM (gamma-blast moved by T88)');
    { const k = s.indexOf('app.get("/api/options/gamma-blast"'); const b = s.slice(k, s.indexOf('\n});', k));
      ok(k > 0 && /_sx\.readSensexChain\(live\)/.test(b) && !/getChainAroundATM\(/.test(b), '/api/options/gamma-blast reads the Dhan chain the bot holds (T88), never Sensibull'); }
    /* T87 (docs/228 T87): SENSEX /api/position is no longer a Sensibull consumer — it reads the Dhan chain via peekChain */
    { const k = s.indexOf('app.get("/api/position"'); const b = s.slice(k, s.indexOf('\n});', k));
      ok(k > 0 && /peekChain\('SENSEX'\)/.test(b) && /'dhan-chain'/.test(b) && !/getChainAroundATM|sensibull-last-close/.test(b),
        'SENSEX /api/position prices from the Dhan chain the bot holds (peekChain), never Sensibull (T87)'); }
  }
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
