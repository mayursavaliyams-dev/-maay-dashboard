# RSS at Feeder scale (5,000–15,000 feeds) — research and operating guide — 2026-11-26

## ગુજરાતી સાર
- **આપણો હેતુ:** Feeder નું subscription ન લેવું પડે. એ માટે bot નું પોતાનું RSS engine 5,000–15,000 feed સંભાળી શકે એવું બનાવ્યું છે.
- **હાલ:** 8,891 feed import થયા છે. તેમાંથી 1,548 ચાલુ છે અને 155 site પરથી આવે છે. Engine bot થી **અલગ process** માં ચાલે છે, એટલે bot ધીમો પડતો નથી.
- **સૌથી મોટી મર્યાદા:** 8,891 માંથી **7,848 feed Google News ની search links** છે. Google એકસાથે બહુ માગણી થાય તો રોકી દે છે (HTTP 429). એટલે Google ને દર 5 સેકન્ડે ફક્ત 1 માગણી મોકલાય છે, એટલે કલાકમાં ~720. પરિણામે Google ના 1,098 ચાલુ feed દરેક ~1.5–4 કલાકે એક વાર તપાસાય છે.
- **ઝડપી સમાચાર:** ઝડપી સમાચાર માટે સીધા publisher ના feed (NSE, ET, BS, Mint…) વધુ ઉપયોગી છે. આ feed T0/T1 tier માં 1–5 મિનિટે તપાસાય છે.
- **Link ઉમેરવી કે કાઢવી:** RSS Feeds page પરથી કરો. Folder કે feed ચાલુ/બંધ કરી શકાય છે. Engine 60 સેકન્ડમાં ફેરફાર લઈ લે છે.
- **મહિને એક વાર તપાસ:** ભૂલ વાળા (parked) feed તપાસો, 90 દિવસથી નવી item ન આપતા feed ને T5 માં ખસેડો, અને નવી link audit CSV માં ઉમેરો.

## 1. What was measured (live engine, first minutes after start, 26-11 21:14 IST)

| Item | Value |
|---|---|
| Feeds imported | **8,891** = v1 254 + owner audit 1,021 + owner OPML v3 7,616; duplicates skipped 249, bad URLs 3 |
| Enabled | 1,548 |
| Hosts | 155 |
| Biggest host | `news.google.com` (7,848 feeds, 1,098 enabled) |
| Fetches | ~30 / min |
| 304 Not Modified | ~3 / min (conditional GET working) |
| New articles | 10,400 in the first 160 s (mostly backlog; backlog never tags alerts) |
| Duplicates removed | 4,375 duplicate articles, 68 same-story repeats (clusters 9,521) |
| Issuer matches | EXACT (title names the issuer) 726 · description only 163 · query only 289 · none 9,222 |
| Engine process memory | 127 MB RSS, heap 35 MB |
| Engine event loop (its own process) | p50 25 ms, p99 81 ms. The bot's loop is not involved. |
| Google | 1 × HTTP 429 → whole-host cool-down 15 min (by design) |

Feeds and enabled counts by tier:

| Tier | Meaning | Feeds | Enabled | Interval (base / min / max) |
|---|---|---|---|---|
| T0 | exchange & filings (NSE/BSE/SEBI/RBI) | 122 | 63 | 2 m / 1 m / 10 m |
| T1 | major business news | 278 | 159 | 5 m / 3 m / 30 m |
| T2 | Google News fast queries (F&O issuers) | 1,090 | 1,090 | 60 m / 30 m / 4 h |
| T3 | general news / macro | 407 | 228 | 30 m / 10 m / 2 h |
| T4 | slow aggregator queries | 6,758 | 8 | 6 h / 2 h / 24 h |
| T5 | dormant / reference (NAV, annual) | 236 | 0 | 24 h / 6 h / 72 h |

## 2. How a Feeder-like engine scales (what was built)
1. **Scheduler is a min-heap on next-due time.** Only due feeds are touched, so 15,000 feeds cost nothing while idle.
2. **Interval per tier, adaptive.**
   - When a feed has new items, its interval moves toward half the observed gap between them, never below the tier minimum.
   - When the server answers 304 or there is nothing new, the interval grows ×1.25 per poll, up to the tier maximum.
   - Night (23:30–07:30 IST): T0–T2 poll 2× slower.
3. **Conditional GET.** ETag / Last-Modified are stored per feed. A 304 costs ~1 KB instead of the whole feed.
4. **Per-host politeness.**
   - Default: 2 fetches at a time and ≥1 s between starts per host.
   - `news.google.com`: 1 at a time, 5 s apart.
   - A 429 or 503 cools the whole host (Retry-After, default 15 min).
   - If a host has many feeds, every interval stretches to what the host can actually serve.
5. **Errors.** Back-off ×2 per failure, capped at 6 h. After 8 failures in a row the feed is **parked** and re-checked once a day; one success un-parks it.
6. **Isolation.** The engine is a child process (`rss-feeds/engine.js`) with 1 GB heap and a minimal environment: no broker or AI credentials. It writes files only. The bot reads `stats.json`. If the child exits it is restarted with back-off.
7. **State persistence.** State is saved every 60 s, so a restart resumes where it stopped (no thundering herd). Seen article keys are kept for 14 days.
8. **Safety.** Feed text is untrusted data. The SSRF guard stays in place: ports 80/443, public DNS only, ≤3 redirects, size and time caps.

