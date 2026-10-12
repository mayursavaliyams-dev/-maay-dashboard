'use strict';
/* @test:unit @test:integration @test:failure @test:regression @test:memory-leak @test:rollback — new module (30-09-2026): contract tests, no characterization (nothing prior to pin) */
/* ema-x: EMA 9×21 cross alert on top of ema-cross — simulated clock, fake broker; one cross = one alert, photo, dedup across restart, stale candle refused, no order code. */
const assert = require('assert'); const path = require('path'); const os = require('os'); const fs = require('fs');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const DAY = '2026-10-01';
const at = (d, hh, mm, ss = 0) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);
let clock = at(DAY, 8, 0);
const realNow = Date.now; Date.now = () => clock;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const OPEN = at(DAY, 9, 15), TURN = at(DAY, 11, 0);

/* past sessions drift down; today rises to 11:00 then falls → one BUY, later one SELL */
const price = (ts) => (ts >= at('2026-10-05', 0, 0) ? 70 + Math.sin((ts - at('2026-10-05', 9, 15)) / (25 * 60e3)) * 2 : ts >= at('2026-10-02', 0, 0) ? 60 + (ts - at('2026-10-02', 9, 15)) / 60e3 * 0.01 : ts < OPEN ? 100 + (OPEN - ts) / 60e3 * 0.004 + Math.sin(ts / 9e5) * 0.05 : ts < TURN ? 100 + (ts - OPEN) / 60e3 * 0.06 : 100 + (TURN - OPEN) / 60e3 * 0.06 - (ts - TURN) / 60e3 * 0.12);
const IDS = { CE: '7001', PE: '7002' }, byId = { '7001': 'CE', '7002': 'PE', '1000': 'STK' };
let feedDead = false;
const calls = { intraday: 0 };
function minuteRows(id, from, to) {
  const rows = []; if (byId[id] === 'PE') return rows;
  for (let d = Date.parse(from + 'T00:00:00Z'); d <= Date.parse(to + 'T00:00:00Z'); d += 86400e3) {
    const day = new Date(d).toISOString().slice(0, 10), wd = new Date(d).getUTCDay(); if (wd === 0 || wd === 6) continue;
    for (let t = at(day, 9, 15); t < at(day, 15, 30); t += 60e3) { if (t + 60e3 > clock) break; const p = price(t); rows.push({ ts: t, open: p, high: p + 0.05, low: p - 0.05, close: p, volume: 100 }); }
  }
  return rows;
}
const hist = {
  resolve: (s) => (s === 'AAA' ? { securityId: '1000', segment: 'NSE_EQ' } : null),
  resolveOption: (s, { strike, type }) => (s === 'AAA' && strike === 100 ? { securityId: IDS[type], segment: 'NSE_FNO', instrument: 'OPTSTK' } : null),
  intraday: async (idObj, { from, to }) => { calls.intraday++; await sleep(1); return minuteRows(idObj.securityId, from, to); },
};
const quoteBatch = async (seg, list) => {
  if (feedDead) return {};
  const o = {}, m = Math.max(0, (clock - OPEN) / 60e3);
  for (const id of list) o[id] = byId[id] === 'PE' ? { last_price: 5, volume: 0, ohlc: { close: 5 } } : { last_price: price(clock), volume: Math.round(m * 50), ohlc: { close: 100 } };
  return o;
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'emx-'));
const cfgFile = path.join(tmp, 'wl.json'), xcfg = path.join(tmp, 'ema-x.json');
fs.writeFileSync(cfgFile, JSON.stringify({ expiry: '2026-10-27', lists: [{ list: '01 TEST', stocks: [{ symbol: 'AAA', strikes: [100] }] }] }));
/* the original contract (both directions, every cross alerts); the 02-10 rules are tested at the end with their own settings */
fs.writeFileSync(xcfg, JSON.stringify({ watch: [{ symbol: 'AAA', strikes: 'ATM', types: ['CE', 'PE'] }], pastSessions: 6, directions: ['BUY', 'SELL'], rightOnly: false }));
const routes = {}; const app = { get: (p, f) => { routes['GET ' + p] = f; }, post: (p, f) => { routes['POST ' + p] = f; } };
const call = (k, query = {}, body = {}, loop = true) => new Promise((resolve) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(o) { resolve({ code: this.code, ...o }); }, setHeader() {} }; routes[k]({ query, body, on() {} , socket: {} , loop }, res); });

