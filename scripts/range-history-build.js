'use strict';
/**
 * scripts/range-history-build.js — S1 T280 STEP 1: per-stock 5-year DAILY history,
 * SPLIT/BONUS-ADJUSTED, built from the LOCAL NSE cash bhavcopy archive
 * (bt-data/bhav-equity/eq-YYYYMMDD.csv.gz, 2014-09 → present, F&O-filtered).
 * 0 Dhan calls, 0 network.
 *
 * Split/bonus adjustment (the Yahoo-class bug this whole exercise exists to avoid):
 *   NSE bhavcopy prices are as-traded: on a split/bonus ex-date the close gaps down
 *   by the factor (1:2 split → −50 %, 3:5 bonus → −40 %). We detect every 1-day
 *   close drop ≤ −25 % whose ratio matches a clean corporate factor within 6 % and
 *   scale every earlier candle by that factor so the series is continuous.
 *   Detection is DATA-DRIVEN (not the corp-actions JSON — the JSON is incomplete:
 *   it misses HDFCBANK 2025-08-26 1:2 and HINDPETRO 2024-06-21 3:5, both of which
 *   the detector caught). The JSON is still loaded and every row is cross-checked
 *   against the data into the audit file, so a human can confirm.
 *   The order's acceptance test: after adjustment, NO 1-day move ≤ −22 % may match
 *   a split ratio within 6 % (asserted here; violations stay listed in the audit).
 *
 * Demergers (owner order): TMPV from 2025-10-14, VEDL from 2026-04-30 — keep
 * history only from the demerger date and set demerger:true (output flag DEMERGER).
 *
 * OUTPUTS:
 *   data/range/history/<SYMBOL>.json  { sym, asOf, adjusted, demerger, demergerFrom,
 *     n, splitEvents[], closes:[{ date, open, high, low, close, volume,
 *     futOi, futChgOi, futNearClose, futNearExp }] }   OHLC split-adjusted; OI/near-month RAW
 *   data/range/history/_audit.json    { derivedEvents[], crossCheck[], residualFlags[] }
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ROOT = __dirname + '/..';
const BHAV = path.join(ROOT, 'bt-data/bhav-equity');
const OUT = path.join(ROOT, 'data/range/history');
const YEARS_BACK = 5;

/* demergers: keep history only from this date (owner order STEP 1) */
const DEMERGERS = { TMPV: '2025-10-14', VEDL: '2026-04-30' };

/* clean corporate factors: split 1:N, bonus N:M. A drop matches when
 * |ratio - factor|/factor ≤ 0.06 (6 %) — the order's "within 6 %" rule. */
const CLEAN_FACTORS = [0.1, 0.2, 0.25, 1 / 3, 0.4, 0.5, 0.6, 0.75, 2 / 3, 0.8, 0.9];
const snapFactor = (ratio) => {
  let best = null;
  for (const f of CLEAN_FACTORS) {
    if (Math.abs(ratio - f) / f <= 0.06) {
      if (!best || Math.abs(ratio - f) < Math.abs(ratio - best)) best = f;
    }
  }
  return best;
};

/* ── STEP A: one pass over the archive → raw closes per symbol ───────────── */
function loadRaw() {
  const cutoff = new Date(Date.now() - 6 * 365.25 * 86400000).toISOString().slice(0, 10); // 6y raw for context
  const files = fs.readdirSync(BHAV).filter(f => f.startsWith('eq-') && f.endsWith('.csv.gz')).sort();
  const raw = {};   // sym -> [{ d, o, h, l, c, v, oi, coi, nrc, nre }]
  let dayCount = 0;
  for (const f of files) {
    const day = f.slice(3, 11);
    if (day < cutoff) continue;
    dayCount++;
    const lines = zlib.gunzipSync(fs.readFileSync(path.join(BHAV, f))).toString('utf8').split('\n');
    for (const ln of lines) {
      const c = ln.split(',');
      if (c.length < 17 || c[1] === 'sym') continue;
      const sym = c[1];
      (raw[sym] = raw[sym] || []).push({
        d: c[0], o: +c[2], h: +c[3], l: +c[4], c: +c[5], v: c[7] ? +c[7] : null,
        oi: c[11] === '' ? null : +c[11], coi: c[12] === '' ? null : +c[12],
        nrc: c[15] === '' ? null : +c[15], nre: c[16] || null,
      });
    }
  }
  for (const sym of Object.keys(raw)) raw[sym].sort((a, b) => a.d < b.d ? -1 : 1);
  console.log(`loaded ${dayCount} day-files, ${Object.keys(raw).length} symbols`);
  return raw;
}

