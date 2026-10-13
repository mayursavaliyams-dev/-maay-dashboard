/**
 * ui-outlook — T29 panels of /outlook.html (docs/239-OUTLOOK-ACCURACY-AND-WEEKEND-TIMELINE.md).
 * Run: node test/ui-outlook.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/outlook-view.js in node, fed the fixture (public/js/fixtures/outlook-history.json) and
 * hand-made rows —
 *   · accuracy chart: a point with n < 30 is hollow + "n<30", and no trend line / band passes through it;
 *     the backend's baselines (S&P-sign, always-up from /api/outlook/model) are drawn;
 *   · weekend timeline: Sat → Sun → Mon steps, CHANGED when the lean differs, outcome pending / outcome /
 *     no session, every null "—";
 *   · every API string is escaped; FIXTURE badge; no CALL / PUT / BUY / SELL word.
 * Source half: the page wires those (script tag, two cards, ?fixture=1 path with badges, live endpoints kept).
 * The browser half (1366 / 390 px, no page scroll, no console errors) is a headless Edge run — screenshots in
 * reports/ui/2026-10-11/t29-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const V = require(path.join(PUB, 'js', 'outlook-view.js'));
const page = fs.readFileSync(path.join(PUB, 'outlook.html'), 'utf8');
const viewSrc = fs.readFileSync(path.join(PUB, 'js', 'outlook-view.js'), 'utf8');
const FX = JSON.parse(fs.readFileSync(path.join(PUB, 'js', 'fixtures', 'outlook-history.json'), 'utf8'));
const TRADE_WORDS = /\b(CALL|PUT|BUY|SELL)\b/;
const MODEL = { editions: { evening: { test: { baselineSpxSign: { n: 1379, hitRate: 0.6991 }, baselineAlwaysUp: { n: 1379, hitRate: 0.6309 } } } } };
const count = (s, re) => (s.match(re) || []).length;
/* the x of every circle, and every x on the trend polylines */
const circles = (svg) => [...svg.matchAll(/<circle class="pt (hollow|solid)" data-n="([^"]*)"(?: data-small="1")? cx="([\d.]+)" cy="([\d.]+)"/g)].map((m) => ({ kind: m[1], n: m[2], x: m[3], y: m[4] }));
const trendXs = (svg) => [...svg.matchAll(/<polyline class="trend" points="([^"]+)"/g)].flatMap((m) => m[1].split(' ').map((p) => p.split(',')[0]));
const bandXs = (svg) => [...svg.matchAll(/<polygon class="band" points="([^"]+)"/g)].flatMap((m) => m[1].split(' ').map((p) => p.split(',')[0]));

console.log('ui-outlook (T29: accuracy vs baseline n<30 rule, weekend cycles, escaping, FIXTURE badge, no trade words)');

// ── 0. fixture sanity ────────────────────────────────────────────────────────
{
  ok(FX.fixture === true && FX.history && Array.isArray(FX.history.rows) && FX.accuracy && Array.isArray(FX.accuracy.series), 'fixture: history rows (live /history shape) + accuracy.series (the requested field)');
  ok(FX.history.rows.every((r) => 'actual' in r && r.info === 'INFO_ONLY'), 'fixture rows carry the backend `actual` field (null or object) and INFO_ONLY');
  ok(FX.accuracy.series.some((p) => p.n < 30) && FX.accuracy.series.some((p) => p.n >= 30), 'fixture series has points both below and at/above n 30');
}

