/**
 * ui-calls — T152 "Dhan calls today" card on /home.html (docs/233-UI-FOLLOWUPS.md "T152 Dhan calls card").
 * Run: node test/ui-calls.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/home-calls.js in node, fed the real /api/api-calls/today body of 2026-10-13 07:34 IST
 *   (test/fixtures/ui-calls-2026-10-13.json, S1 T158 api-calls.js, docs/248) and hand-made variants:
 *   counts as sent, caps per source, RED at a cap / on refusals / at the tool limit, AMBER bot over limit
 *   (count only), missing file never 0, 404 → "call counter unavailable", null → "—", escaping.
 * Source half: home.html loads the module, has the card, calls the read-only GET, and its catch is not silent.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const C = require(path.join(PUB, 'js', 'home-calls.js'));
const page = fs.readFileSync(path.join(PUB, 'home.html'), 'utf8');
const LIVE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-calls-2026-10-13.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const NOW = Date.parse('2026-10-13T02:04:00Z');   // 07:34 IST, 13 Oct

console.log('ui-calls (T152: counter numbers, caps, red/amber states, missing file, 404, null, escaping, page wiring)');

// ── formatting ──
{
  ok(C.n0(36000) === '36,000' && C.n0(1720) === '1,720' && C.n0(0) === '0', 'n0 groups thousands, a real 0 stays 0');
  ok(C.n0(null) === '—' && C.n0(undefined) === '—' && C.n0('') === '—', 'null / missing → "—"');
  ok(C.pctText(4.3) === '4.3%' && C.pctText(null) === '—', 'pct one decimal, null → "—"');
  ok(C.istDay(NOW) === '2026-10-13' && C.istDay(Date.parse('2026-10-12T19:00:00Z')) === '2026-10-13', 'IST day rolls at 18:30 UTC');
}

// ── live body ──
{
  ok(LIVE.ok === true && LIVE.exists === true && LIVE.bySource && LIVE.caps, 'fixture is the real counter shape (ok, exists, bySource, caps)');
  const st = C.state(LIVE, NOW);
  ok(st.label === 'OK' && st.cls === 'ok', 'live 07:34: total ' + LIVE.total + ' of ' + LIVE.limit + ' → OK');
  const rs = C.rows(LIVE);
  ok(rs[0].source === 'bot' && rs[0].used === LIVE.bySource.bot && rs[0].capText === 'count only', 'bot row: used as sent, cap "count only" (enforceBot false)');
  const s3 = rs.find((r) => r.source === 's3');
  ok(s3 && s3.cap === 15000 && s3.used === null, 's3 row from caps even with no calls yet: cap 15,000, used null (shown "—", not 0)');
  const h = C.html(LIVE, NOW);
  ok(h.indexOf('1,720') >= 0 || h.indexOf(C.n0(LIVE.total)) >= 0, 'body shows the day total as sent');
  ok(h.indexOf('36,000') >= 0 && h.indexOf(C.n0(LIVE.remainingForTools)) >= 0, 'body shows tool stop 36,000 and what is left');
  ok(h.indexOf('16:00–08:00 IST') >= 0, 'S3 row carries its Dhan window');
  ok(/COUNT_ONLY: counted, never refused/.test(h), 'bot count-only is said plainly');
  ok(!/25,000/.test(h), 'no S1 25,000 share is invented (the counter does not send one)');
  ok(/counter updated \d\d:\d\d IST/.test(C.foot(LIVE, (t) => new Date(t + 19800e3).toISOString().slice(11, 16))), 'foot shows the counter update time');
}

// ── red / amber states ──
{
  const a = clone(LIVE); a.bySource.s3 = 15000;
  ok(C.state(a, NOW).label === 'CAP HIT' && C.state(a, NOW).cls === 'bad', 's3 at 15,000 → CAP HIT red');
  ok(/ac-bad/.test(C.html(a, NOW)), 'the s3 row is painted red');
  const b = clone(LIVE); b.bySource.s3 = 12500;
  ok(C.state(b, NOW).label === 'NEAR' && C.state(b, NOW).cls === 'warn', 's3 at 83% of its cap → NEAR amber');
  const c = clone(LIVE); c.refused = { total: 3, bySource: { phase4: 3 }, byCode: { DAY_LIMIT: 3 } };
  const sc = C.state(c, NOW);
  ok(sc.label === 'REFUSED' && sc.cls === 'bad' && /DAY_LIMIT 3/.test(sc.text), 'refusals → REFUSED red with the code');
  ok(/Phase 4 \(S1\)/.test(C.html(c, NOW)), 'a source seen only in refusals still gets a row');
  const d = clone(LIVE); d.total = 36000;
  ok(C.state(d, NOW).label === 'TOOLS STOPPED', 'total at toolLimit → TOOLS STOPPED red');
  const e = clone(LIVE); e.total = 41000; e.toolLimit = 50000;
  ok(C.state(e, NOW).label === 'OVER LIMIT' && C.state(e, NOW).cls === 'warn', 'bot over the day limit with enforceBot false → OVER LIMIT amber (counted, not stopped)');
  const f = clone(LIVE); f.day = '2026-10-12';
  ok(C.state(f, NOW).label === 'OLD DAY', "yesterday's file → OLD DAY, never shown as today");
}

// ── missing / unavailable ──
{
  const m = { ok: true, day: '2026-10-13', exists: false };
  ok(C.state(m, NOW).label === 'NO FILE' && /not created yet/.test(C.html(m, NOW)) && !/>0</.test(C.html(m, NOW)), 'missing file → "not created yet", never 0');
  ok(C.html(null, NOW).indexOf(C.UNAVAILABLE) >= 0 && C.badge(null, NOW).indexOf('UNAVAILABLE') >= 0, '404 / network → "call counter unavailable"');
  ok(C.html({ ok: false, error: 'boom' }, NOW).indexOf(C.UNAVAILABLE) >= 0, 'ok:false → unavailable');
  const n = clone(LIVE); n.total = null; n.pctUsed = null;
  const hn = C.html(n, NOW);
  ok(/Day total<\/span><span class="v big">—/.test(hn) && !/class="meter/.test(hn), 'null total → "—" and no meter');
}

// ── escaping ──
{
  const x = clone(LIVE); x.bySource['<img onerror=1>'] = 5; x.botMode = '<b>';
  const hx = C.html(x, NOW);
  ok(hx.indexOf('<img') < 0 && hx.indexOf('&lt;img') >= 0 && hx.indexOf('&lt;b&gt;') >= 0, 'unknown source names and modes are escaped');
}

// ── page wiring ──
{
  ok(/<script src="\/js\/home-calls\.js/.test(page), 'home.html loads home-calls.js');
  ok(/id="cCalls"/.test(page) && /id="calls"/.test(page) && /id="bCalls"/.test(page), 'home.html has the Dhan calls card');
  ok(/fetch\('\/api\/api-calls\/today', \{ cache: 'no-store' \}\)/.test(page), 'card reads GET /api/api-calls/today');
  ok(/agCatch\('home\.calls'/.test(page), 'card catch is reported (agCatch), not silent');
  ok(/loadCalls\(\)/.test(page.split('function loadAll')[1] || ''), 'loadAll refreshes the card');
  const js = fs.readFileSync(path.join(PUB, 'js', 'home-calls.js'), 'utf8');
  ok(!/method\s*:\s*['"](POST|PUT|DELETE)/i.test(js + page.split('function loadCalls')[1].split('function loadBooks')[0]), 'no write request from the card');
}

// T188 (headless 18:4x after the 18:17 restart: home 30 px wider than 1366 — the Cap cell "count only" was nowrap)
ok(/\.ac-t \.num\{[^}]*white-space:normal/.test(page) && !/\.ac-t \.num\{[^}]*nowrap/.test(page), 'calls table: Cap text may wrap (no 30 px sideways scroll at 1366)');
ok(/#cPaper \.kv>span:not\(\.v\)\{min-width:0/.test(page), 'Paper card: labels / notes wrap, the value column is never squeezed (no overlap at 1280)');

console.log(`\nui-calls: ${pass} passed`);
