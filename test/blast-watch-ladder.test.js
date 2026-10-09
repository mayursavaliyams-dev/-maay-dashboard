'use strict';
/* @test:unit @test:regression — 09-10-2026 (docs/203): the Blast Watch strike ladder is re-centred on the last price
   before every session (ATM ±3), moves to the next expiry the session after an expiry, never changes during a session,
   and every reader of the minute record copes with a new keys header. No broker call: a fake contract master and a
   fake history are used; every file is in a temp directory. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path'); const zlib = require('zlib');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const BL = require('../blast-ladder.js');
const BW = require('../blast-watch.js');
const cal = require('../market-calendar.js');
console.log('blast-watch ladder\n');
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);
const gzLines = (objs) => zlib.gzipSync(objs.map((o) => JSON.stringify(o)).join('\n') + '\n');

/* ── pure parts ── */
{
  /* a record with TWO keys headers (a restart that changed the key order): the newest price per stock wins */
  const buf = Buffer.concat([gzLines([{ keys: ['S:AAA', 'S:BBB', 'AAA|CE|130|2026-10-27'], o: [120, 50, 5], at: 1 }]), gzLines([{ m: 556, t: 10, p: [121, 50.5, 5.2] }]),
    gzLines([{ keys: ['AAA|CE|130|2026-10-27', 'S:BBB', 'S:AAA'], o: [5, 50, 120], at: 2 }]), gzLines([{ m: 929, t: 20, p: [6, 51, 182.4] }, { m: 930, t: 30, p: [6, null, 182.6] }])]);
  const px = BL.lastStockPrices(buf);
  ok(px.get('AAA').p === 182.6 && px.get('AAA').m === 930 && px.get('BBB').p === 51 && px.size === 2, `last stock prices across two headers: AAA ${px.get('AAA').p} (15:30), BBB ${px.get('BBB').p} (null skipped)`);
  ok(BL.sessionsLeft('2026-10-27', '2026-10-27', cal) === 0 && BL.sessionsLeft('2026-10-26', '2026-10-27', cal) === 1 && BL.sessionsLeft('2026-10-19', '2026-10-27', cal) === 5,
    'sessions to expiry: 0 on the day, 1 the day before, 5 from 19-10 (20-10 is an NSE holiday)');
  const ex = ['2026-10-27', '2026-11-24'];
  ok(BL.chooseExpiry(ex, '2026-10-27', cal, 0) === '2026-10-27' && BL.chooseExpiry(ex, '2026-10-26', cal, 2) === '2026-11-24' && BL.chooseExpiry(ex, '2026-10-23', cal, 2) === '2026-10-27',
    'expiry: kept through its expiry day with minSessionsLeft 0; with 2 the day before rolls, 23-10 (2 left) does not');
}

