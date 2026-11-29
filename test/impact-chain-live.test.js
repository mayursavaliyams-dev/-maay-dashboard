'use strict';
// @test:unit @test:regression @test:failure
/* test/impact-chain-live.test.js — the morning alert from PROVEN impact chains (owner 29-11-2026). No network:
   a fake Yahoo answer, a fake inbox, a temp cache. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../impact-chain-live');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const at = (d, hm) => Date.parse(`${d}T${hm}:00+05:30`);
const tradingDay = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6; };

const cfg = { chains: [
  { id: 'gold_up', label: 'Gold ≥ +1.5%', trigger: { series: 'GC_F', pctMin: 1.5 }, targets: [['GOLD_LOAN', 1]] },
  { id: 'crude_down', label: 'Brent ≤ −3%', trigger: { series: 'BZ_F', pctMax: -3 }, targets: [['OMC', 1]] },
  { id: 'link', label: 'LINKED copper + HSI', trigger: { all: [{ series: 'HG_F', pctMin: 2 }, { series: '_HSI', pctMin: 1.5 }] }, targets: [['STEEL', 1]] },
  { id: 'unproven', label: 'Rupee weak', trigger: { series: 'INR_X', pctMin: 0.5 }, targets: [['IT', 1]] },
] };
const T = (group, verdict) => ({ group, sign: 1, symbols: ['A', 'B'], verdict, oos: { n: 60, mean1: 0.006, hit1: 67, t1: 3.1, meanOC: 0.004, mean3: 0.007 } });
const result = { generatedAt: 'x', results: [
  { id: 'gold_up', targets: [T('GOLD_LOAN', 'WORKS'), { ...T('JEWELLERY', 'NO EDGE'), sign: -1 }] },
  { id: 'crude_down', targets: [T('OMC', 'WORKS')] },
  { id: 'link', targets: [T('STEEL', 'WORKS')] },
  { id: 'unproven', targets: [T('IT', 'NO EDGE')] },
] };

console.log('§1 evaluate');
{
  const s = (a) => a.map(([d, v]) => [d, v]);
  const series = {
    GC_F: s([['2026-11-26', 100], ['2026-11-27', 102]]),          // +2 % → fires
    BZ_F: s([['2026-11-26', 100], ['2026-11-27', 97.8]]),         // −2.2 % → watch (≥ 70 % of −3)
    HG_F: s([['2026-11-26', 100], ['2026-11-27', 103]]),
    _HSI: s([['2026-11-25', 100], ['2026-11-26', 102]]),           // a day earlier → linked legs disagree on date / stale
    INR_X: s([['2026-11-26', 100], ['2026-11-27', 101]]),
  };
  const e = L.evaluate({ cfg, result, series, lastSession: '2026-11-27' });
  ok(e.fired.length === 1 && e.fired[0].id === 'gold_up', 'a proven chain whose trigger fired on the close after the last session fires');
  ok(e.fired[0].targets.length === 1 && e.fired[0].targets[0].group === 'GOLD_LOAN', 'only the WORKS target is named (the NO EDGE jeweller target is left out)');
  ok(e.watch.length === 1 && e.watch[0].id === 'crude_down', 'a move at 70 %+ of the threshold is "watch", never an alert');
  ok(!e.fired.concat(e.watch).some((x) => x.id === 'unproven'), 'a chain with no WORKS target is never evaluated (rupee → IT failed the backtest)');
  ok(e.skipped.some((x) => x.id === 'link'), 'a linked chain with a leg older than the last session is skipped');
  const old = L.evaluate({ cfg, result, series, lastSession: '2026-11-30' });
  ok(old.fired.length === 0 && old.skipped.some((x) => /no world close after/.test(x.reason)), 'world closes older than the last Indian session are old news: nothing fires');
}

console.log('§2 helpers');
{
  ok(L.legState([['a', 100], ['b', 98.5]], { absMin: 0.1, absMax: -0.1 }).fired === true, 'an absolute (bp) trigger works for the US 10-year');
  ok(L.lastClosedSession(at('2026-11-30', '08:40'), tradingDay) === '2026-11-27', 'Monday 08:40 → the last closed session is Friday');
  ok(L.lastClosedSession(at('2026-11-30', '16:00'), tradingDay) === '2026-11-30', 'after 15:30 today counts as closed');
  const t = L.alertText({ label: 'Gold ≥ +1.5%', legs: [{ series: 'GC_F', pct: 2, abs: 2, date: '2026-11-27' }], targets: [{ group: 'GOLD_LOAN', sign: 1, symbols: ['MUTHOOTFIN'], oosMean1: 0.0058, oosHit1: 67, oosN: 75, afterOpen: 0.0048, mean3: 0.0074 }] });
  ok(/GOLD_LOAN \(MUTHOOTFIN\)/.test(t.body) && /\+0\.58%/.test(t.body) && /INFO_ONLY/.test(t.body), 'the alert names the stocks, the measured numbers and says INFO_ONLY');
}

console.log('§2b chain-to-chain confirmation (owner a) and ADR alerts (owner b)');
{
  const d0 = '2026-11-26', d1 = '2026-11-27';
  const series = { DAL: [[d0, 100], [d1, 103]], SPX: [[d0, 100], [d1, 101]], XOM: [[d0, 100], [d1, 98]] };
  const graph = { twoHop: [{ track: 'BRENT', peer: 'DAL', confirmed: { n: 120, hit: 69, mean: 1 }, diverged: { n: 114, hit: 60, mean: 0.18 } }] };
  const crudeDown = { series: 'BZ_F', date: d1, pct: -3.5 };
  const a = L.confirmFor('AVIATION', crudeDown, series, graph);
  ok(a.peer === 'DAL' && a.confirmed === true && Math.abs(a.peerExPct - 2) < 1e-9 && a.conf.hit === 69, 'crude down + Delta up vs the S&P → the peer CONFIRMS the IndiGo chain, with the 2001–26 stats');
  const u = L.confirmFor('UPSTREAM_OIL', crudeDown, series, graph);
  ok(u.confirmed === true, 'crude down + Exxon down vs the S&P → confirms the ONGC/Oil India chain');
  ok(L.confirmFor('UPSTREAM_OIL', { ...crudeDown, pct: 3.5 }, series, graph).confirmed === false, 'crude UP while Exxon falls vs the S&P → does NOT confirm');
  ok(L.confirmFor('OMC', crudeDown, series, graph) === null, 'no peer for OMCs: the Valero path failed the backtest, so none is invented');
  // ADR: 300 quiet days then a 6 % jump
  const rows = []; let v = 100; for (let i = 0; i < 300; i++) { v *= 1 + (i % 2 ? 0.004 : -0.004); rows.push(['2025-' + String(i).padStart(4, '0'), v]); }
  rows.push(['2026-11-27', v * 1.06]);
  const g2 = { edges: [{ kind: 'adr-india', from: 'INFY_ADR', z2: { hit: 72, mean: 1.336, n: 331 }, z2AfterOpen: { hit: 63, mean: 0.556 }, stable: true }] };
  const s = L.adrSignals({ adrSeries: { INFY_ADR: rows }, lastSession: '2026-11-27', graph: g2 });
  ok(s.length === 1 && s[0].fired && s[0].stock === 'INFY' && s[0].z > 2 && s[0].hit === 72, 'a 2σ Infosys ADR move fires an INFY alert with the measured 72 % hit');
  ok(L.adrSignals({ adrSeries: { INFY_ADR: rows }, lastSession: '2026-11-30', graph: g2 }).length === 0, 'an ADR close older than the last Indian session is old news');
  ok(/INFO_ONLY/.test(L.adrText(s[0]).body) && /INFY/.test(L.adrText(s[0]).title), 'the ADR alert names the stock and says INFO_ONLY');
}

console.log('§3 run: fetch → cache → inbox, once per world date');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icl-'));
  const resFile = path.join(__dirname, '..', 'outputs', 'impact-chains', 'result.json');
  if (!fs.existsSync(resFile)) { console.log('  (skipped §3: no backtest result on this machine)'); console.log(`\n${n} assertions passed`); return; }
  const ts = (d) => Math.floor(Date.parse(d + 'T21:00:00Z') / 1000);
  const fakeGet = async (url) => {
    const big = /GC%3DF|SI%3DF|ALI%3DF|HG%3DF|%5EHSI|BZ%3DF|INR%3DX|DX-Y/.test(url);
    return { chart: { result: [{ meta: { gmtoffset: 0 }, timestamp: [ts('2026-11-26'), ts('2026-11-27')], indicators: { quote: [{ close: [100, big ? 110 : 100.1] }] } }] } };
  };
  const sent = [];
  const alerts = { send: async (a) => { sent.push(a); return { delivered: true }; } };
  const live = new L.ImpactChainLive({ now: () => at('2026-11-30', '08:40'), get: fakeGet, alerts, dir, stateFile: path.join(dir, 'state.json'), isTradingDay: tradingDay });
  const r = await live.run();
  ok(r.ok && r.fired.length >= 1 && sent.length === r.fired.length, 'every fired proven chain is sent to the inbox (' + sent.length + ')');
  ok(sent.every((a) => a.kind === 'impact-chain' && /^impact-chain:[a-z_]+:2026-11-27$/.test(a.id)), 'inbox id = chain + world date, kind impact-chain (the inbox de-duplicates a re-run)');
  ok(fs.existsSync(path.join(dir, 'GC_F.json')) && JSON.parse(fs.readFileSync(path.join(dir, 'GC_F.json'), 'utf8'))['2026-11-27'] === 110, 'the fresh closes are merged into the world-daily cache');
  ok(live.tick() === false, 'tick(): already ran today → does not run again');
  const live2 = new L.ImpactChainLive({ now: () => at('2026-11-30', '11:00'), get: fakeGet, alerts, dir, stateFile: path.join(dir, 's2.json'), isTradingDay: tradingDay });
  ok(live2.tick() === false, 'tick(): outside 08:35–09:10 → no run');
  let clock = at('2026-11-30', '07:40');
  const live3 = new L.ImpactChainLive({ now: () => clock, get: fakeGet, alerts, dir, stateFile: path.join(dir, 's4.json'), isTradingDay: tradingDay });
  const n0 = sent.length; const pv = await live3.run({ deliver: false });
  ok(pv.mode === 'PREVIEW' && sent.length === n0, 'a PREVIEW (after a start) writes nothing to the inbox');
  clock = at('2026-11-30', '08:36');
  ok(live3.tick() === true, '…and does not block the 08:35 LIVE run the same morning');
  while (live3.running) await new Promise((r) => setTimeout(r, 20));
  const bad = new L.ImpactChainLive({ now: () => at('2026-11-30', '08:40'), get: async () => { throw new Error('HTTP 429'); }, alerts, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'icl-b-')), stateFile: path.join(dir, 's3.json'), isTradingDay: tradingDay });
  const before = sent.length; const rb = await bad.run();
  ok(rb.ok && Object.values(rb.fetch).every((f) => !f.ok) && sent.length === before && rb.fired.length === 0, 'Yahoo refusing → fetch errors recorded, no cache = nothing fires, no alert');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
