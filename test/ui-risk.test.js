/**
 * ui-risk — T106 Account risk panel on /option-system.html (docs/233-UI-FOLLOWUPS.md "T106 Account risk panel").
 * Run: node test/ui-risk.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/risk-panel.js in node, fed the risk-module status() fixture
 * (public/js/fixtures/risk-module-status.json, captured 2026-10-12 with node risk-module.js) and hand-made answers:
 *   · value / limit formatting (₹ with English digits, sign, Indian grouping; counts);
 *   · HIT only from the backend's wouldBlock; NEAR at ≥ 70 % of the backend limit; OK below;
 *   · PARTIAL scope (scope own, openUnknown, partial daily loss, unreadable) — never COMPLETE silently;
 *   · null → "—"; endpoint missing → "risk data unavailable"; canEnter absent → "not exposed";
 *   · every API string escaped.
 * Source half: no POST / method / order / enable control in the panel script; the page wires it.
 * Browser half (1366 / 390, no page scroll, console) is a headless Edge run — reports/ui/2026-10-12/t106-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const R = require(path.join(PUB, 'js', 'risk-panel.js'));
const src = fs.readFileSync(path.join(PUB, 'js', 'risk-panel.js'), 'utf8');
const page = fs.readFileSync(path.join(PUB, 'option-system.html'), 'utf8');
const FX = JSON.parse(fs.readFileSync(path.join(PUB, 'js', 'fixtures', 'risk-module-status.json'), 'utf8'));
const EVIL = '<img src=x onerror=alert(1)>';
const clone = (o) => JSON.parse(JSON.stringify(o));

console.log('ui-risk (T106: value/limit, NEAR/HIT, PARTIAL scope, null, unavailable, no POST, escaping)');

/* formatting */
ok(R.rupee(-1200) === '₹-1,200' && R.rupee(-893.3) === '₹-893' && R.rupee(150000) === '₹1,50,000' && R.rupee(0) === '₹0', 'rupee: ₹-1,200 · ₹-893 · ₹1,50,000 · ₹0 (English digits, sign before digits)');
ok(R.rupee(null) === '—' && R.rupee(undefined) === '—' && R.rupee('x') === '—', 'rupee: null / undefined / non-number → "—"');
let v = R.ruleView('max_daily_loss_rs', { limit: 5000, current: -1200, wouldBlock: false });
ok(v.text === '₹-1,200 / ₹-5,000', 'daily loss reads "₹-1,200 / ₹-5,000"');
ok(v.state === 'OK' && Math.abs(v.pct - 0.24) < 1e-9, 'daily loss 24 % used → OK, bar 24 %');
v = R.ruleView('max_open_trades', { limit: 3, current: 1, wouldBlock: false });
ok(v.text === '1 / 3' && v.state === 'OK', 'open trades "1 / 3" OK');

/* thresholds */
ok(R.NEAR_AT === 0.7, 'NEAR threshold is 70 %');
ok(R.ruleView('max_daily_loss_rs', { limit: 5000, current: -3500, wouldBlock: false }).state === 'NEAR', 'daily loss exactly 70 % → NEAR');
ok(R.ruleView('max_daily_loss_rs', { limit: 5000, current: -3499, wouldBlock: false }).state === 'OK', 'daily loss 69.98 % → OK');
ok(R.ruleView('max_trades_per_day', { limit: 6, current: 5, wouldBlock: false }).state === 'NEAR', 'trades 5 / 6 not blocked → NEAR');
ok(R.ruleView('max_trades_per_day', { limit: 6, current: 6, wouldBlock: true }).state === 'HIT', 'trades 6 / 6 wouldBlock → HIT');
ok(R.ruleView('max_trades_per_day', { limit: 6, current: 9, wouldBlock: false }).state === 'NEAR', 'HIT comes ONLY from the backend wouldBlock: 9 / 6 without it is NEAR, not HIT');
ok(R.ruleView('stop_after_consecutive_losses', { limit: 2, current: 0, wouldBlock: true }).state === 'HIT', 'backend wouldBlock wins even at 0 / 2');
ok(R.ruleView('max_daily_loss_rs', { limit: 5000, current: 800, wouldBlock: false }).pct === 0, 'a profit day uses 0 % of the loss limit');
ok(R.ruleView('max_open_trades', { limit: 3, current: 37, wouldBlock: true }).pct === 1, 'bar capped at 100 %');

