# 244 — Paper risk limits on every paper engine (T130, approval A17)

Owner answer to A17, 2026-10-13 00:30 IST: *"paper trading માં risk ના બધા નિયમ લાગુ કરો (એકસાથે 3, દિવસમાં 6). જૂના paper આંકડા અલગ રાખો, નવા નિયમ સાથે ફરી ગણો."*
(Apply all the risk rules to paper trading: 3 at once, 6 a day. Keep the old paper figures separate, and count again under the new rules.)

Status: built and tested on 2026-10-13 between 00:35 and 01:30 IST. **It goes live at the next bot restart**, which the coordinator does before 09:15 once the tests pass. This is paper only. The gate has no broker import and no order code, and it never sits on an exit.

## 1. The problem, measured

S2 counted the paper ledgers on 10-12 at 11:19 and found 37 positions open at once against a limit of 3, and 39 trades in the day against a limit of 6. No engine checked any limit before opening a paper position. Each engine had its own brakes, and nothing joined them up.

Re-derived for this task (`test/paper-risk-characterization.test.js` §2, and `risk-module status` at 10-12 11:19):

| Source of "open" on 10-12 11:19 | open | what it really was |
|---|---|---|
| bounce-book | 31 | **stale rows from 2026-10-09.** The bounce engine was OFF on 10-12, and its one-day file still held 10-09's open rows. risk-module's bounce adapter ignored the file's date, so it counted them. |
| pop-seller | 3 | real. These legs were opened 10-11 and carried overnight. |
| everything else | 0 | — |

So most of the "37" was a counting bug. **The real 10-12 paper activity was 2 strangle trades** (plus 2 low-signal index-% rows). The bug is fixed in the same task: both one-day books (bounce, low-signal) count their open rows only when the file is dated the asked day. Engines also opened without limits on **10-09**: 180 entries in the day (bounce 169, trend-ride 4, strangle 3, buylow 2, ai-agents 2).

## 2. Characterization first (TEAM-PROTOCOL §5)

`test/paper-risk-characterization.test.js` was written and run **before** any engine changed. §1 passed on the old code, and §2 failed on the old code because it pins the bug. The suite pins these facts about an engine with **no gate injected**:

- One +6% bounce tick opens 22 positions at once.
- Seven pop-seller paper sells on one day all open.
- Four strangle instruments open 4 positions.
- Three agents directional entries plus one condor give 4 open.
- Four signal-paper structures give 4 open.

These stay true after T130. Only `server.js` injects the gate, so unit tests, backtests and tools keep the old behaviour unless they choose to pass a gate.

## 3. The gate — `paper-gate.js`

```
engine wants to open ──► gate.tryEnter({engine, symbol, key})
                              │  sweep: release slots the engine no longer holds
                              │  risk-module canEnter(scope 'paper')  ← config/option-system.json risk.*
                              ├─ allow → recordEntry (write-ahead, before return) → engine opens, stores pos.gateId
                              └─ refuse → engine does NOT open; refusal counted per engine + reason
engine closes ──────────► gate.exit({engine, id: pos.gateId, pnl, reason})   (never refuses, never throws)
```

**Rules.** These are all of the `risk.*` keys. The values are unchanged and owner-only. Every paper book shares them as ONE account:

| rule | value | what counts |
|---|---|---|
| `max_open_trades` | 3 | gated entries still open (an overnight position counts until it closes) |
| `max_trades_per_day` | 6 | **new** gated entries in the IST day |
| `max_daily_loss_rs` | 10,000 | realised ₹ of gated trades closed today |
| `stop_after_consecutive_losses` | 2 | the losing streak at the end of today's gated closes, in close-time order |
| `one_position_per_underlying` | true | NIFTY, BANKNIFTY, SENSEX…: one open gated position each, across engines |

**Why scope `paper` and not `account`?** risk-module's `account` scope reads the engines' own files. Those files hold all the pre-limits history. Strangle and trend-ride keep open positions only in memory, so they show up as "unknown". And one corrupt file would block every engine. So scope `paper` (new in risk-module) reads only the gate's own ledger, `data/paper-gate/ledger/<day>.json`, which holds every gated entry and its exit. It is still account-wide: one ledger, all paper engines. The `account` and `own` scopes behave exactly as before.

