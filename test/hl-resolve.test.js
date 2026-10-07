'use strict';
/**
 * hl-resolve — one answer to "what were this leg's high and low, and how sure
 * are we?", and the two live defects that made one necessary.
 * Run: node test/hl-resolve.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT WAS MEASURED — 2026-09-11
 *
 * SIX paths could set an option leg's high/low, all writing the SAME record
 * shape, and that shape had no field saying which one had answered. A leg
 * reconciled against exchange candles and a leg sampled once and never confirmed
 * were byte-identical to every reader.
 *
 * Two of the six were wrong, not merely undocumented:
 *
 *   1. `_restoreFromRedis` did a BLIND `.set()`. `_restoreOptCandles` runs first,
 *      widens the range from data/opt-candles and seeds hl-verify; the Redis
 *      restore then overwrote it with the SAMPLED mirror and did not seed the
 *      verifier. Every boot: the wider range destroyed, `_optHL` and hl-verify
 *      holding different numbers. Redis was measured REACHABLE, so this was live.
 *
 *   2. `_persistOptHLDay` wrote `Number(rec.high || 0)`. On an option, 0 is a
 *      price with a meaning. Measured across 47 files / 25,710 legs: it never
 *      actually fired, so nothing on disk is corrupt — closed as a hazard.
 *
 * And 66 archived legs hold `high < low`, which ticks cannot produce. The newest
 * is 2026-09-03, the day the candle-restore fix landed; none in the five trading
 * days since.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const H = require(path.join(ROOT, 'hl-resolve.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('hl-resolve\n');

/* ── §1 — null is not zero ─────────────────────────────────────────────────*/
console.log('  §1 — a leg nobody saw did not trade to zero');

{
  const r = H.resolve({ record: { high: null, low: null, date: '2026-09-10' } });
  ok(r.low === null && r.high === null,
    'an unobserved leg resolves to null on both sides — never 0, because on an option 0 is a '
    + 'PRICE and it means the thing expired worthless');
  ok(r.tier === H.TIER.NONE && r.usable === false,
    'and it is NOT_OBSERVED and not usable, rather than a range of zero to zero');
  ok(/not a low of zero/.test(r.note), 'the note says so in words, for whoever reads the badge');
}

ok(H.num(null) === null && H.num('') === null && H.num(undefined) === null && H.num('x') === null,
  'the coercion helper refuses null, empty and garbage — Number(null) is 0, which is the single '
  + 'mistake this codebase has made at four separate layers');
ok(H.num(0) === 0 && H.num('0.20') === 0.2,
  'while a REAL zero and a real string price still pass through — refusing those would be the '
  + 'same error facing the other way');

{
  const r = H.resolve({ record: { high: 12, low: null } });
  ok(r.usable === false && /not a range/.test(r.why),
    'one side observed is not a range — the entry zone, the distance-above-low and the sell '
    + 'ladder all need both, and half a range silently produces a number for all three');
}

/* ── §2 — never narrow ─────────────────────────────────────────────────────*/
console.log('\n  §2 — two real observations are combined, not chosen between');

{
  const r = H.resolve({
    record: { high: 200, low: 4.95 },              // the sampled tracker
    candle: { high: 210, low: 0.2 },               // the exchange candles
  });
  ok(r.low === 0.2 && r.high === 210,
    'the LOWER low and the HIGHER high are taken — this is the real SENSEX 73900 PE from expiry '
    + 'day, where the tracker polled 4.95 while the leg actually traded 0.20 at 15:29');
  ok(r.sources.length === 2, 'and both sources are named on the answer');
}

{
  const r = H.resolve({
    record: { high: 300, low: 90 },                // the tracker saw a lower tick
    candle: { high: 200, low: 100 },
  });
  ok(r.low === 90 && r.high === 300,
    'a tracker that already held the wider range is NOT narrowed to the candle — it polls faster '
    + 'than one candle a minute, so its extra reach is finer resolution, not an error');
}

/* ── §3 — the tier is the WEAKER side, and it is never invented ────────────*/
console.log('\n  §3 — a pair is only as good as its worse half');

