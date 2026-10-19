/**
 * ui-big-move-watch — T255 part 3: the Big Move Watch page (/big-move-watch.html, docs/261 §3, docs/233 §T255).
 * Run: node test/ui-big-move-watch.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/big-move-watch.js in node. The public fixture is the docs/261 example row with score + side
 *   null (the API is not built — S1 T256; D1 has not run — S3 T253). Built here from that row: with no score the rows
 *   sort by volRatio (null last) and the page says the score waits for D1; with scores → |score| desc, null last;
 *   score shown as sent (+6 / −4 / ±0), never computed; side CALL / PUT + INFO_ONLY or "—"; OI quadrant words;
 *   missing → "—", never 0; contract names through the given agContract function; badges; fixture only on 404 / 503.
 * Source half: v2 page, rail options entry, shared ui-kit version, API first then fixture, SAMPLE banner, GET only,
 *   no inner scroll, no Telegram, no "|| 0", no BUY / SELL word.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const B = require(path.join(PUB, 'js', 'big-move-watch.js'));
const F = JSON.parse(fs.readFileSync(path.join(PUB, 'fixtures', 'big-move-watch.json'), 'utf8'));
const page = fs.readFileSync(path.join(PUB, 'big-move-watch.html'), 'utf8');
const mod = fs.readFileSync(path.join(PUB, 'js', 'big-move-watch.js'), 'utf8');
const rail = fs.readFileSync(path.join(PUB, 'js', 'rail.js'), 'utf8');
const clone = (o) => JSON.parse(JSON.stringify(o));
const R0 = F.rows[0];
const mk = (o) => Object.assign(clone(R0), o);
const order = (b) => B.ranked(b).map((x) => x.r.symbol).join(',');

console.log('ui-big-move-watch (T255 part 3: no invented score, sort rules, null → —, side INFO_ONLY, contract names, badges, GET only)');

// ── fixture is honest ──
{
  ok(F.ok === true && F.stale === true && F.sample === true && /NOT live data/.test(F.staleWhy), 'fixture: stale + sample, staleWhy says NOT live data');
  ok(F.rows.length === 1 && R0.symbol === 'ANGELONE' && R0.score === null && R0.side === null, 'fixture = docs/261 example row with score + side null (none invented)');
  ok(!R0.reasons.some((t) => /lift/i.test(t)), 'fixture reasons cite no D1 lift (none exists yet)');
}

// ── sorting ──
{
  const noScore = clone(F);
  noScore.rows = [mk({ symbol: 'A', volRatio: 1.1 }), mk({ symbol: 'B', volRatio: null }), mk({ symbol: 'C', volRatio: 3.2 }), mk({ symbol: 'D', volRatio: 2.0 })];
  ok(!B.anyScore(noScore) && order(noScore) === 'C,D,A,B', 'no score anywhere → volRatio desc, null last: ' + order(noScore));
  ok(/score waits for D1 confirmation \(T253\)/.test(B.sortNote(noScore)), 'no score → "score waits for D1 confirmation (T253)"');
  const scored = clone(F);
  scored.rows = [mk({ symbol: 'A', score: 3 }), mk({ symbol: 'B', score: null, volRatio: 9 }), mk({ symbol: 'C', score: -7 }), mk({ symbol: 'D', score: 5 })];
  ok(B.anyScore(scored) && order(scored) === 'C,D,A,B', 'scores → |score| desc, null last (volRatio ignored): ' + order(scored));
  ok(/sorted by \|score\|/.test(B.sortNote(scored)), 'scored → "sorted by |score|"');
}

// ── cells ──
{
  ok(/>—</.test(B.scoreHtml(null)) && /never invented/.test(B.scoreHtml(null)), 'score null → "—" with "never invented" tooltip');
  ok(/class="num up">\+6</.test(B.scoreHtml(6)) && /class="num dn">−4</.test(B.scoreHtml(-4)) && />±0</.test(B.scoreHtml(0)), 'score as sent: +6 / −4 / ±0 (a real 0 stays 0)');
  ok(/CALL<\/span> <span class="tag dim"[^>]*>INFO_ONLY/.test(B.sideHtml('CALL')) && /PUT/.test(B.sideHtml('PUT')) && /—/.test(B.sideHtml(null)) && /—/.test(B.sideHtml('BUY')), 'side CALL / PUT + INFO_ONLY; null or anything else → "—"');
  ok(/Long build/.test(B.quadHtml('LONG_BUILD')) && /q-dn">Long unwind/.test(B.quadHtml('LONG_UNWIND')) && />—</.test(B.quadHtml(null)), 'OI quadrant words; null → "—"');
  ok((B.reasonsHtml(['a', 'b', 'c', 'd']).match(/<li>/g) || []).length === 3 && />—</.test(B.reasonsHtml(null)), 'at most 3 reasons; none → "—"');
  ok(/ANGELONE 27 OCT 2026 CE 315\.00/.test(B.legHtml(R0.atm.ce)) && /₹8\.70/.test(B.legHtml(R0.atm.ce)) && />—</.test(B.legHtml(null)), 'leg: contract name + ltp; missing leg → "—"');
  ok(/₹—/.test(B.legHtml({ contractName: 'X 27 OCT 2026 CE 1.00', ltp: null })), 'ltp null → "₹—", never ₹0');
  let seen = null;
  const h = B.legHtml(R0.atm.pe, (input) => { seen = input; return '<span class="agc">AGC</span>'; });
  ok(seen && seen.contractName === 'ANGELONE 27 OCT 2026 PE 315.00' && /AGC/.test(h), 'contract name goes through the given agContract function (Copy + ↗ Broker)');
}

// ── table + cards on the fixture ──
{
  const h = B.tableHtml(F, null);
  const row = h.split('<tr data-sym="ANGELONE">')[1].split('</tr>')[0];
  ok(/<td class="num">2\.4<\/td><td class="num">61\.2<\/td>/.test(row) && /yes<\/td><td>yes<\/td>/.test(row) && /ATM 315 · 2026-10-27/.test(row), 'fixture row: vol 2.4, deliv 61.2, NR7 yes, results yes, ATM 315 · expiry');
  const z = clone(F); Object.assign(z.rows[0], { volRatio: null, delivPct: null, nr7: null, resultsFlag: null, oiQuadrant: null, atm: null, reasons: [] });
  const zr = B.tableHtml(z, null);
  ok(!/>0(\.0)?</.test(zr) && (zr.match(/<td class="num">—<\/td>/g) || []).length === 2 && (zr.match(/<td>—<\/td>/g) || []).length === 2, 'all missing → "—" (vol, deliv, NR7, results), never 0');
  ok(/No stock in the answer/.test(B.tableHtml({ rows: [] }, null)), 'empty answer → note');
  ok((B.cardsHtml(F, null).match(/<article class="bc"/g) || []).length === 1, 'one phone card per stock');
}

// ── badges, fixture rule, escaping ──
{
  const b = B.badges(F, 'fixture', null);
  ok(/info_only/.test(b) && /data-badge="fixture"[^>]*>FIXTURE</.test(b) && /data-badge="stale"[^>]*>STALE</.test(b), 'INFO_ONLY + FIXTURE + STALE badges');
  ok(B.useFixture(404) && B.useFixture(503) && !B.useFixture(500) && !B.useFixture(200), 'fixture only on 404 / 503');
  ok(/session — · basis —/.test(B.metaText(F)), 'meta: session / basis null → "—"');
  const x = clone(F); x.rows[0].symbol = '<img src=x onerror=alert(1)>'; x.rows[0].reasons = ['<b>r</b>'];
  ok(!/<img src=x|<b>r<\/b>/.test(B.tableHtml(x, null) + B.cardsHtml(x, null)), 'symbol / reasons HTML-escaped');
}

// ── source half ──
{
  ok(/<html[^>]*data-ui="v2"/.test(page) && /\/js\/rail\.js/.test(page) && /\/js\/fit\.js/.test(page) && /\/js\/links\.js/.test(page), 'v2 page with links.js, rail and fit.js');
  ok(/\/js\/ui-kit\.js\?v=20261013f"/.test(page) && /\/js\/big-move-watch\.js\?v=\d{8}[a-z]?"/.test(page), 'shared ui-kit version + module with a cache version');
  ok(/getJson\(B\.API \+ '\?limit=213'\)/.test(page) && /B\.useFixture\(r\.status\)/.test(page) && /getJson\(B\.FIXTURE\)/.test(page), 'API first; fixture only through useFixture (404 / 503)');
  ok(/id="sampleBanner"[^>]*hidden>SAMPLE SHAPE — not live data/.test(page), 'SAMPLE SHAPE banner');
  ok(/window\.agContract\.html\(input\)/.test(page), 'contract names via window.agContract (Copy + ↗ Broker)');
  ok(!/method\s*:\s*['"](POST|PUT|DELETE|PATCH)/i.test(page + mod), 'GET only — no POST / PUT / DELETE');
  ok(/\{ h: '\/big-move-watch\.html',[^}]*k: 'options'/.test(rail), 'rail entry in the options group');
  ok(!/overflow(-y)?\s*:\s*(auto|scroll)/.test(page), 'no inner scroll region (owner rule 2026-10-12)');
  ok(!/telegram/i.test(page + mod) && !/\|\|\s*0\)|\?\?\s*0\b/.test(page + mod), 'no Telegram; no (x || 0) / ?? 0');
  ok(!/\b(BUY|SELL)\b/.test(page) && !/\b(BUY|SELL)\b/.test(mod.replace("sideHtml('BUY')", '')), 'no BUY / SELL word');
}

console.log(`\nui-big-move-watch: ${pass} passed`);
