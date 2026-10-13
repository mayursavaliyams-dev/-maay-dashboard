/**
 * ui-contract-name — T173 (owner order 2026-10-13): every option contract is shown exactly like Dhan's
 * chart search, "AMBUJACEM 27 OCT 2026 CE 280.00". Run: node test/ui-contract-name.test.js
 *
 * @test:unit @test:regression
 *
 * 1. format cases through window.agContract (public/js/contract-name.js) — stock, index, epoch / ISO / text
 *    expiry (IST), strike decimals, contractName passthrough, missing expiry text, HTML chips, Copy text.
 * 2. parity: ui-kit.js carries the same block (UIKit.formatContract) — the two copies cannot drift.
 * 3. static guard: no short-form contract concatenation ("24850 CE", `${strike}${type}`, 'ATM CE') left in
 *    public/*.html or public/js/** (retired pages per OLD-PAGES.md and comments excluded). A line that is a
 *    LABEL, not a contract (a column header "ATM CE premium", a URL query, a dedupe key) carries the marker
 *    `contract-ok` with its reason on the same line.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const eq = (a, b, m) => { assert.strictEqual(a, b, m + ' — got ' + JSON.stringify(a)); console.log('  ✓ ' + m); pass++; };
const PUB = path.join(__dirname, '..', 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

console.log('ui-contract-name (T173 Dhan-style contract names)');

// ── 1. the formatter ────────────────────────────────────────────────────────
const src = read('js/contract-name.js'), kit = read('js/ui-kit.js');
const ctx = {}; ctx.window = ctx; vm.createContext(ctx); vm.runInContext(src, ctx, { filename: 'contract-name.js' });
const C = ctx.agContract;
ok(typeof C === 'function' && typeof C.text === 'function' && typeof C.html === 'function' && typeof C.copy === 'function', 'window.agContract(), .text, .html, .copy exist (standalone, no ui-kit needed)');

eq(C.text({ symbol: 'AMBUJACEM', expiry: '2026-10-27', optionType: 'CE', strike: 280 }), 'AMBUJACEM 27 OCT 2026 CE 280.00', 'stock: the owner example, strike 280 → 280.00');
eq(C.text({ underlying: 'NIFTY', expiry: '2026-10-28', type: 'CE', strike: 24850 }), 'NIFTY 28 OCT 2026 CE 24850.00', 'index: NIFTY 28 OCT 2026 CE 24850.00 (no thousands comma)');
eq(C.text({ symbol: 'nifty', expiry: '2026-10-28', type: 'PE', strike: '24850.5' }), 'NIFTY 28 OCT 2026 PE 24850.50', 'symbol upper-cased, string strike, exactly 2 decimals');
eq(C.text({ sym: 'TCS', expiry: '2026-11-05', type: 'PE', strike: 3100 }), 'TCS 05 NOV 2026 PE 3100.00', 'DD is two digits (05)');
eq(C.text({ symbol: 'SBIN', expiry: Date.UTC(2026, 9, 26, 18, 30), side: 'CE', strike: 800 }), 'SBIN 27 OCT 2026 CE 800.00', 'epoch ms read as the IST date (26 Oct 18:30 UTC = 27 Oct IST)');
eq(C.text({ symbol: 'SBIN', expiry: Date.UTC(2026, 9, 27, 10) / 1000, side: 'CE', strike: 800 }), 'SBIN 27 OCT 2026 CE 800.00', 'epoch seconds');
eq(C.text({ symbol: 'SBIN', expiry: '2026-10-26T18:30:00.000Z', type: 'CE', strike: 800 }), 'SBIN 27 OCT 2026 CE 800.00', 'ISO with Z → IST calendar date');
eq(C.text({ symbol: 'SBIN', expiry: '2026-10-27T15:30:00+05:30', type: 'CE', strike: 800 }), 'SBIN 27 OCT 2026 CE 800.00', 'ISO with +05:30');
eq(C.text({ symbol: 'SBIN', expiry: '27-Oct-2026', type: 'CE', strike: 800 }), 'SBIN 27 OCT 2026 CE 800.00', 'text expiry 27-Oct-2026');
eq(C.text({ symbol: 'SBIN', expiry: '27 OCT 2026', type: 'CE', strike: 800 }), 'SBIN 27 OCT 2026 CE 800.00', 'text expiry 27 OCT 2026');
eq(C.text({ symbol: 'SBIN', expiry: '27OCT26', type: 'CE', strike: 800 }), 'SBIN 27 OCT 2026 CE 800.00', 'text expiry 27OCT26');
eq(C.text({ symbol: 'SBIN', expiry: '20261027', type: 'CE', strike: 800 }), 'SBIN 27 OCT 2026 CE 800.00', 'compact 20261027');
eq(C.text({ symbol: 'SBIN', expiry: '27-10-2026', type: 'CE', strike: 800 }), 'SBIN 27 OCT 2026 CE 800.00', 'Indian DD-MM-YYYY');
eq(C.text(['RELIANCE', '2026-10-27', 'BUY_CE', 1400]), 'RELIANCE 27 OCT 2026 CE 1400.00', 'parts array [symbol, expiry, type, strike]; BUY_CE → CE');
eq(C.text({ symbol: 'RELIANCE', expiry: '2026-10-27', type: 'PUT', strike: 1400 }), 'RELIANCE 27 OCT 2026 PE 1400.00', 'PUT → PE');
eq(C.text({ contractName: 'AMBUJACEM 27 OCT 2026 CE 280.00', symbol: 'X', strike: 1 }), 'AMBUJACEM 27 OCT 2026 CE 280.00', 'contractName is used verbatim (fields ignored)');
eq(C.text({ contractName: 'Something S1 sent' }), 'Something S1 sent', 'a non-canonical contractName is still verbatim');
eq(C.text({ symbol: 'TCS', type: 'PE', strike: 3100 }), 'TCS PE 3100.00 — (expiry unknown)', 'missing expiry → "— (expiry unknown)", never an invented date');
eq(C.text({ symbol: 'TCS', expiry: 'next week', type: 'PE', strike: 3100 }), 'TCS PE 3100.00 — (expiry unknown)', 'unparseable expiry → unknown, not guessed');
eq(C.text({ symbol: 'TCS', expiry: '2026-02-30', type: 'PE', strike: 3100 }), 'TCS PE 3100.00 — (expiry unknown)', 'impossible date 30 Feb → unknown');
eq(C.text({ symbol: 'TCS', expiry: '2026-10-27', type: 'CE' }), 'TCS 27 OCT 2026 CE — (strike unknown)', 'missing strike → "— (strike unknown)"');
eq(C.text({ symbol: 'TCS', expiry: '2026-10-27', type: 'CE', strike: 0 }), 'TCS 27 OCT 2026 CE — (strike unknown)', 'strike 0 is not a strike');
eq(C.text({ symbol: 'TCS' }), 'TCS — (expiry unknown, CE/PE unknown, strike unknown)', 'only the symbol known');

const r = C({ symbol: 'AMBUJACEM', expiry: '2026-10-27', optionType: 'CE', strike: 280 }, { tag: 'ATM' });
ok(/class="ag-ctr-cp ce">CE</.test(r.html) && /<b class="ag-ctr-k">280\.00<\/b>/.test(r.html), 'HTML: CE chip (green class ce) + bold strike');
ok(/class="ag-ctr-cp pe">PE</.test(C.html({ symbol: 'A', expiry: '2026-10-27', type: 'PE', strike: 1 })), 'HTML: PE chip (red class pe)');
ok(/<button type="button" class="ag-ctr-copy" aria-label="Copy contract name"[^>]*data-copy="AMBUJACEM 27 OCT 2026 CE 280\.00"><\/button>/.test(r.html), 'Copy button: a real <button> (keyboard), aria-label "Copy contract name", copies the exact text');
ok(/<span class="ag-ctr-tag">ATM<\/span>/.test(r.html) && !/ATM/.test(r.text) && r.html.indexOf('ag-ctr-tag') > r.html.indexOf('</span>'), 'ATM is a small tag AFTER the name and never part of the copied text');
const plain = r.html.replace(/<span class="ag-ctr-tag">[^<]*<\/span>/, '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
eq(plain.trim(), 'AMBUJACEM 27 OCT 2026 CE 280.00', 'the HTML text content (what CSV / filter read) equals the copy text — the Copy button has no text node');
ok(C.html({ symbol: 'A', expiry: '2026-10-27', type: 'PE', strike: 1 }, { copy: false }).indexOf('ag-ctr-copy') < 0, 'opts.copy=false leaves the button out (for a name inside a link)');
ok(/class="ag-ctr-cp ce">CE/.test(C.html({ contractName: 'AMBUJACEM 27 OCT 2026 CE 280.00' })), 'a canonical contractName still gets the chips');
ok(/&lt;b&gt;/.test(C.html({ contractName: '<b>x' })), 'a verbatim name is HTML-escaped');
ok(/class="ag-ctr-miss">— \(expiry unknown\)/.test(C.html({ symbol: 'TCS', type: 'PE', strike: 3100 })), 'HTML: the missing part is shown, amber');
eq(r.complete, true, 'complete=true when every part is known');
eq(C({ symbol: 'TCS', type: 'PE', strike: 3100 }).complete, false, 'complete=false when the expiry is missing');
// T186: S1's live hook (docs/252, live 17:05) writes "<U> — CE 24850.00" when a route has no Dhan expiry
{
  const NE = { contractName: 'NIFTY — CE 24850.00', underlying: 'NIFTY', optionType: 'CE', strike: 24850, contractNameSource: 'fields' };
  const r = C(NE);
  eq(r.text, 'NIFTY — CE 24850.00', 'T186: S1 no-expiry name kept verbatim as text / copy');
  eq(r.complete, false, 'T186: a no-expiry name is NOT complete');
  ok(/class="ag-ctr-cp ce">CE</.test(r.html) && /<b class="ag-ctr-k">24850\.00<\/b>/.test(r.html) && /ag-ctr-miss">\(expiry unknown\)</.test(r.html), 'T186: CE chip + bold strike + "(expiry unknown)" — the gap is said, never filled');
  ok(/data-copy="NIFTY — CE 24850\.00"/.test(r.html) && !/data-copy="[^"]*expiry unknown/.test(r.html), 'T186: Copy / Broker copy S1\'s text, not the "(expiry unknown)" note');
  ok(/class="ag-ctr-cp pe">PE</.test(C.html({ contractName: 'BANK NIFTY — PE 51200.00' })), 'T186: PE chip; a symbol with a space still parses');
  ok(!/<img/.test(C.html({ contractName: '<img src=x> — CE 100.00' })), 'T186: the symbol part is escaped');
  eq(C({ contractName: 'Something S1 sent' }).complete, true, 'other non-canonical names keep the old rule (unchanged)');
  eq(C({ contractName: 'NIFTY 28 OCT 2026 CE 24850.00' }).complete, true, 'canonical name still complete');
}
eq(C.parseExpiry('junk'), null, 'parseExpiry(junk) → null');
ok(/font-variant-numeric:tabular-nums/.test(C.css) && /overflow-wrap:anywhere/.test(C.css) && !/text-overflow|nowrap;overflow:hidden/.test(C.css), 'CSS: tabular numbers, wraps, never ellipsis-cut');
ok(/var\(--green-dim/.test(C.css) && /var\(--red-dim/.test(C.css) && /var\(--text/.test(C.css), 'CSS uses tokens.css colours (dark + light themes)');
ok(/navigator\.clipboard/.test(src) && /execCommand\('copy'\)/.test(src) && /catchT\('contract\.copy/.test(src) && /UIKit\.toast\(\{ title: okCopy \? 'Copied'/.test(src), 'copy: clipboard API, agCatch + hidden-textarea fallback, toast "Copied"');
ok(!/catch \(e\) \{\s*\}/.test(src), 'no silent catch in contract-name.js');

// ── 2. parity with ui-kit.js ────────────────────────────────────────────────
const blk = (s) => { const a = s.indexOf('/* T173-CONTRACT-BEGIN'), b = s.indexOf('/* T173-CONTRACT-END */'); return a < 0 || b < 0 ? null : s.slice(a, b).split('\n').map((l) => l.trim()).join('\n'); };
ok(blk(src) && blk(src) === blk(kit), 'ui-kit.js carries the identical formatter block');
ok(/formatContract: function \(input, opts\) \{ return window\.agContract\(input, opts\); \}/.test(kit), 'UIKit.formatContract is exposed');