## 3. News analysis quality
- **Dedup.** Canonical link (Google article id, tracking parameters stripped), plus guid, plus a normalised-title hash.
- **Story clusters.** Similar normalised titles within 36 h are one story; ONE-SIDE gets one row per story per symbol.
- **Issuer matching.**
  - It uses the NSE F&O issuer list (218 rows), ticker and ISIN in the title, legal names and `config/symbol-aliases.json`.
  - EXACT means the title names the issuer. Only EXACT rows and macro MARKET rows go to the ONE-SIDE news archive.
- **Backlog rule.** A feed's first fetch is marked backlog and never tags an alert.
- **Precision sample (26-11, 40 EXACT rows):**
  - 14 were macro MARKET rows (central banks, BLS, EIA): correct by design.
  - Of 26 stock rows, **22 were right (85 %)**. The 4 wrong ones:
    - SBI MF scheme notice → SBIN
    - Reliance Capital → RELIANCE
    - Reliance General Insurance → RELIANCE
    - a description-only SWIGGY tag on a Zomato story
  - All 4 are fixed:
    - mutual-fund scheme notices → no issuer;
    - negative aliases for RELIANCE and SBIN;
    - an EXACT row keeps only the issuers named in its title.
  - Re-check after the fix: the 4 cases give no match / ETERNAL only, and the controls (RIL, HDFC Bank, SBI) still match.

## 4. How many links are worth it
- **Speed comes from direct feeds, not count.**
  - Direct publisher and exchange feeds (T0/T1, ~220 enabled) deliver most of the fast, issuer-named news.
  - Google News queries add coverage, but Google allows only ~720 fetches/hour per IP. So beyond ~1,100–1,500 enabled Google feeds, each one is polled less often and adds little.
- **Practical ceiling at the current settings:**
  - Direct feeds: ~2,000–3,000 enabled feeds polled every 5–30 min ≈ 100–300 fetches/min. That is trivial for the child process (~127 MB).
  - Google: ~1,100–1,500 enabled.
  - Up to 15,000 can be listed; the rest stay as T4/T5 (slow, or off until needed).
- **Bandwidth estimate:**
  - Typical feed 30–100 KB at 200 OK, ~1 KB at 304.
  - At 300 fetches/min with ~60 % 304 ≈ 4–8 MB/min ≈ 0.3–0.5 GB/hour during the day; much less at night.

## 5. How to add / update / retire links
- **Add.** Use RSS Feeds page → Add, or put the feed in the audit CSV / OPML and re-import (import keeps owner on/off choices via `ownerSet`).
- **Turn on/off.** `POST /api/rss/engine/enable {id | folder, enabled}` (the page buttons). The engine reloads within 60 s.
- **Monthly review:**
  1. Parked feeds (8+ failures): fix the URL or turn off.
  2. Feeds whose last item is older than 90 days: move to T5.
  3. Google 429 counts: if cool-downs repeat daily, turn off the least useful Google folders.
  4. Precision sample: 40 EXACT rows → add negative aliases for the wrong ones.
- **Never import** the audit's `02_direct_links_NO_IMPORT.csv` rows. Treat aggregator / forum feeds as low-specificity: an issuer named only in the description does not tag.

## 6. Rollback
`config/rss-engine.json` `"enabled": false`, then restart. The v1 30-s poller over `config/rss-feeds.json` runs exactly as before.

## 7. Offline load test: 15,000 synthetic feeds (`node tools/rss-loadtest.js --feeds 15000 --concurrency 32`, 26-11)

Setup: 150 hosts, 20 items per feed, a local server only, and a mix of 200 / 304 / slow / HTTP 500 / empty responses.

| Pass | Wall time | Feeds/s | CPU per feed | New items | Engine event loop p50 / p99 | Heap |
|---|---|---|---|---|---|---|
| Cold (every item new) | 6,352 s (106 min) | 2 | 424 ms | 255,840 | 1.1 s / 12.5 s | 193 MB |
| Warm (2 new per feed) | 745 s (12.4 min) | 20 | 50 ms | 32,510 | 0.17 s / 11.0 s | 216 MB |

Peak process RSS was 1,113 MB. That figure includes the test's own local HTTP server, which runs in the same process.

**Reading:**
- Fetching and parsing are cheap. The cost is per-article analysis: issuer matching plus story clustering, about 20 ms per article on a cold pass.
- That cost blocks only the engine's own process. The bot is isolated from it.
- At today's scale (~1,550 enabled feeds), live measurement is healthy: engine event loop p99 81 ms, 127 MB.
- With all 15,000 feeds enabled and a cold start, the backlog takes ~1.75 h to clear. After that, steady state is ~12 min per full sweep.
- Before enabling thousands more feeds, optimise the per-article matcher (pre-filter candidates by token index) and the cluster lookup.