/* ── a fake world: contract master, record, watchlist ── */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bwl-'));
const cfgFile = path.join(root, 'ema-cross-watchlist.json'), bwDir = path.join(root, 'blast-watch'), minDir = path.join(bwDir, 'min'), btstDir = path.join(root, 'btst');
fs.mkdirSync(minDir, { recursive: true }); fs.mkdirSync(btstDir, { recursive: true });
const grid = (from, to, step) => { const a = []; for (let k = from; k <= to + 1e-9; k += step) a.push(Math.round(k * 100) / 100); return a; };
const ROWS = {
  AAA: [...['2026-10-27', '2026-11-24'].flatMap((e) => grid(50, 300, 10).flatMap((k) => ['CE', 'PE'].map((t) => ({ expiry: e, strike_price: k, option_type: t, exchange: 'NSE' })))),
        ...grid(60, 290, 10).map((k) => ({ expiry: '2026-10-29', strike_price: k + 5, option_type: 'CE', exchange: 'BSE' }))],   // BSE stock options: another expiry, other strikes
  BBB: ['2026-10-27', '2026-11-24'].flatMap((e) => grid(30, 80, 2.5).flatMap((k) => ['CE', 'PE'].map((t) => ({ expiry: e, strike_price: k, option_type: t, exchange: 'NSE' })))),
};
let masterBroken = false;
const master = { contracts: (sym, { today }) => { if (masterBroken) throw new Error("ENOENT: no such file or directory, stat 'api-scrip-master-detailed.csv'"); return (ROWS[sym] || []).filter((r) => r.expiry >= today); }, age: () => ({ exists: true, hours: 5 }) };
const cfg0 = { about: 'hand-built', expiry: '2026-10-27', builtAt: '2026-10-02', basis: 'bhav 01-10', lists: [{ list: '01 A', stocks: [{ symbol: 'AAA', strikes: [100, 110, 120, 130, 140, 150, 160] }] }, { list: '02 B', stocks: [{ symbol: 'BBB', strikes: [42.5, 45, 47.5, 50, 52.5, 55, 57.5] }] }] };
const writeCfg = (c) => fs.writeFileSync(cfgFile, JSON.stringify(c));
const readCfg = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
const strikesOf = (c, sym) => c.lists.flatMap((L) => L.stocks).find((s) => s.symbol === sym).strikes;
/* the record of 08-10: AAA closed 182.6 (ATM 180), BBB 50 (unchanged centre) */
fs.writeFileSync(path.join(minDir, '2026-10-08.jsonl.gz'), Buffer.concat([gzLines([{ keys: ['S:AAA', 'S:BBB'], o: [130, 50], at: 1 }]), gzLines([{ m: 929, t: at('2026-10-08', 15, 29), p: [181, 50.1] }]), gzLines([{ m: 930, t: at('2026-10-08', 15, 30), p: [182.6, 50] }])]));
let clock = at('2026-10-09', 8, 0);
const mk = (o = {}) => BL.create({ cfgFile, blastDir: bwDir, btstDir, master: () => master, now: () => clock, ...o });

/* ── re-centre before the session ── */
writeCfg(cfg0);
let L = mk(); let r = L.ensure(); let c = readCfg();
ok(r.ok && r.built && r.target === '2026-10-09' && c.ladder.for === '2026-10-09' && c.expiry === '2026-10-27', `08:00 on 09-10: built for the 09-10 session (${r.contracts} contracts, ${r.changed} stock moved)`);
ok(JSON.stringify(strikesOf(c, 'AAA')) === '[150,160,170,180,190,200,210]', `AAA re-centred on its 08-10 close 182.6: ${strikesOf(c, 'AAA').join(' ')} (was 100–160 — its ATM 180 was outside)`);
ok(JSON.stringify(strikesOf(c, 'BBB')) === JSON.stringify(cfg0.lists[1].stocks[0].strikes) && r.unchanged === 1, 'BBB did not move: same 7 strikes, counted unchanged');
ok(c.lists.map((x) => x.list).join() === '01 A,02 B' && /blast-watch 2026-10-08/.test(c.basis) && fs.existsSync(path.join(bwDir, 'ladder', '2026-10-09.json')) && fs.existsSync(path.join(bwDir, 'ladder', 'original-2026-10-02-2026-10-27.json')),
  'same lists in the same order; basis names the record; the session\'s ladder and the hand-built original kept under data/blast-watch/ladder/');
ok(!L.ensure().built && /already built/.test(L.ensure().why), 'called again: already built for the session — nothing rewritten');

/* ── never during a session ── */
writeCfg({ ...readCfg(), ladder: { for: '2026-10-08' } }); const before = fs.readFileSync(cfgFile, 'utf8');
clock = at('2026-10-09', 10, 0); fs.writeFileSync(path.join(minDir, '2026-10-09.jsonl.gz'), gzLines([{ keys: ['S:AAA'], o: [182], at: 1 }]));
r = mk().ensure({ force: true });
ok(!r.built && /already being recorded/.test(r.why) && fs.readFileSync(cfgFile, 'utf8') === before, '10:00, the session already recorded: the list is kept (even forced) — keys never change mid-session');
fs.unlinkSync(path.join(minDir, '2026-10-09.jsonl.gz'));
r = mk().ensure();
ok(r.built && r.target === '2026-10-09', 'started at 10:00 with nothing recorded yet today: built (no keys written yet)');

