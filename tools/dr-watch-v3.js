#!/usr/bin/env node
/* RESEARCH-ONLY forward tracker for the V3 cell of docs/DR-OI-GATE-12Y-PROTOCOL.md
   (the 10% OI CALL + EMA200-above + NSE-filing gate, 12y measured 45.3% on n=128).

   Every run (do it AFTER 15:14 close, when the day's OI digest + EOD closes
   exist):
     1. digest day D from data/ema-scanner/iv-history/oi-YYYY-MM-DD.jsonl
        (first vs last intraday OI tick, per instrument) — the SAME OI
        definition as the 12y backtest;
     2. signal D = CE OI +10% AND PE OI -10% for a stock, AND stock close[D]
        > EMA200 (NSE official EOD), AND a NSE board-meeting filing (any,
        current-symbol) within D-3..D trading days (outputs/filing-archive-12y);
     3. append one row to outputs/dr-watch-v3/log.jsonl — NEVER overwrite
        earlier rows (idempotent: one row per (date,sym), checked on load);
     4. auto-fill outcome: close[D+5 trading days] / close[D] - 1 when the
        forward close exists; HIT = > +1% (protocol).
     5. print the rolling watch stats vs the 12y cell estimate (45.3%, CI
        [37,54]) and the base rate (41.2%).

   0 Dhan, 0 network, 0 bot. Writes only under outputs/dr-watch-v3/.
   Usage: node tools/dr-watch-v3.js            # digest+log today's day if held
          node tools/dr-watch-v3.js --date 2026-11-17
          node tools/dr-watch-v3.js --refill   # only re-fill outcomes
*/
'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..');
const OI_DIR = path.join(ROOT, 'data/ema-scanner/iv-history');
const OUT = path.join(ROOT, 'outputs/dr-watch-v3');
const LOG = path.join(OUT, 'log.jsonl');
const STATUS = path.join(OUT, 'status.json');
const FILING = path.join(ROOT, 'outputs/filing-archive-12y/board-meetings.json');
const DB = path.join(ROOT, 'data/events/events.db');
const EXCLUDED = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX', 'USDINR', 'GBPINR', 'EURINR', 'INDIAVIX', 'BTCUSD', 'ETHUSD']);
const OITH = 10, MTH = 1.0, EVENT_DAYS = 3, EMA_N = 200;

const args = process.argv.slice(2);
const di = args.indexOf('--date');
const REFILL = args.includes('--refill');

function loadClosesAndDays() {
  const db = new DatabaseSync(DB, { readOnly: true });
  let tdays = db.prepare("SELECT trade_date FROM trading_day WHERE session_type='REGULAR' ORDER BY trade_date").all().map(r => r.trade_date);
  // The events.db calendar lags (daily bhavcopy import not yet run for the newest
  // days): extend it with observed official-close days, sorted. Forward steps that
  // land on extended days are labelled by the same tdays index.
  const closes0 = db.prepare("SELECT DISTINCT trade_date FROM price_daily WHERE quality='OFFICIAL_EOD'").all().map(r => r.trade_date);
  const have = new Set(tdays);
  for (const d of closes0) if (!have.has(d)) tdays.push(d);
  tdays.sort();
  const rank = new Map(tdays.map((d, i) => [d, i]));
  const closes = {};
  for (const r of db.prepare("SELECT s.nse_symbol sym, p.trade_date day, p.close FROM price_daily p JOIN symbol s ON s.symbol_id=p.symbol_id WHERE p.quality='OFFICIAL_EOD'").all()) {
    if (r.close == null) continue;
    (closes[r.sym] ||= {})[r.day] = r.close;
  }
  const ema = {};
  const alpha = 2.0 / (EMA_N + 1);
  for (const sym of Object.keys(closes)) {
    const dm = closes[sym];
    const ds = Object.keys(dm).sort();
    let e = null, cnt = 0;
    const out = {};
    for (const d of ds) {
      e = e === null ? dm[d] : alpha * dm[d] + (1 - alpha) * e;
      cnt++;
      out[d] = cnt > EMA_N ? e : null;
    }
    ema[sym] = out;
  }
  return { tdays, rank, closes, ema };
}

