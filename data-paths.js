/* data-paths.js — one place to resolve a file under data/, and one way to redirect it.
 *
 * WHY THIS EXISTS
 *
 * On 2026-09-02 `npm test` destroyed the operator's paper ledger. A safety test
 * called `fs.unlinkSync` on the real `data/pop-book.json`; eight rows were lost and
 * could not be recovered from anywhere on disk. The fix added `POP_BOOK_FILE` to
 * `pop-seller.js` and a redirect in `test/run.js`, whose comment reads:
 *
 *     "Redirecting here fixes every suite at once, including ones written later
 *      that nobody remembers to check. A per-file fix would have to be repeated
 *      forever."
 *
 * That was the right idea and it was only ever applied to one file. Measured
 * 2026-09-08: 27 production modules hold 51 hardcoded `data/` paths, and exactly
 * one of them — pop-seller — accepts an override. The runner could redirect 1 of 51.
 *
 * Meanwhile `test/confirmed-signals.test.js:13` was calling `fs.unlinkSync` on the
 * real `data/confirmed-signals.json` — the accuracy history the confluence gate is
 * measured against — four times per run, including as the file's last statement.
 * It could not be redirected, because `confirmed-signals.js:20` hardcoded the path.
 * Same defect, different file, four months later.
 *
 * WHAT THIS DOES
 *
 * `dataPath('confirmed-signals.json', 'CONFIRMED_SIGNALS_FILE')` returns the env
 * value when set, and `<repo>/data/confirmed-signals.json` otherwise. That is all.
 * The value is the whole point: a test can point a ledger at a temp directory, and
 * `test/run.js` can do it for every suite at once without each suite cooperating.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 *   - It does not create directories. A module that needs one should say so; a
 *     silent mkdir here would hide a wrong path rather than surface it.
 *   - It does not read or write. Persistence stays with `safe-write.js`, which owns
 *     atomicity and the `.bak` contract.
 *   - It does not validate that the env value is safe to delete. A test that
 *     deletes must still check that it was redirected before doing so — see
 *     `test/ledger-safety.test.js`, which refuses to unlink when `POP_BOOK_FILE`
 *     is unset. An override makes redirection POSSIBLE; it does not make deletion
 *     safe on its own.
 *
 * THE ENV NAME IS PART OF THE MODULE'S CONTRACT
 *
 * Pick it once and keep it. `test/run.js` lists the names it redirects, and
 * `test/data-path-overrides.test.js` counts how many `data/` paths still have no
 * override — a number that may only go down.
 */

'use strict';

const path = require('path');

/* The repository root. This file lives at the root, so __dirname is it. Resolving
 * from here rather than from each caller's __dirname means a module that moves into
 * a subdirectory does not silently start writing somewhere new. */
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');

/**
 * Resolve a path under data/, honouring an environment override.
 *
 * @param {string} relative  path relative to data/, e.g. 'confirmed-signals.json'
 *                           or 'opthl/2026-09-08.json'
 * @param {string} envName   the override variable, e.g. 'CONFIRMED_SIGNALS_FILE'
 * @returns {string} absolute path
 */
function dataPath(relative, envName) {
  if (typeof relative !== 'string' || !relative) {
    throw new TypeError('dataPath: a relative path under data/ is required');
  }
  if (typeof envName !== 'string' || !envName) {
    /* Not optional. A call with no override name is exactly the hardcoded path
     * this module exists to remove, wearing a helper's clothes. */
    throw new TypeError(`dataPath('${relative}'): an override variable name is required`);
  }
  const override = process.env[envName];
  if (override) return path.resolve(override);
  return path.join(DATA_DIR, relative);
}

/** The data directory itself, for modules that own a subtree rather than a file. */
function dataDir(relative, envName) {
  return dataPath(relative || '.', envName);
}

module.exports = { dataPath, dataDir, DATA_DIR, ROOT };
