# 141 — The readiness APIs work. Upstox refuses the account from this IP.

2026-09-14. The readiness page's "Required APIs" list was reported as not working.
Measured, the APIs work. What does not work is Upstox's account access, and the
system was describing that badly in three places.

---

## 1. EVERY REQUIRED API RESPONDS

Against the running server on port 3000, started today after every recent edit:

| route | HTTP | type |
|---|---|---|
| `/api/readiness` | 200 | JSON |
| `/api/execution/status` | 200 | JSON |
| `/api/heartbeat` | 200 | JSON |
| `/api/reconciliation` | 200 | JSON |
| `/api/signal-health` | 200 | JSON |
| `/api/fo-monitor/calibration` | 200 | JSON |
| `/api/fo-monitor/lanes` | 200 | JSON |

`/readiness.html` loads with 200. The page's own warning — *"if `/api/readiness`
returns HTML or 404, restart the server"* — does not apply.

The page shows 11 of 12 checks blocking. Most of those are deliberate: paper mode,
no live keys, compliance wording, calibration that needs 30 resolved samples. Those
are the system reporting its state correctly.

---

## 2. THE ONE BLOCKER WITH A HIDDEN CAUSE

Reconciliation was `UNAVAILABLE`. The reason, from `/api/reconciliation`:

```
getPositions() threw: upstox getPositions failed:
  Upstox /portfolio/short-term-positions: 401 The API you are trying to access
  is permitted only when requested from the static IP configured in your account.
```

Measured endpoint by endpoint with the real token, GET requests only, no orders:

| Upstox endpoint | result |
|---|---|
| market quote | **200** |
| user profile | 401 static IP |
| funds and margin | 401 static IP |
| positions | 401 static IP |
| holdings | 401 static IP |
| order book | 401 static IP |
| trade book | 401 static IP |

**The token is valid. Market data works. Every account API is refused because
requests from this machine do not come from the static IP registered in the Upstox
developer app.** The public IP of this machine on 2026-09-14 was `110.226.115.61`.

This is not a code defect and cannot be fixed in code. It also means no Upstox order
path could work from this machine even after `placeOrder` is written.

---

## 3. THREE PLACES THE SYSTEM DESCRIBED IT BADLY — FIXED

### `preflight:creds` said READY

`preflight-credentials.js` graded Upstox `READY` because the market-quote endpoint
returned 200. It never tried an account endpoint. A credential that works for half
its job is not ready for the other half — presence is not readiness, again.

It now spends a second request on `/v2/user/profile` and reports both scopes:

```
REJECTED  Upstox — market feed and account
          the TOKEN IS VALID — market data works. Every ACCOUNT API (profile, funds,
          positions, orders) is refused because this request did not come from the
          static IP registered in your Upstox developer app. Do NOT replace the token.
```

### Its advice would have broken a working token

For any REJECTED row the script printed *"Replace the value in .env."* Following
that for Upstox would have replaced a valid token and fixed nothing. The refusal now
carries a separate `cause` — `IP_NOT_WHITELISTED` or `ACCOUNT_REFUSED` — and the
advice follows the cause:

```
✗ 2 REJECTED — the service answered and refused.
  Replace the value in .env for: Anthropic — the 10 F&O agents.
  Do NOT replace the token for: Upstox — market feed and account.
  Register this machine's public IP as the static IP in the broker's developer app.
```

The status stays one of the four existing outcomes. The cause is an additional field,
not a fifth status.

### The screen said it could tell you nothing

`broker-positions.js` answered every `getPositions()` failure with *"Open the broker
app. This screen cannot tell you anything."* The broker had said exactly what was
wrong. A failure whose message names the static-IP rule now gets that instruction.
The position is still `UNAVAILABLE` and still blocks; only the instruction changed. An
unnamed failure keeps the generic answer — the specific one is never guessed.

On the readiness page, the named instruction is now the first line of the actions
list, and the reconciliation row carries `operatorAction`. A generic instruction is
not promoted to the top.

---

## 4. VERIFIED

- `test/preflight-credentials.test.js` — 28 assertions, including four
  classification cases and a check that the real run never reports Upstox READY
  while its account scope is not.
- `test/broker-positions-d8.test.js` — passes, with a new case for the static-IP
  message and one proving an unnamed failure keeps the generic text.
- Fresh server on port 3999, after one reconciliation cycle: `nextActions[0]` is the
  static-IP instruction, the row has `operatorAction`, zero runtime errors.
- Full suite: **153 of 154 passed.**

### The one failure is not from this change

`capture-coverage.test.js` failed: *"mean 118 minutes missed at the open, ceiling
115. This may only go DOWN."* Its cause is the 08:50 scheduled capture task, still
registered Interactive-only (docs/113 §2). The ceiling was not raised.

The user's running server on port 3000 was **not** restarted: the market was open.
The new messages appear there after the next restart.

---

## 5. THE OPERATOR'S ANSWERS, AND WHAT FOLLOWS

Confirmed by the operator on 2026-09-14: **there is no static IP**, and **there is no
Anthropic API key** — Claude is used through a subscription.

### No static IP

What still works without one — which is everything that runs today:

- market data, the option chain, index quotes
- paper trading, signals, the dashboard, the range and trend research
- every backtest

What cannot work without one:

- reconciliation, which reads positions — it stays `UNAVAILABLE` and blocking
- any live Upstox order path, even after `placeOrder` is written

Nothing else in the running system calls an Upstox account API. Measured by grep:
the only callers are `broker-positions.js`, `reconciliation.js` and `scripts/smoke.js`.
The margin calculator does not read funds.

Before live trading, one of these is required:

1. **A static IP from the internet provider**, usually a paid add-on to the plan.
2. **The server on a small cloud machine with a fixed IP**, in an Indian region, with
   that IP registered in the Upstox developer app.

The same static-IP rule may apply to Angel One's order APIs. That has not been
checked, and it must be before any Angel work assumes otherwise.

**Do not replace `UPSTOX_ACCESS_TOKEN`.** It works.

### No Anthropic API key

A Claude subscription and an Anthropic API key are separate products. This server can
only call the model with a key from console.anthropic.com, billed separately. The
26-character value in `.env` is not a valid key.

The honest configuration is `CLAUDE_AI_ENABLED=false`. With it, the preflight reports
`ABSENT` instead of `REJECTED`, the nine model-written F&O agents report `UNAVAILABLE`
with the reason stated, and the computed agent keeps running. Nothing crashes. The
readiness row now describes that state as a choice rather than a fault, and the
`REJECTED` text now says to turn the flag off if there is no key.

### Still outstanding

Telegram is not configured, and the 08:50 capture task must be set to *run whether
user is logged on or not*. Restart the server after market hours so the new messages
load.
