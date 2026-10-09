# 203 — Blast Watch strike ladder: re-centred every session, rolled after every expiry

Date: 2026-10-09. Module: `blast-ladder.js` (new), wired into `ema-cross.js` (contract list builder),
`blast-watch.js` (status only). Tests: `test/blast-watch-ladder.test.js` (34 assertions). Nothing already recorded
was changed.

## 1. Problem (measured)

Blast Watch records every minute of every contract that `ema-cross.js` prices: 213 stocks (`S:<SYM>`) and 2,982
stock options (`<SYM>|<CE|PE>|<strike>|<expiry>`) to `data/blast-watch/min/<day>.jsonl.gz`. That contract list is
`config/ema-cross-watchlist.json`, built **once** from the 2026-10-01 close (ATM ±3 strikes, October expiry
2026-10-27). Two consequences, both from docs/201 §6:

1. **The ladder never re-centred.** A stock that drifted or gapped had no at-the-money contract recorded. The
   opening-drive forward test dropped 9 of 46 signals for exactly that (`strikeNotRecorded`), and the drop hits the
   biggest movers.
2. **After 2026-10-27 every recorded contract would be dead.** `expiry-roll.js` already existed and rolls the file on
   the expiry evening from the NSE bhavcopy, but only re-centres once a month.

Coverage, re-measured from the recorded minutes (Verified — `data/blast-watch/min`, Dhan contract master on disk):

| Session | 09:45 ATM inside the fixed 10-01 ladder | inside a ladder re-centred on the previous recorded close |
|---|---|---|
| 2026-10-06 | 199 / 213 | **210 / 213** |
| 2026-10-08 | 187 / 213 | **195 / 213** (the previous recorded close is 10-06: 10-07 was not recorded) |

What re-centring on the previous close does **not** fix: a stock that moves more than 3 strikes between the close
and 09:45 (10-06: TRENT +9.7 %, KOTAKBANK +4.2 %; 10-08: LICHSGFIN +8.0 %, ADANIENT −6.8 % on a 2-session-old close),
and the rare stock whose nearest listed strike is off its main step (HDFCAMC 2350, SRF 2450 on a 20-step ladder).

## 2. The rule (as built)

| Part | Rule |
|---|---|
| Session | The list is built **for** the next session: today if before 15:30 on a trading day, else the next trading day. |
| When | (a) at the start of every session — `ema-cross` calls `ensure()` before it reads the file (08:00, or on boot); (b) in the evening — `ema-cross`'s 15:40 history pass calls it, so the next session's new contracts are read that night with everything else. Retried every 5 min until done. |
| Never during a session | If the target session is today, it is past 09:15, and Blast Watch has already written a minute today, the list in use is kept until the session is over. A key set never changes mid-session. |
| Price | The stock's last price **before** the target session: the newer of (a) the last minute in the latest Blast Watch file (`S:<SYM>`, every gzip member, every keys header) and (b) `ema-cross`'s own live price (when the bot ran through the close). **No broker call.** No price → the stock keeps its strikes (same expiry) or is reported (new expiry). |
| Expiry | Nearest listed expiry with ≥ `minSessionsLeft` sessions left. **Default 0: the expiring month is kept through its expiry day**; the first session after an expiry gets the next month (§3). |
| Strikes | ATM ±3 on the stock's main strike step — `expiry-roll.js`'s `pickStrikes()` (the rule that reproduced the hand-built list 210/210), over the strikes listed in Dhan's contract master on disk (`dhan-contracts.js`, a public file, no token). **NSE rows only** (§4). Every contract therefore resolves. |
| Carry | A contract that BTST picked for the target session (`data/btst/picks-<day>.json`, `exitDay` = target) stays listed even if it left ATM ±3, so its next-morning outcome can still be priced. |
| Expiry evening | 15:30–21:00 on an expiry day the roll is left to `expiry-roll.js` (NSE bhavcopy at 17:30, also adds stocks newly put in F&O). The ladder re-centres right after it; after 21:00 it rolls by itself (contract master + last price) if expiry-roll did not. |
| Refused (old list kept) | No contract master; no listed expiry; > 21 stocks unplaced; > 3,600 contracts. The reason shows in `ema-cross`'s notes and `/api/orb-scanner/ema-cross` → `ladder`. |
| Output | `config/ema-cross-watchlist.json`, same shape, same lists/stocks/order, plus a `ladder` block (`for`, `at`, `n`, `priceFile`, counts). Written whole (tmp + rename). Every built list is kept in `data/blast-watch/ladder/<session>.json` with each stock's price and source; the first non-ladder file it replaces is kept as `data/blast-watch/ladder/original-<builtAt>-<expiry>.json`. Nothing is deleted. |

Dry run on a copy of the real list (Verified, 2026-10-09 08:00, record of 10-08): 189 of 213 stocks move, 992 new
contracts / 986 dropped, 2,988 contracts (3 BTST carries), 0 skipped, 0.36 s. Session-to-session churn, measured on
the recorded closes: 10-05→10-06 135 stocks / 470 new contracts; 10-06→10-08 (two sessions, a falling day)
191 stocks / 1,130 new contracts. A simulated 10-28 roll: November 2026-11-23, 2,968 contracts, 1 stock unplaced
(BAJAJHLDNG has no November contract in the 2026-10-05 master).

