'use strict';
/* @test:unit @test:integration @test:failure — new module (30-09-2026): contract tests, no characterization (nothing prior to pin) */
/* global-market: price score, news rules, verdict, stale markets, failed feeds. */
const assert = require('assert'); const os = require('os'); const fs = require('fs'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const GM = require('../global-market.js'); const I = GM._internals;
const T = Date.parse('2026-09-30T08:00:00+05:30');

(async () => {
  console.log('global-market\n');
  /* news rules */
  const h = (t) => I.matchRules(t).map((x) => `${x.tag}:${x.d}`);
  ok(h('Fed signals rate cut in December').includes('rate cut:1'), '"rate cut" → +');
  ok(h('Fed rules out a rate cut this year').includes('rate cut:-1'), '"rules out a rate cut" → − (negation turns good news bad)');
  ok(h('Oil climbs after Trump denies easing Iran sanctions').includes('tariffs / sanctions:-1'), 'negation never flips bad news ("denies easing sanctions" stays −)');
  ok(h('Crude oil tumbles to lowest in a month').join() === 'crude falls:1', 'crude falls → + for India (not a market selloff)');
  ok(h('US crude inventories rise, defying forecasts').join() === 'crude stock build:1', 'crude stock build → +, not "crude rises"');
  ok(h('In the tuna capital, fishermen drawn into a deadly drug war').length === 0, '"drug war" is not a war');
  ok(h('Carnival surges 13% on record bookings').length === 0, 'a single company "surges" is not a market rally');
  ok(h('FPIs turn net sellers, pull out Rs 12,000 crore').includes('FII selling:-1'), 'FPI outflows → −');
  /* verdict */
  ok(I.verdict({ score: 1.4 }, { score: 1 }).side === 'CALL' && I.verdict({ score: 1.4 }, { score: 1 }).score === 6 && I.verdict({ score: 1.2 }, { score: 0.8 }).side === 'WAIT', 'UP total 1.28 → score 6 → CALL; total 1.08 → score 5 → WAIT (too weak)');
  ok(I.verdict({ score: -1.5 }, { score: -1 }).side === 'PUT', 'strong DOWN → PUT');
  const c = I.verdict({ score: 1.4 }, { score: -1.6 }); ok(c.side === 'WAIT' && c.conflict, 'prices up, news down → WAIT (conflict)');
  ok(I.verdict({ score: 0.2 }, { score: 0.1 }).direction === 'SIDEWAYS', 'small total → SIDEWAYS');
  ok(I.verdict({ score: null }, { score: null }).total === null, 'no data → no verdict (never a guess)');

  /* integration with a fake web */
  const chg = { 'ES=F': 1.5, 'NQ=F': 2, '^N225': 1.8, 'BZ=F': -3, '^VIX': -10, 'INR=X': -0.2, '^GDAXI': 0.5 };
  const fetch = async (url) => {
    if (url.includes('query1.finance.yahoo.com')) {
      const sym = decodeURIComponent(url.split('/chart/')[1].split('?')[0]);
      if (sym === '^HSI') return { status: 500, text: async () => '' };
      const p = chg[sym] ?? 0; const prev = 100;
      const at = sym === '^GDAXI' ? (T - 40 * 3600e3) / 1000 : (T - 5 * 60e3) / 1000;
      return { status: 200, text: async () => JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: prev * (1 + p / 100), chartPreviousClose: prev, regularMarketTime: at } }] } }) };
    }
    if (url.includes('livemint')) return { status: 403, text: async () => '' };
    const rss = `<rss><channel><item><title>Asian markets rally as crude oil prices ease</title><pubDate>${new Date(T - 30 * 60e3).toUTCString()}</pubDate><link>https://x/1</link></item>
      <item><title>Fed rules out a rate cut</title><pubDate>${new Date(T - 20 * 3600e3).toUTCString()}</pubDate></item></channel></rss>`;
    return { status: 200, text: async () => rss };
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-'));
  const G = GM(null, { dir, fetch, now: () => T, noTimer: true, noDelay: true });
  const v = await G.tick(true);
  ok(v.nifty.direction === 'UP' && v.nifty.price > 0.8, `world up, crude/VIX down → NIFTY UP (prices ${v.nifty.price})`);
  ok(v.nifty.headlines === 1, 'one headline counted (duplicates merged, the 20-h-old one dropped)');
  const vw = G.view();
  ok(vw.markets.find((m) => m.sym === '^HSI').last === null && vw.errors.some((e) => e.startsWith('^HSI')), 'a market that fails shows "—" and its error, and is left out');
  ok(vw.markets.find((m) => m.sym === '^GDAXI').counted === false && vw.markets.find((m) => m.sym === '^GDAXI').half === false, 'a market 40 h old (holiday) is not counted');
  ok(vw.markets.find((m) => m.sym === 'BZ=F').effect > 0 && vw.markets.find((m) => m.sym === 'ES=F').effect > 0, 'crude DOWN counts as good for India, S&P futures UP as good');
  ok(vw.feeds.mint.ok === false && vw.feeds.yahoo.ok === true && vw.lastNews.feedsOk === 6, 'a refused feed is shown as failed, the rest still read');
  ok(fs.readFileSync(path.join(dir, 'global-market-2026-09-30.jsonl'), 'utf8').includes('"nifty":"UP"'), 'verdict logged with the time (for grading later)');
  ok(vw.method.length === 4 && vw.verdict.phase === 'PRE-MARKET', 'method and phase on the page');

  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
