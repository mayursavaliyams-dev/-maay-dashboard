'use strict';
/* @test:unit — new module (03-10-2026, roadmap step 4): AmiBroker signals into the bot — direction per stock,
   beside the bot's EMA state, 1–10 score, CALL/PUT/WAIT, alert once at 8+, stale-file flag. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const AF = require('../ami-feed.js');
console.log('ami-feed\n');
const at = (d, hh, mm) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00+05:30`);

ok(AF.parseAmiTime('05-10-2026 10:25:00').day === '2026-10-05' && AF.parseAmiTime('05-10-2026 10:25:00').hm === '10:25' && AF.parseAmiTime('2026-10-05 9:05').hm === '09:05', 'AmiBroker time read in both date formats');
ok(AF.dirOf({ side: 'BUY', opt_type: 'CE' }) === 1 && AF.dirOf({ side: 'BUY', opt_type: 'PE' }) === -1 && AF.dirOf({ side: 'SELL', opt_type: 'PE' }) === 1 && AF.dirOf({ side: 'SELL', opt_type: '' }) === -1, 'direction: BUY CE / SELL PE = up, BUY PE / SELL stock = down');
ok(AF.botState({ e9: 3, e21: 2, e50: 1, ltp: 4 }) === 1 && AF.botState({ e9: 1, e21: 2, e50: 3, ltp: 0.5 }) === -1 && AF.botState({ e9: 3, e21: 2, e50: 1, ltp: 0.5 }) === 0 && AF.botState({ e9: 1 }) === null, 'bot EMA 9/21/50 state: up / down / mixed / no prices');

const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'af-')); const cfgFile = path.join(cfgDir, 'wl.json');
fs.writeFileSync(cfgFile, JSON.stringify({ lists: [{ list: '01', stocks: [{ symbol: 'AAA' }, { symbol: 'BBB' }, { symbol: 'CCC' }, { symbol: 'DDD' }] }] }));
let clock = at('2026-10-05', 10, 30), mtime = at('2026-10-05', 10, 25);
const R = (symbol, tf, side, t, bars, extra = {}) => ({ symbol, timeframe: tf, side, signal_time: t, bars, status: 'running', dead: false, flags: [], segment: extra.opt_type ? 'stock_option' : 'stock', underlying: extra.u || symbol, opt_type: extra.opt_type || '', entry: 1, stop: 1, target: 1, ltp: 1, ...extra });
const rows = [
  R('AAA', '5m', 'BUY', '05-10-2026 10:20:00', 2), R('AAA', '15m', 'BUY', '05-10-2026 10:15:00', 1), R('AAA261027C100', '5m', 'BUY', '05-10-2026 10:20:00', 2, { u: 'AAA', opt_type: 'CE' }),
  R('BBB', '5m', 'BUY', '05-10-2026 10:20:00', 2), R('BBB261027C50', '15m', 'BUY', '05-10-2026 10:15:00', 1, { u: 'BBB', opt_type: 'PE' }),
  R('CCC', '5m', 'SELL', '05-10-2026 09:30:00', 15),
  R('DDD', '5m', 'BUY', '02-10-2026 10:20:00', 2),                         // another day — ignored
  R('ZZZ', '5m', 'BUY', '05-10-2026 10:20:00', 2),                         // not an F&O stock of the list — ignored
  R('AAA', '1d', 'SELL', '05-10-2026 00:00:00', 0),                        // daily rows are not scored here
];
const items = new Map([['S:AAA', { e9: 3, e21: 2, e50: 1, ltp: 4 }], ['S:CCC', { e9: 3, e21: 2, e50: 1, ltp: 4 }]]);
const sent = [];
const A = AF.create({ now: () => clock, cfgFile, EX: { S: { items } }, notify: (t) => sent.push(t), loadRows: () => ({ rows, meta: { mtime, build: 'v4', count: rows.length, error: null } }) });
let v = A.view();
const a = v.rows.find((r) => r.symbol === 'AAA'), b = v.rows.find((r) => r.symbol === 'BBB'), c = v.rows.find((r) => r.symbol === 'CCC');
ok(v.rows.length === 3 && !v.rows.some((r) => r.symbol === 'DDD' || r.symbol === 'ZZZ'), 'only the session\'s running signals of the F&O list');
ok(a.score === 9 && a.side === 'CALL' && a.sign === '+' && a.bot === 'UP' && a.ami.length === 3, 'AAA: AmiBroker 5m+15m+CE all up and bot EMA up → 9/10 CALL');
ok(b.conflict && b.side === 'WAIT' && b.score <= 5, 'BBB: AmiBroker stock BUY but PE BUY → disagreement → WAIT');
ok(c.sign === '−' && c.bot === 'UP' && c.score === 1 && c.side === 'WAIT', 'CCC: AmiBroker SELL, bot EMA up, old signal → 1/10 WAIT (never forced to PUT)');
ok(v.rows[0].symbol === 'AAA' && v.rows.every((r) => r.score >= 1 && r.score <= 10 && ['CALL', 'PUT', 'WAIT'].includes(r.side) && ['+', '−'].includes(r.sign)), 'every row has 1–10, +/−, CALL/PUT/WAIT; best first');
A.tick(); A.tick();
ok(sent.length === 1 && /AAA CALL 9\/10/.test(sent[0]) && /no order/i.test(sent[0]), 'alert sent once for a score of 8+ (not repeated next minute)');
ok(A.status().writing === true && A.status().ageMin === 5, 'file written 5 min ago: AmiBroker is writing');
clock = at('2026-10-05', 11, 0);
ok(A.status().writing === false && A.status().market === true, 'file 35 min old in market hours: not writing (Data Panel flags it)');
clock = at('2026-10-04', 12, 0);                                          // Sunday → last session is Friday 02-10? 02-10 is a holiday → 01-10
v = A.view(); ok(v.day === '2026-10-01' && v.today === false, 'market shut: the last session is shown (holiday skipped)');
sent.length = 0; A.tick(); ok(sent.length === 0, 'no alerts outside market hours');
const src = fs.readFileSync(path.join(__dirname, '..', 'ami-feed.js'), 'utf8');
ok(!/placeOrder|\/orders|place-guarded/i.test(src), 'no order code (alert only)');
console.log(`\n${n} assertions passed`);
