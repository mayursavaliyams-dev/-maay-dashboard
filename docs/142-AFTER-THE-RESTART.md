# 142 — After the restart: what the fixes did, and two that were wrong

Re-verified 2026-09-14, after the bot was restarted at 17:19 IST. Suite
**152/154**.

Grades: **[VERIFIED]** observed directly · **[MEASURED]** counted. Never merged.

---

## 0. WHY THIS WAS NEEDED

Every fix from 2026-09-11 was in the code and not in the running process: the bot
had been up since 11:39 that morning. A fix that is not running has not been
tested. This document is the check made once it was.

---

## 1. THE HIGH/LOW INVERSION IS GONE [MEASURED]

The ratchet in `test/hl-resolve.test.js` caught 23 SENSEX legs with high below low
on 2026-09-11. The cause was that `_updateOptHL` created a new record without
seeding `_hlVerifier`, which then confirmed a "high" below the record's own low.

| day | legs | inverted |
|---|---|---|
| 2026-09-10 | 568 | 0 |
| 2026-09-11 (re-saved 18:27 IST) | 575 | 0 |
| 2026-09-14 | 575 | 0 |

**Zero inversions since the seed fix.** Three days is not proof, and the ratchet
stays in place to catch the day it happens again.

---

## 2. THE FILINGS ROUTE IS LIVE, AND THE FEED HAD GONE SILENT [VERIFIED]

`/api/fo-monitor/filings` now returns `feedsLane: true`, and `route-smoke` passes.
The 8-second bound works as designed: it returned `SLOW_SOURCE`, not an empty day.

That bound exposed a real defect. The live instance showed:

```
calls 5   ok 1   failed 3   lastError: UNREACHABLE — operation aborted due to timeout
```

The same endpoint, from a fresh process, at the same minute:

```
page  HTTP 200   5 cookies   405 ms
api   HTTP 200   20 rows     123 ms
```

**NSE can hang on a stale session instead of refusing it with 401.** The session
cookie was only refreshed on 401 or 403. So one hang kept the stale cookie, every
later call reused it and hung too, and the source reported `works: true` while
delivering nothing.

**Fixed:** `nse-announcements.js` now drops the session cookie on every failure.
This costs one extra page request on the next call. `test/nse-announcements.test.js`
§5 reproduces the hang and proves recovery (29 assertions).

**This fix is not running yet.** The bot needs one more restart.

The scan itself has not run since the restart. The restart happened at 17:19, and
`_foScan` only runs from 08:00 to 17:00 IST. `lastScan: NOT_CALLED` is correct.

---

## 3. TWO FAILING SUITES, AND WHY NEITHER WAS CHANGED

### `capture-coverage` — worse again [MEASURED]

The market open is now missed by an average of **118 minutes** a day. The ceiling is
115, and on 2026-09-11 the figure was 116. The ceiling was not raised. The cause is
unchanged: the 08:50 scheduled task is registered to run only while the user is
logged on (`docs/113` §2).

### `estate-boundary` — the environment changed, and the guard still holds

The failing assertion is:

```
the real .env is CRLF — the shape that broke the scanner
```

`.env` was saved at 17:18:40, one minute before the restart. It is now 176 lines
with LF endings and no CRLF. The editor changed the line endings. No code did.

That assertion is a **precondition**, not the guard. The guard is the next
assertion: the credential census must find the order-capable credentials rather
than report none. Checked directly against the current file:

```
.env found by census: true   order-capable credentials counted: 5   values retained: false
```

**The scanner works on the file as it is now.** The test is wrong only in that it
requires the real `.env` to keep a particular line ending to exercise the CRLF
case. The right fix is a synthetic CRLF fixture, so the regression is tested
whatever editor saves `.env` next.

It was **not changed** here, for two reasons. It is a security test about
credential scanning, and `.env` belongs to the operator, so rewriting it back to
CRLF was not considered.

---

## 4. TWO PIECES OF EARLIER ADVICE THAT WERE WRONG

- **"Replace `ANTHROPIC_API_KEY`."** The operator uses Claude through a
  subscription and has no API key. The right action is `CLAUDE_AI_ENABLED=false`,
  so the model lanes report *disabled* rather than a key rejected with 401.
- **Upstox.** The access token is valid and market data returns 200. Every
  account API returns 401 because of a static-IP restriction (`docs/141`). The
  token must not be replaced. Single-stock option chains use market-data
  endpoints, which is why they worked (`docs/139`, `stock-chain.js`).

---

## 5. WHAT STILL NEEDS THE OPERATOR

1. **Restart the bot once more** so the stale-cookie fix runs.
2. **Re-register the 08:50 task** to run whether or not the user is logged on.
3. **Set `CLAUDE_AI_ENABLED=false`** in `.env`.
4. **Decide on `estate-boundary`:** approve replacing the real-file precondition
   with a synthetic CRLF fixture.
