# AMIBROKER-FREE-DATA — free (delayed) data into AmiBroker, without the paid ECG feed

Status: **live after S1's next after-close restart** (mount in server.js is added; the bot currently runs the last
pre-change boot). Written 2026-10-15 by S1 (owner order, `PROMPT-AMIBROKER-FREE-DATA.md`).
Gujarati summary for the owner is at the bottom (§ "માલિકને ગુજરાતી").

## What this is

AmiBroker (version 6.20.1, 32-bit, the modified build in `C:\Program Files (x86)\AmiBroker`) gets NSE F&O data
WITHOUT the paid ECG feed:

- **Intraday, 1-minute, closed bars only, written every 60 s** — free, 1–5 minutes delayed. Delay is OK (owner:
  "Bhale delay ave, chale").
- **End-of-day** (every stock, every future, every traded option strike) — the public NSE / BSE bhavcopy, written
  the same evening after it is published (≈ 18:50–19:40 IST), plus the index daily rows.
- **One-time 12-month history back-fill** from files already on disk (0 Dhan calls).

The data goes into **two new, separate AmiBroker databases** so the existing `MyNewData` (ECG / TradingView,
40,789 symbols) is **never** touched:

| Database | Base interval | What is imported | Format file |
|---|---|---|---|
| `FreeData` | 1 minute | `delta/<day>/d-*.csv` (the 1-minute feed) | `botfeed.format` |
| `FreeDataEOD` | daily | `eod-YYYYMMDD.csv` (the bhavcopy) | `boteod.format` |

Why two: in a 1-minute database a date-only EOD row lands at 00:00:00 as a **phantom intraday bar** and doubles
the daily volume. A separate daily-base database has no such problem.

## What the bot exports, and where each part comes from

| Part | Source (all already in the bot — nothing new subscribed, no 2nd token, no 2nd connection) | Delay / freshness | Volume & OpenInt units |
|---|---|---|---|
| F&O stocks + indices 1-min | the scanner's **official Dhan REST minutes** (`ema-scanner/ws-bars` routes, `src='rest'`) | p50 ≈ 4 min, p90 ≈ 7 min (measured 10-15); equity ends **15:14** (vendor), indices at the last REST minute read (normally ≈ 15:15) | volume in **shares** (index volume left empty) |
| Options 1-min (the strikes the bot already watches: stock ATM ±3, index ATM ±10) | `data/ema-scanner/ws-bars/<day>-1m.jsonl.gz` (WebSocket trades, sealed) + OI from `<day>-oi-iv-1m.jsonl.gz` (A8 liquid-25 + index ladders only) | 1 sealed minute + `optionLagSec` (default 150 s) | **WS bars are NOT the official bars** (docs/258 §6: option close differs on ≈ 10 % of minutes) — said in every report; OI in **contracts (lots)** |
| Stock near-month futures 1-min | the FUTSTK ids the bot already streams (`watchlist-fo`), built here from the feed's `tick` events through the scanner's `CandleBuilder.wsTick` | one minute end | volume **units (shares)**, OI = the last OI the feed held in that minute |
| Index futures (NIFTY / BANKNIFTY / FINNIFTY / MIDCPNIFTY futures), SENSEX options & futures | not streamed intraday → **EOD only** (the bhavcopy) | the evening | as the bhavcopy says (checked below) |
| End of day | NSE UDiFF CM (shares, BE / BZ / SM / ST series, not the 2,600+ others) + NSE UDiFF FO + BSE UDiFF FO (SENSEX / BANKEX) + index daily rows | the evening; retried until published | **checked from `TtlTrfVal`**: NSE FO volume is in CONTRACTS → ×`NewBrdLotQty` = **units**; OI already in **units**; CM in **shares**; BSE in **units** |

Honest limits (the prompt asked for these to be told):

- **All option strikes intraday is NOT possible free.** ≈ 30,000 live contracts > the 5,000-per-connection rule.
  Only the strikes the bot already watches come intraday; **the rest come EOD from the bhavcopy** (every strike of
  every expiry that traded).
- **If the bot is stopped, part A stops; part B still works the next evening.** (The intraday parts need the running
  process; the EOD job only needs the network + disk.)
