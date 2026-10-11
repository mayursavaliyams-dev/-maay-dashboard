'use strict';
/**
 * reels.js — short-video SCRIPTS (text only) built from data the bot already stores (docs/225-REEL-SCRIPTS.md).
 *
 * A reel = a 30-60 s script: scenes [{ t, dur, onScreenText, voiceover, dataRef }] in Gujarati or English.
 * Nothing is rendered here (no video, no audio, no image) and nothing is fetched from outside.
 *
 * TYPES
 *   day-recap        (P0) breadth + biggest moves from the open + option ladder + news count + results next session
 *   honest-fact      (P0) one measured finding, numbers quoted EXACTLY from a doc or a stored result file
 *                         facts: buy-at-low (docs/105) · phase4 (docs/218) · big-multiplier (data/research) · results-move (docs/193)
 *   stock-spotlight  (P1) one symbol on one recorded day
 *   results-tomorrow (P1) results board meetings filed with NSE for the next session
 *
 * TRACEABILITY  every number a scene says comes from a dataRef field:
 *   { src, path, agg?, value }  value = resolve(the source object, path) — computed FROM the source, never typed in
 *   { src, quote }              a doc line that must exist verbatim in that doc (checked at build time; missing → scene dropped)
 *   { src, calc:'nextSession', from, value }   the next NSE session after `from` (weekends + config/market-holidays.json)
 * test/reels.test.js re-reads each source independently and checks every numeric token of the text against the fields.
 *
 * CONTENT RULES (SEBI / honesty) — enforced in code, fail closed:
 *   - no buy/sell call, no target, no "guaranteed", no promise of returns: every rendered scene is screened against
 *     BANNED; a hit drops the scene (it is never reworded silently) and is reported in `omitted`
 *   - a probability is said only with its sample size n in the same scene (kind 'probability' needs a role:'n' field
 *     whose number is in the text, else the scene is dropped)
 *   - missing data → the scene is omitted and listed, never invented
 *   - unverified buzz is never a source: any src naming 'buzz' throws
 *   - every script ends with DISCLAIMER
 *
 * VISUAL (T34)  day-recap movers-up / movers-down scenes carry visual = { kind:'barRace', title, unit:'%', source, asOf,
 *   frames:[{ label:day, src, stored, items:[{ label:SYMBOL, value:number|null }] }] } — the day's top 6 over the last
 *   5 NSE sessions from the same oi-panel end-of-day files; every non-null value is a dataRef field (role 'visual').
 *
 * READ ONLY. No broker call, no order code, writes nothing. Paper / research context only.
 */
const fs = require('fs');
const path = require('path');
const { dataPath } = require('./data-paths.js');

const ROOT = __dirname;
const DISCLAIMER = 'માહિતી માટે છે, રોકાણ સલાહ નથી. / For information only, not investment advice.';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const SYM_RE = /^[A-Z0-9&_-]{1,30}$/;
const LANGS = ['gu', 'en'];
const MIN_SEC = 30;
const MAX_SEC = 60;
const WORDS_PER_SEC = { en: 2.6, gu: 2.2 };
const RACE_N = 6;                 // T34: symbols in a movers bar race
const RACE_SESSIONS = 5;          // T34: sessions (frames) in a movers bar race, ending at the recap day

/* ── banned phrases (case-insensitive). English uses word boundaries; Gujarati / Hinglish are plain substrings ── */
const BANNED_EN = ['buy now', 'sell now', 'must buy', 'should buy', 'buy today', 'sell today', 'target', 'targets',
  'target price', 'guaranteed', 'guarantee', 'multibagger', 'multi-bagger', 'sure-shot', 'sure shot', 'sureshot',
  'jackpot', 'risk-free', 'risk free', 'double your money', 'easy money', "can't lose", 'cannot lose', 'will go up',
  'will rise', 'will fall', 'will crash', 'best stock to buy', 'tip', 'tips', 'stock tip', 'rocket', 'to the moon',
  'assured return', 'assured returns', 'fixed return', 'profit guaranteed', 'zero risk', 'no risk', '100% profit'];
const BANNED_OTHER = ['ખરીદો', 'ખરીદી લો', 'વેચો', 'વેચી દો', 'ટાર્ગેટ', 'ગેરંટી', 'ગેરન્ટી', 'પાક્કો', 'પાકો નફો',
  'ચોક્કસ નફો', 'મલ્ટીબેગર', 'શ્યોર શોટ', 'જેકપોટ', 'ટિપ'];
/* Hinglish: lower-case whole words only, so an upper-case ticker (PAKKA is an NSE symbol) never matches */
const BANNED_HINGLISH = ['kharido', 'kharid lo', 'becho', 'pakka', 'pakki kamai', 'jaldi kharido'];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const BANNED_RE = BANNED_EN.map((w) => ({ w, re: new RegExp(`(^|[^a-z0-9])${esc(w)}($|[^a-z0-9])`, 'i') }))
  .concat(BANNED_OTHER.map((w) => ({ w, re: new RegExp(esc(w), 'i') })))
  .concat(BANNED_HINGLISH.map((w) => ({ w, re: new RegExp(`(^|[^A-Za-z0-9])${esc(w)}($|[^A-Za-z0-9])`) })));
/** Banned phrases found in a text ([] = clean). */
function screen(text) {
  const t = String(text || '');
  return BANNED_RE.filter((b) => b.re.test(t)).map((b) => b.w);
}

/* ── path resolver: a.b · [3] · [k=v,k2=v2] (first match) · [?k=v] (all matches) · [*] (all) ─────────────── */
function parsePath(p) {
  const segs = [];
  const re = /\[([^\]]*)\]|([^.[\]]+)/g;
  let m;
  while ((m = re.exec(String(p)))) segs.push(m[1] !== undefined ? { br: m[1] } : { key: m[2] });
  return segs;
}
const condsOf = (s) => s.split(',').map((c) => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)]; });
const matches = (el, cs) => el && typeof el === 'object' && cs.every(([k, v]) => String(el[k]) === v);
function walk(cur, segs, i) {
  if (i >= segs.length) return cur;
  if (cur === null || cur === undefined) return undefined;
  const s = segs[i];
  if (s.key !== undefined) return typeof cur === 'object' ? walk(cur[s.key], segs, i + 1) : undefined;
  const b = s.br;
  if (/^\d+$/.test(b)) return Array.isArray(cur) ? walk(cur[Number(b)], segs, i + 1) : undefined;
  if (!Array.isArray(cur)) return undefined;
  if (b === '*') return cur.map((el) => walk(el, segs, i + 1));
  if (b[0] === '?') { const cs = condsOf(b.slice(1)); return cur.filter((el) => matches(el, cs)).map((el) => walk(el, segs, i + 1)); }
  const cs = condsOf(b);
  return walk(cur.find((el) => matches(el, cs)), segs, i + 1);
}
function aggregate(v, agg) {
  if (!Array.isArray(v)) return undefined;
  const nums = v.filter((x) => typeof x === 'number' && Number.isFinite(x));
  switch (agg) {
    case 'count': return v.length;
    case 'countUnique': return new Set(v.filter((x) => x !== null && x !== undefined)).size;
    case 'countPos': return nums.filter((x) => x > 0).length;
    case 'countNeg': return nums.filter((x) => x < 0).length;
    default: return undefined;
  }
}
/** The value a { path, agg? } field names inside a source object. */
function resolveField(obj, f) {
  const v = walk(obj, parsePath(f.path), 0);
  return f.agg ? aggregate(v, f.agg) : v;
}

/* ── numbers in text: every numeric token, commas inside numbers removed, sign ignored ─────────────────── */
function numTokens(text) {
  const t = String(text === null || text === undefined ? '' : text).replace(/(\d),(?=\d)/g, '$1');
  return (t.match(/\d+(?:\.\d+)?/g) || []).map(Number);
}

/* ── formatting (ASCII digits in both languages, so the same token is in the source) ────────────────────── */
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
function fmt(v) {
  if (!isNum(v)) return String(v);
  if (Number.isInteger(v) && Math.abs(v) >= 1000) return v.toLocaleString('en-US');
  return String(v);
}
const signed = (v) => (isNum(v) && v > 0 ? '+' : '') + fmt(v) + '%';

