'use strict';
/**
 * reaction-ladder.js — owner 2026-10-13: ICICIGI reaction day 15-Oct, ATM ±3 of the 27 OCT 2026 options on the WebSocket
 * from 09:15, re-centred on the live price (docs/258 §4).
 *
 * @test:unit @test:regression @test:failure
 *
 * Fake ws-bars (routes + opts + registerOptions with replace semantics) + fake feed + a fake contract list. Pins:
 * not before 09:15 / not on a day outside from-to; a +6 % gap open re-centres to the new ATM (±3 = 14 contracts);
 * contracts are only ADDED (never dropped when the price moves); a restart's replace:'STOCK' drop is healed next minute;
 * no live price → nothing registered, with the reason; the shipped config has ICICIGI 14-15 Oct, 27 OCT 2026, ±3.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ReactionLadder } = require('../reaction-ladder.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const at = (s) => Date.parse(s + '+05:30');

const STRIKES = Array.from({ length: 40 }, (_, i) => 1400 + i * 20);   // 1400 … 2180
const contracts = () => STRIKES.flatMap((k, i) => [{ securityId: String(1000 + i * 2), exchange: 'NSE', optionType: 'CE', strike: k }, { securityId: String(1001 + i * 2), exchange: 'NSE', optionType: 'PE', strike: k }]);
function fakeWs() {
  const opts = new Map(), routes = new Map([['NSE_EQ:21770', { kind: 'STOCK', key: 'ICICIGI', seg: 'NSE_EQ', id: 21770 }]]);
  return { opts, routes, registerOptions(list, { replace = null } = {}) {
    if (replace) { const keep = new Set(list.map((o) => o.key)); for (const [k, o] of opts) if (o.meta.src === replace && !keep.has(k)) opts.delete(k); }
    let a = 0; for (const o of list) { const h = opts.get(o.key); if (h && h.id === Number(o.id)) continue; opts.set(o.key, { key: o.key, id: Number(o.id), seg: o.seg, meta: { sym: o.sym, type: o.type, strike: o.strike, expiry: o.expiry, src: o.src } }); a++; }
    return a; } };
}
const feed = (price) => ({ last: new Map([['NSE_EQ:21770', { last_price: price }]]) });
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'reaction-ladder-'));
const CFG = path.join(TMP, 'r.json');
fs.writeFileSync(CFG, JSON.stringify({ symbols: [{ symbol: 'ICICIGI', from: '2026-10-14', to: '2026-10-15', expiry: '2026-10-27', strikesEachSide: 3 }] }));
const quiet = { log() {}, warn() {} };

const W = fakeWs(); let F = feed(1700);
/* yesterday's ladder (ema-cross, re-centred on the 14-Oct close 1700): 1640 … 1760 */
W.registerOptions(STRIKES.filter((k) => k >= 1640 && k <= 1760).flatMap((k) => ['CE', 'PE'].map((t) => ({ key: `ICICIGI|${t}|${k}|2026-10-27`, seg: 'NSE_FNO', id: 1000 + STRIKES.indexOf(k) * 2 + (t === 'PE' ? 1 : 0), sym: 'ICICIGI', type: t, strike: k, expiry: '2026-10-27', src: 'STOCK' }))), { replace: 'STOCK' });
const R = new ReactionLadder({ file: CFG, wsBarsFn: () => W, feedFn: () => F, contractsOf: contracts, log: quiet });

