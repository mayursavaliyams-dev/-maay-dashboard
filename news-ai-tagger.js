'use strict';
/**
 * news-ai-tagger — AI auto-detect for news: WHICH F&O stock, WHAT event, WHEN (next date), HOW important.
 * Owner request 2026-11-09: "news connecting · adding stock · important next news details · autodetect".
 *
 * WHY
 *   Measured 2026-11-09: of 200 live news items, 98 carried a stock tag (keyword matcher in news-engine)
 *   and 102 carried none — including F&O names (HFCL, IRB Infra, Nuvama). Upcoming event dates sat in the
 *   text ("board meeting scheduled for November 14") but nothing extracted them. The board-meeting
 *   calendar is the one news-type input the project's own study found useful (2.50x, that day only).
 *
 * WHAT IT IS — and is NOT
 *   A READER. For each item the model returns companies, symbols, event type, an event date and an
 *   importance 1–5. It never returns direction (bullish/bearish) — news did not predict moves (3 of 187,
 *   docs/164) — and nothing here reaches an order, a signal or a size. Output is INFO_ONLY.
 *
 * ANTI-HALLUCINATION (every model claim is checked against the article text and the F&O list)
 *   • symbol kept only if it is in today's F&O eligibility snapshot (218) — else dropped, counted;
 *   • each symbol must cite a `mention` that appears verbatim (case-insensitive) in title+summary;
 *   • eventDate kept only if valid ISO, within -7..+120 days, and its `dateText` appears verbatim;
 *     otherwise eventDate=null with dateRejected reason;
 *   • importance clamped to 1..5 integer; unknown event types → OTHER.
 *
 * COST / LIMITS (gateway: 60 req/min, 5-h window, can 429 for an hour)
 *   batches of 12 items per call, ≤ 4 calls per run, runs every 10 min only when AI is available,
 *   only items not yet tagged. A failed batch is left untagged and retried next run (never marked done).
 *
 * STORAGE  data/news-ai/tags.json — merged, never deleted (owner rule). Atomic tmp+rename write.
 */
const fs = require('fs');
const path = require('path');

const EVENT_TYPES = Object.freeze(['RESULTS', 'BOARD_MEETING', 'DIVIDEND', 'BONUS_SPLIT', 'BUYBACK', 'ORDER_WIN',
  'MERGER_ACQUISITION', 'FUNDRAISE', 'LEGAL_REGULATORY', 'MANAGEMENT', 'RATING_TARGET', 'BLOCK_DEAL', 'MACRO', 'OTHER']);
const BATCH = 12;
const MAX_BATCHES = 4;
const DAY = 86400000;

function istDay(ms) { return new Date(ms + 330 * 60000).toISOString().slice(0, 10); }
function clean(s) { return String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim(); }
function textOf(item) { return clean(`${item.title || ''}. ${item.summary || ''}`); }
function hasVerbatim(hay, needle) {
  const n = String(needle || '').trim().toLowerCase();
  return n.length >= 2 && String(hay || '').toLowerCase().includes(n);
}

const SYSTEM = [
  'You read Indian stock-market news items and extract FACTS ONLY. You never predict price direction.',
  'For each item return JSON with: id, companies (names exactly as written in the text),',
  'symbols: array of {symbol, mention} where symbol MUST be taken from the provided F&O list and mention is the exact',
  'words in the text that name that company (copy them verbatim). If the company is not in the list, do not give a symbol.',
  'NSE, BSE and MCX named as an EXCHANGE or market (holidays, trading hours, "on NSE/BSE") are NOT the listed companies BSE/MCX;',
  'tag BSE or MCX only when the item is about that company itself (its results, shares, business).',
  'A similar name is not the same company (e.g. "Sun Pharma Advanced Research" is not SUNPHARMA).',
  `eventType: one of ${EVENT_TYPES.join(', ')}.`,
  'eventDate: the date of the NEXT scheduled event the item mentions (board meeting, results, record date, AGM...) as',
  'YYYY-MM-DD, and dateText: the exact words in the text that state that date. If no future/stated date, both null.',
  'importance: integer 1-5 for how material this is to the named company (5 = results/fraud/large order; 1 = generic list).',
  'why: max 12 words, plain English, no opinion on price direction.',
  'Reply with ONLY a JSON array, one object per input item, same ids. No prose.',
].join(' ');