**Engines routed (12 files, 16 instances):**

| engine id | file | entry gated at | exit recorded at |
|---|---|---|---|
| strangle-engine | strangle-engine.js | before `_open.set` | before `_open.delete` (pnlAbs) |
| gamma-blast | gamma-blast-engine.js | before `_open.set` | `_close` |
| gamma-blast-v2 / gb2-stocks | gamma-blast-v2.js | `_trade` before `_openPos` | `_exitLots` on the full exit (not the control twin) |
| buylow | buylow-engine.js | before `_open.set` | `_close` |
| trend-ride | trend-ride-engine.js | before `_open.set` | `_close` |
| bounce-book | bounce-engine.js | before `_open.set`. When refused, the running low restarts, so the next try needs a fresh bounce | target / SL close |
| ai-agents | agents-engine.js | `_enter` (directional) and `_enterCondor` | `_close`, `_closeCondor` |
| signal-paper | signal-paper-engine.js | `open()` | `step()` close |
| pop-seller | pop-seller.js | `sellPoP` (PAPER only). **A multi-leg structure is ONE slot** — legs share the id | when the structure's last OPEN leg closes (₹ = the legs' sum), or is unwound |
| execution-engine SENSEX/NIFTY, afternoon-engine SENSEX/NIFTY | execution-engine.js, afternoon-engine.js | only when the entry is **paper** (`!(!paperMode && _perm.allowed && securityId)`). The live branch (`placeGuarded`) is untouched and never reaches the gate | `_exit`, after the close is booked |
| ema-scanner-paper | ema-scanner/paper-book.js | `open()`, after the book's own rules. The book is `scannerOnly` today, so it has no entries | `_close` |

**Exempt** (listed in status; neither is a ₹ trade): `low-signal-book` (an index-% signal tracker) and `gamma-blast-v2-control` (the random-entry benchmark twin). Both were already outside the ₹ totals of `/api/paper/books`.

**Wiring.** One block in `server.js`, just before the paper-books mount. It sets `engine.paperGate`, registers each engine's live open ids, passes the gate to pop-seller (`setPaperGate`) and to the EMA scanner deps, and mounts `GET /api/paper/gate`.

## 4. Fairness when several engines want the last slot

**First come, first served.** It is logged, and no engine has priority. Node runs one engine tick at a time, and `tryEnter` decides and records in the same synchronous call. So two engines can never both take the last slot. Whichever engine's tick reaches the gate first gets it. The other gets `allow:false` with the reason, and the refusal is counted under that engine and shown in `/api/paper/gate` (`refusals[]`, `byEngine`). The owner set no priority between engines. A priority order would be a new owner decision, and the default stays "first come".

## 5. Refusals, exits, persistence, leaks

- **Refused entry.** It is never silently dropped. `byEngine[engine].refused` counts every attempt, and `refusedDistinct` counts candidates. A row is written once per distinct (engine, candidate key, reason) per day, and `repeats` counts the rest. This is because bounce and strangle retry on every tick. One console line is printed per distinct refusal.
- **Exits are never blocked.** `exit()` never refuses and never throws. A gate whose ledger cannot be written returns `{ok:false}`, and the engine's close goes on (tested). An exit with no gate id belongs to a position opened **before** the limits. It is counted under `preLimitsExits` and stays out of the gated stats.
- **Persistence.**
  - Entries and exits are written to `data/paper-gate/ledger/<day>.json` (safe-write with `.bak`) before `tryEnter` / `exit` return.
  - Per-day counts and refusals are written to `data/paper-gate/gate-<day>.json`.
  - The first gated entry is written to `data/paper-gate/epoch.json`.
  - Repeat-refusal counters are flushed at most every 30 s, so a crash can lose under 30 s of repeat counts. It never loses an entry or an exit.
  - A restart (a new instance) sees the same open slots, day count and refusal counts (tested).
