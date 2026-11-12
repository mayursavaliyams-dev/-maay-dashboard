/**
 * ui-spend — T60 "API spend" card on /home.html (docs/233-UI-FOLLOWUPS.md "T60 API spend card").
 * Run: node test/ui-spend.test.js
 *
 * @test:regression @test:unit
 *
 * Logic half: public/js/home-spend.js in node, fed /api/api-spend-shaped bodies (S1 T15, api-spend.js summary()):
 *   ₹ formatting (English digits), % of ₹4,500 and the 70/90/100 states (taken from the backend `level`),
 *   forecast label (backend vs "linear estimate"), null → "—", 404 → "spend data unavailable" (never ₹0), escaping.
 * Source half: home.html loads the module, has the card, calls the read-only GET, and its catch is not silent (agCatch).
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const S = require(path.join(PUB, 'js', 'home-spend.js'));
const page = fs.readFileSync(path.join(PUB, 'home.html'), 'utf8');

console.log('ui-spend (T60: formatting, % and thresholds, forecast label, null, 404 text, escaping, page wiring)');

const NOW = Date.parse('2026-10-12T06:30:00Z');   // 12:00 IST, 12 Oct (day 12 of 31)
const BODY = { ok: true, month: '2026-10', today: '2026-10-12', budgetInr: 4500, todayInr: 12.5, todayCalls: 3, monthInr: 1234.567, monthCalls: 40,
  pct: 27.43, forecastInr: 3189.3, forecastPct: 70.87, elapsedDays: 12, daysInMonth: 31, level: 'ok', notes: [] };

// ── formatting ──
{
  ok(S.rs(0) === '₹0.00', 'rs 0 → ₹0.00 (a real zero only when the backend sends 0)');
  ok(S.rs(1234.567) === '₹1,234.57', 'rs 1234.567 → ₹1,234.57');
  ok(S.rs(123456.7) === '₹1,23,456.70', 'rs Indian grouping ₹1,23,456.70');
  ok(S.rs(4500) === '₹4,500.00', 'rs budget ₹4,500.00');
  ok(/^[₹0-9,.]+$/.test(S.rs(9876543.21)), 'English digits only (no Gujarati/Devanagari numerals)');
  ok(S.rs(-5) === '−₹5.00', 'negative uses a real minus');
  ok(S.pctText(27.434) === '27.4%', 'pct one decimal');
}

// ── % and thresholds (state = backend level) ──
{
  ok(S.pctOf(BODY) === 27.43, '% = backend pct');
  ok(Math.abs(S.pctOf({ ...BODY, pct: null }) - (1234.567 / 4500) * 100) < 1e-9, 'pct missing → month ÷ ₹4,500');
  ok(Math.abs(S.pctOf({ monthInr: 450, budgetInr: null }) - 10) < 1e-9, 'budget missing → owner ₹4,500');
  const h = S.html(BODY, NOW);
  ok(h.includes('₹12.50') && h.includes('₹1,234.57') && h.includes('27.4%') && h.includes('% of ₹4,500.00'), 'card shows today, month, % of ₹4,500');
  ok(S.badge({ ...BODY, level: 'ok' }).includes('pill ok') && S.badge(BODY).includes('UNDER 70%'), 'level ok → green UNDER 70%');
  ok(S.badge({ ...BODY, level: '70' }).includes('pill warn') && S.badge({ ...BODY, level: '70' }).includes('70% AMBER'), 'level 70 → amber');
  ok(S.badge({ ...BODY, level: '90' }).includes('pill bad') && S.html({ ...BODY, level: '90' }, NOW).includes('only P0/P1 may use paid AI'), 'level 90 → red + only P0/P1 wording');
  ok(S.badge({ ...BODY, level: '100' }).includes('BLOCKED') && S.html({ ...BODY, level: '100' }, NOW).includes('paid calls blocked until next month'), 'level 100 → BLOCKED wording');
  ok(S.badge({ ...BODY, pct: 95, level: 'ok' }).includes('UNDER 70%'), 'the state follows the backend level, never re-derived from %');
  ok(S.badge({ ...BODY, level: null }).includes('>—<') && S.html({ ...BODY, level: 'weird' }, NOW).includes('state: —'), 'unknown / null level → "—", not guessed');
  ok(/width:100\.0%/.test(S.html({ ...BODY, pct: 130, level: '100' }, NOW)), 'meter capped at 100%');
}

// ── forecast label ──
{
  const b = S.forecast(BODY, NOW);
  ok(b.inr === 3189.3 && b.label === 'backend forecast' && !b.linear, 'backend forecastInr used as is');
  ok(S.html(BODY, NOW).includes('₹3,189.30') && S.html(BODY, NOW).includes('backend forecast'), 'card labels the backend forecast');
  const l = S.forecast({ ...BODY, forecastInr: null }, NOW);
  ok(l.linear && l.label === 'linear estimate' && Math.abs(l.inr - (1234.567 / 12) * 31) < 1e-9, 'no backend forecast → linear month ÷ elapsed × days');
  ok(S.html({ ...BODY, forecastInr: null }, NOW).includes('linear estimate'), 'card labels it "linear estimate"');
  const k = S.forecast({ monthInr: 100 }, NOW);
  ok(Math.abs(k.inr - (100 / 12) * 31) < 1e-9, 'linear uses the IST day/month when the backend omits elapsedDays/daysInMonth');
  ok(S.istDays(Date.parse('2026-10-31T19:00:00Z')).elapsed === 1, 'IST day rolls at 00:00 IST (Nov 1)');
}

// ── null ──
{
  const h = S.html({ ok: true, todayInr: null, monthInr: null, pct: null, forecastInr: null, level: null }, NOW);
  ok(!h.includes('₹0') && (h.match(/—/g) || []).length >= 4, 'nulls → "—", never ₹0');
  ok(!h.includes('class="meter'), 'no meter when % is unknown');
  ok(S.rs(null) === '—' && S.rs(undefined) === '—' && S.rs('') === '—' && S.rs(NaN) === '—', 'rs null / undefined / "" / NaN → "—"');
}

// ── 404 / error ──
{
  const h = S.html(null, NOW);
  ok(h.includes('spend data unavailable') && !h.includes('₹'), '404 (null body) → "spend data unavailable", no ₹ at all');
  const e = S.html({ ok: false, error: '/api/api-spend returned 404' }, NOW);
  ok(e.includes('spend data unavailable') && !e.includes('₹0'), 'ok:false → "spend data unavailable"');
  ok(S.badge(null).includes('UNAVAILABLE'), 'badge unavailable');
}

// ── escaping ──
{
  const evil = '<img src=x onerror=alert(1)>"\'&';
  const h = S.html({ ...BODY, todayCalls: evil, monthCalls: evil }, NOW);
  ok(!h.includes('<img'), 'non-numeric call counts never reach the page raw');
  const e = S.html({ ok: false, error: evil }, NOW);
  ok(!e.includes('<img') && e.includes('&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;'), 'error text escaped in the tooltip');
  ok(S.foot({ ...BODY, notes: [{ text: evil }] }).includes(evil), 'footer is plain text (set with textContent, see page check)');
}

// ── page wiring ──
{
  ok(page.includes('<script src="/js/home-spend.js'), 'home.html loads home-spend.js');
  ok(page.includes('id="cSpend"') && page.includes('id="spend"') && page.includes('id="bSpend"'), 'home.html has the spend card');
  ok(page.includes("fetch('/api/api-spend'"), 'reads GET /api/api-spend');
  ok(/agCatch\('home\.spend'/.test(page), 'its catch is not silent (agCatch)');
  ok(/\$\('fSpend'\)\.textContent = S\.foot/.test(page), 'footer set with textContent');
  ok(/Promise\.all\(\[[^\n]*\bloadSpend\(\)[,\]]/.test(page), 'loadSpend is in the refresh');   // T57: loadBooks() now follows it
  ok(!/method:\s*'POST'[^]*api-spend/.test(page), 'no write to the spend API');
}

// ── T116: the REAL GET /api/api-spend after S1's 16:18 restart (2026-10-12): zero spend is a measured 0, level ok ──
{
  const LIVE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', 'api-spend.json'), 'utf8'));
  const h = S.html(LIVE, Date.parse('2026-10-12T11:43:00Z'));
  ok(LIVE.todayInr === 0 && LIVE.level === 'ok' && LIVE.budgetInr === 4500, 'live shape: todayInr 0 (a number, not null), level "ok", budget 4500');
  ok(/₹0\.00/.test(h) && /% of ₹4,500\.00/.test(h) && /0\.0%/.test(h) && /backend forecast/.test(h) && !/spend data unavailable/.test(h), 'live: ₹0.00 shown as measured (backend sent 0), % of ₹4,500.00, backend forecast');
  ok(/UNDER 70%/.test(S.badge(LIVE)) && /\/api\/api-spend · 2026-10 · Estimated prices/.test(S.foot(LIVE)), 'live: pill = backend level (UNDER 70%); footer month + evidence grade');
}

// ── 2026-11-03 fixed-plan card: capEnabled:false → neutral "FIXED ₹499/mo" pill, no 70/90/100 meter ──
{
  const FP = { ...BODY, capEnabled: false };
  ok(S.badge(FP).includes('FIXED ₹499/mo'), 'capEnabled:false → pill "FIXED ₹499/mo", not a 70/90/100 level');
  ok(!S.badge({ ...FP, level: '100' }).includes('BLOCKED'), 'even at level 100 the fixed pill does not say BLOCKED');
  const h = S.html(FP, NOW);
  ok(h.includes('reference') && h.includes('₹499/mo') && !h.includes('class="meter'), 'fixed card: reference wording + "₹499/mo", no blocking meter');
  ok(!h.includes('of ₹4,500') && !h.includes('of budget'), 'fixed card never shows "% of ₹4,500"');
  ok(S.badge(BODY).includes('UNDER 70%'), 'a metered body (no capEnabled) still shows the 70/90/100 state (backward-compat)');
}

console.log(`\nui-spend: ${pass} passed`);
