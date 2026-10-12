'use strict';
/* @test:unit @test:regression — T72: the §8 alert types that had no engine rule — #6 squeeze reversal at an OI wall
   (rule 38, P1), #8 reversal TOP/BOTTOM with success % and n (rule 39, P2), #19 reversal against an open paper trade =
   exit warning (rule 40, P3). Each: fires on a fixture, a no-look-ahead poison test (a forming bar / a future poll / a
   future decision never changes the answer), and the INFO_ONLY delivery behaviour (#6/#8 INFO_ONLY by default, #19 never).
   Also T71: settings rules[].spec8, summary rows[].chart + at (incl. a summary saved before T71). No network; temp dirs. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const AE = require('../alerts-engine.js');
const SC = require('../alert-scorecard.js');
const F = require('./fixtures/t72-fixture.js');
const { AlertsEngine, RULE, validateConfig, defaultConfig, INFO_ONLY } = AE;
const { D, T } = F;

console.log('alerts-engine T72 / T71\n');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-t72-'));
const inbox = [];
let clock = T(10, 35, 20);
function engine(extra = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, 'eng-'));
  const dirs = { optCandles: path.join(dir, 'oc'), blastMin: path.join(dir, 'bm'), newsPanel: path.join(dir, 'np'), boardMeetings: path.join(dir, 'bm.json'), ledgers: [], stockOptions: path.join(dir, 'so') };
  const E = new AlertsEngine({ now: () => clock, dir, configFile: path.join(dir, 'alerts.json'), dirs, noBuild: true, telegram: null,
    inbox: { send: async (x) => { inbox.push(x); return { delivered: true }; } }, lotOf: () => 65, ...extra });
  E._resetDay(D);
  return E;
}
const ctxOf = (t, extra = {}) => { clock = t; const m = new Date(t + 5.5 * 3600e3); return { t, day: D, m: m.getUTCHours() * 60 + m.getUTCMinutes(), tradingDay: true, chains: {}, candles: { tf5: {} }, positions: null, ...extra }; };

/* ════ registry + config ════ */
{
  ok(RULE.squeezeReversal.n === 38 && RULE.squeezeReversal.p === 'P1' && RULE.reversalTopBottom.n === 39 && RULE.reversalTopBottom.p === 'P2' && RULE.revAgainstOpen.n === 40 && RULE.revAgainstOpen.p === 'P3',
    'rules 38 (§8 #6, P1), 39 (§8 #8, P2), 40 (§8 #19, P3) are registered');
  const d = defaultConfig().rules;
  ok(d.squeezeReversal.infoOnly === true && d.reversalTopBottom.infoOnly === true && !('infoOnly' in d.revAgainstOpen), 'a config without the key: #6 and #8 are INFO_ONLY (unmeasured new rules), #19 is not');
  ok(validateConfig({}).config.rules.squeezeReversal.infoOnly === true, 'the validator keeps the safe default when the file has no infoOnly');
  const off = validateConfig({ rules: { squeezeReversal: { infoOnly: false } } });
  ok(off.ok && off.config.rules.squeezeReversal.infoOnly === false, 'an explicit infoOnly:false is kept (written out, so it survives a reload)');
  const p3 = validateConfig({ rules: { revAgainstOpen: { infoOnly: true } } });
  ok(!p3.ok && /LOCKED/.test(p3.errors.join()), 'rule 40 is P3: infoOnly is refused (LOCKED)');
  ok(AE.P2_TRADE_RULES.includes('reversalTopBottom'), 'rule 39 names a side → counted in the daily P2 trade cap when delivered');
}

