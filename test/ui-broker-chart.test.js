/**
 * ui-broker-chart — T176 (owner order 2026-10-13): "↗ Broker" button next to every contract name.
 * Run: node test/ui-broker-chart.test.js
 *
 * @test:unit @test:regression
 *
 * 1. the button: present wherever agContract renders (contract-name.js + ui-kit.js parity), no text node (CSV
 *    reads only the name), exact data-copy text, data-sid only for a numeric securityId, left out with copy:false.
 * 2. isSafeBrokerUrl(): https only, user:pass@ refused, token/session/auth/access_token/jwt/key/password query or
 *    #fragment keys refused, JWT-looking values refused; ?token={TOKEN} (and its numeric fill) allowed.
 * 3. brokerTarget(): template filled + encodeURIComponent, base fallback, empty → none, unsafe → refused.
 * 4. behaviour in a fake DOM: click = copy exact text + window.open(url,'_blank','noopener,noreferrer') + toast
 *    "Copied — paste in symbol search"; empty baseUrl → copy only + "Copied — set the broker chart URL in
 *    Settings" with the settings link; unsafe → not opened + warning; a left-click on the name is NOT taken
 *    (the page's chart drawer keeps it); middle-click (auxclick button 1) and a 550 ms long-press open the broker;
 *    a short tap does not; the config is fetched ONCE per page.
 *    T180: an angelone.in link opens in ONE named tab "angelone-chart" with no noopener (reused per click, S1
 *    MAILBOX 14:3x); a null return there = popup blocked → warning; every other host keeps noopener,noreferrer.
 *    T210: Angel One built-in default (only while config has no URL; config always wins): baseUrl + '#ef5x=' +
 *    encodeURIComponent(name) via window.open(url, 'angelone-chart') (2 args, no noopener) + opener nulled.
 * 5. option-system.html Broker chart card: without the S1 key Save is disabled + the waiting note, no POST; with
 *    the key (mocked fetch) Save runs dryRun → confirm → POST /api/config/change {confirm:true}; cancel = no POST;
 *    a dry-run refusal stops before the dialog; Test opens with noopener and never POSTs.
 * 8. T216 follow-up (S1 MAILBOX 2026-10-14): brokerChart.openMode / tabName from config — 'hash-ef5x' → #ef5x= in
 *    the config tab, 'new-tab' → base URL in a new tab, unknown → copy + base URL plainly; tabName '' or not a plain
 *    window name → new tab; label from `broker` (or `name`); built-in values only as fallback; card fields.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const plainOf = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));   // vm-realm objects → this realm
const eq = (a, b, m) => { assert.deepStrictEqual(plainOf(a), b, m + ' — got ' + JSON.stringify(a)); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const tick = () => new Promise((r) => setImmediate(r));
const ticks = async (n) => { for (let i = 0; i < (n || 8); i++) await tick(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ── a tiny fake DOM: elements by class with closest()/querySelector(), document listeners in a list ── */
function el(cls, attrs, parent) {
  const e = { cls: new Set(cls.split(' ')), attrs: Object.assign({}, attrs || {}), parent: parent || null, kids: [] };
  if (parent) parent.kids.push(e);
  e.getAttribute = (k) => (k in e.attrs ? e.attrs[k] : null);
  e.classList = { add: (c) => e.cls.add(c), remove: (c) => e.cls.delete(c), contains: (c) => e.cls.has(c), toggle: (c, on) => (on ? e.cls.add(c) : e.cls.delete(c)) };
  e.closest = (sel) => { const c = sel.replace(/^\./, ''); for (let x = e; x; x = x.parent) if (x.cls.has(c)) return x; return null; };
  e.querySelector = (sel) => { const c = sel.replace(/^\./, ''); const walk = (x) => { for (const k of x.kids) { if (k.cls.has(c)) return k; const r = walk(k); if (r) return r; } return null; }; return walk(e); };
  return e;
}
/* rebuild the fake element tree from agContract's HTML (the attributes the handlers read) */
function treeOf(html) {
  const attr = (s, k) => { const m = new RegExp(k + '="([^"]*)"').exec(s); return m ? m[1].replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"') : undefined; };
  const nameTag = /<span class="ag-ctr" [^>]*>/.exec(html)[0], brkTag = (/<button type="button" class="ag-ctr-brk"[^>]*>/.exec(html) || [])[0];
  const w = el('ag-ctrw');
  const n = el('ag-ctr', { 'data-contract': attr(nameTag, 'data-contract'), ...(attr(nameTag, 'data-sid') ? { 'data-sid': attr(nameTag, 'data-sid') } : {}) }, w);
  const chip = el('ag-ctr-cp', {}, n);
  const b = brkTag ? el('ag-ctr-brk', { 'data-copy': attr(brkTag, 'data-copy'), ...(attr(brkTag, 'data-sid') ? { 'data-sid': attr(brkTag, 'data-sid') } : {}) }, w) : null;
  return { w, n, chip, b };
}

function makeEnv(apiJson) {
  const L = [], opens = [], copies = [], toasts = [], fetches = [], warns = [];
  const document = {
    head: { appendChild() {} }, body: { appendChild() {}, removeChild() {} },
    getElementById: () => null,
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, select() {} }),
    addEventListener: (type, fn, opt) => L.push({ type, fn, capture: opt === true || !!(opt && opt.capture) }),
    execCommand: () => false
  };
  const ctx = {
    document, console: { warn: (m) => warns.push(m), log() {}, error() {} },
    setTimeout, clearTimeout, Promise, encodeURIComponent, decodeURIComponent,
    navigator: { clipboard: { writeText: (t) => { copies.push(t); return Promise.resolve(); } } },
    fetch: (u, o) => { fetches.push({ u, m: (o && o.method) || 'GET' }); return Promise.resolve({ status: 200, json: () => Promise.resolve(apiJson) }); },
    UIKit: { toast: (o) => toasts.push(o) },
    agCatch: (tag, e, why) => warns.push(tag + ' ' + why)
  };
  ctx.window = ctx;
  ctx.open = (u, n, f) => { opens.push({ u, n, f }); return null; };
  vm.createContext(ctx);
  vm.runInContext(read('js/contract-name.js'), ctx, { filename: 'contract-name.js' });
  const fire = (type, target, extra) => {
    const ev = Object.assign({ type, target, button: 0, cancelable: true, dp: false, sp: false, preventDefault() { this.dp = true; }, stopPropagation() { this.sp = true; } }, extra || {});
    L.filter((x) => x.type === type).forEach((x) => x.fn(ev));
    return ev;
  };
  return { ctx, C: ctx.agContract, L, opens, copies, toasts, fetches, warns, fire };
}

console.log('ui-broker-chart (T176 ↗ Broker: copy + open, deep-link template, safety, settings card)');

