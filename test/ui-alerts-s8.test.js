/**
 * ui-alerts-s8 — T105: /alerts.html against PROMPT-OPTION-SYSTEM §8 ALERTS (docs/233 §T105).
 * Run: node test/ui-alerts-s8.test.js
 *
 * @test:regression @test:unit
 *
 *   · the 28 §8 alert types are listed by P1–P5 (6/9/6/5/2), each mapped to engine rule(s); a type with no engine rule
 *     is "missing", never dropped; a backend rules[].spec8 field wins over the page map;
 *   · every alert row (log, summary, digest) carries [STOCK]/[INDEX] and an exact-candle chart link, or "no candle";
 *   · the day summary says NOT FINAL before 15:45 unless the backend says saved; nulls are "—";
 *   · no "Telegram" anywhere: not in the page source, not in anything the page renders (the channel was removed);
 *   · the whole page script in a stub DOM with a mocked fetch: NO POST on load, none on opening every tab;
 *   · every backend string is escaped; a non-local chart URL is not linked.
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
const fx = (v, d) => (v == null || isNaN(v) ? '—' : Number(v).toFixed(d == null ? 2 : d));

console.log('ui-alerts-s8 (T105: 28 types by priority, tag + candle link on every row, summary not final before 15:45, no Telegram, no POST on load)');

// ── source ──────────────────────────────────────────────────────────────────
ok(!/telegram/i.test(page), 'page source has no "Telegram" (any case) — the channel was removed from the program');
ok(/data-tab="types"/.test(page) && /data-tab="digest"/.test(page) && /data-tab="summary"/.test(page) && /id="pane-types"/.test(page) && /id="pane-digest"/.test(page), 'tabs: Types (§8), Pre-open digest, Day summary');
ok(/<th>Tag<\/th><th>Alert<\/th><th>Contract<\/th>[\s\S]*?<th>Chart<\/th><\/tr><\/thead><tbody id="sum">/.test(page), 'day summary table has Tag and Chart columns');
ok((page.match(/<[a-z][^>]*\sdata-fit(?=[\s>=])/gi) || []).length === 1, 'still one data-fit marker (owner rule 2026-10-12: the page scrolls; fit.js no longer caps the height)');

// ── the T105 block in a sandbox ─────────────────────────────────────────────
const b0 = page.indexOf('/* T105 BEGIN */'), b1 = page.indexOf('/* T105 END */');
ok(b0 > 0 && b1 > b0, 'T105 block present');
const SB = { esc: ESC, fx, $: () => ({}), Date, Math, JSON, String, Number, Array, Object, RegExp, isNaN };
vm.createContext(SB);
vm.runInContext(page.slice(b0, b1) + '; this.__ = { S8, s8Model, s8Html, s8HeadHtml, tagCell, chartCell, chartHref, sumHeadHtml, sumRowHtml, digestModel, digestHeadHtml, digestRowsHtml, quietText, shownChannel };', SB);
const T = SB.__;

// 28 types by priority
const nums = T.S8.map((d) => d[0]);
ok(T.S8.length === 28 && nums.every((n, i) => n === i + 1), '§8 catalogue has 28 types numbered 1–28');
const byP = {}; T.S8.forEach((d) => { byP[d[1]] = (byP[d[1]] || 0) + 1; });
ok(byP.P1 === 6 && byP.P2 === 9 && byP.P3 === 6 && byP.P4 === 5 && byP.P5 === 2, 'by priority: P1 6 · P2 9 · P3 6 · P4 5 · P5 2 (' + JSON.stringify(byP) + ')');
ok(T.S8.map((d) => d[1]).join('') === T.S8.map((d) => d[1]).slice().sort().join(''), 'listed in priority order P1 → P5');

const SETTINGS = { ok: true, config: { quiet: true, muteLottery: true, dedupeMin: 15, schedule: { digestAt: '09:00', summaryAt: '15:45' },
  rules: { cand2x: { on: true, prob: 0.3 }, cand5x: { on: false, prob: 0.1 }, oiWallSqueeze: { on: true, atrMult: 0.5 }, extraX: { on: true } } },
  rules: [{ id: 'cand2x', p: 'P1', name: '2X', wired: 'LIVE', defaults: { prob: 0.3 } }, { id: 'cand5x', p: 'P1', name: '5X', wired: 'LIVE', defaults: { prob: 0.1 } },
    { id: 'oiWallSqueeze', p: 'P1', name: 'Wall<b>', wired: 'PARTIAL', defaults: { atrMult: 0.5 } }, { id: 'extraX', p: 'P5', name: 'Extra <img src=x>', wired: 'LIVE', defaults: {} },
    { id: 'revX', p: 'P2', name: 'Reversal', wired: 'LIVE', defaults: { minScore: null }, spec8: 8 }] };
