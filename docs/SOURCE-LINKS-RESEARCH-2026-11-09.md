# Source-link research module — baseline, design, pilot, tests (2026-11-09)

Owner request: build a safe, verifiable, READ-ONLY news research module over the owner's 8,578-link file
(`FNO_Stock_Market_Source_Links (3).txt`) using the existing Claude key. No orders, no live-setting change.

## 1. Baseline (measured 2026-11-09 16:45–17:10 IST)

| Item | Finding | Evidence grade |
|---|---|---|
| Link file | 8,578 lines, 712,491 bytes, LF, no BOM, sha256 `0ada179b…f68f`; (1) and (2) copies byte-identical | Measured |
| Structure | 8,578 https URLs, 0 blank, 0 invalid, 0 exact duplicates, 0 URL variants, 371 hosts | Measured |
| Biggest hosts | nsearchives.nseindia.com 2,388 · 5paisa 406 · mailcontent.icicidirect 304 · moneycontrol 252 · plindia 165 · icra 152 | Measured |
| "5 redacted" | No literal "redacted" marker exists. Exactly 5 rows carry signed-token query params (1× `channelToken` yes.bank.in, 4× `x-sign` library.e.abb.com). Treated as REDACTED: value replaced by `[REDACTED]`, never stored, never fetched | Measured; mapping to the owner's "5" is an inference |
| Earlier checkpoint | No machine-readable checkpoint found. `Downloads/verified_sources_report_gu_partial.pdf` (26-Oct 13:50 IST) states 1,571 of 8,578 checked, 7,007 remaining. "4,340 attempts" was NOT found anywhere locally | Measured (absence) |
| Claude integration | `claude-ai.js` (`ask()`, gateway Bearer auth, spend ledger) used by news-ai-tagger, nse-official-ai, bot-auditor; `ai-agent.js` for research tasks; daily runner. Working live today (ledger rows `claude-sonnet-5-5`, `claude-haiku-4-5`) | Measured |
| Existing news flow | all-stock-news, stock-news, news-ai-tagger (RSS→symbol), nse-official-ai (NSE filings/board meetings/SAST) | Measured |
| Dependencies | express 4.22.2, dotenv, node-fetch, ws, redis, yahoo-finance2. No HTML/PDF parser | Measured |
| npm audit (prod) | 3 findings in EXISTING express deps: proxy-addr CRITICAL (GHSA-jqcg-44mw-7w3h, IPv4-mapped IPv6 trust subnet — only matters with `trust proxy`, which server.js does not set), body-parser HIGH (GHSA-v422-hmwv-36x6, GHSA-27r3-jxmh-p828 DoS), qs MODERATE. Server binds 0.0.0.0 → LAN-reachable. Fix = `npm audit fix` (express patch upgrade) — NOT done, needs owner approval | Measured |

## 2. Design

```
links.txt ──import (offline)──► registry.json  (stable id, row, redaction, dup/variant, publisher class)
                                      │
                         run / pilot (--yes-network, small batches, checkpoint cursor)
                                      ▼
   net-guard (scheme/port/host, DNS once, every address public) ─► robots.txt (cached 24h)
                                      ▼
   safe-fetch (pinned IP, TLS verify, manual redirects re-checked, size/time caps, type allowlist, no cookies)
                                      ▼
   extract (no JS execution; title/meta/dates/text; CAPTCHA/login/paywall detection; PDF = metadata only)
                                      ▼
   status + relevance (F&O mention, title-weighted) + reliability prior + same-content hash ─► cache/<id>.json
                                      ▼
   analyse (SOURCE_LINKS_AI=1 + --yes-ai, call cap) ─► Claude (fenced untrusted text)
                                      ▼
   validate: our link only · F&O symbol mentioned · verbatim quotes · numbers in quote · dates in page
                                      ▼
   analysis.jsonl + registry.analysis  ─►  GET /api/source-links/* (only if SOURCE_LINKS_UI=1)
```

