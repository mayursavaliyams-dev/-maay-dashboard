# E25 PREREG — 2940 alerts "buy window N min" per rule (written 2026-11-27 07:3x IST, before any result)
Ask: S1->S3 MAILBOX 11-26 21:0x (docs/ALERT-2940-TIMING-RESEARCH-2026-11-26.md step 5). Offline, 0 Dhan. INFO_ONLY: a window is a
measured fact about past alerts, never an order or a forecast.

Inputs (held only): alerts data/alerts-engine/alerts-<day>.jsonl (rules milestone, cand2x, cand5x; milestone split by level
1.5X / 2X / 3X / 5X from the title), premium path from the tick archive data/ticks/<day>/NSE_FNO-*.jsonl.gz and BSE_FNO-*.jsonl.gz
(fields t = exchange time ms, id = security id, ltp). Contract -> security id via the dated subscription plan data/subscriptions/<day>-plan.jsonl
(rows sym/type/strike/expiry -> key "SEG:id", same day only; amended 07:3x before any metric was computed — the current scrip master
lacks expired contracts); a contract mapped to two different keys on one day is CONFLICT -> UNMEASURED; an alert whose id cannot be resolved, or whose day has no tick file covering the alert minute, is counted as
UNMEASURED (reported, never dropped silently). Window = alert days that have a tick folder (2026-11-05 onward); truncated tick
streams (known: four files) are UNMEASURED after the truncation point.

Event price P0 = alert `price` (fields.premium if price is null). Event time T0 = alert `at`. Path = ticks of that id with
t > T0 up to 15:30 IST the same day (no overnight).
Per alert: (1) fallMin = minutes from T0 to the first tick with ltp < P0 (censored at session end -> "never fell", kept as its
own count); (2) hit50 = any tick ltp >= 1.5 x P0 after T0; (3) minutes to hit50.
Per rule (and milestone level) report: n alerts, n measured, n unmeasured (with reason), fallMin median / p25 / p75 (Kaplan-free:
"never fell" counted separately, quantiles over fell-only plus share never fell), % hit +50 %, median minutes to +50 %.
Buy window N (min) = p25 of fallMin over measured alerts (rounded down, minimum 0) — the time by which 75 % of alerts were still
at or above the event price. A rule with < 30 measured alerts gets N = null, label INSUFFICIENT_N.
Random control: same contracts, same day, entry at a random tick minute (seed 2501) between 09:20 and 15:00 -> same metrics,
to show whether the alert time is any different from a random moment. No tuning: P0, thresholds, p25 rule frozen here.
Output: outputs/alert-buy-window/buy-window.json (per rule rows, schema version 1, window, generatedAt) + reports/s3/E25-RESULT.md.
Caveats: ticks are last-trade prices (no bid/ask fill), streams may miss contracts not subscribed, short window (~3 weeks),
lot/cost not modelled, survivorship of the subscribed set.
