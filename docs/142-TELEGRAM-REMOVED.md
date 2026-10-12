# 142 — Telegram removed from the program

> **2026-10-12 (A16, re-confirmed by owner):** the leftovers are gone too — telegram-notify.js refuses every send, fast-news.js's public-channel reader is removed (POST /api/fast-news/channels → 410 TELEGRAM_REMOVED), config telegram keys dropped / marked removed, buzz S6 lane REMOVED; `test/telegram-removed.test.js` guards it.

2026-09-14. The operator asked for Telegram to be taken out of the program
entirely, because it was never configured.

**It is gone.** The bot's alerts now go only to its own inbox, which the F&O
monitor page shows. Nothing that was running changed its behaviour.

---

## 1. WHY NOTHING RUNNING CHANGED

`TELEGRAM_BOT_TOKEN` was never set. Every Telegram call site in `server.js` was
guarded by `telegram?.enabled`, and that flag was never true. **None of those call
sites had ever run.**

The alerts that mattered were already going to the inbox, not to Telegram. The F&O
monitor's catalyst alerts were one example.

---

## 2. WHAT WAS REMOVED

| where | what |
|---|---|
| `alerts.js` | the Telegram transport, the token and chat config, the send ledger, the rate cap, the HTML escaping, and every Telegram field in `status()`. The inbox is kept |
| `server.js` | every `telegram?.enabled` block: Dhan token expiry, the data-source watchdog, the SENSEX exit narration, both afternoon-engine trade hooks, bounce, strangle, low-signal, H/L alerts, and the TradingView narration send. Also the `telegram` field in `/api/health`. The variable is renamed `alerter` |
| `preflight-credentials.js` | the Telegram check. The preflight now checks three services |
| `stock/telegram.js` | deleted |
| `stock/server.js` | the require, entry, exit, halt, EOD and startup sends, the token-monitor hook, and `POST /api/telegram/test` |
| `public/fo-monitor.html` | the "Telegram (optional second copy)" line |
| `.env.example`, `stock/.env.example`, `stock/README.md` | the Telegram setup blocks |
| `.env` | five Telegram comment lines; no setting was involved |
| `afternoon-engine.js`, `claude-ai.js` | wording that said "Telegram alert" |

**What was kept:** the `Alerts` class, the inbox, `/api/alerts/inbox`,
`/api/alerts/read`, `/api/alerts/status`, `/api/alerts/test`, and the
`sendAlert(title, body)` shim.

**What still reaches only the console:** Dhan token expiry warnings, data-source
DEGRADED/DOWN transitions, and trade events. That is exactly what happened before the
removal.

---

## 3. THE NEW ALERT CONTRACT

```
send({id, title, body})
  → { delivered: true,  channel: 'inbox', reason: null, id, at }
  → { delivered: false, reason: 'NO_ID' | 'INBOX_FAILED', detail, id, at }

status()
  → { inbox: { works, total, unread, error, note }, channel: 'inbox', stats }
```

A failure is still never shaped like success. When the disk refuses the write, the
alert is `INBOX_FAILED` and the detail says it is nowhere.

---

## 4. A DEFECT FOUND ON THE WAY: TEST RUNS HAD FILLED THE REAL INBOX

`test/run.js` redirects every ledger to a temporary directory so that suites cannot
write real data. It redirected `ALERTS_LEDGER_FILE`, the Telegram send ledger. It
**never redirected `ALERTS_INBOX_FILE`**, and the old alerts test did not pass its own
inbox path.

So every full test run wrote fixture alerts into the real `data/alerts-inbox.json`.

Measured before cleanup:

| | rows |
|---|---|
| total in the real inbox | 36 |
| test fixtures ("Order win", "r0".."r11", "t", catalyst:ABC) | **36** |
| real alerts | **0** |

They came in two batches: 2026-09-11, and 2026-09-14 at 12:19 UTC. The second batch
was a full-suite run earlier the same day. **The operator's inbox panel had never
shown a real alert; it showed only test data.**

