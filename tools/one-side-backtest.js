'use strict';
/**
 * tools/one-side-backtest.js — one-month retrospective replay of the one-side detector on every NSE F&O stock.
 * Owner request 2026-11-12: "LAST 1 MONTH NU BACKTEST KARO" (with "FULL ACCESS" for the data it needs).
 *
 *   node tools/one-side-backtest.js fetch --from 2026-10-07 --to 2026-10-27     1-minute bars the disk does not hold
 *   node tools/one-side-backtest.js run   --from 2026-10-13 --to 2026-11-12     replay + report
 *
 * fetch  uses the project's own dhan-history client (its token handling, pacing and shared daily call counter),
 *        never falls back to another vendor, refuses to run 08:55-15:35 IST on weekdays, backs off on a refusal,
 *        is resumable (a stock whose file exists is skipped). Output bt-data/one-side-1m/.
 * run    replays the LIVE detector code (stock-paper-movement.js through tools/stock-weekly-replay.js) on FINAL
 *        3-minute bars built from 1-minute bars, one decision 5 s after every closed candle. No network.
 *
 * What the result is NOT: not option P&L, not a win rate of trades, not proof of what was visible live. It measures
 * the STOCK price after a detection, without brokerage, taxes, spread or slippage. Missing values stay null.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const OUT_1M = path.join(ROOT, 'bt-data', 'one-side-1m');
const OUT_RES = path.join(ROOT, 'outputs', 'one-side-backtest');
const MIN = 60000, IST = 330 * MIN;
const dayOf = (t) => new Date(t + IST).toISOString().slice(0, 10);
const at = (d, m) => Date.parse(d + 'T00:00:00+05:30') + m * MIN;
const stem = (s) => s.replace(/[^A-Za-z0-9_-]/g, '_');
const validDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d + 'T00:00:00Z'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r3 = (x) => (x == null ? null : Math.round(x * 1000) / 1000);

function argsOf(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const n = argv[i + 1]; if (n === undefined || n.startsWith('--')) o[a.slice(2)] = true; else { o[a.slice(2)] = n; i++; } } else o._.push(a); }
  return o;
}

/** The newest dated NSE list on disk names the stocks to fetch (count read from the file). */
function latestList() {
  const dir = path.join(ROOT, 'data', 'fo-eligibility');
  const f = fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop();
  if (!f) throw new Error('no dated F&O list on disk');
  return { day: f.slice(0, 10), symbols: Object.keys(readJson(path.join(dir, f)).symbols).sort() };
}

