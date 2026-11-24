'use strict';
/**
 * early915/mount — the live wiring of EARLY MOMENTUM 09:15–09:30 (INFO_ONLY, paper only).
 *
 *   require('./early915/mount')(app, deps)
 *
 * TIMELINE (IST, trading days; one 15-s timer)
 *   08:30        levels-<day>.json (load, else build: Dhan daily + 20-day 1-min per stock, paced lane)
 *   09:16–09:30  every closed 1-min bar: FINAL bars from the EMA scanner's read-only door
 *                (ema-scanner peek().finalAt, WebSocket first, REST otherwise) → A1–A7 + live tabs.
 *                A candidate shows at once as a grey "watch" row.
 *   09:25–09:30  confirm queue (max 20 candidates): option chain via dhan-chain (its own 1 call /
 *                3.1 s lane) → C2 (ATM side option) + ATM IV for C3.
 *   09:30:20     C1 futures buildup from Dhan intraday 5-min bars with oi=true (09:15/09:20/09:25),
 *                C3 risk → RESULT: WATCH CALL / WATCH PUT / WAIT (+ failed checks). Phone alert
 *                (INFO_ONLY, bot inbox) for WATCH is OFF since 2026-11-24 (S3 E14 NO EDGE); opt-in deps.alerts / EARLY915_ALERTS=1.
 *   09:33–15:30  every 3 min: the stock-paper ONE-SIDE detector for each evaluated side → agree/disagree.
 *   15:31+       today's ATM IV per stock (stock-options chain sweep, memory only) → iv-close-<day>.json,
 *                tomorrow's "IV change" input.
 * Everything is logged to data/early915/<day>.jsonl; the board is data/early915/board-<day>.json.
 * No order code, no order route, no AI call.
 */
const fs = require('fs');
const path = require('path');
const R = require('./rules');
const L = require('./levels');
const { Early915 } = require('./engine');

const MIN = 60e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/* option DISPLAY_NAME (broker format) by security id, from the same official scrip master */
let _optNames = null;
function optionName(csvFile, securityId) {
  try {
    const st = fs.statSync(csvFile);
    if (!_optNames || _optNames.mtimeMs !== st.mtimeMs) {
      const text = fs.readFileSync(csvFile, 'utf8'), nl = text.indexOf('\n');
      const head = text.slice(0, nl).replace(/\r$/, '').split(',');
      const iId = head.indexOf('SECURITY_ID'), iInst = head.indexOf('INSTRUMENT'), iName = head.indexOf('DISPLAY_NAME'), iEx = head.indexOf('EXCH_ID');
      const map = new Map();
      for (const line of text.slice(nl + 1).split('\n')) {
        if (!line.includes(',OPTSTK,')) continue;
        const c = line.split(',');
        if (c[iInst] === 'OPTSTK' && c[iEx] === 'NSE') map.set(c[iId], c[iName]);
      }
      _optNames = { mtimeMs: st.mtimeMs, map };
    }
    return _optNames.map.get(String(securityId)) || null;
  } catch (_) { return null; }
}

/** C2 + ATM IV from one Dhan chain answer (dhan-chain getFull shape). Pure apart from the name lookup. */
function optionFromChain(chain, dir, spot, csvFile) {
  if (!chain || !chain.ok || !Array.isArray(chain.rows) || !chain.rows.length) return { C2: { pass: false, why: `C2 option chain unavailable${chain && chain.reason ? ' (' + chain.reason + ')' : ''}` }, ivNow: null, option: null };
  const ref = isNum(spot) ? spot : chain.rows[0].underlying_spot_price;
  let atm = chain.rows[0];
  for (const r of chain.rows) if (Math.abs(r.strike_price - ref) < Math.abs(atm.strike_price - ref)) atm = r;
  const leg = dir === 'UP' ? atm.call_options : atm.put_options;
  const md = (leg && leg.market_data) || {};
  const o = { ltp: md.ltp, bid: md.bid_price, ask: md.ask_price, oi: md.oi, prevOi: md.prev_oi, prevClose: md.close_price };
  const C2 = R.optionCheck(o);
  const ivs = [atm.call_options, atm.put_options].map((x) => x && x.option_greeks ? x.option_greeks.iv : null).filter((v) => isNum(v) && v > 0);
  const id = leg && leg.instrument_key ? String(leg.instrument_key).split('|')[1] : null;
  return {
    C2, ivNow: ivs.length ? Math.round((ivs.reduce((s, v) => s + v, 0) / ivs.length) * 100) / 100 : null,
    option: { expiry: chain.expiry, strike: atm.strike_price, type: dir === 'UP' ? 'CE' : 'PE', securityId: id,
      contract: (id && optionName(csvFile, id)) || `${chain.symbol} ${chain.expiry} ${atm.strike_price} ${dir === 'UP' ? 'CALL' : 'PUT'}`,
      ltp: o.ltp ?? null, spreadPct: C2.spreadPct, oi: o.oi ?? null, prevOi: o.prevOi ?? null },
  };
}

