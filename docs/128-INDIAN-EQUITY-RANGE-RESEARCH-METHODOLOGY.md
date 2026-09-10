# 128 - Indian Equity Historical Range Research Methodology

**Stage:** Phase 1 methodology and validation design  
**Scope:** NSE/BSE listed Indian equities, starting with index universes and expanding only after data gates pass  
**Status:** No stock-level ranges are claimed in this document

This document defines the methodology for finding recurring historical trading ranges in Indian equities. It is intentionally written before the universe scan so the later research cannot move the goalposts after seeing results.

The output of later phases must answer a Gujarati trading question precisely:

> Stock historically ketlo samay aa range ma rahyo che?

That answer requires real adjusted historical OHLCV data, corporate-action handling, repeated-visit counting, validation against false ranges, and explicit rejection when evidence is weak.

---

## 1. Data And Source Hierarchy

### 1.1 Primary sources

Use official exchange and index-provider sources first:

| Data need | Preferred source | Use |
|---|---|---|
| Daily cash equity OHLCV | NSE equity bhavcopy / security-wise price volume, BSE bhavcopy | Raw daily price and volume history |
| Corporate actions | NSE corporate filings/actions, BSE corporate actions, company filings | Split, bonus, merger, demerger, face-value and symbol-change adjustments |
| Index universes | NSE/Nifty Indices constituent files and factsheets | NIFTY 50, Next 50, 100, 200, 500, Total Market membership |
| Security master | `market-data/india_stock_master.*` | ISIN identity, listing status, segment, group, liquidity snapshot |
| Filings cross-check | SEBI and exchange filings | Dispute resolution for corporate-action conflicts |

Local reference: `market-data/REFERENCE_STOCK_MASTER.md` states the current security master is a 2026-08-11 snapshot of 5,658 securities built from official NSE/BSE sources. It is useful for universe construction, but its price and liquidity fields must not be treated as historical truth for earlier dates.

### 1.2 Identity rule

The primary key is ISIN, not symbol.

Symbols change after renames, mergers and restructurings. BSE scrip codes can also be awkward across long histories. The range database should store every price row as:

```json
{
  "isin": "INE002A01018",
  "exchange": "NSE",
  "symbol_on_date": "RELIANCE",
  "trade_date": "YYYY-MM-DD",
  "open": 0,
  "high": 0,
  "low": 0,
  "close": 0,
  "volume": 0,
  "turnover": 0,
  "adjustment_factor": 1,
  "adjustment_status": "verified"
}
```

### 1.3 Universe filters

Include only normal equity shares unless a security is intentionally flagged for a separate study.

Default inclusion:

- ISIN starts with `INE`.
- ISIN issue type is fully paid equity where available.
- NSE mainboard `EQ` preferred.
- BSE groups `A`, `B` and liquid `X` can be admitted after liquidity checks.
- Sufficient daily history for the selected window.

Default exclusion or separate flag:

- ETFs, mutual funds, indices, warrants, rights entitlements, bonds and preference shares.
- NSE SME, suspended, trade-to-trade, non-compliance and surveillance-heavy names unless explicitly studied.
- Stocks with unresolved corporate-action breaks.
- Very low turnover, stale quotes, or too few traded days.

### 1.4 Minimum data gates

For each stock-window pair:

| Gate | Requirement |
|---|---|
| History length | At least 126 sessions for 6M analysis, 252 for 1Y, 756 for 3Y, 1,260 for 5Y, 2,520 for 10Y |
| Traded-day coverage | At least 90% of expected exchange sessions after listing date |
| Missing OHLCV | No more than 3 consecutive missing traded sessions without explanation |
| Corporate actions | All split, bonus, face-value, demerger and merger events reconciled or the affected period is rejected |
| Price sanity | No impossible candles: high < low, close outside high/low, non-positive prices, extreme jumps unexplained by action |
| Liquidity | Median daily turnover and days-traded filters pass the universe tier |

When a gate fails, later tables must write `DATA UNAVAILABLE / INSUFFICIENT DATA`, not invent a range.

---

## 2. Corporate-Action Adjustment

Range research is especially sensitive to corporate actions because a split or bonus can manufacture fake "ranges" in the historical chart.

Adjustment workflow:

