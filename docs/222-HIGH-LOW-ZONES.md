# 222 — High-Low zones: level map, confirmation, and a 12-month real-premium backtest

Date: 2026-10-10 (method §2 written ~21:28 IST, BEFORE the full run; only a 2-underlying smoke run for bugs had been seen, and no rule was changed after it) · Spec: the owner's high-low prompt steps
2B-2D + 3 (step 1 = `reports/high-low-audit-2026-10-09.md`), PROMPT-OPTION-SYSTEM.md §4 Phase 4 / §10, docs/218.
Paper / research only: no order code, no live path touched, no route mounted, no page, nothing committed. No Dhan
call (every series was already in `bt-data/phase4/cache`). The live bot was not stopped or restarted.

Evidence grades: **Measured** = computed here from recorded data; **Quoted** = a number stored by an earlier study;
**Estimated** = an inference stated with its reason; **Unknown**.

## 1. What was built

| File | What |
|---|---|
| `highlow-zones.js` | the rule (pure functions, no I/O except reading its config): level map, zone merge + strength, confirmation sequence on closed 5-min candles, zone-broken rule, score 1-10 ±, gates, Side |
| `config/highlow.json` | the owner's defaults (zone_merge_atr 0.25, wick_min_pct 50, vol_x 1.2, min_zone_strength 3, …), validated: unknown key → error |
| `bt-highlow.js` | the 12-month backtest — REUSES `bt-phase4-data.js`, `bt-phase4-sim.js`, `bt-phase4.js`, `bt-phase4-run.js` |
| `test/highlow-zones.test.js` | config, levels, zone merge, strength cap, confirmation sequence, zone-broken rule, gates / Side, no-look-ahead poison test |

**Config placement.** The owner asked for a `highlow` section. `config/option-system.json` is validated by
`option-config.js`, which refuses unknown keys (by design, PROMPT-OPTION-SYSTEM §10). The defaults therefore live in
`config/highlow.json` with the same rule (unknown key → error, every key required, ranges checked). **Moving them into
option-system.json needs the owner** (it changes the §10 schema). Every other number — session times, gates,
option_trade, writing.* thresholds, ema.min_gap_atr — is read from option-system.json, not repeated.

### 1a. Level map (2B) — every level known at time T, nothing after T

| Level | Rule | Missing when |
|---|---|---|
| PDH / PDL | previous session high / low (stocks: NSE bhav-equity, corporate actions adjusted; indices: their 1-min file) | — |
| PWH / PWL | previous calendar week (Mon-Sun) high / low | no session that week |
| ORBH / ORBL | today's 1-min bars 09:15, 09:16, 09:17 (`orb_start` ≤ m < `orb_end`); known from 09:18; a missing minute → null | before 09:18 |
| VWAP_UP / VWAP_DN | session VWAP (hlc3, volume weighted) ± `vwap_band_sd` (2) σ, 1-min bars closed by T (iv-oi-ema `vwapBands`) | **indices: no volume → never** |
| CPR_TC / CPR_BC | previous session: P = (H+L+C)/3, BC = (H+L)/2, TC = 2P − BC (ordered) | — |
| CE_WALL / PE_WALL | biggest CE OI strike above spot / PE OI strike below spot — iv-oi-ema `wallsOf` (the live rule) on the candle ending at T; stocks: + the previous session's end-of-day OI (NSE bhav) for strikes not fetched | no OI |
| MAX_CW / MAX_PW | strike with the most CE / PE OI ADDED since its first candle today while its premium fell — writing-flow `classify` (live) = CW / PW, ≥ 1 lot of OI | no writing yet today |

Zones: levels sorted by price; a level joins the open zone while it is ≤ `zone_merge_atr` (0.25) × daily ATR(14)
above the zone's FIRST level (anchor rule — no chaining). Strength = number of levels in the zone, capped at 10.

### 1b. Entry confirmation (2C) — closed 5-min candles only

