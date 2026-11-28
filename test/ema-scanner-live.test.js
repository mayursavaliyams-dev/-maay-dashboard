'use strict';
/**
 * ema-scanner (Steps 4-6) — option selector + sizing, paper book, report, live mount,
 * routes, page, installer.
 * Run: node test/ema-scanner-live.test.js
 *
 * NEW MODULES: contract tests. Markers:
 *   @test:unit @test:integration @test:regression @test:performance
 *   @test:memory-leak @test:failure @test:rollback
 *
 * The integration section runs one whole simulated trading day through the REAL
 * mount (express, routes, SSE, paper book, report, tail file) against a fake broker
 * whose rules copy Dhan's measured ones: equity intraday stops at 15:14, quotes run
 * to 15:30, a bar is served only after it has ended. Nothing here touches the
 * network or data/ — every file goes to a temp directory.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log('  ✓ ' + m); };
const eq = (a, b, m) => ok(a === b, `${m} (${a} === ${b})`);

const ROOT = path.join(__dirname, '..');
const CFGMOD = require(path.join(ROOT, 'ema-scanner', 'config.js'));
const O = require(path.join(ROOT, 'ema-scanner', 'options.js'));
const { PaperBook } = require(path.join(ROOT, 'ema-scanner', 'paper-book.js'));
const R = require(path.join(ROOT, 'ema-scanner', 'report.js'));
const C = require(path.join(ROOT, 'ema-scanner', 'candles.js'));
const I = require(path.join(ROOT, 'ema-scanner', 'indicators.js'));
const mountScanner = require(path.join(ROOT, 'ema-scanner', 'index.js'));
// This synthetic broker trades its equities through 15:30; identify those
// fixtures as NON_CAS instead of weakening the production unknown-class gate.
const mount = (app, deps) => mountScanner(app, {...deps, calendar:deps.calendar || {
  sessionAt:t=>require('../market-calendar').sessionAt(t,{segment:'NSE_CASH',cashClass:'NON_CAS'})
}});
const RAW = JSON.parse(fs.readFileSync(CFGMOD.DEFAULT_FILE, 'utf8'));
const cfg = CFGMOD.validate(RAW);
const variant = (fn) => { const r = JSON.parse(JSON.stringify(RAW)); fn(r); return CFGMOD.validate(r); };
const at = (day, hhmm, sec = 0) => Date.parse(`${day}T${hhmm}:00+05:30`) + sec * 1000;
const DAY = '2026-09-25';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ema-live-'));
const istDay = (ms) => C.istParts(ms, cfg).day;
const charges = require(path.join(ROOT, 'charges.js')).roundTripCharges;

(async () => {
console.log('\nema-scanner — Steps 4-6\n');

/* ── Step 4: option selector ─────────────────────────────────── @test:unit */
console.log('option selector');
{
  const ex = O.pickExpiry(['2026-09-29', '2026-10-27', '2026-09-01'], DAY, cfg);
  ok(ex.expiry === '2026-09-29' && !ex.rolled, 'nearest listed expiry on/after today (4 days left > 2) — an expired one is ignored');
  const roll = O.pickExpiry(['2026-09-26', '2026-10-27'], DAY, cfg);
  ok(roll.expiry === '2026-10-27' && roll.rolled, '1 day left → rolls to the next listed expiry');
  eq(O.pickExpiry([], DAY, cfg).expiry, null, 'no listed expiry → null, never a computed date');

  const ks = [980, 990, 1000, 1010, 1020];
  eq(O.chooseStrike(ks, 1003, 'CE', cfg), 1000, 'ATM = listed strike nearest spot 1003');
  eq(O.chooseStrike(ks, 1003, 'CE', variant((r) => { r.option.strikeMode = '1ITM'; })), 990, '1 ITM call = one listed strike lower');
  eq(O.chooseStrike(ks, 1003, 'PE', variant((r) => { r.option.strikeMode = '1ITM'; })), 1010, '1 ITM put = one listed strike higher');
  eq(O.chooseStrike(ks, 1003, 'CE', variant((r) => { r.option.strikeMode = '1OTM'; })), 1010, '1 OTM call = one higher');
  eq(O.chooseStrike([1000], 1003, 'CE', variant((r) => { r.option.strikeMode = '1ITM'; })), null, 'no strike one step away → null, not the ATM passed off as ITM');

  ok(O.lotFor({ kind: 'equity', nseLot: 500, dhanLot: 500 }).lot === 500, 'NSE lot = Dhan lot → 500');
  const dis = O.lotFor({ kind: 'equity', nseLot: 500, dhanLot: 550 });
  ok(dis.lot === null && /≠/.test(dis.note), 'NSE 500 vs Dhan 550 → lot "—" with the reason (D4), never one of them guessed');
  ok(O.lotFor({ kind: 'index', registryLot: 65 }).lot === 65 && O.lotFor({ kind: 'index' }).lot === null, 'index lot from the registry first, never guessed');
  const fin = O.lotFor({ kind: 'index', dhanLot: 60 });
  ok(fin.lot === 60 && /Dhan contract master/.test(fin.source) && O.lotFor({ kind: 'index', registryLot: 65, dhanLot: 75 }).lot === 65,
    'an index missing from the registry (FINNIFTY, MIDCPNIFTY, SENSEX) takes the lot of the contract in Dhan\'s master; the registry still wins when it has one');
  /* bid was 5.65 (spread 2.62%) until 2026-10-09: that passed the old 5% spread limit but fails the owner's 2.5%
     (docs/206) — this check is about the VOLUME floor, so the quote is given a 1.74% spread instead */
  const itc = { bid: 5.7, ask: 5.8, volume: 325 * 1725, ltp: 5.8 };
  ok(!O.liquidity(itc, 1725, cfg).ok && O.liquidity(itc, 1725, cfg, 178 / 375).ok && O.liquidity(itc, 1725, cfg, 178 / 375).minVol === 238,
    'volume so far is judged pro-rata: 325 contracts at 12:13 (47% of the session) passes the 238 floor; without the session share it is held to the full-day 500');
  ok(/10% of the session/.test(O.liquidity({ bid: 5, ask: 5.1, volume: 10 * 100, ltp: 5 }, 100, cfg, 0.01).why.join()), 'the pro-rata floor never drops below 10% of the full-day floor');

  const q = O.parseQuote({ last_price: 12.5, volume: 600000, oi: 1000, depth: { buy: [{ price: 12.4 }], sell: [{ price: 0 }] } });
  ok(q.bid === 12.4 && q.ask === null, 'an ask of 0 is "not sent", not a price of 0');
  const liq = O.liquidity({ bid: 10, ask: 11, volume: 100000, ltp: 10.5 }, 500, cfg);
  ok(!liq.ok && liq.spreadPct === 9.52 && liq.volContracts === 200 && liq.why.length === 2,
    `spread 9.52% > ${cfg.option.maxSpreadPct}% and 100000 shares / lot 500 = 200 contracts < 500 → two reasons, not liquid`);
  ok(liq.volumeUnitVerified === false, 'every liquidity answer says the volume unit is unverified (D9)');
  const z = O.size(20, 500, cfg, charges);
  ok(z.oneLot === 10000 && z.lots === 2 && z.qty === 1000 && z.slPremium === 14 && z.tgtPremium === 32 && z.maxLossRs === 6000,
    'ask 20 × lot 500 = ₹10,000/lot → 2 lots (cap 2), SL 14 (−30%), target 32 (+60%), max loss ₹6,000');
  ok(z.chargesEstRs > 0 && /UNKNOWN/.test(z.chargesNote), 'charges are estimated and labelled UNKNOWN rates (E1)');
  const big = O.size(80, 500, cfg, charges);
  ok(big.lots === 0 && /more than/.test(big.note), 'one lot ₹40,000 > capital ₹25,000 → 0 lots, said plainly, never rounded up to 1');

  const fakeD = (over = {}) => ({
    expiries: async () => ['2026-09-29'], strikes: async () => [990, 1000, 1010],
    resolveOption: (s, o) => ({ securityId: `${s}-${o.strike}-${o.type}`, segment: 'NSE_FNO', lot: 500 }),
    quote: async () => ({ last_price: 20, volume: 900000, depth: { buy: [{ price: 19.9 }], sell: [{ price: 20.1 }] } }),
    nseLot: () => 500, registryLot: () => null, iv: () => ({ iv: 31.5, ageMin: 30 }), charges, now: () => at(DAY, '10:30'), ...over,
  });
  const card = { symbol: 'ABC', kind: 'equity', leg: 'CE' };
  const p = await O.pickOption(card, 1003, fakeD(), cfg, DAY);
  ok(p.status === 'OK' && p.strike === 1000 && p.ask === 20.1 && p.sizing.lots === 2 && p.lotSource.startsWith('NSE'), 'a full pick: ATM 1000 CE, ask 20.1, 2 lots');
  eq(p.iv, null, 'IV read 30 min ago (> 20) is shown as "—", not reused as current');
  const noAsk = await O.pickOption(card, 1003, fakeD({ quote: async () => ({ last_price: 20, volume: 900000, depth: { buy: [{ price: 19.9 }], sell: [] } }) }), cfg, DAY);
  ok(noAsk.status === 'NO_DATA' && noAsk.ltp === 20, 'no ask → NO_DATA; the LTP is shown but not used as a fill');
  const thin = await O.pickOption(card, 1003, fakeD({ quote: async () => ({ last_price: 20, volume: 1000, depth: { buy: [{ price: 18 }], sell: [{ price: 22 }] } }) }), cfg, DAY);
  eq(thin.status, 'ILLIQUID', 'wide spread and thin volume → ILLIQUID');
  const noLot = await O.pickOption(card, 1003, fakeD({ nseLot: () => 400 }), cfg, DAY);
  ok(noLot.status === 'NO_DATA' && /≠/.test(noLot.why[0]), 'lot sources disagree → no pick');
}

