/**
 * ui-reels — T28 player on /reels.html (docs/238-REELS-PLAYER.md).
 * Run: node test/ui-reels.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/reels-player.js in node — scene timeline + advance with a fake clock, prev/next/seek,
 * keyboard bindings, bar-race ordering per frame, null → "—", escaping, the dataRef-derived one-frame race,
 * and the fixture rule (404 only). Source half: the page wires the player, the scene list jump + highlight,
 * the FIXTURE badge, reduced motion and the keyboard. Fixture half: public/js/fixtures/reel-script.json is
 * a real day-recap script whose scene 3 race values equal the stored oi-panel files (no invented data).
 * The browser half (1366 / 390 px, no page scroll, player advancing, no console errors) is a headless Edge
 * run — screenshots in reports/ui/2026-10-11/t28-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const RP = require(path.join(PUB, 'js', 'reels-player.js'));
const page = fs.readFileSync(path.join(PUB, 'reels.html'), 'utf8');
const js = [...page.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
const FX = JSON.parse(fs.readFileSync(path.join(PUB, 'js', 'fixtures', 'reel-script.json'), 'utf8'));

console.log('ui-reels (T28: player, scene list, S3 bar race, fixture rule)');

// ── 1. timeline: t honoured, running sum otherwise, bad dur flagged ──────────
const SC = [{ id: 'a', t: 0, dur: 5 }, { id: 'b', t: 5, dur: 3 }, { id: 'c', t: 8, dur: 4 }];
{
  const tl = RP.timeline(SC);
  ok(tl.total === 12 && tl.scenes.map((s) => s.start).join() === '0,5,8' && tl.scenes[2].end === 12, 'timeline: starts 0/5/8, total 12 s');
  const t2 = RP.timeline([{ id: 'x', dur: 2 }, { id: 'y', dur: 0 }, { id: 'z', t: null, dur: 'x' }]);
  ok(t2.scenes[1].dur === RP.DEFAULT_DUR && t2.scenes[1].durGuessed && t2.scenes[2].durGuessed && t2.scenes[2].start === 2 + RP.DEFAULT_DUR, 'missing / zero / non-number dur → DEFAULT_DUR and flagged durGuessed (never hidden)');
  ok(RP.timeline(null).total === 0 && RP.sceneAt(RP.timeline([]), 3) === -1, 'no scenes → empty timeline, sceneAt -1');
  ok(RP.sceneAt(tl, 0) === 0 && RP.sceneAt(tl, 4.99) === 0 && RP.sceneAt(tl, 5) === 1 && RP.sceneAt(tl, 11.9) === 2 && RP.sceneAt(tl, 99) === 2 && RP.sceneAt(tl, -3) === 0, 'sceneAt: boundaries belong to the next scene; clamped at both ends');
  ok(RP.sceneProgress(tl, 1, 6.5) === 0.5 && RP.sceneProgress(tl, 1, 1) === 0 && RP.sceneProgress(tl, 1, 50) === 1, 'sceneProgress 0..1');
}

// ── 2. player: advance with a fake clock ─────────────────────────────────────
{
  let now = 1000; const ev = [];
  const p = new RP.Player(RP.timeline(SC), { clock: () => now, onChange: (_p, why) => ev.push(why) });
  ok(p.idx === 0 && !p.playing && p.sec === 0, 'starts paused at scene 1');
  p.play(); now += 4000; ok(p.tick() === 'tick' && p.idx === 0 && Math.abs(p.sec - 4) < 1e-9, '4 s in → still scene 1');
  now += 1000; ok(p.tick() === 'scene' && p.idx === 1, '5 s → advances to scene 2');
  p.pause(); const held = p.sec; now += 10000; ok(p.tick() === 'idle' && p.sec === held && !p.playing, 'paused: the clock moving changes nothing');
  p.play(); now += 2500; p.tick(); ok(p.idx === 1 && Math.abs(p.sec - 7.5) < 1e-9, 'resumed from where it paused (5 s + 2.5 s = 7.5 s, scene 2)');
  now += 60000; ok(p.tick() === 'end' && p.ended && !p.playing && p.sec === 12 && p.idx === 2, 'past the end → ended, paused on the last scene');
  p.play(); ok(p.playing && p.sec === 0 && p.idx === 0 && !p.ended, 'play after the end replays from 0');
  p.toggle(); ok(!p.playing, 'toggle pauses'); p.toggle(); ok(p.playing, 'toggle plays');
  ok(ev.includes('scene') && ev.includes('end') && ev.includes('play') && ev.includes('pause'), 'onChange reports play / pause / scene / end');
}
{
  let now = 0;
  const p = new RP.Player(RP.timeline(SC), { clock: () => now });
  p.next(); ok(p.idx === 1 && p.sec === 5, 'next → scene 2 start');
  p.next(); p.next(); ok(p.ended && p.idx === 2, 'next on the last scene → ended');
  p.goto(1); ok(p.idx === 1 && p.sec === 5 && !p.ended, 'goto(1) → scene 2');
  p.seek(6.2); p.prev(); ok(p.idx === 0, 'prev ≤ 1.5 s into a scene → the scene before');
  p.seek(7); p.prev(); ok(p.idx === 1 && p.sec === 5, 'prev > 1.5 s into a scene → its own start');
  p.goto(0); p.prev(); ok(p.idx === 0 && p.sec === 0, 'prev on scene 1 stays on scene 1');
  p.goto(99); ok(p.idx === 2, 'goto clamps');
  p.play(); now += 1000; p.seek(1); now += 500; p.tick(); ok(Math.abs(p.sec - 1.5) < 1e-9 && p.playing, 'seek while playing keeps playing from the new point');
}

// ── 3. keyboard bindings ─────────────────────────────────────────────────────
{
  const k = (key, tag, extra) => RP.keyAction(Object.assign({ key, target: { tagName: tag || 'BODY', getAttribute: () => null } }, extra || {}));
  ok(k(' ') === 'toggle' && k('Spacebar') === 'toggle' && k('ArrowRight') === 'next' && k('ArrowLeft') === 'prev' && k('Home') === 'first' && k('End') === 'last', 'Space toggles, → next, ← prev, Home / End');
  ok(k(' ', 'INPUT') === null && k('ArrowLeft', 'SELECT') === null && k('ArrowRight', 'TEXTAREA') === null, 'never hijacks typing in a field / select');
  ok(k(' ', 'BUTTON') === null && RP.keyAction({ key: ' ', target: { tagName: 'BUTTON', getAttribute: (a) => (a === 'data-rp' ? 'toggle' : null) } }) === 'toggle', 'Space on another button clicks that button; on a player button it toggles');
  ok(k('ArrowRight', 'BODY', { ctrlKey: true }) === null && k('x') === null, 'modifier keys and other keys are ignored');
  let now = 0; const p = new RP.Player(RP.timeline(SC), { clock: () => now });
  RP.runAction(p, 'next'); RP.runAction(p, 'last'); ok(p.idx === 2, 'runAction next / last');
  RP.runAction(p, 'first'); ok(p.idx === 0, 'runAction first'); ok(RP.runAction(p, null) === false, 'runAction(null) does nothing');
  ok(/document\.addEventListener\('keydown'[\s\S]{0,140}RP\.keyAction\(e\)[\s\S]{0,80}e\.preventDefault\(\)/.test(js), 'page: keydown → RP.keyAction → runAction, default prevented only when handled');
}

// ── 4. bar race: ordering per frame, nulls, range, geometry ──────────────────
{
  const f = { items: [{ label: 'B', value: 2 }, { label: 'A', value: 5 }, { label: 'N', value: null }, { label: 'C', value: 2 }, { label: 'D', value: -1 }, { label: 'M' }] };
  const o = RP.orderFrame(f, '%');
  ok(o.map((x) => x.label).join() === 'A,B,C,D,M,N', 'largest first; ties by label; nulls last (by label)');
  ok(o.map((x) => x.rank).join() === '0,1,2,3,4,5', 'ranks 0..n-1');
  ok(o[0].text === '+5%' && o[3].text === '-1%' && o[4].text === '—' && o[5].text === '—', 'values carry sign + unit; null / missing → "—"');
  ok(RP.fmtVal(NaN) === '—' && RP.fmtVal(undefined) === '—' && RP.fmtVal('') === '—' && RP.fmtVal(0, '%') === '0%' && RP.fmtVal(1.234) === '1.23', 'fmtVal: NaN / undefined / "" → "—"; 0 prints 0; 2 decimals');
  const v = { frames: [{ items: [{ label: 'A', value: 3 }, { label: 'B', value: null }] }, { items: [{ label: 'A', value: -2 }, { label: 'B', value: 6 }] }] };
  const rg = RP.raceRange(v);
  ok(rg.lo === -2 && rg.hi === 6, 'range covers every frame and always spans 0');
  ok(RP.raceRange({ frames: [{ items: [{ label: 'A', value: null }] }] }).hi === 1, 'all-null race → a safe range (no divide by zero)');
  const g1 = RP.barGeom(6, rg), g2 = RP.barGeom(-2, rg), gz = RP.barGeom(null, rg);
  ok(g1.left === 25 && g1.width === 75 && g2.left === 0 && g2.width === 25 && gz.width === 0, 'bar geometry from zero (negative bars run left of zero); null → no bar');
  ok(RP.frameAt(5, 0) === 0 && RP.frameAt(5, 0.39) === 1 && RP.frameAt(5, 0.999) === 4 && RP.frameAt(5, 1) === 4 && RP.frameAt(0, 0.5) === -1, 'frames share the scene time equally');
  // S3 fixture: per frame order matches an independent sort
  const s3 = FX.script.scenes[2];
  ok(s3.visual && s3.visual.kind === 'barRace' && s3.visual.frames.length === 5 && s3.visual.source && s3.visual.asOf, 'fixture scene 3 is a bar race with frames, source and as-of');
  for (const fr of s3.visual.frames) {
    const want = fr.items.slice().filter((i) => typeof i.value === 'number').sort((a, b) => b.value - a.value || (a.label < b.label ? -1 : 1)).map((i) => i.label);
    ok(RP.orderFrame(fr, '%').filter((i) => i.value !== null).map((i) => i.label).join() === want.join(), `frame ${fr.label}: order = ${want.join(' > ')}`);
  }
}

// ── 5. fixture values are the stored data (nothing invented) ─────────────────
{
  const s3 = FX.script.scenes[2];
  let checked = 0, nulls = 0;
  for (const fr of s3.visual.frames) {
    const f = path.join(ROOT, 'data', 'oi-panel', 'eod-' + fr.label + '.json');
    if (!fs.existsSync(f)) continue;
    const rows = JSON.parse(fs.readFileSync(f, 'utf8')).rows;
    for (const it of fr.items) {
      const r = rows.find((x) => x.symbol === it.label);
      const want = r && typeof r.priceChg === 'number' ? r.priceChg : null;
      assert.strictEqual(it.value, want, `${fr.label} ${it.label}`); checked++; if (want === null) nulls++;
    }
  }
  ok(checked === 0 || checked === 30, `fixture race values = data/oi-panel/eod-<day>.json priceChg (${checked} checked, ${nulls} null; skipped when the files are absent)`);
  const last = s3.visual.frames[s3.visual.frames.length - 1];
  const top3 = RP.orderFrame(last, '%').slice(0, 3).map((i) => i.label + ' ' + i.text);
  ok(top3.every((t) => s3.onScreenText.includes(t.replace(' ', ' '))), 'last frame top 3 = the scene\'s own on-screen text (' + top3.join(', ') + ')');
  ok(FX.fixture === true && /FIXTURE/.test(FX.note) && FX.types && FX.types.ok && FX.script.ok && FX.script.disclaimerOk, 'fixture: marked fixture, has types + a disclaimer-ok script');
  ok(!/\b(buy now|sell now|target|guarantee|kharido|becho)\b/i.test(JSON.stringify(FX.script.scenes.map((s) => [s.onScreenText, s.voiceover]))), 'fixture text has no buy / sell call');
}

// ── 6. dataRef-derived one-frame race (live API without a series) ────────────
{
  const sc = { dataRef: { sources: ['data/oi-panel/eod-2026-10-09.json'], fields: [
    { path: 'rows[symbol=AAA].priceChg', value: 6.7 }, { path: 'rows[symbol=BBB].priceChg', value: null },
    { path: 'rows[symbol=AAA].symbol', value: 'AAA' }, { path: 'rows[*].priceChg', agg: 'countPos', value: 186 }] } };
  const r = RP.raceOf(sc);
  ok(r && r.derived && r.visual.frames.length === 1 && r.visual.frames[0].items.length === 2 && r.visual.unit === '%', 'no visual → one frame from the scene\'s own symbol fields (aggregates ignored)');
  ok(r.visual.frames[0].items[1].value === null && RP.orderFrame(r.visual.frames[0], '%')[1].text === '—', 'a null dataRef value stays null → "—"');
  ok(r.visual.asOf === null && /eod-2026-10-09\.json/.test(r.visual.source), 'derived race: source named, as-of not invented (null → "—")');
  ok(RP.raceOf({ dataRef: { fields: [{ path: 'day', value: '2026-10-09' }] } }) === null && RP.raceOf({}) === null, 'a scene without a series → no race (text only)');
  ok(RP.raceOf(FX.script.scenes[2]).derived === false, 'a scene with visual.barRace uses its own frames');
  ok(/1 frame — this scene\\'s own dataRef values; this scene has no visual series/.test(js), 'page: the derived race is said on the stage');
}

// ── 6b. T50: live scenes[].visual barRace (T34 shape, docs/225 §12) ──────────
{
  // the live shape, frames deliberately shuffled; one session without a file, one absent symbol, one null priceChg
  const it = (a, b, c) => [{ label: 'AAA', value: a }, { label: 'BBB', value: b }, { label: 'CCC', value: c }];
  const live = { id: 'movers-up', onScreenText: 'x', dataRef: { sources: ['data/oi-panel/eod-2026-10-09.json'], fields: [
      { path: 'rows[symbol=AAA].priceChg', value: 6.7 }, { path: 'rows[symbol=BBB].priceChg', value: 5.4 }] },
    visual: { kind: 'barRace', title: 'Top risers', unit: '%', source: 'data/oi-panel/eod-<day>.json · priceChg', asOf: '2026-10-09T15:40:00+05:30', sessions: 5, missing: 1,
      frames: [
        { label: '2026-10-09', src: 'data/oi-panel/eod-2026-10-09.json', stored: true, items: it(6.7, 5.4, null) },
        { label: '2026-10-05', src: 'data/oi-panel/eod-2026-10-05.json', stored: true, items: it(-1.5, 2.3, 0) },
        { label: '2026-10-07', src: null, stored: false, items: it(null, null, null) },
        { label: '2026-10-06', src: 'data/oi-panel/eod-2026-10-06.json', stored: true, items: it(1.4, -0.2, 2) },
        { label: '2026-10-08', src: 'data/oi-panel/eod-2026-10-08.json', stored: true, items: [{ label: 'AAA', value: -6.7 }, { label: 'BBB', value: null }] }] } };
  const before = live.visual.frames.map((f) => f.label).join();
  const r = RP.raceOf(live);
  ok(r && !r.derived && !r.bad && r.visual.frames.length === 5, 'live visual → its own 5 frames (not the one-frame fallback)');
  ok(r.visual.frames.map((f) => f.label).join() === '2026-10-05,2026-10-06,2026-10-07,2026-10-08,2026-10-09', 'live frames are played in date order (oldest first) even when sent shuffled');
  ok(live.visual.frames.map((f) => f.label).join() === before && r.visual.title === 'Top risers' && r.visual.asOf === live.visual.asOf, 'sorting copies — the API object is not mutated; title / as-of kept');
  const f07 = RP.orderFrame(r.visual.frames[2], '%');
  ok(f07.every((x) => x.value === null && x.text === '—'), 'a session with no stored file: every value null → "—" (never 0, never carried forward)');
  const f09 = RP.orderFrame(r.visual.frames[4], '%');
  ok(f09.map((x) => x.label + ' ' + x.text).join() === 'AAA +6.7%,BBB +5.4%,CCC —', 'a null priceChg → "—", ranked last');
  ok(RP.orderFrame(r.visual.frames[0], '%').find((x) => x.label === 'CCC').text === '0%', 'a stored 0 stays 0% (not "—")');
  ok(RP.orderFrame(r.visual.frames[3], '%').length === 2, 'a symbol absent from a frame is not invented (Race shows it as "—" at the bottom)');
  ok(RP.sortFrames([{ label: 'x' }, { label: '2026-10-02' }, { label: '2026-10-01' }]).map((f) => f.label).join() === '2026-10-01,2026-10-02,x' && RP.sortFrames(null).length === 0, 'sortFrames: dated first by date, undated keep their order after; null-safe');
  // fallback only when visual is MISSING
  const noVis = Object.assign({}, live); delete noVis.visual;
  ok(RP.raceOf(noVis).derived === true, 'visual missing → the one-frame dataRef fallback');
  ok(RP.raceOf(Object.assign({}, live, { visual: null })).derived === true, 'visual null → treated as missing → fallback');
  const empty = RP.raceOf(Object.assign({}, live, { visual: { kind: 'barRace', frames: [] } }));
  ok(empty && empty.visual === null && !empty.derived && /no frames/.test(empty.bad), 'visual with no frames → text only + reason, NOT the fallback');
  const other = RP.raceOf(Object.assign({}, live, { visual: { kind: 'line', frames: [{}] } }));
  ok(other && other.visual === null && !other.derived && /line/.test(other.bad), 'visual of another kind → text only + reason, NOT the fallback');
  ok(/if \(rc && !rc\.visual\)[\s\S]{0,320}esc\(rc\.bad\)/.test(js), 'page: an unusable visual shows the reason, escaped, without the fallback note');
  ok(/f\.stored === false \? 'no stored file · '/.test(fs.readFileSync(path.join(PUB, 'js', 'reels-player.js'), 'utf8')), 'race frame label says "no stored file" for a stored:false session');
}

// ── 7. escaping ──────────────────────────────────────────────────────────────
{
  ok(RP.esc('<img src=x onerror="1">&\'') === '&lt;img src=x onerror=&quot;1&quot;&gt;&amp;&#39;' && RP.esc(null) === '', 'esc: < > & " \' escaped; null → ""');
  const draw = js.slice(js.indexOf('function drawScene'), js.indexOf('function highlight'));
  ok(/esc\(dash\(sc\.onScreenText\)\)/.test(draw) && /esc\(dash\(sc\.voiceover\)\)/.test(draw) && /esc\(sc\.id\)/.test(draw), 'page: stage text, voiceover and scene id are escaped');
  const src = fs.readFileSync(path.join(PUB, 'js', 'reels-player.js'), 'utf8');
  const race = src.slice(src.indexOf('function Race'), src.indexOf('Race.prototype.show'));
  ok(/esc\(lb\)/.test(race) && /esc\(visual\.title\)/.test(race) && /esc\(visual\.source \|\| '—'\)/.test(race) && /esc\(visual\.asOf \|\| '—'\)/.test(race), 'race labels, title, source and as-of are escaped; missing → "—"');
  ok(/textContent = it\.text/.test(src) && /\.textContent = \(f\.label/.test(src), 'race values and frame label written as text, not HTML');
}

// ── 8. fixture rule + badge ──────────────────────────────────────────────────
{
  ok(RP.useFixture(404) && !RP.useFixture(200) && !RP.useFixture(500) && !RP.useFixture(null) && RP.useFixture(200, true), 'fixture only on 404 (or forced by ?fixture=1) — never on 500 / network error');
  ok(/RP\.useFixture\(r\.status\)\) return loadFixture\(TYPES_URL/.test(js) && /RP\.useFixture\(r\.status\)\) \{ loadFixture\(SCRIPT_URL/.test(js), 'page: both the types and the script call fall back on 404 only');
  ok(/FIX_URL = '\/js\/fixtures\/reel-script\.json'/.test(js) && /get\('fixture'\) === '1'/.test(js), 'page: fixture path + ?fixture=1');
  ok(/\$\('hdBadges'\)\.innerHTML \+= ' ' \+ FIX_BADGE/.test(js) && /if \(FIX\) s\.push\(FIX_BADGE/.test(js) && /\(FIX \? FIX_BADGE : ''\)/.test(js), 'FIXTURE badge in the header, the status line and on the stage');
  ok(/data-badge="fixture"[^>]*>FIXTURE</.test(js), 'the badge says FIXTURE in words');
  ok(/setControls\(false\)/.test(js.slice(js.indexOf('function loadFixture'), js.indexOf('function applyTypes'))), 'fixture mode locks the controls (one stored script, not a live query)');
}

// ── 9. page wiring: player, list jump + highlight, reduced motion, fit ───────
{
  ok(/<script src="\/js\/reels-player\.js\?v=20261011b"><\/script>/.test(page) && page.indexOf('reels-player.js') < page.indexOf('var RP = window.ReelsPlayer'), 'page loads reels-player.js before its inline script');
  ['stage', 'prog', 'stBody', 'stVo', 'stDisc', 'pPrev', 'pPlay', 'pNext', 'pTime', 'tlBody', 'evBody', 'bCopy', 'fType'].forEach((id) => assert.ok(new RegExp('id="' + id + '"').test(page), id));
  ok(true, 'stage, progress, controls + the old timeline / evidence / copy / type ids are present');
  ok(/if \(P\) P\.goto\(i\)/.test(js) && /classList\.toggle\('cur', on\)/.test(js) && /aria-current/.test(js), 'a scene tap jumps the player; the current scene is highlighted (class cur + aria-current)');
  ok(/prefers-reduced-motion: reduce\)\{\s*\.rr-row,\.rr-bar i,\.prog \.seg-p i\{ transition:none !important/.test(page) && /if \(!REDUCED && !document\.hidden\) P\.play\(\)/.test(js), 'reduced motion: no transitions and no autoplay');
  ok(/class="main" data-fit/.test(page) && /<script src="\/js\/fit\.js"><\/script>/.test(page) && /rail\.js/.test(page) && /ui-kit\.js/.test(page) && /tokens\.css/.test(page) && /app\.css/.test(page), 'UI kit: tokens.css, app.css, rail.js, ui-kit.js, fit.js (data-fit region)');
  ok(/9 \/ 16/.test(js) && /16 \/ 9/.test(js), 'stage is sized 9:16 inside the fitted region');
  ok(/visibilitychange[\s\S]{0,80}P\.pause\(\)/.test(js), 'player pauses when the tab is hidden');
  ok(/id="stDisc"/.test(page) && /class="disc"/.test(page), 'disclaimer always visible (page + stage)');
  ok(!/placeOrder|\/api\/(order|trade\/place|execute)/i.test(js), 'no order path on the page');
  ok(!/raf = requestAnimationFrame\(loop\);\s*\n\s*\}/.test(js.slice(js.indexOf('function loop'), js.indexOf('function onPlayer'))), 'animation loop is scheduled once per frame (onPlayer only)');
}

console.log(`\nui-reels: ${pass} passed`);
