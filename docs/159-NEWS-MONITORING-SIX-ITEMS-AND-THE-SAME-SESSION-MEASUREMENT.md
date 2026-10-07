# 159 — News monitoring: the six decision-free items done, and what the same-session measurement says

2026-09-16, morning. docs/157 §7 recommended: *measure before building*. The
owner said "start". This is what was built and what was measured, in the
order the recommendation gave. docs/158 records the master-prompt rules that
were added at the same time. Suite **168/169 → 169/169** after the ratchet fix
below. Nothing committed; the running bot has none of it until a restart.

Grades: **[MEASURED]** counted · **[VERIFIED]** asserted by a test · **[OPINION]**
my judgement. Never merged.

---

## 0. The measurement first, because it decides everything else

`bt-news-same-session.js` (`npm run news:same-session`) re-scored the news →
price ledger on the window the ledger should have used: **the same session as
the headline**. Entry = the open of the first Yahoo intraday bar at or after
the publication time (15-minute bars for the last ~59 days, 1-hour bars before
that); exit = that session's last bar close. Overnight headlines enter at the
next session's open. Rows whose publication date was more than two days older
than the day they were analysed are excluded as stale (36 rows, 5 of them from
2024 — an outlet's pubDate, not news).

| slice | n | direction right | mean \|move\| |
|---|---|---|---|
| **all, same session** | **1,151** | **54.7%** | 0.90% |
| intraday headlines | 458 | 56.8% | 0.69% |
| overnight headlines | 693 | 53.4% | 1.03% |
| UP calls | 673 | 53.3% | 0.96% |
| DOWN calls | 478 | 56.7% | 0.81% |
| REGULATORY | 634 | 56.3% | 0.77% |
| CAPITAL | 182 | 58.8% | 0.99% |
| RESULTS | 246 | 49.6% | 1.09% |
| M&A / STAKE | 56 | 53.6% | 1.02% |
| ORDER / DEAL | 33 | 42.4% | 1.09% |
| *the ledger's own next-day figure on the same 1,109 rows* | 1,109 | 51.7% | — |

And the line that matters most: **|news-session move| ÷ the same stock's
median |session move| over the window: median 1.00×, p75 1.68× (n = 1,151).**
A news day, at the median, moved exactly like any other day for that stock.
[MEASURED, `docs/reports/news-same-session.txt`]

Unresolvable: 68 (23 delisted/renamed on Yahoo, 16 published after the last
bar, 13 with no intraday bars, 2 fetch errors) — counted, not dropped.

**Reading [OPINION]:** same-session direction is 54.7% against 51.7% next-day,
so the reaction window is the better window, and it still sits within a few
points of a coin. The magnitude result is the harder one: the median news day
is not a big day. The 1.68× at p75 says a quarter of news days are larger than
usual — that quarter is the only thing worth chasing, and nothing in the
current scoring identifies it in advance. This is consistent with docs/157 F2:
the loud headlines are the ones reporting a move already made.

Against the kill criterion set in docs/157 §7 (*same-session direction for
tier-A1 events under 55% on n ≥ 30 → news stays context*): these are all
tier-B media rows; no A1 filing has been scored yet. The criterion is not
triggered and not passed — it is **UNEVALUABLE for A1**, which is what the
moments ledger (item 5) now exists to fill.

## 1. What was built [VERIFIED]

| # | item (docs/157 §5) | where | test |
|---|---|---|---|
| 2 | same-session re-score | `bt-news-same-session.js`, `docs/reports/news-same-session.txt` | run above |
| 3 | cross-outlet / cross-day duplicates: `duplicateOf` on the item, `rejected.DUPLICATE` in the scan; counted, never deleted | `news-engine.js` (`dupKeyOf`, 48 h window, rebuilt from today's and yesterday's file on restart), `agents-engine.detectDealEvents` carries it, `fo-monitor.scan` refuses it | `test/news-dedup-silence.test.js` §1 |
| 4 | `capturedAt` on every item; per-source health (fetches, ok, failed, last error, last new item, observed gaps); SILENT when quiet for more than 2× the source's own median gap and 30 min, UNKNOWN until 10 gaps; one inbox alert per source per IST day | `news-engine.silence()`, `/api/news/silence`, `_newsRefreshTick` in server.js (same timer as before), `/api/news/status` | §2, §3 |
| 5 | moments ledger: one row per symbol per verdict transition per day, with the price / % change / volume ratio at detection and the catalyst lines; resolver prices the rest of the session and the next close | `moments-ledger.js`, `data/stock-moments/<day>.jsonl`, `bt-moments-resolve.js` (`npm run moments:resolve`), `/api/stock-moments/ledger` | `test/moments-ledger.test.js` (15) |
| 10 | `lagging` flag on headlines whose subject is the price move; lagging rows stay in the lanes and are excluded from the commander, counted in `field.laggingExcluded` | `fo-spec.laggingHeadline`, `fo-monitor` | `test/fo-spec.test.js` §4 |
| 12 | retention: nothing deleted; files older than 90 days compressed after a byte-for-byte round trip; every stored line parsed; a row in `npm run truth` | `news-retention.js` (`npm run news:retention`), `truth.js` | dry run: 63 files, 23,052 items, 15.6 MB, 0 bad lines, 0 old enough to compress |

Also from docs/158 (the master prompt): freshness priority 1–6 with STALE
rejection, materiality bands, session phases, move-captured at 4%, the 10:30
recheck, and the ten-weight score with its ceiling stated — `fo-spec.js`, 43
assertions.

## 2. Two corrections made along the way

- **The scan now hands its own clock to the media detector.** `detectDealEvents`
  had a 24-hour window measured from the real clock; a replay or a fixed-clock
  test dropped every event as too old while the scan's freshness priority used
  a different `now`. One `now` for both.
- **A test assertion's arithmetic was wrong, twice, and the proof is inline
  each time** (`fo-spec.test.js` §7: 0.9 × 25 is 22.5, not 27.5;
  `moments-ledger.test.js`: `written` is per process). The code was right both
  times.
- **Ratchet:** `news-retention.js` first wrote its .gz with a raw
  `writeFileSync`; the perf-budget ratchet caught it (11 > 10). Routed through
  `safe-write.writeFileAtomicSync`.

## 3. What this changes on screen and in the inbox

Nothing on any page. The inbox gains at most one `source-silent` row per source
per day, and the F&O catalyst alert body gains three lines (move captured,
10:30 recheck, spec score with ceiling). `/api/fo-monitor` gains `phase` and
`spec`; `/api/news/status` gains `duplicates` and `silence`.

## 4. Still with the owner

Restart (nothing above runs in pid 21284); docs/157 §6 items 3–5 (filing
category mappings, per-symbol NSE polling rate, primary-feed cadence, scan
cadence, calendar probe); commit.
