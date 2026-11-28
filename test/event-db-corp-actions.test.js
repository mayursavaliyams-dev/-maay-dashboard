'use strict';
// @test:unit @test:regression
/* event-db/corp-actions.js — NSE cases ported from tej-bazaar tests/test_actions_parse.py + test_actions_factors.py (MIT).
   BSE-only and polars cases are not ported. 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const C = require('../event-db/corp-actions');

const { classify, extractDetails, dividendCash, parseNseRecord, computeFactor, needsPrevClose } = C;
const approx = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

test('classifier', () => {
  for (const [t, k] of [
    ['Face Value Split (Sub-Division) - From Rs10/-', 'split'], ['Stock  Split From Rs.10/- to Rs.1/-', 'split'], ['Consolidation of Shares', 'split'], ['Share Consolidation', 'split'],
    ['Resolution Plan -Suspension', 'other'], ['Bonus 1:1', 'bonus'], ['Bonus issue 3:1', 'bonus'],
    ['Rights 6:179 @ Premium Rs 1810/-', 'rights'], ['Right Issue of Equity Shares', 'rights'],
    ['Interim Dividend - Rs 12 Per Share', 'dividend'], ['Final Dividend - Rs. - 0.4400', 'dividend'], ['Income Distribution (InvIT)', 'dividend'],
    ['Buy Back', 'buyback'], ['Buy Back of Shares', 'buyback'], ['Demerger', 'demerger'], ['Spin Off', 'demerger'],
    ['Annual General Meeting', 'agm'], ['E.G.M.', 'agm'], ['Extra Ordinary General Meeting', 'agm'],
    ['Annual General Meeting/Dividend', 'dividend'], ['Some Random Subject Text', 'other'],
  ]) assert.strictEqual(classify(t), k, t);
});

const rec = (subject, extra = {}) => ({ symbol: 'X', series: 'EQ', isin: 'INE001A01011', subject, exDate: '31-May-2018', ...extra });

test('NSE record parser', () => {
  assert.deepStrictEqual(parseNseRecord({ symbol: '83GS2040', series: 'GS', subject: 'Interest Payment', exDate: '01-Jan-2024', recDate: '01-Jan-2024', comp: 'GOVT OF INDIA', isin: 'IN0020100031' }), []);
  const [a] = parseNseRecord({ symbol: 'HCLTECH', series: 'EQ', isin: 'INE860A01027', comp: 'HCL Technologies Limited', faceVal: '2', subject: 'Interim Dividend - Rs 12 Per Share', exDate: '19-Jan-2024', recDate: '20-Jan-2024' });
  assert.deepStrictEqual([a.exchange, a.type, a.cash, a.symbol, a.isin, a.exDate, a.recordDate], ['NSE', 'dividend', 12, 'HCLTECH', 'INE860A01027', '2024-01-19', '2024-01-20']);
  assert.strictEqual(parseNseRecord(rec('Interim Dividend - Re 0.01 Per Share'))[0].cash, 0.01);
  const b = parseNseRecord(rec('Bonus 3:1'))[0]; assert.deepStrictEqual([b.type, b.ratioNum, b.ratioDen], ['bonus', 3, 1]);
  const s = parseNseRecord(rec('Face Value Split (Sub-Division) - From Rs10/- Per Share To Re 1/- Per Share'))[0]; assert.deepStrictEqual([s.type, s.fvFrom, s.fvTo], ['split', 10, 1]);
  const r = parseNseRecord(rec('Rights 6:179 @ Premium Rs 1810/-'))[0]; assert.deepStrictEqual([r.type, r.ratioNum, r.ratioDen], ['rights', 6, 179]);
  const bb = parseNseRecord(rec('Buy Back'))[0]; assert.deepStrictEqual([bb.type, bb.cash, bb.ratioNum], ['buyback', null, null]);
  const ag = parseNseRecord(rec('Annual General Meeting', { recDate: '-' }))[0]; assert.deepStrictEqual([ag.type, ag.recordDate], ['agm', null]);
  assert.deepStrictEqual(parseNseRecord({ symbol: 'X', series: 'EQ', subject: 'Bonus 1:1', exDate: '', recDate: '' }), []);
});

test('dividend cash: sums, totals, par notes', () => {
  for (const [t, c] of [
    ['Dividend - Rs 28 Per Share', 28], ['Interim Dividend - Rs 9 Per Share Special Dividend - Rs 18 Per Share', 27],
    ['Final Dividend Rs.4/- Per Share And Special Dividend Rs.10/- Per Share', 14], ['Interim Dividend - Rs 25 Per Sh/Dividend - Rs 65 Per Share', 90],
    ['Annual General Meeting/Final Dividend Re 0.20/- Per Share + Special Dividend Re 0.20/- Per Share', 0.4],
    ['Distribution - Interest Payment Rs 2.72 Per Unit/ Principle Re 0.28 Per Unit', 3],
    ['Dividend - Rs 2.83 Per Unit/Interest Amount - Rs 0.65 Per Unit/Repayment Of Spv Debt - Rs 1.85 Per Unit', 5.33],
    ['Distribution - Rs 2.230 Per Unit Comprises Of Interest - Re 0.642 Per Unit / Dividend - Rs 1.299 Per Unit', 2.23],
    ['Distribution - Rs 12.71 Per Unit Consisting Of Rs 11.22 Per Unit Taxable Dividend & Rs 1.38 Per Unit Exempt', 12.71],
    ['Annual General Meeting/ Dividend Rs. 2.50/- Per Equity Share Of Rs.10/- Each', 2.5], ['Dividend Rs 3 Per Share on face value of Rs 2', 3],
    ['Annual General Meeting', null],
  ]) assert.strictEqual(dividendCash(t), c, t);
});

const CASH_SHAPES = [
  ['Interim Dividend Of Re.1/- Per Share (10)% For The Financial Year 2013-2014', 1.0], ['Interim Dividend Rs 6/- Per Share 9purpose Revised)', 6.0],
  ['Dividend - Rs Per 0.09 Unit/Interest Payment - Rs 3.88 Per Unit/Return On Capital - Rs 2 Per Unit/Interest On Fixed Deposit - Rs 0.03 Per Unit', 6.0],
  ['Interim Dividend - Rs Per 0.50 Share', 0.5],
  ['Distribution - Rs 3.649 Per Unit Consists Of Interest- Rs 1.8475 Per Unit/Dividend - Re 0.9003 Per Unit/ Dividend For Apr 01 To Apr 15, 2025 - Re 0.6669 /Return Of Capital Re 0.2343 Per Unit', 3.649],
  ['Interim Dividend 3 Per Share', 3.0], ['Aannual General Meeting/Dividend - 1.40 Per Share', 1.4], ['Distribution - 4.8376 Per Unit', 4.8376],
  ['Annual General Meeting/Dividend Rs:- 5.50 Per Share', 5.5], ['Annual General Meeting/Dividend - R E 1 Per Share', 1.0],
  ['Annual General Meeting /Dividend - 1 Rs Per Share', 1.0], ['Interim Dividend - S 5/- Per Share (Purpose Revised)', 5.0],
  ['Annual General Meeting/Dividend 12.50/-+Special Dividend 0.50/- Per Share', 13.0],
  ['Distribution - 3.04316 Consisting Of Interest Rs 3.04013 Per Unit / Other Income - Rs 0.00303', 3.04316],
  ['Dividend - Rs 106 Per Share Special Dividend 243 Per Share', 349.0], ['Annual General Meeting / Dividend - Final Re 1 + Special 0.50 Per Share', 1.5],
  ['Dividend - Rs 2.54 Per Unit/Interest Amount - Rs 1.14 Per Unit/ Proceeds - 1.98 Per Unit', 5.66],
  ['Dividend - Rs 0.06 Per Unit/Interest Amount - Rs 2.45 Per Unit/Repayment Of Spv Debt - Rs 2.56 Per Unit/Fd And Income Tax Refund- 0.03', 5.1],
  ['Annual General Meeting/Dividend - Re 0..30 Per Share', 0.3], ['Annual General Meeting/Dividend - Rs 62..50/- Per Share', 62.5],
  ['Dividend - Rs 0 .70 Per Share', 0.7], ['Annual General Meeting/Dividend - Rs.0125 Per Share', 0.125],
  ['Interim Dividend - Rs 09 Per Share / Special Dividend - Rs 13 Per Share', 22.0],
  ['Annual General Meeting And Dividend Rs.50/- Per Share (Special Dividend Rs.25/- Per Share And Final Dividend Rs.25/- Per Share)', 50.0],
  ['Dividend-Rs.8.50 Per Share (Including Special Dividend Of Rs.2/- Per Share).', 8.5],
  ['Distribution - Re 0.45 Per Unitconsisiting Of Interest - Re 0.13 Per Unit / Return On Capital - Re 0.32 Per Unit', 0.45],
  ['Distritbution - Rs 2.98 Per Unit Comprising Of Rs 1.84 Per Unit In The Form Dividend & Re 0.85 Per Unit In The Form Of Interest & Re 0.29 Per Unit In The Form Of Repayment Of Loan', 2.98],
  ['Interim Dividend @ 12% On Equity Shares.', null], ['Agm And Final Dividend Of Rs 1.25 Per Share (12.5%)', 1.25],
  ['Distribution Rs 3 Per Unit For The First Quarter Of Fy 2018-19(Purpose Revised)', 3.0], ['3rd Interim Dividend Re 0.40 Per Share', 0.4],
  // guards
  ['Annual General Meeting / Dividend 2024/25 - Rs 5 Per Share', 5.0], ['Dividend 12/07/2025 - Rs 5 Per Share', 5.0], ['Interim Dividend 1/2% On Equity Shares', null],
  ['Dividend Rs 1 Per Share Of Rs:- 10 Each', 1.0], ['Dividend Rs 1 Per Share Of R E 10 Each', 1.0], ['Dividend (Rs 2 Per Share And Special Dividend Rs 2 Per Share)', 4.0],
  ['Dividend Rs 0.25 Per Share (Special Dividend Rs 0.249 Per Share)', 0.499], ['Dividend (Rs 50 Per Share (Special Dividend Rs 25 And Final Dividend Rs 25))', 50.0],
  ['Dividend Re 0.3 (Special Dividend Re 0.1 And Final Dividend Re 0.2)', 0.3], ['Dividend 50 Per Cent', null], ['Interim Dividend 25 percent On Equity Shares', null],
  ['Final Dividend 40 Per-Cent', null], ['Interim Dividend 2026', null], ['Final Dividend 2025 / Special Dividend Rs 5 Per Share', 5.0], ['Interim Dividend Rs 2026', 2026.0],
  // marker glued to the word before
  ['DividendRs.5/- Per Share', 5.0], ['Dividend OfRs.5 Per Share', 5.0], ['Final DividendRs 2.50', 2.5], ['Interim DividendRe.1/- Per Share', 1.0], ['Dividend Rs 2 Per ShareRs 3', 5.0],
];
test(`dividend cash shapes (${CASH_SHAPES.length} real feed lines)`, () => { for (const [t, c] of CASH_SHAPES) assert.strictEqual(dividendCash(t), c, t); });

const PAYOUT_SHAPES = [
  ['Int Div-Rs.2/- Per Share', 2.0], ['2nd Int Div-Rs.4/- Pr Shrpurpose Revised', 4.0], ['Int Div- 2 Per Share (Purpose Revised)', 2.0], ['Agm/Div-Rs.3.50 Per Share', 3.5],
  ['Annual General Meeting/Fin.Div.Re.0.60 Per Share', 0.6], ['Annual General Meeting / Div Of Re. 1/- Per Equity Share', 1.0], ['Div-Fin Rs.12.5+Int Rs.9 Purpose Revised', 21.5],
  ['Agm/Spl Div- Rs.5/- Div-7.5/-', 12.5], ['Agm/Div-Rs.2/Rh2:9@Prm215', 2.0], ['Interim Div. Of Re. 0.70/- Per Equity Share Re.1/- Each', 0.7], ['Annual General Meeting/Div.@1.20 Per Share', 1.2],
  ['Interim Dividned - Rs 135 Per Share', 135.0], ['Interim Divdend - Rs 7.60 Per Share', 7.6], ['Interim Divided - Rs 2.35/- Per Share (Purpose Revised)', 2.35], ['Interim Dividen Rs 5 Per Share', 5.0],
  ['Aanual General Meeting/ Diviednd Rs 0.50 Per Share', 0.5], ['Annual General Meeting / Dividiend - Rs 3/- Per Share', 3.0], ['Annual General Meeting / Divividend - Rs 2/- Per Share', 2.0],
  ['Annual General Meeting/Divdiend Of Rs.3.50 Per Share', 3.5], ['Annual General Meeing/Ividend - Rs 6 Per Share', 6.0], ['Interim Divdend', null],
  ['Distributn - Rs 3.13984 Per Unit Consist Of Rs 3.13797 Per Unit As Interest / Re 0.00187 Per Unit As Other Income', 3.13984],
  ['Annual General Meeting- Re 0.85 Per Share (Purpose Revised)', 0.85], ['Interest Amount - Rs 1.20 Per Unit/ Return On Capital - Rs 1.40 Per Unit', 2.6],
  ['Interest And Principal Repayment - Rs 5.60 Per Unit', 5.6], ['Nterest Amount- Rs 3.0556/Return Of Capital- Rs 0.2444', 3.3],
  ['Return On Capital - Re 1 Per Unit/ Interest Amount - Rs 1.20 Per Unit', 2.2], ['Interest - Rs 0.60 Per Unit', 0.6],
];
test(`payouts without the word dividend are dividends (${PAYOUT_SHAPES.length})`, () => {
  for (const [t, c] of PAYOUT_SHAPES) { assert.strictEqual(classify(t), 'dividend', t); assert.strictEqual(extractDetails('dividend', t)[2], c, t); }
  assert.strictEqual(extractDetails('dividend', 'Dividend Per Share Rs 5 Each')[2], 5.0);
  assert.strictEqual(extractDetails('dividend', 'Dividend Per Share Rs 5 Each / Special Dividend Rs 2 Per Share')[2], 7.0);
  assert.strictEqual(classify('Annual General Meeting / Final Dividend Rs.36.50/- Per Equity Share'), 'dividend');
  assert.strictEqual(extractDetails('dividend', 'Annual General Meeting / Final Dividend Rs.36.50/- Per Equity Share')[2], 36.5);
});

test('lines that are not payouts keep their type', () => {
  for (const [t, k] of [
    ['Interest Payment', 'other'], ['InvIT - Return of Capital', 'other'], ['Capital Reduction -  From Rs 10/- To Rs 4/- Per Share', 'other'],
    ['4 Ccps (2 Series A Ccps And 2 Series B Ccps) Issued @ Premium Of Rs 540 Per Ccps For 9 Eq Shares', 'other'], ['Annual General Meeting', 'agm'],
    ['Annual General Meeting / Capital Reduction Rs 10 To Rs 4 Per Share', 'agm'], ['Capital Reduction - From Rs 10 To Rs 4 Per Share / Repayment Of Rs 6 Per Share', 'other'],
    ['Reduction Of Capital - Repayment Of Rs 6 Per Share', 'other'], ['Scheme Of Arrangement - Repayment Of Capital Rs 5 Per Share', 'other'],
    ['Buy Back - Principal Repayment Rs 100 Per Share', 'buyback'], ['Demerger - Repayment Of Capital Rs 5 Per Share', 'demerger'],
    ['Face Value Split (Sub-Division) - From Rs 10/- Per Share To Re 1/- Per Share', 'split'], ['Equity Shares Sub-Divided Into Shares Of Rs 2 Each', 'other'],
  ]) assert.strictEqual(classify(t), k, t);
});

test('split shapes all carry a ratio; bonus+split rows keep both', () => {
  for (const [t, f, to] of [
    ['Fv Splt Frm Rs 10 To Rs 2', 10, 2], ['Fv Split Rs.10 To Rs.1', 10, 1], ['Fv Splt Frm Rs 10 To Re 1', 10, 1], ['Face Value Split Rs 10 To Rs 5', 10, 5],
    ['Fv Split Rs.10 To Re.1', 10, 1], ['Fv Split Rs.10/- To Rs.2/-', 10, 2], ['Fv Spl-Rs10tore1/Div-3', 10, 1], ['Face Value Split Rs.10/- To Rs.1/-', 10, 1],
    ['Face Value Split(Sub-Division) - From Rs 10/- Per Share To Rs 2/- Per Share', 10, 2], ['Face Valus Split (Sub-Division) - From Rs 10/- Per To Rs 2/- Per Share', 10, 2],
    ['Bonus 1:1 / Face Value Split From 10/- To Face Value 2/-', 10, 2], ['Consolidation of Shares From Re 1 To Rs 10', 1, 10],
    ['Consolidation Of Equity Shares From Re 1 Per Share To Rs 10 Per Share', 1, 10],
  ]) { assert.strictEqual(classify(t), 'split', t); const d = extractDetails('split', t); assert.deepStrictEqual([d[3], d[4]], [f, to], t); }
  for (const t of ['Bonus 1:1 And Face Value Split Rs.10/- To Rs.5/-', 'Bon 1:1/Fv Spl Rs.10tors.5']) {
    assert.strictEqual(classify(t), 'split'); const d = extractDetails('split', t); assert.deepStrictEqual([d[0], d[1], d[3], d[4]], [1, 1, 10, 5], t);
  }
  for (const [t, n, dd, f, to] of [['Bonus - 1:1 And Face Value Split From Rs. 10 To Rs. 2', 1, 1, 10, 2], ['Fv Spl-Rs10tors5/Bon-2:1', 2, 1, 10, 5], ['Bonus 1:1 / Face Value Split From 10/- To Face Value 2/-', 1, 1, 10, 2]]) {
    assert.strictEqual(classify(t), 'split'); const d = extractDetails('split', t); assert.deepStrictEqual([d[0], d[1], d[3], d[4]], [n, dd, f, to], t);
  }
});

test('bonus shapes; never another action or instrument ratio', () => {
  for (const [t, n, d] of [['Bonus - 3:1', 3, 1], ['Bonus- 1:2', 1, 2], ['Bonus Shares In The Ratio Of 1:1', 1, 1], ['Annual General Meeting / Dividend - Rs 3/- Per Share / Bonus - 1:2', 1, 2]]) {
    assert.strictEqual(classify(t), 'bonus', t); assert.deepStrictEqual(extractDetails('bonus', t).slice(0, 2), [n, d], t);
  }
  for (const t of ['Bonus And Rights 1:2', 'Bonus Not Declared; Rights 1:2', 'Bonus 1:2 / Interest On Debentures']) assert.deepStrictEqual(extractDetails('bonus', t).slice(0, 2), [null, null], t);
  for (const t of ['Scheme Of Arrangement - Bonus Ncrps 4:1', 'Bonus Ncrps 1:116', 'Scheme Of Arrangement - Bonus Debentures 6:1', 'Sch Of Agmt- Bonus Deb1:1',
    'Scheme Of Arangement- Bonus - 1 Debenture For 1 Equity Share Held', 'Annual General Meeting/Dividend Rs.3/- Per Share/Scheme Of Arrangement - Bonus Debentures 1:1 (Purpose Revised)',
    'Bonus Preference Shares 21:1', 'Bonus 1 Dvr : 10 Eq Share', 'Bonus Shares In The Ratio Of 1:1 (NCRPS)', 'Bonus - 1:10 Differential Voting Rights Shares', 'NCRPS Bonus - 4:1',
    'Issue Of Debentures As Bonus - 6:1']) assert.deepStrictEqual(extractDetails(classify(t), t).slice(0, 2), [null, null], t);
});

const rowOf = (a) => a.type + (a.ratioNum != null ? ` ${a.ratioNum}:${a.ratioDen}` : '') + (a.fvFrom != null ? ` ${a.fvFrom}->${a.fvTo}` : '');
const TWO = [
  ['Bonus 1:1 /Dividend- Rs 29 Per Share', 'bonus 1:1', 29.0], ['Annual General Meeting/ Dividend - Rs 29.50/- Per Share And Bonus 1:1', 'bonus 1:1', 29.5],
  ['Annual General Meeting/Dividend - Rs 2.50 Per Share/Bonus 1:10 (Revised)', 'bonus 1:10', 2.5], ['Bonus 1:2/ Dividend - Rs 1.10 Per Share', 'bonus 1:2', 1.1],
  ['Bonus 2:3 And Final Dividend Rs.6/- Per Share', 'bonus 2:3', 6.0], ['Dividend Rs 2.50/- Per Share / Bonus 1 : 4', 'bonus 1:4', 2.5],
  ['Final Dividend Rs.7.50 Per Share And Special Dividend Rs.7.50 Per Share/Bonus 1:1 (Purpose Revised)', 'bonus 1:1', 15.0],
  ['Annual General Meeting/Dividend Rs.3/- Per Share/Scheme Of Arrangement - Bonus Debentures 1:1 (Purpose Revised)', 'bonus', 3.0],
  ['Fv Spl-Rs10tore1/Div-1.50', 'split 10->1', 1.5], ['Dividend Rs.6/- Per Share And Face Value Split From Rs.2/- To Re.1/-', 'split 2->1', 6.0],
  ['Interim Div - Rs 6/- Per Share + Face Value Split (Sub-Division) - From Rs 10/- Per Share To Re 1/- Per Share', 'split 10->1', 6.0],
  ['Annual General Meeting / Dividend - Rs 1.35/- Per Share / Face Value Split - From Rs 10/- Per Share To Rs 2/- Per Share', 'split 10->2', 1.35],
  ['Dividend Rs.1.80 Per Share And Rights 1:3 @ Premium Rs.30/- Per Share', 'rights 1:3', 1.8],
  ['Rights 7:5@Premium Rs.55 Per Share/Annual General Meeting / Dividend Re.1/- Per Equity Share (Purpose Revised)', 'rights 7:5', 1.0],
  ['Interim Dividend- Rs 3 Per Share / Rights 1:16 @ Premium Rs 554 Per Share', 'rights 1:16', 3.0], ['Dividend Re1/- Per Share + Rights Issue 5:6', 'rights', 1.0],
  ['Dividend - Re 0.70/- Per Share/ Right 26:151', 'rights 26:151', 0.7], ['FvSpl-Rs10tore1/Div-1.50', 'split 10->1', 1.5],
  ['Dividend Rs 6/- Per Share / Face Value Split / From Rs 10/- To Re 1/-', 'split 10->1', 6.0], ['Dividend Rs 3 Per Share / Rights Issue 1:3 / Issue Price Rs.35/- Per Share', 'rights', 3.0],
  ['Rights 7:10 / @ Prm Rs 102/- & Final Div Rs.3/- Per Share', 'rights 7:10', 3.0], ['Final Div-7.50 And Special Dividend 7.50 And Bonus 1:1', 'bonus 1:1', 15.0],
  ['Rights 1:10 / @ Prem Rs 197/- Per Share / Dividend Rs 3/- Per Share', 'rights 1:10', 3.0], ['Rights - 2:3 / At Par Rs 10 Per Share / Dividend Rs 3/- Per Share', 'rights', 3.0],
  ['Bonus 1:1 / Distribution Of XYZ Ltd Shares At Rs.10/- Per Share / Divided - Rs.3/-', 'bonus 1:1', 3.0],
];
test(`a line with a dividend alongside gives two rows (${TWO.length})`, () => {
  for (const [t, own, cash] of TWO) {
    const rows = parseNseRecord(rec(t)); assert.strictEqual(rows.length, 2, t);
    const [first, div] = rows;
    assert.deepStrictEqual([rowOf(first), first.cash], [own, null], t);
    assert.deepStrictEqual(div, { ...first, type: 'dividend', cash, ratioNum: null, ratioDen: null, fvFrom: null, fvTo: null }, t);
  }
});

test('a line with one action gives one row', () => {
  for (const t of ['Bonus 1:1', 'Bonus 1:1 / Face Value Split From 10/- To Face Value 2/-', 'Face Value Split (Sub-Division) - From Rs 10/- Per Share To Re 1/- Per Share',
    'Rights 6:179 @ Premium Rs 1810/-', 'To Distribute Net Proceeds From The Sale Of Rights Entitlement', 'Interim Dividend - Rs 12 Per Share', 'Agm/Div-Rs.2/Rh2:9@Prm215',
    'Bonus 1:1 / Interim Dividend', 'Interim Dividend / Face Value Split / From Rs 10/- To Re 1/-', 'Rights 1:3 @ Premium Rs.30/- Per Share (Shares Rank Pari Passu For Dividend)',
    'Face Value Split / From Rs 10 To Re 1 Per Sub Divided Equity Share', 'Bonus 1:1 / No Final Dividend / Increase In Authorised Share Capital From Rs 10 Crore To Rs 20 Crore',
    'Rights 1:3 @ Premium Rs.30/- Per Share / Nil Dividend (Rs 0/- Per Share)', 'Bonus 1:1 / Distribution Of XYZ Ltd Shares At Rs.10/- Per Share',
    'Face Value Split / Each Equity Share Divided From Rs.10/- Into Re.1/-']) assert.strictEqual(parseNseRecord(rec(t)).length, 1, t);
});

test('factors (tej test_actions_factors.py)', () => {
  const mk = (type, kw = {}) => ({ type, ratioNum: null, ratioDen: null, cash: null, fvFrom: null, fvTo: null, ...kw });
  approx(computeFactor(mk('split', { fvFrom: 10, fvTo: 1 })), 0.1); approx(computeFactor(mk('split', { fvFrom: 10, fvTo: 2 })), 0.2);
  approx(computeFactor(mk('split', { fvFrom: 1, fvTo: 10 })), 10); assert.strictEqual(computeFactor(mk('split')), 1); assert.strictEqual(computeFactor(mk('split', { fvFrom: 0, fvTo: 10 })), 1);
  approx(computeFactor(mk('bonus', { ratioNum: 1, ratioDen: 1 })), 0.5); approx(computeFactor(mk('bonus', { ratioNum: 3, ratioDen: 1 })), 0.25);
  approx(computeFactor(mk('bonus', { ratioNum: 1, ratioDen: 2 })), 2 / 3); approx(computeFactor(mk('bonus', { ratioNum: 1, ratioDen: 50 })), 50 / 51);
  assert.strictEqual(computeFactor(mk('bonus')), 1);
  approx(computeFactor(mk('dividend', { cash: 10 }), 200), 0.95); approx(computeFactor(mk('dividend', { cash: 0.01 }), 100), 0.9999);
  assert.strictEqual(computeFactor(mk('dividend', { cash: 10 }), null), 1); assert.strictEqual(computeFactor(mk('dividend'), 100), 1);
  assert.strictEqual(computeFactor(mk('dividend', { cash: 200 }), 100), 1); assert.strictEqual(computeFactor(mk('dividend', { cash: 100 }), 100), 1);
  assert.strictEqual(computeFactor(mk('dividend', { cash: 5 }), 0), 1);
  for (const t of ['buyback', 'agm', 'merger', 'demerger', 'other']) assert.strictEqual(computeFactor(mk(t)), 1);
  assert.strictEqual(computeFactor(mk('rights', { ratioNum: 6, ratioDen: 179 }), 1000), 1);
  approx(computeFactor(mk('split', { fvFrom: 10, fvTo: 2, ratioNum: 1, ratioDen: 1 })), 0.1);   // bonus 1:1 + split 10->2 on one line
  assert.strictEqual(needsPrevClose(mk('dividend', { cash: 5 })), true); assert.strictEqual(needsPrevClose(mk('dividend')), false);
  assert.strictEqual(needsPrevClose(mk('split', { fvFrom: 10, fvTo: 1 })), false); assert.strictEqual(needsPrevClose(mk('bonus', { ratioNum: 1, ratioDen: 1 })), false);
});
