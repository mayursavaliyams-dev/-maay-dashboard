'use strict';
/* @test:unit — tools/opening-drive-forward.js (docs/201): forward test of route B3 on REAL option prints.
   Small synthetic fixture: signal detection (move AND volume), contract choice (strike nearest the 09:45 price),
   missing-print handling (wait <= 3 minutes, else drop), expiry-day / day-before exclusion, ledger idempotence. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path'); const zlib = require('zlib');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const F = require('../tools/opening-drive-forward.js');

console.log('opening-drive-forward\n');

/* ── a weekday calendar ── */
const plus = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 86400e3).toISOString().slice(0, 10);
const wk = (d) => { const x = new Date(d + 'T00:00:00Z').getUTCDay(); return x !== 0 && x !== 6; };
const cal = { isTradingDay: wk, nextTradingDay: (d) => { let x = plus(d, 1); while (!wk(x)) x = plus(x, 1); return x; }, prevTradingDay: (d) => { let x = plus(d, -1); while (!wk(x)) x = plus(x, -1); return x; } };

const D = '2026-11-10', EXP = '2026-11-26', PREV = cal.prevTradingDay(D);
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'odf-'));
const opts = { bwMinDir: path.join(root, 'bw'), stock1minDir: path.join(root, 's1'), cacheDir: path.join(root, 'cache'), soDir: path.join(root, 'so'), bhavDir: path.join(root, 'bhav'),
  ledger: path.join(root, 'ledger.jsonl'), daysFile: path.join(root, 'days.json') };
for (const k of ['bwMinDir', 'stock1minDir', 'soDir', 'bhavDir']) fs.mkdirSync(opts[k], { recursive: true });

/* stocks: price path on day D (fn of bar minute) and volume per minute in the opening window */
const lin = (a, b) => (m) => (m <= 584 ? a + (b - a) * (m - 555) / 29 : b + (m - 584) * 0.002);
const STK = {
  ABC: { px: lin(100, 102), vol: 3000 },     // +2.0 %, 3x  -> CE signal
  DEF: { px: lin(100, 102), vol: 1500 },     // +2.0 %, 1.5x -> no signal (volume)
  GHI: { px: lin(100, 101), vol: 5000 },     // +1.0 %, 5x  -> no signal (move)
  JKL: { px: lin(100, 98), vol: 3000 },      // -2.0 %, 3x  -> PE signal, no print until 09:49 -> dropped
  PQR: { px: lin(100, 102), vol: 3000 },     // +2.0 %, 3x  -> CE, first print 09:47 -> entry waited 2
  MNO: { px: lin(100, 102), vol: 3000 },     // +2.0 %, 3x  -> CE, ATM strike not recorded -> dropped
};
/* 1-minute bars: 21 flat sessions at 100 with 1000/min, then day D */
const prior = []; { let d = D; for (let i = 0; i < 21; i++) { d = cal.prevTradingDay(d); prior.unshift(d); } }
for (const [sym, s] of Object.entries(STK)) {
  const bars = [];
  for (const d of prior) for (let m = 555; m <= 914; m++) bars.push({ day: d, time: hm(m), open: 100, high: 100.05, low: 99.95, close: 100, volume: 1000 });
  for (let m = 555; m <= 914; m++) { const c = s.px(m), o = m === 555 ? 100 : s.px(m - 1); bars.push({ day: D, time: hm(m), open: o, high: Math.max(o, c), low: Math.min(o, c), close: c, volume: m <= 584 ? s.vol : 1000 }); }
  fs.writeFileSync(path.join(opts.stock1minDir, `${sym}.json.gz`), zlib.gzipSync(JSON.stringify({ sym, from: prior[0], to: D, bars })));
}