### Files (all new unless noted)
| File | Purpose |
|---|---|
| `source-links/registry.js` | parse, stable ids, redaction, duplicates/variants, publisher class |
| `source-links/net-guard.js` | SSRF guard (IPv4/IPv6/encoded/mapped/NAT64/6to4/Teredo, blocked names) |
| `source-links/safe-fetch.js` | guarded GET with pinned DNS, redirects, caps |
| `source-links/robots.js` | RFC 9309 subset |
| `source-links/extract.js` | bounded HTML/PDF/JSON/text extraction, wall detection |
| `source-links/runner.js` | checkpoint, batches, host pacing, Retry-After, retries, counts, rescore |
| `source-links/analyst.js` | Claude prompt + strict validation (default OFF) |
| `source-links/mount.js` | read-only GET routes |
| `tools/source-links.js` | CLI |
| `test/source-links.test.js` | 113 mocked checks |
| `server.js` (edit) | 6-line mount block, only when `SOURCE_LINKS_UI=1` |
| `.gitignore` (edit) | `data/source-links/` (third-party page text, never committed) |
| `.env.example` (edit) | flag placeholders, no secrets |

### Where data goes
- Outbound HTTP GET only to the hosts in the owner's file (plus their robots.txt). Headers: fixed UA, Accept,
  no cookies/auth/referer.
- Claude (gateway `claude.opuscode.pro` via the existing `.env` mechanism) receives ONLY ≤ 2,500 chars per page of
  already-public, already-fetched text, 4 pages per call, plus the F&O symbol list. Nothing from the bot's
  accounts, positions, keys or broker.
- Local: `data/source-links/` (gitignored).

### Cost estimate (official prices fetched 2026-11-09 16:48 IST, platform.claude.com/docs/en/about-claude/pricing)
Sonnet 5.5 $2 / $10 per MTok in/out; Haiku 5.5 $0.10 / $0.50 (prompts ≤ 100k). Rate-limit page: tier RPM/ITPM
apply to direct API; the RESELLER key has its own limits (60 req/min, 5-hour window of unknown size) — those govern.

Per call ≈ 5,000 input + 1,500 output tokens (ESTIMATE; Claude 4.7+ tokenizer ≈ 30 % more tokens).
| Scope | Calls | Haiku 5.5 | Sonnet 5.5 |
|---|---|---|---|
| Smoke test | 1–2 | ≈ $0.003 (≈ ₹0.25) | ≈ $0.05 (≈ ₹5) |
| 100 reviewed pages | 25 | ≈ $0.03 | ≈ $0.63 |
| All 8,578 (upper bound, if every page were relevant) | 2,145 | ≈ $2.7 (≈ ₹250) | ≈ $54 (≈ ₹5,000) |
These are list-price equivalents for the ledger; the owner's plan is a fixed reseller plan, so the actual extra
charge may be ₹0 — NOT verified. Calls are recorded in `data/api-spend/` as usual.

### Risks and rollback
- Websites may block (anti-bot) → recorded, never bypassed. NSE sites time out for non-browser clients.
- Copyright: cached text stays local, gitignored; Claude gets short excerpts for extraction only.
- Rollback: do nothing — the module is not wired into trading; the server mount is off by default; delete-free
  rollback = `git checkout -- server.js .gitignore .env.example` and leave the new folder unused.