1. **Touch (candle A).** The previous candle closed outside the zone — above it → LOW zone (support), below → HIGH zone
   (resistance) — and A's low (high) reaches the zone. The zone is the one known at A's START. Strength ≥
   `min_zone_strength` (3). If several zones qualify for one role, the strongest (then the nearest) is taken.
2. **Rejection.** A does not close through the zone and its lower wick (LOW) / upper wick (HIGH) ≥ `wick_min_pct`
   (50) % of its range.
3. **Close back away (candle B).** B closes above max(zone top, A close) for a LOW zone (mirror for HIGH).
4. **Volume.** A's volume ≥ `vol_x` (1.2) × the average of the 20 candles before it. Indices have no volume → null.
5. **Writers adding** at the strike nearest the zone, over the 15 minutes ending at B's close: PUT writing at a LOW zone
   / CALL writing at a HIGH zone, writing-flow `classify` with option-system writing.* (OI ≥ +2 %, premium not up
   ≥ 1 %) and ≥ 1 lot of OI change. No OI candle for that strike at both ends → null.
6. **Market.** NIFTY (an index: itself) 15-min EMA 9/21 NOT trending hard against — reversal-engine `marketState`
   (the live rule: |gap| ≥ ema.min_gap_atr × ATR15 and the fast EMA still moving that way). Sector: no sector index
   series is held → not used.

A null check (no data) does not block (`missing_data_blocks` false) — it is counted and reported. A FALSE check blocks.
**Zone broken:** A or B closes THROUGH the zone (LOW: below its low; HIGH: above its high) → "Zone broken — writers
covering" when PSC / CSC at that strike, else "Zone broken — closed through"; no trade from that price range for the
rest of the day. One trade per zone per day.

### 1c. Score and Side (2D)

Score raw = strength 2 (1 at strength 3-4, 2 at ≥ 5) + rejection 1 + close-away 2 + volume 1 + writers 2 + market 1
+ room 1 = 10 → shown 1-10, + for CALL, − for PUT. Side = CALL (LOW zone) / PUT (HIGH zone) only when the
confirmation holds AND every gate passes, else WAIT with the reasons. Gates = the live iv-oi-ema gates (expected move
≥ breakeven, no new buys after 14:00 unless score 10, IV TOO HIGH, spread ≤ 2.5 %, option volume ≥ 500 contracts,
F&O ban, entry window 09:30-14:45, expiry > 2 sessions, event day) + **room to the next zone** (any strength) ≥ 1.5 ×
the spot move needed for +60 % (0.6 × premium ÷ |delta|). A missing input fails its gate (fail closed, as live).
Options only: CE at a LOW zone, PE at a HIGH zone; ATM (decision) + OTM1 (breakdown).

## 2. Pre-registered backtest method (frozen before the run)

| item | rule |
|---|---|
| data | `bt-data/phase4/cache` only (docs/218 §3): spot 1-min, Dhan rollingoption 5-min option candles with OI / IV / volume. **0 Dhan calls.** |
| window | simulated 2026-04-10 → 2026-10-09 = the three out-of-sample test folds of docs/218 (train 6 / test 2, rolled ×3: 04-10..06-09, 06-10..08-09, 08-10..10-09). No parameter is fitted, so the train months only define the folds; **every number reported is out-of-sample**. |
| coverage | the docs/218 rule over 2026-03-10 → 2026-10-09: < 80 % covered sessions → excluded |
| simulator | `bt-phase4-sim.js` unchanged: entry = the candle after B, fill = B's option close + half the measured spread + 2 ticks; lots for ₹25,000 (0 lots → skipped, counted); SL −30 %; 50 % at +40 %; rest at +60 % or trail (5-min close vs EMA21 or Supertrend(10,3) flip, after the partial); square-off 15:15; SL first inside a candle; costs = charges.js |
| families | **HL** (decision): confirmation + every gate → ATM leg. **HL-OTM1**: breakdown. **HLC** (context, never a decision): every confirmed signal inside 09:30-14:45, gates not applied. |
| B0 | per family trade: 20 seeded coin flips of the side (seed 222, FNV-1a of family·symbol·day·minute·strike, mulberry32), same entry candle and moneyness, same simulator |
| decision | **PAPER ON** = HL OOS PF after costs ≥ 1.3 AND n ≥ 30 AND beats B0 (PF higher AND ₹/trade higher) AND ≥ 30 distinct underlying-days; else **INFO ONLY** |
| report | n, win % (Wilson 95 %), avg R, PF after costs, ₹/trade, vs B0, max drawdown; by zone strength, level type (a trade counts under every type in its zone), time of day, stock vs index, side, writers confirmed vs null, days to expiry, fold |
| deviations kept from docs/218 | no historical bid/ask (modelled spread); no historical ban list (no stock banned); news null; stocks have strikes ATM-3 … ATM+3 only; IV history from 2026-03-10 for stocks |