/* ── Step 6: paper book ─────────────────────────────────────── @test:unit */
console.log('\npaper book');
const card = (o = {}) => ({ symbol: 'ABC', kind: 'equity', tf: 5, cross: 'UP', leg: 'CE', state: 'ELIGIBLE', barT: at(DAY, '10:25'), score: 80, coveragePct: 100, ...o });
const okPick = (o = {}) => ({ status: 'OK', expiry: '2026-09-29', strike: 1000, securityId: 'X1', segment: 'NSE_FNO', lot: 500, ask: 20, bid: 19.8, ltp: 19.9, liquidity: { spreadPct: 1 },
  sizing: O.size(20, 500, cfg, charges), ...o });
{
  const b = new PaperBook({ cfg, now: () => at(DAY, '10:30'), charges, istDay });
  ok(!b.open(card({ state: 'WATCH' }), okPick()).ok, 'a WATCH card never opens a position');
  ok(!b.open(card(), { status: 'ILLIQUID', why: ['spread'] }).ok, 'an ILLIQUID pick never opens a position');
  const o1 = b.open(card(), okPick());
  ok(o1.ok && o1.position.entry === 20 && o1.position.qty === 1000, 'ELIGIBLE + OK pick → opened at the ASK 20, qty 1000');
  ok(!b.open(card({ tf: 15 }), okPick()).ok, 'one position per symbol');
  const tgt = b.mark(new Map([['X1', { bid: 32.5, ltp: 32.6 }]]), at(DAY, '11:00'));
  ok(tgt.length === 1 && tgt[0].exitReason === 'TARGET' && tgt[0].exit === 32.5 && tgt[0].gross === 12500,
    'bid 32.5 ≥ target 32 → exit at the BID 32.5, gross (32.5−20)×1000 = ₹12,500');
  ok(tgt[0].net === Math.round((12500 - tgt[0].charges) * 100) / 100 && tgt[0].r === 2.08, 'net = gross − charges; R = 12500 / 6000 = 2.08');

  b.open(card({ symbol: 'DEF' }), okPick({ securityId: 'X2' }));
  eq(b.mark(new Map([['X2', { bid: null, ltp: 5 }]]), at(DAY, '11:05')).length, 0, 'no bid → SL cannot trigger, even with LTP far below SL');
  const sq = b.mark(new Map(), at(DAY, '15:15'));
  ok(sq.length === 1 && sq[0].exitReason === 'SQUARE_OFF' && sq[0].exit === 5 && sq[0].exitEstimated, 'at 15:15 with no bid the exit uses LTP and is marked estimated');

  b.open(card({ symbol: 'GHI', barT: at(DAY, '10:25') }), okPick({ securityId: 'X3' }));
  const rev = b.onCross(card({ symbol: 'GHI', cross: 'DOWN', leg: 'PE', barT: at(DAY, '10:40'), state: 'BLOCKED' }), at(DAY, '10:41'));
  ok(rev.length === 1 && rev[0].exitReason === 'REVERSE_CROSS', 'a DOWN cross on the same symbol+tf closes the CE — even a BLOCKED cross (exits need no score)');

  const b2 = new PaperBook({ cfg, now: () => at(DAY, '10:30'), charges, istDay });
  /* maxOpen was pinned as 5 here; since 2026-10-09 it is the owner's risk.max_open_trades (3, docs/206) — read from cfg */
  const MAXO = cfg.paper.maxOpen;
  for (let i = 0; i < MAXO; i++) ok(b2.open(card({ symbol: 'S' + i }), okPick({ securityId: 'Y' + i })).ok, `position ${i + 1} of ${MAXO} opens`);
  ok(!b2.open(card({ symbol: 'S9' }), okPick()).ok, `position ${MAXO + 1} is refused (maxOpen ${MAXO})`);
  const un = new PaperBook({ cfg, now: () => at(DAY, '10:30'), charges, istDay });
  un.open(card(), okPick({ bid: null, ltp: null }));
  const u = un.mark(new Map(), at(DAY, '15:16'));
  ok(u[0].status === 'UNRESOLVED' && u[0].gross === null, 'neither bid nor LTP at square-off → UNRESOLVED, gross null (never 0, never the entry)');

  /* persistence @test:failure / @test:rollback */
  const f = path.join(TMP, 'book.json');
  const p1 = new PaperBook({ cfg, file: f, now: () => at('2026-09-24', '10:30'), charges, istDay });
  p1.open(card({ barT: at('2026-09-24', '10:25') }), okPick());
  ok(fs.existsSync(f), 'with a file, the book is saved atomically (safe-write)');
  const p2 = new PaperBook({ cfg, file: f, now: () => at(DAY, '09:20'), charges, istDay });
  const y = p2.day('2026-09-24');
  ok(y.open.length === 0 && y.closed[0].status === 'UNRESOLVED', 'a position left open by a stopped process is UNRESOLVED next day — not silently carried or closed at a made-up price');
  const mem = new PaperBook({ cfg, now: () => at(DAY, '10:30'), charges, istDay });
  mem.open(card(), okPick());
  ok(mem.file === null, 'without a file the book is memory-only — a test cannot reach data/');
}

/* ── Step 6: measure + report ────────────────────────────────── @test:unit */
console.log('\nmeasure / report');
{
  const bars = [100, 101, 99, 102, 103, 104, 98, 97].map((c, i) => ({ t: i, c, h: c + 0.5, l: c - 0.5 }));
  const m = R.measure({ barT: 0, cross: 'UP' }, bars, cfg);
  ok(m[3].movePct === 2 && m[3].mfePct === 2.5 && m[3].maePct === -1.5, 'UP cross at 100: 3 bars later 102 → +2%; best high 102.5 → +2.5%; worst low 98.5 → −1.5%');
  ok(m[6].movePct === -2, '6 bars later 98 → −2% (against the cross)');
  const md = R.measure({ barT: 0, cross: 'DOWN' }, bars, cfg);
  ok(md[3].movePct === -2, 'the same move scored for a DOWN cross is −2% — sign follows the cross');
  eq(R.measure({ barT: 5, cross: 'UP' }, bars, cfg)[3], null, 'fewer than 3 later bars → null, not 0');

  const cards = [
    { tf: 5, state: 'ELIGIBLE', outcome: { 3: { movePct: 1 }, 6: null } },
    { tf: 5, state: 'ELIGIBLE', outcome: { 3: { movePct: -0.5 }, 6: null } },
    { tf: 3, state: 'BLOCKED', blockedBy: ['foBan', 'time'], outcome: { 3: { movePct: 0.2 }, 6: { movePct: 0.1 } } },
  ];
  const book = { open: [], rejected: [{}], closed: [
    { status: 'CLOSED', gross: 1000, charges: 100, net: 900, r: 1, exitReason: 'TARGET', exitEstimated: false },
    { status: 'CLOSED', gross: -500, charges: 90, net: -590, r: -0.5, exitReason: 'SL' },
    { status: 'UNRESOLVED', gross: null, net: null, exitReason: 'SQUARE_OFF' },
  ] };
  const r = R.build({ day: DAY, cards, book, health: { polls: 100 } }, cfg);
  ok(r.json.crosses.ELIGIBLE === 2 && r.json.blockedByGate.foBan === 1, 'counts by state and blocking gate');
  ok(r.json.measure[3].ELIGIBLE.avgMovePct === 0.25 && r.json.measure[3].ELIGIBLE.hitRatePct === 50, 'ELIGIBLE after 3 bars: avg +0.25%, hit 50%');
  ok(r.json.measure[6].ELIGIBLE.avgMovePct === null, 'nothing measured → null (the report writes "—")');
  ok(r.json.trades.closed === 2 && r.json.trades.unresolved === 1 && r.json.trades.grossRs === 500 && r.json.trades.netRs === 310 && r.json.trades.avgR === 0.25,
    'trades: 2 closed, 1 unresolved (kept out of the sums), gross ₹500, net ₹310, avg R 0.25');
  ok(/દિવસનો રિપોર્ટ/.test(r.markdown) && /ફક્ત કાગળ પર/.test(r.markdown) && /PF 0\.94/.test(r.markdown) && /—/.test(r.markdown),
    'the markdown is Gujarati, says paper-only and no measured edge, and shows "—" for missing numbers');
  ok(!/\b(BUY|SELL)\b/.test(r.markdown), 'the report never says BUY or SELL');
}