// ── 3. static guard: short forms are gone ───────────────────────────────────
const RETIRED = /^(health-dashboard|chart|charts4|signals4|command|command-pro|freechart|login)\.html$/;
const PATS = [
  /strike\w*\)?\s*\+\s*['"`]\s?(CE|PE)\b/i,                                       // strike + 'CE'
  /\$\{[^}]*strike[^}]*\}\s?(CE|PE)\b/i,                                          // `${strike} CE`
  /strike\w*\)?\s*\+\s*['"]\s+['"]\s*\+\s*[\w.]*\.?(type|side|optionType|optType|ot|opt|cp)\b/i,   // strike + ' ' + r.type
  /\$\{[^}]*strike[^}]*\}\s?\$\{[^}]*\b(type|side|optionType|optType|ot|cp)\}/i,  // `${r.strike} ${r.type}`
  /strike\w*\s*\+\s*[\w.]*\.(type|optionType|optType)\b/i,                         // strike + r.type
  /['"`>](ATM|OTM\s?\d?|ITM\s?\d?)\s(CE|PE)\b/,                                    // 'ATM CE'
];
const files = fs.readdirSync(PUB).filter((f) => f.endsWith('.html') && !RETIRED.test(f))
  .concat(fs.readdirSync(path.join(PUB, 'js')).filter((f) => f.endsWith('.js')).map((f) => 'js/' + f));