## 3. Results — out of sample only (2026-04-10 → 2026-10-09), ₹25,000 per trade, after costs

Run 2026-10-10 21:30-21:37 IST, 205 of 218 underlyings included (the same 13 excluded as docs/218), 0 errors,
0 Dhan calls. Result file `bt-data/highlow/result-2026-10-10.json`, every trade in `bt-data/highlow/trades_2026-10-10.csv`.
All numbers **Measured**.

| Family | n | Underlying-days | Win % (Wilson 95 %) | Avg R | ₹/trade | PF after costs | B0 PF / ₹ | Max DD ₹ | Close-only PF | Decision |
|---|---|---|---|---|---|---|---|---|---|---|
| **HL** (confirmed + every gate) | **0** | 0 | — | — | — | — | — | — | — | **INFO ONLY** (n 0 < 30) |
| HL-OTM1 | 0 | — | — | — | — | — | — | — | — | breakdown |
| HLC (context: confirmed, no gates) | 720 | 713 | 35.7 (32.3-39.3) | −0.213 | −1,323 | **0.579** | 0.570 / −1,353 | 10,42,841 | 0.554 | not a decision |
| HLC-OTM1 | 724 | 717 | 34.4 (31.0-37.9) | −0.293 | −1,896 | 0.484 | 0.441 / −2,112 | 14,48,917 | 0.427 | breakdown |

Walk-forward folds (HLC): PF 0.43 (n 258) / 0.75 (n 243) / 0.61 (n 219). Without trades that needed a
Black-Scholes-filled candle: HLC n 603, PF 0.68. HLC trades skipped: 151 (0 lots for ₹25,000, or the signal candle
had no volume).

**Decision: INFO ONLY.** No confirmed signal passed every gate, so the decision family has no trade. The context
family shows why that does not hide an edge: the confirmed zone signals, traded without any gate, are PF 0.58 —
**the same as a coin flip for the side (B0 PF 0.57)**. The zones do not tell the direction better than luck, and an
option buyer loses ~₹1,300 a trade on them after spread, ticks and charges.

### 3a. The funnel (Measured, all OOS sessions)

| Stage | Count |
|---|---|
| sequences that failed at candle B — no close back away | 25,334 |
| … volume < 1.2× avg20 | 13,897 |
| … writers not adding at the zone strike | 5,104 |
| … NIFTY trending hard against | 449 |
| zones broken (A or B closed through) | 6,538 — of them "writers covering" 1,062 |
| **confirmed signals** | **1,180** (stocks 1,052, indices 128) |
| … WAIT because room to the next zone < 1.5 × needed move | 1,114 (94 %) |
| … expected move < breakeven | 1,077 (91 %) |
| … option volume < 500 contracts | 679 |
| … outside 09:30-14:45 / after 14:00 / IV TOO HIGH / spread / expiry ≤ 2 / event day | 253 / 217 / 232 / 214 / 205 / 50 |
| **Side CALL / PUT** | **0** |

