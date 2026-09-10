'use strict';
/**
 * bt-hl-audit — the high/low the whole Buy Low page rests on, checked against a
 * source that was written by a different path.
 * Run: node test/bt-hl-audit.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT WAS MEASURED — 2026-09-10
 *
 * Every number on that page is derived from one per leg: today's low. Nothing
 * checked it. The page's own TRUTH column cannot — it asks whether a high arrived
 * after the low **inside the same tracker**, so a tracker holding a wrong low
 * answers happily and consistently.
 *
 * Checked against `data/opt-candles`, written by the warehouse capture on its own
 * timer: **6,441 of 22,641 legs disagree — 28.4%.** And the shape of it is the
 * finding:
 *
 *     2026-09-10 (Thu, SENSEX expiry)   SENSEX 95/216 wrong · NIFTY 0/156 · BANKNIFTY 0/196
 *     2026-09-03 (Thu, SENSEX expiry)   57.5% of all legs
 *     Mon/Tue/Wed                       6-9%
 *
 * The cause is not a bug in the tracker's arithmetic. **The tracker SAMPLES on a
 * poll; the candle file AGGREGATES every tick inside a minute.** On expiry an
 * out-of-the-money option collapses inside the final minute — SENSEX 73900 PE
 * went from 4.95 to 0.20 at 15:29 — and a sampler cannot see between its own
 * samples. NIFTY and BANKNIFTY, which did not expire that day, disagreed on zero
 * of 352 legs.
 *
 * So the assertions below guard the one thing that makes this audit worth
 * running: **the tracker's finer resolution must never be reported as an error.**
 * If it were, the audit would flag ~half the book every day and be switched off.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const A = require(path.join(ROOT, 'bt-hl-audit.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const leg = (low, high) => ({ low, high, lowAt: 1, highAt: 2, bars: 100 });
const legs = (o) => new Map(Object.entries(o));

console.log('bt-hl-audit\n');

/* ── §1 — the distinction the whole audit turns on ─────────────────────────*/
console.log('  §1 — finer resolution is not an error');

{
  const rows = A.compare(
    [{ inst: 'NIFTY', strike: 23450, type: 'CE', low: 100, high: 200 }],
    legs({ 'NIFTY|23450|CE': leg(120, 200) }));
  ok(rows[0].verdict === 'LOW_BELOW_ARCHIVE',
    'a tracker low BELOW every candle is LOW_BELOW_ARCHIVE — it polls faster than one candle a '
    + 'minute, so seeing a lower tick is finer resolution');
  ok(/NOT an error/.test(rows[0].note),
    'and the row says so in words, because this is the reading a later reader would get wrong');
}

{
  const rows = A.compare(
    [{ inst: 'SENSEX', strike: 73900, type: 'PE', low: 4.95, high: 200 }],
    legs({ 'SENSEX|73900|PE': leg(0.2, 200) }));
  ok(rows[0].verdict === 'LOW_TOO_HIGH',
    'while a tracker low ABOVE the archive is LOW_TOO_HIGH — the archive PROVES it traded lower, '
    + 'so the tracker missed it. This is the real SENSEX 73900 PE case from expiry day');
  ok(/overstated/.test(rows[0].note),
    'and it names the consequence: "distance above the low" is overstated on that row');
}

ok(A.TOL_PCT > 0 && A.TOL_PCT <= 1,
  `the tolerance is ${A.TOL_PCT}% — a tick between two candle closes is real, and flagging noise `
  + 'as a defect is how a check becomes one people switch off');

{
  const rows = A.compare(
    [{ inst: 'NIFTY', strike: 23450, type: 'CE', low: 100.4, high: 200 }],
    legs({ 'NIFTY|23450|CE': leg(100, 200) }));
  ok(rows[0].verdict === 'AGREES', 'a 0.4% gap is inside the tolerance and AGREES');
}

/* ── §2 — the high matters too, and for a different reason ─────────────────*/
console.log('\n  §2 — a missed high is a different failure');

{
  const rows = A.compare(
    [{ inst: 'NIFTY', strike: 23450, type: 'CE', low: 100, high: 150 }],
    legs({ 'NIFTY|23450|CE': leg(100, 200) }));
  ok(rows[0].verdict === 'HIGH_TOO_LOW',
    'a tracker high BELOW the archive is caught');
  ok(/Low→High\s+truth flag and the sell ladder/.test(rows[0].note),
    'and the note names what is computed from it — the truth flag and the sell ladder, not just '
    + 'a display number');
}

/* ── §3 — nothing to check against is not agreement ────────────────────────*/
console.log('\n  §3 — unchecked, not agreeing');

{
  const rows = A.compare([{ inst: 'X', strike: 1, type: 'CE', low: 5, high: 9 }], legs({}));
  ok(rows[0].verdict === 'NO_ARCHIVE' && /Not agreement/.test(rows[0].note),
    'a leg the archive never saw is NO_ARCHIVE, and says explicitly that this is not agreement');
}
{
  const rows = A.compare([{ inst: 'X', strike: 1, type: 'CE', low: null, high: 9 }],
                         legs({ 'X|1|CE': leg(5, 9) }));
  ok(rows[0].verdict === 'NO_TRACKER_LOW',
    'and a tracker with no low at all is its own verdict, not a zero and not a pass');
}

const missing = A.fromCandles('1999-01-01');
ok(missing.ok === false && /NOT the same as agreement/.test(missing.reason),
  'a day with no candle archive returns a REASON, not an empty comparison that would read as '
  + '100% agreement');