1. Build raw daily OHLCV series keyed by ISIN, exchange and trade date.
2. Build a corporate-action event ledger with effective dates, event type, old face value, new face value, split ratio, bonus ratio and source URL.
3. Compute backward adjustment factors for price fields. Volumes are adjusted inversely only when volume-profile comparison across the action is needed.
4. Keep raw and adjusted series side by side.
5. Mark each row with `adjustment_status`:
   - `verified`: event confirmed from exchange/company records.
   - `estimated`: inferred from price jump and pending manual verification.
   - `unadjusted`: no adjustment applied.
   - `rejected`: period cannot be safely used.

No range detection should run across a suspected corporate-action break unless the event is verified or the suspicious segment is excluded.

---

## 3. Definition Of A Valid Historical Range

A range is not a line and not a casual support/resistance level.

A valid recurring historical range is an interval `[L, U]` where the stock shows statistically elevated price acceptance and repeated independent behavior around that zone.

Required characteristics:

- Elevated time-at-price versus nearby price zones.
- Multiple independent visits, where consecutive days count as one visit.
- Meaningful close-inside, high/low overlap and candle-overlap evidence.
- Low directional efficiency while inside the range.
- Boundary behavior: touches, rejections, retests or false-break re-entry.
- Volume participation near the zone.
- Stability across parameter choices and time windows.

A stock may have no valid range. In that case the correct output is:

`NO STRONG HISTORICAL RANGE FOUND`

---

## 4. Preprocessing

For each stock and time window:

1. Use adjusted OHLCV.
2. Compute log price: `p_t = ln(close_t)`.
3. Compute daily true range and ATR(14):

```text
TR_t = max(high_t - low_t, abs(high_t - close_{t-1}), abs(low_t - close_{t-1}))
ATR14_t = EMA(TR_t, 14)
```

4. Compute EMAs on close: EMA 9, 21, 50, 80, 200.
5. Compute daily return, rolling historical volatility and directional efficiency:

```text
Efficiency(w) = abs(close_t - close_{t-w}) / sum_{i=t-w+1..t} abs(close_i - close_{i-1})
```

6. Build normalized price units:

```text
atr_price_t = close_t / ATR14_t
range_width_atr = (U - L) / median(ATR14 inside [L, U])
```

The actual range boundaries remain in INR. Normalization is used only to compare a INR 350 stock and a INR 4,000 stock fairly.

---

## 5. Candidate Range Generation

No single indicator is allowed to create the final range. Candidates are generated from several independent families, then merged and scored.

### 5.1 Time-at-price distribution

Create a price histogram using data-driven bin width. Default bin width uses Freedman-Diaconis on log price:

```text
bin_width = 2 * IQR(p) / n^(1/3)
```

Bins with unusually high close counts and high/low overlap counts become candidate acceptance zones. Adjacent high-density bins are merged.

### 5.2 KDE price density

Fit kernel density to log closes and candle midpoints:

```text
mid_t = (high_t + low_t + close_t) / 3
```

The bandwidth is chosen by cross-validated likelihood or a robust rule-of-thumb, then stress-tested across a bandwidth grid. Local density peaks define likely accepted prices; nearest density valleys define provisional lower and upper boundaries.

### 5.3 Volume profile

Allocate each day's volume across overlapped price bins. A practical first version may use uniform allocation across `[low_t, high_t]`; a later intraday version should use real intraday volume-at-price where available.

High-volume nodes become candidate centers. Low-volume nodes around them can become candidate boundaries.

### 5.4 ATR-normalized clustering

Cluster price observations using features:

```text
x_t = [
  log(close_t),
  log(mid_t),
  (close_t - EMA50_t) / ATR14_t,
  candle_overlap_density_t,
  rolling_efficiency_t
]
```

DBSCAN/HDBSCAN can be used when available. The distance scale is defined in ATR-normalized units and validated by sensitivity tests; no fixed percent band is allowed.

### 5.5 Rolling consolidation windows

Scan rolling windows of 20, 40, 63, 126 and 252 sessions. A window becomes a consolidation candidate when:

```text
window_width_atr = (max(high) - min(low)) / median(ATR14)
directional_efficiency is in the lower quantiles for that stock-window
close_density is concentrated around the same interval
```

