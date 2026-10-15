'use strict';
/* @test:unit — all data and HTTP are fixtures; no real data, network or broker. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const M = require('../stock-report-data');
let count = 0;
const ok = (v, m) => { assert.ok(v, m); count++; console.log('  ok ' + m); };
const NOW = Date.parse('2026-10-15T12:00:00+05:30'), EXP = '2026-10-27', DAY = 86400e3;
const dirs = [];
const temp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-report-data-')); dirs.push(d); return d; };
const H = ['TradDt', 'Sgmt', 'Src', 'FinInstrmTp', 'FinInstrmId', 'TckrSymb', 'XpryDt', 'StrkPric', 'OptnTp', 'ClsPric', 'PrvsClsgPric', 'OpnIntrst', 'ChngInOpnIntrst', 'NewBrdLotQty'];
const row = (d, extra = {}) => ({ TradDt: d, Sgmt: 'FO', Src: 'NSE', FinInstrmTp: 'STF', FinInstrmId: '101', TckrSymb: 'RELIANCE', XpryDt: EXP, StrkPric: '', OptnTp: '', ClsPric: 100, PrvsClsgPric: 99, OpnIntrst: 1000, ChngInOpnIntrst: 10, NewBrdLotQty: 250, ...extra });
const csv = (rows) => H.join(',') + '\n' + rows.map((r) => H.map((h) => r[h] ?? '').join(',')).join('\n') + '\n';
function zip(text) {
  const raw = Buffer.from(text), comp = zlib.deflateRawSync(raw), name = Buffer.from('bhav.csv'), lh = Buffer.alloc(30), cd = Buffer.alloc(46), end = Buffer.alloc(22);
  lh.writeUInt32LE(0x04034b50); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
  cd.writeUInt32LE(0x02014b50); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(comp.length, 20); cd.writeUInt32LE(raw.length, 24); cd.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(cd.length + name.length, 12); end.writeUInt32LE(lh.length + name.length + comp.length, 16);
  return Buffer.concat([lh, name, comp, cd, name, end]);
}
function fixtureRows(d, i) {
  return [row(d, { ClsPric: 100 + i * 10, OpnIntrst: 1000 + i * 100 }),
    row(d, { FinInstrmId: '102', XpryDt: '2026-11-24', ClsPric: 200 - i, OpnIntrst: 50000 - i * 5000 }),
    row(d, { FinInstrmTp: 'STO', FinInstrmId: '201', StrkPric: 100, OptnTp: 'CE', ClsPric: 10 + i, OpnIntrst: i === 0 ? 100 : 100 + i * 10 }),
    row(d, { FinInstrmTp: 'STO', FinInstrmId: '202', StrkPric: 100, OptnTp: 'PE', ClsPric: 20 - i, OpnIntrst: 200 - i * 10 }),
    row(d, { FinInstrmTp: 'IDO', TckrSymb: 'NIFTY', FinInstrmId: '999', OptnTp: 'CE', StrkPric: 25000 })];
}
function putArchive(root, day, rows) {
  const d = path.join(root, 'data-s3/lake/raw/fo', day.slice(0, 4)); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `BhavCopy_NSE_FO_0_0_0_${day.replace(/-/g, '')}_F_0000.csv.zip`), zip(csv(rows)));
}
function put(root, folder, day, rows) { const d = path.join(root, 'data', folder); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, day + '.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); }
const calendar = { yearCovered: (d) => d.startsWith('2026'), isTradingDay: (d) => ![0, 6].includes(new Date(d + 'T00:00Z').getUTCDay()) };
function instance(root, extra = {}) { return M.create({ root, dir: path.join(root, 'data', 'stock-report-data'), now: () => NOW, calendar, universe: ['RELIANCE'], fetch: false, intradayProvider: false, ...extra }); }
function complete(root) { ['2026-10-12', '2026-10-13', '2026-10-14'].forEach((d, i) => putArchive(root, d, fixtureRows(d, i))); }
const input = { symbol: 'RELIANCE', expiry: EXP, newsDays: 7 };

(async () => {
  const root = temp(); complete(root);
  const panel = { id: 'p1', title: 'Reliance signs agreement', text: 'Saved summary', symbols: ['RELIANCE'], kind: 'FILING', srcName: 'NSE announcements', link: 'https://nsearchives.nseindia.com/corporate/agreement.pdf', at: NOW - 2e6, seen: NOW - 1900e3 };
  put(root, 'news-panel', '2026-10-15', [panel, { ...panel, id: 'future', link: 'https://example.com/future', at: NOW + 1000 }, { ...panel, id: 'wrong', symbols: ['INFY'], link: 'https://example.com/infy' }, { ...panel, id: 'copy', duplicateOf: 'p1', link: 'https://example.com/copy' }]);
  put(root, 'stock-news', '2026-10-15', [{ id: 'f1', title: panel.title, symbols: ['RELIANCE'], url: panel.link, sourceName: 'NSE announcements', kind: 'FILING', publishedAt: new Date(panel.at).toISOString(), capturedAt: new Date(panel.seen).toISOString(), writtenAt: new Date(NOW - 1800e3).toISOString() }]);
  put(root, 'news-panel/details', '2026-10-15', [{ id: 'p1', at: NOW - 1700e3, status: 'failed', error: 'HTTP failure' }, { id: 'p1', at: NOW - 1600e3, status: 'ok', text: 'The saved filing full text.', chars: 26, how: 'pdf' }, { id: 'p1', at: NOW + 1000, status: 'ok', text: 'future text' }]);
  const service = instance(root), state = service.status();
  ok(state.builds === 0 && !fs.existsSync(path.join(root, 'data/stock-report-data')), 'create/status have no network or filesystem writes');
  const r = await service.build(input);
  ok(r.newsWindow.from === '2026-10-08T18:30:00.000Z' && r.newsWindow.to === new Date(NOW).toISOString(), 'news window is seven IST calendar dates including today, ending at actual report time');
  ok(r.sessions.join() === '2026-10-13,2026-10-14' && r.baselineDay === '2026-10-12', 'last two completed sessions and explicit baseline exclude today');
  ok(r.futures.rows.length === 2 && r.futures.rows[0].oiChange === 100 && r.futures.rows[0].buildUp === 'LONG BUILD-UP', 'exact selected futures expiry drives buildup');
  ok(r.futures.aggregate[0].oi === 46100 && r.futures.aggregate.every((x) => x.buildUp === null), 'opposite all-expiry OI movement never powers classification');
  ok(r.options.rows.length === 4 && r.options.rows[0].oiChange === 10 && r.options.daily[0].pcr === 190 / 110, 'CE/PE exact-contract changes and selected-expiry PCR');
  ok(r.options.rows.every((x) => x.instrument === 'OPTSTK' && x.expiry === EXP) && !JSON.stringify(r.options).includes('NIFTY'), 'index rows excluded from archives');
  ok(r.news.length === 1 && r.news[0].details.text === 'The saved filing full text.' && r.news[0].duplicateCount === 1, 'same filing merged across saved feeds; saved full text retained');
  ok(r.news[0].firstSeenAt === new Date(panel.seen).toISOString() && r.coverage.news.duplicates === 2 && r.coverage.news.futureExcluded === 1, 'publication/first-seen times preserved; explicit duplicate and future-news exclusions');
  ok(r.sources.filter((s) => s.kind === 'OFFICIAL_EOD').every((s) => s.publishedAt === null && s.session && s.contentHash), 'archive session and hash do not invent a publication timestamp');
  ok(r.futures.rows[0].sourceIds.join() === 'nse-fo-2026-10-13,nse-fo-2026-10-12' && r.options.daily[1].sourceIds.join() === 'nse-fo-2026-10-14,nse-fo-2026-10-13', 'derived values cite current and baseline source evidence');
  ok(r.options.daily[0].ceOiChange === 10 && r.options.daily[0].peOiChange === -10 && r.options.daily[0].coverage.comparableRoster, 'daily CE and PE totals compare identical contract rosters');
  ok(r.intraday.missing.length === 2 && r.intraday.futures.length === 0, 'missing live provider stays unavailable');
  await assert.rejects(service.build({ ...input, symbol: '../x' }), /Valid stock/); count++;
  await assert.rejects(instance(root, { universe: ['NIFTY'] }).build({ ...input, symbol: 'NIFTY' }), /not in/); count++;
  await assert.rejects(service.build({ ...input, expiry: '2026-02-30' }), /Valid stock/); count++;
  await assert.rejects(service.build({ ...input, newsDays: 365 }), /seven/); count++;

  const blank = M.parseBhav(csv([row('2026-10-14', { ClsPric: '', OpnIntrst: '', ChngInOpnIntrst: '' }), row('2026-10-14', { FinInstrmId: '202', FinInstrmTp: 'STO', OptnTp: 'PE', StrkPric: 100, OpnIntrst: '0' })]), '2026-10-14');
  ok(blank.rows[0].price === null && blank.rows[0].oi === null && blank.rows[0].reportedOiChange === null && blank.rows[1].oi === 0, 'blank numeric data is null; genuine zero OI remains zero');
  const conflict = M.parseBhav(csv([row('2026-10-14'), row('2026-10-14', { OpnIntrst: 2222 })]), '2026-10-14');
  ok(conflict.rows.length === 0 && conflict.conflicts.length === 1, 'conflicting exact identity is excluded, never last-row-wins');
  const duplicates = M.parseBhav(csv([row('2026-10-14'), row('2026-10-14')]), '2026-10-14');
  ok(duplicates.rows.length === 1 && duplicates.duplicateRows === 1, 'identical archive repeats are idempotent');
  assert.throws(() => M.parseBhav(csv([row('2026-10-13')]), '2026-10-14'), /another trade date/); count++;
  assert.throws(() => M.parseBhav('FinInstrmTp,TckrSymb\nSTF,RELIANCE', '2026-10-14'), /Missing NSE/); count++;

  const missing = temp(); putArchive(missing, '2026-10-14', fixtureRows('2026-10-14', 2));
  const mr = await instance(missing).build(input);
  ok(mr.sessions.join() === r.sessions.join() && mr.futures.rows[0].buildUp === null && mr.futures.rows[0].oiChange === null, 'missing session/baseline not replaced by an older day or reported change field');
  ok(mr.missing.filter((x) => /ARCHIVE_UNAVAILABLE/.test(x)).length === 2 && mr.options.daily[0].ceOi === null, 'absent archives and option totals explicitly missing');
  const lotRoot = temp(); complete(lotRoot);
  putArchive(lotRoot, '2026-10-13', fixtureRows('2026-10-13', 1).map((x) => ({ ...x, NewBrdLotQty: 500 })));
  const lr = await instance(lotRoot).build(input);
  ok(lr.futures.rows.every((x) => x.buildUp === null && /lot changed/.test(x.comparisonReason)), 'lot/corporate-action change suppresses raw comparable buildup');
  const rolled = await service.build({ ...input, expiry: '2026-12-29' });
  ok(!rolled.futures.rows.length && !rolled.options.rows.length && rolled.futures.missing.length === 2, 'missing chosen expiry never rolls to a different future or option');

  const quote = { symbol: 'RELIANCE', expiry: EXP, securityId: '101', instrument: 'FUTSTK', segment: 'NSE_FNO', lot: 250, price: 130, oi: 1300, oiAt: NOW - 100, priceAt: NOW - 200, connectionFresh: true, oiUnit: 'underlying units' };
  const live = await instance(root, { intradayProvider: async () => ({ futures: [quote], options: [{ ...quote, securityId: '201', instrument: 'OPTSTK', strike: 100, type: 'CE', price: 13, oi: 130 }] }) }).build(input);
  ok(live.intraday.futures[0].buildUp === 'LONG BUILD-UP' && live.intraday.futures[0].oiChange === 100 && live.intraday.options[0].buildUp === null, 'today exact feed prices/OI compared with same-expiry EOD baseline; no option-writing inference');
  for (const q of [{ ...quote, oiAt: NOW - 6000 }, { ...quote, oiAt: NOW + 1 }, { ...quote, oiConnectionFresh: false }, { ...quote, connectionFresh: false }]) {
    const v = await instance(root, { intradayProvider: async () => ({ futures: [q] }) }).build(input);
    ok(v.intraday.futures[0].oi === null && v.intraday.futures[0].buildUp === null, 'stale/future/old-connection OI cannot become current through another packet');
  }
  const corrected = await instance(root, { newsProvider: () => ({ rows: [panel, { ...panel, symbols: ['INFY'], title: 'Correction: agreement belongs to another company', seen: NOW - 100, correction: { removedSymbol: 'RELIANCE' } }], details: [] }) }).build(input);
  ok(corrected.news.length === 1 && corrected.news[0].correction.removedSymbol === 'RELIANCE' && corrected.news[0].attribution.symbols[0] === 'INFY', 'saved attribution correction is carried, not resurrected as an unqualified stock claim');
  const superseded = await instance(root, { newsProvider: () => ({ rows: [panel, { ...panel, id: 'c1', link: 'https://nsearchives.nseindia.com/corporate/correction.pdf', title: 'Correction to agreement terms', seen: NOW - 100, correctionOf: 'p1' }] }) }).build(input);
  ok(superseded.news.length === 2 && superseded.news.find((n) => n.title === panel.title).correction.status === 'superseded by saved correction', 'explicit correction reference marks prior story as superseded');
  const newStrike = temp(); complete(newStrike);
  putArchive(newStrike, '2026-10-14', [...fixtureRows('2026-10-14', 2), row('2026-10-14', { FinInstrmTp: 'STO', FinInstrmId: '203', StrkPric: 110, OptnTp: 'CE', OpnIntrst: 20 })]);
  const ns = await instance(newStrike).build(input);
  ok(ns.options.daily[1].ceOi === 140 && ns.options.daily[1].ceOiChange === null && !ns.options.daily[1].coverage.comparableRoster, 'new option strike is not treated as zero previous OI in aggregate change');
  const unverified = await instance(root, { intradayProvider: () => ({ futures: [{ ...quote, oiUnit: undefined }] }) }).build(input);
  ok(unverified.intraday.futures[0].buildUp === null && /units unverified/.test(unverified.intraday.futures[0].comparisonReason), 'unknown live OI units cannot be compared to published underlying units');
  const masterFile = path.join(root, 'test-master.csv');
  fs.writeFileSync(masterFile, 'EXCH_ID,SECURITY_ID,INSTRUMENT,UNDERLYING_SYMBOL,SM_EXPIRY_DATE,LOT_SIZE,STRIKE_PRICE,OPTION_TYPE\nNSE,101,FUTSTK,RELIANCE,2026-10-27,250,,\nNSE,201,OPTSTK,RELIANCE,2026-10-27,250,100,CE\nBSE,301,FUTSTK,RELIANCE,2026-10-27,250,,\nNSE,999,FUTIDX,NIFTY,2026-10-27,65,,\n');
  fs.utimesSync(masterFile, new Date(NOW - 1000), new Date(NOW - 1000));
  let reads = 0;
  const provider = M.createCachedIntraday({ masterFile, feedFn: () => ({ snapshot: (seg, id, t) => { reads++; assert.strictEqual(seg, 'NSE_FNO'); assert.strictEqual(t, NOW); return { last_price: 130, oi: 1300, priceAt: NOW - 100, oiAt: NOW - 100, connectionFresh: true, priceCurrent: true, oiCurrent: false }; } }) });
  const cp = provider({ symbol: 'RELIANCE', expiry: EXP, now: NOW });
  ok(reads === 2 && cp.futures.length === 1 && cp.options.length === 1 && !cp.futures[0].oiConnectionFresh && cp.futures[0].priceConnectionFresh, 'cache-only master/feed adapter preserves independent connection validity and exact futures lot');
  const staleMaster = provider({ symbol: 'RELIANCE', expiry: EXP, now: NOW + DAY });
  ok(staleMaster.missing.length === 1 && reads === 2, 'stale master does not identify current live contracts');

  const fetchRoot = temp(); let calls = 0;
  const fixtureFetch = async (url) => { calls++; await new Promise((r) => setTimeout(r, 10)); const stamp = /_(\d{8})_F_/.exec(url)[1], d = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6)}`; const b = zip(csv(fixtureRows(d, Number(d.slice(-2)) - 12))); return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => b }; };
  const a = instance(fetchRoot, { fetch: fixtureFetch }), b = instance(fetchRoot, { fetch: fixtureFetch });
  const pair = await Promise.all([a.build(input), b.build(input)]);
  ok(calls === 3 && pair.every((x) => x.futures.rows.length === 2), 'concurrent builders share one request per archive day');
  await a.build(input); ok(calls === 3, 'validated archive cache reused without network');
  const badRoot = temp(), bad = await instance(badRoot, { fetch: async () => ({ ok: false, status: 404 }) }).build(input);
  ok(bad.futures.rows.length === 0 && bad.missing.filter((x) => /HTTP 404/.test(x)).length === 3, 'missing official days remain explicit, no silent backward search');
  const wrongRoot = temp(), wrong = await instance(wrongRoot, { fetch: async () => ({ ok: true, headers: { get: () => null }, arrayBuffer: async () => zip(csv([row('2026-10-01')])) }) }).build(input);
  ok(wrong.coverage.archiveDays.length === 0 && !fs.existsSync(path.join(wrongRoot, 'data/stock-report-data/tmp-archives')), 'wrong-date HTTP content never enters cache');
  const unknown = await instance(root, { calendar: { ...calendar, yearCovered: () => false }, fetch: () => { throw new Error('must not fetch'); } }).build(input);
  ok(!unknown.sessions.length && unknown.missing.some((x) => /calendar coverage/.test(x)), 'unknown calendar year fails closed without archive requests');
  const monday = await instance(root).build({ ...input, now: Date.parse('2026-10-19T12:00:00+05:30') });
  ok(monday.sessions.join() === '2026-10-15,2026-10-16', 'weekends skipped using trading sessions, not calendar days');
  console.log(`stock-report-data: ${count} checks passed`);
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => {
  for (const dir of dirs) { const absolute = path.resolve(dir); assert.ok(absolute.startsWith(path.resolve(os.tmpdir()) + path.sep) && path.basename(absolute).startsWith('stock-report-data-')); fs.rmSync(absolute, { recursive: true, force: true }); }
});