/* ── the live price is used when it is newer than the record ── */
clock = at('2026-10-09', 15, 45);
r = mk().ensure({ live: (s) => (s === 'BBB' ? { p: 61.2, at: at('2026-10-09', 15, 30) } : null) }); c = readCfg();
ok(r.built && r.target === '2026-10-12' && JSON.stringify(strikesOf(c, 'BBB')) === '[52.5,55,57.5,60,62.5,65,67.5]', `15:45 Friday: built for Monday 12-10; BBB centred on today's live 61.2 (newer than the 08-10 record): ${strikesOf(c, 'BBB').join(' ')}`);
ok(r.basis.includes('1 from ema-cross live') && r.basis.includes('1 from blast-watch 2026-10-08'), 'basis counts where each price came from');

/* ── BTST carry ── */
fs.writeFileSync(path.join(btstDir, 'picks-2026-10-12.json'), JSON.stringify({ day: '2026-10-12', exitDay: '2026-10-13', picks: [{ key: 'AAA|PE|100|2026-10-27' }, { key: 'AAA|CE|999|2026-10-27' }] }));
clock = at('2026-10-12', 15, 45); r = mk().ensure(); c = readCfg();
ok(r.built && r.carried.join() === 'AAA|PE|100|2026-10-27' && strikesOf(c, 'AAA')[0] === 100, 'a BTST pick for the next session stays listed (its morning outcome needs a price); an unlisted strike is not invented');

/* ── rollover ── */
clock = at('2026-10-26', 8, 0); r = mk().ensure(); c = readCfg();
ok(r.built && c.expiry === '2026-10-27', '26-10 (1 session left): the expiring month is kept (expiry-week minutes are what Blast Watch is for)');
clock = at('2026-10-27', 8, 0); r = mk().ensure(); c = readCfg();
ok(r.built && c.expiry === '2026-10-27' && !r.rolledFrom, '27-10, expiry day: still the October contracts');
clock = at('2026-10-26', 8, 0); writeCfg({ ...readCfg(), ladder: { for: 'x' } });
r = mk({ options: { minSessionsLeft: 2 } }).ensure(); c = readCfg();
ok(r.built && c.expiry === '2026-11-24' && r.rolledFrom === '2026-10-27', 'minSessionsLeft 2 (the literal "≥ 2 sessions left" rule): 26-10 already rolls to November');
writeCfg({ ...readCfg(), expiry: '2026-10-27', ladder: { for: '2026-10-27' } });
clock = at('2026-10-27', 15, 45); r = mk().ensure();
ok(r.deferred && !r.built && readCfg().expiry === '2026-10-27', 'expiry evening 15:45: left to expiry-roll (NSE bhavcopy, new F&O stocks) — deferred');
clock = at('2026-10-27', 21, 5); r = mk().ensure(); c = readCfg();
ok(r.built && r.target === '2026-10-28' && c.expiry === '2026-11-24' && c.rolledFrom === '2026-10-27' && c.ladder.rolledFrom === '2026-10-27', 'after 21:00 with no roll by expiry-roll: rolled to 24-11 for the 28-10 session');
ok(strikesOf(c, 'AAA').every((k) => k % 10 === 0), 'NSE strikes only: BSE\'s 29-10 stock options (another expiry, 5-offset strikes) neither won the expiry vote nor leaked in');
/* a file rolled by expiry-roll (no ladder block) is re-centred the next session */
writeCfg({ ...cfg0, expiry: '2026-11-24', builtAt: '2026-10-27', rolledFrom: '2026-10-27' });
clock = at('2026-10-28', 8, 0); r = mk().ensure(); c = readCfg();
ok(r.built && c.expiry === '2026-11-24' && c.rolledFrom === '2026-10-27' && fs.existsSync(path.join(bwDir, 'ladder', 'original-2026-10-27-2026-11-24.json')), 'an expiry-roll file is re-centred next session, its original kept');

