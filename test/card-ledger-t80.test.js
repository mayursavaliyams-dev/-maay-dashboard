'use strict';
/**
 * T80 (docs/198 §63) — "54 duplicate card ids" in the Phase 2 verify of 2026-10-12 were the scanner's own `_update`
 * lines (the option pick, written as a second line for the SAME id after the event — the scanner's index.js saveCard /
 * loadCards), counted as cards by tools/phase2-verify-day.js. Not a restart re-emit, not two timeframes sharing an id,
 * not a late tick (measured below on the real ledger). tools/phase2-compare.js cardLedger() now reads the ledger the
 * way the scanner does: one card per EVENT line; a duplicate = a second EVENT for an id, or two events with the same
 * (symbol, tf, bar close, side) under different ids; an `_update` may add the pick and nothing else.
 * The scanner side (write-once id, restart = same ids, nothing written twice) is covered by the scanner's live test
 * ("restart: … nothing duplicated") — this file checks the id scheme and the reader.
 * @test:unit @test:regression @test:failure
 */
const assert = require('assert'); const fs = require('fs'); const path = require('path');
const { cardLedger, cardsFile } = require('../tools/phase2-compare.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const T0 = Date.parse('2026-10-12T09:45:00+05:30');
const iso = (ms) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 19) + '+05:30';
const ev = (sym, tf, end, cross, x = {}) => ({ id: `${sym}_${tf}M_${iso(end)}_${cross === 'UP' ? 'BULL' : 'BEAR'}`, symbol: sym, tf, barEnd: end, barT: end - tf * 60e3,
  cross, state: 'ELIGIBLE', close: 100, verdict: { score: 70 }, ...x });
const upd = (c, x = {}) => ({ ...c, _update: true, pick: { strike: 100, ltp: 5 }, ...x });

console.log('card-ledger (T80)\n');
{
  const a = ev('IDFCFIRSTB', 3, T0, 'UP');
  const L = cardLedger([a, upd(a)]);
  ok(L.lines === 2 && L.events === 1 && L.updates === 1 && L.cards.length === 1 && L.dupEventIds.length === 0 && L.unique,
    'event + its pick `_update` (same id, the 10-12 case) = ONE card, 0 duplicates (was counted as a duplicate id)');
  ok(L.cards[0].pick && L.cards[0].pick.strike === 100 && !('_update' in L.cards[0]), 'the pick from the `_update` is merged into the card (as loadCards does)');
}
{
  const a = ev('X', 3, T0, 'UP'), b = ev('X', 5, T0, 'UP'), c = ev('X', 15, T0, 'UP'), d = ev('X', 3, T0, 'DOWN');
  const L = cardLedger([a, b, c, d]);
  ok(new Set([a.id, b.id, c.id, d.id]).size === 4 && L.cards.length === 4 && L.unique, 'three timeframes closing at the same minute + the other side → 4 distinct ids (tf and side are in the id)');
}
{
  const a = ev('X', 3, T0, 'UP');
  const L = cardLedger([a, upd(a), { ...a, emittedAt: 'after restart' }]);
  ok(!L.unique && L.dupEventIds[0] === a.id && L.dupEventCount[a.id] === 2 && L.cards.length === 1, 'a second EVENT line for the same id (a re-emit after restart that slipped past the write-once guard) IS reported, and still one card');
  const B = cardLedger([a, { ...a, id: 'X_other_id' }]);
  ok(!B.unique && B.keyClash.length === 1, 'two ids for the same (symbol, tf, bar close, side) are reported as a key clash');
  const C = cardLedger([a, upd(a, { state: 'WATCH' })]);
  ok(!C.unique && /state/.test(C.updateMismatch[0]), 'an `_update` that changes the event (state) is reported — a pick line may add the pick only');
  const D = cardLedger([upd(a)]);
  ok(!D.unique && D.orphanUpdates[0] === a.id && D.cards.length === 0, 'an `_update` with no event before it is reported (orphan), not counted as a card');
}
/* the real ledger of 2026-10-12 (runtime data; skipped when absent, e.g. on CI) */
{
  const f = cardsFile('2026-10-12');
  if (fs.existsSync(f)) {
    const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const L = cardLedger(lines);
    ok(L.lines === 2216 && L.updates === 54 && L.events === 2162 && L.cards.length === 2162,
      `MEASURED 10-12: ${L.lines} lines = ${L.events} events + ${L.updates} pick updates → ${L.cards.length} cards`);
    ok(L.dupEventRows === 0 && L.keyClash.length === 0 && L.updateMismatch.length === 0 && L.orphanUpdates.length === 0 && L.unique,
      'MEASURED 10-12: 0 duplicate events, 0 key clashes, 0 updates that change an event, 0 orphans — the "54 duplicate ids" were the pick lines');
    const re = (c) => `${c.symbol}_${c.tf}M_${iso(c.barEnd)}_${c.cross === 'UP' ? 'BULL' : 'BEAR'}`;
    ok(L.cards.every((c) => c.id === re(c)), 'MEASURED 10-12: every id = SYMBOL_<tf>M_<bar close IST>_<side> built from the card\'s own fields');
  } else console.log('  - ' + f + ' absent: measured checks skipped');
}
/* the verifier uses the reader */
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'tools', 'phase2-verify-day.js'), 'utf8');
  ok(/P2\.cardLedger\(/.test(src) && /const cards = ledger\.cards;/.test(src), 'tools/phase2-verify-day.js counts cards through cardLedger (one per event)');
}
console.log(`\n${n} assertions passed`);
