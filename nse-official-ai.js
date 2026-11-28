'use strict';
/**
 * nse-official-ai — OFFICIAL NSE feeds for F&O stocks + AI one-line Gujarati summaries (2026-11-09).
 * Owner: "feeder add karay" + "media news / khufiya kabar" → the LEGAL, public version of "hidden news".
 *
 * SOURCES (verified 2026-11-09 16:1x IST via nse-sources.nseJson, public NSE APIs):
 *   announcements  /api/corporate-announcements   147 rows/day, 6,807 rows/7 days; each row carries `symbol`
 *   board meetings /api/corporate-board-meetings  1,372 rows for the next 14 days; `bm_symbol`, `bm_date`
 *   SAST Reg 29    /api/corporate-sast-reg29      promoter / large-holder acquisitions & sales; `symbol`
 *   NOT working:   /api/corporates-pit (insider PIT) and /api/corporate-pledgedata returned 0 rows for every
 *                  parameter tried → reported as UNAVAILABLE, never as "no insider trades".
 *
 * WHY THESE: the exchange states WHO filed, so attribution is exact (no guessing). Categories that are the lawful
 * cousins of "secret news": News Verification (company answers a media rumour), Spurt in Volume / Price movement
 * (exchange asks the company why), SEBI Takeover / SAST (promoter buying/selling), orders, litigation, regulator
 * action, insolvency, management exits, auditor change, rating. Board meetings: the one news-type input with a
 * measured effect in this project (2.50x, that day only).
 *
 * AI ROLE: writes a ≤ 25-word Gujarati summary + importance 1–5 for each kept announcement. Validation: every
 * number in the summary must occur in the filing text, else the summary is dropped (the raw text stays). The
 * symbol, category, time and URL come from NSE, never from the model. No direction, no order path. INFO_ONLY.
 *
 * CALLS: NSE ≤ 1 announcements call / 15 min (08:00–20:00 IST), board meetings + SAST once an hour.
 *        AI: batches of 15, ≤ 3 calls per run, only rows not yet summarised.
 * STORAGE: data/nse-official/state.json (rows + summaries by id; merged, never deleted).
 */
const fs = require('fs');
const path = require('path');
/* Gujarati prose needs a stronger model than haiku (measured 2026-11-09: haiku Gujarati was garbled). Once-a-day /
   low-volume calls, fixed-price plan. Override with AI_GU_MODEL. */
const GU_MODEL = process.env.AI_GU_MODEL || 'claude-sonnet-5-5';   // 2026-11-09: sonnet-4-6 long Gujarati garbled; gateway lists sonnet-5-5
/* bump when the summary prompt changes: older DONE summaries are re-written once (the old text is replaced, the filing row is kept) */
const PROMPT_V = 3;   // v3 2026-11-09: foreign-script guard (re-check every summary once)
/* Gujarati summary may hold Gujarati + Latin/digits/punctuation only; any other script (CJK, Devanagari, Arabic, Cyrillic…) is a model slip */
const foreignScript = (t) => /[Ѐ-ӿ؀-ۿऀ-ॿঀ-੿଀-෿฀-࿿぀-ヿ㐀-鿿가-힯]/.test(String(t || ''));

