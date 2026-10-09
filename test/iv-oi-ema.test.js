'use strict';
/* iv-oi-ema (docs/212) — PHASE 1 table, 1A multiplier board, 1B potential detector, the HTTP mount and the page.
 *
 * @test:unit         score normalisation, every gate PASS / FAIL, forced WAIT, sizing + CAPITAL TOO LOW, BS + Potential X,
 *                    buckets, milestones, the deep-link candle, IV context
 * @test:integration  the engine on a fixture day (temp dir + stubbed host routes): a full row, LOTTERY never sided,
 *                    the chart opened on the exact candle, the boards, the mount's routes
 * @test:failure      missing data → null / "—" and a FAILED gate (never 0); a broken option-system config → 503
 * @test:regression   the page contract (rail entry, fit region, links.js, no order button, no lot table)
 * @test:performance  a 200-symbol fixture table builds well inside one candle
 * @test:memory-leak  the SSE client set empties when a client closes; the per-day state is replaced, not grown
 * @test:rollback     the module writes nothing: the fixture directory is byte-identical after every call
 * A brand-new module: contract tests, no characterization (THE-ONE-DOCUMENT §1 Testing rule).
 * No network, no broker: the host's routes are stubs, every file is a fixture in a temp directory.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m} (${a} ≈ ${b})`);

const M = require('../iv-oi-ema.js');
const OC = require('../option-config.js');
const CFG = OC.get();                                  // the real config, read only
const { scoreSide, decideSide, bs, potentialX, potentialBucket, expectedMove, breakevenMove, multipleOf, focusIndex, sizing, optionPlan, capitalView, ivContext } = M;

/* ── 1. score normalisation ──────────────────────────────────────────────────────────────────── */
console.log('iv-oi-ema — score');
{
  const all = { emaCross: true, confirm: true, ivRising: true, oiImproving: true, volume: true, vwap: true, ivLevel: 1, market: 1, sector: true, rs: true, optFlow: true, writing: false };
  const s = scoreSide(all, CFG);
  ok(s.raw === CFG.score.raw_max && s.shown === 10, `every factor → raw ${s.raw}/${CFG.score.raw_max} → shown 10`);
  const twelve = scoreSide({ ...all, sector: false, rs: false, optFlow: false }, CFG);
  ok(twelve.raw === 12 && twelve.shown === 8, 'raw 12 → round(12 × 10 / 15) = 8');
  const none = scoreSide({}, CFG);
  ok(none.raw === 0 && none.shown === 1 && none.has === 0, 'no data → raw 0, shown clamped to 1, 0 factors had data (missing is not a point)');
  const neg = scoreSide({ ivLevel: -1, market: -1, writing: true }, CFG);
  ok(neg.raw === -3 && neg.shown === 1, 'IV %ile > 80 (−1), NIFTY against (−1), fresh heavy writing (−1) → raw −3, shown clamped to 1');
  const w = scoreSide({ ...all, writing: true }, CFG);
  ok(w.raw === CFG.score.raw_max - M.SPEC_RULES.writing_score_penalty, 'Phase 1D link: fresh heavy writing just above spot costs the CALL score 1');
  ok(s.parts.length === 12 && s.parts.every((p) => typeof p.weight === 'number'), 'every part carries its weight from config/option-system.json');
}