The thresholds are selected from each stock's own historical distribution, not fixed percentage rules.

### 5.6 Swing high/low and boundary clusters

Detect swing highs and lows using local extrema over ATR-aware lookback windows. Cluster nearby highs into resistance zones and lows into support zones. A range candidate requires a compatible lower-bound cluster and upper-bound cluster with real time spent between them.

### 5.7 OHLC overlap density

For any proposed interval `[L, U]`, compute the fraction of each candle that overlaps it:

```text
overlap_t = max(0, min(high_t, U) - max(low_t, L)) / max(high_t - low_t, tick_size)
```

High cumulative overlap identifies areas where real daily auction activity occurred, not merely close prints.

---

## 6. Candidate Merging

Each method emits candidate intervals. Merge candidates only when they describe substantially the same zone.

```text
IoU(A, B) = length(intersection(A, B)) / length(union(A, B))
```

Merge if:

- Interval IoU is high on log-price scale, or
- Centers differ by less than a validated ATR-normalized distance, and
- The merged width remains within the stock's consolidation-width distribution.

Final boundaries are snapped to density valleys or robust quantiles of accepted prices, then rounded to the stock's tick size.

---

## 7. Visit Counting

Independent visits are counted by a state machine.

States:

- `outside_below`
- `inside`
- `outside_above`
- `breakout_watch`
- `breakdown_watch`
- `retest_watch`

Entry occurs when close enters `[L, U]` or the candle overlaps at least a validated portion of the interval. Exit occurs when close leaves the interval by an ATR-normalized buffer. The buffer prevents one noisy tick from splitting one visit into many fake visits.

Consecutive inside days count as one visit.

A new independent visit requires:

- The previous visit ended.
- Price spent at least a minimum separation outside the range, expressed in trading days or ATR distance.
- Re-entry occurs later.

For every range calculate:

```text
total_inside_days_close = count(L <= close_t <= U)
total_inside_days_overlap = count(overlap_t > 0)
candle_overlap_days = sum(overlap_t)
time_in_range_pct_close = total_inside_days_close / total_sessions * 100
time_in_range_pct_overlap = candle_overlap_days / total_sessions * 100
visits = number of independent inside segments
average_stay = mean(visit_length)
median_stay = median(visit_length)
longest_stay = max(visit_length)
shortest_stay = min(visit_length)
last_visit = max(visit_end_date)
```

---

## 8. Boundary Quality

For each lower and upper boundary:

```text
touch = candle reaches boundary zone
rejection = touch followed by movement away from boundary before invalidation
clean_bounce = rejection with no close beyond boundary during confirmation window
false_break = close beyond boundary followed by re-entry before follow-through
successful_retest = breakout/breakdown followed by boundary hold in the new direction
```

Distance, touch and confirmation thresholds are expressed in ATR units and validated in the Phase 2 pilot. They must be reported with sensitivity tables.

Boundary metrics:

- Lower boundary touches.
- Upper boundary touches.
- Rejection count.
- Clean bounce count.
- False break count.
- Successful retest count.
- Average reaction in ATR and percent.
- Median reaction in ATR and percent.

---

## 9. Range Strength Score

The first pre-registered score is 0 to 100:

| Component | Weight | Measurement |
|---|---:|---|
| Time acceptance | 25 | Close-inside days, high/low overlap, candle overlap and time-at-price density |
| Independent visit quality | 18 | Number of separate visits, average stay, median stay and no over-counting of consecutive days |
| Volume participation | 14 | Volume-at-price concentration versus the stock's normal volume |
| Boundary reaction quality | 14 | Touches, rejections, clean bounces and reaction size |
| Retest and false-break behavior | 9 | Successful retests, failed breaks and re-entry behavior |
| Recent relevance | 8 | Current or recent interaction with the range, with old-only zones discounted |
| Stability and compactness | 7 | Width in ATR, sensitivity to bin/KDE/window parameters, no structural-break contamination |
| Cross-method agreement | 5 | Agreement across histogram, KDE, volume profile, clustering, rolling consolidation and swing zones |
| **Total** | **100** |  |

Why this differs slightly from the user's suggested formula:

