/**
 * ui-alert-mute — T58: /alerts.html says exactly what the per-type mute does (docs/233 §T58, docs/202 §Per-type mute).
 * Run: node test/ui-alert-mute.test.js
 *
 * @test:regression @test:unit
 *
 *   · wording: Sound off = "Delivered silently — still in the inbox" (shown with 🔕); Enabled off = hidden, asks first;
 *     P3 = disabled control + "locked" reason matching 409 LOCKED; critical P5 = "always delivered";
 *   · mute log: newest first, every value escaped, "—" for nulls, old (was/now) and settings (before/after) lines;
 *     404 from the read route → an honest "not available yet" note, never an empty log;
 *   · the whole page script run in node with a stub DOM and a mocked fetch: NO POST on load, none on opening the
 *     Settings tab; the mute log is read only when Settings opens.
 * Nothing here talks to the live server.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'alerts.html'), 'utf8');
const ESC = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

console.log('ui-alert-mute (T58: deliver-only wording, P3 locked, P5 always delivered, mute log, no POST on load)');

// ── source: the words are on the page ───────────────────────────────────────
ok(page.includes("SOUND_OFF_TEXT = 'Delivered silently — still in the inbox'"), 'Sound off wording: "Delivered silently — still in the inbox"');
ok(/<b>Sound off<\/b> = ' \+ SOUND_OFF_TEXT/.test(page) && /<b>Enabled off<\/b> = hidden from the list, stream, inbox and toasts \(asks first\)/.test(page), 'settings note explains Sound off (delivered, 🔕) and Enabled off (hidden, asks first)');
ok(/<b>P3<\/b> risk alerts are <b>locked<\/b> on \(the server refuses: 409 LOCKED\)/.test(page) && /<b>Critical P5<\/b> alerts are <b>always delivered<\/b>/.test(page), 'settings note: P3 locked (409 LOCKED), critical P5 always delivered');
ok(/<th>When<\/th><th>Who<\/th><th>Type<\/th><th>What<\/th><th>Old → new<\/th><th>Via<\/th>/.test(page) && /id="muteLog"/.test(page) && /id="muteLogNote"/.test(page), 'mute log table: when / who / type / what / old → new / via');
ok(/if \(TAB === 'settings'\) \{ loadSettings\(\); loadMuteLog\(false\); \}/.test(page) && !/loadFeed\(\)\.then\([^\n]*loadMuteLog/.test(page), 'mute log is read when the Settings tab opens, not on page load');
ok(/agCatch\('alerts\.muteLog'/.test(page), 'mute log read failure is not silent (agCatch + the note says why)');

// ── cells + log functions in a sandbox ──────────────────────────────────────
const src = page.slice(page.indexOf('var MUTE = null'), page.indexOf('function postMute'));
const SB = { esc: ESC, SETTINGS: { rules: [{ id: 'a', p: 'P1', name: 'A', on: true, sound: 'loud' }, { id: 'r', p: 'P3', name: 'R', on: true, sound: 'beep' }, { id: 'h', p: 'P5', name: 'H', on: true, sound: 'none' }] }, fetch: () => Promise.reject(new Error('no fetch in this test')), Promise };
vm.createContext(SB);
vm.runInContext(src + '; this.__ = { soundCell, enabledCell, lockOf, setMute, muteLogHtml, muteLogRows, muteLogNote };', SB);
const T = SB.__, rule = (id) => SB.SETTINGS.rules.find((r) => r.id === id);

// no API yet (404): P3 still shown locked
ok(/disabled data-locked="1"/.test(T.enabledCell(rule('r'))) && /🔒 locked/.test(T.enabledCell(rule('r'))) && /· 409/.test(T.enabledCell(rule('r'))), 'no API: P3 Enabled is a disabled control with a "locked" reason (409 LOCKED)');
ok(/critical P5 alerts are always delivered/.test(T.enabledCell(rule('h'))), 'no API: P5 says "critical P5 alerts are always delivered"');

T.setMute({ ok: true, types: [
  { type: 'a', sound: false, enabled: false, lockedEnabled: false, lockReason: null },
  { type: 'r', sound: true, enabled: true, lockedEnabled: true, lockReason: 'P3 always on (owner rule)' },
  { type: 'h', sound: true, enabled: true, lockedEnabled: false, lockReason: 'critical P5 alerts are always delivered' }] });
const sa = T.soundCell(rule('a'));
ok(/🔕 Delivered silently — still in the inbox/.test(sa) && !/disabled/.test(sa) && !/ checked/.test(sa), 'API: Sound off reads "🔕 Delivered silently — still in the inbox" (and stays clickable)');
ok(!/Delivered silently/.test(T.soundCell(rule('r')).split('title=')[0]) && /title="Sound on — click to deliver silently/.test(T.soundCell(rule('r'))), 'API: Sound on offers to "deliver silently", no 🔕 line');
ok(/hidden — still logged and measured/.test(T.enabledCell(rule('a'))), 'API: Enabled off says hidden — still logged and measured');
const er = T.enabledCell(rule('r'));
ok(/data-mute="enabled"[^>]*disabled data-locked="1" title="P3 always on \(owner rule\)"/.test(er) && /title="P3 always on \(owner rule\) — the server refuses a disable: 409 LOCKED">🔒 locked<\/span><div class="why">P3 always on \(owner rule\) · 409<\/div>/.test(er), 'API: P3 Enabled disabled + "🔒 locked" + "P3 always on (owner rule) · 409" (tooltip: 409 LOCKED)');
ok(!/data-mute="sound"[^>]*disabled/.test(T.soundCell(rule('r'))), 'API: P3 Sound is NOT locked (a P3 may be delivered silently)');
ok(/critical P5 alerts are always delivered/.test(T.enabledCell(rule('h'))) && !/data-mute="enabled"[^>]*disabled/.test(T.enabledCell(rule('h'))), 'API: P5 shows "critical P5 alerts are always delivered" and the type can still be disabled');

// mute log
const LOG = [
  { at: '2026-10-11T09:00:00.000Z', via: 'mute', type: 'ivSpike', was: { sound: true, enabled: true }, now: { sound: false, enabled: true } },
  { at: '2026-10-11T12:30:00.000Z', via: 'mute', type: 'oiWall<script>', from: { sound: true, enabled: true }, to: { sound: true, enabled: false }, confirm: true, ip: '::1', origin: 'http://x/"><img src=x onerror=alert(1)>' },
  { at: '2026-10-11T10:15:00.000Z', via: 'settings', before: { ivSpike: { sound: false, enabled: true } }, after: {}, confirm: false, ip: null, origin: null },
  { at: null, via: null, type: null, from: null, to: null },
];
const html = T.muteLogHtml(LOG);
const ats = [...html.matchAll(/<tr><td class="num">([^<]*)<\/td>/g)].map((m) => m[1]);
ok(ats.join('|') === '2026-10-11 12:30:00|2026-10-11 10:15:00|2026-10-11 09:00:00|—', 'mute log is newest first whatever order it arrives in; a null time is "—" at the end (' + ats.join(', ') + ')');
ok(!/<script>|<img /.test(html) && html.includes('oiWall&lt;script&gt;') && html.includes('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;'), 'mute log escapes the type and the origin (no <script>, no <img> injected)');
ok(/::1 · http:\/\/x\//.test(html) && /<td>enabled<\/td><td>sound on, enabled on → sound on, enabled off<\/td><td>mute <span class="dim">\(confirmed\)<\/span>/.test(html), 'who = ip · origin; what = the changed field; old → new in words; a confirmed disable is marked');
ok(/<td>sound<\/td><td>sound on, enabled on → sound off, enabled on<\/td>/.test(html), 'an old line (was / now) renders the same way');
ok(/<td>—<\/td><td>—<\/td><td>ivSpike<\/td><td>ivSpike [^<]*→ —<\/td><td>settings<\/td>/.test(html.replace(/&quot;/g, '"')), 'a settings change (before / after, no type, no ip): who and type "—", what = the type that changed, empty after = "—"');
ok(/<tr><td class="num">—<\/td><td>—<\/td><td>—<\/td><td>—<\/td><td>— → —<\/td><td>—<\/td><\/tr>/.test(html), 'a row of nulls is all "—"');
ok(/No mute change logged yet/.test(T.muteLogHtml([])) && /No mute change logged yet/.test(T.muteLogHtml(null)), 'empty log says "No mute change logged yet"');

// T116: the REAL read route (GET /api/alerts-engine/mute/changes after S1's 16:18 restart) sends one row per field:
// {at, who:"ip · origin"|null, reason, via, confirm, rule, field, old, new} — not type/from/to
const LIVE_LOG = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', 'alerts-mute-changes.json'), 'utf8'));
const lh = T.muteLogHtml(LIVE_LOG.changes);
ok(LIVE_LOG.changes.length === 6 && /<td>127\.0\.0\.1 · http:\/\/127\.0\.0\.1:3000<\/td><td>volBurst<\/td><td>enabled<\/td><td>off → on<\/td><td>mute<\/td>/.test(lh), 'live row: type = rule (volBurst), what = field (enabled), old → new = off → on');
ok(/<td>volBurst<\/td><td>enabled<\/td><td>on → off<\/td><td>mute <span class="dim">\(confirmed\)<\/span>/.test(lh), 'live: the confirmed disable is marked');
ok(/<td>—<\/td><td>cand2x<\/td><td>sound<\/td><td>on → off<\/td>/.test(lh) && !/<td>— → —<\/td>/.test(lh), 'live: who null → "—"; no row falls back to "— → —" (the old page read from/to that this route never sends)');
ok(/· why &lt;b&gt;/.test(T.muteLogHtml([{ at: '2026-10-12T00:00:00Z', rule: 'x', field: 'sound', old: true, new: false, reason: 'why <b>' }])), 'a reason, when sent, is shown after Via and escaped');
ok(/Mute log not available yet: the backend has no read route/.test(T.muteLogNote({ rows: null, why: '404' })) && /could not be read \(HTTP 500 boom&lt;b&gt;\)/.test(T.muteLogNote({ rows: null, why: 'HTTP 500 boom<b>' })) && /^2 changes from/.test(T.muteLogNote({ rows: [{}, {}] })), 'note: 404 → "not available yet" (never an empty log); other failures escaped; count when loaded');

// ── the whole page script: no POST on load or on opening Settings ───────────
(async () => {
  const script = [...page.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const els = {};
  const mk = (id, attrs = {}) => {
    const e = { id, attrs, innerHTML: '', textContent: '', value: '', checked: false, hidden: false, disabled: false, style: {}, children: [], selectedOptions: [],
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, appendChild() {}, prepend() {}, remove() {},
      getAttribute: (k) => (k in attrs ? attrs[k] : null), setAttribute() {}, closest: () => null, querySelector: () => null, focus() {} };
    return e;
  };
  const byId = (id) => els[id] || (els[id] = mk(id));
  ['fHeld'].forEach((id) => { byId(id).checked = true; });
  const tabs = ['log', 'settings', 'summary', 'prob'].map((t) => mk('tab-' + t, { 'data-tab': t }));
  const calls = [];
  const R = (status, body) => Promise.resolve({ status, json: () => Promise.resolve(body) });
  const SETTINGS = { ok: true, ruleCount: 3, config: { quiet: false, muteLottery: true, dedupeMin: 5, budgetRs: 1, maxPerTickPerRule: 3, publicBaseUrl: '', channels: { telegram: false, inbox: true, toast: true, sound: true, telegramDigest: false, telegramPriorities: [] }, prob: { minN: 30, minClusters: 10, potentialProb: 0.3, indexFrom: '' }, schedule: { digestAt: '09:00', summaryAt: '15:45' }, rules: { a: { on: true }, r: { on: true }, h: { on: true } } },
    rules: [{ id: 'a', n: 1, p: 'P1', name: 'A', on: true, sound: 'loud', wired: 'LIVE', note: '', uses: '' }, { id: 'r', n: 2, p: 'P3', name: 'R', on: true, sound: 'beep', wired: 'LIVE', note: '', uses: '' }, { id: 'h', n: 3, p: 'P5', name: 'H', on: true, sound: 'none', wired: 'LIVE', note: '', uses: '' }], inputs: {} };
  const MUTE = { ok: true, updatedAt: null, types: [{ type: 'a', sound: true, enabled: true, lockedEnabled: false, lockReason: null }, { type: 'r', sound: true, enabled: true, lockedEnabled: true, lockReason: 'P3 always on (owner rule)' }, { type: 'h', sound: true, enabled: true, lockedEnabled: false, lockReason: 'critical P5 alerts are always delivered' }] };
  const fetchMock = (u, o) => {
    calls.push({ u: String(u), m: (o && o.method) || 'GET' });
    if (/\/mute\/changes/.test(u)) return R(200, { ok: true, order: 'newest first', changes: LOG });
    if (/\/mute$/.test(u)) return R(200, MUTE);
    if (/\/settings$/.test(u)) return R(200, SETTINGS);
    if (/\/feed\?/.test(u)) return R(200, { ok: true, rows: [] });
    if (/\/summary\?/.test(u)) return R(200, { rows: [] });
    return R(404, {});
  };
  const doc = { getElementById: byId, querySelector: () => null, querySelectorAll: (q) => (q === '[data-tab]' ? tabs : []), addEventListener() {}, createElement: (t) => mk(t), hidden: false };
  const win = { agLinks: null, UIKit: null, agCatch: null };
  const ctx = { window: win, document: doc, fetch: fetchMock, location: { search: '' }, URLSearchParams, localStorage: { getItem: () => null, setItem() {} },
    EventSource: function () { this.close = () => {}; }, setInterval: () => 0, setTimeout: () => 0, console, Promise, JSON, Date, Math, Object, Array, String, Number, isNaN, RegExp, CSS: undefined };
  win.document = doc;
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  const settle = () => new Promise((r) => setImmediate(r));
  for (let i = 0; i < 20; i++) await settle();
  const onLoad = calls.slice();
  ok(onLoad.length >= 2 && onLoad.every((c) => c.m === 'GET'), 'page load: ' + onLoad.length + ' requests, all GET (' + onLoad.map((c) => c.u.split('?')[0]).join(', ') + ')');
  ok(!onLoad.some((c) => /\/mute\/changes/.test(c.u)), 'page load does not read the mute log');
  tabs[1].onclick();
  for (let i = 0; i < 20; i++) await settle();
  ok(calls.every((c) => c.m === 'GET'), 'opening Settings fires no POST (' + calls.length + ' requests, all GET)');
  ok(calls.some((c) => c.u === '/api/alerts-engine/mute/changes?limit=50'), 'opening Settings reads GET /api/alerts-engine/mute/changes?limit=50');
  ok(/^4 changes from/.test(byId('muteLogNote').innerHTML) && /oiWall&lt;script&gt;/.test(byId('muteLog').innerHTML), 'the mocked log is drawn, escaped');
  ok(/Delivered silently — still in the inbox/.test(byId('muteNote').innerHTML) && /🔒 locked/.test(byId('rules').innerHTML) && /critical P5 alerts are always delivered/.test(byId('rules').innerHTML), 'Settings render: deliver-only note, P3 "🔒 locked", P5 "always delivered"');
  console.log('\nui-alert-mute: ' + pass + ' passed');
})().catch((e) => { console.error(e); process.exit(1); });