/* ── 2. gates ────────────────────────────────────────────────────────────────────────────────── */
console.log('iv-oi-ema — gates (PASS / FAIL(reason) / missing → FAIL)');
{
  const R = (x) => M.gateRoom(x, CFG);
  /* need = 0.60 × 10 / 0.5 = 12 pts; × 1.5 = 18 */
  ok(R({ side: 'CALL', spot: 100, wall: 120, premium: 10, delta: 0.5 }).status === 'PASS', 'room: CE wall 20 pts above ≥ 1.5 × 12 → PASS');
  const rf = R({ side: 'CALL', spot: 100, wall: 110, premium: 10, delta: 0.5 });
  ok(rf.status === 'FAIL' && /CE wall 110/.test(rf.reason), 'room: CE wall 10 pts above < 18 → FAIL with the wall in the reason');
  ok(R({ side: 'PUT', spot: 100, wall: 80, premium: 10, delta: -0.5 }).status === 'PASS', 'room: PUT mirrors with the PE wall below');
  const rm = R({ side: 'CALL', spot: 100, wall: 120, premium: 10, delta: null });
  ok(rm.status === 'FAIL' && rm.missing && /data missing/.test(rm.reason), 'room: delta missing → FAIL "data missing" (fail closed)');
  ok(R({ side: 'CALL', spot: 100, wall: null, premium: 10, delta: 0.5 }).status === 'FAIL', 'room: no wall in the chain → FAIL, not a pass');

  ok(M.gateExpMove({ em: 30, be: 20 }).status === 'PASS' && M.gateExpMove({ em: 10, be: 20 }).status === 'FAIL', 'expected move ≥ breakeven PASS / FAIL');
  ok(M.gateExpMove({ em: null, be: 20 }).missing, 'expected move missing → FAIL missing');

  const cut = Number(CFG.session.no_new_after.slice(0, 2)) * 60 + Number(CFG.session.no_new_after.slice(3));
  ok(M.gateTime({ m: cut - 1, shown: 8 }, CFG).status === 'PASS', `before ${CFG.session.no_new_after} → PASS`);
  ok(M.gateTime({ m: cut, shown: 9 }, CFG).status === 'FAIL', `at ${CFG.session.no_new_after} with score 9 → FAIL`);
  ok(M.gateTime({ m: cut + 30, shown: CFG.session.no_new_after_exception_score }, CFG).status === 'PASS', `after ${CFG.session.no_new_after} only score ${CFG.session.no_new_after_exception_score} passes`);

  const I = (x) => M.gateIv(x, CFG);
  ok(I({ ivNow: 27, avg7: 20, pct: 50, pctDays: 30, eventDays: Infinity }).status === 'FAIL', 'IV TOO HIGH: IV 27 > 7D avg 20 + 30% → FAIL');
  ok(I({ ivNow: 21, avg7: 20, pct: 85, pctDays: 30, eventDays: Infinity }).status === 'FAIL', 'IV TOO HIGH: IV %ile 85 > 80 → FAIL');
  ok(I({ ivNow: 21, avg7: 20, pct: 50, pctDays: 30, eventDays: 2 }).status === 'FAIL', 'IV TOO HIGH: result in 2 days (≤ 3) → FAIL');
  const ip = I({ ivNow: 21, avg7: null, pct: null, pctDays: 4, eventDays: Infinity });
  ok(ip.status === 'PASS' && ip.partial && /IV history short \(4\/20\)/.test(ip.reason), 'IV history short → the gate says so (partial) instead of inventing a percentile');
  ok(I({ ivNow: null }).status === 'FAIL', 'IV now missing → FAIL');

  ok(M.gateSpread({ bid: 9.9, ask: 10.1 }, CFG).status === 'PASS', 'spread 2.0% ≤ 2.5% → PASS');
  ok(M.gateSpread({ bid: 9.5, ask: 10.5 }, CFG).status === 'FAIL', 'spread 10% → FAIL');
  ok(M.gateSpread({ bid: null, ask: 10 }, CFG).missing, 'no bid → FAIL missing');
  const gv = M.gateVolume({ volUnits: 600 * 75, lot: 75 }, CFG);
  ok(gv.status === 'PASS' && Math.round(gv.contracts) === 600, 'option volume: units ÷ lot = 600 contracts ≥ 500 → PASS (unit conversion)');
  ok(M.gateVolume({ volUnits: 499 * 75, lot: 75 }, CFG).status === 'FAIL', '499 contracts → FAIL');
  ok(M.gateVolume({ volUnits: 1e6, lot: null }, CFG).missing, 'lot unknown → cannot convert → FAIL missing');
  ok(M.gateBan({ banned: true }, CFG).status === 'FAIL' && M.gateBan({ banned: false }, CFG).status === 'PASS', 'F&O ban FAIL / PASS');
  ok(M.gateBan({ banned: null }, CFG).missing && M.gateBan({ isIndex: true }, CFG).status === 'PASS', 'ban unknown → FAIL; an index has no ban list → PASS');
  const hm = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  ok(M.gateWindow({ m: hm(CFG.session.entry_start) - 1 }, CFG).status === 'FAIL' && M.gateWindow({ m: hm(CFG.session.entry_start) }, CFG).status === 'PASS', `entry window opens at ${CFG.session.entry_start}`);
  ok(M.gateWindow({ m: hm(CFG.session.entry_end) }, CFG).status === 'PASS' && M.gateWindow({ m: hm(CFG.session.entry_end) + 1 }, CFG).status === 'FAIL', `and closes after ${CFG.session.entry_end}`);
  const nE = CFG.universe.include_next_expiry_if_days_left_le;
  ok(M.gateExpiry({ sessionsLeft: nE }, CFG).status === 'FAIL' && M.gateExpiry({ sessionsLeft: nE + 1 }, CFG).status === 'PASS', `expiry ≤ ${nE} trading days → FAIL ("use next month")`);
  ok(M.gateExpiry({ sessionsLeft: null }, CFG).missing, 'expiry unknown → FAIL missing');
  ok(M.gateEvent({ eventToday: true }, CFG).status === 'FAIL' && M.gateEvent({ eventToday: false }, CFG).status === 'PASS' && M.gateEvent({ eventToday: null }, CFG).missing, 'event today FAIL / PASS / unknown → FAIL');
}

/* ── 3. forced WAIT ──────────────────────────────────────────────────────────────────────────── */
console.log('iv-oi-ema — side');
{
  const pass = (id) => ({ id, label: id, status: 'PASS', reason: '' });
  const gates = ['room', 'expMove', 't1400', 'ivHigh', 'spread', 'optVol', 'foBan', 'window', 'expiry', 'eventDay'].map(pass);
  ok(decideSide({ dir: 'CALL', shown: 8, gates, newsAgainst: false }, CFG).side === 'CALL', 'score 8 + every gate PASS → CALL');
  ok(decideSide({ dir: 'PUT', shown: 9, gates, newsAgainst: false }, CFG).side === 'PUT', 'and PUT on the bear side');
  ok(decideSide({ dir: 'CALL', shown: 7, gates, newsAgainst: false }, CFG).side === 'WAIT', 'score 7 → WAIT');
  const nw = decideSide({ dir: 'CALL', shown: 10, gates, newsAgainst: true }, CFG);
  ok(nw.side === 'WAIT' && nw.reasons.some((r) => /NEWS AGAINST/.test(r)), 'NEWS AGAINST keeps WAIT even at 10/10');
  const ivg = gates.map((g) => (g.id === 'ivHigh' ? { ...g, status: 'FAIL', reason: 'IV %ile 85 > 80' } : g));
  ok(decideSide({ dir: 'CALL', shown: 10, gates: ivg, newsAgainst: false }, CFG).side === 'WAIT', 'IV TOO HIGH → WAIT');
  const tg = gates.map((g) => (g.id === 't1400' ? M.gateTime({ m: 14 * 60 + 5, shown: 9 }, CFG) : g));
  const t = decideSide({ dir: 'CALL', shown: 9, gates: tg, newsAgainst: false }, CFG);
  ok(t.side === 'WAIT' && t.reasons.some((r) => /14:00/.test(r)), 'after 14:00 with 9/10 → WAIT naming the 14:00 rule');
  ok(decideSide({ dir: null, shown: 10, gates, newsAgainst: false }, CFG).side === 'WAIT', 'no EMA side → WAIT');
  ok(M.newsSign({ dir: 'negative' }) === -1 && M.newsSign({ dir: 'BULLISH' }) === 1 && M.newsSign({ dir: null }) === null, 'news direction → sign; unknown direction → null (never "neutral")');
}

