'use strict';
/**
 * S1 after-market batch 2026-10-12 — T68 (index chains first in the shared chain lane, per-index
 * chain age, outage cause), T74 (payoff scenarios), T75 (chainAt on OI routes), T76 (pattern
 * signal evidence + naked-short notes + registry lot).
 *
 *   @test:unit @test:regression @test:characterization
 *
 * Nothing here calls a broker: the connector is driven through a fake fetchImpl, and the lane
 * runs with a short gap so the timing assertions take well under a second.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
process.env.DHAN_CHAIN_MIN_GAP_MS = '60';          // fast lane for the test; production is 3100
process.env.DHAN_INDEX_CHAIN_DUE_MS = '1000';
process.env.DHAN_INDEX_CHAIN_HIGH_PER_WINDOW = '3';
const rate = require(path.join(ROOT, 'dhan-rate.js'));
const DhanConnector = require(path.join(ROOT, 'dhan-connector.js'));
const { FeedHealth } = require(path.join(ROOT, 'feed-health.js'));
const pe = require(path.join(ROOT, 'payoff-engine.js'));
const cp = require(path.join(ROOT, 'candlestick-patterns.js'));

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log('  ✓ ' + m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reply = (body, status = 200) => ({ status, text: async () => JSON.stringify(body) });

(async () => {
  console.log('\n§1 T68 — the shared chain lane: index chains go next, the rate does not rise');
  {
    rate._reset();
    const GAP = 60, starts = [], order = [];
    const job = (tag) => () => { starts.push(Date.now()); order.push(tag); return sleep(5); };
    const all = [];
    for (let i = 0; i < 5; i++) all.push(rate.run('chain', GAP, job('sweep' + i)));
    await sleep(5);                                  // sweep0 is in flight, sweep1..4 queued
    all.push(rate.run('chain', GAP, job('NIFTY'), { priority: 'high' }));
    await Promise.all(all);
    ok(order[0] === 'sweep0' && order[1] === 'NIFTY',
      `a due index chain is the NEXT call after the one in flight (order: ${order.join(', ')})`);
    ok(order.slice(2).join(',') === 'sweep1,sweep2,sweep3,sweep4', 'and the sweep resumes in its own order — it yielded one slot, lost nothing');
    const gaps = starts.slice(1).map((t, i) => t - starts[i]);
    ok(gaps.every((g) => g >= GAP - 5), `every start is ≥ the lane gap apart (min ${Math.min(...gaps)} ms vs ${GAP}) — total rate unchanged`);
    const win = starts[starts.length - 1] - starts[0];
    ok((starts.length - 1) / (win / 1000) <= 1000 / GAP + 0.5, 'requests per second across the run never exceed 1 / gap');
  }

  console.log('\n§2 T68 — connector: due → high priority, capped per window; arrival hook; chain ages');
  {
    rate._reset();
    let chainPosts = 0;
    const c = new DhanConnector({
      tokenProvider: async () => ({ ok: true, token: 't' }),
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes('expirylist')) return reply({ data: ['2099-01-01'] });
        chainPosts++;
        return reply({ data: { last_price: 100, oc: { '100': { ce: { last_price: 5, oi: 10, volume: 1, previous_oi: 8 }, pe: { last_price: 4, oi: 12, volume: 2, previous_oi: 11 } } } } });
      },
    });
    const seen = [];
    c.onChainArrival = (inst, chain, info) => seen.push({ inst, at: info.at, waitMs: info.waitMs, priority: info.priority, strikes: chain.strikes.length });
    ok(c._indexChainPriority('NIFTY') === 'high', 'an index never read is due → high priority');
    c._highGrants = [];
    const ch = await c.getNiftyOptionChain();
    ok(ch.strikes.length === 1 && chainPosts === 1, 'the chain is fetched once');
    ok(seen.length === 1 && seen[0].inst === 'NIFTY' && seen[0].priority === 'high' && Number.isFinite(seen[0].waitMs),
      'the arrival listener fires once, with the arrival time, the lane wait and the priority used');
    await c.getNiftyOptionChain();
    ok(seen.length === 1, 'a cached read (inside the lane gap) is NOT a second arrival');
    ok(c._indexChainPriority('NIFTY') === null, 'a fresh index chain (younger than the due window) waits in the ordinary queue');
    const ages = c.chainAges();
    ok(ages.NIFTY && ages.NIFTY.lastChainAt === seen[0].at && ages.NIFTY.reads === 1 && ages.NIFTY.highPriorityReads === 1 && ages.NIFTY.ageSec >= 0,
      'chainAges() reports per-index lastChainAt, age, reads and the wait');
    ok(c.status().indexChains.NIFTY.reads === 1, 'and status() carries it');
    c._highGrants = [];
    const grants = ['A', 'B', 'C', 'D', 'E'].map((x) => c._indexChainPriority(x));
    ok(grants.filter(Boolean).length === 3 && grants[3] === null && grants[4] === null,
      'at most 3 high grants per due window — the sweep keeps the rest of the lane');
    c.onChainArrival = () => { throw new Error('listener bug'); };
    c._chainCache = {};
    const ch2 = await c.getNiftyOptionChain();
    ok(ch2 && ch2.strikes.length === 1, 'a throwing listener never loses the chain');
  }

  console.log('\n§3 T68 — feed-health: per-index chain age, outage still opens, the reason names the cause');
  {
    let now = 1_000_000;
    const logs = [];
    const fh = new FeedHealth({ now: () => now, log: { log: () => {}, warn: () => {}, error: (m) => logs.push(m) },
      causeOf: (chains) => `chain budget busy: stock sweep — 4 request(s) queued; index chains: ${Object.entries(chains).map(([k, c]) => `${k} ${c.ageSec}s ago`).join(', ')}` });
    fh.notePoll({ ok: true, instrumentsReturned: 2, targetIntervalMs: 2500 });
    fh.noteChainArrival('NIFTY', now, { waitMs: 3200, priority: 'high' });
    now += 45000;
    const s = fh.status();
    ok(s.level === 'OUTAGE' && s.outage === true, 'no observed chain for > 30 s is still an OUTAGE — nothing hidden');
    ok(/no successful poll for 45000 ms — cause: chain budget busy: stock sweep/.test(s.openOutage.reason), `the outage reason names the cause (${s.openOutage.reason.slice(0, 80)}…)`);
    ok(s.openOutage.cause && s.chains.NIFTY.ageSec === 45 && s.chains.NIFTY.lastWaitMs === 3200, 'status().chains gives each index its age and last lane wait');
    const fh2 = new FeedHealth({ now: () => now, log: { log: () => {}, warn: () => {}, error: () => {} }, causeOf: () => { throw new Error('boom'); } });
    fh2.notePoll({ ok: true }); now += 40000;
    ok(/cause: cause unknown \(boom\)/.test(fh2.status().openOutage.reason), 'a failing cause function says so — it never suppresses the outage');
    ok(new FeedHealth({}).noteChainArrival('', 1) === null, 'a nameless arrival is refused');
  }

  console.log('\n§4 T68/T75 — server.js wiring (static: server.js boots engines on require)');
  {
    const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
    ok(/live\.onChainArrival = _onIndexChainArrival/.test(src), 'server.js listens to every index-chain arrival at the connector');
    ok(/!_feedAlreadyObserved\(inst, data\.chainAt\)\) _observeChain\(inst, data\)/.test(src), 'a snapshot built from an already-observed arrival is not counted twice');
    ok(/feedHealth\.causeOf = _feedCause/.test(src), 'the outage reason is given a cause');
    ok(/app\.get\('\/api\/feed\/index-chains'/.test(src), 'GET /api/feed/index-chains exposes per-index chain age + lane wait');
    const oiChange = src.slice(src.indexOf("app.get('/api/oi-change'"), src.indexOf("app.get('/api/oi-signals'"));
    const oiSignals = src.slice(src.indexOf("app.get('/api/oi-signals'"), src.indexOf("app.get('/api/oi-signals'") + 6000);
    for (const [name, body] of [['oi-change', oiChange], ['oi-signals', oiSignals]]) {
      ok(/chainAt, chainAgeSec:/.test(body), `/api/${name} replies with chainAt + chainAgeSec`);
      ok(!/Number\(s\.ce\?\.oi \|\| 0\)/.test(body) && /_numOrNull\(s\.ce\?\.oi\)/.test(body), `/api/${name}: an absent OI stays null, not 0`);
    }
  }

  console.log('\n§5 T74 — payoff scenarios');
  {
    ok(pe.validateScenarios(undefined).ok && pe.validateScenarios(undefined).rows === null, 'no scenarios → nothing to do');
    ok(!pe.validateScenarios({}).ok, 'a non-array is refused');
    ok(!pe.validateScenarios(new Array(51).fill({ dSpotPct: 1 })).ok && pe.validateScenarios(new Array(50).fill({ dSpotPct: 1 })).ok, 'cap is 50 scenarios');
    ok(/scenarios\[1\]\.dIvPts is not a number/.test(pe.validateScenarios([{ dSpotPct: 1 }, { dIvPts: 'x' }]).error), 'a bad field is refused with its index');
    ok(!pe.validateScenarios([{ dSpotPct: 80 }]).ok && !pe.validateScenarios([{ days: -1 }]).ok, 'out-of-range values are refused, not clamped');
    const legs = [{ type: 'CE', side: 'BUY', strike: 24000, premium: 150, iv: 14 }];
    const v = pe.validateScenarios([{ dSpotPct: 0, dIvPts: 0, days: 0 }, { dSpotPct: 2, dIvPts: 0, days: 0 }, { dSpotPct: 0, dIvPts: 0, days: 30 }, { dSpotPct: 0, dIvPts: 5, days: 0 }]);
    const out = pe.buildPayoff(legs, { spot: 24000, dteDays: 5, lotSize: 65, pricing: 'ltp', scenarios: v.rows });
    ok(Array.isArray(out.scenarios) && out.scenarios.length === 4, 'one row per scenario');
    ok(out.scenarios[0].pnl === out.scenarioBasisGap, 'the 0/0/0 row equals the model-vs-fill basis gap (reported, not hidden)');
    ok(out.scenarios[1].pnl > out.scenarios[0].pnl, 'a long call gains when spot rises');
    const atm = pe.bsPrice('CE', 24000, 24000, 0.14, 0, 0.06);
    ok(atm === 0 && out.scenarios[2].legs[0].price === 0 && out.scenarios[2].pnl === -150 * 65, 'past expiry the leg is worth its intrinsic (ATM → 0): pnl = −premium × qty');
    ok(out.scenarios[3].pnl > out.scenarios[0].pnl, 'a long option gains when IV rises');
    ok(out.scenarios[0].pnlNet !== null && out.scenarios[0].pnlNet < out.scenarios[0].pnl, 'pnlNet takes the exit-at-market cost off');
    ok(out.legs[0].greeks && out.legs[0].greeks.delta > 0 && out.legs[0].ivAssumed === false, 'per-leg greeks (₹ position, signed) and ivAssumed=false when the leg had an IV');
    const short = pe.buildPayoff([{ type: 'CE', side: 'SELL', strike: 24100, premium: 80 }], { spot: 24000, dteDays: 5, lotSize: 65, pricing: 'ltp', scenarios: v.rows });
    ok(short.legs[0].greeks.delta < 0 && short.legs[0].ivAssumed === true, 'a short leg has negative delta; a leg with no IV is marked ivAssumed');
    const noPrem = pe.buildPayoff([{ type: 'CE', side: 'BUY', strike: 24000, premium: 0 }], { spot: 24000, dteDays: 5, lotSize: 65, pricing: 'ltp', scenarios: v.rows });
    ok(noPrem.scenarios.every((r) => r.pnl === null && r.pnlNet === null), 'a leg with no premium makes the row null — a 0 fill is not a price');
    ok(pe.buildPayoff(legs, { spot: 24000, dteDays: 5, lotSize: 65 }).scenarios === null, 'without scenarios the reply carries scenarios: null (shape unchanged otherwise)');
  }

  console.log('\n§6 T76 — pattern signals: evidence, naked-short notes, registry lot');
  {
    const a = { atm: 24000, step: 50, rows: [{ strike: 24000, ce: { ltp: 100 }, pe: { ltp: 90 } }, { strike: 24050, ce: { ltp: 70 } }, { strike: 23950, pe: { ltp: 60 } }] };
    const bear = cp.recommendStrikes('BEARISH', a, 65), bull = cp.recommendStrikes('BULLISH', a, 65);
    ok(!/defined/.test(bear.sell.note) && /UNBOUNDED/.test(bear.sell.note), 'a single short call is described as naked / unbounded, not "defined cap"');
    ok(!/defined/.test(bull.sell.note) && /naked/.test(bull.sell.note), 'a single short put is described as naked, not "defined floor"');
    const nl = cp.recommendStrikes('BEARISH', a, null);
    ok(nl.buy.lot === null && nl.buy.value === null, 'an unknown lot gives a null ₹ value, not ltp × 0');
    ok(bear.buy.value === 90 * 65, 'a known lot still prices the leg');
    const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
    ok(/evidence: _psEvidence\(inst, tf\.m, sig\.pattern && sig\.pattern\.name\)/.test(src), '/api/pattern-signals attaches evidence to every signal');
    ok(/verdict: 'UNMEASURED', n: 0, pf: null/.test(src) && /n >= 30 \? 'MEASURED' : 'INSUFFICIENT'/.test(src), 'evidence defaults to UNMEASURED n=0; a stored row below n=30 is INSUFFICIENT, never MEASURED');
    ok(!fs.existsSync(path.join(ROOT, 'data', 'pattern-signals-evidence.json')), 'and no stored measurement exists today — so every signal ships UNMEASURED');
    const ps = src.slice(src.indexOf('const PS_INSTS = {'), src.indexOf('const PS_TFS'));
    ok(!/LOT_SIZE\s*\|\|\s*\d+/.test(ps) && /_psRegistryLot\('NIFTY'\)/.test(ps), 'PS_INSTS lots come from the registry — no private 65/30/20 fallback');
  }

  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error('FAIL:', e && e.message); process.exit(1); });
