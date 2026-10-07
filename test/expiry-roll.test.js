'use strict';
/* @test:unit @test:regression — new module (03-10-2026, roadmap step 6): the 2940 watchlist rolls to the next
   expiry by itself. Fixture = 3 stocks cut from the real NSE F&O bhavcopy of 01-10-2026. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const ER = require('../expiry-roll.js');
console.log('expiry-roll\n');
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);

const zip = fs.readFileSync(path.join(__dirname, 'fixtures', 'fo-bhav-20261001-3stocks.csv.zip'));
const src = ER.parseBhav(ER.unzipFirst(zip));
ok(src.HDFCBANK.und === 720.4 && src.HDFCBANK.exp['2026-10-27'].size > 7 && src.HDFCBANK.exp['2026-11-23'], 'zip read without a library; UndrlygPric and listed strikes per expiry');
/* the hand-built 01-10 list is reproduced exactly — including the stocks with mixed strike steps */
ok(JSON.stringify(ER.pickStrikes(src.HDFCBANK.exp['2026-10-27'], src.HDFCBANK.und)) === '[690,700,710,720,730,740,750]', 'HDFCBANK: ATM ±3 = the list in use');
ok(JSON.stringify(ER.pickStrikes(src.CANBK.exp['2026-10-27'], src.CANBK.und)) === '[115,116,117,118,119,120,121]', 'CANBK: 117.5 (off the main step) is skipped, as in the list in use');
ok(JSON.stringify(ER.pickStrikes(src.OFSS.exp['2026-10-27'], src.OFSS.und)) === '[10100,10200,10300,10400,10500,10600,10700]', 'OFSS: 10250 (off the 100 step) is skipped, as in the list in use');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-')); const cfgFile = path.join(dir, 'ema-cross-watchlist.json');
const cfg0 = { about: 'x', expiry: '2026-10-27', builtAt: '2026-10-02', basis: 'b', lists: [{ list: '01 BANK', stocks: [{ symbol: 'HDFCBANK', strikes: [690, 700, 710, 720, 730, 740, 750] }, { symbol: 'CANBK', strikes: [115, 116, 117, 118, 119, 120, 121] }] }, { list: '02 IT', stocks: [{ symbol: 'OFSS', strikes: [1, 2, 3, 4, 5, 6, 7] }, { symbol: 'NOPE', strikes: [1, 2, 3, 4, 5, 6, 7] }] }] };
fs.writeFileSync(cfgFile, JSON.stringify(cfg0));
let clock = at('2026-10-27', 15, 0); const sent = []; let asked = [];
const R = ER.create({ cfgFile, dir: path.join(dir, 'roll'), now: () => clock, notify: (t) => sent.push(t),
  bhav: async (day) => { asked.push(day); if (day === '2026-10-27') return src; throw Object.assign(new Error('HTTP 404'), { code: 'NO_BHAV' }); } });
