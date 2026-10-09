'use strict';
/**
 * stock-hl — the stock twin of Buy Low → Sell High (docs/217-STOCK-HIGH-LOW.md).
 * Fixture recordings in a temp dir; nothing under data/ is read or written.
 * Categories: @test:unit @test:integration @test:regression @test:failure @test:rollback @test:performance
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'stock-hl.js'));
const { mount } = require(path.join(ROOT, 'stock-hl.mount.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); console.log('  ✓ ' + m); pass++; };

const IST = 5.5 * 3600e3;
const DAY = '2026-10-09';
const T = (m, s = 5) => Date.parse(DAY + 'T00:00:00Z') - IST + m * 60e3 + s * 1e3;
const gz = (lines) => zlib.gzipSync(lines.map((x) => JSON.stringify(x)).join('\n') + '\n');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-hl-test-'));
const HOL = path.join(TMP, 'hol.json');
fs.writeFileSync(HOL, JSON.stringify({ holidays: [{ date: '2026-10-26', name: 'test holiday' }] }));

console.log('stock-hl');

/* ── @test:unit — the print rule ─────────────────────────────────────────── */
console.log('\nprint rule');
{
  const a = M.newAcc('X|CE|100|2026-10-27');
  eq(M.feed(a, 556, T(556), 10, 100, null), 'print', 'first snapshot with day volume > 0 is a trade');
  eq(M.feed(a, 557, T(557), 4, 100, null), 'stale', 'a changed price with NO new volume is not a trade');
  ok(a.low === 10, 'so the stale ₹4 did not set the low (low stays ₹10)');
  eq(M.feed(a, 558, T(558), 30, 100, null), 'stale', 'a stale ₹30 does not set the high either');
  ok(a.high === 10, 'high stays ₹10');
  eq(M.feed(a, 559, T(559), 8, 150, null), 'print', 'volume rose → ₹8 is a trade');
  eq(M.feed(a, 560, T(560), 20, 160, null), 'print', 'volume rose → ₹20 is a trade');
  ok(a.low === 8 && a.lowM === 559 && a.high === 20 && a.highM === 560, 'low ₹8 at 09:19, high ₹20 at 09:20');
  eq(M.feed(a, 561, T(561), 99, null, null), 'novol', 'a snapshot with no volume field is not counted');
  ok(a.high === 20, 'and cannot set the high');
  eq(M.feed(a, 560, T(560), 1, 999, null), 'skip', 'a duplicate / out-of-order snapshot is skipped');
  const z = M.newAcc('Y|PE|100|2026-10-27');
  eq(M.feed(z, 556, T(556), 5, 0, null), 'stale', 'first snapshot with day volume 0 is yesterday\'s price, not a trade');
  ok(z.low === null, 'so it sets no low');
}

/* ── @test:unit — expiry flag ────────────────────────────────────────────── */
console.log('\nexpiry flag');
{
  const hol = new Set(['2026-10-26']);
  eq(M.expiryFlag('2026-10-27', '2026-10-27', hol), 'EXPIRY', 'expiry date → EXPIRY');
  eq(M.prevSession('2026-10-27', hol), '2026-10-23', 'the session before a Tuesday expiry skips a Monday holiday and the weekend');
  eq(M.expiryFlag('2026-10-23', '2026-10-27', hol), 'EXPIRY-1', 'the session before → EXPIRY-1');
  eq(M.expiryFlag('2026-10-26', '2026-10-27', new Set()), 'EXPIRY-1', 'without the holiday the Monday is EXPIRY-1');
  eq(M.expiryFlag('2026-10-09', '2026-10-27', hol), null, 'an ordinary day → null');
  eq(M.expiryFlag('2026-10-09', null, hol), null, 'no expiry → null, never a guess');
}

/* ── @test:integration — a recording with two key headers ───────────────── */
const K1 = ['S:AAA', 'AAA|CE|100|2026-10-27', 'AAA|PE|100|2026-10-27', 'AAA|CE|110|2026-10-27', 'AAA|PE|110|2026-10-27',
  'AAA|CE|90|2026-10-27', 'AAA|PE|90|2026-10-27', 'S:BBB', 'BBB|CE|50|2026-10-27', 'BBB|PE|50|2026-10-27'];