/* ── §4 — the reconcile takes the extreme of both, and keeps what it replaced */
console.log('\n  §4 — reconcile: both sources are real observations');

{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-'));
  fs.mkdirSync(path.join(tmp, 'opthl'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'opt-candles'), { recursive: true });
  process.env.OPTHL_DIR = path.join(tmp, 'opthl');
  process.env.OPT_CANDLES_DIR = path.join(tmp, 'opt-candles');

  const D = '2026-09-10';
  fs.writeFileSync(path.join(tmp, 'opthl', `${D}.json`), JSON.stringify({
    date: D, savedAt: 'x',
    strikes: { SENSEX: { '73900_PE': { low: 4.95, high: 200, lowAt: 1, highAt: 2 } } },
  }));
  /* [ts, o, h, l, c] — the collapse in the final minute. */
  fs.writeFileSync(path.join(tmp, 'opt-candles', `${D}.json`), JSON.stringify({
    date: D, series: { 'SENSEX|73900|PE': [[1, 5, 210, 4.9, 5], [2, 5, 5, 0.2, 0.2]] },
  }));

  delete require.cache[require.resolve(path.join(ROOT, 'bt-hl-audit.js'))];
  const B = require(path.join(ROOT, 'bt-hl-audit.js'));

  const dry = B.reconcileDay(D);
  ok(dry.ok && dry.lowsFixed === 1 && dry.highsFixed === 1,
    'the reconcile finds both the lower low and the higher high');
  ok(dry.wrote === false,
    'and DRY RUNS by default — this is the owner\'s record of what the market did, and rewriting '
    + 'it is a decision, not a cleanup');

  const before = fs.readFileSync(path.join(tmp, 'opthl', `${D}.json`), 'utf8');
  B.reconcileDay(D);
  ok(fs.readFileSync(path.join(tmp, 'opthl', `${D}.json`), 'utf8') === before,
    'a dry run leaves the file byte-identical — proved, not assumed');

  B.reconcileDay(D, { write: true });
  const after = JSON.parse(fs.readFileSync(path.join(tmp, 'opthl', `${D}.json`), 'utf8'));
  const v = after.strikes.SENSEX['73900_PE'];
  ok(v.low === 0.2 && v.high === 210,
    'with --write the extreme of BOTH sources is taken: the lower low and the higher high');
  ok(v.wasLow === 4.95 && v.wasHigh === 200,
    'and the previous values are KEPT in wasLow / wasHigh — nothing is discarded, so the change '
    + 'is reversible and auditable');
  ok(v.lowFrom === 'candles' && v.highFrom === 'candles',
    'each replaced side records where it came from');
  ok(after.reconciledAt && /lower low and the higher high/.test(after.reconciledFrom),
    'and the file records when it was reconciled and by what rule');

  /* Running it twice must not corrupt the record of what the tracker said. */
  B.reconcileDay(D, { write: true });
  const twice = JSON.parse(fs.readFileSync(path.join(tmp, 'opthl', `${D}.json`), 'utf8'))
    .strikes.SENSEX['73900_PE'];
  ok(twice.wasLow === 4.95,
    'and a second run does NOT overwrite wasLow with the already-reconciled value — otherwise the '
    + 'original reading would be lost on the second press of the button');

  delete process.env.OPTHL_DIR;
  delete process.env.OPT_CANDLES_DIR;
  delete require.cache[require.resolve(path.join(ROOT, 'bt-hl-audit.js'))];
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §5 — the tracker is never worsened ────────────────────────────────────*/
console.log('\n  §5 — reconcile only ever widens the range');

{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl2-'));
  fs.mkdirSync(path.join(tmp, 'opthl'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'opt-candles'), { recursive: true });
  process.env.OPTHL_DIR = path.join(tmp, 'opthl');
  process.env.OPT_CANDLES_DIR = path.join(tmp, 'opt-candles');
  const D = '2026-09-10';
  /* The tracker saw a LOWER low than any candle — its finer resolution. */
  fs.writeFileSync(path.join(tmp, 'opthl', `${D}.json`), JSON.stringify({
    date: D, strikes: { NIFTY: { '23450_CE': { low: 90, high: 300 } } } }));
  fs.writeFileSync(path.join(tmp, 'opt-candles', `${D}.json`), JSON.stringify({
    date: D, series: { 'NIFTY|23450|CE': [[1, 100, 200, 100, 150]] } }));

  delete require.cache[require.resolve(path.join(ROOT, 'bt-hl-audit.js'))];
  const B = require(path.join(ROOT, 'bt-hl-audit.js'));
  B.reconcileDay(D, { write: true });
  const v = JSON.parse(fs.readFileSync(path.join(tmp, 'opthl', `${D}.json`), 'utf8'))
    .strikes.NIFTY['23450_CE'];
  ok(v.low === 90 && v.high === 300,
    'a tracker that already held the wider range is left alone — the reconcile can only widen, '
    + 'never narrow, so it can never destroy a real observation the candles happened to miss');
  ok(v.wasLow === undefined && v.wasHigh === undefined,
    'and an untouched leg gets no wasLow/wasHigh, so the presence of those fields means something');

  delete process.env.OPTHL_DIR;
  delete process.env.OPT_CANDLES_DIR;
  delete require.cache[require.resolve(path.join(ROOT, 'bt-hl-audit.js'))];
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`\n${pass} assertions passed`);
