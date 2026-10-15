# 261 — Data Explorer + Big Move Watch: API contracts (fixture first)

Status: written 2026-10-15 by S1 for the owner's "MASTER PROMPT S2 — DATA EXPLORER + BIG MOVE WATCH".

**Ownership (WORKLOCK):**
- S2 builds the three pages on fixtures with exactly these shapes.
- S1 serves the APIs read-only from S3's files, once they exist.
- S3 produces the files: T250–T253, `data-s3/lake/`, `reports/s3/d1-*`.

When an API goes live, the page switches from fixture to API with **no shape change**.

## Common rules

- Every number that is missing is `null`, and the page shows "—". Never 0.
- Every answer carries `asOf` (ISO, IST offset) and `stale` (bool) plus `staleWhy` (string|null). The page shows a STALE badge when `stale` is true.
- Labels are English. Every signal-like field is INFO_ONLY. No order code. No broker call is made by these routes.
- Fixtures go in `public/fixtures/<name>.json`. The page reads the API first and falls back to the fixture only on 404 / 503. When it falls back it shows a "FIXTURE" badge.

## 1. Data Lake — `GET /api/lake/coverage`

Source: S3's L1 Parquet and its quality report (T251 / T252).

```json
{ "ok": true, "asOf": "2026-10-16T08:00:00+05:30", "stale": false, "staleWhy": null,
  "years": [2012, 2013, "...", 2026],
  "datasets": [
    { "id": "fo", "label": "F&O bhavcopy", "layer": "L1", "lastUpdate": "2026-10-15", "rows": 41234567,
      "coverage": { "2012": { "days": 246, "expected": 251, "pct": 98.0 }, "...": {} },
      "gaps": [ { "from": "2012-03-02", "to": "2012-03-02", "why": "archive 404 (holiday-adjacent)" } ] }
  ] }
```

- `coverage[year].pct` is `days ÷ expected × 100`. It is `null` when the year is out of the dataset's range, and the cell shows "—".
- Dataset ids follow T250 / T251: `fo`, `cm`, `mto`, `poi`, `ban`, `index_vix`, `cash_daily`, `fut_daily`, `opt_daily`, `participant_oi`, `ban_list`, `fo_membership`, `expiry_calendar`, `corp_actions`.
- `gaps[]` is ordered oldest first. The page lists it, filterable by dataset.

## 2. Discovery — `GET /api/discovery/d1` and `GET /api/discovery/d1/cell?feature=&bucket=&label=`

Source: `reports/s3/d1-discovery-<date>.json` (T253, frozen protocol `STRATEGY-S3-D1.md`).

```json
{ "ok": true, "asOf": "...", "stale": false, "staleWhy": null, "protocol": "STRATEGY-S3-D1 v1", "runDate": "2026-10-17",
  "discovery": "2012-2019", "confirm": "2020-2026",
  "rows": [
    { "feature": "nr7", "featureNo": "F13", "bucket": "yes", "label": "BIG", "direction": "+",
      "n": 18234, "baseRate": 0.061,
      "liftDiscovery": 1.42, "liftDiscoveryCi": [1.33, 1.51], "bhSignificant": true,
      "liftConfirm": 1.31, "liftConfirmCi": [1.12, 1.50],
      "status": "CONFIRMED", "use": "CONTEXT" }
  ] }
```

- `status` is one of:
  - `CONFIRMED` — in the confirm list, and the confirm CI lower bound > 1;
  - `FAILED_CONFIRM` — in the confirm list, but the CI lower bound ≤ 1;
  - `DISCOVERY_ONLY` — BH-significant, but not picked for the confirm list;
  - `NOT_SIGNIFICANT`.
- `use` is `FILTER` / `CONTEXT` / `DROP` / `null`. It is `null` when there is no confirmation.
- `liftConfirm` and `liftConfirmCi` are `null` for cells that were never confirmed.
- The page shows a ranked table, a lift bar chart with CI whiskers, and a "CONFIRMED only" filter.
- **Per-year (click a row):** `GET /api/discovery/d1/cell?...` returns `{ years: [ { year, n, hits, lift, ci: [lo, hi] } ] }`. The page draws a per-year lift chart and a line at lift = 1.

## 3. Big Move Watch — `GET /api/big-move-watch?limit=`

Source: today's (d−1) values of the D1 features for the 213 NSE OPTSTK stocks. It reuses `/api/move-watch` (live today: results, IV, option OI, ATM CE/PE) plus bhav / delivery / futures OI.

```json
{ "ok": true, "asOf": "...", "stale": false, "staleWhy": null, "session": "2026-10-16", "basis": "bhav 2026-10-15",
  "scoreIs": "INFO_ONLY: sum of CONFIRMED D1 cells that fire, signed by direction, scaled to -10..+10; null until D1 has confirmed cells",
  "rows": [
    { "symbol": "ANGELONE", "score": 6, "side": "CALL", "sideIs": "INFO_ONLY",
      "reasons": ["results 2026-10-15 -> reaction session", "NR7 yes (D1 lift 1.31)", "delivery % top quintile"],
      "volRatio": 2.4, "delivPct": 61.2, "oiQuadrant": "LONG_BUILD", "nr7": true, "resultsFlag": true,
      "atm": { "strike": 315, "expiry": "2026-10-27",
               "ce": { "contractName": "ANGELONE 27 OCT 2026 CE 315.00", "ltp": 8.7 },
               "pe": { "contractName": "ANGELONE 27 OCT 2026 PE 315.00", "ltp": 11.05 } } }
  ] }
```

- `score` is an integer from −10 to +10, or `null`.
  - The sign is the direction: + leans up, − leans down.
  - `side` is `CALL` / `PUT` / `null`. It is INFO_ONLY.
  - The rows are sorted by |score| descending, nulls last.
- `reasons` lists at most 3 items, strongest first.
- `oiQuadrant` is one of `LONG_BUILD` / `SHORT_COVER` / `SHORT_BUILD` / `LONG_UNWIND` / `null`.
- Contract names follow docs/252. The ↗ Broker button uses the brokerChart config (docs/253, Angel One `#ef5x=`).
- **Home card:** the top 5 by |score|, from the same API.
- **Until D1 confirms anything:** `score` is `null` for every row. The page sorts by `volRatio` and says "score waits for D1 confirmation (T253)". **No score is invented.**
