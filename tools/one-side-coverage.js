'use strict';
/**
 * tools/one-side-coverage.js — one-side move TRACKING scoreboard for every NSE F&O stock (owner-approved 2026-11-12).
 *
 *   node tools/one-side-coverage.js [--no-history]     one snapshot now
 *   node tools/one-side-coverage.js --loop             one snapshot after every closed 3-minute candle until 15:33 IST
 *
 * For each stock in today's dated NSE F&O list (data/fo-eligibility/<day>.json — the count is read, never assumed)
 * it asks the RUNNING bot two in-memory questions on loopback only:
 *   GET /api/ema-scanner/symbol/:sym          is there a candle source for this stock, is it warm, how old
 *   GET /api/stock-paper/movement?symbol=     the one-side detector's own answer on FINAL 3-minute bars
 * Both routes read held state only (checked in code 2026-11-12): 0 Dhan calls, 0 AI calls, no orders, no restart.
 *
 * Output: public/one-side-coverage.json (generated snapshot for /one-side-coverage.html) and, unless --no-history,
 * one appended line per newly DETECTED move in data/one-side/<day>.jsonl. Nothing is deleted or overwritten in data/.
 * INFO_ONLY: a detected one-side move is an observation on the stock price, not a forecast and not option P&L.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const IST_MS = 330 * 60000;
const istIso = (ms) => new Date(ms + IST_MS).toISOString().replace('Z', '+05:30');
const istDay = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const first = (a) => (Array.isArray(a) && a.length ? String(a[0]) : null);

/** Only the bot on this machine may be asked. */
function assertLoopback(base) {
  const u = new URL(base);
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) throw new Error('base URL must be http loopback');
  return u.origin;
}

/** Newest dated eligibility snapshot; `stale` when it is not today's. Missing file -> null (never a guessed list). */
function readEligibility(dir, day) {
  let file = path.join(dir, `${day}.json`), stale = false;
  if (!fs.existsSync(file)) {
    const all = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f.slice(0, 10) <= day).sort() : [];
    if (!all.length) return null;
    file = path.join(dir, all[all.length - 1]); stale = true;
  }
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const symbols = j && j.symbols && typeof j.symbols === 'object' ? Object.keys(j.symbols).sort() : [];
  if (!symbols.length) return null;
  return { day: j.day || path.basename(file, '.json'), fetchedAt: j.fetchedAt || null, stale, symbols, banned: Array.isArray(j.banned) ? j.banned : null, file: path.relative(ROOT, file).replace(/\\/g, '/') };
}

/**
 * One word for "is this stock being tracked for one-side moves right now", plus why not.
 *   TRACKED           the detector evaluated a FINAL 3-minute bar (lastClosedAt is set)
 *   MARKET_CLOSED     the detector does not run outside the session
 *   NO_CANDLE_SOURCE  the stock is not in the candle scanner, so the detector can never see it
 *   WARMING           candle history is still loading
 *   BLOCKED           the detector refused (ban, eligibility, gap, non-FINAL bar ...) — reason kept
 *   UNKNOWN           the bot did not answer
 */
function trackState(scanner, movement) {
  if (!movement || movement.error) return { state: 'UNKNOWN', why: (movement && movement.error) || 'no answer from the bot' };
  const reason = first(movement.reasons);
  if (movement.lastClosedAt) return { state: 'TRACKED', why: null };
  if (reason && /market closed/i.test(reason)) return { state: 'MARKET_CLOSED', why: reason };
  if (scanner && scanner.inScanner === false) return { state: 'NO_CANDLE_SOURCE', why: 'not in the candle scanner universe' };
  if (scanner && scanner.inScanner === true && scanner.warm === false) return { state: 'WARMING', why: scanner.warmError || 'candle history still loading' };
  return { state: 'BLOCKED', why: reason || movement.code || 'no reason given' };
}