/* the recording: S: spot + a strike ladder per stock; row m carries the close of bar m-1 */
function recording(exp) {
  const ladder = { ABC: [100, 102.5], DEF: [100, 102.5], GHI: [100, 102.5], JKL: [97.5, 100], PQR: [100, 102.5], MNO: [90, 92.5] };
  const keys = [];
  for (const sym of Object.keys(STK)) { keys.push('S:' + sym); for (const k of ladder[sym]) for (const t of ['CE', 'PE']) keys.push(`${sym}|${t}|${k}|${exp}`); }
  const o = keys.map((k) => (k.startsWith('S:') ? 100 : null));
  const lines = [JSON.stringify({ keys, o, at: 0 })];
  const vol = new Map(keys.map((k) => [k, 0]));
  for (let m = 556; m <= 930; m++) {
    const p = [], v = [];
    for (const k of keys) {
      const sym = k.startsWith('S:') ? k.slice(2) : k.split('|')[0];
      const S = STK[sym].px(Math.min(m - 1, 914));
      let price, trades = true;
      if (k.startsWith('S:')) price = S;
      else {
        const [, t, ks] = k.split('|'); const K = Number(ks);
        price = Math.round(Math.max(0.05, (t === 'CE' ? S - K : K - S) + 2 + (m < 914 ? 0 : 0)) * 100) / 100;
        if (sym === 'JKL' && m >= 580 && m <= 588) trades = false;          // no print 09:40-09:48
        if (sym === 'PQR' && (m === 585 || m === 586)) trades = false;     // first print 09:47
      }
      if (trades) vol.set(k, vol.get(k) + 100);
      p.push(price); v.push(vol.get(k));
    }
    lines.push(JSON.stringify({ m, t: Date.parse(`${D}T${hm(m)}+05:30`) + 7000, p, v, oi: keys.map(() => null) }));
  }
  return zlib.gzipSync(lines.join('\n') + '\n');
}
fs.writeFileSync(path.join(opts.bwMinDir, `${D}.jsonl.gz`), recording(EXP));
/* previous evening: grid 95..105 by 2.5 and IV 30 % for ABC and MNO */
const soRec = (sym) => JSON.stringify({ symbol: sym, at: Date.parse(`${PREV}T15:29:00+05:30`), day: PREV, ok: true, ind: { expiry: { v: EXP }, atmIv: { v: 30 }, spot: { v: 100 } }, strikes: [95, 97.5, 100, 102.5, 105].map((k) => [k, 1, 1]) });
fs.writeFileSync(path.join(opts.soDir, `${PREV}.jsonl`), [soRec('ABC'), soRec('MNO')].join('\n') + '\n');

/* ── pure pieces ── */
const ser = [{ m: 585, p: 2, v: 100 }, { m: 586, p: 2.1, v: 100 }, { m: 587, p: 2.2, v: 200 }];
ok(F.isPrint(ser, 0) === null && F.isPrint(ser, 1) === null && F.isPrint(ser, 2) === 'volume', 'a row is a print only when the day volume rose since the previous row');
ok(F.nearestStrike([95, 97.5, 100, 102.5, 105], 101.4) === 102.5 && F.nearestStrike([95, 97.5, 100, 102.5, 105], 101.2) === 100, 'strike nearest the 09:45 price (101.4 -> 102.5, 101.2 -> 100)');

/* ── one session ── */
const store = F.makeBarStore(opts, '2026-01-01');
const rec = F.parseRecording(fs.readFileSync(path.join(opts.bwMinDir, `${D}.jsonl.gz`)));
const so = new Map([['ABC', JSON.parse(soRec('ABC'))], ['MNO', JSON.parse(soRec('MNO'))]]);
const r = F.processDay(D, { rec, store, cal, so, bhav: null, fallback: false });
const sig = r.signals.map((s) => s.id).sort();
ok(JSON.stringify(sig) === JSON.stringify([`${D}_ABC_CE`, `${D}_JKL_PE`, `${D}_MNO_CE`, `${D}_PQR_CE`]), `signals need BOTH |move| >= 1.5% and volume >= 2x: ${sig.join(', ')}`);
const abc = r.trades.find((t) => t.sym === 'ABC');
ok(abc && abc.side === 'CE' && abc.K === 102.5 && abc.gridSrc === 'stock-options' && abc.exp === EXP, `ABC: CE, near expiry, K ${abc && abc.K} nearest the 09:45 spot ${abc && abc.spot945}`);
ok(abc.entry.at === '09:45' && abc.entry.waited === 0 && abc.exit.at === '15:14', 'ABC entry at the 09:45 print, exit at the 15:14 snapshot');
ok(Math.abs(abc.gross - (abc.exit.p / abc.entry.p - 1)) < 1e-4 && Math.abs(abc.net['0.04'] - (abc.gross - 0.04)) < 1e-4, `gross ${abc.gross} and net of 1/2/4 % from the real prints`);
ok(abc.model && abc.model.ivSrc === 'stock-options' && abc.model.iv === 0.3 && Math.abs(abc.model.bias - (abc.model.gross - abc.gross)) < 2e-4, `model priced with the previous evening IV, bias = model - real (${abc.model.bias})`);
const pqr = r.trades.find((t) => t.sym === 'PQR');
ok(pqr && pqr.entry.at === '09:47' && pqr.entry.waited === 2, 'no print at 09:45 -> the next print within 3 minutes (09:47)');
ok(!r.trades.find((t) => t.sym === 'JKL') && (r.drops.noEntryPrint || []).some((x) => x.startsWith('JKL')), 'no print 09:45-09:48 -> dropped and counted (noEntryPrint)');
ok(!r.trades.find((t) => t.sym === 'MNO') && (r.drops.strikeNotRecorded || []).some((x) => x.startsWith('MNO 102.5CE')), 'ATM strike outside the recorded ladder -> dropped and counted (strikeNotRecorded)');
ok(r.pending.length === 0 && r.counts.evaluated === 6, 'every stock had bars and a 20-session baseline');

