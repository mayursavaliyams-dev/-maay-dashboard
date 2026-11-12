# Passive option-evidence capture specification

**Design only. Not implemented, activated or scheduled.** This is not permission to change the running bot, connect another socket, add subscriptions, call a provider, trade, spend money or restart anything.

## Purpose and scope

Make future stock-option observations independently auditable without altering the existing signal or trading path. Capture only market-data frames already received by the existing authorized feed for its existing instruments and modes. Preserve the existing one-socket/5,000-instrument policy, A8/stock scope, risk limits, entry gate and all account restrictions. Published provider connection limits are not permission to expand the user's configured limit.

This is an evidence recorder, not a strategy or order engine. It must have no order API dependency and must not request more subscriptions to improve a backtest. A new implementation/activation step needs separate scoped authorization and operational review. No such step is included here.

## Important timestamp limit

The [Dhan v2 FULL layout](https://dhanhq.co/docs/v2/live-market-feed/) supplies last-trade time and five depth levels, but does not document a distinct exchange book-update timestamp or exchange event-sequence number. Preserve the original last-trade value and its semantics. Record providerBookTime and providerSequence as null when absent. Local receipt time, local counters and last-trade time must never be renamed exchange book time or exchange sequence.

The achievable improvement is proof that a particular FULL book arrived on a particular local connection at a recorded time, rather than a stale book carried beside a newer price-packet timestamp. It does not prove end-to-end market latency, complete exchange coverage or a fill.

## Immutable evidence envelope

Every record carries:

- schemaVersion, recordType, captureRunId and recorderBuildHash.
- processInstanceId and opaque connectionEpoch. Generate non-secret local identities; do not store account IDs, auth tokens, cookies, handshake URLs or authorization headers.
- receivedAtUtcMs and monotonicReceivedNs, recorded once at the transport callback before parsing. Keep monotonic numbers as decimal strings to avoid JSON precision loss.
- localFrameSequence and, for split packets, packetIndex and byteOffset. Clearly label these local sequence values.
- source segment/ID, raw market-data frame byte length and SHA-256, payload encoding and raw bytes for received market-data frames only.
- clock-health reference: observed UTC-versus-monotonic discontinuities, if detected. A large clock discontinuity marks the interval uncertain; it must not be silently corrected.

Hashing permits corruption checks, not cryptographic proof of market origin. No external time synchronization, security-setting change or added service is authorized by this document.

## Record types

1. **market_frame**: immutable raw received market-data bytes and the transport envelope. Retain the full frame, including all contained packets. Preserve unknown packet types for later parsing without promoting them into quotes.
2. **decoded_packet**: raw frame hash/reference, packet offset/length, actual response code, exchange segment, security ID and parser version. Validate length bounds against raw bytes. FULL classification must come from the packet header, not from retained quote-state fields.
3. **full_book**: reference to a valid FULL packet; five original bid/ask price, quantity and order-count levels; fullBookReceivedAt; original last-trade raw value; any explicitly documented timestamp normalization as a separate derived field; providerBookTime null if unavailable. Do not deduplicate or downsample the raw evidence.
4. **connection_event**: open, close, reconnect and decoder failure boundaries with the corresponding local epoch. Do not include the token-bearing connection URL. A reconnect invalidates the preceding epoch's book until a new valid FULL book is received.
5. **subscription_event**: actual sanitized sends/changes on the existing feed, their local send time, mode, exchange/ID and epoch. Distinguish requested, sent and observed-in-feed; never invent provider acknowledgments. Logging these events must not send any new requests itself.
6. **capture_gap**: first/last affected local sequence/time when known, cause, dropped bytes/frames when known, queue watermark and recovery boundary. Unknown bounds stay unknown. Empty market activity is not automatically a gap; absence of recorder health is not evidence of a quiet market.
7. **master_receipt**: original master bytes already acquired through an authorized source, source URL without credentials, response hash, local receipt time, HTTP date/last-modified/ETag if provided, parser version and effective-day claim with its authority. New downloads are outside this specification's authorization.
8. **contract_identity**: complete exchange/segment/ID plus underlying, instrument type, expiry, strike, side, lot, tick units, effective range and adjustment/corporate-action reference. Bind every row to the exact original master receipt. Never map a reused numeric ID without its dated contract identity.
9. **signal_decision**: frozen strategy/version, input-bar receipts, decision time, chosen exact contract identity, intended side/quantity and reason for inclusion or exclusion. Record all eligible signals before outcomes, not only the profitable or well-covered subset.
10. **file_manifest**: closed-file name, byte count, SHA-256, record count, sequence/time range, schema versions, connection epochs, gap counts and closure state. An unsealed/truncated file stays quarantined. A complete earlier file may remain usable; never silently repair an incomplete member.

## Consumer rules

- Evaluate events on local receipt order with deterministic tie-breaking. Preserve provider fields separately.
- Only an actual valid FULL packet may update fullBookReceivedAt and the book's connection epoch. TICKER, QUOTE, OI or previous-close packets cannot refresh book age.
- A malformed/truncated FULL packet is a decoder gap, not an empty book or a valid quote. Preserve its raw bytes and invalidation reason.
- A candidate book must belong to the active connection epoch and exact dated contract, precede the decision/fill target, be at most the explicitly frozen five-second receipt-age limit, have valid uncrossed positive prices and sufficient displayed quantity. Unknown identity, units or connection continuity fails closed for execution-quality claims.
- Keep original exact contract selection and existing entry/risk controls. Do not substitute a new strike when one is missing.
- Preserve all FULL updates, including unchanged books, in raw evidence. A derived one-second/minute view may be generated later with clear labels; it cannot replace the raw capture.
- Source missingness and capture gaps must be carried into every downstream result. Do not forward-fill through a disconnect or unknown interval and call it observed depth.

## Backpressure and disk safety

The feed callback may only enqueue a bounded immutable copy/reference whose lifetime is guaranteed. No synchronous file writes, compression, hashing or network waits may be added to that callback. All expensive work belongs to an isolated bounded writer. Test ownership/copying so later buffer reuse cannot mutate queued evidence.

When the recording budget is exceeded, record the drop/gap as soon as safely possible, invalidate the affected research interval and stop/degrade the recorder only. Never slow, stop or reconnect the trading feed to save research evidence. Logging failures must not throw into the feed callback.

Keep the existing application disk protections at least as strict. Current tick-archive source defaults warn below 20 GB and stop its writes below 2 GB; these are source defaults, not a verified current runtime configuration. A new recorder needs a separate capped storage budget, shared free-space accounting and permission for any retention/deletion policy. It must not auto-delete old evidence under this specification.

Before any activation, measure bytes/frame and peak frames/second on offline retained/synthetic fixtures, writer throughput, queue memory, compression ratio, event-loop impact and estimated daily storage. Set reviewed limits from those measurements. No arbitrary throughput or “safe” memory number is asserted here. Preserve existing caps until an authorized review changes them.

Use chunked independently sealed files so a process crash does not invalidate an entire day. File-finalization and gap manifests must be recoverable without mutating original evidence. Emergency loss may leave an unbounded interval; report that uncertainty rather than fabricate a precise lost count.

## Historical identity and cost evidence

The current master cannot repair older identities. Store original daily masters and raw exchange-token fields when they are acquired through an authorized route; retain all versions and effective-time changes, including intraday adjustments. Resolve ambiguous units with documented source rules and known-value tests rather than guessing whether tick values are rupees or paise.

Before any net-results study, separately freeze a complete, effective-dated fee schedule with source receipts: brokerage, STT, exchange/IPFT, SEBI fees, GST base, stamp duty and any relevant exercise/expiry treatment. Do not treat the prior illustrative updated-rate scenarios as verified charges.

## Simulated execution and validation remain separate

Recorded depth permits evidence-based simulations, not claims that orders executed. A later study must predefine decision-to-order latency, fill side, quantity/depth use, spread, partial fills, slippage/impact, stop/target intrabar ordering, session cutoffs and fees. Never credit a fill using a future quote. Report unfillable and unknown cases explicitly and preserve the full opportunity denominator.

Freeze the strategy and thresholds before the test period. Keep development, validation and final out-of-sample periods separate; account for overlapping signals/horizons and correlated instruments. Report net expectancy, win/loss magnitudes, drawdown, coverage/exclusions and uncertainty, not win rate alone. Five sessions or selectively recovered quotes cannot establish a sustainable 80% net win rate.

## Acceptance plan before activation

Offline fixtures must cover:

1. Valid FULL followed by TICKER or QUOTE: price age changes; book age does not.
2. Valid FULL followed by OI/previous-close: no book-age refresh.
3. Fresh FULL on the same epoch: correct update and raw-frame lineage.
4. Disconnect/reconnect: old book unusable until a new FULL in the new epoch.
5. Future receipt timestamp, stale age and exact five-second boundary.
6. Malformed length, multiple packets in one frame, unknown packet code, truncated FULL, non-finite/crossed prices and invalid quantities.
7. Same numeric ID with different expiry/strike or an effective-time adjustment: reject ambiguous joins.
8. Queue full, compression error, disk floor, write failure, abrupt process exit and missing shutdown manifest: explicit gap/quarantine, with feed behavior unaffected.
9. Buffer mutation after callback, duplicate callbacks and local sequence resets: immutable bytes, detectable duplicate/reset lineage.
10. UTC clock jump with monotonic continuity: flag uncertainty without relabeling exchange time.
11. Deterministic replay: identical bytes and protocol yield identical derived evidence and exclusions.
12. Security check: no tokens, client IDs, auth URLs, headers or outbound order routes in evidence files.
13. Resource benchmark and no extra sockets/subscriptions/provider calls.
14. Original source/config/risk limits unchanged in a design-only run.

The included offline synthetic contract checks validate a small subset of these semantics. They do not constitute a production implementation, full performance test or activation approval.

## Staged implementation gate

After separate scoped authorization: implement in an isolated branch/worktree with capture disabled, review and run the full offline suite, then obtain operational approval for any live observation/activation or restart required by the chosen integration. Do not assume a code change is hot-loaded or a restart is authorized. First deployment should be passive and narrowly scoped to the already-authorized feed, with monitored resource limits and a tested recorder-only rollback.
