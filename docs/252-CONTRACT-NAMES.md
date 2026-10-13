# 252 — Contract names: one format in every owner-facing output

Status: built 2026-10-13 by S1 on the owner's order. Live in the bot after S1's next restart (after 15:30
on 2026-10-13, because restarts are not allowed 09:15–15:30). Module: `contract-name.js` +
`contract-name.mount.js`. Test: `test/contract-name.test.js` (37 checks).

## 1. The owner's rule

Every contract name must match the Dhan / TradingView symbol search exactly:

```
<UNDERLYING> <DD> <MON> <YYYY> <CE|PE> <STRIKE with 2 decimals>
AMBUJACEM 27 OCT 2026 CE 280.00
NIFTY 14 OCT 2026 PE 24850.00
INFY 27 OCT 2026 CE 1342.50
futures: <UNDERLYING> <DD> <MON> <YYYY> FUT     e.g.  AMBUJACEM 27 OCT 2026 FUT
```

- The month is 3 upper-case letters and the day is always 2 digits.
- The strike always has 2 decimals.
- Index aliases are normalised to the master's symbol: `NIFTY 50` → `NIFTY`, `NIFTY BANK` → `BANKNIFTY`, `BSE SENSEX` → `SENSEX`.

## 2. The expiry is never computed

The expiry date comes **only** from one of these:

1. **The Dhan instrument master**, `data/dhan/api-scrip-master-detailed.csv` (column SM_EXPIRY_DATE). It is used in two ways:
   - by `securityId`, which gives every field;
   - to confirm a row's own expiry, which must be a date the master lists for that underlying.
2. **A Dhan `/v2/optionchain/expirylist` answer.** `dhan-connector.js` and `dhan-chain.js` now call `noteExpiryList()` each time they fetch one.
3. **A master expiry recorded on an earlier day.** Each master version's expiries are kept in `data/contract-names/expiries.json`, so a contract that has since expired still gets its date.

**Anything else is refused.** That includes an expiry a module computed from a weekday rule. On a refused row:

- the date part becomes `—`, for example `NIFTY — PE 24850.00`;
- `expiryDate` is `null`;
- `contractNameWhy` says why.

**Decision taken:** "missing expiry → —" was read as *the date part* being "—". The underlying, type and strike stay visible, and no date is guessed. A row with no underlying, no CE/PE/FUT type, or (for an option) no strike gets `contractName: "—"`.

## 3. Where it is applied

| Output | How |
|---|---|
| **Every `/api` JSON answer** | `installJsonHook(app)` is installed in `server.js` right after `express.json()`, before every route. It wraps `res.json` for `/api/*`. Details are in the bullets below this table. |
| Alert text, inbox, digest names | `alerts-engine.js` `contractName()` → `CN.nameOf()`. The message head is now `[P1][INDEX] NIFTY 13 OCT 2026 CE 25000.00 — 2X candidate`. The writing-flow alert subject uses it too. |
| CSV | `/api/hl-audit.csv` gets a last column `contractName`. Its key `NIFTY:24850CE` has no expiry, so the date is `—`. |
| DAILY-REPORT | `prompts/S1-REPORT-1700.md`: every contract in the report is named with the formatter (`node contract-name.js …` or `/api/contract-name`). |
| One name on request | `GET /api/contract-name?underlying=NIFTY&expiry=2026-10-14&type=PE&strike=24850` or `?securityId=35009`. On the command line: `node contract-name.js NIFTY 2026-10-14 PE 24850` or `node contract-name.js --sid 35009`. |
| Health | `GET /api/contract-name/status`. It reports the master rows, recorded expiries, and hook counters: responses, rows enriched, with/without expiry, truncated walks, avg/max ms, and hook errors. |

How the `/api` hook enriches a row:

- **Which rows count as contracts:**
  - a CE/PE/FUT type together with a strike and an underlying (directly on the row or inherited from a parent object), or
  - a Dhan derivative `securityId`.
