'use strict';
// @test:unit @test:regression
/* api-spend (T15, docs/241): cost maths, guard levels, month roll-over, fail-closed, route, wiring. No network. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const S = require('../api-spend.js');

let n = 0;
const ok = (c, m) => { if (!c) { console.error('  ✗ ' + m); process.exit(1); } n++; console.log('  ✓ ' + m); };
const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'api-spend-'));
  const pricesFile = path.join(tmp, 'prices.json');
  fs.writeFileSync(pricesFile, JSON.stringify({ evidence: 'Estimated', pricesAsOf: '2026-10-12', usdInr: 100, cacheWriteMultiplier: 1.25, cacheReadMultiplier: 0.1,
    models: { anthropic: { 'claude-haiku-4-5': { inputUsdPerM: 1, outputUsdPerM: 5 }, 'claude-opus-4-7': { inputUsdPerM: 5, outputUsdPerM: 25 } },
      openai: { 'gpt-4o-mini': { inputUsdPerM: 0.15, outputUsdPerM: 0.6 } } } }));
  const P = S.loadPrices(pricesFile);

  // ── cost maths
  const c1 = S.costOf(P, 'anthropic', 'claude-haiku-4-5', 1e6, 1e6);
  ok(near(c1.usd, 6) && near(c1.inr, 600) && c1.priceKnown, 'haiku 1M in + 1M out = $6 = ₹600 at 100 ₹/$');
  const c2 = S.costOf(P, 'anthropic', 'claude-haiku-4-5-20251001', 2000, 300);
  ok(near(c2.usd, (2000 * 1 + 300 * 5) / 1e6) && c2.priceKnown, 'dated snapshot id (…-20251001) prices as its base model');
  const c3 = S.costOf(P, 'anthropic', 'claude-haiku-4-5', 0, 0, { cacheWriteTokens: 1e6, cacheReadTokens: 1e6 });
  ok(near(c3.usd, 1.25 + 0.1), 'cache write 1.25× and cache read 0.1× of the input price');
  const c4 = S.costOf(P, 'anthropic', 'claude-new-thing', 1e6, 0);
  ok(near(c4.usd, 5) && c4.priceKnown === false, 'unknown model → priced at the provider\'s most expensive (priceKnown:false)');
  ok(near(S.costOf(P, 'openai', 'gpt-4o-mini', 1e6, 1e6).usd, 0.75), 'openai gpt-4o-mini $0.15 + $0.60');
  const real = S.loadPrices(path.join(__dirname, '..', 'config', 'api-prices.json'));
  ok(real.pricesAsOf && real.usdInrAsOf && real.sources.anthropic && real.sources.openai && real.sources.usdInr
    && Object.keys(real.models).sort().join() === 'anthropic,openai' && real.models.anthropic['claude-haiku-4-5'] && real.models.anthropic['claude-opus-4-7'],
  'config/api-prices.json: dated, source per provider + rate, Claude + OpenAI only, covers the models the bot uses');

  // ── record + month file + summary (clock is injectable)
  let t = Date.parse('2026-10-11T20:00:00Z');            // = 2026-10-12 01:30 IST
  const dir = path.join(tmp, 'ledger');
  const logs = [];
  const noSeries = path.join(tmp, 'no-usdinr.json');   // no USDINR series → the table's 100 ₹/$ (keeps the maths exact)
  const sp = S.createSpend({ dir, pricesFile, budgetInr: 1000, now: () => t, log: (m) => { if (!/USDINR/.test(m)) logs.push(m); }, rateSeriesFile: noSeries });
  const row = sp.record('anthropic', 'claude-haiku-4-5', 1e6, 0, { priority: 'P3', purpose: 'test' });
  ok(row.inr === 100 && row.provider === 'anthropic' && row.inputTokens === 1e6 && row.priority === 'P3' && row.priceEvidence === 'Unverified' && row.usdInr === 100 && row.estimated === true
    && fs.existsSync(path.join(dir, '2026-10.jsonl')), 'record → ₹100 row in data/api-spend/2026-10.jsonl (IST month)');
  ok(Object.keys(row).filter((k) => /key|token$/i.test(k) && !/Tokens$/.test(k)).length === 0 && !/sk-|x-api-key/i.test(JSON.stringify(row)), 'the row carries no key material');
  let threw = false; try { sp.record('gemini', 'g', 1, 1); } catch (_) { threw = true; }
  ok(threw, 'a provider other than Claude / OpenAI is refused (owner rule)');
  const s1 = sp.summary();
  ok(s1.month === '2026-10' && s1.today === '2026-10-12' && s1.monthInr === 100 && s1.todayInr === 100 && s1.pct === 10 && s1.elapsedDays === 12 && s1.daysInMonth === 31,
    `summary: month ₹100 = 10% of ₹1000, today ₹100, day 12 of 31`);
  ok(near(s1.forecastInr, Math.round((100 / 12) * 31 * 100) / 100), `forecast = month-to-date ÷ elapsed days × days in month (₹${s1.forecastInr})`);

  // ── guard levels
  const g0 = sp.guard('P4');
  ok(g0.allowed && g0.level === 'ok', 'under 70% → ok, any priority allowed');
  sp.record('anthropic', 'claude-haiku-4-5', 6e6, 0);    // ₹700 total
  const g70 = sp.guard('P5');
  const notes70 = sp.readNotes();
  ok(g70.allowed && g70.level === '70' && notes70.length === 1 && notes70[0].priority === 'P4' && notes70[0].level === '70', '≥ 70% → allowed + one P4 note');
  sp.guard('P5');
  ok(sp.readNotes().length === 1, 'the 70% note is written once per month, not per call');
  sp.record('anthropic', 'claude-haiku-4-5', 2e6, 0);    // ₹900
  const g90lo = sp.guard('P2'), g90hi = sp.guard('P1'), g90z = sp.guard('P0');
  ok(!g90lo.allowed && g90lo.level === '90' && g90hi.allowed && g90z.allowed && sp.readNotes().some((x) => x.level === '90' && x.priority === 'P2'),
    '≥ 90% → only P0/P1 allowed (P2 refused) + one P2 note');
  sp.record('anthropic', 'claude-haiku-4-5', 1e6, 0);    // ₹1000
  const g100 = sp.guard('P0');
  ok(!g100.allowed && g100.level === '100' && /next month/.test(g100.reason) && sp.readNotes().some((x) => x.level === '100'), '≥ 100% → nothing allowed, not even P0');
  ok(logs.length === 3, 'each level logged once to the console (70, 90, 100)');

  // ── month roll-over
  t = Date.parse('2026-10-31T18:31:00Z');               // = 2026-11-01 00:01 IST
  const gNov = sp.guard('P4'), sNov = sp.summary();
  ok(gNov.allowed && gNov.level === 'ok' && sNov.month === '2026-11' && sNov.monthInr === 0 && sNov.elapsedDays === 1 && sNov.daysInMonth === 30,
    'IST month roll-over: 2026-11-01 00:01 IST starts a fresh month (₹0, allowed again)');
  sp.record('openai', 'gpt-4o-mini', 1e6, 1e6);
  ok(fs.existsSync(path.join(dir, '2026-11.jsonl')) && sp.readMonth('2026-10').length === 4, 'November rows go to 2026-11.jsonl; October file untouched');
  t = Date.parse('2026-10-31T18:29:00Z');               // 23:59 IST on the 31st
  ok(sp.summary().month === '2026-10', '23:59 IST on 31 Oct still counts in October');

  // ── fail-closed
  ok(!sp.guard('P9').allowed && !sp.guard(undefined).allowed, 'bad / missing priority → refused');
  fs.appendFileSync(path.join(dir, '2026-10.jsonl'), '{"at":"2026-10-12T00:00:00Z","inr":\n');
  const gBad = sp.guard('P0');
  ok(!gBad.allowed && /fail-closed/.test(gBad.reason) && /corrupt/.test(gBad.reason), 'a corrupt ledger line → refused (fail-closed), says which line');
  const spNoPrice = S.createSpend({ dir: path.join(tmp, 'l2'), pricesFile: path.join(tmp, 'missing.json'), now: () => t, log: () => {} });
  ok(!spNoPrice.guard('P0').allowed, 'missing price table → refused (cost could not be counted)');
  const l3 = path.join(tmp, 'l3'); fs.mkdirSync(path.join(l3, '2026-10.jsonl'), { recursive: true });   // month "file" is a directory
  const spUnreadable = S.createSpend({ dir: l3, pricesFile, now: () => t, log: () => {} });
  ok(!spUnreadable.guard('P1').allowed, 'unreadable month ledger (not ENOENT) → refused');

  // ── route
  t = Date.parse('2026-11-05T06:00:00Z');
  let express = null; try { express = require('express'); } catch (_) {}
  if (express) {
    const app = express(); S.mount(app, sp);
    const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const j = await fetch(`http://127.0.0.1:${srv.address().port}/api/api-spend`).then((r) => r.json());
    ok(j.ok && j.month === '2026-11' && 'todayInr' in j && 'monthInr' in j && 'pct' in j && 'forecastInr' in j && Array.isArray(j.notes) && j.budgetInr === 1000,
      'GET /api/api-spend → today / month / % / forecast / notes');
    srv.close();
  }
  ok(S.BUDGET_INR === 4500, 'default budget is the owner\'s ₹4,500/month');

  // ── T66: verified prices (sourceUrl + checkedAt + status), per-model cache prices, Haiku 5.5 long-prompt tier
  {
    const bad = [];
    for (const prov of Object.keys(real.models)) {
      for (const [m, x] of Object.entries(real.models[prov])) {
        if (!(Number(x.inputPerM) > 0 && Number(x.outputPerM) > 0) || !['verified', 'unverified'].includes(x.status)
          || !/^https:\/\//.test(x.sourceUrl || '') || !/^\d{4}-\d{2}-\d{2}T/.test(x.checkedAt || '')) bad.push(`${prov}/${m}`);
      }
    }
    ok(bad.length === 0, `every model in config/api-prices.json has {inputPerM, outputPerM, sourceUrl, checkedAt, status}${bad.length ? ' — bad: ' + bad.join(', ') : ''}`);
    const ver = S.priceOf(real, 'anthropic', 'claude-haiku-4-5-20251001');
    ok(ver.priceVerified === true && ver.inputUsdPerM === 1 && ver.outputUsdPerM === 5, 'claude-haiku-4-5 (the bot default) is verified at $1 / $5');
    const PU = { usdInr: 100, models: { anthropic: { a: { inputPerM: 2, outputPerM: 4, status: 'unverified', sourceUrl: 'https://x', checkedAt: '2026-10-12T00:00:00Z' } } } };
    const cu = S.costOf(PU, 'anthropic', 'a', 1e6, 0);
    ok(near(cu.usd, 2) && cu.priceKnown === true && cu.priceVerified === false, 'an "unverified" model keeps its old numbers and says priceVerified:false');
    const co = S.costOf(real, 'anthropic', 'claude-opus-5-5', 0, 0, { cacheReadTokens: 1e6, cacheWriteTokens: 1e6 }, 100);
    ok(near(co.usd, 0.2 + 5) && near(co.inr, 520), 'Opus 5.5 cache read $0.20 (0.05×) + 5m write $5 come from the model row, not the 0.1× default');
    const hShort = S.costOf(real, 'anthropic', 'claude-haiku-5-5', 100000, 1e6, {}, 100);
    const hLong = S.costOf(real, 'anthropic', 'claude-haiku-5-5', 90000, 1e6, { cacheReadTokens: 20000 }, 100);
    ok(near(hShort.usd, 0.01 + 0.5) && near(hLong.usd, (90000 * 0.5 + 1e6 * 2.5 + 20000 * 0.05) / 1e6),
      'Haiku 5.5: ≤ 100K prompt tokens $0.10/$0.50; over 100K (cache reads count) the whole request pays $0.50/$2.50');
    ok(near(S.costOf(P, 'anthropic', 'claude-haiku-4-5', 1e6, 0, {}, 90).inr, 90), 'costOf uses the call\'s USDINR when given');
  }

  // ── T66: USD→INR — the bot's own USDINR close, then last known, then the table (estimated)
  {
    const rd = path.join(tmp, 'rate'); fs.mkdirSync(rd, { recursive: true });
    const series = path.join(rd, 'usdinr.json'), state = path.join(rd, 'usdinr-last.json');
    fs.writeFileSync(series, JSON.stringify({ key: 'usdinr', sym: 'INR=X', bars: [{ d: '2026-10-08', c: 96.7568 }, { d: '2026-10-09', c: 96.8233 }, { d: '2026-10-13', c: 97.1 }] }));
    const rlog = [];
    const R = S.createRateResolver({ seriesFile: series, stateFile: state, log: (m) => rlog.push(m) });
    const r1 = R.resolve(Date.parse('2026-10-12T06:00:00Z'), P);
    ok(r1.usdInr === 96.8233 && r1.rateDate === '2026-10-09' && r1.estimated === false && /outlook-cache USDINR/.test(r1.rateSource),
      'latest daily close ON OR BEFORE the IST day (Mon 12-Oct → Fri 9-Oct 96.8233), not a future bar; estimated:false');
    ok(fs.existsSync(state) && require('../safe-write').readJsonSync(state).usdInr === 96.8233, 'the rate used is remembered as last-known');
    const r2 = R.resolve(Date.parse('2026-10-16T06:00:00Z'), P);
    ok(r2.rateDate === '2026-10-13' && r2.estimated === false, 'a close 3 days old (13-Oct on 16-Oct) → estimated:false');
    const r3 = R.resolve(Date.parse('2026-10-25T06:00:00Z'), P);
    ok(r3.rateDate === '2026-10-13' && r3.estimated === true && rlog.some((m) => /days old/.test(m)), 'a close older than 5 days is still used but marked estimated:true (and logged)');
    fs.writeFileSync(series, '{ broken');
    const R2 = S.createRateResolver({ seriesFile: series, stateFile: state, log: (m) => rlog.push(m) });
    const r4 = R2.resolve(Date.parse('2026-10-26T06:00:00Z'), P);
    ok(r4.usdInr === 97.1 && r4.estimated === true && /^last-known/.test(r4.rateSource) && rlog.some((m) => /unreadable/.test(m)),
      'series unreadable → last known rate, estimated:true, logged (not silent)');
    const R3 = S.createRateResolver({ seriesFile: path.join(rd, 'none.json'), stateFile: path.join(rd, 'none-state.json'), log: () => {} });
    const r5 = R3.resolve(Date.parse('2026-10-26T06:00:00Z'), { ...P, usdInrAsOf: '2026-10-09' });
    ok(r5.usdInr === 100 && r5.estimated === true && r5.rateSource === 'config/api-prices.json usdInr' && r5.rateDate === '2026-10-09', 'no series and no last-known → the table rate, estimated:true');

    const ld = path.join(tmp, 'rate-ledger');
    fs.writeFileSync(series, JSON.stringify({ bars: [{ d: '2026-10-09', c: 96.8233 }] }));
    const spR = S.createSpend({ dir: ld, pricesFile, now: () => Date.parse('2026-10-12T06:00:00Z'), log: () => {}, rateSeriesFile: series, keys: () => ({ claude: false, openai: false }) });
    const rr = spR.record('anthropic', 'claude-haiku-4-5', 1e6, 0);
    ok(rr.usdInr === 96.8233 && rr.rateSource && rr.rateDate === '2026-10-09' && rr.estimated === false && near(rr.inr, 96.8233)
      && rr.priceVerified === false && rr.priceEvidence === 'Unverified' && 'tokensEstimated' in rr,
    'record() logs {usdInr, rateSource, rateDate, estimated} on the row, and ₹ = $ × that rate');
  }

  // ── T66: dailyReportLine
  {
    const ld = path.join(tmp, 'line-ledger');
    let tk = { claude: false, openai: false };
    const at = Date.parse('2026-10-12T10:00:00Z');
    const spL = S.createSpend({ dir: ld, pricesFile, now: () => at, log: () => {}, rateSeriesFile: path.join(tmp, 'no-usdinr.json'), keys: () => tk });
    ok(spL.dailyReportLine(at) === 'AI ખર્ચ: આજે ₹0 · મહિને ₹0 (reference, list-price · fixed ₹499/mo plan — no per-use cap) · key: none', 'empty ledger → "AI ખર્ચ: આજે ₹0 · મહિને ₹0 (reference, list-price · fixed ₹499/mo plan — no per-use cap) · key: none"');
    spL.record('anthropic', 'claude-haiku-4-5', 9e6, 0);                 // ₹900 on 12-Oct (100 ₹/$)
    const yesterday = S.createSpend({ dir: ld, pricesFile, now: () => at - 864e5, log: () => {}, rateSeriesFile: path.join(tmp, 'no-usdinr.json') });
    yesterday.record('anthropic', 'claude-haiku-4-5', 2.25e6, 0);       // ₹225 on 11-Oct
    tk = { claude: true, openai: false };
    ok(spL.dailyReportLine(at) === 'AI ખર્ચ: આજે ₹900 · મહિને ₹1,125 (reference, list-price · fixed ₹499/mo plan — no per-use cap) · key: Claude', `today / month / % with Indian grouping, key: Claude (${spL.dailyReportLine(at)})`);
    tk = { claude: false, openai: true };  ok(/· key: OpenAI$/.test(spL.dailyReportLine(at)), 'key: OpenAI');
    tk = { claude: true, openai: true };   ok(/· key: Claude\+OpenAI$/.test(spL.dailyReportLine(at)), 'key: Claude+OpenAI');
    ok(!/sk-|test-not-a-key/.test(spL.dailyReportLine(at)), 'the line carries presence only, never key text');
    fs.appendFileSync(path.join(ld, '2026-10.jsonl'), '{"inr":\n');
    ok(/ledger વંચાતું નથી/.test(spL.dailyReportLine(at)) && !/₹0/.test(spL.dailyReportLine(at)), 'corrupt ledger → the line says so (fail-closed), never a fake ₹0');
    const ks = S.keyStatus(() => {});
    ok(typeof ks.claude === 'boolean' && ks.openai === require('../openai-stock-report').available(), 'keyStatus() reports boolean availability from both server AI adapters');
  }

  // ── wiring: every paid-call site asks the guard first and records usage
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const ca = src('claude-ai.js');
  ok(/spend\.guard\(priority\)/.test(ca) && ca.indexOf('spend.guard(priority)') < ca.indexOf('https.request(') && /if \(!g \|\| g\.allowed !== true\) return null;/.test(ca)
    && /spend\.record\('anthropic'/.test(ca), 'claude-ai.js _claude: guard before https.request (refused → null), record from usage');
  const pc = src('pine-converter.js');
  ok(pc.indexOf("spend.guard('P3')") > 0 && pc.indexOf("spend.guard('P3')") < pc.indexOf('await fetch(API_URL') && /spend\.record\('anthropic'/.test(pc), 'pine-converter.js: guard before fetch, record usage');
  const pf = src('preflight-credentials.js');
  ok(pf.indexOf("spend.guard('P2')") > 0 && pf.indexOf("spend.guard('P2')") < pf.indexOf("hostname: 'api.anthropic.com'") && /spend\.record\('anthropic'/.test(pf), 'preflight-credentials.js anthropic probe: guard before the request, record usage');

  /* claude-ai with a refusing guard makes no request: stub https + api-spend in the require cache */
  const caPath = require.resolve('../claude-ai.js'), spPath = require.resolve('../api-spend.js'), httpsMod = require('https');
  const realReq = httpsMod.request; let calls = 0;
  httpsMod.request = () => { calls++; throw new Error('no network in tests'); };
  const saved = { en: process.env.CLAUDE_AI_ENABLED, key: process.env.ANTHROPIC_API_KEY };
  process.env.CLAUDE_AI_ENABLED = 'true'; process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
  const realSpend = require.cache[spPath].exports;
  try {
    for (const g of [() => ({ allowed: false, reason: 'x' }), () => { throw new Error('boom'); }]) {
      require.cache[spPath].exports = { ...realSpend, guard: g, record: () => {} };
      delete require.cache[caPath];
      const ai = require('../claude-ai.js');
      const out = await ai.ask({ system: 's', user: 'u', priority: 'P4' });
      ok(out === null && calls === 0, `claude-ai: guard ${g.toString().includes('throw') ? 'error' : 'refusal'} → null and no HTTPS request (fail-closed)`);
    }
  } finally {
    httpsMod.request = realReq; require.cache[spPath].exports = realSpend; delete require.cache[caPath];
    if (saved.en === undefined) delete process.env.CLAUDE_AI_ENABLED; else process.env.CLAUDE_AI_ENABLED = saved.en;
    if (saved.key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved.key;
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