- **12-month stock-option 1-min history does not exist on disk** (only 5-minute rolling data). The back-fill brings
  index options (nearest expiry, ATM ±3, from `data-s3/ro1`) and ~3 weeks of bot-watched stock options; stock options
  before that have no intraday history — no Dhan call is made to invent it.
- The ECG database `MyNewData` already stops at 15:14 for stocks; the free feed has the same Dhan 15:14 cut for
  equities.

## Files written (by the bot, in `C:\Users\Admin\Documents\ami_export\feed\`)

```
feed\
  botfeed.format          boteod.format          BOT_FEED_IMPORT.afl   (in the parent folder)
  delta\latest.txt                       "YYYYMMDD,<seq>" - the AFL imports d-(last+1)..d-<seq>
  delta\YYYYMMDD\d-000001.csv …         one delta file = only the new rows of one 60 s pass (atomic: tmp + rename)
  intraday-YYYYMMDD.csv                  the whole day (rebuilt from the deltas; human / AmiBroker import)
  eod-YYYYMMDD.csv                       the bhavcopy day (traded rows only; untraded = skipped, never 0)
  eod-index.txt                          "YYYYMMDD,<rev>" per EOD day; the rev changes when the index rows arrive next morning
  map\symbols-YYYYMMDD.csv               every ticker of today's contract list (the Dhan master)
  map\wl-fo-stocks.tls  wl-indices.tls  wl-futures-near.tls   (watchlists)
  bhav\                                  raw bhavcopy zips (own cache, pruned to 10 days)
  history\intraday\intraday-YYYYMMDD.csv + history\eod\eod-YYYYMMDD.csv + history\index.txt   (the back-fill)
```

Rules that keep this safe:

- **Missing value → empty field, never 0.** (Inside AmiBroker an empty Volume / OpenInt is stored as 0 — AmiBroker
  has no "missing". An empty Close is rejected by the importer, so a row is only written when all four prices exist
  and are > 0. An untraded contract is **skipped**, not written with 0.)
- A (ticker, minute) is written **once**: a per-day bitmap survives restarts (`data/ami-export/state-<day>.json`).
- Every write is **atomic** (write `.tmp`, then rename); the delta files are **append-only** (the AFL never re-reads
  a file it has already imported — tracked in AmiBroker static variables).
- The EOD job is **polite** (one request at a time, ≥ 1.1 s between, back-off on 403/429) and **retries until
  published** — the FO file lands ≈ 18:50–19:40 IST, so a fixed 18:30 run would hit 404. It never writes an empty
  file; a missing part is **named** in the status (`NOT_YET_PUBLISHED`, `PARTIAL: bse`).
- The volume unit of each bhavcopy is **checked from `TtlTrfVal` before use** (turnover ÷ (vol × price) ≈ 1 →
  units; ÷ (vol × lot × price) ≈ 1 → contracts). NSE FO = contracts, BSE = units, CM = shares.
- **0 new Dhan calls.** The exporter only reads what the bot already receives / already reads.

## Ticker names (the owner's AmiBroker format)

- stocks `RELIANCE` · indices `NIFTY` `BANKNIFTY` `FINNIFTY` `MIDCPNIFTY` `SENSEX`
- options `SYMBOL` + `YYMMDD` + `C`/`P` + strike, the strike exactly as listed: `RELIANCE261027C1100`,
  `ASHOKLEY260929C142.5`, `M&M261027P3200`, `BAJAJ-AUTO261027C10000`
- futures `SYMBOL1!` / `2!` / `3!` = the 1st / 2nd / 3rd **remaining** futures (ranked among the futures the
  master / bhavcopy lists that expire AFTER the day). **On its own expiry day a contract is no longer `NAME1!` —
  the roll happens on the expiry day** (owner rule 2026-10-15), so the day's bars of the expiring contract are not
  written under the continuous name and the EOD row is skipped and counted (`rolledOnExpiryDay`).
- **`NIFTYFPI` is excluded** (it is not a real NSE F&O index; its `1500` strike belongs to it, not to NIFTY):
  `config/ami-export.json → excludeUnderlyings`.

