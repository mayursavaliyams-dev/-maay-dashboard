'use strict';
/* @test:unit @test:regression — 03-10-2026 roadmap step 2 "Upstox feed first": the 2940 scanner takes
   prices from Upstox first, Dhan fills the rest, and a volume-less Upstox (ltpc) price loses to Dhan. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('ema-cross feed order\n');
const mk = (name, have) => {
  const f = { wanted: [], live: () => true, enabled: () => true, want(seg, ids) { f.wanted.push(...ids.map(String)); },
    take(seg, ids) { const out = {}, need = []; for (const id of ids) { const q = have[String(id)]; if (q) out[String(id)] = { ...q, from: name }; else need.push(id); } return { out, need }; } };
  return f;
};
/* 1, 2: Upstox full (has volume) · 3: Upstox ltpc only (no volume) and Dhan has it · 4: Upstox ltpc only, Dhan not · 5: Dhan only · 6: nobody */
const U = mk('upstox', { 1: { last_price: 10, volume: 100 }, 2: { last_price: 20, volume: 5 }, 3: { last_price: 30 }, 4: { last_price: 40, volume: null } });
const D = mk('dhan', { 1: { last_price: 11, volume: 100 }, 3: { last_price: 31, volume: 7 }, 5: { last_price: 50, volume: 9 } });
const asked = [];
const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'efo-')); const cfgFile = path.join(cfgDir, 'wl.json');
fs.writeFileSync(cfgFile, JSON.stringify({ expiry: '2026-10-27', lists: [] }));
const ex = require('../ema-cross.js')(null, { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'efo2-')), hist: {}, cfgFile, noTimer: true, upstox: null,
  quoteBatch: async (seg, ids) => { asked.push(...ids.map(String)); return {}; }, feeds: { upstox: U, dhan: D, '5paisa': null } });
(async () => {
  const out = await ex._internals.quoteAll('NSE_FNO', [1, 2, 3, 4, 5, 6]);
  ok(out[1]._src === 'upstox' && out[1].last_price === 10 && out[2]._src === 'upstox', 'Upstox answers first when it has a full packet (Dhan not used for those)');
  ok(out[3]._src === 'dhan' && out[3].volume === 7, 'Upstox price without day volume: Dhan\'s packet wins (keeps the no-trade-no-candle rule)');
  ok(out[4]._src === 'upstox-ltp' && out[4].last_price === 40, 'no Dhan packet: the Upstox price is still used, marked upstox-ltp');
  ok(out[5]._src === 'dhan', 'Dhan fills what Upstox does not have');
  ok(!out[6] && asked.join() === '6', 'only the id no feed has goes to REST');
  ok(D.wanted.slice().sort().join() === '3,4,5,6' && U.wanted.join() === '1,2,3,4,5,6', 'Dhan is asked to stream only what Upstox could not fully serve (its few slots go further)');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