- Chain legs under `ce` / `pe` keys take their type from the key, and their strike, underlying and expiry from the parent objects.
- **Fields always set:** `contractName`, `expiryDate`, `contractNameSource`, and `contractNameWhy` when relevant.
- **Fields set only when missing:** `underlying`, `optionType`, `strike` (a string strike becomes a number) and `securityId`. The hook never overwrites an existing field.
- `side: 'BUY'`, candle arrays and plain objects are left alone.
- **Bounded walk:** at most 60,000 objects per answer. A walk that is cut short is counted in `api.truncated`, never silent.
- A hook error is logged (rate-limited) and the body goes out unchanged.
- **Copy-on-write (T174, S1 2026-10-13 14:0x):** the hook calls `enrich(body, { copy: true })` and sends `result.body`. The route's own object is never changed: only a tagged row and its parent objects/arrays are shallow-copied; an answer with no contract row is sent as the same object (no copy cost). Why: some routes answer with LIVE module objects (`/api/gamma-blast/status` `recent` = `_allTrades.slice(-15)`, `/api/agents/trades`), and an in-place write would have been persisted into the paper ledgers by `_saveTrades`. Test: `test/contract-name.test.js` §3b (ledger byte-identical, answer tagged, hook on a stub app). `enrich(body)` without `copy` still writes in place for tools/reports that own their object.

## 4. API row fields (for S2)

| Field | Type | Example |
|---|---|---|
| `underlying` | string | `NIFTY` |
| `expiryDate` | ISO `yyyy-mm-dd` or `null` | `2026-10-14` |
| `optionType` | `CE` / `PE` / `FUT` | `PE` |
| `strike` | number (null for FUT) | `24850` |
| `contractName` | string | `NIFTY 14 OCT 2026 PE 24850.00` |
| `securityId` | string or null | `35009` |
| `contractNameSource` | `dhan-master` / `dhan-expirylist` / null | `dhan-master` |
| `contractNameWhy` | string, only when the expiry was not used | `no expiry on the row — not guessed` |

The UI should show `contractName` as sent and compute nothing.

## 5. Costs and limits

- **Load cost:** the master loads once at mount, taking about 0.4 s and keeping about 36 MB of heap (124,542 derivative rows, 243 underlyings, measured 2026-10-13). It is re-read when the file's mtime changes, checked at most once a minute.
- **Index:** `bySid` plus `underlying|expiry` → contract rows.
- **Same id on two exchanges:** a `securityId` can exist on both NSE and BSE. The tie is broken in this order:
  1. the row's underlying;
  2. an exchange hint (`exchange` / `exch` / `exchangeSegment`);
  3. NSE, except BSE for SENSEX / BANKEX.
- **Not covered:** WebSocket pushes and `res.send(string)` / `res.end` routes do not pass through `res.json`. Those still need per-module work if they name contracts.
- **Writes:** only the bot writes `data/contract-names/expiries.json` (`enablePersistence()` in the mount). Tests, tools and S3 keep recorded expiries in memory.

## 6. Tests

`test/contract-name.test.js` uses a fixture master (`test/fixtures/contract-master.sample.csv`) and a temp store. It covers:

- **Pure format:** stock CE/PE, index weekly and monthly, a decimal strike (1342.50), futures, a missing expiry → `—`, and a missing type/strike → `—`.
- **Resolve:**
  - by `securityId`, including the same id on NSE and BSE;
  - by an expiry the master lists;
  - a computed expiry (Thu 15-Oct) refused;
  - a Dhan expiry list accepted;
  - no expiry → not guessed;
  - futures;
  - an equity id → `—`.
- **Enrich:** the chain shape, flat rows, no overwrite, noise objects untouched, and a counted cut.
- **Alerts-engine:** delegation to the formatter.
- **Writes:** no write unless persistence is enabled.

`test/alerts-engine.test.js` now expects `NIFTY 13 OCT 2026 CE 25000.00` in line 1 of the message.
