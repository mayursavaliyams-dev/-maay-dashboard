'use strict';
/**
 * T175 — characterization FIRST (2026-10-13, market hours, no live code changed).
 * Run: node test/iv-pct-why-t175.test.js
 *
 * @test:characterization @test:regression @test:unit
 *
 * S2 12:40 (T172): live /api/iv-oi-ema/table sends FINNIFTY + MIDCPNIFTY with iv.pct null and
 * iv.history 'IV history short (93/20 days)' — 93 >= 20, so the history is NOT short; the real cause is
 * iv.now null (no chain captured, T137). iv-oi-ema.js says "IV history short" whenever pct is null
 * (lines 827 flag, 977 ivFromLow why, 1001 iv.history).
 * §1 must survive the fix (a really short history still says short). §2 pinned the misleading text on
 * unchanged code; the T175 fix (15:3x) flipped it to a "no live IV" reason. Fixture day in a temp dir,
 * host routes stubbed, no network.
 */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const M = require('../iv-oi-ema.js');
const OC = require('../option-config.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const CFG = OC.get();                                  // the real config, read only
const MIN = CFG.iv.pctile_min_days;
const DAY = '2026-10-09';
const at = (hhmm) => Date.parse(`${DAY}T${hhmm}:00+05:30`);
const NOW = at('11:00');
const pastDays = (k) => Array.from({ length: k }, (_, i) => new Date(Date.parse('2026-06-01T00:00:00Z') + i * 86400e3).toISOString().slice(0, 10));

/* ── §1 ivContext: the inputs the engine has (survives the fix) ─────────────────────────────── */
console.log('T175 §1 — ivContext');
const hist = (k) => pastDays(k).map((date) => ({ date, iv: 20 }));
const longNoNow = M.ivContext(hist(MIN + 5), DAY, null, MIN);
ok(longNoNow.pct === null && longNoNow.pctDays === MIN + 5 && longNoNow.pctMinDays === MIN, `${MIN + 5} past days but no IV now → pct null, pctDays ${MIN + 5} ≥ ${MIN} (history is NOT short)`);
const shortNow = M.ivContext(hist(4), DAY, 22, MIN);
ok(shortNow.pct === null && shortNow.pctDays === 4, '4 past days with IV now → pct null because the history IS short');
const full = M.ivContext(hist(MIN + 5), DAY, 22, MIN);
ok(typeof full.pct === 'number' && full.pct === 100, 'enough days + IV now → a percentile');

/* ── §2 the table row text (the fix flips this) ─────────────────────────────────────────────── */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ivpct-t175-'));
const D = { scanner: path.join(TMP, 'scanner'), stockOptions: path.join(TMP, 'so'), blastMin: path.join(TMP, 'bw'), optCandles: path.join(TMP, 'oc'), chain: path.join(TMP, 'chain'),
  ivHistory: path.join(TMP, 'ivh.jsonl'), alerts: path.join(TMP, 'alerts'), boardMeetings: path.join(TMP, 'bm.json'), master: path.join(TMP, 'master.json') };
for (const d of [D.scanner, path.join(D.scanner, 'iv-history'), path.join(D.scanner, 'warm'), D.stockOptions, D.blastMin, D.optCandles, D.chain, D.alerts]) fs.mkdirSync(d, { recursive: true });
// LONG: MIN + 5 daily history rows, NO intraday IV reading today (= the FINNIFTY / MIDCPNIFTY case)
// SHORT: 4 daily history rows + an intraday IV reading (= a really short history)
const ivh = [...pastDays(MIN + 5).map((date) => ({ date, underlying: 'LONG', atmCeIv: 20, atmPeIv: 20, atmStraddle: 4 })),
  ...pastDays(4).map((date) => ({ date, underlying: 'SHORT', atmCeIv: 20, atmPeIv: 20, atmStraddle: 4 }))];
fs.writeFileSync(D.ivHistory, ivh.map((r) => JSON.stringify(r)).join('\n') + '\n');
fs.writeFileSync(path.join(D.scanner, 'iv-history', `iv-${DAY}.jsonl`), JSON.stringify({ s: 'SHORT', at: at('10:58'), iv: 22, ivCe: 22, ivPe: 22 }) + '\n');
fs.writeFileSync(D.boardMeetings, '[]'); fs.writeFileSync(D.master, '[]');
const board = { ok: true, at: new Date(NOW - 20e3).toISOString(), market: { open: true }, rows: [
  { symbol: 'LONG', kind: 'equity', warm: true, ltp: 100, chgPct: 0.5, ageSec: 30, tf: { 5: { side: 'UP' }, 15: { side: 'UP' } }, option: null },
  { symbol: 'SHORT', kind: 'equity', warm: true, ltp: 100, chgPct: 0.5, ageSec: 30, tf: { 5: { side: 'UP' }, 15: { side: 'UP' } }, option: null },
] };
const fetchStub = async (u) => {
  if (u === '/api/ema-scanner/board') return board;
  if (/^\/api\/ema-scanner\/symbol\//.test(u)) return { ok: true, timeframes: {} };
  if (u.startsWith('/api/chart/candles')) return { ok: true, candles: [], volume: [], source: 'stub' };
  return { ok: false };
};

(async () => {
  const E = new M.IvOiEma({ fetch: fetchStub, now: () => NOW, dirs: D, writingFlow: null, reversal: null, calendar: null, config: CFG, concurrency: 2 });
  const T = await E.table();
  const L = T.rows.find((x) => x.symbol === 'LONG'), S = T.rows.find((x) => x.symbol === 'SHORT');

  console.log('T175 §1 — a really short history (survives the fix)');
  ok(S && S.iv.now === 22 && S.iv.pct === null && S.iv.pctDays === 4, 'SHORT: IV now 22, 4 of ' + MIN + ' days → pct null');
  ok(/IV history short \(4\/\d+ days\)/.test(S.iv.history) && S.flags.includes('IV history short'), 'SHORT: history + flag say "IV history short (4/…)"');

  /* §2 pinned the misleading text on unchanged code (13:05: "IV history short (25/20 days)").
     FIXED 15:3x (T175): when the days are enough and there is no IV now, every reason says so. */
  console.log('T175 §2 — FIXED: no live IV is said as no live IV');
  ok(L && L.iv.now === null && L.iv.pct === null && L.iv.pctDays === MIN + 5 && L.iv.pctMinDays === MIN, `LONG: no IV now, ${MIN + 5} ≥ ${MIN} days → pct null`);
  ok(L.iv.history === `no live IV now (no chain captured; history ${MIN + 5}/${MIN} days is enough)`, 'LONG: FIXED (T175) — history text names the real cause, not "short"');
  ok(L.flags.includes('no live IV now') && !L.flags.includes('IV history short'), 'LONG: FIXED (T175) — flag is "no live IV now", not "IV history short"');
  const lw = ((L.potentialScore && L.potentialScore.parts) || []).find((c) => c.key === 'ivFromLow');
  ok(lw && lw.why === 'no live IV now', 'LONG: FIXED (T175) — the ivFromLow check gives the same reason');
  const sw = ((S.potentialScore && S.potentialScore.parts) || []).find((c) => c.key === 'ivFromLow');
  ok(sw && sw.why === 'IV history short', 'SHORT: the ivFromLow check still says "IV history short" when the history IS short');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\nT175 iv %ile reason: ${n} checks passed`);
})().catch((e) => { console.error(e); process.exit(1); });