- **Slot leaks.** Strangle and trend-ride lose their open positions on a restart. Bounce clears its book on a new day. A pop structure can be unwound. Each engine hands the gate its live open ids. Before every check, an open gated entry that its engine no longer holds is **released** with reason `GONE_FROM_ENGINE` and P&L **unknown** (null, never ₹0). This is counted under `released` and `pnlUnknown`.
- **Fail-closed.** If the gate's config or ledger cannot be read or written, the entry is refused with the reason. Exits are unaffected.
- **Kill switch.** `PAPER_GATE_ENFORCE=false` makes `tryEnter` allow everything (and status says *NOT enforced*). Use it only on the owner's word. It is not set anywhere.
- **Tests.** `test/run.js` redirects `PAPER_GATE_DIR`, so no suite can use the owner's real daily slots.

## 6. Old results kept apart, new results counted fresh

- **Archive (copy, never move).** `tools/paper-archive-pre-a17.js` copied 35 files into `data/paper-archive/2026-10-13-pre-A17/`, keeping the same layout. The copies are every ledger `paper-books.js` reads, their `.bak` twins and `trades.json`. Each copy's sha256 matches its original. The originals are untouched and keep growing. `manifest.json` freezes the totals: **₹3,19,312.62 realised over 655 trades** (book files as of 2026-10-12, COMPLETE). The tool is idempotent: it refuses to overwrite an existing archive.
- **`GET /api/paper/books`** now carries two new sections. `books` / `totals` are unchanged (S2's Home card), with `booksScope` saying they mix both periods.
  - `preLimits`: label `pre-limits`, status FROZEN. It holds the archive totals, per-book totals and the counterfactual summary. It is never recomputed from live files.
  - `postLimits`: label `post-limits`. It holds only gated entries, from `since` = the first gated entry after the restart. It shows entries, open, closed, realised ₹, wins, losses and unknown-P&L per engine. Today's view adds the refusals per engine, released slots, pre-limits exits and the limits against current values. If no gate is wired it says `NO_GATE`, never a fake 0.
- **`GET /api/paper/gate`**: the full gate status.
- **A test leak found and fixed during this task.** When `test/pop-seller.test.js` ran **standalone** (without `test/run.js`), it wrote its fixture sells into the REAL `data/pop-book.json`. It did this at 00:47 today (rows 908 and 909). Those rows were removed by restoring the 00:43 archive copy, and the leaked file is backed up in `backups/T130_2026-10-13/data-leak/`. The suite now redirects `POP_BOOK_FILE` itself. The same fixture rows already exist in the book as **906 (CLOSED ₹1,950) and 907 (OPEN, lot 130 "caller-supplied") from 2026-10-11 18:59**, and 901 (2026-09-02 10:00:00.000) looks like one too. So the pre-limits pop-seller figure (₹1,950, 3 open) is **test residue, not a paper trade**. Those rows are left untouched: removing them is an owner or coordinator call. They are pre-limits, so they take no gate slot. Also still open, and not caused by T130: `pop-seller-profiles.json` (hardcoded path) and `confluence-weights.json` are rewritten by `npm test`.

## 7. Counterfactual (report only): 10-09 and 10-12 replayed through the new gate

`node tools/paper-gate-counterfactual.js --write` replays the archived entries in time order through a fresh gate with the real limits. At the same instant, exits are processed before entries. Result in `data/paper-archive/2026-10-13-pre-A17/counterfactual.json`:

| day | actual entries | actual realised ₹ | gate would take | their realised ₹ | refused |
|---|---|---|---|---|---|
| 2026-10-09 | 180 (31 never closed; their last mark +₹12,723.75 unrealised) | **−₹15,715.04** | **6** | **+₹3,109.77** | 174 |
| 2026-10-12 | 2 | −₹893.30 | 2 | −₹893.30 | 0 |

The 6 trades taken on 10-09:

| time | engine | underlying | ₹ |
|---|---|---|---|
| 09:15 | strangle | NIFTY | −1,178.09 |
| 09:15 | strangle | SENSEX | −663.58 |
| 09:15 | strangle | BANKNIFTY | +3,540.94 |
| 09:45 | bounce | NIFTY | +877.50 |
| 11:20 | bounce | NIFTY | +952.25 |
| 11:55 | bounce | NIFTY | −419.25 |

The 174 refusals on 10-09, by reason:

| reason | refusals |
|---|---|
| NIFTY already had an open position | 91 |
| 6 trades for the day already reached | 84 |
| 2 losses in a row (10:12 → 11:19) | 13 |
| 3 positions already open | 1 |

One refusal can carry more than one reason. By engine:

| engine | wanted | taken |
|---|---|---|
| bounce | 169 | 3 |
| trend-ride | 4 | 0 |
| buylow | 2 | 0 |
| ai-agents | 2 | 0 |
| strangle | 3 | 3 |

How to read it:

- The 10-12 limits would have changed nothing. The "37 open" was the stale bounce file (§1).
- 10-09 shows the limits at work: 6 trades instead of 180, and +₹3.1k instead of −₹15.7k. **This is one day, n = 6. It is evidence that the limits bind, not evidence of an edge.**
- The replay cannot model what a refused engine would have done next. Live, bounce would have waited for a fresh bounce and strangle would have retried, so it only drops the refused trades.
- The low-signal book and the gb2 control twin are exempt.

## 8. Tests

| suite | what |
|---|---|
| `test/paper-risk-characterization.test.js` (8) | §2 above. §1 green on the old code; §2 is the bug pin, red before the fix and green after |
| `test/paper-gate.test.js` (93) | 4th open refused · 7th daily entry refused, new IST day resets · one per underlying across engines · 2-loss stop · daily loss · refusal counts per engine (distinct + repeats) · exits never blocked (all limits breached, unwritable ledger → no throw) · pre-limits exits apart · restart persistence · fairness (first call wins, loser logged) · leak release (P&L null) · bounce 22→1, strangle/pop/signal-paper/agents stop at the shared limits, pop structure = 1 slot, ₹ = legs' sum · exempt books · pre/post split in /api/paper/books · server wiring of all 16 instances · every engine file calls tryEnter + exit · gate has no broker code · the live branch never reaches the gate · run.js redirect |
| `test/risk-module.test.js` (81) | unchanged and green. Scope `paper` is additive |
| `test/ema-scanner.test.js` | registration-site allowlist: +`test/paper-gate.test.js` (reads source). It also allows S2's `test/ui-bars-chip.test.js`, which was found failing at HEAD |

## 9. Files

- New: `paper-gate.js`, `tools/paper-archive-pre-a17.js`, `tools/paper-gate-counterfactual.js`, `test/paper-gate.test.js`, `test/paper-risk-characterization.test.js`, this doc.
- Changed: `risk-module.js` (scope `paper`, one-day-book date fix, prior-day cache, `ownOpen`/`ownRecords`, entry `meta` / exit `reason`), `paper-books.js` + `.mount.js` (pre/post sections), the 12 engine files above, `server.js` (one wiring block + mount deps + EMA scanner dep), `test/run.js` (`PAPER_GATE_DIR`), `test/ema-scanner.test.js`, `test/pop-seller.test.js` (standalone redirect, §6).
- Backups: `backups/T130_2026-10-13/`.
- Data: `data/paper-archive/2026-10-13-pre-A17/` (archive, manifest, counterfactual). `data/paper-gate/` starts at the restart. `data/pop-book.json` (+`.bak`) restored to the 00:43 archive copy, which removed T130's own test leak (§6).
- Not touched: `config/option-system.json` (`risk.*` values unchanged), `public/*`, the `.env` file, every live order path. P3 risk/exit alerts are not touched either: the gate never blocks an exit.

## 10. For S2

`/api/paper/books` has `preLimits` and `postLimits`, and `/api/paper/gate` is new. A UI row ("જૂના paper આંકડા / નવા નિયમ પછી", refusals per engine, limits against current values) is S2's to add. It was requested in MAILBOX.
