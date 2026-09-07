# 100 — Named Stock Watchlists

Built and verified live 2026-09-01. Module `watchlists.js`, page
`public/watchlists.html`, tests `test/watchlists.test.js` (47 assertions).

Grades: **[VERIFIED]** ran it and read the output · **[MEASURED]** a number from
a command · **[OPINION]** judgement. Never merged.

---

## 1. WHAT WAS ASKED, AND WHAT IT MEANS

Several watchlists, each with a name the user chooses, holding stocks, checked
against the ProPicks export. Three requirements, and the third is the one that
shapes the design: **the lists are typed by a person**.

Nothing else under `data/` is. Chain snapshots come from the feed, candles from
the archive, backtest ledgers from a script — every one of them can be rebuilt if
the file is lost. A watchlist cannot be rebuilt from anything. That single
difference drives every decision below, and it is the reason this document exists
separately from the feature itself.

---

## 2. THE DECISIONS THAT MATTER

### 2.1 A corrupt store is never overwritten

The natural recovery is *"cannot parse it, start fresh"*. It is one line, it
always works, and it silently destroys the only copy of something no process can
rebuild.

`load()` returns `{ ok:false, corrupt:true, reason }` for an unreadable or
unparseable file. `mutate()` — the single path every route goes through — refuses
to write when it sees that flag, and says what it is protecting. The damaged file
is left byte-for-byte as it was, so the symbols inside it can still be recovered
by hand. [VERIFIED — asserted in the suite by writing a truncated file, attempting
a create, and comparing the file's contents before and after]

### 2.2 Absent is not the same as unreadable

A file that was never created is the correct state on first run and yields an
empty store. A file that exists and cannot be read is **unknown**, and unknown is
not empty. Collapsing the two would make a permissions error look like a fresh
install. [VERIFIED]

### 2.3 Names are unique case-insensitively

"Banks" and "banks" are the same list to a person reading a dropdown, and picking
the wrong one produces no error — just the wrong stocks. Refused at create and at
rename. A list may keep its own name on rename; it does not collide with itself.

### 2.4 Adding a symbol twice is not an error

It is what a person does when they forget it is already there. The call succeeds
and the list is unchanged. A red banner for "this is already true" trains people
to ignore banners.

### 2.5 An unknown symbol is refused

Symbols are checked against the 5,798-name stock universe. [MEASURED] A typo
stored silently becomes a row that never resolves — and on screen that is
indistinguishable from a stock whose data is merely missing, forever.

### 2.6 The writes are gated, and that was a choice against convenience

The first implementation put the four mutating routes on the route-guard
allowlist with written reasons. `test/route-guard-install.test.js` failed, and
its message was the argument: *"a change to what may be reached WITHOUT A
CREDENTIAL … is argued for in the commit that makes it — not fixed by updating
this list."*

The allowlist entries were removed rather than the test updated. The guard gates
by shape, so the routes are now gated automatically with no per-route code.

**The cost is real and should be stated:** `CONTROL_TOKEN` is blank, so gated
routes are loopback-only, so **a phone cannot edit a watchlist**. From the browser
on the server's own machine the calls are loopback and pass. [VERIFIED]
Widening what is reachable without a credential to save a click is the trade that
leaves a hole nobody remembers making. If phone editing is wanted, the fix is to
set `CONTROL_TOKEN` — a deliberate decision, not a silent exemption.

### 2.7 Persistence defers to `safe-write.js`

The first version hand-rolled a temp-file-then-rename. `test/perf-budget.test.js`
caught it: a ratchet counts raw `writeFileSync` calls in production code and may
only go down. The investigation found `safe-write.js` already existed and does it
properly — temp file, fsync, rename, directory fsync, and a backup of the previous
contents. The hand-rolled version was a worse copy of a module already in the
repository. [VERIFIED — ratchet back to 10]

---

## 3. THE UI DISTINCTION THAT WAS INITIALLY WRONG

The first version of the page reported an HTTP **404** as *"Watchlists could not
be read"*. That is the same merging error this project keeps finding elsewhere:

| what happened | what it means | the fix |
|---|---|---|
| 404 | the running process is older than the code on disk; the route does not exist | restart the server |
| 500 + `corrupt` | the store on disk cannot be parsed | repair or move the file |
| 200 with `lists: []` | there are genuinely no watchlists yet | create one |

Reporting the first as the second sends someone to repair a file that is
perfectly fine. The page now separates all three, and the 404 message says
plainly: *"Nothing is wrong with your data."*

The symbol table keeps three states apart for the same reason: **in ProPicks** ·
**no ProPicks row** · **lookup did not answer**. A symbol with no row is never
rendered blank, because blank is indistinguishable from zero.

---

## 4. THE API

| method | route | note |
|---|---|---|
| GET | `/api/watchlists` | returns lists plus the limits |
| POST | `/api/watchlists` | `{name}` |
| PATCH | `/api/watchlists/:id` | `{name}` |
| DELETE | `/api/watchlists/:id` | |
| POST | `/api/watchlists/:id/symbols` | `{symbol}` |
| DELETE | `/api/watchlists/:id/symbols/:symbol` | |
| GET | `/api/propicks/rows?symbols=A,B` | batch, so a page makes one call, not one per row |
| GET | `/api/watchlists/quotes?symbols=A,B` | batch live quotes; see §4.1 |

### 4.1 The quote route, and the three things it refuses to do

Yahoo's `quote()` takes an array, so N symbols cost one request, not N.

1. **It never returns 0 for a symbol it could not price.** A zero renders as a
   number and reads as "this stock is worth nothing". Missing comes back
   `ok:false` with a reason, and the page prints the reason.
2. **It never presents a stale price as a live one.** `marketState` is passed
   through, and the page prints **live** only when it is `REGULAR` — otherwise
   **last close**. Showing Friday's number as if it were ticking on a Sunday is
   the classic version of this lie.
3. **It never hides a partial answer.** `asked` and `answered` are both reported,
   so a batch that dropped half the list is visible instead of looking like a
   shorter watchlist. [VERIFIED — `asked=4, answered=3` with `NOTREAL` carrying
   *"no quote returned for this symbol"*]

Yahoo's own words for market state (`REGULAR`, `PREPRE`, `POSTPOST`) are mapped
to English on the page. Passing vendor jargon to the screen looks like precision
and is just laziness; anything unrecognised falls back to the honest "closed".

Note the plural. `/api/watchlist` (singular) already existed and is an
option-chain strike view for a single instrument — a different thing entirely.
Two routes one character apart is not ideal; renaming the older one would break
the pages that call it, and that is the worse trade.

Refusals answer **400 with a reason**. A corrupt store answers **500**, because it
is not the caller's fault and retrying will not fix it.

Limits: 50 lists, 250 symbols per list, 40-character names. [OPINION] Generous on
purpose — a limit a real user hits is a bug, not a safeguard.

---

## 5. VERIFICATION

- **Full suite 111/111.** [VERIFIED]
- **Live, against the running server** [VERIFIED]:
  - `GET /api/watchlists` → 200
  - create "ITC picks" → 200
  - add `itc` → stored as `ITC` (trimmed, upper-cased)
  - add `NOTAREALSYM` → **400**, *"NOTAREALSYM is not in the stock universe"*
  - create `itc PICKS` → **400**, *"a watchlist named 'itc PICKS' already exists"*
  - `data/stock-watchlists.json` written and read back correctly
  - `/api/propicks/rows?symbols=ITC,EMIL` → ITC `ok:false` with a reason, EMIL
    `ok:true` with its name
- **The page does not scroll.** [MEASURED] `tools/ui-measure.js scroll
  watchlists.html` at 2560×1330 reports `V-scroll none, H-scroll none` — measured
  by *attempting* to scroll, not by trusting `scrollHeight`.
- **Wiring is asserted in the suite**: all six routes are registered, and none
  appears in the route-guard allowlist.

---

## 6. WHAT THIS DOES NOT DO

- No P&L. There is no position behind a watchlist row, so there is nothing to
  profit from — the page shows price and day change, not gain.
- No auto-refresh. Quotes are fetched when a list is opened and on Reload. A
  polling cadence is a real decision — how often, whether to poll with the market
  shut, what to do when a batch fails — and none of it has been designed.
  **[OPINION]** worth doing, but deliberately, not as a `setInterval` bolted on.
- No import or export. A list is created by typing.
- No ordering or drag-to-reorder; symbols sit in the order they were added.
- No sharing between users — the store is a single file on this machine.