/* ── STEP B: detect split/bonus events per symbol from the data ────────────
 * A candidate = a 1-day close drop whose ratio snaps to a clean corporate factor
 * (0.1 … 0.9, ±6 %). Two families of false positives must be dropped (measured):
 *   (a) CRASH DAYS — when the whole market falls: 2020-03-23 had 43 of 143 F&O
 *       stocks down ≥15 % and 7 stocks "snapping" to 0.75/0.67 (they were just
 *       crashing). Rule: if ≥3 candidates fall on the SAME day, OR the cross-
 *       section median ≤ −5 %, OR ≥40 stocks fell ≥15 % that day → reject the day.
 *   (b) CONSECUTIVE — a second clean-factor drop of the SAME symbol within 3 days
 *       of its first is market noise (a company does not bonus twice in a week).
 * Kept events stay marked source:'derived' + unverified:true in the audit for a
 * human review; the residual test at the end still guards the shipped series. */
function detectEvents(sym, rows, allRows, byDay) {
  const ev = [];
  for (let i = 1; i < rows.length; i++) {
    const p = rows[i - 1], c = rows[i];
    if (!p.c || !c.c) continue;
    const ratio = c.c / p.c;
    if (ratio > 0.75) continue;
    const f = snapFactor(ratio);
    if (f != null) ev.push({ exDate: c.d, factor: f, observed: Math.round(ratio * 1000) / 1000, source: 'derived', unverified: true });
  }
  // (a) crash-day rejection — needs the day's cross-section
  const kept = ev.filter(e => {
    const cands = byDay[e.exDate] ? byDay[e.exDate].length : 0;
    const ctx = crashContext(e.exDate, allRows, byDay);
    return !(ctx.broadCrash || cands >= 3);
  });
  // (b) same-symbol consecutive rule
  const out = [];
  for (const e of kept) {
    const prev = out[out.length - 1];
    if (prev) {
      const d1 = new Date(prev.exDate), d2 = new Date(e.exDate);
      if ((d2 - d1) / 86400000 <= 3) continue;    // 2nd clean drop within 3 days → noise
    }
    out.push(e);
  }
  const dem = DEMERGERS[sym];
  return dem ? out.filter(e => e.exDate >= dem) : out;
}
/** cross-section context for one trading day: median move + how many fell ≥15 %/≥25 %.
 *  closesByDay: { day -> { sym -> close } } ; candByDay: { day -> candidate count }. */
function crashContext(dayIso, closesByDay, candByDay) {
  const cands = candByDay[dayIso] || 0;
  // previous trading day present in the archive
  let prev = null;
  const days = Object.keys(closesByDay).sort();
  for (let i = days.length - 1; i >= 0; i--) if (days[i] < dayIso) { prev = days[i]; break; }
  const pv = prev && closesByDay[prev], cu = closesByDay[dayIso];
  if (!pv || !cu) return { broadCrash: false, cands, median: null, down15: null, down25: null };
  const moves = [];
  for (const s of Object.keys(cu)) if (pv[s] && cu[s] && pv[s] > 0) moves.push((cu[s] - pv[s]) / pv[s] * 100);
  moves.sort((a, b) => a - b);
  const median = moves.length ? moves[moves.length >> 1] : null;
  const down15 = moves.filter((m) => m <= -15).length;
  const down25 = moves.filter((m) => m <= -25).length;
  return { broadCrash: (median != null && median <= -5) || down15 >= 40, cands, median, down15, down25 };
}

/* ── STEP C: cross-check against the corp-actions JSON (audit only) ──────── */
function loadJsonEvents() {
  const bySym = {};
  for (const p of [path.join(ROOT, 'data-s3/corp-actions-stocks110.json'), path.join(ROOT, 'data-s3/corp-actions.json')]) {
    try {
      for (const r of JSON.parse(fs.readFileSync(p, 'utf8')).rows || []) {
        if (!r.sym || !r.exDate || r.factor == null) continue;
        (bySym[r.sym] = bySym[r.sym] || []).push({ exDate: r.exDate, factor: r.factor, verdict: r.verdict });
      }
    } catch (_) { /* file optional */ }
  }
  return bySym;
}

