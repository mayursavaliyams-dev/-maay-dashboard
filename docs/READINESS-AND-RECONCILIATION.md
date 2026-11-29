# Readiness and position reconciliation

## What the status means

`NOT_READY` is an aggregate safety result, not a server-health failure. It must
remain while any live-trading or recommendation gate is blocked. `PAPER`,
refused order capability, disabled live keys, insufficient calibration evidence,
partial primary-source coverage, or an unfinished compliance review are not
reasons to weaken the gate.

Position reconciliation has three outcomes:

- `AGREED`: both books are known, use comparable flat contract legs and signed
  lot counts, and contain the same positions. A fresh reconciliation heartbeat
  is also required.
- `MISMATCH`: comparable books disagree. It is blocking and is never corrected
  automatically.
- `UNAVAILABLE`: either book is unknown, stale, or not in a comparable
  contract-leg/lot-unit shape. It is blocking just like `MISMATCH`; it does not
  assert that the broker and internal account differ.

## 2026-11-29 read-only finding

The live readiness snapshot was `NOT_READY`; the server, warehouse capture, and
reconciliation heartbeats were all `ALIVE`. The reconciliation result reported
one difference but did not expose its details in the read-only status response.
The internal positions endpoint returned aggregate engine rows with nested
legs, while `broker-positions.js` returns `quantity` without a verified
conversion to signed lot counts. The current caller therefore does not supply
two comparable books, and its `MISMATCH` cannot establish a real broker/account
discrepancy.

The reconciliation function now returns blocking `UNAVAILABLE` for such
non-canonical inputs. This is deliberately not a reconciliation success or a
trade-readiness change. Reaching `AGREED` requires a separately verified
adapter that maps both sources to the same contract identity, expiry where
known, side, and signed lot units.