function rowOf(sym, elig, scanner, movement) {
  const m = movement && !movement.error ? movement : null, x = m && m.metrics ? m.metrics : {};
  const ts = trackState(scanner, movement);
  /* open / last price only when they are the detector's own bars: same day, first bar at 09:15, last bar = the evaluated one */
  const sb = scanner && scanner.sessionBars ? scanner.sessionBars : null, closedMs = m && m.lastClosedAt ? Date.parse(m.lastClosedAt) : null;
  const sameDay = sb && closedMs != null && sb.day === istDay(closedMs) && sb.firstT === Date.parse(sb.day + 'T00:00:00+05:30') + STRONG.openMin * 60000;
  const row = {
    sym, banned: elig.banned ? elig.banned.includes(sym) : null,
    state: ts.state, why: ts.why, whyGu: m ? first(m.reasonsGu) : null,
    scanner: scanner ? { in: scanner.inScanner, warm: scanner.warm == null ? null : scanner.warm, ageSec: num(scanner.ageSec), error: scanner.error || null } : null,
    status: m ? m.status || null : null, direction: m ? m.direction || null : null, side: m ? m.studySide || null : null,
    lastClosedAt: m ? m.lastClosedAt || null : null, closedBars: m ? num(m.closedBars) : null, source: m ? m.source || null : null,
    movePct: num(x.movePct), efficiency: num(x.efficiency), directional: num(x.directionalFraction), pullbackPct: num(x.pullbackPct), extensionAtr: num(x.extensionAtr),
    stEma: m && m.supertrendEma ? { status: m.supertrendEma.status || null, direction: m.supertrendEma.direction || null } : null,
    openPx: sameDay && sb.open > 0 ? sb.open : null, lastPx: sameDay && sb.lastT + 180000 === closedMs && sb.lastClose > 0 ? sb.lastClose : null,
  };
  const ss = strongStart(row, row.openPx);
  row.fromOpenPct = ss.fromOpenPct; row.minutesFromOpen = ss.minutes; row.strongStart = ss.tag;
  return row;
}

function summarise(rows) {
  const by = {}, why = {};
  for (const r of rows) {
    by[r.state] = (by[r.state] || 0) + 1;
    if (r.state !== 'TRACKED' && r.why) why[r.why] = (why[r.why] || 0) + 1;
  }
  const detected = rows.filter((r) => r.status === 'DETECTED');
  return { total: rows.length, byState: by, notTrackedReasons: Object.entries(why).sort((a, b) => b[1] - a[1]).map(([reason, n]) => ({ reason, n })),
    detected: detected.length, up: detected.filter((r) => r.direction === 'UP').length, down: detected.filter((r) => r.direction === 'DOWN').length,
    strongStart: detected.filter((r) => r.strongStart === true).length, strongStartUnknown: detected.filter((r) => r.strongStart == null).length,
    inScanner: rows.filter((r) => r.scanner && r.scanner.in === true).length, notInScanner: rows.filter((r) => r.scanner && r.scanner.in === false).map((r) => r.sym) };
}

/* ---------- price check: the bot's own 1-minute stock candles vs the NSE official daily file ----------
 * Bot side : data/ema-scanner/warm/<SYM>.1m.json — the vendor 1-minute rows the detector's 3-minute bars are built from.
 * NSE side : bt-data/bhav-equity/eq-YYYYMMDD.csv.gz — official open/high/low/close/volume for the same day.
 * Compared on the newest day present in BOTH. Open/high/low must agree within one tick (0.05). The official close is
 * a last-30-minute average, so it is shown next to the bot's last bar but never used for the verdict. Missing = null. */
const zlib = require('zlib');
const TICK = 0.05, EPS = 1e-6;

function readBhav(dir, day) {
  const file = path.join(dir, 'eq-' + day.split('-').join('') + '.csv.gz');
  if (!fs.existsSync(file)) return null;
  const lines = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').split('\n').map((x) => x.trim()).filter(Boolean);
  const head = lines[0].split(','), ix = (k) => head.indexOf(k), out = new Map();
  for (const line of lines.slice(1)) {
    const c = line.split(',');
    const n = (k) => { const i = ix(k); if (i < 0 || c[i] === '' || c[i] == null) return null; const v = Number(c[i]); return Number.isFinite(v) ? v : null; };
    if (c[ix('date')] !== day) continue;
    out.set(String(c[ix('sym')]).trim().toUpperCase(), { open: n('open'), high: n('high'), low: n('low'), close: n('close'), vol: n('vol') });
  }
  return { file: path.relative(ROOT, file).split(path.sep).join('/'), rows: out };
}

