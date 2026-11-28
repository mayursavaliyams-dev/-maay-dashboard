# Bot Health Audit (AI) — 2026-11-09

Plan item #3 of docs/AI-KEY-BEST-USE-PLAN-2026-11-09.md: nightly AI health/log audit in simple Gujarati.

## Flow
1. COLLECT (read-only, 0 broker calls): server.log lines since last audit (byte offset in
   `data/bot-audit/state.json`; first run = last ~6 MB / 30k lines) grouped into error signatures
   (numbers/hashes masked) with counts; by-design banners ("orders refuses", "untraded leg refused") excluded;
   boot-reasons since last audit; watchdog lines; `/healthz`; `/api/news-ai/status`; last 3 daily-research lines.
2. ASK once (haiku via gateway) with the compact evidence (≤ 30k chars), never the raw log.
3. VALIDATE: item kept only if its signature exists in our evidence (or empty for non-log facts); level must be
   RED/AMBER/GREEN; **count always from our tally**, never the model's.
4. SAVE `data/bot-audit/YYYY-MM-DD.json` (runs appended, never overwritten/deleted). AI off / gateway down →
   evidence still saved, status AI_UNAVAILABLE / AI_NO_ANSWER.

Schedule: in-server timer, once per IST day at/after 18:30. Manual: `POST /api/bot-audit/run` or the page button.
API: `GET /api/bot-audit/latest`, `GET /api/bot-audit/day/:day`. Page: `/bot-audit.html` (rail → Live → 🩺).

Cannot: order, restart, edit, delete (test-enforced source check). Advice only.

## Real findings it is built to surface (measured 2026-11-09, last 30k server.log lines)
| Signature | Count | Meaning |
|---|---|---|
| `[ema-vix-forward] mount failed … fs is not defined` | 15 (every boot) | module never starts — `server.js:15560` uses `fs` where it is not in scope |
| Dhan `/v2/optionchain` "Too many requests" (oi-snap-tick, regime-spot-pcr, agents-master) | 17 | broker rate limit reached |
| watchdog "health did not answer" | 3 | during restarts — expected |
(Not fixed here: this session's scope is API-key/AI work; the auditor reports, the owner decides.)

## Tests
`test/bot-auditor.test.js` 13/13 (grouping, noise filter, validation drops invented signatures, our counts,
offset → only new lines, append-not-overwrite, AI-off / gateway-down paths, no order/delete/restart code).

## 16:30 run (Sonnet) — fixes after review
- Facts correct, but it reported the superseded 2026-11-03 KEY_INVALID lines as current and told the owner to
  change the key (the key works). Evidence now carries `dailyResearchLatest` + `dailyResearchHistory_superseded`
  + `aiKeyNow` (/api/claude-status); the prompt forbids a key-change advice unless the LATEST run says KEY_INVALID.
- Prompt asks everyday Gujarati with technical words kept in English.
- The RED `ema-vix-forward: fs is not defined` was a false alarm: server.js used a bare `fs` that is not a
  top-level name there; the module file is not installed. Fixed to `require('fs')`, and it now logs
  "not installed" instead of an error.

## 16:35–16:43 IST — Gujarati quality fixes (4 owner-authorised restarts, last boot 1794222781671)
- "Keep technical words English" made the model answer in ALL English → `isGujarati()` check: an answer whose
  lines carry no Gujarati script is asked again once; still English → `langOk:false`.
- Gateway `/v1/models` lists newer models; Gujarati writer default moved `claude-sonnet-4-6` → `claude-sonnet-5-5`
  (`AI_GU_MODEL` overrides) for the auditor and NSE summaries. Price row already in config/api-prices.json.
- `claude-ai.js` real bug: the response was built with `raw += chunk`, which corrupts a multi-byte UTF-8 letter
  split across two chunks (proved: `ગુજરાતી` → `���ુજરાતી`). Now bytes are collected and decoded once.
- Prompt carries one plain-Gujarati example sentence, and a start-bot.ps1 boot with clean:false is a planned
  restart, not a crash.
- Result: langOk true, 0 dropped, readable Gujarati. Remaining slip: it rated the 4 missing IV snapshots RED
  (AMBER fits better).
