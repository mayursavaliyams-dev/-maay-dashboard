'use strict';
/* @test:unit @test:integration @test:regression — T37 alert scorecard (alert-scorecard.js), T38 INFO_ONLY flag
   (alerts-engine rules.<id>.infoOnly) and the PC-restart note (restart-note.js, rule pcRestart).
   Everything runs in temp folders with synthetic fixtures: the real data/, config/alerts.json and data/logs are never
   read for writing. No network, no broker, no order code. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };

const ROOT = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alert-scorecard-'));
const SC = require(path.join(ROOT, 'alert-scorecard.js'));
const AE = require(path.join(ROOT, 'alerts-engine.js'));
const RN = require(path.join(ROOT, 'restart-note.js'));
const { AlertsEngine, validateConfig, RULE, INFO_ONLY, isInfoOnly } = AE;
console.log('alert-scorecard / INFO_ONLY / restart-note\n');

const IST = 330 * 60000;
const D = '2026-10-09';
const at = (h, m, s = 20) => Date.parse(`${D}T00:00:00Z`) - IST + ((h * 60 + m) * 60 + s) * 1000;
const minuteStart = (h, m) => Date.parse(`${D}T00:00:00Z`) - IST + (h * 60 + m) * 60e3;

/* ── 1 · pure helpers ── */
{
  ok(SC.scoreBucket(null) === 'no score' && SC.scoreBucket(3) === '1-4' && SC.scoreBucket(6) === '5-6' && SC.scoreBucket(8) === '7-8' && SC.scoreBucket(10) === '9-10', 'score buckets: none / 1-4 / 5-6 / 7-8 / 9-10');
  ok(SC.pf([100, -50]) === 2 && SC.pf([10]) === Infinity && SC.pf([]) === null && SC.pf([-5]) === 0, 'PF: Σwins ÷ Σ|losses|; wins without losses = Infinity; nothing = null (never 0 for "no data")');
  ok(SC.stepOf([100, 150, 200, 250]) === 50 && SC.nearestStrike([100, 150, 200], 160) === 150 && SC.nearestStrike([100, 150, 200], 300) === null, 'strike grid: step 50; nearest within half a step, outside the stored ladder → null');
  ok(SC.mirrorTarget(22000, 22100) === 21900, 'random side keeps the distance from spot: CE 22100 @ 22000 ↔ PE 21900');
  const leg1 = SC.legOf({ rule: 'volBurst', contract: { sym: 'NIFTY', type: 'PE', strike: 22000, expiry: '2026-10-13' }, fields: {} });
  const leg2 = SC.legOf({ rule: 'emaCross', subject: 'ABC', fields: { side: 'CALL' } });
  const leg3 = SC.legOf({ rule: 'heavyWriting', subject: 'ABC 100 CE', fields: { side: 'n/a (descriptive)', writing: { cls: 'CW', type: 'CE', strike: 100 } } });
  const leg4 = SC.legOf({ rule: 'writersCovering', subject: 'ABC 100 PE', fields: { writing: { cls: 'PSC', type: 'PE', strike: 100 } } });
  const leg5 = SC.legOf({ rule: 'silentBuildup', subject: 'NIFTY', fields: { side: 'n/a (direction unknown)' } });
  ok(leg1.kind === 'contract' && leg2.kind === 'side' && leg2.type === 'CE' && leg3.kind === 'underlying' && leg3.dir === -1 && leg4.kind === 'contract' && leg4.type === 'PE' && leg5.kind === 'underlying' && leg5.dir === null,
    'legs: contract / side→ATM / heavyWriting → underlying signed by the writing reading (CW = down) / covering → the covered contract / no side → unsigned underlying');
  ok(SC.symOf({ subject: 'SENSEX CE wall' }) === 'SENSEX' && SC.symOf({ contract: { sym: 'WIPRO' } }) === 'WIPRO' && SC.symOf({ subject: null }) === null, 'symbol from contract or the first word of the subject');
  const pairs = Array.from({ length: 40 }, (_, i) => [i % 3 === 0 ? 500 : -100, i % 3 === 0 ? -100 : 500]);
  const R1 = SC.randomSide(pairs, { iter: 500, seed: 7 }), R2 = SC.randomSide(pairs, { iter: 500, seed: 7 });
  ok(R1.p95 === R2.p95 && R1.pct === R2.pct && R1.b0 === R2.b0, 'random-side bootstrap is reproducible (seeded)');
  const good = Array.from({ length: 40 }, () => [300, -300]);
  const bad = Array.from({ length: 40 }, () => [-300, 300]);
  ok(SC.randomSide(good, { iter: 500, seed: 1 }).beats === true && SC.randomSide(bad, { iter: 500, seed: 1 }).beats === false, 'a rule that always picks the winning side beats p95 of random; the losing side does not');
}

