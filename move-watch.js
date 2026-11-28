'use strict';
/**
 * move-watch.js — "which F&O stock may MOVE next session, and what does AmiBroker say".
 *
 * The board behind /move-watch.html, /api/move-watch and tools/move-watch-board.js.
 * It joins only what docs/193 MEASURED (12 years, 2014-09 → 2026-10), nothing else:
 *
 *   - results board meeting: the FIRST session after the meeting moves >=5% 11.5x more
 *     often than other stock-days (docs/193 §6); the meeting day itself 2.9x.
 *   - ATM IV level: the best single ranker of tomorrow's movers (IV-only top-5 = 4.9x,
 *     docs/193 §3) — and the reason buying is expensive.
 *   - option OI change % adds ~2x beyond IV (IV-adjusted lift 2.05).
 *   - news does NOT lead moves (docs/160-161: 3 of 187). Shown as context only.
 *
 * Direction is NOT predicted by any of these. The AmiBroker side is the only direction
 * column; it is unmeasured and is shown as-is with its age.
 *
 * Stale quotes: an IV read off an ATM leg whose bid/ask spread is > 5% is not a price
 * (BANDHANBNK/SAIL/TIINDIA printed IV 100-185 on 60-200% spreads), so such a symbol's IV
 * is excluded from the value AND from the percentile population.
 *
 * READ-ONLY. Sources: data/stock-options/<day>.jsonl (appended live by the server —
 * read incrementally by byte offset, never re-parsed whole), data/news-panel/<day>.jsonl,
 * bt-data/board-meetings.json (+ -symbol-map.json), bt-data/bhav-equity/eq-*.csv.gz
 * (previous close), and an injected `amiFetch` (the running bot's /api/ami-signals).
 * No broker call is made from here. Nothing is written.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const STALE_SPREAD_PCT = 5;
const CACHE_MS = 30000;
const UPCOMING_SESSIONS = 7;
const DEFAULT_LIMIT = 30;
const IST_MS = 5.5 * 3600e3;

const FACTS = [
  { k: 'after-meeting', lift: 11.5, en: 'Results board meeting -> the FIRST session after it moves >=5% 11.5x more often than other stock-days (12 years, by year 8.1-14.1x).', gu: 'રિઝલ્ટની બોર્ડ મીટિંગ પછીના પહેલા દિવસે 5% કે વધુ ચાલ 11.5 ગણી વધુ વાર આવે છે (12 વર્ષ).', src: 'docs/193 §6' },
  { k: 'meeting-day', lift: 2.9, en: 'The meeting day itself: 2.9x.', gu: 'મીટિંગના દિવસે જ: 2.9 ગણી.', src: 'docs/193 §6' },
  { k: 'iv', lift: 4.9, en: 'ATM IV alone ranks tomorrow\'s movers as well as every other feature combined (top-5 by IV = 4.9x).', gu: 'ATM IV ઊંચો હોય તે સ્ટોક બીજા દિવસે મોટી ચાલની 4-5 ગણી શક્યતા — IV એકલો બધા સંકેતો જેટલો જ સારો.', src: 'docs/193 §3' },
  { k: 'oi', lift: 2.05, en: 'Option OI change % adds about 2x beyond IV (IV-adjusted lift 2.05).', gu: 'ઓપ્શન OI ફેરફાર % IV ઉપરાંત લગભગ 2 ગણો ઉમેરે છે.', src: 'docs/193 §3' },
  { k: 'news', lift: null, en: 'News does NOT lead moves (3 of 187). Shown as context only.', gu: 'સમાચાર ચાલ પહેલાં નથી આવતા (187 માંથી 3) — ફક્ત જાણકારી માટે.', src: 'docs/160-161' },
  { k: 'no-edge', lift: null, en: 'Buying the ATM CE+PE on flagged names LOSES: -2.4% gross, -6.4% after a 4% round trip; on the reaction day -2.75% gross. The option market already prices the event.', gu: 'આવા સ્ટોકમાં CE+PE ખરીદવાથી 12 વર્ષમાં સરેરાશ નુકસાન: -2.4% (ખર્ચ પછી -6.4%). ઓપ્શન બજાર આ ઘટના પહેલેથી ભાવમાં ગણે છે.', src: 'docs/193 §3, §6' },
  { k: 'direction', lift: null, en: 'None of this predicts DIRECTION. The AmiBroker side is the only direction column and it is unmeasured.', gu: 'આમાંથી કંઈ દિશા (ઉપર/નીચે) નથી કહેતું. AmiBroker નું BUY/SELL માપેલું નથી.', src: 'docs/193 §1' },
];

/* ── dates (IST, trading days: weekends + config/market-holidays.json via market-calendar.js, T19; a year with
   no holiday list falls back to weekdays) ─────── */
