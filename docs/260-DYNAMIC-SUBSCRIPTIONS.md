# 260 — Dynamic WebSocket subscription manager

Status: built 2026-10-14 by S1 on the owner's order. **Ships in DRY-RUN** (`config/subscriptions.json` `dryRun: true`): it plans and logs, but sends nothing.

Owner's rollout:
1. One full session in dry-run (15-Oct).
2. S1 shows the add/drop report.
3. After 15:30 S1 sets `dryRun: false` and restarts.

Files:

| File | Role |
|---|---|
| `subscription-manager.js` | the planner |
| `subscription-manager.mount.js` | live wiring + routes |
| `config/subscriptions.json` | every number |
| `test/subscription-manager.test.js` | 27 checks |

Small additive doors were also added:
- `dhan-tick-feed.unwant()`;
- `ws-bars.unregisterOptions()`;
- `alerts-engine.mount.peek()`.

## 1. What it replaces

Before this, the stock option ladder (ema-cross / blast-ladder ATM ±3) and the index ladder (ws-bars ATM ±10) were each centred **once a day**. The 15-Oct results-day manager (`reaction-ladder.js`, docs/258) re-centred one stock; this manager generalises it to every F&O stock and the 5 indices, all day.

## 2. The loop (all numbers in config)

Every `intervalSec` (60 s), and at once when an underlying moved ≥ `moveTriggerPct` (0.5 %) since its last plan (checked every `moveCheckSec`, 5 s), during 09:15–15:30 on weekdays:

**REQUIRED** — computed per underlying:
- **Which underlyings:** every NSE OPTSTK underlying of the Dhan master (213 on 2026-10-14) plus `indices` (NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX).
- **ATM:** the listed strike nearest the live LTP, taken from the feed packet (NSE_EQ / IDX_I).
- **Band:** ATM ± `stockStrikesEachSide` (3) or ± `indexStrikesEachSide` (10), CE + PE.
- **Expiry:** the current expiry of the underlying's exchange (BSE for SENSEX), plus the next one when ≤ `nextExpiryIfDaysLeftLe` (2) calendar days are left.

**BUDGET:**
- **Formula:** `perConnection` (5,000) × `budgetPct` (90 %) × connections − the ids other modules want. "Other ids" means everything except ws-bars options of a managed underlying: the stocks themselves, futures, watchlists, REST-quoted ids.
- **When over, trim in this order:**
  1. remaining stocks ±3 → ±2 → ±1;
  2. the A8 liquid 25 (`config/collect.json` `scope.stocks`) ±2 → ±1;
  3. results-day stocks ±2 → ±1.
  Indices are never trimmed.
- **Still over:** the BUDGET REPORT names the connections needed. A 2nd connection is opened **only** when `allowExtraConnections` is true (default false = report only). Today the feed holds one connection and one token (TokenManager); a second connection must use the same shared token, never a second one.

**ADD** — required contracts nobody streams:
- go to `ws-bars.registerOptions` (they get WS candles and stock/index option alerts), and the feed then subscribes them;
- paced: ≤ `batchSize` (100) per message, one batch per 1000 ÷ `maxMsgPerSec` (1) ms.

**DROP** — ws-bars option contracts of a managed underlying:
- **Condition:** more than `dropBeyondStrikes` (3) strikes outside the band, or on an expiry no longer required, for ≥ `dropAfterMin` (15) min.
- **How:** `ws-bars.unregisterOptions`, then `feed.unwant`, which sends Dhan's unsubscribe (RequestCode of the mode + 1: 16 / 18 / 22) in ≤ 100s.
- **Scope:** ids other modules want are never dropped.
- **Never dropped:**
  - open paper positions (`/api/positions` legs);
  - contracts with an alert in the last `protectAlertMin` (30) min;
  - Running Strikes |runScore| ≥ 7;
  - results-day stocks (results today or yesterday, same rule as reaction-ladder).
- **Fail closed:** if positions, alerts, running strikes or the results list cannot be read, **nothing is dropped that tick**.

## 3. Safety

| Control | What it does |
|---|---|
| `dryRun: true` | adds, drops and trims are planned and logged to `data/subscriptions/<day>-plan.jsonl`; nothing is queued or sent |
| `killSwitch: true` | nothing at all |
| `enabled: false` | off |
| After a feed reconnect | the feed already resends its whole `wanted` list on open. The manager checks `resyncCheckSec` (30 s) later how many wanted ids are still not subscribed (`lastResync`) |
| Rate guard | the paced add queue. Note: the feed's own reconnect resubscribe is still unpaced (unchanged; measured working all day on 13/14-Oct) |
| P5 alert (`dataHealth` rule, live mode only) | a connection > `alertConnectionPct` (90 %) full, or a required contract unsubscribed > `alertRequiredMissingMin` (2) min |

## 4. Status / report

