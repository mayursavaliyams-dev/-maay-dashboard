# Bot Guide — API contract (S1 T306, moved here from docs/BOT-GUIDE.md on 27-11; BOT-GUIDE.md is now the live-built guide)

INFO_ONLY. No AI call, no network, 0 Dhan, no write. Page: `public/bot-guide.html` (S2, ab61ae5f3).

## Files
- `bot-guide/guide.js` — pure core: `load()`, `validate()`, `summary()`, `ask()`.
- `bot-guide/mount.js` — GET routes; mounted in `server.js` next to the ema-vix-forward block.
- `test/bot-guide.test.js` — 6 tests (incl. the held S2 preview file validates).

## Data
First file that parses AND validates wins (fail-closed, 60 s cache):
1. `data/bot-guide/guide.json` (optional, owner/S1 curated)
2. `public/bot-guide-preview.json` (S2 cited preview)

Shape (same as the S2 preview): `sections[{id, facts[{text, source}]}]`, `timeline[{time, text, source}]`,
`off[{text, source}]`, `seedQuestions[{question, answer, sources[]}]`.
Cited-only rule: a fact / seed without text or without a source is dropped; a section without facts is dropped.

## Routes
- `GET /api/bot-guide/summary` → 200 `{ok:true, infoOnly:true, data:{sections, timeline, off, seedQuestions, origin, generatedAt}}`;
  503 `{ok:false, code:'NO_GUIDE_DATA'}` when no file validates.
- `GET /api/bot-guide/ask?lang=gu&q=<text>` → 200 `{ok:true, data:{answerGu, mode:'SEARCH', sources, match:'EXACT'|'WORDS'}}`;
  no match → 200 `data:{found:false, code:'NOT_FOUND', answerGu:'', sources:[]}` (never invents text);
  400 `EMPTY_QUESTION` / `QUESTION_TOO_LONG` (>300 chars); 503 `NO_GUIDE_DATA`.
- Matching: exact seed question (case/space/punctuation-insensitive) → else best overlap of ≥2 words over seeds and facts.

## Activation
Routes load only after the next permitted `server.js` restart (outside market hours, ≤1/hour, tests first).
Until then the page's 404 fallback to the preview file is correct.

## Sample ask
`GET /api/bot-guide/ask?lang=gu&q=બોટ ક્યારે ચાલુ થાય છે?` →
`{"ok":true,"infoOnly":true,"data":{"answerGu":"08:50 IST માટે Antigravity-Bot-Auto-Start રાખેલું છે.","mode":"SEARCH","sources":["docs/056-USER-MANUAL.md:104"],"match":"EXACT"}}`