- Independent visits are reduced from 20 to 18 because a high visit count can be noisy unless visit duration and separation are also healthy.
- Volume is 14 instead of 15 because daily volume-at-price is an approximation until intraday volume profile exists.
- Stability and cross-method agreement are separated so the model rewards ranges found by multiple methods, not a single overfit detector.

Component normalization:

```text
score_component = 100 * clipped_rank_or_sigmoid(metric, stock_window_distribution)
weighted_component = component_weight * score_component / 100
range_strength = sum(weighted_component)
```

Where possible, components are percentile-normalized within the stock's own history and then cross-sectionally checked within sector/liquidity buckets.

Classification:

| Score | Classification |
|---:|---|
| 90-100 | Exceptional historical range |
| 80-89 | Very Strong |
| 70-79 | Strong |
| 60-69 | Moderate |
| Below 60 | Weak / low confidence |

Do not promote a weak range because a stock is famous or liquid.

---

## 10. Range Stability Score

Range Stability Score is separate from Range Strength Score. It measures whether the stock naturally respects recurring ranges.

```text
Range Stability Score =
  0.30 * boundary_respect
+ 0.20 * low_false_break_rate
+ 0.20 * repeated_visit_consistency
+ 0.15 * compact_width_score
+ 0.15 * regime_robustness
```

Classification:

| Stability score | Range-frequency label |
|---:|---|
| 85-100 | VERY FREQUENT RANGE STOCK |
| 70-84 | FREQUENT |
| 55-69 | MODERATE |
| 40-54 | RARE |
| Below 40 | TRENDING / RANGE-UNFRIENDLY |

This label is assigned at the stock level, not only to one interval.

---

## 11. Current Active Range

The strongest historical range and the current active range must be calculated separately.

Current active range candidates are eligible if:

- CMP is inside the range, or
- CMP is near a boundary in ATR-normalized distance, or
- The stock has interacted with the range in the recent window.

Current price location labels:

- `INSIDE RANGE`
- `ABOVE RANGE`
- `BELOW RANGE`
- `NEAR LOWER EDGE`
- `NEAR UPPER EDGE`
- `BREAKOUT ATTEMPT`
- `BREAKDOWN ATTEMPT`
- `RETESTING RANGE`

Distance metrics:

```text
midpoint = (L + U) / 2
range_width_inr = U - L
range_width_pct = (U - L) / midpoint * 100
distance_from_lower_pct = (CMP - L) / L * 100
distance_from_upper_pct = (CMP - U) / U * 100
distance_from_nearest_edge_pct = min(abs(CMP - L) / L, abs(CMP - U) / U) * 100
distance_from_nearest_edge_atr = min(abs(CMP - L), abs(CMP - U)) / ATR14
```

Near-edge labels use ATR-normalized distance and must be validated against historical reaction outcomes.

---

## 12. Breakout And Breakdown Analysis

Breakouts are not defined with fixed percent thresholds.

Upside breakout candidate:

```text
close_t > U + k * ATR14_t
```

Downside breakdown candidate:

```text
close_t < L - k * ATR14_t
```

`k` is not optimized per stock after the fact. It is tested as a small pre-registered grid during validation, for example `0.25`, `0.50`, `0.75`, `1.00`, and the final production value is selected only after out-of-sample pilot evidence.

For every strong range:

```text
breakout_count
successful_breakout_count
failed_breakout_count
false_breakout_pct
breakdown_count
successful_breakdown_count
failed_breakdown_count
false_breakdown_pct
forward_return_5d, 10d, 20d, 50d, 100d
median_forward_return_5d, 10d, 20d, 50d, 100d
maximum_favorable_excursion
maximum_adverse_excursion
```

Success definitions must be reported in ATR units and retest behavior. A breakout that closes outside the range and immediately re-enters without follow-through is a false breakout unless the retest rule says otherwise.

---

## 13. Trend And Volatility Context

For every detected range report:

- EMA 9, 21, 50, 80, 200.
- Trend state: uptrend, downtrend, sideways, transition, accumulation candidate, distribution candidate, unknown.
- ATR(14).
- Historical volatility.
- Volatility inside the range.
- Volatility outside the range.
- Range width divided by ATR.

Trend state rules:

