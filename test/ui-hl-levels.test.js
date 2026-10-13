/**
 * ui-hl-levels — T146 High-Low drawer: "levels as of <bhav day>" + the missing[] reasons (docs/233 §T146).
 * Run: node test/ui-hl-levels.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/autochart-pack.js hlLevels / hlLevelsText in node, fed the real /api/highlow/zones?symbol=RELIANCE
 *   body of 2026-10-13 07:4x IST (test/fixtures/ui-hl-levels-2026-10-13.json, S1 T43 + T131 bhav catch-up) and variants:
 *   as-of day from sources.daily.previousSession, every null level with its payload reason (grouped), a null level with
 *   no reason → "no reason sent" (never hidden), price levels never turned into "—", ok:false → nothing.
 * Source half: the shared drawer (ui-chart.js) puts that text in the High-Low foot, escaped.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const PK = require(path.join(PUB, 'js', 'autochart-pack.js'));
const chart = fs.readFileSync(path.join(PUB, 'js', 'ui-chart.js'), 'utf8');
const LIVE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-hl-levels-2026-10-13.json'), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));

console.log('ui-hl-levels (T146: as-of bhav day, missing reasons grouped, null never hidden, drawer foot wiring)');

// ── live body ──
{
  ok(LIVE.ok === true && LIVE.levels && Array.isArray(LIVE.missing) && LIVE.sources && LIVE.sources.daily, 'fixture is the real /api/highlow/zones shape');
  const L = PK.hlLevels(LIVE);
  ok(L.asOfDay === LIVE.sources.daily.previousSession && L.asOfDay === '2026-10-12', 'as-of day = sources.daily.previousSession (2026-10-12)');
  ok(/NSE bhavcopy/.test(L.source), 'source names the NSE bhavcopy as sent');
  const pdh = L.rows.find((r) => r.type === 'PDH');
  ok(pdh && pdh.price === LIVE.levels.PDH.price && pdh.reason === null, 'a price level keeps its price, no reason');
  const nulls = Object.keys(LIVE.levels).filter((k) => LIVE.levels[k] == null);
  ok(nulls.every((k) => L.rows.some((r) => r.type === k && r.price === null && r.reason)), 'every null level has a reason (' + nulls.length + ')');
  const orb = L.missing.find((g) => g.types.indexOf('ORBH') >= 0);
  ok(orb && orb.types.join() === 'ORBH,ORBL' && /opening range/.test(orb.reason), 'ORBH + ORBL share one reason line');
  ok(L.missing.reduce((n, g) => n + g.types.length, 0) === nulls.length, 'missing groups cover exactly the null levels');
  const t = PK.hlLevelsText(LIVE);
  ok(/^levels as of 2026-10-12 \(/.test(t) && /missing: ORBH, ORBL — opening range not complete before 09:18/.test(t), 'text: "levels as of 2026-10-12 (…) · missing: ORBH, ORBL — …"');
  ok(!/\b0\b/.test(t.split('missing:')[1].replace(/\d{2}:\d{2}/g, '')), 'no missing level is written as 0');
}

// ── variants ──
{
  const a = clone(LIVE); a.missing = a.missing.filter((m) => m.type !== 'CE_WALL');
  const La = PK.hlLevels(a);
  ok(La.rows.find((r) => r.type === 'CE_WALL').reason === 'no reason sent', 'null level without a missing[] entry → "no reason sent" (still listed)');
  const b = clone(LIVE); b.sources.daily.lastHeld = '2026-10-13';
  ok(/newest day held 2026-10-13/.test(PK.hlLevelsText(b)), 'a newer day held than used is said');
  const c = clone(LIVE); delete c.sources;
  ok(/^levels as of — /.test(PK.hlLevelsText(c) + ' '), 'no sources block → as-of "—"');
  const d = clone(LIVE); d.missing.push({ type: 'XTRA', reason: 'new level type' });
  ok(PK.hlLevels(d).rows.some((r) => r.type === 'XTRA' && r.reason === 'new level type'), 'a missing type not in levels is still listed');
  ok(PK.hlLevels({ ok: false }) === null && PK.hlLevelsText(null) === '', 'ok:false / null → nothing (the switch already says unavailable)');
}

// ── drawer wiring ──
{
  ok(/PK\.hlLevelsText \? PK\.hlLevelsText\(H\) : ''/.test(chart), 'ui-chart.js reads hlLevelsText for the High-Low foot');
  ok(/\(lvT \? ' · ' \+ esc\(lvT\) : ''\)/.test(chart), 'the levels text is escaped before the foot');
  ok(!/levels missing \(reason in the API\)/.test(chart), 'the old "reason in the API" wording is gone — the reason is shown');
}

console.log(`\nui-hl-levels: ${pass} passed`);
