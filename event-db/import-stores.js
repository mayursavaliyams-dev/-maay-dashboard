'use strict';
/**
 * event-db/import-stores.js — import what the bot ALREADY holds on disk into the event database. Local files only.
 *
 *   data/nse-filings/<day>.jsonl          NSE corporate announcements (primary; NSE's own time, IST)
 *   data/stock-news/<day>.jsonl           kind FILING (NSE RSS filing, primary) and kind MEDIA (secondary)
 *   news-engine/data/news/news-*.jsonl    News Radar items (secondary; Google News links = AGGREGATOR)
 *
 * Rules (all rule-based, no AI, no network):
 *  - only headlines + links + times are stored; never article text
 *  - a filing becomes an event only when its NSE subject (or its text) maps to a material type; routine
 *    paperwork (analyst-meet intimation, newspaper copy, trading window ...) is counted and skipped
 *  - a media headline becomes an event only when it names 1-2 stocks AND matches a keyword lane other than
 *    "price_move". It is SECONDARY_ONLY / LOW confidence (derived by ingest.js from the evidence).
 *  - one event per stock + type + IST day: a later headline (or filing) of the same stock, type and day is
 *    linked to the first event as SUPPORTING evidence instead of creating a second event
 *  - the stock must be an F&O stock ON THE EVENT DATE (universe.inFnoOn = YES); otherwise skipped and counted
 *  - impact score: the radar keyword-lane estimate for media (1-10, not a probability); NULL for filings
 *  - idempotent: running it again adds nothing (a preview is done by the CLI on a scratch copy of the database)
 */
const fs = require('fs');
const path = require('path');
const { toIst, istDay } = require('./db');
const { inFnoOn } = require('./universe');
const ing = require('./ingest');

let scoreItem = null;
try { ({ scoreItem } = require('../news-engine/engines/news/score')); } catch (_) { /* media lanes unavailable -> media is skipped */ }

/* exact NSE subject -> event type (lower-cased keys) */
const SUBJECT = {
  'bagging/receiving of orders/contracts': 'ORDER_WIN', 'awarding of order(s)/contract(s)': 'ORDER_WIN',
  'acquisition': 'MNA', 'amalgamation/merger': 'MNA', 'scheme of arrangement': 'MNA', 'open offer': 'MNA', 'sale or disposal': 'MNA',
  'disclosure under sebi takeover regulations': 'MNA',
  'resignation of director/kmp/smp': 'MGMT_CHANGE', 'resignation': 'MGMT_CHANGE', 'change in management': 'MGMT_CHANGE',
  'change in director(s)': 'MGMT_CHANGE', 'cessation': 'MGMT_CHANGE', 'retirement': 'MGMT_CHANGE', 'appointment': 'MGMT_CHANGE',
  'change in directors/kmp/smp/auditor/rta': 'MGMT_CHANGE', 'change in company secretary/compliance officer': 'MGMT_CHANGE',
  'change in auditors': 'AUDITOR_CHANGE', 'resignation of statutory auditor': 'AUDITOR_CHANGE',
  'action(s) taken or orders passed': 'LEGAL_REGULATORY', 'action(s) initiated or orders passed': 'LEGAL_REGULATORY',
  'actions initiated/taken or orders passed-xbrl': 'LEGAL_REGULATORY',
  'pendency of litigation(s)/dispute(s) or the outcome impacting the company': 'LEGAL_REGULATORY',
  'corporate insolvency resolution process': 'INSOLVENCY',
  'credit rating': 'CREDIT_RATING', 'credit rating- others': 'CREDIT_RATING', 'credit rating- revision': 'CREDIT_RATING', 'credit rating- new': 'CREDIT_RATING',
  'dividend': 'CORPORATE_ACTION', 'buyback': 'CORPORATE_ACTION', 'bonus': 'CORPORATE_ACTION', 'stock split': 'CORPORATE_ACTION',
  'allotment of securities': 'FUND_RAISE', 'issue of securities': 'FUND_RAISE', 'alteration of capital and fund raising-xbrl': 'FUND_RAISE',
  'capacity addition': 'CAPACITY', 'commencement of commercial production/operations': 'CAPACITY',
  'giving guarantees/indemnity/ becoming a surety for third party': 'GUARANTEE',
  'news verification': 'NEWS_CLARIFICATION', 'integrated filing- financial': 'RESULTS', 'financial result updates': 'RESULTS',
  'agreements': 'AGREEMENT', 'product launch': 'PRODUCT_LAUNCH',
};
/* subjects whose text decides: classified by keyword lane, else skipped as routine */
const BY_TEXT = new Set(['press release', 'press release (revised)', 'general updates', 'updates', 'disclosure of material issue', 'monthly business updates']);
const LANE_TYPE = {
  fraud_governance: 'FRAUD_GOVERNANCE', regulator_action: 'LEGAL_REGULATORY', usfda_negative: 'USFDA', usfda_positive: 'USFDA',
  order_win: 'ORDER_WIN', mna: 'MNA', block_deal: 'BLOCK_DEAL', pledge: 'PLEDGE', results: 'RESULTS', guidance: 'GUIDANCE',
  rating: 'ANALYST_RATING', mgmt_exit: 'MGMT_CHANGE', buyback_dividend: 'CORPORATE_ACTION', fundraise: 'FUND_RAISE',
};
const STAGE = { ALLEGATION: 'ALLEGATION', INVESTIGATION: 'INVESTIGATION', HEARING: 'HEARING', INTERIM_ORDER: 'INTERIM_ORDER', FINAL_ORDER: 'FINAL_OUTCOME', CLOSED: 'FINAL_OUTCOME' };
const RESULTS_RE = /financial results|un-?audited|audited (standalone|consolidated|financial)|quarter(ly)? (and|ended)|half year ended/i;

