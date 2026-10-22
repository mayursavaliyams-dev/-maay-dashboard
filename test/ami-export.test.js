'use strict';
/**
 * ami-export (owner 2026-10-15, PROMPT-AMIBROKER-FREE-DATA.md / docs/AMIBROKER-FREE-DATA.md) — the free (delayed)
 * data feed into AmiBroker: intraday closed 1-min from the bot's existing feed, EOD from the public bhavcopy,
 * the symbol map from TODAY's contract list, and the continuous-futures roll rule.
 *
 * @test:unit
 *
 * Offline: tmp dirs, no network, no broker, no files outside tmp (AMIBROKER_DIR env → Documents\ami_export).
 * MEASURED 2026-10-15: ws-bars written 470,954 option minutes today; bhavcopy FO lands ≈ 18:50–19:40 IST, so the
 * EOD job retries; NSE FO volume is in CONTRACTS (checked by turnover) while OI is in units.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const A = require('../ami-export.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ami-exp-'));
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

console.log('tickers (owner rule: built from the contract list, NIFTYFPI excluded, roll on the expiry day)');
ok(A.optTicker('ASHOKLEY', '2026-09-29', 'CE', 112.5) === 'ASHOKLEY260929C112.5', 'decimal strike keeps its digit, no trailing zero');
ok(A.optTicker('360ONE', '2026-10-27', 'CE', 880) === '360ONE261027C880', 'a root that starts with a digit is kept (no regex drop)');
ok(A.optTicker('M&M', '2026-10-27', 'PE', 3200) === 'M&M261027P3200' && A.optTicker('BAJAJ-AUTO', '2026-10-27', 'CE', 10000) === 'BAJAJ-AUTO261027C10000', '& and - stay in the name (they already exist in MyNewData)');
ok(A.optTicker('NIFTY', '2026-10-27', 'CE', 23100) === 'NIFTY261027C23100', 'the owner format SYMBOL+YYMMDD+C|P+strike');
ok(A.optTicker('NIFTYFPI', '2026-10-27', 'CE', 1500, A.DEFAULTS) === null, 'NIFTYFPI (not a real NSE F&O index) is excluded by the config default');
ok(A.optTicker('NIFTY', '2026-10-27', 'CE', 1500, { ...A.DEFAULTS, excludeUnderlyings: [] }) === 'NIFTY261027C1500', '…so 1500 stays a valid NIFTY strike when the exclusion is lifted');
ok(A.optTicker('RELIANCE', '2026-10-27', 'XX', 1000) === null, 'an unknown type is not written');
ok(A.futRank(['2026-10-29', '2026-11-23', '2026-12-29'], '2026-11-23', '2026-10-27') === 2, 'rank among the futures listed AFTER the day (as the master orders them)');
ok(A.futRank(['2026-10-29', '2026-11-23'], '2026-10-29', '2026-10-26') === 1, 'on 10-26 the 10-29 contract is NAME1!');
ok(A.futRank(['2026-10-29', '2026-11-23'], '2026-10-29', '2026-10-29') === null, 'ON the expiry day 10-29 is no longer NAME1! (the roll)');
ok(A.futRank(['2026-10-29', '2026-11-23', '2026-12-29', '2027-01-26'], '2026-11-23', '2026-10-28') === 2 && A.futRank(['2026-10-29', '2026-11-23', '2026-12-29', '2027-01-26'], '2027-01-26', '2026-10-28') === 4, 'ranks 1-4 exist; 4th and beyond are not written (≤ 3)');
ok(A.futTicker('NIFTY', 1) === 'NIFTY1!' && A.futTicker('NIFTY', 2) === 'NIFTY2!' && A.futTicker('NIFTY', 0) === null, 'continuous names NAME1! / NAME2!');
ok(A.futTicker('SENSEX', 1, A.DEFAULTS) === 'SENSEX1!', 'a BSE index keeps its name');
const CN = require('../contract-name.js');
const relFuts = CN.futuresOf('RELIANCE', '2026-10-15');
ok(relFuts.length === 3 && relFuts.map((f) => f.securityId).every((x) => /^\d+$/.test(String(x))), 'futuresOf: the ≤ 3 near futures the Dhan master lists, with their security ids');
const _udiffFO = (day, exp) => ['TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4']
  .concat([[day, day, 'FO', 'NSE', 'STF', '', '', 'RELIANCE', '', exp, exp, '', '', 'X', '1', '2', '1', '1.2', '', '', '', '', '100', '10', '5', '550', '1', '', '100', '', '', '', '', '']]).join('\n');
{
  const E = A.eodFromBhav({ day: relFuts[0].expiry, fo: A.parseCsv(_udiffFO(relFuts[0].expiry, relFuts[0].expiry)) }, A.DEFAULTS);
  ok(E.skipped.rolledOnExpiryDay === 1 && !E.rows.some((r) => r.kind === 'FUTURE'), 'the roll rule: ON its expiry day a futures contract is NOT written under the continuous name (NAME1! is already the next month)');
}
ok(A.spotTicker('RELIANCE') === 'RELIANCE' && A.spotTicker('nifty') === 'NIFTY', 'spot / index names are upper-cased');
ok(A.symbolMap('2026-10-15').rows.every((r) => TICKER_OK(r.ticker)) && !A.symbolMap('2026-10-15').rows.some((r) => r.underlying === 'NIFTYFPI'), 'every mapped ticker comes from the contract list (no invented names)');
function TICKER_OK(t) { return /^[\w&\-\.!0-9]+$/.test(t); }

console.log('\ncsv rows');
ok(A.num(null) === '' && A.num(0) === '0' && A.num(112.5) === '112.5' && A.num(4.2) === '4.2', 'missing → empty, zero is kept, trailing zeros dropped');
const t = Date.parse('2026-10-15T03:45:00Z');                    // 09:15 IST
ok(A.intradayLine('RELIANCE', t, 100, 102, 99, 101, 500, null) === 'RELIANCE,2026-10-15,09:15:00,100,102,99,101,500,', 'ticker, IST date, minute-START time, O/H/L/C, volume, OI empty (never 0)');
ok(A.intradayLine('RELIANCE', t, 0, 102, 99, 101, 500, null) === null, 'a bad price row is not written at all');
ok(A.eodLine('NIFTY1!', '2026-10-15', 24000, 24200, 23900, 24100, 100000, null) === 'NIFTY1!,2026-10-15,24000,24200,23900,24100,100000,', 'an EOD row has no Time column');
{
  const lines = A.parseCsv('Ticker,Price\n"N&M, X",1\nA,2');
  ok(lines[0].Ticker === 'N&M, X' && lines[0].Price === '1' && lines[1].Ticker === 'A' && lines[1].Price === '2', 'a quoted field with a comma and & is parsed whole');
}

console.log('\nend of day from the bhavcopy (units checked from turnover)');
const udiff = (rows) => ['TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4']
  .concat(rows.map((r) => r.join(','))).join('\n');
const FO261027 = '2026-10-27', FO261124 = '2026-11-24', DAY = '2026-10-15';
const foCsv = udiff([
  [DAY, DAY, 'FO', 'NSE', 'STO', '', '', 'RELIANCE', '', FO261027, FO261027, '1100', 'CE', 'RELIANCE26OCT1100CE', '5', '6', '4', '5.2', '', '', '1095', '', '2100', '100', '30', '1843590', '4', '', '55', '', '', '', ''],
  [DAY, DAY, 'FO', 'NSE', 'STF', '', '', 'RELIANCE', '', FO261027, FO261027, '', '', 'RELIANCE26OCTFUT', '1100', '1110', '1090', '1102', '', '', '', '', '9000', '100', '120', '13224000', '6', '', '100', '', '', '', ''],
  [DAY, DAY, 'FO', 'NSE', 'STF', '', '', 'RELIANCE', '', FO261124, FO261124, '', '', 'RELIANCE26NOVFUT', '1105', '1112', '1099', '1108', '', '', '', '', '8000', '90', '90', '9972000', '5', '', '100', '', '', '', ''],
  [DAY, DAY, 'FO', 'NSE', 'STO', '', '', 'RELIANCE', '', FO261027, FO261027, '1100', 'CE', 'RELIANCE26OCT1100CE', '0', '0', '0', '0.5', '', '', '1095', '', '0', '', '0', '0', '0', '', '55', '', '', '', ''],
  [DAY, DAY, 'FO', 'NSE', 'IDF', '', '', 'NIFTY', '', FO261027, FO261027, '', '', 'NIFTY26OCTFUT', '24000', '24200', '23900', '24100', '', '', '', '', '50000', '500', '100', '180750000', '8', '', '75', '', '', '', ''],
  [DAY, DAY, 'FO', 'NSE', 'IDO', '', '', 'NIFTY', '', FO261027, FO261027, '23100', 'CE', 'NIFTY26OCT23100CE', '300', '330', '290', '310', '', '', '24100', '', '15000', '200', '20', '11705000', '3', '', '25', '', '', '', ''],
]);
{
  const E = A.eodFromBhav({ day: DAY, fo: A.parseCsv(foCsv) }, A.DEFAULTS);
  const R = (tk) => E.rows.find((x) => x.ticker === tk);
  ok(E.units['nse-fo'].unit === 'contracts', 'FO volume is in CONTRACTS (checked from TtlTrfVal)');
  ok(R('RELIANCE261027C1100') && R('RELIANCE261027C1100').v === 30 * 55 && R('RELIANCE261027C1100').oi === 2100, 'option volume → units (vol × lot), OI already units');
  ok(R('RELIANCE1!') && R('RELIANCE1!').v === 120 * 100 && R('RELIANCE2!') && R('RELIANCE2!').v === 90 * 100, 'futures ranked by expiries listed in the SAME day file');
  ok(E.skipped.untraded === 1, 'an untraded strike is skipped, never written with 0');
  ok(R('NIFTY1!') && R('NIFTY261027C23100'), 'index futures + NIFTY options get the owner names');
}
{
  const bse = udiff([[DAY, DAY, 'FO', 'BSE', 'IDO', '', '', 'SENSEX', '', FO261027, FO261027, '72100', 'CE', 'SENSEX26OCT72100CE', '200', '220', '190', '205', '', '', '72500', '', '1000', '50', '5', '361525', '2', '', '55', '', '', '', '']]);
  const bseCm = udiff([[DAY, DAY, 'CM', 'BSE', 'STK', '', '', 'RELIANCE', 'EQ', '', '', '', '', '', '', '100', '102', '99', '101', '', '98', '', '', '', '', '1000', '', '', '', '', '55', '', '', '', '', '']]);
  const E = A.eodFromBhav({ day: DAY, bse: A.parseCsv(bse), cm: A.parseCsv(bseCm) }, A.DEFAULTS);
  const R = (tk) => E.rows.find((x) => x.ticker === tk);
  ok(R('SENSEX261027C72100') && R('SENSEX261027C72100').src === 'bse-fo', 'BSE SENSEX options come from the BSE file');
  ok(!E.rows.some((x) => x.ticker === 'RELIANCE'), 'a BSE stock row with the same name as an NSE stock is skipped (no NSE CM passed here)');
  ok(E.units['bse-fo'].unit === 'units', 'BSE volume is in UNITS (checked, not assumed)');
}
{
  // 34 fields; the CM UDiFF: OpnPric=14,HghPric=15,LwPric=16,ClsPric=17,LastPric=18,PrvsClsgPric=19,
  // OpnIntrst=22,ChngInOpnIntrst=23,TtlTradgVol=24,TtlTrfVal=25,TtlNbOfTxsExctd=26,SsnId=27,NewBrdLotQty=28
  const cm = udiff([[DAY, DAY, 'CM', 'NSE', 'STK', '2885', '', 'RELIANCE', 'EQ', '', '', '', '', '', '1185.2', '1218.8', '1177.2', '1215', '1215', '1174.6', '', '', '', '', '23456219', '28000000000', '335000', 'F1', '1', '', '', '', '', '']]);
  const E = A.eodFromBhav({ day: DAY, cm: A.parseCsv(cm) }, A.DEFAULTS);
  const R = E.rows.find((x) => x.ticker === 'RELIANCE');
  ok(R && R.o === 1185.2 && R.c === 1215 && R.v === 23456219 && R.oi === null && R.kind === 'STOCK', 'CM volume is shares (units), OI empty for a stock, OHLC on the right columns');
}

console.log('\nindex daily rows');
{
  const text = 'Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield\n'
    + 'Nifty 50,15-10-2026,24000,24200,23900,24100,30,0.12,100,200,23,1.2,1.1\n'
    + 'Nifty Bank,15-10-2026,55000,55300,54900,55100,100,0.2,50,100,12,2.0,0.8\n'
    + 'India VIX,15-10-2026,14,14.5,13.8,14.2,0.1,0.7,0,0,0,0,0\n';
  const rows = A.indexRowsFromIndClose(text, '2026-10-15');
  ok(rows.length === 2 && rows[0].ticker === 'NIFTY' && rows[1].ticker === 'BANKNIFTY' && rows[0].c === 24100, 'DD-MM-YYYY → ISO, VIX is not an index bar');
  ok(A.indexRowsFromIndClose(text, '2026-10-14').length === 0, 'a file of another day gives nothing');
}

console.log('\nincremental gzip reads (the ws-bars files are appended members)');
{
  const dir = tmp(); const f = path.join(dir, 'd-1m.jsonl.gz');
  fs.writeFileSync(f, zlib.gzipSync('{"t":1,"tf":1,"bars":{"A|CE|1|2026-10-27":[1,2,1,2,10,1]}}\n'));
  let b = A.readNewGzMembers(f, 0);
  ok(b.lines.length === 1 && b.offset === fs.statSync(f).size, 'the first member is read and the offset reaches the file end');
  fs.appendFileSync(f, zlib.gzipSync('{"t":2,"tf":1,"bars":{"A|CE|1|2026-10-27":[3,4,2,4,5,1]}}\n'));
  b = A.readNewGzMembers(f, fs.statSync(f).size - zlib.gzipSync('{"t":2,"tf":1,"bars":{"A|CE|1|2026-10-27":[3,4,2,4,5,1]}}\n').length);
  ok(b.lines.length === 1 && b.lines[0].includes('"t":2'), 'the NEXT member is read from the saved offset');
  const torn = path.join(dir, 'torn.gz');
  const full = zlib.gzipSync(JSON.stringify({ t: 3, tf: 1, bars: { B: [1, 1, 1, 1, 1, 1] } }) + '\n');
  fs.writeFileSync(torn, Buffer.concat([full, full.slice(0, Math.floor(full.length / 2))]));
  b = A.readNewGzMembers(torn, 0);
  ok(b.lines.length === 1 && b.partial === true && b.offset < fs.statSync(torn).size, 'a torn last member is left for the next pass, not an error');
}

console.log('\nthe option feed from the ws-bars files (no live process, no broker)');
{
  const dir = tmp(); const day = '2026-10-15';
  const openT = A.istMs(day, A.OPEN_MIN);
  const mk = (i, v) => ({ t: openT + i * 60e3, tf: 1, bars: { 'RELIANCE|CE|1100|2026-10-27': [5, 6, 4, 5.2, v, 2] } });
  fs.writeFileSync(path.join(dir, `${day}-1m.jsonl.gz`), zlib.gzipSync(JSON.stringify(mk(0, null)) + '\n' + JSON.stringify(mk(1, 100)) + '\n'));
  fs.writeFileSync(path.join(dir, `${day}-oi-iv-1m.jsonl.gz`), zlib.gzipSync(JSON.stringify({ t: openT + 60e3, tf: 1, oi: { 'RELIANCE|CE|1100|2026-10-27': [2000, 2100, 5] } }) + '\n'));
  const exp = '2026-10-27';
  const src = new A.OptionSource({
    dir, cfg: { ...A.DEFAULTS, optionLagSec: 0 },
    metaFn: () => ({ expiry: null }), expiryFn: () => exp,
    listedFn: (sym, e2, ty, k) => true,
  });
  src.day = day; src.offBars = 0; src.offOi = 0;
  const got = src.take(day, openT + 2 * 60e3 + 1000);
  const untraded = got.find((g) => g.v === null); const traded = got.find((g) => g.v === 100);
  ok(got.length === 2, 'both sealed minutes are released once the lag has passed');
  ok(untraded && untraded.t === openT, 'an untraded minute is written with empty volume (never 0)');
  ok(traded && traded.ticker === 'RELIANCE261027C1100' && traded.v === 100 && traded.oi === 2100, 'the traded minute carries its volume + its OI (the oi-iv file)');
  const unlisted = new A.OptionSource({ dir, cfg: { ...A.DEFAULTS, optionLagSec: 0 }, metaFn: () => null, expiryFn: () => exp, listedFn: () => false });
  unlisted.day = day; unlisted.offBars = 0; unlisted.offOi = 0;
  ok(unlisted.take(day, openT + 2 * 60e3 + 1000).length === 0 && unlisted.stats.notListed >= 1, 'a strike the Dhan master does not list is NOT written');
}

console.log('\nthe intraday exporter (duplicates, atomic delta, day file)');
{
  const out = path.join(tmp(), 'feed');
  const stateDir = path.join(tmp(), 'state');
  const now = A.istMs('2026-10-15', 600);                    // 10:00 IST: minutes 09:15–09:59 can be closed
  const bar = (i, c, part) => ({ ticker: 'RELIANCE', t: A.istMs('2026-10-15', A.OPEN_MIN + i), o: 100, h: 101, l: 99, c, v: 10, oi: null, part });
  /* underlyings gives minutes 0 & 1, options gives minute 1 (a duplicate) and 2 — the duplicate is dropped */
  const src = {
    underlyings: { take: () => [bar(0, 100, 'underlyings'), bar(1, 100.5, 'underlyings')] },
    options: { take: () => [bar(1, 999, 'options'), bar(2, 101, 'options')] },
  };
  src.options.state = () => null;
  const X = new A.AmiExporter({
    cfg: { ...A.DEFAULTS, outDir: out, dayFileEveryPasses: 1 },
    stateDir, sources: src, now: () => now,
  });
  X.day = '2026-10-15';
  const r1 = X.pass(now);
  ok(r1.rows === 3 && r1.byPart.underlyings === 2 && r1.byPart.options === 1, 'three minutes, de-duplicated across sources');
  ok(fs.existsSync(r1.file) && fs.readFileSync(r1.file, 'utf8').split('\r\n').filter(Boolean).length === 4, 'delta = header + 3 rows');
  ok(fs.readFileSync(path.join(out, 'delta', 'latest.txt'), 'utf8').trim() === '20261015,1', 'latest.txt says the day and the last seq');
  const r2 = X.pass(now + 60e3);
  ok(r2.rows === 0 && r2.file === null, 'the same minutes are not written a second time');
  const dayFile = path.join(out, 'intraday-20261015.csv');
  const src2 = { underlyings: { take: () => [bar(3, 101.5, 'underlyings')] }, options: { take: () => [] }, };
  src2.options.state = () => null;
  const X2 = new A.AmiExporter({ cfg: { ...A.DEFAULTS, outDir: out, dayFileEveryPasses: 1 }, stateDir, sources: src2, now: () => now + 120e3 });
  const r3 = X2.pass(now + 120e3);
  ok(r3.rows === 1, 'a restart pass writes the new minute (the written bitmap came from the state file, no duplicates)');
  ok(fs.existsSync(dayFile), 'reached the pass count: the day file is rebuilt (all 4 minutes, once)');
  const lines = fs.readFileSync(dayFile, 'utf8').split('\r\n').filter(Boolean);
  ok(lines.length === 5 && lines[1].includes('09:15:00') && lines[4].includes('09:18:00'), 'the day file = header + 4 minute rows, in time order');
  ok(A.Written.from(X2.written.toJSON()).has('RELIANCE', A.istMs('2026-10-15', A.OPEN_MIN + 3)), 'the written bitmap survives a restart (state-<day>.json)');
}

