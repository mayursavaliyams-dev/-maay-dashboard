# Test runner safety

`npm test` runs each `test/*.test.js` in a child Node process. The runner creates
its shared ledger directory under `os.tmpdir()`, redirects `DATA_DIR` and the
known persistent ledgers there, and points dotenv loading at a non-secret,
nonexistent temp path.

Each child preloads `test/temp-delete-guard.js`. Sync and async filesystem
deletes are allowed only below `os.tmpdir()`; resolved paths are checked too, so
a symlink cannot redirect cleanup outside the temp tree. A blocked delete is
reported and makes that test process fail. Nested Node processes inherit the
guard through `NODE_OPTIONS`. The runner's own cleanup uses the same path check.

Tests that directly read prohibited `.env*` files or scan the tracked tree
including those files are reported as `UNEVALUABLE`, not run. The same applies
to tests that would query the live bot's option-chain route. `UNEVALUABLE` is
not counted as a pass.