| Route | Content |
|---|---|
| `GET /api/subscriptions/status` | mode; per connection `{count, cap 5000, pct, subscribed}`; last-hour adds / drops / trims; `lastResync`; the last plan (required, budget report, missing required + oldest age, protection sizes); queue; stats |
| `GET /api/subscriptions/plan` | a fresh plan with up to 500 adds and drop candidates (each with `protectedBy`) |
| `GET /api/subscriptions/report?day=` | the day's log summarised: total adds / drops / trim events, per IST hour, the stocks dropped most |

## 5. Measured / estimated size

On the real master with mid-strike prices (2026-10-14):
- **Required:** 3,232 contracts (213 stocks × 14 + the 5 indices × 42 + SENSEX's next expiry). One plan takes 48 ms, then 18 ms.
- **Budget:** other ids ≈ 650 (Estimated), so the total ≈ 3,900 of the 4,500 budget on one connection. No trim and no second connection expected.

## 6. Tests (27)

- **ATM shift:**
  - price 150 → 200 adds 190–230;
  - 120 and 130 become drop candidates (> 3 strikes out) and are dropped only at 15 min, in one unwant batch;
  - a small move changes nothing.
- **Protection:** each of the 4 protections; an unreadable reader means no drop.
- **Batches:** 210 adds → 3 batches ≤ 100, one per flush; the flush timer runs at 1000 / maxMsgPerSec.
- **Trimming:** a budget of 86 trims the plain stocks to ±2 only; a budget of 60 trims stocks ±1, then the results-day stock, with the index untouched and the result flagged over; trim order recorded.
- **Budget math:** 1 connection → need 2, extra OFF; allowExtraConnections → 390 available.
- **Reconnect resync count:** `feed.unwant` sends RequestCode 22 in ≤ 100s.
- **Dry-run, kill switch, alerts:** dry-run logs and sends nothing; the kill switch does nothing; live-only P5 alerts; the status shape.

## T233 — GET /api/subscriptions/plan is a read-only preview (2026-10-14 20:0x, S1)

- **Found by S2 (MAILBOX 19:3x, measured):** two after-close GETs of `/plan` at 19:33 went through `M.plan()`, which wrote the manager's state: `last` (status.plan became that 19:33 plan: required 2,979, adds 2,554), `lastLtp`, `beyondSince` and `missingSince` (2,554 keys stamped 19:33). Without a restart before 09:15 the first dry-run plan of 15-Oct would have reported an oldest-missing age of about 13 h and drop candidates whose 15-minute wait had already run out.
- **Fix:** `plan(t, { preview: true })` works on copies of `beyondSince` / `missingSince` and leaves `last`, `lastLtp` and `stats.plans` alone. The summary it returns has `preview: true`. The route calls the preview and its answer says `preview: true`. The timer tick still runs the real plan, so dry-run and live behaviour do not change.
- **Test:** `test/subscription-plan-preview-t233.test.js` (6) failed first on the old code. It checks that the preview leaves the state unchanged and reports the same counts as a real plan. It also checks that the next real plan, 13 h later, reports oldest-missing 0 min and drops nothing, and it has a control case that shows the old 780-min carry.
- **Live:** at the next bot restart (the scheduled loop may not start servers). Until then, the 19:33 stamps stay in the running process. A restart before 09:15 on 15-Oct clears them.
- Backup: `backups/s1-t233-2004_2026-10-14/`.

## T238 — DRY-RUN days summary for the owner (2026-10-19 16:0x, S1)

Read only: `GET /api/subscriptions/report?day=` and `data/subscriptions/<day>-plan.jsonl` (`tmp/s1-t238-read.js`). 0 Dhan calls, no config change, the manager stays DRY-RUN.

| Session | Plan rows (add / drop) | Report totals (adds / drops / trims) | Unique keys asked to add | Unique keys asked to drop | Top drop stocks |
|---|---|---|---|---|---|
| 2026-10-15 | 553 / 512 | 237,229 / 23,455 / 0 | 1,112 | 105 | SENSEX, CANBK, NIFTY, NESTLEIND, BHEL |
| 2026-10-16 | 475 / 390 | 159,359 / 4,297 / 0 | 933 | 16 | TECHM, TCS, WIPRO |
| 2026-10-19 | 398 / 339 | 154,805 / 4,925 / 0 | 1,004 | 35 | PNB, CANBK, GODFRYPHLP, SENSEX, INOXWIND |

- **Read the totals carefully (Measured):** in DRY-RUN nothing is subscribed, so every plan lists the same missing keys again. The report's `adds` (150k–237k a day) is the sum of repeats, not real churn. The unique-key columns are the better measure: about 930–1,110 keys a day would have been added and 16–105 dropped.
- **Budget (Measured):** trims 0 on all three days, so the required set never went over the one-connection budget. After the 15:53 boot on 10-19: 478 of 5,000 subscribed (9.6 %).
- **Plan rows are capped:** an add row stores at most 400 keys (`n` 445 / 471 with 400 rows). The unique-add counts are therefore a floor (Estimated: a little higher).
- **Protection:** not in the plan log (only `status.plan.protection` of the running process, null after the boot). Past protection counts: Unknown.
- **Decision:** owner only — APPROVALS A23 (default: stay DRY-RUN).