/* ════ §8 #6 — squeeze reversal at an OI wall ════ */
{
  const run = (bars, polls, t = T(10, 35, 20)) => { const E = engine(); E.hist.chain.NIFTY = polls; return { E, out: E.evSqueezeReversal(ctxOf(t, { candles: { tf5: { NIFTY: bars } } })) }; };
  const { E, out } = run(F.niftyBars(), F.niftyPolls());
  const a = out.find((x) => x.rule === 'squeezeReversal');
  ok(out.length === 1 && a && a.fields.side === 'PUT' && /25000 CE wall/.test(a.subject) && a.fields.reversal.type === 'TOP' && a.fields.reversal.dropPct === 5,
    'fires on the fixture: session high 24998 at the 25000 CE wall, wall OI −5% in 15 min, wall held, 10:30 close < 10:25 low → PUT');
  ok(/at=\d+/.test(a.chart) && new URLSearchParams(a.chart.split('?')[1]).get('at') === String(T(10, 25) / 1000), 'the chart link opens at the exact extreme candle (10:25)');
  ok(E.evSqueezeReversal(ctxOf(T(10, 35, 40), { candles: { tf5: { NIFTY: F.niftyBars() } } })).length === 0, 'one decision per closed bar (the same bar is not re-decided)');
  /* poison: a forming 10:35 bar (high 25200, close 24700) and a future 10:38 poll with the wall moved to 25100 */
  const pz = run(F.niftyBars({ forming: [24940, 25200, 24690, 24700] }), F.niftyPolls({ future: { ceStrike: 25100, ceOi: 2e6 } })).out;
  ok(pz.length === 1 && JSON.stringify(pz[0].fields) === JSON.stringify(a.fields), 'no look-ahead: a forming bar and a future poll in the inputs leave the answer unchanged');
  const pz2 = run(F.niftyBars({ confirm: false, forming: [24970, 24972, 24800, 24810] }), F.niftyPolls()).out;
  ok(pz2.length === 0, 'no repaint: an unconfirmed 10:30 bar does not fire even though the FORMING bar would confirm it');
  ok(run(F.niftyBars(), [F.poll(T(10, 14, 30)), F.poll(T(10, 29, 30)), F.poll(T(10, 35, 10), { ceStrike: 25100 })]).out.length === 0, 'the wall moved by the confirmation → not a reversal at the wall');
  ok(run(F.niftyBars(), [F.poll(T(10, 14, 30)), F.poll(T(10, 29, 30), { ceOi: 9.9e5 }), F.poll(T(10, 35, 10))]).out.length === 0, 'no covering (OI −1% < unwindPct 2%) → no squeeze, no alert');
  /* delivery: INFO_ONLY by default — listed with the tag, held, never in the inbox */
  const n0 = inbox.length; const al = E.emit(a, T(10, 35, 20));
  ok(al && al.infoOnly === true && al.held === INFO_ONLY && al.sound === 'none' && inbox.length === n0 && /^\[INFO_ONLY\]/.test(al.text), 'INFO_ONLY: logged + listed with the tag, not delivered (no inbox, no sound)');
  ok(E.feed({ day: D }).rows.some((x) => x.id === al.id) && fs.readFileSync(E.logFile(D), 'utf8').includes(al.id), 'still in the feed and in alerts-<day>.jsonl (the scorecard measures it)');
  const leg = SC.legOf(al);
  ok(leg.kind === 'side' && leg.type === 'PE', 'the scorecard measures it as a PUT side → ATM PE at the alert minute (with the random-side B0)');
}

