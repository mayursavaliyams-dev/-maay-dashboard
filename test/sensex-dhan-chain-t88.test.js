'use strict';
/**
 * T88 (docs/198 §62) — the last SENSEX readers of the Sensibull fetcher ("last market close") now read the Dhan
 * SENSEX chain the bot loop already holds (live.peekChain via sensex-dhan-chain.js — no fetch, 0 extra broker calls):
 *   A. GET /api/options/gamma-blast (+ ?ai=1 Claude advisory)   B. /api/selftest chainSx   C. pattern-signals SENSEX
 * Fresh = chainAt set and <= 60 s old (the T86/T87 rule). Anything else fails CLOSED ("SENSEX input unavailable"),
 * never a Sensibull fallback. The one route that keeps Sensibull (/api/options/analytics) says stale:true.
 *
 * STAGE 1 (characterization of the unfixed code, 6 assertions passed 2026-10-12 22:5x IST):
 *   backups/T88_2026-10-12/t88.characterization.test.js + characterization-before.txt (backups/ is not in git).
 *
 * Route code is sliced out of the real server.js and run with stub dependencies (no boot, no broker).
 * @test:characterization @test:failure @test:regression @test:unit
 */
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
const S = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const SX = require('../sensex-dhan-chain.js');
const OptionAnalyzer = require('../option-analyzer.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const slice = (a, b) => { const i = S.indexOf(a); if (i < 0) throw new Error('marker ' + a); const j = S.indexOf(b, i + a.length); if (j < 0) throw new Error('end ' + b); return S.slice(i, j); };
const fakeRes = () => { const r = { code: 200, body: null }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };
const numOrNull = (...v) => { for (const x of v) { const k = Number(x); if (x !== null && x !== undefined && x !== '' && Number.isFinite(k)) return k; } return null; };

const NOW = Date.now();
const K = []; for (let k = 70000; k <= 74000; k += 100) K.push(k);       // 41 strikes, like a broker chain (Sensibull gave ATM ±10)
const chainData = (extra = {}) => ({ source: 'dhan', expiry: '2026-10-15', spotPrice: 71925, atmStrike: 71900,
  strikes: K.map((k) => ({ strike: k, ce: { securityId: 'c' + k, ltp: Math.max(1, 71925 - k + 300) / 2, oi: 1000 + (k % 700), changeOI: 50, volume: 9, iv: 15 },
    pe: { securityId: 'p' + k, ltp: Math.max(1, k - 71925 + 300) / 2, oi: 1500 + (k % 300), changeOI: -20, volume: 9, iv: 16 } })), ...extra });
/* chain: 'none' | 'nopeek' | { ageMs | at, data, throws } */
function mkLive(chain, calls) {
  if (chain === 'nopeek') return {};
  return { peekChain: (inst) => { calls.peek = (calls.peek || 0) + 1; calls.inst = inst;
    if (chain === 'none') return null; if (chain.throws) throw new Error('cache broken');
    return { at: 'at' in chain ? chain.at : Date.now() - (chain.ageMs || 0), data: chain.data || chainData() }; } };
}

(async () => {
  console.log('sensex-dhan-chain (T88)\n');
  /* ── 0. the reader ── */
  {
    const c = {};
    const f = SX.readSensexChain(mkLive({ ageMs: 5000 }, c));
    ok(f.ok && c.inst === 'SENSEX' && f.source === 'dhan-chain' && f.fetched === false && f.ageSec >= 5 && f.ageSec < 8 && f.maxAgeSec === 60, 'fresh (5 s) → ok, source dhan-chain, fetched:false, age, limit 60 s');
    ok(SX.readSensexChain(mkLive({ ageMs: 59000 }, {})).ok && !SX.readSensexChain(mkLive({ ageMs: 61000 }, {})).ok, 'boundary: 59 s fresh, 61 s unavailable');
    const cases = [['stale 10 min', { ageMs: 600000 }, /600 s old \(limit 60 s\)/], ['nothing held', 'none', /no SENSEX chain held/],
      ['no peekChain on the connector', 'nopeek', /no broker chain cache/], ['peek throws', { throws: true }, /cache broken/],
      ['empty strikes', { ageMs: 1000, data: chainData({ strikes: [] }) }, /no SENSEX chain held/]];
    for (const at of [undefined, null, 0, 'x']) cases.push([`undated (at=${at})`, { at }, /no arrival time/]);
    for (const [name, ch, re] of cases) { const r = SX.readSensexChain(mkLive(ch, {})); ok(!r.ok && re.test(r.reason) && /^SENSEX input unavailable — /.test(SX.unavailable(r)), `${name} → unavailable (${r.reason})`); }
    const a = SX.toAnalyzerChain(chainData(), 71925, 10);
    ok(a.strikes.length === 21 && a.strikes[10].strike === 71900 && a.expiry === '2026-10-15', 'analyzer chain = ATM ±10 strikes around the chain spot (the window Sensibull gave)');
    ok(a.strikes.every((s) => typeof s.ce.ltp === 'number' && typeof s.pe.ltp === 'number') && a.strikes[10].ce.changeOI === 50 && a.strikes[10].ce.token === 'c71900',
      'numeric LTPs (Sensibull sent strings), real changeOI, token = Dhan securityId');
    const z = SX.toAnalyzerChain(chainData({ strikes: [{ strike: 71900, ce: { ltp: null }, pe: {} }] }), 71925);
    ok(z.strikes[0].ce.ltp === 0 && z.strikes[0].pe.ltp === 0 && z.strikes[0].ce.oi === null, 'an absent LTP → 0 (analyzer: "no IV" default), an absent OI stays null');
    const p = SX.patternAnalytics(f, 100);
    const tCe = K.reduce((s, k) => s + 1000 + (k % 700), 0), tPe = K.reduce((s, k) => s + 1500 + (k % 300), 0);
    ok(p.pcr === +(tPe / tCe).toFixed(2) && p.spot === 71925 && p.atm === 71900 && p.rows.length === 41 && p.iv === 15.5 && p.ivPctile === null,
      `pattern analytics: PCR ${p.pcr} = ΣPE OI / ΣCE OI, spot / ATM from the chain, avg IV 15.5, ivPctile null`);
    ok(Number.isFinite(p.maxPain) && K.includes(p.maxPain) && p.source === 'dhan-chain' && p.stale === false && p.chainAt === f.chainAt, `max pain ${p.maxPain} is a chain strike; labelled dhan-chain, stale:false, chainAt`);
  }

  /* ── A. /api/options/gamma-blast ── */
  const MARK = 'const _sx = ' + 'requ' + "ire('./sensex-dhan-chain');";   // split so repo-integrity does not read it as a require of test/
  const ROUTE = slice(MARK, '// Get Database Stats').replace(MARK, 'const _sx = SXMOD;');
  async function gamma(chain, query = {}, opts = {}) {
    const calls = { sb: 0, price: 0, ai: 0, aiArgs: null };
    const handlers = {}; const app = { get: (p, ...f) => { handlers[p] = f[f.length - 1]; } };
    const shared = new OptionAnalyzer(); shared.optionChain = ['UNTOUCHED'];
    const deps = { SXMOD: SX, live: mkLive(chain, calls), _numOrNull: numOrNull, OptionAnalyzer,
      getLivePrice: async () => { calls.price++; return 71925; }, getChainAroundATM: async () => { calls.sb++; return { strikes: [] }; },
      optionAnalyzer: shared, _dataHealth: { status: opts.health || 'OK' }, vwap: null, aiLogger: { logSignal() {} },
      claudeGammaBlast: async (a) => { calls.ai++; calls.aiArgs = a; return { setup: 'bullish', probability: 60, valid: true }; } };
    const k = Object.keys(deps);
    new Function('app', ...k, ROUTE)(app, ...k.map((x) => deps[x]));
    const res = fakeRes(); await handlers['/api/options/gamma-blast']({ query }, res);
    return { res, calls, shared };
  }
  {
    const { res, calls, shared } = await gamma({ ageMs: 4000 });
    ok(res.code === 200 && typeof res.body.blastLevel === 'string' && res.body.source === 'dhan-chain' && res.body.stale === false && res.body.fetched === false
      && typeof res.body.chainAt === 'string' && res.body.chainAgeSec >= 4 && res.body.maxAgeSec === 60, 'fresh Dhan chain (4 s) → 200 blast, source dhan-chain, stale:false, chainAt + age');
    ok(calls.sb === 0 && calls.price === 0 && calls.peek === 1, 'Sensibull never called, no getLivePrice quote read (spot = the chain\'s underlying) → 0 extra broker calls');
    ok(shared.optionChain[0] === 'UNTOUCHED', 'the shared optionAnalyzer is not re-initialised (fresh analyzer per request)');
    const ai = await gamma({ ageMs: 4000 }, { ai: '1' });
    ok(ai.calls.ai === 1 && ai.calls.aiArgs.indexName === 'SENSEX' && ai.calls.aiArgs.spotPrice === 71925 && ai.calls.aiArgs.optionChainData.length === 21
      && ai.calls.aiArgs.optionChainData[10].ceChgOI === 50, '?ai=1: the Claude advisory gets the Dhan chain (21 strikes, real change in OI — Sensibull path sent 0)');
    for (const [name, ch] of [['stale 10 min', { ageMs: 600000 }], ['61 s', { ageMs: 61000 }], ['nothing held', 'none'], ['undated', { at: null }], ['no peek', 'nopeek'], ['throw', { throws: true }],
      ['no underlying price', { ageMs: 1000, data: chainData({ spotPrice: null }) }]]) {
      const r = await gamma(ch, { ai: '1' });
      ok(r.res.code === 503 && r.res.body.code === 'SENSEX_INPUT_UNAVAILABLE' && r.res.body.stale === true && /^SENSEX input unavailable — /.test(r.res.body.reason)
        && r.res.body.blastLevel === undefined && r.calls.ai === 0 && r.calls.sb === 0 && r.calls.price === 0,
        `${name} → 503 SENSEX_INPUT_UNAVAILABLE stale:true, no blast, no AI call, Sensibull not asked`);
    }
    ok(!/getChainAroundATM|getLivePrice|sensibull-last-close/.test(slice('app.get("/api/options/gamma-blast"', '// Get Database Stats').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')), 'the gamma-blast route code (comments aside) names no Sensibull reader, no quote read, no last-close label');
  }

  /* ── B. /api/selftest chainSx ── */
  {
    const expr = slice("{ key: 'chainSx'", "{ key: 'pattern'").trim().replace(/,$/, '');
    const run = async (chain) => { const asked = []; const calls = {};
      const chk = new Function('_stFetch', '_sx', 'live', 'return (' + expr + ');')(async (u) => { asked.push(u); return {}; }, SX, mkLive(chain, calls));
      return { r: await chk.fn(), asked }; };
    const a = await run({ ageMs: 3000 });
    ok(a.r.status === 'PASS' && a.r.count === 41 && a.r.stale === false && a.r.source === 'dhan-chain' && /Dhan chain/.test(a.r.detail) && !a.asked.length, 'fresh → PASS, 41 strikes, Dhan chain, stale:false, no route fetched');
    const b = await run({ ageMs: 6 * 3600e3 });
    ok(b.r.status === 'WARN' && b.r.stale === true && /^SENSEX input unavailable — .*21600 s old/.test(b.r.detail) && !b.asked.length, '6 h old (after the close) → WARN stale:true "SENSEX input unavailable" (was PASS on Sensibull)');
    const c = await run('none');
    ok(c.r.status === 'FAIL' && c.r.stale === true && /no SENSEX chain held/.test(c.r.detail), 'nothing held → FAIL stale:true');
    ok(!/options\/analytics|sensibull/i.test(expr.replace(/\/\*[\s\S]*?\*\//g, '')), 'the check names neither the Sensibull route nor Sensibull (outside its comment)');
  }

  /* ── C. pattern-signals SENSEX ── */
  {
    const sxLine = slice('const PS_INSTS = {', 'function _psRegistryLot').split('\n').find((l) => /^\s*SENSEX:/.test(l));
    ok(/analytics: null/.test(sxLine) && /dhanChainPeek: true/.test(sxLine), 'PS_INSTS.SENSEX: analytics route null, dhanChainPeek (was /api/options/analytics)');
    const FN = slice('const _psAnalyticsCache', '// Strike premium chart') + '\nreturn { f: _psFetchAnalytics, why: _psAnalyticsWhy };';
    const mk = (chain) => { const asked = []; const calls = {};
      const PS_INSTS = { SENSEX: { step: 100, analytics: null, dhanChainPeek: true }, NIFTY: { step: 50, analytics: '/api/nifty/options/analytics' } };
      const o = new Function('PS_INSTS', 'PS_CACHE_MS', 'PORT', 'fetch', '_numOrNull', 'live', '_sx', FN)(PS_INSTS, 30000, 9,
        async (u) => { asked.push(u); return { json: async () => ({ spotPrice: 25000, optionChain: [], pcr: { pcr: 1 }, maxPain: { maxPain: 25000 } }) }; }, numOrNull, mkLive(chain, calls), SX);
      return { ...o, asked, calls }; };
    const a = mk({ ageMs: 2000 });
    const r = await a.f('SENSEX');
    ok(r.source === 'dhan-chain' && r.stale === false && r.rows.length === 41 && r.pcr !== null && r.atm === 71900 && !a.asked.length && a.calls.peek === 1 && a.why.SENSEX === null,
      'fresh → OI / PCR / max pain from the Dhan chain, no HTTP route asked, labelled dhan-chain');
    const b = mk({ ageMs: 120000 });
    let err = null; try { await b.f('SENSEX'); } catch (e) { err = e; }
    ok(err && err.code === 'SENSEX_INPUT_UNAVAILABLE' && /^SENSEX input unavailable — .*120 s old/.test(b.why.SENSEX) && !b.asked.length,
      'stale (120 s) → throws SENSEX_INPUT_UNAVAILABLE (callers map a throw to oiAvailable:false), reason kept, Sensibull not asked');
    await a.f('SENSEX'); ok(a.calls.peek === 2, 'SENSEX is read fresh every call (no 30 s cache that could outlive the 60 s rule)');
    const nf = await a.f('NIFTY');
    ok(a.asked.length === 1 && /nifty\/options\/analytics/.test(a.asked[0]) && nf.pcr === 1, 'NIFTY unchanged (its Dhan analytics route, cached 30 s)');
    const route = slice("app.get('/api/pattern-signals'", '// MODULE 5');
    ok(/oiUnavailable: analytics \? null : \(_psAnalyticsWhy\[inst\]/.test(route) && /oiSource:/.test(route), '/api/pattern-signals says where OI came from (oiSource) and why it is absent (oiUnavailable)');
  }

  /* ── D. the one Sensibull route left said it was not live (stale:true); T136 (docs/198 §66) retired it ── */
  {
    const b = slice('app.get("/api/options/analytics"', '\n});');
    ok(/status\(410\)/.test(b) && /code: 'ROUTE_RETIRED'/.test(b) && /use: '\/api\/index-chain\/latest'/.test(b) && !/getChainAroundATM\(/.test(b), '/api/options/analytics (command pages, data-retired) answers 410 ROUTE_RETIRED + use /api/index-chain/latest, reads no Sensibull');
  }
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