const KINDS = Object.freeze({
  'News Verification': 'RUMOUR_REPLY', 'Spurt in Volume': 'VOLUME_QUERY', 'Price movement': 'PRICE_QUERY',
  'Disclosure under SEBI Takeover Regulations': 'PROMOTER_DEAL', 'Bagging/Receiving of orders/contracts': 'ORDER',
  'Pendency of Litigation(s)/dispute(s) or the outcome impacting the Company': 'LEGAL', 'Action(s) taken or orders passed': 'REGULATOR',
  'Action(s) initiated or orders passed': 'REGULATOR', 'Corporate Insolvency Resolution Process': 'INSOLVENCY',
  'Change in Management': 'MANAGEMENT', 'Resignation of Director/KMP/SMP': 'MANAGEMENT', 'Resignation': 'MANAGEMENT', 'Cessation': 'MANAGEMENT',
  'Change in Auditors': 'AUDITOR', 'Credit Rating': 'RATING', 'Acquisition': 'DEAL', 'Amalgamation/Merger': 'DEAL',
  'Disclosure of material issue': 'MATERIAL', 'Outcome of Board Meeting': 'BOARD_OUTCOME', 'Integrated Filing- Financial': 'RESULTS',
  'Dividend': 'CORP_ACTION', 'Record Date': 'CORP_ACTION', 'Buyback': 'CORP_ACTION', 'Bonus': 'CORP_ACTION',
});
const AI_BATCH = 15, AI_MAX_CALLS = 3, KEEP_DAYS = 10;

function istNow(ms) { return new Date(ms + 330 * 60000); }
function ddmmyyyy(ms) { const t = istNow(ms); return String(t.getUTCDate()).padStart(2, '0') + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + t.getUTCFullYear(); }
const MON = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
function isoOfNse(s) { const m = String(s || '').match(/(\d{1,2})-([A-Za-z]{3})-(\d{4})/); return m ? `${m[3]}-${MON[m[2].toUpperCase()]}-${m[1].padStart(2, '0')}` : null; }
/* Gujarati digits (૦–૯) are folded to ASCII first, so a number written as ૧૨૩ is checked like 123. */
function asciiDigits(s) { return String(s || '').replace(/[૦-૯]/g, (c) => String(c.charCodeAt(0) - 0x0AE6)); }
function numbersIn(s) { return (asciiDigits(s).match(/\d+(?:[.,]\d+)*/g) || []).map((x) => x.replace(/,/g, '')); }

/** Pure: every number in the summary must appear in the source text (commas ignored). */
function summaryGrounded(summary, source) {
  const src = String(source || '').replace(/,/g, '');
  return numbersIn(summary).every((n) => src.includes(n));
}

