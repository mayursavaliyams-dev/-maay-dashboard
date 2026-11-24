# One-side news tag rule (ORDER-1725 #3, 2026-11-24)
- BEFORE / AFTER is decided by the RECEIVED time (`firstSeenAt` of the News Radar item, stored as `t`), never the published time.
- Each trading day has one `data/oneside-store/news/<day>.pollstart` (first news poll of that day, written once).
- A news item received BEFORE that poll start is BACKLOG (`backlog:true` in news/<day>.jsonl): it never tags an alert ("NO NEWS").
- Code: oneside/store.js pollStart(), oneside/mount.js recordNews(), oneside/scanner.js newsTag(). Test: test/oneside.test.js.
- Loads at the next bot restart.