## 3. Security review (findings → fix → retest)
| # | Severity | Finding | Fix | Retest |
|---|---|---|---|---|
| S1 | High (design) | Fetching owner-supplied URLs could reach internal services (SSRF) | net-guard: block private/loopback/link-local/metadata/CGNAT/multicast/reserved, IPv6 equivalents, mapped/NAT64/6to4/Teredo, IP literals in decimal/octal/hex, `localhost`/`.internal` names, userinfo, non-443 ports | 25 blocked-address + 15 URL-encoding checks PASS (mocked) |
| S2 | High (design) | DNS rebinding | resolve once, check every address, socket pinned to the checked address, SNI = hostname | pinned-lookup check PASS; redirect-to-metadata hop blocked PASS |
| S3 | Medium | Redirect to internal/http target | manual redirects, each hop re-checked, max 5 | 3 checks PASS |
| S4 | Medium | Huge/binary responses | 4 MB cap with stream abort, content-type allowlist, extractor reads ≤ 3 MB | PASS |
| S5 | Medium | Prompt injection in page text | page text fenced in `<source>` tags, fence-closing text neutralised, system prompt says ignore instructions; model output never executed; links always ours | PASS (mocked) |
| S6 | Medium | Fabricated facts/citations | verbatim-quote, number, date, symbol, source-id validation | 9 checks PASS |
| S7 | Medium | Secret in signed URLs | redaction before storage; test greps every state file | PASS |
| S8 | Low | Credentials/cookies leaking to sites | no cookie jar, fixed headers | PASS |
| S9 | High (existing) | npm audit: express deps | owner approval needed for `npm audit fix` | NOT RUN |
| S10 | Info | TLS | `rejectUnauthorized:true`, TLS ≥ 1.2, cert error = `tls_error` (no insecure fallback) | PASS (mocked) |
No control guarantees complete security.

## 4. Pilot (REAL network, 26 links, 2026-11-09 ~17:00 IST, 0 AI calls)
| Result | Count | Examples |
|---|---|---|
| reachable (HTML, text extracted) | 14 | sebi.gov.in, rbi.org.in, financialexpress (Kotak Q2, published 2026-10-24), icra, ril (RELIANCE in title), tata.com, eia, federalreserve, 5paisa, tickertape, screener, trent, sbi.bank.in, ET markets |
| reachable (PDF, text pending — no parser) | 6 | careratings, plindia, icicidirect, hdfcsec, motilaloswal, axisdirect |
| blocked_bot (anti-bot 403) | 4 | moneycontrol, infosys, pib.gov.in, tcs.com |
| timeout | 1 | www.nseindia.com |
| host paused (robots.txt unreachable) | 1 row (host has 2,388) | nsearchives.nseindia.com |
| redirect / stale / 404 | 0 observed | covered by mocked tests only |
Bugs found by the pilot and fixed (retested): F&O loader read 0 symbols (snapshot keys symbols by name);
anti-bot 403 labelled blocked_auth; "Reserve Bank of India" tagged BANKINDIA, "Indian banking" tagged INDIANB;
BSE/MCX exchange names tagged as companies. 113/113 PASS after fixes.

## 5. Not done / pending approval
- Real Claude smoke test (1–2 calls) — needs owner budget approval.
- Full batch over 8,547 pending rows — after approval of pace (polite: ≥ 2.5 s/host, ≤ 3 parallel).
- PDF text (3,000+ PDFs) — needs a parser; options: existing `pdftotext` binary (mingw64) in a sandboxed
  child process, or a vetted npm package — both are new execution surface → owner approval.
- npm audit fix — owner approval.
- Backtest/look-ahead review (STEP 6): no backtest is built by this module; any future study must use
  publication time (not fetch time) and out-of-sample data. NOT RUN.

## 6. How to run / stop / resume / rollback
```
node tools/source-links.js import "C:/Users/Admin/Downloads/FNO_Stock_Market_Source_Links (3).txt"
node tools/source-links.js status
node tools/source-links.js run --batch 25 --yes-network          # resume = run again (checkpoint cursor)
node tools/source-links.js stop                                   # running batch ends after current items
node tools/source-links.js unstop
node tools/source-links.js rescore                                # offline recompute from cache
SOURCE_LINKS_AI=1 node tools/source-links.js analyse --max-calls 1 --yes-ai   # after budget approval
node tools/source-links.js export                                 # CSV
```
From a Claude Code shell, strip `ANTHROPIC_*` env vars before `analyse` (else the gateway URL in `.env` is ignored).