/* ── 2 · tradeOn: reference = the alert premium, path strictly after the alert minute, SL first ── */
{
  const bars = [];
  const add = (h, m, o, hi, lo, c) => bars.push({ t: minuteStart(h, m), m: h * 60 + m, o, h: hi, l: lo, c });
  add(10, 0, 100, 100, 100, 100); add(10, 1, 100, 101, 99, 100);
  add(10, 2, 100, 250, 100, 240);            // after the alert: 2.4X high
  add(10, 3, 240, 250, 230, 245); add(10, 4, 245, 246, 244, 245);
  const ctx = { day: D, sym: 'NIFTY', DATA: { spreadPct: () => ({ pct: 0 }), sessionsTo: () => 2 }, lot: 10, capital: 25000, tick: 0.05, slipTicks: 0, staleMin: 3,
    cfg: { slPct: 30, targetPct: 60, partialPct: 40, partialQtyPct: 50, squareOffMin: 15 * 60 + 15, tfMin: 1 }, spotAt: () => 22000, step: 50, expiry: '2026-10-13', trail: () => () => false };
  const r = SC.tradeOn({ bars, type: 'CE', strike: 22000, src: 'fixture' }, { at: at(10, 1) }, ctx, 100);
  ok(r.measured && r.fill === 100 && r.reached2x && r.maxMult === 2.5 && r.exitWhy === 'target' && r.netRs > 0, 'alert at 10:01 with premium ₹100 → fill 100, path from 10:02: 2.5X high, target +60% hit, net ₹ > 0');
  const r0 = SC.tradeOn({ bars, type: 'CE', strike: 22000, src: 'fixture' }, { at: at(10, 1) }, { ...ctx, capital: 500 }, 100);
  ok(r0.measured && r0.zeroLot && r0.netRs === null && r0.reached2x, '₹ capital below one lot → "0-lot": multiples still measured, no ₹ result (never a fake 0)');
  const none = SC.tradeOn({ bars: [], type: 'CE', strike: 22000, src: 'fixture' }, { at: at(10, 1) }, ctx, null);
  ok(none.measured === false && /no premium/.test(none.why), 'no stored premium → unmeasured with the reason');
}