function create(deps = {}) {
  const root = deps.root || __dirname;
  const dir = deps.dataDir || path.join(root, 'data', 'news-ai');
  const file = path.join(dir, 'tags.json');
  const now = deps.now || (() => Date.now());
  const ask = deps.ask || ((o) => require('./claude-ai').ask(o));
  const aiAvailable = deps.aiAvailable || (() => require('./claude-ai').aiAvailable());
  const getItems = deps.getItems || (() => []);
  const getUniverse = deps.getUniverse || (() => ({ symbols: {}, names: {} }));
  let running = false;
  const st = { lastRunAt: null, lastResult: null, lastError: null, runs: 0 };

  function load() {
    try { const j = require('./safe-write').readJsonSync(file); if (j && j.tags) return j; } catch (e) { if (!/does not exist/.test(e && e.message)) console.warn('[news-ai-tagger] store unreadable, starting empty: ' + e.message); }   // absent = first run
    return { v: 1, tags: {} };
  }
  function save(store) {
    require('./safe-write').writeJsonSync(file, store);   // atomic + mkdir (perf-budget writes)
  }

  /** F&O list as "SYM — Name" lines + a Set for validation. */
  function universe() {
    const u = getUniverse() || {};
    const syms = Object.keys(u.symbols || {}).sort();
    const names = u.names || {};
    return { set: new Set(syms), lines: syms.map((s) => (names[s] ? `${s} — ${names[s]}` : s)).join('\n'), n: syms.length };
  }

  /** Validate one model object against the article and the F&O list. Pure. */
  function validate(raw, item, uni, nowMs) {
    const text = textOf(item);
    const out = { id: item.id, taggedAt: new Date(nowMs).toISOString(), model: 'claude (gateway)', grade: 'MODEL_READ_VALIDATED',
      title: clean(item.title).slice(0, 220), url: item.url || null, source: item.sourceName || item.source || null,
      publishedAt: item.publishedAt || null, keywordStocks: Array.isArray(item.stocks) ? item.stocks : [],
      companies: [], symbols: [], dropped: [], eventType: 'OTHER', eventDate: null, dateText: null, dateRejected: null,
      importance: null, why: null };
    if (!raw || typeof raw !== 'object') { out.grade = 'NO_MODEL_ANSWER'; return out; }
    out.companies = (Array.isArray(raw.companies) ? raw.companies : []).map(clean).filter((c) => c && hasVerbatim(text, c)).slice(0, 8);
    for (const s of (Array.isArray(raw.symbols) ? raw.symbols : []).slice(0, 10)) {
      const sym = String((s && s.symbol) || '').toUpperCase().trim();
      const mention = clean(s && s.mention);
      if (!uni.set.has(sym)) { if (sym) out.dropped.push({ symbol: sym, reason: 'not in F&O list' }); continue; }
      if (!hasVerbatim(text, mention)) { out.dropped.push({ symbol: sym, reason: 'mention not found in text' }); continue; }
      if (!out.symbols.some((x) => x.symbol === sym)) out.symbols.push({ symbol: sym, mention });
    }
    out.eventType = EVENT_TYPES.includes(raw.eventType) ? raw.eventType : 'OTHER';
    const d = raw.eventDate, dt = clean(raw.dateText);
    if (d) {
      const t = Date.parse(String(d) + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d)) || !Number.isFinite(t)) out.dateRejected = 'not a valid YYYY-MM-DD';
      else if (t < nowMs - 7 * DAY || t > nowMs + 120 * DAY) out.dateRejected = 'outside -7..+120 days';
      else if (!hasVerbatim(text, dt)) out.dateRejected = 'dateText not found in text';
      else { out.eventDate = String(d); out.dateText = dt; }
    }
    const imp = Math.round(Number(raw.importance));
    out.importance = Number.isFinite(imp) ? Math.min(5, Math.max(1, imp)) : null;
    out.why = clean(raw.why).slice(0, 120) || null;
    return out;
  }

  function parseArray(text) {
    const s = String(text || '');
    const a = s.indexOf('['), b = s.lastIndexOf(']');
    if (a < 0 || b <= a) return null;
    try { const j = JSON.parse(s.slice(a, b + 1)); return Array.isArray(j) ? j : null; } catch (_) { return null; }
  }

  async function runOnce(opts = {}) {
    if (running) return { ok: false, status: 'BUSY' };
    const av = aiAvailable() || {};
    if (av.reason || av.enabled === false || av.keyPresent === false) { st.lastResult = { status: 'AI_UNAVAILABLE', reason: av.reason || 'no key' }; return { ok: false, ...st.lastResult }; }
    const uni = universe();
    if (!uni.n) { st.lastResult = { status: 'NO_FO_LIST' }; return { ok: false, status: 'NO_FO_LIST', note: 'F&O eligibility snapshot missing — refusing to tag (fail closed)' }; }
    running = true;
    const nowMs = now();
    try {
      const store = load();
      const pending = (getItems() || []).filter((it) => it && it.id && !it.duplicateOf && !store.tags[it.id]
        && (!it.ts || nowMs - it.ts < 3 * DAY));
      const maxBatches = Math.max(1, Math.min(MAX_BATCHES, Number(opts.maxBatches) || MAX_BATCHES));
      let tagged = 0, failedBatches = 0, calls = 0;
      for (let b = 0; b < maxBatches && b * BATCH < pending.length; b++) {
        const batch = pending.slice(b * BATCH, (b + 1) * BATCH);
        const user = `F&O list (symbol — company):\n${uni.lines}\n\nToday (IST): ${istDay(nowMs)}\n\nItems:\n`
          + JSON.stringify(batch.map((it) => ({ id: it.id, text: textOf(it).slice(0, 700) })));
        calls++;
        let text = null;
        try { text = await ask({ system: SYSTEM, user, maxTokens: 2500, timeoutMs: 60000, priority: 'P3', purpose: 'news-ai-tagger' }); } catch (_) { text = null; }
        const arr = parseArray(text);
        if (!arr) { failedBatches++; continue; } /* left untagged → retried next run */
        const byId = new Map(arr.filter((x) => x && x.id).map((x) => [String(x.id), x]));
        for (const it of batch) {
          const raw = byId.get(String(it.id));
          if (!raw) continue; /* model skipped it → retry next run */
          store.tags[it.id] = validate(raw, it, uni, nowMs);
          tagged++;
        }
      }
      if (tagged) save(store);
      st.runs++; st.lastRunAt = new Date(nowMs).toISOString();
      st.lastResult = { status: failedBatches && !tagged ? 'FAILED' : 'DONE', pending: pending.length, tagged, calls, failedBatches };
      st.lastError = null;
      return { ok: true, ...st.lastResult };
    } catch (e) {
      st.lastError = String((e && e.message) || e).slice(0, 160);
      return { ok: false, status: 'ERROR', error: st.lastError };
    } finally { running = false; }
  }

  function all() { return Object.values(load().tags); }
  function upcoming({ foOnly = true, fromDay } = {}) {
    const today = fromDay || istDay(now());
    return all().filter((t) => t.eventDate && t.eventDate >= today && (!foOnly || t.symbols.length))
      .sort((a, b) => (a.eventDate < b.eventDate ? -1 : a.eventDate > b.eventDate ? 1 : (b.importance || 0) - (a.importance || 0)));
  }
  function latest({ limit = 100, foOnly = false, minImportance = 1 } = {}) {
    return all().filter((t) => (!foOnly || t.symbols.length) && (t.importance || 0) >= minImportance)
      .sort((a, b) => String(b.publishedAt || b.taggedAt).localeCompare(String(a.publishedAt || a.taggedAt))).slice(0, limit);
  }
  function forStock(sym) {
    const s = String(sym || '').toUpperCase();
    return all().filter((t) => t.symbols.some((x) => x.symbol === s) || t.keywordStocks.includes(s))
      .sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
  }
  function status() {
    const t = all();
    return { ok: true, running, ...st, totalTagged: t.length, withFoSymbol: t.filter((x) => x.symbols.length).length,
      newStockLinks: t.filter((x) => x.symbols.some((s) => !x.keywordStocks.includes(s.symbol))).length,
      withEventDate: t.filter((x) => x.eventDate).length, foList: universe().n,
      rules: 'INFO_ONLY · model reading validated against article text and the F&O list · no price direction · never an order input' };
  }
  return { runOnce, upcoming, latest, forStock, status, validate, parseArray, universe, _file: file, EVENT_TYPES };
}

