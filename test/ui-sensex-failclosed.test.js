/**
 * ui-sensex-failclosed — T142 SENSEX fail-closed states shown plainly (docs/233-UI-FOLLOWUPS.md "T142 SENSEX fail-closed UI").
 * Run: node test/ui-sensex-failclosed.test.js
 *
 * @test:regression @test:unit
 *
 * S1's T86–T88 (docs/198 §61-62, docs/228 T87) made the SENSEX inputs fail closed. One fixture per state, shapes
 * copied from server.js / sensex-dhan-chain.js (read only):
 *   1. GET /api/options/gamma-blast → 503 { code:'SENSEX_INPUT_UNAVAILABLE', stale:true, reason }
 *   2. GET /api/pattern-signals row → { oiAvailable:false, oiUnavailable:'SENSEX input unavailable — …' }
 *   3. GET /api/selftest check chainSx → { status:'WARN', detail:'SENSEX input unavailable — …' }
 *   4. GET /api/position → { stale:true, status:'PRICE_STALE', staleReason, target, trailStop, pnlPct }
 * Logic half: public/js/sensex-failclosed.js in node. Page half: trade.html loadLiveTrades and pattern-signals.html
 * renderCards / renderTable / renderSxFail cut out of the page and run in a vm against the fixtures with a stub DOM:
 * the reason text is shown, no number from the stale reply is rendered, nothing throws, other indices unchanged.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8');
const SX = require(path.join(PUB, 'js', 'sensex-failclosed.js'));

/* ── fixtures (shapes from server.js T86–T88; values invented but realistic) ── */
const GB_503 = { ok: false, code: 'SENSEX_INPUT_UNAVAILABLE', stale: true, source: 'dhan-chain', fetched: false,
  chainAt: '2026-10-12T10:02:00.000Z', chainAgeSec: 21540, maxAgeSec: 60,
  reason: 'SENSEX input unavailable — the held SENSEX broker chain is 21540 s old (limit 60 s) — no gamma alert and no AI advisory' };
const PS_ROW_SX = { inst: 'SENSEX', instLabel: 'BSE SENSEX', tf: 15, tfLabel: '15m', iv: null, oiAvailable: false, oiSource: null, oiChainAgeSec: null,
  oiUnavailable: 'SENSEX input unavailable — the held SENSEX broker chain is 7311 s old (limit 60 s)',
  pattern: { name: 'Hammer', sentiment: 'Bullish', bar: null, forming: false }, momentum: { label: 'RSI 58', dir: 1 },
  oi: { dir: 0, conf: 0, pcr: null, maxPain: null, label: 'no OI' }, trend: { label: 'above EMA21', dir: 1 },
  confluence: { bias: 'BULLISH', conviction: 'MEDIUM', confidence: 61, agreeN: 3, tfRel: 0.7, agree: ['pattern', 'momentum', 'trend'] },
  reco: null, spot: 81234.5, changeAbs: 120.3, changePct: 0.15, barTime: 1791800000, lot: 20 };
const PS_ROW_NF = Object.assign({}, PS_ROW_SX, { inst: 'NIFTY', instLabel: 'NIFTY 50', oiAvailable: true, oiSource: 'dhan', oiChainAgeSec: 4.2, oiUnavailable: null,
  oi: { dir: 1, conf: 1, pcr: 1.31, maxPain: 24800, label: 'PCR bullish' }, spot: 24850.15 });
const ST_WARN = { key: 'chainSx', label: 'SENSEX option chain', status: 'WARN', detail: 'SENSEX input unavailable — the held SENSEX broker chain is 22011 s old (limit 60 s)', count: 0, latencyMs: 1 };
const ST_PASS = { key: 'chainSx', label: 'SENSEX option chain', status: 'PASS', detail: '194 strikes (Dhan chain, 42.3 s old)', count: 194, latencyMs: 2 };
const POS_STALE = { open: true, position: { strike: 81500, type: 'CE', entryPrice: 210, currentPrice: 263.75, movingStop: 157.5, quantity: 20, lots: 1, lotSize: 20, priceAt: '2026-10-12T09:58:00.000Z', trailLocked: true },
  currentPrice: 263.75, stale: true, priceAgeMs: 21780000, lastGoodPriceAt: '2026-10-12T09:58:00.000Z',
  staleReason: 'live LTP read failed (the held SENSEX broker chain is 21780 s old (limit 60 s)) — the moving stop was NOT moved; price shown is the last stored one',
  source: 'dhan-chain', fetched: false, chainAt: '2026-10-12T09:58:00.000Z', chainAgeSec: 21780, maxAgeSec: 60,
  mult: '1.256', pnlPct: '25.6', status: 'PRICE_STALE', target: 525.37, trailStop: 157.5, trailLocked: true, marketOpen: false, marketStatus: 'CLOSED' };