/* ── refused: the old list stays ── */
writeCfg(cfg0); const keep = fs.readFileSync(cfgFile, 'utf8'); clock = at('2026-10-09', 8, 0);
masterBroken = true; r = mk().ensure(); masterBroken = false;
ok(!r.ok && /contract master/.test(r.error) && fs.readFileSync(cfgFile, 'utf8') === keep, 'no contract master: not written, the error is returned');
writeCfg({ ...cfg0, lists: [...cfg0.lists, { list: '03 C', stocks: [{ symbol: 'ZZZ', strikes: [1, 2, 3] }] }] }); const keep2 = fs.readFileSync(cfgFile, 'utf8');
r = mk({ options: { maxSkipped: 0 } }).ensure();
ok(!r.ok && /could not be placed/.test(r.error) && fs.readFileSync(cfgFile, 'utf8') === keep2, 'too many stocks unplaced (ZZZ has no contracts): refused, old list kept');
r = mk({ options: { maxContracts: 20 } }).ensure();
ok(!r.ok && /over the 20 limit/.test(r.error), 'over the contract limit (the Dhan feed has 5,000 slots, shared): refused');

/* ── key-header compatibility: the record and its readers ── */
{
  const dir = path.join(root, 'bw2'); const D = '2026-10-21';
  let t = at(D, 9, 16);
  const item = (key, ltp) => { const [sym, type, k, exp] = key.split('|'); return key.startsWith('S:') ? { key, kind: 'STOCK', sym: key.slice(2), ltp, at: t, q: { o: ltp, v: 10 } } : { key, kind: type, type, sym, strike: Number(k), expiry: exp, ltp, at: t, q: { o: ltp, v: 10, oi: 100, bid: ltp - 0.05, ask: ltp + 0.05 } }; };
  const A = ['S:AAA', 'AAA|CE|180|2026-10-27', 'AAA|PE|180|2026-10-27'], B = ['S:AAA', 'AAA|CE|190|2026-10-27', 'AAA|PE|180|2026-10-27'];
  const EX = { S: { items: new Map() } }; const setItems = (keys, f) => { EX.S.items = new Map(keys.map((k) => [k, item(k, f(k))])); };
  const W = BW.create({ EX, now: () => t, calendar: cal, dir, cfgFile });
  for (let m = 16; m <= 18; m++) { t = at(D, 9, m); setItems(A, (k) => (k.startsWith('S:') ? 180 : 4 + m / 100)); W.tick(); }
  for (let m = 19; m <= 21; m++) { t = at(D, 9, m); setItems(B, (k) => (k.startsWith('S:') ? 185 : 3 + m / 100)); W.tick(); }   // a key set change (only a restart can do it now)
  const f = path.join(dir, 'min', `${D}.jsonl.gz`), buf = fs.readFileSync(f);
  const lines = zlib.gunzipSync(buf).toString('utf8').trim().split('\n').map((x) => JSON.parse(x));
  ok(lines.filter((x) => x.keys).length === 2 && JSON.stringify(lines[4].keys) === JSON.stringify(B) && W.status().keyHeadersToday === 2, 'a changed key set writes a new {keys,o,at} header line before its first minute (status shows 2 headers)');
  ok(W.status().ladder && W.status().ladder.expiry === readCfg().expiry, 'status names the ladder the contracts come from');
  const sum = BW.summarise(buf);
  ok(sum.contracts === 3, `blast-watch day summary: 3 contracts across both headers (${sum.contracts})`);
  const ODF = require('../tools/opening-drive-forward.js'); const rec = ODF.parseRecording(buf);
  ok(rec.headers === 2 && rec.series('AAA|CE|180|2026-10-27').length === 3 && rec.series('AAA|CE|190|2026-10-27').length === 3 && rec.series('AAA|PE|180|2026-10-27').length === 6 && rec.series('S:AAA').at(-1).p === 185,
    'opening-drive-forward reader: per-header index — the dropped key ends, the new key starts, the kept key runs on');
  const { AlertsEngine } = require('../alerts-engine.js');
  const fake = { dirs: { blastMin: path.join(dir, 'min') }, mkt: {}, _in() {} };
  const st = AlertsEngine.prototype.readStockMinutes.call(fake, D);
  const OPEN = 9 * 60 + 15;
  ok(st.c.get('AAA|CE|180|2026-10-27').p[16 - 15] > 0 && st.c.get('AAA|CE|190|2026-10-27').p[21 - 15] > 0 && Number.isNaN(st.c.get('AAA|CE|180|2026-10-27').p[21 - 15]) && st.coverage === 1 && OPEN === 555,
    'alerts-engine reader: prices land under the right key on each side of the new header; coverage measured on the current keys');
  const prob = require('../alerts-prob.js');
  const tbl = prob.build({ stockDir: path.join(dir, 'min'), indexDir: path.join(dir, 'none'), calendar: cal });
  ok(tbl.window.STOCK.sessions <= 1 && tbl.skipped && typeof tbl.skipped === 'object', 'alerts-prob reader: reads the two-header day without error');
  /* next session: a new day file, starting with its own header */
  t = at('2026-10-22', 9, 16); setItems(B, () => 2); W.tick();
  const l2 = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'min', '2026-10-22.jsonl.gz'))).toString('utf8').trim().split('\n').map((x) => JSON.parse(x));
  ok(Array.isArray(l2[0].keys) && l2.length === 2, 'next session: its file begins with its own keys header');
}