/* ── dates / sessions ───────────────────────────────────────────────────────────────────────────────── */
const IST = 5.5 * 3600e3;
const ymdIst = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
function addDays(day, n) { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function isSession(day, hol) { const w = new Date(day + 'T00:00:00Z').getUTCDay(); return w !== 0 && w !== 6 && !hol.has(day); }
function nextSession(day, hol) { let d = addDays(day, 1); for (let i = 0; i < 30 && !isSession(d, hol); i++) d = addDays(d, 1); return d; }
function loadHolidays(file) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return new Set((j.holidays || []).map((h) => (typeof h === 'string' ? h : h && h.date)).filter(Boolean)); }
  catch (_) { return new Set(); }
}

/* ── doc facts: the numbers are typed here, and each one sits in a quote the build checks against the doc ── */
const DOC = {
  buyLow: 'docs/105-BUY-LOW-BASE-RATE.md',
  phase4: 'docs/218-PHASE4-REAL-PREMIUM-BACKTEST.md',
  premove: 'docs/193-PRE-MOVE-DETECTION-RESULTS.md',
  stockHl: 'docs/217-STOCK-HIGH-LOW.md',
};
const Q = {
  lowN: '495,223 near-ATM NIFTY option contract-days, 2014-09 → 2026-09',
  lowMean: 'Mean position: 0.423',
  lowBucket: '**0.0 – 0.1 (at its low)** | **20.7%**',
  lowExpiry: '| **0 (expiry)** | 18,394 | **0.232** | **+460.7%** | **56.6%** |',
  lowLive: "Nobody can buy at the day's low in real time.",
  lowCeiling: 'Every number above is therefore a **ceiling**',
  p4Window: 'Results — out of sample only (2026-04-10 → 2026-10-09), ₹25,000 per trade, after costs',
  p4F2: '| F2 2X candidate | 34,585 | 35.6 (35.1-36.1) | −0.34 | −2,166 | 0.55 |',
  p4F5: '| F5 writers covering | 3,982 | 31.6 (30.1-33.0) | −0.31 | −1,968 | 0.44 |',
  p4Bar: '**PAPER ON** = OOS PF after costs ≥ 1.3',
  p4None: '**No family passes.',
  pmN: '2014-09 → 2026-10 | 102,299 meetings, 8,864 F&O results meetings',
  pmE1: 'E1 = |r(t+1) − market median| ≥ 5%',
  pmLift: '| sensitivity, t+1 = first session after the meeting | **11.49** |',
  pmStraddle: 'the ATM straddle bought the evening before the reaction day loses −2.75% gross',
  pmDetect: 'Detection is real; profit from detection is not',
  hl2x: 'contracts whose high ÷ low reached 2×',
};
const FACTS = {
  'buy-at-low': { en: 'Buying an option at its day low — what NIFTY history says', gu: 'દિવસના લો પર ઓપ્શન ખરીદવું — NIFTY નો ઇતિહાસ શું કહે છે', src: DOC.buyLow },
  phase4: { en: 'Our own signals on real option premiums (Phase 4)', gu: 'અમારા સિગ્નલ સાચા ઓપ્શન ભાવ પર (Phase 4)', src: DOC.phase4 },
  'big-multiplier': { en: 'Stock options that went 5x', gu: '5 ગણા થયેલા સ્ટોક ઓપ્શન', src: 'data/research/big-multiplier.json' },
  'results-move': { en: 'Does a results meeting move a stock?', gu: 'રિઝલ્ટ મીટિંગથી સ્ટોક ચાલે છે?', src: DOC.premove },
};
const TYPES = {
  'day-recap': { phase: 'P0', params: ['day', 'lang'], en: 'Day recap', gu: 'દિવસનો સારાંશ' },
  'honest-fact': { phase: 'P0', params: ['fact', 'lang'], en: 'Honest fact', gu: 'સાચી હકીકત' },
  'stock-spotlight': { phase: 'P1', params: ['sym', 'day', 'lang'], en: 'Stock spotlight', gu: 'સ્ટોક સ્પોટલાઇટ' },
  'results-tomorrow': { phase: 'P1', params: ['day', 'lang'], en: 'Results tomorrow', gu: 'આવતીકાલના રિઝલ્ટ' },
};

/* ── the engine ─────────────────────────────────────────────────────────────────────────────────────── */
class Reels {
  constructor(deps = {}) {
    this.root = deps.root || ROOT;
    this.newsDir = deps.newsDir || dataPath('news-report', 'NEWS_REPORT_DIR');
    this.oiPanelDir = deps.oiPanelDir || dataPath('oi-panel', 'OI_PANEL_DIR');
    this.bigMultFile = deps.bigMultFile || dataPath(path.join('research', 'big-multiplier.json'), 'BIG_MULTIPLIER_FILE');
    this.universeFile = deps.universeFile || dataPath('stock-universe.json', 'STOCK_UNIVERSE_FILE');
    this.boardFile = deps.boardFile || path.join(this.root, 'bt-data', 'board-meetings.json');
    this.holidayFile = deps.holidayFile || path.join(this.root, 'config', 'market-holidays.json');
    this.docsRoot = deps.docsRoot || this.root;
    this.hlDeps = deps.hlDeps || {};
    this._hl = deps.stockHL || null;
    this.now = deps.now || Date.now;
    this._json = new Map();                    // abs path → { key, obj }
  }

