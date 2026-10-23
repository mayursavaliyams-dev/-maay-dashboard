# ema-vix-forward.html — page + rail link commit (S2, T272, 2026-10-23)

## What this commit contains

Two S2-owned files that S1 asked to test + commit (MAILBOX 2026-10-22 22:3x, A27):

1. `public/ema-vix-forward.html` — the live page for the ema-vix-forward engine:
   VIX last/gate/open/closed cards, open-positions table, closed-trades ledger table.
   Reads `GET /api/ema-vix-forward/status` and `GET /api/ema-vix-forward/ledger` only;
   the page has no write action and no form. Null → "—". PAPER ONLY badge wording
   (no orders). Tinted cards mix the page tokens at 8 % (`--green` / `--blue` /
   `--red` over `--panel`); words on tints use the token colours, never a hex
   literal — the T260 contrast rule (docs/233 §T260).
2. `public/js/rail.js` — one line: the `/ema-vix-forward.html` link under the
   options group, tag "Paper · VIX>20 · CE 20d".

The test side: `test/ui-contrast.test.js` (S2-owned) gains 4 assertions
(18 total) that fail on a page that reintroduces a literal colour or the old
card tints.

## What this commit deliberately does NOT contain

- `ema-vix-forward.js` (the engine), the `server.js` mount,
  `data/ema-vix-forward/` state, `tools/bt-ema-vix-split.js`,
  `HANDOFF-EMA-VIX-FORWARD-2026-10-22.md`, `docs/EMA-ST-12Y-FULL-REPORT-*.md`
  and the 12-year study outputs — all of those stay UNTRACKED under A27 safe
  default: the owner's answer to A27 (commit-vs-wait on the engine code) is
  open, and S1's 10-22 nightly plan says the safe default is "stay untracked,
  no commit" until the owner chooses ક or ખ.
- `public/dashboard.html` — owner's 2026-10-22 full-page-scroll working-tree
  change (S1 10-23 11:3x run note: "dirty tree = other sessions' files … left
  untouched"). Not in this commit.

## Consequence to know (repo-integrity)

`test/repo-integrity.test.js` stays RED on this working tree until A27 is
answered. Its assertion is structural, not a gate on the page content:
`server.js:13622 require('./ema-vix-forward')` resolves to the UNTRACKED
engine file, so a fresh clone cannot boot that route. Committing the
S2-owned page + rail line does not change that state — it only makes the UI
half of the feature durable. The failure name, the owning decision (A27) and
the owner's two options are recorded here so the next session does not need
to rediscover them.

No restart was needed (the engine was already live on the 10-22 12:04 boot,
bootId 1792650841058 — S1 measured the route 200, VIX 15.86 < gate 20,
0 open positions, no signal fires below the gate; docs/EMA-ST-12Y-FULL-REPORT).

Tests at commit time: ui-contrast 18, ui-null-zero 64, ui-tv-dhan 14, ui-qa
150, fo-analyst 109, testing-rule 156, perf-budget 47 at baseline
61/78/304 (HEAD = 61/78/304, counts 61/78/304 — ratchet green since S1's
T273 morning commit); 67 of 68 ui-* files green; the one red suite is
ui-shell on the dirty dashboard.html (owner's full-scroll change; HEAD =
109 pass, measured by stash).