function loadFilingMap() {
  // current-NSE-symbol board-meeting dates (day-of-date aliasing is a labeled
  // simplification vs the 12y tool; both OI and filings key on current symbol)
  const MAP = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  if (!fs.existsSync(FILING)) { console.error('FILING ARCHIVE MISSING: ' + FILING + ' (run node tools/filing-archive-12y.js first)'); process.exit(2); }
  const rows = JSON.parse(fs.readFileSync(FILING, 'utf8'));
  const bySym = {};
  for (const r of rows) {
    const p = String(r.meetingDate || '').split('-');
    if (p.length !== 3 || !MAP[String(p[1]).toLowerCase().slice(0, 3)]) continue;
    const iso = p[2] + '-' + String(MAP[String(p[1]).toLowerCase().slice(0, 3)]).padStart(2, '0') + '-' + p[0].padStart(2, '0');
    (bySym[r.sym] ||= new Set()).add(iso);
  }
  return bySym;
}

function digestDay(date) {
  const f = path.join(OI_DIR, 'oi-' + date + '.jsonl');
  if (!fs.existsSync(f)) return null;
  // single pass, first and last intraday OI tick per instrument (OI day definition
  // of the 12y backtest; the held day-file rows are NOT globally time-sorted, so
  // "first seen / last seen in file" is the documented approximation)
  const st = {};
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch (e) { continue; }
    const pipe = String(j.k || '').lastIndexOf('|');
    if (pipe < 0) continue;
    const sym = j.k.slice(0, pipe), type = j.k.slice(pipe + 1);
    if ((type !== 'CE' && type !== 'PE') || EXCLUDED.has(sym)) continue;
    const e = st[sym] || (st[sym] = { first: {}, last: {} });
    if (e.first[type] === undefined) e.first[type] = j.oi;
    e.last[type] = j.oi;
  }
  const out = {};
  for (const [sym, e] of Object.entries(st)) {
    const ceF = e.first.CE, ceL = e.last.CE, peF = e.first.PE, peL = e.last.PE;
    if (ceF == null || peF == null || ceF <= 0 || peF <= 0) continue;
    out[sym] = { cePct: +(((ceL - ceF) / ceF) * 100).toFixed(2), pePct: +(((peL - peF) / peF) * 100).toFixed(2) };
  }
  return out;
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const { tdays, rank, closes, ema } = loadClosesAndDays();
  const filing = loadFilingMap();

  // previous log rows
  let prev = [];
  if (fs.existsSync(LOG)) prev = fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  const logged = new Set(prev.map(r => r.date + '|' + r.sym));

  // which days to process
  let dates;
  if (di >= 0) dates = [args[di + 1]];
  else if (REFILL) {
    // refill: every held day-file, re-checking outcomes only for logged rows
    const held = fs.readdirSync(OI_DIR).filter(f => /^oi-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map(f => f.slice(3, 13));
    const daysSeen = new Set(prev.map(r => r.date));
    dates = [...held, ...daysSeen];
  } else {
    // default: the NEWEST held day-file (run after 15:14 when the day is held)
    const held = fs.readdirSync(OI_DIR).filter(f => /^oi-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map(f => f.slice(3, 13)).sort();
    dates = held.length ? [held[held.length - 1]] : [];
    if (!dates.length) { console.log('no held oi-*.jsonl found under ' + OI_DIR + ' — nothing to do'); return; }
  }

  let added = 0;
  for (const date of dates) {
    let oi;
    try { oi = digestDay(date); } catch (e) { console.log(date + ': OI digest failed (' + e.message + ') — skip'); continue; }
    if (!oi) { console.log(date + ': no held oi-' + date + '.jsonl — skip (run after 15:15, day file not held yet)'); continue; }
    for (const [sym, chg] of Object.entries(oi)) {
      if (logged.has(date + '|' + sym)) continue;
      if (!(chg.cePct >= OITH && chg.pePct <= -OITH)) continue;
      const closeD = (closes[sym] || {})[date];
      const rnk = rank.get(date);
      if (closeD == null) {
        // OI gate passed but the official EOD close is not in events.db yet
        // (daily 19:30 job). Log PENDING; --refill completes the gate later.
        const row = { date, sym, cePct: chg.cePct, pePct: chg.pePct, close: null, ema200: null,
          filingsWithin3d: null, gatePending: true, rejected: false, rejectReason: null,
          fwd5_close_date: null, fwd5pct: null, hit: null,
          loggedAt: new Date().toISOString() };
        prev.push(row); logged.add(date + '|' + sym);
        fs.appendFileSync(LOG, JSON.stringify(row) + '\n');
        added++;
        console.log(date + ' ' + sym + ': OI gate passed, EOD close not loaded yet -> PENDING row logged');
        continue;
      }
      // full gate evaluation (close available)
      const e = (ema[sym] || {})[date];
      if (e == null || !(closeD > e)) continue; // EMA200 gate FAILED (or warm-up): not a signal
      // filing gate: meetings on a trading day within D-3..D (calendar-day
      // approximation when the day is not yet in the held trading calendar)
      const set = filing[sym];
      let filings = 0, filingApprox = false;
      if (set) {
        if (rnk !== undefined && rnk >= EVENT_DAYS) {
          for (let k = 0; k <= EVENT_DAYS; k++) if (set.has(tdays[rnk - k])) filings++;
        } else {
          const from = new Date(date + 'T00:00:00Z'); from.setUTCDate(from.getUTCDate() - 5);
          const lo = from.toISOString().slice(0, 10);
          for (const f of set) if (f >= lo && f <= date) filings++;
          filingApprox = true;
        }
      }
      if (filings < 1) continue; // filing gate FAILED: not a signal
      const fwdIdx = (rnk !== undefined && rnk + 5 < tdays.length) ? tdays[rnk + 5] : null;
      const fwd5 = (fwdIdx && closes[sym] && closes[sym][fwdIdx] != null)
        ? +(((closes[sym][fwdIdx] - closeD) / closeD) * 100).toFixed(2) : null;
      const row = {
        date, sym, cePct: chg.cePct, pePct: chg.pePct, close: closeD, ema200: +e.toFixed(2),
        filingsWithin3d: filings, filingGateApprox: filingApprox || undefined,
        gatePending: false, rejected: false, rejectReason: null,
        fwd5_close_date: fwdIdx || null, fwd5pct: fwd5,
        hit: fwd5 == null ? null : (fwd5 > MTH ? 'HIT' : (fwd5 <= -MTH ? 'MISS' : 'AMBIG')),
        loggedAt: new Date().toISOString(),
      };
      prev.push(row); logged.add(date + '|' + sym);
      fs.appendFileSync(LOG, JSON.stringify(row) + '\n');
      added++;
      console.log(date + ' ' + sym + ': V3 signal logged (CE+' + chg.cePct + '% PE' + chg.pePct + '%, close ' + closeD + ' > EMA200 ' + row.ema200 + ', filings ' + filings + (filingApprox ? ' approx' : '') + ') -> fwd5 ' + (fwd5 == null ? 'pending' : fwd5 + '% ' + row.hit));
    }
  }

  if (REFILL) {
    // 1) complete gatePending rows now that the official EOD close may be loaded
    let changed = false;
    for (const r of prev) {
      if (!r.gatePending) continue;
      const base = (closes[r.sym] || {})[r.date];
      if (base == null) { console.log('refill: ' + r.date + ' ' + r.sym + ' close still not loaded — stays PENDING'); continue; }
      const e = (ema[r.sym] || {})[r.date];
      const set = filing[r.sym];
      const rnk = rank.get(r.date);
      let filings = 0, filingApprox = false;
      if (set) {
        if (rnk !== undefined && rnk >= EVENT_DAYS) {
          for (let k = 0; k <= EVENT_DAYS; k++) if (set.has(tdays[rnk - k])) filings++;
        } else {
          const from = new Date(r.date + 'T00:00:00Z'); from.setUTCDate(from.getUTCDate() - 5);
          const lo = from.toISOString().slice(0, 10);
          for (const f of set) if (f >= lo && f <= r.date) filings++;
          filingApprox = true;
        }
      }
      const emaFail = e == null ? 'EMA warm-up' : (base <= e ? 'below EMA200' : null);
      if (emaFail || filings < 1) {
        r.rejected = true;
        r.rejectReason = emaFail || 'no filing D-3..D';
        r.gatePending = false;
        changed = true;
        console.log('refill: ' + r.date + ' ' + r.sym + ' REJECTED (' + r.rejectReason + ')');
        continue;
      }
      r.close = base;
      r.ema200 = +e.toFixed(2);
      r.filingsWithin3d = filings;
      if (filingApprox) r.filingGateApprox = true;
      r.gatePending = false;
      const fwdIdx = (rnk !== undefined && rnk + 5 < tdays.length) ? tdays[rnk + 5] : null;
      const fwd = fwdIdx ? (closes[r.sym] || {})[fwdIdx] : null;
      r.fwd5_close_date = fwdIdx || null;
      r.fwd5pct = fwd != null ? +(((fwd - base) / base) * 100).toFixed(2) : null;
      r.hit = r.fwd5pct == null ? null : (r.fwd5pct > MTH ? 'HIT' : (r.fwd5pct <= -MTH ? 'MISS' : 'AMBIG'));
      changed = true;
      console.log('refill: ' + r.date + ' ' + r.sym + ' gate PASS -> fwd5 ' + (r.fwd5pct == null ? 'pending' : r.fwd5pct + '% ' + r.hit));
    }
    // 2) re-fill forward outcomes for gated rows whose 5-day close has since landed
    for (const r of prev) {
      if (r.rejected || r.hit !== null || r.close == null) continue;
      const rnk = rank.get(r.date);
      if (rnk === undefined || rnk + 5 >= tdays.length) continue;
      const fwd = (closes[r.sym] || {})[tdays[rnk + 5]];
      if (fwd == null) continue;
      r.fwd5_close_date = tdays[rnk + 5];
      r.fwd5pct = +(((fwd - r.close) / r.close) * 100).toFixed(2);
      r.hit = r.fwd5pct > MTH ? 'HIT' : (r.fwd5pct <= -MTH ? 'MISS' : 'AMBIG');
      changed = true;
      console.log('refill: ' + r.date + ' ' + r.sym + ' -> fwd5 ' + r.fwd5pct + '% ' + r.hit);
    }
    if (changed) fs.writeFileSync(LOG, prev.map(r => JSON.stringify(r)).join('\n') + '\n');
  }

  // rolling stats over the whole watch log
  const all = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
  const scored = all.filter(r => r.hit && r.hit !== 'AMBIG');
  const hits = scored.filter(r => r.hit === 'HIT').length;
  const rejected = all.filter(r => r.rejected).length;
  const pending = all.filter(r => r.gatePending && !r.rejected).length;
  const gated = all.filter(r => !r.rejected && !r.gatePending).length;
  const stats = {
    generatedAt: new Date().toISOString(),
    cell: 'V3 = 10% OI CALL + close>EMA200 + NSE filing within D-3..D (gate backtest measured 45.3%, CI [37,54], n=128; base rate 41.2%)',
    oiGateRows: all.length,
    gatedSignalRows: gated,
    rejected: rejected,
    pendingClose: pending,
    scored: scored.length,
    hits,
    hitRate: scored.length ? Math.round(100 * hits / scored.length) + '%' : 'n/a (none scored yet)',
    note: 'A PENDING row (official EOD close not yet in events.db) becomes a gated or rejected row on the next --refill. HIT/MISS only counts gated rows with a forward close; AMBIG = |fwd5|<=1%. Forward steps on calendar-extended days are labelled, not asserted.',
  };
  fs.writeFileSync(STATUS, JSON.stringify({ ...stats, log: all }, null, 1));
  console.log('\nWATCH: ' + stats.oiGateRows + ' OI-gate rows, ' + stats.gatedSignalRows + ' gated, ' + stats.rejected + ' rejected, ' + stats.pendingClose + ' pending | ' + stats.scored + ' scored -> ' + stats.hitRate + ' hit (12y cell 45.3%, base 41.2%)');
}

if (require.main === module) main();
