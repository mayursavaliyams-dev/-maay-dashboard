# 242 — Paper books: one read-only view of every paper ledger (T44)

Date: 2026-10-12 · Task T44 (S1) → feeds S2 T57 (Home card: paper books total, PARTIAL when one book is null).
Why: docs/232 §11 gap 3 — "Paper P&L does not sum strangle / gamma-blast / AI-agents books".
Paper only. Reads the files the engines already persist; never requires an engine, never writes, no broker call,
no order code.

## 1. Files

| File | What |
|---|---|
| `paper-books.js` | the book adapters (same field knowledge as `risk-module.js` SOURCES) + totals |
| `paper-books.mount.js` | `GET /api/paper/books` (3 s answer cache) |
| `test/paper-books.test.js` | 31 assertions — express on an ephemeral port over fixture ledgers |
| `test/ema-scanner.test.js` | SITES + `'paper-books.js': 1` (the scanner dependency guard: one BOOKS row reads its paper-book.json) |

## 2. The books (Measured on the real data/ at 2026-10-12 ~18:30 IST)

| id | file(s) under data/ | ₹ total? | open persisted? | unrealized from |
|---|---|---|---|---|
| strangle-engine | strangle-trades.json (`pnlAbs`, `date`) | yes | NO (memory only) | — |
| gamma-blast | gamma-blast-trades.json + -open.json | yes | yes | (last − entry) × qty × lot |
| gamma-blast-v2 | gamma-blast-v2-trades.json + -open.json (control:false) | yes | yes | (mark − entry) × lotsOpen × lot + booked parts |
| gamma-blast-v2-control | gamma-blast-v2-control.json + open (control:true) | NO — random-entry twin (benchmark) | yes | as v2 |
| gb2-stocks | gb2-stocks-trades.json + -open.json | yes | yes | as v2 (file ABSENT today) |
| buylow | buylow-trades.json + buylow-open.json `{open[]}` | yes | yes | (last − entry) × qty × lot |
| trend-ride | trend-ride-trades.json | yes | NO (memory only) | — |
| ai-agents | ai-agents-trades.json + ai-agents-open.json `{condors[], directional[]}` | yes | yes | directional: (last − entry) × qty × lot; condor: none saved |
| signal-paper | signal-paper-positions.json `{positions[], closed[]}` | yes | yes | none saved |
| pop-seller | pop-book.json `{book[]}` status OPEN / CLOSED | yes | yes | none saved |
| bounce-book | bounce-book.json — ONE day per file | yes | yes | none saved |
| low-signal-book | low-signal-book.json — ONE day, index % | NO — not ₹ | yes | — |
| scanner paper book | (scanner dir)/paper-book.json `{days{}}` | yes | yes | (lastLtp − entry) × lots × lot (file ABSENT today) |
| execution-engine NIFTY / SENSEX, afternoon-engine NIFTY | equity-*.json | NO — capital + brake only, no trade list | — | — |

Real totals at that moment: today realized ₹−893.30 (strangle), total realized ₹3,19,312.62 over 655 trades
(COMPLETE); open 34 + PARTIAL (strangle, trend-ride not persisted); bounce-book holds 31 positions still "open" from
2026-10-09 (the book has not rolled — flagged in its `notes`).

## 3. Rules (what "PARTIAL" means)

- A ledger that exists but cannot be parsed, has the wrong shape, or was recovered from its `.bak` → that book's
  numbers are **null** + `reason` (`UNREADABLE` / `BAD_SHAPE` / `RECOVERED_FROM_BAK`), it is named in
  `totals.unreadable`, and **`totals.status = 'PARTIAL'`**.
- A trade whose ₹ P&L is not a number is counted (`pnlMissingN`) and makes the realized totals PARTIAL.
- Every total measure = the sum of the books whose figure is KNOWN, with its own `status` and a `missing[]` that
  names each book left out; **null when no book is known — never ₹0 for unknown**.
- `totals.status` is about realized ₹ (an unreadable ₹ book or a P&L-less trade). `openPositions` and
  `todayUnrealizedRs` carry their own status: strangle and trend-ride keep open positions in memory only, so those two
  measures are PARTIAL whenever those books are in the total — by design, stated, not hidden.
- Unrealized = gross mark-to-market from the LAST mark the engine saved (no exit charges); open positions with no saved
  mark → null; 0 open → 0 (known).
- A missing ledger file → `ABSENT` (the engine has written nothing), numbers null, listed in `totals.absent`; not a
  read failure.
- Totals are what each file holds (bounded: strangle / trend-ride / gamma-blast keep 5,000 trades, pop-seller 2,000
  closed, bounce and low-signal ONE day) — each book shows `total.from..to`.

## 4. Response

`GET /api/paper/books[?day=YYYY-MM-DD]` (day = the "today" / week of the answer, IST; default today; bad → 400)

```
{ ok, day, mode:'paper', readOnly:true, brokerCalls:0, generatedAt, cached?,
  totals:{ status:'COMPLETE'|'PARTIAL', statusRule, unreadable:[{id, status, reason}], absent:[id],
           notInTotal:[{id, reason}], booksInTotal,
           todayRealizedRs|weekRealizedRs|totalRealizedRs|todayUnrealizedRs|openPositions|tradesN:
             { value|null, status:'COMPLETE'|'PARTIAL', booksCounted, missing:[{id, reason}] } },
  books:[{ id, name, engine, mode:'paper', kind:'rs'|'points', inTotal, notInTotal,
           status:'OK'|'ABSENT'|'UNREADABLE'|'BAD_SHAPE'|'RECOVERED_FROM_BAK', reason,
           open|null, openNote,
           today:{ day, realizedRs, closedN, pnlMissingN, unrealizedRs|null, unrealizedNote } | null,
           week:{ from, to, realizedRs, closedN, pnlMissingN } | null,
           total:{ realizedRs, tradesN, pnlMissingN, from, to, scope } | null,
           notes[], lastUpdated:{ ms, iso } | null, sources:[{ file, present, mtime, size }] }],
  stateBooks:[{ id, engine, mode:'paper', kind:'state', inTotal:false, notInTotal, status, capitalRs, consecLosses,
                engineUpdatedAt, lastUpdated, source }] }
```

## 5. Mount (coordinator adds it to server.js beside the outlook mount)

```
/* T44 Paper books — read-only sum of every paper ledger (docs/242) */
try { require('./paper-books.mount.js').mount(app); console.log('[paper-books] mounted — /api/paper/books'); } catch (e) { console.error('[paper-books] mount failed:', e.message); }
```

## 6. Tests and checks

`node test/paper-books.test.js` — 31/31: totals = an independent plain re-read of each fixture file (today, week,
total, n); unrealized from saved marks; control twin / index-% book / state books out of the totals; strangle open =
null; ABSENT; the endpoint writes nothing (names, sizes, mtimes, contents); a torn file → UNREADABLE, null, PARTIAL,
named; `.bak` recovery flagged; wrong shape; a P&L-less trade; every book unreadable → null (never ₹0); over HTTP a
broken book still answers 200 PARTIAL. The new runtime files add 0 sites to the perf ratchet (writes / reads /
catches 61 / 94 / 304 unchanged).

## 7. Not done / follow-ups

- strangle and trend-ride open positions: only the running engines know them (in memory); persisting them is an
  engine change (owner's call), not part of this read-only view.
- No mark is saved for pop-seller, signal-paper, bounce-book and ai-agents condor open positions → their unrealized
  stays null.
- risk-module.js (Phase 6) is still not mounted (S2's T106 finding); this view does not enforce any limit.
