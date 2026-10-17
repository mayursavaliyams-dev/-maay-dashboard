'use strict';
/**
 * stock-news — the news for an F&O stock, with its times and a source check, placed
 * beside the stock's own moves. Pure: no I/O and no clock of its own.
 *
 * WHAT EACH ITEM STATES
 *
 *   publishedAt   when the SOURCE says it published (null when the source gives none)
 *   capturedAt    when OUR collector first saw it (null when not recorded for that feed)
 *   lagMin        capturedAt − publishedAt: how late we saw it
 *   verification  OFFICIAL (an NSE exchange filing) or MEDIA (a news outlet's report — not
 *                 an official filing), plus a LINK CHECK: does the link's web address belong
 *                 to the named source? A mismatch is flagged, never hidden. The feed's own
 *                 last successful read is attached, so a silent source is visible.
 *   vsMove        minutes BEFORE or AFTER the stock's move: the first move after the item
 *                 (it came before), else the last move before it (it came after).
 *
 * WHAT IT NEVER SAYS
 *
 *   That a news item CAUSED a move. Measured on 2026-07-01..09-16 (docs/160): of 187
 *   moves of 5% or more, 61 had only a report written AFTER the move and 3 had a genuine
 *   earlier cause. "Came N minutes before the move" is a time fact, not a cause.
 */

const enforcement = require('./enforcement-news');

const r0 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x));
const tsOf = (x) => {
  if (typeof x === 'number') return Number.isFinite(x) ? x : null;
  if (typeof x === 'string' && x.trim()) { const t = Date.parse(x); return Number.isFinite(t) ? t : null; }
  return null;
};
const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());

/** Every source this module can name, and the web addresses that belong to it. */
const SOURCES = Object.freeze({
  'et-markets':   { name: 'ET Markets', kind: 'MEDIA', hosts: ['economictimes.indiatimes.com'] },
  'et-economy':   { name: 'ET Economy', kind: 'MEDIA', hosts: ['economictimes.indiatimes.com'] },
  livemint:       { name: 'Mint Markets', kind: 'MEDIA', hosts: ['livemint.com'] },
  'bs-markets':   { name: 'Business Standard', kind: 'MEDIA', hosts: ['business-standard.com'] },
  moneycontrol:   { name: 'Moneycontrol', kind: 'MEDIA', hosts: ['moneycontrol.com'] },
  nse:            { name: 'NSE corporate announcement', kind: 'OFFICIAL', hosts: ['nseindia.com'] },
});

function hostOf(url) {
  try { return new URL(String(url)).hostname.toLowerCase(); } catch (_) { return null; }
}

/** Does the link belong to the named source? true / false / null (no link, or unknown source). */
function linkCheck(sourceId, url) {
  const src = SOURCES[sourceId];
  const host = hostOf(url);
  if (!url || !host) return { host: null, matches: null, why: 'no link' };
  if (!src) return { host, matches: null, why: `unknown source "${sourceId}" — the link is not checked` };
  const ok = src.hosts.some((h) => host === h || host.endsWith('.' + h));
  return { host, matches: ok, why: ok ? null : `the link points to ${host}, not to ${src.hosts.join(' / ')}` };
}

/** A news-engine item → a news row. */
function fromMedia(item, sourceHealth = {}) {
  if (!item || !item.title) return null;
  const pub = tsOf(item.publishedAt) ?? tsOf(item.ts);
  const cap = tsOf(item.capturedAt);
  const src = SOURCES[item.source] || null;
  const h = sourceHealth[item.source] || null;
  return {
    id: `m:${item.id || item.url || item.title}`, kind: 'MEDIA', tier: 'B',
    title: item.title, summary: item.summary || null, url: item.url || null,
    source: item.source || null, sourceName: item.sourceName || (src && src.name) || item.source || null,
    publishedAt: iso(pub), capturedAt: iso(cap), lagMin: pub !== null && cap !== null ? r0((cap - pub) / 60000) : null,
    symbols: Array.isArray(item.stocks) ? item.stocks : [], sectors: Array.isArray(item.sectors) ? item.sectors : [],
    impactScore: Number.isFinite(Number(item.impactScore)) ? Number(item.impactScore) : null,
    duplicateOf: item.duplicateOf || null,
    /* the outlet dated it well before we fetched it (news-engine BACKDATED_DAYS) */
    backdated: item.backdated ? { days: item.backdatedDays ?? null, why: 'the outlet\'s own publish date is days older than the moment we fetched it — the feed is serving an old article as new' } : null,
    verification: {
      level: 'MEDIA', label: `media report by ${item.sourceName || item.source || 'an outlet'} — not an official filing`,
      link: linkCheck(item.source, item.url),
      feed: h ? { lastOkAt: h.lastOkAt || null, status: h.status || null } : null,
    },
  };
}

