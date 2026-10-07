'use strict';
/* @test:unit — new module (02-10-2026): opt-watch, the 2940-contract Option Watchlist table. Contract tests. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const OW = require('../opt-watch.js');
console.log('opt-watch\n');

const mkIt = (x) => ({ past: null, ltp: null, prevClose: null, at: null, q: null, ...x });
const items = new Map([
  ['S:HDFCBANK', mkIt({ key: 'S:HDFCBANK', kind: 'STOCK', sym: 'HDFCBANK', list: '01 BANKNIFTY', ltp: 721.2, prevClose: 708.7, at: 1, q: { o: 708.4, h: 721.3, l: 707.1, v: 37389857, oi: null, atp: 716.52, bid: 721.1, ask: 721.2, ucl: 779.55, lcl: 637.85 } })],
  ['HDFCBANK|CE|720|2026-10-27', mkIt({ key: 'HDFCBANK|CE|720|2026-10-27', kind: 'CE', type: 'CE', strike: 720, expiry: '2026-10-27', sym: 'HDFCBANK', list: '01 BANKNIFTY', ltp: 20.3, prevClose: 16.6, q: { o: 17.4, h: 21, l: 13.8, v: 21631350, oi: 8625500, atp: 18.2, bid: 20.25, ask: 20.35 } })],
  ['HDFCBANK|PE|720|2026-10-27', mkIt({ key: 'HDFCBANK|PE|720|2026-10-27', kind: 'PE', type: 'PE', strike: 720, expiry: '2026-10-27', sym: 'HDFCBANK', list: '01 BANKNIFTY' })],
  ['TCS|CE|2080|2026-10-27', mkIt({ key: 'TCS|CE|2080|2026-10-27', kind: 'CE', type: 'CE', strike: 2080, expiry: '2026-10-27', sym: 'TCS', list: '03 NIFTY50 A', ltp: 50, prevClose: 55 })],
]);
const EX = { S: { day: '2026-10-05', items } };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ow-'));
const W = OW(null, { EX, dir, noTimer: true, now: () => Date.parse('2026-10-05T10:00:00+05:30') });

const v = W.view('01 BANKNIFTY');
const ce = v.rows.find((r) => r.key === 'HDFCBANK|CE|720|2026-10-27');
ok(v.source === 'live' && v.rows.length === 2 && v.rows.every((r) => r.kind !== 'STOCK'), 'a sector tab shows only its option contracts (live)');
ok(ce.name === 'HDFCBANK OCT 720 CE' && ce.chg === 3.7 && ce.chgPct === 22.29 && ce.bid === 20.25 && ce.oi === 8625500 && ce.avg === 18.2, 'row: name like the broker, change and change % from the previous close, bid/ask, OI, average price');
ok(ce.w52h === null && ce.ucl === null, 'values the feed does not give stay empty (never made up)');
const pe = v.rows.find((r) => r.type === 'PE'); ok(pe.ltp === null && pe.chg === null, 'a contract without a price yet shows empty cells');
ok(W.view('COMMON').rows.map((r) => r.key).join() === 'S:HDFCBANK' && W.view('ALL').rows.length === 3, 'COMMON = the stocks, ALL = every contract');
ok(v.lists.join() === '01 BANKNIFTY,03 NIFTY50 A' && v.counts.contracts === 3 && v.counts.priced === 3, 'list names and counts for the tabs');

/* 52-week file of NSE: parsed, used only for stocks */
const csv = '"Disclaimer"\n"Effective for 01-Oct-2026"\n"SYMBOL","SERIES","Adjusted_52_Week_High","52_Week_High_Date","Adjusted_52_Week_Low","52_Week_Low_DT"\n"HDFCBANK","EQ","    1020.50","x","    681.90","y"\n"ABC","BE","1","x","1","y"\n';
const m = W.parseW52(csv); ok(m.HDFCBANK[0] === 1020.5 && m.HDFCBANK[1] === 681.9 && !m.ABC, 'NSE 52-week file parsed (EQ series only)');
W.S.w52 = m; const st = W.view('COMMON').rows[0]; ok(st.w52h === 1020.5 && st.w52l === 681.9, '52 Wk High/Low filled for the stock rows');

/* closed market: the saved snapshot is served, labelled */
W.save(); ok(fs.existsSync(path.join(dir, 'last.json')), 'the table is saved while prices come in');
EX.S.items = new Map();
const c = W.view('01 BANKNIFTY'); ok(c.source === 'saved' && c.rows.length === 2 && /Market closed/.test(c.note), 'market shut: last saved prices shown with a note');
fs.writeFileSync(path.join(dir, 'last.json'), JSON.stringify({ day: '2026-10-01', savedAt: 1, basis: 'NSE bhavcopy', rows: [{ key: 'S:X', kind: 'STOCK', name: 'X', list: '01 A', ltp: 1 }] }));
ok(W.view('COMMON').source === 'bhavcopy' && /bhavcopy/.test(W.view('COMMON').note), 'the bhavcopy seed is labelled as closing prices, no bid/ask');
const src = fs.readFileSync(path.join(__dirname, '..', 'opt-watch.js'), 'utf8');
ok(!/placeOrder|place_order|\/orders/i.test(src), 'no order code (view only)');
console.log(`\n${n} assertions passed`);
