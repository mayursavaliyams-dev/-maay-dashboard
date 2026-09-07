/* bt-stop-slippage.test.js
 *
 * The property under test is that the trigger is found on the bar's HIGH and the
 * slippage is measured FROM the trigger. Measuring from the entry, or finding the
 * trigger on the close, would both produce a plausible-looking number that answers
 * a different question — and this measurement exists to decide whether the
 * headline result in docs/106 is real.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const S = require('../bt-stop-slippage.js');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };
const near = (a, b, m) => { n++; assert.ok(Math.abs(a - b) < 1e-6, `${m} (${a} vs ${b})`); };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'slip-'));
const T0 = Date.parse('2026-09-01T03:45:00Z');   // 09:15 IST
const bar = (i, o, h, l, c) => [T0 + i * 60000, o, h, l, c];

/** A day of `n` flat bars at `p`, with bar `at` replaced. */
function day(name, series) {
  fs.writeFileSync(path.join(TMP, `${name}.json`), JSON.stringify({ date: name, series }));
}

// entry 100 → a 100% stop triggers at 200. Bar 5 spikes to 260 and closes at 210.
const SPIKE = Array.from({ length: 40 }, (_, i) => bar(i, 100, 105, 95, 100));
SPIKE[5] = bar(5, 150, 260, 150, 210);
SPIKE[6] = bar(6, 230, 240, 220, 225);

// ── @test:unit — the trigger is found on the HIGH, and slippage is from T ────
{
  day('2026-09-01', { 'NIFTY|24000|CE': SPIKE });
  const a = S.measure({ dir: TMP }).find((x) => x.stop === 1.00);
  eq(a.entries, 1, 'one contract-day examined');
  eq(a.triggers, 1, 'the stop fired on the bar whose HIGH reached 200 — the close of 210 is not what triggers it');
  near(a.worstInMinute[0], (260 - 200) / 200 * 100, 'worst-in-minute is measured FROM THE TRIGGER, not from the entry');
  near(a.atClose[0], (210 - 200) / 200 * 100, 'and so is the close of that minute');
  near(a.nextOpen[0], (230 - 200) / 200 * 100, 'and the next bar\'s open');
  ok(a.worstInMinute[0] > 0, 'slipping past a trigger is a positive number — it is a cost to the short');
}

// ── @test:unit — a day that never reaches the trigger records no fill ────────
{
  fs.rmSync(path.join(TMP, '2026-09-01.json'));
  day('2026-09-02', { 'NIFTY|24000|CE': Array.from({ length: 40 }, (_, i) => bar(i, 100, 150, 95, 100)) });
  const a = S.measure({ dir: TMP }).find((x) => x.stop === 1.00);
  eq(a.entries, 1, 'the contract-day is still counted as an opportunity');
  eq(a.triggers, 0, 'but a high of 150 never reaches 200');
  eq(a.worstInMinute.length, 0,
     'and it contributes no slippage sample — counting an untriggered day as zero slippage would '
     + 'dilute the distribution with days the stop never touched');
}

// ── @test:unit — thin premiums and short series are excluded, not silently kept ─
{
  fs.rmSync(path.join(TMP, '2026-09-02.json'));
  day('2026-09-03', {
    'NIFTY|24000|CE': Array.from({ length: 40 }, (_, i) => bar(i, 1, 9, 1, 1)),        // premium below the floor
    'NIFTY|24100|CE': Array.from({ length: 5 }, (_, i) => bar(i, 100, 900, 95, 100)),  // too few bars
  });
  const a = S.measure({ dir: TMP }).find((x) => x.stop === 1.00);
  eq(a.entries, 0,
     `a ₹1 premium is excluded (floor ₹${S.MIN_PREMIUM}) — at that size a percentage move is arithmetic, `
     + 'not a market — and a 5-bar series cannot describe a session');
}

// ── @test:unit — percentile and share helpers ───────────────────────────────
{
  const a = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  eq(S.pct(a, 0.5), 6, 'median');
  eq(S.pct(a, 0.9), 10, 'p90');
  eq(S.pct([], 0.5), null, 'an empty sample has no percentile, and does not get a 0');
  eq(S.shareOver(a, 5), 50, 'half the sample is over 5');
  eq(S.shareOver([], 5), null, 'and an empty sample yields null, not 0% — "none slipped" is a claim');
}

/* ── @test:regression — the docs/106 thresholds are pinned here ───────────────
 * If someone edits the verdicts in docs/106 without editing them here, the two
 * pages start disagreeing about what the same measurement means. */
{
  const slips = S.DOCS106.map((d) => d.slip);
  assert.deepStrictEqual(slips, [2, 5, 10], 'the three rungs docs/106 reported');
  ok(/WORSE than not stopping/.test(S.DOCS106.find((d) => d.slip === 10).verdict),
     'and the 10% rung still says the stop is counterproductive there — that is the line the '
     + 'measured distribution has to be read against');
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
console.log(`\n${n} assertions passed`);