/* ── 3 · build() on a fixture day: index opt-candles, a contract alert + random mirror, an underlying alert, n < 30 ── */
{
  const dir = fs.mkdtempSync(path.join(tmp, 'fx-'));
  const ad = path.join(dir, 'alerts'), oc = path.join(dir, 'opt'), bw = path.join(dir, 'bw');
  fs.mkdirSync(ad); fs.mkdirSync(oc); fs.mkdirSync(bw);
  const series = {};
  const mk = (base, drift) => { const a = []; for (let m = 9 * 60 + 15; m < 15 * 60 + 30; m++) { const v = Math.max(1, base + drift * (m - 600)); a.push([minuteStart(0, m), v, v * 1.01, v * 0.99, v]); } return a; };
  series['NIFTY|22000|CE'] = mk(100, 0.3); series['NIFTY|22000|PE'] = mk(100, -0.2);
  series['NIFTY|22050|CE'] = mk(80, 0.3); series['NIFTY|21950|PE'] = mk(80, -0.2);
  fs.writeFileSync(path.join(oc, `${D}.json`), JSON.stringify({ date: D, series }));
  const rows = [
    { id: 'a1', at: at(10, 30), day: D, hm: '10:30', rule: 'volBurst', priority: 'P2', contract: { sym: 'NIFTY', type: 'CE', strike: 22000, expiry: '2026-10-13' }, fields: { premium: 100 + 0.3 * 30, side: 'CALL' } },
    { id: 'a2', at: at(11, 0), day: D, hm: '11:00', rule: 'silentBuildup', priority: 'P1', subject: 'NIFTY', fields: { side: 'n/a (direction unknown)' } },
    { id: 'a3', at: at(11, 0), day: D, hm: '11:00', rule: 'posPremium', priority: 'P3', contract: { sym: 'NIFTY', type: 'CE', strike: 22000 }, fields: {} },
  ];
  fs.writeFileSync(path.join(ad, `alerts-${D}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  fs.writeFileSync(path.join(ad, `alerts-${D}.quarantine-x.jsonl`), JSON.stringify(rows[0]) + '\n');
  const spotRows = []; for (let m = 9 * 60 + 15; m < 15 * 60 + 30; m++) { const v = 22000 + (m - 630); spotRows.push({ ts: minuteStart(0, m), m, open: v, high: v + 1, low: v - 1, close: v }); }
  const DATA = { spreadPct: () => ({ pct: 0.5 }), sessionsTo: () => 2, lotOn: () => ({ lot: 65 }), expiryOn: () => ({ expiry: '2026-10-13' }), loadSpot1m: () => new Map([[D, spotRows]]) };
  const exit = { slipTicks: 2, cfg: { slPct: 30, targetPct: 60, partialPct: 40, partialQtyPct: 50, squareOffMin: 15 * 60 + 15, tfMin: 1 }, trail: { ema: 21, stLen: 10, stMult: 3 } };
  const res = SC.build({ alertsDir: ad, optCandlesDir: oc, blastMinDir: bw, DATA, exit, iter: 200, from: D, to: D });
  const r1 = res.rows.find((r) => r.id === 'a1'), r2 = res.rows.find((r) => r.id === 'a2'), r3 = res.rows.find((r) => r.id === 'a3');
  ok(res.days.length === 1 && res.headline.alerts === 3, 'only alerts-<day>.jsonl is read (a quarantine file is not an alert log)');
  ok(r1.own.measured && r1.own.refFrom === 'the premium on the alert' && r1.rnd.measured && r1.rnd.type === 'PE' && r1.rnd.strike === 22000, 'contract alert measured on its own premium; the random side is the PE at the same distance from spot');
  ok(r2.und && r2.und.measured && r2.und.signedPct === null && r2.leg.kind === 'underlying', 'no side / no strike → underlying move measured (unsigned) and said so');
  ok(r3.own === null && /not an entry/.test(r3.why), 'P3 is counted but never traded');
  const g = res.byRule.find((x) => x.key === 'volBurst');
  ok(g.verdict.basis === 'Not enough data' && g.verdict.beatsRandom === null && res.infoOnlyCandidates.length === 0, 'n < 30 → "Not enough data", no verdict, never an INFO_ONLY candidate');
  const file = path.join(dir, 'scorecard.json'); SC.write(res, file);
  const saved = SC.readSaved(file); const full = SC.readSaved(file, { rows: true });
  ok(saved.ok && !saved.rows && saved.rowsOmitted === 3 && Array.isArray(full.rows) && full.rows.length === 3, 'readSaved: rows omitted unless asked (API ?rows=1)');
  ok(SC.readSaved(path.join(dir, 'none.json')).error === 'NOT_BUILT', 'not built yet → NOT_BUILT (the API answers 404), never an empty scorecard');
}

/* ── 4 · T38 INFO_ONLY flag in the alerts engine ── */
const inboxSent = [];
function engine() {
  const dir = fs.mkdtempSync(path.join(tmp, 'eng-'));
  return new AlertsEngine({ now: () => at(10, 0), dir, configFile: path.join(dir, 'alerts.json'), noBuild: true, telegram: null,
    inbox: { send: async (x) => { inboxSent.push(x); return { delivered: true }; } }, writingFlow: {}, mismatch: {},
    dirs: { optCandles: dir, blastMin: dir, newsPanel: dir, newsReport: dir, buzz: dir, boardMeetings: path.join(dir, 'bm.json'), ledgers: [], stockOptions: dir } });
}
{
  ok(validateConfig({ rules: { volBurst: { infoOnly: true } } }).ok && validateConfig({ rules: { volBurst: { infoOnly: true } } }).config.rules.volBurst.infoOnly === true, 'rules.<id>.infoOnly = true is accepted for a P2 rule');
  ok(!('infoOnly' in validateConfig({}).config.rules.volBurst), 'absent by default (a file without the key is unchanged)');
  for (const id of Object.keys(RULE).filter((k) => RULE[k].p === 'P3')) {
    const v = validateConfig({ rules: { [id]: { infoOnly: true } } });
    assert.ok(!v.ok && v.errors.join().includes('LOCKED'), id);
  }
  ok(true, 'every P3 rule refuses infoOnly (LOCKED: P3 risk & exit alerts are never INFO_ONLY)');
  ok(!validateConfig({ rules: { volBurst: { infoOnly: 'yes' } } }).ok, 'a non-boolean infoOnly is refused, not coerced');

  const E = engine();
  const s1 = E.saveConfig({ ...E.cfg, cap: { p2TradePerDay: 1, p2OverflowMinScore: 9 }, rules: { ...E.cfg.rules, volBurst: { ...E.cfg.rules.volBurst, infoOnly: true } } },
    { who: 'owner order 2026-10-11 T38', reason: 'test: n 50, PF 0.12 vs B0 0.14 (pct 70)' });
  ok(s1.ok && E.cfg.rules.volBurst.infoOnly === true, 'the flag is saved through the logged settings path');
  const log = fs.readFileSync(path.join(E.dir, 'config-changes.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  ok(log.some((r) => r.key === 'rules.volBurst.infoOnly' && r.new === true && r.op === 'add' && r.who === 'owner order 2026-10-11 T38' && /PF 0\.12/.test(r.reason)), 'config-changes.jsonl row: key, new value, who, reason (config-guard sees a logged change)');
  E._resetDay(D);
  const before = inboxSent.length;
  const a = E.emit({ rule: 'volBurst', contract: { sym: 'NIFTY', type: 'CE', strike: 22000, expiry: '2026-10-13' }, price: 100, fields: { premium: 100, side: 'CALL' } }, at(10, 0));
  ok(a && isInfoOnly(a) && a.held === INFO_ONLY && a.delivered.length === 0 && a.sound === 'none' && a.text.startsWith('[INFO_ONLY]') && inboxSent.length === before, 'an INFO_ONLY alert is logged with the tag, never delivered (no inbox, no toast, no sound)');
  ok(!a.p2Trade && E.p2Cap.deliveredP2Trade === 0 && E.p2Cap.cappedP2Trade === 0, 'and never counted against the daily P2 cap');
  const f = E.feed({ day: D });
  ok(f.rows.some((r) => r.id === a.id && r.infoOnly === true), 'it is listed in the feed (visible with INFO_ONLY), unlike an owner-muted alert');
  const lines = fs.readFileSync(E.logFile(D), 'utf8').trim().split('\n').map(JSON.parse);
  ok(lines.some((r) => r.id === a.id && r.infoOnly === true), 'and written to alerts-<day>.jsonl (the scorecard keeps measuring it)');
  const b = E.emit({ rule: 'emaCross', subject: 'ABC', fields: { side: 'CALL', score: '8/10' } }, at(10, 1));
  ok(b && !b.held && b.p2Trade && E.p2Cap.deliveredP2Trade === 1, 'a rule without the flag is delivered and counts against the cap as before');
  const c = E.emit({ rule: 'trailExit', contract: { sym: 'NIFTY', type: 'CE', strike: 22000 }, fields: {} }, at(10, 2));
  ok(c && !c.infoOnly, 'a P3 alert is never INFO_ONLY');
  const s2 = E.saveConfig({ ...E.cfg, rules: { ...E.cfg.rules, volBurst: { on: true, mult: E.cfg.rules.volBurst.mult, bars: 20, minVolumeLots: 20, minAvgLots: 1 } } }, { who: 'test', reason: 'beats B0 again' });
  const log2 = fs.readFileSync(path.join(E.dir, 'config-changes.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  ok(s2.ok && !E.cfg.rules.volBurst.infoOnly && log2.some((r) => r.key === 'rules.volBurst.infoOnly' && r.op === 'del'), 'switching back on is logged too (op del)');
  /* the REAL config (read only): every infoOnly rule is non-P3 and has a logged T38 row */
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'alerts.json'), 'utf8'));
  const flagged = Object.entries(real.rules || {}).filter(([, r]) => r && r.infoOnly === true).map(([id]) => id);
  let logged = []; try { logged = fs.readFileSync(path.join(ROOT, 'data', 'alerts-engine', 'config-changes.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch (e) { logged = []; }
  ok(flagged.every((id) => RULE[id] && RULE[id].p !== 'P3' && logged.some((r) => r.key === `rules.${id}.infoOnly` && r.new === true && r.reason)), `config/alerts.json: ${flagged.length} INFO_ONLY rule(s), none P3, each with a logged reason`);
}

/* ── 5 · restart-note (pcRestart, P4) ── */
{
  ok(RULE.pcRestart && RULE.pcRestart.p === 'P4' && RULE.pcRestart.n === 37 && validateConfig({}).config.rules.pcRestart.on === true, 'rule 37 pcRestart is registered, P4, on by default');
  const now = at(21, 6);
  ok(RN.decide({ now, uptimeSec: 300, exit: { clean: true, why: 'clean' } }).raise === true, 'machine up 5 min → raise (PC restart) even after a clean stop');
  ok(RN.decide({ now, uptimeSec: 7200, exit: { clean: false, why: 'no marker' } }).raise === true, 'previous run not clean → raise');
  ok(RN.decide({ now, uptimeSec: 7200, exit: { clean: true, why: 'clean' } }).raise === false, 'clean stop on a long-running PC → no note');

  const logDir = fs.mkdtempSync(path.join(tmp, 'logs-'));
  const E = engine(); E._resetDay(D);
  const quiet = { warn: () => {}, log: () => {} };
  const r1 = RN.startupCheck({ engine: E, logDir, now, uptimeSec: 240, log: quiet });
  const notes = fs.readFileSync(path.join(logDir, 'restart-notes.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  ok(r1.raise && r1.alert && r1.alert.id && /^Resume autopilot: PC restarted at 2026-10-09 21:02 IST — open the S1\/S2 Claude Code sessions$/.test(r1.alert.title), 'ONE P4 alert "Resume autopilot: PC restarted at <machine boot time> — open the S1/S2 Claude Code sessions"');
  const a = E.feed({ day: D }).rows.find((x) => x.rule === 'pcRestart');
  ok(a && a.priority === 'P4' && a.held === 'silent (log + summary)', 'raised through the alerts engine as P4 (logged + feed, not pushed)');
  ok(notes.length === 1 && notes[0].kind === 'PC_RESTART' && notes[0].alertId === a.id && notes[0].uptimeSec === 240, 'and one line in restart-notes.jsonl for the DAILY-REPORT');
  fs.writeFileSync(path.join(logDir, 'last-shutdown.json'), JSON.stringify({ at: new Date(now - 60e3).toISOString(), signal: 'SIGINT', pid: 1 }));
  const r2 = RN.startupCheck({ engine: E, logDir, now: now + 3600e3, uptimeSec: 7200, log: quiet });
  ok(!r2.raise && r2.alert === null && RN.readNotes({ logDir }).total === 1, 'a clean restart with the PC up for 2 h → no alert, no note');
  ok(fs.existsSync(path.join(logDir, 'last-shutdown.json')) && !JSON.parse(fs.readFileSync(path.join(logDir, 'last-shutdown.json'), 'utf8')).consumedBy, 'the clean-shutdown marker is only READ (boot-reasons.js consumes it)');
  fs.writeFileSync(path.join(logDir, 'last-shutdown.json'), JSON.stringify({ at: 'x', signal: 'SIGINT', consumedBy: 'abc' }));
  const r3 = RN.startupCheck({ engine: null, logDir, now: now + 7200e3, uptimeSec: 7200, log: quiet });
  ok(r3.raise && r3.uncleanExit && r3.alert.notEmitted === 'no alerts engine' && RN.readNotes({ logDir }).rows[0].kind === 'UNCLEAN_EXIT', 'a consumed (stale) marker = the previous run did not stop cleanly → note UNCLEAN_EXIT (no engine → said so)');
}

/* ── 6 · the mount: GET /api/alerts-engine/scorecard and /api/restart-notes are registered ── */
{
  const src = fs.readFileSync(path.join(ROOT, 'alerts-engine.mount.js'), 'utf8');
  ok(/app\.get\('\/api\/alerts-engine\/scorecard'/.test(src) && !/app\.post\('\/api\/alerts-engine\/scorecard'/.test(src), 'GET /api/alerts-engine/scorecard is mounted, read only (no POST)');
  ok(/RN\.startupCheck\(\{ engine: E \}\)/.test(src) && /!deps\.noTimer && deps\.restartNote !== false/.test(src), 'restart-note runs once at the bot start (production switch, like config-guard / token-sources)');
  ok(!/require\(\s*['"]\.\/alert-scorecard/.test(src), 'the bot does not load the scorecard builder (backtest code stays out of the runtime require graph)');
  /* call the real handler with a fake app */
  const routes = {}; const app = { get: (p, ...h) => { routes['GET ' + p] = h[h.length - 1]; }, post: (p, ...h) => { routes['POST ' + p] = h[h.length - 1]; } };
  const E = engine();
  require(path.join(ROOT, 'alerts-engine.mount.js')).mount(app, { engine: E, noTimer: true, noBuild: true, configGuard: false, tokenSources: false });
  const call = (q) => { let out = null; const res = { status(c) { this.c = c; return this; }, json(j) { out = { c: this.c || 200, j }; return this; } }; routes['GET /api/alerts-engine/scorecard']({ query: q }, res); return out; };
  ok(call({}).c === 404 && call({}).j.error === 'NOT_BUILT', 'GET /api/alerts-engine/scorecard → 404 NOT_BUILT before the first build');
  fs.writeFileSync(path.join(E.dir, 'scorecard.json'), JSON.stringify({ ok: true, headline: { alerts: 2 }, rows: [{ id: 'x' }, { id: 'y' }] }));
  const g1 = call({}), g2 = call({ rows: '1' });
  ok(g1.c === 200 && g1.j.headline.alerts === 2 && !g1.j.rows && g1.j.rowsOmitted === 2 && g2.j.rows.length === 2, 'GET serves the saved scorecard; per-alert rows only with ?rows=1');
  ok(typeof routes['GET /api/restart-notes'] === 'function', 'GET /api/restart-notes is mounted with the engine');
  /* T132: ?bars=official reads scorecard-official.json; the label comes from the file */
  ok(call({ bars: 'official' }).c === 404 && /--bars official/.test(call({ bars: 'official' }).j.note), 'GET ?bars=official → 404 NOT_BUILT with the build command before the official build');
  fs.writeFileSync(path.join(E.dir, 'scorecard-official.json'), JSON.stringify({ ok: true, bars: 'official', headline: { alerts: 5 }, rows: [{ id: 'z' }] }));
  const g3 = call({ bars: 'official' }), g4 = call({});
  ok(g3.c === 200 && g3.j.bars === 'official' && g3.j.headline.alerts === 5 && g3.j.rowsOmitted === 1, 'GET ?bars=official serves the official scorecard labelled bars:"official"');
  ok(g4.j.bars === 'sampled' && g4.j.headline.alerts === 2, 'the default route still serves the sampled scorecard labelled bars:"sampled"');
  const cap = (q) => { let out = null; const res = { status(c) { this.c = c; return this; }, json(j) { out = { c: this.c || 200, j }; return this; } }; routes['GET /api/alerts-engine/capture']({ query: q }, res); return out; };
  ok(cap({ bars: 'official' }).c === 400, 'GET capture?bars=official without a day → 400 (no newest-file guess)');
}

/* ── 7 · T132: build() on OFFICIAL bars — same universe, bars swapped, a contract without official bars is unmeasured ── */
{
  const dir = fs.mkdtempSync(path.join(tmp, 'off-'));
  const ad = path.join(dir, 'alerts'), oc = path.join(dir, 'opt'), bw = path.join(dir, 'bw');
  fs.mkdirSync(ad); fs.mkdirSync(oc); fs.mkdirSync(bw);
  const mk = (base, drift) => { const a = []; for (let m = 9 * 60 + 15; m < 15 * 60 + 30; m++) { const v = Math.max(1, base + drift * (m - 600)); a.push([minuteStart(0, m), v, v * 1.01, v * 0.99, v]); } return a; };
  const series = { 'NIFTY|22000|CE': mk(100, 0.3), 'NIFTY|22000|PE': mk(100, -0.2), 'NIFTY|22050|CE': mk(80, 0.3), 'NIFTY|21950|PE': mk(80, -0.2) };
  fs.writeFileSync(path.join(oc, `${D}.json`), JSON.stringify({ date: D, series }));
  const alerts = [{ id: 'o1', at: at(10, 30), day: D, hm: '10:30', rule: 'volBurst', priority: 'P2', contract: { sym: 'NIFTY', type: 'CE', strike: 22000, expiry: '2026-10-13' }, fields: { premium: 109, side: 'CALL' } }];
  fs.writeFileSync(path.join(ad, `alerts-${D}.jsonl`), alerts.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const spotRows = []; for (let m = 9 * 60 + 15; m < 15 * 60 + 30; m++) { const v = 22000 + (m - 630); spotRows.push({ ts: minuteStart(0, m), m, open: v, high: v + 1, low: v - 1, close: v }); }
  const DATA = { spreadPct: () => ({ pct: 0.5 }), sessionsTo: () => 2, lotOn: () => ({ lot: 65 }), expiryOn: () => ({ expiry: '2026-10-13' }), loadSpot1m: () => new Map([[D, spotRows]]) };
  const exit = { slipTicks: 2, cfg: { slPct: 30, targetPct: 60, partialPct: 40, partialQtyPct: 50, squareOffMin: 15 * 60 + 15, tfMin: 1 }, trail: { ema: 21, stLen: 10, stMult: 3 } };
  /* official CE 22000: the same path but a 12:00 spike to 3× the fill → 2X reached only on the official bars */
  const offCE = series['NIFTY|22000|CE'].map(([t, o, h, l, c]) => ({ t, o, h: Math.round((t === minuteStart(0, 12 * 60) ? 400 : h) * 100) / 100, l, c, v: 650 }));
  const officialLoader = (day) => ({ ok: true, day, bars: 'official', contracts: 1, get: (sym, type, strike) => (sym === 'NIFTY' && type === 'CE' && strike === 22000 ? offCE : null), missingWhy: () => 'official 1-min not fetched (test)' });
  const samp = SC.build({ alertsDir: ad, optCandlesDir: oc, blastMinDir: bw, DATA, exit, iter: 50, from: D, to: D });
  const off = SC.build({ alertsDir: ad, optCandlesDir: oc, blastMinDir: bw, DATA, exit, iter: 50, from: D, to: D, bars: 'official', officialLoader });
  const s1 = samp.rows[0], o1 = off.rows[0];
  ok(samp.bars === 'sampled' && off.bars === 'official' && off.spotSource === 'official', 'the result says which bars it was built on (sampled / official)');
  ok(o1.own.measured && o1.own.src === 'Dhan official 1-min OHLC' && o1.own.reached2x === true && s1.own.reached2x === false, 'own leg priced on the official bars (the spike only official bars see → 2X)');
  ok(o1.own.ref === s1.own.ref && o1.own.fill === s1.own.fill, 'same entry rule on both sides (reference = the premium on the alert, same fill)');
  ok(!o1.rnd.measured && o1.rnd.why === 'official 1-min not fetched (test)' && s1.rnd.measured, 'the mirror with no official bars is UNMEASURED with the reason — never priced on sampled bars');
  const cov = off.days[0].officialCoverage;
  ok(cov.index.contracts === 4 && cov.index.official === 1 && cov.index.pct === 25 && off.officialCoverage.index.pct === 25, 'coverage per day and pooled: 1 of 4 index contracts official (25 %)');
  ok(/official/.test(off.method.premiumSources.index) && /never priced on sampled/.test(off.method.premiumSources.missing), 'method states the official source and the no-mixing rule');
  ok(SC.OUT_FILE_OFFICIAL.endsWith(path.join('alerts-engine', 'scorecard-official.json')), 'official results are written to scorecard-official.json (the sampled file is untouched)');
}

console.log(`\n${n} passed`);