```text
uptrend = EMA50 > EMA200 and EMA21 > EMA50 and slope(EMA50) > 0
downtrend = EMA50 < EMA200 and EMA21 < EMA50 and slope(EMA50) < 0
sideways = low EMA separation and low directional efficiency
transition = EMA stack mixed or recent structural break
```

Accumulation/distribution labels require evidence from volume behavior and future or subsequent price acceptance. If evidence is weak, write `Unknown / insufficient evidence`.

---

## 14. Statistical Validation

Visual appeal is not evidence.

Validation steps:

1. **Walk-forward validation:** detect ranges on a training window, evaluate future visits, boundary reactions, breakout false-rate and persistence on the next window.
2. **Purged splits:** avoid leakage by separating detection windows from evaluation windows.
3. **Bootstrap confidence intervals:** estimate uncertainty for time-in-range, visits, breakout success and false-break rates.
4. **Null comparison:** compare detected ranges against randomized intervals of matching width and against shuffled return paths where practical.
5. **Parameter sensitivity:** rerun across histogram bin widths, KDE bandwidths, rolling windows, ATR thresholds and merge criteria.
6. **Multiple-testing control:** use false discovery rate control when ranking many stocks and many candidate ranges.
7. **Regime-break testing:** segment long histories after major repricing, split/bonus/demerger events or volatility regime changes.
8. **Source reconciliation:** if NSE, BSE and corporate-action records disagree, mark the affected period unresolved.

Confidence Score:

```text
confidence =
  0.25 * data_quality
+ 0.20 * corporate_action_integrity
+ 0.20 * out_of_sample_persistence
+ 0.15 * parameter_stability
+ 0.10 * liquidity_reliability
+ 0.10 * source_agreement
```

Confidence labels:

| Score | Label |
|---:|---|
| 80-100 | High |
| 60-79 | Medium |
| 40-59 | Low |
| Below 40 | Reject / insufficient evidence |

---

## 15. Master Output Schema

### 15.1 Sortable master table

Later phases should produce one master table with these columns:

```text
Rank
Stock Name
Ticker
ISIN
Sector
Market Cap Category
CMP
Current Active Range Low
Current Active Range High
Range Midpoint
Range Width INR
Range Width %
Time in Range %
Total Trading Days in Range
Independent Visits
Average Stay
Median Stay
Longest Stay
Lower Boundary Touches
Upper Boundary Touches
Range Strength Score /100
Range Classification
Range Stability Score /100
Range Frequency Label
Volume Confirmation
Current Price Position
Distance from Range %
Distance from Nearest Edge ATR
Breakout Success %
False Breakout %
Breakdown Success %
False Breakdown %
Trend
EMA9
EMA21
EMA50
EMA80
EMA200
ATR14
Liquidity
Last Range Visit
Data Period
Adjustment Status
Confidence Score
Data Status
```

### 15.2 Machine-readable JSON

```json
{
  "ticker": "",
  "isin": "",
  "stock_name": "",
  "sector": "",
  "market_cap_category": "",
  "cmp": null,
  "data_period": {
    "from": "",
    "to": "",
    "sessions": 0
  },
  "current_range": {
    "low": null,
    "high": null,
    "midpoint": null,
    "width_inr": null,
    "width_pct": null,
    "strength": null,
    "classification": "",
    "current_price_position": "",
    "distance_from_range_pct": null,
    "distance_from_nearest_edge_atr": null
  },
  "historical_ranges": [],
  "range_visits": {
    "total": 0,
    "average_stay": null,
    "median_stay": null,
    "longest_stay": null,
    "shortest_stay": null,
    "last_visit": ""
  },
  "time_in_range": {
    "close_pct": null,
    "overlap_pct": null,
    "total_trading_days": 0
  },
  "breakout": {
    "count": 0,
    "success_rate": null,
    "false_breakout_rate": null,
    "returns": {
      "5d": null,
      "10d": null,
      "20d": null,
      "50d": null,
      "100d": null
    }
  },
  "breakdown": {
    "count": 0,
    "success_rate": null,
    "false_breakdown_rate": null,
    "returns": {
      "5d": null,
      "10d": null,
      "20d": null,
      "50d": null,
      "100d": null
    }
  },
  "trend": {
    "state": "",
    "ema9": null,
    "ema21": null,
    "ema50": null,
    "ema80": null,
    "ema200": null,
    "atr14": null
  },
  "liquidity": {
    "label": "",
    "avg_daily_value_traded": null,
    "avg_daily_volume": null,
    "median_daily_volume": null,
    "rank": null
  },
  "range_stability_score": null,
  "range_frequency_label": "",
  "confidence": {
    "score": null,
    "label": "",
    "reasons": []
  },
  "data_status": ""
}
```