function create(deps = {}) {
  const root = deps.root || __dirname;
  const dir = deps.dataDir || path.join(root, 'data', 'nse-official');
  const file = path.join(dir, 'state.json');
  const now = deps.now || (() => Date.now());
  const nseJson = deps.nseJson || ((u) => require('./nse-sources.js').nseJson(u));
  const ask = deps.ask || ((o) => require('./claude-ai').ask(o));
  const aiAvailable = deps.aiAvailable || (() => require('./claude-ai').aiAvailable());
  const getFo = deps.getFo || (() => new Set());
  const st = { ann: { at: null, ok: null, rows: null, error: null }, bm: { at: null, ok: null, rows: null, error: null },
    sast: { at: null, ok: null, rows: null, error: null }, ai: { at: null, status: null, calls: 0, summarised: 0, dropped: 0 },
    pit: { ok: false, note: 'NSE /api/corporates-pit returned 0 rows for every parameter tried on 2026-11-09 — UNAVAILABLE, not "no insider trades"' },
    pledge: { ok: false, note: 'NSE /api/corporate-pledgedata returned 0 rows on 2026-11-09 — UNAVAILABLE' } };
  let running = false;

  function load() { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && j.ann) return j; } catch (_) { /* first */ } return { v: 1, ann: {}, bm: [], sast: {}, bmAt: null, sastAt: null }; }
  function save(s) { fs.mkdirSync(dir, { recursive: true }); const t = file + '.tmp-' + process.pid; fs.writeFileSync(t, JSON.stringify(s)); fs.renameSync(t, file); }
  const rows = (j) => (Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : []));

  async function fetchAll(store, { force = false } = {}) {
    const nowMs = now(), fo = getFo();
    /* announcements: last 2 days (covers weekends / a missed run), F&O symbols, interesting categories */
    try {
      const r = rows(await nseJson(`https://www.nseindia.com/api/corporate-announcements?index=equities&from_date=${ddmmyyyy(nowMs - 2 * 86400e3)}&to_date=${ddmmyyyy(nowMs)}`));
      let kept = 0;
      for (const x of r) {
        const sym = String(x.symbol || '').toUpperCase();
        const kind = KINDS[x.desc];
        if (!kind || !fo.has(sym)) continue;
        const id = String(x.seq_id || `${sym}|${x.an_dt}|${x.desc}`);
        if (!store.ann[id]) { store.ann[id] = { id, symbol: sym, company: x.sm_name || null, category: x.desc, kind,
          at: x.sort_date || x.an_dt, text: String(x.attchmntText || '').slice(0, 1500), url: x.attchmntFile || null,
          summary_gu: null, importance: null, aiStatus: 'PENDING' }; kept++; }
      }
      st.ann = { at: new Date(nowMs).toISOString(), ok: true, rows: r.length, keptNew: kept, error: null };
    } catch (e) { st.ann = { at: new Date(nowMs).toISOString(), ok: false, rows: null, error: String(e.message).slice(0, 120) }; }
    /* board meetings + SAST: hourly */
    if (force || !store.bmAt || nowMs - Date.parse(store.bmAt) > 3600e3) {
      try {
        const r = rows(await nseJson(`https://www.nseindia.com/api/corporate-board-meetings?index=equities&from_date=${ddmmyyyy(nowMs)}&to_date=${ddmmyyyy(nowMs + 21 * 86400e3)}`));
        store.bm = r.filter((x) => fo.has(String(x.bm_symbol || '').toUpperCase())).map((x) => ({
          symbol: String(x.bm_symbol).toUpperCase(), company: x.sm_name || null, date: isoOfNse(x.bm_date), purpose: x.bm_purpose || null,
          desc: String(x.bm_desc || '').slice(0, 400), intimatedAt: x.bm_timestamp || null, url: x.attachment || null }))
          .filter((x) => x.date)
          /* NSE lists one meeting twice (an "Intimation" row + a purpose row) → one row per symbol+date,
             keeping the specific purpose and the longer description. */
          .reduce((acc, x) => {
            const k = x.symbol + '|' + x.date, p = acc.map.get(k);
            if (!p) { acc.map.set(k, x); acc.list.push(x); return acc; }
            if (/intimation/i.test(p.purpose || '') && x.purpose && !/intimation/i.test(x.purpose)) p.purpose = x.purpose;
            if (String(x.desc).length > String(p.desc).length) p.desc = x.desc;
            p.url = p.url || x.url;
            return acc;
          }, { map: new Map(), list: [] }).list
          .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.symbol.localeCompare(b.symbol)));
        store.bmAt = new Date(nowMs).toISOString();
        st.bm = { at: store.bmAt, ok: true, rows: r.length, fo: store.bm.length, error: null };
      } catch (e) { st.bm = { at: new Date(nowMs).toISOString(), ok: false, rows: null, error: String(e.message).slice(0, 120) }; }
      try {
        const r = rows(await nseJson(`https://www.nseindia.com/api/corporate-sast-reg29?index=equities&from_date=${ddmmyyyy(nowMs - 7 * 86400e3)}&to_date=${ddmmyyyy(nowMs)}`));
        let n = 0;
        for (const x of r) {
          const sym = String(x.symbol || '').toUpperCase(); if (!fo.has(sym)) continue;
          const id = String(x.application_no || `${sym}|${x.timestamp}|${x.acquirerName}`);
          store.sast[id] = { id, symbol: sym, company: x.company || null, at: x.timestamp || null, who: x.acquirerName || null,
            promoter: x.promoterType === 'Y', type: x.acqSaleType || null, mode: x.acquisitionMode || null, period: x.acquirerDate || null,
            afterPct: x.totAftShare || null, acqPct: x.totAcqShare || null, salePct: x.totSaleShare || null, url: x.attachement || null };
          n++;
        }
        store.sastAt = new Date(nowMs).toISOString();
        st.sast = { at: store.sastAt, ok: true, rows: r.length, fo: n, error: null };
      } catch (e) { st.sast = { at: new Date(nowMs).toISOString(), ok: false, rows: null, error: String(e.message).slice(0, 120) }; }
    }
    /* retention in the live state only (archive of NSE data is NSE's); keep 10 days of announcements */
    const cutoff = nowMs - KEEP_DAYS * 86400e3;
    for (const [id, a] of Object.entries(store.ann)) { const t = Date.parse(String(a.at).replace(' ', 'T') + '+05:30'); if (Number.isFinite(t) && t < cutoff) delete store.ann[id]; }
  }

  const SYSTEM = 'You summarise official Indian stock-exchange filings for a non-technical owner. For each item write summary_gu: '
    + 'max 25 words in SIMPLE GUJARATI script (company names/numbers may stay English), stating only what the filing says. '
    + 'Write numbers with English digits exactly as in the text. Never add numbers that are not in the text. Never predict price direction. importance: integer 1-5 for how material it is to the company. '
    + 'Use everyday spoken Gujarati, like a news anchor; keep legal/finance terms in English (Regulation 30, SEBI, LODR, preference shares, results, order, resignation) instead of inventing a Gujarati coinage. '
    + 'Spell names and English terms correctly and follow Gujarati grammar for names: write "Tata Steel એ", not "Tata Steelે". '
    + 'If the text only says a filing was made and gives no details, say exactly that in one short line (e.g. "નવા order વિશે NSE ને જાણ કરી; વિગત filing માં નથી"). '
    + 'Reply ONLY with a JSON array of {"id","summary_gu","importance"}.';

  async function summarise(store) {
    const av = aiAvailable() || {};
    if (av.reason || av.enabled === false || av.keyPresent === false) { st.ai = { ...st.ai, at: new Date(now()).toISOString(), status: 'AI_UNAVAILABLE' }; return; }
    for (const a of Object.values(store.ann)) if (a.aiStatus === 'DONE' && a.promptV !== PROMPT_V) a.aiStatus = 'PENDING';
    const pending = Object.values(store.ann).filter((a) => a.aiStatus === 'PENDING' && a.text);
    let calls = 0, done = 0, dropped = 0, failed = 0;
    for (let i = 0; i < pending.length && calls < AI_MAX_CALLS; i += AI_BATCH) {
      const batch = pending.slice(i, i + AI_BATCH);
      calls++;
      let text = null;
      try { text = await ask({ system: SYSTEM, user: JSON.stringify(batch.map((a) => ({ id: a.id, company: a.company, category: a.category, text: a.text.slice(0, 900) }))),
        maxTokens: 2500, timeoutMs: 60000, priority: 'P3', purpose: 'nse-official-ai', model: GU_MODEL }); } catch (_) { text = null; }
      let arr = null; try { const s = String(text || ''); arr = JSON.parse(s.slice(s.indexOf('['), s.lastIndexOf(']') + 1)); } catch (_) { arr = null; }
      if (!Array.isArray(arr)) { failed++; continue; }
      for (const r of arr) {
        const a = store.ann[String(r && r.id)]; if (!a || a.aiStatus !== 'PENDING') continue;
        const sum = String(r.summary_gu || '').trim().slice(0, 300);
        const imp = Math.round(Number(r.importance));
        a.importance = Number.isFinite(imp) ? Math.min(5, Math.max(1, imp)) : null;
        /* stray foreign script (e.g. CJK '期の' seen 2026-11-09) → rewrite next run, at most 2 tries, then drop */
        if (sum && foreignScript(sum) && (a.retries || 0) < 2) { a.retries = (a.retries || 0) + 1; continue; }
        if (sum && !foreignScript(sum) && summaryGrounded(sum, a.text + ' ' + a.company)) { a.summary_gu = sum; a.aiStatus = 'DONE'; a.promptV = PROMPT_V; done++; }
        else { a.summary_gu = null; a.aiStatus = 'SUMMARY_DROPPED'; dropped++; }
      }
    }
    st.ai = { at: new Date(now()).toISOString(), status: failed && !done ? 'FAILED' : 'DONE', calls, summarised: done, dropped, failedBatches: failed, pendingLeft: Object.values(store.ann).filter((a) => a.aiStatus === 'PENDING').length };
  }

  async function run(opts = {}) {
    if (running) return { ok: false, status: 'BUSY' };
    if (!getFo().size) return { ok: false, status: 'NO_FO_LIST' };
    running = true;
    try { const s = load(); await fetchAll(s, opts); await summarise(s); save(s); return { ok: true, ...status() }; }
    catch (e) { return { ok: false, status: 'ERROR', error: String(e.message).slice(0, 160) }; }
    finally { running = false; }
  }
  function feed({ kind, symbol, limit = 200 } = {}) {
    const s = load(); let a = Object.values(s.ann);
    if (kind) a = a.filter((x) => x.kind === kind);
    if (symbol) a = a.filter((x) => x.symbol === String(symbol).toUpperCase());
    return a.sort((p, q) => String(q.at).localeCompare(String(p.at))).slice(0, limit);
  }
  function boardMeetings({ symbol } = {}) { const s = load(); return (s.bm || []).filter((x) => !symbol || x.symbol === String(symbol).toUpperCase()); }
  function sast({ symbol } = {}) { const s = load(); return Object.values(s.sast || {}).filter((x) => !symbol || x.symbol === String(symbol).toUpperCase()).sort((p, q) => String(q.at).localeCompare(String(p.at))); }
  function status() {
    const s = load(); const a = Object.values(s.ann); const by = {}; for (const x of a) by[x.kind] = (by[x.kind] || 0) + 1;
    return { ok: true, running, sources: { announcements: st.ann, boardMeetings: st.bm, sast: st.sast, insiderPit: st.pit, pledge: st.pledge }, ai: st.ai,
      held: { announcements: a.length, byKind: by, boardMeetingsFo: (s.bm || []).length, sastFo: Object.keys(s.sast || {}).length },
      rules: 'OFFICIAL NSE data for F&O stocks · symbol/category/time from the exchange · AI writes only a Gujarati summary whose numbers must exist in the filing · INFO_ONLY, no direction, no order path' };
  }
  return { run, feed, boardMeetings, sast, status, summaryGrounded, _file: file, KINDS };
}