const CAL = require('./market-calendar.js');
const pad = (n) => String(n).padStart(2, '0');
const isoUtc = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
function istParts(nowMs) {
  const d = new Date(nowMs + IST_MS);
  return { day: isoUtc(d), min: d.getUTCHours() * 60 + d.getUTCMinutes(), dow: d.getUTCDay() };
}
function isWeekend(day) { return [0, 6].includes(new Date(day + 'T00:00:00Z').getUTCDay()); }
/* names kept (tests + _internal); they now step over exchange holidays too */
function nextWeekday(day) { return CAL.nextTradingDay(day); }
function prevWeekday(day) { return CAL.prevTradingDay(day); }
function addWeekdays(day, n) { let d = day; for (let i = 0; i < n; i++) d = nextWeekday(d); return d; }
/** Session being watched: today on a trading day until the 15:30 close, otherwise the next trading day. */
function defaultSession(nowMs) {
  const p = istParts(nowMs);
  return (CAL.isTradingDay(p.day) && p.min < 15 * 60 + 30) ? p.day : nextWeekday(p.day);
}
function marketOpen(nowMs) {
  const p = istParts(nowMs);
  return CAL.isTradingDay(p.day) && p.min >= 9 * 60 + 15 && p.min <= 15 * 60 + 30;
}
/** Results released after hours move the FIRST session after the meeting: prev <= meeting < session. */
function meetingRelation(meetingDate, session) {
  const prev = prevWeekday(session);
  if (meetingDate >= prev && meetingDate < session) return 'after-meeting';
  if (meetingDate === session) return 'meeting-day';
  return null;
}
/** "DD-MM-YYYY HH:MM:SS" (AmiBroker export, IST) -> epoch ms, or null. */
function parseAmiTime(s) {
  const m = /^(\d{2})-(\d{2})-(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s || '').trim());
  if (!m) return null;
  const t = Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)) - IST_MS;
  return Number.isFinite(t) ? t : null;
}

/* ── pure helpers ───────────────────────────────────────────────────────────── */
const num = (ind, k) => (ind && ind[k] && ind[k].v !== null && ind[k].v !== undefined && Number.isFinite(Number(ind[k].v)) ? Number(ind[k].v) : null);
/** IV counts only when both ATM legs had a real two-sided quote. */
function quoted(ind) {
  const a = num(ind, 'atmCeSpreadPct'), b = num(ind, 'atmPeSpreadPct');
  return a !== null && b !== null && a <= STALE_SPREAD_PCT && b <= STALE_SPREAD_PCT;
}
function oiChgPct(ind) {
  // Both legs and both deltas must exist; missing OI is not a measured zero.
  const value = k => {
    const v = ind && ind[k] && ind[k].v;
    if (typeof v !== 'number' && !(typeof v === 'string' && v.trim() !== '')) return null;
    return num(ind, k);
  };
  const ce = value('ceOi'), pe = value('peOi'), ceDelta = value('ceOiChgDay'), peDelta = value('peOiChgDay');
  if ([ce, pe, ceDelta, peDelta].some(v => v === null) || ce < 0 || pe < 0) return null;
  const previousCe = ce - ceDelta, previousPe = pe - peDelta, baseline = previousCe + previousPe;
  if (previousCe < 0 || previousPe < 0 || !Number.isFinite(baseline) || baseline <= 0) return null;
  const percent = 100 * (ceDelta + peDelta) / baseline;
  return Number.isFinite(percent) ? percent : null;
}
const r2 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);

