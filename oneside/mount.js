'use strict';
/**
 * oneside/mount — live wiring of the One-Side kit (MASTER-PROMPT STEP 3 + 3c), INFO_ONLY, paper only, no AI.
 *
 *   require('./oneside/mount')(app, deps)
 *
 * TIMELINE (IST, trading days; one 10-s timer)
 *   ≥ 09:00      ctx per stock: K.atrWilder(15 prior daily rows from early915 levels-<day>.json, corrected previous
 *                session) + K.noiseSigma / relVolume from the store's prior REGULAR sessions (20)
 *   09:16–15:31  RECORD (3c.1): FINAL closed 1-min bars of every F&O stock + NIFTY from the EMA scanner's read-only
 *                door → data/oneside-store/bars1m/<SYM>/<day>.json (every 5 min + 15:35). Every news item the bot
 *                receives (F&O News Radar, firstSeenAt = RECEIVED time) → news/<day>.jsonl.
 *                STEP 3: each new closed bar → K.computeFeatures → ContinuousState.step → data/continuous/<day>.jsonl
 *                STEP 3c.2: ONE-SIDE (09:30–10:00) / LATE ONE-SIDE (10:00–15:00, RVOL ≥ 3) → bot inbox (phone) with
 *                news tag + ATM contract (broker format) + LTP; every would-be alert logged with its delay.
 *   18:45–21:00  STEP 3c.3 daily report: kit fetch-bhav.js → run.js → reports/oneside/<day>.md + phone summary;
 *                retried every 15 min; at 21:00 without bhavcopy → "BHAV MISSING".
 * A restart re-derives the day from the door (same bars → same events) and never re-sends an alert already in the
 * day's alert ledger. Missing inputs → DATA_GAP rows, never invented values. No order code.
 */
const fs = require('fs');
const path = require('path');
const K = require('../vendor/oneside-kit');
const { Store, istDay, istMinute } = require('./store');
const SC = require('./scanner');
const BarHealth = require('./bar-health');

const MIN = 60e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const istMs = (day, m) => Date.parse(day + 'T00:00:00Z') + m * MIN - 330 * MIN;