/* null */
v = R.ruleView('max_daily_loss_rs', { limit: 5000, current: null, wouldBlock: false });
ok(v.text === '— / ₹-5,000' && v.state === '—' && v.pct === null, 'current null → "—", state "—", no bar (never 0)');
v = R.ruleView('max_open_trades', { limit: null, current: 2, wouldBlock: false });
ok(v.text === '2 / —' && v.state === '—', 'limit null → "—"');
ok(R.ruleView('max_open_trades', undefined).text === '— / —', 'missing rule → "— / —"');

/* scope */
let sv = R.scopeView(FX);
ok(sv.partial === true && sv.reasons.some((r) => /strangle-engine, trend-ride-engine/.test(r)), 'fixture (account): PARTIAL — strangle-engine, trend-ride-engine open not persisted');
ok(sv.books.length === FX.perSource.length && sv.books[0].id === 'strangle-engine', 'every book from perSource is listed');
const full = clone(FX); full.rules.max_open_trades.openUnknown = null; full.rules.max_daily_loss_rs.partial = null; full.rules.max_daily_loss_rs.note = null; full.unreadable = [];
ok(R.scopeView(full).partial === false, 'no excluded book → COMPLETE');
const nt = clone(full); nt.rules.max_daily_loss_rs.note = 'unrealised P&L is not on disk → not included';
ok(R.scopeView(nt).partial === true && /unrealised P&L is not on disk/.test(R.scopeView(nt).reasons.join()), 'T144: daily-loss note (unrealised not included) alone → PARTIAL with the backend words');
ok(R.scopeView({ ...full, scope: 'own' }).partial === true && /NOT included/.test(R.scopeView({ ...full, scope: 'own' }).reasons[0]), 'scope own → PARTIAL "other paper books are NOT included"');
const pd = clone(full); pd.rules.max_daily_loss_rs.partial = '3 closed trade(s) have no ₹ P&L (not counted)';
ok(R.scopeView(pd).partial && /no ₹ P&L/.test(R.scopeView(pd).reasons.join()), 'daily loss partial → PARTIAL with the backend reason');
const ur = clone(full); ur.unreadable = ['data/pop-book.json: Unexpected token'];
ok(R.scopeView(ur).partial && /unreadable ledger/.test(R.scopeView(ur).reasons.join()), 'unreadable ledger → PARTIAL');