ok(!R.due().due && R.status().sessionsLeft === 0, 'expiry day before 17:30: not yet (contracts still trade)');
clock = at('2026-10-20', 12, 0); ok(!R.due().due && R.status().sessionsLeft === 4, '20-10: 4 sessions left (20-10 holiday not counted… 21,22,23,26)');
clock = at('2026-10-27', 17, 45);
(async () => {
  ok(R.due().due && !R.due().fallback, 'expiry day 17:45: due, bhavcopy first');
  const r = await R.tick();
  const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  ok(r.written && cfg.expiry === '2026-11-23' && cfg.rolledFrom === '2026-10-27' && /bhavcopy 2026-10-27/.test(cfg.basis), 'rolled to 23-11 from the expiry day\'s bhavcopy');
  ok(cfg.lists.length === 2 && cfg.lists[0].list === '01 BANK' && cfg.lists[1].stocks.map((s) => s.symbol).join() === 'OFSS,NOPE', 'same lists, same stocks, same order');
  ok(cfg.lists[0].stocks[0].strikes.length === 7 && cfg.lists[1].stocks[1].strikes.length === 0 && r.skipped.length === 1 && /NOPE/.test(r.skipped[0]), 'a stock with no contracts is kept with no strikes and reported');
  ok(fs.existsSync(path.join(dir, 'ema-cross-watchlist.2026-10-27.json')) && JSON.parse(fs.readFileSync(path.join(dir, 'ema-cross-watchlist.2026-10-27.json'), 'utf8')).expiry === '2026-10-27', 'old file kept as ema-cross-watchlist.2026-10-27.json (nothing deleted)');
  ok(sent.length === 1 && /2026-10-27 → 2026-11-23/.test(sent[0]) && /No orders/.test(sent[0]), 'Telegram note once, with the reminder about Kite / Upstox lists');
  ok(!R.due().due, 'after the roll: not due any more');
  /* bhavcopy not out yet on expiry day: it does NOT fall back to an older day's prices */
  fs.writeFileSync(cfgFile, JSON.stringify(cfg0)); asked = [];
  const R2 = ER.create({ cfgFile, dir: path.join(dir, 'roll2'), now: () => at('2026-10-27', 18, 0), bhav: async (day) => { asked.push(day); throw Object.assign(new Error('HTTP 404'), { code: 'NO_BHAV' }); } });
  const r2 = await R2.roll({ day: '2026-10-27' });
  ok(!r2.ok && asked.join() === '2026-10-27' && JSON.parse(fs.readFileSync(cfgFile, 'utf8')).expiry === '2026-10-27', 'bhavcopy not out: tries only the expiry day, writes nothing, retries later');
  /* preview (dry run) uses the latest bhavcopy out and writes nothing to config */
  const R3 = ER.create({ cfgFile, dir: path.join(dir, 'roll3'), now: () => at('2026-10-03', 12, 0), bhav: async (day) => { if (day === '2026-10-01') return src; throw new Error('HTTP 404'); } });
  const p = await R3.roll({ write: false });
  ok(p.ok && p.written === false && p.newExpiry === '2026-11-23' && JSON.parse(fs.readFileSync(cfgFile, 'utf8')).expiry === '2026-10-27' && fs.existsSync(path.join(dir, 'roll3', 'preview.json')), 'preview: next list from the 01-10 bhavcopy, config untouched');
  /* a stock NSE newly put in F&O (in the bhavcopy, in no list) is added to "17 NEW F&O" (04-10: 213 stocks, 3 were missing) */
  const cfgN = { ...cfg0, lists: [{ list: '01 BANK', stocks: [{ symbol: 'HDFCBANK', strikes: [] }, { symbol: 'CANBK', strikes: [] }] }] };
  fs.writeFileSync(cfgFile, JSON.stringify(cfgN));
  const R5 = ER.create({ cfgFile, dir: path.join(dir, 'roll5'), now: () => at('2026-10-27', 18, 0), bhav: async () => src });
  const r5 = await R5.roll({ day: '2026-10-27' });
  const c5 = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  ok(r5.ok && r5.added.join() === 'OFSS' && c5.lists.length === 2 && c5.lists[1].list === ER.NEW_LIST && c5.lists[1].stocks[0].symbol === 'OFSS' && c5.lists[1].stocks[0].strikes.length === 7 && /new F&O stock/.test(c5.about), 'a new F&O stock (OFSS here) goes into "17 NEW F&O" with its 7 strikes');
  /* too many stocks unplaced → refused, file untouched */
  const bad = { HDFCBANK: src.HDFCBANK };
  const big = { ...cfg0, lists: [{ list: 'X', stocks: Array.from({ length: 30 }, (_, i) => ({ symbol: i ? 'S' + i : 'HDFCBANK', strikes: [] })) }] };
  fs.writeFileSync(cfgFile, JSON.stringify(big));
  const R4 = ER.create({ cfgFile, dir: path.join(dir, 'roll4'), now: () => at('2026-10-27', 18, 0), bhav: async () => bad });
  const r4 = await R4.roll({ day: '2026-10-27' });
  ok(!r4.ok && /not written/.test(r4.error) && JSON.parse(fs.readFileSync(cfgFile, 'utf8')).expiry === '2026-10-27', 'more than 21 stocks unplaced: refused, old list kept');
  const srcTxt = fs.readFileSync(path.join(__dirname, '..', 'expiry-roll.js'), 'utf8');
  ok(!/placeOrder|\/orders|unlinkSync|rmSync/.test(srcTxt), 'no order code, no file deletes');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
