'use strict';
/**
 * buzz-lane — the EARLY BUZZ LANE + verification tracker (owner's spec 7B, 10-10-2026;
 * docs/221-EARLY-BUZZ-LANE.md). It plugs into the News Diagram panel (news-diagram.js, docs/220).
 *
 * WHAT IT DOES
 *   Watches public niche / social sources for F&O-stock talk that is NOT yet in an exchange filing or a
 *   tier-1 newspaper, and tracks every such item until it is CONFIRMED, DENIED or EXPIRED:
 *     BUZZ → CORROBORATING (posts from ≥ 2 independent tiers) → CONFIRMED (exchange filing, company release,
 *     tier-1 newspaper — link + time stored) / DENIED (NSE "News Verification" / "Rumour Verification"
 *     clarification) / EXPIRED (48 h).
 *   Lead time = confirmedAt − firstBuzzAt, with the price % and the F&O OI % between the two (null when the
 *   bot has no such number). Each source / handle / outlet gets a reliability record (Wilson 95 %); a source
 *   confirmed < 30 % of the time with n ≥ 20 is auto-muted (listed, re-enable possible). Followers are never
 *   read, so nothing is weighted by them.
 *
 * HONESTY (binding): BUZZ IS UNVERIFIED. It never changes a score, sign or side: side is always WAIT and the
 *   score is null until CONFIRMED; a CONFIRMED item is then just the normal news item the News Panel already
 *   collected, scored by news-speed's fixed rule. Measured (docs/160, 161): news did not lead the move in
 *   184 of 187 big moves. Research only — no order code, no broker import.
 *
 * SOURCES (config/buzz-sources.json; ONLY official APIs / public RSS / public pages allowed by their terms)
 *   S1 X — official API v2, only when a bearer key is configured, else "X n/a"
 *   S2 Reddit — public JSON (descriptive User-Agent, ≤ 1 request per subreddit per poll, 429 / Retry-After
 *      honoured; blocked → back off + P5); app-only OAuth when the owner configures a client id + secret
 *   S3 YouTube — Data API key only (uploads playlists, 1 quota unit each), else "YouTube n/a"
 *   S4 Google News RSS — rotated: queriesPerPoll symbols per poll, symbols with fresh talk first
 *   S5 smaller business portals' RSS (+ Hindu BusinessLine rows REUSED from data/news-panel/, never refetched)
 *   S6 Telegram — REMOVED by the owner (2026-09-14, re-confirmed A16 2026-10-12): never polled, status REMOVED
 *   Google Trends — n/a (no official API; never scraped)
 *
 * PRIVACY: a stored post is { id, public author handle / outlet, time, snippet ≤ 200 chars, link } plus the
 *   derived stock / type / tier / promo flags. Posts that name no F&O stock are never stored. Retention 90 days.
 *
 * FILES (data/buzz/, BUZZ_DIR overrides)
 *   items.json            the buzz items (state machine) — safe-write (temp + rename, .bak kept)
 *   state.json            per-source run state, cursors, offsets, manual un-mutes, prune counts
 *   posts-<day>.jsonl     every stock-naming post once (the seen set and the 7-day mention baseline)
 *   changes-<day>.jsonl   every state change: time, from → to, evidence link, what confirmed
 *   events-<day>.jsonl    for alerts-engine rules 30-34
 */
const fs = require('fs');
const path = require('path');
const { writeJsonSync, readJsonSync } = require('./safe-write');
const { dataPath } = require('./data-paths');

const IST = 5.5 * 3600e3;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const r1 = (v) => (isNum(v) ? Math.round(v * 10) / 10 : null);
const r2 = (v) => (isNum(v) ? Math.round(v * 100) / 100 : null);
const CONFIG_FILE = path.join(__dirname, 'config', 'buzz-sources.json');
const STATES = ['BUZZ', 'CORROBORATING', 'CONFIRMED', 'DENIED', 'EXPIRED'];
const OPEN = new Set(['BUZZ', 'CORROBORATING']);
const NOTE = 'UNVERIFIED until CONFIRMED. Buzz never changes a score, sign or side (side is always WAIT). Measured: news did not lead the move in 184 of 187 big moves (docs/160, 161). Public sources only; research only — no orders, no buy/sell advice.';

/* ── config: a missing key stops the lane loudly (never a silent default) ── */
function loadConfig(file = CONFIG_FILE) {
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  const need = ['polling', 'x', 'reddit', 'youtube', 'googleNews', 'googleTrends', 'portals', 'telegram', 'tiers', 'detection', 'promo', 'reliability', 'strength', 'preMove', 'retentionDays', 'snippetMax'];
  const miss = need.filter((k) => c[k] === undefined);
  if (miss.length) throw new Error(`config/buzz-sources.json: missing ${miss.join(', ')}`);
  /* Telegram was removed by the owner (2026-09-14, A16 2026-10-12): the lane entry may only be the removed marker */
  if (!c.telegram || c.telegram.removed !== true || c.telegram.enabled === true) throw new Error('config/buzz-sources.json: telegram must stay { "removed": true } — TELEGRAM_REMOVED (owner removed Telegram 2026-09-14, re-confirmed A16 2026-10-12)');
  const dn = ['windowMin', 'minIndependent', 'velocityX', 'velocityMinMentions', 'velocityMinIndependent', 'baselineDays', 'minBaselineDays', 'baselineFloorPerHour', 'publicLookbackH', 'corroborateTiers', 'expireH', 'maxSymbolsPerPost', 'buzzWords', 'ambiguousWords', 'resultsRegex', 'clarificationRegex', 'denyWords', 'confirmWords'];
  const dm = dn.filter((k) => c.detection[k] === undefined);
  if (dm.length) throw new Error(`config/buzz-sources.json: detection missing ${dm.join(', ')}`);
  return c;
}

/* ── pure helpers (exported for test/buzz.test.js) ── */
const textKey = (t) => String(t || '').toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean).slice(0, 14).join(' ');
const hostOf = (u) => { try { return new URL(String(u)).hostname.toLowerCase().replace(/^(www\d?|m|amp|mobile)\./, ''); } catch (_) { return null; } };
const domainIn = (dom, list) => !!dom && (list || []).some((d) => dom === d || dom.endsWith('.' + d));
const snip = (t, n = 200) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
/** a post's source identity for independence: platform + public handle, or the outlet's domain */
const identityOf = (p) => (p.handle ? `${p.platform}:${String(p.handle).toLowerCase()}` : `web:${p.domain || p.platform}`);

/** independent sources: reposts (same text) count once (the earliest poster keeps it), then unique identities */
function independentOf(posts) {
  const byText = new Map();
  for (const p of posts.slice().sort((a, b) => a.at - b.at)) { const k = p.key || textKey(p.snippet); if (!byText.has(k)) byText.set(k, p); }
  const ids = new Set([...byText.values()].map(identityOf));
  return { n: ids.size, ids: [...ids], tiers: [...new Set([...byText.values()].map((p) => p.tier))] };
}

