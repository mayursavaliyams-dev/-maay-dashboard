/**
 * ui-feed-health — T139 Feed health card on /data-panel.html (docs/233-UI-FOLLOWUPS.md "T139 Feed health card").
 * Run: node test/ui-feed-health.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/feed-index-chains.js in node, fed REAL trimmed payloads
 *   (test/fixtures/ui-live-2026-10-13/feed-index-chains.json + data-quality-status.json, captured 00:25 IST, market closed):
 *   STALE strictly > 15 s (or the backend's own threshold), outages today + reasons as sent and escaped,
 *   coverage %, null → "—", endpoint error → "feed health unavailable", market closed → last state with its time.
 * Source half: data-panel.html loads the module, uses GET only (0 POST), its catch is not silent (agCatch),
 *   no inner scrollbar rule in the card CSS, no Telegram.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const FX = path.join(__dirname, 'fixtures', 'ui-live-2026-10-13');
const FI = require(path.join(PUB, 'js', 'feed-index-chains.js'));
const J = JSON.parse(fs.readFileSync(path.join(FX, 'feed-index-chains.json'), 'utf8'));
const DQ = JSON.parse(fs.readFileSync(path.join(FX, 'data-quality-status.json'), 'utf8'));
const page = fs.readFileSync(path.join(PUB, 'data-panel.html'), 'utf8');
const mod = fs.readFileSync(path.join(PUB, 'js', 'feed-index-chains.js'), 'utf8');
const clone = (o) => JSON.parse(JSON.stringify(o));

console.log('ui-feed-health (T139: stale, outages, coverage, null, unavailable, closed, 0 POST)');

// ── real fixture shape ──
{
  ok(J.ok === true && J.observed && J.connector && J.candleCoverage && J.wsOptions, 'fixture is the real /api/feed/index-chains shape');
  ok(Array.isArray(DQ.feed.pastOutages) && DQ.feed.pastOutages.length === 2, 'fixture carries the 2 real outages from /api/data-quality/status');
}

// ── STALE > 15 s ──
{
  ok(FI.staleAfter(J).sec === 15 && /default/.test(FI.staleAfter(J).from), 'no backend threshold in the payload → 15 s default');
  ok(FI.staleAfter({ staleAfterSec: 20 }).sec === 20 && FI.staleAfter({ staleAfterSec: 20 }).from === 'backend', 'backend staleAfterSec wins');
  ok(FI.staleAfter({ thresholds: { staleSec: 9 } }).sec === 9, 'backend thresholds.staleSec wins');
  ok(FI.staleState(15, 15) === 'FRESH', '15.0 s is not stale (strictly greater)');
  ok(FI.staleState(15.1, 15) === 'STALE', '15.1 s is STALE');
  ok(FI.staleState(null, 15) === null, 'no age → no verdict');
  ok(FI.ageOf(J, 'NIFTY') === J.observed.NIFTY.ageSec, 'age = observed (feed monitor) ageSec');
  const noObs = clone(J); delete noObs.observed.SENSEX;
  ok(FI.ageOf(noObs, 'SENSEX') === J.connector.SENSEX.ageSec, 'observed missing → connector ageSec');
  const h = FI.html(J, DQ, { now: J.at, marketOpen: true });
  const card = (html, inst) => html.split('data-inst="' + inst + '"')[1].split('data-inst=')[0];
  ok(J.observed.SENSEX.ageSec > 15 && /pill high[^>]*>STALE</.test(card(h, 'SENSEX')), 'market open + real SENSEX age ' + J.observed.SENSEX.ageSec + ' s → STALE');
  ok(J.observed.BANKNIFTY.ageSec > 15 && /pill high[^>]*>STALE</.test(card(h, 'BANKNIFTY')), 'real BANKNIFTY age ' + J.observed.BANKNIFTY.ageSec + ' s → STALE');
  ok(J.observed.NIFTY.ageSec <= 15 && /pill ok">FRESH</.test(card(h, 'NIFTY')), 'real NIFTY age ' + J.observed.NIFTY.ageSec + ' s → FRESH');
  const thr = clone(J); thr.staleAfterSec = 30;
  ok(/pill ok">FRESH</.test(card(FI.html(thr, DQ, { now: J.at, marketOpen: true }), 'SENSEX')), 'backend threshold 30 s → SENSEX 23 s is FRESH');
}

// ── market closed: last state with its time, never live ──
{
  const h = FI.html(J, DQ, { now: J.at, marketOpen: false });
  ok(/MARKET CLOSED/.test(h) && /last state as of \d\d:\d\d:\d\d IST, 2026-10-13 — not live/.test(h), 'closed → banner with the payload time, "not live"');
  ok(!/>FRESH</.test(h) && !/>STALE</.test(h) && /LAST \d\d:\d\d/.test(h), 'closed → per index "LAST HH:MM", no FRESH / STALE verdict');
  ok(!/\bLIVE\b/.test(h), 'closed → the word LIVE never appears');
}

// ── outages today + reasons exactly as sent, escaped ──
{
  const list = FI.outagesToday(DQ, J.at);
  ok(list.length === 2, 'both real outages (00:13 and 00:18 IST, 13 Oct) count as today');
  ok(FI.outagesToday(DQ, Date.parse('2026-10-14T05:00:00Z')).length === 0, 'another IST day → 0 outages');
  const h = FI.html(J, DQ, { now: J.at, marketOpen: false });
  ok(/Outages today: <span class="fh-n">2<\/span>/.test(h), 'count shown');
  ok(h.includes(FI.esc(DQ.feed.pastOutages[0].reason)) && h.includes(FI.esc(DQ.feed.pastOutages[1].reason)), 'each reason shown exactly as sent (escaped only)');
  ok(h.indexOf('00:18:36') < h.indexOf('00:13:57'), 'newest outage first');
  ok(/last 20 since it started/.test(h), 'says the list is a floor (backend keeps 20)');
  const evil = clone(DQ); evil.feed.pastOutages[0].reason = '<img src=x onerror=alert(1)>"\'&';
  const e = FI.html(J, evil, { now: J.at, marketOpen: false });
  ok(!e.includes('<img') && e.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'), 'a hostile reason is escaped');
  const open = clone(DQ); open.feed.openOutage = { from: '2026-10-12T18:55:00.000Z', fromMs: Date.parse('2026-10-12T18:55:00.000Z'), to: null, durationMs: null, reason: 'no successful poll for 31000 ms' };
  const oh = FI.html(J, open, { now: J.at, marketOpen: true });
  ok(/fh-n">3</.test(oh) && /–open · still open/.test(oh), 'an open outage is counted and marked "still open"');
  const many = clone(DQ); for (let i = 0; i < 6; i++) many.feed.pastOutages.push({ ...DQ.feed.pastOutages[0], fromMs: DQ.feed.pastOutages[0].fromMs - (i + 1) * 60e3 });
  ok(/<details class="fh-more"><summary>3 older<\/summary>/.test(FI.html(J, many, { now: J.at })), 'beyond 5 → the rest in a collapsed <details> (page flow, no inner scroll)');
  ok(/outage list unavailable/.test(FI.html(J, { ok: false, error: 'x' }, { now: J.at })), 'outage source error → "outage list unavailable", the chains still render');
}

// ── coverage % ──
{
  ok(FI.coverageText({ minutesWithBar: 312, minutesElapsed: 375, pct: 83.2 }) === '312 of 375 min (83.2%)', 'coverage "312 of 375 min (83.2%)"');
  const c = clone(J); c.candleCoverage.SENSEX = { ...c.candleCoverage.SENSEX, minutesWithBar: 104, minutesElapsed: 375, pct: 27.7, maxGapMin: 18 };
  const h = FI.html(c, DQ, { now: J.at, marketOpen: true }).split('data-inst="SENSEX"')[1];
  ok(h.includes('104 of 375 min (27.7%)') && h.includes('18 min'), 'SENSEX coverage + longest gap rendered');
}

// ── null → "—" ──
{
  ok(FI.coverageText(J.candleCoverage.NIFTY) === '—', 'real after-midnight coverage pct null → "—" (never 0%)');
  ok(FI.coverageText(null) === '—' && FI.secText(null) === '—', 'missing coverage / age → "—"');
  const n = clone(J); n.observed.NIFTY = { lastChainAt: null, ageSec: null, arrivals: null }; n.connector.NIFTY = null;
  const h = FI.html(n, DQ, { now: J.at, marketOpen: true }).split('data-inst="NIFTY"')[1].split('data-inst=')[0];
  ok(/fh-age">—</.test(h) && /pill info">—</.test(h) && !/STALE|FRESH/.test(h), 'null age → "—", no verdict');
  ok(/WS options by segment \(2026-10-13\): — no option contract/.test(FI.html(J, DQ, { now: J.at })), 'real empty bySegment → "—" with the reason, never 0');
  const w = clone(J); w.wsOptions.bySegment = [{ segment: 'NSE_FNO', src: 'dhan', bars: 'ws-trades', contracts: 120, withTrades: 97, tradedMinutes: 4100, untradedMinutes: 30 }];
  ok(/<b>NSE_FNO<\/b> <i class="mut">dhan<\/i> <i class="mut">ws-trades<\/i> 97 of 120 traded/.test(FI.html(w, DQ, { now: J.at })), 'a WS segment row: traded of contracts (no chip helper → the raw bars field)');
  // T141: with the chip helper loaded, the payload's own bars field becomes the chip
  require(path.join(PUB, 'js', 'bars-chip.js'));
  const withChip = FI.html(w, DQ, { now: J.at });
  ok(/bars-chip--sampled/.test(withChip) && /bars-chip--ws/.test(withChip) && /97 of 120 traded/.test(withChip), 'BarsChip loaded → SAMPLED chip on coverage (bars:sampled), WS chip on the segment (bars:ws-trades)');
  delete global.BarsChip;
}

// ── endpoint error → "feed health unavailable" ──
{
  ok(FI.html(null, DQ, {}).includes('feed health unavailable'), 'null body → "feed health unavailable"');
  const e = FI.html({ ok: false, error: '"><script>x</script>' }, DQ, {});
  ok(e.includes('feed health unavailable') && !e.includes('<script>') && !/\d\d:\d\d:\d\d/.test(e), 'ok:false → the text, escaped error tooltip, no time');
}

// ── T171: per-index outagesToday (S1 index-outages.js view, MAILBOX 11:14) ──
{
  const { IndexOutages } = require(path.join(__dirname, '..', 'index-outages.js'));   // S1 module, read only: the real view shape
  const T = (hms) => Date.parse('2026-10-13T' + hms + '+05:30');
  let now = T('11:20:00');
  const io = new IndexOutages({ now: () => now, keep: 3, causeOf: (i) => (i === 'SENSEX' ? 'lane busy <b>' : null) });
  io.note('NIFTY', T('09:14:50'));
  [['09:30:00', '09:30:40'], ['10:00:00', '10:01:00'], ['10:30:00', '10:30:20'], ['11:00:00', '11:00:30']].forEach(([a, b]) => { io.note('NIFTY', T(a)); io.note('NIFTY', T(b)); });
  io.note('NIFTY', T('11:19:55'));
  io.note('SENSEX', T('11:18:00'));                                                     // stale now → open, not counted
  const view = io.view(now);
  const j = clone(J); j.at = now; j.outagesToday = view;

  ok(FI.perIndex(J) === null && !/Outages today, per index/.test(FI.html(J, DQ, { now: J.at })), 'no outagesToday (running bot) → card exactly as before, feed-wide list');
  ok(FI.perIndex(j) === view && view.byIndex.NIFTY.count > 3 && view.byIndex.NIFTY.truncated === true, 'real S1 view: NIFTY count ' + view.byIndex.NIFTY.count + ' exact, rows truncated to 3');
  const h = FI.html(j, DQ, { now, marketOpen: true });
  const card = (inst) => h.split('data-inst="' + inst + '"')[1].split('data-inst=')[0];
  ok(new RegExp('Outages today</span><b class="fh-pic"[^>]*>' + view.byIndex.NIFTY.count + '<').test(card('NIFTY')), 'NIFTY card: exact count as sent');
  ok(/fh-pic" title="[^"]*stale now since 11:18:15 IST, not counted yet[^"]*">0 · STALE NOW</.test(card('SENSEX')), 'SENSEX card: open outage = short "0 · STALE NOW", since (arrival + 15 s) in the tooltip, not added to the count');
  ok(/fh-pic[^>]*>—</.test(card('BANKNIFTY')), 'BANKNIFTY never arrived (absent) → "—", never 0');
  const sec = h.split('Outages today, per index')[1];
  const ni = sec.split('data-pi="NIFTY"')[1].split('data-pi=')[0];
  ok(/newest 3 kept of \d+/.test(ni), 'truncated → "newest 3 kept of N"');
  ok(ni.indexOf('11:00:45') > 0 && ni.indexOf('11:00:45') < ni.indexOf('11:00:15') && ni.indexOf('11:00:15') < ni.indexOf('10:30:35'), 'rows newest first (backend sends oldest-first)');
  ok(ni.includes('no chain for 30 s') && /11:00:15–11:00:30 · 15 s<\/span> <i class="mut">\(gap 30 s\)/.test(ni), 'row: from–to · duration (gap) + reason as sent');
  const sx = sec.split('data-pi="SENSEX"')[1].split('data-pi=')[0];
  ok(/STALE NOW/.test(sx) && sx.includes('lane busy &lt;b&gt;') && !sx.includes('lane busy <b>'), 'open reason shown as sent, escaped');
  ok(/data-pi="BANKNIFTY"><b>BANKNIFTY<\/b>: — /.test(sec), 'absent index in the section → "—" + why');
  ok(/outages earlier today are not measured \(not 0\)/.test(sec) && sec.includes(FI.esc(view.rule)) && sec.includes('09:15–15:30 IST'), 'says counting start, rule and session as sent');
  ok(/<details class="fh-more fh-fw"><summary>Feed-wide outage list/.test(h) && /Feed-wide outages: <span class="fh-n">/.test(h), 'feed-wide list folds into a <details> (page flow, no inner scroll)');
  ok(FI.staleAfter({ outagesToday: { staleSec: 20 } }).sec === 20, 'outagesToday.staleSec is a backend threshold');
  const other = clone(j); other.outagesToday.day = '2026-10-12';
  ok(/counter day 2026-10-12, not 2026-10-13/.test(FI.html(other, DQ, { now, marketOpen: true })), 'counter for another day → said, not mixed in silently');
  const bad = clone(j); bad.outagesToday = { day: '2026-10-13' };
  ok(FI.perIndex(bad) === null && !/per index/.test(FI.html(bad, DQ, { now })), 'malformed outagesToday (no byIndex) → old card, no crash');
}

// ── page wiring: GET only, agCatch, no inner scroll, no Telegram ──
{
  ok(/<script src="\/js\/feed-index-chains\.js[^"]*"><\/script>/.test(page) && page.includes('id="feedIdx"'), 'data-panel.html loads the module and has the card slot');
  ok(page.includes("'/api/feed/index-chains'") && page.includes("'/api/data-quality/status'"), 'reads the two GET routes');
  ok(!/method\s*:\s*['"]POST/i.test(page) && !/method\s*:\s*['"]POST/i.test(mod) && !/\bPOST\b/.test(page.split('T139')[1] || ''), '0 POST');
  ok(page.includes("note('data-panel.feedIdx', e)") && page.includes("note('data-panel.feedOutages', e)") && /function note\(tag, e\) \{ if \(window\.agCatch\) window\.agCatch\(tag, e\)/.test(page), 'both catches go through agCatch (not silent)');
  const css = (page.match(/\/\* T139[\s\S]*?<\/style>/) || [''])[0];
  ok(css && !/overflow(-[xy])?\s*:\s*(auto|scroll)/.test(css) && !/max-height/.test(css), 'card CSS has no inner scroll / max-height');
  ok(!/telegram/i.test(mod) && !/telegram/i.test(css), 'Telegram never rendered');
}

console.log(`\nui-feed-health: ${pass} passed`);
