'use strict';
/**
 * Two impossibilities a paper ledger must never contain, and one of them
 * corrected the person writing the check.
 * Run: node test/ledger-impossible.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT WAS MEASURED — 2026-09-09, on the live data/ai-agents-trades.json
 *
 *   136 closed rows. **37 of them share four identical fields** — entry 100,
 *   strike 24000, openMins 600, probability 72 — across 25 distinct days.
 *   Those 37 carry **+421,393**. The other 99 carry **-25,156**.
 *
 *   So the engine's headline profit is one position reopened, and without it the
 *   engine is a loser. Two of the 37 were written today: this is live, not
 *   history.
 *
 * WHY THE EXISTING GUARD DID NOT CATCH IT
 *
 * `agents-engine.js` already quarantines a position whose strike is missing from
 * the live chain. NIFTY 24000 is NOT missing — it sits well inside a chain whose
 * ATM is 23,450 — so the guard passes and the position is managed. Presence in
 * the chain was the wrong invariant. Four frozen fields is a stronger one.
 *
 * AND THE CHECK THAT CORRECTED ME
 *
 * While investigating, those rows read as "opened 18:31, closed 09:31" — an exit
 * before its own entry. That was WRONG: it compared the time of day and dropped
 * the date. They are overnight holds, which are forward in time and ordinary.
 * `checkTimeOrder` compares whole timestamps and finds nothing, which is the
 * correct answer. It is kept because the impossibility is real, and asserted here
 * against a synthetic row so it is not merely a check that never fires.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const A = require(path.join(ROOT, 'bt-paper-audit.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('ledger-impossible\n');

/* ── §1 — causality ─────────────────────────────────────────────────────────*/
console.log('  §1 — a trade cannot close before it opens');

const overnight = [
  { openedAt: '2026-09-08T13:01:00Z', exitAt: '2026-09-09T04:01:00Z', pnl: 100 },
  { openedAt: '2026-09-08T17:45:00Z', exitAt: '2026-09-09T04:11:00Z', pnl: -50 },
];
ok(A.checkTimeOrder(overnight) === null,
  'an overnight hold — opened 18:31 IST, closed 09:31 IST the NEXT day — is NOT flagged. Comparing '
  + 'the time of day and dropping the date is exactly the mistake this test was written after');

const impossible = [
  { openedAt: '2026-09-09T10:00:00Z', exitAt: '2026-09-09T09:00:00Z', pnl: 5000 },
  { openedAt: '2026-09-09T10:00:00Z', exitAt: '2026-09-09T10:00:00Z', pnl: 900 },
];
const f1 = A.checkTimeOrder(impossible);
ok(f1 && f1.id === 'exit-before-entry',
  'but a close BEFORE the open, and a close at the same instant, are both flagged');
ok(f1.carriedPnl === 5900,
  'and the finding carries the P&L those rows contribute, so the cost of believing them is stated');
ok(/did not happen/.test(f1.detail),
  'the wording is absolute, because causality is not a heuristic');

ok(A.checkTimeOrder([{ pnl: 1 }, { openedAt: 'nonsense', exitAt: 'also nonsense', pnl: 2 }]) === null,
  'rows with no usable timestamps are skipped rather than condemned — unparseable is not impossible');

/* ── §2 — four frozen fields ────────────────────────────────────────────────*/
console.log('\n  §2 — one position reopened is not many trades');

const frozen = Array.from({ length: 20 }, (_, i) => ({
  entry: 100, strike: 24000, openMins: 600, probability: 72,
  exitAt: `2026-08-${String(10 + (i % 20)).padStart(2, '0')}T09:00:00Z`, pnl: 1000,
}));
const varied = Array.from({ length: 20 }, (_, i) => ({
  entry: 50 + i, strike: 23000 + i * 50, openMins: 600 + i, probability: 60 + i,
  exitAt: `2026-08-${String(10 + i).padStart(2, '0')}T09:00:00Z`, pnl: -10,
}));

const f2 = A.checkFrozenFields([...frozen, ...varied]);
ok(f2 && f2.id === 'frozen-fields',
  '20 rows sharing entry, strike, openMins AND probability are flagged');
ok(f2.carriedPnl === 20000, 'with the P&L they carry');
ok(/one position reopened, not/.test(f2.detail),
  'and the detail says what it actually is, rather than calling it an anomaly');
ok(/distinct days/.test(f2.detail),
  'and counts the days it spans — the same four fields on one day is a busy morning, over weeks it '
  + 'is not');

ok(A.checkFrozenFields(varied) === null,
  'a ledger of genuinely different trades is NOT flagged');
ok(A.checkFrozenFields(frozen.slice(0, 5)) === null,
  'and a handful of rows is not enough to call it: the check needs a share of the ledger, not a '
  + 'coincidence');

/* ── §3 — against the ledger that produced it ───────────────────────────────*/
console.log('\n  §3 — the real file');

const live = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'ai-agents-trades.json'), 'utf8'));
const rows = Array.isArray(live) ? live : (live.trades || []);
ok(rows.length > 0, `data/ai-agents-trades.json holds ${rows.length} closed rows`);

const real = A.checkFrozenFields(rows);
ok(real !== null,
  'the frozen-field cluster is present in the live ledger — this is not a hypothetical');
ok(real.carriedPnl > 0 && /entry, strike, openMins, probability/.test(real.detail),
  `it carries ${real.carriedPnl} of the P&L, and the finding names the four fields`);

/* The point of the whole exercise, asserted as arithmetic. */
const key = (t) => [t.entry, t.strike, t.openMins, t.probability].join('|');
const counts = new Map();
for (const t of rows) counts.set(key(t), (counts.get(key(t)) || 0) + 1);
const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
const inCluster = rows.filter((t) => key(t) === top[0]);
const rest = rows.filter((t) => key(t) !== top[0]);
const sum = (a) => a.reduce((s, t) => s + (Number(t.pnl) || 0), 0);
ok(sum(inCluster) > 0 && sum(rest) < 0,
  `the ${inCluster.length} clustered rows are profitable (${Math.round(sum(inCluster))}) while the `
  + `other ${rest.length} are not (${Math.round(sum(rest))}) — the engine's headline profit IS the `
  + 'cluster');

/* ── §4 — the write is refused, not repaired ────────────────────────────────*/
console.log('\n  §4 — refused at the point of writing');

const src = fs.readFileSync(path.join(ROOT, 'agents-engine.js'), 'utf8');
ok(/CAUSALITY, CHECKED AT THE ONE PLACE IT CAN BE/.test(src),
  'agents-engine checks causality where the record is created');
ok(/REFUSED A CLOSE/.test(src) && /Nothing written to the ledger/.test(src),
  'and refuses the write rather than correcting it — a close with an impossible timestamp cannot be '
  + 'repaired into a real one, and the P&L attached to it is as unexplained as the timestamp');
ok(/this\._orphans\.set\(inst, \{[\s\S]{0,400}is not after the open/.test(src),
  'the position is quarantined so a human sees it, rather than silently dropped');
ok(/left open for a human to reconcile/.test(src),
  'and it stays OPEN — deleting it would hide the thing that needs reconciling');

console.log(`\n${pass} assertions passed`);