The two gates that stop everything look structural, not a matter of tuning (Estimated — the distance to the next
zone was not stored per signal): with 14 level types the NEXT zone usually sits close to spot, nearer than 1.5 × the
move needed for +60 %, and on a 5-min bounce the remaining expected move of the day is smaller than premium ÷ delta.
The same expected-move gate blocked F1 in docs/218.

### 3b. Breakdowns of the context family HLC (OOS, ATM)

| Zone strength | n | Win % | Avg R | ₹/trade | PF |
|---|---|---|---|---|---|
| 3 | 361 | 35.5 | −0.246 | −1,578 | 0.53 |
| 4 | 235 | 36.2 | −0.191 | −1,217 | 0.60 |
| 5 | 85 | 38.8 | −0.143 | −707 | 0.73 |
| 6+ | 39 | 28.2 | −0.192 | −948 | 0.70 |

Stronger zones lose less, but no bucket is near 1.0 and the top bucket has 39 trades.

| Time of day | n | Win % | PF | | Stock vs index | n | Win % | PF |
|---|---|---|---|---|---|---|---|---|
| 09:30-11:00 | 445 | 36.0 | 0.57 | | stock | 621 | 34.8 | 0.57 |
| 11:00-13:00 | 140 | 32.1 | 0.57 | | index | 99 | 41.4 | 0.66 |
| 13:00-14:45 | 135 | 38.5 | 0.63 | | | | | |

| Side | n | Win % | PF | | Writers | n | Win % | PF |
|---|---|---|---|---|---|---|---|---|
| CALL at LOW zone | 346 | 32.9 | 0.55 | | adding (confirmed) | 435 | 37.2 | 0.65 |
| PUT at HIGH zone | 374 | 38.2 | 0.60 | | null (no OI at strike) | 285 | 33.3 | 0.49 |

| Days to expiry | n | PF | | Index | n | Win % | PF |
|---|---|---|---|---|---|---|---|
| 0-1 | 98 | 0.34 | | NIFTY | 32 | 31.3 | 0.46 |
| 2-3 | 115 | 0.80 | | BANKNIFTY | 9 | 44.4 | 0.11 |
| 4-7 | 181 | 0.62 | | FINNIFTY | 15 | 40.0 | 0.98 |
| 8+ | 326 | 0.63 | | MIDCPNIFTY | 16 | 37.5 | 0.32 |
| | | | | SENSEX | 27 | 55.6 | 1.40 |

Level type (a trade counts under every type in its zone, so rows overlap):

| Type | n | Win % | PF | | Type | n | Win % | PF |
|---|---|---|---|---|---|---|---|---|
| PDH | 174 | 36.2 | 0.61 | | CPR_TC | 265 | 34.3 | 0.52 |
| PDL | 178 | 32.6 | 0.53 | | CPR_BC | 266 | 33.8 | 0.52 |
| PWH | 79 | 36.7 | 0.83 | | CE_WALL | 61 | 47.5 | 1.13 |
| PWL | 93 | 35.5 | 0.68 | | PE_WALL | 76 | 31.6 | 0.46 |
| ORBH | 353 | 36.3 | 0.61 | | MAX_CW | 153 | 40.5 | 0.75 |
| ORBL | 295 | 31.9 | 0.50 | | MAX_PW | 152 | 39.5 | 0.59 |
| VWAP_UP | 290 | 36.6 | 0.61 | | VWAP_DN | 252 | 35.3 | 0.62 |

**Subgroups that are NOT edges (recorded so nobody rediscovers them):** SENSEX PF 1.40 (n 27) and zones containing
the CE wall PF 1.13 (n 61) were found after seeing the results, are below n 30 or barely above it, are two of ~40
buckets looked at, and neither reaches 1.3. Testing them needs fresh data (forward paper), never this sample.

### 3c. Data availability — writers at the zone strike (asked by the owner)

