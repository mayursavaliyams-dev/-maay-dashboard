# EMA-SCANNER-05 — Approval package: the one protected edit (server.js mount)

Status: **prepared, NOT applied.** `server.js` is protected (THE-ONE-DOCUMENT §1). This package is the evidence. The owner applies it by running one command:

```
node tools/ema-scanner-install.js            # check: shows what it would do, changes nothing
node tools/ema-scanner-install.js --apply    # the approval: inserts the hunk
node tools/ema-scanner-install.js --revert   # rollback: removes it byte for byte
```

## 1. Evidence — why server.js has to change at all

- The scanner is a new module (`ema-scanner/`). Nothing reaches it unless the host mounts it, exactly as ORB is mounted at `server.js` (`require('./orb-scanner')(app, deps)`, just above `app.listen`).
- The host is the only place that holds the live connector (`live.quoteBatch`), the stock-options store (`_soStore`, for IV), the catalyst calendar (`_calendar`, `_calendarLast`) and the pre-threshold news list (`_foLastEvents`).
- No other edit to server.js is needed:
  - The routes live in the module.
  - The page is a static file.
  - The push is SSE on an ordinary Express route (D2).
  - So the protected `http.Server` capture is **not** needed.

## 2. Exact diff

29 lines are inserted immediately **before** the single line `app.listen(PORT, '0.0.0.0', …`, between two marker comments. The installer contains the text verbatim (`HUNK` in `tools/ema-scanner-install.js`).

```js
/* >>> ema-scanner mount (docs/EMA-SCANNER-05-APPROVAL-PACKAGE.md) >>> */
/* EMA 9/21 CE/PE scanner. PAPER ONLY: no order code, no order route, no order button.
   Reads the existing Dhan token through dhan-history; quotes through the live connector. */
try {
  const _emaSrc = require('./nse-sources');
  const _emaReg = require('./instrument-registry');
  require('./ema-scanner')(app, {
    dir: require('./data-paths.js').dataPath('ema-scanner', 'EMA_SCANNER_DIR'),
    universe: () => { const l = _emaSrc.foSymbols(); return l.length ? l : _soStore.symbols(); },
    quoteBatch: (live && typeof live.quoteBatch === 'function') ? ((seg, ids) => live.quoteBatch(seg, ids)) : null,
    nseLot: (s) => _emaSrc.lotOf(s) || null,
    registryLot: (s) => { try { return _emaReg.lotSize(s); } catch (_) { return null; } },
    banList: () => _emaSrc.banList(),
    eventToday: (s, d) => (_calendarLast && _calendarLast.ok ? _calendar.isMeetingDay(s, d) : null),
    newsFor: (s) => { …best-scored _foLastEvents row naming s… },
    optionIv: (s, k, leg) => { …IV of that strike from _soStore.latest, with its age… },
  });
} catch (e) { console.error('[ema-scanner] mount failed:', e.message); }
/* <<< ema-scanner mount <<< */
```

Every name it reads is declared at module top level **above** the insertion point:

| Name | Where it is declared |
|---|---|
| `live` | `server.js:232` |
| `_foLastEvents` | `:9341` |
| `_soStore` | `:9392` |
| `_calendar` | `:9412` |
| `_calendarLast` | `:9416` |

## 3. Root cause / design choices the hunk encodes

| Input | Choice | Why |
|---|---|---|
| quotes | `live.quoteBatch` or **null** | Same rule as ORB: if the connector cannot quote a basket, the scanner is told so and says "live scan off". It is never handed a function that always fails. |
| event day | `null` when the calendar's last refresh failed | Unknown is not "no event". With `gates.eventDayUnknown: "block"` an unknown calendar blocks stocks (ADR-003 doctrine). |
| ban list | NSE's dated ban file | An unreachable list → unknown → blocked. |
| lots | NSE lot file, checked against Dhan's master inside the module | D4. When they disagree the lot is "—". |

## 4. Risk

| Risk | Size | Why |
|---|---|---|
| Boot failure | none | The whole hunk is in `try/catch`, like ORB's: a throw logs `[ema-scanner] mount failed` and the bot runs on. The installer runs `node --check` before replacing the file and refuses if it fails. |
| Order path | none | No order code exists under `ema-scanner/` (a test greps for `placeOrder`, `place-guarded`, `execution-engine`, `/v2/orders`). All 5 routes are GET (a test enumerates them). |
| Broker budget | bounded | See the table below. |
| Event loop | bounded | The per-bar scan yields between symbols (`setImmediate`). A simulated day with 4 symbols ran in about 4 s of CPU in total. |
| Disk | small | Everything goes under `data/ema-scanner/` (git-ignored): paper book, `cards-<day>.jsonl`, `report-<day>.json/.md`, `tail/<day>.json`. |

**Broker budget, one bounded addition per lane:**

| Lane | What the scanner adds |
|---|---|
| quote | 2–3 calls per 10 s: NSE_EQ, IDX_I, and NSE_FNO for open paper positions |
| chart | at most 20 exact 1-min reads per 3-minute bar (about 22 s of every 180 s) |
| warm-up | 210 × about 4 calls ≈ 15 min, once per boot |

## 5. Rollback

1. `node tools/ema-scanner-install.js --revert` removes the hunk byte for byte (tested) and keeps a backup in `backups/`.
2. Deleting these returns the tree to its state before the scanner:
   - `ema-scanner/`
   - `config/ema-scanner.json`
   - `public/ema-scanner.html`
   - `tools/ema-scanner-*.js`
   - `test/ema-scanner*.test.js`
   - `test/fixtures/ema-scanner-pine-ref.json`
   - `docs/EMA-SCANNER-*`
   - the one rail line
   - the three GOVERNED lines
   - the `.gitignore` line

   `test/ema-scanner.test.js` enforces that no other file references the scanner.

## 6. Tests

| Suite | Assertions | What it covers |
|---|---|---|
| `test/ema-scanner.test.js` | 80 | candles, indicators, verify, registration-site rollback |
| `test/ema-scanner-signals.test.js` | 59 | cross, score, gates, EngineVerdict |
| `test/ema-scanner-live.test.js` | 82 | option pick, paper book, report, the mount over a simulated day, routes, SSE, restart, installer apply/revert |

**Not run:**
- the full `npm test` — this session has no shell on the PC
- a boot of the real server with the hunk applied

The owner should run both, after `--apply`:

```
npm test
npm start          # then open http://localhost:3000/ema-scanner.html
```