function mountAll(dir) {
  delete require.cache[require.resolve('../ema-cross.js')]; delete require.cache[require.resolve('../ema-x.js')];
  const EX = require('../ema-cross.js')(null, { dir: path.join(dir, 'orb'), hist, quoteBatch, cfgFile, noTimer: true, upstox: null });
  const MX = require('../ema-x.js')(app, { EX, dir: path.join(dir, 'x'), cfgFile: xcfg, noTimer: true, isLoopback: (req) => !!req.loop });
  return { EX, MX };
}

(async () => {
  console.log('ema-x\n');
  const dir = path.join(tmp, 'run');
  let { EX, MX } = mountAll(dir);
  const run = async (to, step = 3000) => { while (clock < to) { clock += step; await EX.tick(); await MX.tick(); } await sleep(30); };

  await run(at(DAY, 8, 3));
  ok(MX.S.watched.size === 2, 'watch "AAA ATM CE + PE" → 2 contracts');
  ok(MX.store.kind === 'sqlite' || MX.store.kind === 'jsonl', `store: ${MX.store.kind}`);
  const ceKey = 'AAA|CE|100|2026-10-27', peKey = 'AAA|PE|100|2026-10-27';
  const wce = MX.S.watched.get(ceKey);
  ok(wce.past && wce.past.length === 6 * 75, `longer history for EMA 50/80/200: 6 sessions × 75 = ${wce.past && wce.past.length} candles`);
  ok(fs.existsSync(path.join(dir, 'x', 'past', '7001.json')), 'history cached in data/ema-x/past');

  await run(at(DAY, 15, 31));
  const sig = MX.store.signals({ day: DAY });
  const live = sig.filter((s) => s.status === 'CONFIRMED');
  ok(live.length === 2 && live.some((s) => s.direction === 'BUY') && live.some((s) => s.direction === 'SELL'), `one BUY and one SELL today, each once (${live.map((s) => s.direction + ' ' + new Date(s.candle_start + 5.5 * 3600e3).toISOString().slice(11, 16)).join(', ')})`);
  const buy = live.find((s) => s.direction === 'BUY'), sell = live.find((s) => s.direction === 'SELL');
  ok(buy.prev_fast <= buy.prev_slow && buy.cur_fast > buy.cur_slow, `BUY candle shows the transition: prev ${buy.prev_fast} ≤ ${buy.prev_slow}, now ${buy.cur_fast} > ${buy.cur_slow}`);
  ok(sell.prev_fast >= sell.prev_slow && sell.cur_fast < sell.cur_slow && sell.candle_start > TURN, 'SELL after the 11:00 turn, transition on its own candle');
  ok(buy.candle_start % 300e3 === 0 && buy.candle_end - buy.candle_start === 300e3 && buy.tf === 5 && buy.pair === '9x21', 'signal on a 5-min candle, pair 9x21');
  ok(!sig.some((s) => s.symbol.includes(' PE ')), 'PE never traded: no candle, no signal');
  ok(buy.detected_at >= buy.finalized_at && buy.alerted_at >= buy.detected_at && buy.finalized_at >= buy.candle_end, 'latency chain: candle close ≤ finalized ≤ detected ≤ alerted');
  ok(MX.S.feed.length === 2 && MX.S.lat.length === 2, 'two dashboard alerts sent, latency measured for both');

  /* photo */
  const svgFile = path.join(dir, 'x', buy.screenshot);
  ok(fs.existsSync(svgFile) && /AAA-100CE-5M-2026-10-01-\d{4}-BUY-CROSS\.svg$/.test(buy.screenshot), `photo saved: ${path.basename(svgFile)}`);
  const svg = fs.readFileSync(svgFile, 'utf8');
  ok(svg.includes('EMA CROSS SIGNAL') && svg.includes('ALERT HERE') && svg.includes('<circle'), 'photo has the circle, "EMA CROSS SIGNAL" and "ALERT HERE"');
  const { renderSvg } = require('../ema-x-shot.js');
  const fb = []; for (let k = 0; k < 80; k++) fb.push({ t: OPEN + k * 300e3, o: 10 + k, h: 11 + k, l: 9 + k, c: 10.5 + k });
  const fE = { 9: fb.map((b) => b.c), 21: fb.map((b) => b.c - 1) };
  ok(renderSvg(fb, fE, 50, { dir: 'BUY', title: 'x' }) === renderSvg(fb.slice(0, 51), fE, 50, { dir: 'BUY', title: 'x' }) && svg.includes(`${new Date(buy.candle_start + 5.5 * 3600e3).toISOString().slice(11, 16)}–`), 'photo ends at the cross candle — later candles change nothing in it');

  const sellSvg = fs.readFileSync(path.join(dir, 'x', sell.screenshot), 'utf8');
  ok(!/>[^<]*<[^a-zA-Z\/!?]/.test(sellSvg.replace(/<[a-zA-Z\/][^>]*>/g, (m) => m.replace(/</g, '')) ) && sellSvg.includes('EMA 9 &lt; EMA 21'), 'SELL photo is valid SVG text (no raw "<" in labels)');
  /* one cross = one alert */
  MX.onClose(buy.candle_start, DAY); MX.onClose(sell.candle_start, DAY);
  ok(MX.store.signals({ day: DAY }).length === sig.length && MX.S.feed.length === 2, 'the same candle evaluated again: no new signal, no new alert');

  /* restart the same day: nothing re-alerted */
  EX.S.savedAt = 0; clock += 3000; await EX.tick();
  ({ EX, MX } = mountAll(dir));
  await run(clock + 60e3);
  const after = MX.store.signals({ day: DAY });
  ok(after.filter((s) => s.status === 'CONFIRMED').length === 2 && MX.S.feed.length === 0, 'restart: same 2 signals in the store, no alert sent again');

  /* routes */
  const st = await call('GET /api/ema-x/state');
  ok(st.ok && st.counters.bullToday === 1 && st.counters.bearToday === 1 && st.watched.length === 2, 'state: counters bull 1 / bear 1, 2 contracts watched');
  const ch = await call('GET /api/ema-x/chart', { key: ceKey, n: 400 });
  ok(ch.ok && ch.crosses.some((c) => c.dir === 'BUY' && c.status === 'CONFIRMED') && ch.ema[9].length === ch.bars.length, 'chart: candles, EMAs, crosses with their status');
  const se = await call('GET /api/ema-x/search', { q: 'AAA' });
  ok(se.ok && se.results.length === 3 && se.results.some((r) => r.watched), 'search AAA: the stock and its 2 contracts');
  const bad = await call('POST /api/ema-x/settings', {}, { mode: 'LIVE' }, false);
  ok(bad.code === 403, 'settings only from this PC');
  const good = await call('POST /api/ema-x/settings', {}, { mode: 'LIVE', pair: '9x50' }, true);
  ok(good.ok && good.cfg.mode === 'LIVE' && good.cfg.pair === '9x50', 'settings: mode LIVE, pair 9x50 saved');
  const wrong = await call('POST /api/ema-x/settings', {}, { pair: '7x13' }, true);
  ok(wrong.code === 400, 'an unknown pair is refused');
  const tgOn = await call('POST /api/ema-x/settings', {}, { telegram: true }, true);
  const tgOff = await call('POST /api/ema-x/settings', {}, { telegram: false }, true);
  ok(tgOn.code === 410 && tgOn.error === 'TELEGRAM_REMOVED' && tgOff.ok && !('telegram' in tgOff.cfg), 'Telegram removed (owner A16): telegram:true → 410 TELEGRAM_REMOVED; telegram:false accepted and not kept');
  await call('POST /api/ema-x/settings', {}, { mode: 'CONFIRMED', pair: '9x21' }, true);
  const hi = await call('GET /api/ema-x/history', { key: ceKey, days: 30 });
  ok(hi.ok && hi.crosses.length >= 1 && hi.crosses.every((c) => c.dir === 'BUY' || c.dir === 'SELL') && /not a claim/.test(hi.note), `history test: ${hi.crosses.length} crosses in 30 days, labelled as verification only`);

  /* stale candle: the feed stops inside a candle → no decision */
  const D2 = '2026-10-06'; clock = at(D2, 8, 0);   // a normal session (02-10 is an NSE holiday since market-calendar.js)
  const dir2 = path.join(tmp, 'run2'); ({ EX, MX } = mountAll(dir2));
  await run(at(D2, 8, 3)); await run(at(D2, 10, 30, 3));
  const n0 = MX.store.signals({ day: D2 }).length;
  feedDead = true; await run(at(D2, 10, 35, 3)); feedDead = false; await run(at(D2, 10, 40, 3));
  ok(MX.store.signals({ day: D2 }).length === n0 && (MX.S.skipped.stale || 0) >= 1, `the feed stopped inside the 10:30 candle: refused as stale (${MX.S.skipped.stale}), no signal`);

  /* restart after 20 minutes down: the missed candles are filled from the broker for the watched contracts */
  EX.S.savedAt = 0; clock += 3000; await EX.tick();
  clock += 20 * 60e3; ({ EX, MX } = mountAll(dir2));
  await run(clock + 9000); await sleep(50); await run(clock + 9000); await sleep(50);
  const wf = MX.S.watched.get(ceKey);
  ok(wf && wf.fill && wf.fill.size > 0 && MX.S.notes.some((x) => /missing in the live candles — filled from the exchange/.test(x)), `down 20 min: ${MX.S.notes.filter((x) => /filled/.test(x)).length} note, ${wf && wf.fill ? wf.fill.size : 0} broker candles available to fill the hole`);
  const merged = MX._internals.series(wf, D2), gaps = merged.filter((b) => b.day === D2).map((b) => b.t).filter((t, k, a) => k && t - a[k - 1] > 300e3);
  ok(gaps.length === 0, 'today\'s series has no missing 5-min bucket after the fill');

  /* universe "all" with no custom watch: history from ema-cross (no broker call), no automatic photo, photo on demand */
  const D3 = '2026-10-05'; clock = at(D3, 8, 0);
  const dir3 = path.join(tmp, 'run3'); ({ EX, MX } = mountAll(dir3));
  MX.store.setSetting('cfg', { universe: 'all', watch: [] });
  const calls0 = calls.intraday;
  await run(at(D3, 8, 3)); await run(at(D3, 8, 5)); await run(at(D3, 15, 31));   // 8:05: one more tick so ema-x picks up ema-cross's finished warm-up (with holidays the warm-up spans one more calendar day)
  const all3 = MX.store.signals({ day: D3 });
  ok(MX.S.watched.size === 2 && [...MX.S.watched.values()].every((w) => !w.custom && w.past), 'universe all: every contract watched, history taken from ema-cross');
  ok(calls.intraday - calls0 <= 3, `no extra broker reads for the 2940 (${calls.intraday - calls0} = ema-cross's own warm-up only)`);
  const live3 = all3.filter((s) => s.status === 'CONFIRMED');
  ok(live3.length >= 1 && live3.every((s) => !s.screenshot), `${live3.length} live cross(es) alerted without an automatic photo`);
  const mk = await new Promise((resolve) => routes['POST /api/ema-x/shot-make']({ body: { key: live3[0].signal_key }, query: {}, loop: true }, { status() { return this; }, json: resolve }));
  ok(mk.ok && fs.existsSync(path.join(dir3, 'x', mk.screenshot)) && MX.store.getSignal(live3[0].signal_key).screenshot === mk.screenshot, 'photo on demand: drawn and linked to the signal');
  const lst = await call('GET /api/ema-x/signals', { day: D3, dir: live3[0].direction, status: 'CONFIRMED' });
  ok(lst.signals.every((x) => x.score >= 1 && x.score <= 10 && ['+', '−'].includes(x.sign) && ['CALL', 'PUT', 'WAIT'].includes(x.side)), 'every signal row carries score 1–10, +/− and CALL/PUT/WAIT');
  const hi6 = await call('GET /api/ema-x/signals', { day: D3, minScore: 6, sort: 'score' });
  ok(hi6.ok && hi6.signals.every((x) => x.score >= 6), `minScore 6 filter (${hi6.signals.length} of ${all3.length})`);
  ok(lst.ok && lst.signals.length >= 1 && lst.signals.every((x) => x.direction === live3[0].direction && x.status === 'CONFIRMED') && lst.counts.total === all3.length, 'signals list filters by direction and status; counts for the day');

  /* old days stay saved and can be listed / opened again */
  ({ EX, MX } = mountAll(dir));                       // the first run's store, opened again days later
  const dl = await call('GET /api/ema-x/days');
  ok(dl.ok && dl.days.some((x) => x.day === DAY && x.CONFIRMED === 2) && dl.days.every((x, k, a) => !k || a[k - 1].day > x.day), `saved days listed newest first (${dl.days.map((x) => x.day + ':' + x.total).join(', ')})`);
  const old1 = await call('GET /api/ema-x/signals', { day: DAY, status: 'CONFIRMED' });
  ok(old1.ok && old1.day === DAY && old1.signals.length === 2, 'an old day\'s signals open again from the store (01-10: 2 alerts)');

  /* 02-10 rules: BUY only, RIGHT crosses only, outcome followed, no signal on an NSE holiday */
  const D4 = '2026-10-06'; clock = at(D4, 8, 0);
  fs.writeFileSync(xcfg, JSON.stringify({ watch: [{ symbol: 'AAA', strikes: 'ATM', types: ['CE', 'PE'] }], pastSessions: 6, holidays: ['2026-10-07'] }));
  const dir4 = path.join(tmp, 'run4'); ({ EX, MX } = mountAll(dir4));
  ok(MX.cfg().directions.join() === 'BUY' && MX.cfg().rightOnly === true && MX.cfg().lastEntry === '14:45' && MX.cfg().targetPct === 10, 'defaults (02-10): BUY only, right crosses only, last entry 14:45, success = +10%');
  await run(at(D4, 8, 3)); await run(at(D4, 15, 31));
  const s4 = MX.store.signals({ day: D4 });
  ok(s4.length >= 1 && s4.every((x) => x.direction === 'BUY'), `only EMA 9 crossing ABOVE EMA 21 is recorded (${s4.length} BUY, 0 SELL)`);
  ok(s4.every((x) => (x.status === 'CONFIRMED') === !!(x.meta && x.meta.right) || x.status === 'HISTORY'), 'CONFIRMED (alerted) only when the right-signal checks pass; the rest are WEAK');
  ok(s4.filter((x) => x.status !== 'HISTORY').every((x) => x.outcome && ['RUNNING', 'SUCCESS', 'FAILED', 'OPEN'].includes(x.outcome.result) && x.outcome.result !== 'RUNNING'), `every alert followed to a result by the close (${s4.map((x) => x.status + ':' + (x.outcome && x.outcome.result)).join(', ')})`);
  ok(MX.S.feed.every((a) => a.status === 'CONFIRMED') && MX.S.feed.length === s4.filter((x) => x.status === 'CONFIRMED').length, 'sound/message only for CONFIRMED (right) crosses');
  const st4 = await call('GET /api/ema-x/state');
  ok(st4.counters.outcome && typeof st4.counters.weakToday === 'number' && st4.counters.marketOpenDay === true, 'state carries weak count, outcome counts and market-day flag');
  /* the holiday: the feed keeps sending the last price — no candle decides anything */
  const D5 = '2026-10-07'; clock = at(D5, 8, 0); ({ EX, MX } = mountAll(dir4));
  await run(at(D5, 8, 3)); await run(at(D5, 15, 31));
  ok(MX.store.signals({ day: D5 }).length === 0 && MX.S.notes.some((x) => /market closed/.test(x)), 'NSE holiday (config holidays): no signal at all, note "market closed"');
  fs.writeFileSync(xcfg, JSON.stringify({ watch: [{ symbol: 'AAA', strikes: 'ATM', types: ['CE', 'PE'] }], pastSessions: 6, directions: ['BUY', 'SELL'], rightOnly: false }));

  /* JSONL store (Node without node:sqlite): same dedup */
  const { Store } = require('../ema-x-store.js');
  const jd = path.join(tmp, 'jsonl'); let js = new Store(jd, { forceJsonl: true });
  ok(js.kind === 'jsonl' && js.addSignal({ signal_key: 'k1', day: DAY, candle_start: 1 }) === true && js.addSignal({ signal_key: 'k1', day: DAY }) === false, 'JSONL store: a key is written once');
  js = new Store(jd, { forceJsonl: true });
  ok(js.addSignal({ signal_key: 'k1', day: DAY }) === false && js.signals({ day: DAY }).length === 1, 'JSONL store reopened: the key is still there (no re-alert after restart)');

  /* alert only: no order code in the new files */
  const src = ['ema-x.js', 'ema-x-engine.js', 'ema-x-store.js', 'ema-x-shot.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
  ok(!/placeOrder|\/orders|order_type|transaction_type|modifyOrder|cancelOrder/i.test(src), 'no order code in ema-x files (alert only)');

  Date.now = realNow;
  console.log(`\n${n} assertions passed`); process.exit(0);
})().catch((e) => { Date.now = realNow; console.error(e); process.exit(1); });
