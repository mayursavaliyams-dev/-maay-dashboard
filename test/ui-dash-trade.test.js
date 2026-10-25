// @test:integration @test:regression
/* ui-dash-trade — T114: dashboard.html + trade.html against PROMPT-FULL-UI-UPDATE Part B (honesty) and Part C.
 *
 * Each page's OWN functions are cut out of its inline <script> and run in a vm (same method as ui-money-math).
 *   trade.html      null "—" (fmt / fmtOI), a no-trade-today row carries the previous close and cannot be bought,
 *                   BUY refuses a chain read older than 15 s, chain rows escape/normalise server text,
 *                   MODE ? when the trade mode is unknown, strangle toggle checks r.ok, ledger-corrupt warning.
 *   dashboard.html  linked readout "₹—" not "₹null", indicator factors with no input are UNKNOWN + "N of 13 live",
 *                   condor closed-trade label (was "undefined undefined"), open-book total says PARTIAL,
 *                   no "--" placeholders, no GEX label from OI, bot chip not "● LIVE".
 *   both            T111 money guards still present, element IDs and /api endpoints preserved (vs git HEAD),
 *                   no silent catch, no new order POST.
 * Browser half (1366/390, both themes, console, page scroll) is a headless Edge run — reports/ui/2026-10-12/t114-*.png.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execSync } = require('child_process');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8');
const inlineOf = html => {
  const out = []; const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi; let m;
  while ((m = re.exec(html))) { const a = m[1] || ''; if (/src=|text\/plain|application\/json/.test(a)) continue; out.push(m[2]); }
  return out.join('\n');
};
const strip = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
function cutter(src) {
  return function cut(name) {
    let i = src.indexOf('function ' + name + '(');
    if (i < 0) {
      /* match `const name = ...` (arrow, function, object, number) or `let/var name = ...` */
      const m = new RegExp('\\b(const|let|var)\\s+' + name + '\\b\\s*=').exec(src);
      if (!m) throw new Error('not found: ' + name);
      i = m.index;
      const start = i + m[0].length;
      /* Brace-counting terminator scan: count { } depth; when depth returns
         to 0 at a position > start (i.e. a closing brace), the statement ends
         at the next ';'.  For non-brace forms (number, arrow without braces,
         object literal that is a single line), depth stays 0 and we look for
         the first ';'+newline.  This handles both `const X = 13;` and
         `const X = { a: 1 };` and `const X = v => { ... };` */
      let depth = 0, j = start, foundTerm = -1;
      while (j < src.length) {
        const ch = src[j];
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0 && j > start) { /* found the closing brace of the RHS */
            /* look for the ';' after this '}' */
            const e = src.indexOf(';', j);
            foundTerm = (e >= 0 ? e + 1 : j + 1);
            break;
          }
        }
        else if (ch === ';' && depth === 0) { foundTerm = j + 1; break; }
        j++;
      }
      if (foundTerm < 0) foundTerm = src.length;
      return src.slice(i, foundTerm);
    }let d = 0, j = src.indexOf('{', src.indexOf(')', i));
    for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (!d) break; } }
    return src.slice(i, j + 1);
  };
}
function load(file, names, pre, extra) {
  let src = inlineOf(read(file));
// CRLF-normalize: page files are CRLF on this checkout; cutter() and the vm
// snippet work correctly on LF.  String.fromCharCode avoids heredoc backslash
// stripping that would break the regex literals above.
src = src.split(String.fromCharCode(13) + String.fromCharCode(10)).join(String.fromCharCode(10));
const cut = cutter(src);
  const ctx = Object.assign({ Number, Math, String, Object, Array, Set, isFinite, parseFloat, console, Date, JSON, window: {} }, extra || {});
  vm.createContext(ctx);
  vm.runInContext((pre || '') + '\n' + names.map(cut).join('\n') + '\nthis.api = {' + names.join(',') + '};', ctx);
  return { api: ctx.api, src, code: strip(src), ctx };
}
function headOf(f) {
  try { return execSync('git show HEAD:public/' + f, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch (e) { return null; }
}
const idsOf = h => new Set((h.match(/ id="[^"$]+"/g) || []).map(s => s.slice(5, -1)));
const apisOf = h => new Set((strip(h).match(/\/api\/[A-Za-z0-9_\/.-]+|\/healthz|\/wh\/[a-z-]+/g) || []));
function preserved(f) {
  const now = read(f), head = headOf(f);
  if (!head) { console.log('  · ' + f + ': git HEAD not readable — ID/endpoint comparison skipped'); return; }
  const idN = idsOf(now), apiN = apisOf(now);
  const lostIds = [...idsOf(head)].filter(x => !idN.has(x));
  const lostApi = [...apisOf(head)].filter(x => !apiN.has(x));
  ok(!lostIds.length, f + ': every element ID of git HEAD still present (' + idsOf(head).size + ')' + (lostIds.length ? ' — lost: ' + lostIds.join(', ') : ''));
  ok(!lostApi.length, f + ': every endpoint of git HEAD still used (' + apisOf(head).size + ')' + (lostApi.length ? ' — lost: ' + lostApi.join(', ') : ''));
}
const postsOf = code => (code.match(/fetch\([^;]*?method\s*:\s*'POST'/g) || []).length;

console.log('ui-dash-trade (T114: dashboard + trade vs Part B/C)');

/* ───────────────────────── trade.html ───────────────────────── */
{
  const T = load('trade.html', ['pos', 'num', 'esc', 'fmt', 'fmtOI', 'CHAIN_MAX_AGE_MS', 'rowState', 'buyCheck', 'priceState', 'exitBody', 'strangleRisk']);
  const A = T.api;
  ok(A.fmt(null) === '—' && A.fmt(undefined) === '—' && A.fmt('') === '—' && A.fmt('x') === '—', 'trade: missing number is "—" (was "--"; Number(null) was 0)');
  ok(A.fmt(0) === '0' && A.fmt(92.65) === '92.65', 'trade: a real 0 stays 0');
  ok(A.fmtOI(null) === '—' && A.fmtOI(undefined) === '—', 'trade: missing OI is "—" (was `Number(n)||0` → "0")');
  ok(A.fmtOI(0) === '0' && A.fmtOI(21000000) === '2.10Cr' && A.fmtOI(130) === '130', 'trade: real OI formats unchanged');
  // live 2026-10-12 /api/watchlist?inst=NIFTY row: ltp = prevClose, volume 0, no day H/L
  const prevRow = { strike: 20050, type: 'CE', ltp: 2589.8, low: null, high: null, chng: 0, chngPct: 0, volume: 0, oi: 130, prevClose: 2589.8 };
  const liveRow = { strike: 22350, type: 'CE', ltp: 92.65, low: 85.55, high: 333.15, chngPct: -60.2, volume: 1321378, oi: 7206550 };
  const sp = A.rowState(prevRow);
  ok(sp.live === false && sp.ltp === 2589.8 && /previous close/.test(sp.why), 'trade: no-trade-today row is NOT live — its ltp is the previous close');
  ok(A.rowState(liveRow).live === true, 'trade: a traded row is live');
  ok(A.rowState({ ltp: 0 }).ltp === null && A.rowState({ ltp: null }).live === false, 'trade: ltp 0 / null is unknown, not a price');
  const now = 1791800000000;
  ok(A.buyCheck(liveRow, now - 2000, now).ok && A.buyCheck(liveRow, now - 2000, now).ltp === 92.65, 'trade: fresh traded row may be bought at its LTP');
  ok(!A.buyCheck(liveRow, now - 20000, now).ok, 'trade: BUY refused when the chain read is 20 s old (> 15 s)');
  ok(!A.buyCheck(liveRow, null, now).ok, 'trade: BUY refused when there was never a good chain read');
  ok(!A.buyCheck(prevRow, now - 1000, now).ok, 'trade: BUY refused on a previous-close row (would post yesterday\'s price)');
  ok(A.CHAIN_MAX_AGE_MS === 15000, 'trade: chain freshness limit is 15 s (same as dashboard MQ_MAX_AGE_MS)');

  // renderChain in a stub DOM: hostile type/strike text is normalised, "—" for missing, BUY disabled
  const E = {};
  const R = load('trade.html', ['pos', 'num', 'esc', 'fmt', 'fmtOI', 'rowState', 'renderChain'],
    "let _filter = { NIFTY: 'ALL' }; const E = this.E; const $ = id => (E[id] || (E[id] = { innerHTML: '' }));", { E });
  R.api.renderChain('NIFTY', { atm: 22350, rows: [
    { strike: 22350, type: 'CE"><img src=x onerror=alert(1)>', ltp: null, low: null, high: null, chngPct: null, volume: null, oi: null },
    prevRow, liveRow] });
  const html = E.body_NIFTY.innerHTML;
  ok(!/<img/i.test(html) && !/onerror/.test(html), 'trade: chain row never writes raw server type text (type normalised to CE/PE)');
  ok(/disabled title="no LTP from the feed"/.test(html), 'trade: a row with no LTP has BUY disabled and says why');
  ok(/class="prevtag">prev</.test(html) && /disabled title="no trade today/.test(html), 'trade: previous-close row is tagged "prev" and BUY is disabled');
  ok(!/>--</.test(html) && !/0%</.test(html.split('</tr>')[0]), 'trade: missing LTP / %Chg render "—", not "--" or "0%"');
  ok(/onclick="buy\('NIFTY','CE',22350,92\.65\)"/.test(html), 'trade: live row BUY passes the normalised type and the live LTP');

  // T111 guards still present
  ok(A.priceState({ currentPrice: null }, { currentPrice: null, entryPrice: 100 }).ltp === null, 'trade: T111 missing price is not the entry');
  ok(A.exitBody({ stale: true, ltp: 50 }, '') === null && A.exitBody({ stale: true, ltp: 50 }, '0') === null, 'trade: T111 stale price + blank/0 → no exit body');
  ok(JSON.stringify(A.exitBody({ stale: false, ltp: 50 })) === '{"reason":"MANUAL"}', 'trade: T111 fresh price → body {reason}');
  ok(/UNBOUNDED/.test(A.strangleRisk({ structure: 'STRANGLE', credit: 124.9, maxLoss: 75.1, qty: 1, lot: 30 }).lossTxt), 'trade: T111 naked strangle max loss UNBOUNDED');

  const code = T.code;
  ok(/MODE \?/.test(code) && /!h\.tradeMode/.test(code), 'trade: unknown trade mode shows "MODE ?", not a default PAPER');
  ok(/if \(!r\.ok\) \{ toast\('Strangle engine NOT changed/.test(code), 'trade: strangle toggle checks r.ok (toast said ENABLED even on a refusal)');
  ok(/ledgerCorrupt/.test(code) && /lastSaveError/.test(code), 'trade: engine ledger-corrupt / save-error flags are shown');
  ok(/capital not sent/.test(code) && !/c\.capital\|\|100000/.test(code), 'trade: sizing capital is not guessed as ₹1L');
  ok(/agCatch\('trade\.chain\./.test(code) && /agCatch\('trade\.strangle'/.test(code), 'trade: chain / strangle failures go through agCatch and show STALE');
  ok(!/catch\s*\(\s*_?\w*\s*\)\s*\{\s*\}/.test(code), 'trade: no silent catch');
  ok(postsOf(code) === 3, 'trade: still exactly 3 POSTs (enter / exit / strangle enable) — no new order action');
  ok(!/\.topnav( a)?(:hover|\.active)?\s*\{/.test(read('trade.html')), 'trade: dead private .topnav CSS removed (Part A)');
  ok(/data-fit/.test(read('trade.html')), 'trade: trading surface keeps its data-fit marker (owner rule 2026-10-12: the page scrolls, nothing scrolls inside)');
  preserved('trade.html');
}

/* ───────────────────────── dashboard.html ───────────────────────── */
{
  const D = load('dashboard.html', ['inr', 'inrN', 'popPct', 'legPx', 'IND_TOTAL', 'indUnknown', 'escH', 'tradeLabel', 'bookTotalLabel',
    'MQ_MAX_AGE_MS', 'MQ_BOOK', 'mqPrice', 'mqBuyPlan', 'tradeCheck', 'reconcileTrades', 'planFailHtml']);
  const A = D.api;
  // T264: a failed /api/trade-plan answer (S1 T263 503 NO_QUOTE / 500 / no answer) is not a "NO TRADE" decision
  const f503 = A.planFailHtml({ ok: false, error: 'No recorded BANKNIFTY quote is available', code: 'NO_QUOTE' }, 'banknifty');
  ok(/plan-inst">BANKNIFTY</.test(f503) && /No plan — no quote yet/.test(f503) && !/NO.TRADE|No trade structure/.test(f503), 'dashboard T264: 503 NO_QUOTE plan card says "No plan — no quote yet", never NO TRADE');
  ok(/No plan — boom &lt;x&gt;/.test(A.planFailHtml({ ok: false, error: 'boom <x>' }, 'nifty')), 'dashboard T264: other failure shows the server error, escaped');
  ok(/plan-inst">SENSEX</.test(A.planFailHtml({ ok: false, instrument: 'SENSEX' }, 'sensex')) && /No plan — no answer/.test(A.planFailHtml(null, 'sensex')), 'dashboard T264: no answer → instrument + "No plan — no answer"');
  ok(/if \(!p \|\| p\.ok === false\) return planFailHtml\(p, insts\[k\]\);/.test(D.code), 'dashboard T264: plan cards take the failure path before the NO_TRADE default');
  ok(A.legPx(null) === '₹—' && A.legPx({ ltp: null }) === '₹—' && A.legPx({ ltp: 0 }) === '₹—', 'dashboard: linked CE/PE readout is "₹—" when missing (was "₹null" / "₹--")');
  ok(A.legPx({ ltp: 92.65 }) === '₹92.65', 'dashboard: linked readout shows a real price');
  // live 2026-10-12 14:0x /api/multiconfirm/nifty (trimmed)
  const mc = { signal: 'WAIT', callScore: 1, putScore: 4,
    layers: { emaStack: { bull: false, bear: true }, vwap: { bull: false, bear: false }, rsi: { value: 12.7 }, volume: { ratio: 0, spike: false },
      candle: { bodyPct: 100, bear: true }, sideways: { choppy: true }, macd: { hist: -1.11, bear: true }, bollinger: { pctB: 0.037, bull: true },
      stochastic: { k: 0, bull: true }, obv: { rising: false, bear: true } },
    shields: { adx: { value: 74.6, ok: true }, supertrend: { bear: true }, htf: { bear: true } },
    values: { vwap: null } };
  const U = A.indUnknown(mc);
  ok(U.has('VWAP') && U.has('Volume') && U.has('OBV') && U.size === 3, 'dashboard: VWAP null / volume ratio 0 / OBV without volume are UNKNOWN (were "flat", "—", "falling")');
  ok(A.IND_TOTAL - U.size === 10, 'dashboard: live NIFTY read = "10 of 13 live"');
  ok(!U.has('Stochastic'), 'dashboard: a real 0 (stochastic k 0) is a value, not unknown');
  ok(A.indUnknown({}).size === 13, 'dashboard: an empty reply has 0 of 13 live');
  const condor = { inst: 'BANKNIFTY', kind: 'CONDOR', legs: { shortCE: { strike: 58100 }, shortPE: { strike: 57700 }, wingCE: { strike: 58300 }, wingPE: { strike: 57500 } } };
  ok(A.tradeLabel(condor) === 'BANKNIFTY CONDOR 57500/57700PE · 58100/58300CE', 'dashboard: condor closed trade is labelled by its legs (was "BANKNIFTY undefined undefined")');
  ok(A.tradeLabel({ inst: 'NIFTY' }) === 'NIFTY — —', 'dashboard: a missing strike/side is "—"');
  ok(A.tradeLabel({ inst: '<b>x</b>', strike: 1, side: 'CE' }) === '&lt;b&gt;x&lt;/b&gt; 1 CE', 'dashboard: closed-trade label is escaped');
  const bt = A.bookTotalLabel({ pnl: 330, pnlUnknown: 3, pnlKnown: 1, open: 4 });
  ok(bt.partial && bt.note === 'PARTIAL · 1 of 4 priced', 'dashboard: open-book total says "PARTIAL · 1 of 4 priced" (was a bare green ₹0/₹330)');
  ok(A.bookTotalLabel({ pnl: null }).known === false && A.bookTotalLabel({ pnl: 10, pnlUnknown: 0 }).partial === false, 'dashboard: null total stays UNKNOWN; fully priced is not PARTIAL');
  ok(A.escH('<a href="x">') === '&lt;a href=&quot;x&quot;&gt;', 'dashboard: escH escapes');

  // T111 guards still present
  const t0 = 1791800000000;
  ok(!A.mqBuyPlan('BANKNIFTY', 54600, 'PE', 300, t0, t0).ok, 'dashboard: T111 BANKNIFTY BUY still refused');
  ok(!A.mqBuyPlan('NIFTY', 22400, 'CE', 0, t0, t0).ok && !A.mqBuyPlan('NIFTY', 22400, 'CE', 80, t0 - 60000, t0).ok, 'dashboard: T111 ₹0 / stale BUY still refused');
  ok(A.reconcileTrades(null, -20000).state === 'UNAVAILABLE', 'dashboard: T111 failed trades read still UNAVAILABLE');
  ok(A.popPct(99.96, 1) === '≥99%' && A.inrN(null) === '₹—', 'dashboard: T111 PoP cap and null money still hold');

  const code = D.code, html = read('dashboard.html');
  ok(!/'--'/.test(code.replace(/!=='--'/g, '')), 'dashboard: no "--" placeholder left in the script (all "—")');
  ok(!/· GEX \$\{/.test(code) && /OI-positioning/.test(code), 'dashboard: trade-plan no longer prints a "GEX" label from OI (Part B #4)');
  ok(!/'● LIVE'/.test(code) && /'● ON'/.test(code), 'dashboard: bot-process chip says ON/OFF, not "● LIVE" beside PAPER');
  ok(/\.linkgrp \.lpx > span \+ span\{/.test(html), 'dashboard: linked readouts are spaced (were run together)');
  ok(/class="ind unk"/.test(code) && /of \$\{IND_TOTAL\} live/.test(code), 'dashboard: indicator panel renders UNKNOWN cards and "N of 13 live"');
  ok(/tradeLabel\(t\)/.test(code) && /bookTotalLabel\(t\)/.test(code), 'dashboard: closed-trade label and PARTIAL total are wired');
  ok(/escH\(p\.inst\)/.test(code) && /escH\(p\.entryAt\)/.test(code), 'dashboard: open-book server text is escaped');
  ok(!/catch\s*\(\s*_?\w*\s*\)\s*\{\s*\}/.test(code), 'dashboard: no silent catch');
  ok(/● PAPER/.test(html), 'dashboard: PAPER badge kept');
  ok(/IND_INST === 'NIFTY' \|\| IND_INST === 'SENSEX' \? await fetch\(`\$\{API\}\/api\/multiconfirm\//.test(code)
    && /if \(!r \|\| !r\.ok/.test(code), 'dashboard: /api/multiconfirm asked only for NIFTY / SENSEX (the route serves no other index → no 404)');
  const headPosts = headOf('dashboard.html');
  if (headPosts) ok(postsOf(code) <= postsOf(strip(inlineOf(headPosts))), 'dashboard: no new POST (order) call');
  preserved('dashboard.html');
}

console.log('\nui-dash-trade: ' + pass + ' passed');