/* the restart writes a stock-only header, then the full one in a DIFFERENT order */
const K0 = ['S:AAA', 'S:BBB'];
const K2 = ['S:BBB', 'BBB|PE|50|2026-10-27', 'BBB|CE|50|2026-10-27', 'S:AAA', 'AAA|PE|110|2026-10-27', 'AAA|CE|110|2026-10-27',
  'AAA|PE|100|2026-10-27', 'AAA|CE|100|2026-10-27', 'AAA|PE|90|2026-10-27', 'AAA|CE|90|2026-10-27'];
function row(keys, m, vals) {      // vals: key → [p, v]
  return { m, t: T(m), p: keys.map((k) => (vals[k] ? vals[k][0] : null)), v: keys.map((k) => (vals[k] ? vals[k][1] : null)), oi: keys.map(() => null) };
}
const part1 = gz([
  { keys: K1, o: [100, null, null, null, null, null, null, 50, null, null], at: T(555) },
  row(K1, 556, { 'S:AAA': [100, 1000], 'AAA|CE|100|2026-10-27': [5, 10], 'AAA|PE|100|2026-10-27': [6, 10], 'AAA|CE|110|2026-10-27': [2, 5],
    'AAA|PE|110|2026-10-27': [12, 5], 'AAA|CE|90|2026-10-27': [11, 5], 'AAA|PE|90|2026-10-27': [1, 5],
    'S:BBB': [50, 500], 'BBB|CE|50|2026-10-27': [3, 0], 'BBB|PE|50|2026-10-27': [3, 0] }),
  row(K1, 557, { 'S:AAA': [101, 1100], 'AAA|CE|100|2026-10-27': [4, 20], 'AAA|PE|100|2026-10-27': [9, 20], 'AAA|CE|110|2026-10-27': [1, 5],
    'AAA|PE|110|2026-10-27': [13, 6], 'AAA|CE|90|2026-10-27': [12, 6], 'AAA|PE|90|2026-10-27': [1, 5],
    'S:BBB': [50, 500], 'BBB|CE|50|2026-10-27': [3, 0], 'BBB|PE|50|2026-10-27': [3, 0] }),
]);
const part2 = gz([
  { keys: K0, o: [100, 50], at: T(600) },
  { m: 600, t: T(600), p: [99, 50], v: [1200, 500], oi: [null, null] },
  { keys: K2, o: K2.map(() => null), at: T(601) },
  row(K2, 601, { 'S:AAA': [104, 1300], 'AAA|CE|100|2026-10-27': [12, 30], 'AAA|PE|100|2026-10-27': [3, 30], 'AAA|CE|110|2026-10-27': [4, 9],
    'AAA|PE|110|2026-10-27': [8, 7], 'AAA|CE|90|2026-10-27': [15, 7], 'AAA|PE|90|2026-10-27': [0.5, 6],
    'S:BBB': [50, 500], 'BBB|CE|50|2026-10-27': [3, 0], 'BBB|PE|50|2026-10-27': [3, 0] }),
]);
const part3 = gz([
  row(K2, 602, { 'S:AAA': [103, 1400], 'AAA|CE|100|2026-10-27': [10, 40], 'AAA|PE|100|2026-10-27': [3.2, 40], 'AAA|CE|110|2026-10-27': [4, 9],
    'AAA|PE|110|2026-10-27': [8, 7], 'AAA|CE|90|2026-10-27': [14, 8], 'AAA|PE|90|2026-10-27': [0.5, 6],
    'S:BBB': [50, 500], 'BBB|CE|50|2026-10-27': [3, 0], 'BBB|PE|50|2026-10-27': [3, 0] }),
]);
const DIR = path.join(TMP, 'min');
fs.mkdirSync(DIR);
const FILE = path.join(DIR, DAY + '.jsonl.gz');
fs.writeFileSync(FILE, Buffer.concat([part1, part2]));
fs.writeFileSync(path.join(DIR, '2026-10-08.jsonl.gz'), part1);
fs.writeFileSync(path.join(DIR, 'notes.txt'), 'ignored');