/* ── 4. sizing ───────────────────────────────────────────────────────────────────────────────── */
console.log('iv-oi-ema — lots');
{
  const cap = CFG.option_trade.capital_per_trade;
  const s = sizing({ premium: 10, lot: 300, capital: cap });
  ok(s.oneLot === 3000 && s.lots === Math.floor(cap / 3000) && !s.capitalTooLow, `₹10 × lot 300 = ₹3,000 a lot → ${Math.floor(cap / 3000)} lots for ₹${cap}`);
  const low = sizing({ premium: 100, lot: 300, capital: cap });
  ok(low.lots === 0 && low.capitalTooLow && low.why === 'CAPITAL TOO LOW', '1 lot ₹30,000 > capital → 0 lots, CAPITAL TOO LOW (shown, never hidden)');
  const charges = (e, x, q) => ({ total: 20 });
  const p = optionPlan({ premium: 10, lot: 300, cfg: CFG, charges });
  near(p.sl, 10 * (1 - CFG.option_trade.sl_pct / 100), 1e-9, 'SL = premium × (1 − sl_pct)');
  near(p.target, 10 * (1 + CFG.option_trade.target_pct / 100), 1e-9, 'target = premium × (1 + target_pct)');
  near(p.lossRs, (10 - p.sl) * p.qty + 20, 1e-6, 'loss ₹ includes the round-trip charges');
  near(p.profitRs, (p.target - 10) * p.qty - 20, 1e-6, 'profit ₹ is net of the charges');
  const pl = optionPlan({ premium: 100, lot: 300, cfg: CFG, charges });
  ok(pl.capitalTooLow && pl.lossRs === null && pl.profitRs === null && pl.oneLot === 30000, 'CAPITAL TOO LOW: 1-lot ₹ still shown, loss / profit null (not 0)');
  ok(sizing({ premium: null, lot: 300, capital: cap }).lots === null && sizing({ premium: 10, lot: null, capital: cap }).lots === null, 'premium or lot missing → lots null');
  const cv = capitalView({ premium: 2, lot: 1000, cfg: CFG, charges });
  ok(cv.zeroRiskRs === 2 * 1000 * cv.lots && cv.profitAt[2] === 2 * cv.qty - 20 && cv.profitAt[CFG.multiplier.lottery_min_x] > cv.profitAt[5], 'capital view: zero-risk ₹ and profit at 2X / 5X / 25X (net)');
}

/* ── 5. Black-Scholes, expected move, Potential X, buckets ───────────────────────────────────── */
console.log('iv-oi-ema — potential X');
{
  const c = bs({ S: 100, K: 100, T: 30 / 365, iv: 20, type: 'CE' }), p = bs({ S: 100, K: 100, T: 30 / 365, iv: 20, type: 'PE' });
  near(c.price - p.price, 0, 1e-9, 'put-call parity at r = 0: C − P = S − K');
  near(c.price, 2.2872, 0.0005, 'ATM 30-day 20% call = 100 × (2N(σ√T/2) − 1) = 2.2872');
  near(c.delta - p.delta, 1, 1e-9, 'delta CE − delta PE = 1');
  ok(c.thetaDay < 0 && c.gamma > 0 && c.vega > 0, 'theta < 0, gamma > 0, vega > 0');
  ok(bs({ S: 100, K: 100, T: 0.1, iv: null, type: 'CE' }) === null, 'IV missing → no price (null)');
  const em = expectedMove({ atr15: 2, atrDaily: 100, bars: 16 });
  ok(em.value === 8 && !em.capped, 'expected move = ATR15 × √bars = 2 × 4 = 8');
  const cap = expectedMove({ atr15: 2, atrDaily: 5, bars: 16 });
  ok(cap.value === 5 && cap.capped, 'capped by the daily ATR(14)');
  ok(expectedMove({ atr15: null, atrDaily: 5, bars: 16 }).value === null, 'ATR missing → expected move null');
  ok(breakevenMove(10, -0.5) === 20 && breakevenMove(10, null) === null, 'breakeven = premium / |delta|; delta missing → null');
  near(M.barsLeft(14 * 60 + 15, CFG), 4, 0, '14:15 → 4 fifteen-minute bars to 15:15');
  const T = 10 / 365, tEnd = T - 4 / (365 * 24);
  const x0 = potentialX({ spot: 100, strike: 100, type: 'CE', iv: 20, tEnd: T, move: 0, premium: bs({ S: 100, K: 100, T, iv: 20, type: 'CE' }).price });
  near(x0, 1, 1e-9, 'no move, no time → Potential X = 1');
  const px = potentialX({ spot: 100, strike: 100, type: 'CE', iv: 20, tEnd, move: 3, premium: 1.5 });
  near(px, bs({ S: 103, K: 100, T: tEnd, iv: 20, type: 'CE' }).price / 1.5, 1e-12, 'Potential X = BS(spot + move, current IV, at square-off) ÷ premium');
  const pxPut = potentialX({ spot: 100, strike: 100, type: 'PE', iv: 20, tEnd, move: 3, premium: 1.5 });
  near(pxPut, bs({ S: 97, K: 100, T: tEnd, iv: 20, type: 'PE' }).price / 1.5, 1e-12, 'a PUT is repriced on a move DOWN');
  ok(potentialX({ spot: 100, strike: 100, type: 'CE', iv: 20, tEnd, move: null, premium: 1.5 }) === null, 'no expected move → Potential X null');
  ok(potentialBucket(2.1, 0.31, CFG) === '2X' && potentialBucket(2.1, 0.29, CFG) === null, `2X candidate needs prob ≥ ${CFG.multiplier.candidate_2x_min_prob}`);
  ok(potentialBucket(5.5, 0.11, CFG) === '5X' && potentialBucket(5.5, 0.05, CFG) === null, `5X candidate needs prob ≥ ${CFG.multiplier.candidate_5x_min_prob}`);
  ok(potentialBucket(30, 0.001, CFG) === 'LOTTERY' && potentialBucket(30, null, CFG) === 'LOTTERY', `≥ ${CFG.multiplier.lottery_min_x}X → LOTTERY at any probability`);
  ok(M.BUCKET_LABEL.LOTTERY === 'LOTTERY — very low probability', 'the LOTTERY label is the spec\'s words');
  const ps = M.potentialScore([{ key: 'a', value: true }, { key: 'b', value: null }, { key: 'c', value: false }, { key: 'cov', value: true, weight: 2 }]);
  ok(ps.score === 3 && ps.has === 3 && ps.of === 4, 'potential score: +1 per check, writers covering +2, a check without data is "—" not 0');
}