| Set | Confirmed signals | Writers check had OI | Writers null |
|---|---|---|---|
| stocks | 1,052 | 544 (52 %) | 508 (48 %) |
| indices | 128 | 118 (92 %) | 10 (8 %) |
| fold 1 (04-10..06-09) / 2 / 3 | 472 / 391 / 317 | 59 % / 50 % / 60 % | |

Why: stocks are served ATM-3 … ATM+3 only and the PE leg was fetched ATM-1 … ATM+3, so a LOW zone more than one strike
below ATM has no put OI series; indices hold ATM ± 10. 11 stocks never had it on a signal (ADANIENSOL, ALKEM, CDSL,
NMDC, OIL, PAGEIND, PETRONET, PFC, PNB, PNBHOUSING, UNOMINDA). Volume: null for every index signal (no index volume).
Market: null for 116 stock signals (NIFTY 15-min warming up / missing that day). OI per strike (rollingoption) exists
for every OOS session of every included underlying; the bot's own writing-flow recordings exist only for the last
weeks and were not needed.

## 4. Old rule vs new rule

| | Old buy-low engine — paper (audit 2026-10-09) | Old buy-low — backtest (docs/123) | New HL (decision) | New HLC (context) |
|---|---|---|---|---|
| What "low" means | lowest of the last 30 polls (≈ 2.5 min) | lowest of the last 30 min | a zone of ≥ 3 levels (PDH/PDL, PWH/PWL, ORB, VWAP ± 2σ, CPR, OI walls, max writing) | same |
| Confirmation | next poll higher | next minute higher | rejection wick ≥ 50 % + close back away + volume + writers + market | same |
| Prices | live NIFTY chain | 1-min option archive, no spread | real 5-min premiums + measured spread + 2 ticks | same |
| n | 44 | 5,681 | **0** | 720 |
| Win % | 20.5 | 34.8 | — | 35.7 (32.3-39.3) |
| PF after costs | 0.21 | 0.92 | — | 0.58 (B0 0.57) |
| ₹ / trade | −1,449.6 (1 NIFTY lot) | −36.4 (1 lot) | — | −1,323 (₹25,000) |

₹ per trade is not comparable across columns (sizes differ); PF is. The new rule is far more selective and better
defined, but it is not better than luck either. Every "buy the low" variant tested so far (docs/095, 123, 211, the
audit, and this) fails.

## 5. Deviations and limits (all stated)

1. No historical bid / ask: spread modelled from measured spreads (docs/218 §2).
2. No historical F&O ban list → no stock treated as banned. News: not used.
3. Sector filter not used (no sector index series held). NIFTY's own 15-min used for NIFTY.
4. Writers check null for 48 % of stock signals (strike band, §3c); a null did not block (`missing_data_blocks` false).
   The writers-confirmed subgroup is PF 0.65 — the null rule does not change the verdict.
5. Index volume does not exist → the volume step is null for every index signal.
6. IV history: stocks from 2026-03-10 only, so the IV percentile part of IV TOO HIGH was "history short" in fold 1.
7. Train months were not simulated: nothing is fitted (§2). The walk-forward is the three OOS folds.
8. One trade per zone per day; if several zones qualify on one candle, the strongest is taken (a definition of this
   module, not of the spec).

## 6. What a live mount would need (hand-over, not done here)

`highlow-zones.js` exports `zonesAt(inp, T, cfg, ocfg)` (the zone map — what a page draws), `scanDay(inp, cfg, ocfg)`
(events: signal / failed / broken with every check) and `decide(signal, optionContext, cfg, ocfg)` (score ±, Side,
gates). A live mount needs: today's 1-min bars, prior daily bars, the 5-min option legs with OI (the bot's chain
captures), the previous session's OI, the lot, and NIFTY 15-min bars. Suggested routes (S1 mounts in server.js, S2
builds the page): `GET /api/highlow/zones?sym=` → `zonesAt`, `GET /api/highlow/events?sym=&day=` → `scanDay` + `decide`.
The page must show the verdict "INFO ONLY — backtest PF 0.58 = luck (B0 0.57)" beside every zone signal.