/* ── Step 5: the live mount over one simulated day ───────── @test:integration */
console.log('\nlive mount — one simulated day');
const express = require('express');
const SYMS = ['AAA', 'BBB', 'CCC'];
const DAYS = ['2026-09-11', '2026-09-14', '2026-09-15', '2026-09-16', '2026-09-17', '2026-09-18', '2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', DAY];
function world() {
  const data = new Map();   // symbol → rows (all minutes 09:15-15:29 of every day)
  [...SYMS, 'NIFTY'].forEach((s, si) => {
    let seed = 1000 + si * 77, p = s === 'NIFTY' ? 25000 : 1000 + si * 250;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const rows = [];
    for (const d of DAYS) {
      let drift = 0;
      for (let t = at(d, '09:15'); t < at(d, '15:30'); t += 60e3) {
        if (((t / 60e3) | 0) % 40 === 0) drift = (rnd() - 0.5) * p * 0.0012;
        const o = p, c = Math.round((p + drift + (rnd() - 0.5) * p * 0.0015) * 100) / 100;
        rows.push({ ts: t, open: o, high: Math.round((Math.max(o, c) + rnd() * p * 0.0005) * 100) / 100, low: Math.round((Math.min(o, c) - rnd() * p * 0.0005) * 100) / 100, close: c, volume: s === 'NIFTY' ? 0 : 1000 + Math.floor(rnd() * 5000) });
        p = c;
      }
    }
    data.set(s, rows);
  });
  return data;
}
const W = world();
let clock = at(DAY, '09:00');
const calls = { intraday: 0, daily: 0, quote: 0, fno: 0 };
const ids = { AAA: '11', BBB: '22', CCC: '33', NIFTY: '13' };
const back = Object.fromEntries(Object.entries(ids).map(([k, v]) => [v, k]));
const hist = {
  resolve: (s) => (ids[s] ? { symbol: s, securityId: ids[s], segment: s === 'NIFTY' ? 'IDX_I' : 'NSE_EQ', instrument: s === 'NIFTY' ? 'INDEX' : 'EQUITY', kind: s === 'NIFTY' ? 'index' : 'equity' } : null),
  async intraday(id, { from, to }) {
    calls.intraday++;
    if (id.kind === 'option') {                   // an option contract: premium = intrinsic + time value, from its stock
      calls.optIntraday = (calls.optIntraday || 0) + 1;
      const [s, k, type] = String(id.securityId).split('|');
      return W.get(s).filter((r) => { const d = istDay(r.ts); return d >= from && d <= to && r.ts + 60e3 <= clock; }).map((r) => {
        const pr = (px) => Math.max(0.05, Math.round(((type === 'CE' ? Math.max(0, px - Number(k)) : Math.max(0, Number(k) - px)) + 12) * 100) / 100);
        return { ts: r.ts, open: pr(r.open), high: pr(type === 'CE' ? r.high : r.low), low: pr(type === 'CE' ? r.low : r.high), close: pr(r.close), volume: 5000 };
      });
    }
    return W.get(id.symbol).filter((r) => {
      const d = istDay(r.ts), m = C.istParts(r.ts, cfg).minOfDay;
      if (d < from || d > to) return false;
      if (id.kind === 'equity' && m >= cfg._derived.equityEndMin) return false;   // Dhan equity stops at 15:14
      return r.ts + 60e3 <= clock;                                                // served only after the minute ended
    });
  },
  async daily(id, { from, to }) {
    calls.daily++;
    const out = [];
    const base = W.get(id.symbol)[0].close;
    for (let k = 300; k >= 1; k--) out.push({ day: new Date(Date.parse(DAYS[0]) - k * 86400e3).toISOString().slice(0, 10), close: base * (1 + Math.sin(k / 9) * 0.02) });
    return out.filter((r) => r.day >= from && r.day <= to);
  },
  expiries: () => ['2026-09-29', '2026-10-27'],
  strikes: (s) => { const p = W.get(s)[0].close; const st = s === 'NIFTY' ? 50 : 10; const c = Math.round(p / st) * st; return Array.from({ length: 241 }, (_, i) => c + (i - 120) * st); },
  resolveOption: (s, o) => ({ securityId: `${s}|${o.strike}|${o.type}`, segment: 'NSE_FNO', instrument: s === 'NIFTY' ? 'OPTIDX' : 'OPTSTK', kind: 'option', lot: s === 'NIFTY' ? 65 : 500 }),
};
const priceAt = (s, t) => { const rows = W.get(s); let r = rows[0]; for (const x of rows) { if (x.ts <= t) r = x; else break; } return r; };
async function quoteBatch(seg, list) {
  calls.quote++;
  const out = {};
  for (const id of list) {
    if (seg === 'NSE_FNO') {
      calls.fno++;
      const [s, k, type] = String(id).split('|');
      const spot = priceAt(s, clock).close;
      const intr = type === 'CE' ? Math.max(0, spot - Number(k)) : Math.max(0, Number(k) - spot);
      const prem = Math.round((intr + (s === 'NIFTY' ? 60 : 12)) * 100) / 100;
      out[id] = { last_price: prem, volume: 5e6, oi: 1e5, depth: { buy: [{ price: Math.round(prem * 0.995 * 20) / 20 }], sell: [{ price: Math.round(prem * 1.005 * 20) / 20 }] } };
    } else {
      const s = back[String(id)];
      const r = priceAt(s, clock);
      const cum = W.get(s).filter((x) => istDay(x.ts) === istDay(clock) && x.ts <= clock).reduce((a, x) => a + x.volume, 0);
      out[id] = { last_price: r.close, volume: cum };
    }
  }
  return out;
}
/* a fake of dhan-chain's getFull(): Dhan's reply already translated to the sweep's row shape */
const chainCalls = { n: 0 };
const fakeChain = {
  ids: (sym) => (W.get(sym) ? { lot: 500 } : null),
  async getFull(sym) {
    chainCalls.n++;
    if (!W.get(sym)) return { ok: false, symbol: sym, reason: 'NO_INSTRUMENT', detail: `${sym} is not in the Dhan instrument map`, rows: [] };
    const spot = priceAt(sym, clock).close;
    const md = (ltp, oi, prev) => ({ market_data: { ltp, oi, prev_oi: prev, volume: oi * 2, bid_price: ltp - 0.05, ask_price: ltp + 0.05, close_price: ltp }, option_greeks: { iv: 30 } });
    const base = Math.round(spot / 10) * 10;
    const rows = [-2, -1, 0, 1, 2].map((i) => { const k = base + i * 10;
      return { strike_price: k, underlying_spot_price: spot, expiry: '2026-09-29',
        call_options: md(Math.max(0.05, spot - k) + 10, 1000 * (3 + i), 900 * (3 + i)), put_options: md(Math.max(0.05, k - spot) + 10, 1000 * (3 - i), 1100 * (3 - i)) }; });
    return { ok: true, symbol: sym, expiry: '2026-09-29', rows, source: 'dhan' };
  },
};
const app = express();
/* EMA_KEEP_SERVER=1: keep the simulated day's server up and serve the page at / (manual UI check) */
if (process.env.EMA_KEEP_SERVER) app.get('/', (_q, r) => r.sendFile(path.join(ROOT, 'tools', 'ema-scan', 'page.html')));
/* keep mode only: a fake of the bot's chain route, so the Option chains tab can be looked at */
if (process.env.EMA_KEEP_SERVER) app.get('/api/stock-options/chain', (q, r) => {
  const s = String(q.query.s || '').toUpperCase();
  if (s === 'NIFTY') return r.json({ ok: false, symbol: s, reason: 'NOT_SWEPT' });
  const spot = W.get(s) ? W.get(s)[W.get(s).length - 1].close : 1000, stp = 10, atm = Math.round(spot / stp) * stp;
  const leg = (k, t) => { const intr = t === 'CE' ? Math.max(0, spot - k) : Math.max(0, k - spot); const ltp = Math.round((intr + 12 * Math.exp(-Math.abs(k - spot) / 40)) * 100) / 100;
    const oi = Math.round(200000 * Math.exp(-Math.abs(k - atm) / 60) * (t === 'CE' ? (k > atm ? 1.4 : 0.7) : (k < atm ? 1.3 : 0.6)) / 500) * 500;
    return { ltp, cost: ltp * 500, oi, oiChg: Math.round(oi * 0.08 * Math.sin(k)), vol: Math.round(oi * 3), iv: 28 + Math.abs(k - spot) / 20 }; };
  const strikes = Array.from({ length: 61 }, (_, i) => atm + (i - 30) * stp).map((k) => ({ k, ce: leg(k, 'CE'), pe: leg(k, 'PE') }));
  r.json({ ok: true, symbol: s, at: clock, spot, expiry: '2026-09-29', atmStrike: atm, maxPain: atm - stp, strikes, cost: { ce: strikes[30].ce.cost, pe: strikes[30].pe.cost } });
});
const dir = path.join(TMP, 'ema-scanner');
/* fix round 2 (docs/199 X10): the host's IV record — a chain sweep read every 14 minutes from 09:15,
   ATM IV 30-32, visible to the scanner 3 s after its stamp (the request takes that long) */
const fakeSnap = (s) => {
  const k = Math.floor((clock - 3000 - at(DAY, '09:15')) / (14 * 60e3));
  if (k < 0 || !W.get(s)) return null;
  return { at: at(DAY, '09:15') + k * 14 * 60e3, atmIv: 30 + (k % 3), src: 'test sweep' };
};
const api = mount(app, {
  cfg, hist, quoteBatch, universe: () => SYMS, dir, noTimer: true, now: () => clock, charges,
  nseLot: (s) => 500, registryLot: (s) => (s === 'NIFTY' ? 65 : null),
  banList: async () => ({ ok: true, symbols: ['CCC'] }), eventToday: () => false,
  newsFor: (s) => (s === 'AAA' ? { score: 7, dir: '+' } : null), optionIv: () => null,
  chain: fakeChain, optionSnap: fakeSnap,
});
const server = await new Promise((res) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => res(s)); });
const port = server.address().port;
const get = (p) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port, path: p }, (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => res({ status: r.statusCode, body: b, headers: r.headers })); }).on('error', rej));

/* SSE: open a stream now, collect events through the day */
const sse = [];
const sseReq = http.get({ host: '127.0.0.1', port, path: '/api/ema-scanner/stream' }, (r) => { r.setEncoding('utf8'); r.on('data', (c) => sse.push(c)); });
const settle = () => new Promise((r) => setTimeout(r, 150));
await settle();                                        // let the stream connect before the day starts

clock = at(DAY, '09:05');
await api.warmup();
const warmCalls = calls.intraday;
ok(api.state.warmup.done === 4 && api.state.warmup.errors === 0, `warm-up: 4 of 4 symbols (${warmCalls} intraday + ${calls.daily} daily calls, all through dhan-history)`);
const tStart = Date.now();
for (clock = at(DAY, '09:15', 10); clock <= at(DAY, '15:45'); clock += cfg.live.pollSec * 1000) await api.tick();
const simMs = Date.now() - tStart;
const cards = api.state.cards;
const st = api.statusView(clock);
ok(cards.length > 0, `the day produced ${cards.length} cross cards (ELIGIBLE ${st.counts.ELIGIBLE}, WATCH ${st.counts.WATCH}, BLOCKED ${st.counts.BLOCKED})`);
/* fix round 1 (docs/199): the source label names the FINAL rule (was 'dhan 1-min (exact)') */
ok(cards.every((c) => c.source.startsWith('dhan 1-min REST (final)')), 'every card was decided on FINAL (all-REST) bars, never on sampled ones');
ok(cards.filter((c) => c.symbol === 'CCC').every((c) => c.state === 'BLOCKED' && c.blockedBy.includes('foBan')), 'CCC is in the ban list → every CCC card is BLOCKED by foBan');
ok(cards.every((c) => c.verdict && c.verdict.reliability === null), 'each card carries the verdict with reliability null');
const elig = cards.filter((c) => c.state === 'ELIGIBLE');
ok(elig.every((c) => c.pick && ['OK', 'NO_DATA', 'ILLIQUID', 'TOO_COSTLY'].includes(c.pick.status) && c.paper), 'every ELIGIBLE card has an option pick and a paper answer (opened or why not)');
ok(cards.filter((c) => c.state === 'WATCH').every((c) => c.pick && c.pick.strike !== undefined && !c.paper), 'WATCH cards also carry their option leg (no blank columns) but never reach the paper book');
const paper = api.book.day(DAY);
ok(paper.open.length === 0, `after 15:15 no paper position is open (${paper.closed.length} closed, ${paper.rejected.length} rejected)`);
ok(paper.closed.every((p) => ['SL', 'TARGET', 'SQUARE_OFF', 'REVERSE_CROSS'].includes(p.exitReason)), 'every exit has a named reason');
ok(paper.closed.every((p) => p.status !== 'CLOSED' || (p.entry > 0 && p.exit > 0 && p.qty > 0)), 'every closed trade has a real entry, exit and quantity');
ok(cards.filter((c) => c.state !== 'BLOCKED').every((c) => { const m = C.istParts(c.barEnd, cfg).minOfDay; return m >= 570 && m <= 885; }), 'no non-blocked card outside 09:30-14:45');
ok(fs.existsSync(path.join(dir, `report-${DAY}.json`)) && fs.existsSync(path.join(dir, `report-${DAY}.md`)), 'at 15:40 the report was written (JSON + Gujarati markdown)');
const tail = JSON.parse(fs.readFileSync(path.join(dir, 'tail', `${DAY}.json`), 'utf8'));
ok(tail.symbols.AAA && tail.symbols.AAA.length === 15 && !tail.symbols.NIFTY, 'the equity 15:15-15:29 minutes (which Dhan does not serve) were built from quotes and saved — 15 for AAA; none for the index');
ok(fs.existsSync(path.join(dir, 'paper-book.json')), 'the paper book is on disk under the scanner\'s own directory');
ok(api.state.health.exactReads > 0 && api.state.health.errors === 0, `${api.state.health.exactReads} exact re-reads, 0 errors`);
/* fix round 2 (docs/199 X10): IV + OI are inputs, read as of the bar close, stored on the card */
{
  const T15 = 15 * 60e3;
  ok(cards.every((c) => c.ivoi && c.ivoi.asOf === c.barEnd), 'every card carries its IV/OI snapshot taken AS OF its bar close (asOf = barEnd), however late it was decided');
  ok(cards.every((c) => (c.ivAt === null || (c.ivAt <= c.barEnd && c.ivKnownAt <= c.barEnd)) && (c.oiAt === null || c.oiAt <= c.barEnd) && (c.oiPrevAt === null || c.oiPrevAt <= c.barEnd - T15)),
    'ivAt / ivKnownAt / oiAt ≤ the close and oiPrevAt ≤ the close − 15 min on every card (point-in-time)');
  const withBoth = cards.filter((c) => c.ivAt !== null && c.oiAt !== null);
  ok(withBoth.length > 0 && withBoth.every((c) => !c.waitReasons.includes('IV DATA MISSING') && !c.waitReasons.includes('OI DATA MISSING')), `${withBoth.length} cards had both inputs (CE/PE OI from the scanner's own option quotes, IV from the host sweep)`);
  const miss = cards.filter((c) => c.ivAt === null || c.oiAt === null);
  ok(miss.every((c) => c.state === 'BLOCKED' && (c.waitReasons.includes('IV DATA MISSING') || c.waitReasons.includes('OI DATA MISSING'))), `${miss.length} cards without an input are BLOCKED with the WAIT reason`);
  const ivf = path.join(dir, 'iv-history', `iv-${DAY}.jsonl`), oif = path.join(dir, 'iv-history', `oi-${DAY}.jsonl`);
  ok(fs.existsSync(ivf) && fs.existsSync(oif) && fs.readFileSync(oif, 'utf8').split('\n').filter(Boolean).every((l) => { const o = JSON.parse(l); return /\|(CE|PE)$/.test(o.k) && o.oi === 1e5; }),
    'the observations are persisted point-in-time under data/ema-scanner/iv-history/ (iv-<day>.jsonl, oi-<day>.jsonl; one CE + one PE contract per symbol)');
}
ok(simMs < 120000, `a whole simulated day (${Math.round((at(DAY, '15:45') - at(DAY, '09:15')) / 10000)} ticks) ran in ${simMs} ms (bound 120 s) @test:performance`);