/** An NSE filings-RSS row → a news row. */
function fromFiling(row, feedStatus = null) {
  if (!row || !row.company) return null;
  const pub = tsOf(row.at);
  return {
    id: `f:${(row.symbols || []).join('+')}:${row.at}:${row.category || ''}:${(row.attachment || '').slice(-40)}`,
    kind: 'FILING', tier: 'A1',
    title: `${row.company}${row.category ? ' — ' + row.category : ''}`, summary: row.text || null, url: row.attachment || null,
    source: 'nse', sourceName: SOURCES.nse.name, category: row.category || null,
    publishedAt: iso(pub), capturedAt: null,
    capturedWhy: feedStatus && feedStatus.lastOkAt ? `seen on the NSE feed read of ${iso(feedStatus.lastOkAt)} (per-row first-seen is not recorded)` : 'per-row first-seen is not recorded',
    lagMin: null,
    symbols: Array.isArray(row.symbols) ? row.symbols : [], sectors: [],
    verification: {
      level: 'OFFICIAL', label: 'exchange filing on NSE — the company\'s own disclosure',
      link: linkCheck('nse', row.attachment),
      feed: feedStatus ? { lastOkAt: feedStatus.lastOkAt || null, status: feedStatus.lastError ? 'ERROR' : 'OK' } : null,
    },
  };
}

/**
 * Place each item against the stock's moves.
 * @param {Array} moves  [{ at: ms, kind, label }]
 */
function relate(items, moves, windowH = 24) {
  const ms = (moves || []).filter((m) => m && Number.isFinite(m.at)).sort((a, b) => a.at - b.at);
  const W = windowH * 3600000;
  return items.map((it) => {
    const pub = tsOf(it.publishedAt) ?? tsOf(it.capturedAt);
    if (pub === null || !ms.length) return { ...it, vsMove: null };
    const after = ms.find((m) => m.at >= pub && m.at - pub <= W);
    if (after) return { ...it, vsMove: { when: 'BEFORE', minutes: r0((after.at - pub) / 60000), moveAt: iso(after.at), moveKind: after.kind, moveLabel: after.label || null } };
    const before = [...ms].reverse().find((m) => m.at < pub && pub - m.at <= W);
    if (before) return { ...it, vsMove: { when: 'AFTER', minutes: r0((pub - before.at) / 60000), moveAt: iso(before.at), moveKind: before.kind, moveLabel: before.label || null } };
    return { ...it, vsMove: null };
  });
}

const sortNewest = (a, b) => (tsOf(b.publishedAt) ?? tsOf(b.capturedAt) ?? 0) - (tsOf(a.publishedAt) ?? tsOf(a.capturedAt) ?? 0);

/**
 * Build the normalised list from both streams, de-duplicated, each item carrying its
 * enforcement tag when the headline is about a government or regulator action.
 */
function collect({ media = [], filings = [], sourceHealth = {}, filingsStatus = null }) {
  const seen = new Set(); const out = [];
  for (const m of media) {
    const row = fromMedia(m, sourceHealth);
    if (!row || seen.has(row.id)) continue;
    seen.add(row.id); out.push(row);
  }
  for (const f of filings) {
    const row = fromFiling(f, filingsStatus);
    if (!row || seen.has(row.id)) continue;
    seen.add(row.id); out.push(row);
  }
  return out.map((x) => ({ ...x, enforcement: enforcement.tag(x) })).sort(sortNewest);
}

/** News for one symbol within `hours`, related to its moves. */
function forSymbol(symbol, { items = [], moves = [], now = Date.now(), hours = 48 } = {}) {
  const sym = String(symbol || '').toUpperCase();
  const cut = now - hours * 3600000;
  const mine = items.filter((it) => (it.symbols || []).includes(sym) && (tsOf(it.publishedAt) ?? tsOf(it.capturedAt) ?? 0) >= cut);
  const related = relate(mine, moves);
  return {
    symbol: sym, hours, count: related.length,
    official: related.filter((x) => x.tier === 'A1').length,
    enforcement: related.filter((x) => x.enforcement).length,
    before: related.filter((x) => x.vsMove && x.vsMove.when === 'BEFORE').length,
    after: related.filter((x) => x.vsMove && x.vsMove.when === 'AFTER').length,
    items: related,
    moves: (moves || []).map((m) => ({ ...m, at: iso(m.at) })),
    rule: 'BEFORE = published before the stock\'s next move within 24 h; AFTER = published after a move. A time fact, never a claim of cause.',
  };
}

/** Per-symbol counts for the table. */
function summaryBySymbol(items, { now = Date.now(), hours = 24 } = {}) {
  const cut = now - hours * 3600000;
  const m = new Map();
  for (const it of items) {
    const t = tsOf(it.publishedAt) ?? tsOf(it.capturedAt);
    if (t === null || t < cut) continue;
    for (const s of it.symbols || []) {
      const cur = m.get(s) || { count: 0, official: 0, enforcement: 0, latestAt: null };
      cur.count++; if (it.tier === 'A1') cur.official++; if (it.enforcement) cur.enforcement++;
      if (!cur.latestAt || t > Date.parse(cur.latestAt)) cur.latestAt = iso(t);
      m.set(s, cur);
    }
  }
  return m;
}

module.exports = { SOURCES, hostOf, linkCheck, fromMedia, fromFiling, relate, collect, forSymbol, summaryBySymbol, enforcement };
