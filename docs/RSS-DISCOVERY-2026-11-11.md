# RSS discovery over the owner's 8,578-link source file — 2026-11-11

Input: `FNO_Stock_Market_Source_Links (4).txt` (byte-identical to file (3); 8,578 links, 371 unique hosts).
Tool: `tools/rss-discover.js` (read-only; `source-links/safe-fetch` guarded GET, robots.txt respected, no login,
no AI call, no Dhan call). Output: `data/source-links/rss-discover/rss-feeds.csv` and `rss-discover.json`.

## Method
1. The file itself contains 0 RSS/Atom URLs (pattern scan).
2. Per host: robots.txt -> homepage -> `<link rel="alternate" type="application/(rss|atom)+xml">`.
3. If no autodiscovery tag: probe `/rss`, `/feed`, `/rss.xml`, `/feed.xml`, `/atom.xml`, `/feeds`, `/rss/`.
4. A URL counts only if the body parses as a feed with >= 1 item.

## Result (measured 11 Nov 2026, ~19:30 IST, one pass)
| Host outcome | Hosts |
|---|---|
| Feed found | 42 (46 feed URLs) |
| No feed found | 244 |
| HTTP 403 (anti-bot / blocked) | 48 |
| Unreachable / timeout | 19 |
| HTTP 404 / 400 / 502 / other | 14 |
| robots.txt disallows homepage | 4 |

"No feed found" means none on the homepage or the 7 common paths; a feed on another path is not ruled out.
403 hosts were not retried and not bypassed. nsearchives.nseindia.com (2,388 links) is in the non-feed groups here;
its known RSS files are already in the News Radar feed list.

## Feeds found (after removing duplicates and comment feeds: 38 useful)
"latest" is the first date in the feed body (may be the build date), so treat it as approximate.

### F&O company feeds — fresh (latest within ~3 months)
| Symbol | Feed |
|---|---|
| RBLBANK | https://www.rbl.bank.in/rss.xml |
| FORTIS | https://www.fortishealthcare.com/rss.xml |
| BHEL | https://www.bhel.com/rss.xml |
| CIPLA | https://www.cipla.com/rss.xml |
| SUNPHARMA | https://sunpharma.com/feed/ |
| BANDHANBNK | https://www.bandhan.bank.in/rss.xml |
| LODHA | https://www.lodhagroup.com/rss.xml |
| KPITTECH | https://www.kpit.com/feed/ |
| SAGILITY | https://sagility.com/feed/ |
| VBL | https://www.varunbeverages.com/feed/ |
| ASTRAL | https://www.astralltd.com/feed/ |
| GVT&D (parent) | https://www.gevernova.com/rss.xml |
| HINDALCO (Novelis subsidiary) | https://novelis.com/feed/ |

### F&O company feeds — STALE (do not add)
RELIANCE `ril.com/rss.xml` (Jun 2025), OIL `oil-india.com/rss.xml` (Sep 2025), TECHM `techmahindra.com/rss.xml`
(Oct 2022), `jlr.com/rss.xml` (2018), `press.siemens.com/en/rss.xml` (2019).

### Brokers / media
`5paisa.com/rss.xml` (no dates in feed), `simplehai.axisdirect.in/?format=feed&type=rss`,
`fortuneindia.com/stories.rss`, `autocarpro.in/rssfeeds/all`, `inc42.com/feed/`, `ft.com/rss/home/international`,
`prnewswire.com/rss/news-releases-list.rss` (already in origin-feeds.js), `aljazeera.com/xml/rss/all.xml`,
`jefferies.com/feed/`, `cyrilshroff.com/feed/`.

### Regulators / sector / macro
`trai.gov.in/rss.xml`, `steel.gov.in/rss.xml`, `apeda.gov.in/rss.xml`, `bis.org/rss.xml`,
`bls.gov/feed/bls_latest.rss`, `apps.bea.gov/rss/rss.xml`, `worldsteel.org/feed/`, `constructsteel.org/feed/`,
`tubepipeindia.com/feed/`, `airbus.com/en/rss.xml`, `news.harman.com/rss.xml`.

## Not done
- None of these feeds has been added to the bot's News Radar or to Feeder (needs owner decision).
- Content quality of each feed (press releases vs marketing blog posts) was not reviewed.
- Single pass; 403/timeout hosts not retried.
