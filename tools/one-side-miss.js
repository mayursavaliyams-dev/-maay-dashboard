'use strict';
/**
 * tools/one-side-miss.js — why does the one-side detector miss 4-20 % stock-days?  (offline, 0 network)
 * Owner 2026-11-13: AMBER +12.6 % was never detected; "Yes, after close" = study the misses.
 *
 *   node tools/one-side-miss.js --from 2026-10-13 --to 2026-11-13
 *
 * Reads the replay result outputs/one-side-backtest/one-side-<from>_<to>.json (big days), replays ONLY those stock-days
 * with the LIVE detector code (stock-paper-movement.js via tools/stock-weekly-replay.js, includeDecisions) and, for every
 * decision, records how far the stock already was from its 09:15 open in the day's direction and which checks failed.
 * Nothing in the detector changes; "what if" rows only count decisions whose ONLY failing checks are the no-chase ones.
 * Stock price only, no costs, not option P&L, not a forecast. Missing values stay null.
 */
const fs = require('fs');
const path = require('path');
const { loadRows, membershipFor, argsOf } = require('./one-side-backtest');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'outputs', 'one-side-backtest');
const MIN = 60000, IST = 330 * MIN;
const at = (d, m) => Date.parse(d + 'T00:00:00+05:30') + m * MIN;
const hhmm = (t) => new Date(t + IST).toISOString().slice(11, 16);
const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const median = (a) => { const v = a.filter((x) => x != null).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

const CHASE_ATR = 'NO_CHASE: price is more than 2 ATR from EMA9';
const CHASE_OPEN = 'NO_CHASE: price has moved more than 4% from the session open';
const SHORT = {
  'No net directional movement': 'no net move',
  'Movement efficiency is below 0.65': 'efficiency<0.65',
  'Fewer than five of six closes move in the direction': '<5/6 closes',
  'Fewer than four of six candles have directional highs and lows': '<4/6 hi-lo',
  'EMA9/21 alignment and slopes do not confirm the direction': 'EMA not aligned',
  'Last three closes are not on the directional side of VWAP': 'VWAP side',
  'Six-step net movement is smaller than 0.5 ATR': 'move<0.5ATR',
  'Pullback exceeds 35% of the seven-candle range': 'pullback>35%',
  [CHASE_ATR]: 'chase:2ATR',
  [CHASE_OPEN]: 'chase:4%open',
};
const short = (r) => SHORT[r] || r;

/** Classify one big stock-day from its decision list. Pure: exported for tests. */
function classify(day, decisions) {
  const sign = day.dir === 'UP' ? 1 : -1;
  const rows = decisions.map((d) => ({ ...d, fromOpen: d.px == null ? null : sign * (d.px / day.open - 1) * 100 }));
  const evaluated = rows.filter((d) => d.evaluated);
  const hit = rows.find((d) => d.status === 'DETECTED' && d.direction === day.dir) || null;
  const firstEval = evaluated[0] || null;
  const reached4 = rows.find((d) => d.fromOpen != null && d.fromOpen >= 4) || null;
  // the zone where a catch is still allowed by the 4 % rule: 0.5 % .. 4 % from the open in the day's direction
  const zone = evaluated.filter((d) => d.fromOpen != null && d.fromOpen >= 0.5 && d.fromOpen < 4);
  const blockers = {};
  for (const d of zone) for (const r of d.reasons || []) blockers[short(r)] = (blockers[short(r)] || 0) + 1;
  const onlyChase = evaluated.filter((d) => d.direction0 === day.dir && d.reasons.length && d.reasons.every((r) => r === CHASE_ATR || r === CHASE_OPEN));
  const onlyOpen = evaluated.filter((d) => d.direction0 === day.dir && d.reasons.length && d.reasons.every((r) => r === CHASE_OPEN));
  let why;
  if (hit) why = 'CAUGHT';
  else if (!firstEval) why = 'NO_EVALUATION';
  else if (firstEval.fromOpen != null && firstEval.fromOpen >= 4) why = 'ALREADY_4PCT_AT_FIRST_DECISION';
  else if (!zone.length) why = 'NO_DECISION_IN_0.5-4PCT_ZONE';
  else if (onlyChase.length && onlyChase[0].t < (reached4 ? reached4.t : Infinity)) why = 'BLOCKED_BY_2ATR_NO_CHASE_BEFORE_4PCT';
  else if (onlyChase.length) why = 'QUALITY_BEFORE_4PCT_THEN_NO_CHASE_ONLY';
  else why = 'QUALITY_CHECKS_ONLY';
  const left = (d) => (d && d.px != null && day.last != null ? r2(sign * (day.last / d.px - 1) * 100) : null);
  const pick = (d) => (d ? { at: hhmm(d.t), fromOpen: r2(d.fromOpen), leftToLast: left(d) } : null);
  return { sym: day.sym, day: day.day, dir: day.dir, netPct: day.netPct, peakPct: day.peakPct, why,
    caught: pick(hit), firstDecision: pick(firstEval), reached4At: reached4 ? hhmm(reached4.t) : null,
    zoneDecisions: zone.length, zoneBlockers: Object.entries(blockers).sort((a, b) => b[1] - a[1]).map(([k, n]) => k + ' ' + n).join(', '),
    firstOnlyChase: pick(onlyChase[0]), firstOnlyOpenChase: pick(onlyOpen[0]) };
}

async function main() {
  const a = argsOf(process.argv.slice(2));
  const res = readJson(path.join(OUT, `one-side-${a.from}_${a.to}.json`));
  const big = res.bigMoves.days.filter((b) => b.netBig);
  const { replay } = require('./stock-weekly-replay');
  const configModule = require(path.join(ROOT, 'ema-scanner', 'config.js'));
  const raw = (p) => readJson(path.join(ROOT, p));
  const cfg = configModule.validate(configModule.applyOptionSystem(raw('config/ema-scanner.json'), raw('config/option-system.json')).raw);
  const calendar = require(path.join(ROOT, 'market-calendar.js')).create(raw('config/market-holidays.json'));
  const session = require(path.join(ROOT, 'ema-scanner', 'session.js'));
  const bySym = {}; for (const b of big) (bySym[b.sym] = bySym[b.sym] || []).push(b);
  const out = [];
  for (const sym of Object.keys(bySym).sort()) {
    const { rows } = loadRows(sym), index = new Map(rows.map((r) => [r.t, r]));
    const days = [...new Set(bySym[sym].map((b) => b.day))].sort();
    const eligibilityByDay = {};
    for (const d of days) { const m = membershipFor(d); eligibilityByDay[d] = !m ? { asOf: null, eligible: null, banned: null } : { asOf: new Date(at(d, 540)).toISOString(), eligible: m.symbols.has(sym), banned: m.banned ? m.banned.has(sym) : false }; }
    const part = replay({ days, symbols: { [sym]: { rows, eligibilityByDay, provenance: { vendor: 'dhan', kind: 'OFFICIAL_1M' } } }, config: cfg, projectRoot: ROOT, calendar, includeDecisions: true });
    for (const b of bySym[sym]) {
      const span = session.forDay(b.day, cfg, calendar, 'NSE_EQ'), o = index.get(at(b.day, span.openMin));
      let last = null; for (let t = at(b.day, span.closeMin) - MIN; t >= at(b.day, span.openMin); t -= MIN) if (index.has(t)) { last = index.get(t); break; }
      const decisions = part.decisions.filter((d) => d.day === b.day).map((d) => {
        const end = d.decisionMs - 5000, lastBar = index.get(end - MIN), base = index.get(end - 19 * MIN);
        const evaluated = !!d.supertrendEma;   // indicators were computed = all data gates passed
        const direction0 = lastBar && base ? Math.sign(lastBar.c - base.c) > 0 ? 'UP' : Math.sign(lastBar.c - base.c) < 0 ? 'DOWN' : null : null;
        return { t: d.decisionMs, status: d.status, direction: d.direction, direction0, reasons: d.reasons || [], evaluated, px: lastBar ? lastBar.c : null };
      });
      out.push(classify({ sym, day: b.day, dir: b.dir, netPct: b.netPct, peakPct: b.peakPct, open: o ? o.o : null, last: last ? last.c : null }, decisions));
    }
  }
  const tally = {}; for (const r of out) tally[r.why] = (tally[r.why] || 0) + 1;
  const missed = out.filter((r) => r.why !== 'CAUGHT');
  const whatIf = (key) => { const v = missed.filter((r) => r[key]); return { days: v.length, medianAt: median(v.map((r) => Number(r[key].at.replace(':', '')))), medianFromOpen: r2(median(v.map((r) => r[key].fromOpen))), medianLeft: r2(median(v.map((r) => r[key].leftToLast))), leftPositive: v.filter((r) => r[key].leftToLast > 0).length }; };
  const blockerTotals = {}; for (const r of missed) for (const part of (r.zoneBlockers || '').split(', ').filter(Boolean)) { const m = part.match(/^(.*) (\d+)$/); blockerTotals[m[1]] = (blockerTotals[m[1]] || 0) + Number(m[2]); }
  const result = { generatedAt: new Date(Date.now() + IST).toISOString().replace('Z', '+05:30'), range: { from: a.from, to: a.to },
    label: 'INFO_ONLY · retrospective, stock price only, no costs, not option P&L', bigDays: out.length, byWhy: tally,
    whatIfNoChase: { both: whatIf('firstOnlyChase'), only4pct: whatIf('firstOnlyOpenChase') },
    zoneBlockerTotals: Object.entries(blockerTotals).sort((x, y) => y[1] - x[1]),
    days: out.sort((x, y) => Math.abs(y.netPct) - Math.abs(x.netPct)) };
  const base = path.join(OUT, `miss-${a.from}_${a.to}`);
  fs.writeFileSync(base + '.json', JSON.stringify(result, null, 1));
  const cols = ['sym', 'day', 'dir', 'netPct', 'peakPct', 'why', 'reached4At', 'zoneDecisions', 'zoneBlockers'];
  const cell = (v) => (v == null ? '' : /[",]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v);
  fs.writeFileSync(base + '.csv', [...cols, 'caughtAt', 'onlyChaseAt', 'onlyChaseFromOpen', 'onlyChaseLeft'].join(',') + '\n' +
    result.days.map((r) => [...cols.map((c) => cell(r[c])), r.caught && r.caught.at, r.firstOnlyChase && r.firstOnlyChase.at, r.firstOnlyChase && r.firstOnlyChase.fromOpen, r.firstOnlyChase && r.firstOnlyChase.leftToLast].map(cell).join(',')).join('\n') + '\n');
  console.log(JSON.stringify({ bigDays: out.length, byWhy: tally, whatIf: result.whatIfNoChase, zoneBlockerTotals: result.zoneBlockerTotals.slice(0, 10) }, null, 1));
  console.log('wrote ' + path.relative(ROOT, base).split(path.sep).join('/') + '.json and .csv');
}

if (require.main === module) main().catch((e) => { console.error('[one-side-miss] FAILED: ' + e.message); process.exitCode = 1; });
module.exports = { classify, CHASE_ATR, CHASE_OPEN };