/** Day summary of held 1-minute rows [t, o, h, l, c, v] for one IST day. */
function dayOfRows(rows, day) {
  const r = rows.filter((x) => Array.isArray(x) && istDay(x[0]) === day && [1, 2, 3, 4].every((i) => Number.isFinite(x[i]) && x[i] > 0)).sort((a, b) => a[0] - b[0]);
  if (!r.length) return null;
  const hm = (ms) => new Date(ms + IST_MS).toISOString().slice(11, 16);
  let h = -Infinity, l = Infinity, v = 0, vOk = true;
  for (const x of r) { if (x[2] > h) h = x[2]; if (x[3] < l) l = x[3]; if (Number.isFinite(x[5])) v += x[5]; else vOk = false; }
  return { bars: r.length, first: hm(r[0][0]), last: hm(r[r.length - 1][0]), open: r[0][1], high: h, low: l, lastClose: r[r.length - 1][4], vol: vOk ? v : null };
}

function priceRow(sym, bot, nse) {
  if (!bot) return { sym, verdict: 'NO_BOT_CANDLES', bot: null, nse: nse || null };
  if (!nse || [nse.open, nse.high, nse.low].some((x) => x == null)) return { sym, verdict: 'NO_NSE_ROW', bot, nse: nse || null };
  const d = (a, b) => Math.round((a - b) * 100) / 100, ok = (a, b) => Math.abs(a - b) <= TICK + EPS;
  const openOk = ok(bot.open, nse.open), highOk = ok(bot.high, nse.high), lowOk = ok(bot.low, nse.low);
  /* a bot high above / low below the official one cannot be explained by minutes the bot does not hold */
  const impossible = bot.high > nse.high + TICK + EPS || bot.low < nse.low - TICK - EPS;
  return { sym, verdict: openOk && highOk && lowOk ? 'MATCH' : impossible ? 'MISMATCH' : 'PARTIAL', openOk, highOk, lowOk,
    dOpen: d(bot.open, nse.open), dHigh: d(bot.high, nse.high), dLow: d(bot.low, nse.low),
    closeDiffPct: nse.close ? Math.round((bot.lastClose / nse.close - 1) * 10000) / 100 : null,
    volPct: bot.vol != null && nse.vol ? Math.round((bot.vol / nse.vol) * 1000) / 10 : null, bot, nse };
}

function verifyPrices(symbols, o = {}) {
  const warmDir = o.warmDir || path.join(ROOT, 'data', 'ema-scanner', 'warm'), bhavDir = o.bhavDir || path.join(ROOT, 'bt-data', 'bhav-equity');
  const held = new Map(); let newest = null;
  for (const sym of symbols) {
    try {
      /* same file-name rule as ema-scanner/index.js warmFile(): M&M -> M_M */
      const j = JSON.parse(fs.readFileSync(path.join(warmDir, sym.replace(/[^A-Za-z0-9_-]/g, '_') + '.1m.json'), 'utf8'));
      if (j.key && String(j.key).toUpperCase() !== sym) throw new Error('held file is for another symbol');
      if (Array.isArray(j.rows)) { held.set(sym, j); if (j.lastDay && (!newest || j.lastDay > newest)) newest = j.lastDay; }
    } catch (_) { /* no held file -> NO_BOT_CANDLES below */ }
  }
  const days = [...new Set([...held.values()].map((j) => j.lastDay).filter(Boolean))].sort().reverse();
  let day = null, bhav = null;
  for (const dd of days) { bhav = readBhav(bhavDir, dd); if (bhav) { day = dd; break; } }
  if (!day) return { day: null, reason: held.size ? 'no NSE daily file for the days the bot holds' : 'no held 1-minute stock candles', newestBotDay: newest, rows: [], summary: { total: symbols.length, byVerdict: {} } };
  const rows = symbols.map((sym) => priceRow(sym, held.has(sym) ? dayOfRows(held.get(sym).rows, day) : null, bhav.rows.get(sym)));
  const by = {}, lastBars = {};
  for (const r of rows) { by[r.verdict] = (by[r.verdict] || 0) + 1; if (r.bot) lastBars[r.bot.last] = (lastBars[r.bot.last] || 0) + 1; }
  return { day, nseFile: bhav.file, botSource: 'data/ema-scanner/warm/<SYM>.1m.json (vendor 1-minute rows)', tick: TICK, newestBotDay: newest,
    summary: { total: rows.length, byVerdict: by, openOk: rows.filter((r) => r.openOk).length, highOk: rows.filter((r) => r.highOk).length, lowOk: rows.filter((r) => r.lowOk).length, lastBarTimes: lastBars }, rows };
}

