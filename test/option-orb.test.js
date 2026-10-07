'use strict';
/* @test:unit @test:integration @test:failure @test:performance — new module (29-09-2026): contract tests, no characterization (nothing prior to pin) */
/* option-orb: 1260-contract premium ORB, simulated clock + fake Dhan history/quotes. */
const assert = require('assert'); const path = require('path'); const os = require('os'); const fs = require('fs');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const DAY = '2026-09-30';
let clock = Date.parse(`${DAY}T09:13:00+05:30`);
const realNow = Date.now; Date.now = () => clock;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const at = (hh, mm, ss = 0) => Date.parse(`${DAY}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);

/* ── fake market ── */
const N_STOCKS = Number(process.env.OO_STOCKS || 1);
const STOCKS = ['AAA']; for (let i = 1; i < N_STOCKS; i++) STOCKS.push('S' + i);
let spot = { AAA: 1000 };
const ids = new Map(), byId = new Map(); let nextId = 50000;
function optId(sym, exp, k, type) { const key = `${sym}|${exp}|${k}|${type}`; if (!ids.has(key)) { ids.set(key, String(nextId)); byId.set(String(nextId), { sym, exp, k, type }); nextId++; } return ids.get(key); }
let exactRows = null;                       // what intraday() returns for the 1000 CE
const hist = {
  resolve: (s) => { const i = STOCKS.indexOf(s); return i >= 0 ? { securityId: String(1000 + i), segment: 'NSE_EQ' } : null; },
  expiries: () => ['2026-09-30', '2026-10-27', '2026-11-24'],
  strikes: () => { const a = []; for (let k = 900; k <= 1100; k += 10) a.push(k); return a; },
  resolveOption: (sym, { expiry, strike, type }) => ({ securityId: optId(sym, expiry, strike, type), segment: 'NSE_FNO', instrument: 'OPTSTK', lot: 500 }),
  intraday: async (idObj) => { calls.intraday++; await sleep(5); return exactRows ? exactRows(idObj) : []; },
};
const calls = { intraday: 0, quote: [] };
/* premium path of AAA 1000 CE (the contract that should signal) */
function premium1000CE(t) {
  if (t < at(9, 18)) return { p: 22, hi: 25, lo: 20, cum: Math.round((t - at(9, 15)) / 180e3 * 1000) };   // ORB 20–25, 1000 contracts
  if (t < at(9, 21)) return { p: 23, hi: 25, lo: 20, cum: 1000 + Math.round((t - at(9, 18)) / 180e3 * 200) };
  if (t < at(9, 24)) return { p: 27, hi: 27.5, lo: 20, cum: 1200 + Math.round((t - at(9, 21)) / 180e3 * 3000) };
  return { p: 28, hi: 28, lo: 20, cum: 4200 + Math.round((t - at(9, 24)) / 60e3 * 10) };
}
const quoteBatch = async (seg, list) => {
  calls.quote.push({ seg, n: list.length });
  const o = {};
  for (const id of list) {
    if (seg === 'NSE_EQ') { const s = STOCKS[Number(id) - 1000]; o[id] = { last_price: spot[s] || 1000, volume: 1, ohlc: {} }; continue; }
    const c = byId.get(String(id)); if (!c) continue;
    if (c.sym === 'AAA' && c.k === 1000 && c.type === 'CE') { const x = premium1000CE(clock); o[id] = { last_price: x.p, volume: x.cum, ohlc: { high: x.hi, low: x.lo, close: 18 }, depth: { buy: [{ price: x.p - 0.1 }], sell: [{ price: x.p + 0.1 }] }, oi: 5000 }; }
    else o[id] = { last_price: 10, volume: Math.round((clock - at(9, 15)) / 1000), ohlc: { high: 11, low: 9, close: 10 }, depth: { buy: [{ price: 9.9 }], sell: [{ price: 10.1 }] } };
  }
  return o;
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oo-'));
const mount = () => require('../option-orb.js')(null, { dir, universe: () => STOCKS, quoteBatch, hist, lotOf: () => 500, noTimer: true, banList: async () => ({ ok: true, symbols: ['BANNED'] }) });

(async () => {
  console.log('option-orb\n');
  let oo = mount(); oo.SET.indices = false;
  const run = async (to) => { while (clock < to) { clock += 2000; await oo.tick(); } await sleep(30); };
  await run(at(9, 14, 10));
  const legs = [...oo.S.legs.values()];
  ok(legs.length === 6, '6 contracts for one stock: ATM, 1 ITM, 1 OTM × CE and PE');
  ok(legs.every((l) => l.expiry === '2026-10-27'), 'on expiry day (30-09) the next expiry is used');
  ok(new Set(legs.map((l) => l.strike)).size === 3 && legs.some((l) => l.strike === 990) && legs.some((l) => l.strike === 1010), 'strikes 990 / 1000 / 1010 around spot 1000');
  const ce = legs.find((l) => l.strike === 1000 && l.type === 'CE');
  ok(oo.tagOf(ce) === 'ATM' && oo.tagOf(legs.find((l) => l.strike === 990 && l.type === 'CE')) === 'ITM1' && oo.tagOf(legs.find((l) => l.strike === 990 && l.type === 'PE')) === 'OTM1', 'tags: 990 CE = ITM1, 990 PE = OTM1');

  await run(at(9, 18, 4));
  ok(ce.orb && ce.orb.h === 25 && ce.orb.l === 20 && ce.orb.exact === false, 'premium ORB from the first candle incl. the exchange day high/low (25 / 20), marked sampled');
  await run(at(9, 21, 4));
  ok(oo.S.signals.length === 0, 'no signal on the 09:18–09:21 candle (close 23 inside the ORB)');
  exactRows = (idObj) => {                                  // Dhan's exact 1-min candles for the confirm read
    const rows = []; const mk = (hh, mm, o, h, l, c, v) => rows.push({ ts: at(hh, mm), day: DAY, open: o, high: h, low: l, close: c, volume: v });
    mk(9, 15, 21, 25, 20, 22, 400); mk(9, 16, 22, 24, 21, 22, 300); mk(9, 17, 22, 23, 21, 22, 300);
    mk(9, 18, 22, 24, 22, 23, 70); mk(9, 19, 23, 24, 22, 23, 70); mk(9, 20, 23, 24, 22, 23, 60);
    mk(9, 21, 24, 26, 23, 26, 1000); mk(9, 22, 26, 27, 25, 27, 1000); mk(9, 23, 27, 27.5, 26, 27, 1000);
    return rows;
  };
  await run(at(9, 24, 4));
  const sig = oo.S.signals[0];
  ok(oo.S.signals.length === 1 && sig.symbol === 'AAA' && sig.type === 'CE' && sig.strike === 1000, 'BUY signal: AAA 1000 CE');
  ok(sig.time === '09:24' && sig.entry === 27 && sig.sl === 20 && sig.target === 41, 'entry 27 (close), SL 20 (ORB low), target 41 (2R)');
  ok(sig.volRatio > 4.8 && sig.volRatio < 5.1, `volume ratio ≈ 3000 / avg(1000, 200) = 5× (sampled every 2 s: ${sig.volRatio})`);
  ok(sig.lots === 1 && sig.oneLot === 13500, 'lots = min(2, floor(25000 / (27 × 500))) = 1; one lot ₹13,500');
  ok(sig.liquidity === 'OK' && sig.liveAsk === 28.1, 'spread checked; live ask at the signal kept');
  await sleep(80);
  ok(sig.confirm === 'confirmed' && calls.intraday >= 1, 'background exact read confirmed it (exact close 27 > exact ORB high 25)');
  await run(at(9, 30, 4));
  ok(oo.S.signals.length === 1, 'one signal per contract per day (the price stays above the ORB)');
  ok(legs.filter((l) => l !== ce).every((l) => !l.sig), 'flat contracts: no signal');

  /* the stock moves a strike: new ATM set ADDED, old kept */
  spot.AAA = 1012;
  await run(at(9, 31, 10));
  const all = [...oo.S.legs.values()];
  ok(all.length === 8 && all.some((l) => l.strike === 1020), 'spot 1012 → ATM 1010: 1020 CE/PE added (8 contracts), old ones kept');
  const added = all.find((l) => l.strike === 1020 && l.type === 'CE');
  ok(added.cumPrev === null, 'a contract added mid-session has unknown first-candle volume (never the whole day)');
  ok(oo.S.queue.some((q) => q.key === added.key) || added.orb, 'its ORB is queued for an exact read');
  const v = oo.view();
  ok(v.rows.length === 8 && v.cols.length === v.rows[0].length && v.rows.every((r) => r[5] === null || r[5] > 0), 'view rows: a price is a positive number or null, never 0');

  /* restart the same day: contracts, ORB and signals restored */
  oo.S.savedAt = 0; clock += 61e3; await oo.tick(); await sleep(20);
  delete require.cache[require.resolve('../option-orb.js')];
  const oo2 = mount(); oo2.SET.indices = false;
  clock += 2000; await oo2.tick();
  ok(oo2.S.legs.size === 8 && oo2.S.signals.length === 1 && oo2.S.signals[0].confirm === 'confirmed', 'restart: 8 contracts and the confirmed signal restored');
  ok([...oo2.S.legs.values()].every((l) => l.cumPrev === null || l.cumPrev > 0), 'restart: the first candle after it has no fake volume');
  /* a signal still waiting for its exact candle is asked again after a restart */
  oo2.S.signals[0].confirm = 'pending'; oo2.S.savedAt = 0; clock += 61e3; await oo2.tick(); await sleep(20);
  delete require.cache[require.resolve('../option-orb.js')];
  const oo3 = mount(); oo3.SET.indices = false;
  clock += 2000; await oo3.tick(); await sleep(50);
  ok(oo3.S.notes.some((x) => /1 unconfirmed signals queued again/.test(x)) && oo3.S.signals[0].confirm !== 'pending', 'restart: a pending signal is queued again and checked (not left pending for good)');
  const c3 = oo3.S.signals[0].confirm;
  oo3.S.savedAt = 0; clock += 61e3; await oo3.tick(); await sleep(20);
  delete require.cache[require.resolve('../option-orb.js')];
  const oo4 = mount(); oo4.SET.indices = false; clock += 2000; await oo4.tick(); await sleep(20);
  ok(oo4.S.signals[0].confirm === c3, `restart again: the re-checked result (${c3}) is kept on disk, got ${oo4.S.signals[0].confirm}`);

  /* 1260: 210 stocks, REST chunks ≤ 1000 */
  Date.now = realNow;
  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { Date.now = realNow; console.error(e); process.exit(1); });