console.log('\nrecording with two key headers');
let now = T(603);
const E = new M.StockHL({ minDir: DIR, holidayFile: HOL, now: () => now });
{
  eq(E.days(), ['2026-10-09', '2026-10-08'], 'days(): recorded days only, newest first');
  const j = E.build(DAY, {});
  ok(j.ok && j.reader.headers === 3, 'three headers read (full, stock-only, full in another order)');
  const c = (sym, type, strike) => j.contracts.find((r) => r.sym === sym && r.type === type && r.strike === strike);
  const ce100 = c('AAA', 'CE', 100);
  ok(ce100.low === 4 && ce100.lowHm === '09:17' && ce100.high === 12 && ce100.highHm === '10:01',
    'AAA 100 CE: low ₹4 at 09:17, high ₹12 at 10:01 — values follow the header above them, not the column number');
  ok(ce100.x === 3 && ce100.lowFirst === true && ce100.lowToHighMin === 44, 'high ÷ low 3×, low first, 44 min low→high');
  ok(ce100.cap.x === 3 && ce100.cap.buy === 4 && ce100.cap.sell === 12, 'best capture = the same pair when the low came first');
  const pe100 = c('AAA', 'PE', 100);
  ok(pe100.low === 3 && pe100.high === 9 && pe100.lowFirst === false && pe100.lowToHighMin === null,
    'AAA 100 PE: high ₹9 at 09:17 BEFORE the low ₹3 at 10:01 → low first = false, no low→high minutes');
  ok(pe100.cap && pe100.cap.x === 1.5 && pe100.cap.buy === 6 && pe100.cap.sell === 9,
    'its best IN-ORDER capture is ₹6 → ₹9 (1.5×), not the 3× high ÷ low');
  const ce110 = c('AAA', 'CE', 110);
  ok(ce110.low === 2 && ce110.high === 4, 'AAA 110 CE: the ₹1 with no new volume was ignored — low ₹2, not ₹1');
  const pe90 = c('AAA', 'PE', 90);
  ok(pe90.low === 0.5 && pe90.high === 1 && pe90.prints === 2, 'AAA 90 PE: a repeated price with no new volume is not a second print');
  eq(ce100.ltp, 12, 'LTP = the last snapshot whose volume rose');
  eq(ce100.fromLowPct, 200, 'from low: (12 − 4) ÷ 4 = +200%');
  const bce = c('BBB', 'CE', 50);
  ok(bce.low === null && bce.high === null && bce.x === null && bce.ltp === null && bce.lowFirst === null && bce.cap === null && bce.fromLowPct === null,
    'BBB 50 CE never traded (day volume 0): every price field is null ("—" on the page), never 0');
  const bbb = j.stocks.find((s) => s.sym === 'BBB');
  ok(bbb.best === null && bbb.capX === null && bbb.traded === 0, 'and the BBB summary row has no best contract');
  const aaa = j.stocks.find((s) => s.sym === 'AAA');
  ok(aaa.spot.low === 99 && aaa.spot.lowHm === '10:00' && aaa.spot.high === 104 && aaa.spot.highHm === '10:01',
    'the stock\'s own day low ₹99 at 10:00 (from the stock-only header) and high ₹104 at 10:01');
  ok(aaa.spot.open === 100 && aaa.spot.chgPct === 4, 'change from the recorded open: +4%');
  ok(aaa.atmStrike === 100 && ce100.off === 0 && c('AAA', 'CE', 110).off === 1 && c('AAA', 'CE', 90).off === -1, 'ATM = strike nearest the last price; offsets ±1');
  ok(aaa.best.type === 'CE' && aaa.best.strike === 100 && aaa.capX === 3, 'summary: AAA\'s best capture is 100 CE at 3×');
  ok(aaa.x2 === 4 && aaa.x2LowFirst === 2, '≥2× contracts: 4 (100 CE, 100 PE, 110 CE, 90 PE), 2 of them low first');
  ok(j.counts.all.x2 === 4 && j.counts.all.x2LowFirst === 2 && j.counts.all.x2HighFirst === 2, 'day counts: 4 at 2×, 2 low first, 2 high first');
  ok(j.counts.all.neverTraded === 2, 'BBB\'s two contracts counted as never traded, not dropped');
  ok(Array.isArray(j.notes) && j.notes.some((n) => /SNAPSHOTS, not ticks/.test(n)) && j.notes.some((n) => /not a bid or ask/.test(n)), 'the notes say snapshots-not-ticks and LTP-not-bid/ask');
}