/* ---------- "strong start" tag (study 2026-11-13, docs/ONE-SIDE-BACKTEST-2026-10-13_2026-11-12.md) ----------
 * A detected one-side move is tagged when, at that candle, ALL of these held — the rule fixed on 13-30 Oct and read once
 * on 2-12 Nov, where 28.6 % of tagged signals sat on a 4-20 % day against 4.2 % of all signals:
 *   price more than 1.82 % from the 09:15 open in the move's direction, six-candle move above 0.76 %, within 69 minutes
 *   of the open.  It is a hypothesis being watched live: INFO_ONLY, not a forecast, about 7 in 10 tagged signals did NOT
 *   end on a big day.  When the day open is unknown the tag is null, never false.
 * Day open and last price come from the bot's own held 3-minute bars (`sessionBars` in /api/ema-scanner/symbol/:sym) —
 * the same bars the detector reads. The tick archive and the NSE pre-open file were tested on 2026-11-13 and do NOT
 * reproduce the official open reliably (39-208 of 218 stocks), so they are not used. A bot build without `sessionBars`
 * gives open = null and the tag stays null. */
const STRONG = { fromOpenPct: 1.82, movePct: 0.76, maxMinutes: 69, openMin: 555 };

/** null = cannot be judged (no open / no price); true / false only when every input is known. */
function strongStart(row, open) {
  if (row.status !== 'DETECTED' || !row.lastClosedAt || !(row.direction === 'UP' || row.direction === 'DOWN')) return { tag: null, fromOpenPct: null, minutes: null };
  const sign = row.direction === 'UP' ? 1 : -1, closeMs = Date.parse(row.lastClosedAt);
  const minutes = Math.round((closeMs + 5000 - (Date.parse(istDay(closeMs) + 'T00:00:00+05:30') + STRONG.openMin * 60000)) / 60000);
  const fromOpenPct = open && open > 0 && row.lastPx > 0 ? Math.round(sign * (row.lastPx / open - 1) * 10000) / 100 : null;
  if (fromOpenPct == null || row.movePct == null) return { tag: null, fromOpenPct, minutes };
  return { tag: fromOpenPct > STRONG.fromOpenPct && sign * row.movePct > STRONG.movePct && minutes <= STRONG.maxMinutes, fromOpenPct, minutes };
}

async function getJson(fetchFn, url, timeoutMs) {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, { signal: ac.signal, headers: { accept: 'application/json' } });
    let body = null; try { body = await res.json(); } catch (_) { body = null; }
    return { status: res.status, body };
  } catch (e) { return { status: 0, body: null, error: String(e && e.name === 'AbortError' ? 'timeout' : (e && e.message) || e).slice(0, 120) }; }
  finally { clearTimeout(timer); }
}

