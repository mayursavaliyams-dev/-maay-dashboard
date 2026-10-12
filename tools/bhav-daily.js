'use strict';
/**
 * tools/bhav-daily.js — T131: keep the NSE bhavcopy stores current, every trading day, with no gap left silent.
 *
 *   node tools/bhav-daily.js                 every missing TRADING day from the day after each store's last file → today
 *   node tools/bhav-daily.js --to 2026-10-12
 *   node tools/bhav-daily.js --dry           say what is missing and why (0 requests)
 *
 * SCHEDULE: S1's 16:00 Mon–Fri slot (TEAM-PROTOCOL §4) runs this command — no new Task Scheduler entry. NSE posts the
 * day's files in the evening, so at 16:00 TODAY is normally NOT_YET_PUBLISHED and is picked up by the next run (the
 * 21:00 report slot may run it again; running it twice is harmless). Yesterday and older gaps are always filled.
 *
 * STORES (the existing downloaders, unchanged; one child run per missing trading day, so a holiday is never asked):
 *   eq     bt-bhav-equity.js   bt-data/bhav-equity/eq-YYYYMMDD.csv.gz   CM bhav + MTO delivery + stock-future OI
 *                              (feeds highlow-data.js PDH/PDL/CPR and daily-candles.js, which extends its cache itself)
 *   stk    bt-bhav-stocks.js   bt-data/bhav-stocks/stk-YYYYMMDD.csv.gz  F&O bhav, stock options (OI / chg OI / volume)
 *   idx    bt-bhav-history.js  bt-data/bhav-multi/idx-YYYYMMDD.csv      F&O bhav, NIFTY/BANKNIFTY/FINNIFTY/MIDCPNIFTY options
 *   nifty  bt-bhav-history.js  bt-data/bhav/nifty-YYYYMMDD.csv          F&O bhav, NIFTY options (the original store)
 *
 * RULES: free public NSE archive (nsearchives.nseindia.com), no login, no key; BHAV_PAUSE_MS = 1100 for every child
 * (≥ 1 request / s) and 1.1 s between children. Holiday-aware through market-calendar.js (config/market-holidays.json);
 * weekends and listed holidays are HOLIDAY, never asked. Idempotent: a day whose file exists is never fetched again.
 * Each store's manifest is MERGED (the 12-year range and tally are kept; this run goes under lastDailyRun) — the
 * downloaders alone would overwrite it with the one-day run.
 *
 * EVERY gap gets a reason (bt-data/bhav-daily-status.json + one line in bt-data/logs/bhav-daily.jsonl):
 *   HOLIDAY            weekend / NSE holiday (named)
 *   NOT_YET_PUBLISHED  today, NSE has not posted the file yet (normal before ~19:00 IST)
 *   MISSING            a past trading day the archive did not serve — exit code 1 so the slot reports it
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const BT = path.join(ROOT, 'bt-data');
const IST = 5.5 * 3600e3;
const PAUSE = 1100;

const STORES = [
  { id: 'eq', script: 'bt-bhav-equity.js', dir: 'bhav-equity', rx: /^eq-(\d{8})\.csv\.gz$/, manifest: 'bhav-equity-manifest.json', env: {} },
  { id: 'stk', script: 'bt-bhav-stocks.js', dir: 'bhav-stocks', rx: /^stk-(\d{8})\.csv\.gz$/, manifest: 'bhav-stocks-manifest.json', env: {} },
  { id: 'idx', script: 'bt-bhav-history.js', dir: 'bhav-multi', rx: /^idx-(\d{8})\.csv$/, manifest: 'bhav-multi-manifest.json', env: { BHAV_OUTDIR: 'bhav-multi', BHAV_MANIFEST: 'bhav-multi-manifest.json', BHAV_SYMBOLS: 'NIFTY,BANKNIFTY,FINNIFTY,MIDCPNIFTY' } },
  { id: 'nifty', script: 'bt-bhav-history.js', dir: 'bhav', rx: /^nifty-(\d{8})\.csv$/, manifest: 'bhav-manifest.json', env: { BHAV_OUTDIR: 'bhav', BHAV_MANIFEST: 'bhav-manifest.json', BHAV_SYMBOLS: 'NIFTY' } },
];

const isoOf = (stamp) => `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`;
const stampOf = (iso) => iso.replace(/-/g, '');
const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const istNow = (now = Date.now()) => new Date(now + IST).toISOString();
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** the days a store holds (ISO, sorted) */
function held(store, bt = BT) {
  let names = [];
  try { names = fs.readdirSync(path.join(bt, store.dir)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return names.map((f) => store.rx.exec(f)).filter(Boolean).map((m) => isoOf(m[1])).sort();
}

/**
 * pure: what a store lacks → [{ day, kind: 'TRADING' | 'HOLIDAY', why }]
 *   every day after the last held file up to `to`, AND every trading day without a file inside the last LOOKBACK
 *   calendar days (so a hole left by a failed day is retried on every run, not skipped once a later day lands)
 * heldDays: sorted ISO days the store holds · cal = { isTradingDay(day), holidayName(day), isWeekend(day) }
 */
const LOOKBACK_DAYS = 30;
function gaps(heldDays, to, cal, lookback = LOOKBACK_DAYS) {
  const out = [];
  const list = Array.isArray(heldDays) ? heldDays : heldDays ? [heldDays] : [];
  if (!list.length) return out;
  const have = new Set(list);
  const last = list[list.length - 1];
  let start = plus(to, -lookback);
  if (plus(last, 1) < start) start = plus(last, 1);
  if (start <= list[0]) start = plus(list[0], 1);
  for (let d = start; d <= to; d = plus(d, 1)) {
    if (have.has(d)) continue;
    if (cal.isTradingDay(d)) out.push({ day: d, kind: 'TRADING' });
    else if (d > last) out.push({ day: d, kind: 'HOLIDAY', why: cal.isWeekend(d) ? 'weekend' : `NSE holiday: ${cal.holidayName(d) || 'listed'}` });
  }
  return out;
}

/** pure: the reason for a trading day still without a file after the run */
function reasonFor(day, todayIst) {
  if (day >= todayIst) return { status: 'NOT_YET_PUBLISHED', why: 'NSE posts the day\'s bhavcopy in the evening (normally by ~19:00 IST); the next run picks it up' };
  return { status: 'MISSING', why: 'past trading day, the NSE archive served no file (both UDiFF and legacy URLs tried) — retried on every run' };
}

/** merge a downloader's one-run manifest into the long one (range + tally kept; this run under lastDailyRun) */
function mergeManifest(before, after, heldDays) {
  if (!before) return after ? { ...after, lastDailyRun: { builtAt: after.builtAt, range: after.range, tally: after.tally } } : null;
  const out = { ...before };
  if (heldDays.length) out.range = [before.range ? before.range[0] : heldDays[0], heldDays[heldDays.length - 1]];
  if (after) out.lastDailyRun = { builtAt: after.builtAt, range: after.range, tally: after.tally, errors: after.errors };
  out.dailyJob = 'tools/bhav-daily.js (T131): range[1] = last file held; tally = the original full build; lastDailyRun = the newest catch-up';
  return out;
}

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }

function run({ to = null, dry = false, now = Date.now(), bt = BT, cal = require(path.join(ROOT, 'market-calendar.js')), spawn = spawnSync } = {}) {
  const todayIst = istNow(now).slice(0, 10);
  const target = to || todayIst;
  const report = { ranAt: new Date(now).toISOString(), ranAtIst: istNow(now).slice(0, 16).replace('T', ' '), target, dry, requestsPaceMs: PAUSE, calendarYearCovered: cal.yearCovered ? cal.yearCovered(target) : null, stores: {} };
  for (const s of STORES) {
    const before = held(s, bt);
    const last = before.length ? before[before.length - 1] : null;
    const g = gaps(before, target, cal);
    const trading = g.filter((x) => x.kind === 'TRADING').map((x) => x.day);
    const r = { dir: `bt-data/${s.dir}`, lastHeldBefore: last, toFetch: trading, added: [], gaps: [], childRuns: 0 };
    if (!last) r.gaps.push({ day: null, status: 'MISSING', why: 'store empty — run the full downloader once' });
    if (!dry && trading.length) {
      const mf = path.join(bt, s.manifest);
      const mBefore = readJson(mf);
      for (const day of trading) {
        if (r.childRuns) sleepSync(PAUSE);
        const res = spawn(process.execPath, [path.join(ROOT, s.script), day, day], { cwd: ROOT, env: { ...process.env, ...s.env, BHAV_PAUSE_MS: String(PAUSE) }, encoding: 'utf8', timeout: 180000 });
        r.childRuns++;
        if (res.status !== 0) r.childErrors = (r.childErrors || []).concat(`${day}: exit ${res.status} ${String(res.stderr || res.error || '').slice(0, 160)}`);
      }
      const mAfter = readJson(mf);
      const heldNow = held(s, bt);
      const merged = mergeManifest(mBefore, mAfter, heldNow);
      if (merged) fs.writeFileSync(mf, JSON.stringify(merged, null, 2));
    }
    const after = new Set(held(s, bt));
    for (const x of g) {
      if (x.kind === 'HOLIDAY') { r.gaps.push({ day: x.day, status: 'HOLIDAY', why: x.why }); continue; }
      if (after.has(x.day)) { if (!dry) r.added.push(x.day); continue; }
      r.gaps.push({ day: x.day, ...(dry ? { status: 'TO_FETCH', why: 'trading day without a file' } : reasonFor(x.day, todayIst)) });
    }
    const allHeld = [...after].sort();
    r.lastHeldAfter = allHeld.length ? allHeld[allHeld.length - 1] : null;
    report.stores[s.id] = r;
  }
  report.missing = Object.values(report.stores).reduce((n, r) => n + r.gaps.filter((x) => x.status === 'MISSING').length, 0);
  report.notYetPublished = Object.values(report.stores).reduce((n, r) => n + r.gaps.filter((x) => x.status === 'NOT_YET_PUBLISHED').length, 0);
  report.ok = report.missing === 0;
  if (!dry) {
    fs.writeFileSync(path.join(bt, 'bhav-daily-status.json'), JSON.stringify(report, null, 2));
    fs.mkdirSync(path.join(bt, 'logs'), { recursive: true });
    fs.appendFileSync(path.join(bt, 'logs', 'bhav-daily.jsonl'), JSON.stringify({ at: report.ranAt, target, ok: report.ok, missing: report.missing, notYetPublished: report.notYetPublished, added: Object.fromEntries(Object.entries(report.stores).map(([k, v]) => [k, v.added])), lastHeld: Object.fromEntries(Object.entries(report.stores).map(([k, v]) => [k, v.lastHeldAfter])) }) + '\n');
  }
  return report;
}

module.exports = { run, gaps, reasonFor, mergeManifest, held, STORES, stampOf };

if (require.main === module) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--to');
  const r = run({ to: i >= 0 ? argv[i + 1] : null, dry: argv.includes('--dry') });
  for (const [id, s] of Object.entries(r.stores)) console.log(`${id.padEnd(5)} ${s.dir.padEnd(22)} last ${s.lastHeldBefore} → ${s.lastHeldAfter}  added [${s.added.join(', ')}]  gaps ${s.gaps.map((g) => `${g.day} ${g.status}`).join('; ') || '-'}${s.childErrors ? '  ERR ' + s.childErrors.join(' | ') : ''}`);
  console.log(JSON.stringify({ ok: r.ok, missing: r.missing, notYetPublished: r.notYetPublished }));
  process.exit(r.ok ? 0 : 1);
}