/* ------------------------------------------------ fetch ------------------------------------------------ */
async function fetchCmd(a) {
  if (!validDay(a.from) || !validDay(a.to) || a.from > a.to) throw new Error('fetch needs --from and --to (YYYY-MM-DD)');
  const istMin = () => { const d = new Date(Date.now() + IST); return d.getUTCDay() === 0 || d.getUTCDay() === 6 ? -1 : d.getUTCHours() * 60 + d.getUTCMinutes(); };
  const marketWindow = () => { const m = istMin(); return m >= 8 * 60 + 55 && m < 15 * 60 + 35; };
  if (marketWindow()) { console.log('market hours (08:55-15:35 IST): not fetching — the bot owns the Dhan lane now'); return 0; }
  process.env.DHAN_CHART_MIN_GAP_MS = process.env.DHAN_CHART_MIN_GAP_MS || '1500';
  process.env.DHAN_INTRADAY_WINDOW_DAYS = process.env.DHAN_INTRADAY_WINDOW_DAYS || '14';   // measured 2026-10-29: 14-day stock windows answer
  const DhanHistory = require(path.join(ROOT, 'dhan-history.js'));
  const hist = new DhanHistory({}); hist.noUpstoxFallback = true;
  fs.mkdirSync(OUT_1M, { recursive: true });
  const list = latestList(), tally = { done: 0, cached: 0, failed: 0, bars: 0, empty: 0 };
  console.log(`[one-side-backtest] fetch ${list.symbols.length} stocks (list ${list.day}) ${a.from} -> ${a.to}, gap ${process.env.DHAN_CHART_MIN_GAP_MS} ms, window ${process.env.DHAN_INTRADAY_WINDOW_DAYS} d`);
  let refused = 0;
  for (const sym of list.symbols) {
    if (marketWindow()) { console.log('market window reached — stopping; re-run after 15:35 to resume'); break; }
    const file = path.join(OUT_1M, `${stem(sym)}__${a.from}__${a.to}.json.gz`);
    if (fs.existsSync(file)) { tally.cached++; continue; }
    try {
      const rows = await hist.intraday(sym, { interval: '1', from: a.from, to: a.to });
      const bars = (rows || []).map((r) => [r.ts, r.open, r.high, r.low, r.close, r.volume]);
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify({ sym, vendor: 'dhan', kind: 'OFFICIAL_1M', from: a.from, to: a.to, fetchedAt: new Date().toISOString(), rows: bars })));
      fs.renameSync(tmp, file);
      tally.done++; tally.bars += bars.length; if (!bars.length) tally.empty++; refused = 0;
      if ((tally.done + tally.cached) % 20 === 0) console.log(`  ${tally.done + tally.cached}/${list.symbols.length} · bars ${tally.bars} · failed ${tally.failed}`);
    } catch (e) {
      tally.failed++;
      console.log(`  ${sym} FAILED ${e.code || ''} ${String(e.message).slice(0, 120)}`);
      if (e.code === 'NO_TOKEN') { console.log('no valid broker token — stopping (nothing was minted here)'); break; }
      if (e.code === 'DHAN_RATE' || /429|rate/i.test(e.message)) { if (++refused >= 5) { console.log('5 refusals in a row — stopping'); break; } await sleep(60000); }
    }
  }
  console.log(`[one-side-backtest] fetch done: fetched ${tally.done}, cached ${tally.cached}, failed ${tally.failed}, empty ${tally.empty}, bars ${tally.bars}, calls ${hist.status ? JSON.stringify(hist.status().calls ?? null) : 'n/a'}`);
  return tally.failed ? 1 : 0;
}

/* ------------------------------------------------- run ------------------------------------------------- */
/** F&O membership for a day: the dated NSE list when held, else the NSE daily file (it lists only F&O stocks). */
function membershipFor(day) {
  const f = path.join(ROOT, 'data', 'fo-eligibility', `${day}.json`);
  if (fs.existsSync(f)) { const j = readJson(f); return { basis: 'NSE_FO_LIST', symbols: new Set(Object.keys(j.symbols || {})), banned: Array.isArray(j.banned) && j.banDateMatchesDay !== false ? new Set(j.banned) : null }; }
  const b = path.join(ROOT, 'bt-data', 'bhav-equity', `eq-${day.split('-').join('')}.csv.gz`);
  if (fs.existsSync(b)) {
    const lines = zlib.gunzipSync(fs.readFileSync(b)).toString('utf8').split('\n').map((x) => x.trim()).filter(Boolean);
    const h = lines[0].split(','), iS = h.indexOf('sym'), iD = h.indexOf('date');
    return { basis: 'NSE_DAILY_FILE', symbols: new Set(lines.slice(1).map((l) => l.split(',')).filter((c) => c[iD] === day).map((c) => c[iS].trim().toUpperCase())), banned: null };
  }
  return null;
}