  /* repo-relative display path when inside the repo, else absolute (tests use temp dirs) */
  rel(p) {
    const r = path.relative(this.root, p);
    return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep).join('/') : p;
  }
  readJson(abs) {
    let st;
    try { st = fs.statSync(abs); } catch (_) { return null; }
    const key = st.mtimeMs + ':' + st.size;
    const c = this._json.get(abs);
    if (c && c.key === key) return c.obj;
    try { const obj = JSON.parse(fs.readFileSync(abs, 'utf8')); this._json.set(abs, { key, obj }); return obj; }
    catch (_) { return null; }
  }
  readDoc(relDoc) { try { return fs.readFileSync(path.join(this.docsRoot, relDoc), 'utf8'); } catch (_) { return null; } }
  holidays() { return loadHolidays(this.holidayFile); }
  stockHL() {
    if (!this._hl) { const { StockHL } = require('./stock-hl.js'); this._hl = new StockHL(this.hlDeps); }
    return this._hl;
  }

  /* sources ---------------------------------------------------------------------------------------------- */
  hlDays() { try { return this.stockHL().days(); } catch (_) { return []; } }
  hlSource(day) {
    let out = null;
    try { out = this.stockHL().build(day, { view: 'stocks' }); } catch (_) { out = null; }
    if (!out || !out.ok) return null;
    return { src: `api:/api/stock-hl?day=${day}&view=stocks`, api: `/api/stock-hl?day=${day}&view=stocks`, file: out.source || null, obj: out };
  }
  newsDays() {
    try { return fs.readdirSync(this.newsDir).map((f) => (/^(\d{4}-\d{2}-\d{2})\.json$/.exec(f) || [])[1]).filter(Boolean).sort().reverse(); }
    catch (_) { return []; }
  }
  /** The stored daily news report whose window covers the session of `day` (09:15-15:30 IST); null if none. */
  newsSourceFor(day) {
    const open = Date.parse(day + 'T09:15:00+05:30'), close = Date.parse(day + 'T15:30:00+05:30');
    for (let i = 0; i <= 4; i++) {
      const d = addDays(day, i);
      const abs = path.join(this.newsDir, d + '.json');
      const obj = this.readJson(abs);
      if (!obj || !obj.window) continue;
      const from = Date.parse(obj.window.from), to = Date.parse(obj.window.to);
      if (from <= open && to >= close) return { src: this.rel(abs), api: `/api/news-report?day=${d}`, obj };
    }
    return null;
  }
  /** data/oi-panel/eod-<day>.json — per F&O stock, the near-month FUTURE close vs its previous close (oi-panel.js loadEod). */
  eodSource(day) {
    const abs = path.join(this.oiPanelDir, `eod-${day}.json`);
    const obj = this.readJson(abs);
    return obj && obj.day === day && Array.isArray(obj.rows) ? { src: this.rel(abs), api: '/api/oi-panel', obj } : null;
  }
  eodDays() {
    try { return fs.readdirSync(this.oiPanelDir).map((f) => (/^eod-(\d{4}-\d{2}-\d{2})\.json$/.exec(f) || [])[1]).filter(Boolean).sort().reverse(); }
    catch (_) { return []; }
  }
  boardSource() {
    const obj = this.readJson(this.boardFile);
    return Array.isArray(obj) ? { src: this.rel(this.boardFile), api: null, obj } : null;
  }
  universeSource() {
    const obj = this.readJson(this.universeFile);
    return obj && Array.isArray(obj.stocks) ? { src: this.rel(this.universeFile), api: null, obj } : null;
  }
  bigMultSource() {
    const obj = this.readJson(this.bigMultFile);
    return obj && obj.all ? { src: this.rel(this.bigMultFile), api: null, obj } : null;
  }

  /* field builders --------------------------------------------------------------------------------------- */
  F(S, p, extra = {}) {
    if (/buzz/i.test(S.src)) throw new Error('reels: unverified buzz is never a source (' + S.src + ')');
    const f = { src: S.src, path: p, ...extra };
    f.value = resolveField(S.obj, f);
    return f;
  }
  /** A doc quote; null when the doc is missing or the quote is not in it (the scene is then dropped). */
  QF(doc, quote, extra = {}) {
    const txt = this.readDoc(doc);
    if (txt === null || !txt.includes(quote)) return null;
    return { src: doc, quote, ...extra };
  }

  /* scene helpers ---------------------------------------------------------------------------------------- */
  static scene(id, kind, fields, en, gu, opt = {}) {
    return { id, kind, fields, en, gu, optional: !!opt.optional, drop: opt.drop || 0 };
  }
  disclaimerScene() {
    return Reels.scene('disclaimer', 'disclaimer', [], { on: DISCLAIMER, vo: DISCLAIMER }, { on: DISCLAIMER, vo: DISCLAIMER });
  }
  /** A scene whose quote fields failed is reported, not built. */
  quoted(omitted, id, fields, make) {
    if (fields.some((f) => f === null)) { omitted.push({ id, reason: 'quote not found in its doc — numbers not said' }); return null; }
    return make(fields);
  }

  /* results board meetings for one date, F&O names among them --------------------------------------------- */
  resultsOn(date, omitted) {
    const B = this.boardSource();
    if (!B) { omitted.push({ id: 'results', reason: 'board-meetings calendar not stored' }); return null; }
    const countF = this.F(B, `[?isResults=true,meetingDate=${date}].sym`, { agg: 'countUnique' });
    const syms = [...new Set(B.obj.filter((r) => r && r.isResults && r.meetingDate === date).map((r) => r.sym))].sort();
    const U = this.universeSource();
    const fno = [];
    const fields = [countF];
    if (U) {
      for (const s of syms) {
        const f = this.F(U, `stocks[s=${s},e=NSE].f`);
        if (f.value === 1) { fno.push(s); fields.push(this.F(B, `[sym=${s},isResults=true,meetingDate=${date}].sym`), f); }
      }
    }
    return { count: countF.value, syms, fno, fnoKnown: !!U, fields };
  }

  /* ── P0 day recap ── */
  dayRecap(day) {
    const omitted = [], scenes = [];
    const E = this.eodSource(day);
    const H = this.hlSource(day);
    const N = this.newsSourceFor(day);
    if (!E && !H && !N) return { ok: false, error: `nothing stored for ${day} (no oi-panel end-of-day file, no Blast Watch recording, no news report covering it)`, omitted };
    if (!E) omitted.push({ id: 'breadth', reason: `no oi-panel end-of-day file (NSE F&O bhavcopy) for ${day}` }, { id: 'movers-up', reason: 'same' }, { id: 'movers-down', reason: 'same' });
    if (!H) omitted.push({ id: 'ladder', reason: `no Blast Watch minute recording for ${day}` });

    const dayF = E ? this.F(E, 'day') : H ? this.F(H, 'day') : this.F(N, 'day');
    scenes.push(Reels.scene('hook', 'context', [dayF],
      { on: `Market day ${dayF.value}`, vo: `Market day ${dayF.value}. What the bot's own records show — no opinion, only stored numbers.` },
      { on: `બજાર દિવસ ${dayF.value}`, vo: `${dayF.value} નો બજાર દિવસ. બોટના પોતાના રેકોર્ડ શું બતાવે છે — કોઈ મત નહીં, ફક્ત સાચવેલા આંકડા.` }));

    if (E) {
      /* official: NSE F&O bhavcopy, each stock's near-month FUTURE close vs its previous close (oi-panel.js eodFromBhav) */
      const nF = this.F(E, 'rows[*].symbol', { agg: 'countUnique' });
      const upF = this.F(E, 'rows[*].priceChg', { agg: 'countPos' });
      const dnF = this.F(E, 'rows[*].priceChg', { agg: 'countNeg' });
      if (isNum(nF.value) && nF.value > 0) {
        scenes.push(Reels.scene('breadth', 'measurement', [nF, upF, dnF],
          { on: `${upF.value} up · ${dnF.value} down — of ${nF.value} F&O stocks`,
            vo: `Of ${nF.value} F&O stocks, ${upF.value} closed higher than the day before and ${dnF.value} lower — measured on each stock's near-month future, from the NSE bhavcopy.` },
          { on: `${nF.value} F&O સ્ટોકમાંથી ${upF.value} ઉપર · ${dnF.value} નીચે`,
            vo: `${nF.value} F&O સ્ટોકમાંથી ${upF.value} આગલા દિવસ કરતાં ઉપર અને ${dnF.value} નીચે બંધ રહ્યા — દરેક સ્ટોકના નજીકના ફ્યુચર પર, NSE ભાવપત્રક પરથી.` }));
      } else omitted.push({ id: 'breadth', reason: 'the end-of-day file has no stock rows' });

      const moved = E.obj.rows.filter((r) => r && typeof r.symbol === 'string' && isNum(r.priceChg));
      const ups = moved.filter((r) => r.priceChg > 0).sort((a, b) => b.priceChg - a.priceChg || a.symbol.localeCompare(b.symbol)).slice(0, 3);
      const dns = moved.filter((r) => r.priceChg < 0).sort((a, b) => a.priceChg - b.priceChg || a.symbol.localeCompare(b.symbol)).slice(0, 3);
      const moverScene = (id, list, enHead, guHead, race) => {
        if (!list.length) { omitted.push({ id, reason: 'no stock closed that way' }); return; }
        const chFs = list.map((r) => this.F(E, `rows[symbol=${r.symbol}].priceChg`));
        const symFs = list.map((r) => this.F(E, `rows[symbol=${r.symbol}].symbol`));
        const items = list.map((r, i) => `${r.symbol} ${signed(chFs[i].value)}`).join(', ');
        const V = this.barRace(day, race.list, race.en, race.gu);
        const sc = Reels.scene(id, 'measurement', [...chFs, ...symFs, ...V.fields],
          { on: `${enHead}: ${items}`, vo: `${enHead}: ${items}. This already happened — it says nothing about what comes next.` },
          { on: `${guHead}: ${items}`, vo: `${guHead}: ${items}. આ થઈ ગયેલી વાત છે — આગળ શું થશે તે નથી કહેતી.` }, { optional: true, drop: 3 });
        sc.visual = V.visual;
        scenes.push(sc);
      };
      /* the bar race (T34) follows the day's top RACE_N risers / fallers back over the last RACE_SESSIONS sessions */
      const up6 = moved.filter((r) => r.priceChg > 0).sort((a, b) => b.priceChg - a.priceChg || a.symbol.localeCompare(b.symbol)).slice(0, RACE_N);
      const dn6 = moved.filter((r) => r.priceChg < 0).sort((a, b) => a.priceChg - b.priceChg || a.symbol.localeCompare(b.symbol)).slice(0, RACE_N);
      moverScene('movers-up', ups, 'Biggest rises', 'સૌથી વધુ વધારો',
        { list: up6, en: `Day change of the ${up6.length} biggest risers on ${day}, session by session`, gu: `${day} ના સૌથી વધુ વધેલા ${up6.length} સ્ટોકનો દૈનિક ફેરફાર, સત્ર પ્રમાણે` });
      moverScene('movers-down', dns, 'Biggest falls', 'સૌથી વધુ ઘટાડો',
        { list: dn6, en: `Day change of the ${dn6.length} biggest fallers on ${day}, session by session`, gu: `${day} ના સૌથી વધુ ઘટેલા ${dn6.length} સ્ટોકનો દૈનિક ફેરફાર, સત્ર પ્રમાણે` });
    }

    if (H) {
      const cF = this.F(H, 'counts.all.contracts'), xF = this.F(H, 'counts.all.x2'), lfF = this.F(H, 'counts.all.x2LowFirst');
      if ([cF, xF, lfF].every((f) => isNum(f.value)) && cF.value > 0) {
        const q = this.QF(DOC.stockHl, Q.hl2x);
        const s = this.quoted(omitted, 'ladder', [q], () => Reels.scene('ladder', 'measurement', [cF, xF, lfF, q],
          { on: `${xF.value} of ${fmt(cF.value)} option contracts: day high ≥ 2× day low`,
            vo: `On the option ladder, ${xF.value} of ${fmt(cF.value)} contracts had a day high at least 2× their day low; in ${lfF.value} of them the low came first. That is hindsight — the low is only known after the day ends.` },
          { on: `${fmt(cF.value)} માંથી ${xF.value} ઓપ્શન કોન્ટ્રાક્ટ: હાઈ ≥ લો ના 2 ગણા`,
            vo: `ઓપ્શન લેડર પર ${fmt(cF.value)} કોન્ટ્રાક્ટમાંથી ${xF.value} નો દિવસનો હાઈ તેના લો કરતાં 2 ગણો કે વધુ રહ્યો; તેમાંથી ${lfF.value} માં લો પહેલાં આવ્યો. આ પાછળથી જોયેલી વાત છે — લો તો દિવસ પૂરો થાય પછી જ ખબર પડે.` },
          { optional: true, drop: 2 }));
        if (s) scenes.push(s);
      } else omitted.push({ id: 'ladder', reason: 'contract counts missing in the recording' });
    }

    if (N) {
      const ndF = this.F(N, 'day'), nsF = this.F(N, 'counts.stocks');
      const top = (N.obj.rows || []).filter((r) => r && r.symbol && isNum(r.count)).sort((a, b) => b.count - a.count || a.symbol.localeCompare(b.symbol)).slice(0, 2);
      if (isNum(nsF.value) && top.length) {
        const tf = top.map((r) => this.F(N, `rows[symbol=${r.symbol}].count`));
        const symFs = top.map((r) => this.F(N, `rows[symbol=${r.symbol}].symbol`));
        const items = top.map((r, i) => `${r.symbol} (${tf[i].value})`).join(', ');
        scenes.push(Reels.scene('news', 'context', [ndF, nsF, ...tf, ...symFs],
          { on: `News report ${ndF.value}: ${nsF.value} stocks named`,
            vo: `The bot's news report for ${ndF.value} named ${nsF.value} stocks. Most items: ${items}. Being in the news is not a signal.` },
          { on: `${ndF.value} નો સમાચાર રિપોર્ટ: ${nsF.value} સ્ટોકના નામ`,
            vo: `બોટના ${ndF.value} ના સમાચાર રિપોર્ટમાં ${nsF.value} સ્ટોકના નામ આવ્યા. સૌથી વધુ સમાચાર: ${items}. સમાચારમાં નામ આવવું એ કોઈ સંકેત નથી.` },
          { optional: true, drop: 1 }));
      } else omitted.push({ id: 'news', reason: 'news report has no stock rows' });
    } else omitted.push({ id: 'news', reason: `no stored news report covers the ${day} session` });

    const next = nextSession(day, this.holidays());
    const R = this.resultsOn(next, omitted);
    if (R) scenes.push(this.resultsListScene(day, next, R, { optional: true, drop: 4 }));

    scenes.push(this.disclaimerScene());
    return { ok: true, scenes, omitted, day };
  }

  /**
   * T34 bar race for a movers scene: the day's change (oi-panel end-of-day priceChg — the SAME source as the scene's
   * own numbers) of each listed symbol over the last RACE_SESSIONS NSE sessions ending at `day` (weekends +
   * config/market-holidays.json). A session with no stored file, or a symbol absent from that file / without a
   * numeric priceChg, is null — never carried forward, never interpolated. Every non-null value is a dataRef field
   * { src, path, value, role:'visual', frame }; each frame names its file in `src` (null when not stored).
   */
  barRace(day, list, titleEn, titleGu) {
    const hol = this.holidays();
    const sessions = [day];
    for (let d = day, g = 0; sessions.length < RACE_SESSIONS && g < 60; g++) { d = addDays(d, -1); if (isSession(d, hol)) sessions.unshift(d); }
    const fields = [];
    const frames = sessions.map((d) => {
      const S = this.eodSource(d);
      const items = list.map((r) => {
        if (!S) return { label: r.symbol, value: null };
        const f = this.F(S, `rows[symbol=${r.symbol}].priceChg`, { role: 'visual', frame: d });
        if (!isNum(f.value)) return { label: r.symbol, value: null };
        fields.push(f);
        return { label: r.symbol, value: f.value };
      });
      return { label: d, src: S ? S.src : null, stored: !!S, items };
    });
    const E = this.eodSource(day);
    const visual = { kind: 'barRace', title: { en: titleEn, gu: titleGu }, unit: '%',
      source: 'data/oi-panel/eod-<day>.json · rows[symbol=…].priceChg (NSE F&O bhavcopy, near-month future vs previous close)',
      asOf: E && typeof E.obj.at === 'string' ? E.obj.at : null, sessions: RACE_SESSIONS,
      missing: 'a session with no stored file, or a symbol not in that file, is null — never invented', frames };
    return { visual, fields };
  }

  resultsListScene(day, next, R, opt = {}) {
    const nextF = { src: this.rel(this.holidayFile), calc: 'nextSession', from: day, value: next };
    const fields = [nextF, ...R.fields];
    const names = R.fno.slice(0, 8).join(', ') + (R.fno.length > 8 ? ' …' : '');
    if (!R.count) {
      return Reels.scene('results', 'context', fields,
        { on: `Results meetings for ${next}: none filed`, vo: `For the next session, ${next}, no results board meeting is filed in the stored NSE calendar.` },
        { on: `${next} માટે રિઝલ્ટ મીટિંગ: કોઈ નોંધાયેલી નથી`, vo: `આગલા સત્ર ${next} માટે સાચવેલા NSE કેલેન્ડરમાં કોઈ રિઝલ્ટ બોર્ડ મીટિંગ નોંધાયેલી નથી.` }, opt);
    }
    const enF = !R.fnoKnown ? '' : R.fno.length ? ` F&O names: ${names}.` : ' None of them is in F&O.';
    const guF = !R.fnoKnown ? '' : R.fno.length ? ` F&O નામ: ${names}.` : ' તેમાં કોઈ F&O નામ નથી.';
    return Reels.scene('results', 'context', fields,
      { on: `Results board meetings on ${next}: ${R.count} companies`, vo: `For the next session, ${next}, ${R.count} companies have results board meetings filed with NSE.${enF}` },
      { on: `${next} રિઝલ્ટ બોર્ડ મીટિંગ: ${R.count} કંપની`, vo: `આગલા સત્ર ${next} માટે ${R.count} કંપનીની રિઝલ્ટ બોર્ડ મીટિંગ NSE માં નોંધાયેલી છે.${guF}` }, opt);
  }

  /* the docs/193 results facts, shared by results-tomorrow and honest-fact results-move */
  resultsFactScenes(omitted) {
    const out = [];
    const nQ = this.QF(DOC.premove, Q.pmN, { role: 'n' }), e1Q = this.QF(DOC.premove, Q.pmE1), liftQ = this.QF(DOC.premove, Q.pmLift);
    const s1 = this.quoted(omitted, 'lift', [nQ, e1Q, liftQ], (f) => Reels.scene('lift', 'probability', f,
      { on: 'After results: a 5%+ move 11.49× as often (n = 8,864 meetings)',
        vo: 'Over the 8,864 F&O results meetings, the first session after the meeting had a move of 5% or more against the market 11.49 times as often as an ordinary stock-day.' },
      { on: 'રિઝલ્ટ પછી: 5% કે વધુ ચાલ 11.49 ગણી વધુ વાર (n = 8,864 મીટિંગ)',
        vo: '8,864 F&O રિઝલ્ટ મીટિંગમાં, મીટિંગ પછીના પહેલા સત્રમાં બજાર સામે 5% કે વધુ ચાલ, સામાન્ય દિવસ કરતાં 11.49 ગણી વધુ વાર આવી.' }));
    if (s1) out.push(s1);
    const stQ = this.QF(DOC.premove, Q.pmStraddle), dQ = this.QF(DOC.premove, Q.pmDetect);
    const s2 = this.quoted(omitted, 'priced-in', [stQ, dQ], (f) => Reels.scene('priced-in', 'measurement', f,
      { on: 'Buying both ATM options the evening before: −2.75% on average',
        vo: 'But buying both ATM options the evening before the reaction day lost −2.75% on average, before costs. A big move is more likely; its direction is not known, and the option price already includes it.' },
      { on: 'આગલી સાંજે બંને ATM ઓપ્શન ખરીદવાથી: સરેરાશ −2.75%',
        vo: 'પણ રિઝલ્ટના બીજા દિવસ માટે આગલી સાંજે બંને ATM ઓપ્શન ખરીદવાથી સરેરાશ −2.75% નુકસાન થયું, ખર્ચ પહેલાં. મોટી ચાલની શક્યતા વધે છે; દિશા ખબર નથી, અને ઓપ્શનનો ભાવ તે પહેલેથી ગણે છે.' }));
    if (s2) out.push(s2);
    return out;
  }

  /* ── P0 honest fact ── */
  honestFact(fact) {
    const omitted = [], scenes = [];
    const push = (s) => { if (s) scenes.push(s); };
    if (fact === 'buy-at-low') {
      const nQ = this.QF(DOC.buyLow, Q.lowN, { role: 'n' });
      push(this.quoted(omitted, 'hook', [nQ], (f) => Reels.scene('hook', 'context', f,
        { on: 'Buying an option at its day low', vo: 'Buying an option at its day low — what 495,223 near-ATM NIFTY option contract-days, 2014-09 → 2026-09, say.' },
        { on: 'દિવસના લો પર ઓપ્શન ખરીદવું', vo: 'દિવસના લો પર ઓપ્શન ખરીદવું — 2014-09 થી 2026-09 સુધીના 495,223 NIFTY ઓપ્શન કોન્ટ્રાક્ટ-દિવસ શું કહે છે.' })));
      push(this.quoted(omitted, 'mean', [this.QF(DOC.buyLow, Q.lowMean)], (f) => Reels.scene('mean', 'measurement', f,
        { on: 'Average close: 0.423 of the day range', vo: 'Where did the option close inside its own day range? On average at 0.423 of the way up — below the middle.' },
        { on: 'સરેરાશ બંધ: દિવસની રેન્જના 0.423 પર', vo: 'ઓપ્શન દિવસની પોતાની રેન્જમાં ક્યાં બંધ થયો? સરેરાશ 0.423 પર — અડધાથી નીચે.' })));
      push(this.quoted(omitted, 'at-low', [this.QF(DOC.buyLow, Q.lowBucket), this.QF(DOC.buyLow, Q.lowN, { role: 'n' })], (f) => Reels.scene('at-low', 'probability', f,
        { on: '20.7% of days: closed right at its low (n = 495,223)', vo: 'The most common result: on 20.7% of the 495,223 contract-days the option closed right at its low — the 0.0 – 0.1 band.' },
        { on: '20.7% દિવસ: બરાબર લો પર બંધ (n = 495,223)', vo: 'સૌથી સામાન્ય પરિણામ: 495,223 માંથી 20.7% કોન્ટ્રાક્ટ-દિવસમાં ઓપ્શન બરાબર તેના લો પર જ બંધ થયો — 0.0 – 0.1 ભાગ.' })));
      push(this.quoted(omitted, 'expiry', [this.QF(DOC.buyLow, Q.lowExpiry, { role: 'n' })], (f) => Reels.scene('expiry', 'probability', f,
        { on: 'Expiry day: 56.6% closed at the low (n = 18,394)', vo: 'On expiry day it is worse: 56.6% of 18,394 contract-days closed at their low.' },
        { on: 'એક્સપાયરી દિવસ: 56.6% લો પર બંધ (n = 18,394)', vo: 'એક્સપાયરીના દિવસે વધુ ખરાબ: 18,394 માંથી 56.6% કોન્ટ્રાક્ટ-દિવસ તેમના લો પર જ બંધ થયા.' })));
      push(this.quoted(omitted, 'hindsight', [this.QF(DOC.buyLow, Q.lowLive), this.QF(DOC.buyLow, Q.lowCeiling)], (f) => Reels.scene('hindsight', 'context', f,
        { on: 'Nobody can buy the day low live', vo: "And nobody can buy at the day's low in real time — the low is only known once the day is over. So every number here is a ceiling." },
        { on: 'દિવસનો લો લાઈવ કોઈ પકડી શકતું નથી', vo: 'અને દિવસનો લો લાઈવ સમયે કોઈ પકડી શકતું નથી — લો તો દિવસ પૂરો થાય પછી જ ખબર પડે. એટલે આ બધા આંકડા ઉપરની હદ છે.' })));
    } else if (fact === 'phase4') {
      push(this.quoted(omitted, 'hook', [this.QF(DOC.phase4, Q.p4Window)], (f) => Reels.scene('hook', 'context', f,
        { on: 'Our own signals, tested on real option prices', vo: 'Our own signals, tested on real option prices — out of sample from 2026-04-10 to 2026-10-09, after costs.' },
        { on: 'અમારા પોતાના સિગ્નલ, સાચા ઓપ્શન ભાવ પર', vo: 'અમારા પોતાના સિગ્નલ, સાચા ઓપ્શન ભાવ પર ચકાસ્યા — 2026-04-10 થી 2026-10-09, ખર્ચ પછી.' })));
      push(this.quoted(omitted, 'f2', [this.QF(DOC.phase4, Q.p4F2, { role: 'n' })], (f) => Reels.scene('f2', 'probability', f,
        { on: '"2X candidate": 34,585 trades · 35.6% winners · PF 0.55', vo: 'The "2X candidate" signal: 34,585 trades, 35.6% winners, profit factor 0.55, on average −2,166 rupees per trade.' },
        { on: '"2X candidate": 34,585 ટ્રેડ · 35.6% જીત · PF 0.55', vo: '"2X candidate" સિગ્નલ: 34,585 ટ્રેડ, 35.6% જીત, પ્રોફિટ ફેક્ટર 0.55, દર ટ્રેડ સરેરાશ −2,166 રૂપિયા.' })));
      push(this.quoted(omitted, 'f5', [this.QF(DOC.phase4, Q.p4F5, { role: 'n' })], (f) => Reels.scene('f5', 'probability', f,
        { on: '"Writers covering": 3,982 trades · 31.6% winners · PF 0.44', vo: 'The "writers covering" signal: 3,982 trades, 31.6% winners, profit factor 0.44, on average −1,968 rupees per trade.' },
        { on: '"Writers covering": 3,982 ટ્રેડ · 31.6% જીત · PF 0.44', vo: '"Writers covering" સિગ્નલ: 3,982 ટ્રેડ, 31.6% જીત, પ્રોફિટ ફેક્ટર 0.44, દર ટ્રેડ સરેરાશ −1,968 રૂપિયા.' })));
      push(this.quoted(omitted, 'verdict', [this.QF(DOC.phase4, Q.p4Bar), this.QF(DOC.phase4, Q.p4None)], (f) => Reels.scene('verdict', 'context', f,
        { on: 'Pass mark PF 1.3 — no family passes', vo: 'The pass mark was a profit factor of 1.3 after costs. No signal family passes, so none is switched on — not even on paper.' },
        { on: 'પાસ માર્ક PF 1.3 — એક પણ પાસ નહીં', vo: 'પાસ થવા માટે ખર્ચ પછી પ્રોફિટ ફેક્ટર 1.3 જોઈએ. એક પણ સિગ્નલ પાસ ન થયો — એટલે પેપર પર પણ ચાલુ નથી કર્યો.' })));
    } else if (fact === 'big-multiplier') {
      const S = this.bigMultSource();
      if (!S) return { ok: false, error: 'data/research/big-multiplier.json is not stored (run bt-big-multiplier.js)', omitted };
      const sess = this.F(S, 'sessions'), ent = this.F(S, 'entries', { role: 'n' }), r0 = this.F(S, 'range[0]'), r1 = this.F(S, 'range[1]'), rule = this.F(S, 'rules.plus400');
      const hit = this.F(S, 'all.hit5xSure'), one = this.F(S, 'all.oneIn5x'), zero = this.F(S, 'all.zeroAtExpiry'), ev = this.F(S, 'all.ev5');
      if (![sess, ent].every((f) => isNum(f.value)) || typeof r0.value !== 'string' || typeof r1.value !== 'string' || typeof rule.value !== 'string') {
        return { ok: false, error: 'big-multiplier result is missing its sessions / entries / range / rule', omitted };
      }
      scenes.push(Reels.scene('hook', 'context', [sess, ent, r0, r1, rule],
        { on: 'Stock options that went 5x', vo: `Stock options that went 5 times their price: ${r0.value} to ${r1.value}, ${fmt(sess.value)} sessions, ${fmt(ent.value)} evening-and-contract checks.` },
        { on: '5 ગણા થયેલા સ્ટોક ઓપ્શન', vo: `ભાવ કરતાં 5 ગણા થયેલા સ્ટોક ઓપ્શન: ${r0.value} થી ${r1.value}, ${fmt(sess.value)} સત્ર, ${fmt(ent.value)} સાંજ-અને-કોન્ટ્રાક્ટ ચકાસણી.` }));
      if (isNum(hit.value) && isNum(one.value)) scenes.push(Reels.scene('hit', 'probability', [hit, one, ent, rule],
        { on: `A real 5x: ${hit.value}% — one in every ${one.value} (n = ${fmt(ent.value)})`, vo: `A 5 times rise that the stock's own move could really pay came ${hit.value}% of the time — one in every ${one.value}, out of ${fmt(ent.value)}.` },
        { on: `સાચો 5 ગણો: ${hit.value}% — દર ${one.value} માંથી એક (n = ${fmt(ent.value)})`, vo: `સ્ટોકની પોતાની ચાલ ખરેખર ચૂકવી શકે એવો 5 ગણો ભાવ ${fmt(ent.value)} માંથી ${hit.value}% વાર આવ્યો — દર ${one.value} માંથી એક.` }));
      else omitted.push({ id: 'hit', reason: 'hit rate not stored' });
      if (isNum(zero.value)) scenes.push(Reels.scene('zero', 'probability', [zero, ent],
        { on: `${zero.value}% ended worth nothing (n = ${fmt(ent.value)})`, vo: `${zero.value}% of the ${fmt(ent.value)} were worth nothing at expiry.` },
        { on: `${zero.value}% એક્સપાયરીએ શૂન્ય (n = ${fmt(ent.value)})`, vo: `${fmt(ent.value)} માંથી ${zero.value}% એક્સપાયરીના દિવસે શૂન્ય થઈ ગયા.` }));
      else omitted.push({ id: 'zero', reason: 'zero-at-expiry not stored' });
      if (isNum(ev.value)) scenes.push(Reels.scene('average', 'measurement', [ev, rule],
        { on: `Average: ${signed(ev.value)} per trade, before costs`, vo: `If every 5 times rise had been taken and the rest held to expiry, the average was ${signed(ev.value)} per trade — before costs.` },
        { on: `સરેરાશ: દર ટ્રેડ ${signed(ev.value)}, ખર્ચ પહેલાં`, vo: `દરેક 5 ગણો ભાવ લેવાયો હોત અને બાકી એક્સપાયરી સુધી રાખ્યા હોત, તો સરેરાશ દર ટ્રેડ ${signed(ev.value)} — ખર્ચ પહેલાં.` }));
      else omitted.push({ id: 'average', reason: 'average not stored' });
    } else if (fact === 'results-move') {
      push(this.quoted(omitted, 'hook', [this.QF(DOC.premove, Q.pmN, { role: 'n' })], (f) => Reels.scene('hook', 'context', f,
        { on: 'Does a results meeting move a stock?', vo: 'Does a results board meeting move a stock? NSE data 2014-09 → 2026-10: 102,299 meetings, 8,864 of them F&O results meetings.' },
        { on: 'રિઝલ્ટ મીટિંગથી સ્ટોક ચાલે છે?', vo: 'રિઝલ્ટ બોર્ડ મીટિંગથી સ્ટોક ચાલે છે? NSE ડેટા 2014-09 થી 2026-10: 102,299 મીટિંગ, તેમાંથી 8,864 F&O રિઝલ્ટ મીટિંગ.' })));
      for (const s of this.resultsFactScenes(omitted)) scenes.push(s);
    } else {
      return { ok: false, error: `unknown fact "${fact}" — one of: ${Object.keys(FACTS).join(', ')}`, omitted };
    }
    if (!scenes.length) return { ok: false, error: 'no scene could be traced to its source', omitted };
    scenes.push(this.disclaimerScene());
    return { ok: true, scenes, omitted };
  }

  /* ── P1 stock spotlight ── */
  stockSpotlight(sym, day) {
    const omitted = [], scenes = [];
    const E = this.eodSource(day);
    const H = this.hlSource(day);
    const N = this.newsSourceFor(day);
    const erow = E && E.obj.rows.find((r) => r && r.symbol === sym);
    const row = H && (H.obj.stocks || []).find((s) => s && s.sym === sym);
    const nrow = N && (N.obj.rows || []).find((r) => r && r.symbol === sym);
    const B = this.boardSource();
    const meet = B ? B.obj.filter((r) => r && r.sym === sym && r.isResults && typeof r.meetingDate === 'string') : [];
    const past = meet.filter((r) => r.meetingDate <= day && r.meetingDate >= addDays(day, -7)).sort((a, b) => b.meetingDate.localeCompare(a.meetingDate))[0];
    const ahead = meet.filter((r) => r.meetingDate > day && r.meetingDate <= addDays(day, 30)).sort((a, b) => a.meetingDate.localeCompare(b.meetingDate))[0];
    if (!erow && !row && !nrow && !past && !ahead) return { ok: false, error: `nothing stored for ${sym} on ${day}`, omitted };

    /* the session date is said only when a file OF that session holds the symbol (the news report is dated the next morning) */
    const dayF = erow ? this.F(E, 'day') : row ? this.F(H, 'day') : { src: 'request', path: 'day', value: day };
    const symF = erow ? this.F(E, `rows[symbol=${sym}].symbol`) : row ? this.F(H, `stocks[sym=${sym}].sym`) : nrow ? this.F(N, `rows[symbol=${sym}].symbol`)
      : this.F(B, `[sym=${sym},isResults=true,meetingDate=${(ahead || past).meetingDate}].sym`);
    if (dayF.src === 'request') omitted.push({ id: 'hook-day', reason: 'the date is not said: no end-of-day file or recording holds this symbol for it' });
    scenes.push(Reels.scene('hook', 'context', dayF.src === 'request' ? [symF] : [symF, dayF],
      { on: dayF.src === 'request' ? sym : `${sym} — ${dayF.value}`, vo: dayF.src === 'request' ? `${sym}, from the bot's stored records.` : `${sym} on ${dayF.value}, from the bot's stored records.` },
      { on: dayF.src === 'request' ? sym : `${sym} — ${dayF.value}`, vo: dayF.src === 'request' ? `${sym}, બોટના સાચવેલા રેકોર્ડ પરથી.` : `${sym}, ${dayF.value} — બોટના સાચવેલા રેકોર્ડ પરથી.` }));

    if (row) {
      const b = `stocks[sym=${sym}]`;
      /* the recorded "open" is NOT used: on 2026-10-09 it sat outside the recorded low-high on 46 of 213 stocks
         (107 of 213 on 2026-10-08) — the broker quote's open at the first header, not a verified price */
      const lo = this.F(H, `${b}.spot.low`), loT = this.F(H, `${b}.spot.lowHm`), hi = this.F(H, `${b}.spot.high`),
        hiT = this.F(H, `${b}.spot.highHm`), ltp = this.F(H, `${b}.spot.ltp`);
      if ([lo, hi, ltp].every((f) => isNum(f.value)) && typeof loT.value === 'string' && typeof hiT.value === 'string') {
        scenes.push(Reels.scene('price', 'measurement', [lo, loT, hi, hiT, ltp],
          { on: `Low ${lo.value} (${loT.value}) · High ${hi.value} (${hiT.value}) · Last ${ltp.value}`,
            vo: `In the bot's minute records it made its low of ${lo.value} at ${loT.value} and its high of ${hi.value} at ${hiT.value}; the last trade seen was ${ltp.value}.` },
          { on: `લો ${lo.value} (${loT.value}) · હાઈ ${hi.value} (${hiT.value}) · છેલ્લો ${ltp.value}`,
            vo: `બોટના મિનિટ રેકોર્ડમાં ${loT.value} વાગ્યે ${lo.value} નો લો અને ${hiT.value} વાગ્યે ${hi.value} નો હાઈ બન્યો; છેલ્લો જોયેલો ભાવ ${ltp.value}.` }));
      } else omitted.push({ id: 'price', reason: 'low / high / last not all recorded' });

      const c = this.F(H, `${b}.contracts`), t = this.F(H, `${b}.traded`), x = this.F(H, `${b}.x2`), ef = this.F(H, `${b}.expFlag`);
      if ([c, t, x].every((f) => isNum(f.value)) && c.value > 0) {
        const q = this.QF(DOC.stockHl, Q.hl2x);
        const exEn = ef.value ? ' It is expiry day or the day before: option spreads are wide, a screen price is not a fill.' : '';
        const exGu = ef.value ? ' આ એક્સપાયરીનો દિવસ કે તેનો આગલો દિવસ છે: ઓપ્શનનો સ્પ્રેડ મોટો હોય, સ્ક્રીન પરનો ભાવ મળતો ભાવ નથી.' : '';
        const s = this.quoted(omitted, 'options', [q], (f) => Reels.scene('options', 'measurement', [c, t, x, ef, ...f],
          { on: `Options: ${t.value} of ${c.value} contracts traded · ${x.value} reached 2× from their low`,
            vo: `On its option ladder, ${t.value} of ${c.value} recorded contracts traded, and ${x.value} had a day high at least 2× the day low — seen only in hindsight.${exEn}` },
          { on: `ઓપ્શન: ${c.value} માંથી ${t.value} માં ટ્રેડ · ${x.value} લો થી 2 ગણા`,
            vo: `તેના ઓપ્શન લેડર પર ${c.value} માંથી ${t.value} કોન્ટ્રાક્ટમાં ટ્રેડ થયા, અને ${x.value} નો હાઈ લો કરતાં 2 ગણો કે વધુ રહ્યો — આ પાછળથી જ દેખાય.${exGu}` },
          { optional: true, drop: 2 }));
        if (s) scenes.push(s);
      } else omitted.push({ id: 'options', reason: 'no recorded option contracts' });
    } else omitted.push({ id: 'price', reason: `${sym} is not in the Blast Watch recording of ${day}` });

    if (erow) {
      const ch = this.F(E, `rows[symbol=${sym}].priceChg`), px = this.F(E, `rows[symbol=${sym}].price`);
      if (isNum(ch.value) && isNum(px.value)) {
        scenes.push(Reels.scene('close', 'measurement', [ch, px],
          { on: `Near-month future: ${px.value} (${signed(ch.value)} vs previous close)`, vo: `Its near-month future closed at ${px.value}, ${signed(ch.value)} against the previous close, per the NSE bhavcopy.` },
          { on: `નજીકનો ફ્યુચર: ${px.value} (આગલા બંધથી ${signed(ch.value)})`, vo: `તેનો નજીકનો ફ્યુચર ${px.value} પર બંધ થયો, આગલા બંધ ભાવથી ${signed(ch.value)} — NSE ભાવપત્રક મુજબ.` }));
      } else omitted.push({ id: 'close', reason: 'future close / change missing in the end-of-day file' });
    } else omitted.push({ id: 'close', reason: E ? `${sym} is not in the end-of-day file of ${day}` : `no oi-panel end-of-day file for ${day}` });

    if (nrow) {
      const b = `rows[symbol=${sym}]`;
      const nd = this.F(N, 'day'), cnt = this.F(N, `${b}.count`), at = this.F(N, `${b}.first.at`), so = this.F(N, `${b}.first.source`);
      if (isNum(cnt.value)) {
        const firstEn = typeof at.value === 'string' && typeof so.value === 'string' ? `; first seen at ${at.value} from ${so.value}` : '';
        const firstGu = typeof at.value === 'string' && typeof so.value === 'string' ? `; પહેલો ${at.value} વાગ્યે ${so.value} પરથી` : '';
        scenes.push(Reels.scene('news', 'context', [nd, cnt, at, so],
          { on: `News report ${nd.value}: ${cnt.value} items`, vo: `In the bot's news report for ${nd.value}: ${cnt.value} items${firstEn}. News is context, not a signal.` },
          { on: `${nd.value} સમાચાર રિપોર્ટ: ${cnt.value} સમાચાર`, vo: `બોટના ${nd.value} ના સમાચાર રિપોર્ટમાં ${cnt.value} સમાચાર${firstGu}. સમાચાર જાણકારી છે, સંકેત નથી.` },
          { optional: true, drop: 1 }));
      }
    } else omitted.push({ id: 'news', reason: N ? `${sym} is not in the news report covering ${day}` : `no stored news report covers ${day}` });

    if (past || ahead) {
      const r = ahead || past;
      const mf = this.F(B, `[sym=${sym},isResults=true,meetingDate=${r.meetingDate}].meetingDate`);
      const en = ahead ? `Next results board meeting filed with NSE: ${mf.value}. Around results a big move is more common — its direction is not known.`
        : `Last results board meeting: ${mf.value}. Around results a big move is more common — its direction is not known.`;
      const gu = ahead ? `NSE માં નોંધાયેલી આગલી રિઝલ્ટ બોર્ડ મીટિંગ: ${mf.value}. રિઝલ્ટની આસપાસ મોટી ચાલ વધુ આવે છે — દિશા ખબર નથી.`
        : `છેલ્લી રિઝલ્ટ બોર્ડ મીટિંગ: ${mf.value}. રિઝલ્ટની આસપાસ મોટી ચાલ વધુ આવે છે — દિશા ખબર નથી.`;
      scenes.push(Reels.scene('results', 'context', [mf],
        { on: `${ahead ? 'Next' : 'Last'} results meeting: ${mf.value}`, vo: en },
        { on: `${ahead ? 'આગલી' : 'છેલ્લી'} રિઝલ્ટ મીટિંગ: ${mf.value}`, vo: gu }, { optional: true, drop: 3 }));
    } else omitted.push({ id: 'results', reason: B ? 'no results meeting within 7 days before / 30 days after' : 'board-meetings calendar not stored' });

    scenes.push(this.disclaimerScene());
    return { ok: true, scenes, omitted, day, sym };
  }

  /* ── P1 results tomorrow ── */
  resultsTomorrow(day) {
    const omitted = [], scenes = [];
    const next = nextSession(day, this.holidays());
    const R = this.resultsOn(next, omitted);
    if (!R) return { ok: false, error: 'board-meetings calendar is not stored', omitted };
    const nextF = { src: this.rel(this.holidayFile), calc: 'nextSession', from: day, value: next };
    scenes.push(Reels.scene('hook', 'context', [nextF],
      { on: `Results board meetings — ${next}`, vo: `Which companies have results board meetings filed with NSE for the next session, ${next}?` },
      { on: `રિઝલ્ટ બોર્ડ મીટિંગ — ${next}`, vo: `આગલા સત્ર ${next} માટે કઈ કંપનીઓની રિઝલ્ટ બોર્ડ મીટિંગ NSE માં નોંધાયેલી છે?` }));
    scenes.push(this.resultsListScene(day, next, R));
    if (!R.fnoKnown) omitted.push({ id: 'fno', reason: 'stock universe not stored — F&O names not marked' });
    scenes.push(Reels.scene('caveat', 'context', [],
      { on: 'Dates can change', vo: 'Meeting dates can change, and filings made after the calendar was last fetched are not in it.' },
      { on: 'તારીખ બદલાઈ શકે', vo: 'મીટિંગની તારીખ બદલાઈ શકે, અને કેલેન્ડર છેલ્લે લીધા પછીની નોંધણી તેમાં નથી.' }, { optional: true, drop: 1 }));
    if (R.count) for (const s of this.resultsFactScenes(omitted)) { s.optional = true; s.drop = s.id === 'lift' ? 3 : 2; scenes.push(s); }
    scenes.push(this.disclaimerScene());
    return { ok: true, scenes, omitted, day, next };
  }

  /* ── render one language: screen, check probabilities, time, fit 30-60 s ── */
  render(raw, lang) {
    const omitted = [];
    let list = [];
    for (const s of raw) {
      const L = s[lang];
      const hits = screen(L.on).concat(screen(L.vo));
      if (hits.length) { omitted.push({ id: s.id, reason: 'banned phrase: ' + [...new Set(hits)].join(', ') }); continue; }
      if (s.kind === 'probability') {
        const nf = s.fields.filter((f) => f && f.role === 'n');
        const textNums = new Set(numTokens(L.on + ' ' + L.vo));
        const nOk = nf.some((f) => {
          const nums = f.quote !== undefined ? numTokens(f.quote) : numTokens(f.value);
          return nums.some((x) => x >= 30 && textNums.has(x));
        });
        if (!nOk) { omitted.push({ id: s.id, reason: 'a probability without its sample size n' }); continue; }
      }
      const words = String(L.vo).split(/\s+/).filter(Boolean).length;
      const dur = s.kind === 'disclaimer' ? 4 : Math.max(3, Math.min(10, Math.ceil(words / WORDS_PER_SEC[lang]) + 1));
      list.push({ s, L, dur });
    }
    /* too long → drop optional scenes, lowest priority (drop 1 first), then scale down */
    let total = list.reduce((a, x) => a + x.dur, 0);
    while (total > MAX_SEC) {
      const cand = list.filter((x) => x.s.optional).sort((a, b) => a.s.drop - b.s.drop)[0];
      if (!cand) break;
      list = list.filter((x) => x !== cand);
      omitted.push({ id: cand.s.id, reason: `time: the reel would run over ${MAX_SEC} s` });
      total = list.reduce((a, x) => a + x.dur, 0);
    }
    const scale = (k, lo, hi) => { for (const x of list) if (x.s.kind !== 'disclaimer') x.dur = Math.max(lo, Math.min(hi, Math.round(x.dur * k))); };
    const fixed = () => list.filter((x) => x.s.kind === 'disclaimer').reduce((a, x) => a + x.dur, 0);
    const flex = () => list.filter((x) => x.s.kind !== 'disclaimer').reduce((a, x) => a + x.dur, 0);
    let padded = false;
    if (total > MAX_SEC && flex() > 0) scale((MAX_SEC - fixed()) / flex(), 3, 10);
    else if (total < MIN_SEC && flex() > 0) { scale((MIN_SEC - fixed()) / flex(), 3, 12); padded = true; }
    /* rounding can leave a second over / under: adjust the longest / shortest flexible scene */
    for (let g = 0; g < 20; g++) {
      total = list.reduce((a, x) => a + x.dur, 0);
      const flexL = list.filter((x) => x.s.kind !== 'disclaimer');
      if (!flexL.length) break;
      if (total > MAX_SEC) { const m = flexL.sort((a, b) => b.dur - a.dur)[0]; if (m.dur <= 3) break; m.dur--; }
      else if (total < MIN_SEC) { const m = flexL.sort((a, b) => a.dur - b.dur)[0]; if (m.dur >= 12) break; m.dur++; padded = true; }
      else break;
    }
    let t = 0;
    const scenes = list.map(({ s, L, dur }) => {
      const sc = { id: s.id, t, dur, onScreenText: L.on, voiceover: L.vo,
        dataRef: { kind: s.kind, sources: [...new Set(s.fields.filter(Boolean).map((f) => f.src))], fields: s.fields.filter(Boolean) } };
      if (s.visual) sc.visual = { ...s.visual, title: s.visual.title[lang] };
      t += dur;
      return sc;
    });
    const last = scenes[scenes.length - 1];
    const disclaimerOk = !!last && last.id === 'disclaimer' && last.onScreenText === DISCLAIMER;
    /* short: too little stored data to fill 30 s without holding a scene over 12 s — said, not stretched or invented */
    return { scenes, durationSec: t, padded, short: t < MIN_SEC, omitted, disclaimerOk };
  }

  /** The public entry: { type, day?, sym?, fact?, lang? } → a script (or { ok:false, error }). */
  script(q = {}) {
    const type = String(q.type || '');
    if (!TYPES[type]) return { ok: false, error: `unknown type "${type}" — one of: ${Object.keys(TYPES).join(', ')}` };
    const lang = q.lang === undefined || q.lang === '' ? 'gu' : String(q.lang);
    if (![...LANGS, 'both'].includes(lang)) return { ok: false, error: 'lang must be gu, en or both' };
    let day = q.day ? String(q.day) : '';
    if (day && !DAY_RE.test(day)) return { ok: false, error: 'bad day (YYYY-MM-DD)' };
    const sym = q.sym ? String(q.sym).trim().toUpperCase() : '';
    if (sym && !SYM_RE.test(sym)) return { ok: false, error: 'bad symbol' };
    const fact = q.fact ? String(q.fact) : 'buy-at-low';

    let built;
    if (type === 'day-recap' || type === 'stock-spotlight') {
      if (!day) day = [this.eodDays()[0], this.hlDays()[0]].filter(Boolean).sort().pop() || this.latestNewsSession() || '';
      if (!day) return { ok: false, error: 'nothing recorded yet (no Blast Watch day, no news report)' };
    }
    if (type === 'results-tomorrow' && !day) day = ymdIst(this.now());
    if (type === 'day-recap') built = this.dayRecap(day);
    else if (type === 'honest-fact') built = this.honestFact(fact);
    else if (type === 'stock-spotlight') { if (!sym) return { ok: false, error: 'stock-spotlight needs sym=' }; built = this.stockSpotlight(sym, day); }
    else built = this.resultsTomorrow(day);
    if (!built.ok) return { ok: false, type, day: day || null, sym: sym || null, error: built.error, omitted: built.omitted || [] };

    const head = { ok: true, type, phase: TYPES[type].phase, day: day || null, sym: sym || null, fact: type === 'honest-fact' ? fact : null,
      next: built.next || null, disclaimer: DISCLAIMER, builtAt: new Date(this.now()).toISOString(),
      rules: { text: 'text only — nothing rendered', numbers: 'every number in a scene is a dataRef field value or sits in a dataRef doc quote', advice: 'no buy/sell call, no target, no promise; banned phrases drop the scene', probability: 'said only with its n', missing: 'missing data → scene omitted, listed in omitted[]', paper: 'research / education only' } };
    const one = (lg) => {
      const r = this.render(built.scenes, lg);
      const title = type === 'honest-fact' ? FACTS[fact][lg] : `${TYPES[type][lg]}${sym ? ' · ' + sym : ''}${day && type !== 'honest-fact' ? ' · ' + day : ''}`;
      return { ok: true, lang: lg, title, durationSec: r.durationSec, padded: r.padded, short: r.short,
        warning: r.short ? `only ${r.durationSec} s of traced content — too little stored data for a ${MIN_SEC} s reel` : null,
        disclaimerOk: r.disclaimerOk, scenes: r.scenes, omitted: built.omitted.concat(r.omitted) };
    };
    if (lang === 'both') return { ...head, lang, variants: { gu: one('gu'), en: one('en') } };
    return { ...head, ...one(lang) };
  }

  latestNewsSession() {
    const d = this.newsDays()[0];
    return d ? addDays(d, -1) : null;
  }

  types() {
    return {
      ok: true,
      types: Object.entries(TYPES).map(([id, t]) => ({ id, phase: t.phase, en: t.en, gu: t.gu, params: t.params })),
      facts: Object.entries(FACTS).map(([id, f]) => ({ id, en: f.en, gu: f.gu, src: f.src })),
      langs: [...LANGS, 'both'], seconds: [MIN_SEC, MAX_SEC], disclaimer: DISCLAIMER,
      sources: {
        'stock-hl': '/api/stock-hl?day=&view=stocks (data/blast-watch/min/<day>.jsonl.gz)',
        'news-report': 'data/news-report/<day>.json (/api/news-report?day=) — the report whose window covers the session',
        'board-meetings': 'bt-data/board-meetings.json (NSE Reg-29 board meeting filings)',
        'stock-universe': 'data/stock-universe.json (F&O flag f=1)',
        'big-multiplier': 'data/research/big-multiplier.json',
        docs: Object.values(DOC),
      },
      banned: BANNED_EN.concat(BANNED_OTHER, BANNED_HINGLISH),
    };
  }
}

module.exports = { RACE_N, RACE_SESSIONS, Reels, screen, resolveField, parsePath, numTokens, nextSession, loadHolidays, fmt, DISCLAIMER, TYPES, FACTS, DOC, Q, BANNED_EN, BANNED_OTHER, BANNED_HINGLISH };