/* ── 6. multiplier milestones ────────────────────────────────────────────────────────────────── */
console.log('iv-oi-ema — multiplier');
{
  const p = [NaN, 2, 1, 1.6, 2.1, 3.2, 5.5, NaN];
  const m = multipleOf(p, 7, CFG.multiplier.milestones);
  ok(m.low === 1 && m.lowI === 2 && m.open === 2 && m.now === 5.5, 'day low 1 (minute 2), open 2, now 5.5');
  near(m.multLow, 5.5, 1e-12, 'multiple from the day low'); near(m.multOpen, 2.75, 1e-12, 'multiple from the open');
  ok(m.hits.map((h) => h.k).join(',') === '1.5,2,3,5', 'milestones 1.5X, 2X, 3X, 5X reached; 10X / 25X not');
  ok(m.hits[0].mins === 1 && m.hits[3].mins === 4 && m.milestone.k === 5, 'time taken = minutes from the low to the first minute at k×');
  ok(multipleOf([NaN, NaN], 1, CFG.multiplier.milestones) === null, 'no price → no row (null), never a 0X row');
  const late = multipleOf([1, 3, 0.5], 2, CFG.multiplier.milestones);
  ok(late.low === 0.5 && late.hits.length === 0, 'a peak BEFORE the day low is not a milestone (measured from the low only)');
}

/* ── 7. the deep-link candle ─────────────────────────────────────────────────────────────────── */
console.log('iv-oi-ema — deep link');
{
  const t0 = Date.parse('2026-10-09T09:15:00+05:30');
  const c = [0, 1, 2, 3].map((i) => ({ t: t0 + i * 300e3 }));
  ok(focusIndex(c, (t0 + 300e3) / 1000, 5) === 1, 'at = the candle\'s open → that candle');
  ok(focusIndex(c, (t0 + 600e3 - 1000) / 1000, 5) === 1, 'at inside the candle → that candle');
  ok(focusIndex(c, (t0 + 600e3) / 1000, 5) === 2, 'at = the next open → the next candle (no off-by-one)');
  ok(focusIndex(c, (t0 - 1) / 1000, 5) === null, 'before the first candle → null (no guess)');
  ok(M.chartLink('SBIN', 5, t0 + 300e3) === `/iv-oi-ema.html?symbol=SBIN&tf=5&at=${(t0 + 300e3) / 1000}`, 'chartLink writes at = epoch SECONDS of the candle open');
  const L = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'links.js'), 'utf8');
  ok(/ivOiEmaUrl:/.test(L), 'links.js owns the page URL (agLinks.ivOiEmaUrl)');
}

/* ── 8. IV context ───────────────────────────────────────────────────────────────────────────── */
{
  const hist = Array.from({ length: 25 }, (_, i) => ({ date: `2026-09-${String(i + 1).padStart(2, '0')}`, iv: 10 + i }));
  const c = ivContext(hist, '2026-10-09', 30, 20);
  ok(c.pctDays === 25 && c.pct === 84 && c.avg7 === 31, 'IV percentile over ≥ 20 stored days; 7D avg of the last 7');
  const s = ivContext(hist.slice(0, 5), '2026-10-09', 30, 20);
  ok(s.pct === null && s.avg7 === null && s.pctDays === 5, 'fewer than pctile_min_days → percentile null ("IV history short"), fewer than 7 → 7D avg null');
  ok(ivContext(hist, '2026-09-10', 30, 5).pctDays === 9, 'only days BEFORE today count (no look-ahead)');
}

/* ── 9. the engine on a fixture day ──────────────────────────────────────────────────────────── */
console.log('iv-oi-ema — engine (fixture)');
const DAY = '2026-10-09', IST = 5.5 * 3600e3;
const at = (hhmm) => Date.parse(`${DAY}T${hhmm}:00+05:30`);
const NOW = at('11:00');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ivoiema-'));
const D = { scanner: path.join(TMP, 'scanner'), stockOptions: path.join(TMP, 'so'), blastMin: path.join(TMP, 'bw'), optCandles: path.join(TMP, 'oc'), chain: path.join(TMP, 'chain'),
  ivHistory: path.join(TMP, 'ivh.jsonl'), alerts: path.join(TMP, 'alerts'), boardMeetings: path.join(TMP, 'bm.json'), master: path.join(TMP, 'master.json') };
