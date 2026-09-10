# 125 — The dashboard is a budget: every tab on one screen

Rewritten 2026-09-09. `public/dashboard.html`, 12 new assertions in
`test/ui-shell.test.js`. Suite **140/141** — the one failure is the pre-existing
capture ratchet, unrelated to this and explained in §6.

Grades: **[MEASURED]** counted in a real browser by attempting to scroll ·
**[VERIFIED]** observed.

---

## 0. WHAT WAS WRONG

The operator reported that the tabs scrolled and the data did not show properly.
Measured on the running server at three viewports, by attempting to scroll the
region rather than reading `scrollHeight`: **[MEASURED]**

| tab | 2560×1330 | 1663×1032 | 1440×900 |
|---|---|---|---|
| High / Low | 2.45 screens | 3.30 | 3.79 |
| Chain & Quotes | 1.45 | 2.56 | 2.95 |
| Signals | 1.63 | 3.50 | 2.41 |
| **Book & P&L** | **6.55** | **14.53** | **14.94** |
| Health | 1.25 | 1.36 | 1.59 |
| **All** | **17.15** | **23.60** | **25.67** |

Every tab overflowed, at every size. The page itself never scrolled — `fit.js`
was bounding the region correctly — so the scrolling had simply been moved
inside, where it was still scrolling.

### The cause was not the data. It was the frame.

At 2560×1330, **607 of 1330 pixels were spent before a number appeared:**

| | |
|---|---|
| header | 83px |
| linked-view bar | 71px |
| index cards | 195px |
| tab bar | 57px |
| body padding | 32px |
| **wasted below the region** | **169px** |
| **left for data** | **723px — 54% of the screen** |

---

## 1. THE RULE, AND IT IS ONE RULE

Five accumulated `max-height` media queries were replaced by a single idea:

> **The chrome takes what it needs and no more. The pane grid takes exactly the
> rest and never scrolls. Inside a pane, a list longer than its share scrolls in
> its own card with its heading pinned.**

`overflow:hidden !important` on the region enforces the middle sentence — a tab
can no longer quietly grow past the screen. The `!important` is load-bearing:
`fit.js` sets `overflow` **inline**, and an inline style beats a stylesheet.

**Result, measured the same way:** **[MEASURED]**

| | 2560×1330 | 1663×1032 | 1440×900 |
|---|---|---|---|
| data region | **723 → 1052px** | 505 → 804 | 439 → 670 |
| every tab | **1.00 screens** | **1.00** | **1.00** |
| page scroll | 0 / 0 | 0 / 0 | 0 / 0 |
| clipped regions | **0** | — | — |

---

## 2. THE HONEST PART

A 340-row position book does not fit any screen at any density. A design that
claimed otherwise would be **hiding rows, not showing them**.

What is guaranteed is that the **tab** never scrolls: the layout is stable, every
heading stays on screen, and the only thing that moves is the inside of the one
list that is genuinely longer than the room it has — with its table header
pinned. The test asserts that **every** non-heading pane child is `overflow:auto`,
because `overflow:hidden` on the region without it would clip rows invisibly,
which is worse than scrolling.

Verified across all six tabs: **0 elements overflow without a scrollbar.**

---

## 3. WHAT CHANGED, AND WHAT DID NOT

**Three stacked chrome rows became one command bar** — 195px to 57px. Nothing was
deleted: the PAPER badge, the bot dot, the clock and market state, the linked-view
instrument selector, its strike, the moneyness chip and its price are all still
there, with the tabs between them.

