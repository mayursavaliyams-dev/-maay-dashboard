'use strict';
/**
 * news-diagram — the LIVE F&O news diagram (owner's spec 7A, 10-10-2026; docs/220-NEWS-DIAGRAM-LIVE.md).
 *
 * WHAT IT IS
 *   The 05:40 "F&O News Report" (news-speed.js) is one snapshot a day. This module keeps a second, LIVE
 *   copy of the same report for the current news window and updates it in small steps all day, so the
 *   page /news-diagram.html can draw five diagrams that change in place:
 *     D1 Sankey   source → stock → side (CALL / PUT / WAIT)
 *     D2 Timeline every item per stock over the window; an NSE filing → the first newspaper story lead line
 *     D3 Graph    stock nodes sized by item count, coloured by side / score, ring = new
 *     D4 Bars     stocks ranked by score, rank-change arrows, "6→8" score change
 *     D5 Feed health  per source: collector state, last builder run, next run
 *
 * HONESTY (binding, measured — docs/160, 161, 179): news does NOT lead stock moves. Of 187 big moves only 3
 * had a genuine unscheduled leading cause in the news; the board-meeting calendar does lead (2.5×, for the
 * day only). Everything here is CONTEXT, NOT A SIGNAL. The score is news-speed's fixed rule (a rule, not a
 * backtest). Alerts raised from it are marked DESCRIPTIVE.
 *
 * HOW IT GETS ITS NEWS (the adaptation of spec 7A §A, stated in docs/220 §3)
 *   It makes NO request to NSE or to any newspaper. The News Panel collectors (news-panel.js) already read
 *   every one of those feeds on their own clock and append each new item once to data/news-panel/<day>.jsonl.
 *   This builder reads only the NEW BYTES of those files (a persisted byte offset per file) and keeps each
 *   row pending until its source group is due, so a second set of NSE requests is never made. The only HTTP
 *   call per run is the in-process GET /api/news-panel/sources (the collectors' health) for D5 and the
 *   OK / EMPTY / BLOCKED / ERROR status.
 *
 * THE WINDOW (unchanged rule): window D = [previous trading day 15:30 IST, D 15:30 IST). At 15:30 the next
 *   trading day's window opens; D still takes late items (published before 15:30, seen later) until the
 *   21:00 final build, which writes <D>-final.json and freezes D.
 *
 * FILES (data/news-report/, NEWS_REPORT_DIR overrides)
 *   <D>-live.json            the live diagram state (safe-write: temp file + rename; past items never rewritten)
 *   <D>-final.json           frozen at 21:00 of D
 *   <D>-runs.jsonl           one line per source per run {source, start, end, newItems, status, …}
 *   <D>.html                 the standalone copy, regenerated at most once per htmlEveryMin (the 05:40 one is
 *                            kept once as <D>-0540.html before it is first replaced)
 *   diagram-state.json       byte offsets, last run per source / group, BLOCKED counters
 *   diagram-events-<day>.jsonl  score ≥ 8 / side flip / feed BLOCKED / builder error → alerts-engine rules 27-29
 *
 * Read only. No order code, no broker import.
 */
const fs = require('fs');
const path = require('path');
const { writeJsonSync, writeFileAtomicSync, readJsonSync } = require('./safe-write');
const { dataPath } = require('./data-paths');