/** Ask the bot about every listed stock, one at a time (no burst on the bot's event loop). */
async function collect(o = {}) {
  const now = o.now || (() => Date.now()), fetchFn = o.fetch || fetch, base = assertLoopback(o.base || 'http://127.0.0.1:3000');
  const t0 = now(), day = istDay(t0);
  const elig = o.eligibility || readEligibility(o.eligibilityDir || path.join(ROOT, 'data', 'fo-eligibility'), day);
  if (!elig) throw new Error('no dated F&O eligibility snapshot on disk; the stock list is unknown');
  const health = await getJson(fetchFn, base + '/healthz', 4000);
  if (health.status !== 200) throw new Error('bot is not answering on ' + base + ' (' + (health.error || health.status) + ')');
  const uni = await getJson(fetchFn, base + '/api/stock-paper/universe', 6000);
  const botUniverse = uni.status === 200 && uni.body && Array.isArray(uni.body.symbols) ? uni.body.symbols : null;
  const rows = [];
  for (const sym of elig.symbols) {
    const q = encodeURIComponent(sym);
    const s = await getJson(fetchFn, `${base}/api/ema-scanner/symbol/${q}`, 6000);
    const scanner = s.status === 200 && s.body ? { inScanner: true, warm: s.body.warm === true, warmError: s.body.warmError || null, ageSec: s.body.ageSec, sessionBars: s.body.sessionBars || null }
      : s.status === 404 ? { inScanner: false } : { inScanner: null, error: s.error || ('HTTP ' + s.status) };
    const m = await getJson(fetchFn, `${base}/api/stock-paper/movement?symbol=${q}`, 6000);
    const movement = m.body && (m.status === 200 || m.status === 400) ? m.body : { error: m.error || ('HTTP ' + m.status) };
    rows.push(rowOf(sym, elig, scanner, movement));
    if (o.pauseMs) await new Promise((r) => setTimeout(r, o.pauseMs));
  }
  const listed = new Set(elig.symbols);
  return {
    v: 1, generatedAt: istIso(now()), tookMs: now() - t0, day,
    label: 'INFO_ONLY · one-side move tracking coverage · stock price on FINAL 3-minute bars · not a forecast, not option P&L',
    source: { base, routes: ['/api/ema-scanner/symbol/:sym', '/api/stock-paper/movement'], dhanCalls: 0, bootId: health.body && health.body.bootId != null ? health.body.bootId : null },
    list: { file: elig.file, day: elig.day, fetchedAt: elig.fetchedAt, stale: elig.stale, count: elig.symbols.length,
      botUniverseCount: botUniverse ? botUniverse.length : null,
      missingInBot: botUniverse ? elig.symbols.filter((s) => !botUniverse.includes(s)) : null,
      extraInBot: botUniverse ? botUniverse.filter((s) => !listed.has(s)) : null },
    strongRule: { ...STRONG, basis: 'fixed on 13-30 Oct 2026, read once on 2-12 Nov 2026: 28.6 % of tagged signals sat on a 4-20 % day vs 4.2 % of all; hypothesis under live watch, not a forecast' },
    summary: summarise(rows), rows,
    prices: o.prices === false ? null : verifyPrices(elig.symbols, o),
  };
}

