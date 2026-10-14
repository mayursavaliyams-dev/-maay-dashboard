/**
 * ui-subs — T231 WS subscriptions card on /data-panel.html (docs/233-UI-FOLLOWUPS.md "T231"; backend docs/260).
 * Run: node test/ui-subs.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/subs-card.js in node, fed the REAL payloads
 *   (test/fixtures/ui-subs-2026-10-14.json, captured ~19:33 IST, market closed, dry-run):
 *   mode DRY-RUN / LIVE / KILL / OFF, dry-run says "planned, not sent", plan null → "no plan yet",
 *   over budget → amber + the backend report text, protection unknown → amber "no drop this tick",
 *   errors → red, null → "—" (never 0), endpoint error → "subscription status unavailable", report why as sent.
 * Source half: data-panel.html loads the module, GET only (0 POST), never GET /plan (it writes state),
 *   its catch goes through agCatch, no inner scrollbar rule in the card CSS, no Telegram.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const SB = require(path.join(PUB, 'js', 'subs-card.js'));
const F = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-subs-2026-10-14.json'), 'utf8'));
const page = fs.readFileSync(path.join(PUB, 'data-panel.html'), 'utf8');
const mod = fs.readFileSync(path.join(PUB, 'js', 'subs-card.js'), 'utf8');
const clone = (o) => JSON.parse(JSON.stringify(o));
const card = (h, k) => (h.split('data-k="' + k + '"')[1] || '').split('data-k=')[0];

console.log('ui-subs (T231: mode, dry-run words, plan, budget, protection, errors, null, unavailable, report, 0 POST, no /plan)');

// ── real fixture shape ──
{
  ok(F.statusFirst.ok === true && F.statusFirst.plan === null && F.statusFirst.mode.dryRun === true, 'real status before any plan: dry-run, plan null');
  ok(F.statusAfterPlan.plan && F.statusAfterPlan.plan.budget && F.statusAfterPlan.plan.protection && Array.isArray(F.statusAfterPlan.plan.noPrice), 'real status after a plan has budget / protection / noPrice');
  ok(F.report.ok === true && F.report.rows === 0 && typeof F.report.why === 'string', 'real report with no log: rows 0 + why');
}

// ── real payloads render ──
{
  const h = SB.html(F.statusFirst, F.report, { marketOpen: false });
  ok(/data-mode="dry"/.test(h) && /DRY-RUN/.test(h) && /nothing is subscribed or dropped/.test(h), 'dry-run → DRY-RUN pill + "nothing is subscribed or dropped"');
  ok(/MARKET CLOSED/.test(h) && /no plan since the bot started — not live/.test(h), 'closed + no plan → banner says so, "not live"');
  ok(/no plan yet — the manager plans every minute 09:15–15:30/.test(card(h, 'plan')), 'plan null → "no plan yet" with the plan window');
  ok(/861 \/ 5,000 \(17\.2 %\)/.test(card(h, 'feed')), 'connection wanted / cap / pct as sent (861 / 5,000, 17.2 %)');
  ok(/planned, not sent/.test(card(h, 'hour')), 'last hour in dry-run → "planned, not sent"');
  ok(card(h, 'report').includes(SB.esc(F.report.why)), 'report rows 0 → the backend why as sent');
  const a = SB.html(F.statusAfterPlan, F.report, { marketOpen: false }), p = card(a, 'plan');
  ok(/2,979/.test(p) && /2,554/.test(p) && /Adds \(planned, not sent\)/.test(p), 'last plan: required 2,979, adds 2,554 "planned, not sent"');
  ok(/3,639/.test(p) && /Connections needed<\/span><b>1</.test(p) && !/OVER BUDGET/.test(p) && !/sb-amber/.test(a.split('data-k="plan"')[0].slice(-60)), 'budget available 3,639, 1 connection, not over → no amber');
  ok(/no live price → no band: NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX/.test(p), 'noPrice indices listed as sent');
  ok(/2 open paper legs · 0 recent alerts · 0 running strikes · 1 results-day stocks/.test(p) && !/protection unknown/.test(p), 'protection counts as sent, none unknown');
  ok(/last plan \d\d:\d\d:\d\d IST, 2026-10-14 — not live/.test(a), 'closed + plan → last plan time + day');
}

// ── modes ──
{
  const k = clone(F.statusFirst); k.mode.killSwitch = true;
  ok(SB.modeOf(k.mode) === 'kill' && /KILL SWITCH/.test(SB.html(k, null, {})), 'killSwitch → KILL SWITCH');
  const o = clone(F.statusFirst); o.mode.enabled = false;
  ok(SB.modeOf(o.mode) === 'off' && /OFF/.test(SB.html(o, null, {})), 'enabled false → OFF');
  const l = clone(F.statusAfterPlan); l.mode.dryRun = false; l.lastHour.dryRun = false;
  const lh = SB.html(l, null, { marketOpen: true });
  ok(SB.modeOf(l.mode) === 'live' && /pill ok">LIVE/.test(lh) && /Adds \(sent\)/.test(card(lh, 'plan')) && /\(sent\)/.test(card(lh, 'hour')), 'dryRun false → LIVE, adds / last hour say "sent"');
  ok(!/MARKET CLOSED/.test(lh), 'market open → no closed banner');
  const n = clone(F.statusFirst); delete n.mode;
  ok(/mode not sent/.test(SB.html(n, null, {})), 'mode missing → "mode not sent", never a guessed mode');
}

// ── over budget / protection unknown / errors ──
{
  const b = clone(F.statusAfterPlan); b.plan.budget.over = true; b.plan.budget.needConnections = 2;
  b.plan.budget.report = 'required 4,700 + other 861 need 2 connection(s) of 4500; extra connections are OFF <b>';
  const h = SB.html(b, null, {});
  ok(/sb-amber" data-k="plan"/.test(h) && /OVER BUDGET/.test(card(h, 'plan')), 'budget over → amber + OVER BUDGET');
  ok(card(h, 'plan').includes('extra connections are OFF &lt;b&gt;'), 'budget report text shown as sent, escaped');
  const u = clone(F.statusAfterPlan); u.plan.protection.unknown = 'positions unreadable';
  ok(/sb-amber" data-k="plan"/.test(SB.html(u, null, {})) && /protection unknown: positions unreadable → no drop this tick/.test(SB.html(u, null, {})), 'protection unknown → amber + "no drop this tick"');
  const t = clone(F.statusAfterPlan); t.plan.trims = [{ tier: 'stock', from: 3, to: 2, removed: 426 }];
  ok(/&quot;removed&quot;:426/.test(card(SB.html(t, null, {}), 'plan')), 'trims listed as sent');
  const e = clone(F.statusFirst); e.stats.errors = 3; e.stats.lastError = 'tick: <x>';
  const eh = SB.html(e, null, {});
  ok(/sb-red" data-k="health"/.test(eh) && /ERRORS/.test(card(eh, 'health')) && /last error: tick: &lt;x&gt;/.test(eh), 'errors > 0 → red + last error escaped');
  ok(!/sb-red/.test(SB.html(F.statusFirst, null, {})), 'real 0 errors → not red');
  const kp = clone(F.statusFirst); kp.plan = { at: '2026-10-15T04:00:00Z', killSwitch: true };
  ok(/KILL SWITCH/.test(card(SB.html(kp, null, {}), 'plan')) && /nothing planned/.test(SB.html(kp, null, {})), 'plan with killSwitch → "nothing planned"');
}

// ── null → "—" ──
{
  const n = clone(F.statusAfterPlan);
  n.connections = [{ id: 1, count: null, cap: null, pct: null, subscribed: null }]; n.queue = null;
  n.lastHour = { adds: null, drops: null, trims: null, dryRun: true }; n.stats = { plans: null, planMs: null, triggerMoves: null, errors: null, lastError: null, alerts: null, sentBatches: null };
  n.plan.required = null; n.plan.adds = null; n.plan.missingRequired = null; n.plan.oldestMissingMin = null; n.plan.budget = null; n.plan.protection = null;
  const h = SB.html(n, null, { marketOpen: true });
  ok(/— \/ — \(—\)/.test(card(h, 'feed')) && /sb-ha">—</.test(h) && /sb-req">—</.test(h) && /sb-adds">—</.test(h) && /sb-miss">—</.test(h) && /sb-avail">—</.test(h), 'null counts / budget → "—"');
  ok(/Oldest missing<\/span><b>—</.test(h) && /Never dropped: —/.test(h), 'null oldest age / protection → "—"');
  ok(!/>0</.test(card(h, 'hour')) && !/>0</.test(card(h, 'health')), 'no fake 0 anywhere for null');
  const nc = clone(F.statusFirst); nc.connections = [];
  ok(/Connections<\/span><b>—</.test(SB.html(nc, null, {})), 'no connection rows → "—"');
}

// ── endpoint errors ──
{
  ok(SB.html(null, null, {}).includes('subscription status unavailable'), 'null body → "subscription status unavailable"');
  const e = SB.html({ ok: false, error: '"><script>x</script>' }, null, {});
  ok(e.includes('subscription status unavailable') && !e.includes('<script>') && !/data-k=/.test(e), 'ok:false → the text only, escaped tooltip, no stale numbers');
  ok(/day report unavailable — boom/.test(SB.html(F.statusFirst, { ok: false, error: 'boom' }, {})) && /day report unavailable/.test(SB.html(F.statusFirst, null, {})), 'report error → "day report unavailable" with reason');
}

// ── report with a log ──
{
  const r = { ok: true, day: '2026-10-15', dryRun: true, totals: { adds: 2554, drops: 40, trimEvents: 0 }, byHourIST: { '10': { adds: 30, drops: 20, trims: 0 }, '09': { adds: 2524, drops: 20, trims: 0 } }, topDropStocks: [['RELIANCE', 4], ['<i>X</i>', 2]] };
  const h = card(SB.html(F.statusFirst, r, {}), 'report');
  ok(/Day report 2026-10-15<\/b> <i class="mut">\(planned, not sent\)/.test(h) && /adds 2,554 · drops 40 · trim events 0/.test(h), 'report totals with dry-run words');
  ok(h.indexOf('09:00') < h.indexOf('10:00') && /09:00<\/span> adds 2,524/.test(h), 'hours sorted, per-hour counts as sent');
  ok(/dropped most: RELIANCE 4 · &lt;i&gt;X&lt;\/i&gt; 2/.test(h), 'top dropped stocks escaped');
}

// ── page wiring ──
{
  ok(/<script src="\/js\/subs-card\.js[^"]*"><\/script>/.test(page) && page.includes('id="subs"'), 'data-panel.html loads the module and has the card slot');
  ok(page.indexOf('id="p2"') < page.indexOf('id="subs"') && page.indexOf('id="subs"') < page.indexOf('1 · Issues and fixes'), 'card sits after 0c Phase 2, before section 1');
  const t231 = page.split('/* T231: WS subscriptions card')[1] || '';
  ok(t231.includes("getJ('/api/subscriptions/status')") && t231.includes("getJ('/api/subscriptions/report')"), 'reads GET /status + /report');
  ok(!/subscriptions\/plan'|subscriptions\/plan\?/.test(page) && !/fetch\(/.test(mod), 'never GETs /api/subscriptions/plan (it writes state); the module does no fetch');
  ok(t231 && !/POST/.test(t231) && !/method\s*:/i.test(t231) && !/method\s*:/i.test(mod), '0 POST (no method anywhere)');
  ok(/\.catch\(function \(e\) \{ if \(window\.agCatch\) window\.agCatch\('data-panel\.subs', e\)/.test(t231), 'the catch goes through agCatch (not silent)');
  const css = (page.match(/\/\* T231[\s\S]*?<\/style>/) || [''])[0];
  ok(css && !/overflow(-[xy])?\s*:\s*(auto|scroll)/.test(css) && !/max-height/.test(css), 'card CSS has no inner scroll / max-height');
  ok(!/try\s*\{/.test(mod) && !/catch\s*\(/.test(mod), 'module has no catch at all (nothing silent)');
  ok(!/telegram/i.test(mod) && !/telegram/i.test(css) && !/telegram/i.test(t231), 'Telegram never rendered');
}

console.log(`\nui-subs: ${pass} passed`);