/** bhavcopy/stock-options symbol -> the symbol board-meetings.json files it under. */
function makeBoardSym(mapFile) {
  const map = (mapFile && mapFile.map) || {};
  const parent = (mapFile && mapFile.shareClassParent) || {};
  return function boardSym(sym, date) {
    const s = String(sym || '').toUpperCase();
    const segs = map[s];
    if (Array.isArray(segs) && segs.length) {
      const seg = segs.find((g) => g && (g.until === null || g.until === undefined || g.until > date));
      if (seg && seg.nseSym) return seg.nseSym;
    }
    return parent[s] || s;
  };
}

/* ── incremental JSONL tail: reads only the bytes appended since the last call ─ */
class JsonlTail {
  constructor(file, onRecord, onReset) {
    this.file = file; this.onRecord = onRecord; this.onReset = onReset;
    this.offset = 0; this.rest = Buffer.alloc(0); this.lines = 0; this.bad = 0; this.reads = 0;
  }
  reset() { this.offset = 0; this.rest = Buffer.alloc(0); this.lines = 0; this.bad = 0; if (this.onReset) this.onReset(); }
  _line(s) {
    if (!s || !s.trim()) return;
    let o; try { o = JSON.parse(s); } catch (_) { this.bad++; return; }
    this.lines++; this.onRecord(o);
  }
  sync() {
    let st; try { st = fs.statSync(this.file); } catch (_) { return false; }
    if (st.size < this.offset) this.reset();                 // truncated / replaced
    if (st.size > this.offset) {
      this.reads++;
      const fd = fs.openSync(this.file, 'r');
      try {
        const CH = 4 << 20;
        while (this.offset < st.size) {
          const len = Math.min(CH, st.size - this.offset);
          const chunk = Buffer.alloc(len);
          const got = fs.readSync(fd, chunk, 0, len, this.offset);
          if (got <= 0) break;
          this.offset += got;
          const buf = this.rest.length ? Buffer.concat([this.rest, chunk.subarray(0, got)]) : chunk.subarray(0, got);
          const nl = buf.lastIndexOf(0x0a);
          if (nl < 0) { this.rest = Buffer.from(buf); continue; }
          for (const l of buf.subarray(0, nl).toString('utf8').split('\n')) this._line(l);
          this.rest = Buffer.from(buf.subarray(nl + 1));
        }
      } finally { fs.closeSync(fd); }
    }
    /* A final line without its newline is complete only if it parses: a half-written
       JSON object never balances, so this cannot consume a line still being written. */
    if (this.rest.length) {
      const s = this.rest.toString('utf8');
      let o = null; try { o = JSON.parse(s); } catch (_) { o = null; }
      if (o && typeof o === 'object') { this.lines++; this.onRecord(o); this.rest = Buffer.alloc(0); }
    }
    return true;
  }
}

