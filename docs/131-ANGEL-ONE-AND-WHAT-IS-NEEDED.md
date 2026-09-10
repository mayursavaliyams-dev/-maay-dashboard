# 131 — Can an order pass today, and what is needed for Angel One

2026-09-11. Two questions: does an order placed by this system succeed or fail
right now, and what does the operator have to supply before it could.

Nothing in this document was produced by placing a real order. Every result
below comes from calling `placeOrder` locally on a connector built with dummy
credentials, where the failure happens before any network request.

---

## 1. THE ANSWER: AN ORDER FAILS. EVERY PATH. TODAY.

```
TRADE_MODE     = paper
LIVE_CONNECTOR = upstox
ALLOW_LIVE     = <unset>

--- upstox ---   constructor ok · placeOrder exists
  RESULT: THREW — "Upstox placeOrder not implemented — paper mode only"

--- kotak ---    constructor THREW
  "Kotak Neo connector is not installed in this build."

--- dhan ---     constructor ok · placeOrder exists
  RESULT: THREW — "Dhan not connected - check DHAN_CLIENT_ID / DHAN_ACCESS_TOKEN."

angel connector file present: false
```

Three connectors exist. **None of them can place an order.** The selected one
refuses by design, the second is not in the build, the third is a real
implementation whose broker returns HTTP 451 to this account.

This is not a bug to be fixed before the rebuild. It is the honest current state:
**the system has never placed a real order, and cannot.** Every P&L figure in
the repository is paper or backtest, without exception.

### Angel One is not integrated at all

`grep -i "angel\|smartapi"` across the tree returns only:

- `candlestick-patterns.js:4` — *"Angel-One-style Trading Signals"*, a
  description of a **UI feature copied in style**, not a broker link
- `server.js:5778` — the same comment
- `data/stock-universe.json`, `market-data/india_stock_master.json` — the string
  "Angel" inside company names
- deployment and prompt documents

**There is no Angel One connector, no SmartAPI client, no credentials, no
session handling, no instrument mapping.** It has to be written.

---

## 2. WHY ANGEL ONE IS THE RIGHT CHOICE ANYWAY

Angel One SmartAPI closes the single worst finding in doc 130. From F4: no
protective stop ever reaches a broker, because no connector in this repo
supports a stop order type at all.

SmartAPI does. Its order schema carries `STOPLOSS_LIMIT` and `STOPLOSS_MARKET`
with a `triggerprice`. That means the specification's
`UNPROTECTED → PROTECTED` transition becomes buildable rather than aspirational:
an entry fill can be followed by a real broker-side stop that survives this
process dying.

It also supplies the five methods `CORE` is missing today — order status,
modify, cancel, funds and the instrument master — which is what the order state
machine and reconciliation are built out of.

**Everything in this section must be re-verified against the current SmartAPI
documentation before a line of the connector is written.** Field names, endpoint
paths and rate limits change, my knowledge has a cutoff, and a connector built
from memory is exactly the kind of thing that produces an order the system
believes succeeded.

---

## 3. WHAT THE OPERATOR MUST SUPPLY

### 3.1 Angel One credentials — four items

Created at the SmartAPI developer portal. Note that Angel issues **separate keys
per API type**; the one required here is **Trading API**, not Market Feeds and
not Publisher. A market-data key will authenticate and then fail at order
placement, which is the worst possible failure shape for this system.

| into `.env` | what it is |
|---|---|
| `ANGEL_API_KEY` | the Trading API key from the portal |
| `ANGEL_CLIENT_CODE` | the login client id |
| `ANGEL_MPIN` | the account MPIN (Angel moved from password to MPIN) |
| `ANGEL_TOTP_SECRET` | the base32 seed shown when 2FA is enabled |

The TOTP **secret** is required, not a six-digit code. A code expires in
30 seconds; the seed is what lets the connector mint one at each login. It is
the most sensitive value in the file.

**How to supply them: type them into `.env` yourself. Do not paste them into
this chat.** This conversation is written to disk as a plain `.jsonl` transcript
under `.claude/projects/`. Anything pasted here is stored unencrypted and is not
retractable. `.env` is already in `.gitignore`.

Once set, `npm run preflight:creds` will be extended to grade Angel the way it
grades the others — READY / REJECTED / UNREACHABLE / ABSENT — by **spending a
real request**, never by checking that a string exists.

### 3.2 Four decisions only the operator can make

1. **Role.** Does Angel One become the execution broker with Upstox kept as the
   data feed, or does Angel take both? Two brokers means two instrument
   vocabularies and a mapping layer that can silently mismatch a strike.
2. **Capital.** The specification says ₹4,00,000. The code currently holds
   **five** different figures (`.env` 25,00,000; overrides 1,00,000; strangle
   7,00,000; two equity files near 90,000). One number has to win, and every
   percentage limit re-derives from it.
3. **Instruments.** NIFTY, BANKNIFTY, SENSEX — all three, or fewer? Freeze
   quantity and lot size differ, and freeze quantity is not modelled anywhere in
   the repo today.
4. **Live gate.** Confirm this stays `TRADE_MODE=paper` through the entire
   rebuild. I will not change it. The Angel connector will be written, tested
   against the broker's own read endpoints, and left unable to reach LIVE
   without an explicit act by the operator.

### 3.3 Five things already outstanding from earlier work

| item | state |
|---|---|
| `ANTHROPIC_API_KEY` | **REJECTED — HTTP 401.** Measured, 26 characters. Needs replacing |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | **ABSENT.** No alert can be delivered |
| 08:50 scheduled capture task | still `Interactive`, still failing `0x800710E0`. Must be set to **"run whether user is logged on or not"** |
| server restart | the running process predates `/api/trend-verify` and the range routes |
| `RISK_KILL_AUTO_ENFORCE` | unset, so the kill switch's automatic triggers only log |

---

## 4. WHAT I NEED FROM THE CODE, NOT FROM THE OPERATOR

For completeness, the things the rebuild needs that are mine to build, not the
operator's to provide:

- a real capability **probe** — doc 130 §F2 shows the current check grades a
  connector that throws `'SmartAPI session expired'` as `live-capable`
- `OrderManager` with fill confirmation read back from the broker
- `StopLossManager` and the `UNPROTECTED / PROTECTED` position state
- durable position storage, so a restart cannot make the book look flat
- `blocking: true` from reconciliation actually halting an engine
- `requiresFlatten()` connected to something
- one configuration source of truth

---

## 5. THE ORDER OF WORK

Angel One does not come first. A connector wired into the order paths described
in doc 130 — orderId treated as a fill, a failed exit deleting the position, the
risk layer inside a `!paperMode` branch — would be a working broker connection
attached to a book that cannot be trusted.

**PHASE 4 first** (core models, one config truth), then the order layer, then
the Angel connector against it. The connector is the last thing built, and it is
built against read-only endpoints — funds, positions, order book, instrument
master — before `placeOrder` is written at all.
