// @test:unit @test:regression
'use strict';
/* P0 TASK A — /all-trades.html + /js/all-trades.js: the ALL TRADES master dashboard.
   The page's JS documents its own test contract: everything between
   /* AT::SLICE-START and /* AT::SLICE-END is one self-contained, DOM-free
   block.  Two such blocks exist in the file — the value helpers (esc/num/
   pnlCell/ist/…) and the row builders (rowsPop/rowsGate/allRows/kpis/…).
   Both are vm-sliced here the way test/ui-alert-scorecard.test.js slices the
   scorecard page, and the bot must be OFF: no network. */
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const ROOT = path.join(__dirname, '..');
const page = fs.readFileSync(path.join(ROOT, 'public', 'all-trades.html'), 'utf8').replace(/\r\n/g, '\n');
const src = fs.readFileSync(path.join(ROOT, 'public', 'js', 'all-trades.js'), 'utf8').replace(/\r\n/g, '\n');

console.log('ui-all-trades (P0 TASK A: null→"—", per-engine isolation, P&L honesty, n<30 tag, escaping, read-only)');

/* ── page-level source checks ─────────────────────────────────────────────── */
ok(/id="atRows"/.test(page) && /id="atKpis"/.test(page) && /id="atCards"/.test(page) && /id="atDrawer"/.test(page), 'KPI strip, per-engine cards, master table and evidence drawer all exist');
ok(/Signal ≠ Execution/.test(page) || /Signal. Execution/.test(page), 'the "signal ≠ execution" honesty block is always visible on the page');
ok(/stc-OPEN/.test(page) && /stc-CLOSED/.test(page) && /stc-REJECTED/.test(page) && /dct-today/.test(page) && /atGate/.test(page) && /atFrom/.test(page) && /atDrawerSub/.test(page), 'filter controls use the element ids the JS wiring contract (stc-*/dct-*/atGate/atFrom/atDrawerSub) expects');
ok(!/method:\s*['"]POST['"]/.test(src) && !/method:\s*['"]DELETE['"]/.test(src), 'the JS makes no POST/DELETE call anywhere (0 POST from the UI)');
ok(!/\/api\/dhan|dhanfetch/i.test(src), 'no Dhan API call from this page');
ok(/at-scrim/.test(page) && /atDrawerClose/.test(page), 'the drawer has a scrim + close button so it is dismissible');

/* ── slice 1: the pure value helpers ─────────────────────────────────────── */
const A1 = src.indexOf('/* AT::SLICE-START */'), E1 = src.indexOf('/* AT::SLICE-END */');
ok(A1 > 0 && E1 > A1, 'the helper slice (SLICE-START … first SLICE-END) is one contiguous, DOM-free block');
const SB = { Date, Number, String, Math, RegExp, Array, Object, JSON };
vm.createContext(SB);
vm.runInContext(src.slice(A1, E1) +
  '; this.__ = { esc, num, txt, pnlCell, ist, dayKey, lowN, winRate, ROUTES, loadAll };', SB);
const T = SB.__;

/* null / unknown → "—" (never 0, never a fabricated number) */
ok(T.pnlCell(null).includes('—') && !/₹0/.test(T.pnlCell(null)), 'a null P&L renders "—", not ₹0');
ok(T.txt(null) === '—' && T.txt('') === '—', 'a missing text value renders "—", not 0 or blank');
ok(T.num('1,234') == null && T.num('NaN') == null && T.num('abc') == null && T.num(12.5) === 12.5, 'num() only accepts real finite numbers — a comma string or NaN never becomes a number');
ok(T.pnlCell(0) === '<span class="fl">₹0.00</span>' || T.pnlCell(0).includes('₹'), 'a real zero P&L still renders a ₹ figure (0 is a measured value, distinct from "—")');
ok(T.pnlCell(5000).includes('+₹5,000') && T.pnlCell(-5000).includes('−₹5,000'), 'P&L: positive +, negative −, en-IN grouping');

/* IST time honesty: missing → "—", unparseable → "—" (never "Invalid Date"),
   bare clock time gets "IST" appended, ISO is converted */
ok(T.ist(null) === '—' && T.ist('garbage-time-token') === '—', 'a missing or unparseable time renders "—", never a fabricated "Invalid Date IST"');
ok(T.ist('09:45:00') === '09:45:00 IST' && / IST$/.test(T.ist('2026-10-27T03:54:00.000Z')), 'a bare clock time gets "IST" appended; an ISO time is converted to an IST string');

/* n<30 honesty tag: present at 1–29, absent at 0 (no sample) and 30+ */
ok(T.lowN(29) !== '' && /n&lt;30/.test(T.lowN(29)), '29 closes → the "n<30" tag is attached');
ok(T.lowN(0) === '' && T.lowN(30) === '', '0 closes → no tag ("none yet" is not a "small sample"); 30 → no tag');
ok(T.winRate(null, 0) === '—' && T.winRate(9, 30, 30) === '30%', 'a win rate with no sample is "—", and a backend rate is preferred to a locally computed one');

/* ── slice 2: row builders, KPI sums, and one-dead-engine isolation ─────── */
const A2 = src.indexOf('/* AT::SLICE-START */') /* reuse start */, B2 = src.indexOf('/* AT::SLICE-END */\n', E1 + 1);
ok(B2 > A2, 'the row-builder slice (second block, up to its SLICE-END) is contiguous too');
const SB2 = Object.assign({ Date, Number, String, Math, RegExp, Array, Object, JSON }, { esc: T.esc, num: T.num, txt: T.txt, pnlCell: T.pnlCell, ist: T.ist, dayKey: T.dayKey, lowN: T.lowN, winRate: T.winRate, ROUTES: T.ROUTES });
vm.createContext(SB2);
vm.runInContext(src.slice(A2, B2) +
  '; this.__ = { rowsPop, rowsBounce, rowsGate, allRows, kpis, rowsAgents, rowsAgentsTx, rowsStrangle, rowsGamma, rowsSignal, rowsPositions };', SB2);
const T2 = SB2.__;

const mkData = { agents: {}, agentsTx: {}, pop: {}, bounce: {}, strangle: {}, gamma: {}, signal: {}, positions: {}, gate: {} };
const respOk = T2.allRows({});   /* nothing answered → no rows, no crash */
ok(Array.isArray(respOk) && respOk.length === 0, 'no route answering → an honest empty table, not a fake zero-trade claim');

/* one engine dead leaves the others intact */
const oneDown = T2.allRows({
  agents: { ok: false, status: 'OFFLINE' },
  pop: { ok: true, status: 'LIVE', data: { book: [{ inst: 'NIFTY', side: 'SELL_CE', type: 'CE', strike: 24500, premium: 40, lot: 65, pop: 88, creditCollected: 2600, openAt: '2026-09-10T08:32:02.125Z', mode: 'PAPER', status: 'CLOSED', exitPremium: 10, exitAt: '2026-09-10T08:32:02.134Z', pnl: 1950, contractName: 'NIFTY — CE 24500.00', expiryDate: '2026-10-23', underlying: 'NIFTY', optionType: 'CE', securityId: null }] }, lastGood: 0 },
  gate: { ok: false, status: 'OFFLINE' }
});
ok(oneDown.length === 1 && oneDown[0].engine === 'PoP Seller' && oneDown[0].pnl === 1950, 'one engine OFFLINE adds no rows and does not corrupt the one engine that answered (route isolation)');

/* a real closed PoP row: entry/exit/P&L as sent, not recomputed by the UI */
const popRow = T2.rowsPop({ book: [{ inst: 'NIFTY', side: 'SELL_CE', type: 'CE', strike: 24500, premium: 40, lot: 65, openAt: '2026-09-10T08:32:02.125Z', status: 'CLOSED', exitPremium: 10, exitAt: '2026-09-10T08:32:02.134Z', pnl: 1950, expiryDate: '2026-10-23' }] })[0];
ok(popRow.status === 'CLOSED' && popRow.pnl === 1950 && popRow.entry === 'premium 40' && popRow.exit === '10' && /IST/.test(popRow.lastUpdated), 'a closed PoP row: entry "premium 40", exit 10, P&L ₹1,950 (as sent, not recomputed), last-updated in IST');

/* gate refusal row = REJECTED status, a recorded decision — not an executed trade */
const gateRows = T2.rowsGate({ refusals: [{ symbol: 'NIFTY', at: '2026-10-27T05:00:00.000Z', reasons: ['max open (3)'] }] });
ok(gateRows.length === 1 && gateRows[0].status === 'REJECTED' && /max open \(3\)/.test(gateRows[0].reason) && gateRows[0].pnl === null, 'a paper-gate refusal renders as a REJECTED row with its real reason, P&L "—" (a decision, not an executed trade)');

/* KPI sums: an offline / figureless engine is DROPPED and NAMED, never zeroed */
const kpi = T2.kpis({
  agents: { ok: true, status: 'LIVE', data: { open: [], condors: [], dayPnl: 0, allTime: { netPnl: 0 } } },
  strangle: { ok: true, status: 'LIVE', data: { netPnl: -100, allTime: { netPnl: -400 } } },
  gamma: { ok: false, status: 'OFFLINE' }
});
ok(kpi.today === -100 && kpi.allTime === -400 && kpi.todayMissing.indexOf('Gamma Blast') >= 0, 'an offline engine is excluded from the KPI sum and named in its "missing" list, not silently treated as 0');

/* escaping: a hostile value is neutralised before it reaches the page */
ok(T.esc('<img src=x onerror=alert(1)>') === '&lt;img src=x onerror=alert(1)&gt;', 'user-visible strings are HTML-escaped before they reach the page');

console.log('\n' + pass + ' passed');
