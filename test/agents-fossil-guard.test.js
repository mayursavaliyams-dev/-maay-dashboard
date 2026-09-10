'use strict';
/**
 * agents-engine — the fossil guard.
 * Run: node test/agents-fossil-guard.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE DEFECT THIS WAS WRITTEN FOR — traced 2026-09-09
 *
 * A NIFTY 24000 CE at entry 100 sat in `data/ai-agents-open.json` from July,
 * when 24000 WAS the at-the-money strike and 100 WAS its premium. NIFTY moved
 * 550 points away. The position was still restored, and still MANAGED against
 * the live chain — where that strike is worth 10 — so it stopped out and was
 * written to the trades ledger. **Thirty-seven times.**
 *
 * Measured evidence that it was not real:
 *   · strike 24000, entry 100, probability 72, openMins 600 — all constant
 *     across 37 rows spanning 27 different days, while every other row in the
 *     ledger has its own values
 *   · `openMins: 600` (10:00) beside `openedAt` 12:30 IST — the same row
 *     contradicting itself
 *   · 21 of the 37 "opened" outside market hours, one at 23:59; of the other
 *     90 rows, none did
 *   · those 37 rows carried +421,393 of P&L. The other 99 totalled -25,156.
 *
 * The engine looked profitable because of a position that no longer existed.
 *
 * The guard's hardest property is the one that is easiest to get wrong: it must
 * NOT close the position. Closing writes a number to the ledger, and a
 * fabricated close is the exact thing being prevented.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { AgentsEngine } = require(path.join(ROOT, 'agents-engine.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* A live chain around 23450, which is where NIFTY actually is — and which does
   NOT contain 24000, which is where the fossil thinks it is. */
const rows = [];
for (let k = 23000; k <= 23900; k += 50) {
  rows.push({ strike: k, ce: { ltp: Math.max(1, 400 - (k - 23000) / 3) }, pe: { ltp: 50 } });
}
const CHAIN = { atm: 23450, rows, step: 50 };
const FOSSIL = { inst: 'NIFTY', kind: 'DIR', side: 'CE', strike: 24000, entry: 100,
                 last: 100, peak: 100, qty: 1, lot: 65, openMins: 600,
                 openedAt: '2026-07-10T04:30:00.000Z', probability: 72, mode: 'PAPER' };

const engine = () => {
  const e = new AgentsEngine({});
  /* Never touch the real ledger from a test. */
  e._tradesFile = path.join(require('os').tmpdir(), `fossil-trades-${Date.now()}-${Math.random()}.json`);
  e._openFile = path.join(require('os').tmpdir(), `fossil-open-${Date.now()}-${Math.random()}.json`);
  return e;
};

console.log('agents-engine — fossil guard\n');

/* ── §1 — a position not in the chain is quarantined ───────────────────────*/
console.log('  §1 — a strike the market no longer quotes');

{
  const e = engine();
  e._open.set('NIFTY', { ...FOSSIL });
  const before = e._allTrades.length;
  e.tick({ chains: { NIFTY: CHAIN }, masters: {}, expiries: {}, inMarketHours: true, newsItems: [] });

  const st = e.status();
  ok(st.orphans.length === 1 && st.orphans[0].strike === 24000,
    'a restored position whose strike is not in the live chain is QUARANTINED');
  ok(/not in the live chain/.test(st.orphans[0].reason) && st.orphans[0].chainAtm === 23450,
    'and the record names the strike and the chain it was checked against');

  /* THE ASSERTION THIS FILE EXISTS FOR. */
  ok(e._allTrades.length === before,
    'and NOTHING is written to the trades ledger — the 37 rows that made this engine look '
    + 'profitable were exactly such writes, and auto-closing a fossil is the same act with a '
    + 'tidier name');
  ok(e._open.has('NIFTY'),
    'the position is still held, not silently discarded — discarding it would lose the evidence '
    + 'a human needs to reconcile the file');
  ok(/NOT auto-closed/.test(st.orphanNote) || /NOT managed/.test(st.orphanNote),
    'and the status says in words that it is neither managed nor closed');
}

/* ── §2 — a position that IS in the chain is managed normally ──────────────*/
console.log('\n  §2 — the guard does not swallow real positions');

{
  const e = engine();
  const real = { ...FOSSIL, strike: 23450, entry: 400, last: 400, peak: 400 };
  e._open.set('NIFTY', real);
  e.tick({ chains: { NIFTY: CHAIN }, masters: {}, expiries: {}, inMarketHours: true, newsItems: [] });
  ok(e.status().orphans.length === 0,
    'a position whose strike IS in the chain is not quarantined — proved non-vacuous, or the '
    + 'guard would just be an off switch');
}

/* ── §3 — quarantine clears when the market comes back ─────────────────────*/
console.log('\n  §3 — it is a state, not a verdict');

{
  const e = engine();
  e._open.set('NIFTY', { ...FOSSIL });
  e.tick({ chains: { NIFTY: CHAIN }, masters: {}, expiries: {}, inMarketHours: true, newsItems: [] });
  ok(e.status().orphans.length === 1, 'quarantined against a chain that lacks the strike');

  const wide = { atm: 24000, step: 50,
                 rows: [...rows, { strike: 24000, ce: { ltp: 95 }, pe: { ltp: 20 } }] };
  e.tick({ chains: { NIFTY: wide }, masters: {}, expiries: {}, inMarketHours: true, newsItems: [] });
  ok(e.status().orphans.length === 0,
    'and released when a chain that DOES contain it arrives — a strike outside today\'s window '
    + 'is not permanently wrong, so the quarantine is re-evaluated every tick rather than latched');
}

/* ── §4 — an entry is never taken against a chain that lacks its own ATM ───*/
console.log('\n  §4 — the same defect from the other end');

{
  const e = engine();
  const broken = { atm: 24000, step: 50, rows };   // atm is not in rows
  const act = e._enter('NIFTY', { decision: 'BUY', probability: 80 }, broken, 600, {});
  ok(act === null,
    'an entry against a chain whose ATM is missing from its own rows returns null — an entry at '
    + 'a price nobody quoted is where a fossil comes from');
  const good = e._enter('NIFTY', { decision: 'BUY', probability: 80 }, CHAIN, 600, {});
  ok(good !== null && good.entry > 0,
    'while a coherent chain still opens normally');
}

/* ── §5 — the guard is present in the source, with its reason ──────────────*/
console.log('\n  §5 — the reason travels with the code');

const src = fs.readFileSync(path.join(ROOT, 'agents-engine.js'), 'utf8');
ok(/FOSSIL GUARD/.test(src), 'the guard is named at the line that does it');
ok(/Thirty-seven times/.test(src) || /37 rows/.test(src),
  'and carries the count that made it necessary');
ok(/closing it would write a fabricated P&L/i.test(src)
  || /fabricated close is the thing this guard exists to prevent/i.test(src),
  'and says why it quarantines instead of closing — which is the decision a later reader would '
  + 'otherwise reverse, because auto-closing looks tidier');
ok(/orphans: \[\.\.\.this\._orphans\.values\(\)\]/.test(src),
  'and status() carries the list even when empty, because an absent field and an empty list read '
  + 'the same and only one of them means "checked"');

console.log(`\n${pass} assertions passed`);