/** One stock-options day: latest indicators per symbol + the per-sweep series. */
function optionDayState(file) {
  const st = { snap: new Map(), series: new Map(), lastAt: 0, tail: null };
  const clear = () => { st.snap.clear(); st.series.clear(); st.lastAt = 0; };
  st.tail = new JsonlTail(file, (o) => {
    if (!o || !o.ok || !o.ind || !o.symbol) return;
    const at = Number(o.at) || 0, ind = o.ind;
    const prev = st.snap.get(o.symbol);
    if (!prev || at >= prev.at) st.snap.set(o.symbol, { at, ind });
    if (at > st.lastAt) st.lastAt = at;
    const q = quoted(ind);
    const pt = {
      t: at, spot: num(ind, 'spot'), atm: num(ind, 'atmStrike'),
      atmIv: q ? r2(num(ind, 'atmIv')) : null, ivStale: !q,
      ceLtp: num(ind, 'atmCeLtp'), peLtp: num(ind, 'atmPeLtp'),
      ceOi: num(ind, 'ceOi'), peOi: num(ind, 'peOi'),
      ceSpr: num(ind, 'atmCeSpreadPct'), peSpr: num(ind, 'atmPeSpreadPct'),
    };
    if (!st.series.has(o.symbol)) st.series.set(o.symbol, []);
    st.series.get(o.symbol).push(pt);
  }, clear);
  return st;
}

