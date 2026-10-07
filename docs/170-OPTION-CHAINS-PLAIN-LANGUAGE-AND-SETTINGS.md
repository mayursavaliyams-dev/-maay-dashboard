# 170 — Option Chains page: plain language and on-page settings

Date: 2026-09-17 · Page only (`public/option-chains.html`) · No server change, no restart, no broker call added.

## Why

The 210-stock page (docs/169) used trader shorthand as column names: "Straddle %", "PCR", "DTE", "CE OI chg", "Max pain %". The operator asked for the page in normal language, with its setup as parameters they can change.

## Plain column names — English and Gujarati

Every column has an everyday name and a one-line meaning shown on hover.

| Was | English | ગુજરાતી |
|---|---|---|
| Spot | Share price | શેરનો ભાવ |
| ATM | Nearest strike | નજીકનો strike |
| ATM CE / ATM PE | Call price / Put price | Call નો ભાવ / Put નો ભાવ |
| Straddle % | Expected move % | અપેક્ષિત હલચલ % |
| ATM IV | Fear level (IV) | ડર-સ્તર (IV) |
| CE / PE since open | Call / Put change today | Call / Put આજે બદલાયો |
| IV since open | Fear level change today | ડર-સ્તર આજે બદલાયું |
| PCR | Puts vs calls | Put સામે Call |
| CE / PE OI chg | New call / put positions | નવી Call / Put પોઝિશન |
| CE / PE vol | Calls / Puts traded | Call / Put નો વેપાર |
| CE spread % | Buy-sell gap % | ખરીદ-વેચ તફાવત % |
| DTE | Days to expiry | Expiry સુધી દિવસ |
| Age | Updated | અપડેટ |

The strike-by-strike chain view, the chips, the legend, the filters and every message are translated as well.

## Settings (⚙ Settings)

Chosen on the page, remembered **in this browser only** (`localStorage`, wrapped so a private window simply forgets).

| Setting | Choices | Default | What it does |
|---|---|---|---|
| Language | English · ગુજરાતી | English | Every label and explanation |
| Table | Simple (9 columns) · Full (19) | Simple | Simple: stock, share price, call, put, expected move %, fear level, call/put change today, updated |
| Refresh the page every | Never · 30 s · 1 min · 5 min | 1 min | Reloads the page's view only — never asks the broker for more data |
| Mark a row as old after | 15 · 30 · 60 min | 30 min | Passed to `/api/stock-options/table?staleMin=` |
| Highlight a price change today of at least | Off · 10 · 20 · 30 · 50 % | 20 % | Marks a call or put whose price moved that much since today's first reading — stated on the page as a fact, not a signal |

**How the data is collected is shown, not editable here:** stocks read per minute (15) and minutes per full round (~14), from the server. Changing that changes broker call volume, which is a server decision (broker rate limits, 2026-07-27).

`?lang=gu` and `?setup=1` open the page that way for one visit without changing what the browser remembers, so a shared link shows what the sender saw.

## Checks

Page script parses; `ui-shell` and `catch-triage` pass; headless-Edge screenshot in Gujarati with settings open shows all labels translated, big-change highlighting and the ↻ marker.
