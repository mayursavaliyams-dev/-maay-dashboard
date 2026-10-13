'use strict';
/**
 * data-path-overrides — a ratchet on how much of data/ a test can still destroy.
 * Run: node test/data-path-overrides.test.js
 *
 * @test:unit @test:regression @test:failure @test:security @test:rollback
 *
 * WHAT THIS COUNTS AND WHY
 *
 * Twice now a test has deleted a live ledger:
 *
 *   2026-09-02  test/ledger-safety.test.js unlinked data/pop-book.json and its
 *               .bak. Eight rows of the operator's paper book, unrecoverable.
 *   2026-09-08  test/confirmed-signals.test.js was found unlinking the real
 *               data/confirmed-signals.json — the accuracy history the confluence
 *               gate is measured against — four times per run, including as the
 *               last statement of the file.
 *
 * The first fix added POP_BOOK_FILE and a redirect in test/run.js, whose comment
 * promised it "fixes every suite at once, including ones written later that nobody
 * remembers to check". It could not: a redirect only reaches a module that reads an
 * override, and 50 of the repository's 51 hardcoded `data/` paths did not. The
 * mechanism was right and its coverage was 1 in 51, and nothing said so for four
 * months.
 *
 * This test is what says so. It counts `join(__dirname, 'data', …)` sites that
 * carry neither an env override nor a `dataPath()` call, and pins the total.
 *
 * THE NUMBER MAY ONLY GO DOWN.
 *
 * Raising it means adding a data file that no test can be pointed away from, and
 * that argument belongs in the same commit as the change — not here.
 *
 * WHAT A PASSING RUN DOES *NOT* PROVE
 *
 * An override makes redirection POSSIBLE. It does not make deletion safe: a suite
 * must still check it was redirected before unlinking anything. Both known-good
 * examples do — ledger-safety refuses to unlink when POP_BOOK_FILE is unset, and
 * confirmed-signals asserts its path is not the real one. This file cannot check
 * that for suites that do not yet exist, which is why §2 below exists: it fails if
 * any suite unlinks a path built straight out of `data/`.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* ── §1 — the ratchet ─────────────────────────────────────────────────────────
 *
 * 48 as of 2026-09-08. It was 49 when this file was written; converting
 * gamma-blast-engine.js's trade ledger to dataPath() took it down one, and the
 * ratchet's own instruction — "if the count drops below the ceiling, lower the
 * ceiling in the same commit" — is why it is 48 and not still 49. server.js
 * alone holds 17 of the remainder. Lowering this means routing a module through data-paths.js and adding
 * its variable to LEDGER_ENV in test/run.js. */
/* 48 -> 45 on 2026-10-10 (PROGRESS-S1). The count had risen to 58 with fa2b1d0d
   (24 new bare paths from the Dhan/news/panel modules, 7 removed from server.js). It
   came down by fixing the modules, not by moving this number: 12 injected directory
   defaults (news-panel, oi-panel ×2, data-panel, fast-news, global-market, world-data,
   origin-feeds, master-task, blast-watch, expiry-roll, opt-watch) now read an env
   override first — the same names alerts-engine/blast-ladder/news-diagram already use
   for NEWS_PANEL_DIR, BTST_DIR and BLAST_WATCH_DIR — and margin-calculator's
   reconciliation ledger got MARGIN_RECONCILIATION_FILE, which test/run.js redirects.
   Unset, every path is byte-for-byte what it was. */
/* 45 -> 44 on 2026-10-14 (S1 owner session): reaction-ladder + running-strikes.mount moved onto dataDir (RESULTS_WATCH_DIR, RUNNING_STRIKES_DIR) */
const CEILING = 44;

/* data-paths.js is the mechanism, not a consumer of it. */
const EXEMPT = new Set(['data-paths.js']);

