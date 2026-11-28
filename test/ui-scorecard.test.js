// @test:unit @test:regression
// S2 27-11: Scanner Scorecard page (public/scorecard.html) renders real and sparse payloads with
// "—" for a missing number (never 0 / undefined / NaN / null) and loads the shared app.css.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'public', 'scorecard.html'), 'utf8');
const SCRIPT = HTML.match(/<script>\s*([\s\S]*?)<\/script>/)[1];

function el() { return { value: '', checked: false, innerHTML: '', textContent: '', onchange: null, onclick: null }; }

async function render(sumPayload, feedPayload) {
  const ids = {};
  const document = { getElementById: (id) => (ids[id] = ids[id] || el()) };
  ['days', 'hz', 'src', 'onlyFirst', 'band', 'meta', 'sum', 'feed', 'ref'].forEach((i) => document.getElementById(i));
  ids.days.value = '5'; ids.hz.value = 'close';
  const fetch = (url) => Promise.resolve({ json: () => Promise.resolve(url.includes('first-seen') ? feedPayload : sumPayload) });
  vm.runInNewContext(SCRIPT, { document, fetch, setInterval: () => 0, isFinite, Number, String, Math, Array, Object, Error });
  await new Promise((r) => setTimeout(r, 20));
  return ids;
}

const BAD = /undefined|NaN|\bnull\b|\[object Object\]/;

test('scorecard: app.css linked, real-shape and sparse payloads render without undefined/NaN/0-for-missing', async () => {
  assert.match(HTML, /href="\/css\/app\.css"/, 'scorecard.html loads /css/app.css (top bar + phone nav)');

  const real = {
    ok: true, days: ['2026-11-26', '2026-11-27'], cfg: { bandPct: { stock: 0.3 } },
    summary: [{ source: 'EMA 9/21 3m', n: 5648, first: 1094, h: { close: { CORRECT: 1778, WRONG: 1735, BREAKEVEN: 1997, NO_DATA: 69, NA: 69, INFO: 0, scored: 5510, pct: { correct: 32.3, wrong: 31.5, breakeven: 36.2 } } } }],
  };
  const feed = { ok: true, rows: [
    { source: 'ALERT cand5x', key: 'NMDC|PE|65|2026-12-29', dir: -1, hm: '09:15', isFirst: true, n: 1, firstHM: '09:15', firstAnySource: 'ALERT cand5x', firstAnyHM: '09:15', detail: '5X candidate', h: { 15: { pct: 0.235, outcome: 'BREAKEVEN' }, close: { pct: 0.602, outcome: 'CORRECT' } } },
    { source: 'EMA 9/21 3m', key: 'SBIN', dir: 1, hm: '10:03', isFirst: false, firstHM: null, h: { 15: { pct: 'x', outcome: 'NO_DATA' } } },
  ] };
  let ids = await render(real, feed);
  assert.match(ids.sum.innerHTML, /5648/);
  assert.match(ids.sum.innerHTML, /32\.3%/);
  assert.doesNotMatch(ids.sum.innerHTML, BAD);
  assert.match(ids.feed.innerHTML, /\+0\.60%/);
  assert.doesNotMatch(ids.feed.innerHTML, BAD);
  assert.doesNotMatch(ids.feed.innerHTML, /-મી વાર<\/span>.*undefined/);

  // sparse: scanner has no row for the chosen horizon, n/first missing -> every count cell "—", not 0
  const sparse = { ok: true, days: [], summary: [{ source: 'NEW', h: {} }] };
  ids = await render(sparse, { ok: true, rows: [] });
  assert.doesNotMatch(ids.sum.innerHTML, BAD);
  assert.doesNotMatch(ids.sum.innerHTML, /<td[^>]*>0<\/td>/, 'missing counts never show 0');
  assert.strictEqual((ids.sum.innerHTML.match(/<td[^>]*>—<\/td>/g) || []).length, 8);
  assert.strictEqual(ids.meta.textContent, 'કોઈ દિવસ નથી');
  assert.match(ids.feed.innerHTML, /આજે કોઈ signal નથી/);
});