for (const d of [D.scanner, path.join(D.scanner, 'iv-history'), path.join(D.scanner, 'warm'), D.stockOptions, D.blastMin, D.optCandles, D.chain, D.alerts]) fs.mkdirSync(d, { recursive: true });
const crossEnd = at('10:55'), crossT = at('10:50');
fs.writeFileSync(path.join(D.scanner, `cards-${DAY}.jsonl`), JSON.stringify({ id: `ABC_5M_${DAY}T10:55:00+05:30_BULL`, symbol: 'ABC', kind: 'equity', tf: 5, barT: crossT, barEnd: crossEnd, close: 100, cross: 'UP', state: 'BLOCKED',
  emaFast: 99.9, emaSlow: 99.8, gates: [{ id: 'crossGap', pass: true, note: '' }, { id: 'slowSlope', pass: true, note: '' }, { id: 'foBan', pass: true }, { id: 'eventDay', pass: true }], beside: { news: { score: 8, dir: 'negative', title: 'x' } } }) + '\n');
fs.writeFileSync(path.join(D.scanner, 'iv-history', `iv-${DAY}.jsonl`), [{ s: 'ABC', at: at('09:20'), iv: 22, ivCe: 22, ivPe: 22 }, { s: 'ABC', at: at('10:58'), iv: 25, ivCe: 25, ivPe: 25 }].map((r) => JSON.stringify(r)).join('\n') + '\n');
fs.writeFileSync(path.join(D.scanner, 'warm', 'ABC.daily.json'), JSON.stringify({ rows: Array.from({ length: 30 }, (_, i) => ({ day: `2026-08-${String(i + 1).padStart(2, '0')}`, high: 110, low: 100, close: 105 })) }));
fs.writeFileSync(D.ivHistory, Array.from({ length: 7 }, (_, i) => JSON.stringify({ date: `2026-10-0${i + 1}`, underlying: 'ABC', atmCeIv: 20, atmPeIv: 20, atmStraddle: 4 })).join('\n') + '\n');
const cols = ['k', 'ceLtp', 'ceOi', 'cePrevOi', 'ceVol', 'ceIv', 'peLtp', 'peOi', 'pePrevOi', 'peVol', 'peIv', 'ceBid', 'ceAsk', 'ceBidQty', 'ceAskQty', 'peBid', 'peAsk', 'peBidQty', 'peAskQty'];
const strikes = [[90, 10.2, 1000, 1000, 1000, 30, 0.2, 9000, 9000, 9000, 30, 10.1, 10.3, 1, 1, 0.19, 0.21, 1, 1], [95, 5.6, 2000, 2000, 2000, 25, 0.8, 8000, 8000, 8000, 25, 5.5, 5.7, 1, 1, 0.78, 0.82, 1, 1],
  [100, 2, 50000, 50000, 900000, 22, 2, 40000, 40000, 900000, 22, 1.98, 2.02, 1, 1, 1.98, 2.02, 1, 1], [105, 0.5, 30000, 30000, 30000, 22, 5.4, 3000, 3000, 3000, 22, 0.49, 0.51, 1, 1, 5.3, 5.5, 1, 1],
  [110, 0.02, 90000, 90000, 9000, 60, 10, 100, 100, 100, 60, 0.01, 0.03, 1, 1, 9.9, 10.1, 1, 1]];
fs.writeFileSync(path.join(D.stockOptions, `${DAY}.jsonl`), JSON.stringify({ v: 1, symbol: 'ABC', at: at('10:40'), day: DAY, ok: true, ind: { spot: { v: 100 }, expiry: { v: '2026-10-27' } }, strikes, strikeCols: cols }) + '\n');
fs.writeFileSync(D.boardMeetings, '[]'); fs.writeFileSync(D.master, '[]');
const snapDir = () => fs.readdirSync(TMP, { recursive: true }).map((f) => { const p = path.join(TMP, String(f)); const s = fs.statSync(p); return s.isFile() ? `${f}:${s.size}:${s.mtimeMs}` : `${f}/`; }).sort().join('|');
const BEFORE = snapDir();

const board = { ok: true, at: new Date(NOW - 20e3).toISOString(), market: { open: true }, rows: [
  { symbol: 'ABC', kind: 'equity', warm: true, ltp: 100, chgPct: 1.2, ageSec: 30, tf: { 5: { side: 'UP', lastCross: 'UP', lastCrossEnd: crossEnd, barsSince: 1, emaFast: 99.95, emaSlow: 99.85, pairs: { '9x21': { eventId: 'ABC_5M_x_BULL' } } }, 15: { side: 'UP' } },
    option: { expiry: '2026-10-27', strike: 100, lot: 1000, ce: { ltp: 2, bid: 1.98, ask: 2.02 }, pe: { ltp: 2, bid: 1.98, ask: 2.02 } } },
  { symbol: 'XYZ', kind: 'equity', warm: true, ltp: null, chgPct: null, ageSec: 900, tf: {}, option: null },
  { symbol: 'NIFTY', kind: 'index', warm: true, ltp: 22000, chgPct: 0.2, ageSec: 10, tf: { 5: { side: 'UP' }, 15: { side: 'UP' } }, option: null },
] };
const last = { ABC: { 5: { last: { atr: 0.5, vwap: 99.5, relVol: 2, close: 100 } }, 15: { last: { atr: 1.2 } } } };
const calls = [];
const fetchStub = async (u) => {
  calls.push(u);
  if (u === '/api/ema-scanner/board') return board;
  const m = u.match(/^\/api\/ema-scanner\/symbol\/(.+)$/);
  if (m) { const s = decodeURIComponent(m[1]); return last[s] ? { ok: true, timeframes: last[s] } : { ok: true, timeframes: {} }; }
  if (u.startsWith('/api/chart/candles')) {
    const c = []; for (let t = at('10:00'); t <= at('11:00'); t += 300e3) c.push([t, 99, 100.5, 98.5, 100]);
    return { ok: true, candles: c, volume: c.map((k) => ({ x: k[0], y: 1000 })), source: 'stub' };
  }
  return { ok: false };
};
const engine = (extra = {}) => new M.IvOiEma({ fetch: fetchStub, now: () => NOW, dirs: D, writingFlow: null, reversal: null, calendar: null, config: CFG, concurrency: 2, ...extra });

