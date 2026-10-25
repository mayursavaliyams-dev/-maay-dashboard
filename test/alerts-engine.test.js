'use strict';
/* @test:unit @test:integration — alerts-engine (docs/200): the 24 alert types, the measured
   probability gate (n < 30 → "Prob n/a", no P1 candidate), 15-min dedupe with upgrade
   re-alert, quiet mode, LOTTERY mute, NOT WIRED refusal, and the chart deep link that opens at
   the exact candle. No network: every live input is a fixture. Everything written goes to a
   temp directory. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path'); const zlib = require('zlib');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
// contract names come from the Dhan master (docs/252): a fixture, so the test does not depend on today's master
require('../contract-name.js')._useFiles({ master: require('path').join(__dirname, 'fixtures', 'contract-master.sample.csv') });
const AE = require('../alerts-engine.js');
const prob = require('../alerts-prob.js');
const { AlertsEngine, chartLink, candleOpen, validateConfig, defaultConfig, RULES, RULE } = AE;

console.log('alerts-engine\n');
const D = '2026-10-13';                       // a Tuesday: NIFTY weekly expiry (dte 0)
const EXP = '2026-10-27';                     // the stock monthly expiry
const T = (hh, mm, ss = 20) => Date.parse(`${D}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);
const MIN = (hh, mm) => hh * 60 + mm;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-test-'));

/* ── fixtures on disk ───────────────────────────────────────────────────────────────────── */
const dirs = { optCandles: path.join(tmp, 'opt-candles'), blastMin: path.join(tmp, 'blast-min'), emaCards: path.join(tmp, 'ema'), newsPanel: path.join(tmp, 'news'),
  boardMeetings: path.join(tmp, 'board-meetings.json'), ledgers: [path.join(tmp, 'gb-trades.json')], stockOptions: path.join(tmp, 'stock-options') };
for (const d of [dirs.optCandles, dirs.blastMin, dirs.emaCards, dirs.newsPanel]) fs.mkdirSync(d, { recursive: true });

/* stock minutes: ABC 100 CE (milestone 2 → 6.1, volume burst in the 11:00–11:05 bar), S:ABC flat */
function writeStockMinutes(uptoMin) {
  const keys = ['S:ABC', `ABC|CE|100|${EXP}`, `ABC|PE|100|${EXP}`, `ABC|CE|110|${EXP}`];
  let out = Buffer.alloc(0);
  out = Buffer.concat([out, zlib.gzipSync(JSON.stringify({ keys, o: [100, 3, 3, 1], at: T(9, 15) }) + '\n')]);
  let v = 0;
  for (let m = MIN(9, 15); m <= uptoMin; m++) {
    const i = m - MIN(9, 15);
    const ce = m < MIN(9, 20) ? 3 : m < MIN(9, 25) ? 2 : Math.min(6.1, 2 + (m - MIN(9, 25)) * 0.12);
    v += m >= MIN(11, 0) && m < MIN(11, 5) ? 1000 : 200;           // 1,000/bar normal; 5,000 in the burst bar
    out = Buffer.concat([out, zlib.gzipSync(JSON.stringify({ m, t: T(9, 15) + i * 60e3, p: [100, +ce.toFixed(2), 3, 1], v: [null, v, 500, 100], oi: [null, 9000, 8000, 100] }) + '\n')]);
  }
  fs.writeFileSync(path.join(dirs.blastMin, `${D}.jsonl.gz`), out);
}
/* index minutes: NIFTY 25000 CE rises for two hours then breaks down (trail exit) */
function writeIndexMinutes(uptoMin, dropAt = null) {
  const series = { 'NIFTY|25000|CE': [], 'NIFTY|25000|PE': [] };
  for (let m = MIN(9, 15); m <= uptoMin; m++) {
    const ts = T(9, 15, 0) + (m - MIN(9, 15)) * 60e3;
    let c = 10 + (m - MIN(9, 15)) * 0.05;
    if (dropAt !== null && m >= dropAt) c = c * 0.55;
    series['NIFTY|25000|CE'].push([ts, c, c, c, +c.toFixed(2)]);
    series['NIFTY|25000|PE'].push([ts, 12, 12, 12, 12]);
  }
  fs.writeFileSync(path.join(dirs.optCandles, `${D}.json`), JSON.stringify({ date: D, savedAt: Date.now(), series }));
}
writeStockMinutes(MIN(11, 5)); writeIndexMinutes(MIN(10, 10));

/* ── the engine ─────────────────────────────────────────────────────────────────────────── */
const sentTg = [], sentInbox = [];
let clock = T(10, 0);
function engine(extra = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, 'eng-'));
  return new AlertsEngine({ now: () => clock, dir, configFile: path.join(dir, 'alerts.json'), dirs, noBuild: true,
    telegram: { send: (t, o) => { sentTg.push({ t, o }); return { queued: true }; }, status: () => ({ enabled: true }) },
    inbox: { send: async (x) => { sentInbox.push(x); return { delivered: true }; } },
    lotOf: () => 100, foSymbols: () => ['ABC'], ...extra });
}
function ctxAt(E, t, extra = {}) {
  clock = t; const m = new Date(t + 5.5 * 3600e3); const mi = m.getUTCHours() * 60 + m.getUTCMinutes();
  if (E.day !== D) E._resetDay(D);
  return { t, day: D, m: mi, chains: {}, stock: null, index: null, cards: [], news: [], positions: null, trades: null, ban: null, candles: {}, oiU: null, health: {}, blast: null, ...extra };
}
const fire = (E, ctx) => E.runRules(ctx).map((c) => E.emit(c, ctx.t)).filter(Boolean);
const chain = (t, { spot = 24995, ceOi = 1e6, peOi = 8e5, ceWall = 25000, atmIv = 12, legIv = 20, ltp = 10.5, vol = 1e5 } = {}) => ({
  inst: 'NIFTY', at: t, spot, atm: 25000, rows: [24900, 24950, 25000, 25050, 25100].map((k) => ({
    strike: k,
    ce: { ltp: k === 25000 ? ltp : 1, oi: k === ceWall ? ceOi : 2e5, volume: vol, iv: k === 25000 ? legIv : atmIv },   // only 25000 CE sits in the 5-15 ATM bucket
    pe: { ltp: k === 25000 ? 30 : 1, oi: k === 24900 ? peOi : 1e5, volume: vol, iv: atmIv } })) });
const fired = (list, rule) => list.filter((a) => a.rule === rule);

/* ════ 1. the chart deep link opens at the exact candle ════════════════════════════════════ */
{
  const t = T(10, 7, 31);
  const u = chartLink({ sym: 'NIFTY', type: 'CE', strike: 25000, expiry: D, tf: 5, at: t });
  const q = new URLSearchParams(u.split('?')[1]);
  ok(u.startsWith('/chart-any.html?') && q.get('inst') === 'NIFTY' && q.get('type') === 'CE' && q.get('strike') === '25000' && q.get('expiry') === D, `index option link names the contract: ${u}`);
  ok(q.get('tf') === '5' && Number(q.get('at')) === T(10, 5, 0) / 1000, 'tf=5 and at = the 10:05 candle open (epoch seconds), the candle 10:07:31 belongs to');
  ok(Number(new URLSearchParams(chartLink({ sym: 'NIFTY', tf: 60, at: T(10, 20) }).split('?')[1]).get('at')) === T(10, 15, 0) / 1000, '1-hour candles are anchored at 09:15 like /api/chart/candles (10:20 → the 10:15 bar)');
  ok(Number(new URLSearchParams(chartLink({ sym: 'NIFTY', tf: 15, at: T(9, 29, 59) }).split('?')[1]).get('at')) === T(9, 15, 0) / 1000, '15-min: 09:29:59 is still the 09:15 candle');
  const s = chartLink({ sym: 'abc', type: 'PE', strike: 100, expiry: EXP, tf: 7, at: T(11, 0) });
  ok(/\?q=ABC&/.test(s) && /tf=5/.test(s), 'a stock uses ?q= (links.js convention) and an unsupported tf falls back to 5');
  ok(candleOpen(T(15, 45), 5) === T(15, 25, 0), 'a time after the close maps to the last candle of the session');
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'chart-any.html'), 'utf8');
  ok(/p\.get\('tf'\)/.test(page) && /p\.get\('at'\)/.test(page) && /setMarkers/.test(page) && /setVisibleLogicalRange/.test(page) && /__agChartFocus/.test(page),
    'chart-any.html reads tf and at, marks the candle and scrolls to it');
}

/* ════ 2. settings validation ═════════════════════════════════════════════════════════════ */
{
  ok(validateConfig(defaultConfig()).ok, 'the defaults validate');
  const d = defaultConfig();
  ok(d.muteLottery === true && d.rules.lottery.on === true, 'LOTTERY is muted by default (logged, not delivered)');
  ok(d.rules.oiPriceMismatch.on === true && d.rules.oiPriceMismatch.minStrength === 7, 'rule 7 (OI–price mismatch) is wired and ON by default at strength ≥ 7 (owner spec)');
  ok(validateConfig({ rules: { oiPriceMismatch: { on: true, minStrength: 8 } } }).ok && !validateConfig({ rules: { oiPriceMismatch: { minStrength: 11 } } }).ok && !validateConfig({ rules: { oiPriceMismatch: { minHist: 5 } } }).ok, 'rule 7 can be switched on and edited; strength outside 1…10 and a baseline under 10 samples are refused');
  ok(RULES.every((r) => r.wired !== 'NOT WIRED' || r.reason), 'a NOT WIRED rule (none left today) would still need its reason');
  ok(!validateConfig({ prob: { minN: 10 } }).ok, 'the n ≥ 30 honesty floor cannot be lowered');
  ok(!validateConfig({ rules: { cand2x: { prob: 0.2 } } }).ok, 'the 2X candidate threshold cannot be loosened below 0.30');
  ok(!validateConfig({ quiet: 'yes' }).ok && !validateConfig({ rules: { ivSpike: { points: 'x' } } }).ok, 'wrong types are refused, not coerced');
  const v = validateConfig({ quiet: true, channels: { telegram: false, telegramDigest: false, telegramPriorities: ['P1', 'P3'] }, rules: { milestone: { levels: [3, 2, 5] } } });
  ok(v.ok && v.config.quiet && !('telegram' in v.config.channels) && !('telegramPriorities' in v.config.channels) && v.config.rules.milestone.levels.join() === '2,3,5', 'valid edits are kept (levels sorted); an old file\'s Telegram keys (false) are accepted and dropped');
  const vt = validateConfig({ channels: { telegram: true } }), vd = validateConfig({ channels: { telegramDigest: true } });
  ok(!vt.ok && /TELEGRAM_REMOVED/.test(vt.errors.join()) && !vd.ok && /TELEGRAM_REMOVED/.test(vd.errors.join()), 'Telegram cannot be switched back on: channels.telegram / telegramDigest true → TELEGRAM_REMOVED');
  const E = engine(); const r = E.saveConfig({ ...E.cfg, budgetRs: 30000 });
  ok(r.ok && JSON.parse(fs.readFileSync(E.configFile, 'utf8')).budgetRs === 30000, 'saveConfig writes the validated file (a key config/alerts.json owns)');
  const r2 = E.saveConfig({ ...E.cfg, dedupeMin: 20 });
  ok(!r2.ok && r2.errors.join().includes('dedupeMin is set by config/option-system.json alerts.dedupe_min'), 'a key option-system owns is refused here with where to change it (docs/206 §5)');
  ok(E.cfg.dedupeMin === 15 && !('telegram' in E.cfg.channels) && E.cfg.rules.dayStop.dailyLossRs === 10000 && E.settings().optionSystem.applied.length === 29 && E.settings().ruleCount === RULES.length
    && E.settings().telegram.state === 'REMOVED' && E.settings().optionSystem.held.some((h) => h.key === 'alerts.telegram'),
    'option-system wins: dedupe 15, daily loss ₹10,000 (owner); settings() lists the 29 applied values (Telegram REMOVED, its key held) and the real rule count');
  ok(RULES.length === 41 && RULES.every((x, i) => x.n === i + 1), 'the registry holds the owner\'s 24 alert types in order, then 25-26 (CALL / PUT writing, docs/207), 27-29 (live news diagram, docs/220), 30-34 (early buzz lane, docs/221), 35 (config changed with no log entry, config-guard.js), 36 (Dhan token sources disagree, token-sources.js, docs/240), 37 (PC restarted — resume autopilot, restart-note.js), 38-40 (§8 #6 / #8 / #19, T72 — test/alerts-t72.test.js), 41 (outlook not graded, T164 2026-10-13)');
  ok(d.rules.heavyWriting.on && d.rules.writersCovering.on && RULE.heavyWriting.p === 'P2' && RULE.writersCovering.p === 'P1' && !('minStrength' in d.rules.heavyWriting), 'rules 25 (P2 heavy writing) and 26 (P1 writers covering) are on; their strengths come from config/option-system.json, not from alerts.json');
  ok(RULES.filter((x) => x.wired === 'NOT WIRED').every((x) => x.reason && x.reason.length > 40) && RULES.filter((x) => x.wired === 'PARTIAL').every((x) => x.partial), 'every NOT WIRED rule says why, every PARTIAL rule says what is missing');
}