---

## 16. Phase Execution Plan

### Phase 1 - Methodology and validation harness

Deliverables:

- This methodology document.
- A reproducible range-detection script.
- Unit tests for visit counting, corporate-action rejection, candidate merging and score normalization.
- A small synthetic validation set where the true range is known.

### Phase 2 - 20-stock diversified pilot

Pilot universe should be derived from current official constituent files, then diversified by sector and liquidity. A reasonable starting basket, subject to current constituent verification, is:

```text
RELIANCE, HDFCBANK, ICICIBANK, INFY, TCS,
LT, SBIN, ITC, BHARTIARTL, HINDUNILVR,
MARUTI, SUNPHARMA, TATASTEEL, NTPC, POWERGRID,
ULTRACEMCO, ASIANPAINT, BAJFINANCE, ONGC, M&M
```

The pilot must report false positives and cases where the algorithm should say no range.

### Phase 3 - Algorithm improvement

Adjust only pre-declared parameters based on Phase 2 error analysis. Document every change.

### Phase 4 - NIFTY 50

Run the locked algorithm against verified NIFTY 50 constituents.

### Phase 5 - NIFTY 200

Expand after Phase 4 output is stable.

### Phase 6 - NIFTY 500

Run the broad liquid universe only after throughput, corporate actions and false-discovery controls pass.

### Phase 7 - Remaining liquid NSE equities

Use liquidity gates first. Do not force low-quality smallcap data into the master database.

---

## 17. Implementation Notes For This Repository

Current repository observations:

- `market-data/india_stock_master.json` is a strong starting point for identity, liquidity snapshot and segment filters.
- `market-data/REFERENCE_STOCK_MASTER.md` warns that snapshot fields are dated 2026-08-11 and must not be used as historical data.
- `stock/stock-backtest/data-source.js` can fetch Dhan daily candles when broker credentials and instrument ids are available, but it can fall back to synthetic data. Synthetic data is allowed for engine tests only and must never be presented as real research.
- Existing Python dependencies include `pandas` but not scientific clustering libraries.

Recommended implementation path:

```text
scripts/range-research/
  fetch-equity-history.py
  adjust-corporate-actions.py
  detect-ranges.py
  validate-ranges.py
  export-range-database.py

data/range-research/
  raw/
  adjusted/
  features/
  outputs/
  audit/
```

Recommended extra Python libraries for later implementation:

```text
numpy
scipy
scikit-learn
statsmodels
openpyxl
```

No production scan should use synthetic data. Any row produced from synthetic or incomplete data must be labeled `DATA UNAVAILABLE / INSUFFICIENT DATA`.

---

## 18. Source Notes

Official sources to use and cite during the research:

- NSE official reports and archives: https://www.nseindia.com/
- NSE corporate filings/actions: https://www.nseindia.com/companies-listing/corporate-filings-actions
- BSE bhavcopy: https://www.bseindia.com/markets/MarketInfo/BhavCopy
- BSE corporate actions: https://www.bseindia.com/corporates/corporate_act
- Nifty Indices official index factsheets and constituents: https://www.niftyindices.com/
- SEBI corporate filings page: https://www.sebi.gov.in/curation/corporate_filings.html
- Local security master reference: `market-data/REFERENCE_STOCK_MASTER.md`

---

## 19. Non-Negotiable Research Rules

- Do not invent historical prices.
- Do not invent CMP.
- Do not invent ranges.
- Do not invent volume numbers.
- Do not invent corporate actions.
- Do not invent breakout statistics.
- Do not invent visits, returns or scores.
- Do not optimize the method to produce more stocks.
- Prefer fewer high-confidence ranges over a large noisy database.
- Every result must carry source, data period, adjustment status and confidence.

The correct answer for many stocks may be: `NO STRONG HISTORICAL RANGE FOUND`.
