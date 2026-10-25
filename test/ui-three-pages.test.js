'use strict';
// @test:integration @test:regression
/**
 * ui-three-pages — T115: strike-history.html, heatmap.html, pattern-signals.html vs
 * PROMPT-FULL-UI-UPDATE Part B (honesty standard) + their Part C row.
 * Run: node test/ui-three-pages.test.js
 *
 *   heatmap          null OI/ΔOI/vol/IV print "—" (a real 0 stays 0), ESTIMATED IV by ivSource /
 *                    placeholder, chain freshness (STALE / read failed), net ΔOI PARTIAL, ORB/VWAP
 *                    '--' / '0.00' print "—", INFO ONLY signal, no GEX
 *   strike-history   "—" formatters, IV source from the chain (feed / ESTIMATED / source ?),
 *                    changeOI 0 "may be unknown", freshness FRESH/STALE/CLOSED, HINDSIGHT label,
 *                    escaped error text
 *   pattern-signals  research verdict + n shown, UNMEASURED badge, registry lot (not server env),
 *                    "Agree /100" not "Conf %", escaping, STALE on a failed read, ORB verdict
 *                    never calls a 12-day total an edge
 *   all three        T111 guards still present, IDs + endpoints of git HEAD kept, no silent catch,
 *                    no new POST, no inner scroll region / data-fit (owner rule 2026-10-12 14:40)
 */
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
      const m = new RegExp('(const|let|var) ' + name + '\\s*=').exec(src);
      if (!m) throw new Error('not found: ' + name);
      i = m.index;
      const eol = src.indexOf('\n', i), line = src.slice(i, eol);
      if (/=>\s*\{\s*$/.test(line) || /^[^=]*=\s*\{\s*$/.test(line)) {   // multi-line arrow body or object literal
        let d = 0, j = src.indexOf('{', i);
        for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (!d) break; } }
        return src.slice(i, j + 1) + ';';
      }
      const e = src.indexOf(';\n', i); return src.slice(i, e + 1);
    }
    let d = 0, j = src.indexOf('{', src.indexOf(')', i));
    for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}') { d--; if (!d) break; } }
    return src.slice(i, j + 1);
  };
}
function load(file, names, pre, extra) {
  const src = inlineOf(read(file)).split('\r\n').join('\n'); const cut = cutter(src);
  const ctx = Object.assign({ Number, Math, String, Object, Array, Set, isFinite, parseFloat, console, Date, JSON, Intl, window: {} }, extra || {});
  vm.createContext(ctx);
  vm.runInContext((pre || '') + '\n' + names.map(cut).join('\n') + '\nthis.api = {' + names.join(',') + '};', ctx);
  return { api: ctx.api, src, code: strip(src), ctx };
}
function headOf(f) {
  try { return execSync('git show HEAD:public/' + f, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch (e) { return null; }
}
const idsOf = h => new Set((h.match(/ id="[^"$]+"/g) || []).map(s => s.slice(5, -1)));
const apisOf = h => new Set((strip(h).match(/\/api\/[A-Za-z0-9_\/.-]+/g) || []));
function preserved(f) {
  const now = read(f), head = headOf(f);
  if (!head) { console.log('  · ' + f + ': git HEAD not readable — ID/endpoint comparison skipped'); return; }
  const idN = idsOf(now), apiN = apisOf(now);
  const lostIds = [...idsOf(head)].filter(x => !idN.has(x));
  const lostApi = [...apisOf(head)].filter(x => !apiN.has(x));
  ok(!lostIds.length, f + ': every element ID of git HEAD still present (' + idsOf(head).size + ')' + (lostIds.length ? ' — lost: ' + lostIds.join(', ') : ''));
  ok(!lostApi.length, f + ': every endpoint of git HEAD still used (' + apisOf(head).size + ')' + (lostApi.length ? ' — lost: ' + lostApi.join(', ') : ''));
  const postsHead = (strip(inlineOf(head)).match(/method\s*:\s*['"](POST|PUT|DELETE|PATCH)/g) || []).length;
  const postsNow = (strip(inlineOf(now)).match(/method\s*:\s*['"](POST|PUT|DELETE|PATCH)/g) || []).length;
  ok(postsNow <= postsHead, f + ': no new order / write request (' + postsNow + ' non-GET, HEAD had ' + postsHead + ')');
}
function common(f) {
  const html = read(f), code = strip(inlineOf(html));
  ok(!/catch\s*\(\s*[A-Za-z_$]*\s*\)\s*\{\s*\}/.test(code) && !/\.catch\(\s*\(\s*\)\s*=>\s*null\s*\)/.test(code), f + ': no silent catch (every catch goes through agCatch or says so)');
  ok(!/\sdata-fit(-phone)?[\s>]/.test(html), f + ': no data-fit / data-fit-phone region (owner rule 14:40: normal full-length page)');
  ok(!/max-height\s*:\s*\d+px\s*;\s*overflow-y\s*:\s*auto/.test(html) && !/overflow-y\s*:\s*(auto|scroll)/.test(html.replace(/::-webkit-scrollbar[^}]*\}/g, '')), f + ': no vertical inner scroll region');
  ok(/data-ui="v2"/.test(html) && /\/css\/tokens\.css/.test(html) && /\/css\/app\.css/.test(html) && /\/js\/ui-kit\.js/.test(html), f + ': v2 shell (tokens.css, app.css, ui-kit.js)');
}

console.log('ui-three-pages (T115: strike-history, heatmap, pattern-signals vs Part B/C)');

/* ───────────────────────── heatmap.html ───────────────────────── */
{
  const H = load('heatmap.html', ['num', 'escH', 'fmtN', 'fmtOI', 'fmtVol', 'IV_PLACEHOLDERS', 'ivEstimated', 'ivCls', 'ivCell', 'CHAIN_STALE_MS', 'chainAge', 'freshState', 'chgCls', 'oiChgPct', 'heatCls', 'stripLevel', 'netChange', 'ivSourceSummary']);
  const A = H.api;
  ok(A.fmtOI(null) === '—' && A.fmtOI(undefined) === '—' && A.fmtOI('') === '—', 'heatmap: missing OI prints "—"');
  ok(A.fmtOI(0) === '0' && A.fmtVol(0) === '0', 'heatmap: a real 0 OI / volume stays 0');
  ok(A.fmtOI(10274030) === '1.03Cr' && A.fmtVol(160330560) === '16.0Cr', 'heatmap: real values format as before');
  ok(A.oiChgPct(null, 1000) === '—' && A.oiChgPct(10, null) === '—' && A.oiChgPct(10, 0) === '—', 'heatmap: ΔOI% with a missing side is "—", not "--" or 0');
  ok(A.oiChgPct(50, 1000) === '+5.0%', 'heatmap: ΔOI% real value');
  ok(A.chgCls(null) === 'unk' && A.heatCls(null, 100, 'h') === '', 'heatmap: missing ΔOI / OI gets no colour and no heat');
  // live leg shape (snapshot 2026-10-12 14:31, NIFTY 22350 CE)
  const feedLeg = { iv: 14.222895430476978, ivSource: 'feed' };
  ok(!A.ivEstimated(feedLeg) && A.ivCell(feedLeg).html === '14.2%', 'heatmap: feed IV shown plain');
  ok(A.ivEstimated({ iv: 18.3, ivSource: 'bsm' }) && A.ivCell({ iv: 18.3, ivSource: 'bsm' }).cls === 'iv-est', 'heatmap: ivSource bsm → ESTIMATED (iv-est)');
  ok(A.ivEstimated({ iv: 15, ivSource: 'feed' }) && A.ivEstimated({ iv: 12 }), 'heatmap: placeholder IV 15/14/12 → ESTIMATED');
  ok(A.ivCell({ iv: null }).html === '—' && A.ivCell({ iv: 0 }).html === '—' && A.ivCell(null).html === '—', 'heatmap: missing / 0 IV prints "—"');
  ok(/ESTIMATED/.test(A.ivCell({ iv: 18, ivSource: 'bsm' }).title), 'heatmap: ESTIMATED IV cell says so in its tooltip');
  ok(A.stripLevel('--') === '—' && A.stripLevel('0.00') === '—' && A.stripLevel(null) === '—', 'heatmap: index ORB "--" and VWAP "0.00" (live /api/nifty) print "—", never a level of 0');
  ok(A.stripLevel('22437.2') === '22,437.2', 'heatmap: a real VWAP prints');
  const strikes = [{ ce: { changeOI: 100, iv: 14.2, ivSource: 'feed' }, pe: { changeOI: -50, iv: 18, ivSource: 'bsm' } }, { ce: { changeOI: null, iv: null }, pe: { changeOI: 20, iv: 16, ivSource: 'feed' } }];
  const nc = A.netChange(strikes, 'ce');
  ok(nc.val === 100 && /PARTIAL 1\/2/.test(nc.txt), 'heatmap: net CE ΔOI sums only legs that sent a value and says PARTIAL 1/2');
  ok(A.netChange([{ ce: {} }], 'ce').txt === '—', 'heatmap: net ΔOI with no values is "—", not "+0"');
  ok(A.netChange(strikes, 'pe').txt === '-30', 'heatmap: complete side has no PARTIAL tag');
  ok(A.ivSourceSummary(strikes).txt === '1 of 3 ESTIMATED', 'heatmap: IV source strip counts ESTIMATED legs');
  const now = Date.parse('2026-10-12T09:05:00Z');
  ok(A.chainAge({ timestamp: '2026-10-12T09:01:43.004Z' }, now) === 196996, 'heatmap: chain age from the snapshot timestamp');
  ok(A.freshState(196996, false, true).cls === 'stale' && /STALE 3m/.test(A.freshState(196996, false, true).txt), 'heatmap: chain older than 3 min in market hours is STALE');
  ok(A.freshState(5000, false, true).cls === 'ok', 'heatmap: fresh chain is ok');
  ok(A.freshState(5000, true, true).txt === 'STALE · read failed', 'heatmap: failed read is STALE · read failed');
  ok(A.freshState(null, false, true).cls === 'stale', 'heatmap: no chain time → not shown as fresh');
  ok(A.escH('<img src=x onerror=1>') === '&lt;img src=x onerror=1&gt;', 'heatmap: escH escapes markup');
  const html = read('heatmap.html'), code = H.code;
  ok(!/\|\|\s*0\b/.test(code.replace(/chainData\.atmStrike \|\| 0|mpData\?\.maxPain \|\| 0/g, '')), 'heatmap: no `|| 0` turns a missing value into 0 (ATM / max-pain identity keys excepted)');
  ok(!/>--</.test(html) && !/'--'\s*;/.test(code), 'heatmap: no "--" placeholder');
  ok(/INFO ONLY/.test(html) && /not an order/.test(html), 'heatmap: signal chip is INFO ONLY, not an order');
  ok(!/GEX|gamma exposure|dealer.?gamma/i.test(code) && /never summed into a GEX/.test(html), 'heatmap: OI is a magnitude only — no GEX computed, header says so');
  ok(/conf == null \? '—'/.test(code), 'heatmap: T111 guard kept — unknown confidence is "—", not 0 %');
  ok(/ceLtp > 0 \? '₹' \+ ceLtp\.toFixed\(2\) : '—'/.test(code) && /peLtp > 0 \? '₹' \+ peLtp\.toFixed\(2\) : '—'/.test(code), 'heatmap: T111 guard kept — missing LTP is "—", not ₹0');
  ok(/function hlCell/.test(code) && /no range recorded yet/.test(code), 'heatmap: H/L "no range recorded yet" (never the LTP) kept');
  ok(/var\(--agtk-h, 0px\)/.test(html), 'heatmap: ticker height still subtracted (min-height only)');
  ok(/agLinks\.strike\(activeInst, s\.strike/.test(code), 'heatmap: strike deep link kept');
  ok(/@media \(max-width:1023px\)\{ \.chain-wrap \{ overflow-x: auto; \} \}/.test(html), 'heatmap: the wide table scrolls sideways in its box on phone + tablet only (T208: <= 1023 px; was <= 700, page 81 px wider at 900)');
  ok(/inst !== activeInst/.test(code), 'heatmap: a late reply after an index switch does not overwrite the newer view');
  common('heatmap.html'); preserved('heatmap.html');
}

/* ───────────────────────── strike-history.html ───────────────────────── */
{
  const KOL = "const KOLKATA_TIME = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });";
  const S = load('strike-history.html', ['fmtPrice', 'fmtNum', 'fmtHms', 'escH', 'IV_SRC', 'IV_PLACEHOLDERS', 'ivText', 'chgText', 'SH_STALE_MS', 'freshOf', 'SH_ROWS', 'SH_ALL', 'moreBtn'], KOL);
  const A = S.api;
  ok(A.fmtPrice(null) === '—' && A.fmtPrice(undefined) === '—' && A.fmtNum('x') === '—' && A.fmtHms('') === '—', 'strike-history: missing price / number / time print "—" (was "--")');
  ok(A.fmtPrice(0) === '0.00', 'strike-history: a real 0 stays 0');
  ok(A.ivText({ iv: null }, 'CE') === 'IV —' && A.ivText({ iv: 0 }, 'CE') === 'IV —', 'strike-history: missing IV is "IV —", not "--%"');
  ok(/source \?/.test(A.ivText({ iv: 14.02 }, 'CE')), 'strike-history: IV before the chain is read says "source ?"');
  A.IV_SRC.CE = 'feed'; A.IV_SRC.PE = 'bsm';
  ok(A.ivText({ iv: 14.02 }, 'CE') === 'IV 14.02% · feed', 'strike-history: feed IV (ivSource from /api/options/chain) labelled feed');
  ok(/ESTIMATED/.test(A.ivText({ iv: 15.73 }, 'PE')), 'strike-history: ivSource bsm → ESTIMATED');
  ok(/ESTIMATED/.test(A.ivText({ iv: 15 }, 'CE')), 'strike-history: placeholder IV 15.00 → ESTIMATED even when the source says feed');
  ok(A.chgText(null) === '—' && /may be unknown/.test(A.chgText(0)) && A.chgText(2340) === '2,340', 'strike-history: changeOI null "—", 0 "may be unknown", real value plain');
  const now = 1791795661060 + 60000;
  ok(A.freshOf({ ts: 1791795661060, marketStatus: 'MARKET_OPEN' }, false, now).txt === 'FRESH', 'strike-history: a 1-min-old read is FRESH');
  ok(/^STALE 4m/.test(A.freshOf({ ts: 1791795661060 - 180000, marketStatus: 'MARKET_OPEN' }, false, now).txt), 'strike-history: a read older than 3 min in market hours is STALE');
  ok(A.freshOf({ ts: 1, marketStatus: 'MARKET_OPEN' }, true, now).txt === 'STALE · read failed', 'strike-history: failed read with old data is STALE · read failed');
  ok(A.freshOf(null, true).txt === 'NO DATA · read failed' && A.freshOf(null, false).txt === 'LOADING', 'strike-history: no data yet says LOADING / NO DATA, not a number');
  ok(A.freshOf({ ts: 1, marketStatus: 'MARKET_CLOSED' }, false, now).cls === 'closed', 'strike-history: market closed says CLOSED, not STALE');
  ok(A.moreBtn('tick-CE', 5) === '' && /show all 500/.test(A.moreBtn('tick-CE', 500)), 'strike-history: long timelines get a "show all" button (no inner scroll box)');
  ok(A.escH('<b>') === '&lt;b&gt;', 'strike-history: escH escapes');
  const html = read('strike-history.html'), code = S.code;
  ok(/escH\(err\.message\)/.test(code) && !/\$\{err\.message\}/.test(code), 'strike-history: error text is escaped before innerHTML');
  ok(/HINDSIGHT/.test(code) && /not a signal/.test(code) && !/>BUY \$\{s\.tag\}</.test(code), 'strike-history: buy-low/sell-high box is labelled HINDSIGHT · not a signal; chart markers read LOW/HIGH');
  ok(/buy\.price > 0 \? \(\(sell\.price - buy\.price\) \/ buy\.price\) \* 100 : null/.test(code), 'strike-history: no price → capture % is unknown, not 0 %');
  ok(/\/api\/options\/chain\?instrument=/.test(code) && /ivSource/.test(code), 'strike-history: IV source read from the chain endpoint the page already used');
  ok(/agCatch[\s\S]{0,140}strike-history\.scLoad/.test(code), 'strike-history: T111 guard kept — scLoad failure goes through agCatch and says so');
  ok(/id="shFresh"/.test(html), 'strike-history: freshness badge present');
  ok(!/>Spot --<|>ATM --<|>Updated --</.test(html), 'strike-history: hero placeholders are "—"');
  common('strike-history.html'); preserved('strike-history.html');
}

/* ───────────────────────── pattern-signals.html ───────────────────────── */
{
  const P = load('pattern-signals.html', ['instColor', 'escH', 'fin', 'money', 'numTxt', 'signed', 'cls', 'senCls', 'shortRisk', 'legLot', 'legHtml', 'orbVerdict', 'factChips', 'oiDown', 'timeAgo', 'miniCandle', 'renderCards', 'renderTable'], '', { window: { instLot: (i) => ({ NIFTY: 65, BANKNIFTY: 30, SENSEX: 20 }[i] ?? null) } });
  const A = P.api;
  ok(A.money(null) === '—' && A.money(0) === '—' && A.money('') === '—', 'pattern-signals: missing premium prints "—"');
  const leg = { strike: 22350, type: 'PE', ltp: 87.15, lot: 65, value: 5665, action: 'BUY' };
  ok(A.legLot(leg, 'NIFTY').value === 5664.75 && A.legLot(leg, 'NIFTY').lot === 65, 'pattern-signals: ₹ = LTP × registry lot (instLot), not the server value');
  ok(A.legLot({ ...leg, lot: 75 }, 'NIFTY').mismatch === true, 'pattern-signals: a server lot that differs from the registry is flagged');
  ok(A.legLot(leg, 'FINNIFTY').value === null && /— lot/.test(A.legHtml(leg, 'FINNIFTY')), 'pattern-signals: no registry lot → ₹ "—"');
  ok(/UNBOUNDED/.test(A.legHtml({ strike: 22400, type: 'CE', ltp: 51, lot: 65, action: 'SELL' }, 'NIFTY')), 'pattern-signals: T111 guard kept — naked SELL shows Max loss UNBOUNDED');
  ok(A.shortRisk({ action: 'SELL', type: 'PE', pair: { action: 'BUY', type: 'PE', strike: 22000 } }).txt.indexOf('defined') === 0, 'pattern-signals: T111 guard kept — same-type wing is defined');
  ok(/idea/.test(A.legHtml(leg, 'NIFTY')) && /not an order/.test(A.legHtml(leg, 'NIFTY')), 'pattern-signals: a leg reads as an "idea", not an order');
  const evil = '<img src=x onerror=alert(1)>';
  const sig = { inst: 'NIFTY', instLabel: evil, tf: 60, tfLabel: '1hr', barTime: 0, spot: 22332.9, changeAbs: -260.3, changePct: -1.15,
    pattern: { name: evil, sentiment: 'Bearish', bar: { o: 1, h: 2, l: 0.5, c: 1.5 } }, momentum: { dir: -1, label: evil }, oi: { dir: -1, label: 'OI bearish', pcr: 0.71 }, trend: { dir: -1, label: 'below VWAP' },
    confluence: { bias: 'BEARISH', confidence: 95, agree: ['pattern'], agreeN: 4, conviction: 'HIGH', tfRel: 1 },
    reco: { buy: leg, sell: { strike: 22400, type: 'CE', ltp: 51, lot: 65, action: 'SELL' }, idea: evil } };
  const el = { innerHTML: '' }; P.ctx.document = { getElementById: () => el };
  A.renderCards([sig]);
  ok(!/<img/.test(el.innerHTML) && /&lt;img/.test(el.innerHTML), 'pattern-signals: server strings (pattern, label, idea) are escaped in cards');
  ok(/untested/.test(el.innerHTML) && /n = 0/.test(el.innerHTML), 'pattern-signals: each card says untested / n = 0');
  ok(/agreement score 95\/100/.test(el.innerHTML) && !/>[^<]*95%/.test(el.innerHTML), 'pattern-signals: agreement score is /100, never "95%"');
  A.renderTable([sig]);
  ok(/95\/100/.test(el.innerHTML) && !/>95%</.test(el.innerHTML) && !/<img/.test(el.innerHTML), 'pattern-signals: table shows Agree 95/100 (not Conf 95%), escaped');
  const nullConf = { ...sig, confluence: { ...sig.confluence, confidence: null, agreeN: null, tfRel: null } };
  A.renderCards([nullConf]);
  ok(/agreement score —\/100/.test(el.innerHTML) && /weight —/.test(el.innerHTML), 'pattern-signals: missing agreement / weight print "—"');
  const v1 = A.orbVerdict(120, 18), v2 = A.orbVerdict(-80, 18);
  ok(!/mild edge/.test(v1) && /Too few days to show an edge/.test(v1) && /18 trades/.test(v1) && /PF 0\.94/.test(v1), 'pattern-signals: a positive 12-day ORB total is not called an edge; n and the 197-day PF 0.94 are shown');
  ok(/no standalone edge/.test(v2) && /18 trades/.test(v2), 'pattern-signals: negative ORB verdict also shows n');
  const html = read('pattern-signals.html'), code = P.code;
  ok(/id="psEvidence"/.test(html) && /UNMEASURED/.test(html) && /n = 0/.test(html) && /1,200 trades/.test(html) && /4,608/.test(html) && /not an edge/.test(html), 'pattern-signals: research verdict banner with n (patterns n = 0; ORB 1,200 trades PF 0.94; Greek buys 4,608 trials)');
  ok(/PAPER · EDUCATIONAL/.test(html) && /Paper \/ educational — not advice/.test(html), 'pattern-signals: PAPER / educational shown at the top and kept at the bottom');
  ok(/\/js\/instrument-meta\.js/.test(html), 'pattern-signals: registry (instrument-meta.js) loaded for instLot');
  ok(/Agree \/100/.test(html) && !/<th>Conf<\/th>/.test(html), 'pattern-signals: column header is "Agree /100", not "Conf"');
  ok(!/Upstox/.test(html), 'pattern-signals: no retired-broker wording');
  ok(/if \(!r\.ok\) throw new Error\('HTTP ' \+ r\.status\)/.test(code) && /paintRef\('stale'/.test(code), 'pattern-signals: not-ok / failed read marks STALE and keeps the last good cards');
  ok(!/\bnav\{/.test(html), 'pattern-signals: dead private nav CSS removed (Part A)');
  common('pattern-signals.html'); preserved('pattern-signals.html');
}

console.log('\nui-three-pages: ' + pass + ' passed');