// ── 1. accuracy chart: n<30 hollow, no trend line through it, baselines drawn ─
{
  const P = V.pointsOf(FX.accuracy);
  const bl = V.baselinesOf(MODEL, 'evening');
  const svg = V.accuracySvg(P.points, bl);
  const cs = circles(svg);
  ok(P.source === 'series' && cs.length === FX.accuracy.series.length, `series → one point per week (${cs.length})`);
  const smallN = FX.accuracy.series.filter((p) => p.n < 30).length;
  ok(cs.filter((c) => c.kind === 'hollow').length === smallN && cs.every((c) => (c.kind === 'hollow') === (Number(c.n) < 30)), `every n<30 point is hollow (${smallN}), every n≥30 point solid`);
  ok(count(svg, /data-small="1"/g) === smallN && count(svg, />n&lt;30</g) === smallN, 'each n<30 point carries data-small and an "n<30" label');
  ok(FX.accuracy.series.filter((p) => p.n >= 30).every((p) => svg.includes('>n ' + p.n + '<')), 'each n≥30 point is labelled with its n');
  const hollowX = new Set(cs.filter((c) => c.kind === 'hollow').map((c) => c.x));
  const tx = trendXs(svg), bx = bandXs(svg);
  ok(tx.length >= 2 && tx.every((x) => !hollowX.has(x)), 'the trend line touches only n≥30 points (never a hollow one)');
  ok(bx.length >= 2 && bx.every((x) => !hollowX.has(x)), 'the 95% CI band spans only n≥30 points');
  // all small → no trend, no band at all
  const allSmall = V.accuracySvg([{ label: 'W1', n: 5, hits: 3, hitRate: 0.6, ci95: [0.23, 0.88] }, { label: 'W2', n: 12, hits: 8, hitRate: 0.6667, ci95: [0.39, 0.86] }, { label: 'W3', n: 29, hits: 20, hitRate: 0.6897, ci95: [0.51, 0.83] }], bl);
  ok(!/class="trend"/.test(allSmall) && !/class="band"/.test(allSmall) && count(allSmall, /pt hollow/g) === 3, 'n 5 / 12 / 29: three hollow points, no trend line and no band');
  // a small point between two big runs breaks the line
  const split = V.accuracySvg([{ label: 'a', n: 30, hitRate: 0.6, ci95: [0.4, 0.7] }, { label: 'b', n: 40, hitRate: 0.62, ci95: [0.5, 0.7] }, { label: 'c', n: null, hitRate: 0.5 }, { label: 'd', n: 50, hitRate: 0.64, ci95: [0.5, 0.7] }, { label: 'e', n: 60, hitRate: 0.66, ci95: [0.5, 0.7] }], bl);
  ok(count(split, /class="trend"/g) === 2 && circles(split)[2].kind === 'hollow', 'a point with no n is hollow and splits the trend into two runs (no line through it)');
  ok(V.small({ n: 29 }) && !V.small({ n: 30 }) && V.small({}) && V.small(null), 'n<30 rule: 29 small, 30 not, missing n small');
  // T51: one point per ISO week, in series order, labelled by week
  const weeks = FX.accuracy.series.map((p) => p.week);
  ok(P.points.map((p) => p.label).join() === weeks.join() && weeks.every((w) => /^\d{4}-W\d{2}$/.test(w)) && new Set(weeks).size === weeks.length, `one point per ISO week, in order, no duplicate week (${weeks[0]}…${weeks[weeks.length - 1]})`);
  ok(svg.includes('>W' + weeks[0].slice(-2) + '<') && svg.includes('>W' + weeks[weeks.length - 1].slice(-2) + '<'), 'x labels are the ISO weeks (first and last shown)');
  const xs = cs.map((c) => Number(c.x));
  ok(xs.every((v, i) => i === 0 || v > xs[i - 1]), 'points run left → right in week order');
  // T51: both baselines from the SAME series (not /model) when the series has points
  const sb = V.seriesBaselines(P.points);
  const lastS = FX.accuracy.series[FX.accuracy.series.length - 1];
  ok(sb.length === 2 && sb[0].key === 'spx' && sb[1].key === 'up' && sb[0].p === lastS.baseline.spxSign.hitRate && sb[1].p === lastS.baseline.alwaysUp.hitRate, 'seriesBaselines: S&P-sign + always-up = the last series point\'s baseline values');
  ok(count(svg, /<g class="base base-spx" data-src="series"/g) === 1 && count(svg, /<g class="base base-up" data-src="series"/g) === 1 && !/data-src="model"/.test(svg), 'with series points both baselines come from the series; the /model test-year lines are NOT drawn');
  ok(svg.includes('S&amp;P-sign ' + V.pct(lastS.baseline.spxSign.hitRate) + '<') && svg.includes('always-up ' + V.pct(lastS.baseline.alwaysUp.hitRate) + '<') && !/S&amp;P-sign 69\.9%/.test(svg), `baseline labels carry the series numbers (${V.pct(lastS.baseline.spxSign.hitRate)}, ${V.pct(lastS.baseline.alwaysUp.hitRate)}), not the model's 69.9%`);
  const ticks = (key) => [...svg.matchAll(new RegExp('<line class="' + key + ' btick" data-i="(\\d+)" data-p="([^"]+)"', 'g'))].map((m) => ({ i: +m[1], p: +m[2] }));
  const tS = ticks('ref2'), tU = ticks('ref');
  ok(tS.length === FX.accuracy.series.length && tS.every((t) => t.p === FX.accuracy.series[t.i].baseline.spxSign.hitRate), 'S&P-sign: one tick per week at that week\'s own series value');
  ok(tU.length === FX.accuracy.series.length && tU.every((t) => t.p === FX.accuracy.series[t.i].baseline.alwaysUp.hitRate), 'always-up: one tick per week at that week\'s own series value');
  ok(FX.accuracy.series.every((p) => p.baseline.spxSign.n === p.n && p.baseline.alwaysUp.n === p.n), 'fixture: model and both baselines share n per week (same sessions)');
  const blXs = [...svg.matchAll(/<polyline class="ref2? bline" points="([^"]+)"/g)].flatMap((m) => m[1].split(' ').map((p) => p.split(',')[0]));
  ok(blXs.length >= 2 && blXs.every((x) => !hollowX.has(x)), 'baseline lines join only n≥30 weeks (never through a hollow week)');
  const smallBl = V.accuracySvg([{ label: '2026-W40', n: 4, hitRate: 0.5, baseline: { spxSign: { n: 4, hitRate: 0.75 }, alwaysUp: { n: 4, hitRate: 0.5 } } }, { label: '2026-W41', n: 9, hitRate: 0.56, baseline: { spxSign: { n: 9, hitRate: 0.67 }, alwaysUp: { n: 9, hitRate: 0.56 } } }], bl);
  ok(!/bline/.test(smallBl) && count(smallBl, /btick/g) === 4 && /S&amp;P-sign 67\.0%/.test(smallBl) && !/data-src="model"/.test(smallBl), 'all weeks n<30: baseline ticks only, no baseline line, labels from the series (67.0%)');
  ok(bl.length === 2 && bl[0].p === 0.6991 && V.baselinesOf(null, 'evening').length === 0 && V.baselinesOf(MODEL, 'preview').length === 0, 'baselinesOf reads /api/outlook/model test baselines only; none when the edition or model is missing');
  // T51: live today — series [] → no point, "nothing graded yet", baselines still drawn (model, test years)
  const live0 = V.pointsOf({ ok: true, records: 2, pending: 2, overallOnePerSession: { n: 0, hits: 0, hitRate: null, ci95: [null, null] }, series: [] });
  const e = V.accuracySvg(live0.points, V.seriesBaselines(live0.points).length ? [] : bl);
  ok(live0.source === 'series' && live0.points.length === 0 && V.seriesBaselines(live0.points).length === 0, 'series [] → source series, zero points, no series baselines');
  ok(/class="empty"[^>]*>nothing graded yet</.test(e) && !/<circle/.test(e) && !/class="trend"/.test(e), 'series [] → "nothing graded yet", no point, no trend');
  ok(count(e, /data-src="model"/g) === 2 && /S&amp;P-sign 69\.9%/.test(e) && /always-up 63\.1%/.test(e), 'series [] → both baselines still drawn (model test years 69.9% / 63.1%)');
  ok(/class="empty"[^>]*>nothing graded yet</.test(V.accuracySvg([], [])), 'default empty text is "nothing graded yet"');
  // only an old backend without series[] falls back to one "to date" point
  const live1 = V.pointsOf({ ok: true, overallOnePerSession: { n: 7, hits: 5, hitRate: 0.7143, ci95: [0.35, 0.92] } });
  ok(live1.source === 'overall' && live1.points.length === 1 && live1.points[0].label === 'to date' && /pt hollow/.test(V.accuracySvg(live1.points, bl)), 'no series[] field + n 7 → one hollow "to date" point (old backend only)');
  ok(V.pointsOf({ series: [], overallOnePerSession: { n: 7, hits: 5, hitRate: 0.7 } }).points.length === 0, 'series [] wins over overallOnePerSession — no "to date" point is invented');
}

