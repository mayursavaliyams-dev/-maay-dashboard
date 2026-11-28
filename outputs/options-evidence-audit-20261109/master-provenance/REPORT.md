# Historical master provenance and master-only coverage audit

## Result

The additional held files contain useful candidate quote evidence, but do not validate trades or an 80% net win rate. This is a separate exploratory scenario, **MTIME_GATED_MASTER_ONLY_ID_HYPOTHESIS**. It does not replace or upgrade the earlier strict local-plan audit.

- 3,446 additional frozen signal observations passed the diagnostic identity filters: 2,921 ST/EMA and 525 one-side transitions. None overlap the earlier 264 local-plan candidates.
- 94 entry/9-minute pairs and 79 entry/18-minute pairs have qualifying intact-source books. These 173 horizon pairs represent 105 distinct signal observations, not 173 trades.
- Applying the existing paper entry window and one-lot premium cap of INR 25,000 leaves 63 nine-minute and 49 eighteen-minute pairs, representing 69 distinct observations.
- 43 nine-minute and 32 eighteen-minute observations also have every minute checkpoint covered under those window/capital conditions. These represent 43 distinct observations. Minute checkpoints are not a complete tick path or executable stop/target simulation.
- Certified trades: **0**. Net P&L and net win rate: **unavailable**, not zero.

No active bot, source, configuration, account, provider connection, order, schedule or restart was changed. Only new offline audit files were written.

## What the public sources establish

