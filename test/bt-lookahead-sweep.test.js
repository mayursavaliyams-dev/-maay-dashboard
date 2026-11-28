'use strict';
/**
 * bt-lookahead-sweep — no backtest may pick strikes from a price it cannot know yet.
 * Run: node test/bt-lookahead-sweep.test.js
 *
 * @test:unit @test:regression @test:failure @test:security
 * @test:characterization @test:boundary @test:integration @test:rollback
 *
 * THE DEFECT, AND WHY IT KEEPS COMING BACK
 *
 * `bt-lib.js` loads UDiFF column 20, `UndrlygPric`, which is the underlying's
 * CLOSING level for that day. It exposes it as both `underlying` and
 * `underlyingClose`, and `atmStrike(day)` reads it. Its own comment says why it
 * was left that way:
 *
 *     "Whether a strategy may see today's close is a STRATEGY decision, not a
 *      library one, so it is deliberately left to each script to fix, with its
 *      own review."
 *
 * That is the right call for a loader. It is only safe if the per-script review
 * actually happens — and it did not.
 *
 * TWO scripts were caught in 2026-09 (`bt-strategies.js`, `bt-strangle-costs.js`)
 * when the selling edge collapsed from 88.4% / PF 7.41 to 46.5% / PF 0.55 once the
 * look-ahead was removed. Nobody swept for the other callers.
 *
 * On 2026-09-08 a sweep found FOUR more, unmarked, and two of them were live
 * evidence:
 *
 *   bt-strangle-tailsafe.js  the ONLY iron-condor backtest — and a condor is what
 *                            strangle-engine runs today at STRANGLE_CAPITAL 700000
 *   bt-strangle-regime.js    the IVP >= 50 filter, live in agents-engine.js:259
 *   bt-strangle-trend.js     a roadmap overlay, not wired
 *   bt-world-strategies.js   the tastytrade-style management comparisons
 *
 * WHAT THIS FILE DOES
 *
 * It turns that hand sweep into the suite's job. Any `bt-*.js` that reads
 * `atmStrike(day)` or `day.underlying` must EITHER carry the VOID banner in its
 * header OR show that it takes its reference price from the prior session. A new
 * script written next month gets the same check on the day it is written, which
 * is the only point at which fixing it is cheap.
 *
 * It cannot prove a script is free of look-ahead — that needs a reading, and no
 * regex substitutes for one. It can prove that nobody added another instance of
 * the exact defect that has now cost this repository two invalidated edges.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* Comments are stripped before matching. Every VOID banner QUOTES the defective
   line — that is how this repository records a retraction — and a check that read
   the file as prose would report a fixed script as broken forever. */
const strip = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:])\/\/[^\n]*/g, '$1');

console.log('bt-lookahead-sweep — who reads today\'s close to choose today\'s strikes\n');

/* The stripper has to work, or every check below passes by finding nothing. */
ok(strip('// const atm = atmStrike(day);\nconst x = 1;').indexOf('atmStrike') === -1,
  'the comment stripper removes a quoted defect');
ok(strip('const atm = atmStrike(day);').indexOf('atmStrike') !== -1,
  'and leaves real code alone');

const files = fs.readdirSync(ROOT)
  .filter((f) => /^bt-.*\.js$/.test(f) && f !== 'bt-lib.js');
ok(files.length > 10, `there are ${files.length} bt-* scripts to sweep`);

const READS_CLOSE = /atmStrike\(\s*day\s*\)|\bday\.underlying\b/;
/* Cleared by taking the reference from the PRIOR session. bt-expiry-buy-vs-sell.js
   is the worked example and the reason its result survived where the others did
   not. `underlyingClose` counts too — the name itself says the reader knows what
   the number is. */
const USES_PRIOR = /prevUnderlying|prevClose|underlyingClose|prev\.underlying/;

const offenders = [];
const marked = [];
const clean = [];

for (const f of files) {
  const raw = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const code = strip(raw);
  if (!READS_CLOSE.test(code)) { clean.push(f); continue; }
  if (/VOID — LOOK-AHEAD/.test(raw)) { marked.push(f); continue; }
  if (USES_PRIOR.test(code)) { clean.push(f); continue; }
  offenders.push(f);
}

console.log(`\n  ${clean.length} scripts do not read the close for strike selection (or use the prior session)`);
console.log(`  ${marked.length} read it and are MARKED VOID: ${marked.join(', ') || 'none'}`);
if (offenders.length) console.log(`  ${offenders.length} read it and are NOT marked: ${offenders.join(', ')}`);
console.log();

ok(offenders.length === 0,
  'every bt-* script that reads the day\'s CLOSE for strike selection is either marked VOID or takes '
  + 'its reference from the prior session. '
  + (offenders.length
      ? `Unmarked: ${offenders.join(', ')}. Fix it the way bt-expiry-buy-vs-sell.js:104-108 does, `
        + 'or add the VOID banner and say what the script was used for.'
      : ''));

/* The four found on 2026-09-08 must STAY marked. Deleting a banner is how a void
   result quietly becomes citable again — and these two in particular are the
   evidence base for things that are switched on right now. */
console.log('  the four found by the 2026-09-08 sweep:');
for (const f of ['bt-strangle-tailsafe.js', 'bt-strangle-regime.js',
                 'bt-strangle-trend.js', 'bt-world-strategies.js']) {
  const raw = fs.readFileSync(path.join(ROOT, f), 'utf8');
  ok(/VOID — LOOK-AHEAD/.test(raw), `${f} still carries its VOID banner`);
}

/* And the two found earlier, for the same reason. */
for (const f of ['bt-strategies.js', 'bt-strangle-costs.js']) {
  const raw = fs.readFileSync(path.join(ROOT, f), 'utf8');
  ok(/VOID — LOOK-AHEAD/.test(raw), `${f} still carries the banner it was given in 2026-09`);
}

/* THE SIX BANNERS MUST SAY SOMETHING. A marker with no explanation is a marker
   the next reader deletes as noise. */
console.log('\n  the banners are arguments, not labels:');
for (const f of [...marked].sort()) {
  const raw = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n'); // CRLF-safe (core.autocrlf=true), 2026-11-29
  const banner = raw.slice(0, raw.indexOf('====\n', raw.indexOf('VOID — LOOK-AHEAD')) + 5);
  ok(banner.length > 600,
    `${f}: the banner explains the defect at length (${banner.length} chars), rather than just naming it`);
  ok(/REVIEW-selling-edge-invalidated|PF 0\.55|0\.55/.test(raw),
    `${f}: and points at the measurement that established the defect`);
}

/* bt-lib.js keeps the honest name, because the fix depends on a reader being able
   to tell the two apart at the call site. */
const lib = fs.readFileSync(path.join(ROOT, 'bt-lib.js'), 'utf8');
ok(/underlyingClose/.test(lib),
  'bt-lib.js still exposes `underlyingClose` beside `underlying` — the name is what lets a reviewer see it');
ok(/CLOSING level/.test(lib),
  'and still says in words that column 20 is the closing level');

console.log(`\n${pass} assertions passed`);