/* ════ §8 #8 — reversal TOP / BOTTOM (reversal-engine stubbed; the real engine is checked below) ════ */
{
  const seen = [];
  const rows = [F.revRow(), F.revRow({ id: 'future', decisionMs: T(10, 40), time: '10:40' }), F.revRow({ id: 'wait', side: 'WAIT' }), F.revRow({ id: 'nocf', signals: { confirmation: { v: false } } })];
  const E = engine({ reversalEngine: F.revStub(rows, seen) });
  const ctx = ctxOf(T(10, 35, 20), { candles: { tf5: { NIFTY: F.niftyBars({ forming: [24940, 25200, 24690, 24700] }) } } });
  const rv = E._revRows(ctx);
  ok(seen.length === 1 && seen[0].bars1m.every((b) => b.t + 5 * 60e3 <= ctx.t) && seen[0].bars1m.every((b) => b.v === null) && seen[0].nowMs === ctx.t,
    'the scan gets CLOSED bars only (the forming 10:35 bar is dropped), index volume null (never 0), nowMs = the evaluation time');
  ok(rv.rows.NIFTY.every((r) => r.decisionMs <= ctx.t) && !rv.rows.NIFTY.some((r) => r.id === 'future'), 'no look-ahead: a row decided after the evaluation time is dropped');
  const out = E.evReversalTopBottom(ctx, rv);
  ok(out.length === 1 && out[0].fields.side === 'PUT' && out[0].fields.success.n === 426 && /Stock 31% \(n=426/.test(out[0].fields.success.text) && /Option 5% \(n=413/.test(out[0].fields.success.text),
    'fires on the confirmed PUT row only, with the stock AND option success % and n');
  ok(/0\.576/.test(out[0].fields.extra3.join(' ')) && out[0].fields.reversal.verdictPass === false, 'the family walk-forward verdict (FAILED, PF 0.576) is on the alert');
  const al = E.emit(out[0], ctx.t);
  ok(al.infoOnly === true && al.held === INFO_ONLY && !al.p2Trade, 'INFO_ONLY by default: listed, not delivered, not counted in the P2 cap');
  ok(E.evReversalTopBottom(ctxOf(T(10, 50, 20), { candles: ctx.candles }), rv).length === 0, 'older than maxAgeMin (10) → not alerted again');
  /* the real reversal-engine on the fixture bars: the call path works and never returns a future decision */
  const Er = engine();
  const rr = Er._revRows(ctx);
  ok(rr.ok && Array.isArray(rr.rows.NIFTY) && rr.rows.NIFTY.every((r) => r.decisionMs <= ctx.t), `real reversal-engine scan of the closed bars: ${rr.rows.NIFTY ? rr.rows.NIFTY.length : 0} candidate row(s), none decided after the evaluation time`);
}

/* ════ §8 #19 — reversal against an open paper trade (P3 exit warning) ════ */
{
  const E = engine({ reversalEngine: F.revStub([F.revRow()]) });
  const ctx = (pos) => ctxOf(T(10, 35, 20), { candles: { tf5: { NIFTY: F.niftyBars() } }, positions: pos });
  const go = (pos) => { const c = ctx(pos); return E.evRevAgainstOpen(c, E._revRows(c)); };
  const out = go(F.longCe());
  ok(out.length === 1 && out[0].rule === 'revAgainstOpen' && out[0].contract.type === 'CE' && out[0].contract.strike === 25000 && out[0].fields.posDir === 'UP',
    'fires: a TOP reversal decided 10:35 against a long 25000 CE opened 10:00');
  ok(go(F.longCe(`${D}T05:08:00Z`)).length === 0, 'no look-ahead: a reversal decided BEFORE the entry (10:38) is not a warning for it');
  ok(go(F.longCe(undefined, { side: 'BUY_PE', type: 'PE', strike: 24900, px: 10 })).length === 0, 'a TOP is not against a long PE (same direction)');
  ok(go(F.longCe(undefined, { side: 'SELL_CE', type: 'CE', strike: 25100, px: 10 })).length === 0, 'a TOP agrees with a short CE (bearish) → no warning');
  ok(go(F.longCe(undefined, { side: 'SELL_PE', type: 'PE', strike: 24800, px: 10 })).length === 1, 'a TOP is against a short PE (bullish) → warning');
  const straddle = { ok: true, positions: [{ engine: 'x', inst: 'NIFTY', structure: 'SHORT_STRANGLE', legs: [{ side: 'SELL_CE', type: 'CE', strike: 25100, px: 10 }, { side: 'SELL_PE', type: 'PE', strike: 24800, px: 10 }], entryAt: `${D}T04:00:00Z` }] };
  ok(go(straddle).length === 0, 'a neutral short strangle has no direction to be against');
  const n0 = inbox.length; const al = E.emit(out[0], T(10, 35, 20));
  ok(al && !al.infoOnly && !al.held && al.priority === 'P3' && al.sound === 'beep' && inbox.length === n0 + 1, 'P3 is delivered (beep, inbox) — never INFO_ONLY');
  const E2 = engine({ reversalEngine: F.revStub([F.revRow()]) });
  E2.cfg.rules.revAgainstOpen.infoOnly = true;                 // even a hand-edited flag is ignored for P3
  ok(!E2.emit(out[0], T(10, 35, 20)).infoOnly, 'a P3 alert stays delivered even if a flag slipped into memory');
  /* the scorecard measures an exit warning by what holding on did */
  const ser = { type: 'CE', strike: 25000, src: 'x', bars: [[10, 35, 12], [10, 36, 11], [15, 14, 6]].map(([h, m, c]) => ({ t: T(h, m), m: h * 60 + m, o: c, h: c, l: c, c })) };
  const ew = SC.exitWarnOn(ser, al, false, { staleMin: 3, cfg: { squareOffMin: 15 * 60 + 15 } });
  ok(ew.measured && ew.holdPct === -50 && ew.warningRight === true, 'scorecard: long CE held 12 → 6 after the warning = −50%, the warning was right');
}

/* ════ T71 — settings spec8 + summary chart / at ════ */
(async () => {
  const E = engine();
  const S = E.settings();
  const by = Object.fromEntries(S.rules.map((r) => [r.id, r.spec8]));
  ok(by.writersCovering === 4 && by.oiWallSqueeze === 4 && by.squeezeReversal === 6 && by.reversalTopBottom === 8 && by.revAgainstOpen === 19 && by.rateLimit === 28, 'rules[].spec8: writersCovering → 4, the T72 rules → 6 / 8 / 19, rateLimit → 28');
  ok(by.newsDiagramScore === null && by.buzzConfirmed === null && by.pcRestart === null, 'rules the spec does not list → spec8 null');
  const covered = new Set(Object.values(by).filter((x) => x !== null)); ok([...Array(28)].every((_, i) => covered.has(i + 1)), 'every §8 type 1–28 now has at least one engine rule');
  const a = E.emit({ rule: 'ivSpike', subject: 'NIFTY', tag: 'INDEX', chart: '/chart-any.html?inst=NIFTY&tf=5&at=1', fields: {} }, T(10, 0));
  const row = E.summary(D).rows.find((x) => x.id === a.id);
  ok(row && row.at === T(10, 0) && row.chart === '/chart-any.html?inst=NIFTY&tf=5&at=1', 'summary rows[] carry at (ms) and the alert\'s own chart link');
  /* a summary saved BEFORE T71 (no chart / at) is joined from the day's log by id */
  fs.writeFileSync(path.join(E.dir, `summary-${D}.json`), JSON.stringify({ ok: true, day: D, rows: [{ id: a.id, rule: 'ivSpike' }, { id: 'gone', rule: 'x' }] }));
  const routes = {}; const app = { get: (p, h) => { routes[p] = h; }, post: () => {} };
  require('../alerts-engine.mount.js').mount(app, { engine: E, noTimer: true, noBuild: true });
  const j = await new Promise((resolve) => routes['/api/alerts-engine/summary']({ query: { day: D } }, { status() { return this; }, json: resolve }));
  ok(j.saved && j.rows[0].at === T(10, 0) && /at=1$/.test(j.rows[0].chart) && j.rows[1].chart === null && j.rows[1].at === null, 'GET /summary: an old saved summary gets chart + at from alerts-<day>.jsonl (null when the alert is gone)');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