const hits = [];
for (const f of files) read(f).split(/\r?\n/).forEach((l, i) => {
  const t = l.trim();
  if (/^(\/\/|\*|\/\*|<!--)/.test(t) || /contract-ok/.test(l)) return;
  if (PATS.some((p) => p.test(l))) hits.push(f + ':' + (i + 1) + ': ' + t.slice(0, 140));
});
ok(hits.length === 0, `no short-form contract concatenation left in ${files.length} files${hits.length ? ' — ' + hits.length + ' left:\n    ' + hits.join('\n    ') : ''}`);
const marked = files.reduce((n, f) => n + (read(f).match(/contract-ok/g) || []).length, 0);
ok(marked <= 40, `contract-ok label markers stay rare (${marked} ≤ 40)`);

// ── 4. every page that calls agContract can reach it before its inline script runs ──
const users = fs.readdirSync(PUB).filter((f) => f.endsWith('.html') && !RETIRED.test(f) && /agContract|formatContract/.test(read(f)));
const late = users.filter((f) => { const h = read(f), s = h.search(/<script[^>]*src="\/js\/contract-name\.js/), u = h.search(/agContract|formatContract/); return s < 0 || s > u; });
ok(users.length >= 15 && late.length === 0, `${users.length} pages use agContract and each loads /js/contract-name.js first${late.length ? ' — late/missing: ' + late.join(', ') : ''}`);
const jsUsers = fs.readdirSync(path.join(PUB, 'js')).filter((f) => f.endsWith('.js') && f !== 'contract-name.js' && f !== 'ui-kit.js' && /agContract/.test(read('js/' + f)));
const unguarded = jsUsers.filter((f) => !/window\.agContract \?|if \(window\.agContract\)|window\.agContract &&/.test(read('js/' + f)));
ok(unguarded.length === 0, `shared scripts that use agContract guard for it (${jsUsers.join(', ') || 'none'})${unguarded.length ? ' — unguarded: ' + unguarded.join(', ') : ''}`);

console.log(`\n${pass} assertions passed`);
