# Raw packet and journal provenance check

## Actual result

The missing FULL-packet, depth-receipt and connection evidence was **not recovered for any of the 69 selected stock-option observations** in the scoped held sources. All 69 do have matching intact normalized tick records. The problem is missing provenance fields, not absence of all price observations.

The previous 112 horizon pairs still represent 69 distinct candidate signals. None were promoted to actual trades, certified fills or net profits. Certified trades remain zero and net win rate remains unavailable.

No active bot, application source, configuration, provider/account connection, order, schedule or restart was changed. The supplied capture specification is design only and has not been implemented or activated.

## Cohort and scope

The cohort is exactly the previous master-only candidates that pass the existing paper-entry window and INR 25,000 one-lot premium cap: 63 nine-minute pairs and 49 eighteen-minute pairs. They occur on November 2 and November 5. Contract choices, entry times and horizons were unchanged.

The audit inspected:

- All 20 held NSE_FNO normalized tick gzip files for those two dates.
- All 40 warehouse-capture raw-journal files for those dates.
- Dated L0_raw chain and L0_mirror evidence: 54 files, including four checksum sidecars; 50 data files parsed.
- The 167 unique original depth rows behind the 224 entry/exit references for the 112 horizon pairs, across six intact depth files.
- The current local source that creates these archives, to distinguish intended field semantics from file names.

This is a bounded market-data audit, not a search of every folder or every unrelated log on the computer. Original files were neither repaired nor rewritten.

## What the normalized ticks contain

The scanner traversed **43,555,334 newline records**. Seventeen gzip streams completed. Three were truncated and excluded:

- November 2 NSE_FNO-14.jsonl.gz
- November 5 NSE_FNO-14.jsonl.gz
- November 5 NSE_FNO-16.jsonl.gz

Exactly **49,539 records** match the selected day/ID and entry-minus-five-seconds through horizon windows. These matching records are in intact streams. Every matching row has the same nine-field schema:

t, r, id, ltp, ltq, vol, oi, bid, ask

There is no raw frame, packet response code, depthAt, depthConnection, connection epoch or provider book-update timestamp. Top-level bid/ask prices do not include the corresponding displayed quantities in this normalized tick schema. The separate depth archive supplies quantities but still lacks the missing timing/connection lineage.

The 167 checked depth rows also lack the relevant provenance fields. They match the original witness ID, timestamps and book values and remain byte-linked to their previously integrity-checked sources.

## What the “raw journal” actually contains

The 40 journal files contain 2,860 lines: 40 file headers, 1,406 observations, 1,404 repeats and 10 errors. Their six source labels each appear 470 times:

- chain:NIFTY
- chain:SENSEX
- chain:BANKNIFTY
- pop:status
- engine:sensex
- engine:nifty

All 1,406 recorded bodies decode as JSON. None are base64 binary market frames. No malformed/unterminated journal lines or body-decode failures were found. All repeated-body hashes resolve within the inspected dates.

The journal preserves bytes returned by the local HTTP chain/status API before parsing. That is useful original evidence for those HTTP responses, but it is not the underlying Dhan WebSocket FULL-packet stream. No targeted contract-ID fields or required depth/connection fields were found in these bodies. Index chain/status observations were not substituted for stock-option evidence.

The dated warehouse mirrors/derived files also produced no relevant depth/connection fields or targeted ID-field matches. They are chain snapshots, option candles and option high/low projections, not an alternate binary packet archive.

## Source-code explanation

- dhan-tick-feed.js parses the binary packet's response code and security ID. On a valid FULL packet it sets depthAt and depthConnection in memory.
- The feed passes the packet buffer to its tap. tick-archive.js uses it to extract last-traded quantity, then stores the reduced normalized row. It does not retain the raw packet, response code or connection/depth timestamps.
- collect-depth-oi-iv.js takes quote state rather than preserving packet bytes. Its archived receive value is q.at beside retained depth. A newer non-FULL price packet can therefore coexist with an older book in that state object.
- warehouse-capture.js journals local HTTP responses. Its raw-journal capability to encode binary data does not mean that binary feed data was connected to it.

These current-source mechanisms explain the missing fields. They do not prove that any specific historical book was stale, nor do they certify which historical source build produced every row.

## Important provider limitation

The [official Dhan v2 FULL packet layout](https://dhanhq.co/docs/v2/live-market-feed/) documents last-trade time and five-level depth. It does not document a separate exchange book-update timestamp or exchange sequence number. Future capture can preserve the time a specific FULL packet arrived locally and its connection identity. It must leave unprovided provider timestamps/sequence values unknown rather than relabel last-trade or receipt time.

## Verification and limits

All 131 input/source hashes matched before and after the scan. The included independent verifier rebuilds the 69-observation cohort, rereads the 40 journals and 1,406 JSON bodies, validates recorded body hashes/repeats, checks the 167 exact depth-source rows and rechecks all source hashes. See run-001/verification.json for its assertion count and result.

The independent verifier does **not** repeat the full 43.6-million-record normalized-tick scan or independently rescan the warehouse-derived files. Their field/schema findings are the main audit's results. The main scan validates JSON/schema for the selected tick windows; it does not claim validation of every rejected raw line's schema.

Thirty-four separate synthetic checks pass for the proposed receipt/packet/connection rules, including stale-book carry-forward, reconnect invalidation, malformed FULL, the exact five-second boundary, raw-buffer copying and reused numeric IDs. These are small offline semantics checks, not a complete recorder implementation or a production performance test.

## Deliverable and safe next step

CAPTURE-SPECIFICATION.md defines a passive, disabled-by-default evidence design covering:

- Original market frames with immutable receipt and connection lineage.
- FULL-only book freshness, original last-trade values and explicit unknown provider book time.
- Dated master receipts, exact contract/lot/tick/adjustment identity.
- Capture gaps, sealed-file checksums, safe bounded queues and recorder-only failure behavior.
- No added sockets, subscriptions, provider calls, order routes or changes to existing gates.
- An offline acceptance plan, resource benchmarks and separate implementation/activation approval.
- A later, separate effective-dated cost and simulated-fill protocol before out-of-sample net evaluation.

The historical bottleneck remains unresolved. The useful next step is an authorized isolated, disabled prototype and offline test suite for this design, not further inference that the 69 candidates executed. No implementation or activation approval is assumed.

## Reproduction

From the unchanged repository root:

python outputs/options-evidence-audit-20261109/raw-provenance/audit-raw.py run-002

python outputs/options-evidence-audit-20261109/raw-provenance/verify-audit.py run-002

python outputs/options-evidence-audit-20261109/raw-provenance/check-spec.py

The audit refuses an existing run directory. Original source archives are required and are not bundled. check-spec.py writes only its small synthetic-checks.json result in this research folder; it does not contact or import the bot.