function scan() {
  const files = fs.readdirSync(ROOT)
    .filter((f) => f.endsWith('.js') && !f.startsWith('bt-') && !EXEMPT.has(f));
  const rows = [];
  let total = 0;
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const built = (src.match(/join\(\s*__dirname\s*,\s*'data'/g) || []).length;
    if (!built) continue;
    /* Two accepted forms: the original `process.env.X || join(__dirname,'data',…)`
       that pop-seller established, and a `dataPath()` call. */
    const guarded =
      (src.match(/process\.env\.[A-Z0-9_]+\s*\|\|\s*(?:require\('path'\)\.)?(?:path\.)?join\(\s*__dirname\s*,\s*'data'/g) || []).length +
      (src.match(/dataPath\(/g) || []).length;
    const bare = Math.max(0, built - guarded);
    if (bare > 0) { rows.push([f, bare]); total += bare; }
  }
  rows.sort((a, b) => b[1] - a[1]);
  return { total, rows };
}

console.log('data-path overrides — how much of data/ a stray test can still reach\n');

const { total, rows } = scan();
console.log(`  unprotected data/ paths: ${total} across ${rows.length} modules (ceiling ${CEILING})`);
for (const [f, n] of rows.slice(0, 8)) console.log(`    ${String(n).padStart(3)}  ${f}`);
if (rows.length > 8) console.log(`    …and ${rows.length - 8} more`);
console.log();

ok(total <= CEILING,
  `${total} unprotected data/ paths, ceiling is ${CEILING}. This number may only go DOWN. ` +
  'If a new data file genuinely cannot take an override, argue it here and in the same commit.');

/* A ceiling nobody is approaching stops being a ratchet. If the count drops well
   below it, the ceiling should follow it down in the same change. */
if (total < CEILING) {
  console.log(`  NOTE: ${CEILING - total} below the ceiling — lower CEILING to ${total} in this commit.`);
}

/* ── §2 — no suite may unlink a path built straight out of data/ ──────────────
 *
 * The ratchet above measures the modules. This measures the tests, and it is the
 * check that would have caught both incidents on the day they were written. */
/* "Deletes something" and "mentions data/" are not enough — test/calibration.test.js
   does both and is correct: it rmSync's a temp directory and only READS the real
   ledger. The check has to connect the two: which BINDING is deleted, and was that
   binding built from a real data/ path?

   Both incidents had the same two-line shape, and this is what it looks for:

       const FILE = path.join(__dirname, '..', 'data', 'confirmed-signals.json');
       ...  fs.unlinkSync(FILE)                                                     */
const REAL_DATA_ASSIGN =
  /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;\n]*join\(\s*__dirname\s*,\s*['"]\.\.['"]\s*,\s*['"](?:data|bt-data)['"]/g;

/** @returns {boolean} true if this source deletes a real data/ path without proving otherwise */
function deletesRealData(src) {
  /* Bindings assigned from a real data/ path. */
  const bound = [...src.matchAll(REAL_DATA_ASSIGN)].map((m) => m[1]);

  /* Every expression passed to a delete call. */
  const deleted = [...src.matchAll(/\b(?:unlinkSync|rmSync)\s*\(([^)]*)\)/g)].map((m) => m[1]);
  if (!deleted.length) return false;

  /* An inline delete of a data/ path — no binding in between. */
  const inlineReal = deleted.some((a) =>
    /join\(\s*__dirname\s*,\s*['"]\.\.['"]\s*,\s*['"](?:data|bt-data)['"]/.test(a));

  /* A delete of one of those bindings. Word-boundary match so `TMP` does not
     match `TMPDIR` and `FILE` does not match `FILEISH`. */
  const deletesBinding = bound.some((v) =>
    deleted.some((a) => new RegExp(`\\b${v}\\b`).test(a)));

  if (!inlineReal && !deletesBinding) return false;

  /* Cleared only by PROVING the path is not the real one before deleting: an
     assertion that it differs, or a check of the override variable. */
  const proves =
    /(notStrictEqual|notDeepStrictEqual)\s*\(/.test(src) ||
    (/process\.env\.[A-Z0-9_]+/.test(src) && /\bREDIRECTED\b|\bredirected\b/.test(src));

  return !proves;
}

/* ── §2a — the detector must fire on the two shapes that actually happened ────
 *
 * A detector loosened until it stops complaining is worse than none. These two
 * fixtures are the incidents, reduced. If a future edit makes §2 pass by making
 * the predicate blind, these fail first and say so. */
const FIXTURE_CONFIRMED = `
  const FILE = path.join(__dirname, '..', 'data', 'confirmed-signals.json');
  const clean = () => { try { fs.unlinkSync(FILE); } catch (_) {} };
`;
const FIXTURE_POPBOOK = `
  const bookFile = path.join(__dirname, '..', 'data', 'pop-book.json');
  fs.unlinkSync(bookFile);
  fs.unlinkSync(bookFile + '.bak');
`;
const FIXTURE_SAFE_TMP = `
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'calib-'));
  const led = path.join(__dirname, '..', 'data', 'ai-agents-trades.json');
  const rows = JSON.parse(fs.readFileSync(led, 'utf8'));
  fs.rmSync(TMP, { recursive: true, force: true });
`;
const FIXTURE_PROVEN = `
  const FILE = path.join(__dirname, '..', 'data', 'thing.json');
  assert.notStrictEqual(path.resolve(FILE), path.resolve(REAL), 'refusing');
  fs.unlinkSync(FILE);
`;

ok(deletesRealData(FIXTURE_CONFIRMED),
  'the detector fires on the 2026-09-08 shape (confirmed-signals: bind a data/ path, then unlink it)');
ok(deletesRealData(FIXTURE_POPBOOK),
  'the detector fires on the 2026-09-02 shape (pop-book: bind a data/ path, then unlink it and its .bak)');
ok(!deletesRealData(FIXTURE_SAFE_TMP),
  'the detector does NOT fire on reading a data/ path while deleting a temp dir (calibration.test.js is correct)');
ok(!deletesRealData(FIXTURE_PROVEN),
  'the detector does NOT fire when the suite asserts its path is not the real one before deleting');

const testFiles = fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js'));
const offenders = testFiles.filter((f) =>
  deletesRealData(fs.readFileSync(path.join(__dirname, f), 'utf8')));

if (offenders.length) {
  console.log('  suites that delete AND build a real data/ path with no redirect proof:');
  for (const f of offenders) console.log(`    ${f}`);
}
ok(offenders.length === 0,
  'no test suite deletes a path built straight out of data/ without first proving it was redirected. ' +
  `Offenders: ${offenders.join(', ') || 'none'}`);

/* ── §3 — the runner's redirects must name variables that exist ──────────────
 *
 * A name in LEDGER_ENV that no module reads is a redirect that silently does
 * nothing — which is precisely the state POP_BOOK_FILE's comment described as
 * already fixed. */
const runner = fs.readFileSync(path.join(__dirname, 'run.js'), 'utf8');
const block = runner.match(/const LEDGER_ENV = \{([\s\S]*?)\};/);
ok(!!block, 'test/run.js still declares LEDGER_ENV');

const names = [...block[1].matchAll(/([A-Z0-9_]+)\s*:/g)].map((m) => m[1]);
ok(names.length > 0, `LEDGER_ENV names at least one variable (found ${names.length})`);

const prodSrc = fs.readdirSync(ROOT)
  .filter((f) => f.endsWith('.js') && !f.startsWith('bt-'))
  .map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8'))
  .join('\n');
for (const n of names) {
  ok(prodSrc.includes(n),
    `${n} is redirected by the runner AND read by a production module — a redirect nothing reads is a no-op`);
}

console.log(`\n${pass} assertions passed`);
