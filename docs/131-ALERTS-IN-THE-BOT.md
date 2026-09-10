# 131 — Alerts belong in the bot, and "Model: on" was a lie

Built 2026-09-10. `alerts.js` (the inbox), `server.js` (`_modelHealth`, two
routes), `public/fo-monitor.html` (the panel), `test/alerts-inbox.test.js` (32
assertions). Suite **147/147**.

Grades: **[MEASURED]** counted · **[VERIFIED]** observed.

---

## 0. TWO THINGS, BOTH VISIBLE IN ONE SCREENSHOT

The owner sent the Delivery panel:

```
Model: on (claude-haiku-4-5-20251001)
Telegram: disabled — every send returns DISABLED and is counted
Model calls this run: 0 · readings reused from cache: 0
Nothing sent this run.
```

and said: **only show it in our bot, no Telegram.**

Both lines in that panel were wrong.

---

## 1. THE MONITOR HAD SOMETHING TO SAY AND NOWHERE TO SAY IT

Telegram was the **only** transport. With no token every alert returned
`DISABLED`, so the monitor's entire output was a counter of things it had
refused to say.

*"Nothing sent this run"* and *"nothing to report"* are different sentences, and
the panel said the second while meaning the first. **The bot has a screen.**
Needing a third-party token to use it was the defect.

### The inbox

Every alert is now written to `data/alerts-inbox.json` **first**, before any
transport gate can refuse it. Telegram became an optional second copy.

- **It cannot be switched off** and needs no token.
- **The same id inside the dedupe window UPDATES in place** with a `seenCount`,
  rather than appending — an inbox that repeats itself hourly is one nobody
  reads, which is the failure Telegram's dedupe already guarded against.
- **Its failure is never shaped like success.** If the write fails, `delivered`
  is `false`, the reason is `INBOX_FAILED`, the detail says the alert is
  **nowhere**, and the failure is counted. A silently dropped alert is worse than
  no inbox: the panel would show nothing and mean nothing.
- **An unreadable inbox is not an empty one.** `inbox()` returns `ok: false` with
  the reason, and the panel renders *"that is not an empty inbox — alerts may be
  going nowhere"*.

### One field, one meaning

`delivered` now means *reached the user somewhere*, and `channel` says where. A
caller that specifically wants *"did Telegram send"* reads `telegram.sent`, which
still carries the old meaning exactly. No field had to take on a second job.

---

## 2. "MODEL: ON" WAS FALSE, AND HAD BEEN FOR TWO DAYS

`npm run preflight:creds`, run against that same screenshot: **[MEASURED]**

```
REJECTED   Anthropic — HTTP 401 — API key is invalid.   shape: 26 chars
```

The panel read `aiAvailable()`, which is a **string check**: key present, flag
true, `reason: null`. That is exactly the defect `docs/129` §3 documented — and
it was still on screen, saying *on*, while every call came back 401.

`_modelHealth()` now reports the **probe** the readiness route already runs
cached in the background. [VERIFIED, live]

```
first read   state NOT_PROBED   probed false
10s later    state REJECTED     probed true   works false
             HTTP 401 — API key is invalid. Until this is fixed every agent reads UNAVAILABLE.
```

**`NOT_PROBED` is never reported as working.** The panel renders it as *"not
checked yet — a real request has not been made in this process. Present is not
working."*

---

## 3. WHAT THE PANEL SAYS NOW

Titled **"Alerts — in this bot"**, with the alerts themselves in it:

```
Antigravity test alert                                   2026-09-10 17:56
manual test
If you can read this, delivery works.

Model: REJECTED — HTTP 401 — API key is invalid. Until this is fixed every
       agent reads UNAVAILABLE.
Telegram (optional second copy): off — TELEGRAM_ENABLED is not true — a
       setting, not a failure. Alerts still reach this inbox.
```

**An empty inbox says why it might be empty** — six of ten lanes cannot look, so
silence is not evidence of a quiet market. That sentence is on the page, not in a
document.

`GET /api/alerts/inbox` · `POST /api/alerts/read`. The page still does not scroll
at 2560×1330.

---

## 4. ONE TEST CORRECTED, WITH THE PROOF

`test/alerts.test.js` asserted `delivered === false && reason === 'DISABLED'`
when Telegram is off. Its stated purpose is to prevent a **silent no-op**.

That guard is intact — every send still returns a named outcome with an id and a
time, and it is asserted. What changed is the premise: with the alert now in the
bot, asserting `delivered === false` would assert that a delivered alert was not
delivered. The assertion now checks `telegram.sent === false`, which carries the
old meaning precisely, **and** that the alert reached the inbox.

A second correction was mine and smaller: my own `alerts-inbox` test checked that
`inbox:` precedes `telegram:` by searching the whole file, and adding a
per-channel `telegram: {}` to `send()` broke it while the ordering it checks was
untouched. It now reads only `status()`, and also checks the key order of the
object a caller actually receives.

---

## 5. WHAT THIS DOES NOT DO

- **It does not fix the key.** `ANTHROPIC_API_KEY` is still 26 characters and
  still rejected. Every agent still reads `UNAVAILABLE` — the panel now says so
  instead of saying *on*.
- **It does not make the alerts good.** Six of ten lanes have no real source,
  every source is Tier B media, and no forecast has ever been scored
  (`docs/117`, `docs/120`).
- **Telegram still works if you configure it.** Nothing was removed; it was
  demoted from *the* channel to *a* channel.
