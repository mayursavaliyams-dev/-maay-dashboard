/**
 * ui-shell — navigation and viewport-fit ratchet. Run: node test/ui-shell.test.js
 *
 * @test:characterization @test:regression @test:unit @test:failure
 * @test:integration @test:performance @test:memory-leak @test:rollback
 *
 * WHY THIS EXISTS — two defects, both measured on the owner's 2560x1330 panel.
 *
 * 1. The page list was hand-copied into every page's own <nav>. Twenty-one copies,
 *    each slightly different, which is how capture.html and greeks.html shipped
 *    reachable from nothing. /js/rail.js now owns the list; 175 duplicate links
 *    were removed. This suite stops them coming back.
 *
 * 2. Eleven of twenty-two pages ran past the viewport — trade.html scrolled 12.5
 *    screens, agents.html 9.7. The header, the instrument selector and the column
 *    headings scrolled away with them, so the number you were reading had no label
 *    above it. /js/fit.js bounds the data region instead. All 22 now scroll zero
 *    pixels in either direction.
 *    SUPERSEDED 2026-10-12 by the owner: "no scrollbars inside the design, show the
 *    page at full length". The page scrolls now and NOTHING scrolls inside it; the
 *    ratchet below was inverted to "no inner scroll region" (docs/233, end).
 *
 * RATCHET, not a snapshot: the counts here may only improve.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('ui-shell (navigation + viewport fit)');

const PUB = path.join(__dirname, '..', 'public');
const pages = fs.readdirSync(PUB).filter(f => f.endsWith('.html'));
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8');

// login.html is pre-auth: it must NOT advertise the app's pages to a stranger.
const APP = pages.filter(f => f !== 'login.html');

// ── the rail is the single source of the page list ────────────────────────────
{
  const rail = fs.readFileSync(path.join(PUB, 'js', 'rail.js'), 'utf8');
  const entries = [...rail.matchAll(/\{\s*h:\s*'([^']+)'/g)].map(m => m[1]);
  ok(entries.length >= 19, `rail lists ${entries.length} pages from one array`);

  // A rail entry may carry a query string — /help.html?doc=strategies is the same page
  // rendering a different document. The file check is about the page, so the query is
  // stripped; keeping it would fail on a link that works.
  const fileOf = h => h.replace(/^\//, '').split('?')[0];
  const missing = entries.filter(h => !fs.existsSync(path.join(PUB, fileOf(h))));
  ok(missing.length === 0,
    `every rail entry points at a file that exists${missing.length ? ': ' + missing.join(', ') : ''}`);

  // A page the rail does not list is only acceptable if it is deliberately
  // superseded. Anything else is unreachable — the defect this file was written for.
  const SUPERSEDED = ['command.html', 'command-pro.html', 'login.html', 'ami-export-panel.html' /* AmiBroker temporarily detached 2026-11-08: hidden on purpose */];
  // HUBS (owner 26-11-2026, docs/RAIL-MERGE-RESEARCH-2026-11-26.md): the rail shows one entry per hub and
  // /hub.html?h=<id> shows the members as tabs. Members keep their PAGES row (with a `hub` field), so the
  // list above stays the single source; hub.html is reached through the generated hub entries.
  const hubIds = [...rail.matchAll(/\{\s*id:\s*'([a-z0-9-]+)'/g)].map(m => m[1]);
  const memberHubs = [...rail.matchAll(/hub:\s*'([a-z0-9-]+)'/g)].map(m => m[1]);
  ok(hubIds.length >= 10 && /x\.h = '\/hub\.html\?h=' \+ x\.id/.test(rail), `rail defines ${hubIds.length} hubs, each opening /hub.html?h=<id>`);
  ok(memberHubs.every(h => hubIds.includes(h)) && hubIds.every(h => memberHubs.includes(h)),
    'every hub has at least one member page and every member names a defined hub');
  if (hubIds.length) entries.push('/hub.html');
  const orphans = APP.filter(f => !entries.includes('/' + f) && !SUPERSEDED.includes(f));
  ok(orphans.length === 0,
    `no page is unreachable${orphans.length ? ': ' + orphans.join(', ') : ''}`);
}

// ── every app page mounts the rail ────────────────────────────────────────────
{
  const without = APP.filter(f => !/js\/rail\.js/.test(read(f)));
  ok(without.length === 0, `all ${APP.length} app pages include the shared rail${without.length ? ' — missing: ' + without.join(', ') : ''}`);
  ok(!/js\/rail\.js/.test(read('login.html')),
    'login.html does not — the page list is not shown before sign-in');
}

