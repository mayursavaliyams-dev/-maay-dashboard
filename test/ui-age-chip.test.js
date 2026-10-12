/**
 * ui-age-chip — T143: age / STALE / computing… chip for S1's cached slow routes (T40), docs/233 §T143.
 * Run: node test/ui-age-chip.test.js
 *
 * @test:regression @test:unit
 *
 *   · public/js/age-chip.js formats the payload's age ("computed 42 s ago", "as of HH:MM:SS" IST);
 *   · stale:true (or age past the payload's own snapshot.maxAgeSec) → amber STALE chip;
 *   · 202 / pending:true → "computing…", NOT usable (its empty containers are never rendered as "no rows");
 *     re-asked at most once per 10 s (fake timers + fake clock), paused while the tab is hidden, stops after
 *     6 re-asks with "still computing — retry", and the retry button asks once more;
 *   · 200 without computedAt / ageSec → not usable ("age unknown — not shown"); 503 / no answer → not usable;
 *   · the page painters (dashboard paintRegimeBox + renderNow, capture paintAccuracyFrom) cut out and run in a vm:
 *     no data is painted from an answer without its age;
 *   · static: every live public page / module that names a cached route loads age-chip.js and reads it through
 *     AgeChip.loader (retired pages excluded); no raw fetch of those routes is left.
 *   Fixture payloads are FIXTURES shaped like the live replies of 2026-10-13 00:41 IST — nothing talks to the server.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const AC = require(path.join(PUB, 'js', 'age-chip.js'));
const SRC = read('js/age-chip.js');

console.log('ui-age-chip (T143: computedAt / ageSec / stale chip; 202 → computing… with retry ≤ 1 per 10 s)');

// ── formatting ──────────────────────────────────────────────────────────────
ok(AC.fmtAge(42) === '42 s' && AC.fmtAge(2.2) === '2 s' && AC.fmtAge(0) === '0 s' && AC.fmtAge(-3) === '0 s', 'seconds: 42 → "42 s", 2.2 → "2 s", negative → "0 s"');
ok(AC.fmtAge(300) === '5 min' && AC.fmtAge(7500) === '2 h 5 min' && AC.fmtAge(100000) === '1 d 3 h', 'minutes / hours / days');
ok(AC.fmtAge(null) === null && AC.fmtAge(undefined) === null && AC.fmtAge(NaN) === null && AC.fmtAge('42') === null, 'null / NaN / string → null (never "0 s")');
ok(AC.asOf('2026-10-12T19:11:34.466Z') === '00:41:34', 'asOf → HH:MM:SS in IST (19:11:34Z → 00:41:34)');
ok(AC.asOf(null) === null && AC.asOf('nope') === null, 'asOf of a missing / bad time → null');

// ── fixtures (FIXTURE — shapes of the live replies) ─────────────────────────
const snap = (max, extra) => Object.assign({ name: 'regime', maxAgeSec: max, refreshing: false }, extra || {});
const FIX = {
  regimeFresh: { ok: true, regimes: { NIFTY: { verdict: 'SELL-ON', score: 71, components: { ivPercentile: 62 } } }, generatedAt: '2026-10-12T19:11:34.466Z', computedAt: '2026-10-12T19:11:34.466Z', ageSec: 2.2, stale: false, snapshot: snap(60) },
  regimeStale: { ok: true, regimes: { NIFTY: { verdict: 'REDUCE', score: 40 } }, computedAt: '2026-10-12T19:00:00.000Z', ageSec: 180, stale: true, snapshot: snap(60, { refreshing: true }) },
  pending: { ok: false, pending: true, reason: 'COMPUTING', regimes: {}, computedAt: null, ageSec: null, stale: true, snapshot: snap(60, { refreshing: true }), detail: 'regime: the first computation is still running (3.1s so far). Nothing has been computed yet — this is NOT an empty answer. Ask again in a few seconds.' },
  failed: { ok: false, reason: 'COMPUTE_FAILED', error: 'chain timeout', signals: [], computedAt: null, ageSec: null, stale: true, snapshot: snap(45) },
  noAge: { ok: true, signals: [{ inst: 'NIFTY', engines: { pattern: 'BUY' }, agreeN: 3 }] },
  accuracy: { ok: true, sessions: 4, signalsExamined: 120, unverifiable: 3, source: 'opt-candles', yardstick: 'R', ambiguousRule: 'x', gate: { minSessions: 20, minPerClass: 30 }, classes: { START: { n: 15, r1Pct: 27, r2Pct: 10, r3Pct: 3, stoppedPct: 60, sufficient: false } }, computedAt: '2026-10-12T19:11:29.843Z', ageSec: 7.9, stale: false, snapshot: snap(120) }
};

// ── describe ────────────────────────────────────────────────────────────────
let d = AC.describe(FIX.regimeFresh, 200);
ok(d.state === 'fresh' && d.usable && d.text === 'computed 2 s ago' && !/STALE/.test(d.text), 'fresh 200 → "computed 2 s ago", usable');
ok(/As of 00:41:34 IST/.test(d.title) && /STALE after 60 s/.test(d.title) && /T40/.test(d.title), 'tooltip: "As of 00:41:34 IST", the server\'s stale limit, the source');
d = AC.describe(FIX.regimeStale, 200);
ok(d.state === 'stale' && d.usable && d.text === 'STALE · computed 3 min ago', 'stale:true → "STALE · computed 3 min ago" (data still shown, with its age)');
ok(/age-chip--stale/.test(AC.chipHtml(d)) && /\.age-chip--stale[^{]*\{color:var\(--amber/.test(SRC), 'stale chip is the amber class');
ok(/refresh is running/.test(d.title), 'tooltip says a refresh is running when the snapshot says so');
d = AC.describe(Object.assign({}, FIX.regimeFresh, { ageSec: 50 }), 200, { elapsedSec: 20 });
ok(d.state === 'stale' && d.text === 'STALE · computed 70 s ago', 'a fresh payload aged past its own maxAgeSec on screen turns STALE (50 s + 20 s > 60 s)');
d = AC.describe(FIX.pending, 202);
ok(d.state === 'pending' && !d.usable && d.text === 'computing…' && /NOT an empty answer/.test(d.title), '202 → "computing…", not usable, tooltip quotes the server detail');
ok(AC.describe(Object.assign({}, FIX.pending), 200).state === 'pending', 'pending:true in a 200 body is still pending');
d = AC.describe(FIX.failed, 503);
ok(d.state === 'failed' && !d.usable && /chain timeout/.test(d.text) && /age-chip--failed/.test(AC.chipHtml(d)), '503 COMPUTE_FAILED → "not computed — chain timeout", not usable');
d = AC.describe(FIX.noAge, 200);
ok(d.state === 'noage' && !d.usable && d.text === 'age unknown — not shown', '200 without computedAt / ageSec → NOT usable ("age unknown — not shown")');
ok(!AC.describe(null, 0).usable && AC.describe(null, 0).state === 'failed', 'no answer → failed, not usable');
ok(AC.describe({ ok: true, computedAt: '2026-10-12T19:11:34.466Z', stale: false }, 200, { nowMs: Date.parse('2026-10-12T19:12:04.466Z') }).text === 'computed 30 s ago', 'computedAt only → age from computedAt');
ok(/&lt;b&gt;/.test(AC.chipHtml(AC.describe({ ok: false, reason: 'COMPUTE_FAILED', error: '<b>x</b>' }, 503))), 'a backend error is escaped in the chip');
ok(AC.compact({ state: 'fresh', ageSec: 42 }) === '42 s' && AC.compact({ state: 'stale', ageSec: 180 }) === 'STALE 3 min' && AC.compact({ state: 'pending' }) === 'computing…' && AC.compact(null) === '—', 'compact forms (null → "—")');

// ── loader with fake timers + fake clock ────────────────────────────────────
function harness(replies, docExtra) {
  const H = { t: 0, timers: [], fetchAt: [], results: [], listeners: {} };
  H.doc = Object.assign({ hidden: false, addEventListener: (ev, fn) => { H.listeners[ev] = fn; } }, docExtra || {});
  let k = 0;
  H.L = AC.loader('/api/regime', {
    live: false, doc: H.doc, now: () => H.t,
    fetch: () => { H.fetchAt.push(H.t); const r = replies[Math.min(k++, replies.length - 1)]; return Promise.resolve({ status: r[0], json: () => Promise.resolve(r[1]) }); },
    setTimeout: (fn, ms) => { const id = H.timers.length + 1; H.timers.push({ id, due: H.t + ms, fn, done: false }); return id; },
    clearTimeout: (id) => { const x = H.timers.find((y) => y.id === id); if (x) x.done = true; },
    onResult: (res) => H.results.push(res)
  });
  H.advance = async (ms) => {   // move the clock in 1 s steps, firing due timers
    const end = H.t + ms;
    while (H.t < end) {
      H.t = Math.min(end, H.t + 1000);
      for (const x of H.timers) if (!x.done && x.due <= H.t) { x.done = true; x.fn(); await new Promise((r) => setImmediate(r)); }
      await new Promise((r) => setImmediate(r));
    }
  };
  return H;
}
const minGap = (a) => a.slice(1).reduce((m, v, i) => Math.min(m, v - a[i]), Infinity);

(async () => {
  // 1) a route that stays PENDING; the page itself also calls load() every second
  let H = harness([[202, FIX.pending]]);
  let r = await H.L.load();
  ok(r.state === 'pending' && !r.usable && H.fetchAt.length === 1, 'first 202 → pending, one GET');
  ok(H.L.state().timer && H.timers[0].due === 10000, 'a retry is scheduled exactly 10 s after the ask');
  r = await H.L.load();
  ok(r.skipped && H.fetchAt.length === 1, 'a page poll inside the 10 s does NOT fetch (returns the pending state)');
  for (let s = 0; s < 120; s++) { await H.advance(1000); await H.L.load(); }
  ok(minGap(H.fetchAt) >= 10000, 're-asks are ≥ 10 s apart over 2 min of 1-per-second page polls (min gap ' + minGap(H.fetchAt) + ' ms)');
  ok(H.fetchAt.length === 1 + AC.MAX_RETRIES, 'stops after ' + AC.MAX_RETRIES + ' re-asks (' + H.fetchAt.length + ' GETs in 2 min, not 120)');
  ok(H.L.state().stuck && !H.L.state().timer, 'after the cap: stuck, no timer left running');
  const last = H.results[H.results.length - 1];
  ok(last.state === 'stuck' && last.text === 'still computing — retry', 'the last re-ask reports "still computing — retry"');
  ok(/data-age-retry/.test(AC.chipHtml(last)) && /<button type="button"/.test(AC.chipHtml(last)), 'stuck chip carries a retry button');
  const before = H.fetchAt.length;
  await H.L.retry();
  ok(H.fetchAt.length === before + 1, 'retry → exactly one more GET');

  // 2) PENDING then computed: the loader's own re-ask reaches the page through onResult
  H = harness([[202, FIX.pending], [200, FIX.regimeFresh]]);
  await H.L.load();
  await H.advance(10000);
  const got = H.results[H.results.length - 1];
  ok(H.fetchAt.length === 2 && got && got.usable && got.state === 'fresh' && got.payload.regimes.NIFTY.verdict === 'SELL-ON', '202 → re-ask at 10 s → 200 handed to the page via onResult');
  ok(!H.L.state().timer && !H.L.state().pending, 'a computed answer clears the pending state and the timer');
  await H.advance(1000); r = await H.L.load();
  ok(H.fetchAt.length === 3 && !r.skipped, 'once computed, the page cadence applies again (no 10 s gate on a fresh route)');

  // 3) hidden tab: no re-ask while hidden; resumes on visibilitychange
  H = harness([[202, FIX.pending]]);
  await H.L.load();
  H.doc.hidden = true;
  await H.advance(60000);
  ok(H.fetchAt.length === 1 && H.L.state().waitVisible, 'tab hidden → the due re-ask is held (1 GET in 60 s)');
  H.doc.hidden = false; H.listeners.visibilitychange();
  await H.advance(1000);
  ok(H.fetchAt.length === 2, 'tab visible again → one re-ask (already ≥ 10 s since the last)');

  // 4) a network failure is counted (agCatch), never silent, and not usable
  const L4 = AC.loader('/api/confirmed-signals', { live: false, doc: { hidden: false, addEventListener() {} }, fetch: () => Promise.reject(new Error('offline')) });
  r = await L4.load();
  ok(r.state === 'failed' && !r.usable && globalThis.agCatch.counts['age-chip.fetch /api/confirmed-signals'].n === 1, 'network error → failed, counted in agCatch');

  // ── page painters run in a vm: nothing painted without age ─────────────────
  const cut = (src, start, end) => { const i = src.indexOf(start); const j = src.indexOf(end, i); assert.ok(i >= 0 && j > i, 'cut ' + start); return src.slice(i, j); };
  const fakeEl = () => ({ innerHTML: '', textContent: '', className: '', title: '' });
  const resOf = (p, st) => { const x = AC.describe(p, st); return Object.assign({ status: st, payload: p }, x); };

  const dash = read('dashboard.html');
  const els = { regimeBox: fakeEl(), tvNow: fakeEl() };
  const ctx = vm.createContext({ document: { getElementById: (id) => els[id] }, window: {}, String, Math, AgeChip: AC });
  vm.runInContext(cut(dash, 'function paintRegimeBox(res) {', '\nasync function load()'), ctx);
  ctx.paintRegimeBox(resOf(FIX.pending, 202));
  ok(/still being computed/.test(els.regimeBox.innerHTML) && !/score/.test(els.regimeBox.innerHTML), 'dashboard regime: 202 → "still being computed", no gauges');
  ctx.paintRegimeBox(resOf({ ok: true, regimes: { NIFTY: { verdict: 'SELL-ON', score: 71 } } }, 200));
  ok(/not shown — age unknown/.test(els.regimeBox.innerHTML) && !/SELL-ON/.test(els.regimeBox.innerHTML), 'dashboard regime: a 200 with no age → not shown (no verdict painted)');
  ctx.paintRegimeBox(resOf(FIX.regimeFresh, 200));
  ok(/SELL-ON/.test(els.regimeBox.innerHTML) && /score 71\/100/.test(els.regimeBox.innerHTML) && /IVP 62/.test(els.regimeBox.innerHTML) && /PCR —/.test(els.regimeBox.innerHTML), 'dashboard regime: aged 200 → gauges painted, missing → "—"');

  const ctx2 = vm.createContext({ document: { getElementById: (id) => els[id] }, String });
  vm.runInContext('function esc(s){return String(s).replace(/[&<>"]/g,"");}' + cut(dash, 'function renderNow(res){', '\n  function j(u)'), ctx2);
  ctx2.renderNow(resOf(Object.assign({}, FIX.pending, { signals: [] }), 202));
  ok(/still computing/.test(els.tvNow.innerHTML) && !/No signal rows/.test(els.tvNow.innerHTML), 'dashboard engine votes: 202 → "still computing", never "No signal rows"');
  ctx2.renderNow(resOf(FIX.noAge, 200));
  ok(/not shown/.test(els.tvNow.innerHTML) && !/NIFTY/.test(els.tvNow.innerHTML), 'dashboard engine votes: 200 without age → not shown');
  ctx2.renderNow(resOf(Object.assign({}, FIX.noAge, { computedAt: '2026-10-12T19:11:34.469Z', ageSec: 2.7, stale: false }), 200));
  ok(/NIFTY/.test(els.tvNow.innerHTML) && /3\/4/.test(els.tvNow.innerHTML), 'dashboard engine votes: aged 200 → rows painted');

  const cap = read('capture.html');
  const accEl = fakeEl();
  const ctx3 = vm.createContext({ document: { getElementById: () => accEl }, BarsChip: { after() {} }, Object });
  vm.runInContext(cut(cap, 'function paintAccuracyFrom(res) {', '\n  paintAccuracy();'), ctx3);
  ctx3.paintAccuracyFrom(resOf(FIX.pending, 202));
  ok(accEl.textContent === 'ACCURACY · computing…', 'capture accuracy: 202 → "ACCURACY · computing…" (was "unresolved")');
  ctx3.paintAccuracyFrom(resOf(Object.assign({}, FIX.accuracy, { computedAt: undefined, ageSec: undefined }), 200));
  ok(accEl.textContent === 'ACCURACY · unresolved' && !/session/.test(accEl.textContent), 'capture accuracy: 200 without age → no figures');
  ctx3.paintAccuracyFrom(resOf(FIX.accuracy, 200));
  ok(accEl.textContent === 'ACCURACY · 4/20 sessions', 'capture accuracy: aged 200 → "ACCURACY · 4/20 sessions"');

  // ── static: every live page / module naming a cached route uses the helper ──
  const ROUTES = ['/api/regime', '/api/event-filter', '/api/confirmed-signals', '/api/gamma-blast/detect', '/api/opt-at-low/accuracy', '/api/ami-signals/build-symbols'];
  const routeRe = new RegExp('(' + ROUTES.map((x) => x.replace(/[/.]/g, (c) => '\\' + c)).join('|') + ')(?![-\\w/])');
  const files = [];
  (function walk(dir, rel) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (e.name === 'js') walk(path.join(dir, e.name), rel + e.name + '/'); continue; }
    if (/\.(html|js)$/.test(e.name)) files.push(rel + e.name);
  } })(PUB, '');
  const retired = (f) => f.endsWith('.html') && /<html[^>]*data-retired/.test(read(f));
  const users = files.filter((f) => f !== 'js/age-chip.js' && routeRe.test(read(f)) && !retired(f));
  ok(users.sort().join(',') === 'capture.html,dashboard.html', 'live readers of the cached routes = capture.html, dashboard.html (got ' + users.join(', ') + ')');
  for (const f of users) {
    const src = read(f);
    ok(/<script src="\/js\/age-chip\.js"><\/script>/.test(src), f + ' loads /js/age-chip.js');
    for (const rt of ROUTES) {
      if (!new RegExp(rt.replace(/[/.]/g, (c) => '\\' + c) + '(?![-\\w/])').test(src)) continue;
      ok(new RegExp('AgeChip\\.loader\\([^)]*' + rt.replace(/[/.]/g, (c) => '\\' + c)).test(src), f + ' reads ' + rt + ' through AgeChip.loader');
      ok(!new RegExp('(fetch|jget|j)\\([^)]*' + rt.replace(/[/.]/g, (c) => '\\' + c) + '[`\'"]').test(src), f + ' has no raw fetch of ' + rt + ' left');
    }
  }
  ok(/data-retired/.test(read('signals4.html')) && routeRe.test(read('signals4.html')), 'signals4.html (retired, scripts never run) is excluded on purpose');

  // ── hygiene ────────────────────────────────────────────────────────────────
  ok(!/catch\s*(\([_a-zA-Z]*\)\s*)?\{\s*\}/.test(SRC) && !/\.catch\(function\s*\(\)\s*\{\s*\}\)/.test(SRC), 'no silent catch in age-chip.js');
  ok((SRC.match(/setInterval\(/g) || []).length === 1 && /if \(document\.hidden\) return;/.test(SRC), 'one shared 10 s repaint timer, skipped while hidden');
  ok(!/method\s*:\s*['"]POST/i.test(SRC) && !/telegram/i.test(SRC), 'no POST, no Telegram');
  ok(!/overflow(-y)?\s*:\s*(auto|scroll)/.test(SRC), 'chip adds no inner scrollbar');

  console.log('\nui-age-chip: ' + pass + ' passed');
})().catch((e) => { console.error(e); process.exit(1); });