module.exports = function mountOneSide(app, deps = {}) {
  const now = deps.now || (() => Date.now());
  const log = deps.log || ((m) => console.log(m));
  const root = deps.root;
  const contDir = deps.contDir;
  const store = new Store(root);
  const isHoliday = deps.isHoliday || (() => false);
  const sw = require('../safe-write');
  fs.mkdirSync(contDir, { recursive: true });
  if (!deps.peek) deps.peek = () => require('../ema-scanner').peek();

  const S0 = () => ({ day: null, ctxBy: null, scanner: null, bars: new Map(), syms: [], lastWrite: 0, lastNews: 0, newsSeen: new Set(),
    sent: new Set(), capSummary: new Set(), eventKeys: new Set(), alerts: [], report: null, reportTries: 0, lastReportTry: 0, error: null, lastTick: null, delays: [] });
  let S = S0();
  const barCoverage = (t = now()) => BarHealth.build({
    minute: istMinute(t),
    symbols: S.day === istDay(t) && S.syms.length ? [...S.syms, 'NIFTY'] : [],
    bars: S.bars,
  });
  /* 26-11: read-only in-process view for alerts-engine (stock track next to a 2940 alert) — no HTTP, copies only */
  module.exports.peek = () => ({ day: S.day, row: (sym) => (S.scanner ? S.scanner.row(String(sym).toUpperCase()) : null),
    bars: (sym) => { const b = S.bars.get(String(sym).toUpperCase()); return b ? b.slice() : null; } });
  const tradingDay = (d) => { const wd = new Date(d + 'T00:00:00Z').getUTCDay(); return wd !== 0 && wd !== 6 && !isHoliday(d); };
  const evFile = (d) => path.join(contDir, `${d}.jsonl`);
  const alFile = (d) => path.join(contDir, `${d}-alerts.jsonl`);
  const readJsonl = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { return []; } };
  const append = (f, o) => { try { fs.appendFileSync(f, JSON.stringify(o) + '\n'); } catch (e) { S.error = `write: ${e.message}`; } };

  function resetDay(day) {
    S = S0(); S.day = day;
    for (const e of readJsonl(evFile(day))) S.eventKeys.add(`${e.symbol}|${e.state}|${e.confirmedAtTime}`);
    for (const a of readJsonl(alFile(day))) { if (a.type === 'alert' && a.sent) S.sent.add(a.key); if (a.type === 'alert' && !S.alerts.some((x) => x.key === a.key)) S.alerts.push(a); if (a.type === 'cap-summary') S.capSummary.add(a.lane); }
    for (const n of store.readNews(day)) S.newsSeen.add(`${n.key || n.title}|${n.sym}`);
  }

  /* ctx needs early915 levels (daily15) + the store's prior sessions; built once per day after 09:00 or at boot */
  async function ensureCtx(day) {
    if (S.ctxBy) return;
    const lv = (() => { try { return sw.readJsonSync(path.join(deps.levelsDir, `levels-${day}.json`), { fallback: null }); } catch (_) { return null; } })();
    if (!lv && istMinute(now()) < 9 * 60 + 10) return;   // levels not there yet → retry each tick until 09:10, then build without ATR (DATA_GAP shown)
    const syms = [...new Set((await deps.universe()).map((s) => String(s).toUpperCase()))].sort();
    const ctxBy = {};
    for (const sym of syms) {
      const r = lv && lv.rows ? lv.rows[sym] : null;
      ctxBy[sym] = SC.buildCtx({ priorSessions: store.priorSessions(sym, day, 20), daily15: r && Array.isArray(r.daily15) ? r.daily15 : null, sector: deps.sectorOf ? deps.sectorOf(sym) : null });
      if (r && r.expiry) ctxBy[sym].expiry = r.expiry;
    }
    S.ctxBy = ctxBy; S.syms = syms;
    S.scanner = new SC.OneSideScanner({ day, ctxBy });
    const gaps = syms.filter((s) => ctxBy[s].atr == null || ctxBy[s].sigma == null);
    append(evFile(day), { type: 'ctx', at: new Date(now()).toISOString(), kitVersion: K.VERSION, stocks: syms.length, dataGap: gaps.length, levelsFile: !!lv, sample: gaps.slice(0, 10) });
    log(`[oneside] ctx ${day}: ${syms.length} stocks, DATA_GAP ${gaps.length}${lv ? '' : ' (no early915 levels file → ATR missing)'}`);
  }

  /** FINAL closed 1-min bars from the door (WS first, REST otherwise); a WAIT slot is retried next tick, never guessed */
  function collect(sym, t) {
    const door = deps.peek && deps.peek();
    if (!door || typeof door.finalAt !== 'function') return false;
    const have = S.bars.get(sym) || [];
    let next = have.length ? have[have.length - 1].t + MIN : istMs(S.day, 9 * 60 + 15);
    const last = istMs(S.day, 15 * 60 + 29);
    let added = false;
    while (next <= last && next + MIN <= t) {
      const r = door.finalAt(sym, 1, next, t);
      if (r && r.state === 'FINAL' && r.bar) { const b = r.bar; have.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: isNum(b.v) ? b.v : 0 }); next += MIN; added = true; continue; }
      if (r && r.state === 'NO_TRADE') { const p = have[have.length - 1]; if (p) { have.push({ t: next, o: p.c, h: p.c, l: p.c, c: p.c, v: 0 }); added = true; } next += MIN; continue; }
      break;
    }
    S.bars.set(sym, have);
    return added;
  }

  /** ATM contract of the move side (NSE, early915 expiry) + LTP from one quote (alerts only) */
  async function atmOption(sym, dir, spot) {
    const exp = S.ctxBy[sym] && S.ctxBy[sym].expiry;
    if (!exp || !isNum(spot)) return null;
    let rows = [];
    try { rows = require('../dhan-contracts').contracts(sym).filter((r) => r.exchange === 'NSE' && r.expiry === exp); } catch (_) { return null; }
    const type = dir > 0 ? 'CE' : 'PE';
    const strikes = [...new Set(rows.map((r) => Number(r.strike_price)))].filter(isNum).sort((a, b) => a - b);
    const k = K.atmStrike(spot, strikes);
    const row = rows.find((r) => Number(r.strike_price) === k && r.option_type === type);
    if (!row) return null;
    let ltp = null;
    if (deps.quoteBatch) { try { const q = await deps.quoteBatch('NSE_FNO', [row.securityId]); const x = q && (q[row.securityId] || q[Number(row.securityId)]); ltp = x && isNum(Number(x.last_price)) ? Number(x.last_price) : null; } catch (_) { ltp = null; } }
    return { name: K.contractName(sym, exp, type, k), securityId: String(row.securityId), ltp };
  }

  /* PHONE CAP (owner decision 24-11 "C", delivery only — signals, logs and the board are unchanged):
     per lane window (ONE-SIDE 09:30–10:00, LATE ONE-SIDE 10:00–15:00) at most PHONE_CAP phone alerts; alerts of the
     same tick are ranked by score, then relVolume; once the cap is hit ONE summary alert per window says how many
     stocks are moving. Counts come from the day's alert ledger, so a restart keeps them. */
  const PHONE_CAP = deps.phoneCap || 10;
  async function handleEvents(events, t) {
    const prevDay = (() => { let x = Date.parse(S.day + 'T00:00:00Z'); for (let i = 0; i < 10; i++) { x -= 86400e3; const d = new Date(x).toISOString().slice(0, 10); if (tradingDay(d)) return d; } return S.day; })();
    const news = [...store.readNews(prevDay), ...store.readNews(S.day)];
    const fresh = [];
    for (const e of events) {
      const key = `${e.symbol}|${e.state}|${e.confirmedAtTime}`;
      if (!S.eventKeys.has(key)) { S.eventKeys.add(key); append(evFile(S.day), { type: 'event', ...e, seenAt: t, delayMs: t - e.closeT }); }
      if (!(e.state === 'STARTING' || e.state === 'RUNNING')) continue;
      if (S.alerts.some((a) => a.key === key)) continue;
      const tag = SC.newsTag(news, e.symbol, e.closeT, istMs(prevDay, 15 * 60 + 30));
      fresh.push({ e, rec: { type: 'alert', key, symbol: e.symbol, state: e.state, dir: e.dir, score: e.score, relVolume: e.relVolume, lane: e.lane, suppressed: e.suppressed || null,
        closeT: e.closeT, closeHHMM: K.istHHMM(e.closeT), seenAt: t, delayMs: t - e.closeT, news: tag.tag, sent: false, capped: false, option: null } });
    }
    const rank = (a, b) => ((b.e.score ?? -1) - (a.e.score ?? -1)) || ((b.e.relVolume ?? -1) - (a.e.relVolume ?? -1)) || (a.e.symbol < b.e.symbol ? -1 : 1);
    for (const x of fresh.filter((y) => y.e.lane).sort(rank)) {
      const { e, rec } = x;
      const usedInLane = S.alerts.filter((a) => a.lane === e.lane && a.sent).length;
      if (usedInLane >= PHONE_CAP) { rec.capped = true; continue; }
      const spot = (S.bars.get(e.symbol) || []).slice(-1)[0];
      rec.option = await atmOption(e.symbol, e.dir, spot ? spot.c : null);
      if (e.lane === 'LATE ONE-SIDE') rec.optionSide = 'WAIT (late — options not tested)';
      if (deps.inbox && typeof deps.inbox.send === 'function') {
        try {
          const o = rec.option || {};
          await deps.inbox.send({ id: `oneside:${rec.key}`, kind: 'oneside',
            title: `${e.symbol} · ${e.lane} · ${e.state} ${e.dir > 0 ? '+' : '−'}`,
            body: `${hm(istMinute(e.closeT))} bar close · score ${e.score ?? '—'}/10 · RVOL ${isNum(e.relVolume) ? e.relVolume.toFixed(2) : '—'} · ATM ${o.name || '—'} ₹${o.ltp ?? '—'}${rec.optionSide ? ' (' + rec.optionSide + ')' : ''} · ${rec.news}. INFO_ONLY — not an order; do not chase.` });
          rec.sent = true; S.sent.add(rec.key);
        } catch (err) { rec.sendError = String(err.message).slice(0, 120); }
      }
      S.delays.push(rec.delayMs);
      S.alerts.push(rec);   // counted at once, so the next one in this batch sees the cap
    }
    for (const { rec } of fresh) if (!S.alerts.includes(rec)) S.alerts.push(rec);
    for (const { rec } of fresh) append(alFile(S.day), rec);
    for (const lane of ['ONE-SIDE', 'LATE ONE-SIDE']) {
      const capped = S.alerts.filter((a) => a.lane === lane && a.capped);
      if (!capped.length || S.capSummary.has(lane) || !deps.inbox || typeof deps.inbox.send !== 'function') continue;
      const moving = new Set(S.alerts.filter((a) => a.lane === lane).map((a) => a.symbol)).size;
      try {
        await deps.inbox.send({ id: `oneside-cap:${S.day}:${lane}`, kind: 'oneside',
          title: `${moving} stocks moving — broad move (${lane})`,
          body: `${PHONE_CAP} phone alerts sent for this window (best score first); ${capped.length} more signals are on screen only (LIVE EDGE → ONE-SIDE). INFO_ONLY.` });
        S.capSummary.add(lane); append(alFile(S.day), { type: 'cap-summary', lane, moving, capped: capped.length, at: t });
      } catch (err) { S.error = `cap summary: ${err.message}`; }
    }
  }

  /** NEWS AFTER: news within 60 min after an alert updates that alert once */
  function newsAfterUpdates(t) {
    const news = store.readNews(S.day);
    for (const a of S.alerts) {
      if (a.newsAfter || t - a.closeT > 61 * MIN) continue;
      const na = SC.newsAfter(news, a.symbol, a.closeT);
      if (na) { a.newsAfter = na; append(alFile(S.day), { type: 'news-after', key: a.key, symbol: a.symbol, newsAfter: na, at: t }); }
    }
  }

  async function recordNews(t) {
    if (!deps.fetchLocal || t - S.lastNews < 60e3) return;
    S.lastNews = t;
    let body;
    try { body = await deps.fetchLocal('/api/fno-news?sinceH=3'); } catch (e) { S.error = `news: ${e.message}`; return; }
    const uni = new Set(S.syms);
    const byDay = new Map();
    for (const it of (body && Array.isArray(body.items) ? body.items : [])) {
      const ts = Date.parse(it.firstSeenAt || '');
      if (!isNum(ts)) continue;
      for (const sym of (it.symbols || []).map((x) => String(x).toUpperCase()).filter((x) => uni.has(x))) {
        const k = `${it.key || it.title}|${sym}`;
        if (S.newsSeen.has(k)) continue;
        S.newsSeen.add(k);
        const d = istDay(ts);
        if (!byDay.has(d)) byDay.set(d, []);
        const backlog = ts < store.pollStart(d, t);   // received before this day's first poll = BACKLOG → no alert tag
        byDay.get(d).push({ sym, t: ts, ...(backlog ? { backlog: true } : {}), title: String(it.title || '').slice(0, 300), source: it.publisher || (it.sources || [])[0] || 'news-radar', key: it.key || null });
      }
    }
    for (const [d, xs] of byDay) store.appendNews(d, xs);
  }

  function writeBars(force) {
    const t = now();
    if (!force && t - S.lastWrite < 5 * MIN) return;
    S.lastWrite = t;
    for (const [sym, bars] of S.bars) if (bars.length) store.writeDay(sym, S.day, bars);
  }

  /* STEP 3c.3 — daily report: kit fetch-bhav.js + run.js (child processes, read-only on the store) */
  function runKit(script, args) {
    return new Promise((resolve) => {
      require('child_process').execFile(process.execPath, [path.join(__dirname, '..', 'vendor', 'oneside-kit', 'tools', 'daily', script), ...args],
        { timeout: 10 * MIN, cwd: path.join(__dirname, '..') }, (err, stdout, stderr) => resolve({ ok: !err, err: err ? String(err.message).slice(0, 200) : null, out: String(stdout || '').slice(-400), errOut: String(stderr || '').slice(-400) }));
    });
  }
  async function dailyReport(t, m) {
    if (S.report && S.report.done) return;
    if (t - S.lastReportTry < 15 * MIN) return;
    S.lastReportTry = t; S.reportTries++;
    const day = S.day, ymd = day.replace(/-/g, '');
    const bhavDir = path.join(root, 'bhav');
    await runKit('fetch-bhav.js', [day, day, bhavDir]);
    const haveBhav = fs.existsSync(bhavDir) && fs.readdirSync(bhavDir).some((f) => f.includes(ymd));
    if (!haveBhav && m < 21 * 60) { S.report = { done: false, tries: S.reportTries, waiting: 'bhavcopy not out yet' }; return; }
    writeBars(true);
    /* opt1m from the bot's tick archive (needs the day's bhavcopy for the contract names) → "option at alert → high" */
    if (haveBhav) {
      try { const o = await require('./opt1m').build(day, { storeRoot: root, tickDir: deps.tickDir }); append(evFile(day), { type: 'opt1m', ...o }); }
      catch (e) { append(evFile(day), { type: 'opt1m', ok: false, error: String(e.message).slice(0, 200) }); }
    }
    const out = path.join(__dirname, '..', 'reports', 'oneside');
    const r = await runKit('run.js', ['--data', root, '--from', day, '--out', out]);
    const md = path.join(out, `${day}.md`);
    if (!r.ok || !fs.existsSync(md)) { S.report = { done: false, tries: S.reportTries, error: r.err || r.errOut || 'no report file' }; return; }
    {
      const lane = S.alerts.filter((a) => a.lane), sentN = S.alerts.filter((a) => a.sent).length;
      const by = (l) => `${S.alerts.filter((a) => a.sent && a.lane === l).length}/${lane.filter((a) => a.lane === l).length}`;
      fs.appendFileSync(md, `\n## E. Phone alerts (live bot)\nSent ${sentN} of ${lane.length} lane alerts (cap ${PHONE_CAP} per lane window); ${S.alerts.length} STARTING/RUNNING signals logged. ONE-SIDE sent ${by('ONE-SIDE')} · LATE ONE-SIDE sent ${by('LATE ONE-SIDE')}.\n`);
    }
    if (!haveBhav) fs.appendFileSync(md, '\n**BHAV MISSING** — NSE F&O bhavcopy was not available by 21:00; futures/option columns are empty.\n');
    S.report = { done: true, file: path.relative(path.join(__dirname, '..'), md).replace(/\\/g, '/'), bhav: haveBhav, at: new Date(t).toISOString() };
    append(evFile(day), { type: 'daily-report', ...S.report });
    /* phone: top-5 table from the report rows (STARTING, best move — hindsight, learning only) */
    try {
      const rowsDir = path.join(out, 'rows');
      const rows = fs.readdirSync(rowsDir).filter((f) => f.startsWith(day + '.part')).flatMap((f) => ((sw.readJsonSync(path.join(rowsDir, f), { fallback: {} }) || {}).rows || []));
      const top = rows.filter((x) => x.kind === 'STARTING').sort((a, b) => b.mfeATR - a.mfeATR).slice(0, 5);
      const lines = top.map((x) => `${x.sym} | ${Math.max(1, Math.round(x.score))} | ${x.dir > 0 ? '+' : '−'} | ${x.dir > 0 ? 'CALL' : 'PUT'} (hindsight) | news ${x.news === 'NONE' ? 'ના' : 'હા'}`);
      if (deps.inbox && typeof deps.inbox.send === 'function') await deps.inbox.send({ id: `oneside-daily:${day}`, kind: 'oneside-daily', title: `One-Side દૈનિક રિપોર્ટ ${day}${haveBhav ? '' : ' · BHAV MISSING'}`,
        body: `Top 5 (Stock | Score | ± | CALL/PUT | news):\n${lines.join('\n') || 'આજે STARTING ડેટા મળ્યો નથી'}\nપૂરો રિપોર્ટ: ${S.report.file}. INFO_ONLY — શીખવા માટે, order નથી.` });
    } catch (e) { S.error = `daily summary: ${e.message}`; }
  }

  let busy = false;
  /** MVP-2 live paper tracker: once per trading day after 15:40 (bars written 15:35), restart-safe (file check) */
  function trackerBuild(day) {
    S.trackerDay = day;
    const f = path.join(deps.trackerPaths.outDir, `${day}.json`);
    if (fs.existsSync(f)) return;
    try {
      const T = require('./tracker');
      const o = T.buildDay(day, deps.trackerPaths);
      T.saveDay(deps.trackerPaths, o);
      const n = Object.fromEntries(Object.entries(o.strategies).map(([k, v]) => [k, v.trades.length]));
      append(evFile(day), { type: 'tracker', at: new Date(now()).toISOString(), trades: n });
      log(`[oneside] tracker ${day}: ${JSON.stringify(n)}`);
    } catch (e) { S.error = `tracker: ${e.message}`; }
  }

  /** T299 STEP 3b: after 15:40 build data/ema-state/<next trading day>.json from the held store (prior sessions
   *  only, closed candles only), restart-safe (file check). emaRoot = project root; opt-in via deps.emaRoot, or
   *  implicit for the live wiring (trackerPaths set and a real timer). 0 Dhan, INFO_ONLY. */
  const emaRoot = 'emaRoot' in deps ? deps.emaRoot : (deps.trackerPaths && !deps.noTimer ? path.join(__dirname, '..') : null);
  const nextTradingDay = (d) => {
    let t = Date.parse(d + 'T00:00:00Z');
    for (let i = 0; i < 15; i++) { t += 864e5; const x = new Date(t).toISOString().slice(0, 10); if (tradingDay(x)) return x; }
    return null;
  };
  function emaBuild(day) {
    S.emaDay = day;
    // T299 part 4: evening stage report of TODAY from the held store (offline, VERIFIED NOT_COMPUTED), once per day.
    try {
      const SR = require('../tools/ema-stage-report');
      if (!fs.existsSync(path.join(emaRoot, 'data', 'ema-stage', `${day}.json`))) {
        const rep = SR.stageReport(store, day, { sessions: 5 });
        SR.save(emaRoot, rep);
        append(evFile(day), { type: 'ema-stage', at: new Date(now()).toISOString(), day, symbols: rep.symbols, events: rep.events.length });
      }
    } catch (e) { S.error = `ema-stage: ${e.message}`; }
    // T299 STEP 4: evening combos file of TODAY from the held store (offline, INFO_ONLY, C3 NOT_COMPUTED), once per day.
    try {
      const CB = require('../tools/combos-build');
      if (!fs.existsSync(path.join(emaRoot, 'data', 'combos', `${day}.jsonl`))) {
        const rows = CB.buildCombos(store, day);
        CB.save(emaRoot, day, rows);
        append(evFile(day), { type: 'combos', at: new Date(now()).toISOString(), day, inPlay: rows[0].top.length, c1: rows.filter((r) => r.type === 'C1').length });
      }
    } catch (e) { S.error = `combos: ${e.message}`; }
    const target = nextTradingDay(day);
    if (!target) return;
    try {
      const ES = require('./ema-state');
      if (fs.existsSync(ES.statePath(emaRoot, target))) return;
      const st = require('../tools/ema-state-build').buildFromStore(store, target, { sessions: 5 });
      ES.save(emaRoot, st);
      append(evFile(day), { type: 'ema-state', at: new Date(now()).toISOString(), for: target, symbols: Object.keys(st.symbols).length, skipped: st.skipped.length });
      log(`[oneside] ema-state ${target}: ${Object.keys(st.symbols).length} symbols`);
    } catch (e) { S.error = `ema-state: ${e.message}`; }
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const t = now(), day = istDay(t), m = istMinute(t);
      S.lastTick = new Date(t).toISOString();
      if (S.day !== day) resetDay(day);
      if (!tradingDay(day)) return;
      if (m >= 8 * 60 + 30) await ensureCtx(day);   // 08:30 so the news archive (08:30–15:40) starts on time; levels are built the evening before
      if (!S.scanner) return;
      if (m >= 8 * 60 + 30 && m <= 15 * 60 + 40) await recordNews(t);
      if (m >= 9 * 60 + 16 && m <= 15 * 60 + 36) {
        const evs = [];
        for (const sym of [...S.syms, 'NIFTY']) {
          if (!collect(sym, t) || sym === 'NIFTY') continue;
          evs.push(...S.scanner.onBars(sym, S.bars.get(sym)));
        }
        if (evs.length) await handleEvents(evs, t);
        newsAfterUpdates(t);
        writeBars(m >= 15 * 60 + 35);
      }
      if (m >= 15 * 60 + 40 && deps.trackerPaths && S.trackerDay !== day) trackerBuild(day);
      if (m >= 15 * 60 + 40 && emaRoot && S.emaDay !== day) emaBuild(day);
      if (m >= 18 * 60 + 45 && m <= 21 * 60 + 5) await dailyReport(t, m);
    } catch (e) { S.error = e.message; }
    finally { busy = false; }
  }

  const timer = deps.noTimer ? null : setInterval(() => { tick(); }, 10e3);
  if (timer && timer.unref) timer.unref();

  const p = (x) => { const v = [...x].sort((a, b) => a - b); return v.length ? { p50: v[Math.floor(v.length * 0.5)], p90: v[Math.min(v.length - 1, Math.floor(v.length * 0.9))], n: v.length } : { p50: null, p90: null, n: 0 }; };
  if (app && emaRoot && typeof app.get === 'function') {
    try { require('./ema-mount').mountEmaRoutes(app, { root: emaRoot }); } catch (e) { S.error = `ema-mount: ${e.message}`; }
  }
  if (app) {
    app.get('/api/continuous/board', (req, res) => {
      let rows = S.scanner ? S.scanner.rows() : [];
      if (req.query.state) rows = rows.filter((r) => r.state === String(req.query.state));
      if (req.query.minScore) rows = rows.filter((r) => isNum(r.score) && r.score >= Number(req.query.minScore));
      if (req.query.sector) rows = rows.filter((r) => r.sector === String(req.query.sector));
      const asOf = rows.reduce((a, r) => Math.max(a, r.asOf || 0), 0) || null;
      res.json({ asOf, kitVersion: K.VERSION, infoOnly: true, rows });
    });
    app.get('/api/continuous/sectors', async (_req, res) => {
      /* full sector map with 0 counts when nothing is recording (holiday / pre-open) — ORDER-1420 item 2 */
      let list = S.scanner ? S.scanner.sectors() : [];
      try {
        const have = new Set(list.map((x) => x.sector));
        let syms = S.syms && S.syms.length ? S.syms : (deps.universe ? await deps.universe() : []);
        for (const sym of syms || []) {
          const sec = deps.sectorOf ? deps.sectorOf(String(sym).toUpperCase()) : null;
          if (!sec) continue;
          if (!have.has(sec)) { list.push({ sector: sec, runningUp: 0, runningDown: 0, total: 0 }); have.add(sec); }
        }
        list = list.slice().sort((a, b) => (b.runningUp + b.runningDown) - (a.runningUp + a.runningDown) || (a.sector < b.sector ? -1 : 1));
      } catch (e) { S.error = `sectors: ${e.message}`; /* keep scanner list */ }
      res.json(list);
    });
    app.get('/api/continuous/status', (_req, res) => res.json({ ok: true, infoOnly: true, kitVersion: K.VERSION, day: S.day, lastTick: S.lastTick,
      ctx: S.ctxBy ? { stocks: S.syms.length, dataGap: S.syms.filter((s) => S.ctxBy[s].atr == null || S.ctxBy[s].sigma == null).length } : null,
      recording: { symbols: [...S.bars.values()].filter((b) => b.length).length, lastWrite: S.lastWrite ? new Date(S.lastWrite).toISOString() : null, barCoverage: barCoverage() },
      alerts: { total: S.alerts.length, sent: S.alerts.filter((a) => a.sent).length, capped: S.alerts.filter((a) => a.capped).length, phoneCap: PHONE_CAP, withNews: S.alerts.filter((a) => a.sent && a.news !== 'NO NEWS').length, delayMs: p(S.delays) },
      report: S.report, error: S.error }));
    app.get('/api/health/extras', (_req, res) => { const HX = require('./health-extras'); res.json(HX.build({ lastTickIso: S.lastTick, lastWriteMs: S.lastWrite, delays: S.delays, alerts: S.alerts, barCoverage: barCoverage(), gitHead: HX.readGitHead(path.join(__dirname, '..')) })); });
    app.get('/api/continuous/alerts', (req, res) => {
      const d = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : S.day;
      res.json({ day: d, rows: d === S.day ? S.alerts : readJsonl(alFile(d)).filter((a) => a.type === 'alert') });
    });
    app.get('/api/oneside/report', (req, res) => {
      const d = String(req.query.date || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return res.status(400).json({ ok: false, error: 'date=YYYY-MM-DD required' });
      let md = null;
      try { md = fs.readFileSync(path.join(__dirname, '..', 'reports', 'oneside', d + '.md'), 'utf8'); } catch (_) { md = null; }
      if (md == null) return res.status(404).json({ ok: false, date: d, error: 'no report for this date' });
      res.json({ ok: true, date: d, markdown: md });
    });
    app.get('/api/continuous/:symbol', (req, res) => {
      const sym = String(req.params.symbol || '').toUpperCase();
      const d = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || '')) ? String(req.query.date) : S.day;
      const events = readJsonl(evFile(d)).filter((e) => e.type === 'event' && e.symbol === sym);
      const st = d === S.day && S.scanner ? S.scanner.sym.get(sym) : null;
      res.json({ symbol: sym, date: d, bars: st ? st.timeline : [], events });
    });
  }

  /* LIVE EDGE read-only routes (/api/edge/*, kit STEP 4 MVP-1 subset) — see oneside/edge.js */
  const edge = require('./edge')(app, { state: () => S, deps, now });

  /* OPTION FLOW recorder + /api/optflow/* (ORDER 26-11 14:55; enabled by default, OPTFLOW_RECORD=0 disables) */
  let optflow = null;
  try { optflow = require('./optflow-mount')(app, { root, universe: deps.universe, chain: deps.chain, now, isTradingDay: tradingDay }); } catch (e) { log('[optflow] mount failed: ' + e.message); }

  return { tick, state: () => S, edge, optflow, stop: () => { if (timer) clearInterval(timer); if (optflow) optflow.stop(); }, _resetDay: resetDay };
};
