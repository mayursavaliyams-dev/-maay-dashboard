'use strict';
/* @test:unit @test:integration — daily-candles.js + GET /api/chart/daily + /api/autochart?tf=D (docs/223 §11).
   Years of daily bars from disk first (NSE index archive, nifty-daily, bhavcopy, complete recorded 1-minute
   sessions), the broker only for a long gap or the newest sessions — asked once, cached, budget-capped; raw
   stock prices with corporate-action suspects listed; point in time (`to` / `at`); tf=D reaches the 200-bar
   warm-up; no repaint. No network, no broker: every input is a fixture in a temp directory. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path'); const zlib = require('zlib');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const ROOT = path.join(__dirname, '..');
const DC = require(path.join(ROOT, 'daily-candles.js'));
const AC = require(path.join(ROOT, 'autochart.js'));
const { mount } = require(path.join(ROOT, 'autochart.mount.js'));

console.log('daily-candles\n');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dc-test-'));
const plus = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 86400e3).toISOString().slice(0, 10);
const isWd = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6; };
const weekdays = (from, to) => { const out = []; for (let d = from; d <= to; d = plus(d, 1)) if (isWd(d)) out.push(d); return out; };
const ist = (d, hm) => Date.parse(`${d}T${hm}:00+05:30`);
const NOW = ist('2026-10-09', '18:00');                       // Friday evening: the last closed session is 2026-10-09
const px = (i) => 1000 + 100 * Math.sin(i / 9) + i * 0.5;   // a smooth path, deterministic

/* ── the fixture disk ── */
const root = path.join(tmp, 'root'); const bt = path.join(root, 'bt-data');
fs.mkdirSync(path.join(bt, 'index'), { recursive: true }); fs.mkdirSync(path.join(bt, 'bhav-equity'), { recursive: true });
const ALL = weekdays('2023-01-02', '2026-10-09');
/* NSE index archive: NIFTY to 2023-12-29 (with a "Nifty 50 Equal Weight" near-miss line that must not match) */
ALL.filter((d) => d <= '2023-12-29').forEach((d, i) => {
  const dd = `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`, p = px(i);
  fs.writeFileSync(path.join(bt, 'index', d.replace(/-/g, '') + '.csv'), 'Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,Points Change,Change(%),Volume\n'
    + `Nifty 50 Equal Weight,${dd},1,2,1,2,0,0,0\nNifty 50,${dd},${p},${p + 5},${p - 5},${p + 1},0,0,1000\n`);
});
/* nifty-daily.json from 2023-12-01 (overlaps the archive for December: the archive must win) */
const nd = ALL.filter((d) => d >= '2023-12-01' && d <= '2026-06-18').map((d) => { const i = ALL.indexOf(d), p = px(i) + 0.25; return [`${d}T00:00:00+05:30`, p, p + 5, p - 5, p + 1, 0, 0]; });
fs.writeFileSync(path.join(bt, 'nifty-daily.json'), JSON.stringify(nd));
/* recorded 1-minute NIFTY from 2026-06-01: complete sessions, except 2026-10-08 (half a day — must not become a bar) */
const mins = [];
for (const d of ALL.filter((x) => x >= '2026-06-01')) {
  const i = ALL.indexOf(d), p = px(i) + 0.5, last = d === '2026-10-08' ? 200 : 375;
  for (let m = 0; m < last; m++) { const t = new Date(ist(d, '09:15') + m * 60e3 + 5.5 * 3600e3).toISOString().slice(0, 19) + '+05:30'; mins.push([t, p + (m === 10 ? 9 : 0), p + (m === 10 ? 9 : 1), p - 1, p + (m === last - 1 ? 2 : 0)]); }
}
fs.writeFileSync(path.join(bt, 'nifty-1min.json'), JSON.stringify(mins));
/* bhavcopy: ABC (a 1:1 bonus on 2025-06-02 halves the price) and XYZ, to 2026-10-07 */
for (const d of ALL.filter((x) => x <= '2026-10-07')) {
  const i = ALL.indexOf(d), a = d >= '2025-06-02' ? px(i) / 2 : px(i);
  const csv = 'date,sym,open,high,low,close,prevClose,vol,turnover\n' + `${d},ABC,${a},${a + 2},${a - 2},${a + 0.5},0,500,0\n${d},XYZ,50,51,49,50,50,10,0\n`;
  fs.writeFileSync(path.join(bt, 'bhav-equity', `eq-${d.replace(/-/g, '')}.csv.gz`), zlib.gzipSync(csv));
}
const calls = [];
const fakeHist = (answer = () => []) => ({ resolve: (s) => (s === 'NOSUCH' ? null : { s }), daily: async (s, o) => { calls.push(`${s} ${o.from}..${o.to}`); return answer(s, o); } });
const mk = (extra = {}) => new DC.DailyCandles({ root, now: () => NOW, isTradingDay: isWd, cfg: { cacheDir: path.join(tmp, 'cache-' + Math.random().toString(36).slice(2)), ...(extra.cfg || {}) }, history: extra.history || fakeHist(), ...(extra.o || {}) });

