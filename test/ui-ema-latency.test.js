// @test:regression @test:integration
/* ui-ema-latency — T121. Run: node test/ui-ema-latency.test.js
 *
 * S1 T77/T83/T84 (MAILBOX 2026-10-12 18:02 + 18:53): ema-cross stock alerts fire only on FINAL 5-min bars and
 * report their own latency (/api/orb-scanner/ema-cross latency + per-alert src/latencyMs/reconcile); the EMA
 * scanner reports health.ws; option-config wsEstimate adds breakdown.indexStrikesOnWs (126 at ±10).
 * Fixtures below are shaped exactly like ema-cross.js latencyView()/reconcileDay(), ema-scanner/ws-bars.js
 * status() and option-config.js wsEstimate() — FIXTURE, not live data.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('ui-ema-latency (T121: EMA-cross latency/reconcile, scanner WS health, WS preview index term)');

const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');
const EL = require(path.join(PUB, 'js', 'ema-latency.js'));
const strip = (s) => s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');

/* ── 1. latency note: live numbers only ── */
const LAT = { rule: 'alert time − 5-min candle close; target ≤ 5 s, limit ≤ 30 s (owner T83)', stockAlerts: { n: 12, p50Sec: 1.7, p90Sec: 2.4, maxSec: 3.1 }, over30s: 0,
  bySource: { ws: { n: 11, p50Sec: 1.6, p90Sec: 2.2, maxSec: 2.9 }, rest: { n: 1, p50Sec: 3.1, p90Sec: 3.1, maxSec: 3.1 } }, decisions: { n: 0, p50Sec: null, p90Sec: null, maxSec: null }, file: 'ema-cross-latency-2026-10-12.jsonl' };
{
  const t = EL.latencyNote(LAT);
  ok(/p50 1\.7 s \/ p90 2\.4 s after the 5-min close \(n=12/.test(t) && /FINAL 5-min bars only/.test(t) && /options: no intraday alerts/.test(t), 'note: "Stock alerts arrive p50 1.7 s / p90 2.4 s after the 5-min close (n=12 …) — FINAL bars only; options: no intraday alerts"');
  const t2 = EL.latencyNote({ ...LAT, stockAlerts: { n: 40, p50Sec: 2.9, p90Sec: 7.25, maxSec: 44 }, over30s: 2 });
  ok(/p50 2\.9 s \/ p90 7\.3 s/.test(t2) && /n=40/.test(t2) && /over 30 s: 2/.test(t2) && !/1\.7/.test(t2), 'note follows the server numbers (different fixture → different text, nothing hardcoded)');
  ok(/eml-slow">over 30 s: 2/.test(EL.latencyNoteHtml({ ...LAT, over30s: 2 })), 'over-30 s count above 0 is shown amber');
  ok(/not reported yet/.test(EL.latencyNote(undefined)) && /not reported yet/.test(EL.latencyNote({})) && /n=0/.test(EL.latencyNote({ stockAlerts: { n: 0, p50Sec: null, p90Sec: null, maxSec: null } })), 'absent latency → "not reported yet"; n=0 → says so (no invented number)');
  ok(/ws n=11 p50 1\.6 s, rest n=1 p50 3\.1 s/.test(EL.latencyNote(LAT)), 'by-source split (ws / rest) from bySource');
  const orb = strip(read('orb-scanner.html'));
  ok(/EmaLatency\.latencyNoteHtml\(j\.latency\)/.test(orb) && /EmaLatency\.reconcileLine\(j\.reconcile\)/.test(orb) && /id="ex_lat"/.test(orb) && /\/js\/ema-latency\.js/.test(orb), 'orb-scanner EMA cross tab: note + reconcile line are driven by j.latency / j.reconcile');
  ok(!/~3 min|p90 4\.6|1\.7 s|1\.65 s/.test(orb), 'orb-scanner: no hardcoded latency number in the page');
  const js = fs.readFileSync(path.join(PUB, 'js', 'ema-latency.js'), 'utf8');
  ok(!/catch\s*\(/.test(js), 'ema-latency.js: pure renderers, no catch at all (nothing to swallow)');
}

/* ── 2. per-alert src / latency / reconcile; MISMATCH visible, alert never hidden ── */
const A_MM = { id: 'TATASTEEL|CALL|1', symbol: 'TATASTEEL', time: '10:15', score: 7, sign: '+', side: 'CALL', close: 151.2, src: 'ws', latencyMs: 1650,
  reconcile: { status: 'MISMATCH', fields: ['c', 'v'], ws: { o: 150, h: 151.4, l: 149.9, c: 151.2, v: 120000, n: 900 }, official: { o: 150, h: 151.4, l: 149.9, c: 151.15, v: 121500, n: null }, at: '2026-10-12T10:05:00.000Z' } };
const A_UV = { id: 'INFY|PUT|2', symbol: 'INFY', time: '15:15', score: 5, sign: '−', side: 'WAIT', close: 1500, src: 'ws', latencyMs: 1700, reconcile: { status: 'UNVERIFIABLE', fields: [], ws: null, official: null, at: 'x' } };
const A_OK = { id: 'SBIN|CALL|3', symbol: 'SBIN', time: '11:00', score: 8, sign: '+', side: 'CALL', close: 800, src: 'rest', latencyMs: 41000, reconcile: { status: 'OFFICIAL', fields: [], at: 'x' } };
const A_OLD = { id: 'ITC|CALL|4', symbol: 'ITC', time: '09:30', score: 6, sign: '+', side: 'WAIT', close: 400 };   // before S1's restart: no new fields
{
  const mm = EL.alertTags(A_MM);
  ok(/class="eml-mm"[^>]*>⚠ MISMATCH c,v</.test(mm) && /c 151\.2 v 120000/.test(mm) && /c 151\.15 v 121500/.test(mm) && /kept as emitted/.test(mm), 'MISMATCH: a red ⚠ flag naming the fields; tooltip shows WebSocket vs official values and says the alert is kept');
  ok(/>ws</.test(mm) && /1\.7 s/.test(mm), 'src + latency shown (ws · 1.7 s)');
  ok(/eml-uv/.test(EL.alertTags(A_UV)) && !/eml-mm/.test(EL.alertTags(A_UV)), 'UNVERIFIABLE: neutral tag, not a flag');
  ok(/eml-ok/.test(EL.alertTags(A_OK)) && /✓ official/.test(EL.alertTags(A_OK)) && /eml-slow/.test(EL.alertTags(A_OK)), 'OFFICIAL: quiet ✓; a latency over 30 s is amber');
  ok(/✓ match/.test(EL.reconcileTag({ status: 'MATCH', fields: [] })) && EL.reconcileTag(null) === '', 'MATCH quiet; no reconcile yet → nothing');
  ok((EL.alertTags(A_OLD).match(/—/g) || []).length === 2, 'alert without the new fields → "—" for src and latency');

  // render the page's own stock-alert row template with the fixtures
  const orb = read('orb-scanner.html');
  const line = orb.split('\n').find((l) => l.includes("$('ex_sa_rows').innerHTML = sa.map"));
  const box = { el: {} };
  const ctx = { sa: [A_MM, A_UV, A_OK, A_OLD], EmaLatency: EL, esc: (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    pc: (v) => (v == null ? '—' : String(v)), $: (id) => (box.el[id] = box.el[id] || {}) };
  vm.createContext(ctx); vm.runInContext(line, ctx);
  const html = box.el.ex_sa_rows.innerHTML, rows = html.match(/<tr[\s>]/g) || [];
  ok(rows.length === 4 && ['TATASTEEL', 'INFY', 'SBIN', 'ITC'].every((s) => html.includes('<b>' + s + '</b>')), 'page row template: all 4 alerts render — a MISMATCH alert is never hidden');
  ok(/<tr class="eml-flag"><td>10:15<\/td><td><b>TATASTEEL/.test(html) && (html.match(/eml-flag/g) || []).length === 1 && /⚠ MISMATCH c,v/.test(html), 'page row template: only the MISMATCH row carries the flag (left red bar + ⚠ badge)');
  ok((html.match(/<td/g) || []).length === 4 * 17, 'page row template: 17 cells per row (new "Src · after close · reconcile" column)');
  const ex = orb.slice(orb.indexOf('function exFiltered'), orb.indexOf('function renderEX'));
  ok(ex.length > 0 && !/reconcile|isFlagged/.test(ex), 'raw-alert filter never filters on reconcile (a flagged alert cannot disappear)');
  ok(/\$\{EmaLatency\.isFlagged\(a\) \? ' eml-flag' : ''\}/.test(orb) && /a\.kind === 'STOCK' && \(a\.src \|\| a\.reconcile\) \? ' ' \+ EmaLatency\.alertTags\(a\)/.test(orb), 'raw alert table: STOCK rows get the same src/latency/reconcile tags and flag');
  const rl = EL.reconcileLine({ day: '2026-10-12', at: 'x', stocks: 210, bars: 15540, match: 15400, mismatch: 12, unverifiable: 128, alertsChecked: 30, alertsFlagged: 1, alertsOfficial: 4 });
  ok(/15,540 bars on 210 stocks — 15,400 match, 12 mismatch, 128 unverifiable; alerts flagged 1 of 30/.test(rl) && /stays as it was emitted/.test(rl), 'reconcile line from j.reconcile');
  ok(/not run yet \(runs after 15:35\)/.test(EL.reconcileLine(null)) && /no reconcile source/.test(EL.reconcileLine({ day: 'd', error: 'no reconcile source (the EMA scanner is not mounted)' })), 'reconcile line: null → "not run yet"; error shown as sent');
}

/* ── 3. ema-scanner health.ws ── */
const WS = { enabled: true, closeGraceMs: 1500, feed: { live: true, wanted: 4300, subscribed: 4300, withData: 4211, overLimit: 0, lastMsgAgeSec: 0.4 }, attached: true, feedAgeMs: 400,
  routes: { total: 680, options: 470, underlyings: 210, armed: 680, covering: 663 }, trades: 1284000, lateTicks: 37,
  subscription: { lastWantAt: 1, wanted: 3966, refused: 0, reason: null, indexRefused: null, limit: 4500, estimate: { count: 3966, pct: 79.3, over: false, limit: 4500 } },
  indexLadder: { day: '2026-10-12', built: true, reason: null, legs: 126, expiry: { NIFTY: '2026-10-13', BANKNIFTY: '2026-10-28', SENSEX: '2026-10-16' }, at: 'x' }, day: '2026-10-12', optionSeries: 3,
  reconcile: { day: '2026-10-12', underlyings: { day: '2026-10-12', at: 'x', symbols: 210, bars: 15540, match: 15400, mismatch: 12, unverifiable: 128 }, options: { contracts: 470, bars: 34000, match: 33900, mismatch: 3, unverifiable: 97 }, indexDone: 126, indexFailed: 0 },
  stats: {} };
{
  const h = EL.wsHealthHtml(WS), txt = h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  ok(/Subscription 3,966 \/ 4,500/.test(txt) && /config estimate 3,966 \(79\.3%\)/.test(txt), 'health.ws: subscription wanted / limit + config estimate');
  ok(/Coverage 97\.5%/.test(txt) && /663 of 680 routes covering/.test(txt) && /with data 4,211 \/ 4,300/.test(txt), 'health.ws: coverage % = covering ÷ routes (663 / 680 = 97.5%) + feed');
  ok(/Late ticks 37/.test(txt) && /grace 1\.5 s/.test(txt), 'health.ws: late ticks + close grace');
  ok(/Index ladder 126 legs/.test(txt) && /NIFTY 2026-10-13/.test(txt), 'health.ws: index ladder legs + expiries');
  ok(/Reconcile 15 mismatch/.test(txt) && /15,540 bars: 15,400 match \/ 12 mismatch/.test(txt) && /index 126 done, 0 failed/.test(txt) && /eml-v bad">15 mismatch/.test(h), 'health.ws: reconcile underlyings + options + index; mismatch count red');
  ok(/not reported yet/.test(EL.wsHealthHtml(undefined)) && /off/.test(EL.wsHealthHtml({ enabled: false })), 'health.ws absent → "not reported yet"; disabled → "off"');
  const pre = EL.wsHealthHtml({ enabled: true, routes: {}, subscription: {}, reconcile: { day: null, underlyings: null, options: { contracts: 0, bars: 0, match: 0, mismatch: 0, unverifiable: 0 }, indexDone: 0, indexFailed: 0 } }).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
  ok(/Coverage —/.test(pre) && /Reconcile not run yet/.test(pre) && /Index ladder —/.test(pre) && !/NaN|undefined|null/.test(pre), 'health.ws before the day: "—" / "not run yet", never NaN/undefined/null');
  ok(!/overflow[^;]*:\s*(auto|scroll)/.test(fs.readFileSync(path.join(PUB, 'js', 'ema-latency.js'), 'utf8')), 'panel CSS: no inner scrollbars (cards wrap)');
  const es = strip(read('ema-scanner.html'));
  ok(/<div id="wsHealth"><\/div>/.test(es) && /EmaLatency\.wsHealthHtml\(s\.health && s\.health\.ws\)/.test(es) && /\/js\/ema-latency\.js/.test(es), 'ema-scanner: read-only WS health panel fed by /api/ema-scanner health.ws');
}

/* ── 4. option-system WS preview with the index-strike term ── */
{
  const os = read('option-system.html');
  const js = os.slice(os.indexOf('function wsCount'), os.indexOf('function showWs'));
  const CUR = { stockStrikesEachSide: 3, count: 3966, capacity: 5000, limit: 4500, refusePct: 90, pct: 79.3, over: false, connections: 1, perConnectionLimit: 5000, maxStockStrikesEachSide: 3,
    breakdown: { stockLadder: { stocks: 213, sides: 2, strikes: 7, contracts: 2982 }, stockPrices: 213, otherIds: 645, indexStrikesOnWs: 126, indexLadder: { indices: 3, sides: 2, strikesEachSide: 10, contracts: 126 } } };
  const mk = (cur, keys) => { const sb = { CURWS: cur, WS_KEYS: ['universe.stock_strikes_each_side', 'universe.index_strikes_each_side', 'data.ws_instrument_budget', 'data.ws_max_connections_this_bot'], byKey: (k) => keys[k] || null }; vm.createContext(sb); vm.runInContext(js + '; this.__ = { wsPreview, wsLine, wsRule, wsBreak, wsCount };', sb); return sb.__; };
  const F = mk(CUR, { 'data.ws_instrument_budget': { value: 5000 } });
  const P3 = F.wsPreview({ 'universe.stock_strikes_each_side': 3 }), P4 = F.wsPreview({ 'universe.stock_strikes_each_side': 4 });
  ok(P3.count === 3966 && P3.pct === 79.3 && !P3.over, 'WS preview ±3 = 2,982 + 213 + 645 + 126 = 3,966 (79.3%) — under the 90% line');
  ok(P4.count === 4818 && P4.over && P4.maxStockStrikesEachSide === 3 && /OVER the 90% line \(4,500\)/.test(F.wsLine(P4)) && /largest allowed is ±3 = 3,966/.test(F.wsRule(P4)), 'WS preview ±4 = 4,818 — OVER 4,500; largest allowed ±3 = 3,966');
  ok(/index ladder 3 × 2 × 21 = 126 = 3,966\./.test(F.wsBreak(P3)) && /stock ladder 213 × 2 × 7 = 2,982 \+ 213 stock prices \+ ~645 other ids/.test(F.wsBreak(P3)), 'breakdown line spells out every term incl. the index ladder');
  // server without the term (pre-restart build): the page computes it from the config value
  const OLD = { ...CUR, count: 3840, breakdown: { stockLadder: CUR.breakdown.stockLadder, stockPrices: 213, otherIds: 645 } };
  const G = mk(OLD, { 'data.ws_instrument_budget': { value: 5000 }, 'universe.index_strikes_each_side': { value: 10 } });
  ok(G.wsPreview({ 'universe.stock_strikes_each_side': 3 }).count === 3966 && G.wsPreview({ 'universe.stock_strikes_each_side': 4 }).over, 'fallback: no indexStrikesOnWs from the server → 3 indices × 2 × (2·10+1) = 126 from the config value');
  const P3i4 = F.wsPreview({ 'universe.index_strikes_each_side': 4 });
  ok(P3i4.count === 3840 + 54 && P3i4.breakdown.indexStrikesOnWs === 54 && /3 × 2 × 9 = 54/.test(F.wsBreak(P3i4)), 'editing index_strikes_each_side re-computes the term (±4 → 3 × 2 × 9 = 54)');
  ok(F.wsPreview({ 'ema.fast': 8 }) === null, 'non-WS keys do not trigger the preview');
  const osJs = strip(os);
  ok(/wsRule\(sw\) \+ \(wsBreak\(sw\) \? '\\n' \+ wsBreak\(sw\) : ''\)/.test(osJs) && /wsRule\(ws\) \+ \(wsBreak\(ws\) \? '\\n' \+ wsBreak\(ws\) : ''\)/.test(osJs), 'confirm dialog: server dry-run estimate AND page preview both print the breakdown');
  ok(/esc\(wsRule\(e\)\) \+ \(wsBreak\(e\) \? ' ' \+ esc\(wsBreak\(e\)\) : ''\)/.test(osJs), 'WS box shows the breakdown (the server\'s when it sent one)');
}

/* ── T122: "Today's alert latency" box on orb-scanner (FIXTURE values) ── */
{
  const plain = (h) => h.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&#39;|&apos;/g, "'");
  for (const lat of [undefined, null, {}, { stockAlerts: null }, { stockAlerts: { n: 0, p50Sec: null, p90Sec: null, maxSec: null } }]) {
    const t = plain(EL.todayBoxHtml(lat, '2026-10-12'));
    ok(/Today's alert latency/.test(t) && t.includes("— · fills when S1's daily latency data arrives") && !/p50|\d+(\.\d+)? s/.test(t), 'empty box for ' + JSON.stringify(lat) + ' → "— · fills when S1\'s daily latency data arrives", no number');
  }
  const small = EL.todayBoxHtml({ stockAlerts: { n: 12, p50Sec: 1.7, p90Sec: 2.4, maxSec: 3.1 }, over30s: 0 }, '2026-10-12');
  ok(/p50 1\.7 s · p90 2\.4 s/.test(plain(small)) && /n 12 · max 3\.1 s · over 30 s 0/.test(plain(small)), 'values come from stockAlerts p50Sec / p90Sec / n / maxSec + over30s');
  ok(/class="eml-early"[^>]*>n&lt;30 — early</.test(small), 'n < 30 → values shown WITH an "n<30 — early" tag');
  const big = EL.todayBoxHtml({ stockAlerts: { n: 64, p50Sec: 2.2, p90Sec: 41, maxSec: 95 }, over30s: 3 }, '2026-10-13');
  ok(!/eml-early/.test(big) && /p90 41 s/.test(plain(big)) && /max 1\.6 min/.test(plain(big)) && /eml-slow">3</.test(big) && /2026-10-13/.test(big), 'n ≥ 30 → no early tag; different fixture → different text; over-30 s > 0 amber; day shown');
  ok(/over 30 s —/.test(plain(EL.todayBoxHtml({ stockAlerts: { n: 5, p50Sec: 1, p90Sec: 2, maxSec: 3 } }))), 'over30s missing → "—" (never 0)');
  ok(/p50 — · p90 —/.test(plain(EL.todayBoxHtml({ stockAlerts: { n: 5, p50Sec: null, p90Sec: null, maxSec: null } }))), 'null percentiles → "—"');
  const orb = strip(read('orb-scanner.html'));
  ok(/id="ex_today_lat"/.test(orb) && /EmaLatency\.todayBoxHtml\(j\.latency, j\.day\)/.test(orb), 'orb-scanner EMA tab renders the box from j.latency / j.day');
  ok((orb.match(/id="ex_lat"/g) || []).length === 1 && (orb.match(/latencyNoteHtml\(/g) || []).length === 1, 'T121 note kept once — not duplicated');
  ok(!/daily-report|DAILY-REPORT\.md/i.test(orb), 'no markdown DAILY-REPORT parsing in the page');
}

console.log(`\nui-ema-latency: ${pass} passed`);