**The brand block went.** The left rail already says which application this is,
and a logo is not information during market hours — it was the one thing on the
row that never changed. *(Chanel's rule: take one accessory off.)*

**The index strip moved below the controls**, directly above the panes. It is
context for the data, not part of the frame. Its sparkline is gone: it was the
largest piece of a 183px card and the only one carrying no number.

**The data type size was not touched.** `html{font-size:22px/24px}` above 1900px
is a documented measured decision about readability on the owner's panel.
Shrinking the numbers to win space would have traded the product for the frame.

---

## 4. FOUR DEFECTS FOUND WHILE BUILDING

**`align-items:start` was why a tall pane escaped its row.** An item that does not
stretch is sized by its content, and a `minmax(0,1fr)` row will not grow to hold
it — so it simply hung out of the bottom. With `align-items:stretch` every pane is
exactly its share. This was the single change that took the tabs from *"still
overflows"* to *1.00*.

**A hand-written chrome height left 121px of screen empty.** The first version
subtracted a constant. The rendered chrome and the constant disagreed — and always
will, the moment a chip wraps. The frame is a flex column now and the arithmetic
is the browser's.

**Three panes in two columns leave a hole.** High/Low and Book & P&L each had a
blank quarter while their long list was squeezed into half. The long pane now
takes the whole second column. On Book that took the closed-trades table from
**9 visible rows to 25**.

**Two truncated labels, both the same class of defect.** At half width the index
card rendered `BANKNIFTY 56,29` — *a truncated number reads as a different
number*. And the regime row rendered `BANKNIFTYSELL-ON` — two words touching read
as one. Both fixed by letting the content fit the width it is given rather than
assuming a width.

---

## 5. THE `ALL` TAB

Thirteen panes cannot be read as thirteen full panels. On **All** they are an
index of the whole system — four columns of compact tiles, each scrolling in
itself, so the tab answers *"is anything wrong anywhere"* in one look. The last
pane spans the final row, so the tab ends on a line rather than on a gap.

**17.15 screens → 1.00.**

---

## 6. WHAT IS STILL NOT TRUE

- **`capture-coverage.test.js` fails**, and it should. *"mean 118 minutes missed
  at the open, ceiling 117. This may only go DOWN."* That ratchet measures an
  operational fact, not this code: the 08:50 scheduled task is registered
  `LogonType: Interactive` with last result `0x800710E0` (win32 4320), so capture
  begins when the operator logs in. **The ceiling was not raised.** Raising it
  would silence the alarm rather than fix the task.
- **Not measured below 1200px.** There is a single-column breakpoint but the
  owner's panel is the stated target and that is what was measured.
- **Nothing here changes what the numbers mean.** This is layout. Every claim
  about the data itself is unchanged and still carries its own grade.

---

## 8. FULL VISIBILITY — what was measured, and what was chosen

The tabs fit; the question was how much of each list you can actually read. Measured
2026-09-09 at 2560×1330, content hidden inside panes: **[MEASURED]**

| tab | before this pass | after |
|---|---|---|
| Chain & Quotes · Trend Verify · Health | **0px** | **0px** |
| Signals | 65px | **41px** |
| High / Low | 350px | **221px** |
| **Book & P&L** | 6,589px | **4,939px** |
| **All** | 17,015px | **7,174px** |

The region is 98–100% used on every tab, so the layout wastes nothing. Four levers
were measured and the owner chose three of them.

### The one that was free — expand a pane

Every pane now carries **Expand**; it takes the whole tab, Escape restores, the
state is not persisted. Measured on *Open book*: visible body **452px → 983px,
+117%** — twice the rows, with no smaller type and no rows dropped.

**And it gives ZERO to a pane that already owns a full column.** *Positions & P&L
verification* was 1,051px before and after — width does not add rows. Recorded so
the feature is not later remembered as a fix for that table.

### The two with a cost, both chosen

- **Denser table rows** — 33px → **23px**. Book shows **30 → 44 rows** (+47%).
  Padding and line-height only; the text size is untouched.
- **Root font on the large panel** — 24px → **20px above 2400px**. This
  **reverses** the documented `AG-ROOT-SCALE` decision, which had raised the root
  because the dominant text rendered too small here. It is recorded as a reversal,
  not an improvement: more rows was chosen over larger type. The 1900–2400px band
  is left at 22px — that decision was about a different screen and nobody has
  looked at this on one.

### The counter that was flattering itself

The trades line read `showing 100/100`, which implied you were seeing everything.
Two things were wrong: the fetch is capped, so 100 was never the whole ledger, and
about 30 of those 100 fit the box. It now reads:

> **43 on screen · 100 of 100 fetched · scroll for the rest**

It recomputes on a tab change and a resize, because the table renders whenever
data arrives — usually while another tab is open — and **a hidden element measures
zero**. Until it can measure, it says nothing about the screen rather than guessing.

### All became an alarm board

All held every pane: **17 tiles at 202px**, 17,015px hidden. A tile that small
scrolls whatever you put in it, so "everything at once" showed less of each thing
than its own tab did.

The criterion for a place on All is one sentence, so it can be argued with:
**a pane belongs if it can tell you something is WRONG, or has CHANGED today.**

**Nine qualify** — High/Low levels, Performance, P&L verification, Open book,
Signals & regime, Live signals, *Has this ever worked?*, engine health, and
Gamma-Blast. The other eight are reference and are one click away on their own
tab. Three columns, tiles at 262px, **58% less hidden**.

### What still cannot be done

**131 rows in 1,051px is 8px a row.** That is not readable, and a design claiming
otherwise would be hiding rows rather than showing them. What the tab guarantees
is that the layout never moves and every heading stays on screen; the one list
that is genuinely longer than its room scrolls inside its own card, and now says
how much of it you are looking at.
