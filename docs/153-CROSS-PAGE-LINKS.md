# 153 — Every entity on screen leads to its page

2026-09-15. The operator asked for the bot's pages to be linked to each other:
a stock to its details, and "many such combinations". This document records what
was measured before, what was built, and what was verified in a real browser.

---

## 1. WHAT EXISTED BEFORE

Measured across all 33 pages in `public/`:

| | |
|---|---|
| deep links between pages | **2** — universe → stock, dashboard → strike-history |
| pages that read `?inst=` | **1** — strike-history.html |
| stock symbols rendered as plain text | screener, watchlists, F&O monitor, agents |
| instrument names rendered as plain text | dashboard regime box, index cards, signals table |

And one link that existed was broken: `watchlists.html` linked
`/stock.html?symbol=…` while `stock.html` reads only `?q=`. Clicking a watchlist
symbol opened an empty Stock View.

---

## 2. WHAT WAS BUILT

### `public/js/links.js` — one entity, one URL, one place

`window.agLinks` builds every cross-page link:

| call | produces |
|---|---|
| `stock(sym)` / `stocks(list)` | `/stock.html?q=SYM` — the parameter stock.html actually reads |
| `inst(inst, page)` | `/<page>?inst=NIFTY` |
| `strike(inst, strike, type)` | `/strike-history.html?inst=…&strike=…&type=…` |
| `helpUrl(doc)` | `/help.html?doc=…` |
| `applyInstFromUrl({click \| select})` | opens a page ON an instrument by pressing the page's own tab or select |

Design rules:

- **A page keeps its own instrument switch.** `applyInstFromUrl` presses it; it
  never introduces a second copy of the state. It runs only when `?inst=` names a
  real instrument and that instrument is not already active.
- **Text is escaped and hrefs are URL-encoded in one function.** A symbol such as
  `L&T FINANCE` becomes `q=L%26T%20FINANCE` in the href and `L&amp;T` in the text.
- **A link inside a clickable card opens the entity, not the card.** Every link
  carries `onclick="event.stopPropagation()"`.
- **An entity with no page is text.** `inst('FINNIFTY', …)` returns plain text; a
  strike of 0 returns text. A link to nothing is worse than none.
- Links inherit their cell's colour and show a dotted underline, so a table of
  symbols does not turn blue.

### Pages that can now be opened on an instrument

`/oi.html?inst=SENSEX`, and the same for heatmap, chart, greeks, capture,
pattern-signals, pop, payoff, signal-heatmap and strategy. Ten pages, plus
strike-history which always could.

### Pages that now link out

| page | what became a link | goes to |
|---|---|---|
| screener | every symbol | Stock View |
| watchlists | every symbol | Stock View, ProPicks tab — **and the broken `?symbol=` is gone** |
| F&O monitor | every symbol in an alert | Stock View |
| agents | the analyst's last symbol | Stock View |
| dashboard | regime box instrument | OI analysis |
| dashboard | index card name | option chain heatmap |
| dashboard | signal row instrument | signal heatmap |
| signals4 | instrument cells | pattern signals / signal heatmap / OI |
| signals4 | buy and sell strikes | strike history |
| strangle monitor | CE and PE strikes | strike history |
| OI analysis | buildup strikes | strike history |
| heatmap | every strike | strike history |
| readiness | every check | the page where that blocker is worked on |

---

## 3. VERIFIED IN A REAL BROWSER

Headless Edge at 2560×1330 against the running server, which serves the page
files from disk, so no restart was needed.

| page | result |
|---|---|
| ten `?inst=` pages | every one opened on the requested instrument; zero page errors; zero scroll |
| dashboard, signals4, oi, heatmap, strangle-monitor, watchlists | links present (9, 46, 13, 31, 6, 3); zero scroll |
| `/stock.html?q=TCS` | opens with TCS in the search box — the watchlist link now works end to end |
| screener, F&O monitor | zero links at the moment of measurement, because those tables had no rows to render; the wiring is pinned by the static test |

`test/ui-links.test.js` — 70 assertions — pins the module's URL contract, the
include order on every page, every link site, the `?q=`-not-`?symbol=` rule, and
that every readiness target page and check id exists. `test/ui-shell.test.js`
still passes: the rail and the viewport-fit ratchet are untouched.

---

## 4. THREE THINGS THE BROWSER CAUGHT THAT THE STATIC TEST COULD NOT

**chart.html threw on `?inst=`.** The deep-link call was placed mid-script; the
click it presses calls `build()`, which reads a `let` declared 200 lines lower.
`ReferenceError: Cannot access 'indOverlay' before initialization`. Moved to the
end of the script. The same rule is now written at the call site and in memory:
the deep-link call runs last.

**capture.html opened on "All".** The call sat inside `setMode()` and ran before
the page's own boot path reset the select. Same fix: last in the script. Verified
after: `?inst=SENSEX` → SENSEX, `?inst=BANKNIFTY` → BANKNIFTY, no parameter → All.

**pattern-signals.html had a pre-existing syntax error.** The browser reported
`Unexpected identifier 'confidence'` on the page with or without a parameter, and
the same error is in the staged copy. An HTML comment inside a template literal
used backticks around two words, and the backticks closed the string. Every tab
button on that page had been dead. Changed the backticks to quotes; the page's
inline script now parses and `?inst=NIFTY` selects NIFTY.

---

## 5. NOT DONE, STATED

- **readiness.html scrolls 359 px**, with or without today's change. It does not
  opt into `fit.js`. That predates this work and is a separate fix.
- Every page that shows an entity is not yet covered. Pages that render no entity
  text today (health, market-data, trade) gained nothing, and some panels on the
  wired pages still print an instrument or strike as text. The pattern for adding
  one is now one call.
- Zero links were observed on screener and F&O monitor only because they had no
  rows at the moment of measurement.

---

## 6. STATE

| | |
|---|---|
| new | `public/js/links.js`, `test/ui-links.test.js` |
| changed | 19 pages under `public/` |
| Node suite | see the final run in the session summary |

Nothing is committed.
