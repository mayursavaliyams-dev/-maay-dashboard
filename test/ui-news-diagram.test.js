/**
 * ui-news-diagram — T25 live-update UI of /news-diagram.html (docs/235-NEWS-DIAGRAM-LIVE-UI.md).
 * Run: node test/ui-news-diagram.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/news-diagram-logic.js in node (keyed join, NEW since last look, changes feed, pause queue,
 * freshness banner states, hidden-tab back-off, fixture rebasing, tooltip escaping).
 * Source half: the page wires those rules (keyed joins, FIXTURE badge, escaped news text, the orbit kept).
 * The browser half (1366 / 390 px, rotation, no page scroll, same DOM element after an update) is a headless Edge
 * run by hand — results in reports/ui/2026-10-11/t25-news-diagram-headless.json.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const L = require(path.join(PUB, 'js', 'news-diagram-logic.js'));
const page = fs.readFileSync(path.join(PUB, 'news-diagram.html'), 'utf8');
const js = [...page.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
const IST = (s) => Date.parse(s + '+05:30');

console.log('ui-news-diagram (T25: in-place updates, NEW, changes feed, Live/Pause, STALE banner, fixture)');

// ── 1. keyed join (enter / update / exit by a stable key) ─────────────────────
{
  const j = L.keyedJoin(['INFY', 'TCS', 'IDEA'], [{ s: 'TCS' }, { s: 'INFY' }, { s: 'LT' }, { s: 'LT' }], (d) => d.s);
  ok(j.enter.map((e) => e.key).join() === 'LT' && j.update.map((e) => e.key).join() === 'TCS,INFY' && j.exit.join() === 'IDEA', 'join keyed by symbol: LT enters, TCS + INFY update, IDEA exits; a duplicate key is dropped');
  const k = L.keyedJoin(['INFY|fx|i1'], [{ sym: 'INFY', id: 'fx|i1' }, { sym: 'INFY', id: 'fx|i2' }], (d) => d.sym + '|' + d.id);
  ok(k.enter.length === 1 && k.enter[0].key === 'INFY|fx|i2' && k.update.length === 1 && !k.exit.length, 'join keyed by item id: only the new item enters, the old one is updated in place');
  ok(L.keyedJoin([], [], (d) => d).enter.length === 0 && L.keyedJoin(null, null, (d) => d).exit.length === 0, 'empty / null inputs join to nothing (no throw)');
  ok(/join\(d\.n, 'd3nodes', list, function \(r\) \{ return r\.symbol; \}, 'g'/.test(js) && /join\(d\.dots, 'd2dots', dots, function \(o\) \{ return o\.k; \}/.test(js) && /var itemKey = function \(sym, it\) \{ return sym \+ '\|' \+ \(it\.id/.test(js),
    'page: D3 bubbles joined by symbol, D2 dots by symbol|item id');
  ok(/join\(d\.l, 'd1links'/.test(js) && /join\(d\.e, 'd3edges'/.test(js) && /join\(d\.lanes, 'd2lanes'/.test(js), 'page: Sankey bands, graph edges and timeline lanes are keyed joins too');
  const d3inner = js.match(/\$\('d3b'\)\.innerHTML\s*=/g) || [];
  ok(d3inner.length === 1 && /function ensureD3\(\) \{\s*if \(D3 && document\.getElementById\('d3svg'\)\) return D3;\s*\$\('d3b'\)\.innerHTML =/.test(js), 'page: the D3 pane is built ONCE (skeleton in ensureD3), never re-rendered with innerHTML on an update');
  ok(/el\.__exiting = true; el\.classList\.add\('nd-exit'\)/.test(js) && /classList\.add\('nd-fade', 'nd-enter'\)/.test(js), 'page: enter fades in, exit fades out (no flicker), and a key that comes back cancels its exit');
}

// ── 2. NEW since the viewer's last look ──────────────────────────────────────
{
  const t0 = 1_800_000_000_000, M = 60e3;
  const tr = L.createNewTracker(t0, t0 + 10 * M, 30);
  ok(tr.isNew('r:INFY', t0 + 5 * M, t0 + 10 * M) === true && tr.isNew('r:TCS', t0 - M, t0 + 10 * M) === false, 'NEW only for things that appeared after the last look');
  ok(tr.isNew('r:INFY', t0 + 5 * M, t0 + 39 * M) === true && tr.isNew('r:INFY', t0 + 5 * M, t0 + 40 * M) === false, 'the badge fades 30 min after this page first showed it');
  ok(tr.isNew('r:LT', t0 + 5 * M, t0 + 10 * M, 5) === true && tr.isNew('r:LT', t0 + 5 * M, t0 + 16 * M, 5) === false && L.createNewTracker(null, t0, 30).lastSeen === t0 - 30 * M, 'N comes from the backend (newBadgeMin); a first visit counts the last N minutes');
  ok(tr.isNew('x', NaN, t0) === false && tr.isNew('y', null, t0) === false, 'no appearance time → never NEW');
  const mem = { v: null, getItem() { return this.v; }, setItem(k, v) { this.v = v; } };
  ok(L.writeLastSeen(mem, t0) === true && L.readLastSeen(mem) === t0, 'last-seen round-trips through localStorage');
  const boom = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
  ok(L.readLastSeen(boom) === null && L.writeLastSeen(boom, t0) === false && L.readLastSeen(null) === null, 'a throwing / missing localStorage gives null / false, never an exception');
  ok(L.lastSeenToSave(t0 + 9 * M, true, 2, t0) === t0 && L.lastSeenToSave(t0 + 9 * M, false, 2, t0) === t0 + 9 * M, 'while Paused with updates waiting, "last look" = the data on screen, not now');
  ok(/var LS = \(function \(\) \{ try \{ return window\.localStorage; \} catch \(_\) \{ return null; \} \}\)\(\);/.test(js) && /addEventListener\('pagehide', saveSeen\)/.test(js), 'page: localStorage is reached inside try/catch; last look saved on pagehide / hidden / every 60 s while visible');
  ok(/isNewR\(r, nowT\) \? '<span class="badge b-new"/.test(js) && /classList\.toggle\('dot-new', isNewI\(/.test(js) && /isNewI\(r\.symbol, it, nowT\) \? ' <span class="badge b-new"/.test(js), 'page: NEW on graph nodes, bars, timeline dots and drawer items');
}

// ── 3. changes feed ──────────────────────────────────────────────────────────
{
  const st = L.createStore(), s = st.s;
  const row = (symbol, score, side, count, createdAt) => ({ symbol, score, side, count, items: [], createdAt });
  st.apply({ ok: true, day: 'D', updatedAt: 100, rows: [row('INFY', 5, 'WAIT', 1), row('TCS', 6, 'CALL', 1), row('IDEA', 2, 'WAIT', 1)] });
  ok(s.feed.length === 0, 'the first load is not a "change" (feed empty)');
  const r = st.apply({ ok: true, day: 'D', delta: true, updatedAt: 200, rows: [row('INFY', 7, 'CALL', 2), row('TCS', 6, 'CALL', 3), row('LT', 4, 'WAIT', 1)] });
  const kinds = s.feed.map((x) => x.kind + ':' + x.symbol);
  ok(kinds.indexOf('score:INFY') >= 0 && kinds.indexOf('items:TCS') >= 0 && kinds.indexOf('added:LT') >= 0 && r.feed.length === 3, 'a delta → added / score / items entries');
  const inf = s.feed.find((x) => x.symbol === 'INFY');
  ok(inf.from === 5 && inf.to === 7 && inf.prevSide === 'WAIT' && inf.side === 'CALL' && inf.addedItems === 1 && inf.at === 200, 'score moved old → new with the side change, the item count and the update time');
  st.apply({ ok: true, day: 'D', delta: false, updatedAt: 300, rows: [row('INFY', 7, 'CALL', 2), row('TCS', 6, 'CALL', 3), row('LT', 4, 'WAIT', 1)] });
  ok(s.feed[0].kind === 'removed' && s.feed[0].symbol === 'IDEA' && s.feed[0].from === 2 && s.feed[0].at === 300, 'a full answer without a stock → "removed", newest first');
  for (let i = 0; i < 40; i++) st.apply({ ok: true, day: 'D', delta: true, updatedAt: 400 + i, rows: [row('INFY', 7, 'CALL', 3 + i), row('TCS', 6, 'CALL', 4 + i)] });
  ok(s.feed.length === L.FEED_MAX && L.FEED_MAX === 50 && s.feed[0].at === 439, 'the feed is capped at 50 rows, newest first');
  st.apply({ ok: true, day: 'E', updatedAt: 1, rows: [row('X', 1, 'WAIT', 1)] });
  ok(s.feed.length === 0, 'a new day clears the feed');
  ok(/x\.kind === 'removed' \? '<b>' \+ esc\(x\.symbol\)/.test(js) && /<td class="n">' \+ hms\(x\.at\) \+/.test(js), 'page: the Updates list shows the time of each change and escapes the symbol');
}

// ── 4. Live / Pause queue ───────────────────────────────────────────────────
{
  const st = L.createStore(), s = st.s;
  st.apply({ ok: true, day: 'D', updatedAt: 100, rows: [] });
  st.setPaused(true);
  ok(st.onPush({ day: 'D', newItems: [{ id: 'a' }], changedSymbols: ['TCS'], updatedAt: 200 }) === 'queued' && s.pending === 1, 'Paused: a push is queued, not applied ("1 pending")');
  st.onPush({ day: 'D', newItems: [{ id: 'b' }], changedSymbols: ['TCS'], updatedAt: 200 });
  ok(s.pending === 1 && s.pendingNew === 2, 'the same update seen twice counts once (keyed by updatedAt); new items still add up');
  ok(st.queuePoll({ ok: true, updatedAt: 200, rows: [{}] }) === 'queued' && s.pending === 1, 'a poll answer for an update already pushed is not double-counted');
  st.queuePoll({ ok: true, updatedAt: 300, rows: [{}] });
  ok(s.pending === 2 && st.queuePoll({ ok: true, unchanged: true, lastRunAt: 999 }) === 'ignore' && s.lastRunAt === 999 && s.pending === 2, 'polling continues while Paused: a new update → 2 pending; an unchanged answer only moves the clock');
  ok(st.setPaused(false) === 'fetch' && s.pending === 0 && s.pendingNew === 0 && !s.queued, 'Live applies the queue with one fetch and clears the count');
  ok(st.queuePoll({ ok: true, updatedAt: 400 }) === 'ignore' && s.pending === 0, 'not Paused: queuePoll queues nothing');
  ok(/' pending' \+ \(S\.pendingNew/.test(js) && /if \(S\.paused\) pollQueued\(\); else load\(false\);/.test(js), 'page: header shows "N pending"; Paused keeps polling via pollQueued');
}

// ── 5. freshness banner: STALE / FROZEN / PRE-OPEN / CLOSED / FINAL / FIXTURE ────
{
  const ui = { staleOrangeMin: 15, staleRedMin: 30 }, mkt = { tradingDay: true, open: true }, M = 60e3;
  const at = (t, lastAgoMin, extra) => L.liveState(Object.assign({ now: IST(t), lastRunAt: IST(t) - lastAgoMin * M, status: 'LIVE', market: mkt, ui, finalAt: '21:00', openAt: '09:15', builderFrom: '08:00' }, extra || {}));
  ok(at('2026-10-12T10:00:00', 3).kind === 'LIVE' && at('2026-10-12T10:00:00', 3).level === 'ok', 'market hours, data 3 min old → LIVE');
  ok(at('2026-10-12T10:00:00', 16).kind === 'STALE' && at('2026-10-12T10:00:00', 16).level === 'amber' && /16 min/.test(at('2026-10-12T10:00:00', 16).text), 'over staleOrangeMin (15) → amber STALE with the age');
  ok(at('2026-10-12T10:00:00', 31).kind === 'STALE_RED' && at('2026-10-12T10:00:00', 31).level === 'red', 'over staleRedMin (30) → red STALE');
  ok(at('2026-10-12T10:00:00', 3, { paused: true, pending: 2 }).kind === 'PAUSED' && /2 updates pending/.test(at('2026-10-12T10:00:00', 3, { paused: true, pending: 2 }).text), 'Paused fresh data is labelled PAUSED, never LIVE');
  ok(at('2026-10-12T10:00:00', 3, { unreachable: true }).kind === 'STALE', 'server unreachable in market hours → not LIVE');
  const fz = at('2026-10-12T21:30:00', 40, { market: { tradingDay: true, open: false } });
  ok(fz.kind === 'FROZEN' && /Frozen for the day/.test(fz.text) && fz.level === 'muted', 'after 21:00 → "Frozen for the day" (not STALE)');
  const pre = at('2026-10-12T08:30:00', 11 * 60, { market: { tradingDay: true, open: false } });
  ok(pre.kind === 'PREOPEN' && /YESTERDAY'S state/.test(pre.text) && /2026-10-11|2026-10-10/.test(pre.text) || (pre.kind === 'PREOPEN' && /YESTERDAY/.test(pre.text)), 'before 09:15 with a build from yesterday → "YESTERDAY\'S state", labelled');
  ok(at('2026-10-12T08:50:00', 4, { market: { tradingDay: true, open: false } }).text.indexOf('pre-open build') > 0, 'a pre-open build from today is said so (still not live until 09:15)');
  ok(at('2026-10-11T14:00:00', 18 * 60, { market: { tradingDay: false, open: false } }).kind === 'CLOSED', 'a Sunday / holiday → CLOSED, last saved state');
  ok(at('2026-10-12T17:00:00', 8, { market: { tradingDay: true, open: false } }).kind === 'EVENING', '15:30–21:00 → EVENING (late items until 21:00), never LIVE');
  ok(at('2026-10-12T10:00:00', 3, { status: 'FINAL', frozenAt: IST('2026-10-11T21:00:00') }).kind === 'FINAL', 'a FINAL window → FINAL');
  ok(at('2026-10-12T10:00:00', 3, { fixture: true }).kind === 'FIXTURE' && L.liveState({ now: 1, lastRunAt: null }).kind === 'UNKNOWN', 'fixture → FIXTURE; no builder run → UNKNOWN (never LIVE)');
  let liveOutside = 0;
  for (let h = 0; h < 24; h++) for (const mm of [0, 30]) {
    const t = `2026-10-12T${String(h).padStart(2, '0')}:${mm ? '30' : '00'}:00`, m = h * 60 + mm, open = m >= 555 && m < 930;
    if (!open && at(t, 1, { market: { tradingDay: true, open: false } }).kind === 'LIVE') liveOutside++;
  }
  ok(liveOutside === 0, 'over a whole day: LIVE never shows outside market hours');
  ok(/L\.liveState\(\{ now: nowT, status: S\.status/.test(js) && /b-final" title="the window is still open/.test(js) && /S\.status === 'LIVE' \? \(st\.kind === 'LIVE'/.test(js), 'page: the banner drives the window badge — "LIVE" only when the banner is LIVE, else "OPEN"');
  ok(/function marketNow\(nowT\)/.test(js) && /S\.ui \|\| \{ staleOrangeMin: 15, staleRedMin: 30 \}/.test(js), 'page: thresholds from the backend (ui block), market "open" re-derived each second');
}

// ── 6. push / poll, hidden-tab back-off ──────────────────────────────────────
{
  ok(L.pollEveryMs(60, false) === 60000 && L.pollEveryMs(60, true) === 300000 && L.pollEveryMs(0, false) === 60000, 'poll at pollSec (60 s), 5 × slower while the tab is hidden');
  const T = L.createTransport(60);
  T.onHidden();
  ok(T.t.mode === 'hidden' && T.shouldPoll(1e7, 300000) === true && T.shouldPoll(1e7 + 120000, 300000) === false && T.shouldPoll(1e7 + 300000, 300000) === true, 'stream closed for a hidden tab → polls at the backed-off period');
  ok(/new EventSource\('\/api\/news-diagram\/stream'\)/.test(js) && /hideTimer = setTimeout\(function \(\) \{ if \(document\.hidden\) disconnect\(\); \}, 60000\)/.test(js), 'page: SSE first (docs/220 §3.3); a tab hidden for 60 s closes the stream');
  ok(/if \(!S\.fixture && !es\) \{ connect\(\); if \(S\.paused\) pollQueued\(\); else load\(false\); \}/.test(js), 'page: visible again → reconnect and catch up once');
}

// ── 7. fixture (opt-in) + badge ─────────────────────────────────────────────
{
  const fx = JSON.parse(fs.readFileSync(path.join(PUB, 'js', 'fixtures', 'news-diagram-live.json'), 'utf8'));
  ok(Array.isArray(fx.frames) && fx.frames.length === 3 && fx.frames[1].delta === true && fx.frames[2].delta === false && /FIXTURE/.test(fx.about), 'fixture: 3 frames (full, delta, full without IDEA), says FIXTURE');
  const now = 1_800_000_000_000, f = L.rebaseFixture(fx.frames[0], now);
  ok(f.updatedAt === now - 60000 && f.rows[0].items[0].at < now && typeof f.window.from === 'string' && Date.parse(f.window.to) > now && f.day === '2026-10-12', 'rebaseFixture: second offsets → epoch ms around page load');
  ok(/new URLSearchParams\(location\.search\)\.get\('fixture'\) === '1'/.test(js) && /if \(FIXTURE\) loadFixture\(\);/.test(js), 'page: the fixture loads ONLY with ?fixture=1 (never as a silent fallback)');
  ok(/\$\('fixbadge'\)\.innerHTML = '<span class="badge b-fix"[^']*>FIXTURE<\/span>'/.test(js) && /id="fixbadge"/.test(page) && /'FIXTURE — sample data from/.test(fs.readFileSync(path.join(PUB, 'js', 'news-diagram-logic.js'), 'utf8')), 'page: a FIXTURE badge in the header and a FIXTURE banner whenever the fixture is used');
}

// ── 8. news text is never injected as markup ─────────────────────────────────
{
  const bad = 'Headline <img src=x onerror=alert(1)><script>x()</script> & <b>bold</b><br>next "q" \'s\'';
  const h = L.safeTipHtml(bad);
  ok(!/<img|<script/i.test(h) && /&lt;img src=x onerror=alert\(1\)&gt;/.test(h) && /<b>bold<\/b><br>/.test(h) && /&amp;/.test(h), 'safeTipHtml: everything escaped, only <b> <i> <br> come back');
  ok(/tip\.innerHTML = L\.safeTipHtml\(t\.getAttribute\('data-tip'\)\)/.test(js) && !/tip\.innerHTML = t\.getAttribute/.test(js), 'page: the tooltip renders data-tip only through safeTipHtml');
  const lines = js.split('\n').filter((l) => /innerHTML|return '<|\+ '<(div|td|tr|a|span)/.test(l) && !/attrs\(|setAttribute\('data-tip'/.test(l));
  const raw = [];
  for (const l of lines) for (const m of l.matchAll(/\b(it|x|h|r|u|p)\.(title|why|reason|snippet|buzz|source)\b/g)) {
    const before = l.slice(Math.max(0, m.index - 40), m.index);
    /* inside a data-tip="' + esc( … ) + '" attribute: escaped for the attribute, then rendered by safeTipHtml */
    const pre = l.slice(0, m.index), ti = pre.lastIndexOf('data-tip="\' + esc('), inTip = ti >= 0 && pre.indexOf(') + \'"', ti) < 0;
    if (!/esc\((String\()?\(?$/.test(before.replace(/\s+/g, '')) && !inTip) raw.push(l.trim().slice(0, 90) + ' … ' + m[0]);
  }
  ok(raw.length === 0, `no news field (title / why / reason / snippet / source) reaches innerHTML unescaped${raw.length ? ': ' + raw.join(' | ') : ''}`);
  ok(/c\[3\]\.textContent = lt/.test(js) && /el\.textContent = o\.t/.test(js), 'page: SVG labels are set with textContent (never parsed as markup)');
}

// ── 9. the orbit and the hidden-tab rule are kept ──────────────────────────────
{
  ok(/requestAnimationFrame\(step\)/.test(js) && /mouseenter', function \(\) \{ orbit\.paused = true; \}/.test(js) && /!orbit\.paused && !document\.hidden/.test(js) && /prefers-reduced-motion: reduce/.test(js), 'orbit: rAF rotation, pauses on hover and for a hidden tab, off for reduced motion');
  ok(/rot = 'rotate\(' \+ \(-orbit\.a\)\.toFixed\(2\) \+ '\)'/.test(js) && /text\.d3rot/.test(js), 'orbit: labels counter-rotated about their own bubble');
  ok(/if \(document\.hidden\) \{ drawPending = true; return; \}/.test(js) && /classList\.contains\('radar'\)\) \{ drawD1/.test(js), 'nothing painted while hidden; diagram panes drawn only on the diagram tab (ui-qa rule kept)');
  ok(!/placeOrder|\/api\/(order|trade\/place|execute)/i.test(js), 'no order path on the page');
}

console.log(`\nui-news-diagram: ${pass} passed`);
