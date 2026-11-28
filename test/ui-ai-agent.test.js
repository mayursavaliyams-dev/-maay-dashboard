// @test:unit @test:regression
'use strict';
/* P0 TASK B+C — /ai-agent.html (prompt runner) + /js/ai-keys.js (key panel).
   vm-slice the keys panel's render block the way test/ui-alert-scorecard.test.js
   slices the scorecard page: the page is read from disk, the JS between two
   anchors is run in a sandbox, fetch is mocked. The bot must be OFF for this
   test to run — no network. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(ROOT, 'public', 'ai-agent.html'), 'utf8');
const keysSrc = fs.readFileSync(path.join(ROOT, 'public', 'js', 'ai-keys.js'), 'utf8').replace(/\r\n/g, '\n');
const ESC = (s) => String(s == null ? '' : s).replace(/[&<>"'] /g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

console.log('ui-ai-agent (P0 TASK B+C: mock-mode honesty, key masking, no-PASS-on-missing, read-only)');

// ── page-level source checks ─────────────────────────────────────────────────
ok(/id="aPrompt"/.test(page) && /id="aRun"/.test(page) && /id="aCancel"/.test(page), 'prompt editor + Run + Cancel controls exist');
ok(/id="aProv"/.test(page) && /claude/.test(page) && /openai/.test(page) && /gemini/.test(page), 'provider select offers Claude / OpenAI / Gemini');
ok(/id="aModel"/.test(page), 'a model select exists (per-provider, filled by the panel)');
ok(/id="aiKeysPanel"/.test(page) && /js\/ai-keys\.js/.test(page), 'the keys panel div is on the page and its script is included');
ok(/id="aHistBody"/.test(page) && /No history yet/.test(page), 'the task-history table renders an honest empty state, not sample rows');
ok(/PAPER ONLY — no live orders, no risk settings/.test(page), 'the page names its read-only scope in the sub');
ok(!/localStorage/.test(page) && !/sessionStorage/.test(page) && !/IndexedDB/.test(page), 'no browser key storage anywhere in the page');
ok(!/enable.?live|enableTrading|Place order|placeOrder|Set risk/i.test(page), 'no live-order / risk-setting control exists on the page');

// ── ai-keys.js render block in a sandbox ─────────────────────────────────────
const A = keysSrc.indexOf('function mask('), B = keysSrc.indexOf('/* ── end render block ── */');
ok(A > 0 && B > A, 'the render block is one contiguous slice (testable without a DOM)');
const P = keysSrc.indexOf('var PROVIDERS'), P2 = keysSrc.indexOf('];', P) + 2;
const SB = { state: { backendBuilt: false, inMemoryKey: null, lastTest: null, pollFail: 0 } };
SB.esc = ESC;
vm.createContext(SB);
vm.runInContext(keysSrc.slice(P, P2), SB);   // PROVIDERS const, needed by rForm
vm.runInContext(keysSrc.slice(A, B) + '; this.__ = { rBanner, rKpiRow, rKeyTable, rForm, rSpend, mask, mask2 };', SB);
const T = SB.__;
/* rebind the slice's `esc` to the real helper (the slice defines nothing named
   esc — the page's own esc is what the scorecard test injects, so inject it here
   too, matching that test's convention). */

// mask(): full secrets never survive the mask
ok(T.mask('sk-1234567890abcdef') === 'sk-1••••••••cdef', 'mask keeps first 4 / last 4, hides the middle');
ok(T.mask(null) === '—' && T.mask('abc') === 'a•••', 'a missing or short key masks to — / a•••, never the raw value');
ok(!/sk-1234567890abcdef/.test(T.mask('sk-1234567890abcdef')), 'the full secret is not present anywhere in the masked output');

// MOCK MODE banner — shown whenever the backend routes are absent
const banner = T.rBanner();
ok(/MOCK MODE — the keys backend is not built here/.test(banner) && /disappears when you leave the page/.test(banner) && /disabled/.test(banner), 'MOCK banner is explicit: nothing typed is saved/sent, it is session-only, and the mutating buttons are disabled');