/** Append newly detected moves (one line per stock per FINAL bar); returns how many were new. */
function appendHistory(snapshot, dir) {
  const hits = snapshot.rows.filter((r) => r.status === 'DETECTED' && r.lastClosedAt);
  if (!hits.length) return 0;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${snapshot.day}.jsonl`), seen = new Set();
  if (fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split('\n')) { try { const j = JSON.parse(line); seen.add(j.sym + '|' + j.lastClosedAt); } catch (_) { /* a broken line is skipped, never rewritten */ } }
  const fresh = hits.filter((r) => !seen.has(r.sym + '|' + r.lastClosedAt));
  if (fresh.length) fs.appendFileSync(file, fresh.map((r) => JSON.stringify({ seenAt: snapshot.generatedAt, sym: r.sym, direction: r.direction, side: r.side, lastClosedAt: r.lastClosedAt,
    movePct: r.movePct, efficiency: r.efficiency, directional: r.directional, pullbackPct: r.pullbackPct, extensionAtr: r.extensionAtr, stEma: r.stEma,
    openPx: r.openPx, lastPx: r.lastPx, fromOpenPct: r.fromOpenPct, minutesFromOpen: r.minutesFromOpen, strongStart: r.strongStart })).join('\n') + '\n');
  return fresh.length;
}

function writeAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, file);
}

/* ---------- loop mode: one process for the whole session, one snapshot per closed 3-minute candle ----------
 * A run is due LOOP.lagSec after every 3-minute boundary from 09:15 IST (the detector reads FINAL bars, which exist a
 * few seconds after the candle closes). The loop ends by itself after 15:33 IST. Weekends: nothing to do. Exchange
 * holidays are not known here; on a holiday every stock simply reads MARKET_CLOSED. */
const LOOP = { openMin: 555, lastMin: 933, stepMin: 3, lagSec: 15 };
const istMinuteOfDay = (ms) => { const d = new Date(ms + IST_MS); return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60; };
const istWeekday = (ms) => new Date(ms + IST_MS).getUTCDay();

/** ms epoch of the next due run strictly after `t`, or null when today's session is over / it is a weekend. */
function nextRunAt(t) {
  const wd = istWeekday(t); if (wd === 0 || wd === 6) return null;
  const dayStart = Date.parse(istDay(t) + 'T00:00:00+05:30'), lag = LOOP.lagSec * 1000;
  for (let m = LOOP.openMin + LOOP.stepMin; m <= LOOP.lastMin; m += LOOP.stepMin) {
    const due = dayStart + m * 60000 + lag;
    if (due > t) return due;
  }
  return null;
}

async function loop(o = {}) {
  const now = o.now || (() => Date.now()), sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const runOnce = o.runOnce || (() => main(['--quiet-prices']));
  const lock = o.lockFile || path.join(ROOT, 'data', 'one-side', 'loop.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  let fd;
  try { fd = fs.openSync(lock, 'wx'); }
  catch (_) {
    const ageMin = (now() - fs.statSync(lock).mtimeMs) / 60000;
    if (ageMin < 10) { console.log('[one-side-coverage] another loop is running (lock ' + Math.round(ageMin) + ' min old); nothing done'); return 0; }
    fs.renameSync(lock, lock + '.stale-' + now());                                 // archived, not deleted
    fd = fs.openSync(lock, 'wx');
  }
  let runs = 0, failed = 0;
  try {
    for (;;) {
      const due = nextRunAt(now());
      if (due == null) break;
      await sleep(Math.max(0, due - now()));
      try { await runOnce(); runs++; } catch (e) { failed++; console.error('[one-side-coverage] run failed: ' + e.message); }
      try { fs.utimesSync(lock, new Date(now()), new Date(now())); } catch (_) { /* heartbeat only */ }
    }
  } finally {
    try { fs.closeSync(fd); fs.renameSync(lock, lock + '.done'); } catch (_) { /* a leftover lock is archived by the next loop */ }
  }
  console.log(`[one-side-coverage] loop ended ${istIso(now())} · runs ${runs} · failed ${failed}`);
  return failed && !runs ? 1 : 0;
}

async function main(argv) {
  const args = new Set(argv || process.argv.slice(2));
  if (args.has('--loop')) return loop();
  const snap = await collect({ pauseMs: 10 });
  snap.historyAdded = args.has('--no-history') ? null : appendHistory(snap, path.join(ROOT, 'data', 'one-side'));
  writeAtomic(path.join(ROOT, 'public', 'one-side-coverage.json'), snap);
  const s = snap.summary;
  console.log(`[one-side-coverage] ${snap.generatedAt} list ${snap.list.count} (${snap.list.day}${snap.list.stale ? ' STALE' : ''}) · ` +
    Object.entries(s.byState).map(([k, v]) => `${k} ${v}`).join(' · ') + ` · detected ${s.detected} (UP ${s.up} / DOWN ${s.down}) · in scanner ${s.inScanner}/${s.total} · ${snap.tookMs} ms`);
  if (snap.prices && !args.has('--quiet-prices')) console.log('[one-side-coverage] price check ' + (snap.prices.day || 'not possible: ' + snap.prices.reason) + ' · ' +
    Object.entries(snap.prices.summary.byVerdict).map(([k, v]) => `${k} ${v}`).join(' · '));
  return 0;
}

if (require.main === module) main().then((c) => { process.exitCode = c; }).catch((e) => { console.error('[one-side-coverage] FAILED: ' + e.message); process.exitCode = 1; });

module.exports = { STRONG, strongStart, nextRunAt, loop, LOOP, verifyPrices, priceRow, dayOfRows, readBhav, collect, trackState, rowOf, summarise, readEligibility, appendHistory, assertLoopback, istDay };