/* ── ema-cross: the ladder runs before the items are built, and the evening read includes the new contracts ── */
(async () => {
  const exDir = path.join(root, 'ex'); fs.mkdirSync(exDir, { recursive: true });
  writeCfg(cfg0); clock = at('2026-10-09', 15, 45);
  const reads = [];
  const hist = { resolve: (s) => ({ securityId: 'EQ' + s, segment: 'NSE_EQ' }), resolveOption: (s, o) => ({ securityId: `${s}${o.strike}${o.type}`, segment: 'NSE_FNO', instrument: 'OPTSTK' }),
    intraday: async (d) => { reads.push(d.securityId); return []; } };
  const real = mk(); let calls = 0;
  const wrapped = { ensure: (o) => (++calls === 1 ? { ok: true, built: false, why: 'test: old list for today' } : real.ensure(o)) };
  const ex = require('../ema-cross.js')(null, { dir: exDir, hist, quoteBatch: null, cfgFile, noTimer: true, upstox: null, ladder: wrapped });
  await ex.eveningWarm('2026-10-09');
  ok(calls === 2 && readCfg().ladder.for === '2026-10-12', 'evening: ema-cross asked the ladder for Monday\'s list');
  ok(ex.E.ladderAdded === 10 && reads.includes('AAA200CE') && reads.includes('AAA210PE') && !ex.S.items.has('AAA|CE|200|2026-10-27'), `the 10 new contracts (AAA 170–210 CE+PE) were read in the evening history pass (${ex.E.ladderAdded}); today's items untouched`);
  const ex2 = require('../ema-cross.js')(null, { dir: path.join(root, 'ex2'), hist, quoteBatch: null, cfgFile, noTimer: true, upstox: null, ladder: real });
  await ex2.eveningWarm('2026-10-12');
  ok(ex2.S.items.has('AAA|CE|210|2026-10-27') && !ex2.S.items.has('AAA|CE|100|2026-10-27') && ex2.S.items.size === 2 + 28 && ex2.view().ladder.file.for === '2026-10-12', 'next session: the items are the re-centred ladder (keys keep the SYM|TYPE|K|EXPIRY form)');
  const src = fs.readFileSync(path.join(__dirname, '..', 'blast-ladder.js'), 'utf8');
  ok(!/placeOrder|\/orders|unlinkSync|rmSync|quoteBatch|fetch\(/.test(src), 'blast-ladder: no order code, no broker call, no file deletes');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