## 3. Why the expiring month is kept, not both months

The request was "nearest expiry with ≥ 2 sessions left, and keep the expiring month on its last 2 days if other
studies need expiry-day data". They do:

- Blast Watch exists to record the expiry week (63 % of all 5x and 81 % of all 26x came in the last 5 sessions,
  `bt-big-multiplier.js`); master-task "hour table" needs at least one recorded stock expiry day.
- `alerts-prob.js` stock buckets "sessions to expiry 0" and "1" are fed **only** by these minutes (docs/200 §4: the
  stock side has no expiry-week session yet).

Recording both months for those 2 sessions was not done (Measured / Opinion):

- **Feed slots.** Dhan's WebSocket takes 5,000 ids per connection and its wanted-set is never shrunk. At 08:27 on
  10-09 other modules already held 645; ema-cross adds 3,195. A second month (+2,982) would push about 1,800 ids to
  REST quotes — extra broker calls, which this change must not add.
- **Shared item list.** `ema-cross` items are read by the writer-trap rule (biggest-OI CE/PE wall per stock),
  ema-x (ATM pick among the stock's strikes), stock-alert contract counts, BTST and opt-watch. Two expiries per stock
  would silently mix months in all of them.

The literal rule is one option away: `create({ options: { minSessionsLeft: 2 } })` rolls on the day before expiry
(tested), at the cost of the expiry-day stock minutes. Index options are untouched: they are recorded from the chain
poll in `data/opt-candles` with their weekly expiries as before; the ladder has no index in it.

## 4. Found while building it

- **BSE stock options in the master.** Dhan's master lists BSE stock options too (RELIANCE/HDFCBANK: 29-10, 26-11,
  31-12, other strikes). Without an NSE filter the dry run rolled to **2026-10-29** (BSE won the expiry vote). Fixed
  (`exchange === 'NSE'`) and tested. `expiry-roll.js`'s own fallback path (`hist.expiries`) has the same exposure; it
  only runs when the bhavcopy is missing after 21:00 — not changed here (not this feature).
- **The contract master is not refreshed by the bot.** The file on disk is from 2026-10-05 (95 h old on 10-09). NSE
  adds strikes when a stock runs; a stale master can leave a big mover's ladder short at one end (reported as `edge`
  in the session log). `preflight-registry` refreshes it on request; a daily refresh is a separate decision.

## 5. Key-header compatibility

Key format is unchanged (`S:<SYM>`, `<SYM>|<CE|PE>|<strike>|<expiry>`). The key set changes only between sessions,
so each day file normally has one header. A restart already writes a second header (Blast Watch starts a new
`{keys, o, at}` line whenever the key signature differs from the last one it wrote — unchanged code). All readers
already map by the latest header, verified by test on a two-header file:

| Reader | Result on a two-header day |
|---|---|
| `blast-watch.js` `summarise()` | counts contracts from both headers |
| `tools/opening-drive-forward.js` `parseRecording()` | per-header index; a dropped key ends, a new key starts, a kept key runs on |
| `alerts-engine.js` `readStockMinutes()` (incremental) | prices land under the right key on each side; coverage on the current keys |
| `alerts-prob.js` `build()` | reads it without error |
| `blast-ladder.js` `lastStockPrices()` | newest price per stock across headers |

No reader needed a change. Blast Watch's `/api/blast-watch` status now also shows `ladder` (session, expiry,
basis) and `keyHeadersToday`.

## 6. Costs and risks (honest list)

- **Broker calls.** Quote load unchanged (same ~2,982 contracts). History reads: each new contract is read once
  (3 sessions of 1-minute candles) in the evening pass through the existing paced Dhan/Upstox lanes — measured churn
  470–1,130 contracts a session, about 8–19 minutes of the night. The first build replaces ~990 contracts.
- **Dhan feed wanted-set never shrinks** (`dhan-tick-feed.js`, not changed): every session adds the day's new ids.
  With the owner's daily restart after 15:35 this resets; a bot left up for several sessions could reach the 5,000
  limit and push the overflow to REST (≤ once a minute per id). Watch `/api/orb-scanner/ema-cross` → `feed.overLimit`.
- **The config file changes every session** (git will show `config/ema-cross-watchlist.json` modified). Every
  version is in `data/blast-watch/ladder/`.
- **Big gaps are still missed** (§1). Widening to ±3 around the pre-open price would need a quote before 09:15 and an
  ema-cross reload at 09:08 — not done (it adds a broker call and a re-warm inside the opening minutes).
- **First live run.** The running bot uses the old code until the owner's restart after 15:35 on 2026-10-09; that
  restart builds the list for Monday 2026-10-12 from the 10-09 record, and the evening pass reads the new contracts.

## 7. How to check it

- `/api/orb-scanner/ema-cross` → `ladder.file.for` = the next session; `notes` has "strike ladder re-centred …".
- `data/blast-watch/ladder/<session>.json` → `changes`, `prices` (with source), `skipped`, `edge`, `carried`.
- `/api/blast-watch` → `status.ladder`, `status.keyHeadersToday` (1 on a normal day).
- `node test/blast-watch-ladder.test.js`.