/* panel */
let html = R.panelHtml(FX, {});
ok(/₹-893 \/ ₹-10,000/.test(html), 'fixture panel: daily loss ₹-893 / ₹-10,000');
ok(/37 \/ 3/.test(html) && /39 \/ 6/.test(html) && /2 \/ 2/.test(html), 'fixture panel: open 37 / 3, trades 39 / 6, losses 2 / 2');
ok((html.match(/rk-st rk-hit">HIT/g) || []).length === 4, 'fixture panel: 3 numeric rules + one-per-underlying HIT (backend wouldBlock)');
ok(/BANKNIFTY ×1, NIFTY ×34, SENSEX ×2/.test(html), 'one-per-underlying lists the open underlyings with counts');
ok(/PARTIAL/.test(html) && /not enforced — display only/.test(html), 'PARTIAL badge + "not enforced — display only"');
ok(/canEnter not exposed/.test(html), 'no canEnter answer → "not exposed", never a guessed yes/no');
ok(/<b class="rk-hit">yes<\/b>/.test(R.canEnterHtml({ allow: false, reasons: ['NIFTY already has 34 open position(s)'], underlying: 'NIFTY', scope: 'own' })), 'canEnter allow:false → would block: yes + reasons');
ok(/<b class="rk-ok">no<\/b>/.test(R.canEnterHtml({ allow: true, reasons: [], underlying: 'NIFTY', scope: 'own' })), 'canEnter allow:true → would block: no');
ok(/—/.test(R.canEnterHtml({ reasons: [] })), 'canEnter without allow → "—"');
ok(/no open underlying/.test(R.panelHtml(full.rules ? { ...full, rules: { ...full.rules, one_position_per_underlying: { limit: true, current: {}, wouldBlock: false } } } : full, {})), 'empty open map → "no open underlying"');

/* unavailable / error */
ok(/risk data unavailable/.test(R.panelHtml(null, {})) && /risk data unavailable/.test(R.unavailableHtml()), 'no answer → "risk data unavailable"');
ok(/\/api\/risk-module\/status/.test(R.unavailableHtml()), 'unavailable text names the endpoint asked for');
ok(/risk module error: config has no risk section/.test(R.panelHtml({ ok: false, error: 'config has no risk section' }, {})), 'ok:false → the backend error, no rows');

/* escaping */
const bad = clone(FX); bad.asOf = EVIL; bad.perSource[0].id = EVIL; bad.rules.one_position_per_underlying.current = { [EVIL]: 1 }; bad.rules.max_open_trades.openUnknown = [EVIL];
html = R.panelHtml(bad, { canEnter: { allow: false, reasons: [EVIL], underlying: EVIL, scope: EVIL } });
ok(!/<img/.test(html) && /&lt;img/.test(html), 'every API string escaped (asOf, book id, underlying, openUnknown, canEnter reasons)');
ok(!/<img/.test(R.unavailableHtml(EVIL)) && !/<img/.test(R.panelHtml({ ok: false, error: EVIL })), 'error / unavailable text escaped');

/* source: read-only */
const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
ok(!/method\s*:/i.test(code) && !/POST/.test(code) && !/placeOrder|\/order|enable/i.test(code), 'panel script: no method, no POST, no order, no enable call');
ok(/agCatch/.test(code) && !/catch\s*\(\s*\w*\s*\)\s*\{\s*\}/.test(code), 'panel script: catches go through agCatch, none silent');
ok(/STATUS_URL = '\/api\/risk-module\/status'/.test(code) && /STATUS_URL \+ '\?scope='/.test(code) && /'&scope=own'/.test(code), 'status by scope; canEnter asked with the backend default scope own');
ok(/<script src="\/js\/risk-panel\.js[^"]*"><\/script>/.test(page) && /id="riskPanel"/.test(page) && /id="rkFix"[^>]*hidden/.test(page), 'option-system.html wires the panel; FIXTURE badge hidden unless ?riskFixture=1');
ok(/Account risk/.test(page) && /read-only/.test(page), 'page card titled Account risk, read-only');

// ── T116: GET /api/risk-module/status on the live server after S1's 16:18 restart still answers 404 (Express HTML) ──
{
  const LIVE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', 'risk-module-status.404.json'), 'utf8'));
  ok(LIVE.status === 404 && /Cannot GET \/api\/risk-module\/status/.test(LIVE.body), 'live sample: 404 with an HTML "Cannot GET" body (17:05 IST, 2026-10-12)');
  const u = R.unavailableHtml('GET ' + R.STATUS_URL + ' answered HTTP ' + LIVE.status + ' — not on this server');
  ok(/risk data unavailable/.test(u) && /HTTP 404/.test(u) && !/₹/.test(u), 'live 404 → "risk data unavailable" with the status, no rupee figure invented');
}

// ── T144 prep: S1's committed risk-module.mount.js (b95f641e) answers, sampled read-only 2026-10-13 12:3x IST
//    (stub app, real data dir, record:false — the route is not on the live server until S1's after-15:30 restart) ──
const T144 = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-risk-2026-10-13.json'), 'utf8'));
{
  const acc = T144.statusAccount.body, own = T144.statusOwn.body, ce = T144.canEnterNifty.body;
  ok(T144.statusAccount.status === 200 && acc.readOnly === true && acc.ok === true, 'mount sample: status 200, readOnly:true');
  const h = R.panelHtml(acc, { canEnter: ce, underlying: 'NIFTY' });
  ok(/₹-1,096 \/ ₹-10,000/.test(h) && /5 \/ 3/.test(h) && /7 \/ 6/.test(h) && /2 \/ 2/.test(h), 'mount sample panel: daily loss ₹-1,096 / ₹-10,000 · open 5 / 3 · trades 7 / 6 · losses 2 / 2');
  ok((h.match(/rk-st rk-hit">HIT/g) || []).length === 4, 'mount sample: HIT on the 4 rules the backend marks wouldBlock (open, trades, losses, one-per-underlying)');
  ok(/>READ ONLY</.test(h) && /not enforced — display only/.test(h), 'readOnly:true → READ ONLY badge + "not enforced — display only"');
  ok(/PARTIAL/.test(h) && /strangle-engine, trend-ride-engine/.test(h), 'mount sample: PARTIAL — open not persisted for strangle-engine, trend-ride-engine');
  ok(/<b class="rk-ok">no<\/b>/.test(h) && /for NIFTY · scope own/.test(h), 'can-enter (own) allow:true → would block: no, scope own named');
  ok(!/>READ ONLY</.test(R.panelHtml({ ...acc, readOnly: undefined }, {})), 'no readOnly field → no READ ONLY badge (never invented)');
  ok(/\(server cache\)/.test(R.panelHtml({ ...acc, cached: true }, {})), 'cached:true → "(server cache)" next to as-of');
  ok(R.scopeView(own).partial && /NOT included/.test(R.scopeView(own).reasons.join()), 'mount sample scope own → PARTIAL "NOT included"');
  const bad = T144.badScopePaper;
  ok(bad.status === 400 && /use \/api\/paper\/gate/.test(R.panelHtml({ ...bad.body, ok: false }, { httpStatus: 400 })), 'scope paper 400 → server error + "use /api/paper/gate"');
}
{
  /* the mount's 500 bodies (risk-module.mount.js catch blocks) */
  const s500 = { ok: false, scope: 'account', error: 'ledger parse failed', anyWouldBlock: true, readOnly: true };
  const h = R.panelHtml(s500, { httpStatus: 500 });
  ok(/risk module error \(HTTP 500\): ledger parse failed/.test(h) && /fail-closed/.test(h) && !/₹/.test(h) && !/rk-row/.test(h), 'status 500 → error + HTTP 500 + fail-closed line, no rows, no ₹');
  const c500 = { ok: false, allow: false, reasons: ['check failed: boom'], underlying: 'NIFTY', scope: 'own', recorded: false, readOnly: true };
  ok(/<b class="rk-hit">yes<\/b>/.test(R.canEnterHtml(c500)) && /check failed: boom/.test(R.canEnterHtml(c500)), 'can-enter 500 (allow:false) → would block: yes + "check failed" reason');
  ok(!/<img/.test(R.errorHtml({ error: EVIL, use: EVIL }, 500)), 'error answer escaped');
}

// ── T144 live check: the LIVE bot's answers after the 17:05 IST restart (2026-10-13), GET only, untrimmed ──
const LV = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-risk-live-2026-10-13.json'), 'utf8'));
{
  const acc = LV.statusAccount.body, own = LV.statusOwn.body, ce = LV.canEnterNifty.body;
  ok(LV.statusAccount.status === 200 && LV.statusOwn.status === 200 && LV.canEnterNifty.status === 200 && acc.readOnly === true, 'live: status (account + own) and can-enter answer 200, readOnly:true');
  const h = R.panelHtml(acc, { canEnter: ce, underlying: 'NIFTY' });
  ok(/₹-1,096 \/ ₹-10,000/.test(h) && /2 \/ 3/.test(h) && /6 \/ 6/.test(h) && /2 \/ 2/.test(h), 'live panel: daily loss ₹-1,096 / ₹-10,000 · open 2 / 3 · trades 6 / 6 · losses 2 / 2');
  ok((h.match(/rk-st rk-hit">HIT/g) || []).length === 3, 'live: HIT exactly where the backend says wouldBlock (trades, losses, one-per-underlying), open 2 / 3 is not HIT');
  ok(/data-k="block-for">no new entry on NIFTY, SENSEX/.test(h), 'live: wouldBlockFor shown as "no new entry on NIFTY, SENSEX"');
  ok(/unrealised P&amp;L is not on disk/.test(h) && /PARTIAL/.test(h), 'live: daily-loss note shown and makes the scope PARTIAL');
  ok(/data-k="scope-differ"/.test(h) && /<b class="rk-ok">no<\/b>/.test(h), 'live: can-enter (own) allow:true next to account HIT rows → says only own trades are checked');
  ok(!/scope-differ/.test(R.panelHtml(own, { canEnter: ce, underlying: 'NIFTY' })), 'scope own status + own can-enter → no "differ" line');
  ok(!/scope-differ/.test(R.panelHtml({ ...acc, anyWouldBlock: false }, { canEnter: ce, underlying: 'NIFTY' })), 'account with no rule at limit → no "differ" line');
  ok(/entry checks today: 0 \(allowed 0 · denied 0\) · last decision —/.test(h), 'live: checksToday 0 as sent, lastDecision null → "—"');
  ok(/entry checks today: — · last decision —/.test(R.checksHtml({})), 'no checksToday field → "—", never 0');
  ok(/allowed NIFTY at 2026-10-13 09:20:00 IST/.test(R.checksHtml({ checksToday: { total: 3, allowed: 2, denied: 1, byReason: { 'max trades': 1 } }, lastDecision: { allow: true, underlying: 'NIFTY', at: '2026-10-13T03:50:00.000Z' } })), 'lastDecision → allowed/denied + underlying + IST time');
  ok(/no engine consults this module yet/.test(h), 'live: mode text shown');
  ok(R.ist('2026-10-13T12:03:40.107Z') === '2026-10-13 17:33:40 IST' && R.ist(null) === '—' && R.ist('later') === 'later', 'as-of in IST (UTC+5:30); null → "—"; non-ISO shown as sent');
  ok(/as of <span title="2026-10-13T12:03:40.107Z">2026-10-13 17:33:40 IST/.test(h), 'live: as-of shown in IST, raw ISO in the tooltip');
  ok(/execution-engine SENSEX: 2 in a row \(file updated 2026-07-09 15:17:18 IST\)/.test(R.ruleTip(acc.rules.stop_after_consecutive_losses)), 'losses row tooltip: per-engine streak with the file date (old SENSEX streak visible as old)');
  const bad = clone(acc); bad.mode = EVIL; bad.rules.one_position_per_underlying.wouldBlockFor = [EVIL]; bad.checksToday.byReason = { [EVIL]: 1 }; bad.rules.max_daily_loss_rs.note = EVIL;
  ok(!/<img/.test(R.panelHtml(bad, { canEnter: ce })), 'T144 fields escaped (mode, wouldBlockFor, byReason, note)');
}

// ── boot with a fake fetch: 404 HTML / 500 JSON / 200 JSON + can-enter 500 ──
function bootWith(answers) {
  const el = { innerHTML: '' };
  const doc = { getElementById: (id) => (id === 'riskPanel' ? el : null) };
  const reply = (st, body, json) => Promise.resolve({ ok: st >= 200 && st < 300, status: st, headers: { get: () => (json ? 'application/json' : 'text/html') }, json: () => Promise.resolve(body) });
  const win = { location: { search: '' }, setInterval: () => 0, agCatch: () => {},
    fetch: (url) => { const a = answers.find((x) => url.indexOf(x.p) === 0); return reply(a.st, a.body, a.json !== false); } };
  R.boot(doc, win);
  return new Promise((r) => setTimeout(() => r(el.innerHTML), 20));
}
(async () => {
  let h = await bootWith([{ p: R.STATUS_URL, st: 404, body: 'Cannot GET', json: false }]);
  ok(/risk data unavailable/.test(h) && /HTTP 404/.test(h) && /not mounted on this server yet/.test(h), 'boot: HTML 404 → "risk data unavailable", HTTP 404, not mounted yet');
  h = await bootWith([{ p: R.STATUS_URL, st: 500, body: { ok: false, scope: 'account', error: 'disk read failed', anyWouldBlock: true, readOnly: true } }]);
  ok(/HTTP 500/.test(h) && /disk read failed/.test(h) && /fail-closed/.test(h) && !/not mounted/.test(h), 'boot: JSON 500 → the server error + fail-closed, never "not mounted"');
  h = await bootWith([{ p: R.STATUS_URL, st: 200, body: T144.statusAccount.body },
    { p: R.CAN_URL, st: 500, body: { ok: false, allow: false, reasons: ['check failed: own record corrupt'], underlying: 'NIFTY', scope: 'own', recorded: false, readOnly: true } }]);
  ok(/7 \/ 6/.test(h) && /<b class="rk-hit">yes<\/b>/.test(h) && /own record corrupt/.test(h), 'boot: status 200 + can-enter 500 → rows + would block: yes with the reason');
  ok(/if \(!r\.ok\) return r\.json\(\)/.test(src) && /s\.httpError/.test(src), 'source: a JSON error answer is read, not treated as a missing route');
  console.log(`\nui-risk: ${pass} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