const IST = 5.5 * 3600e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
const dayAt = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+05:30`);
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const hms = (ms) => (isNum(ms) ? new Date(ms + IST).toISOString().slice(11, 19) : null);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const GROUPS = ['results', 'nse', 'media', 'other'];
const CONFIG_FILE = path.join(__dirname, 'config', 'news-diagram.json');
const HOLIDAY_FILE = path.join(__dirname, 'config', 'market-holidays.json');
const RULE_TEXT = 'score: news-speed\'s fixed rule — strongest item (exchange catalyst / results / global origin 6, bulk-block deal / regulator naming the stock 5, other filing / insider / corporate action / media 4) +1 two source types +1 strong tone +1 high-impact story; sign from the headlines\' tone (± = unclear); CALL/PUT only at 6+ — a rule, not a backtest; context, not a signal';
const NOTE = 'Context, not a signal. Measured: news did not lead the move in 184 of 187 big moves (3 had a genuine unscheduled leading cause — docs/160, 161, 179); the board-meeting calendar does lead (2.5×, for that day only). The score is a fixed rule, not a backtest. Research only — no orders.';

/** the binding config: a missing or broken file stops the builder loudly (never a silent default) */
function loadConfig(file = CONFIG_FILE) {
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  const need = ['rollAt', 'finalAt', 'slots', 'blockedRegex', 'blockedRunsToBackoff', 'backoffMin', 'htmlEveryMin', 'newBadgeMin', 'staleOrangeMin', 'staleRedMin', 'pollSec', 'resultsCategory', 'maxItemsPerRow', 'maxChanges', 'maxHistoryPerRow'];
  const miss = need.filter((k) => c[k] === undefined);
  if (miss.length) throw new Error(`config/news-diagram.json: missing ${miss.join(', ')}`);
  for (const s of c.slots) if (!/^\d\d:\d\d$/.test(s.from) || !/^\d\d:\d\d$/.test(s.to) || !(s.everyMin > 0) || !Array.isArray(s.groups) || !s.groups.every((g) => GROUPS.includes(g))) throw new Error(`config/news-diagram.json: bad slot ${JSON.stringify(s)}`);
  return c;
}

/** trading calendar from config/market-holidays.json (re-read when the file changes) */
function calendar(file = HOLIDAY_FILE) {
  let cache = { mtime: -1, set: new Set() };
  const load = () => {
    let m = 0; try { m = fs.statSync(file).mtimeMs; } catch (_) {}
    if (m !== cache.mtime) { const set = new Set(); try { for (const h of JSON.parse(fs.readFileSync(file, 'utf8')).holidays || []) { const d = typeof h === 'string' ? h : h && h.date; if (DAY.test(d)) set.add(d); } } catch (_) {} cache = { mtime: m, set }; }
    return cache.set;
  };
  const wd = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
  const isHoliday = (d) => load().has(d);
  const isTradingDay = (d) => wd(d) !== 0 && wd(d) !== 6 && !isHoliday(d);
  /* the builder runs on trading days and Saturdays; Sundays and exchange holidays are skipped */
  const isBuilderDay = (d) => isTradingDay(d) || (wd(d) === 6 && !isHoliday(d));
  const nextTradingDay = (d) => { let x = plusDays(d, 1); for (let i = 0; i < 20 && !isTradingDay(x); i++) x = plusDays(x, 1); return x; };
  const prevTradingDay = (d) => { let x = plusDays(d, -1); for (let i = 0; i < 20 && !isTradingDay(x); i++) x = plusDays(x, -1); return x; };
  return { isHoliday, isTradingDay, isBuilderDay, nextTradingDay, prevTradingDay };
}

function create(deps = {}) {
  const cfg = deps.config || loadConfig(deps.configFile);
  const cal = calendar(deps.holidayFile);
  const now = deps.now || Date.now;
  const dir = deps.dir || dataPath('news-report', 'NEWS_REPORT_DIR');
  const panelDir = deps.panelDir || dataPath('news-panel', 'NEWS_PANEL_DIR');
  const NS = deps.ns || require('./news-speed').create({ reportDir: dir, panelDir, filingsDir: path.join(dir, '..', 'nse-filings'), newsDir: path.join(dir, '..', 'news'),
    foSymbols: () => [], classify: deps.classify, sentiment: deps.sentiment, titleStocks: deps.titleStocks, now });
  const foSymbols = deps.foSymbols || (() => { try { const s = require('./nse-sources').foSymbols(); if (s.length) return s; } catch (_) {} try { const W = JSON.parse(fs.readFileSync(path.join(__dirname, 'config', 'ema-cross-watchlist.json'), 'utf8')); return [...new Set(W.lists.flatMap((l) => l.stocks.map((x) => x.symbol)))]; } catch (_) { return []; } });
  const health = deps.health || null;                          // async () → news-panel sources[] | null
  const ROLL = toMin(cfg.rollAt), FINAL = toMin(cfg.finalAt);
  const FIRST = Math.min(...cfg.slots.map((s) => toMin(s.from)));
  const BLOCKED = new RegExp(cfg.blockedRegex, 'i'), RESULTS = new RegExp(cfg.resultsCategory, 'i');
  const listeners = new Set();
  const S = { runs: 0, lastRunAt: null, lastError: null, bytesRead: 0, catchUp: null, started: false, lastHealth: null, lastHealthAt: null };

  /* ── window arithmetic ── */
  const windowDayOf = (t) => { const d = ymd(t); return cal.isTradingDay(d) && minIST(t) < ROLL ? d : cal.nextTradingDay(d); };
  const windowOf = (D) => ({ from: dayAt(cal.prevTradingDay(D), cfg.rollAt), to: dayAt(D, cfg.rollAt) });
  const freezeAt = (D) => dayAt(D, cfg.finalAt);
  const groupOf = (r) => {
    if (r.kind === 'RESULT' || (r.kind === 'FILING' && RESULTS.test(`${r.category || ''}`))) return 'results';
    if (['FILING', 'INSIDER', 'CORP ACTION', 'DEAL'].includes(r.kind)) return 'nse';
    if (r.kind === 'MEDIA') return 'media';
    return 'other';
  };
  const kindGroup = (kind) => (kind === 'RESULT' ? 'results' : ['FILING', 'INSIDER', 'CORP ACTION', 'DEAL'].includes(kind) ? 'nse' : kind === 'MEDIA' ? 'media' : 'other');

  /* ── files ── */
  const liveFile = (D) => path.join(dir, `${D}-live.json`);
  const finalFile = (D) => path.join(dir, `${D}-final.json`);
  const runsFile = (D) => path.join(dir, `${D}-runs.jsonl`);
  const htmlFile = (D) => path.join(dir, `${D}.html`);
  const stateFile = path.join(dir, 'diagram-state.json');
  const eventsFile = (day) => path.join(dir, `diagram-events-${day}.jsonl`);
  const append = (f, rows) => { if (!rows.length) return; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, rows.map((r) => JSON.stringify(r) + '\n').join('')); };

  let state = null;
  function loadState() {
    if (state) return state;
    try { state = readJsonSync(stateFile, { fallback: null }); } catch (e) { S.lastError = `state: ${e.message}`; state = null; }
    state = state && state.v === 1 ? state : { v: 1, files: {}, lastRun: {}, blockedRuns: {}, lastGroupRun: {}, lastHtmlAt: {}, lastRunAt: null };
    return state;
  }
  const saveState = () => { fs.mkdirSync(dir, { recursive: true }); writeJsonSync(stateFile, state, { backup: true }); };

  /* ── windows in memory: D → { doc, keys: Map(sym → Set) } ── */
  const W = new Map();
  function blank(D) {
    const w = windowOf(D);
    return { v: 1, day: D, status: 'LIVE', window: { from: new Date(w.from).toISOString(), to: new Date(w.to).toISOString() }, createdAt: new Date(now()).toISOString(), updatedAt: null, lastRunAt: null, frozenAt: null,
      rule: null, note: NOTE, rows: [], changes: [], late: 0, counts: { stocks: 0, call: 0, put: 0, wait: 0, items: 0 } };
  }
  function getWin(D, make) {
    if (W.has(D)) return W.get(D);
    let doc = null;
    try { doc = readJsonSync(liveFile(D), { fallback: null }); } catch (e) { S.lastError = `${D}-live.json: ${e.message}`; }
    if (!doc) { try { doc = readJsonSync(finalFile(D), { fallback: null }); } catch (e) { S.lastIoError = `final: ${e.message}`; } }
    if (!doc) { if (!make) return null; doc = blank(D); }
    const keys = new Map();
    for (const r of doc.rows) { const k = new Set(); for (const it of r.items) { if (it.id) k.add('I|' + it.id); for (const x of NS.itemKeys(it)) k.add(x); } keys.set(r.symbol, k); }
    const w = { doc, keys, dirty: false };
    W.set(D, w); return w;
  }
  const saveWin = (w) => { fs.mkdirSync(dir, { recursive: true }); writeJsonSync(liveFile(w.doc.day), w.doc, { backup: true }); w.dirty = false; };
  /** LIVE windows on disk (for freezing after a restart) */
  function liveDays() { try { return fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}-live\.json$/.test(f)).map((f) => f.slice(0, 10)).sort(); } catch (_) { return []; } }
  function days() {
    let names = []; try { names = fs.readdirSync(dir); } catch (e) { S.lastIoError = `readdir: ${e.message}`; }
    const set = new Map();
    for (const f of names) {
      const m = /^(\d{4}-\d{2}-\d{2})-(live|final)\.json$/.exec(f); if (!m) continue;
      const w = getWin(m[1], false); if (!w) continue;
      set.set(m[1], { day: m[1], status: w.doc.status, updatedAt: w.doc.updatedAt, stocks: w.doc.counts.stocks });
    }
    return [...set.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
  }

  /* ── reading the panel files incrementally ── */
  let pending = [];                                   // { fday, pos, row, group }
  const readOff = {};                                 // in-memory: bytes already parsed into pending
  function readNew(t) {
    const st = loadState();
    const open = [windowDayOf(t), ...liveDays()].map((D) => getWin(D, false) ? D : null).filter(Boolean);
    const fromDay = ymd(Math.min(windowOf(windowDayOf(t)).from, ...open.map((D) => windowOf(D).from)));
    let n = 0;
    for (let d = fromDay; d <= ymd(t); d = plusDays(d, 1)) {
      const f = path.join(panelDir, `${d}.jsonl`);
      let size; try { size = fs.statSync(f).size; } catch (_) { continue; }
      let off = Math.max(readOff[d] ?? 0, st.files[d] ?? 0);
      if (size < off) { off = 0; st.files[d] = 0; readOff[d] = 0; pending = pending.filter((p) => p.fday !== d); }   // a rewritten file: start again (ids dedupe)
      if (size === off) continue;
      const fd = fs.openSync(f, 'r'); const b = Buffer.alloc(size - off); fs.readSync(fd, b, 0, b.length, off); fs.closeSync(fd);
      S.bytesRead += b.length;
      let pos = off, start = 0;
      for (let i = 0; i < b.length; i++) {
        if (b[i] !== 10) continue;
        const line = b.slice(start, i).toString('utf8'); const lp = pos;
        pos = off + i + 1; start = i + 1;
        if (!line.trim()) continue;
        let row; try { row = JSON.parse(line); } catch (_) { continue; }
        pending.push({ fday: d, pos: lp, end: pos, row, group: groupOf(row) }); n++;
      }
      readOff[d] = pos;                                 // a partial last line is read again next time
      if (st.files[d] === undefined) st.files[d] = off;
    }
    return n;
  }
  /** the persisted offset of a file = the first byte not yet consumed (pending rows are re-read after a restart) */
  function settleOffsets() {
    const st = loadState(), first = {};
    for (const p of pending) if (first[p.fday] === undefined || p.pos < first[p.fday]) first[p.fday] = p.pos;
    for (const d of Object.keys(readOff)) st.files[d] = first[d] !== undefined ? first[d] : readOff[d];
    /* offsets of files older than a week are history */
    for (const d of Object.keys(st.files)) if (d < plusDays(ymd(now()), -7)) delete st.files[d];
  }

  /* ── F&O set ── */
  let FO = null, foAt = 0;
  const foOk = (sym, row) => {
    if (!FO || now() - foAt > 3600e3) { const s = foSymbols(); FO = new Set(s || []); foAt = now(); }
    return FO.size ? FO.has(sym) : row.fo === true;      // no list available: the collector's own F&O flag
  };

  /* ── merge one accepted item into a window ── */
  const slim = (it) => ({ id: it.id || null, src: it.src || null, source: it.source || null, stage: it.stage, kind: it.kind || null, at: it.at, seen: it.seen, title: String(it.title || '').slice(0, 320), link: it.link || null, base: it.base, ...(it.sign ? { sign: it.sign } : {}) });
  function merge(w, sym, it) {
    let k = w.keys.get(sym); if (!k) { k = new Set(); w.keys.set(sym, k); }
    const ks = [...(it.id ? ['I|' + it.id] : []), ...NS.itemKeys(it)];
    if (ks.some((x) => k.has(x))) return false;                      // never twice: same id, same headline or same PDF
    ks.forEach((x) => k.add(x));
    let r = w.doc.rows.find((x) => x.symbol === sym);
    if (!r) { /* createdAt = when the bot first SAW news about this stock in the window (not when this builder started) — drives NEW / ring */
    r = { symbol: sym, score: null, sign: null, side: null, tone: null, why: null, count: 0, items: [], history: [], prevScore: null, prevSide: null, createdAt: isFinite(it.seen) ? it.seen : now(), changedAt: now(), scoreChangedAt: null, rank: null, prevRank: null }; w.doc.rows.push(r); }
    r.items.push(slim(it)); r.items.sort((a, b) => a.at - b.at);       // appended; nothing is removed
    return true;
  }
  function rescore(w, sym, fresh, t, events) {
    const r = w.doc.rows.find((x) => x.symbol === sym); if (!r) return null;
    const sc = NS.scoreOf(r.items);
    const before = { score: r.score, side: r.side };
    const newest = fresh[fresh.length - 1];
    const reason = `+${fresh.length} new: ${String(newest.title).slice(0, 120)} (${newest.source || newest.src || '?'})`;
    if (r.score !== null && sc.score !== r.score) { r.prevScore = r.score; r.scoreChangedAt = t; }
    if (r.side !== null && sc.side !== r.side) r.prevSide = r.side;
    Object.assign(r, { score: sc.score, sign: sc.sign, side: sc.side, tone: sc.tone, why: sc.why, count: r.items.length, changedAt: t,
      first: { at: r.items[0].at, source: r.items[0].source, stage: r.items[0].stage }, lastAt: r.items[r.items.length - 1].at });
    r.history.push({ at: t, score: sc.score, sign: sc.sign, side: sc.side, reason });
    if (r.history.length > cfg.maxHistoryPerRow) r.history.splice(0, r.history.length - cfg.maxHistoryPerRow);
    if (before.side !== null && before.side !== sc.side) {
      const ch = { at: t, symbol: sym, from: before.side, to: sc.side, score: `${before.score}→${sc.score}`, reason, source: newest.source || null, link: newest.link || null, itemId: newest.id || null };
      w.doc.changes.push(ch); if (w.doc.changes.length > cfg.maxChanges) w.doc.changes.splice(0, w.doc.changes.length - cfg.maxChanges);
      events.push({ type: 'flip', at: t, day: w.doc.day, symbol: sym, from: before.side, to: sc.side, score: sc.score, prevScore: before.score, reason, itemId: newest.id, link: newest.link, source: newest.source });
    }
    /* every re-score is an event; alerts-engine rule 27 applies its own minScore (config/alerts.json — one copy of the number) */
    {
      /* P1 when the newest item is a raw NSE filing no newspaper has carried yet (no media item for the stock at or after it) */
      const raw = newest.stage === 'ORIGIN' && /^nse-/.test(String(newest.src || '')) && !r.items.some((x) => x.stage === 'MEDIA' && x.at >= newest.at);
      events.push({ type: 'score', at: t, day: w.doc.day, symbol: sym, score: sc.score, prevScore: before.score, side: sc.side, sign: sc.sign, itemId: newest.id, title: String(newest.title).slice(0, 200), source: newest.source, link: newest.link, rawFiling: raw });
    }
    return r;
  }
  function recount(w) {
    const rows = w.doc.rows;
    const order = rows.slice().sort((a, b) => b.score - a.score || b.count - a.count || (a.symbol < b.symbol ? -1 : 1));
    order.forEach((r, i) => { r.prevRank = r.rank; r.rank = i + 1; });
    w.doc.rows = order;
    w.doc.counts = { stocks: rows.length, call: rows.filter((r) => r.side === 'CALL').length, put: rows.filter((r) => r.side === 'PUT').length, wait: rows.filter((r) => r.side === 'WAIT').length, items: rows.reduce((a, r) => a + r.count, 0) };
  }

  /* ── the standalone HTML (cloud copy), at most once per htmlEveryMin ── */
  function writeHtml(w, force) {
    const st = loadState(), D = w.doc.day, t = now();
    if (!force && st.lastHtmlAt[D] && t - st.lastHtmlAt[D] < cfg.htmlEveryMin * 60e3) return false;
    const f = htmlFile(D);
    try {
      if (fs.existsSync(f) && !fs.existsSync(path.join(dir, `${D}-0540.html`)) && !/name="generator" content="news-diagram"/.test(fs.readFileSync(f, 'utf8').slice(0, 600))) fs.copyFileSync(f, path.join(dir, `${D}-0540.html`));
    } catch (_) {}
    const hm = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
    let DT = null; try { const ds = []; for (let d = ymd(Date.parse(w.doc.window.from)); d <= ymd(Math.min(t, Date.parse(w.doc.window.to) + 6 * 3600e3)); d = plusDays(d, 1)) ds.push(d); DT = NS.detailsOf(ds); } catch (e) { S.lastIoError = `details: ${e.message}`; }
    const rep = { day: D, rule: w.doc.rule || '', counts: w.doc.counts, inputs: null,
      rows: w.doc.rows.map((r) => ({ symbol: r.symbol, score: r.score, sign: r.sign, side: r.side, first: { at: hm(r.first.at), source: r.first.source }, count: r.count,
        items: r.items.slice(0, 8).map((x) => { const dt = DT && x.id ? DT.get(x.id) : null; return { at: hm(x.at), day: ymd(x.at), source: x.source, title: x.title, link: x.link, ...(dt ? { detail: { status: dt.status, chars: dt.chars || 0, note: dt.note || dt.error || null, text: String(dt.text || '').slice(0, 3000) } } : {}) }; }) })) };
    let html = NS.reportHtml(rep).replace('(06:00)</h2>', `(${w.doc.status === 'FINAL' ? 'final' : 'live'})</h2>`);
    html = html.replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="generator" content="news-diagram">')
      .replace('</h2>', `</h2><p><small>${w.doc.status === 'FINAL' ? 'FINAL' : 'LIVE'} copy written ${hms(t)} IST by the news diagram builder · window ${new Date(Date.parse(w.doc.window.from) + IST).toISOString().slice(0, 16).replace('T', ' ')} → ${new Date(Date.parse(w.doc.window.to) + IST).toISOString().slice(0, 16).replace('T', ' ')} IST · the 05:40 snapshot stays in ${D}.json${fs.existsSync(path.join(dir, `${D}-0540.html`)) ? ` and ${D}-0540.html` : ''} · ${NOTE}</small></p>`);
    fs.mkdirSync(dir, { recursive: true });
    writeFileAtomicSync(f, html);
    st.lastHtmlAt[D] = t;
    return true;
  }

  /* ── one run: consume the pending rows of the due groups ── */
  let busy = false;
  async function run(groups, mode = 'scheduled', t0 = now()) {
    if (busy) return null; busy = true;
    const st = loadState(), start = t0, events = [];
    try {
      let hl = null;
      if (health) { try { hl = await health(); } catch (_) { hl = null; } }
      if (Array.isArray(hl)) { S.lastHealth = hl; S.lastHealthAt = now(); }
      readNew(t0);
      const cur = windowDayOf(t0);
      const curW = getWin(cur, true);
      /* 15:30–21:00: the day that just rolled over is still open for late items (even right after a fresh start) */
      const prevD = cal.prevTradingDay(cur);
      if (t0 < freezeAt(prevD) && t0 >= windowOf(prevD).to) { const pw = getWin(prevD, true); if (!pw.doc.rule) pw.doc.rule = RULE_TEXT; pw.dirty = pw.dirty || !fs.existsSync(liveFile(prevD)); }
      if (!curW.doc.rule) curW.doc.rule = RULE_TEXT;
      /* a source that was BLOCKED blockedRunsToBackoff runs in a row is read only every backoffMin */
      const backedOff = (src) => (st.blockedRuns[src] || 0) >= cfg.blockedRunsToBackoff && st.lastRun[src] && t0 - st.lastRun[src].start < cfg.backoffMin * 60e3;
      const take = [], keep = [];
      for (const p of pending) ((groups.includes(p.group) && !backedOff(p.row.src)) ? take : keep).push(p);
      pending = keep;
      const per = new Map();                                            // src → { newItems, accepted, late }
      const fresh = new Map();                                          // D → Map(sym → [items])
      for (const p of take) {
        const x = p.row, src = x.src || 'unknown';
        const s = per.get(src) || { newItems: 0, accepted: 0, late: 0, outside: 0, name: x.srcName || src, kind: x.kind }; per.set(src, s); s.newItems++;
        const it = NS.panelItem(x, null, { all: true }); if (!it) continue;
        const syms = it.syms.filter((y) => foOk(y, x)); if (!syms.length) continue;
        const D = windowDayOf(it.it.at);
        const w = D === cur ? curW : getWin(D, false);
        /* before any window this builder opened: outside; a window already frozen at 21:00: late (counted on the open window) */
        if (!w) { s.outside++; continue; }
        if (w.doc.status !== 'LIVE') { s.late++; curW.doc.late++; continue; }
        let added = false;
        for (const sym of syms) if (merge(w, sym, it.it)) { added = true; const m = fresh.get(D) || new Map(); fresh.set(D, m); const l = m.get(sym) || []; l.push(it.it); m.set(sym, l); }
        if (added) s.accepted++;
      }
      const changed = new Map();
      for (const [D, m] of fresh) {
        const w = getWin(D, false);
        for (const [sym, list] of m) rescore(w, sym, list, now(), events);
        recount(w); w.doc.updatedAt = now(); w.dirty = true; changed.set(D, [...m.keys()]);
      }
      /* the run log: one line per source of the due groups (from the collectors' health) and per source that brought rows */
      const end = now(), lines = [];
      const srcs = new Map();
      for (const h of (Array.isArray(hl) ? hl : [])) if (groups.includes(kindGroup(h.kind))) srcs.set(h.key, h);
      for (const k of per.keys()) if (!srcs.has(k)) srcs.set(k, (Array.isArray(hl) ? hl.find((h) => h.key === k) : null) || null);
      for (const [key, h] of srcs) {
        if (backedOff(key)) continue;
        const s = per.get(key) || { newItems: 0, accepted: 0, late: 0, outside: 0, name: h ? h.name : key, kind: h ? h.kind : null };
        let status = s.newItems > 0 ? 'OK' : 'EMPTY', note = null;
        if (h && h.state === 'FAIL') { status = BLOCKED.test(String(h.error || '')) ? 'BLOCKED' : 'ERROR'; note = h.error || null; }
        else if (h && h.state === 'LATE') { status = 'ERROR'; note = 'collector late: not read for 3 of its cadences'; }
        const line = { source: key, name: s.name, group: kindGroup(s.kind || (h && h.kind)), mode, start: new Date(start).toISOString(), end: new Date(end).toISOString(), newItems: s.newItems, accepted: s.accepted, late: s.late, outside: s.outside, status,
          collector: h ? { state: h.state, everySec: h.everySec, lastOkAt: h.lastOkAt, lastNewAt: h.lastNewAt } : null, note: h ? note : 'collector health unavailable (GET /api/news-panel/sources failed) — status from the file only' };
        lines.push(line);
        st.blockedRuns[key] = status === 'BLOCKED' ? (st.blockedRuns[key] || 0) + 1 : 0;
        st.lastRun[key] = { start, end, newItems: s.newItems, accepted: s.accepted, status, group: line.group, name: s.name };
        if (status === 'BLOCKED' && st.blockedRuns[key] === cfg.blockedRunsToBackoff) events.push({ type: 'feed', at: end, source: key, name: s.name, status, runs: st.blockedRuns[key], error: note, backoffMin: cfg.backoffMin });
      }
      for (const g of groups) st.lastGroupRun[g] = t0;
      st.lastRunAt = end; S.lastRunAt = end; S.runs++;
      for (const D of new Set([cur, ...changed.keys()])) { const w = getWin(D, false); if (w) { w.doc.lastRunAt = end; w.dirty = true; } }
      append(runsFile(cur), lines);
      for (const [, w] of W) if (w.dirty && w.doc.status === 'LIVE') { saveWin(w); if (changed.has(w.doc.day)) { try { writeHtml(w, false); } catch (e) { S.lastError = `html: ${e.message}`; } } }
      settleOffsets(); saveState();
      if (events.length) append(eventsFile(ymd(end)), events);
      const msg = { type: 'update', channel: 'news-diagram', day: cur, mode, changedSymbols: changed.get(cur) || [], changedDays: [...changed.keys()],
        newItems: [...(fresh.get(cur) || new Map()).entries()].flatMap(([sym, l]) => l.map((x) => ({ id: x.id, symbol: sym, title: String(x.title).slice(0, 160), source: x.source, at: x.at }))).slice(0, 200),
        counts: curW.doc.counts, updatedAt: curW.doc.updatedAt, lastRunAt: end, nextRunAt: nextRunAt(end) };
      for (const fn of listeners) { try { fn(msg); } catch (e) { S.lastListenerError = e.message; } }
      return { ...msg, lines };
    } catch (e) {
      S.lastError = String(e && e.message || e).slice(0, 300);
      const ev = { type: 'builder', at: now(), error: S.lastError, mode };
      try { append(runsFile(windowDayOf(t0)), [{ source: 'builder', mode, start: new Date(start).toISOString(), end: new Date(now()).toISOString(), newItems: null, status: 'ERROR', note: S.lastError }]); append(eventsFile(ymd(now())), [ev]); } catch (e) { S.lastIoError = `append: ${e.message}`; }
      return null;
    } finally { busy = false; }
  }

  /* ── freezing at 21:00 ── */
  function freeze(D) {
    const w = getWin(D, false); if (!w || w.doc.status !== 'LIVE') return false;
    w.doc.status = 'FINAL'; w.doc.frozenAt = now();
    fs.mkdirSync(dir, { recursive: true });
    writeJsonSync(finalFile(D), w.doc);
    writeJsonSync(liveFile(D), w.doc);                                   // the live file says FINAL too: no writer touches it again
    try { writeHtml(w, true); saveState(); } catch (e) { S.lastError = `html: ${e.message}`; }
    for (const fn of listeners) { try { fn({ type: 'final', channel: 'news-diagram', day: D, changedSymbols: [], newItems: [], counts: w.doc.counts, updatedAt: w.doc.updatedAt, lastRunAt: S.lastRunAt, nextRunAt: nextRunAt(now()) }); } catch (e) { S.lastListenerError = e.message; } }
    return true;
  }

  /* ── the schedule ── */
  function nextDue(g, t) {
    const st = loadState(), last = st.lastGroupRun[g] || 0;
    let best = null;
    for (let k = 0; k < 10; k++) {
      const d = plusDays(ymd(t), k); if (!cal.isBuilderDay(d)) continue;
      for (const s of cfg.slots) {
        if (!s.groups.includes(g)) continue;
        const a = dayAt(d, s.from), b = dayAt(d, s.to); if (b <= t) continue;
        const c = a > t ? a : Math.max(t, last + s.everyMin * 60e3);
        if (c < b && (best === null || c < best)) best = c;
      }
      const fa = dayAt(d, cfg.finalAt); if (cal.isTradingDay(d) && fa > t && (best === null || fa < best)) best = fa;
      if (best !== null) return best;
    }
    return best;
  }
  function nextRunAt(t = now()) { const v = GROUPS.map((g) => nextDue(g, t)).filter(isNum); return v.length ? Math.min(...v) : null; }
  function dueGroups(t) {
    const st = loadState(), m = minIST(t), out = new Set();
    for (const s of cfg.slots) {
      if (m < toMin(s.from) || m >= toMin(s.to)) continue;
      for (const g of s.groups) if (!st.lastGroupRun[g] || t - st.lastGroupRun[g] >= s.everyMin * 60e3 - 5e3) out.add(g);
    }
    return [...out];
  }

  /**
   * called every ~20 s by the mount. Order: (1) a LIVE window whose 21:00 has passed gets its final build
   * (all groups) and is frozen; (2) on a builder day inside the schedule, the first tick after a start is
   * ONE catch-up run of every group (cursors are persisted, so it is incremental, never a rebuild);
   * (3) otherwise the due groups run.
   */
  async function tick(t = now()) {
    loadState();
    const toFreeze = liveDays().filter((D) => freezeAt(D) <= t && (getWin(D, false) || {}).doc && getWin(D, false).doc.status === 'LIVE');
    if (toFreeze.length) {
      const r = await run(GROUPS, 'final', t);
      for (const D of toFreeze) freeze(D);
      S.started = true;
      return { kind: 'final', run: r, frozen: toFreeze };
    }
    const d = ymd(t), m = minIST(t);
    if (!cal.isBuilderDay(d)) return { kind: 'skip', why: cal.isHoliday(d) ? 'exchange holiday' : 'Sunday' };
    if (m < FIRST || m >= FINAL) return { kind: 'skip', why: 'outside the builder schedule' };
    if (!S.started) {
      S.started = true; S.catchUp = { at: t };
      const r = await run(GROUPS, 'catch-up', t);
      return { kind: 'catch-up', run: r };
    }
    const g = dueGroups(t);
    if (!g.length) return { kind: 'idle' };
    return { kind: 'run', groups: g, run: await run(g, 'scheduled', t) };
  }

  /* ── what the page reads ── */
  function sourcesView(D) {
    const st = loadState(), t = now(), hl = S.lastHealth || [];
    const keys = new Set([...hl.map((h) => h.key), ...Object.keys(st.lastRun)]);
    return [...keys].map((key) => {
      const h = hl.find((x) => x.key === key) || null, lr = st.lastRun[key] || null;
      const g = h ? kindGroup(h.kind) : lr ? lr.group : 'other';
      return { key, name: h ? h.name : lr ? lr.name : key, kind: h ? h.kind : null, group: g,
        collector: h ? { state: h.state, everySec: h.everySec, lastOkAt: h.lastOkAt, lastNewAt: h.lastNewAt, newToday: h.newToday, error: h.error } : null,
        lastRun: lr, nextRunAt: nextDue(g, t), blockedRuns: st.blockedRuns[key] || 0,
        backoff: (st.blockedRuns[key] || 0) >= cfg.blockedRunsToBackoff ? `every ${cfg.backoffMin} min (BLOCKED ${st.blockedRuns[key]} runs in a row)` : null };
    }).sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || (a.name < b.name ? -1 : 1));
  }
  function runsOf(D, limit = 400) {
    try { return fs.readFileSync(runsFile(D), 'utf8').split('\n').filter(Boolean).slice(-limit).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { return []; }
  }
  function view(D, q = {}) {
    const t = now();
    const w = getWin(D, false);
    const st = loadState();
    const head = { ok: true, day: D, channel: 'news-diagram', now: t, lastRunAt: st.lastRunAt, nextRunAt: nextRunAt(t), note: NOTE,
      market: { tradingDay: cal.isTradingDay(ymd(t)), open: cal.isTradingDay(ymd(t)) && minIST(t) >= 9 * 60 + 15 && minIST(t) < ROLL },
      ui: { newBadgeMin: cfg.newBadgeMin, staleOrangeMin: cfg.staleOrangeMin, staleRedMin: cfg.staleRedMin, pollSec: cfg.pollSec },
      fullBuild: { at: cfg.fullBuildAt, saved: fs.existsSync(path.join(dir, `${D}.json`)) } };
    if (!w) return { ...head, ok: false, status: null, error: `no live diagram for ${D} yet — the builder opens a window at the previous trading day's ${cfg.rollAt} and runs ${cfg.slots[0].from}–${cfg.finalAt} on trading days and Saturdays` };
    const since = Number(q.since);
    const base = { ...head, status: w.doc.status, window: w.doc.window, updatedAt: w.doc.updatedAt, frozenAt: w.doc.frozenAt, counts: w.doc.counts, late: w.doc.late, rule: w.doc.rule, sources: sourcesView(D) };
    if (isNum(since) && since > 0 && w.doc.updatedAt && w.doc.updatedAt <= since) return { ...base, unchanged: true, rows: [], changes: [] };
    const delta = isNum(since) && since > 0;
    const rows = (delta ? w.doc.rows.filter((r) => r.changedAt > since) : w.doc.rows).map((r) => ({ ...r, items: r.items.slice(-cfg.maxItemsPerRow), history: r.history.slice(-50) }));
    return { ...base, delta, ranks: w.doc.rows.map((r) => [r.symbol, r.rank, r.prevRank]), rows, changes: w.doc.changes.slice(-100) };
  }
  function status() {
    const st = loadState(), t = now();
    return { ok: true, now: t, window: windowDayOf(t), builderDay: cal.isBuilderDay(ymd(t)), runs: S.runs, lastRunAt: st.lastRunAt, nextRunAt: nextRunAt(t),
      catchUp: S.catchUp, lastError: S.lastError, bytesRead: S.bytesRead, pending: pending.length, listeners: listeners.size,
      nextByGroup: Object.fromEntries(GROUPS.map((g) => [g, nextDue(g, t)])), lastGroupRun: st.lastGroupRun, blockedRuns: st.blockedRuns, schedule: cfg.slots, rollAt: cfg.rollAt, finalAt: cfg.finalAt,
      notCollected: NOT_COLLECTED, note: NOTE };
  }
  const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

  return { tick, run, freeze, view, status, days, runsOf, subscribe, windowDayOf, windowOf, freezeAt, dueGroups, nextRunAt, groupOf, cal, cfg, S, dir,
    _pending: () => pending, _state: () => loadState(), _win: (D) => getWin(D, false) };
}

/* sources the owner's spec names that the bot does not collect as NEWS (stated, not faked) */
const NOT_COLLECTED = [
  { name: 'GIFT Nifty', why: 'a price, not a news item — global-market.js reads world prices; the diagram shows news items only' },
  { name: 'ADR prices (Infosys, Wipro, HDFC Bank, ICICI Bank, Dr Reddy\'s)', why: 'prices, not news — their SEC 6-K / 8-K FILINGS are collected (origin-feeds → News Panel "Global origins")' },
  { name: '"Stocks to watch" lists', why: 'collected by the media feeds but deliberately LEFT OUT: a list naming 3+ stocks is a list story, not news about one company (news-panel LIST_STORY rule, 03-10-2026)' },
  { name: 'Bloomberg / Reuters / CNBC "sources" / X', why: 'paid terminal or login only — not read (news-speed CHAIN)' },
];

module.exports = { create, loadConfig, calendar, NOT_COLLECTED, NOTE, GROUPS };
