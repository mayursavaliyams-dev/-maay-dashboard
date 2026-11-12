# Practical route to matched fixed-contract option history

## Verified practical next route

Use Dhan's active-instrument historical endpoint, `/charts/intraday`, with the **option contract's Security ID**, NSE_FNO, OPTSTK, one-minute interval and optional OI. Do not send the underlying ID or an ATM selector. Current official documentation covers active instruments for five years, at most 90 days per request. November 2–6 is within the documented range for a November 23 option still active on November 9, subject to actual listing, data availability and access. No authenticated request was made in this phase.

Source: https://dhanhq.co/docs/v2/historical-data/

All five previously selected research tuples resolve uniquely in the already-held detailed Dhan master, with lot values matching the earlier candidates:

| Contract, expiry 23 November 2026 | Exact option Security ID | Candidate day |
|---|---|---|
| ADANIENT 2600 CE | 67873 | 2 November |
| BAJAJ-AUTO 10400 CE | 74838 | 3 November |
| HDFCBANK 730 PE | 116883 | 4 November |
| INFY 1154 CE | 129683 | 5 November |
| RELIANCE 1310 CE | 144173 | 6 November |

These IDs identify market instruments, not user accounts. The master file's local modification time is 6 November at 15:45 IST; it postdates the decisions and is not a provider receipt. Therefore this is a concrete retrieval plan, **not historical as-of identity certification**.

The installed Python SDK exposes `intraday_minute_data(self, security_id, exchange_segment, instrument_type, from_date, to_date, interval=1, oi=False)`. Its old docstring says five trading days while the current website says five years for active instruments. The payload does not impose a five-day client restriction. Actual endpoint availability still needs a bounded read-only smoke test; an SDK signature is not proof of data access.

## Dated identity evidence

NSE circular MSD60315 establishes daily website publication of `NSE_FO_contract_ddmmyyyy.csv.gz` through its derivatives reports page. That is an official candidate source to reconcile historical contract identity and listing, instead of treating a later Dhan snapshot as known earlier. Retrieve the relevant dated raw master or original stock-option UDiFF bhavcopy, validate its schema and date, then compare the exact tuple and identifier. Current research has verified this published route, not downloaded or checked the five dated files. Preserve corporate-action adjustments and effective dates. The daily NSE lot snapshot alone is not a complete exact-contract master.

The current public report page explicitly offers “F&O-MII - Contract File (.gz) (NSE Exclusive contract)” and “F&O - UDiFF Common Bhavcopy Final (zip)” with a date selector. It says the older CSV bhavcopy was discontinued from 8 July 2024. Use the dated NSE contract or current UDiFF format, not an obsolete CSV endpoint. The text-only page did not expose the five dated download links. No conclusion about historical file availability or access failure follows from that limitation.

An NSE exchange token must not be assumed to equal a provider Security ID merely because both are numeric. Reconcile the full dated contract tuple and an evidenced identifier mapping. An end-of-day bhavcopy can corroborate that a contract traded that day; by itself it does not establish what contract-selection information was available before the entry.

Sources: https://nsearchives.nseindia.com/content/circulars/MSD60315.pdf and https://www.nseindia.com/all-reports-derivatives

## Bounded request proposal, not executed

1. Keep the five preselected cases fixed. Validate the historical identity evidence first.
2. Send one authorized smoke request using the existing protected, paced, shared-budget data pathway. No token mint, account probe, credential changes, new subscription or bot modification.
3. Preserve response and request metadata separately. Check timestamp units/time zone, returned day coverage, end-date inclusivity, minute spacing, duplicates, OHLC validity, volume/OI and post-session rows. Establish whether volume is contracts or underlying units before applying the baseline's 50-contract threshold; do not infer units from a column name. Do not assume the 385-row rolling sample proves active-contract coverage.
4. If the first request is valid, examine the other four. Stop on authentication, quota, refusal or schema anomalies; no retry storm or bulk download.
5. Only then freeze a larger matched cohort and identical research fill/cost rules. Candles alone do not certify executable fills. Do not count a later signal as information available at the daily open.

The prepared payloads contain no credential headers and are saved in `prepared-requests.json`. `prepare-plan.py` creates this plan offline and never sends it. No active-November request is claimed under the earlier bounded October rolling-data approval.

## Access, cost and fallback limits

Dhan publicly lists Data API access at ₹499 plus applicable taxes per month, automatically renewed every 30 days. This is a published offering, not a new charge, purchase or verified status of the user's account. Earlier expired-route successes establish that route's access at that time, not the active endpoint's current entitlement. Use existing access; do not create or change a subscription. Historical fixed-contract availability after expiry is not promised by this active-instrument route, so do not assume it can be deferred until after 23 November.

Sources: https://dhan.co/support/platforms/dhanhq-api/how-does-the-dhanhq-data-api-subscription-work/ and https://dhan.co/support/platforms/dhanhq-api/how-to-use-algo-in-dhan/

If an existing authorized Upstox account/path is already available, V3 historical candles accept an exact option instrument_key; minute history is documented from January 2022 and one-month requests for 1–15 minute bars. Its expired-instrument route is a separate Plus feature. No Upstox account/access or request was checked, and no signup or upgrade is recommended.

Sources: https://upstox.com/developer/api-documentation/v3/get-historical-candle-data/ and https://upstox.com/developer/api-documentation/announcements/expired-instruments-api/

Both providers' candle schemas lack historical bid/ask and book quantities. They can enable explicitly modeled-fill comparisons with conservative ambiguity handling, not historical executable depth certification. This phase changes no bot, account, source/configuration, orders, credentials or schedules; it makes no authenticated provider calls.

## What this route would and would not unlock

The five cases are coverage smoke tests, not five certified DP545 trades and not a test of an 80% win rate. The automated mapping from an INFO_ONLY signal to a particular manual option entry remains a research choice that must be frozen before inspecting returns.

For the requested comparison, first obtain baseline code and row-level outcomes or reproduce both arms from the same validated option evidence. Use the same dates, underlying/side eligibility, contract-selection information available at the decision, entry/exit timing, position rules, costs and weights. Keep any daily-open baseline separate from a signal-time executable claim. Minute bars still require explicit handling of unknown within-bar order, missed minutes and the last observation at or before square-off. Do not silently fill missing bars or use future daily high/low to choose an entry.

Only when both arms have comparable outcomes can a paired day-clustered bootstrap resample whole days jointly and recompute the mean-return difference and win-rate difference. With just five dates, intervals would be exploratory and unstable. The current route preparation does not change the previous result: signal uplift, net P&L and its confidence interval remain unmeasurable from the available matched data.
