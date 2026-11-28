'use strict';
/**
 * tools/one-side-12m-validate.js — out-of-sample test of the LIVE one-side detector over 12 months.  (Claude, 2026-11-15)
 * Owner: "ONE SIDE TRACKING NE POSSIBLE BANAVO, PERFECT TESTING SATHE".
 *
 * Replays the SAME code the bot runs (stock-paper-movement.js via tools/stock-weekly-replay.js, FINAL 3-minute bars from
 * Dhan 1-minute rows, decision 5 s after each close) on bt-data/ema-st-12m/ (20 large F&O stocks, 2025-11-14..2026-11-13).
 * Per stock it writes outputs/one-side-12m/<SYM>.json: every ONE_SIDE_TRANSITION / SUPERTREND_EMA event with the
 * features the 2026-11-13 study used (fromOpenPct, movePct, minutesFromOpen, relVol, gapPct) and outcomes
 * (m30, m60, eod, mfe, mae from the next-minute open), plus every stock-day's open-to-last move.
 * Offline. No network, no broker, nothing in the bot changes. Resumable: a stock with an output file is skipped.
 *
 *   node tools/one-side-12m-validate.js run [--syms A,B] [--budget-sec 150]
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const B = require('./one-side-backtest');

const ROOT = path.join(__dirname, '..');
const IN = path.join(ROOT, 'bt-data', 'ema-st-12m');
const OUT = path.join(ROOT, 'outputs', 'one-side-12m');
const MIN = 60000, IST = 330 * MIN;
const at = (d, m) => Date.parse(d + 'T00:00:00+05:30') + m * MIN;
const r3 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function main() {
  const a = B.argsOf(process.argv.slice(2));
  if (a._[0] !== 'run') { console.log('usage: node tools/one-side-12m-validate.js run [--syms A,B] [--budget-sec 150]'); return; }
  const budget = (Number(a['budget-sec']) || 150) * 1000, t0 = Date.now();
  const { replay } = require('./stock-weekly-replay');
  const configModule = require(path.join(ROOT, 'ema-scanner', 'config.js'));
  const raw = (p) => readJson(path.join(ROOT, p));
  const cfg = configModule.validate(configModule.applyOptionSystem(raw('config/ema-scanner.json'), raw('config/option-system.json')).raw);
  const calendar = require(path.join(ROOT, 'market-calendar.js')).create(raw('config/market-holidays.json'));
  const session = require(path.join(ROOT, 'ema-scanner', 'session.js'));
  fs.mkdirSync(OUT, { recursive: true });
  const all = fs.readdirSync(IN).filter((f) => /^[A-Z0-9&_-]+\.json\.gz$/.test(f)).map((f) => f.replace('.json.gz', '')).sort();
  const syms = a.syms ? String(a.syms).split(',') : all;
  for (const sym of syms) {
    const outFile = path.join(OUT, `${sym}.json`);
    if (fs.existsSync(outFile)) continue;
    if (Date.now() - t0 > budget) { console.log('PAUSE budget reached'); return; }
    const arr = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(IN, `${sym}.json.gz`))).toString('utf8'));
    const rows = arr.map((r) => ({ t: Math.floor(r[0] / MIN) * MIN, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
    const dset = [...new Set(rows.map((r) => new Date(r.t + IST).toISOString().slice(0, 10)))].sort();
    const days = dset.filter((d) => { const s = session.forDay(d, cfg, calendar, 'NSE_EQ'); return s && s.tradingDay === true && !s.unsupported && !s.special; });
    const elig = {}; for (const d of days) { const m = B.membershipFor(d); elig[d] = { asOf: new Date(at(d, 540)).toISOString(), eligible: m ? m.symbols.has(sym) : true, banned: m && m.banned ? m.banned.has(sym) : false }; }
    /* The live detector refuses a history longer than 10,000 three-minute bars, so the year is replayed month by month,
       each month carrying the 35 calendar days before it as warm-up history (~ 3,000 bars). Same code, same decisions. */
    const part = { oneSideTransitions: [], signals: [], outcomes: [] };
    const months = [...new Set(days.map((d) => d.slice(0, 7)))];
    for (const m of months) {
      const md = days.filter((d) => d.startsWith(m));
      const from = Date.parse(md[0] + 'T00:00:00+05:30') - 35 * 86400e3, to = Date.parse(md[md.length - 1] + 'T23:59:59+05:30');
      const r = replay({ days: md, symbols: { [sym]: { rows: rows.filter((x) => x.t >= from && x.t <= to), eligibilityByDay: elig, provenance: { vendor: 'dhan', kind: 'OFFICIAL_1M' } } }, config: cfg, projectRoot: ROOT, calendar });
      part.oneSideTransitions.push(...r.oneSideTransitions); part.signals.push(...r.signals); part.outcomes.push(...r.outcomes);
    }
    const index = new Map(rows.map((r) => [r.t, r]));
    const byDay = new Map(); for (const r of rows) { const d = new Date(r.t + IST).toISOString().slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(r); }
    const dayStat = {}; for (const d of days) { const sp = session.forDay(d, cfg, calendar, 'NSE_EQ'); const st = B.dayStats(byDay.get(d) || [], at(d, sp.openMin), at(d, sp.closeMin)); if (st) dayStat[d] = { open: st.open, netPct: r3(st.netPct), upPct: r3(st.upPct), downPct: r3(st.downPct), openMin: sp.openMin, closeMin: sp.closeMin }; }
    const cumVol = (d, untilMs) => { let v = 0; for (const r of byDay.get(d) || []) { if (r.t < at(d, 555) || r.t >= untilMs) continue; v += Number(r.v) || 0; } return v; };
    const events = [];
    const outcome = new Map(part.outcomes.map((o) => [o.signalId, o]));
    for (const s of [...part.oneSideTransitions, ...part.signals]) {
      const ds = dayStat[s.day]; if (!ds) continue;
      const sign = s.direction === 'UP' ? 1 : -1, o = outcome.get(s.signalId);
      const x = B.extraOutcome(s, index, at(s.day, ds.closeMin));
      const entry = o ? o.entryPrice : null, mins = (s.decisionMs - at(s.day, 555)) / MIN;
      const i = days.indexOf(s.day), prior = days.slice(Math.max(0, i - 20), i), off = s.decisionMs - at(s.day, 555);
      const past = prior.map((d) => cumVol(d, at(d, 555) + off)).filter((v) => v > 0), now = cumVol(s.day, s.decisionMs);
      const prevDs = i > 0 ? dayStat[days[i - 1]] : null;
      events.push({ kind: s.kind, sym, day: s.day, direction: s.direction, decisionIst: new Date(s.decisionMs + IST).toISOString().slice(0, 19),
        minutesFromOpen: Math.round(mins), entry, fromOpenPct: entry ? r3(sign * (entry / ds.open - 1) * 100) : null,
        movePct: s.metrics ? r3(sign * s.metrics.movePct) : null, efficiency: s.metrics ? r3(s.metrics.efficiency) : null,
        relVol: past.length >= 5 ? r3(now / (past.reduce((p, q) => p + q, 0) / past.length)) : null,
        gapPct: prevDs && byDay.get(days[i - 1]) ? r3(sign * (ds.open / byDay.get(days[i - 1]).slice(-1)[0].c - 1) * 100) : null,
        m30: r3(x.m30), m60: r3(x.m60), eod: r3(x.eod), mfe: r3(x.mfe), mae: r3(x.mae), dayNetSigned: r3(sign * ds.netPct) });
    }
    fs.writeFileSync(outFile + '.tmp', JSON.stringify({ sym, days: days.length, dayStat, events }));
    fs.renameSync(outFile + '.tmp', outFile);
    console.log(`DONE ${sym} days ${days.length} events ${events.length} (${Math.round((Date.now() - t0) / 1000)} s)`);
  }
  console.log('ALL_DONE');
}
main();