// ── 2. weekend cycles: Sat → Sun → Mon, CHANGED, pending / outcome / "—" ─────
{
  const cs = V.cycles(FX.history.rows);
  ok(cs.length === 4 && cs[0].target === '2026-10-12' && cs.every((c) => c.steps.length === 3 && c.steps.map((s) => s.day).join() === 'Sat,Sun,Mon'), 'fixture → 4 cycles, newest first, each Sat / Sun / Mon');
  const w1 = cs.find((c) => c.target === '2026-09-21');
  ok(w1.steps[0].present && !w1.steps[1].changed && w1.steps[2].changed && w1.steps[2].from === 'UP' && w1.steps[2].lean === 'DOWN', '2026-09-21: Sat UP → Sun UP (same) → Mon DOWN = CHANGED from UP');
  ok(w1.outcome.state === 'outcome' && w1.outcome.hit === true && w1.outcome.gapPct === -0.42, '2026-09-21: outcome from the backend actual (gap −0.42%, hit = final step graded by the backend)');
  const w4 = cs.find((c) => c.target === '2026-10-12');
  ok(w4.outcome.state === 'pending' && !w4.steps[0].present && w4.steps[1].present && !w4.steps[2].present, '2026-10-12: no actual yet → pending; Sat and Mon absent');
  const w3 = cs.find((c) => c.target === '2026-10-05');
  ok(w3.outcome.state === 'outcome' && w3.outcome.hit === null, '2026-10-05: flat gap → hit null');
  const html = V.timelineHtml(cs);
  ok(count(html, /<li class="tl-row"/g) === 4 && count(html, /data-state="pending"/g) === 1 && count(html, /data-state="outcome"/g) === 3, 'timeline: 4 rows, 1 pending + 3 outcomes');
  ok(count(html, /tl-step changed/g) === 1 && /CHANGED from UP/.test(html), 'timeline highlights the one change');
  ok(/<b class="pending">pending<\/b>/.test(html) && /hit <b>—<\/b>/.test(html) && /class="tl-v">—</.test(html), 'timeline shows "pending", a "—" hit and "—" for an absent step');
  // gap known but close not yet → still pending (until Monday's close)
  const openOnly = V.cycles([{ id: 'x1', target: '2026-10-12', publishedAt: '2026-10-11T14:30:00Z', lean: 'UP', score: 0.2, actual: { gapPct: 0.3, gapDir: 'UP', close: null, closeChgPct: null, hit: true } }]);
  ok(openOnly[0].outcome.state === 'pending' && openOnly[0].outcome.gapPct === 0.3 && /pending<\/b> <span class="num">gap \+0\.30%/.test(V.timelineHtml(openOnly)), 'open known, close null → "pending" with the gap shown');
  const noSess = V.cycles([{ id: 'x2', target: '2026-10-19', publishedAt: '2026-10-18T14:30:00Z', lean: 'DOWN', score: -0.1, actual: { noSession: true, why: '2026-10-19 was not a trading day' } }]);
  ok(noSess[0].outcome.state === 'nosession' && /<b>no session<\/b>/.test(V.timelineHtml(noSess)), 'noSession → "no session"');
  const nulls = V.cycles([{ id: 'x3', target: '2026-10-26', publishedAt: '2026-10-25T14:30:00Z', lean: null, score: null, actual: { gapPct: null, close: 25000, closeChgPct: null, hit: null } }]);
  const nh = V.timelineHtml(nulls);
  ok(nulls[0].outcome.state === 'outcome' && /gap —%/.test(nh) && /close —%/.test(nh) && /<b class="flat">—<\/b> <span class="num">—<\/span>/.test(nh), 'null lean / score / gap / close render as "—"');
  ok(V.cycles([{ id: 'w', target: '2026-10-14', publishedAt: '2026-10-13T14:30:00Z', lean: 'UP', score: 0.1, actual: null }]).length === 0, 'a weekday (Tue) target with no weekend publish is not a weekend cycle');
  ok(V.cycles(null).length === 0 && V.cycles([null, 7, { target: 5 }]).length === 0 && /No weekend cycle/.test(V.timelineHtml([])), 'bad input → no cycles and a plain note');
}