(async () => {
  const E = engine();
  const T = await E.table();
  const r = T.rows.find((x) => x.symbol === 'ABC');
  ok(T.ok && T.rows.length === 3 && T.columns.length === 38, 'the table has every board symbol and the spec\'s 38 columns');
  ok(r.dir === 'CALL' && r.ema.valid === true && r.ema.crossTime === '10:55' && r.ema.crossPrice === 100 && r.ema.barsSince === 1, 'EMA cross = the scanner\'s stored event: 10:55, ₹100, 1 bar since, valid');
  ok(r.ema.crossBarT === crossT, 'the cross carries its candle open for the deep link');
  ok(r.iv.now === 25 && r.iv.dOpen === 3 && r.iv.avg7 === 20 && r.iv.rising === true, 'IV now 25, +3 vs open, above the 7-day avg 20 → IV rising');
  ok(r.iv.pct === null && /IV history short \(7\/20/.test(r.iv.history) && r.flags.includes('IV history short'), 'IV %ile with 7 of 20 days → null + "IV history short"');
  const pts = Object.fromEntries(r.score.parts.map((p) => [p.key, p.has ? p.points : null]));
  ok(pts.ema_cross === 3 && pts.confirm_tf === 1 && pts.iv_rising === 2 && pts.volume === 1 && pts.vwap === 1 && pts.market === 1 && pts.rel_strength === 1, 'score parts from the fixture');
  ok(pts.oi_improving === null && pts.option_flow === null && pts.sector === null && pts.writing === null && pts.iv_level === null, 'factors without data are "—" (null), not 0 points');
  ok(r.score.raw === 10 && r.score.shown === 7, 'raw 10/15 → shown 7/10');
  ok(r.news && r.news.against && r.flags.includes('NEWS AGAINST') && r.side === 'WAIT', 'news lane negative on a CALL side → NEWS AGAINST → WAIT');
  ok(r.walls.ce[0].k === 110 && r.walls.pe[0].k === 90, 'OI walls: biggest CE OI above spot (110), biggest PE OI below (90)');
  ok(r.legs.atm.premium === 2 && r.legs.atm.bid === 1.98 && r.legs.otm1.strike === 105 && r.legs.otm1.premium === 0.5, 'ATM from the scanner quote, OTM1 = next strike up for a CALL');
  ok(r.legs.atm.lot === 1000 && /EMA scanner/.test(r.legs.atm.lotSrc) && r.legs.atm.plan.lots === Math.floor(CFG.option_trade.capital_per_trade / 2000), 'lot from the scanner (NSE lot file = Dhan master); lots for capital_per_trade');
  ok(/BS \(r = 0/.test(r.legs.atm.deltaSrc) && r.legs.atm.delta > 0.4 && r.legs.atm.delta < 0.6, 'stock delta = Black-Scholes on the sweep IV, labelled r = 0 (assumption)');
  const g = Object.fromEntries(r.gates.map((x) => [x.id, x]));
  ok(r.gates.length === 10 && r.gates.every((x) => x.status === 'PASS' || x.status === 'FAIL'), 'ten gates, each PASS or FAIL');
  ok(g.optVol.status === 'PASS' && Math.round(g.optVol.contracts) === 900, 'option volume 900,000 units ÷ lot 1,000 = 900 contracts');
  ok(g.window.status === 'PASS' && g.t1400.status === 'PASS' && g.foBan.status === 'PASS' && g.eventDay.status === 'PASS', 'window / 14:00 / ban / event from the clock and the scanner card');
  ok(isFinite(r.expMove.pts) && r.expMove.capped === false && Math.abs(r.expMove.pts - 1.2 * Math.sqrt(17)) < 1e-9, 'expected move = ATR15 1.2 × √17 bars (11:00 → 15:15)');
  ok(r.potential.atm.probLabel.indexOf('approx') === 0 && r.potential.atm.prob === Math.abs(r.legs.atm.delta), 'Prob = |delta|, labelled approx');
  ok(r.potential.atm.measured && r.potential.atm.measured.measured === false, 'no probability table in the fixture → measured: false (no number invented)');
  ok(r.exitPlan === null && r.ivCheck.length === 7, 'exit plan only on CALL / PUT rows; the 7-point IV check has 7 points');
  ok(r.ivCheck[1].value === '4 vs 4 (2026-10-01)' || /vs/.test(r.ivCheck[1].value), 'straddle now vs 7 days ago from iv_history');
  ok(r.ivCheck[4].value === '—', 'a point the data cannot support is "—"');

  /* missing data */
  const x = T.rows.find((y) => y.symbol === 'XYZ');
  ok(x.side === 'WAIT' && x.dir === null && x.iv.now === null && x.legs.atm.premium === null && x.legs.atm.plan.lots === null, 'XYZ (no data): side WAIT, IV null, premium null, lots null — never 0');
  ok(x.gates.filter((y) => y.missing).length >= 4 && x.stale === true && x.flags.includes('STALE'), 'its gates FAIL as "data missing" and the 900-s-old row is STALE');
  const nf = T.rows.find((y) => y.symbol === 'NIFTY');
  ok(nf.tag === '[INDEX]' && nf.flags.includes('[INDEX]') && nf.rsPct === null && nf.nifty.effect === null, 'an index row is tagged [INDEX]; NIFTY has no RS / market factor against itself');

  /* LOTTERY is never sided */
  const L = await E.boardLottery();
  const lot = L.rows.find((y) => y.strike === 110 && y.type === 'CE');
  ok(L.ok && L.title === 'LOTTERY — very low probability' && lot && lot.bucket === 'LOTTERY' && lot.px1 >= CFG.multiplier.lottery_min_x, `the ₹0.02 110 CE reprices to ≥ ${CFG.multiplier.lottery_min_x}X → LOTTERY box`);
  ok(lot.side === 'NO SIDE (LOTTERY)' && lot.probLabel.indexOf('approx') === 0, 'LOTTERY rows carry NO SIDE and the approx probability');
  ok(r.side !== 'CALL' || !r.flags.includes('LOTTERY'), 'a LOTTERY contract never turns its row into CALL / PUT');
  ok(L.rule && /Never given an automatic CALL\/PUT/.test(L.rule), 'the rule is printed on the board');

  /* chart on the exact candle */
  const C = await E.chart('ABC', { tf: 5, at: crossT / 1000 });
  ok(C.ok && C.focus && C.focus.t === crossT && C.focus.cross && C.focus.cross.label === 'EMA 9×21 @ 10:55, ₹100.00', 'deep link at=<cross candle open> opens on that candle with "EMA 9×21 @ 10:55, ₹100.00"');
  ok(C.formingDropped && C.candles[C.candles.length - 1].t === at('10:55'), 'the forming 11:00 candle is not drawn (closed candles only)');
  ok(C.crosses.length === 1 && C.oiWalls.ce.length >= 1 && C.candles.every((k) => 'ema9' in k && 'vwapUp' in k), 'crosses, OI walls, EMA 9/21 and the VWAP bands are in the answer');
  ok(calls.filter((u) => u.startsWith('/api/chart/candles')).length === 1, 'candles are read only when a chart is opened (the table and boards never ask)');

  /* boards */
  const R0 = await E.boardReversal();
  ok(R0.ok === false && R0.pending && /Phase 1E/.test(R0.note), 'REVERSAL without reversal-engine.js → "coming in Phase 1E"');
  const failStats = { backtest: { verdict: { pass: false, pf: 0.574, text: 'PF after costs 0.574 < 1.3 → no live alerts for this family' } }, definitions: { stock: 's', option: 'o', nRule: 'n' }, lineFor: () => null };
  const E2 = engine({ reversal: { getReversalRows: (d) => ({ ok: true, day: d, count: 2, rows: [{ time: '10:30', sym: 'ABC', side: 'PUT' }, { time: '10:35', sym: 'ABC', side: 'WAIT' }] }), getReversalStats: () => failStats } });
  const RV = await E2.boardReversal({ day: DAY });
  ok(RV.ok && RV.rows.length === 2 && RV.day === DAY && E2.reversalStats().ok && !('lineFor' in E2.reversalStats().stats), 'with reversal-engine present its rows and stats are passed through (functions stripped)');
  ok(RV.rows[0].side === 'NO SIDE' && RV.rows[0].engineSide === 'PUT' && RV.rows[1].side === 'WAIT' && /FAILED its walk-forward/.test(RV.rule) && /0\.574/.test(RV.verdictText), 'the family verdict (PF 0.574 < 1.3) is applied: NO SIDE, no live alert — and said on the tab');
  const E2b = engine({ reversal: { getReversalRows: () => ({ ok: true, count: 1, rows: [{ sym: 'ABC', side: 'CALL' }] }), getReversalStats: () => ({ backtest: null }) } });
  ok((await E2b.boardReversal({ day: DAY })).rows[0].side === 'NO SIDE', 'no walk-forward result at all → also NO SIDE (fail closed)');
  const MB = await E.boardMultiplier();
  ok(MB.ok && Array.isArray(MB.rows) && MB.milestones.join() === CFG.multiplier.milestones.join(), 'the multiplier board answers with the config milestones (no minute file in the fixture → no rows, not fake ones)');
  ok(E.boardWriting().ok === false, 'writing board without writing-flow says so');

  /* the mount */
  const routes = {}; const app = { get: (p, ...h) => { routes[p] = h[h.length - 1]; } };
  const mnt = require('../iv-oi-ema.mount.js').mount(app, { engine: E, noTimer: true });
  const call = (p, req) => new Promise((resolve) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve({ code: this.code, j }); } }; Promise.resolve(routes[p]({ params: {}, query: {}, ...req }, res)); });
  for (const p of ['/api/iv-oi-ema/table', '/api/iv-oi-ema/chart/:symbol', '/api/iv-oi-ema/option/:symbol', '/api/iv-oi-ema/boards/:name', '/api/iv-oi-ema/reversal', '/api/iv-oi-ema/reversal/stats', '/api/iv-oi-ema/stream', '/api/iv-oi-ema/status']) ok(typeof routes[p] === 'function', `route ${p}`);
  const tq = await call('/api/iv-oi-ema/table', { query: { type: 'index' } });
  ok(tq.j.rows.length === 1 && tq.j.rows[0].symbol === 'NIFTY', '?type=index filters to [INDEX] rows');
  ok((await call('/api/iv-oi-ema/table', { query: { minScore: '7' } })).j.rows.every((y) => y.score.shown >= 7), '?minScore=7 filters');
  ok((await call('/api/iv-oi-ema/boards/:name', { params: { name: 'nope' } })).code === 400, 'an unknown board → 400');
  ok((await call('/api/iv-oi-ema/chart/:symbol', { params: { symbol: 'ABC' }, query: { tf: '7' } })).code === 400, 'tf other than 3 / 5 / 15 → 400');
  ok((await call('/api/iv-oi-ema/reversal/stats', {})).code === 404, '/reversal/stats → 404 pending while reversal-engine.js is absent');
  const O = await call('/api/iv-oi-ema/option/:symbol', { params: { symbol: 'ABC' } });
  ok(O.code === 200 && O.j.legs.atm.strike === 100 && O.j.ivSeries.length === 2 && O.j.exitPlan, '/option: ATM/OTM1, the IV series and the exit plan');
  /* SSE: the client set empties on close (memory) and a rebuild pushes only changed rows */
  const ev = {}; const sreq = { on: (e, f) => { ev[e] = f; } }; const out = [];
  routes['/api/iv-oi-ema/stream'](sreq, { writeHead() {}, write(s) { out.push(s); } });
  const pushed = await mnt.rebuildAndPush(at('11:00'));
  const again = await mnt.rebuildAndPush(at('11:05'));
  ok(pushed === 3 && again === 0 && out.some((s) => /event: rows/.test(s)), 'the first closed candle pushes 3 changed rows, an unchanged rebuild pushes 0');
  ev.close(); const st = (await call('/api/iv-oi-ema/status', {})).j;
  ok(st.sseClients === 0, 'a closed SSE client is removed (no leak)');
  mnt.stop();

  /* a broken config refuses (fail closed, 503) */
  const bad = path.join(TMP, 'bad-option-system.json');
  fs.writeFileSync(bad, JSON.stringify({ score: { raw_max: 15 } }));
  const prevEnv = process.env.OPTION_SYSTEM_CONFIG; process.env.OPTION_SYSTEM_CONFIG = bad; OC.reset();
  const E3 = engine({ config: undefined });
  const routes3 = {}; require('../iv-oi-ema.mount.js').mount({ get: (p, ...h) => { routes3[p] = h[h.length - 1]; } }, { engine: E3, noTimer: true });
  const r3 = await new Promise((resolve) => { const res = { code: 200, status(c) { this.code = c; return this; }, json(j) { resolve({ code: this.code, j }); } }; routes3['/api/iv-oi-ema/table']({ query: {} }, res); });
  if (prevEnv === undefined) delete process.env.OPTION_SYSTEM_CONFIG; else process.env.OPTION_SYSTEM_CONFIG = prevEnv; OC.reset(); fs.unlinkSync(bad);
  ok(r3.code === 503 && /option-system/.test(r3.j.error), 'an invalid config/option-system.json → 503 with the config error (no fallback number)');

  /* performance: 200 symbols */
  const big = { ...board, rows: Array.from({ length: 200 }, (_, i) => ({ ...board.rows[0], symbol: 'ABC' + i })) };
  const E4 = new M.IvOiEma({ fetch: async (u) => (u === '/api/ema-scanner/board' ? big : fetchStub(u)), now: () => NOW, dirs: D, writingFlow: null, reversal: null, calendar: null, config: CFG });
  const t0 = Date.now(); const TB = await E4.table();
  ok(TB.rows.length === 200 && Date.now() - t0 < 10000, `200 symbols built in ${Date.now() - t0} ms (< 10 s, one candle is 300 s)`);

  /* rollback / read only */
  ok(snapDir() === BEFORE, 'the fixture directory is byte-identical after every call — the module writes nothing');
  const src = fs.readFileSync(path.join(__dirname, '..', 'iv-oi-ema.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'iv-oi-ema.mount.js'), 'utf8');
  ok(!/placeOrder|place-guarded|\.post\(|writeFileSync|appendFileSync|safe-write/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')), 'no order path, no POST route, no file write in the module or its mount');

  /* the page */
  const PUB = path.join(__dirname, '..', 'public');
  const html = fs.readFileSync(path.join(PUB, 'iv-oi-ema.html'), 'utf8'), view = fs.readFileSync(path.join(PUB, 'js', 'iv-oi-ema-view.js'), 'utf8');
  for (const t of ['STOCKS', 'INDEX', 'MULTIPLIER BOARD', 'MISMATCH BOARD', 'WRITING BOARD', 'REVERSAL', 'LOTTERY', 'ALERTS', 'SETTINGS']) ok(html.indexOf('>' + t) >= 0, `tab ${t}`);
  ok(/js\/rail\.js/.test(html) && /js\/fit\.js/.test(html) && (html.match(/<[a-z][^>]*\sdata-fit(?=[\s>=])/gi) || []).length === 1 && /js\/links\.js/.test(html), 'rail, fit (one region) and links.js');
  ok(/h: '\/iv-oi-ema\.html'/.test(fs.readFileSync(path.join(PUB, 'js', 'rail.js'), 'utf8')), 'the rail lists the page');
  ok(/\/css\/app\.css/.test(html) && fs.existsSync(path.join(PUB, 'css', 'app.css')), 'the shared app.css');
  ok(!/<button[^>]*>[^<]*(order|buy|sell)/i.test(html + view) && !/\/api\/(orders?|place|trade|positions\/open)/i.test(view), 'no order button and no order route on the page');
  ok(!/\b(NIFTY|BANKNIFTY|SENSEX)\s*:\s*(20|30|65|75)\b/.test(view), 'no lot table in the page script (THE DASHBOARD RULE)');
  for (const c of M.COLUMNS) ok(view.indexOf("['" + c + "'") >= 0, `main-table column "${c}"`);
  ok(/get\('symbol'\)/.test(view) && /get\('at'\)/.test(view) && /openChart\(/.test(view), 'the page reads ?symbol=&tf=&at= and opens the chart');
  ok(/'EMA 9×21 @ '/.test(fs.readFileSync(path.join(__dirname, '..', 'iv-oi-ema.js'), 'utf8')) || /EMA 9×21 @ \$\{/.test(fs.readFileSync(path.join(__dirname, '..', 'iv-oi-ema.js'), 'utf8')), 'the marker label is "EMA 9×21 @ HH:MM, ₹price"');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { /* gone */ } process.exit(1); });
