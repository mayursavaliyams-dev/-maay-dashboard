/**
 * ui-feed-state — T52 feed honesty chips (docs/233 "T52 Feed honesty chips").
 * Run: node test/ui-feed-state.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/feed-state.js in node — a source with lastOkAt null and blockedRuns > 0 is BLOCKED
 * "never succeeded" with its (escaped) error, never OK and never just BACKOFF; an older lastOkAt with current
 * blocked runs is BLOCKED "last OK <age> ago"; healthy sources keep their state.
 * Source half: every page that renders per-source feed status chips loads feed-state.js and calls FeedState.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const FS = require(path.join(PUB, 'js', 'feed-state.js'));
const NOW = 1791739864865;

console.log('ui-feed-state (T52: BLOCKED / never succeeded, last-OK age, healthy unchanged, escaping, render sites)');

/* 1. the fixture of the task: reddit 403, never succeeded; gnews OK */
const reddit = { key: 'reddit', status: 'BACKOFF', lastOkAt: null, blockedRuns: 17, requests: 17, error: 'HTTP 403 (r/IndianStockMarket)' };
const gnews = { key: 'gnews', status: 'OK', lastOkAt: NOW - 600000, blockedRuns: 0, error: null };
const fr = FS.classify(reddit, NOW);
ok(fr.state === 'BLOCKED' && fr.blocked && fr.never && fr.tone === 'bad', 'reddit lastOkAt null + 17 blocked runs → BLOCKED (not BACKOFF), tone bad');
ok(fr.note === 'never succeeded', 'reddit note is "never succeeded"');
const hr = FS.chipHtml(reddit, NOW);
ok(/fs-blocked/.test(hr) && />BLOCKED</.test(hr) && /never succeeded/.test(hr) && /HTTP 403 \(r\/IndianStockMarket\)/.test(hr), 'reddit chip: red fs-blocked BLOCKED + never succeeded + the last error');
ok(!/>BACKOFF</.test(hr) && !/>OK</.test(hr), 'reddit chip never says OK or just BACKOFF');
ok(/never succeeded · 17 blocked runs · feed says BACKOFF · HTTP 403/.test(FS.detail(fr)), 'detail text names runs, the feed state and the error');
const fg = FS.classify(gnews, NOW);
ok(fg.state === 'OK' && !fg.blocked && fg.tone === 'good', 'gnews stays OK');
ok(/>OK</.test(FS.chipHtml(gnews, NOW)) && !/fs-blocked/.test(FS.chipHtml(gnews, NOW)), 'gnews chip is OK, not blocked');

/* even an "OK" status with lastOkAt null + blocked runs is BLOCKED (never OK) */
ok(FS.classify({ status: 'OK', lastOkAt: null, blockedRuns: 2 }, NOW).state === 'BLOCKED', 'status OK but never succeeded + blocked runs → BLOCKED, never OK');

/* 2. last-OK-age variant */
const old = FS.classify({ status: 'BACKOFF', lastOkAt: NOW - 3 * 3600e3 - 5 * 60e3, blockedRuns: 4, error: 'HTTP 429' }, NOW);
ok(old.state === 'BLOCKED' && !old.never && old.note === 'last OK 3h 5m ago', 'older lastOkAt + blocked runs → BLOCKED "last OK 3h 5m ago"');
ok(/last OK 3h 5m ago · HTTP 429/.test(FS.chipHtml({ status: 'BACKOFF', lastOkAt: NOW - 3 * 3600e3 - 5 * 60e3, blockedRuns: 4, error: 'HTTP 429' }, NOW)), 'last-OK chip carries age and error');
ok(FS.classify({ status: 'FAIL', lastOkAt: NOW - 20 * 60e3, failed: 3 }, NOW).note === 'last OK 20 min ago', 'news-panel shape (failed instead of blockedRuns) uses the same rule');

/* 3. healthy sources unchanged */
ok(FS.classify({ status: 'EMPTY', lastOkAt: NOW - 1000, blockedRuns: 0 }, NOW).state === 'EMPTY', 'EMPTY stays EMPTY');
ok(FS.classify({ status: 'OK', lastOkAt: NOW - 1000, blockedRuns: 5 }, NOW).state === 'OK', 'OK with an older cumulative failure count and a real lastOkAt stays OK');
ok(FS.classify({ status: 'N/A', lastOkAt: null, blockedRuns: 0 }, NOW).state === 'N/A', 'N/A (no key) with 0 blocked runs stays N/A, not BLOCKED');
ok(FS.classify({ state: 'STALE', lastOkAt: NOW - 1000, failed: 0 }, NOW).state === 'STALE', 'news-panel STALE stays STALE');
ok(FS.classify({ state: 'WAITING', lastOkAt: null }, NOW).state === 'WAITING', 'WAITING with no failures stays WAITING');
ok(/>n\/a</.test(FS.chipHtml({ status: 'N/A', blockedRuns: 0 }, NOW, { label: 'n/a' })), 'label override for healthy states (n/a)');