/* ── filters ─────────────────────────────────────────────────────────────── */
console.log('\nfilters');
{
  const f = (o) => E.build(DAY, o);
  ok(f({ side: 'PE' }).contracts.every((r) => r.type === 'PE'), 'side=PE keeps puts only');
  ok(f({ atm: 0 }).contracts.every((r) => r.off === 0) && f({ atm: 0 }).contracts.length === 4, 'atm=0 keeps the ATM strike only (CE + PE of AAA 100 and BBB 50)');
  eq(f({ minX: 2 }).contracts.map((r) => r.key).sort(), ['AAA|CE|100|2026-10-27', 'AAA|CE|110|2026-10-27', 'AAA|PE|100|2026-10-27', 'AAA|PE|90|2026-10-27'], 'minX=2 keeps the four 2× contracts');
  ok(f({ minX: 2 }).stocks.map((s) => s.sym).join() === 'AAA', 'and a stock with none of them leaves the summary');
  ok(f({ near: 0 }).contracts.every((r) => r.fromLowPct === 0), 'near=0 keeps contracts trading at their low');
  ok(f({ near: 0 }).contracts.some((r) => r.key === 'AAA|PE|100|2026-10-27'), 'AAA 100 PE (LTP ₹3 = low) is "at the low now"');
  ok(f({ minLow: 3 }).contracts.every((r) => r.low >= 3), 'minLow=3 drops the cheap contracts');
  ok(f({ sym: 'bb' }).stocks.length === 1 && f({ sym: 'BB' }).stocks[0].sym === 'BBB', 'search matches part of a symbol');
  ok(f({}).stocks.length === 2, 'no filter: every stock, including one that never traded');
}

/* ── @test:regression — incremental read by byte offset ─────────────────── */
console.log('\nincremental read');
{
  const b = E.book(DAY);
  const off = b.off;
  fs.appendFileSync(FILE, part3.subarray(0, 10));                       // a member still being written
  E.build(DAY, {});
  ok(b.off === off && /partial gzip/.test(b.lastError), 'a half-written gzip member is not consumed — the offset stays');
  fs.writeFileSync(FILE, Buffer.concat([part1, part2, part3]));         // the member completes
  now = T(604);
  const j = E.build(DAY, {});
  ok(b.off > off && b.lastError === null, 'once whole, only the new bytes are read');
  ok(j.contracts.find((r) => r.key === 'AAA|CE|100|2026-10-27').ltp === 10, 'and the new minute is in: AAA 100 CE LTP ₹10');
  ok(j.contracts.find((r) => r.key === 'AAA|CE|100|2026-10-27').high === 12, 'the earlier high is kept across reads');
  ok(j.reader.rows === 5, '5 rows read in all, none twice');
  const fresh = new M.StockHL({ minDir: DIR, holidayFile: HOL, now: () => now }).build(DAY, {});
  eq(JSON.stringify(fresh.contracts), JSON.stringify(j.contracts), 'incremental result = a fresh full read of the same file');
}

/* ── @test:failure ───────────────────────────────────────────────────────── */
console.log('\nfailure');
{
  const j = E.build('2026-01-01', {});
  ok(j.ok === false && /no recording/.test(j.error), 'a day with no file answers ok:false with the reason, not an empty success');
  const E2 = new M.StockHL({ minDir: path.join(TMP, 'nope'), holidayFile: path.join(TMP, 'nope.json') });
  eq(E2.days(), [], 'a missing directory → no days, no throw');
  const bad = path.join(TMP, 'bad'); fs.mkdirSync(bad);
  fs.writeFileSync(path.join(bad, DAY + '.jsonl.gz'), Buffer.concat([gz([{ keys: K1 }]), zlib.gzipSync('{not json\n'), gz([{ m: 556 }])]));
  const j3 = new M.StockHL({ minDir: bad, holidayFile: HOL }).build(DAY, {});
  ok(j3.ok && j3.reader.bad === 2, 'a malformed line and a row without prices are counted, not fatal');
}