/** NSE subject + text -> event type, or null (= routine, not an event) */
function classifyFiling(subject, text) {
  const s = String(subject || '').trim().toLowerCase();
  if (s === 'outcome of board meeting') return RESULTS_RE.test(String(text || '')) ? 'RESULTS' : 'BOARD_OUTCOME';
  if (SUBJECT[s]) return SUBJECT[s];
  if (BY_TEXT.has(s) && scoreItem) {
    const lane = scoreItem({ title: String(text || ''), description: '' }).lane;
    return (lane && LANE_TYPE[lane]) || null;
  }
  return null;
}

/** media headline -> { type, score, lane } or null */
const ROUNDUP_RE = /stocks to (buy|watch|sell)|top stocks|top gainers|among (more than )?[0-9]+|[0-9]+[+]? stocks|and [0-9]+ others|in focus today|bulk deals:|block deals worth/i;
function classifyMedia(title, publishedAt) {
  if (!scoreItem) return null;
  if (ROUNDUP_RE.test(String(title || ''))) return null;                       // a market round-up is not one company's event
  const r = scoreItem({ title: String(title || ''), description: '', publishedAt, firstSeenAt: publishedAt });
  const type = r.lane && LANE_TYPE[r.lane];
  return type ? { type, score: r.score, lane: r.lane } : null;
}

function* readJsonl(dir, re, stats) {
  if (!fs.existsSync(dir)) { stats.missingDirs.push(dir); return; }
  for (const f of fs.readdirSync(dir).filter((x) => re.test(x)).sort()) {
    stats.files++;
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;
      stats.lines++;
      try { yield { file: f, row: JSON.parse(line) }; } catch (_) { stats.badLines++; }
    }
  }
}

const host = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch (_) { return ''; } };
const nseTime = (sortTime) => (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(String(sortTime)) ? String(sortTime).replace(' ', 'T') + '+05:30' : null);