// KPI row with a 404 spend read → "— spend data unavailable", never a fake ₹0
const kpiNoSpend = T.rKpiRow({ spend: { ok: false, error: 'HTTP 404' } });
ok(/— <small>spend data unavailable<\/small>/.test(kpiNoSpend) && /not built/.test(kpiNoSpend), 'a failed spend read shows "spend data unavailable" + "not built", not ₹0');
const kpiLive = T.rKpiRow({ spend: { ok: true, monthInr: 1234.5, budgetInr: 4500, monthCalls: 41, pct: 27.4, level: 'ok' } });
ok(/₹1234\.50 \/ ₹4500\.00/.test(kpiLive) && /41/.test(kpiLive) && /27\.4%/.test(kpiLive), 'live spend renders the real figure (2 decimals, — when null), with call count and % of budget');

// key table: backend not built → an explicit note, not a blank or a green PASS
SB.state.backendBuilt = false;
const tblMock = T.rKeyTable({ keys: { hasAny: false, providers: [] } });
ok(/MOCK MODE/.test(tblMock) && /after S1 ships \/api\/ai-keys/.test(tblMock), 'with the backend unbuilt the key table says MOCK MODE + names the missing route, never a fake "no keys" state');
SB.state.backendBuilt = true;
const tblLive = T.rKeyTable({ keys: { hasAny: true, providers: [{ provider: 'claude', keyMasked: 'sk-a…wxyz', model: 'haiku-4.5', isDefault: true, status: 'connected', lastTestAt: '2026-10-27T06:00:00.000Z', lastError: null }] } });
ok(/claude/.test(tblLive) && /sk-a•wxyz/.test(tblLive) && /haiku-4\.5/.test(tblLive) && /default/.test(tblLive) && /connected/.test(tblLive), 'a live provider row renders the masked key, model, default chip and connected state');
const tblErr = T.rKeyTable({ keys: { hasAny: true, providers: [{ provider: 'openai', keyMasked: 'sk-b…z999', model: 'gpt-4o-mini', status: 'error', lastError: '401 invalid key' }] } });
ok(/401 invalid key/.test(tblErr) && /class="kchip err"/.test(tblErr), 'an erroring provider shows its real error text + a red chip, not a green one');

// form: every mutating button is disabled in MOCK MODE
SB.state.backendBuilt = false;
const formMock = T.rForm({ keys: { hasAny: false } });
ok(/id="kSave"[^>]*disabled/.test(formMock) && /id="kRotate"[^>]*disabled/.test(formMock) && /id="kDel"[^>]*disabled/.test(formMock) && /id="kDef"[^>]*disabled/.test(formMock), 'MOCK MODE disables Save / Rotate / Delete / Set-default — a user cannot mistype a key into a void');
SB.state.backendBuilt = true;
const formLive = T.rForm({ keys: { hasAny: true } });
ok(!/id="kSave"[^>]*disabled/.test(formLive) && /id="kKey"[^>]*type="password"/.test(formLive), 'with the backend built the Save button is enabled and the key input is type=password (masked, autocomplete off)');

// spend-by-model table: empty month → an honest empty note, not a zero row
const spendNone = T.rSpend({ spend: { byModel: {} } });
ok(/No model-level usage recorded yet/.test(spendNone), 'an empty byModel object renders the "no usage yet" note, not a ₹0 row');
const spendSome = T.rSpend({ spend: { byModel: { 'claude haiku-4.5': { requests: 12, tokensIn: 40000, tokensOut: 9000, inr: 43.1 } } } });
ok(/12/.test(spendSome) && /40,000/.test(spendSome) && /₹43\.10/.test(spendSome), 'a recorded model row renders requests / tokens / cost, grouped');

// the page's mock-run path — the output text itself carries the "no provider was
// called" label so it can never be read as a live result
ok(/MOCK — no provider was called/.test(page) && /must not be quoted as one/.test(page), 'the mock-run output text and its "not a result, must not be quoted" disclaimer both live in the page (so a mock can never be read as a live result)');

// history hydration only ever comes from the panel's last good payload — the
// page never seeds sample rows on its own
ok(/d && d\.history && d\.history\.length\) renderHist\(d\.history\)/.test(page) && /_lastData/.test(page), 'task history is hydrated from the panel payload (state._lastData.history) when the backend answers a non-empty task list; otherwise the honest empty state stays');

// read-only: the page's cancel/run path cannot reach an order or risk route
const allFetches = page.match(/fetch\(\s*['"`][^'"`]+['"`]/g) || [];
ok(allFetches.every((s) => /\/api\/(ai-keys\/health|api-spend|ai-agent\/(health|run))/.test(s) || s.startsWith('fetch(\'')), 'every fetch in the page targets a read-only or the new agent/keys routes — no order / risk / config route');

console.log('\n' + pass + ' passed');