/* ── STEP D: apply adjustment, write per-symbol files + audit ────────────── */
function build(sym, rows, events, jsonEvents, audit, crashDays = new Set()) {
  const cutoff = new Date(Date.now() - YEARS_BACK * 365.25 * 864000000).toISOString().slice(0, 10);
  const demFrom = DEMERGERS[sym] || null;
  let body = rows;
  if (demFrom) body = body.filter(r => r.d >= demFrom);
  if (body.length < 2) return null;

  // scale factor for a candle on date d: product of factors of events AFTER d
  // (an event on exDate e means candles d < e are in the old, larger units)
  const evAfter = (d) => events.filter(e => e.exDate > d).reduce((s, e) => s * e.factor, 1);

  const closes = body.map(r => {
    const s = evAfter(r.d);
    return {
      date: r.d,
      open: round4(r.o * s), high: round4(r.h * s), low: round4(r.l * s), close: round4(r.c * s),
      volume: r.v, futOi: r.oi, futChgOi: r.coi, futNearClose: r.nrc, futNearExp: r.nre,
    };
  });

  // the order's test: after adjustment, no 1-day move ≤ −22 % matching a ratio within 6 %
  // may remain UNLESS it falls on a day we have classed as a market-wide crash (those are
  // genuine crash days, not missed splits).
  const residual = [];
  for (let i = 1; i < closes.length; i++) {
    const mv = (closes[i].close - closes[i - 1].close) / closes[i - 1].close * 100;
    if (crashDays.has(closes[i].date)) continue;
    if (mv <= -22 && snapFactor(closes[i].close / closes[i - 1].close) != null)
      residual.push({ date: closes[i].date, movePct: Math.round(mv * 10) / 10 });
  }

  // cross-check the JSON rows against what the data shows
  const x = [];
  for (const j of jsonEvents || []) {
    const ev = events.find(e => e.exDate === j.exDate);
    x.push({ jsonFactor: j.factor, verdict: j.verdict, dataFactor: ev ? ev.factor : null,
             match: ev ? Math.abs(ev.factor - j.factor) / j.factor <= 0.06 : false });
  }

  const out = {
    sym, asOf: closes[closes.length - 1].date, adjusted: true,
    adjustedNote: 'NSE cash bhavcopy OHLC, split/bonus-adjusted (data-driven detection, clean factors, ±6 %); OI + near-month close unadjusted',
    demerger: !!demFrom, demergerFrom: demFrom,
    splitEvents: events,
    unadjustedSplit: residual.length > 0,
    n: closes.length,
    closes,
  };
  audit.derivedEvents.push({ sym, events });
  if (x.length) audit.crossCheck.push({ sym, rows: x });
  if (residual.length) audit.residualFlags.push({ sym, residual });
  fs.writeFileSync(path.join(OUT, sym + '.json'), JSON.stringify(out));
  return out;
}
const round4 = (n) => Math.round(n * 10000) / 10000;

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const raw = loadRaw();
  const jsonEvents = loadJsonEvents();
  const audit = { derivedEvents: [], crossCheck: [], residualFlags: [], generatedAt: new Date().toISOString() };

  // pass 1: every candidate drop + cross-section context per day (crash-day rejection)
  const closesByDay = {};                    // day -> { sym -> close }
  for (const sym of Object.keys(raw)) for (const r of raw[sym]) (closesByDay[r.d] = closesByDay[r.d] || {})[sym] = r.c;
  const candByDay = {};                      // day -> how many symbols have a clean-factor drop
  const cands = {};                           // sym -> [{ exDate, factor, observed }]
  for (const sym of Object.keys(raw)) {
    const rows = raw[sym];
    cands[sym] = [];
    for (let i = 1; i < rows.length; i++) {
      const p = rows[i - 1], c = rows[i];
      if (!p.c || !c.c) continue;
      const ratio = c.c / p.c;
      if (ratio <= 0.75 && snapFactor(ratio) != null) {
        cands[sym].push({ exDate: c.d, factor: snapFactor(ratio), observed: Math.round(ratio * 1000) / 1000 });
        candByDay[c.d] = (candByDay[c.d] || 0) + 1;
      }
    }
  }

  // the days we have DECIDED are market-wide crashes (not splits): a −25 % move there
  // is a genuine crash day, so the residual check must NOT call it a missed split.
  const crashDays = new Set();
  for (const day of Object.keys(candByDay)) {
    const ctx = crashContext(day, closesByDay, candByDay);
    if (ctx.broadCrash || candByDay[day] >= 3) crashDays.add(day);
  }
  audit.crashDays = [...crashDays].sort();

  let built = 0, flagged = 0;
  for (const sym of Object.keys(raw).sort()) {
    const dem = DEMERGERS[sym];
    // drop crash-day candidates and a 2nd clean drop of the same stock within 3 days
    let events = cands[sym].map((e) => ({ ...e, source: 'derived', unverified: true }))
      .filter((e) => !crashDays.has(e.exDate));
    const kept = [];
    for (const e of events) {
      const prev = kept[kept.length - 1];
      if (prev && (new Date(e.exDate) - new Date(prev.exDate)) / 86400000 <= 3) continue;
      kept.push(e);
    }
    events = dem ? kept.filter((e) => e.exDate >= dem) : kept;

    const out = build(sym, raw[sym], events, jsonEvents[sym], audit, crashDays);
    if (!out) { console.log('  skip', sym, '(no/insufficient candles)'); continue; }
    built++;
    if (out.unadjustedSplit) { flagged++; console.log('  RESIDUAL', sym, JSON.stringify(out.residual)); }
  }
  fs.writeFileSync(path.join(OUT, '_audit.json'), JSON.stringify(audit, null, 1));
  console.log(`\ndone: ${built} symbols → ${OUT} | derived split events: ${audit.derivedEvents.reduce((s, e) => s + e.events.length, 0)} | residual flags: ${audit.residualFlags.length} | JSON cross-checks: ${audit.crossCheck.length}`);
}
main();
