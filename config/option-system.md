# config/option-system.json — resolutions (sibling note)

The owner's spec B (docs/205) pasted the full JSON. The file holds **exactly the owner's keys and defaults**,
except where an owner-approved resolution (2026-10-09) applies. JSON has no comments, so they are recorded here,
in `option-config.js` `RESOLUTIONS` (shown on /option-system.html and by GET /api/option-system), and in
docs/206-OPTION-SYSTEM-CONFIG.md §3.

| key | owner pasted | file holds | why |
|---|---|---|---|
| `ema.seed` | `"first"` | `"sma"` | The scanner, the chart API and ta.js all seed EMAs with the SMA of the first N closes, and the no-repaint verification (docs/199) passed on it. docs/198 §6 requires ONE seed everywhere. |
| `iv.pctile_min_days` | `60` | `20` | The scanner's IV-percentile gate already runs on 20 recorded sessions; 60 would keep it off for about 3 months of recording. |
| `session.no_new_after` | `"14:00"` | `"14:00"` | Kept, with the score-10 exception (`no_new_after_exception_score`). `session.entry_end` 14:45 stays the outer bound: nothing opens after 14:45 whatever the score. Validation enforces `no_new_after ≤ entry_end`. |
| `option_trade.entry_price` | `"next_candle_ask"` | `"next_candle_ask"` | Live only. Historical bid/ask is not recorded, so a backtest uses the candle **close + `slippage_ticks`** instead. Only `next_candle_ask` is accepted as a value. |
| `universe.stock_strikes_each_side` | `5` | `5` | Owner-approved (the strike ladder records ±3 today). Stored as 5, but **held** at the ladder: measured 4,686 contracts at ±5 vs the ladder's 3,600 brake and the 5,000-id feed (docs/206 §6). |

Also enforced: `alerts.telegram` accepts only `false` (Telegram was removed from the program on 2026-09-14).

Editing: use /option-system.html or POST /api/option-system — every change is validated, written whole and logged
to `data/option-system/changes.jsonl` (old → new, time, who). A hand edit is fine too, but an invalid file stops
every module that reads it at the next start, with the key named.