All option / future tickers are **built from today's NSE contract list** (the Dhan master for the live map; the day's
bhavcopy for the EOD) — not from the September watchlist files, whose expiries are dead (`dead_symbols.txt`). A
strike is only written when the contract is still listed for that expiry.

## Owner's steps, one time

**1. Create the two databases (File → New → Database):**

1. Database name **`FreeData`**, path `C:\Program Files (x86)\AmiBroker\FreeData`, data source **(local)**,
   base time interval **1 minute**.
2. Database name **`FreeDataEOD`**, path `C:\Program Files (x86)\AmiBroker\FreeDataEOD`, data source **(local)**,
   base time interval **daily**.
3. In both: Intraday Settings → "Allow mixed EOD/Intraday data" **off** (FreeDataEOD never gets intraday rows).
4. File → New Database is where the base interval is set — once.

**2. Copy the two format files (no admin rights needed — the `Formats` folder gives ordinary users Modify):**

- `C:\Users\Admin\Documents\ami_export\feed\botfeed.format` → `C:\Program Files (x86)\AmiBroker\Formats\botfeed.format`
- `C:\Users\Admin\Documents\ami_export\feed\boteod.format` → `C:\Program Files (x86)\AmiBroker\Formats\boteod.format`

**3. Open `Documents\ami_export\BOT_FEED_IMPORT.afl`:**

- Open a chart **in the `FreeData` database** (File → Open Database → FreeData, any symbol) and apply
  `BOT_FEED_IMPORT.afl` to it. It shows one status line (`BOT FEED (1-min): day … imported up to file X of Y`) and
  imports every new delta file every 60 s. The chart must stay **on a visible sheet** (a chart on a hidden sheet is
  never refreshed), and AmiBroker must be open.
- Do the same on a chart **in `FreeDataEOD`** for the EOD files.
- In any other database (e.g. `MyNewData` = ECG) the formula **does nothing** — that is the guard.
- Same bars imported twice are **overwritten** by AmiBroker (no duplicates; verified in the release notes). The
  static variables make sure each delta file is imported only once.

**4. Watchlists:** `Documents\ami_export\feed\map\wl-fo-stocks.tls` / `wl-indices.tls` / `wl-futures-near.tls` —
File → Watchlist → Import. They are rebuilt daily by the bot (`map\symbols-YYYYMMDD.csv` = every listed contract of
the day, with the Dhan security id).

**5. (One time) history back-fill:** `node tools\ami-backfill.js` → writes
`Documents\ami_export\feed\history\…`; import those files into `FreeData` / `FreeDataEOD` (or point the AFL at the
`history\index.txt` list — the same rev-guard applies).

**6. Run the EOD export when the bot is stopped:** `node ami-export.js eod` (default day = today). It fetches the
public files itself, politely, and retries; when the FO file is not out yet it says `NOT_YET_PUBLISHED` and writes
nothing.

## The bot side (S1)

- `ami-export.js` + `ami-export.mount.js`: mounted in `server.js` (after `expiry-roll`). The mount runs the 60 s
  passes in market hours, the EOD job 18:30→23:50 (retry every 15 min) and the morning index-rows window 08:00–09:10,
  and keeps `config/ami-export.json` (a guarded config, like the others).