module.exports = function mountEarly915(app, deps = {}) {
  const now = deps.now || (() => Date.now());
  const log = deps.log || ((m) => console.log(m));
  const dir = deps.dir;
  const scripCsv = deps.scripCsv;
  const isHoliday = deps.isHoliday || (() => false);
  /* the EMA scanner's read-only FINAL-bar door (module.exports.peek; null until that scanner is mounted) */
  if (!deps.peek) deps.peek = () => require('../ema-scanner').peek();
  const sw = require('../safe-write');
  fs.mkdirSync(dir, { recursive: true });

  const S = { day: null, levels: null, building: false, buildError: null, engine: null, bars: new Map(), confirmBusy: false,
    c2: new Map(), finalAt: null, alerts: 0, lastTick: null, lastMinuteLogged: null, oneSideAt: 0, ivSaved: null, error: null, restored: false };

  const tradingDay = (day) => { const wd = new Date(day + 'T00:00:00Z').getUTCDay(); return wd !== 0 && wd !== 6 && !isHoliday(day); };
  const logFile = (day) => path.join(dir, `${day}.jsonl`);
  const boardFile = (day) => path.join(dir, `board-${day}.json`);
  const append = (day, obj) => { try { fs.appendFileSync(logFile(day), JSON.stringify({ at: new Date(now()).toISOString(), ...obj }) + '\n'); } catch (e) { S.error = `log: ${e.message}`; } };
  const saveBoard = () => { if (!S.engine) return; try { sw.writeJsonSync(boardFile(S.day), { v: 1, day: S.day, finalized: S.engine.finalized, finalAt: S.finalAt, savedAt: new Date(now()).toISOString(), rows: S.engine.rows() }); } catch (e) { S.error = `board: ${e.message}`; } };
  const ivClose = (day) => { try { const j = sw.readJsonSync(path.join(dir, `iv-close-${day}.json`), { fallback: null }); return j && j.iv ? j.iv : null; } catch (_) { return null; } };

  function resetDay(day) {
    S.day = day; S.levels = null; S.buildError = null; S.engine = null; S.bars = new Map(); S.c2 = new Map(); S.finalAt = null; S.alerts = 0; S.restored = false; S.lastMinuteLogged = null;
    const b = (() => { try { return sw.readJsonSync(boardFile(day), { fallback: null }); } catch (_) { return null; } })();
    if (b && b.finalized) { S.restored = b; S.finalAt = b.finalAt; }
  }

  /* levels for `day`: load the held file, else build (Dhan). A failed or mostly-failed build is retried
     no sooner than 5 min later (no call storm). `forToday` = also make it the live session's levels. */
  async function ensureLevels(day, forToday = true) {
    if ((forToday && S.levels) || S.building) return;
    const held = L.load(dir, day);
    /* a held file is good when every row's previous session is the official one (Dhan daily / NSE bhavcopy);
       a 1-min estimate or a missing session is rebuilt once the bhavcopy exists (cheap: 1-min is cached) */
    const good = (doc) => doc && doc.rows && doc.built > 0 && doc.v >= 2 && Object.values(doc.rows).every((r) => r.prevSource === 'dhan-daily' || r.prevSource === 'nse-bhavcopy');
    if (good(held)) { if (forToday) S.levels = held; return; }
    if (held && held.rows && held.built > 0 && (!S.lastBuildTry || S.lastBuildTry.day !== day)) { if (forToday && !S.levels) S.levels = held; }
    if (held && held.rows && held.built > 0 && S.lastBuildTry && S.lastBuildTry.day === day && now() - S.lastBuildTry.at < 60 * MIN) return;
    if (S.lastBuildTry && S.lastBuildTry.day === day && now() - S.lastBuildTry.at < 5 * MIN) return;
    S.building = true; S.lastBuildTry = { day, at: now() };
    try {
      log(`[early915] building levels for ${day}`);
      await fetchBhav(L.prevTradingDay(day, isHoliday));
      const doc = await L.build(day, { hist: deps.hist, universe: deps.universe, banList: deps.banList, ivClose, isHoliday, scripCsv, log, cacheDir: path.join(dir, 'm1'), bhavDir });
      if (doc.built > 0) L.save(dir, doc);
      if (forToday && doc.built > 0) S.levels = doc;
      S.buildError = doc.built > 0 ? null : `0 of ${doc.universe} built: ${Object.values(doc.errors)[0] || 'unknown'}`;
      append(R.istDay(now()), { type: 'levels', forDay: day, built: doc.built, failed: doc.failed, banned: doc.banned, approxDhanCalls: doc.approxDhanCalls });
      log(`[early915] levels ${day}: ${doc.built}/${doc.universe} built, ${doc.failed} failed`);
    } catch (e) { S.buildError = e.message; append(R.istDay(now()), { type: 'levels-error', forDay: day, error: e.message }); }
    finally { S.building = false; }
  }
  /* NSE public CM bhavcopy for one day (no key, no login) through the existing bt-bhav-equity.js; best effort */
  const bhavDir = deps.bhavDir || path.join(__dirname, '..', 'bt-data', 'bhav-equity');
  function fetchBhav(day) {
    if (!day || deps.noBhavFetch || fs.existsSync(path.join(bhavDir, `eq-${day.replace(/-/g, '')}.csv.gz`))) return Promise.resolve();
    return new Promise((resolve) => {
      require('child_process').execFile(process.execPath, [path.join(__dirname, '..', 'bt-bhav-equity.js'), day, day], { timeout: 5 * MIN, cwd: path.join(__dirname, '..') },
        (err) => { if (err) append(R.istDay(now()), { type: 'bhav-error', day, error: String(err.message).slice(0, 200) }); resolve(); });
    });
  }
  const nextTradingDay = (day) => { let t = Date.parse(day + 'T00:00:00Z'); for (let i = 0; i < 10; i++) { t += 86400e3; const d = new Date(t).toISOString().slice(0, 10); if (tradingDay(d)) return d; } return null; };

  /** FINAL closed 1-min bars of the window from the scanner door; a WAIT slot is retried next tick, never guessed. */
  function collectBars(sym, t) {
    const door = deps.peek && deps.peek();
    if (!door || typeof door.finalAt !== 'function') return { ok: false, why: 'EMA scanner final-bar door not mounted' };
    const have = S.bars.get(sym) || [];
    const open = R.istMs(S.day, R.OPEN_MIN);
    let next = have.length ? have[have.length - 1].t + MIN : open;
    const lastSlot = R.istMs(S.day, 9 * 60 + 29);
    let why = null;
    while (next <= lastSlot && next + MIN <= t) {
      const r = door.finalAt(sym, 1, next, t);
      if (r && r.state === 'FINAL' && r.bar) { const b = r.bar; have.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }); next += MIN; continue; }
      if (r && r.state === 'NO_TRADE') { next += MIN; continue; }   // no trade in that minute (exchange served a later one)
      why = r ? `${r.reason || r.state}` : 'no answer';
      break;
    }
    S.bars.set(sym, have);
    return { ok: !why, why };
  }

  async function runConfirmC2() {
    if (S.confirmBusy || !S.engine || S.engine.finalized) return;
    S.confirmBusy = true;
    try {
      for (const st of S.engine.candidates()) {
        if (S.c2.has(st.symbol) && S.c2.get(st.symbol).side === st.side.side) continue;
        const lv = S.levels.rows[st.symbol];
        let ch = null;
        try { ch = await deps.chain.getFull(st.symbol, { expiry: lv.expiry }); } catch (e) { ch = { ok: false, reason: e.message }; }
        const r = optionFromChain(ch, st.side.side, st.ev.ltp, scripCsv);
        S.c2.set(st.symbol, { side: st.side.side, at: now(), ...r });
        append(S.day, { type: 'confirm-c2', symbol: st.symbol, side: st.side.side, C2: r.C2, ivNow: r.ivNow, option: r.option });
      }
    } finally { S.confirmBusy = false; }
  }

  /* RESULT at 09:30:20 — but never on stale inputs (deviation fixes 23-11):
     DATA_LATE  a candidate whose 09:29 1-min bar is not FINAL yet → retried every tick until 09:31:30,
                then WAIT "DATA_LATE" (it is NOT judged on an older bar).
     C1_LATE    the futures 09:25 5-min bar (closes 09:30) not served by Dhan yet → retried until 09:31:30,
                then WAIT "C1_LATE". A C1 read that completed is cached and not repeated.
     force = the 09:31:30 deadline. Returns true when the session was finalized. */
  const DEADLINE_MIN = 9 * 60 + 31, DEADLINE_SEC = 30;
  async function finalize(force = false) {
    if (!S.engine || S.engine.finalized) return true;
    await runConfirmC2();
    const cands = S.engine.candidates();
    const dataLate = cands.filter((st) => st.ev.minute !== '09:30');
    if (dataLate.length && !force) return false;
    if (!S.c1) S.c1 = new Map();
    let c1Pending = false;
    for (const st of cands) {
      const lv = S.levels.rows[st.symbol], dir = st.side.side;
      if (S.c1.has(st.symbol) && S.c1.get(st.symbol).dir === dir) continue;
      let C1 = { pass: false, intervals: [], why: 'C1 futures contract unknown' }, complete = true;
      if (lv.futures && lv.futures.securityId) {
        try {
          const rows = await deps.hist.intraday({ symbol: st.symbol, securityId: String(lv.futures.securityId), segment: 'NSE_FNO', instrument: 'FUTSTK', kind: 'future' }, { interval: '5', from: S.day, to: S.day, oi: true });
          const slots = [0, 5, 10].map((k) => R.istMs(S.day, R.OPEN_MIN + k));
          const bars5 = (rows || []).filter((b) => slots.includes(b.ts) && b.ts + 5 * MIN <= now() && isNum(b.oi)).map((b) => ({ t: b.ts, c: b.close, oi: b.oi }));
          if (bars5.length < 3) { complete = false; C1 = { pass: false, intervals: [], late: true, why: `futures 5-min bars served ${bars5.length} of 3 (09:15/09:20/09:25)` }; }
          else { C1 = R.futuresCheck(bars5, dir); C1.contract = lv.futures.name; }
        } catch (e) { complete = false; C1 = { pass: false, intervals: [], late: true, why: `futures read failed: ${e.message}` }; }
      }
      if (complete) S.c1.set(st.symbol, { dir, C1 });
      else if (!force) { c1Pending = true; continue; }
      else S.c1.set(st.symbol, { dir, C1 });
    }
    if (c1Pending) return false;
    S.finalAt = new Date(now()).toISOString();
    for (const st of dataLate) S.engine.flag(st.symbol, 'DATA_LATE', `last FINAL 1-min bar ends ${st.ev.minute || '-'}, the 09:29 bar was not final by 09:31:30`);
    for (const st of cands) {
      const lv = S.levels.rows[st.symbol], dir = st.side.side;
      const C1 = S.c1.get(st.symbol).C1;
      if (C1.late) S.engine.flag(st.symbol, 'C1_LATE', C1.why);
      const c2 = S.c2.get(st.symbol) || { C2: { pass: false, why: 'C2 not checked' }, ivNow: null, option: null };
      const gapPct = isNum(st.ev.open) && isNum(lv.prevClose) ? ((st.ev.open - lv.prevClose) / lv.prevClose) * 100 : null;
      const C3 = R.riskCheck({ gapPct, ivNow: c2.ivNow, ivPrev: lv.ivPrev, priorMove: lv.priorMove, dir, banned: lv.banned });
      S.engine.setConfirm(st.symbol, { C1, C2: c2.C2, C3, option: c2.option });
      append(S.day, { type: 'confirm', symbol: st.symbol, side: dir, C1, C2: c2.C2, C3, option: c2.option, ivPrev: lv.ivPrev, ivNow: c2.ivNow });
    }
    const rows = S.engine.finalize();
    append(S.day, { type: 'result', watch: rows.filter((r) => r.result.startsWith('WATCH ')).map((r) => r.symbol), rows });
    saveBoard();
    // S3 E14 (2026-11-24) = NO EDGE → the WATCH phone/inbox alert is OFF until a study passes the gate.
    // Rows stay on screen (INFO_ONLY grey). Re-enable only on a fresh owner decision: deps.alerts === true or env EARLY915_ALERTS=1.
    const alertsOn = deps.alerts === true || (deps.alerts === undefined && process.env.EARLY915_ALERTS === '1');
    for (const r of rows.filter((x) => alertsOn && (x.result === 'WATCH CALL' || x.result === 'WATCH PUT'))) {
      if (!deps.inbox || typeof deps.inbox.send !== 'function') break;
      try {
        const o = r.option || {};
        await deps.inbox.send({ id: `early915:${S.day}:${r.symbol}`, kind: 'early915',
          title: `${r.symbol} · EARLY 9:15 · ${r.result}`,
          body: `09:30 confirm: Score ${r.score}/10 (checks passed, not a probability). LTP ${r.ltp} (${r.chgPct}%), RVOL ${r.rvol}. Futures ${(r.buildup || []).join(' → ')}. ATM ${o.contract || '-'} ₹${o.ltp ?? '-'} spread ${o.spreadPct ?? '-'}%. INFO_ONLY — not an order; do not chase.` });
        S.alerts++;
      } catch (e) { append(S.day, { type: 'alert-error', symbol: r.symbol, error: e.message }); }
    }
    log(`[early915] ${S.day} result: ${rows.filter((r) => r.result.startsWith('WATCH ')).length} WATCH of ${rows.length}`);
  }

  async function checkOneSide() {
    if (!S.engine || !deps.fetchLocal) return;
    for (const st of S.engine.state.values()) {
      if (!st.side || st.oneSide || st.excluded || !(st.side.candidate || (st.result && st.result.result.startsWith('WATCH')))) continue;
      try {
        const m = await deps.fetchLocal(`/api/stock-paper/movement?symbol=${encodeURIComponent(st.symbol)}`);
        const x = m && (m.oneSide || m.movement || m);
        if (x && x.status === 'DETECTED' && (x.direction === 'UP' || x.direction === 'DOWN')) {
          const v = S.engine.noteOneSide(st.symbol, x.direction, x.lastClosedAt || new Date(now()).toISOString());
          if (v) append(S.day, { type: 'one-side', symbol: st.symbol, ...v });
        }
      } catch (e) { S.error = `one-side: ${e.message}`; }
    }
    saveBoard();
  }

  function saveIvClose(day) {
    const f = path.join(dir, `iv-close-${day}.json`);
    if (S.ivSaved === day || fs.existsSync(f) || !deps.optionSnap || !deps.universe) return;
    Promise.resolve(deps.universe()).then((syms) => {
      const iv = {}, readAt = {};
      for (const s of syms) {
        const snap = deps.optionSnap(String(s).toUpperCase());
        if (snap && isNum(snap.atmIv) && isNum(snap.at) && R.istDay(snap.at) === day) { iv[String(s).toUpperCase()] = snap.atmIv; readAt[String(s).toUpperCase()] = new Date(snap.at).toISOString(); }
      }
      if (!Object.keys(iv).length) { S.ivSaved = day; return; }   // nothing from today in memory (e.g. booted after close): no empty file
      const times = Object.values(readAt).sort();
      /* readAt = when each chain was read; a stock read hours before 15:30 (e.g. the bot was down) is NOT a close IV — the times say so */
      sw.writeJsonSync(f, { v: 2, day, savedAt: new Date(now()).toISOString(), src: 'stock-options chain sweep (ATM IV, last read of the day)', n: Object.keys(iv).length, oldestRead: times[0], newestRead: times[times.length - 1], iv, readAt });
      S.ivSaved = day;
      log(`[early915] ATM IV close ${day}: ${Object.keys(iv).length} stocks`);
    }).catch((e) => { S.error = `iv-close: ${e.message}`; });
  }

  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const t = now(), day = R.istDay(t), m = R.istMinute(t), sec = Math.floor((t % MIN) / 1000);
      S.lastTick = new Date(t).toISOString();
      if (S.day !== day) resetDay(day);
      if (tradingDay(day) && m >= 15 * 60 + 31) saveIvClose(day);
      /* evening (≥ 19:30, NSE bhavcopy published): tomorrow's levels, so 08:30 only has to load a file */
      if (m >= 19 * 60 + 30 && !S.building) { const nd = nextTradingDay(day); if (nd) ensureLevels(nd, false).catch(() => {}); }
      if (!tradingDay(day)) return;
      if (S.restored) { if (m >= 9 * 60 + 33 && m < 15 * 60 + 30 && t - S.oneSideAt >= 3 * MIN && S.engine) { S.oneSideAt = t; await checkOneSide(); } return; }
      if (m >= 8 * 60 + 30 && m <= 9 * 60 + 31) await ensureLevels(day);
      if (!S.levels || !S.levels.rows) return;
      if (m >= 9 * 60 + 16 && m <= 9 * 60 + 40 && !(S.engine && S.engine.finalized)) {
        if (!S.engine) S.engine = new Early915({ day, levels: S.levels.rows });
        const waits = {};
        for (const sym of Object.keys(S.levels.rows)) {
          const r = collectBars(sym, t);
          if (!r.ok) waits[r.why] = (waits[r.why] || 0) + 1;
          S.engine.onBars(sym, S.bars.get(sym));
        }
        if (S.lastMinuteLogged !== m) {
          S.lastMinuteLogged = m;
          const rows = S.engine.rows();
          append(day, { type: 'eval', minute: R.hhmm(m), candidates: rows.filter((r) => r.candidate).map((r) => r.symbol), waits, rows });
          saveBoard();
        }
        if (m >= 9 * 60 + 25) runConfirmC2().catch((e) => { S.error = `c2: ${e.message}`; });
        if ((m === 9 * 60 + 30 && sec >= 20) || m > 9 * 60 + 30) {
          const force = m > DEADLINE_MIN || (m === DEADLINE_MIN && sec >= DEADLINE_SEC);
          const done = await finalize(force);
          if (!done) append(day, { type: 'finalize-wait', minute: R.hhmm(m), sec, reason: 'DATA_LATE / C1_LATE retry until 09:31:30' });
        }
      }
      if (S.engine && S.engine.finalized && m >= 9 * 60 + 33 && m < 15 * 60 + 30 && t - S.oneSideAt >= 3 * MIN) { S.oneSideAt = t; await checkOneSide(); }
    } catch (e) { S.error = e.message; append(S.day || 'unknown', { type: 'error', error: e.message }); }
    finally { busy = false; }
  }

  const timer = deps.noTimer ? null : setInterval(() => { tick(); }, 15e3);
  if (timer && timer.unref) timer.unref();

  /* ---------- routes (GET only) ---------- */
  if (app) {
    app.get('/api/early915/status', (_req, res) => {
      const lv = S.levels;
      res.json({ ok: true, infoOnly: true, day: S.day, lastTick: S.lastTick, building: S.building, buildError: S.buildError,
        levels: lv ? { forDay: lv.forDay, prevDay: lv.prevDay, built: lv.built, universe: lv.universe, failed: lv.failed, banned: lv.banned, builtAt: lv.builtAt } : null,
        engine: S.engine ? { finalized: S.engine.finalized, evaluated: S.engine.state.size, candidates: S.engine.candidates().length } : null,
        restored: !!S.restored, finalAt: S.finalAt, alerts: S.alerts, alertsEnabled: deps.alerts === true || (deps.alerts === undefined && process.env.EARLY915_ALERTS === '1'), error: S.error });
    });
    app.get('/api/early915/board', (req, res) => {
      const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? String(req.query.day) : S.day;
      if (S.engine && day === S.day) return res.json({ ok: true, day, live: true, finalized: S.engine.finalized, finalAt: S.finalAt, rows: S.engine.rows() });
      try { const b = sw.readJsonSync(boardFile(day), { fallback: null }); if (b) return res.json({ ok: true, live: false, ...b }); } catch (e) { S.error = `board-read: ${e.message}`; }
      res.status(404).json({ ok: false, day, error: 'no EARLY 9:15 board for this day' });
    });
  }

  return { tick, state: S, stop: () => { if (timer) clearInterval(timer); } };
};

module.exports.optionFromChain = optionFromChain;
