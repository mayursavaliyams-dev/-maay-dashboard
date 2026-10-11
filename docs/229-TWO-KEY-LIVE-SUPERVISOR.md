# 229 — Two-key rule: the live-supervisor.js finding (T12, P0)

Date: 2026-10-11 · Session: S1 · Paper only; no order path enabled, nothing placed, no bot restart.

## 1. Problem

`test/two-key-rule.test.js` printed two ✗ for `live-supervisor.js`:

- "these files can reach a broker and have no declared key 2: live-supervisor.js"
- "the one-key set changed … live-supervisor.js (expects undefined)"

The suite still ended with `process.exit(0)` ("Tier 0: this file reports, it does not gate the suite"),
so `npm test` counted it as a pass. The ✗ had been there since commit 06a2220c (2026-09-11), when the
header comment of live-supervisor.js gained the two lines that trigger it.

## 2. Can live-supervisor.js reach a broker order call? — NO (Verified)

| Evidence | Grade | Result |
|---|---|---|
| `git grep -n -E 'placeGuarded\(\|\.placeOrder\(\|place_and_log\(' -- live-supervisor.js` | Verified | 2 hits, lines 54-55 — both prose inside the file's header `/* … */` block ("Re-derived by grepping every `placeGuarded({` and every `.broker\|.live .placeOrder(` …"). |
| Why the scanner counted them | Verified | its comment filter drops a line only if it STARTS with `*` or `/`; these lines start with spaces + a word. |
| Module graph: `node -e "require('./live-supervisor')"` then `require.cache` | Measured | loads exactly `live-supervisor.js`, `data-paths.js`, `safe-write.js` (those two load only `fs`/`path`/`os`). No connector, no place-guarded, no risk-guard. |
| Every call it makes on an injected object | Verified (grep) | `capabilityOf()` / `configOf()` (return strings), `reconciliation()`, `onAlert()`, and on `killSwitch`: `status`, `requiresFlatten`, read-only fields, and `trip()`. `trip()` can only reduce exposure. |
| Caller (server.js:8024-8070, read only) | Verified | passes `capabilityOf`/`configOf` from live-supervisor-wiring.js (source-text capability reads — the connector objects never reach the supervisor), `killSwitch`, and a reconciliation getter. `enforce` is not passed. |

Conclusion: a false positive of a line-based search. There is no order path, so no second key is
needed (adding one would gate nothing). The supervisor's own header already states it "cannot place,
modify or cancel an order"; this is now proven by the test rather than stated by the comment.

## 3. What changed (test only — no production file edited)

`test/two-key-rule.test.js`:

1. **`NOT_A_CALL_SITE` allow-list** with one entry, `live-supervisor.js`, carrying the reason and this doc.
   The entry is accepted only if ALL proofs pass; any failure puts the file straight back into §1/§2 as
   an unexplained one-key path:
   - hit COUNT pinned at 2 (a third hit = finding);
   - each hit line is proven inside a block comment **by V8's parser**: the line is replaced with text
     that is legal only inside a block comment (contains a backtick, quotes, braces) and the file must
     still compile; the unmodified file must compile first (unparseable = failed proof);
   - loading the file in a fresh process must load exactly the pinned module set (a new require = finding);
   - an entry whose file no longer matches the search is STALE and red.
2. **Self-test of the proof**: four real-call shapes (plain call, call after a `/* */` on the same line,
   call inside a template `${}`, chained `.placeOrder(` on its own line) must all be REFUSED.
3. **Exit code**: `process.exit(failures === 0 ? 0 : 1)`. Any remaining ✗ now fails `npm test`.
   The §2 ratchet (KNOWN_ONE_KEY) remains the only way to pin a known defect.

Not changed: the search pattern, its comment filter, EXCLUDE, CHOKEPOINT, KEY2, or any limit.
The scanner was deliberately not widened — a smarter comment filter would also hide a real call written
after a block comment on the same line.

## 4. Mutation check (Measured)

Run on a scratch copy pointed at the repo: pinned hits 2→3 → 3 ✗, exit 1; pinned module set missing
`data-paths.js` → 3 ✗, exit 1; unmodified → 0 ✗, exit 0.

## 5. Tests

two-key-rule, order-path-characterization, order-path-chokepoint, live-supervisor, live-positions,
repo-integrity: all exit 0. (repo-integrity first caught a fixture string containing a literal
`require('./place-guarded')` as a dangling require — the fixture was changed, not the check.)

Backups: `backups/T12-two-key_2026-10-11/` (two-key-rule.test.js, live-supervisor.js).