/** One news-panel day: compact items that name at least one symbol. */
function newsDayState(file) {
  const st = { items: [], tail: null };
  st.tail = new JsonlTail(file, (o) => {
    if (!o || o.duplicateOf || !Array.isArray(o.symbols) || !o.symbols.length) return;
    st.items.push({ title: String(o.title || '').slice(0, 300), src: o.srcName || o.src || '', at: Number(o.at) || Number(o.seen) || 0,
      link: typeof o.link === 'string' && /^https?:\/\//i.test(o.link) ? o.link : null, score: Number(o.score) || 0, symbols: o.symbols.map(String) });
  }, () => { st.items.length = 0; });
  return st;
}

/* ── the watcher ────────────────────────────────────────────────────────────── */
function createMoveWatch(opts = {}) {
  const root = opts.root || __dirname;
  const soDir = opts.soDir || path.join(root, 'data', 'stock-options');
  const newsDir = opts.newsDir || path.join(root, 'data', 'news-panel');
  const btDir = opts.btDir || path.join(root, 'bt-data');
  const cacheMs = opts.cacheMs === undefined ? CACHE_MS : opts.cacheMs;
  const amiFetchDefault = opts.amiFetch || null;

  const optionDays = new Map();     // file -> state
  const newsDays = new Map();
  const closeCache = new Map();     // bhav file -> Map(sym -> close)
  let bmCache = null, mapCache = null;
  const buildCache = new Map();     // key -> { t, board, ctx }
  const stats = { builds: 0, cacheHits: 0, amiFetches: 0 };

  function statKey(f) { try { const s = fs.statSync(f); return s.size + ':' + s.mtimeMs; } catch (_) { return null; } }
  function readJson(f) { return require('./safe-write.js').readJsonSync(f, { fallback: null }); }

  function boardMeetings() {
    const f = path.join(btDir, 'board-meetings.json'), k = statKey(f);
    if (!k) return { bySym: new Map(), ok: false };
    if (bmCache && bmCache.k === k) return bmCache;
    const bySym = new Map();
    let rows = [];
    try { rows = readJson(f); } catch (e) { return { bySym, ok: false, error: e.message }; }
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r || !r.sym || !r.meetingDate || r.cancelledAt) continue;      // a cancelled / moved meeting is not a meeting
      const x = { meetingDate: String(r.meetingDate).slice(0, 10), isResults: !!r.isResults, purpose: String(r.purpose || '').slice(0, 160), announcedAt: r.announcedAt || null };
      if (!bySym.has(r.sym)) bySym.set(r.sym, []);
      const list = bySym.get(r.sym);
      const dup = list.find((y) => y.meetingDate === x.meetingDate);
      if (dup) { dup.isResults = dup.isResults || x.isResults; continue; }   // repeated intimations of one meeting
      list.push(x);
    }
    for (const l of bySym.values()) l.sort((a, b) => a.meetingDate.localeCompare(b.meetingDate));
    bmCache = { k, bySym, ok: true };
    return bmCache;
  }
  function symbolMap() {
    const f = path.join(btDir, 'board-meetings-symbol-map.json'), k = statKey(f);
    if (!k) return makeBoardSym(null);
    if (mapCache && mapCache.k === k) return mapCache.fn;
    let m = null; try { m = readJson(f); } catch (_) { m = null; }
    mapCache = { k, fn: makeBoardSym(m) };
    return mapCache.fn;
  }
  /** Previous close: the latest bhavcopy strictly before `day`. */
  function prevCloses(day) {
    const dir = path.join(btDir, 'bhav-equity');
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /^eq-\d{8}\.csv\.gz$/.test(f)); } catch (_) { return { day: null, close: new Map() }; }
    const want = 'eq-' + day.replace(/-/g, '') + '.csv.gz';
    const f = files.filter((x) => x < want).sort().pop();
    if (!f) return { day: null, close: new Map() };
    const fday = `${f.slice(3, 7)}-${f.slice(7, 9)}-${f.slice(9, 11)}`;
    if (closeCache.has(f)) return { day: fday, close: closeCache.get(f) };
    const close = new Map();
    try {
      const txt = zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString('utf8');
      const lines = txt.split(/\r?\n/);
      const hdr = lines[0].split(',');
      const iS = hdr.indexOf('sym'), iC = hdr.indexOf('close');
      for (let i = 1; i < lines.length; i++) {
        const c = lines[i].split(',');
        if (c.length <= Math.max(iS, iC)) continue;
        const v = Number(c[iC]);
        if (c[iS] && Number.isFinite(v) && v > 0) close.set(c[iS], v);
      }
    } catch (_) { return { day: fday, close, error: 'unreadable' }; }
    closeCache.clear(); closeCache.set(f, close);
    return { day: fday, close };
  }
  function optionDay(session) {
    let files = [];
    try { files = fs.readdirSync(soDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)); } catch (_) { files = []; }
    const f = files.filter((x) => x.slice(0, 10) <= session).sort().pop();
    if (!f) return null;
    const file = path.join(soDir, f);
    if (!optionDays.has(file)) {
      for (const k of [...optionDays.keys()]) if (k !== file) optionDays.delete(k);   // keep only the day in use
      optionDays.set(file, optionDayState(file));
    }
    const st = optionDays.get(file);
    st.tail.sync();
    return { day: f.slice(0, 10), file, st };
  }
  function newsFor(days) {
    const out = [];
    const keep = new Set();
    for (const d of days) {
      const file = path.join(newsDir, `${d}.jsonl`);
      if (!fs.existsSync(file)) continue;
      keep.add(file);
      if (!newsDays.has(file)) newsDays.set(file, newsDayState(file));
      const st = newsDays.get(file); st.tail.sync();
      out.push(...st.items);
    }
    for (const k of [...newsDays.keys()]) if (!keep.has(k)) newsDays.delete(k);
    const seen = new Set();
    return out.filter((x) => { const id = x.title + '|' + x.at; if (seen.has(id)) return false; seen.add(id); return true; });
  }
  async function amiRead(amiFetch, nowMs) {
    const fn = amiFetch || amiFetchDefault;
    if (!fn) return { ok: false, error: 'no AmiBroker source configured', bySym: new Map() };
    stats.amiFetches++;
    try {
      const j = await fn();
      if (j && j.meta && j.meta.disabled) return { ok:false, disabled:true, error:j.meta.reason || 'AMIBROKER_TEMPORARILY_DISABLED', count:0, bySym:new Map() };
      const bySym = new Map();
      for (const x of (j && j.rows) || []) {
        if (x.segment && x.segment !== 'stock') continue;
        const s = x.symbol || x.underlying; if (!s) continue;
        const at = parseAmiTime(x.signal_time);
        const row = { side: x.side || null, tf: x.timeframe || null, at: x.signal_time || null, atMs: at,
          ageDays: at === null ? null : r2((nowMs - at) / 86400e3), status: x.status || null,
          entry: x.entry ?? null, stop: x.stop ?? null, target: x.target ?? null };
        if (!bySym.has(s)) bySym.set(s, []);
        bySym.get(s).push(row);
      }
      for (const l of bySym.values()) l.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));
      const upd = j && j.meta && j.meta.updated;
      const updMs = parseAmiTime(upd);
      return { ok: true, updated: upd || null, updatedMs: updMs, ageDays: updMs === null ? null : r2((nowMs - updMs) / 86400e3), count: (j && j.rows || []).length, bySym };
    } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 160), bySym: new Map() }; }
  }
  function amiView(list) {
    if (!list || !list.length) return null;
    const a = list[0];
    return { side: a.side, tf: a.tf, at: a.at, ageDays: a.ageDays, status: a.status, entry: a.entry, stop: a.stop, target: a.target,
      others: list.slice(1, 6).map((x) => ({ side: x.side, tf: x.tf, at: x.at })) };
  }

  async function compute(o) {
    const nowMs = Number.isFinite(o.now) ? o.now : (o.now instanceof Date ? o.now.getTime() : Date.now());
    const ip = istParts(nowMs);
    const session = o.session || defaultSession(nowMs);
    const prev = prevWeekday(session);
    const od = optionDay(session);
    if (!od) return { board: { ok: false, error: 'no stock-options archive on or before ' + session, session, rows: [], upcoming: [], meta: { session } }, ctx: null };
    const { snap } = od.st;
    const fo = [...snap.keys()];
    const foSet = new Set(fo);
    const live = od.day === ip.day && marketOpen(nowMs);

    /* IV percentile over quoted symbols only */
    const ivOf = new Map();
    for (const s of fo) { const ind = snap.get(s).ind; ivOf.set(s, quoted(ind) ? num(ind, 'atmIv') : null); }
    const ivs = [...ivOf.values()].filter((x) => x !== null).sort((a, b) => a - b);
    const ivPct = (x) => {
      if (x === null || !ivs.length) return null;
      let lo = 0, hi = ivs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ivs[m] <= x) lo = m + 1; else hi = m; }
      return Math.round(100 * lo / ivs.length);
    };

    /* results meetings, keyed by the F&O symbol */
    const bm = boardMeetings();
    const boardSym = symbolMap();
    const boardOf = new Map(fo.map((s) => [s, boardSym(s, session)]));
    const meetingsOf = (s) => bm.bySym.get(boardOf.get(s) || s) || [];
    const meet = new Map();
    for (const s of fo) {
      for (const r of meetingsOf(s)) {
        if (!r.isResults) continue;
        const rel = meetingRelation(r.meetingDate, session);
        if (!rel) continue;
        const cur = meet.get(s);
        if (!cur || (cur.when === 'meeting-day' && rel === 'after-meeting')) meet.set(s, { when: rel, date: r.meetingDate, reaction: nextWeekday(r.meetingDate) });
      }
    }

    /* news */
    const newsDaysList = [...new Set([prev, od.day, session, ip.day])].sort();
    const newsItems = newsFor(newsDaysList);
    const newsBy = new Map();
    for (const it of newsItems) for (const s of it.symbols) if (foSet.has(s)) { if (!newsBy.has(s)) newsBy.set(s, []); newsBy.get(s).push(it); }

    const ami = await amiRead(o.amiFetch, nowMs);
    const pc = prevCloses(od.day);

    const all = new Map();
    for (const s of fo) {
      const { ind, at } = snap.get(s);
      const iv = ivOf.get(s), p = ivPct(iv), oc = oiChgPct(ind), m = meet.get(s);
      let score = 0; const why = [], tags = [];
      if (m && m.when === 'after-meeting') { score += 5; why.push(`results ${m.date} -> reaction session`); tags.push({ k: 'after-meeting', date: m.date }); }
      if (m && m.when === 'meeting-day') { score += 3; why.push('results meeting today'); tags.push({ k: 'meeting-day', date: m.date }); }
      if (p !== null && p >= 90) { score += 2; why.push(`IV ${r2(iv)} (top 10%)`); tags.push({ k: 'iv90', v: r2(iv) }); }
      else if (p !== null && p >= 75) { score += 1; why.push(`IV ${r2(iv)} (top 25%)`); tags.push({ k: 'iv75', v: r2(iv) }); }
      if (oc !== null && oc >= 10) { score += 1; why.push(`option OI +${oc.toFixed(0)}%`); tags.push({ k: 'oi', v: Math.round(oc) }); }
      const n = (newsBy.get(s) || []).slice().sort((x, y) => (y.score - x.score) || (y.at - x.at));
      const spot = num(ind, 'spot'), close = pc.close.get(s);
      all.set(s, {
        sym: s, score, why, tags, at,
        spot, prevClose: close ?? null, chgPct: spot !== null && close ? r2(100 * (spot - close) / close) : null,
        atm: num(ind, 'atmStrike'), ce: num(ind, 'atmCeLtp'), pe: num(ind, 'atmPeLtp'),
        spreadCe: num(ind, 'atmCeSpreadPct'), spreadPe: num(ind, 'atmPeSpreadPct'),
        iv: r2(iv), ivStale: iv === null && num(ind, 'atmIv') !== null, ivPct: p, oiChgPct: r2(oc),
        expiry: ind.expiry ? ind.expiry.v : null,
        news: n.length, newsTop: n.slice(0, 3).map((x) => ({ title: x.title, src: x.src, at: x.at, link: x.link })),
        ami: amiView(ami.bySym.get(s)),
        meeting: m || null,
        /* the spot of every sweep today, oldest first — the row's sparkline */
        spark: (od.st.series.get(s) || []).slice().sort((x, y) => x.t - y.t).map((x) => x.spot).filter((x) => x !== null).slice(-60),
      });
    }
    const limit = Number.isFinite(o.limit) ? o.limit : DEFAULT_LIMIT;
    const rows = [...all.values()].filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || (b.ivPct || 0) - (a.ivPct || 0) || a.sym.localeCompare(b.sym));

    /* announced results whose reaction session is still ahead (incl. today's) */
    const horizon = addWeekdays(session, UPCOMING_SESSIONS);
    const upcoming = [];
    for (const s of fo) {
      for (const r of meetingsOf(s)) {
        if (!r.isResults || r.meetingDate > horizon) continue;
        const reaction = nextWeekday(r.meetingDate);
        if (reaction < session) continue;
        upcoming.push({ sym: s, meetingDate: r.meetingDate, reaction, weekend: isWeekend(r.meetingDate), ivPct: ivPct(ivOf.get(s)), score: all.get(s).score });
      }
    }
    upcoming.sort((a, b) => a.meetingDate.localeCompare(b.meetingDate) || a.sym.localeCompare(b.sym));

    const board = {
      ok: true, session, prevSession: prev, horizon,
      rows: rows.slice(0, limit), candidates: rows.length, upcoming,
      meta: {
        session, now: nowMs, istDay: ip.day, marketOpen: marketOpen(nowMs), live,
        optionSnapshotDay: od.day, snapshotAt: od.st.lastAt || null, symbols: fo.length, ivQuoted: ivs.length,
        ivStaleExcluded: fo.length - ivs.length - fo.filter((s) => num(snap.get(s).ind, 'atmIv') === null).length,
        archiveLines: od.st.tail.lines, archiveBadLines: od.st.tail.bad,
        prevCloseDay: pc.day, meetings: meet.size, boardMeetingsOk: bm.ok !== false,
        newsDays: newsDaysList,
        ami: { ok: ami.ok, disabled:ami.disabled === true, updated: ami.updated || null, ageDays: ami.ageDays ?? null, count: ami.count || 0, error: ami.error || null },
        staleSpreadPct: STALE_SPREAD_PCT, cacheMs,
      },
      facts: FACTS,
    };
    return { board, ctx: { od, all, newsBy, ami, meetingsOf, session } };
  }

  async function run(o = {}) {
    const key = [o.session || '', o.limit || '', o.now ? 'fixed' : ''].join('|');
    const c = buildCache.get(key);
    if (c && cacheMs > 0 && Date.now() - c.t < cacheMs) { stats.cacheHits++; return c; }
    stats.builds++;
    const r = await compute(o);
    const entry = { t: Date.now(), board: r.board, ctx: r.ctx };
    buildCache.clear(); buildCache.set(key, entry);
    return entry;
  }

  async function build(o = {}) {
    const e = await run(o);
    return { ...e.board, meta: { ...e.board.meta, cachedAgeMs: Date.now() - e.t } };
  }

  async function detail(sym, o = {}) {
    const s = String(sym || '').trim().toUpperCase();
    const e = await run(o);
    if (!e.ctx) return { ok: false, error: e.board.error || 'no data', sym: s };
    const { od, all, newsBy, ami, meetingsOf, session } = e.ctx;
    const row = all.get(s);
    if (!row) return { ok: false, error: `${s} is not in the stock-options archive of ${od.day}`, sym: s };
    od.st.tail.sync();                               // the series is read fresh: cheap, only new bytes
    const series = (od.st.series.get(s) || []).slice().sort((a, b) => a.t - b.t)
      .filter((p, i, arr) => i === 0 || p.t !== arr[i - 1].t);
    const ms = meetingsOf(s);
    const past = ms.filter((r) => r.meetingDate < session).slice(-4);
    const ahead = ms.filter((r) => r.meetingDate >= session);
    const news = (newsBy.get(s) || []).slice().sort((a, b) => b.at - a.at).slice(0, 10)
      .map((x) => ({ title: x.title, src: x.src, at: x.at, link: x.link }));
    const amiRows = ami.bySym.get(s) || [];
    return {
      ok: true, sym: s, session, optionSnapshotDay: od.day, row,
      series, news,
      ami: amiView(amiRows), amiAll: amiRows.slice(0, 10).map((x) => ({ side: x.side, tf: x.tf, at: x.at, ageDays: x.ageDays, status: x.status })),
      amiExport: { ok: ami.ok, updated: ami.updated || null, ageDays: ami.ageDays ?? null, error: ami.error || null },
      meetings: [...past.map((r) => ({ ...r, when: 'past', reaction: nextWeekday(r.meetingDate) })),
        ...ahead.map((r) => ({ ...r, when: 'upcoming', reaction: nextWeekday(r.meetingDate) }))],
      facts: FACTS,
      note: { gu: 'ચાલ આવવાની શક્યતા — દિશા નહીં; 12 વર્ષમાં આવા સ્ટોકમાં CE+PE ખરીદવાથી સરેરાશ નુકસાન (docs/193)', en: 'Chance of a move, not its direction; buying CE+PE on such stocks lost on average over 12 years (docs/193).' },
    };
  }

  return { build, detail, stats, _optionDays: optionDays };
}

/* default instances, one per root, so the server and the CLI share the caches */
const _instances = new Map();
function instance(o = {}) {
  const k = [o.root || __dirname, o.soDir || '', o.newsDir || '', o.btDir || ''].join('|');
  if (!_instances.has(k)) _instances.set(k, createMoveWatch(o));
  return _instances.get(k);
}
function build(o = {}) { return instance(o).build(o); }
function detail(sym, o = {}) { return instance(o).detail(sym, o); }

module.exports = {
  build, detail, createMoveWatch, FACTS, STALE_SPREAD_PCT,
  _internal: { defaultSession, marketOpen, meetingRelation, nextWeekday, prevWeekday, addWeekdays, parseAmiTime, quoted, oiChgPct, makeBoardSym, JsonlTail, istParts },
};