function loadRows(sym) {
  const m = new Map(), sources = [];
  const add = (rows, name) => { let n = 0; for (const r of rows || []) { if (Array.isArray(r) && Number.isFinite(r[0])) { m.set(Math.floor(r[0] / MIN) * MIN, r); n++; } } if (n) sources.push(name + ':' + n); };
  if (fs.existsSync(OUT_1M)) for (const f of fs.readdirSync(OUT_1M).filter((x) => x.startsWith(stem(sym) + '__') && x.endsWith('.json.gz')).sort()) {
    const j = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(OUT_1M, f))).toString('utf8'));
    if (j.sym === sym && j.vendor === 'dhan') add(j.rows, 'fetched');
  }
  try { const w = readJson(path.join(ROOT, 'data', 'ema-scanner', 'warm', stem(sym) + '.1m.json')); if (String(w.key).toUpperCase() === sym && w.vendor === 'dhan') add(w.rows, 'warm'); } catch (_) { /* no held file */ }
  const rows = [...m.entries()].sort((x, y) => x[0] - y[0]).map(([t, r]) => ({ t, o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
  return { rows, sources };
}

/** Extra markouts with the replay's own entry rule (open of the first minute after the decision). */
function extraOutcome(signal, index, closeMs) {
  const sign = signal.direction === 'UP' ? 1 : signal.direction === 'DOWN' ? -1 : 0;
  const entryAt = (Math.floor(signal.decisionMs / MIN) + 1) * MIN, entry = index.get(entryAt), out = { m30: null, m60: null, eod: null, mfe: null, mae: null };
  if (!sign || !entry || entryAt >= closeMs) return out;
  const pct = (px) => sign * (px / entry.o - 1) * 100;
  const span = (mins) => { const end = entryAt + mins * MIN; if (end > closeMs) return null; for (let t = entryAt; t < end; t += MIN) if (!index.has(t)) return null; return pct(index.get(end - MIN).c); };
  out.m30 = span(30); out.m60 = span(60);
  let last = null, best = -Infinity, worst = Infinity, gap = false;
  for (let t = entryAt; t < closeMs; t += MIN) { const r = index.get(t); if (!r) { gap = true; break; } last = r; const hi = sign > 0 ? pct(r.h) : pct(r.l), lo = sign > 0 ? pct(r.l) : pct(r.h); if (hi > best) best = hi; if (lo < worst) worst = lo; }
  if (!gap && last) { out.eod = pct(last.c); out.mfe = best; out.mae = worst; }
  return out;
}

/* ---------- the owner's yardstick (2026-11-12): capture the stock-days that move 4-20 % ----------
 * A "big day" is measured on the held session bars only (09:15..15:14): net = last close vs first open.
 *   NET  : |net| between 4 % and 20 %  -> the stock finished the session that far from its open
 *   PEAK : the largest excursion from the open in the day's direction reached 4-20 % (it may have given some back)
 * For each big day: the first detection in the day's direction, how far the stock already was from its open when the
 * replay could enter (next minute's open), and how much was left to the last bar. Nothing is filled when missing. */
const BIG = { minPct: 4, maxPct: 20 };

function dayStats(rows, openMs, closeMs) {
  let first = null, last = null, hi = -Infinity, lo = Infinity, n = 0;
  for (const r of rows) { if (r.t < openMs || r.t >= closeMs) continue; if (!first) first = r; last = r; n++; if (r.h > hi) hi = r.h; if (r.l < lo) lo = r.l; }
  if (!first || first.t !== openMs || !(first.o > 0)) return null;
  const p = (x) => (x / first.o - 1) * 100;
  return { open: first.o, last: last.c, bars: n, netPct: p(last.c), upPct: p(hi), downPct: p(lo) };
}

function bigDayRow(sym, day, st, dayEvents) {
  const dir = st.netPct >= 0 ? 'UP' : 'DOWN', sign = dir === 'UP' ? 1 : -1;
  const peak = dir === 'UP' ? st.upPct : -st.downPct, net = Math.abs(st.netPct);
  const inBand = (x) => x >= BIG.minPct && x <= BIG.maxPct;
  if (!inBand(net) && !inBand(peak)) return null;
  const pick = (kind) => dayEvents.filter((e) => e.kind === kind && e.direction === dir && e.entry != null).sort((a, b) => (a.decisionIst < b.decisionIst ? -1 : 1))[0] || null;
  const shape = (e) => (e ? { at: e.decisionIst.slice(11, 16), fromOpenPct: r3(sign * (e.entry / st.open - 1) * 100), leftToLastPct: e.eod, mfe: e.mfe, mae: e.mae } : null);
  const wrong = dayEvents.filter((e) => e.kind === 'ONE_SIDE_TRANSITION' && e.direction !== dir).length;
  return { sym, day, dir, netPct: r3(st.netPct), peakPct: r3(peak), netBig: inBand(net), peakBig: inBand(peak), oneSide: shape(pick('ONE_SIDE_TRANSITION')), stEma: shape(pick('SUPERTREND_EMA')), oneSideAgainst: wrong };
}

function captureSummary(big, key) {
  const one = (rows) => {
    const hit = rows.filter((b) => b[key]);
    return { days: rows.length, caught: hit.length, caughtPct: rows.length ? Math.round((hit.length / rows.length) * 1000) / 10 : null,
      medianTime: hit.length ? hit.map((b) => b[key].at).sort()[hit.length >> 1] : null,
      fromOpenPct: stat(hit.map((b) => b[key].fromOpenPct)), leftToLastPct: stat(hit.map((b) => b[key].leftToLastPct)),
      caughtBefore2Pct: hit.filter((b) => b[key].fromOpenPct != null && b[key].fromOpenPct < 2).length,
      leftAtLeast2Pct: hit.filter((b) => b[key].leftToLastPct != null && b[key].leftToLastPct >= 2).length };
  };
  return { net: one(big.filter((b) => b.netBig)), netUp: one(big.filter((b) => b.netBig && b.dir === 'UP')), netDown: one(big.filter((b) => b.netBig && b.dir === 'DOWN')), peak: one(big.filter((b) => b.peakBig)) };
}

function stat(values) {
  const v = values.filter((x) => x != null);
  if (!v.length) return { n: 0, mean: null, median: null, positivePct: null };
  return { n: v.length, mean: r3(v.reduce((s, x) => s + x, 0) / v.length), median: r3(median(v)), positivePct: Math.round((v.filter((x) => x > 0).length / v.length) * 1000) / 10 };
}

function summarise(events) {
  const H = ['m9', 'm18', 'm30', 'm60', 'eod'];
  const one = (rows) => { const o = { events: rows.length }; for (const h of H) o[h] = stat(rows.map((e) => e[h])); o.mfe = stat(rows.map((e) => e.mfe)); o.mae = stat(rows.map((e) => e.mae)); return o; };
  const out = {};
  for (const kind of ['ONE_SIDE_TRANSITION', 'SUPERTREND_EMA']) {
    const k = events.filter((e) => e.kind === kind);
    out[kind] = { all: one(k), UP: one(k.filter((e) => e.direction === 'UP')), DOWN: one(k.filter((e) => e.direction === 'DOWN')),
      byDay: [...new Set(k.map((e) => e.day))].sort().map((d) => ({ day: d, ...one(k.filter((e) => e.day === d)) })),
      byHour: ['09', '10', '11', '12', '13', '14'].map((hh) => ({ hour: hh, ...one(k.filter((e) => e.decisionIst.slice(11, 13) === hh)) })) };
  }
  return out;
}

async function runCmd(a) {
  if (!validDay(a.from) || !validDay(a.to) || a.from > a.to) throw new Error('run needs --from and --to (YYYY-MM-DD)');
  const { replay } = require('./stock-weekly-replay');
  const configModule = require(path.join(ROOT, 'ema-scanner', 'config.js'));
  const raw = (p) => readJson(path.join(ROOT, p));
  const cfg = configModule.validate(configModule.applyOptionSystem(raw('config/ema-scanner.json'), raw('config/option-system.json')).raw);
  const calendar = require(path.join(ROOT, 'market-calendar.js')).create(raw('config/market-holidays.json'));
  const session = require(path.join(ROOT, 'ema-scanner', 'session.js'));
  /* regular sessions in the range */
  const days = [], skipped = [];
  for (let d = a.from; d <= a.to; d = new Date(Date.parse(d + 'T00:00:00Z') + 86400e3).toISOString().slice(0, 10)) {
    const span = session.forDay(d, cfg, calendar, 'NSE_EQ');
    if (span && span.tradingDay === true && !span.unsupported && !span.special && calendar.yearCovered(d, { segment: 'NSE_CASH' }) === true) days.push(d);
    else if (span && (span.special || span.tradingDay)) skipped.push({ day: d, why: span.special ? 'special session' : 'session not verified' });
  }
  if (!days.length) throw new Error('no verified regular session in the range');
  const member = {}; const assumptions = [];
  for (const d of days) { member[d] = membershipFor(d); }
  const noList = days.filter((d) => !member[d]);
  const names = new Set(); for (const d of days) if (member[d]) for (const s of member[d].symbols) names.add(s);
  const symbols = [...names].filter((s) => /^[A-Z0-9&._-]{1,40}$/.test(s)).sort();
  const banUnknownDays = days.filter((d) => member[d] && !member[d].banned);
  if (banUnknownDays.length) assumptions.push(`F&O ban list is not held for ${banUnknownDays.length} day(s) (${banUnknownDays[0]}..${banUnknownDays[banUnknownDays.length - 1]}); those days are replayed as "not banned".`);
  assumptions.push('Membership is treated as known from 09:00 IST of each day (the dated list is published before the session); the live bot waits until its own fetch time.');
  if (days.some((d) => member[d] && member[d].basis === 'NSE_DAILY_FILE')) assumptions.push('For days without a dated F&O list, membership = stocks present in that day\'s NSE daily file (it carries F&O stocks only).');

  fs.mkdirSync(OUT_RES, { recursive: true });
  const events = [], coverage = [], waits = {}, big = []; let done = 0, decisions = 0, stockDays = 0;
  const t0 = Date.now();
  for (const sym of symbols) {
    const { rows, sources } = loadRows(sym);
    const eligibilityByDay = {};
    for (const d of days) { const m = member[d]; eligibilityByDay[d] = !m ? { asOf: null, eligible: null, banned: null } : { asOf: new Date(at(d, 540)).toISOString(), eligible: m.symbols.has(sym), banned: m.banned ? m.banned.has(sym) : false }; }
    const part = replay({ days, symbols: { [sym]: { rows, eligibilityByDay, provenance: rows.length ? { vendor: 'dhan', kind: 'OFFICIAL_1M' } : null } }, config: cfg, projectRoot: ROOT, calendar });
    const index = new Map(rows.map((r) => [r.t, r]));
    const outcomeById = new Map(part.outcomes.map((o) => [o.signalId, o]));
    for (const s of [...part.oneSideTransitions, ...part.signals]) {
      const o = outcomeById.get(s.signalId), span = session.forDay(s.day, cfg, calendar, 'NSE_EQ');
      const x = extraOutcome(s, index, at(s.day, span.closeMin));
      events.push({ kind: s.kind, sym, day: s.day, direction: s.direction, side: s.studySide || null, decisionIst: new Date(s.decisionMs + IST).toISOString().slice(0, 19),
        entry: o ? o.entryPrice : null, m9: o && o.horizons[9].status === 'MEASURED' ? r3(o.horizons[9].directionalPct) : null, m18: o && o.horizons[18].status === 'MEASURED' ? r3(o.horizons[18].directionalPct) : null,
        m30: r3(x.m30), m60: r3(x.m60), eod: r3(x.eod), mfe: r3(x.mfe), mae: r3(x.mae),
        movePct: s.metrics ? r3(s.metrics.movePct) : null, efficiency: s.metrics ? r3(s.metrics.efficiency) : null });
    }
    for (const d of days) {
      const span = session.forDay(d, cfg, calendar, 'NSE_EQ'), st = dayStats(rows, at(d, span.openMin), at(d, span.closeMin));
      if (!st) continue;
      stockDays++;
      const mine = events.filter((e) => e.sym === sym && e.day === d);
      if (Math.abs(st.netPct) >= BIG.minPct) for (const e of mine) e.bigDay = true;
      const row = bigDayRow(sym, d, st, mine);
      if (row) big.push(row);
    }
    for (const c of part.symbolDays) {
      decisions += c.decisions;
      coverage.push({ sym, day: c.day, expected: c.expectedMinutes, present: c.presentMinutes, full3m: c.full3mBars, decisions: c.decisions, indicatorDecisions: c.indicatorDecisions, oneSide: c.oneSideTransitions, st: c.stSignals });
      for (const [k, n] of Object.entries(c.waitReasons)) waits[k] = (waits[k] || 0) + n;
    }
    done++;
    if (done % 20 === 0) console.log(`  ${done}/${symbols.length} · events ${events.length} · ${Math.round((Date.now() - t0) / 1000)} s`);
    if (!rows.length) coverage.push({ sym, day: null, note: 'no 1-minute rows held', sources });
  }
  const cov = coverage.filter((c) => c.day);
  const byDay = days.map((d) => { const c = cov.filter((x) => x.day === d); return { day: d, basis: member[d] ? member[d].basis : null, members: member[d] ? member[d].symbols.size : null,
    stocksWithFullDay: c.filter((x) => x.expected && x.present === x.expected).length, stocksWithAnyData: c.filter((x) => x.present > 0).length,
    stocksEvaluated: c.filter((x) => x.indicatorDecisions > 0).length, oneSide: c.reduce((s, x) => s + x.oneSide, 0), st: c.reduce((s, x) => s + x.st, 0) }; });
  const result = { v: 1, generatedAt: new Date(Date.now() + IST).toISOString().replace('Z', '+05:30'), range: { from: a.from, to: a.to }, days, skipped, noListDays: noList,
    label: 'INFO_ONLY · retrospective replay of the current one-side detector on stock prices · no costs · not option P&L · not a forecast',
    engine: 'stock-paper-movement.js via tools/stock-weekly-replay.js (FINAL 3-minute bars from Dhan 1-minute rows, decision 5 s after close)',
    entryRule: 'open of the first 1-minute bar strictly after the decision; return signed by the detected direction; bars end 15:14 IST',
    assumptions, symbols: symbols.length, decisions, events: events.length, summary: summarise(events), coverageByDay: byDay,
    bigMoves: { band: BIG, basis: 'held session bars 09:15..15:14; net = last close vs first open; peak = largest excursion in the day direction', stockDays,
      oneSideEvents: events.filter((e) => e.kind === 'ONE_SIDE_TRANSITION').length, oneSideEventsOnNetBigDays: events.filter((e) => e.kind === 'ONE_SIDE_TRANSITION' && e.bigDay).length,
      oneSide: captureSummary(big, 'oneSide'), stEma: captureSummary(big, 'stEma'),
      byDay: days.map((d) => { const b = big.filter((x) => x.day === d && x.netBig); return { day: d, netBigDays: b.length, up: b.filter((x) => x.dir === 'UP').length, down: b.filter((x) => x.dir === 'DOWN').length, caughtOneSide: b.filter((x) => x.oneSide).length }; }),
      days: big.sort((x, y) => Math.abs(y.netPct) - Math.abs(x.netPct)) },
    waitReasons: Object.entries(waits).sort((x, y) => y[1] - x[1]).slice(0, 25).map(([reason, n]) => ({ reason, n })) };
  const base = path.join(OUT_RES, `one-side-${a.from}_${a.to}`);
  fs.writeFileSync(base + '.json', JSON.stringify(result, null, 1));
  const cols = ['kind', 'sym', 'day', 'direction', 'side', 'decisionIst', 'entry', 'm9', 'm18', 'm30', 'm60', 'eod', 'mfe', 'mae', 'movePct', 'efficiency'];
  fs.writeFileSync(base + '-events.csv', cols.join(',') + '\n' + events.map((e) => cols.map((c) => (e[c] == null ? '' : e[c])).join(',')).join('\n') + '\n');
  const S = result.summary.ONE_SIDE_TRANSITION.all, T = result.summary.SUPERTREND_EMA.all;
  console.log(`[one-side-backtest] ${days.length} sessions · ${symbols.length} stocks · ${decisions} decisions · one-side ${S.events} · ST+EMA ${T.events} · ${Math.round((Date.now() - t0) / 1000)} s`);
  console.log(`[one-side-backtest] wrote ${path.relative(ROOT, base).split(path.sep).join('/')}.json and -events.csv`);
  return 0;
}

if (require.main === module) {
  const a = argsOf(process.argv.slice(2));
  const cmd = a._[0];
  (cmd === 'fetch' ? fetchCmd(a) : cmd === 'run' ? runCmd(a) : Promise.reject(new Error('usage: one-side-backtest.js fetch|run --from YYYY-MM-DD --to YYYY-MM-DD')))
    .then((c) => { process.exitCode = c; }).catch((e) => { console.error('[one-side-backtest] FAILED: ' + e.message); process.exitCode = 1; });
}

module.exports = { dayStats, bigDayRow, captureSummary, BIG, extraOutcome, stat, summarise, membershipFor, loadRows, argsOf };
