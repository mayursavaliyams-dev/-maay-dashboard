# 253 — Auto-open the Angel One chart from "↗ Broker" (userscript)

Status: built 2026-10-13 by S1 on the owner's order (no push). Files:

- `public/userscripts/ef5x-angelone-chart.user.js` — the Tampermonkey / Violentmonkey script.
- `public/userscripts/README.html` — the install page, served at `/userscripts/README.html`.
- `test/userscript-angelone.test.js` — 14 checks, run in headless Edge against a mock page.

The dashboard side (the named tab and the link template) belongs to S2 (T176) and S1 (T179, brokerChart config); see §3.

## 1. Flow

1. "↗ Broker" (or a long-press on the phone) copies the exact contract name. It then opens
   `https://www.angelone.in/trade/tradeone/chart#ef5x=<encodeURIComponent(contractName)>`
   in the tab named `angelone-chart`. The next click changes only the `#…` part, so the page does not reload.
2. The userscript runs at page load and on every `hashchange`. It reads `#ef5x=`.
3. It finds the TradingView chart. This is a measured fact from Angel One's public JS bundle (2026-10-13): the chart is the TradingView charting library in a same-origin `iframe[id^="tradingview_"]` inside `#tv-module-chart-container`.
4. It opens the chart's Symbol Search (`#header-toolbar-symbol-search`).
5. It types the text and waits up to 5 s for results. It then clicks the first row that matches:
   1. the row whose description equals the contract;
   2. the same text with ".00" stripped ("CE 280.00" → "CE 280"). The script retries the search with that text, so the link always carries the exact name;
   3. otherwise the first F&O row, with a toast saying it was not exact.
6. On success it closes the search and clears the hash. A toast reads "EF5X: opened <contract>".
7. On failure the text is left in the search box. A toast reads "EF5X: not found — pasted text, choose manually".

## 2. Safety (owner rules)

**What it may click:**
- the Symbol Search control;
- elements inside the Symbol Search dialog. A click outside the dialog throws.

**Click guard:** a click is refused if the element, or its button/link/role=button ancestor, has text, aria-label, title or data-name matching `buy|sell|order|position|modify|exit|square off|trade|place`.

**No dialog:** the script aborts with a toast and clicks nothing.

**What it never does:**
- no network calls: `@grant none`, no `@connect`, and no fetch/XHR/WebSocket/beacon in the code (a static test checks this);
- no storage, cookies or credentials;
- it reads nothing outside the dialog except to find it.

**Selectors:** all of them are in the `CONFIG` block at the top of the script.

## 3. Dashboard side (handed over)

**S2 (T176), `public/js/contract-name.js` `openBroker()`:**
- Today it calls `window.open(url, '_blank', 'noopener,noreferrer')`. To reuse ONE tab it must call `window.open(url, 'angelone-chart')` without noopener.
- Reason: a named tab on another origin is reused only by a page that is "familiar" with it. That means it was opened without noopener.
- Trade-off: the Angel One tab gets `window.opener` (our dashboard). Angel One is the owner's broker, so this is acceptable. With noopener, every click opens a new tab; the userscript still works there.
- The clipboard copy stays as the fallback.

**S1 (T179):** set the brokerChart config through `/api/config/change`:

| Key | Value |
|---|---|
| broker | `Angel One` |
| baseUrl | `https://www.angelone.in/trade/tradeone/chart` |
| symbolUrlTemplate | `https://www.angelone.in/trade/tradeone/chart#ef5x={SYMBOL}` |

- The validator must allow `{SYMBOL}` in the fragment.
- `{SYMBOL}` is already filled with `encodeURIComponent(text)` by `brokerTarget()`.

## 4. Tests and limits

**What the test covers** (`test/userscript-angelone.test.js`, headless Edge, mock TradingView DOM):
- stock CE, stock PE and NIFTY weekly;
- a search that finds nothing for "280.00" but finds "280";
- a decoy "CE 2800" row, which is never chosen;
- Buy buttons in the header and in every row, which are never clicked;
- hashchange in the same tab with no reload;
- the not-found case, where the text is left in the box;
- the no-search page, which aborts with nothing clicked;
- a static check for no network or storage use.

**NOT verified on the real Angel One page.** It needs a login, and sessions never handle broker credentials. The selectors are TradingView's standard data attributes; Angel One's own row text, exchange tags and class names are unknown. The owner runs the README test buttons once. If something fails, the toast says where, and the fix goes in `CONFIG`.

**Known limits:**
- Angel One's bundle disables `header_symbol_search` in scalper mode, and on some web modes it is enabled only for PROTRADER. In those modes the chart has no Symbol Search, and the script aborts with a toast.
- Angel One may name F&O contracts differently, for example "AMBUJACEM 27OCT26 280 CE". In that case the exact match fails and the first F&O row is opened with a warning toast. A third query variant can be added in `variants()` once the real format is seen.

## §T201 — test made deterministic (S1, 2026-10-13 23:0x)

**Problem.** `test/userscript-angelone.test.js` failed once under full-suite load (22:09 run, shard 1) and passed alone (14/14). The failure output was not kept, so the exact failing step is **Unknown**.

**Measured (tmp/s1-t201-load.js, 6 copies at once, 0 broker calls).** With the shipped timings (`waitResultsMs` 5000, `toastMs` 5000) every query the mock answers with nothing costs a full 5 s. The "not found" step makes 2 such queries, so it used **10.8 s of its 15 s wait** (72 %); the whole test took **65 s**. Also, the toast is removed after 5 s, while the test reads it after seeing it — a slow machine can lose it in between. Under this 6× load the old version still passed 6/6, so the load cause is **Estimated**, not reproduced.

**Fix (test only; the userscript is unchanged).** The headless part injects a copy of the script with fixture timings: `waitResultsMs` 2500 (the mock answers after a 250 ms debounce, so this is still 10× the answer time) and `toastMs` 600000 (the toast stays until the page closes). A check confirms the shipped defaults were found and replaced. The test's own waits (15 s / 10 s) are **unchanged** — no limit was raised.

**After (same load).** Not-found step **5.9 s of 15 s** (39 %); whole test **26–27 s**; 6/6 pass; 15 checks (was 14 + the fixture check).
