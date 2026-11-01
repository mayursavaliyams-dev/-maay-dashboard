# P0 UI — S2 handoff (All Trades · AI Agent · API Keys)

**Date:** 2026-10-29 · **Owner lane:** S2 (frontend) · **Backend owner:** S1
**Status:** S2 UI COMPLETE + committed · S1 backend files UNTRACKED (S1 lane) · 0 Dhan calls · no restart, no push

This file is the single source of truth for what the P0 UI work is, where every
piece lives, what still needs S1, and what is **not** in scope. A fresh session
can pick up from here without re-reading the whole chat.

---

## 1. What the owner asked (P0, 2026-10-27 order)

One project task ("APDA PROJECT") with three UI features added to the existing
dashboard system — NOT a duplicated system:

- **TASK A — "All Trades" master dashboard:** every PAPER engine's recorded
  trades in one view (open / closed / rejected, per-engine P&L, today + total,
  unrealized, entry/exit + times, strike/expiry/CE-PE/lot, SL+target when the
  source has them, data source + last-updated, evidence drawer, filters, 30 s
  auto-refresh, stale warning, multi-leg positions).
- **TASK B — "AI Agent" tab:** prompt editor, provider (Claude/OpenAI/Gemini),
  model, Run/Cancel, read-only research tools, task status, history, Gujarati
  research output, token usage + cost, error/timeout messages.
- **TASK C — "AI API Keys" panel** beside login/settings: provider, masked key,
  save, test, default, rotate, delete (owner-confirm), connected status, usage.
- **Hard rules:** missing → "—"/Not Available (never 0), empty data never shown
  as 0, backend FAIL must not show as UI GREEN PASS, no confidence/prediction
  score without evidence, a 5 s screen refresh must not be labelled 5 s of fresh
  exchange data, no live-trading control on the page, keys never in localStorage,
  full secret never in logs.

## 2. What was BUILT (all S2-owned, all committed)

| Piece | File(s) | Test | Committed in |
|---|---|---|---|
| TASK A page | `public/all-trades.html` | `test/ui-all-trades.test.js` (24) | 26d711fc8 |
| TASK A logic | `public/js/all-trades.js` | (vm-sliced block) | 26d711fc8 |
| TASK B + C page | `public/ai-agent.html` | `test/ui-ai-agent.test.js` (25) | 26d711fc8 |
| TASK C keys panel | `public/js/ai-keys.js` | (render block in the test) | 26d711fc8 |
| Rail nav | `public/js/rail.js` (All Trades + AI Agent under *engines*) | — | 26d711fc8 |
| Progress log | `PROGRESS-S2.md` | — | 57506a35f |
| Key-store protection | `.gitignore` (`data/ai-keys/`, `data/ai-agent/`) | `git check-ignore` verified | 06edbe2c |

The test files run **bot-off** (they vm-slice the page's pure functions and mock
`fetch`) — no network, no live bot needed.

### How each page keeps the owner's honesty rules
- **All Trades:** every engine read is independent — one engine 404/500/OFFLINE
  adds no rows and never blanks or zeroes the others; KPI totals only sum
  engines that carry a real figure (offline engine is NAMED in a "missing" note,
  not zeroed); unknown unrealized legs are counted separately, never folded in;
  SL/Target and Pending render "—" with a named reason (those fields live in
  engine config, not the trade payload); Rejected rows come only from
  `/api/paper/gate` and are labelled a decision, not an executed trade; a fixed
  "Signal ≠ Execution" note is always visible.
- **AI Agent:** while the backend route is absent the run stays in labelled
  **MOCK MODE** (no provider called, nothing billed, output marked "not a
  result"); when the backend is live the task is read back through a **GET**
  (never a held POST); Cancel reaches the backend; no order/risk control exists
  on the page.
- **API Keys:** keys are only ever held in memory for the submit call, discarded
  on response; after a read only the **masked** form (first4…last4) is shown;
  without the backend the panel is MOCK MODE with the mutating buttons **disabled**;
  status chips (connected / not-tested / disabled / error) come straight from the
  backend, never from a green UI.

## 3. What still needs S1 (do NOT treat the UI as "live-proven")

The UI is complete and green, but it is only as real as the backend behind it:

- **S1 backend files are UNTRACKED:** `ai-agent.js`, `ai-keys.js`,
  `master-trades.js` + their `server.js` mounts. S1 owns committing them (or its
  21:00 push-gate). **Until S1 commits, a fresh clone will not have the routes.**
- **Live status at commit time:** `/api/master-trades`, `/api/ai-keys/health`,
  `/api/ai-agent/health` all answer **200** on the running boot — so the pages
  render real data now. Re-verify after any S1 restart; if a route regresses the
  UI degrades honestly to "route not readable / MOCK", which is the intended
  behaviour, not a bug.
- **Two module test files are missing on disk:** `test/master-trades.test.js`
  and `test/ai-agent.test.js` are absent (S1 was supposed to ship them; S1's own
  ROLLBACK doc lists them). Only `test/ai-keys.test.js` is present. S1 must
  restore/commit these two so the backend is independently tested.
- **Security (done by S2, keep it):** `data/ai-keys/` (encrypted `keys.json` +
  the `.secret` key-encryption-key) and `data/ai-agent/` are now **git-ignored**.
  This entry was lost in the 10-29 tree reset; S2 restored it (06edbe2c). Do not
  remove it — committing the KEK would make stored key ciphertext decryptable.

## 4. Verification already done (S2)

- `test/ui-all-trades.test.js` → 24 passed · `test/ui-ai-agent.test.js` → 25
  passed · `test/ui-shell.test.js` → 107 assertions passed (all bot-off).
- Headless Edge, 1366 px **and** 390 px, on `/all-trades` and `/ai-agent`:
  **0 horizontal overflow, 0 JS errors, 0 non-GET calls** on both pages.

### Known pre-existing red NOT caused by this work (flagged, not fixed —
another session's pages)
- `test/ui-qa.test.js` + `test/ui-bars-chip.test.js` fail because
  `public/backfill-board.html` (added 10-29 by the backfill session) is marked
  `data-ui="v2"` but does not load `ui-kit.js`. Out of P0 UI scope; route it to
  the session that owns `backfill-board.html`.

## 5. What is explicitly OUT of scope for this P0 UI task
- No live-trading / order / risk-setting control (owner rule) — the AI keys panel
  only saves/tests/rotates the key; it does not enable live trading.
- The 4-index EMA no-repaint / Contract Audit dashboard from the earlier "Gate 1"
  brief was a **report-only** step (analysis + plan), no UI built; if the owner
  wants that page built, that is a separate task to approve.
- No `git push` (owner standing rule: local commits only, S1's 21:00 gate pushes).

## 6. Resume checklist for the next session
1. `git log --oneline -6` → see `06edbe2c`, `57506a35f`, `26d711fc8`.
2. Confirm the 6 S2 files exist (they do) and re-run the two test files above.
3. `git status` → if `ai-agent.js / ai-keys.js / master-trades.js` are still
   untracked, that is S1's to commit — S2 should not commit S1 files.
4. If a restart happened, re-probe the three routes; UI degrades honestly if
   any 404s.
5. The 2 pre-existing red tests (ui-qa, ui-bars-chip) belong to the
   `backfill-board.html` session — do not fix them as part of P0 UI.