console.log('\nthe symbol map and the EOD index (from this machine, today)');
{
  const M = A.symbolMap('2026-10-15');
  const R = (tk) => M.rows.find((x) => x.ticker === tk);
  const rel = M.rows.filter((x) => x.underlying === 'RELIANCE');
  ok(R('RELIANCE') && R('NIFTY') && R('NIFTY1!') && R('NIFTY2!') && R('NIFTY3!'), 'stocks, indices and the 3 continuous futures');
  ok(!R('NIFTY4!'), 'never more than NAME3!');
  const nift = M.rows.filter((x) => x.ticker.startsWith('NIFTY26') && x.type === 'C' && x.underlying === 'NIFTY');
  ok(nift.length >= 20 && nift.some((x) => Number(x.strike) >= 22650 && Number(x.strike) <= 23850), 'NIFTY strikes are the listed ones (22650-23850), not 1500');
  ok(!M.rows.some((x) => x.underlying === 'NIFTYFPI'), 'NIFTYFPI is not in the map');
  ok(rel.every((x) => x.kind !== 'OPTION' || /^\d{4}-\d{2}-\d{2}$/.test(x.expiry)), 'every option carries its expiry (from the Dhan master)');
  const out = path.join(tmp(), 'feed');
  const w = A.writeSymbolMap('2026-10-15', out);
  ok(fs.existsSync(w.file) && w.rows === M.rows.length, 'symbols-<day>.csv + the watchlist .tls files');
  const i = A.bumpEodIndex(out, '2026-10-15', 111);
  const i2 = A.bumpEodIndex(out, '2026-10-15', 222);
  const txt = fs.readFileSync(path.join(out, 'eod-index.txt'), 'utf8').trim().split('\r\n');
  ok(txt.length === 1 && txt[0] === '20261015,222', 'the rev is REPLACED for the same day (the AFL re-imports only on a new rev)');
}

console.log('\nthe EOD job (no network → the named reasons, never an empty file)');
(async () => {
  const dir = tmp(); const day = '2026-10-15';
  const store = new A.BhavStore({ dir, fetchFn: async () => { throw new Error('no network in the test'); } });
  const r = await A.runEod(day, { cfg: { ...A.DEFAULTS, outDir: dir }, store, network: false });
  ok(r.ok === false && r.status === 'ERROR' && /fo:/.test(r.why) && /cm:/.test(r.why) && /no network|not allowed/.test(r.why), 'missing sources are named (each with its reason)');
  ok(!fs.existsSync(path.join(dir, `eod-${day}.csv`)), 'a missing file is NOT written as an empty file');
  console.log(`\nami-export: ${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