function mount(app, deps = {}) {
  const M = create(deps);
  const lim = (v, d, hi) => Math.max(1, Math.min(hi, parseInt(v, 10) || d));
  app.get('/api/news-ai/status', (_q, r) => { try { r.json(M.status()); } catch (e) { r.status(500).json({ ok: false, error: e.message }); } });
  app.get('/api/news-ai/upcoming', (q, r) => { try { r.json({ ok: true, items: M.upcoming({ foOnly: q.query.all !== '1' }) }); } catch (e) { r.status(500).json({ ok: false, error: e.message }); } });
  app.get('/api/news-ai/latest', (q, r) => { try { r.json({ ok: true, items: M.latest({ limit: lim(q.query.limit, 100, 500), foOnly: q.query.fo === '1', minImportance: lim(q.query.min, 1, 5) }) }); } catch (e) { r.status(500).json({ ok: false, error: e.message }); } });
  app.get('/api/news-ai/stock/:sym', (q, r) => { try { r.json({ ok: true, symbol: String(q.params.sym).toUpperCase(), items: M.forStock(q.params.sym) }); } catch (e) { r.status(500).json({ ok: false, error: e.message }); } });
  app.post('/api/news-ai/run', async (_q, r) => { try { r.json(await M.runOnce({})); } catch (e) { r.status(500).json({ ok: false, error: e.message }); } });
  const every = Math.max(120, Number(deps.everySec || process.env.NEWS_AI_EVERY_SEC || 600)) * 1000;
  if (deps.timer !== false) {
    const t = setInterval(() => { M.runOnce({}).catch(() => {}); }, every);
    if (t.unref) t.unref();
    const first = setTimeout(() => { M.runOnce({}).catch(() => {}); }, 90000);
    if (first.unref) first.unref();
  }
  return M;
}

module.exports = { create, mount, EVENT_TYPES };