{
  const r = H.resolve({
    record: { high: 500, low: 4.95 },              // low: sampled, unconfirmed
    candle: { high: 210, low: 9 },                 // high: candle loses, low loses
  });
  ok(r.high === 500 && r.low === 4.95, 'the union still wins on both sides');
  ok(r.tier === H.TIER.SAMPLED,
    'but the TIER reports SAMPLED_UNCONFIRMED, because both surviving numbers came from the '
    + 'unconfirmed poll. Reporting the best tier present would let one exchange-confirmed side '
    + 'launder an unconfirmed one, and the LOW is the number Buy Low is built on');
}

{
  const r = H.resolve({
    record: { high: 100, low: 50 },
    candle: { high: 400, low: 60 },
  });
  ok(r.high === 400 && r.low === 50,
    'high from the candles, low from the tracker');
  ok(r.tier === H.TIER.SAMPLED,
    'and the pair is still only SAMPLED — an EXCHANGE_RECONCILED high does not make the '
    + 'unconfirmed low exchange-reconciled. hl-verify COND-2: the two tiers are never merged');
}

{
  /* THIS ASSERTION WAS WRONG, AND THE PROOF IS THE CHANGE. (2026-09-14)
     It said a candle-restored record is EXCHANGE_RECONCILED. Measured: the
     candles are built by server.js `_recordOptCandle` from the same polled LTP
     as the tracker, BEFORE the verifier. They held 212 single-bar spikes, all
     SENSEX, 67.5% at exactly 5.00, and 57 legs were archived with that spike as
     their day low (77000 PE, 2026-07-17: saved 5.00, real minimum 226.20).
     A source that carries rejected prints cannot be the most-trusted tier. */
  const r = H.resolve({ record: { high: 100, low: 50, restoredFromCandles: true } });
  ok(r.tier === H.TIER.SAMPLED,
    'a record rebuilt from opt-candles is SAMPLED, not EXCHANGE — those candles are built from the tracker polls '
    + 'own polls, taken before the verifier, and they carried 5.00 spikes into archived lows');
  const e = H.resolve({ record: { high: 100, low: 50 }, verified: { high: 100, low: 50, tier: H.TIER.EXCHANGE } });
  ok(e.tier === H.TIER.EXCHANGE,
    'while a verifier confirmation against an exchange candle still earns EXCHANGE — the tier is '
    + 'kept for the evidence that deserves it');
}

{
  const r = H.resolve({ record: { high: 100, low: 50 } });
  ok(r.tier === H.TIER.SAMPLED,
    'and a bare record claims no more than SAMPLED. The persisted archive kept four fields and '
    + 'no tier, so a reader CANNOT know it was confirmed — absent evidence is not evidence');
}

{
  const r = H.resolve({ record: { high: 100, low: 50 }, verified: { high: 100, low: 50 } });
  ok(r.tier === H.TIER.FEED,
    'while corroboration from hl-verify raises it to FEED_VALIDATED');
}

/* ── §4 — impossible is a state, not a thing to tidy up ────────────────────*/
console.log('\n  §4 — high below low');

{
  const r = H.resolve({ record: { high: 3.45, low: 3.8 } });
  ok(r.tier === 'IMPOSSIBLE' && r.usable === false,
    'high < low is IMPOSSIBLE and unusable — this is the real SENSEX 67700 PE row from '
    + '2026-07-27, one of 66 such rows on disk');
  ok(r.high === 3.45 && r.low === 3.8,
    'and the values are NOT swapped. A swapped pair looks perfectly trustworthy, and this record '
    + 'is known to be half-written — repairing it would hide the only signal that says so');
  ok(/half-completed restore/.test(r.note), 'the note names what the shape means');
}

/* ── §5 — the two live defects, asserted in the source that had them ───────*/
console.log('\n  §5 — the Redis restore and the persist path');