## 7. Real Claude smoke test (owner-approved "Yes, run the test", 2026-11-09 17:22 IST)
`SOURCE_LINKS_AI=1 node tools/source-links.js analyse --max-calls 2 --yes-ai --model claude-haiku-5-5`
| Item | Result |
|---|---|
| Calls | 2 (cap 2), 0 failed, 0 invalid JSON, 8 sources analysed |
| Tokens / cost (ledger) | 4,570+3,593 in, 1,257+983 out; $0.001086 + $0.000851 = **$0.00194 ≈ ₹0.18** list-price (estimate was ≈ ₹0.25) |
| Validator drops | 3 "quote not found in page", 2 "number not in its quote", 1 "symbol not in F&O list" (TATAMOTORS) |
| Usable | 1 — KOTAKBANK RESULTS: 2 facts with verbatim quotes, published 2026-10-24 13:30 IST |
Findings:
- Source inconsistency surfaced: URL slug says "Rs 5634 crore", the article body says "Rs 5,645 crore". The kept
  fact quotes the body; the slug is not a source. Shows why facts must carry quotes.
- Limitation: quotes prove the words exist, not that the paraphrase is faithful (one fact said "completed its BSE
  listing" from a headline quote). Paraphrase faithfulness = human review / future check, NOT verified.
- Fix after test: a NO_EVENT page (RIL IR navigation) had counted as usable → `usable` now also needs an event;
  stored results re-validated offline (1 changed). 114/114 tests PASS.

## 8. Full batches started (owner "Yes, start batches", 2026-11-09 17:23 IST)
`node tools/source-links.js run-all --yes-network --batch 100 --concurrency 3 --max-hours 8` (background; 0 AI calls).
New safety rules before start: hosts with robots.txt unreachable are skipped at pick time (rows stay pending);
2 anti-bot/429 answers → whole host rests 24 h (`data/source-links/hosts/<host>.json`); 3 timeouts/network errors →
host rests 6 h. Tests 117/117. First batch (17:33 IST): 72 handled; moneycontrol, infosys, tcs paused 24 h (anti-bot),
nseindia.com 6 h (timeouts). Progress log: `data/source-links/run-all.log`. Measured pace ≈ 100 links / 10 min →
the 8-hour cap ends before all 8,456 pending; re-run the same command to resume from the checkpoint.

## 9. PDF text stage (owner "PDF start", 2026-11-09 ~18:00 IST)
- 4,190 of 8,578 URLs (49 %) are PDFs.
- Local parser measured: `C:\Program Files\Git\mingw64\bin\pdftotext.exe` = **Xpdf 4.00 (Glyph & Cog, 2017)**, bundled
  with Git — an old parser; later Xpdf/Poppler releases fixed memory-safety CVEs. Risk: a crafted PDF could crash or
  exploit it. Hardening in `source-links/pdf-text.js`: execFile without shell, EMPTY env (no API keys reach the
  child), timeout 20 s, 4 MB output cap, ≤ 20 pages, ≤ 15 MB input, own scratch file removed after use.
- Tested ONLY on a PDF the test builds itself: `test/source-links-pdf.test.js` 12/12 (text, injection-as-data,
  empty/scanned → PDF_NO_TEXT, corrupted → handled, scratch cleaned, no-shell). Runner tests 120/120.
- Engine is OPT-IN (`--pdf-engine xpdf`); downloaded PDFs have NOT been parsed yet — waiting for owner choice:
  (a) use the old local Xpdf with the hardening above, or (b) install Mozilla pdf.js (`pdfjs-dist`, pure JS,
  memory-safe; needs an npm download + `isEvalSupported:false` because of CVE-2024-4367).
- Commands after the choice: `node tools/source-links.js pdf --yes-network --pdf-engine xpdf --batch 25`
  (re-fetches PDFs whose text is pending; uses the same lock, so it runs after the link run ends) or add
  `--pdf-engine xpdf` to `run-all` so new PDFs are read during the run.

## 10. pdf.js stage (owner chose pdf.js, 2026-11-09 ~18:00 IST)
- Installed `pdfjs-dist` 6.5.438 (exact pin), `--omit=optional --ignore-scripts` (no native canvas). Backup of
  package files: `backups/pdfjs-install-20261109/`.
- Runs in a worker_thread: empty env, 512 MB heap cap, hard terminate on timeout, `isEvalSupported:false`
  (CVE-2024-4367), XFA off, no font loading. Use `task.destroy()` (v6 API).
- Fetch cap raised 4 MB -> 15 MB (annual-report PDFs). Real read-only check: 6/7 broker/company PDFs read in
  ~0.5-1 s each; the 15.7 MB one was truncated at the old cap.
- PII scrub: analyst e-mails / phone numbers masked as [EMAIL] / [PHONE] before storage and before any AI call.
  New offline command `scrub-cache` rewrote the 1,322 old cache files in place (325 changed, none deleted).
- BSE / MCX / IDEA now tag only on "<SYM> shares/stock/share price" (filings addressed to "BSE Limited" are not BSE Ltd news).
- 7 pending PDFs processed with pdf.js: reviewed 1,322 -> 1,328, usable 788 -> 794.
- Link run restarted: `run-all --pdf-engine pdfjs` (background, 8 h cap, STOP file to end).
- Tests: source-links 122/122, source-links-pdf 20/20 (mocked/self-made PDFs). Real network = the run itself.
- Still pending owner approval: `npm audit fix` (express deps), larger AI analyse batches, SOURCE_LINKS_UI=1 (restart).

## 11. AI analyse batch — owner OK "20 calls sudhi" (2026-11-09 ~18:00 IST)
- Model claude-haiku-5-5 via the existing gateway; cap --max-calls 20. Ledger (data/api-spend): 21 requests
  (one is the JSON-repair retry), 132,009 in / 21,324 out tokens, $0.0240 ≈ ₹2.26 (measured, not estimated).
- 80 sources analysed, all VALIDATED; 61 NO_EVENT, 22 without a valid F&O symbol; 102 quoted facts kept.
- 17 usable (fact + F&O symbol + event): BHARTIARTL, INFY, COFORGE, ADANIPOWER, TATASTEEL, YESBANK, ADANIENT,
  IDEA, SHRIRAMFIN, HINDZINC, KOTAKBANK, SUZLON, ETERNAL, COCHINSHIP, SBIN, MPHASIS, UNIONBANK.
  "Usable" = quotes match page text; NOT independently verified news, NOT a trade signal.
- Race fix: while a link run holds run.lock, analyse does not rewrite registry.json; analysis.jsonl is the
  record and already-analysed ids are skipped from it. Full output: data/source-links/analyse-run-20.json.

## 12. "Unlimited" run (owner: "api free che unlimited use karo", 2026-11-09 18:00-19:42 IST)
- Paced loop: 30 calls/chunk, 60 s pause, auto-stop on repeated failure. Ledger total for source-links-analyst
  today: 461 requests, 1,988,200 in / 492,477 out tokens, $0.4502 ≈ ₹42.28 (measured).
- Unique sources analysed 1,468: VALIDATED 1,296, AI_FAILED 172 (retryable). Usable (fact + F&O symbol +
  event, NO_EVENT excluded) 615 across 200 symbols. Events: RESULTS 199, OTHER 131, BROKER_VIEW 68,
  CAPITAL_ACTION 62, MANAGEMENT_CHANGE 34, DEAL_MA 32, LEGAL_REGULATORY 26, OPERATIONS 23, GUIDANCE 16,
  RATING 11, ORDER_WIN 11, MACRO 2.
- Fix 1: maxTokens 1800 -> 4000 (19/49 answers were cut off -> broken JSON).
- Fix 2: only VALIDATED ids are skipped; AI_FAILED / NOT_RETURNED stay retryable.
- Stop at 19:41 IST: gateway returned 0-token answers ~0.15 s apart = reseller 5-hour window exhausted
  (the key is free but NOT unlimited: 5-h window, 60 RPM, expires 2026-11-21). The bot shares this key, so its
  AI features may also be refused until the window resets. Remaining for analysis: 1,793 sources.
- Link run ended 19:37 IST: ~5,006 attempts, 4,678 reachable, 4,421 reviewed; 3,584 pending are on hosts that
  refused us (nsearchives robots.txt unreachable 2,388; anti-bot/429 24 h blocks ~1,196, expiring ~10 Nov 18:00 IST).
  Not bypassed. Re-run the same run-all command after the blocks expire.

## 13. Auto-resume run (2026-11-09 22:52 -> 2026-11-10 02:39 IST)
- Ran 13 full chunks, then the gateway window closed again at 00:39 IST; waited 2 x 1 h; ended "nothing left".
- Cumulative (since 2026-11-09 18:00 IST), measured from the ledger: 993 requests, 4,192,486 in / 1,093,900 out
  tokens, $0.9763 ≈ ₹91.69.
- Unique sources 3,261: VALIDATED 2,819, AI_FAILED 421, NOT_RETURNED 21. Usable (NO_EVENT excluded) 1,453
  across 211 F&O symbols. Events: RESULTS 486, BROKER_VIEW 239, OTHER 222, RATING 114, CAPITAL_ACTION 87,
  DEAL_MA 82, LEGAL_REGULATORY 68, MANAGEMENT_CHANGE 49, OPERATIONS 47, GUIDANCE 30, ORDER_WIN 22, MACRO 7.
- Bug found: when no link run held the lock, analyse wrote AI_FAILED / NOT_RETURNED results into the registry as
  `analysis`, so those 442 rows were never retried. Fixed (only VALIDATED is attached). The 442 rows were reset
  (`analysis` -> `analysisFailedAt`); registry backed up first as registry.json.bak-pre-failed-reset-*; the
  analysis.jsonl record is untouched. Run 4 (retry of the 442) is scheduled ~3 h later in the background.

## 14. Retry of the 442 failed (2026-11-10 05:48 -> 06:16 IST)
- 113 calls, 0 failed. All 3,261 analysed sources are now VALIDATED (0 AI_FAILED, 0 NOT_RETURNED).
- Usable (fact + F&O symbol + event, NO_EVENT excluded) 1,742 across 211 symbols.
- Cumulative ledger since 2026-11-09 18:00 IST: 1,111 requests, $1.1373 ≈ ₹106.81 (measured).
- Analysis queue empty. Remaining work: 3,584 links on hosts that refused us (re-run after ~10 Nov 18:00 IST);
  independent cross-checking of usable facts is still pending; output is research only, never a trade signal.

## 15. Evening re-run (2026-11-10 19:35-19:57 IST)
- Link run: +200 attempts (5,206 total, 4,986 unique tried), reachable 4,743, reviewed 4,486, blocked 330,
  robots_disallowed 110, pending 3,477. It ended after ~10 min because the same hosts refused again:
  moneycontrol / sebi / infosys re-blocked (anti-bot/429 strikes 3-4, new 24 h block), and
  nsearchives.nseindia.com robots.txt timed out again (2,388 rows). These sites refuse automated readers;
  daily retries will not change that. Not bypassed (owner rule 4).
- AI: +128 sources analysed (all VALIDATED). Totals: 3,389 analysed, 1,845 usable across 211 F&O symbols.
  Ledger since 2026-11-09 18:00 IST: 1,144 requests, $1.1831 ≈ ₹111.11 (measured).
- Option (needs owner decision): many nsearchives rows are exchange filings that the bot's existing official
  NSE feed already covers (nse-official-ai); match by symbol+date instead of re-fetching.

## 16. NSE-archive links vs the bot's official NSE feed (owner OK "ha, melvo", 2026-11-11, offline, 0 network)
- 2,388 nsearchives rows. Official feed held locally: data/nse-official/state.json (ann/bm/sast) +
  data/nse-filings/*.jsonl = 8,444 archive URLs, 5,177 symbol+date keys, date range 2026-10-28 .. 2026-11-14.
- Exact URL match: 0 / 2,388. Symbol+date match: 0. Reason: the link file's archive rows are dated
  2023-07 .. 2026-10-17 (parsed from file names), all BEFORE the feed's first day; 800 are iXBRL integrated
  filings whose names carry no symbol; 1,096 carry a symbol (821 F&O).
- Conclusion (measured): the feed cannot stand in for these old filings. No matcher code was added. The rows stay
  pending (robots.txt unreachable -> not fetched, not bypassed). New filings from 28 Oct onward are already
  covered by the bot's own official feed.