const POS_NIFTY_FRESH = { open: true, position: { strike: 24800, type: 'PE', entryPrice: 100, movingStop: 75, quantity: 65, lots: 1, lotSize: 65 },
  currentPrice: 112.4, stale: false, mult: '1.124', pnlPct: '12.4', status: 'OPEN', target: 250, trailStop: 75, trailLocked: false };

console.log('ui-sensex-failclosed (T142: 503 SENSEX_INPUT_UNAVAILABLE, oiUnavailable, selftest WARN, PRICE_STALE → reason shown, no stale number)');

/* ───────── 1. logic: describe / bannerHtml / gammaView ───────── */
{
  const g = SX.describe(GB_503);
  ok(g && g.down && g.tone === 'bad' && g.text === GB_503.reason, '503 SENSEX_INPUT_UNAVAILABLE → down, red, reason exactly as sent');
  const gv = SX.gammaView(503, GB_503);
  ok(gv.down && gv.blast === null && gv.score === '—' && /SENSEX input unavailable — the held SENSEX broker chain is 21540 s old/.test(gv.html), 'gamma 503 → no blast number ("—"), banner carries the reason');
  ok(!/\b23\b/.test(gv.html) && !/blastScore/.test(gv.html), 'gamma 503 banner has no blast score');
  const gv2 = SX.gammaView(503, { ok: false, error: 'boom' });
  ok(gv2.down && gv2.blast === null && /^SENSEX input unavailable — boom$/.test(gv2.text), 'a 503 without the code still fails closed with the prefix + the sent text');
  const gvOk = SX.gammaView(200, { blastScore: 23, blastLevel: 'LOW' });
  ok(!gvOk.down && gvOk.blast === 23 && gvOk.html === '', 'a fresh 200 keeps its blast score (other states unchanged)');

  const p = SX.describe(PS_ROW_SX);
  ok(p && p.kind === 'oi' && p.tone === 'warn' && p.text === PS_ROW_SX.oiUnavailable, 'pattern row oiAvailable:false → amber, oiUnavailable as sent');
  ok(SX.describe(PS_ROW_NF) === null, 'NIFTY row with OI → not down');
  ok(SX.describe(Object.assign({}, PS_ROW_SX, { oiUnavailable: 'chain read failed' })).text === 'SENSEX input unavailable — chain read failed', 'SENSEX oi reason without the prefix gets it');

  const s = SX.describe(ST_WARN);
  ok(s && s.kind === 'selftest' && s.tone === 'warn' && s.text === ST_WARN.detail, 'selftest chainSx WARN → amber, detail as sent');
  ok(SX.describe(Object.assign({}, ST_WARN, { status: 'FAIL', detail: 'SENSEX input unavailable — no SENSEX chain held from the broker (this reader never fetches)' })).tone === 'bad', 'selftest chainSx FAIL → red');
  ok(SX.describe(ST_PASS) === null, 'selftest chainSx PASS → not down');

  const q = SX.describe(POS_STALE, 'SENSEX');
  ok(q && q.kind === 'price' && q.text === 'SENSEX input unavailable — ' + POS_STALE.staleReason && q.ageSec === 21780, 'PRICE_STALE SENSEX → "SENSEX input unavailable — <staleReason>" + age');
  ok(/^NIFTY price stale — live LTP/.test(SX.describe(Object.assign({}, POS_STALE), 'NIFTY').text), 'PRICE_STALE NIFTY → "NIFTY price stale — …" (not called SENSEX)');
  ok(SX.describe(POS_NIFTY_FRESH, 'NIFTY') === null, 'fresh position → not down');

  const b = SX.bannerHtml({ down: true, text: 'SENSEX input unavailable — <img src=x onerror=1>', tone: 'bad', ageSec: null });
  ok(/&lt;img src=x onerror=1&gt;/.test(b) && !/<img/.test(b) && /role="status"/.test(b), 'banner escapes server text, has role=status');
  ok(SX.bannerHtml(null) === '' && SX.describe(null) === null && SX.describe('x') === null, 'null / non-object input → no banner, no throw');
}

