/**
 * ui-ticks — T140 Tick archive card on /data-panel.html (docs/233-UI-FOLLOWUPS.md "T140 Tick archive card").
 * Run: node test/ui-ticks.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/tick-archive-card.js in node, fed the REAL trimmed payload
 *   (test/fixtures/ui-live-2026-10-13/ticks-status.json, captured ~00:53 IST, market closed):
 *   drops > 0 → RED + every reason named (never hidden), disk.low → AMBER, estWhy shown,
 *   null → "—", endpoint error → "tick archive status unavailable", market closed → last state with its time.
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
const TA = require(path.join(PUB, 'js', 'tick-archive-card.js'));
const J = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-13', 'ticks-status.json'), 'utf8'));
const page = fs.readFileSync(path.join(PUB, 'data-panel.html'), 'utf8');
const mod = fs.readFileSync(path.join(PUB, 'js', 'tick-archive-card.js'), 'utf8');
const clone = (o) => JSON.parse(JSON.stringify(o));
const card = (h, k) => h.split('data-k="' + k + '"')[1].split('data-k=')[0];

console.log('ui-ticks (T140: rows, MB, estWhy, drops red, disk amber, null, unavailable, closed, 0 POST)');

// ── real fixture shape ──
{
  ok(J.ok === true && J.today && J.today.dropsBy && J.disk && J.process && 'estWhy' in J, 'fixture is the real /api/ticks/status shape');
  ok(J.today.drops === 0 && J.estMBPerDay === null && J.disk.daysLeft === null && J.disk.low === false, 'real state: 0 drops, no estimate yet, daysLeft null, disk not low');
}

// ── real payload renders ──
{
  const h = TA.html(J, { marketOpen: true });
  ok(card(h, 'volume').includes('>' + J.today.rows.toLocaleString('en-IN') + '<'), 'rows today shown (' + J.today.rows + ')');
  ok(card(h, 'volume').includes(TA.mb(J.today.bytes)) && /0\.0\d\d MB/.test(TA.mb(J.today.bytes)), 'MB today = bytes ÷ 1 048 576, small value keeps 3 decimals (' + TA.mb(J.today.bytes) + ')');
  ok(TA.mb(5 * 1048576) === '5.0 MB' && TA.mb(770 * 1048576) === '770 MB' && TA.mb(null) === '—', 'MB formatting 5.0 / 770 / null → "—"');
  ok(card(h, 'estimate').includes(TA.esc(J.estWhy)) && /ta-est">—</.test(card(h, 'estimate')), 'estMBPerDay null → "—" with the payload estWhy text as sent');
  const e = clone(J); e.estMBPerDay = 812.4; e.estWhy = 'straight-line over 09:00-15:40';
  ok(/812\.4 MB\/day/.test(card(TA.html(e, { marketOpen: true }), 'estimate')) && TA.html(e, {}).includes('straight-line over 09:00-15:40'), 'estimate shown with its estWhy');
  ok(!/ta-red/.test(h) && /pill ok">0</.test(card(h, 'drops')) && /no row lost/.test(card(h, 'drops')), 'real 0 drops → green 0, not red');
  ok(!/ta-amber|DISK LOW/.test(h) && /pill ok">OK</.test(card(h, 'disk')), 'real disk not low → OK');
}

// ── drops > 0 → RED + reason, never hidden ──
{
  const d = clone(J); d.today.drops = 7; d.today.dropsBy.queueFull = 5; d.today.dropsBy.writeError = 2; d.process.drops = 9; d.process.dropsBy.queueFull = 7; d.process.dropsBy.writeError = 2;
  const c = card(TA.html(d, { marketOpen: true }), 'drops');
  ok(TA.anyDrop(d) && /^ class="card ta-c ta-red"|ta-c ta-red/.test(TA.html(d, {})), 'drops > 0 → card gets ta-red');
  ok(/pill high">DROPS</.test(c), 'drops > 0 → red DROPS pill');
  ok(/data-reason="queueFull"/.test(c) && /queue full/.test(c) && /today 5 · since start 7/.test(c), 'reason queueFull named with today + since-start counts');
  ok(/data-reason="writeError"/.test(c) && /write error/.test(c), 'reason writeError named');
  ok(!/data-reason="backpressure"/.test(c), 'a 0 reason is not listed as a drop');
  const p = clone(J); p.process.drops = 1; p.process.dropsBy.shutdown = 1;   // only the process counter
  ok(TA.anyDrop(p) && /ta-red/.test(TA.html(p, {})) && /data-reason="shutdown"/.test(TA.html(p, {})), 'a drop only in process.dropsBy is still RED + named');
  const r = clone(J); r.today.dropsBy.backpressure = 3;   // total says 0 but a reason says 3 → still red
  ok(TA.anyDrop(r) && /ta-red/.test(TA.html(r, {})), 'any single reason > 0 → RED even when the total says 0');
  const n = clone(J); n.today.drops = 4;   // total > 0, no reason
  ok(/ta-red/.test(TA.html(n, {})) && /names no reason/.test(TA.html(n, {})), 'total > 0 with no reason → RED + "names no reason"');
  const u = clone(J); u.today.dropsBy.newKind = 2;
  ok(/data-reason="newKind"/.test(TA.html(u, {})), 'an unknown reason key from the backend is shown, not dropped');
}

// ── disk.low → AMBER, floor → RED ──
{
  const l = clone(J); l.disk.low = true; l.disk.freeGb = 14.2; l.disk.daysLeft = 18;
  const h = TA.html(l, { marketOpen: true }), c = card(h, 'disk');
  ok(TA.diskState(l.disk) === 'low' && /ta-c ta-amber" data-k="disk"/.test(h) && /pill mid">DISK LOW</.test(c), 'disk.low → amber card + DISK LOW pill');
  ok(/ta-days warn">18 days</.test(c) && c.includes('14.2 GB'), 'days left amber "18 days", free 14.2 GB');
  const f = clone(J); f.disk.floor = true; f.disk.low = true;
  ok(/ta-c ta-red" data-k="disk"/.test(TA.html(f, {})) && /DISK FLOOR — STOPPED/.test(TA.html(f, {})), 'disk.floor → red, archiving stopped');
  const er = clone(J); er.disk.error = '<b>EPERM</b>';
  ok(/disk check error: &lt;b&gt;EPERM&lt;\/b&gt;/.test(TA.html(er, {})), 'disk error shown, escaped');
}

// ── null → "—" ──
{
  const n = clone(J);
  n.today = { rows: null, bytes: null, rawBytes: null, ratio: null, drops: null, dropsBy: null, same: null, instruments: null, firstAt: null, lastAt: null };
  n.disk = null; n.process = null; n.estMBPerDay = null; n.estWhy = null; n.day = null;
  const h = TA.html(n, { marketOpen: true });
  ok(/ta-rows">—</.test(h) && /ta-mb">—</.test(h) && /ta-est">—</.test(h) && /ta-days">—</.test(h), 'null rows / MB / estimate / days left → "—"');
  ok(/pill info">—</.test(card(h, 'drops')) && !/ta-red/.test(h) && !/>0</.test(card(h, 'drops')), 'null drops → "—", never a fake 0 and never green');
  ok(/days left needs a measured MB\/day/.test(card(TA.html(J, {}), 'disk')), 'real daysLeft null → "—" with why');
}

// ── endpoint error → unavailable ──
{
  ok(TA.html(null, {}).includes('tick archive status unavailable'), 'null body → "tick archive status unavailable"');
  const e = TA.html({ ok: false, error: '"><script>x</script>' }, {});
  ok(e.includes('tick archive status unavailable') && !e.includes('<script>') && !/data-k=/.test(e), 'ok:false → the text only, escaped tooltip, no stale numbers');
}

// ── market closed → last state with its time ──
{
  const h = TA.html(J, { marketOpen: false });
  ok(/MARKET CLOSED/.test(h) && /last state as of \d\d:\d\d:\d\d IST, 2026-10-13 \(last tick written\) — not live/.test(h), 'closed → banner with the last tick time, "not live"');
  const nl = clone(J); nl.today.lastAt = null;
  ok(/\(last disk check\)/.test(TA.html(nl, {})), 'no lastAt → the disk check time');
  ok(!/MARKET CLOSED/.test(TA.html(J, { marketOpen: true })), 'open → no closed banner');
  const w = clone(J); w.writer = false; w.lock = 'held by pid 99';
  ok(/NOT RECORDING/.test(TA.html(w, {})) && /held by pid 99/.test(TA.html(w, {})), 'writer:false → NOT RECORDING with the lock reason');
}

// ── page wiring ──
{
  ok(/<script src="\/js\/tick-archive-card\.js[^"]*"><\/script>/.test(page) && page.includes('id="tickArch"'), 'data-panel.html loads the module and has the card slot');
  ok(page.indexOf('id="feedIdx"') < page.indexOf('id="tickArch"') && page.indexOf('id="tickArch"') < page.indexOf('1 · Issues and fixes'), 'card sits right after the T139 Feed health card');
  ok(page.includes("fetch('/api/ticks/status'"), 'reads GET /api/ticks/status');
  const t140 = page.split('/* T140: tick archive card')[1] || '';
  ok(t140 && !/POST/.test(t140) && !/method\s*:/i.test(t140) && !/method\s*:/i.test(mod) && !/fetch\(/.test(mod), '0 POST (page script names no method; the module does no fetch at all)');
  ok(/\.catch\(function \(e\) \{ if \(window\.agCatch\) window\.agCatch\('data-panel\.ticks', e\)/.test(t140), 'the catch goes through agCatch (not silent)');
  const css = (page.match(/\/\* T140[\s\S]*?<\/style>/) || [''])[0];
  ok(css && !/overflow(-[xy])?\s*:\s*(auto|scroll)/.test(css) && !/max-height/.test(css), 'card CSS has no inner scroll / max-height');
  ok(!/try\s*\{/.test(mod) && !/catch\s*\(/.test(mod), 'module has no catch at all (nothing silent)');
  ok(!/telegram/i.test(mod) && !/telegram/i.test(css) && !/telegram/i.test(t140), 'Telegram never rendered');
}

console.log(`\nui-ticks: ${pass} passed`);