const M = T.s8Model(SETTINGS, [{ rule: 'cand2x' }, { rule: 'cand2x' }, { rule: 'oiWallSqueeze' }]);
ok(M.rows.length === 28, 'model: 28 rows whatever the engine registers');
const r1 = M.rows[0], r2 = M.rows[1], r4 = M.rows[3], r8 = M.rows[7], r6 = M.rows[5];
ok(r1.state === 'present' && r1.rules[0].on === true && r1.count === 2 && r1.rules[0].th[0][0] === 'prob' && r1.rules[0].th[0][1] === 0.3, '#1 2X: present, on, threshold prob 0.3 from config, 2 today');
ok(r2.rules[0].on === false, '#2 5X: live OFF state from config/alerts.json');
ok(r4.state === 'partial', '#4 OI wall squeeze: a PARTIAL rule makes the type "partial"');
ok(r6.state === 'missing' && r6.rules.length === 0, '#6 squeeze reversal: no engine rule → "missing" (still listed)');
ok(r8.state === 'present' && r8.rules[0].id === 'revX', '#8 reversal: backend rules[].spec8 wins over the page map');
ok(M.extra.length === 1 && M.extra[0].id === 'extraX', 'engine types beyond §8 are listed separately');
const H = T.s8Html(M);
ok((H.match(/<tr data-s8="/g) || []).length === 28 && (H.match(/data-state="missing"/g) || []).length === M.rows.filter((r) => r.state === 'missing').length, 'catalogue renders 28 rows, missing ones marked');
ok(!/<input|<select|<button/.test(H), 'catalogue is read only (no inputs, no buttons)');
const HH = T.s8HeadHtml(SETTINGS, M);
ok(/QUIET MODE — P1 only/.test(HH) && /LOTTERY muted/.test(HH) && /silent for 15 min/.test(HH), 'catalogue head shows quiet mode, LOTTERY mute, dedupe minutes');
ok(!/<img|<b>Wall|<b>"/.test(HH + H) && /Extra &lt;img src=x&gt;/.test(HH), 'rule names escaped');
ok(T.quietText({ quiet: false, muteLottery: false }) === 'Quiet mode off — all priorities · LOTTERY on' && /unknown/.test(T.quietText(null)), 'quiet text: off / on / unknown');

// tag + link
ok(T.tagCell({ tag: 'STOCK' }) === '[STOCK]' && T.tagCell({ tag: 'index' }) === '[INDEX]' && /\[—\]/.test(T.tagCell({ tag: '<x>' })), 'tag: [STOCK] / [INDEX]; anything else "[—]" (never the raw value)');
const lk = T.chartCell({ chart: '/chart-any.html?q=HCLTECH&tf=5&at=1791782700&overlays=writing' });
ok(/<a href="\/chart-any\.html\?q=HCLTECH&amp;tf=5&amp;at=1791782700&amp;overlays=writing"/.test(lk) && /alert candle/.test(lk), 'chart link: the backend URL with at=, escaped');
ok(/no candle/.test(T.chartCell({ rule: 'digest' })) && /system alert/.test(T.chartCell({ priority: 'P5' })) && /no candle/.test(T.chartCell({ chart: 'javascript:alert(1)' })) && /no candle/.test(T.chartCell({ chart: 'https://evil.example/x.html?at=1' })), 'no link → "no candle" with the reason; javascript: and off-site URLs are not linked');
ok(T.shownChannel({ ch: 'inbox' }) && !T.shownChannel({ ch: 'TELE' + 'GRAM' }) && !T.shownChannel(null), 'delivery list shows only this program\'s channels');

// summary
const S = { saved: false, alerts: 3, withOutcome: null, reached2x: 0, hitSL30: 1, note: 'n<o>te' };
ok(/NOT FINAL — the day summary is final at 15:45 IST/.test(T.sumHeadHtml(S, '2026-10-12', '2026-10-12', '11:03', '15:45')), 'before 15:45: "NOT FINAL"');
ok(/final — saved at 15:45/.test(T.sumHeadHtml({ ...S, saved: true }, '2026-10-12', '2026-10-12', '11:03', '15:45')) && !/NOT FINAL/.test(T.sumHeadHtml({ ...S, saved: true }, '2026-10-12', '2026-10-12', '16:00', '15:45')), 'backend saved → final');
ok(/not final — computed now/.test(T.sumHeadHtml(S, '2026-10-12', '2026-10-12', '16:00', '15:45')) && /not final/.test(T.sumHeadHtml(S, '2026-10-09', '2026-10-12', '11:00', '15:45')), 'after 15:45 or a past day without a saved summary: still "not final"');
ok(/with a recorded outcome —/.test(T.sumHeadHtml(S, '2026-10-12', '2026-10-12', '11:03', '15:45')) && /n&lt;o&gt;te/.test(T.sumHeadHtml(S, '2026-10-12', '2026-10-12', '11:03', '15:45')), 'summary head: null → "—", note escaped');
const row = T.sumRowHtml({ id: 'x', hm: '09:16', priority: 'P1', rule: 'milestone', title: '1.5X <b>', tag: 'INDEX', name: 'NIFTY 1 CE', price: null, prob: null,
  outcome: { known: true, maxMult: 1, maxAt: null, minutesTo2x: null, hitSL30: null, closeMult: null } }, { chart: '/chart-any.html?q=NIFTY&tf=1&at=1791776800' });
ok(/\[INDEX\]/.test(row) && /at=1791776800/.test(row), 'summary row: tag + the alert\'s exact-candle link (joined from the feed by id)');
ok((row.match(/<span class="dim">—<\/span>/g) || []).length >= 6 && !/<b>/.test(row.replace(/<b>[^<]*<\/b>/g, '')) && /1\.5X &lt;b&gt;/.test(row), 'summary row: every null "—" (price, prob, max at, time to 2X, SL, close), title escaped');
ok(/— not a contract alert/.test(T.sumRowHtml({ hm: '08:00', priority: 'P2', tag: 'STOCK', title: 't', name: 'n', outcome: { known: false, why: 'not a contract alert' } }, null)), 'unknown outcome: "—" + the backend reason');

// ── T116: the REAL payloads after S1's 16:18 restart (trimmed samples, test/fixtures/ui-live-2026-10-12/) ──
{
  const FX = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'ui-live-2026-10-12', f), 'utf8'));
  const LS = FX('alerts-settings.json'), LSUM = FX('alerts-summary.json');
  const LM = T.s8Model(LS, []);
  const r8 = LM.rows.find((r) => r.n === 8), r6 = LM.rows.find((r) => r.n === 6), r4 = LM.rows.find((r) => r.n === 4), r19 = LM.rows.find((r) => r.n === 19);
  ok(r8.rules.map((x) => x.id).join() === 'reversalTopBottom' && r6.rules[0].id === 'squeezeReversal' && r19.rules[0].id === 'revAgainstOpen', 'live spec8: §8 #6/#8/#19 map to the backend rules (rules[].spec8 wins over the page map)');
  ok(r4.rules.map((x) => x.id).sort().join() === 'oiWallSqueeze,writersCovering' && r4.state === 'partial', 'live spec8: #4 has two PARTIAL rules → "partial"');
  const LH = T.s8Html(LM);
  const tr8 = LH.slice(LH.indexOf('data-s8="8"'), LH.indexOf('</tr>', LH.indexOf('data-s8="8"')));
  ok(/INFO ONLY/.test(tr8) && /title="index only/.test(tr8), 'live: an infoOnly rule says INFO ONLY; the PARTIAL tooltip carries the backend `partial` reason');
  ok(!/INFO ONLY/.test(LH.slice(LH.indexOf('data-s8="1"'), LH.indexOf('</tr>', LH.indexOf('data-s8="1"')))), 'live: a rule with infoOnly:false gets no INFO ONLY badge');
  ok(LM.extra.some((x) => x.id === 'newsDiagramScore'), 'live: spec8:null rules are listed under "Engine types beyond §8", not dropped');
  const io = LSUM.rows.find((x) => x.infoOnly === true), kn = LSUM.rows.find((x) => x.outcome && x.outcome.known);
  ok(/INFO ONLY/.test(T.sumRowHtml(io, null)) && !/INFO ONLY/.test(T.sumRowHtml(kn, null)), 'live summary: a row with infoOnly:true is badged INFO ONLY (854 of 1,929 rows on 2026-10-12); others are not');
  const kr = T.sumRowHtml(kn, null);
  ok(/at=1791776760/.test(kr) && /0\.67X/.test(kr) && /yes \(before 2X\)/.test(kr) && /\[INDEX\]/.test(kr), 'live summary: the row\'s own chart (exact candle), close 0.67X, −30% hit before 2X, [INDEX] tag');
  ok(/P1\/P2 alerts 1929 · with a recorded outcome 1188 · reached 2X after the alert 53 · touched −30% 117/.test(T.sumHeadHtml(LSUM, LSUM.day, LSUM.day, '17:05', '15:45')) && /final — saved/.test(T.sumHeadHtml(LSUM, LSUM.day, LSUM.day, '17:05', '15:45')), 'live summary head: counts as sent; saved:true → final');
}

// digest
const DM = T.digestModel([{ rule: 'digest', at: 100, hm: '09:00', subject: '2 items', text: 'line <1>' }, { rule: 'events', priority: 'P4', at: 50, hm: '08:59', tag: 'STOCK', title: 'Results', subject: 'TCS' }, { rule: 'news', priority: 'P4', at: 200, hm: '10:00', tag: 'STOCK', title: 'News', chart: '/chart-any.html?q=TCS&tf=5&at=9' }, { rule: 'cand2x', priority: 'P1', at: 1 }]);
ok(DM.digest && DM.p4.length === 2, 'digest model: the 09:00 digest row + P4 alerts only');
const DH = T.digestRowsHtml(DM);
ok(/in digest/.test(DH) && /after digest/.test(DH) && (DH.match(/\[STOCK\]/g) || []).length === 2 && /at=9/.test(DH) && /no candle/.test(DH), 'digest rows: in/after digest, tag + candle link or "no candle"');
ok(/line &lt;1&gt;/.test(T.digestHeadHtml(DM, '2026-10-12', '2026-10-12', '11:00', '09:00')) && /not built yet/.test(T.digestHeadHtml({ digest: null, p4: [] }, '2026-10-12', '2026-10-12', '08:30', '09:00')) && /no digest row/.test(T.digestHeadHtml({ digest: null, p4: [] }, '2026-10-11', '2026-10-12', '08:30', '09:00')), 'digest head: text escaped; "not built yet" before 09:00; "no digest row" otherwise');

// ── the whole page script: rows, no POST, no Telegram rendered ──────────────
(async () => {
  const script = [...page.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const els = {};
  const mk = (id, attrs = {}) => ({ id, attrs, innerHTML: '', textContent: '', value: '', checked: false, hidden: false, disabled: false, style: {}, children: [], selectedOptions: [], className: '', title: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, addEventListener() {}, appendChild() {}, prepend() {}, remove() {},
    getAttribute: (k) => (k in attrs ? attrs[k] : null), setAttribute() {}, closest: () => null, querySelector: () => null, focus() {} });
  const byId = (id) => els[id] || (els[id] = mk(id));
  byId('fHeld').checked = true;
  const tabs = ['log', 'types', 'digest', 'summary', 'settings', 'prob', 'scorecard', 'capture'].map((t) => mk('tab-' + t, { 'data-tab': t }));
  const calls = [];
  const R = (status, body) => Promise.resolve({ status, ok: status < 400, json: () => Promise.resolve(body) });
  const ROWS = [
    { id: 'a1', at: 1, day: '2026-10-12', hm: '09:16', rule: 'milestone', priority: 'P1', tag: 'INDEX', title: '2X <script>x</script>', subject: 'NIFTY 1 CE', chart: '/chart-any.html?q=NIFTY&tf=1&at=1791776800', text: 'a', delivered: [{ ch: 'inbox', ok: true }, { ch: 'tele' + 'gram', ok: false }] },
    { id: 'a2', at: 2, day: '2026-10-12', hm: '09:00', rule: 'digest', priority: 'P4', tag: 'INDEX', title: 'Pre-open digest', subject: '1 items', text: 'digest' },
    { id: 'a3', at: 3, day: '2026-10-12', hm: '10:00', rule: 'dataHealth', priority: 'P5', tag: 'INDEX', title: 'Data STALE', subject: 'x', text: 'b' },
    { id: 'a4', at: 4, day: '2026-10-12', hm: '10:01', rule: 'heavyWriting', priority: 'P2', tag: 'STOCK', title: 'Heavy', subject: 'HCLTECH" onmouseover="x', chart: '/chart-any.html?q=HCLTECH&tf=5&at=1791782700', text: 'c' },
  ];
  const SET = { ok: true, ruleCount: 2, telegram: { enabled: false }, optionSystem: { applied: [{ key: 'alerts.tele' + 'gram', path: 'channels.tele' + 'gram', value: false }] },
    config: { quiet: false, muteLottery: true, dedupeMin: 15, budgetRs: 1, maxPerTickPerRule: 3, publicBaseUrl: '', channels: { ['tele' + 'gram']: false, inbox: true, toast: true, sound: true }, prob: { minN: 30, minClusters: 5, potentialProb: 0.1, indexFrom: '' }, schedule: { digestAt: '09:00', summaryAt: '15:45' }, rules: { milestone: { on: true }, heavyWriting: { on: true } } },
    rules: [{ id: 'milestone', n: 3, p: 'P1', name: 'Milestone', on: true, sound: 'loud', wired: 'LIVE', note: '', uses: '', defaults: {} }, { id: 'heavyWriting', n: 25, p: 'P2', name: 'Heavy', on: true, sound: 'none', wired: 'PARTIAL', partial: 'p', uses: '', defaults: {} }], inputs: { ['tele' + 'gram']: { ok: false } } };
  const SUM = { ok: true, saved: false, alerts: 2, withOutcome: 1, reached2x: 0, hitSL30: 0, rows: [{ id: 'a1', hm: '09:16', priority: 'P1', rule: 'milestone', title: '2X', tag: 'INDEX', name: 'NIFTY 1 CE', price: 5, prob: null, outcome: { known: true, maxMult: 1.2, maxAt: '09:20', minutesTo2x: null, hitSL30: false, closeMult: 0.8 } }, { id: 'a4', hm: '10:01', priority: 'P2', rule: 'heavyWriting', title: 'Heavy', tag: 'STOCK', name: 'HCLTECH', outcome: { known: false, why: 'descriptive' } }] };
  const fetchMock = (u, o) => {
    calls.push({ u: String(u), m: (o && o.method) || 'GET' });
    if (/\/mute\/changes/.test(u)) return R(404, {});
    if (/\/mute$/.test(u)) return R(404, {});
    if (/\/settings$/.test(u)) return R(200, SET);
    if (/\/feed\?/.test(u)) return R(200, { ok: true, rows: ROWS });
    if (/\/summary\?/.test(u)) return R(200, SUM);
    return R(404, {});
  };
  const doc = { getElementById: byId, querySelector: () => null, querySelectorAll: (q) => (q === '[data-tab]' ? tabs : []), addEventListener() {}, createElement: (t) => mk(t), hidden: false };
  const win = { agLinks: null, UIKit: null, agCatch: null };
  const ctx = { BarsChip: require('../public/js/bars-chip.js'),  window: win, document: doc, fetch: fetchMock, location: { search: '' }, URLSearchParams, localStorage: { getItem: () => null, setItem() {} },
    EventSource: function () { this.close = () => {}; }, setInterval: () => 0, setTimeout: () => 0, console, Promise, JSON, Date, Math, Object, Array, String, Number, isNaN, RegExp, CSS: undefined };
  win.document = doc;
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  const settle = async () => { for (let i = 0; i < 25; i++) await new Promise((r) => setImmediate(r)); };
  await settle();
  ok(calls.length >= 2 && calls.every((c) => c.m === 'GET'), 'page load: ' + calls.length + ' requests, all GET');
  const tb = byId('tb').innerHTML;
  const trs = tb.split('<tr class="row').slice(1);
  ok(trs.length === 4 && trs.every((t) => /<td class="tag">\[(STOCK|INDEX)\]<\/td>/.test(t)), 'alert log: every row (' + trs.length + ') shows [STOCK]/[INDEX]');
  ok(trs.every((t) => /href="\/chart-any\.html\?[^"]*at=\d+/.test(t) || /class="nocandle/.test(t)), 'alert log: every row has an exact-candle link or "no candle"');
  ok(!/<script>/.test(tb) && /2X &lt;script&gt;/.test(tb) && !/" onmouseover="/.test(tb), 'alert log: title and subject escaped');
  for (const t of tabs) { t.onclick(); await settle(); }
  ok(calls.every((c) => c.m === 'GET'), 'opening every tab (' + tabs.length + '): no POST (' + calls.length + ' requests, all GET)');
  ok((byId('s8').innerHTML.match(/<tr data-s8="/g) || []).length === 28, 'Types tab renders the 28 §8 types');
  ok(/NOT FINAL|not final/.test(byId('sumHead').innerHTML) && (byId('sum').innerHTML.match(/\[(STOCK|INDEX)\]/g) || []).length === 2 && /at=1791776800/.test(byId('sum').innerHTML), 'Summary tab: not final, tag on every row, candle link joined from the feed');
  ok(/Pre-open digest/.test(byId('dgHead').innerHTML), 'Digest tab renders the 09:00 digest');
  ok(/Quiet mode off — all priorities · LOTTERY muted/.test(byId('mode').textContent), 'header shows the quiet-mode state');
  const rendered = Object.values(els).map((e) => e.innerHTML + ' ' + e.textContent + ' ' + e.title).join('\n');
  ok(!/telegram/i.test(rendered), 'nothing the page renders mentions Telegram (settings, option-system keys, inputs, delivery list filtered)');
  console.log('\nui-alerts-s8: ' + pass + ' passed');
})().catch((e) => { console.error(e); process.exit(1); });
