# Indian Equity Range Research Runner

This runner implements the Phase 2 pilot gate described in
`docs/128-INDIAN-EQUITY-RANGE-RESEARCH-METHODOLOGY.md`.

## Input contract

Place one daily file per symbol at `data/range-research/daily/SYMBOL.csv` with:

```text
date,open,high,low,close,volume,source
```

Add `SYMBOL.meta.json` beside it:

```json
{
  "source": "NSE/BSE official archive or named licensed vendor",
  "adjusted": true,
  "adjustment_method": "back-adjusted for split, bonus and demerger events",
  "retrieved_at": "YYYY-MM-DD"
}
```

The runner rejects synthetic rows, missing source provenance, unverified adjustment,
invalid OHLC relationships, and samples below 120 valid daily bars.

Run:

```powershell
node scripts/range-research/run-pilot.js
node --test scripts/range-research/test/*.test.js
```

Outputs are written to `data/range-research/pilot/`. A missing dataset produces
`DATA UNAVAILABLE / INSUFFICIENT DATA`; it never produces a fabricated range.
