# 180 — Dhan: a daily access token without a browser, checked by using it

Date: 2026-09-24 · Status: connected and working · Orders: **off**, and cannot be turned on by accident.

## 1. What was asked

Replace Upstox with Dhan as the data feed, put orders on Dhan too but keep them disabled, and have a fresh access token generated daily from a TOTP rather than by hand.

## 2. The route, measured before it was used

Dhan's own documentation pages describe only browser flows, so the headless route was probed with **deliberately invalid values** before any code was written:

| Probe | Answer | What it proves |
|---|---|---|
| `POST auth.dhan.co/app/generateAccessToken?dhanClientId=&pin=&totp=` | `{"message":"Unauthorized Request"}` | the route **exists** and simply refused those values |
| the same call with a JSON body | `400 Bad Request` | the fields go in the **query string**, not a body |
| `api.dhan.co/v2/app/generateAccessToken` | `404 Not Found` | that host does not serve it |
| `clientId=` instead of `dhanClientId=` | `400` | the parameter name is confirmed |

The reply carries a JWT valid for about 24 hours. TOTP must be enabled on the account first.

**This corrected an earlier statement in this session.** Working from Dhan's documentation pages alone, the answer given was "there is no browser-free route". The operator said there was. The probe settled it: the operator was right.

## 3. First connection, measured

| Call | Result |
|---|---|
| mint a token | ✅ valid for 24 h |
| `/v2/fundlimit` | ✅ 116 ms |
| `/v2/positions` | ✅ 93 ms (none open) |
| `/v2/marketfeed/ltp` (RELIANCE) | ✅ 42 ms |
| `/v2/optionchain/expirylist` (NIFTY) | ✅ 36 ms |

4 of 4. The last two answering means the **Data API subscription is active** — it would refuse them otherwise.

**One thing to keep:** the first auth call of the session took longer than 8 seconds and timed out; every call after it answered in 36–116 ms. The default timeout was raised to 20 s, because a timeout shorter than the broker's slowest normal reply turns a working credential into a false failure report.

## 4. How the token is handled

`dhan-auth.js`, and nothing in it prints anything — the caller decides what is shown.

- **TOTP** is generated with Node's own crypto (RFC 6238, HMAC-SHA1, 30-second step). It is verified in the test against all four **published RFC vectors**. No new dependency was added.
- A code with less than 2 seconds of life is not sent; the next window is used, because a code can expire in flight.
- The token is written to `data/dhan-token.json` with owner-only permissions, git-ignored.
- A token pasted into `DHAN_ACCESS_TOKEN` **always wins**, so a human can take over from the machine at any moment.

### The check at start-up, and the distinction that matters

A token is judged by **using it**, never by reading the date inside it: a JWT can be inside its own validity and already dead — a new login elsewhere, a PIN change, revoked API access.

`verify()` returns one of three answers, and they are never merged:

| | meaning | what happens |
|---|---|---|
| `valid` | the broker answered normally | keep using it |
| `refused` | the broker answered and rejected it | mint **one** replacement, then verify that too |
| `unreachable` | timeout, DNS, 5xx — we never got an answer | **mint nothing** |

The third is the one that matters. Treating "could not ask" as "not valid" would mint a token on every network hiccup, burn the daily quota, and hide the real fault — the internet, not the credential. The test asserts this explicitly.

The server runs this check **at boot** and then every 30 minutes (`DHAN_TOKEN_CHECK_MIN`), because a 24-hour token expires inside a session that runs all day.

- `GET /api/dhan/token` — the state, never the token itself.
- `POST /api/dhan/token/refresh` — ask for a check now.

## 5. Orders stay off, deliberately

Two switches must **both** be on before a real order can be placed, and neither is:

```
TRADE_MODE=paper
DHAN_ORDERS_ENABLED=false
```

This is the rule `connector-select.js` exists to enforce (docs/078): in 2026-07 a *shortened* Upstox token silently promoted the bot from a connector that cannot trade to one that can. A credential changing hands must never change what the bot is allowed to do.

## 6. What this costs in safety — stated once, plainly

A login PIN and a TOTP secret sitting together in `.env` are a permanent key to the account: anything that can read that file can mint a trading token whenever it likes. That is why the file is git-ignored, why the token file is owner-only, and why the order switches stay off.

The alternative remains fully supported: leave `DHAN_PIN` and `DHAN_TOTP_SECRET` empty and paste a 24-hour token into `DHAN_ACCESS_TOKEN` each morning. Everything else behaves identically.

## 7. A credential debugging note worth keeping

The first attempt failed with `Unauthorized Request` — the same message a fake credential gets. What isolated it:

- the machine clock was checked against the internet: **18 ms** off, so TOTP was not the problem;
- the TOTP secret decoded and produced a 6-digit code, so the secret was not truncated;
- the wrong parameter spelling produced `400`, proving the right one was reaching the auth layer;
- that left the values — and `DHAN_CLIENT_CODE` held a **10-character alphanumeric** string while Dhan's `dhanClientId` is a **10-digit number**.

Replacing it with the numeric client id made the same code work on the next run. The lesson: check the SHAPE of a credential before suspecting the code.

## 8. Tests

`test/dhan-auth.test.js` — **32 assertions**, no network:

- all four RFC 6238 vectors; window boundaries; a non-base32 secret is refused;
- valid / refused / unreachable stay three separate answers;
- a refused token is replaced **once**, not in a loop;
- **the broker being unreachable mints nothing**;
- a pasted token overrides the stored one;
- the PIN, the secret and any code never appear in a status or an error, and the module contains no `console.*` at all.

## 9. Not done yet

- Nothing reads market data from Dhan in the product: `LIVE_CONNECTOR` is still `upstox` and every feed path still uses it. Switching is the next step, and the plan is to compare the same stock on both brokers first.
- The 210-stock sweep needs a Dhan `securityId` map; today `data/stock-universe.json` carries Upstox keys.
- Dhan limits the option chain to **1 request per 3 seconds**, so a full 210-stock round cannot be faster than about 11 minutes. The current Upstox round is 14 minutes, so this fits — but the expiry list must be cached, or chain + expiry per stock would breach the limit.

## 10. Found while running this, not caused by it

`test/catch-triage.test.js` now fails: `server.js` has grown from 77 to 82 silent catches, 9 of them uncategorised (lines 4813, 4920, 6227, 7348, 7381, 13940, 14059, 14105, 14182). None of them belong to this work — most sit in a block added to the end of `server.js` by concurrent work. They are left uncategorised rather than quietly blessed: the sidecar is an argument about someone's code, and that argument should be made by whoever wrote it, or deliberately by an operator who asks for it.