// ── 1. the button in the shared formatter ──────────────────────────────────
const src = read('js/contract-name.js'), kit = read('js/ui-kit.js');
const blk = (s) => { const a = s.indexOf('/* T173-CONTRACT-BEGIN'), b = s.indexOf('/* T173-CONTRACT-END */'); return a < 0 || b < 0 ? null : s.slice(a, b).split('\n').map((l) => l.trim()).join('\n'); };
ok(blk(src) && blk(src) === blk(kit) && /ag-ctr-brk/.test(blk(kit)), 'ui-kit.js (UIKit.formatContract) carries the identical block with the Broker button — every render path has it');
const E0 = makeEnv({ ok: true, keys: [], values: {} }), C = E0.C;
const AMB = { symbol: 'AMBUJACEM', expiry: '2026-10-27', optionType: 'CE', strike: 280 };
const h = C.html(AMB);
ok(/<button type="button" class="ag-ctr-brk" aria-label="Open in broker chart \(copies the name\)"[^>]*data-copy="AMBUJACEM 27 OCT 2026 CE 280\.00"><\/button>/.test(h), 'Broker button: a real <button>, aria-label, data-copy = the exact contract text');
ok(h.indexOf('ag-ctr-copy') >= 0 && h.indexOf('ag-ctr-copy') < h.indexOf('ag-ctr-brk'), 'the Copy button stays, Broker sits after it');
eq(h.replace(/<[^>]+>/g, '').trim(), 'AMBUJACEM 27 OCT 2026 CE 280.00', 'no text node in the button: the HTML text (CSV / filters) is still only the name');
ok(/\.ag-ctr-brk::before\{content:"\\2197  Broker"\}/.test(C.css), 'label "↗ Broker" is CSS-only');
ok(!/data-sid/.test(h), 'no securityId in the payload → no data-sid');
ok(/class="ag-ctr" data-contract="[^"]+" data-sid="52175"/.test(C.html(Object.assign({ securityId: 52175 }, AMB))) && /class="ag-ctr-brk"[^>]*data-sid="52175"/.test(C.html(Object.assign({ securityId: 52175 }, AMB))), 'numeric securityId → data-sid on the name and the button');
ok(!/data-sid/.test(C.html(Object.assign({ token: 'eyJhbGciOi.abc.def' }, AMB))) && !/eyJ/.test(C.html(Object.assign({ token: 'eyJhbGciOi.abc.def' }, AMB))), 'a non-numeric "token" (session/JWT) is never put in the page');
ok(C.html(AMB, { copy: false }).indexOf('ag-ctr-brk') < 0 && C.html(AMB, { broker: false }).indexOf('ag-ctr-brk') < 0 && C.html(AMB, { broker: false }).indexOf('ag-ctr-copy') > 0, 'copy:false (name inside a link) drops both buttons; broker:false drops only Broker');
ok(/\.ag-ctr-brk\{[^}]*white-space:nowrap/.test(C.css) && /@media print\{\.ag-ctr-copy,\.ag-ctr-brk\{display:none\}\}/.test(C.css) && /var\(--info-text/.test(C.css), 'CSS: tokens, not printed');
ok(!/catch \(e\) \{\s*\}/.test(src) && /catchT\('broker\.config'/.test(src) && /catchT\('broker\.open'/.test(src), 'no silent catch: broker failures go through agCatch');

// ── 2. isSafeBrokerUrl ──────────────────────────────────────────────────────
const S = (u) => C.isSafeBrokerUrl(u).ok;
ok(S('https://web.dhan.co/charts') && S('https://web.dhan.co/chart?exch=NSE&sym={SYMBOL}') && S('https://x.example.com/c?token={TOKEN}') && S('https://x.example.com/c?securityId={TOKEN}&seg=NSE_FNO'), 'safe: plain https, {SYMBOL}, token={TOKEN} placeholder, securityId={TOKEN}');
ok(!S('http://web.dhan.co/charts') && !S('javascript:alert(1)') && !S('ftp://x') && !S(''), 'refused: http, javascript:, ftp, empty');
ok(!S('https://user:pass@web.dhan.co/') && !S('https://user@web.dhan.co/'), 'refused: user:pass@ / user@');
['token=abc123', 'session=xyz', 'sessionid=1', 'auth=1', 'access_token=abc', 'jwt=abc', 'key=abc', 'api_key=1', 'apikey=1', 'password=p', 'pwd=p', 'client_secret=s', 'Authorization=Bearer', 'refresh_token=r', 'x-auth-token=1']
  .forEach((q) => ok(!S('https://web.dhan.co/c?a=1&' + q), 'refused query key: ' + q));
ok(!S('https://web.dhan.co/c#access_token=abc') && !S('https://web.dhan.co/c?sym=1#id_token=x'), 'refused: secret in the #fragment (OAuth style)');
ok(!S('https://web.dhan.co/c?x=eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.sig'), 'refused: a JWT-looking value under any key');
ok(!S('https://web.dhan.co/c?password={TOKEN}') && !S('https://web.dhan.co/c?session={TOKEN}'), '{TOKEN} is exempt only under a token / securityId key, not password= / session=');
ok(!S('https://web.dhan.co/c?token=123456') && C.isSafeBrokerUrl('https://web.dhan.co/c?token=123456', { tokenValue: '123456' }).ok, 'a literal token=digits is refused unless it IS the filled securityId');
ok(/login\/session key/.test(C.isSafeBrokerUrl('https://a.b/c?session=1').why), 'the refusal says why (login/session key)');

// ── 3. brokerTarget ─────────────────────────────────────────────────────────
const TXT = 'AMBUJACEM 27 OCT 2026 CE 280.00';
eq(C.brokerTarget({ baseUrl: 'https://web.dhan.co/charts' }, TXT, null), { mode: 'base', url: 'https://web.dhan.co/charts', why: '', broker: '', builtIn: false }, 'no template → base URL (a config URL wins over the built-in default)');
eq(C.brokerTarget({ baseUrl: '' }, TXT, null), { mode: 'ef5x', url: 'https://www.angelone.in/trade/tradeone/chart#ef5x=AMBUJACEM%2027%20OCT%202026%20CE%20280.00', why: '', broker: 'Angel One', builtIn: true }, 'T210: no URL in config → built-in Angel One default, baseUrl + "#ef5x=" + encodeURIComponent(exact name)');
eq(C.brokerTarget({ baseUrl: 'https://b.co/', symbolUrlTemplate: 'https://b.co/chart?q={SYMBOL}' }, TXT, null).url, 'https://b.co/chart?q=AMBUJACEM%2027%20OCT%202026%20CE%20280.00', '{SYMBOL} filled with encodeURIComponent(exact text)');
eq(C.brokerTarget({ symbolUrlTemplate: 'https://b.co/c/{TOKEN}?token={TOKEN}&n={SYMBOL}' }, 'A&B=1 #x', '52175').url, 'https://b.co/c/52175?token=52175&n=A%26B%3D1%20%23x', '{TOKEN} + {SYMBOL} filled; & = # are encoded (cannot inject keys)');
eq(C.brokerTarget({ baseUrl: 'https://b.co/', symbolUrlTemplate: 'https://b.co/c?token={TOKEN}' }, TXT, null), { mode: 'base', url: 'https://b.co/', why: '', broker: '', builtIn: false }, 'template needs {TOKEN} but the contract has no securityId → base URL');
eq(C.brokerTarget({ symbolUrlTemplate: 'https://b.co/c?token={TOKEN}' }, TXT, 'abc').mode, 'none', 'a non-numeric sid is ignored (template set but unusable, no base → none; the default is NOT used when config has a URL)');
eq(C.brokerTarget({ baseUrl: 'https://b.co/?session=abc' }, TXT, null).mode, 'refused', 'unsafe base URL → refused (never opened)');
eq(C.brokerTarget({ baseUrl: 'https://b.co/', symbolUrlTemplate: 'https://b.co/c?access_token=zz&q={SYMBOL}' }, TXT, null).mode, 'refused', 'unsafe template → refused, not silently swapped for the base URL');
const fromKeys = C.brokerFromApi({ keys: [{ key: 'brokerChart.broker', value: 'Dhan' }, { key: 'brokerChart.baseUrl', value: 'https://web.dhan.co/' }, { key: 'brokerChart.symbolUrlTemplate', value: '' }] });
eq([fromKeys.present, fromKeys.broker, fromKeys.baseUrl], [true, 'Dhan', 'https://web.dhan.co/'], 'config read from the brokerChart.* keys');
eq(C.brokerFromApi({ values: { brokerChart: { broker: 'Dhan', baseUrl: 'https://web.dhan.co/' } } }).present, true, 'config read from values.brokerChart');
eq(C.brokerFromApi({ ok: true, keys: [{ key: 'ema.fast', value: 9 }], values: { ema: {} } }).present, false, 'no key on the server → present:false');

// T210 (owner 2026-10-13): Angel One built-in default, #ef5x= fragment, config always wins
const ANGEL = 'https://www.angelone.in/trade/tradeone/chart';
eq(C.BROKER_DEFAULT, { broker: 'Angel One', baseUrl: ANGEL, symbolUrlTemplate: '', openMode: 'hash-ef5x', tabName: 'angelone-chart' }, 'T210 default (fallback only): Angel One, https://www.angelone.in/trade/tradeone/chart, openMode hash-ef5x, tab angelone-chart');
eq(C.brokerTarget(null, 'NIFTY 28 OCT 2026 CE 24850.00', null).url, ANGEL + '#ef5x=NIFTY%2028%20OCT%202026%20CE%2024850.00', 'brokerChart absent → exact owner URL #ef5x=NIFTY%2028%20OCT%202026%20CE%2024850.00');
eq(C.brokerTarget({ broker: '', baseUrl: '', symbolUrlTemplate: '' }, 'A&B=1 #x', null).url, ANGEL + '#ef5x=A%26B%3D1%20%23x', "live empty config ('' values) → default; & = # space encoded (no extra keys)");
eq(C.brokerTarget({ broker: 'Dhan', baseUrl: 'https://tv.dhan.co' }, TXT, null), { mode: 'base', url: 'https://tv.dhan.co', why: '', broker: 'Dhan', builtIn: false }, 'config present → config wins (Dhan base URL, no #ef5x, no default)');
eq(C.brokerTarget({ symbolUrlTemplate: 'https://b.co/c?q={SYMBOL}' }, TXT, null).url, 'https://b.co/c?q=AMBUJACEM%2027%20OCT%202026%20CE%20280.00', 'a config symbolUrlTemplate still takes precedence over the default');
eq(C.brokerTarget({ broker: 'Angel One', baseUrl: ANGEL }, TXT, null).url, ANGEL + '#ef5x=AMBUJACEM%2027%20OCT%202026%20CE%20280.00', 'config = the owner values → the same #ef5x= link (builtIn false)');
eq(C.brokerTarget({ baseUrl: ANGEL + '#tab=1' }, TXT, null).url, ANGEL + '#tab=1', 'an Angel One base URL with its own #fragment is opened as set (no second fragment)');
ok(C.isSafeBrokerUrl(ANGEL + '#ef5x=AMBUJACEM%2027%20OCT%202026%20CE%20280.00').ok, 'isSafeBrokerUrl: the #ef5x= fragment is allowed');
ok(C.brokerTarget({ baseUrl: ANGEL + '?session=abc' }, TXT, null).mode === 'refused' && C.brokerTarget({ baseUrl: ANGEL + '?access_token=x' }, TXT, null).mode === 'refused' && C.brokerTarget({ baseUrl: 'https://u:p@www.angelone.in/trade/tradeone/chart' }, TXT, null).mode === 'refused', 'Angel One base with query secrets (session= / access_token=) or user:pass@ → refused, never opened');
ok(C.brokerTarget({ baseUrl: ANGEL + '#access_token=x' }, TXT, null).mode === 'refused', 'a secret key in the #fragment is still refused');
eq(C.brokerFromApi({ values: { brokerChart: { name: 'Angel One', baseUrl: ANGEL } } }).broker, 'Angel One', 'brokerChart.name (S1 field name) read as the broker name');
eq(C.brokerFromApi({ keys: [{ key: 'brokerChart.name', value: 'Angel One' }, { key: 'brokerChart.baseUrl', value: ANGEL }] }).broker, 'Angel One', 'dotted brokerChart.name key read too');

// ── 4. behaviour in a fake DOM ──────────────────────────────────────────────
(async () => {
  const CFG = { ok: true, keys: [], values: { brokerChart: { broker: 'Dhan', baseUrl: 'https://web.dhan.co/charts', symbolUrlTemplate: '' } } };
  const E = makeEnv(CFG);
  ok(['click', 'auxclick', 'mousedown', 'touchstart', 'touchend', 'touchmove', 'touchcancel', 'pointerover'].every((t) => E.L.some((x) => x.type === t && x.capture)), 'document listeners (capture): click, auxclick, mousedown, touchstart/end/move/cancel, pointerover');
  const T = treeOf(E.C.html(AMB));
  let ev = E.fire('click', T.b); await ticks();
  ok(ev.dp && ev.sp, 'Broker click is taken in the capture phase (the row click / drawer does not fire)');
  eq(E.copies, [TXT], 'clipboard gets the exact contract text');
  eq(E.opens, [{ u: 'https://web.dhan.co/charts', n: '_blank', f: 'noopener,noreferrer' }], 'baseUrl opened in a new tab with noopener,noreferrer');
  ok(E.toasts.length === 1 && E.toasts[0].title === 'Copied — paste in symbol search', 'toast "Copied — paste in symbol search"');
  E.fire('click', T.b); await ticks();
  eq(E.fetches.filter((f) => f.u === '/api/option-system').length, 1, 'config fetched ONCE per page and shared by every button');
  eq(E.fetches.filter((f) => f.m !== 'GET').length, 0, '0 non-GET requests');
  const nOpen = E.opens.length;
  ev = E.fire('click', T.chip); await ticks();
  ok(!ev.dp && !ev.sp && E.opens.length === nOpen, 'left-click on the contract name is NOT taken: the page keeps opening our chart drawer');
  ev = E.fire('auxclick', T.chip, { button: 1 }); await ticks();
  ok(ev.dp && E.opens.length === nOpen + 1, 'middle-click (auxclick button 1) on the name opens the broker chart');
  ok(E.fire('mousedown', T.chip, { button: 1 }).dp, 'middle mousedown on the name: no autoscroll');
  ev = E.fire('auxclick', T.chip, { button: 2 }); await ticks();
  ok(!ev.dp && E.opens.length === nOpen + 1, 'right button (auxclick 2) is left alone');
  const noBrk = treeOf(E.C.html(AMB, { broker: false }));
  ev = E.fire('auxclick', noBrk.chip, { button: 1 }); await ticks();
  ok(!ev.dp && E.opens.length === nOpen + 1, 'a name rendered without the Broker button keeps its native middle-click');
  // long-press
  E.fire('touchstart', T.chip, { touches: [{ clientX: 10, clientY: 10 }] });
  ev = E.fire('touchend', T.chip); await ticks();
  ok(!ev.dp && E.opens.length === nOpen + 1, 'short tap: no broker (the tap still reaches the drawer)');
  E.fire('touchstart', T.chip, { touches: [{ clientX: 10, clientY: 10 }] });
  await sleep(600);
  ok(T.n.cls.has('ag-ctr-hold'), 'after 550 ms the name shows the hold outline');
  ev = E.fire('touchend', T.chip); await ticks();
  ok(ev.dp && E.opens.length === nOpen + 2, 'long-press (≥550 ms) opens the broker chart and cancels the click');
  const cl = E.fire('click', T.chip);
  ok(cl.dp && cl.sp, 'the click that follows a long-press does not open the drawer');
  E.fire('touchstart', T.chip, { touches: [{ clientX: 10, clientY: 10 }] });
  E.fire('touchmove', T.chip, { touches: [{ clientX: 10, clientY: 60 }] });
  await sleep(600);
  ev = E.fire('touchend', T.chip); await ticks();
  ok(!ev.dp && E.opens.length === nOpen + 2, 'a scroll (finger moved) is not a long-press');

  // empty baseUrl → copy only + settings link
  const E2 = makeEnv({ ok: true, keys: [], values: {} });
  E2.fire('click', treeOf(E2.C.html(AMB)).b); await ticks();
  ok(E2.opens.length === 1 && E2.opens[0].n === 'angelone-chart' && E2.copies[0] === TXT, 'T210: empty config → the built-in Angel One default opens (name copied)');
  ok(E2.toasts[0].priority === 'warn' && /popup blocked/.test(E2.toasts[0].title), 'named open returned null here → popup-blocked warning (not a silent no-op)');
  ok(/Copied — set the broker chart URL in Settings/.test(src) && /BROKER_SETTINGS = '\/option-system\.html#brokerCard'/.test(src), 'the no-URL toast + settings link stay for a config whose template cannot be used');

  // deep link
  const E3 = makeEnv({ values: { brokerChart: { broker: 'Dhan', baseUrl: 'https://web.dhan.co/', symbolUrlTemplate: 'https://web.dhan.co/chart?securityId={TOKEN}&name={SYMBOL}' } } });
  E3.fire('click', treeOf(E3.C.html(Object.assign({ securityId: '52175' }, AMB))).b); await ticks();
  eq(E3.opens[0], { u: 'https://web.dhan.co/chart?securityId=52175&name=AMBUJACEM%2027%20OCT%202026%20CE%20280.00', n: '_blank', f: 'noopener,noreferrer' }, 'securityId + template → the filled deep link opens (each value encoded)');
  ok(E3.copies[0] === TXT && /Copied — opened the Dhan chart/.test(E3.toasts[0].title), 'deep link still copies the name');
  E3.fire('click', treeOf(E3.C.html(AMB)).b); await ticks();
  eq(E3.opens[1].u, 'https://web.dhan.co/', 'same template, contract without securityId → base URL');

  // T180: Angel One = ONE named tab "angelone-chart" without noopener (S1 MAILBOX 14:3x); every other host unchanged
  const BT = (u) => plainOf(E3.C.brokerTab(u));
  eq(BT('https://www.angelone.in/trade/tradeone/chart#ef5x=X'), { name: 'angelone-chart', features: null, named: true }, 'brokerTab: www.angelone.in → named tab "angelone-chart", no features at all (noopener would stop the reuse)');
  eq(BT('https://angelone.in/x').name, 'angelone-chart', 'brokerTab: bare angelone.in → the same named tab');
  ['https://web.dhan.co/charts', 'https://angelone.in.evil.com/x', 'https://notangelone.in/x', 'http://www.angelone.in/x', '', null].forEach((u) =>
    eq(BT(u), { name: '_blank', features: 'noopener,noreferrer', named: false }, 'brokerTab: ' + JSON.stringify(u) + ' → new tab with noopener,noreferrer'));
  const ANG = { values: { brokerChart: { broker: 'Angel One', baseUrl: 'https://www.angelone.in/trade/tradeone/chart', symbolUrlTemplate: 'https://www.angelone.in/trade/tradeone/chart#ef5x={SYMBOL}' } } };
  const E7 = makeEnv(ANG), tab7 = {};
  E7.ctx.open = (u, n, f) => { E7.opens.push({ u, n, f }); return tab7; };   // a named open returns the tab
  E7.fire('click', treeOf(E7.C.html(AMB)).b); await ticks();
  eq(E7.opens, [{ u: 'https://www.angelone.in/trade/tradeone/chart#ef5x=AMBUJACEM%2027%20OCT%202026%20CE%20280.00', n: 'angelone-chart' }], 'Angel One {SYMBOL} in the #fragment → deep link opens in the named tab "angelone-chart" (no noopener)');
  ok(E7.copies[0] === TXT && /Copied — opened the Angel One chart/.test(E7.toasts[0].title), 'Angel One deep link still copies the name (clipboard fallback) + toast');
  E7.fire('click', treeOf(E7.C.html(AMB)).b); await ticks();
  eq([E7.opens.length, E7.opens[1].n], [2, 'angelone-chart'], 'second click targets the SAME named tab (reused, not a new one)');
  const E8 = makeEnv({ values: { brokerChart: { broker: 'Angel One', baseUrl: 'https://www.angelone.in/trade/tradeone/chart', symbolUrlTemplate: '' } } });
  E8.ctx.open = (u, n, f) => { E8.opens.push({ u, n, f }); return {}; };
  E8.fire('click', treeOf(E8.C.html(AMB)).b); await ticks();
  ok(E8.opens[0].n === 'angelone-chart' && E8.opens[0].u === ANGEL + '#ef5x=AMBUJACEM%2027%20OCT%202026%20CE%20280.00' && E8.toasts[0].title === 'Opening in Angel One — name copied as fallback' && /tab "angelone-chart"/.test(E8.toasts[0].body), 'Angel One base URL → #ef5x=<name> in the named tab; toast "Opening in Angel One — name copied as fallback"');
  // T210: window.open(url, 'angelone-chart') with exactly 2 arguments, then the opener is nulled at once
  const E10 = makeEnv({ ok: true, keys: [], values: {} }), tab10 = { opener: 'PAGE' }, args10 = [];
  E10.ctx.open = function () { args10.push([].slice.call(arguments)); return tab10; };
  E10.fire('click', treeOf(E10.C.html(AMB)).b); await ticks();
  eq(args10, [[ANGEL + '#ef5x=AMBUJACEM%2027%20OCT%202026%20CE%20280.00', 'angelone-chart']], 'no config URL → window.open(default#ef5x=<exact name>, "angelone-chart") — 2 args, NO noopener (named tab reused)');
  ok(tab10.opener === null, "the opened tab's opener is set to null right away (no reverse tab-nabbing)");
  ok(E10.copies[0] === TXT && E10.toasts[0].title === 'Opening in Angel One — name copied as fallback' && /built-in default/.test(E10.toasts[0].body), 'name copied as fallback + toast; body says built-in default');
  E10.fire('click', treeOf(E10.C.html(AMB)).b); await ticks();
  eq(args10.map((a) => a[1]), ['angelone-chart', 'angelone-chart'], 'repeated clicks target the same named tab');
  const E11 = makeEnv({ ok: true, keys: [], values: {} }), tab11 = {};
  Object.defineProperty(tab11, 'opener', { set() { throw new Error('cross-origin'); }, get() { return 1; } });
  E11.ctx.open = () => tab11;
  E11.fire('click', treeOf(E11.C.html(AMB)).b); await ticks();
  ok(E11.warns.some((w) => /broker\.opener/.test(w)) && /Opening in Angel One/.test(E11.toasts[0].title), 'opener that cannot be cleared → logged through agCatch (no silent catch), tab still counted as opened');
  ok(/catchT\('broker\.opener'/.test(src) && /w\.opener = null/.test(src) && /window\.open\(url, tab\.name\);/.test(src), 'source: named open has no features argument and nulls the opener');
  const E9 = makeEnv(ANG);   // default fake open returns null = popup blocked for a named open
  E9.fire('click', treeOf(E9.C.html(AMB)).b); await ticks();
  ok(E9.copies[0] === TXT && E9.toasts[0].priority === 'warn' && /popup blocked: allow popups/.test(E9.toasts[0].title) && /did not open/.test(E9.toasts[0].body), 'named open returns null → "popup blocked" warning, the name is still copied');
  const kitSrc = read('js/ui-kit.js');
  ok(/api\.brokerTab = brokerTab;/.test(kitSrc) && /'angelone-chart'/.test(kitSrc), 'ui-kit.js copy has the same named-tab rule');

  // unsafe config → refused
  const E4 = makeEnv({ values: { brokerChart: { broker: 'X', baseUrl: 'https://web.dhan.co/?access_token=abc', symbolUrlTemplate: '' } } });
  E4.fire('click', treeOf(E4.C.html(AMB)).b); await ticks();
  ok(E4.opens.length === 0 && E4.toasts[0].priority === 'warn' && /NOT opened/.test(E4.toasts[0].title) && /login\/session/.test(E4.toasts[0].body), 'a URL with access_token= is refused: not opened, warning toast says why');

  // config fetch fails → copy only, agCatch, no silent catch
  const E5 = makeEnv(null);
  E5.ctx.fetch = () => Promise.reject(new Error('offline'));
  E5.fire('click', treeOf(E5.C.html(AMB)).b); await ticks();
  ok(E5.opens.length === 1 && E5.opens[0].n === 'angelone-chart' && E5.copies[0] === TXT && E5.warns.some((w) => /broker\.config/.test(w)), 'config fetch failure (no remembered copy) → built-in Angel One default, logged through agCatch');

  // busy page: remembered copy (localStorage) opens at once; the head prefetch; the 4 s give-up
  const store = { 'ag.brokerChart.v1': JSON.stringify({ present: true, broker: 'Dhan', baseUrl: 'https://web.dhan.co/charts', symbolUrlTemplate: '' }) };
  const E6 = makeEnv(null);
  const E6b = (() => {   // fresh env whose localStorage holds a copy and whose GET never answers
    const L = [], opens = [], toasts = [], fetches = [];
    const ctx = { document: { readyState: 'loading', currentScript: { src: 'http://x/js/contract-name.js?v=1' }, head: { appendChild() {} }, body: { appendChild() {}, removeChild() {} }, getElementById: () => null, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, select() {} }), addEventListener: (t, fn, o) => L.push({ type: t, fn }) },
      console: { warn() {}, log() {} }, setTimeout, clearTimeout, Promise, encodeURIComponent, decodeURIComponent,
      localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } },
      navigator: { clipboard: { writeText: () => Promise.resolve() } }, UIKit: { toast: (o) => toasts.push(o) }, agCatch() {},
      fetch: (u) => { fetches.push(u); return new Promise(() => {}); } };
    ctx.window = ctx; ctx.open = (u, n, f) => { opens.push({ u, n, f }); return null; };
    vm.createContext(ctx); vm.runInContext(read('js/contract-name.js'), ctx);
    return { ctx, L, opens, toasts, fetches, C: ctx.agContract };
  })();
  eq(E6b.fetches, ['/api/option-system'], 'loaded from contract-name.js in <head> → the one config GET starts at load (ahead of the page polls)');
  const t6 = treeOf(E6b.C.html(AMB));
  E6b.L.filter((x) => x.type === 'click').forEach((x) => x.fn({ type: 'click', target: t6.b, preventDefault() {}, stopPropagation() {} }));
  eq(E6b.opens, [{ u: 'https://web.dhan.co/charts', n: '_blank', f: 'noopener,noreferrer' }], 'GET still pending but a remembered copy exists → window.open runs inside the click itself');
  eq(E6b.fetches.length, 1, 'still one GET (no new request per click)');
  ok(/AbortController/.test(src) && /ctl\.abort\(\); \}, 4000\)/.test(src) && /u\.unavailable = true/.test(src) && /broker settings not loaded yet/.test(src), 'the GET gives up after 4 s → copy only + "broker settings not loaded yet" toast, retried on the next click');
  ok(/catchT\('broker\.cache\.read'/.test(src) && /catchT\('broker\.cache\.write'/.test(src), 'localStorage read/write failures go through agCatch (private window still works)');
  ok(E6.fetches.length === 0, 'no prefetch outside a loading <head> script (node / ui-kit copy): warm-up on hover or click instead');

  // ── 5. option-system.html Broker chart card ──────────────────────────────
  const page = read('option-system.html');
  ok(/<script src="\/js\/contract-name\.js[^"]*"><\/script>/.test(page.split('</head>')[0]), 'option-system.html loads contract-name.js in <head> (isSafeBrokerUrl / brokerTarget shared with the buttons)');
  ok(/id="brokerCard"/.test(page) && /id="bkName"/.test(page) && /id="bkBase"/.test(page) && /id="bkTpl"/.test(page) && /id="bkTest"/.test(page) && /id="bkSave"[^>]*disabled/.test(page), 'card: broker name, base URL, URL template, Test, Save (disabled by default)');
  ok(/\{TOKEN\}<\/b> = Dhan securityId/.test(page) && /\{SYMBOL\}<\/b> = the exact contract text/.test(page), 'help: {TOKEN} = Dhan securityId, {SYMBOL} = exact contract text');
  ok(!/telegram/i.test(page.slice(page.indexOf('id="brokerCard"'), page.indexOf('Change log'))), 'no Telegram in the card');
  const inline = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.indexOf('T176 Broker chart card') >= 0);
  ok(!!inline, 'the card code is in the page script');
  ok(!/overflow-y:\s*(auto|scroll)/.test(page.slice(page.indexOf('/* T176 Broker chart card */'), page.indexOf('td a.aud{'))), 'card CSS adds no inner scrollbar');

  async function runPage(api, opts) {
    opts = opts || {};
    const els = {}, posts = [], opens = [], confirms = [];
    const mk = (id) => els[id] || (els[id] = { id, value: (opts.vals || {})[id] || '', innerHTML: '', textContent: '', disabled: id === 'bkSave' || id === 'save', hidden: false, style: {}, cls: new Set(),
      classList: { add(c) { els[id].cls.add(c); }, remove(c) { els[id].cls.delete(c); }, toggle(c, on) { if (on) els[id].cls.add(c); else els[id].cls.delete(c); }, contains(c) { return els[id].cls.has(c); } },
      L: {}, addEventListener(t, f) { (this.L[t] = this.L[t] || []).push(f); }, focus() {}, querySelectorAll: () => [], scrollIntoView() {}, appendChild(o) { (this.kids = this.kids || []).push(o); } });
    const document = { getElementById: mk, head: { appendChild() {} }, body: { appendChild() {}, removeChild() {} }, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }), addEventListener() {} };
    const fetchMock = (u, o) => {
      const m = (o && o.method) || 'GET';
      if (m !== 'GET') { const body = JSON.parse(o.body); posts.push({ u, body }); const r = opts.post ? opts.post(u, body) : { s: 200, j: { ok: true } }; return Promise.resolve({ status: r.s, json: () => Promise.resolve(r.j) }); }
      if (u === '/api/option-system') return Promise.resolve({ status: 200, json: () => Promise.resolve(JSON.parse(JSON.stringify(api))) });
      if (/^\/api\/config\/changes/.test(u)) return Promise.resolve({ status: 200, json: () => Promise.resolve({ ok: true, changes: [] }) });
      return Promise.resolve({ status: 404, json: () => Promise.resolve({}) });
    };
    const ctx = { document, console: { warn() {}, log() {}, error() {} }, setTimeout, clearTimeout, Promise, encodeURIComponent, decodeURIComponent, JSON, Object, Array, String, Number, isFinite, Math, Date, Set,
      location: { hash: '' }, navigator: {}, fetch: fetchMock, agCatch() {},
      confirm: (t) => { confirms.push(t); return opts.confirm !== false; } };
    ctx.window = ctx; ctx.open = (u, n, f) => { opens.push({ u, n, f }); return null; };
    vm.createContext(ctx);
    vm.runInContext(read('js/contract-name.js'), ctx, { filename: 'contract-name.js' });
    vm.runInContext(inline, ctx, { filename: 'option-system-inline.js' });
    await ticks(12);
    return { els, posts, opens, confirms, ctx, input: (id, v) => { els[id].value = v; (els[id].L.input || []).forEach((f) => f()); } };
  }
  const BASE = { ok: true, sections: ['ema'], counts: {}, keys: [{ key: 'ema.fast', section: 'ema', type: 'int', min: 2, max: 50, label: 'EMA fast', value: 9, consumers: [] }], values: { ema: { fast: 9 } } };

  // without the S1 key
  const P1 = await runPage(BASE);
  ok(P1.els.bkSave.disabled === true && /waiting for S1 config key/i.test(P1.els.bkNote.textContent) && /Save disabled/.test(P1.els.bkNote.textContent), 'no brokerChart key on the server → note "waiting for S1 config key — Save disabled", Save disabled');
  P1.input('bkBase', 'https://web.dhan.co/charts');
  ok(P1.els.bkSave.disabled === true, 'typing a URL does not enable Save while the key is missing');
  P1.els.bkSave.onclick(); await ticks(12);
  eq(P1.posts.length, 0, 'Save without the key never POSTs an unknown key');
  P1.els.bkTest.onclick();
  eq(P1.opens, [{ u: 'https://web.dhan.co/charts', n: '_blank', f: 'noopener,noreferrer' }], 'Test opens the typed base URL in a new tab (noopener,noreferrer), no POST');
  P1.input('bkTpl', 'https://web.dhan.co/c?token={TOKEN}&q={SYMBOL}');
  P1.els.bkTest.onclick();
  eq(P1.opens[1].u, 'https://web.dhan.co/c?token=35001&q=NIFTY%2028%20OCT%202026%20CE%2024850.00', 'Test with a template opens it filled with the sample contract');
  P1.input('bkBase', 'https://web.dhan.co/?session=abc');
  ok(P1.els.bkBase.cls.has('bad') && /login\/session/.test(P1.els.bkMsg.innerHTML), 'an unsafe URL is marked red with the reason');
  P1.input('bkTpl', ''); P1.els.bkTest.onclick();
  ok(P1.opens.length === 2 && /Not opened/.test(P1.els.bkMsg.innerHTML), 'Test refuses to open an unsafe URL');
  eq(P1.posts.length, 0, 'still 0 POST');

  // with the key: dryRun → confirm → POST confirm:true
  const WITH = JSON.parse(JSON.stringify(BASE));
  WITH.keys.push({ key: 'brokerChart.broker', section: 'brokerChart', type: 'string', value: '' }, { key: 'brokerChart.baseUrl', section: 'brokerChart', type: 'string', value: '' }, { key: 'brokerChart.symbolUrlTemplate', section: 'brokerChart', type: 'string', value: '' });
  WITH.values.brokerChart = { broker: '', baseUrl: '', symbolUrlTemplate: '' };
  const P2 = await runPage(WITH, { vals: { who: 'mayur', reason: 'broker chart button' } });
  ok(!/brokerChart/.test(P2.els.tb.innerHTML), 'brokerChart.* keys are edited in the card, not as number rows in the table');
  ok(P2.els.bkSave.disabled === true && !/Waiting for S1/.test(P2.els.bkNote.textContent) && P2.els.bkNote.textContent.indexOf('built-in default: Angel One (https://www.angelone.in/trade/tradeone/chart#ef5x=<name>') >= 0, 'key present, URLs empty: no waiting note, says the built-in Angel One default is in use; Save waits for a change');
  ok(page.indexOf('placeholder="Angel One (built-in default)"') > 0 && page.indexOf('placeholder="https://www.angelone.in/trade/tradeone/chart (built-in default)"') > 0 && page.indexOf('Built-in default (owner, T210): Angel One') > 0, 'card shows the Angel One defaults (placeholders + help text)');
  P2.opens.length = 0; P2.els.bkTest.onclick();
  eq(P2.opens, [{ u: 'https://www.angelone.in/trade/tradeone/chart#ef5x=NIFTY%2028%20OCT%202026%20CE%2024850.00', n: 'angelone-chart' }], 'Test with empty fields → the sample #ef5x=NIFTY%2028%20OCT%202026%20CE%2024850.00 in the named tab, no features');
  eq(P2.posts.length, 0, 'Test never POSTs');
  P2.input('bkName', 'Dhan'); P2.input('bkBase', 'https://web.dhan.co/charts');
  ok(P2.els.bkSave.disabled === false, 'a valid change enables Save');
  P2.els.bkSave.onclick(); await ticks(16);
  eq(P2.posts.map((p) => [p.u, !!p.body.dryRun, !!p.body.confirm]), [['/api/config/change', true, false], ['/api/config/change', false, true]], 'Save = POST dryRun first, then the confirmed POST /api/config/change');
  eq(P2.posts[1].body, { file: 'option-system', patch: { 'brokerChart.broker': 'Dhan', 'brokerChart.baseUrl': 'https://web.dhan.co/charts' }, who: 'mayur', reason: 'broker chart button', confirm: true }, 'body: file option-system, only the changed brokerChart keys, who + reason + confirm:true');
  ok(P2.confirms.length === 1 && /brokerChart\.baseUrl:  ""  →  "https:\/\/web\.dhan\.co\/charts"/.test(P2.confirms[0]) && /Reason: broker chart button/.test(P2.confirms[0]), 'confirm dialog lists old → new and the reason');
  ok(/Saved broker chart/.test(P2.els.bkMsg.innerHTML), 'success message');

  const P3 = await runPage(WITH, { vals: { who: 'mayur', reason: 'broker chart button' }, confirm: false });
  P3.input('bkBase', 'https://web.dhan.co/charts'); P3.els.bkSave.onclick(); await ticks(16);
  ok(P3.posts.length === 1 && P3.posts[0].body.dryRun === true && /cancelled/.test(P3.els.bkMsg.innerHTML), 'cancel in the dialog → only the dry run (writes nothing), no save POST');

  const P4 = await runPage(WITH, { vals: { who: 'mayur', reason: 'broker chart button' }, post: (u, b) => (b.dryRun ? { s: 400, j: { ok: false, dryRun: true, code: 'VALIDATION', errors: ['brokerChart.baseUrl: refused'] } } : { s: 200, j: { ok: true } }) });
  P4.input('bkBase', 'https://web.dhan.co/charts'); P4.els.bkSave.onclick(); await ticks(16);
  ok(P4.posts.length === 1 && P4.confirms.length === 0 && /dry run refused/.test(P4.els.bkMsg.innerHTML), 'a dry-run refusal stops before the dialog; nothing saved');

  const P5 = await runPage(WITH, { vals: { who: '', reason: '' } });
  P5.input('bkBase', 'https://web.dhan.co/charts'); P5.els.bkSave.onclick(); await ticks(8);
  ok(P5.posts.length === 0 && /Changed by/.test(P5.els.bkMsg.innerHTML), 'no name in "Changed by" → not saved, no POST');

  const OBJ = JSON.parse(JSON.stringify(BASE)); OBJ.values.brokerChart = { broker: 'Dhan', baseUrl: '', symbolUrlTemplate: '' };
  const P6 = await runPage(OBJ, { vals: { who: 'mayur', reason: 'broker chart button' } });
  ok(P6.els.bkName.value === 'Dhan', 'card filled from values.brokerChart');
  P6.input('bkBase', 'https://web.dhan.co/charts'); P6.els.bkSave.onclick(); await ticks(16);
  eq(P6.posts[1] && P6.posts[1].body.patch, { brokerChart: { broker: 'Dhan', baseUrl: 'https://web.dhan.co/charts', symbolUrlTemplate: '' } }, 'server exposes only the object → patch {brokerChart:{…}}');

  // ── 6. live T179 shape (S1 MAILBOX 18:07; restart 18:17): keys type 'text' / 'url', no values.brokerChart ──
  const LIVE_KEYS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-broker-chart-live-2026-10-13.json'), 'utf8')).keys;
  const LIVE = JSON.parse(JSON.stringify(BASE)); LIVE.keys.push(...LIVE_KEYS);
  eq(C.brokerFromApi(LIVE), { present: true, broker: '', baseUrl: '', symbolUrlTemplate: '', openMode: '', tabName: '' }, 'live keys (text/url, all empty) → present, nothing set');
  const P7 = await runPage(LIVE, { vals: { who: 'mayur', reason: 'owner chose tv.dhan.co 2026-10-13' } });
  ok(P7.els.bkSave.disabled === true && !/Waiting for S1/.test(P7.els.bkNote.textContent), 'live key present → no waiting note; Save disabled until something changes');
  P7.input('bkName', 'Dhan'); P7.input('bkBase', 'https://tv.dhan.co'); P7.els.bkSave.onclick(); await ticks(16);
  eq(P7.posts[1] && P7.posts[1].body.patch, { 'brokerChart.broker': 'Dhan', 'brokerChart.baseUrl': 'https://tv.dhan.co' }, 'live: owner value → dotted patch, strings as typed, only the changed keys');

  // ── 7. generic Save form parse(): S1's new 'text' / 'url' kinds (the main table skips brokerChart.*, future keys use these) ──
  const OS = read('option-system.html').split('\r\n').join('\n');   // CRLF checkout: LF-only terminator scan (same as 2b9c00bd)
  const pm = /function parse\(k, text\) \{[\s\S]*?\n  \}\n/.exec(OS);
  ok(!!pm, 'option-system.html parse() found');
  const parse = vm.runInNewContext('var HHMM = /^([01]\\d|2[0-3]):[0-5]\\d$/;' + pm[0] + ';parse', {});
  const [kName, kBase, kTpl] = LIVE_KEYS;
  eq(parse(kName, 'Dhan'), { v: 'Dhan' }, "text → the string");
  eq(parse(kName, ''), { v: '' }, "text '' allowed (= not set)");
  ok(/longer than 40/.test(parse(kName, 'x'.repeat(41)).err), 'text over maxLen → error');
  eq(parse(kBase, 'https://tv.dhan.co'), { v: 'https://tv.dhan.co' }, 'url https → the string');
  eq(parse(kBase, ''), { v: '' }, "url '' allowed");
  ok(/https link only/.test(parse(kBase, 'http://tv.dhan.co').err), 'url http → error (server re-checks the rest)');
  ok(/TOKEN/.test(parse(kTpl, 'https://www.angelone.in/trade/tradeone/chart').err), 'template without {TOKEN}/{SYMBOL} → error');
  eq(parse(kTpl, 'https://www.angelone.in/trade/tradeone/chart#ef5x={SYMBOL}'), { v: 'https://www.angelone.in/trade/tradeone/chart#ef5x={SYMBOL}' }, 'Angel One template passes');
  ok(!('err' in parse({ type: 'int', min: 2, max: 50 }, '9')), 'int kind unchanged');

  // ── 8. T216 follow-up (S1 MAILBOX 2026-10-14 00:0x): openMode + tabName come from config/option-system.json ──
  const NAME8 = 'NIFTY 28 OCT 2026 CE 24850.00', ENC8 = '#ef5x=NIFTY%2028%20OCT%202026%20CE%2024850.00';
  const LIVE14 = { broker: 'Angel One', baseUrl: ANGEL, symbolUrlTemplate: '', openMode: 'hash-ef5x', tabName: 'angelone-chart' };   // config/option-system.json 2026-10-14
  eq(C.brokerFromApi({ values: { brokerChart: LIVE14 } }), Object.assign({ present: true }, LIVE14), 'values.brokerChart: openMode + tabName read with broker / baseUrl / template');
  eq(C.brokerFromApi({ keys: [{ key: 'brokerChart.baseUrl', value: ANGEL }, { key: 'brokerChart.openMode', value: 'new-tab' }, { key: 'brokerChart.tabName', value: 'x-tab' }] }).openMode + '|' + C.brokerFromApi({ keys: [{ key: 'brokerChart.tabName', value: 'x-tab' }] }).tabName, 'new-tab|x-tab', 'dotted brokerChart.openMode / brokerChart.tabName keys read too');
  const t14 = C.brokerTarget(LIVE14, NAME8, null);
  eq([t14.mode, t14.url, t14.broker, t14.builtIn], ['ef5x', ANGEL + ENC8, 'Angel One', false], "live config (openMode 'hash-ef5x') → baseUrl + '#ef5x=' + encodeURIComponent(name), builtIn false");
  eq(plainOf(C.brokerTargetTab(LIVE14, t14)), { name: 'angelone-chart', features: null, named: true }, 'live config tabName "angelone-chart" → window.open target');
  const MY = Object.assign({}, LIVE14, { tabName: 'my-chart' });
  eq(C.brokerTargetTab(MY, C.brokerTarget(MY, NAME8, null)).name, 'my-chart', 'the tab name is read from config (my-chart), not the built-in "angelone-chart"');
  const OTH = { broker: 'MyBroker', baseUrl: 'https://charts.example.com/c', openMode: 'hash-ef5x', tabName: 'mb-chart' };
  const tO = C.brokerTarget(OTH, NAME8, null);
  eq([tO.mode, tO.url, C.brokerTargetTab(OTH, tO).name], ['ef5x', 'https://charts.example.com/c' + ENC8, 'mb-chart'], "openMode 'hash-ef5x' works for any https host (config decides, not the angelone.in host rule)");
  const NT = Object.assign({}, LIVE14, { openMode: 'new-tab' }), tN = C.brokerTarget(NT, NAME8, null);
  eq([tN.mode, tN.url, plainOf(C.brokerTargetTab(NT, tN))], ['base', ANGEL, { name: '_blank', features: 'noopener,noreferrer', named: false }], "openMode 'new-tab' → the base URL (no #ef5x) in a new tab with noopener, even for angelone.in");
  const UK = Object.assign({}, LIVE14, { openMode: 'popup-xyz' }), tU = C.brokerTarget(UK, NAME8, null);
  ok(tU.mode === 'base' && tU.url === ANGEL && /unknown openMode "popup-xyz"/.test(tU.why) && C.brokerTargetTab(UK, tU).name === '_blank', 'unknown openMode → the base URL opened plainly (new tab, noopener) + a why');
  eq(plainOf(C.brokerTargetTab(Object.assign({}, LIVE14, { tabName: '' }), t14)), { name: '_blank', features: 'noopener,noreferrer', named: false }, "hash-ef5x with tabName '' → a new tab every click (S1 option-config.js meaning)");
  ['_self', '_top', 'a b', 'x"y', '1abc'].forEach((bad) => eq(C.brokerTargetTab(Object.assign({}, LIVE14, { tabName: bad }), t14).name, '_blank', 'tabName ' + JSON.stringify(bad) + ' is not a plain window name → a new tab (never _self / _top)'));
  eq(C.brokerTargetTab({ broker: 'Angel One', baseUrl: ANGEL }, C.brokerTarget({ broker: 'Angel One', baseUrl: ANGEL }, NAME8, null)).name, 'angelone-chart', 'a config without openMode (older file) keeps the T180 host rule');
  eq(C.brokerTargetTab(null, C.brokerTarget(null, NAME8, null)).name, 'angelone-chart', 'no config → built-in fallback openMode hash-ef5x + tab angelone-chart');
  eq(C.brokerEffective({ name: 'Angel One (name)', baseUrl: ANGEL }).broker, 'Angel One (name)', 'label: brokerChart.name accepted when broker is absent');

  // click path with the live config: window.open(url, tabName) 2 args, opener nulled, label from `broker`
  const E12 = makeEnv({ ok: true, keys: [], values: { brokerChart: Object.assign({}, LIVE14, { broker: 'Angel One Pro', tabName: 'ao-tab' }) } }), tab12 = { opener: 'PAGE' }, args12 = [];
  E12.ctx.open = function () { args12.push([].slice.call(arguments)); return tab12; };
  E12.fire('click', treeOf(E12.C.html(AMB)).b); await ticks();
  eq(args12, [[ANGEL + '#ef5x=AMBUJACEM%2027%20OCT%202026%20CE%20280.00', 'ao-tab']], 'click → window.open(baseUrl#ef5x=<name>, config tabName) — 2 args, no noopener');
  ok(tab12.opener === null && E12.copies[0] === TXT && E12.toasts[0].title === 'Opening in Angel One Pro — name copied as fallback' && /tab "ao-tab"/.test(E12.toasts[0].body) && !/built-in/.test(E12.toasts[0].body), 'opener nulled; name copied; toast label from config `broker`, tab from config, not "built-in"');
  const E13 = makeEnv({ values: { brokerChart: Object.assign({}, LIVE14, { openMode: 'popup-xyz' }) } });
  E13.fire('click', treeOf(E13.C.html(AMB)).b); await ticks();
  ok(E13.opens.length === 1 && E13.opens[0].u === ANGEL && E13.opens[0].n === '_blank' && E13.opens[0].f === 'noopener,noreferrer' && E13.copies[0] === TXT && /unknown openMode/.test(E13.toasts[0].body), 'unknown openMode click → name copied + base URL in a plain new tab; the toast says why');
  const E14 = makeEnv({ values: { brokerChart: Object.assign({}, LIVE14, { openMode: 'new-tab' }) } });
  E14.fire('click', treeOf(E14.C.html(AMB)).b); await ticks();
  eq(E14.opens, [{ u: ANGEL, n: '_blank', f: 'noopener,noreferrer' }], "openMode 'new-tab' click → base URL, new tab, noopener");
  ok(blk(read('js/contract-name.js')) === blk(read('js/ui-kit.js')) && /api\.brokerTargetTab = brokerTargetTab;/.test(read('js/ui-kit.js')), 'ui-kit.js carries the same openMode / tabName code (parity block)');

  // settings card: openMode / tabName shown; editable only once the server lists them
  ok(/id="bkMode"/.test(page) && /<option value="hash-ef5x">/.test(page) && /<option value="new-tab">/.test(page) && /id="bkTab"/.test(page), 'card: Open mode (select hash-ef5x / new-tab) + Named tab fields');
  const P8 = await runPage(WITH, { vals: { who: 'mayur', reason: 'tab name from config' } });
  ok(P8.els.bkMode.disabled === true && P8.els.bkTab.disabled === true && /read-only/.test(P8.els.bkMode.title) && /not in the server answer yet/.test(P8.els.bkNote.textContent) === false, 'server without openMode/tabName → both fields read-only (title says why)');
  const M = JSON.parse(JSON.stringify(BASE)); M.values.brokerChart = Object.assign({}, LIVE14);
  const P9 = await runPage(M, { vals: { who: 'mayur', reason: 'tab name from config' } });
  ok(P9.els.bkMode.value === 'hash-ef5x' && P9.els.bkTab.value === 'angelone-chart' && P9.els.bkMode.disabled === false && P9.els.bkTab.disabled === false && P9.els.bkSave.disabled === true, 'server with openMode/tabName → filled from config, editable, Save waits for a change');
  P9.opens.length = 0; P9.els.bkTest.onclick();
  eq(P9.opens, [{ u: ANGEL + ENC8, n: 'angelone-chart' }], 'Test uses the config openMode + tabName');
  P9.input('bkTab', '_self');
  ok(P9.els.bkTab.cls.has('bad') && P9.els.bkSave.disabled === true && /Named tab: letters/.test(P9.els.bkMsg.innerHTML), 'tabName "_self" → red + reason, Save disabled');
  P9.input('bkTab', 'ao-tab');
  ok(P9.els.bkSave.disabled === false, 'a valid tab name enables Save');
  P9.els.bkSave.onclick(); await ticks(16);
  eq(P9.posts[1] && P9.posts[1].body.patch, { brokerChart: { broker: 'Angel One', baseUrl: ANGEL, symbolUrlTemplate: '', openMode: 'hash-ef5x', tabName: 'ao-tab' } }, 'object patch carries openMode + tabName once the server has them (safe path: dryRun → confirm → confirm:true)');
  ok(P9.posts[0].body.dryRun === true && P9.posts[1].body.confirm === true, 'the Save went dry run first, then confirm:true (mocked; never clicked live)');
  const MD = JSON.parse(JSON.stringify(BASE)); MD.keys.push(...['broker', 'baseUrl', 'symbolUrlTemplate', 'openMode', 'tabName'].map((k) => ({ key: 'brokerChart.' + k, section: 'brokerChart', type: 'text', value: LIVE14[k] })));
  const P10 = await runPage(MD, { vals: { who: 'mayur', reason: 'new tab mode' } });
  P10.els.bkMode.value = 'new-tab'; (P10.els.bkMode.L.change || []).forEach((fn) => fn());
  P10.els.bkSave.onclick(); await ticks(16);
  eq(P10.posts[1] && P10.posts[1].body.patch, { 'brokerChart.openMode': 'new-tab' }, 'dotted keys: only the changed brokerChart.openMode is sent');
  const MU = JSON.parse(JSON.stringify(BASE)); MU.values.brokerChart = Object.assign({}, LIVE14, { openMode: 'popup-xyz' });
  const P11 = await runPage(MU);
  ok(P11.els.bkMode.kids && P11.els.bkMode.kids.length === 1 && P11.els.bkMode.kids[0].value === 'popup-xyz' && P11.els.bkMode.value === 'popup-xyz' && !P11.els.bkMode.cls.has('bad'), 'an unknown openMode from config is shown as sent (extra option), not swapped');

  console.log('\n' + pass + ' assertions passed');
})().catch((e) => { console.error(e); process.exit(1); });