/* ── expiry day and the day before are excluded ── */
for (const [exp, tag] of [[cal.nextTradingDay(D), 'dayBefore'], [D, 'expiryDay']]) {
  const rx = F.processDay(D, { rec: F.parseRecording(recording(exp)), store, cal, so: new Map(), bhav: null, fallback: false });
  ok(rx.trades.length === 0 && rx.excluded.length === 4 && rx.excluded.every((x) => x.expAdj === tag), `expiry ${exp}: all 4 signals excluded as ${tag}, no trade`);
}

/* ── the whole run, twice: idempotent ── */
(async () => {
  const quiet = () => {};
  await F.run([], opts, { cal, log: quiet, ignoreClock: true });
  const a = F.readLedger(opts.ledger);
  ok(a.length === 2 && new Set(a.map((t) => t.id)).size === 2, `first run: ${a.length} trades in the ledger (ABC, PQR)`);
  const days = JSON.parse(fs.readFileSync(opts.daysFile, 'utf8'));
  ok(days[D] && days[D].complete === true && days[D].signals === 4, 'the session is marked complete with its signal count');
  await F.run([], opts, { cal, log: quiet, ignoreClock: true });
  ok(F.readLedger(opts.ledger).length === 2, 'second run: a complete day is not re-processed, nothing appended');
  ok(F.appendTrades(opts.ledger, a) === 0 && F.readLedger(opts.ledger).length === 2, 'appending the same ids again writes nothing (id = day_sym_side)');
  const s = F.summary(F.readLedger(opts.ledger), days);
  ok(/GATE: NOT REACHED/.test(s) && /need >= 30 sessions \/ >= 100 trades/.test(s), 'summary states the gate is not reached');

  /* ── fetch stops at the first budget refusal / missing token (10-13: 155 refusals + 58 NO_TOKEN in one run) ── */
  const needs = new Map([['AAA', ['2026-11-10', '2026-11-10']], ['BBB', ['2026-11-10', '2026-11-10']], ['CCC', ['2026-11-10', '2026-11-10']]]);
  const fopts = { cacheDir: path.join(root, 'fcache') }; const off = () => false; const noSleep = async () => {};
  const failWith = (err) => { const asked = []; return { asked, hist: { intraday: async (sym) => { asked.push(sym); throw err; } } }; };
  const budgetErr = Object.assign(new Error('Dhan call budget refused (tool:opening-drive-forward, DAY_LIMIT): x'), { code: 'DHAN_BUDGET', budget: { ok: false, code: 'DAY_LIMIT' } });
  let fx = failWith(budgetErr); let t = await F.fetchMissing(needs, fopts, quiet, { hist: fx.hist, marketWindow: off, sleep: noSleep });
  ok(fx.asked.length === 1 && t.failed === 1 && t.stopped === 'DAY_LIMIT', 'DHAN_BUDGET refusal: asked once, stopped (DAY_LIMIT), the other 2 symbols never asked');
  fx = failWith(Object.assign(new Error('Dhan token unavailable: unknown'), { code: 'NO_TOKEN' }));
  t = await F.fetchMissing(needs, fopts, quiet, { hist: fx.hist, marketWindow: off, sleep: noSleep });
  ok(fx.asked.length === 1 && t.stopped === 'NO_TOKEN', 'NO_TOKEN: asked once, stopped');
  fx = failWith(Object.assign(new Error('bad symbol'), { code: 'DH-905' }));
  t = await F.fetchMissing(needs, fopts, quiet, { hist: fx.hist, marketWindow: off, sleep: noSleep });
  ok(fx.asked.length === 3 && t.failed === 3 && !t.stopped, 'a per-symbol error does not stop the loop (all 3 asked)');
  const good = { asked: [], intraday: async (sym) => { good.asked.push(sym); return [{ ts: 1, o: 1, h: 1, l: 1, c: 1, v: 1 }]; } };
  t = await F.fetchMissing(needs, fopts, quiet, { hist: good, marketWindow: off, sleep: noSleep });
  ok(t.done === 3 && t.bars === 3 && !t.stopped && fs.existsSync(path.join(fopts.cacheDir, 'CCC.json.gz')), 'happy path: 3 fetched and cached');
  t = await F.fetchMissing(needs, fopts, quiet, { hist: good, marketWindow: () => true, sleep: noSleep });
  ok(t.skipped === true && good.asked.length === 3, 'market window: skipped, nothing asked');
  fs.rmSync(root, { recursive: true, force: true });
  console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
