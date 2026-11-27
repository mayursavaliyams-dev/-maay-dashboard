'use strict';
// UI-REORG step 6 (docs/UI-REORG-PLAN-2026-11-27.md): ema-vix-forward.js is absent, so the bot answers 404 on
// /api/ema-vix-forward/status. The page must say "module not installed" (bot IS reachable), never "bot not reachable",
// and must not show any number. Runs the page's load() against a fake fetch, no browser, no network.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'ema-vix-forward.html'), 'utf8');
const script = html.split('<script>').pop().split('</script>')[0];

function run(fetchImpl) {
  const cards = { innerHTML: '' };
  const els = { cards };
  const timers = [];
  const document = { getElementById: (id) => els[id] || null, addEventListener() {} };
  const fn = new Function('document', 'fetch', 'setTimeout', 'setInterval', 'window', 'location',
    script.replace(/\bload\(\);?\s*$/m, '') + '\nreturn load;');
  const load = fn(document, fetchImpl, (f, ms) => { timers.push(ms); return 0; }, () => 0, {}, { search: '' });
  return { load, cards, timers };
}

test('404 status → "module not installed", slow re-check, no numbers', async () => {
  const { load, cards, timers } = run(async () => ({ status: 404, ok: false, json: async () => { throw new Error('html'); } }));
  await load();
  assert.match(cards.innerHTML, /module not installed/);
  assert.doesNotMatch(cards.innerHTML, /bot not reachable/);
  assert.doesNotMatch(cards.innerHTML, /\d+\.\d{2}/);
  assert.deepStrictEqual(timers, [300000]);
});

test('network failure → still "bot not reachable"', async () => {
  const { load, cards, timers } = run(async () => { throw new Error('ECONNREFUSED'); });
  await load();
  assert.match(cards.innerHTML, /bot not reachable/);
  assert.deepStrictEqual(timers, [30000]);
});