function importStores(db, root, { onProgress = null } = {}) {
  const st = { files: 0, lines: 0, badLines: 0, missingDirs: [],
    filings: { seen: 0, routine: 0, notFno: 0, noSymbol: 0, events: 0, duplicates: 0, linked: 0 },
    media: { seen: 0, noLane: 0, manySymbols: 0, storeDuplicate: 0, notFno: 0, events: 0, duplicates: 0, linked: 0, noTime: 0 },
    byType: {} };
  const fno = new Map();
  const isFno = (sym, day) => { const k = sym + '|' + day; if (!fno.has(k)) fno.set(k, inFnoOn(db, sym, day)); return fno.get(k) === 'YES'; };
  const bump = (t) => { st.byType[t] = (st.byType[t] || 0) + 1; };
  const sameDay = db.prepare(`SELECT e.event_id FROM event e JOIN symbol s ON s.symbol_id = e.symbol_id
    WHERE s.nse_symbol = ? AND e.event_type = ? AND substr(e.first_public_at, 1, 10) = ? ORDER BY e.first_public_at, e.event_id LIMIT 1`);
  const byDoc = db.prepare(`SELECT e.event_id FROM source_item i JOIN event_source x ON x.item_id = i.item_id JOIN event e ON e.event_id = x.event_id
    JOIN symbol s ON s.symbol_id = e.symbol_id WHERE i.item_key = ? AND s.nse_symbol = ? LIMIT 1`);
  const linked = db.prepare('SELECT 1 AS x FROM event_source x JOIN source_item i ON i.item_id = x.item_id WHERE x.event_id = ? AND i.item_key = ?');
  let n = 0; const tick = () => { if (onProgress && ++n % 2000 === 0) onProgress(st); };

  /* one filing: f = { symbol, company, subject, text, url, publicAt, seenAt, sourceName } */
  function filing(f, g) {
    g.seen++; tick();
    const sym = String(f.symbol || '').trim().toUpperCase();
    if (!sym) { g.noSymbol++; return; }
    const type = classifyFiling(f.subject, f.text);
    if (!type) { g.routine++; return; }
    const pub = toIst(f.publicAt); const day = istDay(pub);
    if (!day || !isFno(sym, day)) { g.notFno++; return; }
    const src = { sourceType: 'NSE_FILING', sourceName: f.sourceName, url: f.url, sourceDocId: f.url, title: `${f.company || sym} — ${f.subject}`,
      publishedAt: pub, firstSeenAt: f.seenAt, role: 'ORIGINAL', timeNote: f.seenAt ? null : 'bot capture time not recorded by the store' };
    if (byDoc.get(ing.itemKey(src), sym)) { g.duplicates++; return; }           // same document already carries an event for this stock
    const first = sameDay.get(sym, type, day);
    if (first) {                                                               // second filing, same stock + type + day -> more evidence, not a new event
      const r = ing.addEvidence(db, first.event_id, { ...src, role: 'SUPPORTING' }, { by: 'import-stores', reason: 'same stock, type and day' });
      if (r.linked) g.linked++; else g.duplicates++;
      return;
    }
    const head = String(f.text || '').trim() ? `${f.subject}: ${String(f.text).replace(/\s+/g, ' ').trim().slice(0, 240)}` : String(f.subject);
    const r = ing.addEvent(db, { symbol: sym, companyName: f.company || null, eventType: type, headline: head, firstPublicAt: pub, botFirstSeenAt: f.seenAt,
      sourceDocId: f.url, impactReason: 'not scored at import (filing subject only)' }, [src]);
    if (r.isNew) { g.events++; bump(type); } else g.duplicates++;
  }

  /* one media headline: m = { title, url, publishedAt, seenAt, symbols[], sourceName, stage, archive } */
  function media(m, g) {
    g.seen++; tick();
    const syms = [...new Set((Array.isArray(m.symbols) ? m.symbols : []).map((s) => String(s).trim().toUpperCase()).filter(Boolean))];
    if (!syms.length || syms.length > 2) { g.manySymbols++; return; }
    const c = classifyMedia(m.title, m.publishedAt);
    if (!c) { g.noLane++; return; }
    const pub = toIst(m.publishedAt); const day = istDay(pub);
    if (!day) { g.noTime++; return; }
    const h = host(m.url);
    const src = { sourceType: h.endsWith('news.google.com') ? 'AGGREGATOR' : 'MEDIA', sourceName: m.sourceName || h || null, url: m.url, title: m.title,
      publishedAt: pub, firstSeenAt: m.seenAt, role: 'DISCOVERY', timeNote: m.archive ? 'backfilled from an archive; bot capture time unknown' : null };
    const key = ing.itemKey(src);
    for (const sym of syms) {
      if (!isFno(sym, day)) { g.notFno++; continue; }
      const first = sameDay.get(sym, c.type, day);
      if (first) {
        if (linked.get(first.event_id, key)) { g.duplicates++; continue; }
        const r = ing.addEvidence(db, first.event_id, { ...src, role: 'SUPPORTING' }, { by: 'import-stores', reason: 'same stock, type and day' });
        if (r.linked) g.linked++; else g.duplicates++;
        continue;
      }
      const stage = (c.type === 'FRAUD_GOVERNANCE' || c.type === 'LEGAL_REGULATORY') ? (STAGE[m.stage] || 'NA') : 'NA';
      const r = ing.addEvent(db, { symbol: sym, eventType: c.type, headline: m.title, legalStage: stage, firstPublicAt: pub, botFirstSeenAt: m.seenAt,
        impactScore: c.score, impactReason: `keyword lane "${c.lane}" (rule estimate, not a probability)`,
        timeUnknownReason: 'time is the publisher\'s RSS time; the first public moment may be earlier' }, [src]);
      if (r.isNew) { g.events++; bump(c.type); } else g.duplicates++;
    }
  }

  /* 1. primary first, oldest first, so a filing is the event and media becomes its support */
  for (const { row } of readJsonl(path.join(root, 'data', 'nse-filings'), /^\d{4}-\d{2}-\d{2}\.jsonl$/, st)) {
    filing({ symbol: row.symbol, company: row.company, subject: row.subject, text: row.detail, url: row.file, publicAt: nseTime(row.sortTime), seenAt: row.seenAt,
      sourceName: 'NSE corporate announcements' }, st.filings);
  }
  const stock = [...readJsonl(path.join(root, 'data', 'stock-news'), /^\d{4}-\d{2}-\d{2}\.jsonl$/, st)].map((x) => x.row);
  for (const row of stock.filter((r) => r.kind === 'FILING').sort((a, b) => String(a.publishedAt).localeCompare(String(b.publishedAt)))) {
    const company = String(row.title || '').split(' — ')[0] || null;
    filing({ symbol: (row.symbols || [])[0], company, subject: row.category, text: '', url: row.url, publicAt: row.publishedAt, seenAt: row.capturedAt || null,
      sourceName: row.sourceName || 'NSE corporate announcement' }, st.filings);
  }
  /* 2. media, oldest first, so the earliest headline of a story is the event */
  const mediaRows = [];
  for (const row of stock) {
    if (row.kind !== 'MEDIA') continue;
    if (row.duplicateOf) { st.media.seen++; st.media.storeDuplicate++; continue; }
    mediaRows.push({ title: row.title, url: row.url, publishedAt: row.publishedAt, seenAt: row.capturedAt || null, symbols: row.symbols, sourceName: row.sourceName,
      stage: row.enforcement && row.enforcement.stage, archive: !row.capturedAt });
  }
  for (const { row } of readJsonl(path.join(root, 'news-engine', 'data', 'news'), /^news-\d{8}\.jsonl$/, st)) {
    if (/nseindia\.com$/.test(host(row.link))) continue;                        // exchange items come from the filing stores above
    mediaRows.push({ title: row.title, url: row.link, publishedAt: row.publishedAt, seenAt: row.firstSeenAt || null, symbols: row.symbols, sourceName: row.publisher, stage: null, archive: false });
  }
  mediaRows.sort((a, b) => String(toIst(a.publishedAt)).localeCompare(String(toIst(b.publishedAt))));
  for (const m of mediaRows) media(m, st.media);
  return st;
}

module.exports = { importStores, classifyFiling, classifyMedia, SUBJECT, LANE_TYPE };