// ── @test:regression — no page rebuilds its own page-list nav ─────────────────
{
  const offenders = [];
  for (const f of pages) {
    for (const m of read(f).matchAll(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi)) {
      const links = (m[0].match(/href="\/?[a-z0-9-]*\.html"/gi) || []).length
                  + (m[0].match(/href="\/"/g) || []).length;
      if (links >= 3) offenders.push(`${f} (${links} links)`);
    }
  }
  ok(offenders.length === 0,
    `no page duplicates the rail's list${offenders.length ? ': ' + offenders.join(', ') : ''}`);
}

// ── OWNER RULE 2026-10-12: full-page scroll, no inner scroll region ──────────
/*
 * "design ma scroll bar nai joie, normal full pages show thavu joie, to sarkhu read kari shakay"
 * (owner, 2026-10-12, docs/233 "Owner rule 2026-10-12: full-page scroll"). This INVERTS the
 * old ratchet: the page itself scrolls; nothing inside the page scrolls up/down.
 * MEASURED in headless Edge (1366x768 and 390x844, dark + light, all live pages): elements
 * that really scroll inside (scrollHeight > clientHeight+2, overflow-y auto/scroll, visible)
 * went 62/64 (1366 dark/light) and 91/93 (390) → 0 (reports/ui/2026-10-12/fullscroll.json).
 * The static checks below are what keep it at 0.
 */
{
  const fit = fs.readFileSync(path.join(PUB, 'js', 'fit.js'), 'utf8');
  const code = fit.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  // @test:failure — fit.js no longer crops anything
  ok(/OWNER RULE 2026-10-12/.test(fit) && /mode: 'full-page'/.test(fit), 'fit.js documents the owner rule and runs in full-page mode');
  ok(!/\.maxHeight\s*=/.test(code) && !/overflowY\s*=\s*['"](auto|scroll)['"]/.test(code) && !/setProperty\(\s*['"]max-height/.test(code),
    'fit.js writes no height cap and no inner overflow — a [data-fit] region is never cropped any more');
  ok(/removeProperty\('max-height'\)/.test(code) && /removeProperty\('overflow-y'\)/.test(code),
    'release() clears any cap an older copy of the script left inline');
  ok(/:where\(\[data-fit\]\)\{position:relative\}/.test(code),
    'the region stays a containing block — a static sideways box does not clip absolutely positioned descendants (greeks.html sr-only captions zoomed a 390 px phone out to 469-565 px)');
  ok(/@media \(max-width:600px\)\{[^']*\[data-fit\],\[data-fit-phone\]\{overflow-x:auto;overflow-y:hidden/.test(code),
    'phone: a region scrolls SIDEWAYS only (a wide table stays reachable without widening the page); never up/down');
  ok(/translateY\(/.test(code) && /--workspace-offset/.test(code) && /agfit-hbar/.test(code),
    'a table in a sideways box keeps its header under the fixed top bar (transform) and gets one sideways bar at the window foot');
  ok(/inOverlay\(w\)/.test(code) && /w\.scrollHeight > w\.clientHeight \+ 2/.test(code),
    'tables inside fixed overlays (drawer, modal) and boxes that scroll up/down are left alone');

  // @test:memory-leak / @test:performance — bounded work per frame
  ok(/requestAnimationFrame/.test(fit) && /pending/.test(fit),
    'header moves are coalesced to one per frame');
  ok(/setTimeout\(function \(\) \{ try \{ scan\(\); \}/.test(code) && /scanPending/.test(code), 'table re-scans are debounced (250 ms), not run on every DOM change');
  ok(!/setInterval/.test(fit), 'no polling timer is left running on every page');
  ok(!/catch\s*\(\s*\w*\s*\)\s*\{\s*\}/.test(code), 'no silent catch in fit.js (agCatch)');

  // @test:regression — no live page brings an inner vertical scroll region back
  const liveP = APP.filter(f => !/<html[^>]*data-retired/.test(read(f).slice(0, 2000)));
  const styles = s => [...s.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = css => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ sel: m[1].trim().replace(/\s+/g, ' '), body: m[2], at: m.index }));
  /* Overlays may scroll inside themselves (owner order 2026-10-12): each is named with why. */
  const OVERLAY_OK = {
    'ami-heatmap.html': ['.ami-card2'],        // the AMI detail modal card (position:fixed .ami-modal)
    'dashboard.html': ['.stkscroll'],          // the high/low record modal (#recModal); in a pane it is overridden to max-height:none !important
    'news-diagram.html': ['.bzside'],          // a small floating buzz legend inside the fixed-size D1 drawing
    'stock.html': ['.ac'],                     // the search autocomplete dropdown
  };
  const capped = [];
  for (const f of liveP) {
    for (const r of rules(styles(read(f)))) {
      if (!/max-height\s*:\s*(?!none)[^;]+/.test(r.body) || !/overflow(-y)?\s*:\s*(auto|scroll)/.test(r.body)) continue;
      if ((OVERLAY_OK[f] || []).some(s => r.sel === s || r.sel.endsWith(' ' + s))) continue;
      capped.push(`${f} ${r.sel}`);
    }
    for (const m of read(f).matchAll(/style="([^"]*max-height[^"]*)"/g))
      if (!(f === 'dashboard.html' && /stkscroll/.test(read(f).slice(Math.max(0, m.index - 40), m.index)))) capped.push(`${f} inline ${m[1]}`);
  }
  ok(capped.length === 0, `no live page caps a box and scrolls it inside (max-height + overflow auto/scroll), overlays excepted${capped.length ? ': ' + capped.join(' · ') : ''}`);

  /* A one-screen shell (height:100vh / calc(100vh …)) must be undone by a LATER height:auto for the same
     selector, unless it is a drawing sized to the window (not a scroll box). */
  const DRAWN_OK = {
    'chart-any.html': ['#chart', 'body.wf-flow #chart'],   // the price chart canvas
    'freechart.html': ['iframe'],                         // a third-party chart embed
    'system-map.html': ['body'],                          // the system diagram, scaled to the window; measured: nothing scrolls, nothing cut
  };
  const shells = [];
  for (const f of liveP) {
    const rs = rules(styles(read(f)));
    rs.forEach((r, i) => {
      if (!/(^|[;\s])height\s*:\s*(calc\(\s*)?100d?vh/.test(r.body) || /position\s*:\s*fixed/.test(r.body)) return;
      if ((DRAWN_OK[f] || []).includes(r.sel)) return;
      const undone = rs.slice(i + 1).some(q => q.sel.split(',').map(x => x.trim()).includes(r.sel) && /(^|[;\s])height\s*:\s*auto/.test(q.body));
      if (!undone) shells.push(`${f} ${r.sel}`);
    });
  }
  ok(shells.length === 0, `no live page is pinned to one screen (a 100vh shell is undone by a later height:auto)${shells.length ? ': ' + shells.join(' · ') : ''}`);

  const rootHidden = [];
  for (const f of liveP) {
    const rs = rules(styles(read(f)));
    rs.forEach((r, i) => {
      if (!/^(html|body)(\s*,\s*(html|body))?$/.test(r.sel) || !/overflow(-y)?\s*:\s*hidden/.test(r.body)) return;
      if ((DRAWN_OK[f] || []).includes(r.sel)) return;
      const undone = rs.slice(i + 1).some(q => q.sel.split(',').map(x => x.trim()).some(x => r.sel.split(',').map(y => y.trim()).includes(x)) && /overflow\s*:\s*visible/.test(q.body));
      if (!undone) rootHidden.push(`${f} ${r.sel}`);
    });
  }
  ok(rootHidden.length === 0, `no live page hides the page's own overflow (html/body overflow:hidden), unless undone later${rootHidden.length ? ': ' + rootHidden.join(' · ') : ''}`);

  // the big virtual table follows the WINDOW scroll (owner order: no inner scrollbar even at ~3,000 rows)
  const ut = fs.readFileSync(path.join(PUB, 'js', 'ui-table.js'), 'utf8');
  ok(/document\.addEventListener\('scroll'/.test(ut) && /var top = 0, bottom = window\.innerHeight/.test(ut),
    'ui-table.js virtual rows are drawn from the window\'s visible band, so opt-watch.html needs no inner scroll box');
  ok(/this\.sc === window \|\| document\.contains\(this\.sc\)/.test(ut),
    'scroller() survives window as the scroller — document.contains(window) threw on alerts + writing-board once their boxes stopped scrolling');

  // the measured record, if present, may only improve
  const rep = path.join(__dirname, '..', 'reports', 'ui', '2026-10-12', 'fullscroll.json');
  if (fs.existsSync(rep)) {
    const t = JSON.parse(fs.readFileSync(rep, 'utf8')).totals.after;
    const inner = Object.values(t).reduce((a, v) => a + v.inner, 0);
    ok(inner === 0, `recorded after the change: ${inner} inner scroll regions across ${Object.keys(t).length} viewport/theme runs`);
  }

  // @test:integration — exactly one region per page, or none.
  // Counted as an attribute inside a tag, not as text: dashboard.html mentions
  // data-fit in a code comment, and querySelector does not read comments.
  const marks = s => (s.match(/<[a-z][^>]*\sdata-fit(?=[\s>=])/gi) || []).length;
  const multi = [];
  for (const f of pages) {
    const n = marks(read(f));
    if (n > 1) multi.push(`${f} (${n})`);
  }
  ok(multi.length === 0,
    `no page marks more than one fit region${multi.length ? ': ' + multi.join(', ') : ''}`);

  // A page that marks a region must load the script, or the mark does nothing.
  const marked = pages.filter(f => marks(read(f)) === 1);
  const unwired = marked.filter(f => !/js\/fit\.js/.test(read(f)));
  ok(marked.length >= 10, `${marked.length} pages opt into the viewport fit`);
  ok(unwired.length === 0,
    `every marked page loads fit.js${unwired.length ? ' — missing: ' + unwired.join(', ') : ''}`);
}

// ── @test:rollback — removing fit.js leaves the pages readable ────────────────
{
  const fit = fs.readFileSync(path.join(PUB, 'js', 'fit.js'), 'utf8');
  /* T125: a table with header cells but no <thead> is now also seen (its sticky th is pinned under the app bar);
     the <thead> shift still needs a real thead. */
  ok(/if \(window\.__agFit\) return;/.test(fit) && /if \(!hasHead && !\(t\.rows\.length && t\.rows\[0\]\.querySelector\('th'\)\)\) continue;/.test(fit)
     && /if \(!hasHead\) continue;/.test(fit),
    'the script runs once and only touches tables with a header, so it is safe to drop anywhere (or remove: the pages then simply lose the sticky header in sideways boxes)');
  const styled = [];
  for (const f of pages) {
    // The cap must come from the script, not from CSS: with the script removed a
    // hard-coded max-height would strand content inside an unscrollable box.
    if (/data-fit[^>]*style="[^"]*max-height/i.test(read(f))) styled.push(f);
  }
  ok(styled.length === 0, 'no page hard-codes the cap in markup');
}

// ── the owner's display is a first-class target ───────────────────────────────
{
  const narrow = [];
  for (const f of APP) {
    const s = read(f);
    // Only a max-width *declaration* caps the layout. The same text inside a
    // @media prelude is a breakpoint going the other way — reading those as caps
    // wrongly accused command.html, command-pro.html, oi.html and strategy.html,
    // none of which cap anything.
    const decls = s.replace(/@media[^{]*\{/g, '{');
    if (!/max-width\s*:\s*\d+px/.test(decls)) continue;     // fluid page: nothing to lift
    if (!/@media\s*\(\s*min-width\s*:\s*(19|2[0-9])\d\dpx/.test(s)) narrow.push(f);
  }
  ok(narrow.length === 0,
    `every capped page lifts its cap for a wide display${narrow.length ? ' — still laptop-only: ' + narrow.join(', ') : ''}`);
}

// ── type scale: nothing on the owner's panel may be laptop-sized ──────────────
{
  // Measured in headless Edge at 2560x1330 before this ratchet existed: the dominant
  // rendered text was under 13px on 17 of 22 pages — ami-heatmap at 7px, heatmap 8px,
  // charts4 9px. Three mechanisms carry the fix, and each is asserted here because
  // each was needed for a different set of pages.
  const tokens = fs.readFileSync(path.join(PUB, 'css', 'tokens.css'), 'utf8');
  const wide = /@media\s*\(\s*min-width:\s*(19|2[0-9])\d\dpx\s*\)\s*\{\s*:root\s*\{([^}]*)\}/g;
  const steps = [...tokens.matchAll(wide)];
  ok(steps.length >= 2, `the shared type scale has ${steps.length} wide-display steps`);
  ok(steps.every(m => /--fs-xs:\s*1[3-9]/.test(m[2])),
    'even the smallest shared token (--fs-xs) clears 13px on a wide display');
  ok(steps.every(m => !/--sp-\d/.test(m[2])),
    'only type tokens move — spacing is untouched, so the layout does not shift');

  // Pages whose rem scale drives font-size get a lifted root.
  const scaled = APP.filter(f => /AG-ROOT-SCALE/.test(read(f)));
  ok(scaled.length >= 13, `${scaled.length} pages lift their root for the panel`);

  // Highcharts writes font-size straight into SVG, where no stylesheet reaches it.
  const c4 = read('charts4.html');
  ok(!/fontSize:\s*'\d+px'/.test(c4),
    'chart labels are not pinned to a literal px size — they were the smallest text in the app at 8-9px');
  ok(/matchMedia\('\(min-width:2400px\)'\)/.test(c4),
    'and are sized from the same breakpoints the CSS uses');
}

// ── the high/low mapping contract, shared by both heatmaps ───────────────────
{
  // Both pages answer the same question about a strike, so they must answer it the
  // same way. signal-heatmap showed two prices and a pin; ami-heatmap showed no
  // range at all. Each leg on both now states the session high and low, the range
  // in points, and what one lot of that range is worth.
  for (const f of ['signal-heatmap.html', 'ami-heatmap.html']) {
    const s = read(f);
    ok(/<i>pts<\/i>/.test(s), `${f} states the range in points`);
    ok(/<i>\/lot<\/i>/.test(s), `${f} states what one lot of it is worth`);
    ok(/instrument-meta\.js/.test(s), `${f} takes the lot from the registry, not a constant`);
    ok(/window\.instLot/.test(s) && /return null;/.test(s),
      `${f} fails closed when the lot is unknown`);
  }

  // A zero range is worth zero rupees, and that is a fact. Reserving null for the
  // lot we genuinely lack is what keeps the dash meaningful — both pages first
  // printed a dash on every strike whose high equalled its low.
  for (const [f, fn] of [['ami-heatmap.html', 'function hlMoney'],
                         ['signal-heatmap.html', 'function rangeMoney']]) {
    const s = read(f);
    const body = s.slice(s.indexOf(fn), s.indexOf(fn) + 700);
    ok(/pts < 0/.test(body) && !/pts <= 0/.test(body),
      `${f}: a zero range yields ₹0, not a dash — null means "no lot", never "no movement"`);
  }
}

// ── the measurement tool is part of the repo, not of one session ─────────────
{
  // Every UI claim in docs/052 and docs/053 came from scripts in a session
  // scratchpad. docs/052 §7 said promoting them was the next step, because a
  // measurement nobody can repeat is an assertion with extra steps. It also caught a
  // real regression the moment it was checked in: pop.html fitted in Edge and
  // scrolled 422px in Chrome once the shared type tokens grew.
  const REPO = path.join(__dirname, '..');
  const tool = path.join(REPO, 'tools', 'ui-measure.js');
  ok(fs.existsSync(tool), 'tools/ui-measure.js is checked in');
  const src = fs.readFileSync(tool, 'utf8');
  for (const c of ['scroll', 'fonts', 'colours', 'clip', 'requests'])
    { assert.ok(new RegExp(`case '${c}'`).test(src), `it can measure ${c}`); pass++; }
  console.log('  ✓ it measures scroll, fonts, colours, clipping and request rate');

  ok(/window\.scrollTo\(0, 100000\)/.test(src),
    'scroll is measured by attempting it, not by trusting scrollHeight');
  ok(/userDataDir/.test(src),
    'each run gets its own browser profile — a leftover locked one fails every later launch');
  ok(/hands off to an already-running instance/.test(src),
    'and the Edge handoff trap is written down where the next person hits it');
  ok(/process\.exit\(code\)/.test(src),
    'it exits non-zero when a page fails, so it can gate a commit rather than just inform');

  const pkg = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  ok(!!(pkg.devDependencies && pkg.devDependencies['puppeteer-core']),
    'puppeteer-core is a devDependency — no browser is downloaded, an installed one is driven');
}

// ── the rail is fully open, not hidden behind tabs ────────────────────────────
{
  const rail = fs.readFileSync(path.join(PUB, 'js', 'rail.js'), 'utf8');

  const tabKeys = [...rail.matchAll(/\{\s*k:\s*'([a-z]+)',\s*i:/g)].map(m => m[1]);
  ok(tabKeys.length >= 6, `the rail declares ${tabKeys.length} navigation groups`);
  ok(tabKeys.includes('stock') && tabKeys.includes('options'),
    'stock and options are separate groups — different instruments, lot sizes and strategies');
  ok(tabKeys.includes('data') && tabKeys.includes('research'),
    'data and research are separate groups: data is what we HAVE, research is what we ' +
    'CONCLUDE from it, and merging them is how a gap in the archive becomes a backtest ' +
    'result nobody questions');
  ok(/\/stock\.html\?tab=propicks/.test(rail),
    'ProPicks is directly reachable from Research, not only hidden inside Stock View');

  const pages = [...rail.matchAll(/\{\s*h:\s*'([^']+)',[^}]*k:\s*'([a-z]+)'/g)]
    .map(m => ({ h: m[1], k: m[2] }));
  ok(pages.length >= 19, `${pages.length} pages carry a group key`);

  const strays = pages.filter(p => !tabKeys.includes(p.k));
  ok(strays.length === 0,
    `every page names a group that exists${strays.length ? ': ' + strays.map(p => p.h).join(', ') : ''}`);

  ok(/WHY IT IS FULLY OPEN/.test(rail),
    'the rail documents that every group is visible at once, not hidden inside a selected tab');
  ok(!/role="tablist"|agrailTabs|selectTab|activeTab|TABKEY/.test(rail),
    'the rail has no tablist, selected-tab state, or category-click navigation');
  ok(/for \(var g = 0; g < TABS\.length; g\+\+\)/.test(rail) && /<section class="agrail-group">/.test(rail),
    'renderPages walks every group and prints a section for each one');

  // The dashboard and the connection state open together: when a number looks
  // wrong the first question is whether the feed is stale.
  const live = pages.filter(p => p.k === 'live').map(p => p.h);
  ok(live.includes('/dashboard.html') && live.includes('/data-panel.html') && live.includes('/readiness.html'),
    'the readiness and connection views sit with the dashboard, not inside a hidden group');
  ok(/agrail-status/.test(rail) && /Readiness/.test(rail) && /Blocked/.test(rail),
    'risky/live surfaces carry visible status chips in the open rail');
  ok(/id="agrailCommand" href="\/dashboard\.html"/.test(rail) && /id="agrailFull"/.test(rail),
    'the rail top has direct Command and Fullscreen buttons');
  ok(/html\.agrail-min \.agrail-btn,html\.agrail-min \.agrail-tg\{display:grid/.test(rail),
    'collapsed rail keeps command, fullscreen and expand buttons visible');
  ok(/requestFullscreen/.test(rail) && /exitFullscreen/.test(rail) && /e\.key === 'f'/.test(rail),
    'fullscreen can be toggled from the button or the f key');

  ok(/var W = 276, WMIN = 64/.test(rail),
    'the fully-open rail is wider and less cramped than the old 210px sidebar');
  ok(/fully-open group navigation/.test(rail) && /agrail-group/.test(rail) && /agrail-section/.test(rail),
    'the rail uses fully-open grouped sections, not an inside-tab view');
  ok(/\.agrail-group\{display:grid;grid-template-columns:1fr 1fr/.test(rail),
    'the open rail uses two compact columns so side options stay visible on a normal-height screen');
}

// ── dashboard health tab must not squeeze validation cards ───────────────────
{
  const dash = read('dashboard.html');
  const healthSections = [...dash.matchAll(/<section data-tab="health" class="pane ([^"]+)"/g)].map(m => m[1]);
  ok(healthSections.length === 1 && healthSections[0] === 'full',
    `dashboard health tab is one full-width pane, not duplicated compact cards (${healthSections.join(', ')})`);
  ok(/health-board/.test(dash) && /health-grid validation/.test(dash) && /plan-grid/.test(dash),
    'health tab uses the redesigned board/grid layout so all validation points stay visible');
}

// ── the dashboard is a budget: no tab may scroll ─────────────────────────────
/*
 * MEASURED 2026-09-09 on the running server, by attempting to scroll the region
 * rather than reading scrollHeight, at three viewports:
 *
 *   before                       2560x1330      1663x1032      1440x900
 *     region available             723px          505px          439px
 *     High/Low                    2.45 screens   3.30           3.79
 *     Chain & Quotes              1.45           2.56           2.95
 *     Signals                     1.63           3.50           2.41
 *     Book & P&L                  6.55          14.53          14.94
 *     Health                      1.25           1.36           1.59
 *     All                        17.15          23.60          25.67
 *
 *   after      region 1052 / 804 / 670 — and every tab exactly 1.00 screens.
 *
 * The chrome above the panes went 438px -> 230px and the waste below 169 -> 48,
 * so the data region grew 45% on the owner's panel. Nothing was deleted from the
 * header or the linked-view controls; three stacked rows became one.
 *
 * The invariants below are what make "1.00" hold. They are asserted from source
 * because a browser is not available in this suite — the numbers above came from
 * one, and tools/ui-measure.js reproduces them.
 */
{
  const dash = read('dashboard.html');

  ok(/\.wrap-cols\[data-fit\]\{[^}]*overflow:hidden !important/s.test(dash)
    || /\.wrap-cols\[data-fit\]\{ overflow:hidden !important; \}/.test(dash),
    'the pane region is overflow:hidden !important — the TAB itself can never scroll, and the '
    + '!important is load-bearing because /js/fit.js sets overflow inline and inline wins');

  ok(/grid-auto-rows: ?minmax\(0, ?1fr\)/.test(dash),
    'rows are minmax(0,1fr), so every pane on a tab gets an equal share instead of the first one '
    + 'taking what it likes');
  ok(/align-items:stretch/.test(dash),
    'and items STRETCH to their row — `align-items:start` was the defect: an item sized by its '
    + 'content hangs out of a row that will not grow, which is how a tall pane escaped the screen');

  ok(/\.wrap-cols section\.pane\{[^}]*display:flex;[^}]*flex-direction:column/s.test(dash),
    'a pane is a column: a heading that stays and a body that can scroll');
  ok(/\.wrap-cols section\.pane > :not\(\.sec-h\)\{[^}]*overflow:auto/s.test(dash),
    'and every non-heading child scrolls in itself — otherwise overflow:hidden above would CLIP '
    + 'rows invisibly, which is worse than scrolling');
  ok(/section\.pane thead th\{ ?position:sticky/.test(dash),
    'a table keeps its header while its rows scroll');

  ok(/\.wrap\{ ?display:flex; ?flex-direction:column; ?height:calc\(100dvh/.test(dash),
    'the frame is a flex column, so the region takes whatever the chrome leaves — an earlier '
    + 'version subtracted a hand-written chrome height and left 121px of screen empty, because a '
    + 'hand-written figure and the rendered chrome always disagree the moment a chip wraps');

  ok(/data-dash-tab/.test(dash) && /setAttribute\("data-dash-tab", tab\)/.test(dash),
    'the active tab is published on <html>, so the column count can follow the pane COUNT');
  /* Was `repeat(4` for thirteen panes. All now carries NINE — the ones that can
     say something is wrong — so it is three columns of readable tiles rather
     than four columns of 202px scroll. The fact changed; the assertion follows
     it, and the All-tab block below is where that decision is recorded. */
  ok(/html\[data-dash-tab="all"\][^{]*\{ ?grid-template-columns:repeat\(3/.test(dash),
    'All gets a column count chosen for its pane COUNT; auto-fill gave a two-pane tab the same four');
  ok(/html\[data-dash-tab\]:not\(\[data-dash-tab="all"\]\)[\s\S]{0,120}\.pane\.tall\{/.test(dash),
    'and a three-pane tab gives its long list the whole second column, so no quarter of the tab '
    + 'is left blank while a table is squeezed into half');

  const tall = [...dash.matchAll(/<section data-tab="(\w+)" class="pane full tall"/g)].map(m => m[1]);
  ok(tall.length === 2 && tall.includes('hl') && tall.includes('book'),
    `the two three-pane tabs mark their long pane: ${tall.join(', ')}`);

  ok(/\.hlrow\{ ?grid-template-columns:repeat\(auto-fit/.test(dash),
    'the index cards fit the width they are given — at half width BANKNIFTY rendered as "56,29", '
    + 'and a truncated number reads as a different number');
}

// ── one pane can take the whole tab ──────────────────────────────────────────
/*
 * MEASURED 2026-09-09 at 2560x1330. The tabs already FIT — the region is 95-99%
 * used on every one — but a pane sharing a row gets half the height, and some
 * lists are longer than that:
 *
 *   Book & P&L  "Positions & P&L verification"  131 rows x 33px = 4,514px
 *   Book & P&L  "Open book"                     3,526px in a 520px box
 *   All         "Open book"                     4,839px in a 202px box
 *
 * Expanding a pane is the only lever that costs nothing — no smaller type, no
 * denser rows, no rows dropped. Measured on "Open book": visible body height
 * 452px -> 983px, +117%.
 *
 * And measured honestly: it gives ZERO to a pane that already owns a full
 * column. "Positions & P&L verification" was 1,051px before and after, 30 of 131
 * rows either way — width does not add rows. That limit is recorded here so the
 * feature is not later remembered as a fix for it.
 */
{
  const dash = read('dashboard.html');
  /* The button is created in script, so the markup string never appears — match
     what is actually in the file. */
  ok(/className = 'pane-x'/.test(dash) && /Expand this panel to fill the tab/.test(dash),
    'every pane is given an expand control, labelled for a screen reader too');
  ok(/\.pane-x\{[^}]*position:absolute/.test(dash),
    'and it is styled, so it is not an invisible control');
  ok(/html\[data-pane-max\][^{]*section\.pane\{ ?display:none/.test(dash),
    'the other panes are REMOVED from layout, not covered — a pane hidden behind an overlay is '
    + 'still laid out and still polling a box nobody can see');
  ok(/section\.pane\.is-max\{[\s\S]{0,90}grid-column:1 \/ -1; ?grid-row:1 \/ -1/.test(dash),
    'and the expanded one takes the whole grid, so the tab still never scrolls');
  ok(/e\.key === 'Escape' && root\.hasAttribute\('data-pane-max'\)/.test(dash),
    'Escape restores the layout');
  ok(/addEventListener\('agTabChange', clear\)/.test(dash),
    'and a tab change drops the expansion — switching tabs onto a hidden pane would look like an '
    + 'empty page');
  ok(/deliberately NOT persisted/.test(dash),
    'the state is not remembered: returning to a dashboard silently showing one pane of four is a '
    + 'worse first impression than the layout it was designed with');
}


// ── All is an alarm board, not an index of everything ────────────────────────
/*
 * MEASURED 2026-09-09. All held every pane — seventeen tiles at 202px each, with
 * 17,015px of content hidden inside them. A tile that small scrolls whatever you
 * put in it, so "everything at once" showed less of each thing than its own tab
 * did.
 *
 * The criterion for a place on All is one sentence, so it can be argued with:
 * a pane belongs if it can tell you something is WRONG or has CHANGED today.
 * Nine qualify. The other eight are reference and are one click away.
 *
 * After: 9 tiles at 262px, 7,174px hidden — 58% less.
 */
{
  const dash = read('dashboard.html');
  const marked = (dash.match(/<section data-tab="[^"]+" class="[^"]*" data-all="1">/g) || []).length
    + (dash.match(/data-all="1"/g) || []).length;
  const onAll = (dash.match(/data-all="1"/g) || []).length;
  const allPanes = (dash.match(/<section data-tab="/g) || []).length;
  ok(onAll >= 6 && onAll < allPanes,
    `${onAll} of ${allPanes} panes are marked for the All tab — it is a selection, not everything`);
  ok(/tab==="all"[\s\S]{0,120}hasAttribute\("data-all"\)/.test(dash),
    'and show() honours the mark rather than revealing every pane');
  ok(/html\[data-dash-tab="all"\][^{]*\{ ?grid-template-columns:repeat\(3/.test(dash),
    'three columns, so a tile is readable rather than 202px of scroll');
  ok(/can say something is WRONG or has CHANGED today/.test(dash),
    'the criterion is written next to the code that applies it');
}

// ── the closed-trades line says what is on screen ────────────────────────────
{
  const dash = read('dashboard.html');
  ok(/on screen · \$\{rows\.length\} of \$\{CLOSED_TRADES\.length\} fetched/.test(dash)
    || /on screen/.test(dash),
    'the trades counter reports how many rows are ON SCREEN, not just how many were rendered');
  ok(/a hidden element measures zero/.test(dash),
    'and it recomputes when the pane becomes visible — the table renders while another tab is open, '
    + 'and a hidden element measures zero');
  ok(/window\.addEventListener\('agTabChange', function\(\)\{ setTimeout\(updateClosedInfo/.test(dash),
    'which is why a tab change re-runs it');
}

// ── T31 phone pass (2026-10-11, docs/233 "T31 Phone pass") ───────────────────
// Measured in headless Edge at 390x844: 41 of 61 live pages scrolled (72,498 px in
// all), 5 ran sideways, 13 clipped text, 60 had tap targets under 32 px. The fix is
// phone-only (desktop 1366 re-measured unchanged). RATCHET: lists may only shrink.
{
  const live = pages.filter(f => !/<html[^>]*data-retired/.test(read(f).slice(0, 2000)));
  const noVp = live.filter(f => !/<meta[^>]+name="viewport"[^>]+width=device-width/.test(read(f)));
  ok(noVp.length === 0, `every live page (${live.length}) has a device-width viewport meta${noVp.length ? ': ' + noVp.join(', ') : ''}`);

  /* 2026-10-12: the old T31 assertions here required every live page to mark a fit region and fit.js to
     BOUND it on a phone (height cap, climb, 160 px trim). The owner's full-page rule removed all of that —
     see the "OWNER RULE 2026-10-12" block above. What survives from T31 is the sideways-only box on a
     phone, and the markers themselves, which stay harmless: */
  const region = s => /<[a-z][^>]*\sdata-fit(?=[\s>=])/i.test(s) || /<[a-z][^>]*\sdata-fit-phone(?=[\s>=])/i.test(s);
  const unwired = live.filter(f => region(read(f)) && !/js\/fit\.js/.test(read(f)));
  ok(unwired.length === 0, `a page that marks a region loads fit.js (its phone sideways box comes from there)${unwired.length ? ' — missing: ' + unwired.join(', ') : ''}`);
  const phoneMarks = live.filter(f => (read(f).match(/<[a-z][^>]*\sdata-fit-phone(?=[\s>=])/gi) || []).length > 1);
  ok(phoneMarks.length === 0, 'no page marks more than one phone region');

  const css = fs.readFileSync(path.join(PUB, 'css', 'app.css'), 'utf8');
  const phone = (css.split('PHONE PASS (T31')[1] || '');
  ok(/@media \(max-width:600px\)\{[\s\S]*min-height:32px !important/.test(phone),
    'app.css gives controls a 32 px tap target at phone width only');
  ok(!/@media \(min-width/.test(phone), 'and nothing in that block reaches a desktop');
  const tk = fs.readFileSync(path.join(PUB, 'js', 'ticker.js'), 'utf8');
  ok(/matchMedia\('\(max-width:600px\)'\)\.matches\) \? 32 : 30/.test(tk), 'the ticker toggle is 32x32 on a phone, the strip stays 30 px on a desktop');
  ok(/@media \(min-width:901px\) and \(max-height:860px\)/.test(read('reels.html')),
    'reels: on a short desktop window the stage gets the status row (207x368 → 232x413 at 1366x768)');

  // The measured result, if the run was recorded, may only improve.
  const rep = path.join(__dirname, '..', 'reports', 'ui', '2026-10-11', 't31-phone.json');
  if (fs.existsSync(rep)) {
    const t = JSON.parse(fs.readFileSync(rep, 'utf8')).totals.after.w390;
    /* "scrolling" (pages that scroll) is no longer a defect since 2026-10-12 (owner: the page should scroll),
       so it is not asserted; sideways overflow, cut text and small taps still are. */
    ok(t.overflowPages === 0 && t.cutPages === 0 && t.smallPages <= 6,
      `recorded at 390 px (2026-10-11): ${t.overflowPages} overflowing, ${t.cutPages} cutting text, ${t.smallPages} with small taps`);
  }
}

console.log(`\n${pass} assertions passed`);