/* ── mount ───────────────────────────────────────────────────────────────── */
console.log('\nmount');
{
  const routes = {};
  const app = { get: (p, h) => { routes[p] = h; } };
  let t = T(604);
  const calls = { n: 0 };
  const eng = new M.StockHL({ minDir: DIR, holidayFile: HOL, now: () => t });
  const orig = eng.build.bind(eng); eng.build = (d, o) => { calls.n++; return orig(d, o); };
  mount(app, { engine: eng, now: () => t });
  ok(typeof routes['/api/stock-hl'] === 'function' && typeof routes['/api/stock-hl/days'] === 'function', 'two GET routes');
  const call = (p, q) => { let out = null, code = 200; routes[p]({ query: q }, { json: (b) => { out = b; }, status: (c) => { code = c; return { json: (b) => { out = b; } }; } }); return { out, code }; };
  eq(call('/api/stock-hl/days', {}).out.days, ['2026-10-09', '2026-10-08'], '/days lists the recorded days');
  const a = call('/api/stock-hl', { side: 'ce', atm: '1', view: 'stocks' });
  ok(a.out.ok && a.out.day === DAY && a.out.filters.side === 'CE' && a.out.filters.atm === 1, 'default day = newest; side and atm parsed');
  ok(!a.out.contracts && Array.isArray(a.out.stocks), 'view=stocks omits the contract rows');
  call('/api/stock-hl', { side: 'ce', atm: '1', view: 'stocks' });
  ok(calls.n === 1, 'the same query within 30 s is served from cache');
  t += 31e3;
  call('/api/stock-hl', { side: 'ce', atm: '1', view: 'stocks' });
  ok(calls.n === 2, 'and rebuilt after 30 s');
  eq(call('/api/stock-hl', { day: 'yesterday' }).code, 400, 'a bad day is a 400');
  eq(call('/api/stock-hl', { sym: '<script>' }).code, 400, 'a bad symbol is a 400');
  const all = call('/api/stock-hl', { atm: 'all', minX: 'abc' }).out;
  ok(all.filters.atm === null && all.filters.minX === null, 'atm=all and a non-number minX mean "no filter"');
}

/* ── @test:performance — the real recording, when present (read only) ───── */
console.log('\nperformance');
{
  const real = path.join(ROOT, 'data', 'blast-watch', 'min');
  const days = fs.existsSync(real) ? fs.readdirSync(real).filter((f) => /\.jsonl\.gz$/.test(f)).sort() : [];
  if (!days.length) { console.log('  · no real recording on this machine — skipped'); }
  else {
    const day = days[days.length - 1].slice(0, 10);
    const R = new M.StockHL({ minDir: real });
    const t0 = Date.now(); const j = R.build(day, {}); const ms = Date.now() - t0;
    ok(j.ok && j.counts.all.contracts > 0, `${day}: ${j.counts.all.contracts} contracts, ${j.counts.all.x2} at 2× (${j.counts.all.x2LowFirst} low first)`);
    ok(ms < 5000, `a full day reads in ${ms} ms (< 5 s)`);
    const t1 = Date.now(); R.build(day, { side: 'CE' }); ok(Date.now() - t1 < 500, 'a second query on the cached day is fast');
    ok(j.contracts.every((r) => r.low === null || (r.low <= r.ltp && r.ltp <= r.high)), 'every contract: low ≤ LTP ≤ high');
  }
}

/* ── @test:rollback — the module is removable ────────────────────────────── */
console.log('\nrollback');
{
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const block = server.match(/\/\* >>> stock-hl mount[\s\S]*?<<< stock-hl mount <<< \*\//);
  ok(!!block, 'server.js carries one marked stock-hl block');
  ok((server.match(/stock-hl/g) || []).length === (block[0].match(/stock-hl/g) || []).length, 'server.js mentions stock-hl only inside that block');
  ok(server.indexOf('<<< iv-oi-ema mount <<<') < server.indexOf('>>> stock-hl mount'), 'the block sits after the iv-oi-ema mount');
  const rail = fs.readFileSync(path.join(ROOT, 'public', 'js', 'rail.js'), 'utf8');
  ok((rail.match(/stock-hl/g) || []).length === 1, 'rail.js: one line');
  ok(rail.indexOf("'/buylow-research.html'") < rail.indexOf("'/stock-hl.html'") && rail.indexOf("'/stock-hl.html'") < rail.indexOf("'/greeks.html'"),
    'the rail line sits right after "Buy Low — measured"');
  const src = fs.readFileSync(path.join(ROOT, 'stock-hl.js'), 'utf8') + fs.readFileSync(path.join(ROOT, 'stock-hl.mount.js'), 'utf8');
  ok(!/writeFile|appendFile|placeOrder|unlink/.test(src), 'the module writes nothing and has no order code');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} assertions passed`);