/* @test:failure — a restart after the close keeps the day */
{
  const repFile = path.join(dir, `report-${DAY}.json`);
  const before = fs.readFileSync(repFile, 'utf8');
  const again = mount(null, { cfg, hist, quoteBatch, universe: () => SYMS, dir, noTimer: true, now: () => at(DAY, '16:00'), charges });
  await again.tick();
  ok(again.state.cards.length === cards.length, `a restart at 16:00 reloads today's ${cards.length} cards from cards-${DAY}.jsonl`);
  ok(fs.readFileSync(repFile, 'utf8') === before, 'and does NOT overwrite the 15:40 report with an empty day');
  ok(again.book.day(DAY).closed.length === paper.closed.length, 'the paper book reloads the same closed trades');
  again.stop();
}

/* ── FIX ROUND 1 (docs/199): every bar close, FINAL candles, one path, event store ── */
console.log('\nfix round 1 — no-repaint (docs/199)');
/* @test:regression — G1: every timeframe is decided at its OWN bar ends, every symbol, no cap */
{
  const eng = JSON.parse(fs.readFileSync(path.join(dir, `engine-${DAY}.json`), 'utf8'));
  const lastBar = (tf) => at(DAY, '15:15') - tf * 60e3;            // the last bar that ends by 15:15
  ok(SYMS.concat('NIFTY').every((s) => [3, 5, 15].every((tf) => eng.done[s] && eng.done[s][tf] >= lastBar(tf))),
    'every symbol (no near-cross subset) decided every 3m, 5m and 15m bar up to the one ending 15:15 (engine-<day>.json)');
  const off15 = cards.filter((c) => c.tf === 5 && (C.istParts(c.barEnd, cfg).minOfDay - 555) % 15 !== 0);
  ok(off15.length > 0, `5m crosses are decided at 5-minute closes off the 15-minute grid too (${off15.length} cards, e.g. ${off15[0] && new Date(off15[0].barEnd + 19800e3).toISOString().slice(11, 16)})`);
  ok(cards.every((c) => C.istParts(c.barEnd, cfg).minOfDay <= cfg._derived.equityEndMin), 'no card from a bar ending after 15:15 (WAIT "SESSION END")');
  ok((api.state.health.waits['SESSION END'] || 0) > 0, `bars after 15:15 were answered WAIT "SESSION END" (${api.state.health.waits['SESSION END']})`);
}
/* @test:regression — D2/T1: stable id, barsSinceCross, real timestamps on every card */
{
  const idRe = /^[A-Z0-9&]+_(3|5|15)M_\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+05:30_(BULL|BEAR)$/;
  ok(cards.every((c) => idRe.test(c.id) && c.id.includes(`_${c.tf}M_`) && c.id.endsWith(c.cross === 'UP' ? '_BULL' : '_BEAR')), `every card carries its id, e.g. ${cards[0].id}`);
  ok(new Set(cards.map((c) => c.id)).size === cards.length, 'ids are unique');
  ok(cards.every((c) => Number.isInteger(c.barsSinceCross) && c.barsSinceCross >= 0), 'barsSinceCross stored (0 = decided while the cross bar was the newest closed bar)');
  ok(cards.every((c) => c.barEnd <= Date.parse(c.calcStartAt) && Date.parse(c.calcStartAt) <= Date.parse(c.calcEndAt) && Date.parse(c.calcEndAt) <= Date.parse(c.emittedAt)),
    'close ≤ calcStartAt ≤ calcEndAt ≤ emittedAt on every card (§32)');
  const lines = fs.readFileSync(path.join(dir, `cards-${DAY}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const firsts = lines.filter((l) => !l._update).map((l) => l.id);
  ok(new Set(firsts).size === firsts.length && lines.every((l) => l.id), `the ledger has one event line per id (${firsts.length}), every line carries the id`);
}
/* @test:failure — FINAL: Dhan serves each minute 20 s late → WAIT "CANDLE NOT FINAL", decided the next minute on the final candle */
{
  const saveClock = clock;
  const late = { ...hist, intraday: async (id, o) => (await hist.intraday(id, o)).filter((r) => r.ts + 80e3 <= clock) };
  const ddir = path.join(TMP, 'final20');
  clock = at(DAY, '09:05');
  const m = mount(null, { cfg, hist: late, quoteBatch, universe: () => SYMS, dir: ddir, noTimer: true, now: () => clock, charges, banList: async () => ({ ok: true, symbols: [] }), eventToday: () => false });
  await m.warmup();
  for (clock = at(DAY, '09:15', 5); clock <= at(DAY, '12:00'); clock += 5000) await m.tick();
  const finals = new Map();
  for (const s of SYMS.concat('NIFTY')) for (const tf of [3, 5, 15]) for (const b of C.aggregate(C.fromDhanRows(W.get(s).filter((r) => istDay(r.ts) === DAY)).bars, tf, cfg)) finals.set(`${s}:${tf}:${b.t}`, b.c);
  const wrong = m.state.cards.filter((c) => finals.get(`${c.symbol}:${c.tf}:${c.barT}`) !== c.close);
  ok(m.state.cards.length > 0 && wrong.length === 0, `with REST 20 s late: ${m.state.cards.length} cards, ${wrong.length} decided on a close that differs from the final candle`);
  ok((m.state.health.waits['CANDLE NOT FINAL'] || 0) > 0 && m.state.cards.every((c) => Date.parse(c.calcStartAt) >= c.barEnd + 20e3),
    `the scanner WAITED "CANDLE NOT FINAL" (${m.state.health.waits['CANDLE NOT FINAL']} times) and decided each bar only after its last minute was served`);
  m.stop();
  clock = saveClock;
}
/* @test:failure — LATE_TICK: a revision of a minute whose bar was decided is logged, never applied */
{
  const saveClock = clock;
  const REV = at(DAY, '09:40');                      // a minute inside decided bars
  let revised = false;
  const rev = { ...hist, intraday: async (id, o) => (await hist.intraday(id, o)).map((r) => (revised && id.symbol === 'AAA' && r.ts === REV ? { ...r, close: r.close + 7, high: Math.max(r.high, r.close + 7) } : r)) };
  const ldir = path.join(TMP, 'latetick');
  clock = at(DAY, '09:05');
  const m = mount(null, { cfg, hist: rev, quoteBatch, universe: () => SYMS, dir: ldir, noTimer: true, now: () => clock, charges, banList: async () => ({ ok: true, symbols: [] }), eventToday: () => false });
  await m.warmup();
  for (clock = at(DAY, '09:15', 5); clock <= at(DAY, '10:30'); clock += 5000) await m.tick();
  const before = m.state.sym.get('AAA').builder.bars1m().find((b) => b.t === REV);
  revised = true;
  for (; clock <= at(DAY, '10:40'); clock += 5000) await m.tick();
  const after = m.state.sym.get('AAA').builder.bars1m().find((b) => b.t === REV);
  const lf = path.join(ldir, `late-ticks-${DAY}.jsonl`);
  const recs = fs.existsSync(lf) ? fs.readFileSync(lf, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const r0 = recs.find((r) => r.symbol === 'AAA' && r.kind === 'REST_REVISION');
  ok(after.c === before.c && m.state.health.lateTicks >= 1, `the frozen 09:40 minute kept its close ${before.c} (the vendor's revised ${before.c + 7} was not applied)`);
  ok(r0 && r0.targets.length >= 3 && r0.targets.every((x) => x.old && x.new && Array.isArray(x.signalAffected)) && recs.filter((r) => r.symbol === 'AAA' && r.kind === 'REST_REVISION').length === 1,
    `LATE_TICK logged once to late-ticks-${DAY}.jsonl with every target candle (old/new OHLCV, signals affected): ${r0 && r0.targets.map((x) => x.tf + 'm ' + x.candle.slice(11, 16)).join(', ')}`);
  m.stop();
  clock = saveClock;
}
/* @test:failure — single writer: a second mount (another process) on the same ledger refuses to write */
{
  const cp = require('child_process');
  const out = cp.spawnSync(process.execPath, ['-e', `
    const m = require(${JSON.stringify(path.join(ROOT, 'ema-scanner', 'index.js'))})(null, { dir: ${JSON.stringify(dir)}, noTimer: true, hist: { resolve: () => null }, universe: () => [], now: () => ${at(DAY, '10:00')} });
    process.stdout.write(JSON.stringify({ writer: m.state.health.writer, lock: m.state.health.lock })); m.stop();`], { encoding: 'utf8', timeout: 30000 });
  let j = null; try { j = JSON.parse(out.stdout); } catch (_) { /* reported below */ }
  ok(j && j.writer === false && /REFUSED — process \d+ holds the ledger/.test(j.lock), `a second process on the same directory does not write: ${j ? j.lock : out.stderr.slice(0, 200)}`);
  ok(api.state.health.writer === true && api.state.health.lock === 'held', 'the first mount holds the lock');
}
/* @test:regression — restart: state comes back with the ledger; nothing duplicated, nothing resurrected */
{
  const saveClock = clock;
  const run = async (rdir, stopAt) => {
    clock = at(DAY, '09:05');
    const mk2 = () => mount(null, { cfg, hist, quoteBatch, universe: () => SYMS, dir: rdir, noTimer: true, now: () => clock, charges, banList: async () => ({ ok: true, symbols: [] }), eventToday: () => false });
    let m = mk2(); await m.warmup();
    let restored = null;
    for (clock = at(DAY, '09:15', 5); clock <= at(DAY, '12:00'); clock += 5000) {
      if (stopAt && clock === stopAt) { m.stop(); m = mk2(); await m.tick(); while (m.state.warmup.running) await new Promise((r) => setImmediate(r)); restored = m.state.stateRestored; }
      await m.tick();
    }
    const lines = fs.readFileSync(path.join(rdir, `cards-${DAY}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => !l._update);
    m.stop();
    return { ids: lines.map((l) => l.id).sort(), sig: lines.map((l) => `${l.id}|${l.state}|${l.score}`).sort().join('\n'), restored };
  };
  const U = await run(path.join(TMP, 'rs-u'), null);
  const R = await run(path.join(TMP, 'rs-r'), at(DAY, '10:46', 5));
  ok(R.restored === true && U.ids.length > 0 && U.sig === R.sig, `restart at 10:46:05 (engine state restored: ${R.restored}): the ledger equals the uninterrupted one — ${U.ids.length} events, same ids, states and scores`);
  clock = saveClock;
}

/* @test:performance — the warm cache: a restart does not download the past days again */
{
  const wdir = path.join(TMP, 'warmcache');
  const tRestart = at(DAY, '13:16');
  const saveClock = clock; clock = tRestart;
  const m1 = mount(null, { cfg, hist, quoteBatch, universe: () => SYMS, dir: wdir, noTimer: true, now: () => clock, charges });
  const c0 = { i: calls.intraday, d: calls.daily };
  await m1.warmup();
  const first = { i: calls.intraday - c0.i, d: calls.daily - c0.d };
  const ema1 = I.computeAll(m1.state.sym.get('AAA').builder.build(15, clock), cfg).last;
  m1.stop();
  /* fix round 1: the call COUNT is no longer a usable proxy (the fake answers any range in one
     call, and the first warm-up no longer re-picks option legs); what matters is that after the
     restart no past day is asked for again — every intraday call asks for today only */
  const ranges = [];
  const spy = { ...hist, intraday: (id, o) => { ranges.push([o.from, o.to]); return hist.intraday(id, o); } };
  const m2 = mount(null, { cfg, hist: spy, quoteBatch, universe: () => SYMS, dir: wdir, noTimer: true, now: () => clock, charges });
  const c1 = { i: calls.intraday, d: calls.daily };
  await m2.warmup();
  const second = { i: calls.intraday - c1.i, d: calls.daily - c1.d };
  const ema2 = I.computeAll(m2.state.sym.get('AAA').builder.build(15, clock), cfg).last;
  ok(second.d === 0 && ranges.length > 0 && ranges.every(([f, t]) => f === DAY && t === DAY) && m2.state.health.warmCacheHits > 0,
    `a same-day restart reads the past days from the warm cache: ${first.i} intraday + ${first.d} daily calls first time, ${second.i} + ${second.d} after the restart, every one for today only`);
  ok(m2.state.sym.get('AAA').builder.bars1m().length === m1.state.sym.get('AAA').builder.bars1m().length && ema2.emaFast === ema1.emaFast && ema2.emaSlow === ema1.emaSlow,
    `and the candles and EMAs are identical to a full download (AAA 15m EMA9 ${ema2.emaFast.toFixed(2)}, EMA21 ${ema2.emaSlow.toFixed(2)})`);
  m2.stop();
  clock = saveClock;
}

/* UPSTOX HISTORY — the days before today come from Upstox; today stays on Dhan; any failure → Dhan.
   (Was written as a "test:upstox" marker, which the Testing Rule reads as a ninth, invented test
   category and failed on; it is a section label, so it is spelled as one. 2026-10-10, PROGRESS-S1) */
{
  const { UpstoxHistory } = require(path.join(ROOT, 'ema-scanner', 'upstox-history.js'));
  const saveClock = clock; clock = at(DAY, '13:16');
  const EXP = ['2026-09-29', '2026-10-27'];
  const master = [];
  for (const s of SYMS) {
    master.push({ segment: 'NSE_EQ', instrument_type: 'EQ', trading_symbol: s, instrument_key: `NSE_EQ|INE${s}` });
  }
  for (const s of [...SYMS, 'NIFTY']) {
    for (const e of EXP) for (const k of hist.strikes(s)) for (const ty of ['CE', 'PE'])
      master.push({ segment: 'NSE_FO', instrument_type: ty, underlying_symbol: s, expiry: Date.parse(e + 'T00:00:00+05:30'), strike_price: k, instrument_key: `NSE_FO|${s}|${k}|${ty}` });
  }
  master.push({ segment: 'NSE_FO', instrument_type: 'FUT', underlying_symbol: 'AAA', expiry: Date.parse('2026-09-29T00:00:00+05:30'), instrument_key: 'NSE_FO|AAAFUT' });
  const upCalls = { n: 0, urls: [], auth: [] };
  const iso = (ms) => new Date(ms + 330 * 60e3).toISOString().slice(0, 19) + '+05:30';
  /* a fake Upstox API: same market as the fake Dhan, but equity runs to 15:29 like the real one */
  const upFetch = (mode) => async (url, opt) => {
    upCalls.n++; upCalls.urls.push(url); upCalls.auth.push(opt.headers.Authorization);
    if (mode === '401') return { status: 401, text: async () => JSON.stringify({ status: 'error', errors: [{ errorCode: 'UDAPI100050', message: 'Invalid token used to access API' }] }) };
    const m = url.match(/historical-candle\/([^/]+)\/(minutes|days)\/1\/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/);
    const key = decodeURIComponent(m[1]), to = m[3], from = m[4];
    const save = { ...calls };
    let rows;
    if (m[2] === 'days') rows = await hist.daily({ symbol: key === 'NSE_INDEX|Nifty 50' ? 'NIFTY' : key.split('|')[1].replace(/^INE/, '') }, { from, to });
    else if (key.startsWith('NSE_FO|')) { const [, s, k, ty] = key.split('|'); rows = await hist.intraday({ kind: 'option', securityId: `${s}|${k}|${ty}` }, { from, to }); }
    else rows = await hist.intraday({ kind: 'index', symbol: key === 'NSE_INDEX|Nifty 50' ? 'NIFTY' : key.split('|')[1].replace(/^INE/, '') }, { from, to });
    Object.assign(calls, save);
    const candles = rows.map((r) => [r.ts ? iso(r.ts) : `${r.day}T00:00:00+05:30`, r.open ?? r.close, r.high ?? r.close, r.low ?? r.close, r.close, r.volume ?? 0, 0]).reverse();
    return { status: 200, text: async () => JSON.stringify({ status: 'success', data: { candles } }) };
  };
  const mkUp = (mode, extra = {}) => new UpstoxHistory({ token: 'test-token-not-real', fetch: upFetch(mode), now: () => clock, minGapMs: 0, masterLoader: async () => master, ...extra });

  const base = mount(null, { cfg, hist, quoteBatch, universe: () => SYMS, noTimer: true, now: () => clock, charges, upstox: null });
  await base.warmup();
  const emaOf = (m, s) => I.computeAll(m.state.sym.get(s).builder.build(5, clock), cfg).last;

  const cfgUp = { ...cfg, history: { priorDaysSource: 'upstox', upstoxAuthRetryMin: 30 } };
  const dhanDays = [];
  const spyHist = { ...hist, intraday: (id, o) => { dhanDays.push([o.from, o.to]); return hist.intraday(id, o); }, daily: (id, o) => { dhanDays.push(['daily', o.from]); return hist.daily(id, o); } };
  const up1 = mkUp('ok');
  const m1 = mount(null, { cfg: cfgUp, hist: spyHist, quoteBatch, universe: () => SYMS, noTimer: true, now: () => clock, charges, upstox: up1 });
  await m1.warmup();
  ok(m1.state.health.upstoxWarm >= SYMS.length + 1 && dhanDays.length > 0 && dhanDays.every((d) => d[0] === DAY && d[1] === DAY),
    `with Upstox on, Dhan is asked only for today (${dhanDays.length} Dhan calls, all ${DAY}); ${m1.state.health.upstoxWarm} histories + ${m1.state.health.upstoxDaily || 0} daily came from Upstox`);
  const same = ['AAA', 'BBB', 'CCC', 'NIFTY'].every((s) => { const a = emaOf(base, s), b = emaOf(m1, s); return a.emaFast === b.emaFast && a.emaSlow === b.emaSlow; });
  ok(same && m1.state.sym.get('AAA').builder.bars1m().length === base.state.sym.get('AAA').builder.bars1m().length,
    `and every EMA is identical to an all-Dhan warm-up — Upstox's 15:15-15:29 equity bars are cut (AAA 5m EMA9 ${emaOf(m1, 'AAA').emaFast.toFixed(2)})`);
  ok(upCalls.urls.every((u) => /\/v3\/historical-candle\//.test(u)) && upCalls.auth.every((a) => a === 'Bearer test-token-not-real'),
    'Upstox is called on its v3 historical-candle path with the token as a Bearer header');
  const stJson = JSON.stringify(m1.statusView()) + JSON.stringify(up1.status());
  ok(!stJson.includes('test-token-not-real'), 'the token never appears in any status output');
  m1.stop();

  /* option legs: key from Upstox's own master, and a contract missing from it → Dhan */
  const k1 = await up1.keyFor({ kind: 'option', symbol: 'AAA', expiry: '2026-09-29', strike: hist.strikes('AAA')[120], type: 'CE' });
  ok(k1 === `NSE_FO|AAA|${hist.strikes('AAA')[120]}|CE`, `an option's Upstox key comes from the instrument master (${k1})`);
  let unm = null; try { await up1.keyFor({ kind: 'option', symbol: 'AAA', expiry: '2026-09-29', strike: 1, type: 'CE' }); } catch (e) { unm = e.code; }
  eq(unm, 'UPSTOX_UNMAPPED', 'a contract not in the master is an error — never a guessed key');

  /* 401 (expired token) → the whole range from Dhan, same EMAs, Upstox paused */
  dhanDays.length = 0;
  const m2 = mount(null, { cfg: cfgUp, hist: spyHist, quoteBatch, universe: () => SYMS, noTimer: true, now: () => clock, charges, upstox: mkUp('401') });
  await m2.warmup();
  const same2 = ['AAA', 'NIFTY'].every((s) => { const a = emaOf(base, s), b = emaOf(m2, s); return a.emaFast === b.emaFast && a.emaSlow === b.emaSlow; });
  ok(same2 && (m2.state.health.upstoxFail || 0) === 1 && dhanDays.some((d) => d[0] < DAY),
    `an expired Upstox token falls back to Dhan for the whole range (EMAs identical; ${m2.state.health.upstoxFail} Upstox failure, then paused — not asked again for every symbol)`);
  m2.stop();

  /* the own budget refuses BEFORE the call; 1-min ranges longer than 28 days are split */
  const up3 = mkUp('ok', { budgetMin: 1 });
  await up3.intraday1m({ kind: 'index', symbol: 'NIFTY' }, DAYS[0], DAYS[0]);
  let bcode = null; const n0 = upCalls.n;
  try { await up3.intraday1m({ kind: 'index', symbol: 'NIFTY' }, DAYS[1], DAYS[1]); } catch (e) { bcode = e.code; }
  ok(bcode === 'UPSTOX_BUDGET' && upCalls.n === n0, 'over its own per-minute budget the reader refuses without calling Upstox');
  upCalls.urls.length = 0;
  await mkUp('ok').intraday1m({ kind: 'index', symbol: 'NIFTY' }, '2026-07-01', '2026-09-10');
  eq(upCalls.urls.length, 3, 'a 72-day 1-min range is read in 28-day windows (3 calls)');
  const noTok = new UpstoxHistory({ token: '' });
  ok(!noTok.enabled() && noTok.status().enabled === false, 'no token → the Upstox reader is disabled');

  /* the verify route compares the vendors minute by minute */
  const vapp = express();
  const vm = mount(vapp, { cfg: cfgUp, hist, quoteBatch, universe: () => SYMS, noTimer: true, now: () => clock, charges, upstox: mkUp('ok') });
  await vm.warmup();
  const vs = vapp.listen(0); const vport = vs.address().port;
  const vr = await (await fetch(`http://127.0.0.1:${vport}/api/ema-scanner/verify-sources?s=AAA&day=${DAYS[9]}`)).json();
  ok(vr.ok && vr.common === vr.dhanBars && vr.priceMismatches === 0 && vr.volumeMismatches === 0 && vr.onlyUpstox.length === 15 && vr.onlyUpstox[0] === '15:15:00',
    `verify-sources: ${vr.common} common minutes, 0 price and 0 volume differences, Upstox's extra ${vr.onlyUpstox.length} minutes are 15:15-15:29`);
  const bad = await fetch(`http://127.0.0.1:${vport}/api/ema-scanner/verify-sources?s=AAA&day=${DAY}`);
  eq(bad.status, 400, 'verify-sources refuses today (only past days are compared)');
  vm.stop(); vs.close();
  base.stop();
  clock = saveClock;
}

/* @test:failure — a restart in the middle of the day catches up the crosses it missed */
{
  const saveClock = clock; clock = at(DAY, '13:16');
  const mid = mount(null, { cfg, hist, quoteBatch, universe: () => SYMS, dir: path.join(TMP, 'midday'), noTimer: true, now: () => clock, charges,
    nseLot: () => 500, registryLot: (s) => (s === 'NIFTY' ? 65 : null), banList: async () => ({ ok: true, symbols: ['CCC'] }), eventToday: () => false });
  await mid.tick();                                           // sets the day and starts the warm-up
  while (mid.state.warmup.running) await new Promise((r) => setTimeout(r, 20));
  const key = (c) => `${c.symbol}:${c.tf}:${c.barT}`;
  const before = cards.filter((c) => c.state !== 'BLOCKED' && c.barEnd <= clock - 5000);
  const got = new Set(mid.state.cards.map(key));
  const found = before.filter((c) => got.has(key(c)));
  ok(before.length > 0 && found.length === before.length && mid.state.cards.every((c) => c.day === DAY && c.catchUp && c.barEnd <= clock),
    `a restart at 13:16 replays today's closed bars: all ${before.length} non-blocked crosses the live run had found by then are back (${mid.state.cards.length} catch-up cards in all), none from an unclosed bar`);
  const liveOc = api.state.optCrosses.filter((e) => e.barEnd <= clock - 5000);
  const midOc = new Set(mid.state.optCrosses.map((e) => e.k));
  ok(mid.state.optCrosses.length > 0 && liveOc.filter((e) => mid.state.legs.has(e.k.split(':')[0]) && midOc.has(e.k)).length > 0 && mid.state.optCrosses.every((e) => e.catchUp),
    `and today's option-chart crosses are caught up too (${mid.state.optCrosses.length})`);
  const n0 = mid.state.cards.length;
  await mid.warmup();
  eq(mid.state.cards.length, n0, 'nothing is added twice');
  mid.stop();
  clock = saveClock;
}

/* @test:failure — after a restart the host calendar is empty ("NOT_CALLED"): the scanner reads it itself */
{
  const saveClock = clock; clock = at(DAY, '13:16');
  let refreshes = 0;
  const cal = mount(null, { cfg, hist, quoteBatch, universe: () => SYMS, noTimer: true, now: () => clock, charges,
    nseLot: () => 500, registryLot: (s) => (s === 'NIFTY' ? 65 : null), banList: async () => ({ ok: true, symbols: [] }),
    eventToday: () => null,
    calendarFactory: () => ({ refresh: async () => { refreshes++; return { bmOk: true, caOk: true, meetings: 1 }; }, isMeetingDay: (s) => s === 'BBB' }) });
  await cal.tick();
  while (cal.state.warmup.running) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => setTimeout(r, 30));
  const g = (c) => (c.gates || []).find((x) => x.id === 'eventDay');
  const late = cal.state.cards.filter((c) => g(c) && g(c).pass !== null);
  ok(refreshes === 1 && cal.state.health.ownCalendar && cal.state.health.ownCalendar.ok,
    'when the host has no calendar answer, the scanner refreshes the NSE board-meeting calendar itself (once)');
  for (clock = at(DAY, '13:16', 10); clock <= at(DAY, '13:40'); clock += cfg.live.pollSec * 1000) await cal.tick();
  const after = cal.state.cards.filter((c) => c.barEnd > at(DAY, '13:17'));
  ok(after.length > 0 && after.every((c) => g(c) && g(c).pass === (c.symbol !== 'BBB')),
    `crosses after that carry a known event-day answer (${after.length} cards; BBB's meeting day blocks, the rest pass) instead of "UNKNOWN → blocked"`);
  eq(refreshes, 1, 'and it is not asked again within the hour');
  cal.stop();
  clock = saveClock;
}

/* @test:memory-leak — state stays bounded */
ok(api.state.sym.size === SYMS.length + cfg.live.indices.length && api.state.sym.get('BANKNIFTY').warmError === 'no Dhan securityId' && [...api.state.sym.values()].every((x) => x.builder.size() <= cfg.candles.maxBars1mPerSymbol), `one builder per symbol (BANKNIFTY honestly unresolved in this fake broker), each within its 1-min cap (${[...api.state.sym.values()].map((x) => x.symbol + ' ' + x.builder.size()).join(', ')})`);

/* the all-stocks board (owner: "all 210 stock with stock option") */
{
  const B = api.state.board;
  ok(B && B.rows.length === 4 && B.rows.every((r) => r.warm), `the board lists every resolved symbol (${B && B.rows.map((r) => r.symbol).join(', ')}) — BANKNIFTY is unresolved in this fake broker and is not shown as a blank row`);
  const aaa = B.rows.find((r) => r.symbol === 'AAA');
  ok(['UP', 'DOWN'].includes(aaa.tf[5].side) && ['UP', 'DOWN'].includes(aaa.tf[15].side) && Number.isFinite(aaa.tf[5].emaFast),
    `AAA shows its EMA side on 5m (${aaa.tf[5].side}) and 15m (${aaa.tf[15].side})`);
  ok(aaa.option && Number.isFinite(aaa.option.strike) && aaa.option.ce && aaa.option.pe && aaa.option.ce.ltp > 0 && aaa.option.pe.ltp > 0 && aaa.option.lot === 500,
    `AAA carries its ATM ${aaa.option.strike} CE ${aaa.option.ce.ltp} / PE ${aaa.option.pe.ltp}, lot 500`);
  ok(Math.abs(aaa.option.strike - aaa.ltp) <= 10, 'the board strike is the listed strike nearest the last price');
  const x = aaa.tf[5];
  ok(x.side === (x.emaFast > x.emaSlow ? 'UP' : 'DOWN'), 'side = EMA9 above EMA21 → UP, below → DOWN');
  ok([9, 21, 50, 200].every((n) => Number.isFinite(aaa.tf[15].ema[n])) && ['UP', 'DOWN'].includes(aaa.tf[15].vs[200].side),
    `EMA categories: 15m EMA9/21/50/200 all present; price vs EMA200 = ${aaa.tf[15].vs[200].side} (${aaa.tf[15].vs[200].distPct.toFixed(2)}%)`);
  const v = aaa.tf[15];
  ok(v.vs[50].side === (v.close > v.ema[50] ? 'UP' : 'DOWN') && v.pairs['50x200'].side === (v.ema[50] > v.ema[200] ? 'UP' : 'DOWN'),
    'price-vs-EMA and 50×200 sides agree with the EMA values');
  ok(v.pairs['9x21'].side === v.side, 'the 9×21 pair is the same as the scanner\'s own side');
  const bj = JSON.parse((await get('/api/ema-scanner/board')).body);
  ok(bj.ok && bj.rows.length === 4 && bj.timeframes.join() === '3,5,15' && bj.emas.join() === '9,21,50,200' && bj.pairs.join() === '9x21,21x50,50x200', 'GET /api/ema-scanner/board serves the board with its EMA categories');
}

/* option-chart EMA (owner: "Option na chart par EMA") */
{
  const legs = [...api.state.legs.values()];
  ok(legs.filter((l) => l.moneyness === 'ATM').length === 8 && legs.every((l) => l.warm), `every resolved symbol has its ATM CE and PE leg with its own candles (${legs.length} legs, all warmed from the contract's 1-min history)`);
  const nOtm = legs.filter((l) => l.symbol === 'NIFTY' && l.moneyness === 'OTM1')
  const nAtm = legs.find((l) => l.symbol === 'NIFTY' && l.moneyness === 'ATM');
  ok(nOtm.length === 2 && nOtm.find((l) => l.type === 'CE').strike === nAtm.strike + 50 && nOtm.find((l) => l.type === 'PE').strike === nAtm.strike - 50,
    `index options: NIFTY also gets the 1-strike OTM CE ${nOtm.find((l) => l.type === 'CE').strike} and OTM PE ${nOtm.find((l) => l.type === 'PE').strike} around ATM ${nAtm.strike}`);
  ok(legs.filter((l) => l.kind !== 'index').every((l) => l.moneyness === 'ATM'), 'stocks stay ATM only (no extra legs, no extra Dhan calls)');
  ok(calls.optIntraday > 8, `option legs were warmed and re-read from the contract's own 1-min history (${calls.optIntraday} calls)`);
  const oc = api.state.optCrosses;
  ok(oc.length > 0 && oc.every((e) => ['CE', 'PE'].includes(e.type) && ['UP', 'DOWN'].includes(e.cross) && Number.isFinite(e.emaFast) && e.source.includes('option contract')),
    `EMA 9/21 crosses were detected on the option premium charts themselves (${oc.length} today: CE ${oc.filter((e) => e.type === 'CE').length}, PE ${oc.filter((e) => e.type === 'PE').length})`);
  ok(oc.every((e) => { const m = C.istParts(e.barEnd, cfg).minOfDay; return m > 555 && m <= 930; }), 'every option-chart cross is on a closed bar inside the session');
  const idxX = oc.filter((e) => e.kind === 'index');
  ok(idxX.length > 0 && idxX.every((e) => e.symbol === 'NIFTY' && ['ATM', 'OTM1'].includes(e.moneyness)) && oc.filter((e) => e.kind === 'equity').every((e) => e.moneyness === 'ATM'),
    `index option crosses are marked kind "index" with ATM / OTM1 (${idxX.length} on NIFTY: ATM ${idxX.filter((e) => e.moneyness === 'ATM').length}, OTM1 ${idxX.filter((e) => e.moneyness === 'OTM1').length})`);
  const r = api.state.board.rows.find((x) => x.symbol === 'AAA');
  ok(r.optionChart && r.optionChart.ce && r.optionChart.pe && r.optionChart.ce.tf[5] && r.optionChart.ce.tf[5].pairs && ['UP', 'DOWN'].includes(r.optionChart.ce.tf[5].pairs['9x21'].side),
    `the board carries the CE and PE chart EMA state (AAA CE 5m 9×21 = ${r.optionChart.ce.tf[5].pairs['9x21'].side}, PE 5m = ${r.optionChart.pe.tf[5].pairs['9x21'].side})`);
  const oj = JSON.parse((await get('/api/ema-scanner/option-crosses')).body);
  ok(oj.ok && oj.rows.length === oc.length && oj.legs === api.state.legs.size, 'GET /api/ema-scanner/option-crosses serves them');
}

/* the last session (owner: "kal no hoy old data show thavo joie, jem broker ma") */
{
  const liveDayClock = clock;
  const SAT = '2026-09-26';
  clock = at(SAT, '11:00');
  const mk = (d) => mount(null, { cfg, hist, quoteBatch, universe: () => SYMS, dir: d, noTimer: true, now: () => clock, charges,
    nseLot: () => 500, registryLot: (s) => (s === 'NIFTY' ? 65 : null), banList: async () => ({ ok: true, symbols: ['CCC'] }), eventToday: () => false });
  const sat = mk(path.join(TMP, 'sat'));
  await sat.warmup(); await sat.tick();
  const L = sat.state.last;
  ok(L.day === DAY && L.source === 'replay' && L.cards.length > 0 && L.cards.every((c) => c.day === DAY && c.replay && /last-session replay/.test(c.source)),
    `on Saturday the scanner shows Friday's session: ${L.cards.length} crosses replayed from the 1-min history through the same engine`);
  ok(sat.statusView(clock).market.open === false && sat.statusView(clock).market.lastSessionDay === DAY, 'status says market closed and names the last session day');
  ok(L.cards.filter((c) => c.symbol === 'CCC').every((c) => c.state === 'BLOCKED'), 'replayed CCC crosses are BLOCKED by the ban list read now');
  ok(L.cards.filter((c) => c.state === 'ELIGIBLE' || c.state === 'WATCH').every((c) => c.pick && Number.isFinite(c.pick.strike) && c.pick.ltp === null),
    'replayed ELIGIBLE/WATCH crosses carry the ATM strike at the cross and no invented price');
  const key = (c) => `${c.symbol}:${c.tf}:${c.barT}`;
  const liveOk = cards.filter((c) => c.state !== 'BLOCKED');
  const rep = new Map(L.cards.map((c) => [key(c), c]));
  const same = liveOk.filter((c) => rep.has(key(c)));
  ok(liveOk.length > 0 && same.length === liveOk.length,
    `every non-blocked cross the live run found on Friday (${liveOk.length}) is also in the replay (same symbol, timeframe and bar)`);
  ok(L.optCrosses.length > 0 && L.optCrosses.every((e) => istDay(e.barEnd) === DAY && e.replay),
    `Friday's option-chart crosses are replayed too (${L.optCrosses.length}: CE ${L.optCrosses.filter((e) => e.type === 'CE').length}, PE ${L.optCrosses.filter((e) => e.type === 'PE').length})`);
  const bAAA = sat.state.board && sat.state.board.rows.find((r) => r.symbol === 'AAA');
  const fri = W.get('AAA').filter((r) => istDay(r.ts) === DAY && C.istParts(r.ts, cfg).minOfDay < cfg._derived.equityEndMin);
  ok(bAAA && bAAA.ltpSrc === 'last close' && bAAA.ltp === fri[fri.length - 1].close && Number.isFinite(bAAA.chgPct),
    `the board is filled after warm-up: AAA last close ${bAAA && bAAA.ltp} (Friday 15:14), change ${bAAA && bAAA.chgPct.toFixed(2)}% against the day before`);
  ok(bAAA.optionChart.ce && Number.isFinite(bAAA.optionChart.ce.ltp) && ['UP', 'DOWN'].includes(bAAA.tf[15].side), 'the board shows EMA sides and the CE premium from the last session');
  sat.stop();
  const withLive = mk(dir);
  await withLive.warmup(); await withLive.tick();
  const W2 = withLive.state.last;
  ok(W2.source === 'live + replay' && cards.every((c) => W2.cards.some((x) => key(x) === key(c) && !x.replay)),
    `when the live run saved Friday's crosses, those ${cards.length} are kept (with their option prices) and the replay only adds the rest (${W2.cards.length} in all)`);
  withLive.stop();
  clock = liveDayClock;
}

/* option chain, direct from Dhan (fallback when the bot's sweep has not read the stock) */
{
  const cj = JSON.parse((await get('/api/ema-scanner/chain?s=AAA')).body);
  const spot = priceAt('AAA', clock).close;
  ok(cj.ok && cj.strikes.length === 5 && cj.lot === 500 && cj.expiry === '2026-09-29' && Math.abs(cj.atmStrike - spot) <= 5,
    `GET /api/ema-scanner/chain?s=AAA → the whole chain (${cj.strikes.length} strikes, ATM ${cj.atmStrike} for spot ${spot}, expiry ${cj.expiry}, lot ${cj.lot})`);
  const a = cj.strikes.find((x) => x.k === cj.atmStrike);
  ok(a.ce.oiChg === a.ce.oi - 900 * 3 && a.ce.cost === Math.round(a.ce.ltp * 500) && cj.cost.ce === a.ce.cost, 'OI change = OI − previous OI; one lot = premium × lot 500');
  ok(Number.isFinite(cj.maxPain) && cj.strikes.some((x) => x.k === cj.maxPain), `max pain ${cj.maxPain} is one of the listed strikes`);
  const n0 = chainCalls.n;
  await get('/api/ema-scanner/chain?s=AAA');
  eq(chainCalls.n, n0, 'a second ask within the cache time does not call Dhan again (the chain lane is one request per ~3 s for the account)');
  const bad = JSON.parse((await get('/api/ema-scanner/chain?s=ZZZ')).body);
  ok(!bad.ok && bad.reason === 'NO_INSTRUMENT', 'an unmapped symbol → ok:false with the reason, never an empty chain');
  eq((await get('/api/ema-scanner/chain?s=%3Cx%3E')).status, 400, 'a malformed symbol is refused (400)');
}

/* routes */
const main = await get('/api/ema-scanner');
const mj = JSON.parse(main.body);
ok(main.status === 200 && mj.ok && Array.isArray(mj.cards) && mj.honesty.some((h) => /Paper only/.test(h)), 'GET /api/ema-scanner → status, cards, honesty lines');
ok(mj.lastSession && mj.lastSession.day === '2026-09-24' && mj.lastSession.cards.length > 0 && mj.market && typeof mj.market.open === 'boolean',
  `GET /api/ema-scanner also serves the last session (${mj.lastSession && mj.lastSession.day}, ${mj.lastSession && mj.lastSession.cards.length} crosses) and the market state`);
const ocj = JSON.parse((await get('/api/ema-scanner/option-crosses')).body);
ok(ocj.lastSession && ocj.lastSession.day === '2026-09-24' && Array.isArray(ocj.lastSession.rows), 'GET /api/ema-scanner/option-crosses serves the last session\'s option-chart crosses');
const sy = JSON.parse((await get('/api/ema-scanner/symbol/AAA')).body);
ok(sy.ok && sy.timeframes['5'].warm && typeof sy.timeframes['5'].last.emaFast === 'number', 'GET /api/ema-scanner/symbol/AAA → per-timeframe indicator values');
eq((await get('/api/ema-scanner/symbol/ZZZ')).status, 404, 'an unknown symbol → 404, not an empty object');
const rep = JSON.parse((await get(`/api/ema-scanner/report?day=${DAY}`)).body);
ok(rep.ok && rep.source === 'file' && rep.report.day === DAY, 'GET /api/ema-scanner/report → the written file');
await settle();
ok(sse.join('').includes('event: status') && sse.join('').includes('event: card'), 'the SSE stream pushed status and card events');
sseReq.destroy();

/* @test:regression — paper only, structurally */
const routes = app._router.stack.filter((l) => l.route).map((l) => ({ path: l.route.path, methods: Object.keys(l.route.methods) }));
ok(routes.every((r) => r.methods.every((m) => m === 'get')), `all ${routes.length} scanner routes are GET — there is no route that could place anything`);
const srcAll = fs.readdirSync(path.join(ROOT, 'ema-scanner')).map((f) => fs.readFileSync(path.join(ROOT, 'ema-scanner', f), 'utf8')).join('\n');
ok(!/placeOrder|place-guarded|execution-engine|\/v2\/orders/.test(srcAll), 'no file in ema-scanner/ mentions placeOrder, the guarded order path, the execution engine or the orders endpoint');
const page = fs.readFileSync(path.join(ROOT, 'public', 'ema-scanner.html'), 'utf8');
ok(!/<button[^>]*>[^<]*(buy|sell|order|ખરીદો|વેચો)/i.test(page) && /Scanner only — no orders/.test(page), 'the page has no order button and says scanner-only, no orders');
ok(/css\/tokens\.css/.test(page) && /js\/rail\.js/.test(page) && !/--(bg|panel|border|muted|green|red|blue|amber)\s*:/.test(page), 'the page links tokens.css and rail.js and defines no private palette (ui-tokens / ui-shell rules)');
ok(/\/stock\.html\?q=/.test(page) && /\/chart-any\.html\?q=\$\{enc\(sym\)\}&type=\$\{type\}/.test(page) && /\/option-chains\.html\?q=/.test(page) && /target="_blank"/.test(page),
  'stock names, CE/PE contracts and option chains link to the bot\'s own Stock View, Any Chart and Option Chains pages (new tab)');
ok(/\/api\/stock-options\/chain\?s=/.test(page) && /data-tab="chain"/.test(page) && /app\.get\('\/api\/stock-options\/chain'/.test(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8')),
  'the Option chains tab reads the bot\'s own chain route (/api/stock-options/chain), which server.js serves');
for (const pg of ['stock.html', 'chart-any.html', 'option-chains.html']) ok(fs.existsSync(path.join(ROOT, 'public', pg)), `link target public/${pg} exists`);
ok(/type=CE|'CE'/.test(page) && /p\.get\('strike'\)/.test(fs.readFileSync(path.join(ROOT, 'public', 'chart-any.html'), 'utf8')), 'Any Chart reads ?type= / ?expiry= / ?strike=, so a link opens that exact contract');
ok(/'\/ema-scanner\.html'/.test(fs.readFileSync(path.join(ROOT, 'public', 'js', 'rail.js'), 'utf8')), 'the rail lists the page (ui-shell: every page is reachable)');

/* @test:failure — no quote source, no token */
{
  const a2 = mount(null, { cfg, hist, quoteBatch: null, universe: () => SYMS, noTimer: true, now: () => at(DAY, '10:00'), charges });
  await a2.warmup(); await a2.tick();
  ok(/no quoteBatch/.test(a2.state.health.lastError) && a2.state.cards.length === 0, 'no quote source from the host → says so, scans nothing');
  let hits = 0;
  const noTok = { ...hist, intraday: async () => { hits++; throw Object.assign(new Error('Dhan token unavailable: missing'), { code: 'NO_TOKEN' }); } };
  const a3 = mount(null, { cfg, hist: noTok, quoteBatch, universe: () => SYMS, noTimer: true, now: () => at(DAY, '10:00'), charges });
  await a3.warmup();
  ok(hits === 1 && a3.state.warmup.pausedUntil > at(DAY, '10:00'), 'no Dhan token → one attempt, then warm-up pauses (not 210 identical failures)');
  await a3.tick();
  eq(hits, 1, 'and the next tick does not retry during the pause');
}

/* @test:failure — Dhan 429 "Too many requests": the scanner backs off instead of adding to the pile */
{
  let n429 = 0, calls429 = 0;
  const qb = async (seg, ids) => { calls429++; if (n429++ === 0) throw new Error('Dhan /v2/marketfeed/quote 429: {"data":{"805":"Too many requests. Further requests may result in the user being blocked."}}'); return quoteBatch(seg, ids); };
  const tNow = at(DAY, '10:00');
  let tt = tNow;
  const a4 = mount(null, { cfg, hist, quoteBatch: qb, universe: () => SYMS, noTimer: true, now: () => tt, charges });
  await a4.warmup();
  await a4.tick();
  ok(a4.state.health.rate429 === 1 && a4.statusView(tt).health.quotePausedUntil, `a 429 pauses the scanner's quote calls (until ${a4.statusView(tt).health.quotePausedUntil})`);
  const c0 = calls429;
  tt += 10e3; await a4.tick();
  eq(calls429, c0, 'the next poll inside the pause makes no quote call at all');
  const waiting = { symbol: 'AAA', kind: 'equity', leg: 'CE', cross: 'UP', close: 1000, state: 'ELIGIBLE', tf: 3, barT: tt - 180e3, barEnd: tt, day: DAY,
    pick: { status: 'NO_DATA', why: ['quote failed: scanner quote calls paused after a Dhan 429'] } };
  a4.state.repick.push({ x: a4.state.sym.get('AAA'), card: waiting, tries: 0 });
  tt += cfg.live.backoffSec * 1000; await a4.tick();
  ok(calls429 > c0 && !a4.statusView(tt).health.quotePausedUntil, 'after live.backoffSec the polls resume');
  ok(a4.state.health.picksRetried === 1 && waiting.pick.retried && !/paused/.test((waiting.pick.why || []).join()) && Number.isFinite(waiting.pick.strike),
    `an option pick that hit the pause is asked again once it ends (status now ${waiting.pick.status}, strike ${waiting.pick.strike})`);
  a4.stop();
}

/* dhan-rate priority: the scanner's reads go ahead of a bulk backfill, the lane stays one lane */
{
  const rate = require(path.join(ROOT, 'dhan-rate.js'));
  const order = [];
  const job = (id) => () => new Promise((r) => setTimeout(() => { order.push(id); r(id); }, 5));
  const ps = [1, 2, 3, 4, 5].map((i) => rate.run('prio-test', 20, job('n' + i)));
  const hp = rate.run('prio-test', 20, job('HIGH'), { priority: 'high' });
  const t0 = Date.now();
  await Promise.all([...ps, hp]);
  const took = Date.now() - t0;
  ok(order[0] === 'n1' && order[1] === 'HIGH' && order.slice(2).join() === 'n2,n3,n4,n5',
    `a high-priority call waits only for the call already running, then goes first; ordinary calls keep their order (${order.join(' → ')})`);
  ok(took >= 5 * 20 - 5 && rate.stats()['prio-test'].calls === 6 && rate.stats()['prio-test'].highCalls === 1, `and the gap between starts is unchanged for everyone (6 calls in ${took} ms ≥ 5 gaps of 20 ms)`);
  let failedOk = false;
  await rate.run('prio-test', 1, () => { throw new Error('boom'); }, { priority: 'high' }).catch(() => { failedOk = true; });
  ok(failedOk && (await rate.run('prio-test', 1, async () => 'after')) === 'after', 'a failing call does not stall the lane');
}

/* @test:regression — unsupported session signals and exits */
{
  const savedClock=clock;clock=at(DAY,'13:16');
  const special=mount(null,{cfg,hist,quoteBatch,universe:()=>SYMS,noTimer:true,now:()=>clock,charges,
    calendar:{sessionAt:()=>({yearCovered:true,calendarKnown:true,timingsKnown:true,tradingDay:true,source:'fixture-verified',special:true,openMin:555,closeMin:930,istMins:796,inMarketHours:true,status:'MARKET_OPEN'})}});
  await special.tick();
  while(special.state.warmup.running) await new Promise(r=>setTimeout(r,20));
  ok(special.state.cards.length===0 && special.state.optCrosses.length===0,'special-session warm-up/catch-up cannot generate regular-anchored stock or option signals');
  ok(special.statusView().market.exchangeOpen===true && special.statusView().market.open===false,'exchange opening and unsupported strategy are reported separately');
  special.stop();clock=savedClock;
}
{
  let exchangeOpen=false, marks=0, quoteReads=0, positionQuoteReads=0;
  const t=at('2026-09-26','15:16');
  const held=mount(null,{cfg,hist,universe:()=>[],noTimer:true,now:()=>t,charges,
    quoteBatch:async(seg,ids)=>{quoteReads++;if(seg==='NSE_FNO' && ids.map(String).includes('123'))positionQuoteReads++;return {};},
    calendar:{sessionAt:()=>({yearCovered:true,calendarKnown:true,timingsKnown:true,tradingDay:true,source:'fixture-verified',special:true,openMin:860,closeMin:940,istMins:916,inMarketHours:exchangeOpen,status:'MARKET_CLOSED'})}});
  held.book.wanted=()=>[{segment:'NSE_FNO',securityId:'123'}];
  held.book.mark=()=>{marks++;return [];};
  await held.tick();
  ok(marks===0 && quoteReads===0,'closed/unsupported exchange cannot manufacture a square-off from held prices on a weekend');
  exchangeOpen=true;await held.tick();
  ok(marks===1 && positionQuoteReads===1,'an actual special F&O session still manages existing positions after the unchanged square-off time; collection quotes are separate');
  held.stop();
}
/* @test:rollback — the installer is reversible byte for byte */
{
  const I = require(path.join(ROOT, 'tools', 'ema-scanner-install.js'));
  const f = path.join(TMP, 'server.js');
  fs.writeFileSync(f, "'use strict';\nconst app = {};\nconst live = null, _soStore = { symbols: () => [] }, _calendarLast = null, _calendar = null, _foLastEvents = [];\napp.listen(PORT, '0.0.0.0', () => {});\n");
  const orig = fs.readFileSync(f, 'utf8');
  const { spawnSync } = require('child_process');
  const run = (arg) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'ema-scanner-install.js'), arg], { env: { ...process.env, EMA_SCANNER_SERVER_FILE: f, EMA_SCANNER_BACKUP_DIR: path.join(TMP, 'bak') }, encoding: 'utf8', cwd: TMP });
  run('--apply');
  ok(I.status(fs.readFileSync(f, 'utf8')).installed, '--apply inserts the mount between markers');
  run('--apply');
  eq(fs.readFileSync(f, 'utf8').split(I.BEGIN).length - 1, 1, 'a second --apply changes nothing');
  run('--revert');
  ok(fs.readFileSync(f, 'utf8') === orig, '--revert restores the file byte for byte');
  ok(fs.readdirSync(path.join(TMP, 'bak')).length === 2, 'the two real changes (apply, revert) each left a backup (in the test\'s temp dir, never the repo)');
}

if (process.env.EMA_KEEP_SERVER) {
  if (process.env.EMA_KEEP_SERVER === 'sat') { clock = at('2026-09-26', '11:00'); await api.tick(); await api.refreshBoard(clock); }   // view the page as on the Saturday after
  console.log(`KEEP http://127.0.0.1:${port}/`); return;
}
api.stop();
server.close();
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