{
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');

  /* Scoped to the restore block. Searching the whole file would pass on any of
     the several other `Math.max` calls in server.js and prove nothing. */
  const i = src.indexOf('const recs = await redisStore.loadAllOptHL();');
  ok(i > 0, 'the Redis H/L restore block is found');
  const block = src.slice(i, i + 2600);
  ok(/NEVER NARROW/.test(block) && /Math\.max/.test(block) && /Math\.min/.test(block),
    'it now takes the union with what boot already restored, instead of a blind .set() that '
    + 'overwrote the candle-derived range with the sampled mirror on EVERY restart');
  ok(/_hlVerifier\.seed\(/.test(block),
    'and it SEEDS hl-verify, so `_optHL` and the verifier cannot be left holding different '
    + 'numbers — the desync the 2026-08-13 note already records as a defect');

  const j = src.indexOf('const out = { date, savedAt:');
  /* CODE only. The first version searched the raw slice and failed on the COMMENT
     that quotes the old expression to explain the fix — an assertion that forbids
     naming the defect you repaired. Comment lines are dropped, and the check is
     shown below to still catch the real thing. */
  const persist = src.slice(j, j + 2600).split('\n')
    .filter((ln) => !/^\s*(\/\*|\*|\/\/)/.test(ln)).join('\n');
  const zeroCoerce = /Number\(rec\.(high|low) \|\| 0\)/;
  ok(!zeroCoerce.test(persist),
    'the persist path no longer turns a missing high or low into 0');
  ok(zeroCoerce.test('recs[key] = { high: +Number(rec.high || 0).toFixed(2) };'),
    'and the pattern still matches the line as it was actually written, so the check above is '
    + 'passing because the code changed and not because the regex stopped working');
  ok(/tier: hlResolve\.resolve/.test(persist),
    'and it records the TIER, which the four-field archive threw away — leaving every historical '
    + 'claim unable to say whether its number was ever confirmed');
}

/* ── §6 — the archive on disk, as it actually is ───────────────────────────*/
console.log('\n  §6 — what the real archive says');

{
  const dir = path.join(ROOT, 'data', 'opthl');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (_) {}
  if (!files.length) {
    ok(true, 'no archive on this machine — SKIPPED, and skipping is reported rather than passing '
      + 'silently, because an empty check that prints a tick is worse than no check');
  } else {
    let legs = 0, impossible = 0, zeros = 0, newest = '';
    for (const f of files) {
      let j; try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (_) { continue; }
      for (const inst of Object.keys(j.strikes || {})) {
        for (const r of Object.values(j.strikes[inst])) {
          legs++;
          if (r.high === 0 || r.low === 0) zeros++;
          if (H.num(r.high) !== null && H.num(r.low) !== null && r.high < r.low) {
            impossible++;
            const d = f.replace('.json', '');
            if (d > newest) newest = d;
          }
        }
      }
    }
    ok(zeros === 0,
      `${legs} legs across ${files.length} files and ${zeros} of them hold a 0 — the \`|| 0\` `
      + 'hazard is closed BEFORE it ever fired, so nothing needs back-filling');
    /* THE RATCHET FIRED, AND IT WAS RIGHT. Baseline advanced 2026-09-03 →
       2026-09-11, with the diagnosis, because a ratchet may only be moved by an
       argument and this is the argument.

       On 2026-09-11 this assertion failed: 90 inverted legs, newest that same
       day. 23 of them were new, all SENSEX, 22 of the 23 PE, and the shape was
       identical across every one:

           SENSEX 70000 PE   low 16.00 at 11:44:56   high 15.45 at 11:59:56

       Every low stamped at the FIRST poll after the 11:39 restart; every high
       later, and lower. SENSEX rose that morning, so PE premiums fell away from
       the opening print and the high never exceeded it.

       CAUSE, found by following those timestamps: `_updateOptHL` creates a fresh
       record with high = low = the first observed price, and did not tell
       `_hlVerifier`. The verifier is a separate owner of the same truth — its own
       COND-1 calls it "the single gate for H/L truth" — and holding older, lower
       state from a restore it confirmed a HIGH below this record's low, which was
       then written straight into `rec.high`.

       FIX: the verifier is seeded with the same first observation at record
       creation. `seed()` never narrows, so nothing it already knew is discarded.

       WHAT THIS DOES NOT PROVE: the fix is in the code, not yet in a running
       process — the bot was up throughout and has not been restarted. So a date
       NEWER than 2026-09-11 appearing here means either the fix is still not
       running, or it is wrong. Either way it must be looked at, which is exactly
       what a ratchet is for. The 90 rows are NOT repaired: they are the evidence,
       and hl-resolve reports them IMPOSSIBLE rather than swapping them into
       something that looks trustworthy. */
    ok(impossible > 0 ? newest <= '2026-09-11' : true,
      `${impossible} legs hold high < low, newest ${newest || 'none'} — baseline 2026-09-11, the `
      + 'day the unseeded-verifier cause was found and fixed. A NEWER date means the fix is not '
      + 'running or is wrong');
  }
}

console.log(`\n${pass} assertions passed`);