## 7. Files and tests

New: `highlow-zones.js`, `config/highlow.json`, `bt-highlow.js`, `test/highlow-zones.test.js` (51 assertions),
`bt-data/highlow/` (out/, result, trades CSV, run log), `reports/highlow-charts/HL-equity.svg` + `HLC-equity.svg`,
`reports/high-low-2026-10-10.md` (Gujarati). Edited: `test/ema-scanner.test.js` (SITES + `'bt-highlow.js': 1`, the
scanner's dependency guard; backup `backups/highlow_2026-10-10/test/`). Not touched: server.js, public/*,
option-system.json, PROGRESS-S1.md, WORKLOCK.md.

Re-run (0 Dhan calls): `node bt-highlow.js run --force && node bt-highlow.js report`.

## 8. Live API — GET /api/highlow/zones (T43, 2026-10-12)

Read only, INFO ONLY, 0 broker calls, writes nothing. Files: `highlow-data.js` (point-in-time inputs from files on
disk), `highlow.mount.js` (route), `test/highlow-api.test.js` (33 assertions: express on an ephemeral port over a
synthetic fixture). `highlow-zones.js` changed twice, both backward compatible (its 51 tests pass): `loadConfig` reads
through safe-write (it enters server.js's require graph, so the perf ratchet would have counted a raw parse), and
`buildLevels` honours an optional `inp.withhold` ({ TYPE: reason }) so a level with an incomplete input is MISSING
instead of computed from stale bars. Restore: `git show e40de0ff:highlow-zones.js`.

`GET /api/highlow/zones?symbol=NIFTY&day=YYYY-MM-DD&at=HH:MM` — day default today (future → 400, holiday → 404);
`at` default 15:30 for a past day / now for today, clamped to the request time and floored to 5 min = `asOf`.
Nothing that closed after asOf is read (POISON test: every bar after 12:00 changed ×1.5 / OI ×3 → the 12:00 answer is
byte-identical).

```
{ ok, info:'INFO_ONLY', verdict:'INFO ONLY — backtest PF 0.58 = luck (random 0.57)', notASignal,
  backtest:{ source, window, decision:'INFO ONLY', gated:{family:'HL', n:0}, ungated:{family:'HLC', n:720, pf:0.58,
             winPct:35.7, rsPerTrade:-1323}, random:{family:'B0', pf:0.57}, reading },
  symbol, day, isIndex, asOf, asOfIst, requestedAt, spot, atrDaily, mergeDist, zonesNote,
  levels:{ PDH|PDL|PWH|PWL|ORBH|ORBL|VWAP_UP|VWAP_DN|CPR_TC|CPR_BC|CE_WALL|PE_WALL|MAX_CW|MAX_PW:
           { price, knownAt, knownAtIst, source } | null },
  missing:[{ type, reason }],
  zones:[{ id, lo, hi, mid, strength, count, types[], levels[{type, price}], position:'above'|'below'|'at',
           minStrengthMet, confirmedAt (≤ asOf), broken:null|{ at, atIst, label, covering }, info:'INFO_ONLY' }],
  broken:[{ at, atIst, role:'LOW'|'HIGH', lo, hi, mid, strength, types, label, covering, info:'INFO_ONLY' }],
  sources:{ spot1m, daily, options, lot, eodOi, market, errors[] }, brokerCalls:0, cached? }
errors: { ok:false, code: BAD_REQUEST 400 | NOT_A_TRADING_DAY 404 | NO_SPOT 404 | SPOT_SCALE_MISMATCH 409 | ERROR 500,
          error, info:'INFO_ONLY', verdict, backtest }
```

No CALL / PUT and no `side` anywhere (asserted). The scanDay "signal" events are dropped; only "broken" marks are kept.
Data (Measured on 2026-10-12): index spot = `bt-data/<idx>-1min.json` (includes today after its 15:52 refresh; no
volume → VWAP missing); stock spot = stock-1min / od-forward-1min / phase4 spot1m (stops 15:14); stock daily = the
last 70 NSE bhav-equity files before the day (corporate-action adjusted like bt-phase4-data) — they END 2026-10-07, so
for stocks PDH/PDL/CPR/PWH/PWL are withheld with the reason until bhav is refreshed; OI levels only where
`bt-data/phase4/cache/ro` holds the day (≤ 2026-10-09) — for later days the four OI levels are missing with that
reason. Fail closed: previous session missing → PDH/PDL/CPR withheld; previous week incomplete → PWH/PWL withheld;
1-min spot vs bhav close or vs the option series' as-traded spot off by > 10 % → 409 SPOT_SCALE_MISMATCH (TRENT
2026-05-15 is caught). Not used here: previous-session bhav OI, the NIFTY market filter, a stock lot (the ≥ 1-lot OI
filter is skipped for stocks) — each stated in `sources`. Cache 60 s (today) / 30 min (past day).

server.js block (coordinator adds it beside the outlook mount; S2 T56 reads it):

```
/* T43 High-Low zones — INFO_ONLY, read-only, 0 broker calls (docs/222 §8) */
try { require('./highlow.mount.js').mount(app); console.log('[highlow] mounted — /api/highlow/zones (INFO_ONLY)'); } catch (e) { console.error('[highlow] mount failed:', e.message); }
```

Follow-up (not done): live OI levels for today from the bot's writing-flow snaps (`data/writing-flow/<day>.jsonl`)
and a bhav-equity refresh job, so today's stock zones are not mostly withheld.

## §T131 — daily NSE bhavcopy job (S1, 2026-10-13 01:0x)

**Problem.** The stock daily levels (PDH/PDL/PWH/PWL/CPR) read `bt-data/bhav-equity/eq-YYYYMMDD.csv.gz`; that store
(and `bt-data/bhav-stocks`) ended 2026-10-07 because `bt-bhav-equity.js` / `bt-bhav-stocks.js` were manual tools. So
`/api/highlow/zones?symbol=RELIANCE&day=2026-10-12` answered "last held 2026-10-07" for every daily level. The F&O
index-option stores were older still: `bt-data/bhav-multi` (idx-) ended 2026-09-24 and `bt-data/bhav` (nifty-) 2026-09-01.

**Done.** `tools/bhav-daily.js` — one command that catches up all four stores from NSE's free public archive:

| store | downloader (unchanged) | files |
|---|---|---|
| eq | bt-bhav-equity.js | bt-data/bhav-equity/eq-YYYYMMDD.csv.gz (CM bhav + MTO delivery + stock-future OI) |
| stk | bt-bhav-stocks.js | bt-data/bhav-stocks/stk-YYYYMMDD.csv.gz (stock options, OI / chg OI / volume) |
| idx | bt-bhav-history.js (BHAV_OUTDIR=bhav-multi, 4 indices) | bt-data/bhav-multi/idx-YYYYMMDD.csv |
| nifty | bt-bhav-history.js (default) | bt-data/bhav/nifty-YYYYMMDD.csv |

- **Holiday-aware:** trading days come from `market-calendar.js` (config/market-holidays.json). Weekends and listed
  holidays are reported `HOLIDAY` and never requested; one child run per missing trading day.
- **Idempotent:** a day whose file exists is never fetched again; running twice is harmless. A hole inside the last 30
  calendar days is retried on every run (not skipped once a later day lands).
- **Polite:** `BHAV_PAUSE_MS=1100` for every child (≥ 1 request/s) + 1.1 s between children; no login, no key.
- **Manifests merged:** the downloaders overwrite their manifest with the one-day run; the job restores the long one
  (range end = last file held, original tally kept, newest run under `lastDailyRun`).
- **Every gap has a reason** in `bt-data/bhav-daily-status.json` + one line per run in `bt-data/logs/bhav-daily.jsonl`:
  `HOLIDAY` (named), `NOT_YET_PUBLISHED` (today; NSE posts in the evening), `MISSING` (a past trading day the archive
  did not serve → exit code 1, the slot reports it).

**Schedule (no new Task Scheduler entry).** S1's 16:00 Mon–Fri slot (TEAM-PROTOCOL §4) runs:

```
node tools/bhav-daily.js
```

At 16:00 today's files are normally not yet published → `NOT_YET_PUBLISHED` (exit 0); the next run fills them. The 21:00
report slot may run the same command so the evening file lands the same day. `--dry` lists what is missing (0 requests);
`--to YYYY-MM-DD` caps the target.

**Catch-up run 2026-10-13 00:5x (Measured):** eq + stk 2026-10-08/09/12 added (213 F&O stocks/day; 13,447 stock-option
rows on 10-12); idx 11 days (09-25 … 10-12); nifty 27 days (09-02 … 10-12); 0 MISSING; ~50 archive requests. A second
run for 10-13 at 00:5x → 4 × `NOT_YET_PUBLISHED`, exit 0. `/api/highlow/zones?symbol=RELIANCE&day=2026-10-13` now reads
"bhav-equity 20260703..20261012, previousSession 2026-10-12" (PDH/PDL/CPR no longer withheld).

**Not done (needs a decision, not a download):** `CE_WALL` / `PE_WALL` / `MAX_CW` / `MAX_PW` still come only from the
Dhan rolling-option cache (`bt-data/phase4/cache/ro`, backtest window). Using the previous session's EOD OI from the
F&O bhav (`stk-*.csv.gz` has per-strike OI) would change what the backtested zone means (§3 measured intraday OI), so it
is a spec change for the owner / a new task, not part of this catch-up. Tests: test/bhav-daily.test.js (24).

## §T237 — the bhav job actually runs every evening (S1, 2026-10-14 23:0x)

**Problem (Measured 10-14 22:3x).** The "16:00 slot command" above was run by nobody: `schtasks` had no bhav job and
no S1 loop ran it, so all four stores ended 2026-10-12. Effects: watchlist-fo `volVsAvg20` / `futOiChgPct` were a 2-day
change (S2 showed "base = bhav 10-12", T240), High-Low PDH/PDL lagged a day.

**Done.**
- Catch-up 23:03 (0 Dhan, NSE public archive, 22 s): eq / stk / idx / nifty each added 2026-10-13 + 2026-10-14,
  0 MISSING, 0 NOT_YET_PUBLISHED (`bt-data/bhav-daily-status.json`, log `tmp/s1-t237-bhav.log`).
- Schedule with NO new Task Scheduler entry: `tools/outlook.bat` (task OUTLOOK-EVENING, 20:00 Sun-Fri) runs
  `node tools\bhav-daily.js` after `outlook.js --job=evening`, only for the `evening` job, output to
  `bt-data/logs/bhav-daily-evening.log`. NSE posts the day's files by ~19:00, so 20:00 normally gets TODAY; a late
  posting is `NOT_YET_PUBLISHED` and the next evening fills it (30-day hole retry). The bat saves outlook.js's exit code
  first and exits with it, so a bhav `MISSING` (exit 1) never turns the outlook job red and NSE never delays the
  outlook edition. Sunday runs ask NSE nothing (weekend = HOLIDAY).
- Simulated in a temp copy (outlook → exit 3, bhav → failing): `evening` rc 3 + bhav line ran; `morning` rc 3, no bhav.

**Live effect, no restart needed.** watchlist-fo caches its bhav reference per session day (`refs(day)`); the 10-15
session recomputes it and reads eq-20261014 → `refs.lastBhav` = eq-20261014.csv.gz, S2's T240 chip turns plain.
The running bot keeps eq-20261012 for the rest of 10-14 only (after the close).

Tests: test/bhav-schedule-t237.test.js (9, failed first), bhav-daily (24), outlook (81), outlook-missed-grade-t164 (14).