/* ───────── page harness ───────── */
const inlineOf = html => {
  const out = []; const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi; let m;
  while ((m = re.exec(html))) { const a = m[1] || ''; if (/src=|text\/plain|application\/json/.test(a)) continue; out.push(m[2]); }
  return out.join('\n');
};
function cutter(src) {
  return function cut(name) {
    let i = src.search(new RegExp('(async )?function ' + name + '\\('));
    if (i < 0) {
      const m = new RegExp('(const|let|var) ' + name + '\\s*=').exec(src);
      if (!m) throw new Error('not found: ' + name);
      i = m.index; const e = src.indexOf(';\n', i); return src.slice(i, e + 1);
    }
    let d = 0, j = src.indexOf('{', src.indexOf(')', i));
    for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (!d) break; } }
    return src.slice(i, j + 1);
  };
}
function stubDom() {
  const els = {};
  return { els, getElementById: id => (els[id] = els[id] || { id, innerHTML: '', textContent: '', style: {}, classList: { toggle() {}, add() {}, remove() {} } }) };
}
const numbersIn = html => (html.replace(/<[^>]+>/g, ' ').match(/\d[\d,]*\.?\d*/g) || []);

/* ───────── 2. trade.html: PRICE_STALE card ───────── */
(async () => {
  let src = inlineOf(read('trade.html')); src = src.split('\r\n').join('\n'); const cut = cutter(src);   // CRLF checkout: normalize before the LF-only cutter (2b9c00bd class)
  ok(/sensex-failclosed\.js/.test(read('trade.html')), 'trade.html loads /js/sensex-failclosed.js');
  const doc = stubDom();
  const caught = [];
  const replies = { '/api/position': POS_STALE, '/api/nifty/position': POS_NIFTY_FRESH };
  const ctx = { Number, Math, String, Object, Array, isFinite, parseFloat, console, Date, JSON, Promise, document: doc,
    API: '', window: { SxFail: SX }, SxFail: SX,
    agCatch: (t, e) => caught.push(t),
    fetch: async url => { const k = Object.keys(replies).find(u => url === u); return { ok: true, status: 200, json: async () => replies[k] }; } };
  vm.createContext(ctx);
  const names = ['pos', 'num', 'fmt', 'esc', 'priceState', 'cardNumbers', 'loadLiveTrades'];
  vm.runInContext("const INSTS = ['SENSEX','NIFTY']; const CFG = { SENSEX:{posApi:'/api/position'}, NIFTY:{posApi:'/api/nifty/position'} }; let _seen = {}; const _px = {}; const $ = id => document.getElementById(id);\n"
    + names.map(cut).join('\n') + '\nthis.api = { loadLiveTrades, cardNumbers, priceState, _px };', ctx);
  let threw = null;
  try { await ctx.api.loadLiveTrades(); } catch (e) { threw = e; }
  ok(!threw && !caught.length, 'trade: loadLiveTrades with a PRICE_STALE SENSEX reply does not throw / catch');
  const html = doc.els.liveCards.innerHTML;
  const cards = html.split('<div class="card ').slice(1);
  const sxCard = cards.find(c => /<span class="inst">SENSEX/.test(c)), nfCard = cards.find(c => /<span class="inst">NIFTY/.test(c));
  ok(sxCard && /SENSEX input unavailable — live LTP read failed \(the held SENSEX broker chain is 21780 s old \(limit 60 s\)\)/.test(sxCard), 'trade: SENSEX card shows "SENSEX input unavailable — <reason as sent>"');
  ok(/sx-fail sx-warn/.test(sxCard), 'trade: the reason line is amber (sx-warn)');
  for (const v of ['263.75', '263', '525.37', '525', '157.5', '25.6', '1,075', '1075']) ok(!numbersIn(sxCard).includes(v), `trade: stale SENSEX card renders no ${v} (LTP / target / stop / P&L from the stale price)`);
  ok(/class="v ltp mono"[^>]*>—</.test(sxCard) && /class="v sl mono"[^>]*>—</.test(sxCard) && /class="v tp mono"[^>]*>—</.test(sxCard) && /class="v tr mono"[^>]*>—</.test(sxCard), 'trade: LTP / SL / Target / Trail SL all "—"');
  ok(/class="pct mono flat">—</.test(sxCard) && />₹—</.test(sxCard), 'trade: P&L % and ₹ are "—"');
  ok(!/🔒 locked/.test(sxCard), 'trade: no "locked" trail badge on a stale price');
  ok(/Entry ₹210/.test(sxCard), 'trade: the entry (a booked fact, not a stale price) is still shown');
  ok(ctx.api._px.SENSEX && ctx.api._px.SENSEX.stale === true, 'trade: T111 EXIT guard still sees stale → EXIT asks for the premium');
  ok(nfCard && /class="v ltp mono">112.4</.test(nfCard) && /class="v tp mono">250</.test(nfCard) && /\+12\.4%/.test(nfCard) && !/sx-fail/.test(nfCard), 'trade: fresh NIFTY card unchanged (LTP 112.4, target 250, +12.4%)');

  /* ───────── 3. pattern-signals.html: oiUnavailable ───────── */
  const psHtml = read('pattern-signals.html');
  ok(/sensex-failclosed\.js/.test(psHtml) && /id="sxFail"/.test(psHtml), 'pattern-signals loads the helper and has the #sxFail line');
  const psrc = inlineOf(psHtml); const pcut = cutter(psrc);
  const pdoc = stubDom();
  const pctx = { Number, Math, String, Object, Array, isFinite, console, Date, JSON, Set, document: pdoc, window: { SxFail: SX }, SxFail: SX };
  vm.createContext(pctx);
  const pn = ['instColor', 'escH', 'fin', 'money', 'numTxt', 'signed', 'cls', 'senCls', 'timeAgo', 'miniCandle', 'legHtml', 'factChips', 'oiDown', 'renderSxFail', 'renderCards', 'renderTable'];
  vm.runInContext(pn.map(pcut).join('\n') + '\nthis.api = { renderSxFail, renderCards, renderTable };', pctx);
  let pthrew = null;
  try { pctx.api.renderSxFail([PS_ROW_SX, PS_ROW_NF]); pctx.api.renderCards([PS_ROW_SX, PS_ROW_NF]); pctx.api.renderTable([PS_ROW_SX, PS_ROW_NF]); } catch (e) { pthrew = e; }
  ok(!pthrew, 'pattern-signals: render with an oiUnavailable row does not throw' + (pthrew ? ' — ' + pthrew.message : ''));
  const ban = pdoc.els.sxFail.innerHTML;
  ok(/SENSEX input unavailable — the held SENSEX broker chain is 7311 s old \(limit 60 s\)/.test(ban) && /sx-warn/.test(ban), 'pattern-signals: banner shows the reason as sent (amber)');
  ok((ban.match(/sx-fail/g) || []).length === 1, 'pattern-signals: one banner line per index+reason (NIFTY has none)');
  const pc = pdoc.els.cards.innerHTML.split('<div class="card ').slice(1);
  const sxc = pc.find(c => /SENSEX<\/div>/.test(c)), nfc = pc.find(c => /NIFTY<\/div>/.test(c));
  ok(/OI unavailable/.test(sxc) && /no strike — SENSEX input unavailable/.test(sxc) && !/no clean directional buy/.test(sxc), 'pattern-signals: SENSEX card says OI unavailable / no strike + reason (not "no clean directional buy")');
  ok(!/PCR/.test(sxc), 'pattern-signals: SENSEX card shows no PCR number');
  ok(/PCR 1\.31/.test(nfc) && !/OI unavailable/.test(nfc), 'pattern-signals: NIFTY card keeps its OI chip (PCR 1.31)');
  const tb = pdoc.els.tblBody.innerHTML;
  ok(/⚠ OI unavailable/.test(tb.split('</tr>')[0]) && !/OI unavailable/.test(tb.split('</tr>')[1]), 'pattern-signals: table marks the SENSEX row only');

  /* ───────── 4. static: no silent catch, Telegram never rendered ───────── */
  const helper = read('js/sensex-failclosed.js');
  for (const [f, s] of [['trade.html', src], ['pattern-signals.html', psrc], ['js/sensex-failclosed.js', helper]]) {
    ok(!/catch\s*\(\s*_?\s*\)\s*\{\s*\}/.test(s), f + ': no silent catch');
    ok(!/telegram/i.test(s.replace(/\/\*[\s\S]*?\*\//g, '')), f + ': no Telegram rendered');
  }

  console.log(`\nui-sensex-failclosed: ${pass} passed`);
})().catch(e => { console.error(e); process.exit(1); });