ok(R.run(at('2026-10-15T09:14:00')).length === 0, 'before 09:15: nothing runs');
ok(R.run(at('2026-10-16T10:00:00')).length === 0 && R.run(at('2026-10-13T10:00:00')).length === 0, 'outside 14-15 Oct: nothing runs');
F = feed(1805);   // +6.2 % gap open on the results
let r = R.run(at('2026-10-15T09:15:05'));
const keys = () => [...W.opts.keys()].filter((k) => k.startsWith('ICICIGI|')).map((k) => k.split('|').slice(1, 3).join(' ')).sort();
ok(r[0].atm === 1800 && r[0].added === 10, `gap open 1805: ATM 1800, ±3 = 1740…1860 = 14 contracts, 4 already on the ladder (1740/1760 CE+PE) → 10 new — added ${r[0].added}`);
ok(['1780', '1800', '1820', '1840', '1860'].every((k) => W.opts.has(`ICICIGI|CE|${k}|2026-10-27`) && W.opts.has(`ICICIGI|PE|${k}|2026-10-27`)), 'the new ATM ±3 CE and PE are on the WebSocket with src STOCK (alerts + WS candles see them)');
ok(W.opts.get('ICICIGI|CE|1800|2026-10-27').meta.src === 'STOCK' && W.opts.get('ICICIGI|CE|1800|2026-10-27').seg === 'NSE_FNO', 'key shape SYM|CE|K|EXPIRY, NSE_FNO, src STOCK = the ladder\'s own');
F = feed(1702);   // falls back
r = R.run(at('2026-10-15T11:00:00'));
ok(r[0].atm === 1700 && W.opts.has('ICICIGI|CE|1860|2026-10-27') && W.opts.has('ICICIGI|CE|1640|2026-10-27'), 'the price falls back to 1702: ATM 1700 — the earlier contracts are KEPT (candles never stop mid-day)');
/* a bot restart: ema-cross re-registers its morning ladder with replace 'STOCK' → the added contracts are dropped */
W.registerOptions(STRIKES.filter((k) => k >= 1640 && k <= 1760).flatMap((k) => ['CE', 'PE'].map((t) => ({ key: `ICICIGI|${t}|${k}|2026-10-27`, seg: 'NSE_FNO', id: 1000 + STRIKES.indexOf(k) * 2 + (t === 'PE' ? 1 : 0), sym: 'ICICIGI', type: t, strike: k, expiry: '2026-10-27', src: 'STOCK' }))), { replace: 'STOCK' });
F = feed(1806);
r = R.run(at('2026-10-15T11:01:00'));
ok(W.opts.has('ICICIGI|CE|1800|2026-10-27') && r[0].added > 0, 'after a restart\'s replace the next minute re-adds the ATM ±3 (self-healing)');
const R2 = new ReactionLadder({ file: CFG, wsBarsFn: () => W, feedFn: () => ({ last: new Map() }), contractsOf: contracts, log: quiet });
r = R2.run(at('2026-10-15T09:15:05'));
ok(r[0].added === 0 && /no live price/.test(r[0].why), 'no live price yet → nothing registered, the reason is kept');
const shipped = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'reaction-ladder.json'), 'utf8'));
const ic = shipped.symbols.find((x) => x.symbol === 'ICICIGI');
ok(ic && ic.from === '2026-10-14' && ic.to === '2026-10-15' && ic.expiry === '2026-10-27' && ic.strikesEachSide === 3, 'config/reaction-ladder.json: ICICIGI 14-15 Oct, 27 OCT 2026, ATM ±3 (owner order)');
/* AUTO RULE (owner 2026-10-13): from auto.from, every F&O stock with results today / yesterday (results-watch) */
{
  const WD = path.join(TMP, 'rw'); fs.mkdirSync(WD);
  fs.writeFileSync(path.join(WD, '2026-10-16-watch.json'), JSON.stringify({ items: [
    { symbol: 'HDFCLIFE', meetingDate: '2026-10-15', reactionSession: '2026-10-16', state: 'SCHEDULED' },   // results yesterday
    { symbol: 'DLF', meetingDate: '2026-10-16', reactionSession: '2026-10-19', state: 'SCHEDULED' },        // results today
    { symbol: 'PNB', meetingDate: '2026-10-16', reactionSession: '2026-10-19', state: 'POSTPONED' },        // postponed → no
    { symbol: 'WIPRO', meetingDate: '2026-10-19', reactionSession: '2026-10-20', state: 'SCHEDULED' },      // later → no
    { symbol: 'NOFNO', meetingDate: '2026-10-16', reactionSession: '2026-10-19', state: 'SCHEDULED' },      // no listed option → no
    { symbol: 'BSEONLY', meetingDate: '2026-10-16', reactionSession: '2026-10-19', state: 'SCHEDULED' },    // only BSE expiries → no
    { symbol: 'ICICIGI', meetingDate: '2026-10-15', reactionSession: '2026-10-16', state: 'SCHEDULED' },    // explicit row wins
  ] }));
  const AC = path.join(TMP, 'auto.json');
  fs.writeFileSync(AC, JSON.stringify({ auto: { enabled: true, from: '2026-10-16', strikesEachSide: 3 }, symbols: [{ symbol: 'ICICIGI', from: '2026-10-14', to: '2026-10-16', expiry: '2026-10-27', strikesEachSide: 2 }] }));
  const exp = (u) => (u === 'NOFNO' ? [] : u === 'BSEONLY' ? ['2026-10-29'] : ['2026-10-13', '2026-10-27', '2026-10-29', '2026-11-26']);
  const cOf = (u, e) => (u === 'BSEONLY' ? [{ securityId: '9', exchange: 'BSE', optionType: 'CE', strike: 100 }] : e === '2026-10-27' ? contracts() : []);
  const A = new ReactionLadder({ file: AC, watchDir: WD, wsBarsFn: () => W, feedFn: () => F, contractsOf: cOf, expiriesOf: exp, log: quiet });
  const act = A.active('2026-10-16').map((x) => `${x.symbol}:${x.expiry}:${x.auto ? 'auto' : 'cfg'}`).sort();
  ok(JSON.stringify(act) === JSON.stringify(['DLF:2026-10-27:auto', 'HDFCLIFE:2026-10-27:auto', 'ICICIGI:2026-10-27:cfg']),
    `16-Oct: results yesterday (HDFCLIFE) + today (DLF), nearest NSE expiry 27-Oct; postponed / later / non-F&O / BSE-only skipped; the explicit ICICIGI row wins — ${act.join(', ')}`);
  ok(A.active('2026-10-15').every((x) => !x.auto), 'before auto.from (16-Oct) no auto row (15-Oct: config rows only)');
  ok(A.active('2026-10-17').length === 0, 'a day with no watch item for it (17-Oct reads the 16-Oct file: nobody meets or reacts on 17-Oct) → nothing');
  ok(/results yesterday/.test(A.active('2026-10-16').find((x) => x.symbol === 'HDFCLIFE').why) && A.status().auto.from === '2026-10-16', 'each auto row says why; status shows the auto rule');
  const shippedAuto = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'reaction-ladder.json'), 'utf8')).auto;
  ok(shippedAuto && shippedAuto.enabled === true && shippedAuto.from === '2026-10-16' && shippedAuto.strikesEachSide === 3, 'shipped config: auto rule ON from 2026-10-16, ATM ±3 (owner: "after 15 Oct")');
}
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\nreaction-ladder: ${n} passed`);