function mount(app, deps = {}) {
  const M = create(deps);
  const j = (fn) => (q, r) => { try { r.json(fn(q)); } catch (e) { r.status(500).json({ ok: false, error: e.message }); } };
  app.get('/api/nse-official/status', j(() => M.status()));
  app.get('/api/nse-official/feed', j((q) => ({ ok: true, items: M.feed({ kind: q.query.kind || null, symbol: q.query.symbol || null, limit: Math.min(500, Number(q.query.limit) || 200) }) })));
  app.get('/api/nse-official/board-meetings', j((q) => ({ ok: true, items: M.boardMeetings({ symbol: q.query.symbol || null }) })));
  app.get('/api/nse-official/sast', j((q) => ({ ok: true, items: M.sast({ symbol: q.query.symbol || null }) })));
  app.post('/api/nse-official/run', async (_q, r) => { try { r.json(await M.run({ force: true })); } catch (e) { r.status(500).json({ ok: false, error: e.message }); } });
  if (deps.timer !== false) {
    const tick = () => { const h = istNow(Date.now()).getUTCHours(); if (h >= 8 && h < 20) M.run({}).catch(() => {}); };
    const t = setInterval(tick, 15 * 60000); if (t.unref) t.unref();
    const f = setTimeout(tick, 120000); if (f.unref) f.unref();
  }
  return M;
}

module.exports = { foreignScript, create, mount, KINDS, summaryGrounded, isoOfNse };
