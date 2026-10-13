/**
 * ui-phase2 — T145 Phase 2 data check card on /data-panel.html (docs/233-UI-FOLLOWUPS.md §T145).
 * Run: node test/ui-phase2.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/phase2-panel.js in node, fed the REAL answers of S1's phase2-verify.mount.js
 *   (test/fixtures/ui-phase2-2026-10-13.json, sampled read only on a stub app 2026-10-13 19:3x — the route was
 *   not live yet): FAIL red with every failing number, null verdict never OK, null flag → "—", day with no report →
 *   backend why, 404 → "not on this server yet", error → unavailable, escaping.
 * Source half: data-panel.html loads the module, GET only (0 POST), its catch goes through agCatch,
 *   no inner scrollbar rule in the card CSS, no Telegram.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const P2 = require(path.join(PUB, 'js', 'phase2-panel.js'));
const F = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-phase2-2026-10-13.json'), 'utf8'));
const page = fs.readFileSync(path.join(PUB, 'data-panel.html'), 'utf8');
const mod = fs.readFileSync(path.join(PUB, 'js', 'phase2-panel.js'), 'utf8');
const clone = (o) => JSON.parse(JSON.stringify(o));

console.log('ui-phase2 (T145: verdict as sent, FAIL numbers, null "—", why, 404, error, day picker, 0 POST)');

// ── fixture is the real mount shape ──
{
  ok(F.newest.status === 200 && F.newest.body.ok === true && F.newest.body.info === 'INFO_ONLY', 'newest answer: ok + INFO_ONLY');
  ok(F.newest.body.day === '2026-10-13' && F.newest.body.days.includes('2026-10-12'), 'days[] lists 10-13 and 10-12');
  ok(F.newest.body.reports[0].verdict === 'FAIL' && Array.isArray(F.newest.body.reports[0].summary), 'today ws-bars report = FAIL with summary rows');
  ok(F.empty.body.reports.length === 0 && /no Phase 2 verify report/.test(F.empty.body.why), 'empty day: reports [] + why');
  ok(F.bad.status === 400, 'bad day = 400');
}

// ── FAIL shown red with the failing numbers, never summarised as OK ──
{
  const h = P2.html(F.newest.body);
  ok(h.includes('pill high">FAIL') && !/pill ok">PASS/.test(h), 'FAIL chip red, no PASS chip');
  ok(h.includes('30.96') === false && h.includes('31.0 %'), 'OHLC 30.96 % shown as 31.0 %');
  ok(h.includes('72.7 %') && h.includes('6.8 %'), 'volume 72.7 % and missing 6.8 % shown');
  const f = P2.failures(F.newest.body.reports[0]);
  ok(f.length === 5, 'failing checks listed: 1m C1/C2/C3 + 5m C1/C2 = 5 (got ' + f.length + ')');
  ok(f[0].includes('needs ≥ 99 %') && f.some((x) => x.includes('missing minutes 6.8 % (needs ≤ 1 %)')), 'each failure names its number and the pass bar');
  ok(h.includes('Failing checks (5)'), 'failure count in the card');
  ok(h.includes('Dhan calls: 42') && h.includes('legs: 42') && h.includes('Bars: ws-trades'), 'Dhan calls, legs, bars type as sent');
  ok(/written 2026-10-13 19:07 IST/.test(h), 'file time in IST');
  ok(h.includes('class="n dn">31.0 % ✗'), 'failing cell red with ✗');
}

// ── null verdict never reads as OK; null flags "—" ──
{
  const h = P2.html(F.d1012.body);
  ok(h.includes('NO VERDICT') && h.includes('nothing here means OK'), '10-12 "all" report: verdict null → NO VERDICT + not-OK note');
  ok(h.includes('pill ok">PASS'), '10-12 ema-cross-ws PASS shown as sent');
  const idx = F.d1012.body.reports.find((r) => r.kind === 'all').summary.find((s) => s.C2 == null);
  ok(idx && idx.volPct === null, 'fixture has a row with C2 null (index options: no volume)');
  ok(h.includes('title="not measured in this report">—'), 'null C2 cell → "—", never 0');
  ok(h.includes('No per-source table in this report'), 'report without summary says so');
}

// ── empty day, 404, error, odd verdict, escaping ──
{
  ok(P2.html(F.empty.body).includes('no Phase 2 verify report for 2026-10-11'), 'empty day shows the backend why');
  ok(/not on this server yet/.test(P2.html({ ok: false, status: 404, error: 'x' })), '404 → not on this server yet');
  ok(P2.html(null).includes(P2.UNAVAILABLE) && P2.html({ ok: false, error: '<b>x</b>' }).includes('&lt;b&gt;x'), 'error → unavailable, escaped');
  const b = clone(F.newest.body); b.reports[0].verdict = null; b.reports[0].error = 'unreadable: <script>';
  const h = P2.html(b);
  ok(h.includes('NO VERDICT') && h.includes('unreadable: &lt;script&gt;') && !h.includes('<script>'), 'torn file: NO VERDICT + escaped error');
  const c = clone(F.newest.body); c.reports[0].summary[0].name = '<img src=x onerror=1>';
  ok(!P2.html(c).includes('<img'), 'summary name escaped');
  ok(P2.verdictChip('WEIRD').includes('pill mid">WEIRD'), 'unknown verdict shown as sent (amber), not as PASS');
  ok(P2.dayOptions(F.newest.body, '2026-10-12').includes('value="2026-10-12" selected'), 'day picker marks the picked day');
}

// ── source half ──
{
  ok(/<script src="\/js\/phase2-panel\.js(\?v=\w+)?"><\/script>/.test(page), 'data-panel.html loads phase2-panel.js');
  const blk = page.split('T145: Phase 2 data check')[1] || '';
  ok(blk.includes("fetch('/api/phase2/verify'") && !/method\s*:/.test(blk), 'GET only (no method / POST)');
  ok(blk.includes("agCatch('data-panel.phase2'"), 'catch goes through agCatch');
  ok(blk.includes('my !== seq'), 'stale reply dropped when a newer day was picked');
  const css = page.split('/* T145')[1].split('</style>')[0];
  ok(!/overflow(-y)?\s*:\s*(auto|scroll)/.test(css) && !/max-height/.test(css), 'card CSS has no inner scroll / max-height');
  ok(!/telegram/i.test(mod) && !/telegram/i.test(blk), 'no Telegram');
  ok(!/fetch\(/.test(mod), 'module is pure (no fetch)');
}

console.log(`\nui-phase2: ${pass} passed`);