/* 4. escaping */
const evil = FS.chipHtml({ status: 'BACKOFF', lastOkAt: null, blockedRuns: 1, error: '<img src=x onerror=alert(1)>"\'&' }, NOW);
ok(!/<img/.test(evil) && /&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39;&amp;/.test(evil), 'error text is HTML-escaped');
const evil2 = FS.chipHtml({ status: '<script>', lastOkAt: NOW, blockedRuns: 0 }, NOW);
ok(!/<script>/.test(evil2), 'an unknown status string is escaped too');

/* 5. every render site uses the helper */
const SITES = {
  'news-diagram.html': ["$('srcf').innerHTML", 'function drawD5'],
  'news-panel.html': ["$('src')"],
};
for (const [file, marks] of Object.entries(SITES)) {
  const src = fs.readFileSync(path.join(PUB, file), 'utf8');
  ok(/<script src="\/js\/feed-state\.js(\?v=\d+)?"><\/script>/.test(src), file + ' loads /js/feed-state.js (optional ?v= cache version, T185)');
  const firstInline = src.search(/<script>(?!<)/);
  ok(src.indexOf('/js/feed-state.js') < firstInline, file + ' loads feed-state.js before its first inline script');
  for (const m of marks) {
    const i = src.indexOf(m);
    ok(i >= 0 && /FeedState\.(chipHtml|classify|stripHtml)/.test(src.slice(i, i + 1600)), file + ': the ' + m + ' render calls FeedState');
    ok(i >= 0 && /FeedState\.(visible|stripHtml)\(/.test(src.slice(i, i + 400)), file + ': the ' + m + ' render filters removed lanes first (T120)');
  }
}
/* no other page renders blockedRuns / buzz source status without the helper */
const pages = fs.readdirSync(PUB).filter((f) => f.endsWith('.html'));
for (const f of pages) {
  const src = fs.readFileSync(path.join(PUB, f), 'utf8');
  if (/blockedRuns|\/api\/buzz\/status/.test(src)) ok(/FeedState\./.test(src), f + ' mentions blockedRuns / buzz status and uses FeedState');
}
const nd = fs.readFileSync(path.join(PUB, 'news-diagram.html'), 'utf8');
ok(!/s\.status === 'OK' \|\| s\.status === 'EMPTY' \? 'up'/.test(nd), 'the old inline OK/EMPTY→up colouring of buzz sources is gone');

/* fixture carries the task's case */
const FX = JSON.parse(fs.readFileSync(path.join(PUB, 'js', 'fixtures', 'rumour-radar.json'), 'utf8'));
const fxR = FX.sources.find((s) => s.key === 'reddit'), fxG = FX.sources.find((s) => s.key === 'gnews');
ok(FS.classify(fxR, FX.base).never && FS.classify(fxG, FX.base).state === 'OK', 'rumour-radar fixture: reddit 403 never succeeded → BLOCKED; gnews OK');

/* T122: "Sources on N of M" — denominator excludes removed lanes and counts LANES (live /api/buzz/view shape, 2026-10-12) */
{
  const BUZZ = [
    { key: 'x', s: 'S1', on: false, status: 'N/A' }, { key: 'reddit', s: 'S2', on: true, status: 'BACKOFF' },
    { key: 'youtube', s: 'S3', on: false, status: 'N/A' }, { key: 'gnews', s: 'S4', on: true, status: 'OK' },
    { key: 'trends', s: 'S4', on: false, status: 'N/A' }, { key: 'portals', s: 'S5', on: true, status: 'EMPTY' },
    { key: 'telegram', s: 'S6', on: false, status: 'REMOVED', removed: true }];
  const lc = FS.laneCount(BUZZ);
  ok(lc.on === 3 && lc.total === 5, 'laneCount on the live buzz shape → 3 of 5 (was 3 of 6 / 3 of 7)');
  ok(!lc.lanes.some((l) => l.lane === 'S6' || l.keys.includes('telegram')), 'the removed S6 lane is not in the lanes list at all');
  ok(FS.laneCount([{ key: 'a', s: 'S9', on: true, removed: true }, { key: 'b', s: 'S9', on: false, state: 'removed' }]).total === 0, 'a lane whose rows are all removed (removed:true or state REMOVED, any case) → not counted');
  ok(FS.laneCount([{ key: 'a', s: 'S7', on: true, removed: true }, { key: 'b', s: 'S7', on: false, status: 'OK' }]).on === 0, 'a removed row never makes its lane "on"');
  ok(FS.laneCount(null).total === 0 && FS.laneCount([{ key: 'k', on: true }]).total === 1, 'null list → 0 of 0; a row without a lane id is its own lane');
  const home = fs.readFileSync(path.join(PUB, 'home.html'), 'utf8');
  const hi = home.indexOf('Sources on');
  ok(/FeedState\.laneCount\(b\.sources\)/.test(home) && home.indexOf('/js/feed-state.js') < home.search(/<script>(?!<)/), 'home.html: Sources on N of M uses FeedState.laneCount; feed-state.js loads before the inline script');
  ok(hi > 0 && !/srcs\.length/.test(home.slice(hi - 900, hi + 200)), 'home.html: no raw source-row length as the denominator');
  for (const [f, re] of [['master-task.html', /newsPanel\(\)[\s\S]{0,400}REMOVED/], ['js/system-map.js', /news-panel\/sources'\)\.sources \|\| \[\]\)\.filter[\s\S]{0,200}REMOVED/]]) {
    ok(re.test(fs.readFileSync(path.join(PUB, f), 'utf8')), f + ': the "N of M sources OK" total filters removed sources first');
  }
}

/* T169: DEGRADED / DEAD_UPSTREAM are the backend's verdict on a source WITH failures — kept as sent (S1 T166/T167).
   Shapes = live /api/news-panel sources 2026-10-13 10:34 (nse-deals failed 22 of 45, nse-results newest 2026-08-24). */
{
  const T = 1791867840000;
  const deals = { key: 'nse-deals', state: 'DEGRADED', lastReadAt: T - 300000, lastOkAt: T - 300000, newestAt: 1791743400000, reads: 45, failed: 22, error: null };
  const dg = FS.classify(deals, T);
  ok(dg.state === 'DEGRADED' && !dg.blocked && dg.tone === 'warn', 'DEGRADED with 22 failed reads stays DEGRADED (amber), not re-painted BLOCKED');
  ok(/fs-warn">DEGRADED</.test(FS.chipHtml(deals, T)) && !/BLOCKED/.test(FS.chipHtml(deals, T)), 'DEGRADED chip: amber word, no BLOCKED');
  const res = { key: 'nse-results', state: 'DEAD_UPSTREAM', lastReadAt: T, lastOkAt: T, newestAt: 1787573356000, reads: 223, failed: 3, error: null };
  const du = FS.classify(res, T);
  ok(du.state === 'DEAD_UPSTREAM' && !du.blocked && du.tone === 'bad', 'DEAD_UPSTREAM (even with failures) stays as sent, red');
  ok(FS.classify({ state: 'DEGRADED', lastOkAt: null, failed: 5 }, T).state === 'BLOCKED', 'DEGRADED but never succeeded → still BLOCKED "never succeeded"');
  ok(FS.classify({ state: 'STALE', lastOkAt: T - 7200000, failed: 4 }, T).state === 'BLOCKED', 'other non-healthy states with failures keep the T52 BLOCKED rule');
  const np = fs.readFileSync(path.join(PUB, 'news-panel.html'), 'utf8');
  ok(/\.DEGRADED\{background:var\(--amber\)\}/.test(np) && /\.DEAD_UPSTREAM\{background:var\(--red\)\}/.test(np), 'news-panel: DEGRADED amber dot, DEAD_UPSTREAM red dot (no invisible dot)');
  ok(/s\.state === 'DEAD_UPSTREAM' \? ' · ' \+ \(FeedState\.reasonText\(s\) \? esc\(FeedState\.reasonText\(s\)\) : 'the publisher stopped updating this file'\)/.test(np), "news-panel: DEAD_UPSTREAM card shows the feed's newest-item age + the backend reason (T185), else 'publisher stopped'");
  /* T185: S1 T166/T167 `reason` live after the 17:05 restart (GET /api/news-panel/sources, 2026-10-13 17:4x) */
  const LIVE_DU = 'newest item 50 days old while nse-ann is fresh — the publisher stopped updating this file';
  const LIVE_DG = '2 of 4 reads failed; showing the last good read';
  ok(FS.reasonText({ state: 'DEAD_UPSTREAM', reason: LIVE_DU }) === LIVE_DU && FS.reasonText({ state: 'DEGRADED', reason: ' ' + LIVE_DG + ' ' }) === LIVE_DG, 'T185 reasonText: live DEAD_UPSTREAM / DEGRADED reasons as sent (trimmed)');
  ok(FS.reasonText({ state: 'OK', reason: null }) === null && FS.reasonText({ reason: '' }) === null && FS.reasonText({ reason: 5 }) === null && FS.reasonText(null) === null, 'T185 reasonText: null / empty / non-string / no source → null (fallback text used)');
  ok(/s\.state === 'DEGRADED' && FeedState\.reasonText\(s\) \? `<br><span class="err">\$\{esc\(FeedState\.reasonText\(s\)\)\}/.test(np), 'T185 news-panel: DEGRADED card shows the backend reason first, escaped');
  ok(/<script src="\/js\/feed-state\.js\?v=20261013205"><\/script>/.test(np), 'T185/T205 news-panel: feed-state.js cache version bumped (reasonText, then the T205 N/A rule)');
  ok(/s\.state === 'DEGRADED' && s\.failed != null && s\.reads != null[\s\S]{0,80}esc\(s\.failed\)} of \$\{esc\(s\.reads\)} reads failed/.test(np), 'news-panel: DEGRADED card shows failed of reads as sent (only when both are sent)');
}

/* T205: S1 T41 (65aad981) buzz sourcesView — reddit after 12+ blocked runs that never succeeded comes as on:false,
   status 'N/A', na = the reason, blockedRuns / lastOkAt / error still sent. Source is off → grey n/a, never red BLOCKED. */
{
  const T = Date.UTC(2026, 9, 13, 17, 0);
  const NA_WHY = "Reddit n/a: refused on all 64 blocked runs, never OK (last: HTTP 403 Blocked); no login route — stopped asking (reddit.giveUpRuns 12)";
  const reddit = { key: 'reddit', s: 'S2', label: 'Reddit', on: false, na: NA_WHY, status: 'N/A', lastOkAt: null, blockedRuns: 64, error: 'HTTP 403 Blocked', requests: 64 };
  const f = FS.classify(reddit, T);
  ok(f.state === 'N/A' && !f.blocked && f.tone === 'na' && f.never === true && f.runs === 64, 'T205: N/A with 64 blocked runs, never OK → state N/A, tone na, not BLOCKED');
  ok(f.note === 'stopped after 64 blocked runs, never succeeded', 'T205: note keeps the history: "stopped after 64 blocked runs, never succeeded"');
  ok(FS.classify({ status: 'N/A', lastOkAt: T - 3600e3, blockedRuns: 1 }, T).note === 'stopped after 1 blocked run', 'T205: one run, once OK → "stopped after 1 blocked run" (no never-succeeded claim)');
  const chip = FS.chipHtml(reddit, T, { label: 'n/a' });
  ok(/>n\/a<\/b>/.test(chip) && !/BLOCKED/.test(chip) && /fs-na/.test(chip) && /stopped after 64 blocked runs, never succeeded/.test(chip), 'T205 chip: grey n/a + the stop note, no red BLOCKED word');
  ok(/class="fs-why fs-why-na"/.test(chip) && /\.fs-why\.fs-why-na\{color:var\(--muted\)\}/.test(fs.readFileSync(path.join(PUB, 'js', 'feed-state.js'), 'utf8')), 'T205 chip: the stop note is muted, not the red BLOCKED why colour');
  ok(!/fs-why/.test(FS.chipHtml(reddit, T, { short: true })), 'T205 chip: short form drops the note');
  ok(!/fs-why/.test(FS.chipHtml({ status: 'N/A', blockedRuns: 0 }, T, { label: 'n/a' })), 'T205: plain N/A (no key, 0 runs) chip unchanged — no note');
  ok(FS.classify({ status: 'BACKOFF', lastOkAt: null, blockedRuns: 16 }, T).state === 'BLOCKED', 'T205: a source still asking (BACKOFF, never OK) stays red BLOCKED (T52 rule intact)');
  const strip = FS.stripHtml([reddit], T, function (s) { return s.label + ' ' + s.na; });
  ok(/S2 reddit: <b class="fs-chip fs-n-a fs-na">n\/a<\/b>/.test(strip) && /stopped asking/.test(strip), 'T205 news-diagram strip: "S2 reddit: n/a" + the backend na reason in the tooltip (escaped)');
  const nd = fs.readFileSync(path.join(PUB, 'news-diagram.html'), 'utf8'), hm = fs.readFileSync(path.join(PUB, 'home.html'), 'utf8');
  ok(/<script src="\/js\/feed-state\.js\?v=20261013205"><\/script>/.test(nd) && /<script src="\/js\/feed-state\.js\?v=20261013205"><\/script>/.test(hm), 'T205: news-diagram + home load the new feed-state.js version');
}

console.log(`\nui-feed-state: ${pass} passed`);