(async () => {
  /* ════ 1. index: precedence, complete sessions only ════════════════════════════════════════ */
  {
    const D = mk();
    const r = await D.series('NIFTY', { years: 3, fill: false });
    const by = new Map(r.bars.map((b) => [b[0], b]));
    ok(r.ok && r.kind === 'index' && r.lastClosedSession === '2026-10-09' && r.to === '2026-10-09', 'the last closed session at Friday 18:00 is that Friday');
    ok(by.get('2023-12-15')[6] === 'nse-index-csv' && by.get('2023-12-15')[1] === px(ALL.indexOf('2023-12-15')), 'archive and nifty-daily overlap in Dec 2023: the NSE archive wins (and the "Nifty 50 Equal Weight" line is not read as NIFTY)');
    ok(by.get('2024-03-01')[6] === 'nifty-daily' && by.get('2026-07-01')[6] === 'recorded-1min', 'after the archive: nifty-daily, then complete recorded 1-minute sessions');
    const k = by.get('2026-07-01'), p = px(ALL.indexOf('2026-07-01')) + 0.5;
    ok(k[1] === p && k[2] === p + 9 && k[3] === p - 1 && k[4] === p + 2, 'a 1-minute session → its daily bar: first open, max high, min low, last close');
    ok(!by.has('2026-10-08') && r.gaps.some((g) => g.from === '2026-10-08' && g.to === '2026-10-08'), 'a half-recorded session (200 of 375 minutes) is NOT a bar; it is listed as a gap (no interpolation)');
    ok(r.count === r.bars.length && r.bars.every((b, i) => i === 0 || b[0] > r.bars[i - 1][0]) && r.bars[0][0] >= r.from, `${r.count} bars, oldest first, none before ${r.from}`);
    const pit = await D.series('NIFTY', { years: 1, to: '2025-03-14', fill: false });
    ok(pit.to === '2025-03-14' && pit.bars[pit.bars.length - 1][0] <= '2025-03-14', 'to= cuts the series at that day (point in time)');
  }

  /* ════ 2. stocks: bhavcopy, raw, suspects; the per-symbol cache ═══════════════════════════ */
  {
    const D = mk();
    const r = await D.series('ABC', { years: 2, fill: false });
    ok(r.ok && r.kind === 'equity' && r.adjusted === false && Object.keys(r.sources).join() === 'nse-bhavcopy' && r.bars[r.bars.length - 1][0] === '2026-10-07', 'ABC from the bhavcopy archive, RAW (adjusted: false)');
    ok(r.suspects.length === 1 && r.suspects[0].day === '2025-06-02' && r.suspects[0].jumpPct < -40, `the 1:1 bonus day is listed as a suspect (${r.suspects[0].jumpPct}%), not corrected`);
    ok(r.gaps.some((g) => g.from === '2026-10-08' && g.to === '2026-10-09'), 'sessions after the archive (10-08, 10-09) are a gap when the broker is off');
    const cf = path.join(D.cacheDir, 'eq', 'ABC.json');
    ok(fs.existsSync(cf) && JSON.parse(fs.readFileSync(cf, 'utf8')).bars.length >= r.count, 'the scan is cached per symbol (bt-data/daily-cache/eq/ABC.json)');
    const scans = D.stats.eqScans; await D.series('ABC', { years: 1, fill: false });
    ok(D.stats.eqScans === scans, 'a narrower second ask reads the cache, scans no file again');
    await D.series('ABC', { years: 3, fill: false });
    ok(D.stats.eqScans === scans + 1, 'a wider ask scans only the older files it lacks');
  }

  /* ════ 3. the broker: only a long gap or the newest sessions; once; cached; capped ═══════════ */
  {
    calls.length = 0;
    const bars = (s, o) => weekdays(o.from, o.to).map((d) => ({ day: d, open: 10, high: 11, low: 9, close: 10.5, volume: 1 }));
    const D = mk({ history: fakeHist(bars) });
    const r = await D.series('ABC', { years: 2 });
    ok(calls.join() === 'ABC 2026-10-08..2026-10-09' && r.bars[r.bars.length - 1][0] === '2026-10-09' && r.sources['dhan-daily'] === 2, 'stock: one call for the 2 newest sessions the archive lacks, merged as dhan-daily');
    await D.series('ABC', { years: 2 });
    ok(calls.length === 1, 'asked today already → not asked again (cached under daily-cache/dhan/)');
    calls.length = 0;
    const D2 = mk({ history: fakeHist(() => []), cfg: { broker: { maxCallsPerDay: 2 } } });
    const s = await D2.series('SENSEX', { years: 3 });          // no disk at all for SENSEX in the fixture
    ok(calls.length === 2 && s.broker.notes.some((x) => /budget reached/.test(x)) && D2.stats.refused === 1, `SENSEX with no disk: chunked by year, stops at the budget (2 calls) and says so (${calls.join(' | ')})`);
    calls.length = 0;
    const D3 = mk({ history: fakeHist(() => []) });
    const a = await D3.series('NIFTY', { years: 2 });
    ok(calls.length === 0 && a.ok && a.gaps.some((g) => g.from === '2026-10-08'), 'index: a 1-session hole mid-history (the half-recorded 10-08) is not worth a call — listed as a gap instead');
    const x1 = await D3.series('XYZ', { years: 1 });
    await D3.series('XYZ', { years: 1 });
    ok(calls.join() === 'XYZ 2026-10-08..2026-10-09' && x1.gaps.some((g) => g.to === '2026-10-09'), 'an empty broker answer is remembered for the day (asked once, no retry storm); the gap stays listed');
    calls.length = 0;
    const D4 = mk({ history: fakeHist(() => []) });
    await D4.series('NOSUCH', { years: 1 });
    ok(calls.length === 0, 'a symbol the broker cannot resolve is never asked');
  }

  /* ════ 4. GET /api/chart/daily ═════════════════════════════════════════════════════════════ */
  const routes = {};
  const app = { get: (p, h) => { routes[p] = h; } };
  const call = (p, query) => new Promise((resolve) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { resolve({ code: this.code, body: b }); } }; routes[p]({ query }, res); });
  const Dm = mk();
  const mins1 = mins.map((r) => ({ t: Date.parse(r[0]), o: r[1], h: r[2], l: r[3], c: r[4], v: null }));
  const liveFetched = [];
  mount(app, { now: () => NOW, daily: Dm, loadRecorded: () => ({ bars: mins1, detail: 'fixture', kind: 'index' }),
    fetch: async (p) => { liveFetched.push(p); const lo = NOW - 20 * 86400e3; return { ok: true, kind: 'index', source: 'fake', candles: mins1.filter((b) => b.t >= lo).map((b) => [b.t, b.o, b.h, b.l, b.c]) }; } });
  {
    ok(typeof routes['/api/chart/daily'] === 'function', 'mounts GET /api/chart/daily (autochart.mount.js — no server.js change)');
    ok((await call('/api/chart/daily', {})).code === 400 && (await call('/api/chart/daily', { symbol: 'NIFTY', years: '0' })).code === 400 && (await call('/api/chart/daily', { symbol: 'NIFTY', years: '13' })).code === 400 && (await call('/api/chart/daily', { symbol: 'NIFTY', to: '9-10-2026' })).code === 400, 'no symbol, years outside 1..12, a bad to= → 400');
    const j = (await call('/api/chart/daily', { symbol: 'NIFTY', years: '3', fill: '0' })).body;
    ok(j.ok && j.tf === 'D' && j.count > 700 && j.candles.length === j.count && j.candles[0].length === 7 && j.candles.every((c) => new Date(c[0] + 5.5 * 3600e3).toISOString().slice(11, 16) === '09:15'),
      `NIFTY 3 years: ${j.count} bars, each [t at 09:15 IST, o, h, l, c, v, source]`);
    ok(j.firstDay < j.lastDay && j.lastDay === '2026-10-09' && j.sources && Array.isArray(j.gaps) && /never interpolated/.test(j.note), 'firstDay / lastDay / sources / gaps / the note');
    const s = (await call('/api/chart/daily', { symbol: 'ABC', years: '2', fill: '0' })).body;
    ok(s.kind === 'equity' && s.adjusted === false && /RAW/.test(s.note) && s.suspects.length === 1, 'a stock: RAW prices said in the note, the suspect listed');
  }

  /* ════ 5. /api/autochart?tf=D: years of daily bars in front, warm-up met, point in time, no repaint ═ */
  {
    const live = (await call('/api/autochart', { symbol: 'NIFTY', tf: 'D', layers: 'ema', sessions: '0' })).body;
    ok(live.ok && live.tf === 'D' && live.bars >= 400 && live.warm === true && live.source.daily && live.source.daily.count >= 400, `tf=D: ${live.bars} closed daily bars (was ~14 from 20 days of 1-minute), warm-up of ${live.warmBars} met`);
    ok(live.source.daily.to === '2026-10-09' && live.source.daily.oneMinuteDaysAfter.length === 0, 'every closed day comes from the daily store; 1-minute bars only after its last day');
    const atMs = ist('2025-04-08', '12:00');
    const a1 = (await call('/api/autochart', { symbol: 'NIFTY', tf: 'D', at: String(atMs), layers: 'ema,pivots', sessions: '0', candles: '1' })).body;
    ok(a1.ok && a1.asOf.lastClosed.end <= atMs && a1.candles[a1.candles.length - 1][0] === ist('2025-04-07', '09:15'), 'replay at 2025-04-08 12:00: the last D bar is 2025-04-07 (the 8th has not closed) — nothing after `at`');
    /* poison every daily bar after `at`: the answer at `at` must not change */
    const Dp = mk(); const real = Dp.series.bind(Dp);
    Dp.series = async (sym, o) => { const r = await real(sym, o); return { ...r, bars: r.bars.map((b) => (b[0] >= '2025-04-08' ? [b[0], b[1] * 3, b[2] * 3, b[3] / 3, b[4] * 0.2, b[5], b[6]] : b)) }; };
    const routes2 = {}; mount({ get: (p, h) => { routes2[p] = h; } }, { now: () => NOW, daily: Dp, loadRecorded: () => ({ bars: mins1, detail: 'fixture', kind: 'index' }), fetch: async () => ({ ok: false }) });
    const a2 = await new Promise((resolve) => routes2['/api/autochart']({ query: { symbol: 'NIFTY', tf: 'D', at: String(atMs), layers: 'ema,pivots', sessions: '0', candles: '1' } }, { status() { return this; }, json: resolve }));
    const strip = (b) => ({ ...b, servedAt: 0, source: { ...b.source, daily: null } });
    assert.deepStrictEqual(strip(a2), strip(a1)); n++; console.log('  ✓ future daily bars poisoned (×3 / ÷3 / ×0.2): the answer at `at` is identical — no look-ahead');
    /* walk forward day by day: no object created earlier changes later (no repaint) */
    let prev = null, viol = 0;
    for (const d of weekdays('2025-05-01', '2025-07-31')) {
      const b = (await call('/api/autochart', { symbol: 'NIFTY', tf: 'D', at: String(ist(d, '16:00')), sessions: '0' })).body;
      const cur = new Map(Object.values(b.layers).flatMap((L) => (Array.isArray(L) ? L : (L.crosses || []))).map((o) => [o.id, o]));
      if (prev) for (const [id, p] of prev) { const c = cur.get(id); try { const { status: s1, events: e1, ...r1 } = p; const { status: s2, events: e2, ...r2 } = c; assert.deepStrictEqual(r2, r1); assert.deepStrictEqual(e2.slice(0, e1.length), e1); } catch (_) { viol++; } }
      prev = cur;
    }
    ok(viol === 0 && prev.size > 0, `66 daily decision times (May–Jul 2025): zero repaints over ${prev.size} objects`);
    const opt = (await call('/api/autochart', { symbol: 'NIFTY', tf: 'D', strike: '22000', type: 'CE', sessions: '0' })).body;
    ok(!(opt.source && opt.source.daily), 'an option at tf=D gets no years-long daily history (its life is weeks)');
  }

  /* ════ 6. real disk (read only, broker off; skipped when absent) ═══════════════════════════ */
  {
    const R = new DC.DailyCandles({ root: ROOT, cfg: { cacheDir: path.join(tmp, 'real-cache') }, history: fakeHist() });
    for (const [s, y, min] of [['NIFTY', 2, 400], ['RELIANCE', 1, 200]]) {
      const r = await R.series(s, { years: y, fill: false });
      if (!r.ok) { console.log(`  - skipped ${s}: ${r.error}`); continue; }
      ok(r.count >= min, `real ${s} ${y}y from disk alone: ${r.count} bars ${r.bars[0][0]} → ${r.bars[r.count - 1][0]} (${JSON.stringify(r.sources)})`);
    }
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