Fixed:

- `test/run.js` now redirects `ALERTS_INBOX_FILE`. `test/data-path-overrides.test.js`
  caught the stale `ALERTS_LEDGER_FILE` entry: *"a redirect nothing reads is a no-op."*
- The new `test/alerts.test.js` sets its own inbox path before requiring the module,
  and refuses to run if the path points at the real inbox.
- The 36 fixture rows were removed. Backup:
  `data/alerts-inbox.json.pre-fixture-cleanup.bak`.

---

## 5. A MISTAKE OF MY OWN, CAUGHT BY A TEST

`test/estate-boundary.test.js` failed with *"the real .env is CRLF."*

Measured:

| file | line endings |
|---|---|
| `.env.pre-ai-flag.bak` (the original) | 176 CRLF |
| `.env.pre-telegram.bak` | 176 LF |

Editing `.env` with `sed -i` under Git Bash had silently turned CRLF into LF. That
happened at the earlier `CLAUDE_AI_ENABLED` change, not at this one. The test was
right. `.env` was restored to CRLF with its content unchanged, and the test passes.

---

## 6. SILENT-CATCH BOOKKEEPING

Removing the Telegram sends changed `server.js`'s silent catches:

- The data-source watchdog's `catch (_) {}` around a send that no longer exists is
  gone. The ceiling moves from **78 to 77**.
- The Dhan token check's outer `catch (_) { /* never crash on monitor */ }` is still
  there, but its fingerprint changed because the inner Telegram try/catch was removed.
  It moved from the `notificationDelivery` group, whose reason cited Telegram, to a new
  `monitorLoopGuard` group with an accurate reason.

Two things found and **not** changed, because they predate this work:

1. Three sidecar keys point at catches that did not exist even in the staged
   `server.js` before this change: `efaeb270e00f#0`, `b8b8c802bef2#0` and
   `0633139c193b#0`.
2. `test/catch-triage.test.js` checks for stale keys with `!/DRIFT/.test(out)`, but
   `scripts/catch-triage.js` never prints the word DRIFT. The word appears only in a
   comment. **That check cannot fail**, which is how the three stale keys went
   unnoticed.

---

## 7. VERIFIED

- Boot on port 3999: `/api/alerts/status`, `/api/health` and `/api/fo-monitor` do
  not mention Telegram. `/api/hl-alerts` reports its delivery channel as page only.
  The boot log shows `[alerts] delivering to the bot inbox — readable` and zero runtime
  errors.
- Directly affected suites pass: `alerts`, `alerts-inbox`, `fo-monitor`,
  `preflight-credentials`, `hl-alerts`, `module-contract`, `catch-triage`,
  `data-path-overrides`, `estate-boundary`, `readiness`, `testing-rule`.
- Full suite: **152 of 155**. The three failures are not from this change:

| suite | cause |
|---|---|
| `capture-coverage` | 118 minutes missed at the open against a ceiling of 115 — the 08:50 capture task is Interactive-only |
| `repo-integrity` | `server.js` requires `./spike-filter`, which is untracked |
| `spike-filter` | an assertion about `bt-hl-audit` reconciling |

The last two belong to work another session was doing **at the same time**. Their
files, and `server.js`, were modified between 18:24 and 18:41 while this change was
being verified. Their edits do not touch any Telegram or alerter line, and the alerts
suites were re-run against the tree after those edits and still pass.

**`server.js` was staged at a moment that included that session's in-progress
spike-filter wiring.** Their later edits are unstaged. `spike-filter.js` and its test
were deliberately not staged.

---

## 8. NOT DONE

The server running on port 3000 was **not** restarted. It still holds the old Telegram
code, but that code has never run, so there is no difference in behaviour. The removal
takes effect on the next restart. Restarting now would also load the other session's
unfinished spike-filter code into the running bot.