/** Wilson score interval for k successes of n (z = 1.96 → 95 %) */
function wilson(k, n, z = 1.96) {
  if (!(n > 0)) return { lo: null, hi: null, p: null };
  const p = k / n, z2 = z * z, den = 1 + z2 / n, c = p + z2 / (2 * n), w = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n));
  return { lo: (c - w) / den, hi: (c + w) / den, p };
}
const median = (a) => { const s = a.filter(isNum).sort((x, y) => x - y); if (!s.length) return null; const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function compile(cfg) {
  const D = cfg.detection;
  return {
    buzz: new RegExp(`\\b(${D.buzzWords})\\b`, 'i'),
    results: new RegExp(D.resultsRegex, 'i'),
    clar: new RegExp(D.clarificationRegex, 'i'),
    deny: new RegExp(`\\b(${D.denyWords})\\b`, 'i'),
    confirm: new RegExp(`\\b(${D.confirmWords})`, 'i'),
    promo: new RegExp(cfg.promo.regex, 'i'),
    ambiguous: D.ambiguousWords.map((w) => new RegExp(`(^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`, 'i')),
    skipCat: new RegExp(D.evidenceSkipCategories || 'copy of newspaper publication|trading window|shareholders meeting|esop|spurt in volume|price movement|movement in units', 'i'),
    company: new RegExp(cfg.tiers.companyReleaseRegex, 'i'),
  };
}

/** clarification filing → 'CONFIRM' | 'DENY' | 'UNCLEAR' (UNCLEAR is mapped to DENIED by the spec, with the basis stated) */
function clarificationVerdict(text, RX) {
  const t = String(text || '');
  if (RX.deny.test(t)) return 'DENY';
  if (RX.confirm.test(t)) return 'CONFIRM';
  return 'UNCLEAR';
}

function create(deps = {}) {
  const cfg = deps.config || loadConfig(deps.configFile);
  const D = cfg.detection, RX = compile(cfg);
  const now = deps.now || Date.now;
  const dir = deps.dir || dataPath('buzz', 'BUZZ_DIR');
  const panelDir = deps.panelDir || dataPath('news-panel', 'NEWS_PANEL_DIR');
  const filingsDir = deps.filingsDir || dataPath('nse-filings', 'NSE_FILINGS_DIR');
  const env = deps.env || process.env;
  const httpGet = deps.fetch || ((u, o) => fetch(u, o));
  const local = deps.local || null;                    // in-process GET → JSON (server's _stFetch): candles, OI
  const NE = (() => { try { return require('./news-engine'); } catch (_) { return null; } })();
  const detect = deps.detect || ((t) => { try { return [...(NE.detectStocks(t).stocks || [])]; } catch (_) { return []; } });
  const sentiment = deps.sentiment || ((t) => (NE ? NE.sentiment(t) : { score: 0, label: 'NEUTRAL' }));
  const parseFeed = deps.parseFeed || ((x, s) => (NE ? NE.parseFeed(x, s) : []));
  const classify = deps.classify || ((c) => { try { return require('./filing-events').classify(c); } catch (_) { return { verdict: 'UNMAPPED' }; } });
  const EVT = deps.eventTypes || (() => { try { const A = require('./agents-engine'); return { list: A.EVENT_TYPES, match: A.matchesKeyword }; } catch (_) { return { list: [], match: () => false }; } })();
  const foSymbols = deps.foSymbols || (() => { try { const x = require('./nse-sources').foSymbols(); if (x.length) return x; } catch (_) {} try { return (readJsonSync(path.join(__dirname, 'data', 'stock-universe.json'), { fallback: {} }).stocks || []).filter((r) => r && r.f === 1).map((r) => r.s); } catch (_) { return []; } });
  const names = deps.names || ((sym) => { try { const row = (NE.STOCKS || []).find((r) => r[0] === sym); if (!row) return null; return row[2].slice().sort((a, b) => b.length - a.length)[0]; } catch (_) { return null; } });
  const cal = deps.calendar || require('./news-diagram').calendar(deps.holidayFile);
  const keyOf = (name) => { const v = env[name]; return typeof v === 'string' && v.trim() ? v.trim() : null; };   // never logged, never in a view
  const hasKey = (name) => (Array.isArray(name) ? name.every((n) => !!keyOf(n)) : !!keyOf(name));
  const UA = cfg.userAgent;

  /* ── F&O set + tickers ── */
  let FO = null, foAt = 0;
  const foSet = () => { if (!FO || !FO.size || now() - foAt > 3600e3) { const s = foSymbols() || []; FO = new Set(s.map((x) => String(x).toUpperCase())); foAt = now(); } return FO; };
  const tickerStop = new Set((D.tickerStop || ['IDEA', 'INDIA', 'NIFTY', 'BANK', 'SENSEX', 'GOLD']).map((x) => x.toUpperCase()));

  /** text → { status: 'MAPPED' | 'UNMAPPED' | 'NONE', syms, why } — alias table + tickers; ambiguous = Unmapped */
  function mapText(text) {
    const t = String(text || ''), fo = foSet();
    const syms = new Set(detect(t).map((x) => String(x).toUpperCase()).filter((x) => !fo.size || fo.has(x)));
    for (const [sym, al] of Object.entries(D.aliasesExtra || {})) if ((al || []).some((a) => t.toLowerCase().includes(String(a).toLowerCase()))) syms.add(sym.toUpperCase());
    for (const m of t.matchAll(/(?:\$|NSE:\s?|#)([A-Z][A-Z0-9&]{1,14})\b/g)) if (fo.has(m[1])) syms.add(m[1]);
    for (const m of t.matchAll(/\b([A-Z][A-Z0-9&]{3,14})\b/g)) if (fo.has(m[1]) && !tickerStop.has(m[1])) syms.add(m[1]);
    const list = [...syms];
    if (list.length > D.maxSymbolsPerPost) return { status: 'UNMAPPED', syms: [], named: list, why: `names ${list.length} stocks (a list, not news about one company)` };
    if (list.length) return { status: 'MAPPED', syms: list };
    const amb = RX.ambiguous.find((r) => r.test(t));
    if (amb) return { status: 'UNMAPPED', syms: [], why: `ambiguous name (${String(amb.source).replace(/\(\^\|\[\^a-z\]\)|\(\[\^a-z\]\|\$\)/g, '')}) — more than one listed company` };
    return { status: 'NONE', syms: [] };
  }
  /** event type via the news-diagram / agents-engine category keywords; RESULTS by the results category rule */
  function eventTypeOf(text) {
    const t = String(text || '').toLowerCase();
    for (const et of EVT.list) if (et.kws.some((k) => EVT.match(t, k))) return et.type;
    if (RX.results.test(t)) return 'RESULTS';
    return 'OTHER';
  }
  const isPromo = (text) => RX.promo.test(String(text || ''));
  const matchSuppress = (a, b) => !a || !b || a === 'OTHER' || b === 'OTHER' || a === b;   // suppress liberally
  const matchConfirm = (buzzType, evType) => buzzType === 'OTHER' || evType === buzzType;     // confirm strictly

  /* ── files + state ── */
  const f = { items: path.join(dir, 'items.json'), state: path.join(dir, 'state.json'), posts: (d) => path.join(dir, `posts-${d}.jsonl`), changes: (d) => path.join(dir, `changes-${d}.jsonl`), events: (d) => path.join(dir, `events-${d}.jsonl`) };
  const append = (file, rows) => { if (!rows.length) return; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, rows.map((r) => JSON.stringify(r) + '\n').join('')); };
  const readLines = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean); } catch (_) { return []; } };
  let state = null, items = null;
  function load() {
    if (state) return;
    try { state = readJsonSync(f.state, { fallback: null }); } catch (_) { state = null; }
    state = state && state.v === 1 ? state : { v: 1, src: {}, gnCursor: 0, offsets: {}, unmuted: {}, muted: {}, pruned: { items: 0, files: 0, lastAt: null } };
    try { items = readJsonSync(f.items, { fallback: null }); } catch (_) { items = null; }
    items = Array.isArray(items && items.items) ? items.items : [];
    const cut = now() - cfg.retentionDays * 86400e3;
    items = items.filter((it) => it.firstBuzzAt >= cut);            // older than retention: not loaded
    loadPosts();
  }
  const save = () => { fs.mkdirSync(dir, { recursive: true }); writeJsonSync(f.items, { v: 1, savedAt: now(), items }, { backup: true }); writeJsonSync(f.state, state, { backup: true }); };

  /* ── posts: the seen set + recent window + 7-day mention baseline, rebuilt from posts-<day>.jsonl ── */
  const seen = new Set(); let recent = []; const hourly = new Map();   // sym → Map(hourStartMs → n)
  const unmapped = [];
  function countMention(p) {
    if (p.map !== 'MAPPED' || p.promo || p.muted) return;
    const h = Math.floor(p.at / 3600e3) * 3600e3;
    for (const s of p.syms) { let m = hourly.get(s); if (!m) { m = new Map(); hourly.set(s, m); } m.set(h, (m.get(h) || 0) + 1); }
  }
  function loadPosts() {
    const t = now();
    for (let k = D.baselineDays + 1; k >= 0; k--) {
      const d = plusDays(ymd(t), -k);
      for (const p of readLines(f.posts(d))) { if (seen.has(p.id)) continue; seen.add(p.id); countMention(p); if (t - p.at < 72 * 3600e3) recent.push(p); }
    }
    recent.sort((a, b) => a.at - b.at);
  }
  const daysWithData = () => { let n = 0; for (let k = 1; k <= D.baselineDays; k++) if (fs.existsSync(f.posts(plusDays(ymd(now()), -k)))) n++; return n; };

  /** a raw post from a collector → the stored shape (or null when it names no F&O stock) */
  function normalize(raw, t) {
    const text = `${raw.title || ''} ${raw.text || ''}`.trim();
    if (!text) return null;
    const m = mapText(text);
    if (m.status === 'NONE') return null;
    const at = isNum(raw.at) && raw.at <= t + 120e3 ? raw.at : t;
    const p = { id: raw.id, src: raw.src, platform: raw.platform, handle: raw.handle || null, domain: raw.domain || null, tier: raw.tier, at, seen: t,
      snippet: snip(raw.title && raw.text ? `${raw.title} — ${raw.text}` : text, cfg.snippetMax), link: raw.link || null,
      map: m.status, syms: m.syms, why: m.why || null, type: eventTypeOf(text), buzzWord: RX.buzz.test(text), promo: isPromo(text), key: textKey(raw.title || text) };
    p.muted = isMuted(identityOf(p));
    return p;
  }

  /* ── evidence: exchange filings, company releases, tier-1 newspapers (read from what the bot already stores) ── */
  let evidence = [];                                       // { id, sym, at, kind: exchange|tier1|company|clarification, type, title, link, source, text }
  const evIds = new Set();
  /* byte offsets of the evidence files: IN MEMORY on purpose — the evidence list is not persisted, so a restart re-reads the last 3 days */
  const evOff = {};
  const evLinks = new Set();
  function addEvidence(e) { if (!e.sym || !isNum(e.at) || evIds.has(e.id)) return; evIds.add(e.id); if (e.link) evLinks.add(e.link + '|' + e.sym); evidence.push(e); }
  function readTail(file, offKey) {
    let size; try { size = fs.statSync(file).size; } catch (_) { return []; }
    let off = evOff[offKey] || 0; if (size < off) off = 0; if (size === off) return [];
    const fd = fs.openSync(file, 'r'); const b = Buffer.alloc(size - off); fs.readSync(fd, b, 0, b.length, off); fs.closeSync(fd);
    const txt = b.toString('utf8'), cut = txt.lastIndexOf('\n'); if (cut < 0) return [];
    evOff[offKey] = off + Buffer.byteLength(txt.slice(0, cut + 1));
    return txt.slice(0, cut).split('\n').map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
  }
  const panelPosts = [];                                    // S5 reuse: Hindu BusinessLine rows from the panel
  function ingestPanelRow(x) {
    const T = cfg.tiers, at = isNum(x.at) && isNum(x.seen) && x.at <= x.seen + 60e3 ? x.at : x.seen;
    if (!isNum(at)) return;
    const syms = (x.symbols || []).map((s) => String(s).toUpperCase());
    if (T.tier1PanelSources.includes(x.src)) {
      const named = new Set(detect(x.title || '').map((s) => String(s).toUpperCase()));
      for (const s of syms.filter((y) => named.has(y))) addEvidence({ id: `p|${x.id}|${s}`, sym: s, at, kind: 'tier1', type: eventTypeOf(x.title), title: snip(x.title, 200), link: x.link, source: x.srcName });
      return;
    }
    if ((cfg.portals.reusePanelSources || []).includes(x.src)) { panelPosts.push({ id: `panel|${x.id}`, src: 'S5', platform: 'portal', handle: null, domain: hostOf(x.link) || 'thehindubusinessline.com', tier: 'portal', at, title: x.title, text: x.text ? String(x.text).slice(0, 400) : '', link: x.link }); return; }
    if (T.exchangePanelKinds.includes(x.kind)) {
      const cat = String(x.category || ''), text = `${cat} ${x.text || ''} ${x.title || ''}`;
      if (RX.clar.test(cat) || RX.clar.test(String(x.text || '').slice(0, 300))) { for (const s of syms) addEvidence({ id: `p|${x.id}|${s}`, sym: s, at, kind: 'clarification', type: null, title: snip(`${cat}: ${x.text || x.title}`, 200), link: x.link, source: x.srcName, text: String(x.text || ''), panelId: x.id }); return; }
      if (RX.skipCat.test(cat)) return;
      let type = null;
      if (x.kind === 'RESULT') type = 'RESULTS';
      else { const c = x.kind === 'FILING' ? classify(cat) : null; if (c && c.verdict === 'MAPPED' && c.type) type = c.type; else { const k = eventTypeOf(text); if (k !== 'OTHER') type = k; else if (c && c.verdict === 'NOT_A_CATALYST') return; else type = 'OTHER'; } }
      for (const s of syms) addEvidence({ id: `p|${x.id}|${s}`, sym: s, at, kind: 'exchange', type, title: snip(`${cat || x.kind}: ${x.text || x.title}`, 200), link: x.link, source: x.srcName });
      return;
    }
    if ((T.companyReleasePanelKinds || []).includes(x.kind) && RX.company.test(`${x.srcName || ''} ${x.title || ''}`)) for (const s of syms) addEvidence({ id: `p|${x.id}|${s}`, sym: s, at, kind: 'company', type: eventTypeOf(x.title), title: snip(x.title, 200), link: x.link, source: x.srcName });
  }
  function ingestLoggerRow(r) {
    const at = Date.parse(String(r.sortTime || '').replace(' ', 'T') + '+05:30'); if (!isNum(at) || !r.symbol) return;
    const sym = String(r.symbol).toUpperCase(), cat = String(r.subject || '');
    if (r.file && evLinks.has(r.file + '|' + sym)) return;                  // the panel already carried this PDF
    if (RX.clar.test(cat)) return addEvidence({ id: `l|${r.file || r.sortTime}|${sym}`, sym, at, kind: 'clarification', type: null, title: snip(`${cat}: ${r.detail || ''}`, 200), link: r.file || null, source: 'NSE filing (60 s logger)', text: String(r.detail || '') });
    if (RX.skipCat.test(cat)) return;
    const c = classify(cat); let type = c && c.verdict === 'MAPPED' && c.type ? c.type : eventTypeOf(`${cat} ${r.detail || ''}`);
    if (type === 'OTHER' && c && c.verdict === 'NOT_A_CATALYST') return;
    if (RX.results.test(cat)) type = 'RESULTS';
    addEvidence({ id: `l|${r.file || r.sortTime}|${sym}`, sym, at, kind: 'exchange', type, title: snip(`${cat}: ${r.detail || ''}`, 200), link: r.file || null, source: 'NSE filing (60 s logger)' });
  }
  function readEvidence() {
    const t = now();
    for (let k = 2; k >= 0; k--) {
      const d = plusDays(ymd(t), -k);
      for (const x of readTail(path.join(panelDir, `${d}.jsonl`), `panel|${d}`)) { try { ingestPanelRow(x); } catch (_) {} }
      for (const r of readTail(path.join(filingsDir, `${d}.jsonl`), `filings|${d}`)) { try { ingestLoggerRow(r); } catch (_) {} }
    }
    for (const k of Object.keys(evOff)) if (k.slice(-10) < plusDays(ymd(t), -4)) delete evOff[k];
    const keep = t - 72 * 3600e3; evidence = evidence.filter((e) => e.at >= keep);
  }
  /** the panel's full text for a clarification filing (news-panel details), when it was read */
  function detailText(panelId, at) {
    if (!panelId) return '';
    for (const d of [ymd(at), plusDays(ymd(at), 1)]) for (const x of readLines(path.join(panelDir, 'details', `${d}.jsonl`))) if (x.id === panelId && x.text) return String(x.text).slice(0, 6000);
    return '';
  }
  const publicOf = (sym, type, from, to) => evidence.filter((e) => e.sym === sym && e.kind !== 'clarification' && e.at >= from && e.at <= to && matchSuppress(type, e.type));

  /* ── reliability ── */
  function reliability() {
    const R = cfg.reliability, by = new Map();
    for (const it of items) {
      if (OPEN.has(it.state)) continue;
      const firstBy = new Map();
      for (const p of it.posts || []) { if (p.promo) continue; const k = identityOf(p); if (!firstBy.has(k) || p.at < firstBy.get(k).at) firstBy.set(k, p); }
      for (const [k, p] of firstBy) {
        const r = by.get(k) || { key: k, platform: p.platform, name: p.handle || p.domain, n: 0, confirmed: 0, denied: 0, expired: 0, leads: [], promo: 0 };
        r.n++; if (it.state === 'CONFIRMED') { r.confirmed++; if (isNum(it.confirmedAt)) r.leads.push((it.confirmedAt - p.at) / 60e3); } else if (it.state === 'DENIED') r.denied++; else r.expired++;
        by.set(k, r);
      }
    }
    for (const it of items) for (const p of it.posts || []) if (p.promo) { const k = identityOf(p); const r = by.get(k) || { key: k, platform: p.platform, name: p.handle || p.domain, n: 0, confirmed: 0, denied: 0, expired: 0, leads: [], promo: 0 }; r.promo++; by.set(k, r); }
    return [...by.values()].map((r) => {
      const w = wilson(r.confirmed, r.n, R.z);
      const autoMute = r.n >= R.muteMinN && r.n > 0 && (r.confirmed / r.n) * 100 < R.muteBelowPct;
      const manual = state.unmuted[r.key] ? 'unmuted by owner' : state.muted[r.key] ? 'muted by owner' : null;
      return { key: r.key, platform: r.platform, name: r.name, n: r.n, confirmed: r.confirmed, denied: r.denied, expired: r.expired, promo: r.promo,
        confirmedPct: r.n ? r1(r.confirmed / r.n * 100) : null, deniedPct: r.n ? r1(r.denied / r.n * 100) : null, medianLeadMin: r1(median(r.leads)),
        wilsonLo: r.n ? r1(w.lo * 100) : null, wilsonHi: r.n ? r1(w.hi * 100) : null, badge: r.n >= R.badgeMinN, autoMute, manual,
        muted: state.unmuted[r.key] ? false : (!!state.muted[r.key] || autoMute) };
    }).sort((a, b) => b.n - a.n || (a.key < b.key ? -1 : 1));
  }
  let relCache = null, relAt = 0;
  const relMap = () => { if (!relCache || now() - relAt > 60e3) { relCache = new Map(reliability().map((r) => [r.key, r])); relAt = now(); } return relCache; };
  const isMuted = (key) => { const r = relMap().get(key); return !!(r && r.muted) || (!!state.muted[key] && !state.unmuted[key]); };

  /* ── strength 1-10: independent sources, velocity, tiers, reliability (never followers) ── */
  function strengthOf(indep, ratio, tiers, posts) {
    const S = cfg.strength, rel = relMap();
    const ip = Math.min(S.maxIndependentPts, indep * S.perIndependent);
    const vp = isNum(ratio) && ratio > 0 ? Math.min(S.maxVelocityPts, Math.max(0, Math.log2(ratio))) : 0;
    const tp = tiers >= D.corroborateTiers ? S.tiersBonus : 0;
    const badged = [...new Set((posts || []).map(identityOf))].map((k) => rel.get(k)).filter((r) => r && r.badge && isNum(r.wilsonLo));
    const rp = badged.length ? S.maxReliabilityPts * (badged.reduce((a, r) => a + r.wilsonLo, 0) / badged.length) / 100 : 0;
    return Math.max(1, Math.min(10, Math.round(ip + vp + tp + rp)));
  }
  function velocity(sym, t) {
    const m = hourly.get(sym), W = D.windowMin * 60e3;
    const win = recent.filter((p) => p.map === 'MAPPED' && !p.promo && !p.muted && p.syms.includes(sym) && p.at > t - W && p.at <= t);
    const ded = independentOf(win);
    let base = 0; const from = t - W - D.baselineDays * 86400e3, to = t - W;
    if (m) for (const [h, n] of m) if (h >= from && h < to) base += n;
    const days = daysWithData();
    const perHour = Math.max(D.baselineFloorPerHour, base / (D.baselineDays * 24));
    const mentions = new Set(win.map((p) => identityOf(p) + '|' + (p.key || ''))).size;
    const ratio = days >= D.minBaselineDays ? mentions / perHour : null;
    return { mentions, perHour: r2(perHour), ratio: r1(ratio), days, independent: ded.n, ok: ratio !== null && mentions >= D.velocityMinMentions && ded.n >= D.velocityMinIndependent && ratio >= D.velocityX };
  }

  /* ── price / OI from what the bot has (null when it has not) ── */
  const candleCache = new Map();
  async function candles(sym) {
    if (!local) return null;
    const c = candleCache.get(sym); if (c && now() - c.at < 5 * 60e3) return c.rows;
    let rows = null; try { const j = await local(`/api/chart/candles?symbol=${encodeURIComponent(sym)}&tf=5`); rows = j && j.ok && Array.isArray(j.candles) ? j.candles : null; } catch (_) { rows = null; }
    candleCache.set(sym, { at: now(), rows }); return rows;
  }
  /** the close of the 5-min candle containing t (null outside the stored candles) */
  async function priceAt(sym, t) {
    const rows = await candles(sym); if (!rows || !rows.length) return null;
    let best = null; for (const r of rows) { if (r[0] <= t) best = r; else break; }
    if (!best || t - best[0] > 6 * 3600e3) return null;
    return isNum(best[4]) ? best[4] : null;
  }
  async function oiNow(sym) {
    if (!local) return null;
    try {
      const j = await local(`/api/sources/oi-underlyings?s=${encodeURIComponent(sym)}`);
      if (!j || !j.ok || !j.row || !isNum(Number(j.row.latestOI))) return null;
      const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})/.exec(String(j.at || '')); const M = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
      const day = m ? `${m[3]}-${M[m[2].toUpperCase()]}-${m[1]}` : null;
      if (day !== ymd(now())) return null;                                                     // yesterday's OI is not "now"
      return { oi: Number(j.row.latestOI), at: now(), nseAt: j.at };
    } catch (_) { return null; }
  }
  const pct = (a, b) => (isNum(a) && isNum(b) && a !== 0 ? r2((b - a) / a * 100) : null);

  /* ── the market clock ── */
  const inMarket = (t) => { const P = cfg.polling.market; const d = ymd(t), m = minIST(t); return (!P.tradingDaysOnly || cal.isTradingDay(d)) && m >= toMin(P.from) && m < toMin(P.to); };

  /* ── collectors (each returns raw posts; never logs a key) ── */
  const getJson = async (u, headers = {}) => { const r = await httpGet(u, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(cfg.timeoutMs || 15000) }); return r; };
  const getText = async (u) => httpGet(u, { headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(cfg.timeoutMs || 15000) });
  const httpErr = (r, extra = '') => Object.assign(new Error(`HTTP ${r.status}${extra}`), { status: r.status, retryAfter: Number(r.headers && r.headers.get ? r.headers.get('retry-after') : null) });

  let redditToken = null;
  async function redditAuth() {
    const id = keyOf(cfg.reddit.oauthClientIdEnv), sec = keyOf(cfg.reddit.oauthClientSecretEnv);
    if (!id || !sec) return null;
    if (redditToken && redditToken.exp > now() + 60e3) return redditToken.tok;
    const r = await httpGet('https://www.reddit.com/api/v1/access_token', { method: 'POST', headers: { 'User-Agent': UA, Authorization: 'Basic ' + Buffer.from(`${id}:${sec}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials', signal: AbortSignal.timeout(cfg.timeoutMs || 15000) });
    if (!r.ok) throw httpErr(r, ' (OAuth token)');
    const j = await r.json(); redditToken = { tok: j.access_token, exp: now() + (Number(j.expires_in) || 3600) * 1000 }; return redditToken.tok;
  }
  const COLLECT = {
    async x() {
      const key = keyOf(cfg.x.keyEnv); const H = cfg.x.handles || []; if (!key || !H.length) return { posts: [], requests: 0 };
      const q = encodeURIComponent(`(${H.map((h) => 'from:' + h).join(' OR ')}) -is:retweet`);
      const r = await getJson(`https://api.twitter.com/2/tweets/search/recent?query=${q}&max_results=${Math.min(100, Math.max(10, cfg.x.maxResults || 50))}&tweet.fields=created_at,author_id&expansions=author_id&user.fields=username`, { Authorization: `Bearer ${key}` });
      if (!r.ok) throw httpErr(r);
      const j = await r.json(); const users = new Map(((j.includes && j.includes.users) || []).map((u) => [u.id, u.username]));
      return { requests: 1, posts: (j.data || []).map((tw) => { const u = users.get(tw.author_id) || tw.author_id; return { id: `x|${tw.id}`, src: 'S1', platform: 'x', handle: '@' + u, domain: 'x.com', tier: 'social', at: Date.parse(tw.created_at), title: tw.text, text: '', link: `https://x.com/${u}/status/${tw.id}` }; }) };
    },
    async reddit() {
      const out = []; let requests = 0; const tok = await redditAuth().catch((e) => { throw e; });
      for (const sub of cfg.reddit.subreddits || []) {
        const u = tok ? `https://oauth.reddit.com/r/${encodeURIComponent(sub)}/new?limit=${cfg.reddit.limit || 50}&raw_json=1` : `https://www.reddit.com/r/${encodeURIComponent(sub)}/new.json?limit=${cfg.reddit.limit || 50}&raw_json=1`;
        const r = await getJson(u, tok ? { Authorization: `Bearer ${tok}` } : {}); requests++;
        if (!r.ok) { const e = httpErr(r, ` (r/${sub})`); e.partial = out; e.requests = requests; throw e; }   // stop this poll at the first refusal (polite)
        const j = await r.json();
        for (const c of (j && j.data && j.data.children) || []) {
          const d = c && c.data; if (!d || !d.author || /^\[deleted\]$|^automoderator$/i.test(d.author)) continue;
          out.push({ id: `reddit|${d.name || d.id}`, src: 'S2', platform: 'reddit', handle: 'u/' + d.author, domain: 'reddit.com', tier: 'social', at: Number(d.created_utc) * 1000, title: d.title || '', text: String(d.selftext || '').slice(0, 600), link: d.permalink ? 'https://www.reddit.com' + d.permalink : null });
        }
      }
      return { posts: out, requests };
    },
    async youtube() {
      const key = keyOf(cfg.youtube.keyEnv); const C = cfg.youtube.channelIds || []; if (!key || !C.length) return { posts: [], requests: 0 };
      const out = []; let requests = 0;
      for (const ch of C) {
        const pl = /^UC/.test(ch) ? 'UU' + ch.slice(2) : ch;
        const r = await getJson(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${encodeURIComponent(pl)}&maxResults=${cfg.youtube.maxResults || 10}&key=${encodeURIComponent(key)}`); requests++;
        if (!r.ok) throw httpErr(r, ' (YouTube)');
        const j = await r.json();
        for (const it of j.items || []) { const s = it.snippet || {}; const vid = s.resourceId && s.resourceId.videoId; if (!vid) continue; out.push({ id: `yt|${vid}`, src: 'S3', platform: 'youtube', handle: s.channelTitle || ch, domain: 'youtube.com', tier: 'social', at: Date.parse(s.publishedAt), title: s.title || '', text: String(s.description || '').slice(0, 400), link: `https://www.youtube.com/watch?v=${vid}` }); }
      }
      return { posts: out, requests };
    },
    async gnews() {
      const G = cfg.googleNews, syms = gnQueue(); const out = []; let requests = 0;
      for (const sym of syms) {
        const name = names(sym); if (!name) continue;
        const q = G.queryTemplate.replace('{name}', name);
        const r = await getText(G.url.replace('{q}', encodeURIComponent(q))); requests++;
        if (!r.ok) { const e = httpErr(r, ' (Google News)'); e.partial = out; e.requests = requests; throw e; }
        const xml = await r.text();
        for (const b of xml.split(/<item[\s>]/i).slice(1)) {
          const tag = (n) => { const m = b.match(new RegExp('<' + n + '[^>]*>([\\s\\S]*?)<\\/' + n + '>', 'i')); return m ? m[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim() : ''; };
          const srcM = b.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/i);
          const outlet = srcM ? srcM[2].trim() : null, dom = srcM ? hostOf(srcM[1]) : null;
          let title = tag('title'); if (outlet && title.endsWith(' - ' + outlet)) title = title.slice(0, -(outlet.length + 3));
          const link = tag('link'), at = Date.parse(tag('pubDate'));
          if (!title || !link) continue;
          const T = cfg.tiers;
          const tier = domainIn(dom, T.tier1Domains) ? 'tier1' : domainIn(dom, T.socialDomains) ? 'social' : 'web';
          out.push({ id: `gn|${tag('guid') || link}`, src: 'S4', platform: 'gnews', handle: null, domain: dom || 'news.google.com', outlet, tier, at, title, text: '', link, querySym: sym });
        }
        if (G.gapMs) await new Promise((res) => setTimeout(res, G.gapMs));
      }
      return { posts: out, requests, queried: syms };
    },
    async portals() {
      const out = []; let requests = 0; const errs = [];
      for (const p of (cfg.portals.feeds || []).filter((x) => x.enabled)) {
        try {
          const r = await getText(p.url); requests++;
          if (!r.ok) { errs.push(`${p.name}: HTTP ${r.status}`); continue; }
          const xml = await r.text();
          for (const x of parseFeed(xml, { id: p.key, name: p.name, weight: 1 })) { const at = Date.parse(x.pubDate); out.push({ id: `pt|${p.key}|${x.link || x.title}`, src: 'S5', platform: 'portal', handle: null, domain: p.domain || hostOf(x.link), tier: 'portal', at: isNum(at) ? at : null, title: x.title, text: String(x.desc || '').slice(0, 400), link: x.link }); }
        } catch (e) { errs.push(`${p.name}: ${String(e.message || e).slice(0, 80)}`); }
      }
      out.push(...panelPosts.splice(0));
      if (errs.length && !out.length) throw new Error(errs.join(' · '));
      return { posts: out, requests, note: errs.length ? errs.join(' · ') : null };
    },
  };
  if (deps.collectors) Object.assign(COLLECT, deps.collectors);

  /** which sources exist, and why the others are n/a */
  function sourceDefs() {
    // T41: a source refused on every run and never OK stops asking (giveUpRuns 0 = never give up); state.json keeps it across restarts
    const rs = state && state.src ? state.src.reddit : null, giveUp = isNum(cfg.reddit.giveUpRuns) ? cfg.reddit.giveUpRuns : 12;
    const redditGaveUp = !!(rs && !rs.lastOkAt && giveUp > 0 && rs.blockedRuns >= giveUp);
    return [
      { key: 'x', s: 'S1', label: cfg.x.label, on: cfg.x.enabled && hasKey(cfg.x.keyEnv), na: !cfg.x.enabled ? 'X disabled in config' : !hasKey(cfg.x.keyEnv) ? cfg.x.na : null },
      { key: 'reddit', s: 'S2', label: cfg.reddit.label, on: !!cfg.reddit.enabled && !redditGaveUp,
        na: !cfg.reddit.enabled ? 'Reddit disabled in config' : redditGaveUp ? `Reddit n/a: refused on all ${rs.blockedRuns} blocked runs, never OK (last: ${rs.lastError || '—'}); no login route — stopped asking (reddit.giveUpRuns ${giveUp})` : null },
      { key: 'youtube', s: 'S3', label: cfg.youtube.label, on: cfg.youtube.enabled && hasKey(cfg.youtube.keyEnv) && (cfg.youtube.channelIds || []).length > 0, na: !hasKey(cfg.youtube.keyEnv) ? cfg.youtube.na : !(cfg.youtube.channelIds || []).length ? 'YouTube: key present but no channelIds in config' : null },
      { key: 'gnews', s: 'S4', label: cfg.googleNews.label, on: !!cfg.googleNews.enabled, na: cfg.googleNews.enabled ? null : 'Google News disabled in config' },
      { key: 'trends', s: 'S4', label: cfg.googleTrends.label, on: false, na: cfg.googleTrends.na },
      { key: 'portals', s: 'S5', label: cfg.portals.label, on: !!cfg.portals.enabled, na: cfg.portals.enabled ? null : 'portals disabled in config' },
      { key: 'telegram', s: 'S6', label: cfg.telegram.label, on: false, removed: true, na: cfg.telegram.reason || 'REMOVED by owner' },
    ];
  }
  const everyMin = (s, t) => (inMarket(t) ? cfg.polling.marketMin[s.s] : cfg.polling.afterHoursMin);

  /* ── Google News rotation: symbols with fresh talk / open BUZZ first, then a round robin over the F&O list ── */
  function gnQueue() {
    const G = cfg.googleNews, t = now(), n = G.queriesPerPoll, pick = [];
    if (G.priorityFirst) {
      const pri = new Map();
      for (const it of items) if (it.state === 'BUZZ') pri.set(it.symbol, 3);
      for (const p of recent) if (p.src !== 'S4' && p.map === 'MAPPED' && t - p.at < D.windowMin * 60e3) for (const s of p.syms) pri.set(s, Math.max(pri.get(s) || 0, 2));
      const asked = state.gnAsked || {};
      [...pri.entries()].filter(([s]) => !asked[s] || t - asked[s] > 30 * 60e3).sort((a, b) => b[1] - a[1]).slice(0, n).forEach(([s]) => pick.push(s));
    }
    const all = [...foSet()].sort();
    let c = state.gnCursor || 0;
    while (pick.length < n && all.length) { const s = all[c % all.length]; c++; if (!pick.includes(s)) pick.push(s); if (c - (state.gnCursor || 0) > all.length) break; }
    state.gnCursor = all.length ? c % all.length : 0;
    state.gnAsked = state.gnAsked || {}; for (const s of pick) state.gnAsked[s] = t;
    for (const k of Object.keys(state.gnAsked)) if (t - state.gnAsked[k] > 86400e3) delete state.gnAsked[k];
    return pick;
  }

  /* ── one source run ── */
  async function runSource(def, t, health) {
    const st = state.src[def.key] || (state.src[def.key] = { lastRunAt: 0, lastOkAt: null, status: 'WAITING', blockedRuns: 0, backoffUntil: 0, lastError: null, newPosts: 0, requests: 0, runs: 0 });
    st.lastRunAt = t; st.runs++;
    try {
      const r = await COLLECT[def.key]();
      st.requests += r.requests || 0; st.lastOkAt = now(); st.lastError = r.note || null; st.blockedRuns = 0; st.backoffUntil = 0;
      const fresh = ingestPosts(r.posts || [], now());
      st.newPosts = fresh; st.status = fresh ? 'OK' : 'EMPTY'; if (r.queried) st.lastQueried = r.queried;
      return fresh;
    } catch (e) {
      st.requests += e.requests || 0;
      if (e.partial && e.partial.length) ingestPosts(e.partial, now());
      const blocked = e.status === 429 || e.status === 403 || e.status === 401 || /blocked|forbidden|too many/i.test(String(e.message));
      st.lastError = String(e.message || e).slice(0, 200);
      if (blocked) {
        st.status = 'BLOCKED'; st.blockedRuns++;
        const ra = isNum(e.retryAfter) && e.retryAfter > 0 ? Math.min(e.retryAfter, (cfg.reddit.retryAfterMaxMin || 240) * 60) * 1000 : 0;
        st.backoffUntil = t + Math.max(ra, (def.key === 'reddit' ? cfg.reddit.backoffMin : cfg.polling.afterHoursMin) * 60e3);
        if (st.blockedRuns === (cfg.reddit.blockedRunsToP5 || 3)) health.push({ type: 'health', at: now(), source: def.key, name: def.label, status: 'BLOCKED', runs: st.blockedRuns, error: st.lastError, backoffUntil: st.backoffUntil });
      } else st.status = 'ERROR';
      return 0;
    }
  }

  function ingestPosts(raws, t) {
    let n = 0; const day = ymd(t), rows = [];
    for (const raw of raws) {
      if (!raw || !raw.id || seen.has(raw.id)) continue;
      if (raw.tier === 'tier1') {                     // a tier-1 newspaper found through Google News is EVIDENCE, not buzz
        seen.add(raw.id);
        const m = mapText(raw.title); const at = isNum(raw.at) ? raw.at : t;
        for (const s of m.syms) addEvidence({ id: `gn|${raw.id}|${s}`, sym: s, at, kind: 'tier1', type: eventTypeOf(raw.title), title: snip(raw.title, 200), link: raw.link, source: raw.outlet || raw.domain });
        continue;
      }
      const p = normalize(raw, t); seen.add(raw.id);
      if (!p) continue;
      if (t - p.at > 7 * 86400e3) continue;
      rows.push(p); n++;
      if (p.map === 'UNMAPPED') { unmapped.push(p); if (unmapped.length > (cfg.keepUnmapped || 60)) unmapped.shift(); continue; }
      recent.push(p); countMention(p);
    }
    append(f.posts(day), rows);
    recent.sort((a, b) => a.at - b.at);
    const keep = t - 72 * 3600e3; if (recent.length && recent[0].at < keep) recent = recent.filter((p) => p.at >= keep);
    return n;
  }

  /* ── the state machine ── */
  const logChange = (it, from, to, t, why, ev, changes) => {
    const h = { at: t, from, to, why, evidence: ev ? { link: ev.link || null, at: ev.at, source: ev.source || null, kind: ev.kind, title: ev.title || null } : null };
    it.history.push(h); it.state = to; it.changedAt = t;
    changes.push({ itemId: it.id, symbol: it.symbol, type: it.type, ...h });
  };
  function refreshItem(it, t) {
    const live = (it.posts || []).filter((p) => !p.promo && !isMuted(identityOf(p)));
    const ind = independentOf(live);
    it.independent = ind.n; it.tiers = ind.tiers; it.sources = ind.ids.slice(0, 30);
    it.promoPosts = (it.posts || []).filter((p) => p.promo).length;
    it.promoFlag = it.promoPosts > live.length;
    const v = velocity(it.symbol, t); it.velocity = v;
    it.strength = strengthOf(ind.n, v.ratio, ind.tiers.length, live);
    const tone = sentiment(live.map((p) => p.snippet).join(' . '));
    it.expected = tone.label === 'BULLISH' ? '+' : tone.label === 'BEARISH' ? '−' : '±';
    it.lastPostAt = Math.max(...(it.posts || []).map((p) => p.at), it.firstBuzzAt);
    it.spanMin = Math.round((Math.max(...live.map((p) => p.at), it.firstBuzzAt) - Math.min(...live.map((p) => p.at), it.firstBuzzAt)) / 60e3);
    it.side = 'WAIT'; it.score = null;                                                      // binding: buzz never scores or sides
  }

  async function detectAndAdvance(t, events, changes) {
    const W = D.windowMin * 60e3, fo = foSet();
    /* 1. new posts attach to an open item of the same stock + type, else may open one */
    const open = new Map(items.filter((it) => OPEN.has(it.state)).map((it) => [`${it.symbol}|${it.type}`, it]));
    const cand = new Map();
    for (const p of recent) {
      if (p.map !== 'MAPPED' || t - p.at > W || p.at > t) continue;
      if (p.type === 'OTHER' && !p.buzzWord) continue;                                     // chatter with no event and no "sources say"
      for (const s of p.syms) { if (fo.size && !fo.has(s)) continue; const k = `${s}|${p.type}`; const l = cand.get(k) || []; l.push(p); cand.set(k, l); }
    }
    for (const it of open.values()) {
      const have = new Set((it.posts || []).map((p) => p.id));
      for (const p of recent) if (p.map === 'MAPPED' && p.syms.includes(it.symbol) && (p.type === it.type || p.type === 'OTHER') && !have.has(p.id) && p.at >= it.firstBuzzAt - W) { it.posts.push(slimPost(p)); have.add(p.id); }
      if (it.posts.length > (cfg.maxPostsPerItem || 60)) it.posts.splice(0, it.posts.length - (cfg.maxPostsPerItem || 60));
    }
    for (const [k, posts] of cand) {
      if (open.has(k)) continue;
      const [sym, type] = k.split('|');
      if (type === 'OTHER' && [...open.keys()].some((x) => x.startsWith(sym + '|'))) continue;   // untyped talk joins the open item of its stock
      if (type !== 'OTHER') for (const p of cand.get(sym + '|OTHER') || []) if (!posts.includes(p)) posts.push(p);   // untyped "sources say" talk about the same stock counts with it
      const live = posts.filter((p) => !p.promo && !p.muted && !isMuted(identityOf(p)));
      const ind = independentOf(live), v = velocity(sym, t);
      if (!(ind.n >= D.minIndependent || v.ok)) continue;
      if (publicOf(sym, type, t - D.publicLookbackH * 3600e3, t).length) continue;          // (a) already public: not buzz
      const first = Math.min(...live.map((p) => p.at));
      const it = { id: `bz-${sym}-${type.replace(/\W+/g, '')}-${first}`, symbol: sym, type, state: 'BUZZ', label: 'UNVERIFIED', firstBuzzAt: first, createdAt: t, changedAt: t,
        posts: posts.map(slimPost), history: [], qualifiedBy: ind.n >= D.minIndependent ? `${ind.n} independent sources in ${D.windowMin} min` : `mention velocity ${v.ratio}× the 7-day baseline (${v.mentions} in ${D.windowMin} min vs ${v.perHour}/h)`,
        confirmedAt: null, confirm: null, deniedAt: null, deny: null, expiresAt: first + D.expireH * 3600e3, leadMin: null, pricePct: null, oiPct: null, early: false,
        price: { atBuzz: null, atConfirm: null, now: null }, oi: { atBuzz: null, atConfirm: null, now: null }, premoveFlagged: false };
      it.history.push({ at: t, from: null, to: 'BUZZ', why: it.qualifiedBy, evidence: { link: live[0].link, at: first, source: live[0].handle || live[0].domain, kind: 'post' } });
      changes.push({ itemId: it.id, symbol: sym, type, at: t, from: null, to: 'BUZZ', why: it.qualifiedBy, evidence: { link: live[0].link, at: first } });
      refreshItem(it, t);
      it.price.atBuzz = await priceAt(sym, first); it.oi.atBuzz = await oiNow(sym);
      items.push(it); open.set(k, it);
      events.push({ type: 'buzz', at: t, itemId: it.id, symbol: sym, eventType: type, state: 'BUZZ', strength: it.strength, independent: it.independent, spanMin: it.spanMin });
    }
    /* 2. every open item: denial, confirmation, corroboration, expiry */
    for (const it of items) {
      if (!OPEN.has(it.state)) continue;
      const before = it.state, prevStrength = it.strength;
      refreshItem(it, t);
      const evs = evidence.filter((e) => e.sym === it.symbol && e.at >= it.firstBuzzAt - 5 * 60e3).sort((a, b) => a.at - b.at);
      const clar = evs.find((e) => e.kind === 'clarification');
      const conf = evs.find((e) => e.kind !== 'clarification' && matchConfirm(it.type, e.type));
      if (clar && (!conf || clar.at <= conf.at)) {
        const verdict = clarificationVerdict(`${clar.text || ''} ${detailText(clar.panelId, clar.at)}`, RX);
        if (verdict === 'CONFIRM' && !it.promoFlag) await confirm(it, { ...clar, kind: 'exchange', why: 'clarification filing confirms' }, t, events, changes);
        else {
          it.deniedAt = clar.at; it.deny = { link: clar.link, at: clar.at, source: clar.source, title: clar.title, basis: verdict === 'DENY' ? 'the clarification text denies it' : 'a News / Rumour Verification filing (its text is not machine-read here) — DENIED per the spec, open the filing' };
          logChange(it, before, 'DENIED', t, `${clar.title} — ${it.deny.basis}`, clar, changes);
          events.push({ type: 'denied', at: t, itemId: it.id, symbol: it.symbol, eventType: it.type, link: clar.link, source: clar.source, basis: it.deny.basis });
        }
        continue;
      }
      if (conf && !it.promoFlag) { await confirm(it, conf, t, events, changes); continue; }
      if (t >= it.expiresAt) { logChange(it, before, 'EXPIRED', t, `no filing, company release or tier-1 newspaper within ${D.expireH} h${it.promoFlag ? ' (PROMO-flagged: never confirmable)' : ''}`, null, changes); events.push({ type: 'expired', at: t, itemId: it.id, symbol: it.symbol }); continue; }
      if (it.state === 'BUZZ' && it.tiers.length >= D.corroborateTiers) logChange(it, 'BUZZ', 'CORROBORATING', t, `posts from ${it.tiers.length} independent tiers (${it.tiers.join(', ')})`, null, changes);
      if (it.state === 'CORROBORATING' && (before !== 'CORROBORATING' || it.strength !== prevStrength)) events.push({ type: 'corroborating', at: t, itemId: it.id, symbol: it.symbol, eventType: it.type, strength: it.strength, independent: it.independent, spanMin: it.spanMin, tiers: it.tiers, expected: it.expected });
      /* market moved before public news: price ≥ 2 % or OI ≥ 3 % since the first buzz */
      if (inMarket(t) && (!it._mvAt || t - it._mvAt >= 5 * 60e3)) {
        it._mvAt = t;
        const p0 = it.price.atBuzz, p1 = await priceAt(it.symbol, t); const o1 = await oiNow(it.symbol);
        it.price.now = p1; it.oi.now = o1;
        it.pricePct = pct(p0, p1); it.oiPct = it.oi.atBuzz && o1 ? pct(it.oi.atBuzz.oi, o1.oi) : null;
        if (!it.premoveFlagged && ((isNum(it.pricePct) && Math.abs(it.pricePct) >= cfg.preMove.pricePct) || (isNum(it.oiPct) && Math.abs(it.oiPct) >= cfg.preMove.oiPct))) {
          it.premoveFlagged = true;
          events.push({ type: 'premove', at: t, itemId: it.id, symbol: it.symbol, eventType: it.type, pricePct: it.pricePct, oiPct: it.oiPct, state: it.state });
        }
      }
    }
  }
  const slimPost = (p) => ({ id: p.id, src: p.src, platform: p.platform, handle: p.handle, domain: p.domain, tier: p.tier, at: p.at, snippet: p.snippet, link: p.link, promo: !!p.promo, key: p.key });
  async function confirm(it, ev, t, events, changes) {
    const before = it.state;
    it.confirmedAt = ev.at;
    const rawFirst = ev.kind === 'exchange' && !evidence.some((e) => e.sym === it.symbol && e.kind === 'tier1' && e.at <= ev.at && e.at >= it.firstBuzzAt - D.publicLookbackH * 3600e3);
    it.confirm = { kind: ev.kind === 'exchange' ? 'EXCHANGE FILING' : ev.kind === 'company' ? 'COMPANY RELEASE' : 'TIER-1 NEWSPAPER', link: ev.link || null, at: ev.at, source: ev.source || null, title: ev.title || null, why: ev.why || null };
    it.early = rawFirst;                                                                     // "+1 early": a raw NSE filing before any newspaper
    it.leadMin = Math.round((ev.at - it.firstBuzzAt) / 60e3);
    it.price.atConfirm = await priceAt(it.symbol, ev.at); it.oi.atConfirm = await oiNow(it.symbol);
    it.pricePct = pct(it.price.atBuzz, it.price.atConfirm);
    it.oiPct = it.oi.atBuzz && it.oi.atConfirm ? pct(it.oi.atBuzz.oi, it.oi.atConfirm.oi) : null;
    logChange(it, before, 'CONFIRMED', t, `${it.confirm.kind}: ${ev.title || ''}`.slice(0, 240), ev, changes);
    it.label = 'CONFIRMED';
    events.push({ type: 'confirmed', at: t, itemId: it.id, symbol: it.symbol, eventType: it.type, leadMin: it.leadMin, kind: it.confirm.kind, link: it.confirm.link, source: it.confirm.source, title: it.confirm.title, early: it.early, pricePct: it.pricePct, oiPct: it.oiPct });
  }

  /* ── retention: posts / changes / events files past retentionDays are deleted; items past it are dropped (counted) ── */
  function prune(t) {
    const cut = plusDays(ymd(t), -cfg.retentionDays);
    let files = 0; try { for (const n of fs.readdirSync(dir)) { const m = /^(posts|changes|events)-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(n); if (m && m[2] < cut) { fs.unlinkSync(path.join(dir, n)); files++; } } } catch (_) {}
    const before = items.length; items = items.filter((it) => it.firstBuzzAt >= t - cfg.retentionDays * 86400e3);
    state.pruned.items += before - items.length; state.pruned.files += files; state.pruned.lastAt = t;
  }

  /* ── one tick: due sources → evidence → detection / transitions → save ── */
  let busy = false; const S = { ticks: 0, lastTickAt: null, lastError: null };
  async function tick(t0 = now(), opts = {}) {
    if (busy || !cfg.enabled) return null; busy = true;
    const events = [], changes = [];
    try {
      load(); S.ticks++; S.lastTickAt = t0;
      readEvidence();
      for (const def of sourceDefs()) {
        if (!def.on || !COLLECT[def.key]) continue;
        const st = state.src[def.key] || {};
        const due = opts.force || !st.lastRunAt || (t0 - st.lastRunAt >= everyMin(def, t0) * 60e3 - 5e3 && !(st.backoffUntil && t0 < st.backoffUntil));
        if (due) await runSource(def, t0, events);
      }
      await detectAndAdvance(now(), events, changes);
      if (!state.pruned.lastAt || now() - state.pruned.lastAt > 12 * 3600e3) prune(now());
      relCache = null;
      append(f.changes(ymd(now())), changes); append(f.events(ymd(now())), events);
      save();
      return { events, changes };
    } catch (e) { S.lastError = String(e && e.stack || e).slice(0, 300); return null; }
    finally { busy = false; }
  }

  /* ── views ── */
  function counts(t = now()) {
    const d = ymd(t), at = (x) => isNum(x) && ymd(x) === d;
    return { open: items.filter((it) => OPEN.has(it.state)).length, buzz: items.filter((it) => it.state === 'BUZZ').length, corroborating: items.filter((it) => it.state === 'CORROBORATING').length,
      confirmedToday: items.filter((it) => it.state === 'CONFIRMED' && at(it.changedAt)).length, deniedToday: items.filter((it) => it.state === 'DENIED' && at(it.changedAt)).length, expiredToday: items.filter((it) => it.state === 'EXPIRED' && at(it.changedAt)).length, total: items.length };
  }
  const rowOf = (it, t) => ({ id: it.id, symbol: it.symbol, type: it.type, state: it.state, label: OPEN.has(it.state) ? 'UNVERIFIED' : it.state, firstBuzzAt: it.firstBuzzAt, createdAt: it.createdAt, changedAt: it.changedAt,
    ageMin: Math.round((t - it.firstBuzzAt) / 60e3), strength: it.strength, independent: it.independent, tiers: it.tiers, sources: it.sources, expected: it.expected, side: 'WAIT', score: null,
    leadMin: it.leadMin, pricePct: it.pricePct, oiPct: it.oiPct, early: it.early, confirm: it.confirm, deny: it.deny, promoFlag: !!it.promoFlag, promoPosts: it.promoPosts || 0, qualifiedBy: it.qualifiedBy,
    spanMin: it.spanMin, buzz: ((it.posts || []).filter((p) => !p.promo).sort((x, y) => x.at - y.at)[0] || {}).snippet || null, links: (it.posts || []).filter((p) => !p.promo).slice(0, 4).map((p) => ({ link: p.link, by: p.handle || p.domain })), premove: !!it.premoveFlagged, postCount: (it.posts || []).length });
  function view(q = {}) {
    load();
    const t = now(), sinceH = Math.max(1, Math.min(24 * 90, Number(q.hours) || 72));
    let list = items.filter((it) => OPEN.has(it.state) || t - (it.changedAt || it.createdAt) < sinceH * 3600e3);
    if (q.state) list = list.filter((it) => it.state === String(q.state).toUpperCase());
    if (q.symbol) list = list.filter((it) => it.symbol === String(q.symbol).toUpperCase());
    if (q.minStrength) list = list.filter((it) => it.strength >= Number(q.minStrength));
    if (q.source) list = list.filter((it) => (it.posts || []).some((p) => p.src === q.source || p.platform === q.source));
    list = list.slice().sort((a, b) => (OPEN.has(b.state) - OPEN.has(a.state)) || b.firstBuzzAt - a.firstBuzzAt).slice(0, 400);
    return { ok: true, now: t, note: NOTE, counts: counts(t), items: list.map((it) => rowOf(it, t)), reliability: reliability(), sources: sourcesView(t),
      unmapped: unmapped.slice(-30).reverse().map((p) => ({ at: p.at, platform: p.platform, by: p.handle || p.domain, snippet: p.snippet, link: p.link, why: p.why })),
      retention: { days: cfg.retentionDays, pruned: state.pruned }, rules: rulesText(), lastTickAt: S.lastTickAt, lastError: S.lastError };
  }
  function item(id) {
    load(); const it = items.find((x) => x.id === id); if (!it) return { ok: false, error: 'no such buzz item' };
    return { ok: true, note: NOTE, item: { ...rowOf(it, now()), posts: (it.posts || []).slice().sort((a, b) => a.at - b.at), history: it.history, price: it.price, oi: it.oi, velocity: it.velocity } };
  }
  function sourcesView(t = now()) {
    return sourceDefs().map((d) => {
      const st = state.src[d.key] || null;
      return { key: d.key, s: d.s, label: d.label, on: d.on, ...(d.removed ? { removed: true } : {}), na: d.on ? null : d.na, everyMin: d.on ? everyMin(d, t) : null,
        status: d.removed ? 'REMOVED' : !d.on ? 'N/A' : st ? (st.backoffUntil && t < st.backoffUntil ? 'BACKOFF' : st.status) : 'WAITING', lastRunAt: st ? st.lastRunAt : null, lastOkAt: st ? st.lastOkAt : null, newPosts: st ? st.newPosts : null,
        requests: st ? st.requests : 0, blockedRuns: st ? st.blockedRuns : 0, backoffUntil: st && st.backoffUntil ? st.backoffUntil : null, error: st ? st.lastError : null, lastQueried: st && st.lastQueried ? st.lastQueried : undefined,
        nextAt: d.on && st && st.lastRunAt ? Math.max(st.lastRunAt + everyMin(d, t) * 60e3, st.backoffUntil || 0) : null };
    });
  }
  function rulesText() {
    return { buzz: `BUZZ only if (a) no NSE filing / tier-1 newspaper (${cfg.tiers.tier1Domains.join(', ')}) has the same stock + event type in the last ${D.publicLookbackH} h AND (b) ≥ ${D.minIndependent} independent sources in ${D.windowMin} min OR mention velocity ≥ ${D.velocityX}× the stored ${D.baselineDays}-day baseline (≥ ${D.velocityMinMentions} mentions from ≥ ${D.velocityMinIndependent} sources). Independence = unique handles / domains; reposts (same text) = 1.`,
      states: `BUZZ → CORROBORATING (≥ ${D.corroborateTiers} independent tiers: social, web, portal) → CONFIRMED (exchange filing, company release, tier-1 newspaper) / DENIED (News / Rumour Verification filing) / EXPIRED (${D.expireH} h).`,
      strength: 'strength 1-10 = independent sources (1 each, ≤ 4) + velocity (log2 of the ratio, ≤ 3) + 1 for ≥ 2 tiers + reliability (≤ 2, badged sources only). Never followers.',
      cadence: `market hours: S1-S2 every ${cfg.polling.marketMin.S1} min, S3-S5 every ${cfg.polling.marketMin.S3} min (S6 Telegram removed by owner); after hours every ${cfg.polling.afterHoursMin} min. Google News: ${cfg.googleNews.queriesPerPoll} symbols per poll (fresh talk first, then a round robin over the F&O list).` };
  }
  function setMute(key, muted) {
    load(); if (!key || typeof key !== 'string' || key.length > 200) return { ok: false, error: 'key required' };
    if (muted) { delete state.unmuted[key]; state.muted[key] = now(); } else { delete state.muted[key]; state.unmuted[key] = now(); }
    relCache = null; save(); return { ok: true, key, muted: !!muted };
  }
  return { tick, view, item, sourcesView: (t) => { load(); return sourcesView(t); }, reliability: () => { load(); return reliability(); }, setMute, counts: (t) => { load(); return counts(t); }, mapText, eventTypeOf, isPromo, cfg, S, dir,
    _items: () => { load(); return items; }, _evidence: () => evidence, _state: () => { load(); return state; }, _ingest: (raws, t) => { load(); return ingestPosts(raws, t); }, _readEvidence: () => { load(); readEvidence(); }, _velocity: velocity };
}

module.exports = { create, loadConfig, independentOf, wilson, median, textKey, hostOf, identityOf, clarificationVerdict, compile, STATES, NOTE };