[Dhan's v2 statement documentation](https://dhanhq.co/docs/v2/statements/) describes securityId as an exchange-standard identifier. Its [instrument-list documentation](https://dhanhq.co/docs/v2/instruments/) points to Dhan's instrument master and describes exchange, instrument, expiry, strike, lot and tick fields.

[Upstox's instrument documentation](https://upstox.com/developer/api-documentation/instruments/) describes exchange_token as exchange-specific. Its NSE_FO examples show a numeric instrument_key suffix matching exchange_token. It explicitly warns that exchange tokens may be reused after expiry.

These descriptions and the local agreement checks justify testing same-exchange numeric IDs as a **hypothesis**. They do not guarantee that every retained suffix equals the historical Dhan security ID. No account APIs or fresh master downloads were used.

## Historical provenance remains incomplete

The retained files contain only day, eq and opt. The current upstox-candles.js loader describes an intended route from official NSE/BSE JSON masters to these maps, but discards original raw rows, exchange_token, lot, tick, HTTP headers, response hash, receipt timestamp and adjustment lineage. It also supports injected loaders. Current source code does not establish which runtime/source produced a particular historical cache.

The maps' local modification times were used only as a weak, conservative screening proxy:

- November 2: 09:17:26.821 IST. All 2,526 matching observations occur later. After removing 96 already-as-of plan candidates, 2,430 master-only observations remain.
- November 4: 15:02:03.597 IST. Only 102 matching observations occur later, all outside the actual entry window.
- November 5: 13:10:11.620 IST. 973 matching observations occur later. After removing 59 already-as-of plan candidates, 914 remain.
- No same-day normalized map was found for November 3 or 6.

File mtime can be modified or preserved by copying; it is not a provider receipt or proof of runtime availability. The named day is a local cache date, not an exchange-certified effective time. A raw historical master and its contemporaneous receipt were not recovered in the bounded locations inspected: data/upstox, data/dhan, data/dhan-pool and repository backups. This is not an exhaustive search of every folder on the computer.

The current Dhan master is dated November 6 at 15:45 IST, after the target sessions. The saved catalog receipt in the November 8 backup was fetched November 8 at 04:03 IST. Neither was back-projected.

## Local cross-checks and why dates matter

For numeric NSE_FNO IDs appearing in same-day subscription-plan logs:

- November 2: 1,563 agree with the normalized map; none conflict or are absent.
- November 4: 1,177 agree and six conflict. The conflicts were quarantined. None were selected candidate signals in this scenario.
- November 5: 1,143 agree; six are absent from the normalized map.

Thus 3,883 ID-day comparisons agree, six conflict and six are absent. These are dry-plan records, not authoritative master receipts or proof of subscription. Their arrays can truncate at 400 rows. Whole-day contradictions are a conservative exclusion check; a later row never establishes that the identity was available earlier.

Comparing the normalized maps to the **postdated** current Dhan master finds 408 conflicting IDs on November 2, 192 on November 4 and 206 on November 5. These differences may include genuine contract changes or other causes; this audit does not attribute a cause. They demonstrate why a current master must not silently overwrite historical identities. This comparison did not select or exclude coverage candidates.

Of the 3,446 master-only observations, 344 have a matching local-plan witness later in the same day. The remaining 3,102 do not have such a witness in those truncated logs. Later agreement is useful corroboration, not an as-of receipt.

## Explicit exclusions

All 12,662 original observations remain in signals.csv:

- 590: original logical contract tuple unavailable.
- 4,520: no same-day normalized master.
- 3,950: matching file's mtime is after the decision.
- 155: already has an as-of local-plan identity candidate, excluded to avoid double counting.
- 1: exact original tuple absent from that day's master.
- 3,446: master-only diagnostic candidates.

The original symbol, expiry, strike, side and next-minute entry were retained. No ATM reselection, future master backfill, replacement expiry or changed trading gate was allowed. Dated official November lot evidence was checked. Historical tick size and corporate-action identity were not manufactured.

## Quote coverage actually scanned

25 held NSE_FNO depth gzip files for November 2, 4 and 5 were scanned: 513,169,227 compressed bytes and 11,017,473 newline records. Twenty-two streams completed. Three truncated streams were excluded in full:

- November 2 depth-NSE_FNO-14.jsonl.gz
- November 4 depth-NSE_FNO-15.jsonl.gz
- November 5 depth-NSE_FNO-14.jsonl.gz

The scanner queried 1,127 day-ID groups and 54,885 minute endpoints. It selected the latest received qualifying book at or before the target, no older than five seconds, with positive uncrossed best bid/ask and both displayed quantities covering the dated lot. No partial gzip prefix was admitted or repaired.

Within the actual entry window and the INR 25,000 one-lot cap:

- November 2: 46 nine-minute and 39 eighteen-minute pairs.
- November 5: 17 nine-minute and 10 eighteen-minute pairs.
- November 4: zero.

Across all candidate pairs, the optional normalized last-trade-lag check leaves 59 nine-minute and 50 eighteen-minute pairs. Last-trade time is not book-update time, so this is supplementary evidence only.

Twenty stock symbols occur among the 105 paired signal observations. This narrow retained-data subset is not representative validation of all 218 stocks, all market regimes or the entire five-day cohort. Signals and horizons overlap and are not independent trades.

## Why this still cannot establish net results

The depth collector writes q.at alongside retained depth, but does not preserve depthAt, packet type or connection ID. The feed can update q.at on a non-FULL price packet while retaining an earlier book. Saved receipt proximity alone cannot establish actual book freshness. The normalized last-trade timestamp is not a substitute, and the collector retains changed one-second snapshots rather than every exchange packet.

Missing historical source receipts, adjustment/tick identity, depth-specific timestamps, complete path/execution assumptions, realistic fill/impact rules and a date-effective complete cost schedule remain material blockers. No gross-return ranking, fee model, net outcome or trading recommendation was computed in this diagnostic. Missing evidence is a data blocker, not a permission denial.

## Independent verification

139,843 assertions passed. A separate minute-grid query implementation rescanned all 25 files and all 11,017,473 newline records. It independently rebuilt the mapping classifications, compared all 25,324 horizon rows, checked all 346 exact entry/exit source witnesses and verified the absence of overlap with the prior local-plan candidates. All 48 input/source hashes and mtimes matched before and after the audit and verification. Synthetic tests covered freshness endpoints, crossed/invalid books and insufficient quantity.

This is not proof of missing market facts. Both implementations validate selected JSON rows rather than every rejected raw line's schema. No production test suite or trading route was invoked.

## Files and reproduction

- protocol.json: rules frozen before the scan.
- audit-master.py: standalone standard-library audit.
- verify-master.py: independent rescan and source checks.
- run-001/report.json: source hashes, provenance, exclusions and summaries.
- run-001/signals.csv and horizons.csv: all original observations.
- run-001/candidate-identities.json and paired-witnesses.json: exact identities and quote references.
- run-001/verification.json: verification scope and results.
- run-001/supplemental-counts.json: distinct-observation and day counts.

From the unchanged repository root:

python outputs/options-evidence-audit-20261109/master-provenance/audit-master.py run-002

python outputs/options-evidence-audit-20261109/master-provenance/verify-master.py run-002

The audit refuses an existing output directory. Original market archives are not bundled. Reproduction requires their paths and bytes to remain available.

## Next safe checkpoint

The namespace question is narrower, and the additional candidate coverage is measured. The unresolved evidence should now drive the next step:

1. Check whether already-held raw FULL packet or journal records preserve depth-specific time, packet type and connection identity for these 69 in-window/capital-eligible observations. Do not assume that such records exist.
2. If those fields were never retained, document the historical limit instead of inferring fills. Prepare an isolated prospective capture specification with original master bytes plus receipt hashes, exact contract/lot/tick/adjustment identity, FULL-book timestamps and gaps, without changing the live bot.
3. Only after a complete dated evidence trail and realistic cost/fill protocol exist, test frozen strategies on a held-out period. The five-day diagnostic cannot establish an 80% net win rate.