// ── 3. escaping ─────────────────────────────────────────────────────────────
{
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const svg = V.accuracySvg([{ label: evil, n: 40, hits: 20, hitRate: 0.5, ci95: [0.35, 0.65] }], [{ key: evil, label: evil, p: 0.6, title: evil }]);
  ok(!svg.includes('<img') && svg.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'), 'chart: labels, baseline keys and titles are escaped');
  const html = V.timelineHtml(V.cycles([{ id: evil, target: '2026-10-12', publishedAt: '2026-10-11T14:30:00Z', lean: evil, edition: evil, score: 0.1, actual: { noSession: true, why: evil } }]));
  ok(!html.includes('<img') && html.includes('&lt;img'), 'timeline: id, lean, edition and why are escaped');
  ok(V.esc('<a href="x">\'&') === '&lt;a href=&quot;x&quot;&gt;&#39;&amp;' && V.esc(null) === '', 'esc covers & < > " \' and null');
}

// ── 4. FIXTURE badge + page wiring ───────────────────────────────────────────
{
  ok(/>FIXTURE<\/span>/.test(V.fixtureBadge()) && /class="tag warn fixbadge"/.test(V.fixtureBadge()) && /not live data/.test(V.fixtureBadge()), 'fixtureBadge: FIXTURE tag with a "not live data" tooltip');
  ok(/<script src="\/js\/outlook-view\.js\?v=\d+"><\/script>/.test(page) && page.indexOf('/js/outlook-view.js') < page.indexOf('var V = window.OLView'), 'page loads /js/outlook-view.js before its inline script');
  ok(/id="cTrend"/.test(page) && /id="cCycle"/.test(page) && count(page, /class="fixslot"/g) === 2, 'page has the two cards, each with a FIXTURE slot');
  ok(/get\('fixture'\) === '1'/.test(page) && /'\/js\/fixtures\/outlook-history\.json'/.test(page) && /fixBadges\(\)/.test(page) && /\$\('hdBadges'\)\.insertAdjacentHTML\('beforeend', ' ' \+ V\.fixtureBadge\(\)\)/.test(page), '?fixture=1 reads the fixture and badges the header and both cards');
  ok(/IS_FIX \? null : getJson\(BASE \+ '\/accuracy'\)/.test(page) && /IS_FIX \? null : getJson\(BASE \+ '\/history\?days='/.test(page), 'live mode still reads /api/outlook/accuracy and /history');
  ok(/V\.pointsOf\(r\.body\)/.test(page) && /sb = V\.seriesBaselines\(P\.points\), bl = sb\.length \? \[\] : V\.baselinesOf\(S\.model, ed\)/.test(page), 'T51: the chart uses the series points; baselines from the series, /model only when the series is empty');
  ok(/empty: 'nothing graded yet/.test(page) && /Nothing graded yet: series\[\] is empty/.test(page), 'T51: the page says "nothing graded yet" while series[] is empty');
  ok(Number((page.match(/outlook-view\.js\?v=(\d+)"/) || [])[1]) >= 2026101151, 'T51: script cache-buster bumped (T51 version or newer)');
  ok(/data-fit/.test(page) && (page.match(/<[a-z][^>]*\sdata-fit(?=[\s>=])/gi) || []).length === 1, 'still exactly one data-fit marker (owner rule 2026-10-12: full-page scroll, no inner scroll)');
}

// ── 5. no trade words; honesty labels kept ───────────────────────────────────
{
  const html = V.timelineHtml(V.cycles(FX.history.rows)) + V.accuracySvg(V.pointsOf(FX.accuracy).points, V.baselinesOf(MODEL, 'evening'));
  ok(!TRADE_WORDS.test(page) && !TRADE_WORDS.test(viewSrc) && !TRADE_WORDS.test(JSON.stringify(FX)) && !TRADE_WORDS.test(html), 'no CALL / PUT / BUY / SELL in the page, the view module, the fixture or the rendered panels');
  ok(/NO EDGE vs the S&amp;P close/.test(page) && /<span>CANDIDATE<\/span>/.test(page) && /UNMEASURED<\/span> <span class="muted">exposure, not a trade side/.test(page) && />INFO ONLY</.test(page), 'docs/234 honesty kept: NO EDGE box, CANDIDATE, sectors UNMEASURED, INFO ONLY');
}

// ── T184: S1 T164 missedGrades on the Forward accuracy card, as sent (live sample 2026-10-13 after the 17:05 restart) ──
{
  const V = require(path.join(ROOT, 'public', 'js', 'outlook-view.js'));
  const EVIL = '<img src=x onerror=alert(1)>';
  const MG = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-outlook-missed-2026-10-13.json'), 'utf8'));
  let h = V.missedGradesHtml(MG);
  ok(/data-k="mg-list"/.test(h) && /3 outlooks not graded/.test(h) && (h.match(/<li>/g) || []).length === 3, 'live: 3 missed grades → red list with 3 rows');
  ok(/2026-10-13_evening_20261012T1430/.test(h) && /the NIFTY bars have no bar for it/.test(h), 'live: id + why as sent');
  ok(/server check <span title="2026-10-13T11:35:13.022Z">2026-10-13 17:05:13 IST/.test(h), 'check time in IST, raw ISO in the tooltip');
  ok(/data-k="mg-unchecked"/.test(V.missedGradesHtml({ missedGrades: [], missedGradesCheckedAt: null })) && /unknown, not 0/.test(V.missedGradesHtml({ missedGradesCheckedAt: null })), 'checkedAt null → "not checked in this server process yet (unknown, not 0)", never "none missed"');
  ok(/data-k="mg-none"/.test(V.missedGradesHtml({ missedGrades: [], missedGradesCheckedAt: MG.missedGradesCheckedAt })), '[] with a check time → "none missed (checked …)"');
  ok(/data-k="mg-absent"/.test(V.missedGradesHtml({ records: 2 })), 'older backend without the fields → "not reported by this server"');
  ok(/data-k="mg-bad"/.test(V.missedGradesHtml({ missedGradesCheckedAt: MG.missedGradesCheckedAt })), 'time without a list → "the list was not sent (—)"');
  ok(/— — —/.test(V.missedGradesHtml({ missedGrades: [{}], missedGradesCheckedAt: MG.missedGradesCheckedAt })), 'row with no fields → "—" each, never blank');
  h = V.missedGradesHtml({ missedGrades: [{ id: EVIL, target: EVIL, why: EVIL }], missedGradesCheckedAt: EVIL });
  ok(!/<img/.test(h) && /&lt;img/.test(h), 'missed-grade fields escaped');
  ok(!TRADE_WORDS.test(V.missedGradesHtml(MG)), 'no trade-side word in the missed-grade box');
  ok(/OLView\.missedGradesHtml\(a\)/.test(page) && /outlook-view\.js\?v=2026101384"/.test(page), 'page: Forward accuracy card appends the missed-grade box; cache bumped');
}

console.log(`\nui-outlook: ${pass} passed`);