- Routes: `GET /api/ami-export/status` · `?eod=` · `?map=` · `?kit=` · `POST /api/ami-export/eod` (force a run).
- Tests: `test/ami-export.test.js` (tickers incl. the roll rule, NIFTYFPI, closed-candle only, empty-not-0,
  no duplicate rows, EOD units check, the delta / day-file logic, the EOD job's missing-file reasons).
- `tools/ami-backfill.js`: the one-time 12-month history from disk (0 Dhan calls, 0 network).

### What is LIVE and what is EOD-only, right now

| Part | Intraday (free, delayed) | EOD | 12-mo history |
|---|---|---|---|
| F&O stocks 1-min | ✅ (bot must be running; 1–5 min delayed) | ✅ shares (CM) | ✅ (Dhan 1-min stores on disk) |
| Indices NIFTY / BANKNIFTY / FINNIFTY / MIDCPNIFTY / SENSEX | ✅ (SENSEX via the scanner's BSE read; 15:15–15:29 are quote samples, never exported) | ✅ daily rows (NSE file + the warm cache) | ✅ |
| Options — the strikes the bot watches | ✅ WS-trades bars + OI where recorded | ✅ every traded strike of every expiry (NSE FO + BSE FO) | index options ✅ (nearest expiry ATM ±3); stock options ≈ 3 weeks only |
| Stock futures | ✅ near month (the bot streams it; OI too) | ✅ all futures, all expiries | ⚠ no OHLC on disk → not written |
| Index futures | ❌ not subscribed | ✅ | ❌ |
| SENSEX options / SENSEX futures | ❌ | ✅ (BSE file) | ❌ |

**Never written** (the map and the feed both agree): `NIFTYFPI` and anything in `excludeUnderlyings`; a strike the
contract list no longer lists; an untraded contract (no volume + real prices); the 4th and later futures (`> NAME3!`);
any bar after 15:29; a contract's own expiry-day bars under its continuous name (the roll).

## માલિકને ગુજરાતીમાં

<u>**સાદી ભાષામાં: AmiBroker હવે ECG ના paid feed વગર બનામ મેળવશે. આગળ-પાછળ થોડું મિનિટ (1-5 મિનિટ) ઢીલવાળું, એ તમે સ્વીકાર્યું હતું.**</u>

| શું | કયે રીતે | ક્યારે |
|---|---|---|
| શેર, ઇન્ડેક્સ, options ના સ્ટ્રાઇક, futures ના 1-મિનિટ | bot જે પહેલેથી જ Dhan માંથી મેળવે છે, તે જ 60 સેકન્ડમાં એક વાર CSV માં લખે | બજાર કલાક, 1-5 મિનિટ પાછળ |
| દરેક શેર / future / દરેક option સ્ટ્રાઇક નો દિવસ અંતિમ | NSE + BSE ના free bhavcopy file | સાંજે ≈ 19:00–19:40 પછી, સુધી સફળ ન થાય |
| 12 મહિનો જૂનો data | ડિસ્ક પર પહેલેથી જ છે, એક વાર માટે | `node tools\ami-backfill.js` |

**તમારું ફક્ટ એક વાર કરવાનું (5 મિનિટ):**
1. AmiBroker માં બે નવા database: **FreeData** (1 minute) અને **FreeDataEOD** (daily). ECG નો `MyNewData` ક્યારેય નહીં બદલાય.
2. `Documents\ami_export\feed` માંથી બે file `C:\Program Files (x86)\AmiBroker\Formats\` માં copy (admin જોઈએ નથી).
3. FreeData ના એક chart પર અને FreeDataEOD ના એક chart પર `Documents\ami_export\BOT_FEED_IMPORT.afl` ચલાવો.
   chart દેખાતા sheet પર રાખવો. બીજા કોઈ database માં આ formula કંઈ નથી કરતો.
4. Watchlists: `feed\map\` માંના `.tls` file import કરો.
5. 12 મહિનાનો ડેટા: `node tools\ami-backfill.js` એક વાર ચલાવો.

**સાચી વાત:**
- ~30,000 options ના બધા સ્ટ્રાઇક intraday free મેળવી શકાશે નહીં (5,000 ની મર્યાદા). ફક્ટ bot જે સ્ટ્રાઇક જુએ છે તે જ,
  બાકીના સાંજે bhavcopy માંથી.
- bot બંધ હોય તો intraday રહે છે; EOD સાંજે છતાં આવશે.
- option ના intraday bars WebSocket ના છે (લક્ષ્ય: official ના યોગ્ય 10% મિનિટમાં close જુદો). ચોક્કસ data માટે EOD file વાપરો.
- 0 નવો Dhan call. કોઈ order નથી, કોઈ second connection નથી.
- `NIFTYFPI` બાકાત છે (એ NSE F&O index નથી). `NAME1!` futures એના પોતાના expiry દિવસે આગલા મહિનામાં roll થાય — એ દિવસનો bar એ name થી નહીં લખાય.

**હાલનું સ્થિતિ:** code + tests તૈયાર, `server.js` માં mount ઉમેરાયેલો — **પછીનું bot restart થાય ત્યારે live થશે** (બજાર બંધ પછી). કોઈ commit કર્યો નથી, push કર્યો નથી.