/* ════ 2b. the daily P2 trade-alert cap (owner order 2026-10-11, docs/202 §Daily P2 trade-alert cap) ════════ */
{
  const { isP2Trade, alertScore, P2_TRADE_RULES, P2_TRADE_NEVER } = AE;
  const d = defaultConfig();
  ok(d.cap.p2TradePerDay === 0 && d.cap.p2OverflowMinScore === 9, 'cap defaults: p2TradePerDay 0 (= no cap), p2OverflowMinScore 9 — the owner\'s 30 lives in config/alerts.json');
  const vc = validateConfig({ cap: { p2TradePerDay: 30, p2OverflowMinScore: 9 } });
  ok(vc.ok && vc.config.cap.p2TradePerDay === 30 && vc.config.cap.p2OverflowMinScore === 9, 'cap {30, 9} validates');
  ok([-1, 1.5, '30', 1001, null].every((x) => !validateConfig({ cap: { p2TradePerDay: x } }).ok) && [0, 11, '9', NaN].every((x) => !validateConfig({ cap: { p2OverflowMinScore: x } }).ok)
    && !validateConfig({ cap: [] }).ok && !validateConfig({ cap: 30 }).ok, 'cap validation refuses negative / fractional / text / > 1000 limits, a score outside 1…10, and a non-object cap');
  ok(alertScore({ fields: { score: '8.5/10' } }) === 8.5 && alertScore({ fields: { score: '7→9/10' } }) === 9 && alertScore({ fields: { score: '7/10 +' } }) === 7
    && alertScore({ fields: { score: '8/10', writing: { strength: 9 } } }) === 9 && alertScore({ fields: {} }) === null && alertScore({ fields: { score: '3/100' } }) === null, 'alertScore: x/10 (last one), writing strength first, none → null');
  ok(P2_TRADE_RULES.every((id) => RULE[id] && RULE[id].p === 'P2') && Object.keys(P2_TRADE_NEVER).every((id) => RULE[id].p === 'P2' && !P2_TRADE_RULES.includes(id))
    && RULES.filter((r) => r.p === 'P2').every((r) => P2_TRADE_RULES.includes(r.id) || P2_TRADE_NEVER[r.id]), 'every P2 rule is listed exactly once: counted (8, incl. T72 reversalTopBottom) or never counted, with a reason (4)');
  ok(isP2Trade({ priority: 'P2', rule: 'newsDiagramScore', fields: { side: 'CALL' } }) && !isP2Trade({ priority: 'P2', rule: 'newsDiagramScore', fields: { side: 'WAIT' } })
    && !isP2Trade({ priority: 'P1', rule: 'newsDiagramScore', fields: { side: 'CALL' } }) && isP2Trade({ priority: 'P2', rule: 'heavyWriting', fields: { side: 'n/a (descriptive)', writing: { strike: 100 } } })
    && !isP2Trade({ priority: 'P2', rule: 'oiPriceMismatch', fields: { side: 'CALL' } }), 'isP2Trade: news counts only with a CALL/PUT side, a P1 news alert never, writing by its strike, mismatch never');

  const E = engine();
  const s = E.saveConfig({ ...E.cfg, cap: { p2TradePerDay: 30, p2OverflowMinScore: 9 } }, { who: 'owner order 2026-10-11', reason: 'alert noise cap' });
  const log = fs.readFileSync(path.join(E.dir, 'config-changes.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const row = log.find((r) => r.key === 'cap.p2TradePerDay');
  ok(s.ok && E.cfg.cap.p2TradePerDay === 30 && row && row.new === 30 && row.who === 'owner order 2026-10-11' && row.reason === 'alert noise cap' && JSON.parse(fs.readFileSync(E.configFile, 'utf8')).cap.p2TradePerDay === 30,
    'the cap is set through the logged settings path: config/alerts.json written, a config-changes.jsonl row with who and reason');
  const s2 = E.saveConfig({ ...E.cfg, cap: { p2TradePerDay: 31, p2OverflowMinScore: 9 } });
  const row2 = fs.readFileSync(path.join(E.dir, 'config-changes.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).pop();
  ok(s2.ok && row2.key === 'cap.p2TradePerDay' && row2.old === 30 && row2.new === 31 && !('who' in row2), 'the row\'s old is what the file held; no who → no who field');
  E.saveConfig({ ...E.cfg, cap: { p2TradePerDay: 30, p2OverflowMinScore: 9 } }, { who: 'test', reason: 'back to 30' });

  sentInbox.length = 0;
  const t0 = T(10, 0);
  const ema = (i, score, extra = {}) => ({ rule: 'emaCross', title: 'EMA 9/21 cross CALL', subject: `S${i}`, tag: 'STOCK', fields: { score: `${score}/10`, side: 'CALL' }, ...extra });
  const out = [];
  for (let i = 0; i < 30; i++) out.push(E.emit(ema(i, 8.5), t0 + i * 1000));
  ok(out.every((a) => a && !a.held && a.p2Trade && a.delivered.length > 0) && E.status().p2TradeCap.deliveredP2Trade === 30 && E.status().p2TradeCap.cappedP2Trade === 0 && sentInbox.length === 30,
    '30 P2 trade alerts (score 8.5) are delivered; status().p2TradeCap.deliveredP2Trade = 30');
  const c31 = E.emit(ema(31, 8, { contract: { sym: 'ABC', type: 'CE', strike: 100, expiry: EXP }, subject: null, price: 3 }), t0 + 40e3);
  ok(c31 && c31.held === 'capped (daily P2 limit 30; score < 9)' && c31.delivered.length === 0 && c31.sound === 'none' && c31.capScore === 8 && sentInbox.length === 30,
    'the 31st with score 8 is held \'capped (daily P2 limit 30; score < 9)\': no inbox, no toast, no sound');
  ok(E.readLog(D).some((a) => a.id === c31.id && a.held === c31.held) && E.feed({ day: D }).rows.some((a) => a.id === c31.id) && E.status().p2TradeCap.cappedP2Trade === 1,
    'the capped alert is in alerts-<day>.jsonl, listed in /feed (held), and counted (cappedP2Trade 1)');
  const sm = E.summary(D);
  const so = sm.rows.find((x) => x.id === c31.id);
  ok(so && so.capped && so.outcome && so.outcome.known && sm.p2TradeCap.cappedP2Trade === 1 && sm.p2TradeCap.deliveredP2Trade === 30 && sm.p2TradeCap.cappedWithOutcome === 1,
    'the capped alert is outcome-measured exactly like a delivered one (summary row capped:true, outcome known); summary.p2TradeCap counts it');
  const c32 = E.emit(ema(32, 9), t0 + 41e3);
  ok(c32 && !c32.held && c32.p2Overflow === true && c32.delivered.length > 0 && E.status().p2TradeCap.deliveredP2Trade === 31 && E.status().p2TradeCap.overflowDelivered === 1,
    'score 9 after the cap is delivered (p2Overflow, overflowDelivered 1)');
  const hw9 = E.emit({ rule: 'heavyWriting', subject: 'XYZ 200 CE', tag: 'STOCK', level: 9, fields: { score: '9/10', side: 'n/a (descriptive)', writing: { strike: 200, type: 'CE', strength: 9 } } }, t0 + 42e3);
  const hw7 = E.emit({ rule: 'heavyWriting', subject: 'XYZ 210 CE', tag: 'STOCK', level: 7, fields: { score: '7/10', side: 'n/a (descriptive)', writing: { strike: 210, type: 'CE', strength: 7 } } }, t0 + 43e3);
  const vb = E.emit({ rule: 'volBurst', title: 'Volume burst', contract: { sym: 'ABC', type: 'PE', strike: 100, expiry: EXP }, price: 3, fields: { premium: 3, side: 'PUT' } }, t0 + 44e3);
  ok(!hw9.held && /^capped/.test(hw7.held) && /^capped/.test(vb.held) && vb.capScore === null, 'heavy writing: strength 9 delivered, 7 capped; a volume burst (no 1-10 score) cannot pass the overflow gate');
  const mm = E.emit({ rule: 'oiPriceMismatch', subject: 'ABC T3', tag: 'STOCK', level: 7, fields: { score: '7/10', side: 'n/a (descriptive)' } }, t0 + 45e3);
  const iv = E.emit({ rule: 'ivSpike', title: 'IV spike', subject: 'NIFTY', tag: 'INDEX', fields: {} }, t0 + 46e3);
  const nw = E.emit({ rule: 'newsDiagramScore', subject: 'QQQ', tag: 'STOCK', fields: { score: '8/10', side: 'WAIT' } }, t0 + 47e3);
  ok([mm, iv, nw].every((a) => a && !a.held && !a.p2Trade && a.delivered.length > 0), 'P2 alerts that are not trade alerts (mismatch, IV spike, news with side WAIT) are delivered and not counted');
  const p1 = E.emit({ rule: 'milestone', level: 2, title: '2X from day low', contract: { sym: 'ABC', type: 'CE', strike: 110, expiry: EXP }, price: 1, fields: { side: 'CALL' } }, t0 + 48e3);
  const nP1 = E.emit({ rule: 'newsDiagramScore', priority: 'P1', subject: 'RRR', tag: 'STOCK', fields: { score: '8/10', side: 'CALL' } }, t0 + 49e3);
  const p3 = E.emit({ rule: 'posPremium', title: '+40% book half', contract: { sym: 'ABC', type: 'CE', strike: 120, expiry: EXP }, price: 2, fields: { side: 'LONG (paper)' } }, t0 + 50e3);
  const p5c = E.emit({ rule: 'dataHealth', title: 'stale', subject: 'feed X', critical: true }, t0 + 51e3);
  const p5 = E.emit({ rule: 'rateLimit', title: 'refusals', subject: 'lane Y' }, t0 + 52e3);
  ok([p1, nP1, p3, p5c].every((a) => a && !a.held && !a.p2Trade && a.delivered.length > 0) && p5.held === 'silent (log + summary)' && !p5.p2Trade,
    'P1 (milestone, raw-filing news), P3 and critical P5 are delivered after the cap; a non-critical P5 stays silent as before — none is counted');
  const before = E.status().p2TradeCap;
  const E2 = new AlertsEngine({ now: () => clock, dir: E.dir, configFile: E.configFile, dirs, noBuild: true, telegram: { send: () => ({ queued: true }), status: () => ({}) }, inbox: { send: async () => ({}) }, lotOf: () => 100 });
  E2._resetDay(D);
  const after = E2.status().p2TradeCap;
  ok(after.limit === 30 && after.deliveredP2Trade === before.deliveredP2Trade && after.cappedP2Trade === before.cappedP2Trade && after.overflowDelivered === 2 && /^capped/.test(E2.emit(ema(99, 8), t0 + 60e3).held),
    `a restart keeps the day's count (rebuilt from the log: ${after.deliveredP2Trade} delivered, ${after.cappedP2Trade} capped) and the cap still holds`);
  const next = Date.parse('2026-10-14T10:00:20+05:30');
  const n1 = E2.emit(ema(100, 8), next);
  ok(n1 && !n1.held && n1.day === '2026-10-14' && E2.status().p2TradeCap.day === '2026-10-14' && E2.status().p2TradeCap.deliveredP2Trade === 1 && E2.status().p2TradeCap.cappedP2Trade === 0,
    'day roll-over (IST): the next day starts at 0 — its first score-8 trade alert is delivered');
  const Eq = engine(); Eq.cfg.cap = { p2TradePerDay: 1, p2OverflowMinScore: 9 }; Eq.cfg.quiet = true;   // quiet is option-system owned: set in memory
  const q1 = Eq.emit(ema(1, 8), t0); Eq.cfg.quiet = false; const q2 = Eq.emit(ema(2, 8), t0 + 1000); const q3 = Eq.emit(ema(3, 8), t0 + 2000);
  ok(/^quiet/.test(q1.held) && !q2.held && /^capped \(daily P2 limit 1;/.test(q3.held), 'an alert held for another reason (quiet mode) does not use the day\'s budget');
}

/* ════ 3. the measured probability gate ═══════════════════════════════════════════════════ */
function tableFor(E, ctx, cell) {
  const c = E.contracts(ctx).find((x) => x.sym === 'NIFTY' && x.type === 'CE' && x.strike === 25000);
  const key = prob.bucketOf(E._features(c, ctx));
  return { key, table: { builtAt: new Date().toISOString(), window: { INDEX: { from: '2026-09-15', to: '2026-10-08', sessions: 18 }, STOCK: { from: '2026-10-05', to: '2026-10-08', sessions: 3 }, indexFrom: '2026-09-15' }, cases: {}, cells: { [key]: cell } } };
}
const cell = (n, h2, h5, h25 = 0, clusters = 12) => ({ n, days: 9, clusters, endAvg: 0.4, hits: { 1.5: h2, 2: h2, 3: h5, 5: h5, 10: h25, 25: h25 } });
{
  const E = engine();
  const ctx = ctxAt(E, T(10, 0), { chains: { NIFTY: chain(T(10, 0)) } });
  const { key, table } = tableFor(E, ctx, cell(29, 20, 1));
  ok(/^INDEX\|5-15\|09:15-10:30\|0\|/.test(key), `the live contract lands in its bucket: ${key}`);
  E.table = table;
  let a = fired(fire(E, ctx), 'cand2x');
  ok(a.length === 0, 'n = 29 (< 30): the 2X candidate does NOT fire even at P = 0.69');
  ok(E.unmeasuredView().some((u) => u.bucket === key && /n=29/.test(u.reason)), 'and the contract is recorded as unmeasured, with its n');
  const lk = prob.lookup(table, E._features(E.contracts(ctx).find((x) => x.strike === 25000 && x.type === 'CE'), ctx));
  ok(!lk.measured && /Prob n\/a \(n=29/.test(AE.formatMessage({ priority: 'P1', tag: 'INDEX', title: 't', contract: { sym: 'NIFTY' }, fields: { prob: lk, probK: 2 } })), 'the message says "Prob n/a (n=29)"');
  E.table.cells[key] = cell(40, 14, 1, 0, 3);
  ok(fired(fire(E, ctxAt(E, T(10, 1), { chains: { NIFTY: chain(T(10, 1)) } })), 'cand2x').length === 0, 'n = 40 but only 3 underlying-days (< 5): still unmeasured');
}

/* ════ 4. 2X → 5X upgrade re-alerts inside 15 min; then nothing repeats ═══════════════════ */
{
  const E = engine();
  const ctx = ctxAt(E, T(10, 0), { chains: { NIFTY: chain(T(10, 0)) } });
  const { key, table } = tableFor(E, ctx, cell(40, 14, 2));        // P2 0.35, P5 0.05
  E.table = table;
  const a1 = fired(fire(E, ctx), 'cand2x');
  ok(a1.length === 1 && a1[0].priority === 'P1' && a1[0].tag === 'INDEX', '2X candidate fires: P1, tagged [INDEX]');
  const txt = a1[0].text;
  ok(/^\[P1\]\[INDEX\] NIFTY 13 OCT 2026 CE 25000\.00 — 2X candidate/.test(txt), 'message line 1 in the owner\'s format (contract name = Dhan/TradingView search form, docs/252)');
  ok(/Premium ₹10\.50 \| Potential \d+X \| Prob 0\.35 \(n=40, 9 sessions\) \| Score n\/a \| Side CALL/.test(txt), 'line 2: premium, potential, measured prob with n and sessions, side');
  ok(/Lots for ₹25,000: 36 \| Zero risk ₹24,570/.test(txt) && /Chart: http:\/\/localhost:3000\/chart-any\.html\?inst=NIFTY&type=CE&strike=25000/.test(txt), 'line 3: lots for the budget, the amount at risk, the chart link');
  ok(/[઀-૿]/.test(txt.split('\n')[3]), 'the explanation line is Gujarati');
  /* was "delivered to Telegram (stub)": since 2026-10-09 config/option-system.json alerts.telegram = false (owner) wins,
     so the inbox is the delivery channel and the Telegram stub must stay silent */
  ok(sentInbox.some((x) => x.body === txt) && !sentTg.some((x) => x.t === txt), 'delivered to the inbox; not to Telegram (option-system alerts.telegram = false)');
  ok(fired(fire(E, ctxAt(E, T(10, 2), { chains: { NIFTY: chain(T(10, 2)) } })), 'cand2x').length === 0, 'the same 2X candidate does not repeat');
  E.table.cells[key] = cell(40, 14, 5);                           // P5 0.125 → 5X
  const a2 = fired(fire(E, ctxAt(E, T(10, 5), { chains: { NIFTY: chain(T(10, 5)) } })), 'cand5x');
  ok(a2.length === 1 && a2[0].upgrade === true && /UPGRADE/.test(a2[0].text), '5 minutes later the 5X candidate RE-ALERTS as an upgrade');
  ok(fired(fire(E, ctxAt(E, T(10, 7), { chains: { NIFTY: chain(T(10, 7)) } })), 'cand5x').length === 0, 'and does not repeat itself');
}

/* ════ 5. dedupe (same type + contract, 15 min) and quiet mode ════════════════════════════ */
{
  const E = engine();
  ctxAt(E, T(11, 0));
  const c = { rule: 'ivSpike', subject: 'NIFTY', tag: 'INDEX', title: 'IV spike', fields: { iv: '12 → 15' } };
  ok(!!E.emit(c, T(11, 0)), 'first IV spike fires');
  ok(E.emit(c, T(11, 10)) === null, 'the same type + subject 10 min later is suppressed');
  ok(!!E.emit(c, T(11, 16)), '16 min later it may fire again');
  E.cfg.quiet = true; const before = sentInbox.length;   // counted on the inbox: Telegram is off (option-system alerts.telegram)
  const q2 = E.emit({ ...c, subject: 'BANKNIFTY' }, T(11, 20));
  ok(q2 && /quiet/.test(q2.held) && q2.sound === 'none' && sentInbox.length === before, 'quiet mode: a P2 alert is logged, not delivered, no sound');
  const q1 = E.emit({ rule: 'milestone', contract: { sym: 'ABC', type: 'CE', strike: 100, expiry: EXP }, level: 3, title: '3X from day low', fields: {} }, T(11, 21));
  ok(q1 && !q1.held && q1.sound === 'loud' && sentInbox.length === before + 1, 'quiet mode: P1 is still delivered, loud');
  E.cfg.quiet = false;
  const lot = E.emit({ rule: 'lottery', contract: { sym: 'NIFTY', type: 'PE', strike: 24000, expiry: D }, level: 3, title: '25X LOTTERY', fields: { side: 'PUT' } }, T(11, 22));
  ok(lot && /muted/.test(lot.held) && lot.fields.side === 'LOTTERY (no side)', 'LOTTERY: logged as muted, and never carries a CALL/PUT side');
  const mm1 = E.emit({ rule: 'oiPriceMismatch', subject: 'ABC T1', level: 7, fields: {} }, T(11, 23));
  ok(!!mm1 && mm1.priority === 'P2' && E.emit({ rule: 'oiPriceMismatch', subject: 'ABC T1', level: 7, fields: {} }, T(11, 30)) === null && !!E.emit({ rule: 'oiPriceMismatch', subject: 'ABC T2', level: 7, fields: {} }, T(11, 30)), 'rule 7 alerts are P2 and deduped per symbol + type for 15 min (another type of the same symbol still fires)');
  const log = E.readLog(D);
  ok(log.length === E.alerts.length && log.every((a) => a.id && a.priority && a.tag), `every alert is persisted to alerts-${D}.jsonl (${log.length})`);
  const E2 = engine({ dir: E.dir, configFile: E.configFile }); E2._resetDay(D);
  ok(E2.emit(c, T(11, 25)) === null, 'after a restart the 15-min dedupe is restored from the log');
}

/* ════ 6. every wired alert type fires once on a fixture ══════════════════════════════════ */
const firedRules = new Set();
const note = (list) => { for (const a of list) firedRules.add(a.rule); return list; };
{
  // 1, 2, 12 — candidates and lottery (one contract, three buckets of evidence)
  const E = engine();
  const ctx = ctxAt(E, T(10, 0), { chains: { NIFTY: chain(T(10, 0)) } });
  const { table } = tableFor(E, ctx, cell(40, 14, 5, 1));
  E.table = table;
  const L = note(fire(E, ctx));
  ok(fired(L, 'cand5x').length === 1 && fired(L, 'lottery').length === 1, 'rule 2 (5X candidate) and rule 12 (25X LOTTERY, muted) fire');
  ok(fired(note(fire(engine({ probTable: tableFor(E, ctx, cell(40, 14, 2)).table }), ctx)), 'cand2x').length === 1, 'rule 1 (2X candidate) fires');
}
{
  // 3 milestone + 9 volume burst — stock minute record
  const E = engine();
  const ctx = ctxAt(E, T(11, 5));
  ctx.stock = E.readStockMinutes(D);
  ok(ctx.stock.c.size === 4 && ctx.stock.lastM === MIN(11, 5), 'the gzip minute record is read incrementally (4 keys, last minute 11:05)');
  const L = note(fire(E, ctx));
  const ms = fired(L, 'milestone');
  ok(ms.length === 1 && /3X from day low/.test(ms[0].title) && /Day low ₹2\.00 at 09:20/.test(ms[0].text) && /in \d+ min/.test(ms[0].text), `rule 3: milestone 3X from the day low with the minutes taken (${ms[0] && ms[0].title})`);
  const vb = fired(L, 'volBurst');
  ok(vb.length === 1 && /5-min volume 5000 = 5\.0×/.test(vb[0].text) && /at=/.test(vb[0].chart), 'rule 9: the 11:00–11:05 bar traded 5× its 20-bar average');
  writeStockMinutes(MIN(11, 7));
  const S2 = E.readStockMinutes(D);
  ok(S2.lastM === MIN(11, 7), 'appended minutes are picked up from the byte offset');
}
{
  // 4 OI wall squeeze, 8 IV spike, 10 wall shift — index chain history
  const E = engine();
  const c5 = { ok: true, candles: Array.from({ length: 40 }, (_, i) => { const t = T(9, 15, 0) + i * 5 * 60e3 - 86400e3; return [t, 25000, 25020, 24980, 25000]; }) };
  fire(E, ctxAt(E, T(9, 45), { chains: { NIFTY: chain(T(9, 45), { ceOi: 1e6, atmIv: 12, legIv: 12 }) }, candles: { tf5: { NIFTY: c5 } } }));
  fire(E, ctxAt(E, T(9, 59), { chains: { NIFTY: chain(T(9, 59), { ceOi: 1.4e6, ceWall: 25100, atmIv: 13, legIv: 13 }) }, candles: { tf5: { NIFTY: c5 } } }));
  const L = note(fire(E, ctxAt(E, T(10, 0), { chains: { NIFTY: chain(T(10, 0), { spot: 25090, ceOi: 1.3e6, ceWall: 25100, atmIv: 15.5, legIv: 15.5 }) }, candles: { tf5: { NIFTY: c5 } } })));
  ok(fired(L, 'ivSpike').length === 1 && /12\.0 → 15\.5/.test(fired(L, 'ivSpike')[0].text), 'rule 8: ATM IV +3.5 points in 15 min');
  ok(fired(L, 'oiWallShift').length === 1 && /CE 25000 → 25100/.test(fired(L, 'oiWallShift')[0].text), 'rule 10: the CE wall moved two strikes (step 50) and held for two polls');
  const E2 = engine();
  fire(E2, ctxAt(E2, T(9, 45), { chains: { NIFTY: chain(T(9, 45), { ceOi: 1e6 }) }, candles: { tf5: { NIFTY: c5 } } }));
  const L2 = note(fire(E2, ctxAt(E2, T(10, 0), { chains: { NIFTY: chain(T(10, 0), { spot: 24990, ceOi: 9e5 }) }, candles: { tf5: { NIFTY: c5 } } })));
  ok(fired(L2, 'oiWallSqueeze').length === 1 && /unwinding −10\.0%/.test(fired(L2, 'oiWallSqueeze')[0].text), 'rule 4: spot 10 pts from the 25000 CE wall (ATR 40) while its OI fell 10%');
}
{
  // 7 OI–price mismatch — two index chain polls 15 min apart against a fixture baseline
  const E = engine();
  const mmChain = (t, spot, ceMul) => ({ inst: 'NIFTY', at: t, spot, atm: 25000, rows: Array.from({ length: 13 }, (_, i) => 24800 + i * 50).map((k) => ({ strike: k, ce: { ltp: 5, oi: k >= 25000 ? 1e5 * ceMul : 1e5, volume: 10 }, pe: { ltp: 5, oi: 1e5, volume: 10 } })) });
  const S0 = { dP: 0.05, dCEz: 1, dPEz: 1, dOI: 0.5, dPCR: 0.005, dMP: 0, dCEW: 0, dPEW: 0 };
  for (let i = 0; i < 30; i++) for (const [m, s] of Object.entries(S0)) E.mm.addSample('chain', 'NIFTY', m, T(9, 0) - (30 - i) * 15 * 60e3, i % 2 ? s : -s);
  fire(E, ctxAt(E, T(10, 0), { chains: { NIFTY: mmChain(T(10, 0), 24990, 1) } }));
  const L = note(fire(E, ctxAt(E, T(10, 15), { chains: { NIFTY: mmChain(T(10, 15), 25115, 1.2) } })));
  const mm = fired(L, 'oiPriceMismatch');
  ok(mm.some((a) => a.title === 'T1 CALL writing into a rally — strength 10/10 [unmeasured]' && a.tag === 'INDEX' && a.text.includes('Window 15 min 10:00→10:15')), `rule 7: price +0.5% with CALL OI above spot +20% in 15 min → T1, strength 10, unmeasured (${mm.map((a) => a.title).join('; ')})`);
  ok(mm.every((a) => a.fields.side === 'n/a (descriptive)' && /DESCRIPTIVE/.test(a.text) && /[઀-૿]/.test(a.gu)), 'rule 7 alerts carry no CALL/PUT side, say DESCRIPTIVE, and explain in Gujarati');
  ok(fs.readFileSync(path.join(E.dir, `mismatch-outcomes-${D}.jsonl`), 'utf8').split(/\r?\n/).filter(Boolean).filter((l) => JSON.parse(l).kind === 'alert').length === mm.length, 'every rule-7 detection is logged to mismatch-outcomes-<day>.jsonl for the forward scorecard');
}
{
  // 25 heavy writing, 26 writers covering — NIFTY chain polls 09:15 → 10:39 into the engine's writing-flow
  const E = engine();
  const ks = [24800, 24850, 24900, 24950, 25000, 25050, 25100, 25150, 25200];
  const poll = (m) => {
    const i = m - MIN(9, 15), jump = m >= MIN(10, 36) ? 1 : 0;            // the 10:35–10:40 candle carries the move
    const spot = 25000 + (m % 2 ? 15 : -15);                               // ±15 every minute → ATR ≈ 30-40
    return { inst: 'NIFTY', at: T(Math.floor(m / 60), m % 60), spot, atm: 25000, rows: ks.map((k) => {
      let ceOi = 1e6 + 1300 * i, peOi = 1e6 + 1300 * i, ceLtp = 50, peLtp = 50;   // 100 contracts (lot 65) per 5 min: under the 2% floor
      if (k === 25100 && jump) { ceOi += 52000; ceLtp = 46; }                      // +800 contracts, premium −8%: CALL writing, 8× its usual
      if (k === 25000 && jump) { ceOi -= 52000; ceLtp = 56; }                      // −800 contracts, premium +12% at the money: CALL writers covering
      return { strike: k, ce: { ltp: ceLtp, oi: ceOi, volume: 10 }, pe: { ltp: peLtp, oi: peOi, volume: 10 } };
    }) };
  };
  for (let m = MIN(9, 15); m < MIN(10, 40); m++) E.wf.ingestChain('NIFTY', poll(m));
  const L = note(fire(E, ctxAt(E, T(10, 40), { chains: { NIFTY: poll(MIN(10, 40)) } })));
  const hw = fired(L, 'heavyWriting'), wc = fired(L, 'writersCovering');
  ok(hw.length === 1 && hw[0].title === 'Heavy CALL writing at 25100 — strength 10/10 [unmeasured]' && hw[0].priority === 'P2' && hw[0].tag === 'INDEX', `rule 25: CE 25100 OI +800 contracts with the premium down on the 10:35–10:40 candle → P2 heavy CALL writing (${hw.map((a) => a.title).join('; ')})`);
  ok(wc.length === 1 && /^CALL writers covering near spot 25000/.test(wc[0].title) && wc[0].priority === 'P1' && /ATR from spot/.test(wc[0].text), `rule 26: CE 25000 OI −800 with the premium up, 15 pts from spot → P1 writers covering (${wc.map((a) => a.title).join('; ')})`);
  ok([...hw, ...wc].every((a) => a.fields.side === 'n/a (descriptive)' && /DESCRIPTIVE — estimated from OI \+ premium/.test(a.text) && /overlays=writing/.test(a.chart) && /[઀-૿]/.test(a.gu)), 'both are descriptive, carry no side, link to the chart with the writing overlays, explain in Gujarati');
  const outs = fs.readFileSync(path.join(E.dir, 'writing-flow', `outcomes-${D}.jsonl`), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  ok(outs.filter((r) => r.kind === 'alert').length === 2 && outs.find((r) => r.cls === 'CW').expect === -1 && outs.find((r) => r.cls === 'CSC').expect === 1, 'each detection is logged for the forward outcome scorecard (CW expects down, CSC up)');
  ok(E.status().writingFlow && E.status().writingFlow.indexSymbols.includes('NIFTY'), 'status() reports the writing-flow state');
}
{
  // 5 silent build-up — NSE OI spurts
  const E = engine();
  const U = (oi, px, at) => ({ ok: true, at, map: new Map([['ABC', { symbol: 'ABC', latestOI: oi, underlyingValue: px }]]) });
  fire(E, ctxAt(E, T(10, 0), { oiU: U(1000, 100, 'a') }));
  const L = note(fire(E, ctxAt(E, T(10, 16), { oiU: U(1050, 100.1, 'b') })));
  ok(fired(L, 'silentBuildup').length === 1 && /OI \+5\.0%/.test(fired(L, 'silentBuildup')[0].text) && fired(L, 'silentBuildup')[0].tag === 'STOCK', 'rule 5: OI +5% in 16 min with the price flat, tagged [STOCK]');
}
{
  // 6 EMA cards — read from the scanner's jsonl, defensively
  const E = engine();
  const barT = T(10, 0, 0), card = (o) => JSON.stringify({ symbol: 'ABC', kind: 'equity', tf: 5, day: D, barT, barEnd: barT + 5 * 60e3, close: 101, cross: 'UP', leg: 'CE', state: 'ELIGIBLE', blockedBy: [], score: 85, pick: { strike: 100, expiry: EXP, lot: 100, ltp: 3.2 }, ...o });
  fs.writeFileSync(path.join(dirs.emaCards, `cards-${D}.jsonl`), [card({}), card({ symbol: 'LOW', score: 70 }), card({ symbol: 'BLK', state: 'BLOCKED', blockedBy: ['foBan'] }), card({ symbol: 'OLD', replay: true }), '{broken json', ''].join('\n'));
  const R = E.readJsonlTail(path.join(dirs.emaCards, `cards-${D}.jsonl`), '_cardsOff');
  const L = note(fire(E, ctxAt(E, T(10, 6), { cards: R.rows })));
  const em = fired(L, 'emaCross');
  ok(em.length === 1 && em[0].contract.sym === 'ABC' && /8\.5\/10/.test(em[0].text) && em[0].priority === 'P2', 'rule 6: only the ELIGIBLE, unblocked, fresh, score-85 card fires (as 8.5/10); score 70, blocked, replayed and broken lines do not');
  ok(new URLSearchParams(em[0].chart.split('?')[1]).get('at') === String(barT / 1000), 'and its chart link opens at the crossing bar');
}
{
  // 11 squeeze breakout, 21 index trend — candles
  const E = engine();
  const bars = []; let t0 = T(9, 15, 0) - 2 * 86400e3;
  for (let i = 0; i < 130; i++) { const c = i < 100 ? 25000 + (i % 2 ? 40 : -40) : 25000 + (i % 2 ? 1 : -1); bars.push([t0 + i * 5 * 60e3, c, c + 2, c - 2, c]); }
  const lastT = T(9, 55, 0); bars.push([lastT, 25000, 25060, 25000, 25050]);
  const tf15 = { ok: true, ema9: [[T(9, 30, 0), 24990], [T(9, 45, 0), 25010], [T(10, 0, 0), 25020]], ema21: [[T(9, 30, 0), 25000], [T(9, 45, 0), 25000], [T(10, 0, 0), 25000]] };
  // T156 (15:3x): a 5-min bar is final only ≥ 90 s after its close → read at 10:02 (was 10:01 = 60 s after the 10:00 close)
  const L = note(fire(E, ctxAt(E, T(10, 2), { candles: { tf5: { NIFTY: { ok: true, candles: bars } }, tf15: { NIFTY: tf15 } } })));
  const sq = fired(L, 'squeezeBreakout');
  ok(sq.length === 1 && /UP/.test(sq[0].title) && new URLSearchParams(sq[0].chart.split('?')[1]).get('at') === String(lastT / 1000), 'rule 11: a tight band, then a 5-min close above it — linked to that candle');
  const tr = fired(L, 'indexTrend');
  ok(tr.length === 1 && /trend UP/.test(tr[0].title) && /tf=15/.test(tr[0].chart), 'rule 21: 15-min EMA9 crossed above EMA21 on the last CLOSED bar (the 10:00 bar is still open)');
}
{
  // 13, 14, 15, 16 — an open paper position on NIFTY 25000 CE
  const pos = (entry) => ({ ok: true, positions: [{ engine: 'test-engine', inst: 'NIFTY', structure: 'LONG_OPTION', legs: [{ side: 'BUY_CE', type: 'CE', strike: 25000, px: entry, ltp: null }], entryAt: `${D}T04:00:00Z` }] });
  const E = engine();
  writeIndexMinutes(MIN(11, 5));
  let ctx = ctxAt(E, T(11, 5), { chains: { NIFTY: chain(T(11, 5), { ltp: 14.5, legIv: 20 }) }, positions: pos(10) });
  ctx.index = E.readIndexMinutes(D);
  let L = note(fire(E, ctx));
  ok(fired(L, 'posPremium').length === 1 && /book 50%/.test(fired(L, 'posPremium')[0].title) && fired(L, 'posPremium')[0].priority === 'P3' && fired(L, 'posPremium')[0].sound === 'beep', 'rule 13: +45% → "book 50%", P3 with a short beep');
  writeIndexMinutes(MIN(11, 10), MIN(11, 5));
  ctx = ctxAt(E, T(11, 10), { chains: { NIFTY: chain(T(11, 10), { ltp: 6.9, legIv: 16 }) }, positions: pos(10) });
  ctx.index = E.readIndexMinutes(D);
  L = note(fire(E, ctx));
  ok(fired(L, 'posPremium').some((a) => /SL -30%/.test(a.title)), 'rule 13: −31% → SL (an upgrade of the earlier +45% alert, so it is not held back by the 15-min dedupe)');
  ok(fired(L, 'trailExit').length === 1 && /EMA21|Supertrend/.test(fired(L, 'trailExit')[0].title), 'rule 14: the 5-min close fell through EMA21 of the leg\'s premium');
  ok(fired(L, 'ivCrush').length === 1 && /20\.0 → 16\.0/.test(fired(L, 'ivCrush')[0].text), 'rule 15: leg IV 20 → 16 while held');
  L = note(fire(E, ctxAt(E, T(15, 0), { positions: pos(10) })));
  ok(fired(L, 'eodReminder').length === 1 && /15:00 reminder/.test(fired(L, 'eodReminder')[0].title), 'rule 16: 15:00 reminder with a position open');
  L = note(fire(E, ctxAt(E, T(15, 15), { positions: pos(10) })));
  ok(fired(L, 'eodReminder').length === 1 && /15:15 square-off/.test(fired(L, 'eodReminder')[0].title), 'rule 16: 15:15 square-off');
  ok(fired(fire(E, ctxAt(E, T(15, 16), { positions: pos(10) })), 'eodReminder').length === 0, 'each once a day');
}
{
  // 17 day stop — the ledgers. The limit is the owner's risk.max_daily_loss_rs ₹10,000 (option-system, was ₹3,000):
  // today's two losses were −1,800 / −1,500 (−₹3,300) and are now −6,000 / −5,000 (−₹11,000) so the limit is still crossed
  fs.writeFileSync(dirs.ledgers[0], JSON.stringify([{ date: D, inst: 'NIFTY', pnl: -6000, closeMins: 600 }, { date: D, inst: 'NIFTY', pnl: -5000, closeMins: 640 }, { date: '2026-10-12', inst: 'NIFTY', pnl: -9000 }]));
  const E = engine();
  const L = note(fire(E, ctxAt(E, T(11, 0), { trades: E.readTrades(D) })));
  ok(fired(L, 'dayStop').length === 2, 'rule 17: today −₹11,000 ≥ the ₹10,000 limit, and 2 consecutive losses (yesterday\'s loss not counted)');
  fs.writeFileSync(dirs.ledgers[0], JSON.stringify([{ date: D, inst: 'NIFTY', pnl: -1800, closeMins: 600 }, { date: D, inst: 'NIFTY', pnl: 500, closeMins: 640 }]));
  const E2 = engine();
  ok(fired(note(fire(E2, ctxAt(E2, T(11, 0), { trades: E2.readTrades(D) }))), 'dayStop').length === 0, 'rule 17: −₹1,300 net is under the ₹10,000 limit and no 2 consecutive losses → no stop');
}
{
  // 18 news, 19 events, 20 ban, 22 expiry — the morning
  fs.writeFileSync(path.join(dirs.newsPanel, `${D}.jsonl`), [JSON.stringify({ id: 'n1', at: T(8, 50), title: 'ABC wins order', symbols: ['ABC'], score: 8, sign: '+', side: 'CALL', srcName: 'NSE' }), JSON.stringify({ id: 'n2', title: 'small', score: 4 })].join('\n') + '\n');
  fs.writeFileSync(dirs.boardMeetings, JSON.stringify([{ sym: 'ABC', meetingDate: '2026-10-14', purpose: 'Financial Results', isResults: true }, { sym: 'NOTFO', meetingDate: '2026-10-14', isResults: true }, { sym: 'ABC', meetingDate: '2026-11-30', isResults: true }]));
  const E = engine({ banList: async () => ({ ok: true, tradeDate: '13-OCT-2026', symbols: ['XYZ'], entered: ['XYZ'], exited: [] }), fetch: async () => { throw new Error('no live API in tests'); } });
  clock = T(9, 0);
  E.tick(T(9, 0)).then((L) => {
    note(L);
    ok(fired(L, 'news').length === 1 && fired(L, 'news')[0].priority === 'P4' && /silent/.test(fired(L, 'news')[0].held), 'rule 18: the score-8 news row is logged silently (P4); the score-4 row is not');
    ok(fired(L, 'events').length === 1 && fired(L, 'events')[0].subject === 'ABC', 'rule 19: ABC results tomorrow (F&O only; the November meeting is outside 3 days)');
    ok(fired(L, 'banList').length === 1 && /XYZ/.test(fired(L, 'banList')[0].text), 'rule 20: XYZ entered the ban list');
    ok(fired(L, 'expiryDay').some((a) => a.subject === 'NIFTY'), 'rule 22: 13-Oct is NIFTY expiry day');
    ok(L.some((a) => a.rule === 'digest') && E.alerts.find((a) => a.rule === 'digest').text.startsWith('[P4][DIGEST]'), 'the 09:00 pre-open digest is written');
    ok(E.inputs['chain:NIFTY'] === undefined && E.inputs.dataHealth && E.inputs.dataHealth.ok === false, 'an input that could not be read is recorded as not OK, not as "no alert"');
    return systemAndSummary();
  }).catch((e) => { console.error(e); process.exit(1); });
}

async function systemAndSummary() {
  {
    /* Sat 2026-10-10 (docs/207 §12): the broker chain moved with the spot frozen and 226 market alerts fired on
       a Saturday. No session → the live block (chains, minutes, positions, candles) is not read and no market rule runs. */
    const Es = engine();
    ok(Es.tradingDay('2026-10-10') === false && Es.tradingDay('2026-10-02') === false && Es.tradingDay(D) === true, 'session check (market-calendar): Saturday 2026-10-10 and holiday 2026-10-02 are not trading days; the fixture Tuesday is');
    const asked = [];
    const Ew = engine({ isTradingDay: () => false, fetch: async (u) => { asked.push(u); throw new Error('no live API in tests'); }, banList: async () => ({ ok: false }) });
    const c0 = await Ew.collect(T(10, 20));
    ok(c0.tradingDay === false && Object.keys(c0.chains).length === 0 && c0.stock === null && c0.index === null && !asked.some((u) => /options\/analytics|index-chain\/latest|\/api\/positions|\/api\/chart\/candles/.test(u)) && Ew.inputs.session && Ew.inputs.session.tradingDay === false,
      `a non-trading day at 10:20: no chain, minute, position or candle read (${asked.length} other calls), and the input panel says why`);
    const Lw = fire(Ew, ctxAt(Ew, T(10, 20), { chains: { NIFTY: chain(T(10, 20)) }, tradingDay: false, positions: { ok: true, positions: [{ inst: 'NIFTY', strike: 25000, type: 'CE', entry: 5, qty: 65 }] } }));
    const market = ['lottery', 'posPremium', 'ivCrush', 'volBurst', 'ivSpike', 'oiWallShift', 'squeezeBreakout', 'eodReminder', 'heavyWriting', 'writersCovering', 'candidates', 'milestones'];
    ok(Lw.filter((a) => market.includes(a.rule)).length === 0, 'runRules with tradingDay false: no market-block rule fires even when a chain is handed in');
  }
  // 23, 24 — system
  const E = engine();
  const health = (refusals, live = true, stale = false) => ({ dataHealth: stale ? { status: 'STALE', lastOkAt: T(10, 50), reasons: ['no tick'] } : { status: 'HEALTHY', lastOkAt: T(10, 59) }, dataPanel: { now: { feeds: [{ name: 'Dhan feed', enabled: true, live, lastMsgAgeSec: 400 }], lanes: { data: { refusals } } } }, token: { state: 'VALID', credentials: { stored: { hoursLeft: 10 } } } });
  fire(E, ctxAt(E, T(10, 59), { health: health(0) }));
  const L = note(fire(E, ctxAt(E, T(11, 0), { health: health(3, false, true) })));
  const dh = fired(L, 'dataHealth');
  ok(dh.some((a) => /STALE 10 min/.test(a.title) && a.critical && !a.held && a.sound === 'critical'), 'rule 23: data stale 10 min in market hours is critical — delivered with the critical sound');
  ok(dh.some((a) => /WS disconnected/.test(a.title)), 'rule 23: the WebSocket feed is down');
  ok(fired(L, 'rateLimit').some((a) => /Rate-limit hit/.test(a.title) && a.held), 'rule 24: broker refusals 0 → 3 (not critical: logged)');
  const E2 = engine();
  const ctx = ctxAt(E2, T(10, 10)); ctx.stock = E2.readStockMinutes(D); ctx.stock.coverage = 0.8;
  ok(fired(note(fire(E2, ctx)), 'rateLimit').some((a) => /Missing data 20%/.test(a.title) && a.critical), 'rule 24: 20% of the universe without a price is critical');

  // 27, 28, 29 — the live news diagram's events (news-diagram.js, docs/220)
  {
    const E5 = engine();
    const ev = [
      { type: 'score', at: T(11, 0), symbol: 'ABC', score: 8, prevScore: 6, side: 'CALL', sign: '+', itemId: 'nse-ann|abc1', title: 'Order win', source: 'NSE announcements (RSS)', link: 'https://x/a.pdf', rawFiling: true },
      { type: 'score', at: T(11, 0), symbol: 'ABC', score: 9, prevScore: 8, side: 'CALL', sign: '+', itemId: 'et|abc2', title: 'ABC order covered', source: 'ET Markets', link: 'https://x/b', rawFiling: false },
      { type: 'score', at: T(11, 0), symbol: 'DEF', score: 6, side: 'WAIT', itemId: 'm|def', title: 'small', source: 'Mint' },
      { type: 'flip', at: T(11, 0), symbol: 'GHI', from: 'WAIT', to: 'PUT', score: 7, prevScore: 5, reason: '+1 new: GHI downgrade', itemId: 'x|ghi', link: 'https://x/g' },
      { type: 'feed', at: T(11, 0), source: 'nse-ann', name: 'NSE announcements (RSS)', status: 'BLOCKED', runs: 3, error: 'HTTP 403', backoffMin: 15 },
    ];
    const L5 = note(fire(E5, ctxAt(E5, T(11, 0), { newsDiagram: ev })));
    const sc = fired(L5, 'newsDiagramScore');
    ok(sc.length === 1 && sc[0].priority === 'P1' && sc[0].subject === 'ABC' && /6→8/.test(sc[0].title) && /DESCRIPTIVE/.test(sc[0].text),
      'rule 27: a raw NSE filing taking ABC to 8 is P1 (not yet in newspapers), "6→8", marked DESCRIPTIVE; the second ABC item inside the 15-min cooldown and DEF at 6 do not fire');
    ok(fired(L5, 'newsDiagramFlip').length === 1 && /WAIT → PUT/.test(fired(L5, 'newsDiagramFlip')[0].title), 'rule 28: a side flip WAIT → PUT is alerted with its reason');
    ok(fired(L5, 'newsDiagramHealth').length === 1 && fired(L5, 'newsDiagramHealth')[0].critical && fired(L5, 'newsDiagramHealth')[0].priority === 'P5', 'rule 29: a feed BLOCKED 3 runs in a row is a critical P5');
    const again = note(fire(E5, ctxAt(E5, T(11, 20), { newsDiagram: [ev[0]] })));
    ok(fired(again, 'newsDiagramScore').length === 0, 'rule 27: the same item id never alerts twice (after the cooldown too)');
  }

  // 30-34 — the early buzz lane's events (buzz-lane.js, docs/221): UNVERIFIED until CONFIRMED, never a side
  {
    const E6 = engine();
    const bz = [
      { type: 'corroborating', at: T(11, 5), itemId: 'bz-ABC-1', symbol: 'ABC', eventType: 'M&A / STAKE', strength: 8, independent: 4, spanMin: 35, tiers: ['social', 'web'], expected: '+' },
      { type: 'corroborating', at: T(11, 5), itemId: 'bz-DEF-1', symbol: 'DEF', eventType: 'ORDER / DEAL', strength: 6, independent: 3, spanMin: 20, tiers: ['social', 'web'] },
      { type: 'confirmed', at: T(11, 6), itemId: 'bz-GHI-1', symbol: 'GHI', eventType: 'ORDER / DEAL', leadMin: 47, kind: 'EXCHANGE FILING', link: 'https://x/g.pdf', source: 'NSE announcements (RSS)', title: 'Bagging of orders', early: true },
      { type: 'denied', at: T(11, 6), itemId: 'bz-JKL-1', symbol: 'JKL', eventType: 'M&A / STAKE', link: 'https://x/j.pdf', basis: 'the clarification text denies it' },
      { type: 'premove', at: T(11, 7), itemId: 'bz-ABC-1', symbol: 'ABC', eventType: 'M&A / STAKE', pricePct: 2.4, oiPct: null, state: 'CORROBORATING' },
      { type: 'health', at: T(11, 7), source: 'reddit', name: 'S2 Reddit', status: 'BLOCKED', runs: 3, error: 'HTTP 403 (r/IndianStockMarket)' },
    ];
    const L6 = note(fire(E6, ctxAt(E6, T(11, 7), { buzz: bz })));
    const c6 = fired(L6, 'buzzCorroborating');
    ok(c6.length === 1 && c6[0].priority === 'P4' && c6[0].title.includes('[BUZZ][UNVERIFIED] ABC — M&A / STAKE — 4 sources in 35 min — CORROBORATING — not confirmed') && c6[0].fields.side === 'WAIT',
      'rule 30: CORROBORATING at strength 8 is a P4 "[BUZZ][UNVERIFIED] … not confirmed", side WAIT; DEF at strength 6 does not fire');
    ok(fired(L6, 'buzzConfirmed').length === 1 && /first buzz 47 min earlier/.test(fired(L6, 'buzzConfirmed')[0].title) && fired(L6, 'buzzConfirmed')[0].priority === 'P2', 'rule 31: CONFIRMED is the normal news alert with "first buzz 47 min earlier"');
    ok(fired(L6, 'buzzDenied').length === 1 && fired(L6, 'buzzDenied')[0].priority === 'P4', 'rule 32: DENIED is P4');
    ok(fired(L6, 'buzzPreMove').length === 1 && /moved before public news/.test(fired(L6, 'buzzPreMove')[0].title), 'rule 33: price 2.4% before confirmation is a P4 "market moved before public news"');
    ok(fired(L6, 'buzzHealth').length === 1 && fired(L6, 'buzzHealth')[0].priority === 'P5', 'rule 34: a buzz source BLOCKED 3 polls in a row is P5');
  }

  // 35 — config-guard.js raises it at startup (its own suite: test/config-guard.test.js); here: the engine routes it
  {
    const E7 = engine();
    const a7 = E7.emit({ rule: 'configUnlogged', critical: true, title: 'Config changed with no log entry: 1 key(s)', subject: 'config/option-system.json',
      onceKey: 'cfgguard|t', fields: { extra2: ['universe.stock_strikes_each_side: 5 → 7'] } }, clock);
    note(a7 ? [a7] : []);
    ok(a7 && a7.priority === 'P5' && a7.critical && !a7.held && a7.sound === 'critical' && /5 → 7/.test(a7.text), 'rule 35: a config change with no log entry is a critical P5 — delivered, with key old → new');
  }

  // 36 — token-sources.js raises it at startup (its own suite: test/token-sources.test.js); here: the engine routes it
  {
    const E8 = engine();
    const a8 = E8.emit({ rule: 'tokenSourceMismatch', priority: 'P5', critical: true, title: 'Dhan token sources disagree: MISMATCH', subject: 'dhan-token',
      fields: { extra3: ['tokenManager 1a2b3c4d', 'env 5e6f7a8b'] } }, clock);
    note(a8 ? [a8] : []);
    ok(a8 && a8.priority === 'P5' && a8.critical && !a8.held && a8.sound === 'critical' && /tokenManager 1a2b3c4d/.test(a8.text), 'rule 36: Dhan token sources disagree is a critical P5 — delivered, sources named by fingerprint');
  }

  // 37 — restart-note.js raises it at startup (its own suite: test/alert-scorecard.test.js §5); here: the engine routes it
  {
    const E9 = engine();
    const a9 = E9.emit({ rule: 'pcRestart', tag: 'INDEX', subject: 'autopilot', title: 'Resume autopilot: PC restarted at 2026-10-11 21:02 IST — open the S1/S2 Claude Code sessions',
      onceKey: 'pcRestart|t', fields: { extra2: ['machine up 4 min (< 15): the PC restarted'] } }, clock);
    note(a9 ? [a9] : []);
    ok(a9 && a9.priority === 'P4' && a9.held === 'silent (log + summary)' && /Resume autopilot/.test(a9.text), 'rule 37: PC restarted is a P4 note — logged and listed, not pushed');
  }

  // 38-40 — T72 (§8 #6 / #8 / #19); full tests incl. no-look-ahead poison in test/alerts-t72.test.js
  {
    const F = require('./fixtures/t72-fixture.js');
    const Et = engine({ reversalEngine: F.revStub([F.revRow()]) }); Et._resetDay(F.D);
    const t = F.T(10, 35, 20); Et.hist.chain.NIFTY = F.niftyPolls();
    const cx = { t, day: F.D, m: 10 * 60 + 35, tradingDay: true, chains: {}, candles: { tf5: { NIFTY: F.niftyBars() } }, positions: F.longCe() };
    const rv = Et._revRows(cx);
    const got = [...Et.evSqueezeReversal(cx), ...Et.evReversalTopBottom(cx, rv), ...Et.evRevAgainstOpen(cx, rv)].map((c) => Et.emit(c, t)).filter(Boolean);
    note(got);
    ok(['squeezeReversal', 'reversalTopBottom', 'revAgainstOpen'].every((id) => got.some((a) => a.rule === id)) && got.find((a) => a.rule === 'squeezeReversal').infoOnly && !got.find((a) => a.rule === 'revAgainstOpen').infoOnly,
      'rules 38-40: squeeze reversal (P1) and reversal TOP/BOTTOM (P2) fire INFO_ONLY; the exit warning (P3) is delivered');
  }

  // 41 — outlook.js gradeCheck raises it at startup (its own suite: test/outlook-missed-grade-t164.test.js); here: the engine routes it
  {
    const E10 = engine();
    const cand = require('../outlook.js').missedGradeAlert({ id: 'o-2026-10-12-evening', target: '2026-10-12', why: '2026-10-12 was a trading day but the NIFTY bars have no bar for it' });
    const a10 = E10.emit(cand, clock);
    note(a10 ? [a10] : []);
    ok(a10 && a10.priority === 'P5' && a10.critical && !a10.held && a10.sound === 'critical' && /no bar for it/.test(a10.text) && E10.emit(cand, clock + 60e3) === null,
      'rule 41: an outlook that cannot be graded is a critical P5 — delivered once per target day (onceKey), with the reason');
  }

  const wired = RULES.filter((r) => r.wired !== 'NOT WIRED').map((r) => r.id);
  const missing = wired.filter((id) => !firedRules.has(id));
  ok(missing.length === 0, `every wired alert type fired on its fixture (${wired.length} of ${RULES.length}; NOT WIRED: ${RULES.filter((r) => r.wired === 'NOT WIRED').map((r) => r.n).join(', ') || 'none'})${missing.length ? ' — missing ' + missing.join(', ') : ''}`);

  // the 15:45 summary: outcomes from the minute record
  const E3 = engine();
  writeStockMinutes(MIN(15, 30));
  const ctx3 = ctxAt(E3, T(9, 40)); ctx3.stock = E3.readStockMinutes(D);
  const a = E3.emit({ rule: 'cand2x', contract: { sym: 'ABC', type: 'CE', strike: 100, expiry: EXP }, level: 1, price: 3.0, title: '2X candidate', fields: { probK: 2, prob: { measured: true, n: 40, days: 9, prob: { 2: 0.35 } } } }, T(9, 40));
  ok(!!a, 'a P1 alert at 09:40 on ABC 100 CE at ₹3.00');
  clock = T(15, 46);
  const s = E3.summary(D, { write: true });
  const row = s.rows.find((x) => x.id === a.id);
  ok(row && row.outcome.known && row.outcome.maxMult === 2.03 && row.outcome.minutesTo2x === 19 && row.outcome.hitSL30 === false, `summary: max 2.03X after the alert, 2X in 19 min, no −30% (${JSON.stringify(row && row.outcome)})`);
  ok(fs.existsSync(path.join(E3.dir, `summary-${D}.json`)) && fs.readFileSync(path.join(E3.dir, 'learning.jsonl'), 'utf8').includes('"rule":"cand2x"'), 'summary file and learning log written');

  // HTTP surface: mount on a throwaway express app (no timer, no build)
  const express = require('express'); const http = require('http');
  const app = express(); const E4 = require('../alerts-engine.mount.js').mount(app, { engine: engine(), noTimer: true, noBuild: true });
  const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const j = (u, o) => fetch(base + u, o).then(async (r) => ({ s: r.status, j: await r.json() }));
  const st = await j('/api/alerts-engine/settings');
  ok(st.s === 200 && st.j.rules.length === 41 && st.j.rules.find((r) => r.id === 'oiPriceMismatch').wired === 'PARTIAL' && st.j.rules.find((r) => r.id === 'oiPriceMismatch').on === true, 'GET /settings lists the 41 types with their wiring (rule 7 PARTIAL, on)');
  const bad = await j('/api/alerts-engine/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prob: { minN: 5 } }) });
  ok(bad.s === 400 && /minN/.test(bad.j.errors.join()), 'POST /settings refuses an invalid edit with the reason');
  /* quiet is owned by config/option-system.json (alerts.quiet_mode_p1_only) since 2026-10-09: an edit of it here is
     refused with where to change it; budgetRs stays config/alerts.json's own */
  const owned = await j('/api/alerts-engine/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quiet: true }) });
  ok(owned.s === 400 && /option-system/.test(owned.j.errors.join()) && E4.cfg.quiet === false, 'POST /settings refuses a key option-system owns (quiet) and names where to change it');
  /* T157: a body with only budgetRs would reset every other key to its default → refused; the full config + the change saves */
  const part = await j('/api/alerts-engine/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ budgetRs: 30000 }) });
  ok(part.s === 400 && /^PARTIAL_BODY/.test(part.j.errors[0]) && E4.cfg.budgetRs !== 30000, 'POST /settings refuses a partial body (T157)');
  const good = await j('/api/alerts-engine/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...E4.cfg, budgetRs: 30000 }) });
  ok(good.s === 200 && good.j.config.budgetRs === 30000 && E4.cfg.budgetRs === 30000, 'POST /settings applies a valid edit');
  E4._resetDay(D); E4.emit({ rule: 'ivSpike', subject: 'NIFTY', fields: {} }, T(10, 0));
  const fd = await j(`/api/alerts-engine/feed?day=${D}&since=0`);
  ok(fd.s === 200 && fd.j.rows.length === 1, 'GET /feed returns the day\'s alerts');
  const got = await new Promise((resolve) => {
    http.get(base + '/api/alerts-engine/stream', (res) => { let buf = ''; res.on('data', (c) => { buf += c; if (/data: /.test(buf)) { res.destroy(); resolve(buf); } }); setTimeout(() => E4.emit({ rule: 'ivSpike', subject: 'SENSEX', fields: {} }, T(10, 1)), 50); });
  });
  ok(/"subject":"SENSEX"/.test(got), 'GET /stream pushes a new alert as a Server-Sent Event');
  srv.close();

  // the owner's per-type DELIVERY mute (docs/202 §Per-type mute): detection, log, summary and outcome unchanged
  {
    const Em = engine();
    const appM = express(); require('../alerts-engine.mount.js').mount(appM, { engine: Em, noTimer: true, noBuild: true });
    const srvM = http.createServer(appM); await new Promise((r) => srvM.listen(0, '127.0.0.1', r));
    const bm = `http://127.0.0.1:${srvM.address().port}`;
    const jm = (u, o) => fetch(bm + u, o).then(async (r) => ({ s: r.status, j: await r.json() }));
    const post = (body, u = '/api/alerts-engine/mute') => jm(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const T_ = (j, id) => j.types.find((x) => x.type === id);

    const g = await jm('/api/alerts-engine/mute');
    ok(g.s === 200 && g.j.ok === true && Object.keys(g.j).sort().join() === 'ok,types,updatedAt' && g.j.updatedAt === null && g.j.types.length === RULES.length
      && g.j.types.every((x, i) => x.type === RULES[i].id && x.name === RULES[i].name && x.priority === RULES[i].p && x.sound === true && x.enabled === true && typeof x.lockedEnabled === 'boolean' && 'lockReason' in x),
    `GET /mute lists all ${RULES.length} rules (type = the feed row's rule id) with sound:true, enabled:true by default`);
    const P3 = g.j.types.filter((x) => x.priority === 'P3'), P5 = g.j.types.filter((x) => x.priority === 'P5');
    ok(P3.length === 6 && P3.every((x) => x.lockedEnabled && x.lockReason === 'P3 always on (owner rule)') && P5.length === 7 && P5.every((x) => !x.lockedEnabled && x.lockReason === 'critical P5 alerts are always delivered')
      && g.j.types.filter((x) => x.priority !== 'P3' && x.priority !== 'P5').every((x) => !x.lockedEnabled && x.lockReason === null),
    'locks: the 6 P3 types (revAgainstOpen since T72) are lockedEnabled ("P3 always on (owner rule)"); the 7 P5 types (configUnlogged and tokenSourceMismatch since 2026-10-11, outlookGradeMissed since T164 2026-10-13) are not, with "critical P5 alerts are always delivered"');

    /* confirm step (owner 2026-10-11): disabling needs confirm:true; enabling and sound changes need none */
    const nc = await post({ type: 'ivSpike', enabled: false });
    const ncF = await post({ type: 'ivSpike', enabled: false, confirm: 'yes' });
    ok(nc.s === 400 && nc.j.ok === false && nc.j.error === 'CONFIRM_REQUIRED' && typeof nc.j.message === 'string' && nc.j.message.length > 20 && ncF.s === 400 && ncF.j.error === 'CONFIRM_REQUIRED'
      && Em.muteOf('ivSpike').enabled === true && !fs.existsSync(path.join(Em.dir, 'mute-changes.jsonl')),
    'enabled:false without confirm:true (or with a non-boolean confirm) → 400 CONFIRM_REQUIRED with a message; nothing changes, nothing logged');
    const t1 = await post({ type: 'ivSpike', enabled: false, confirm: true });
    const t2 = await post({ type: 'oiWallShift', sound: false });
    ok(t1.s === 200 && t1.j.ok && T_(t1.j, 'ivSpike').enabled === false && T_(t1.j, 'ivSpike').sound === true && typeof t1.j.updatedAt === 'string'
      && t2.s === 200 && T_(t2.j, 'oiWallShift').sound === false && T_(t2.j, 'oiWallShift').enabled === true && T_(t2.j, 'ivSpike').enabled === false && Object.keys(t2.j).sort().join() === 'ok,types,updatedAt',
    'POST /mute toggles one field of one type (disable with confirm:true; sound with no confirm) and answers with the same object as GET');
    const lks = await Promise.all(['posPremium', 'trailExit', 'ivCrush', 'eodReminder', 'dayStop'].map((type) => post({ type, enabled: false, confirm: true })));
    const lk = lks[0];
    ok(lks.every((r) => r.s === 409 && r.j.ok === false && r.j.error === 'LOCKED' && r.j.lockReason === 'P3 always on (owner rule)') && ['posPremium', 'trailExit', 'ivCrush', 'eodReminder', 'dayStop'].every((x) => Em.muteOf(x).enabled === true),
      'disabling any of the 6 P3 types → 409 LOCKED with its lockReason, even with confirm:true; nothing changes');
    ok(lk.j.type === 'posPremium', 'the 409 names the type');
    const bads = await Promise.all([post({ type: 'nope', enabled: false }), post({ type: 'ivSpike', enabled: 'no' }), post({ type: 'ivSpike', sound: 1 }), post({ type: 'ivSpike' }), post({ enabled: false }), post([1])]);
    ok(bads.every((r) => r.s === 400 && r.j.ok === false && typeof r.j.error === 'string') && bads[0].j.error === 'UNKNOWN_TYPE' && Em.muteOf('ivSpike').enabled === false,
      'bad input → 400: unknown type, non-boolean sound/enabled, neither field, no type, not an object');
    ok(!validateConfig({ mute: { nope: { enabled: false } } }).ok && !validateConfig({ mute: { ivSpike: { enabled: 'x' } } }).ok && !validateConfig({ mute: { dayStop: { enabled: false } } }).ok
      && !validateConfig({ mute: [] }).ok && validateConfig({ mute: { ivSpike: { enabled: false }, dataHealth: { sound: false } } }).ok && validateConfig({ mute: { dayStop: { sound: false } } }).ok,
    'the config validator refuses an unknown rule id, a non-boolean and a locked enabled:false (a P3 sound:false is allowed)');

    Em._resetDay(D);
    const inb = sentInbox.length, mutedBefore = Em.stats.muted, streamed = []; const off = Em.subscribe((a) => streamed.push(a));
    const m1 = Em.emit({ rule: 'ivSpike', subject: 'NIFTY', fields: { iv: '12 → 15' } }, T(12, 0));
    ok(m1 && m1.held === 'muted (owner)' && m1.sound === 'none' && m1.delivered.length === 0 && sentInbox.length === inb && Em.stats.muted === mutedBefore + 1,
      'a disabled type is still detected but held "muted (owner)": sound none, not delivered to inbox/toast, stats.muted +1');
    ok(Em.readLog(D).some((a) => a.id === m1.id && a.held === 'muted (owner)') && streamed.some((a) => a.id === m1.id && a.held),
      'Enabled OFF: still written to alerts-<day>.jsonl (held "muted (owner)") and still handed to the engine\'s listeners');
    const fdHidden = await jm(`/api/alerts-engine/feed?day=${D}&since=0`), fdAudit = await jm(`/api/alerts-engine/feed?day=${D}&since=0&includeMuted=1`);
    ok(fdHidden.s === 200 && !fdHidden.j.rows.some((a) => a.id === m1.id) && fdHidden.j.hiddenMuted === 1 && fdHidden.j.includeMuted === false
      && fdAudit.s === 200 && fdAudit.j.rows.some((a) => a.id === m1.id && a.held === 'muted (owner)') && fdAudit.j.hiddenMuted === 0 && fdAudit.j.includeMuted === true,
    'Enabled OFF: GET /feed hides the row (hiddenMuted 1 says so); GET /feed?includeMuted=1 returns it with held "muted (owner)"');
    /* the SSE stream the page listens on: a muted row is skipped unless ?includeMuted=1 */
    const firstEvent = (q, fireFn) => new Promise((resolve) => {
      http.get(bm + '/api/alerts-engine/stream' + q, (res) => { let buf = ''; res.on('data', (c) => { buf += c; const m = /data: (.+)\n\n/.exec(buf); if (m) { res.destroy(); resolve(JSON.parse(m[1])); } }); setTimeout(fireFn, 50); });
    });
    const evHidden = await firstEvent('', () => { Em.emit({ rule: 'ivSpike', subject: 'BANKNIFTY', fields: {} }, T(12, 0, 30)); Em.emit({ rule: 'volBurst', subject: 'ABC', fields: {} }, T(12, 0, 31)); });
    const evAudit = await firstEvent('?includeMuted=1', () => { Em.emit({ rule: 'ivSpike', subject: 'FINNIFTY', fields: {} }, T(12, 0, 32)); });
    ok(evHidden.rule === 'volBurst' && evAudit.rule === 'ivSpike' && evAudit.held === 'muted (owner)',
      'Enabled OFF: GET /stream skips the muted row (the first event is the next un-muted alert); /stream?includeMuted=1 sends it');
    await post({ type: 'cand2x', enabled: false, confirm: true });
    const m2 = Em.emit({ rule: 'cand2x', contract: { sym: 'ABC', type: 'CE', strike: 100, expiry: EXP }, level: 1, price: 3.0, title: '2X candidate', fields: { probK: 2, prob: { measured: true, n: 40, days: 9, prob: { 2: 0.35 } } } }, T(9, 40));
    const sm = Em.summary(D).rows.find((x) => x.id === m2.id);
    ok(m2.held === 'muted (owner)' && sm && sm.outcome.known && sm.outcome.maxMult === 2.03 && sm.outcome.minutesTo2x === 19, 'Enabled OFF: a muted P1 candidate is still counted in the summary and outcome-measured (max 2.03X, 2X in 19 min)');
    const inbSound = sentInbox.length;
    const s1 = Em.emit({ rule: 'oiWallShift', subject: 'NIFTY', fields: {} }, T(12, 1));
    ok(s1 && !s1.held && s1.sound === 'none' && s1.soundMuted === true && s1.soundMutedBy === 'owner' && s1.delivered.some((d) => d.ch === 'inbox') && s1.delivered.some((d) => d.ch === 'toast')
      && sentInbox.length === inbSound + 1 && sentInbox[sentInbox.length - 1].soundMuted === true,
    'Sound OFF: delivered to inbox + toast exactly like an un-muted alert, sound "none", soundMuted true (boolean), soundMutedBy "owner"; the inbox row carries soundMuted true');
    const fdS = await jm(`/api/alerts-engine/feed?day=${D}&since=0`);
    const rowS = fdS.j.rows.find((a) => a.id === s1.id);
    ok(fdS.s === 200 && rowS && rowS.soundMuted === true && !rowS.held && fdS.j.rows.filter((a) => a.rule !== 'oiWallShift').every((a) => a.soundMuted === false || a.held),
      'OWNER TEST: a sound-off alert appears in the Alert Center list (GET /api/alerts-engine/feed) with soundMuted=true; other rows carry soundMuted=false');
    const evS = await firstEvent('', () => { Em.emit({ rule: 'oiWallShift', subject: 'BANKNIFTY', fields: {} }, T(12, 1, 30)); });
    ok(evS.rule === 'oiWallShift' && evS.soundMuted === true && !evS.held, 'Sound OFF: the alert is pushed on /stream (toast feed) with soundMuted=true');
    await post({ type: 'dataHealth', enabled: false, confirm: true });
    const c1 = Em.emit({ rule: 'dataHealth', subject: 'NIFTY feed', critical: true, title: 'Data STALE 10 min', fields: {} }, T(12, 2));
    const c2 = Em.emit({ rule: 'dataHealth', subject: 'token', title: 'token ok', fields: {} }, T(12, 3));
    ok(c1 && !c1.held && c1.sound === 'critical' && c1.soundMuted === false && c1.delivered.some((d) => d.ch === 'inbox') && c2 && c2.held === 'muted (owner)'
      && (await jm(`/api/alerts-engine/feed?day=${D}&since=0`)).j.rows.some((a) => a.id === c1.id),
    'critical P5 with its type Enabled OFF: still delivered (inbox, feed) with the critical sound; a non-critical one of that type is held');
    await post({ type: 'dataHealth', sound: false });
    const c3 = Em.emit({ rule: 'dataHealth', subject: 'WS feed', critical: true, title: 'WS disconnected', fields: {} }, T(12, 4));
    ok(c3 && !c3.held && c3.sound === 'none' && c3.soundMuted === true && c3.delivered.some((d) => d.ch === 'inbox') && (await jm(`/api/alerts-engine/feed?day=${D}&since=0`)).j.rows.some((a) => a.id === c3.id && a.soundMuted === true),
      'critical P5 with its type Sound OFF (owner): still delivered and listed, sound "none", soundMuted true');
    await post({ type: 'posPremium', sound: false });
    const p1 = Em.emit({ rule: 'posPremium', subject: 'NIFTY 25000 CE', title: 'SL -30%', fields: {} }, T(12, 4));
    ok(p1 && !p1.held && p1.delivered.length > 0 && p1.sound === 'none' && p1.soundMuted === true, 'a P3 type cannot be disabled, only made silent: still delivered, soundMuted true');
    off();

    /* the older inbox list, GET /api/alerts/inbox (server.js: `res.json({ ok: true, ...alerter.inbox({ limit, unreadOnly }) })`).
       server.js cannot be booted in a test (it starts the engines), so the route is mirrored here 1:1 over a REAL Alerts inbox
       in a temp file, and the server.js line is checked to still be that one call. */
    {
      const { Alerts } = require('../alerts.js');
      const alerter = new Alerts({ inboxFile: path.join(tmp, 'inbox-mute.json'), log: { warn() {}, error() {} } });
      const Ei = engine({ inbox: alerter });
      Ei._resetDay(D);
      Ei.setMute({ type: 'oiWallShift', sound: false }); Ei.setMute({ type: 'ivSpike', enabled: false, confirm: true });
      const appI = express(); require('../alerts-engine.mount.js').mount(appI, { engine: Ei, noTimer: true, noBuild: true });
      appI.get('/api/alerts/inbox', (req, res) => { const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50)); res.json({ ok: true, ...alerter.inbox({ limit, unreadOnly: req.query.unread === '1' }) }); });
      const srvI = http.createServer(appI); await new Promise((r) => srvI.listen(0, '127.0.0.1', r));
      const bi = `http://127.0.0.1:${srvI.address().port}`;
      const sOff = Ei.emit({ rule: 'oiWallShift', subject: 'NIFTY', fields: {} }, T(12, 10));
      const eOff = Ei.emit({ rule: 'ivSpike', subject: 'NIFTY', fields: {} }, T(12, 11));
      const plain = Ei.emit({ rule: 'volBurst', subject: 'ABC', fields: {} }, T(12, 12));
      await new Promise((r) => setTimeout(r, 30));
      const ib = await fetch(bi + '/api/alerts/inbox?limit=50').then((r) => r.json());
      const srvSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
      ok(/app\.get\('\/api\/alerts\/inbox'[\s\S]{0,200}alerter\.inbox\(\{ limit, unreadOnly: req\.query\.unread === '1' \}\)/.test(srvSrc), 'server.js GET /api/alerts/inbox is still the single alerter.inbox() call mirrored here');
      ok(ib.ok && ib.rows.some((r) => r.id === 'ae:' + sOff.id && r.soundMuted === true) && ib.rows.some((r) => r.id === 'ae:' + plain.id && r.soundMuted === false) && !ib.rows.some((r) => r.id === 'ae:' + eOff.id),
        'OWNER TEST (inbox): GET /api/alerts/inbox lists the sound-off alert with soundMuted=true and the plain one with soundMuted=false; the Enabled-OFF alert is not in the inbox');
      ok(Ei.readLog(D).some((a) => a.id === eOff.id && a.held === 'muted (owner)'), 'and the Enabled-OFF alert is in alerts-<day>.jsonl');
      srvI.close();
    }

    const { mute: _m, muteUpdatedAt: _mu, ...noMute } = Em.cfg;   /* T157: full body, only mute left out */
    const keep = await post({ ...noMute, budgetRs: 31000 }, '/api/alerts-engine/settings');
    ok(keep.s === 200 && Em.cfg.budgetRs === 31000 && Em.muteOf('ivSpike').enabled === false && Em.muteOf('oiWallShift').sound === false, 'a POST /settings that does not name mute keeps the mute (no reset to all-on)');
    const onDisk = JSON.parse(fs.readFileSync(Em.configFile, 'utf8')).mute;
    const Ep = engine({ dir: Em.dir, configFile: Em.configFile });
    ok(onDisk.ivSpike.enabled === false && onDisk.oiWallShift.sound === false && !('volBurst' in onDisk) && Ep.muteOf('ivSpike').enabled === false && Ep.muteOf('oiWallShift').sound === false
      && Ep.muteOf('dataHealth').enabled === false && Ep.muteView().updatedAt === Em.cfg.muteUpdatedAt,
    'persisted in config/alerts.json `mute` (only changed types stored): a new engine instance reads the same mute');
    const un = await post({ type: 'ivSpike', enabled: true });
    ok(un.s === 200 && T_(un.j, 'ivSpike').enabled === true && !('ivSpike' in JSON.parse(fs.readFileSync(Em.configFile, 'utf8')).mute), 'unmuting removes the type from the stored map');
    const lines = fs.readFileSync(path.join(Em.dir, 'mute-changes.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    ok(lines.length === 7 && lines.every((x) => x.at && x.via === 'mute' && x.type && x.from && x.to && typeof x.confirm === 'boolean' && 'ip' in x && 'origin' in x), `every change is logged to mute-changes.jsonl {at, via, type, from, to, confirm, ip, origin} (${lines.length}); refused requests are not`);
    const offs = lines.filter((x) => x.from.enabled === true && x.to.enabled === false);
    ok(offs.length === 3 && offs.every((x) => x.confirm === true && /127\.0\.0\.1/.test(String(x.ip))) && offs.map((x) => x.type).join() === 'ivSpike,cand2x,dataHealth',
      'each disable is logged with confirm:true and the caller ip (ivSpike, cand2x, dataHealth)');
    /* POST /settings cannot bypass the confirm step: a save that newly disables a type needs confirm:true too */
    const sNo = await post({ ...Em.cfg, mute: { ...Em.cfg.mute, volBurst: { sound: true, enabled: false } } }, '/api/alerts-engine/settings');
    const sYes = await post({ ...Em.cfg, mute: { ...Em.cfg.mute, volBurst: { sound: true, enabled: false } }, confirm: true }, '/api/alerts-engine/settings');
    const sKeep = await post({ ...Em.cfg, budgetRs: 32000, mute: Em.cfg.mute }, '/api/alerts-engine/settings');
    ok(sNo.s === 400 && /CONFIRM_REQUIRED/.test(sNo.j.errors.join()) && sYes.s === 200 && Em.muteOf('volBurst').enabled === false && sKeep.s === 200,
      'POST /settings that newly disables a type → 400 CONFIRM_REQUIRED; with confirm:true → 200; re-saving an existing mute needs no confirm');
    /* T58: GET /mute/changes — read only, newest first, one row per changed field */
    const mc = await jm('/api/alerts-engine/mute/changes?limit=500');
    const ch = mc.j.changes || [];
    const keys = ['at', 'who', 'rule', 'field', 'old', 'new', 'reason'];
    ok(mc.s === 200 && mc.j.ok === true && mc.j.order === 'newest first' && ch.length === mc.j.total && ch.length >= 8
      && ch.every((r) => keys.every((k) => k in r) && (r.field === 'sound' || r.field === 'enabled') && typeof r.old === 'boolean' && r.new === !r.old),
      `GET /mute/changes → ${ch.length} per-field rows {at, who, rule, field, old, new, reason}`);
    ok(ch.every((r, i) => i === 0 || String(ch[i - 1].at) >= String(r.at)), 'GET /mute/changes is newest first');
    ok(ch[0].rule === 'volBurst' && ch[0].field === 'enabled' && ch[0].old === true && ch[0].new === false && ch[0].via === 'settings' && ch[0].confirm === true,
      'the settings save (before/after maps) is split per type and field: volBurst enabled true → false, via settings, confirmed');
    ok(ch.some((r) => r.rule === 'ivSpike' && r.field === 'enabled' && /127\.0\.0\.1/.test(String(r.who))), 'who = ip · origin of the POST /mute caller');
    const lim = await jm('/api/alerts-engine/mute/changes?limit=2');
    ok(lim.j.changes.length === 2 && lim.j.changes[0].at === ch[0].at, '?limit= caps the rows (newest kept)');
    const pc = await jm('/api/alerts-engine/mute/changes', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => ({ s: 404 }));
    ok(pc.s === 404, 'the mute log route is read only (no POST handler)');
    srvM.close();
  }
  {
    /* T58: the three on-disk row shapes map to the same per-field rows */
    const rows = AE.muteChangeRows([
      { at: '2026-10-11T06:25:20.789Z', via: 'mute', type: 'cand2x', was: { sound: true, enabled: true }, now: { sound: false, enabled: true } },
      { at: '2026-10-11T07:07:53.885Z', via: 'mute', type: 'volBurst', from: { sound: true, enabled: true }, to: { sound: false, enabled: false }, confirm: true, ip: '127.0.0.1', origin: 'http://x' },
      { at: '2026-10-11T08:00:00.000Z', via: 'settings', before: { ivSpike: { sound: false, enabled: true } }, after: { oiWallShift: { sound: false, enabled: true } }, who: 'owner', reason: 'noisy' },
      'garbage', null,
    ]);
    ok(rows.length === 5 && rows.map((r) => `${r.rule}.${r.field}:${r.old}>${r.new}`).join() === 'ivSpike.sound:false>true,oiWallShift.sound:true>false,volBurst.sound:true>false,volBurst.enabled:true>false,cand2x.sound:true>false',
      'was/now, from/to and before/after rows → per-field rows, newest first; a row that changes two fields becomes two rows');
    ok(rows[0].who === 'owner' && rows[0].reason === 'noisy' && rows[2].who === '127.0.0.1 · http://x' && rows[4].who === null && rows[4].reason === null,
      'who = row.who, else ip · origin, else null; reason = row.reason or null');
    const Ez = engine();
    const z = Ez.muteChanges({ limit: 50 });
    ok(z.ok === true && Array.isArray(z.changes) && z.changes.length === 0 && z.total === 0, 'no mute-changes.jsonl yet → changes: [] (not an error)');
  }

  // the page follows the shell rules
  const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'alerts.html'), 'utf8');
  const rail = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'rail.js'), 'utf8');
  ok(/h: '\/alerts\.html'/.test(rail), 'the rail lists /alerts.html');
  ok((page.match(/<[a-z][^>]*\sdata-fit(?=[\s>=])/gi) || []).length === 1 && /js\/fit\.js/.test(page) && /js\/rail\.js/.test(page), 'alerts.html: one data-fit region, fit.js and rail.js');
  const _linksIdx = page.indexOf('/js/links.js');
  const _scriptPos = (page.match(/<script>[\r\n]/g) || []).map(m => page.indexOf(m));
  ok(_linksIdx > -1 && (_scriptPos.length === 0 || _linksIdx < Math.min(..._scriptPos)), 'links.js is loaded before the first inline script');
  ok(/AudioContext/.test(page) && /EventSource/.test(page) && /toast/.test(page), 'toast + WebAudio sound + live stream on the page');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n} passed`);
}
