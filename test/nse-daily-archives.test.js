'use strict';
/* tools/nse-daily-archives.js + tools/nse-zip.js — small inline fixtures, 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const A = require('../tools/nse-daily-archives');
const { readZipEntries } = require('../tools/nse-zip');

test('URL patterns for the three kinds', () => {
  assert.strictEqual(A.url('pr', '2026-11-26'), 'https://nsearchives.nseindia.com/archives/equities/bhavcopy/pr/PR261126.zip');
  assert.strictEqual(A.url('focontract', '2026-11-26'), 'https://nsearchives.nseindia.com/content/fo/NSE_FO_contract_26112026.csv.gz');
  assert.strictEqual(A.url('secfull', '2026-11-26'), 'https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_26112026.csv');
});

test('trading days skip weekends and listed NSE holidays', () => {
  const d = A.tradingDays({ from: '2026-11-06', to: '2026-11-11' });   // 07/08 weekend, 2026-11-10 Diwali Balipratipada is a listed holiday
  assert.ok(!d.includes('2026-11-07') && !d.includes('2026-11-08'));
  assert.ok(d.includes('2026-11-06') && d.includes('2026-11-11'));
  assert.strictEqual(A.tradingDays({ days: 3, to: '2026-11-26' }).length, 3);
});

test('NSE contract-master expiry: seconds since 1980-01-01 → IST date', () => {
  assert.strictEqual(A.epoch1980ToIso('1483021800'), '2026-12-29');
  assert.strictEqual(A.epoch1980ToIso('0'), null);
});

test('contract master → lot per symbol + expiry month (stock futures/options only)', () => {
  const csv = ['FinInstrmId,UndrlygFinInstrmId,FinInstrmNm,TckrSymb,XpryDt,StrkPric,OptnTp,PrtdToTrad,MinLot,NewBrdLotQty,StockNm',
    '1,2,OPTSTK,AUBANK,1483021800,100000,CE,0,500,500,AUBANK26DEC1000CE',
    '2,2,FUTSTK,AUBANK,1483021800,-1,XX,0,500,500,AUBANK26DECFUT',
    '3,9,OPTIDX,NIFTY,1483021800,2500000,PE,0,65,65,NIFTY26DEC25000PE'].join('\n');
  const lots = A.contractLots(A.parseContractMaster(csv));
  assert.deepStrictEqual([...lots.keys()], ['AUBANK|2026-12']);
  assert.deepStrictEqual([...lots.get('AUBANK|2026-12')], [500]);
});

test('bc rows: PURPOSE may contain commas; series and dates kept', () => {
  const csv = 'SERIES,SYMBOL,SECURITY,RECORD_DT,BC_STRT_DT,BC_END_DT,EX_DT,ND_STRT_DT,ND_END_DT,PURPOSE\n'
    + 'EQ,ABC,ABC Ltd,2026-11-28,,,2026-11-28,,,DIVIDEND - RS 5, PER SHARE\n'
    + 'N0,1050X27,Bond,2026-11-27,,,2026-11-27,,,INTEREST PAYMENT\n';
  const r = A.parseBc(csv);
  assert.strictEqual(r.length, 2);
  assert.deepStrictEqual([r[0].series, r[0].symbol, r[0].exDate, r[0].purpose], ['EQ', 'ABC', '2026-11-28', 'DIVIDEND - RS 5, PER SHARE']);
});

test('sec_bhavdata_full: delivery % parsed, "-" becomes null', () => {
  const csv = 'SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER\n'
    + 'ABC, EQ, 26-Nov-2026, 100, 101, 102, 99, 100.5, 100.4, 100.2, 1000, 1.0, 10, 400, 40.00\n'
    + 'XYZ, BE, 26-Nov-2026, 10, 10, 10, 10, 10, 10, 10, 50, 0.01, 2, -, -\n';
  const r = A.parseSecFull(csv);
  assert.deepStrictEqual([r[0].symbol, r[0].delivQty, r[0].delivPct], ['ABC', 400, 40]);
  assert.strictEqual(r[1].delivPct, null);
});

test('zip reader: stored and deflated entries', () => {
  /* build a two-entry zip by hand */
  const entries = [{ name: 'bc26112026.csv', data: Buffer.from('a,b\n1,2\n'), deflate: false }, { name: 'bm26112026.txt', data: Buffer.from('hello hello hello'), deflate: true }];
  const locals = [], centrals = []; let off = 0;
  for (const e of entries) {
    const body = e.deflate ? zlib.deflateRawSync(e.data) : e.data; const nm = Buffer.from(e.name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(e.deflate ? 8 : 0, 8); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(e.data.length, 22); lh.writeUInt16LE(nm.length, 26);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(e.deflate ? 8 : 0, 10); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(e.data.length, 24); ch.writeUInt16LE(nm.length, 28); ch.writeUInt32LE(off, 42);
    locals.push(lh, nm, body); centrals.push(ch, nm); off += 30 + nm.length + body.length;
  }
  const cd = Buffer.concat(centrals); const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  const got = readZipEntries(Buffer.concat([...locals, cd, eocd]));
  assert.deepStrictEqual(got.map((x) => [x.name, x.data.toString()]), [['bc26112026.csv', 'a,b\n1,2\n'], ['bm26112026.txt', 'hello hello hello']]);
});
