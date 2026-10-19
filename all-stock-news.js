'use strict';
/**
 * all-stock-news — pure F&O-stock news clustering and risk labels.
 *
 * `LOW_SPREAD` means the collectors saw the material story at only one independent
 * source. It is coverage metadata, never evidence that news was suppressed or true.
 */
const fraud = require('./fraud-radar');

const CATEGORY = Object.freeze({
  ALL: 'ALL', COURT_LEGAL: 'COURT_LEGAL', FRAUD_GOVERNANCE: 'FRAUD_GOVERNANCE',
  CEO_MANAGEMENT: 'CEO_MANAGEMENT', EMPLOYEE_LABOUR: 'EMPLOYEE_LABOUR', GENERAL: 'GENERAL',
});
const SPECIAL = new Set([CATEGORY.COURT_LEGAL, CATEGORY.FRAUD_GOVERNANCE, CATEGORY.CEO_MANAGEMENT, CATEGORY.EMPLOYEE_LABOUR]);
const STOP = new Set('a an and are as at be by for from has have in into is its of on or says said the to under with'.split(' '));
const COURT = /\b(?:supreme court|high court|district court|court case|court order|lawsuit|litigation|legal proceedings?|petition|writ petition|criminal case|civil case|arbitration|tribunal|nclat|nclt|fir\b|first information report|summons?|subpoena|prosecution|charge ?sheet|bail|convicted|criminal conviction|acquitt(?:ed|al)|legal settlement|settlement agreement|settles? (?:a )?(?:lawsuit|case|dispute))\b/i;
const MANAGEMENT_ROLE = /\b(?:ceo|chief executive(?: officer)?|cfo|chief financial officer|managing director|whole[- ]time director|chair(?:man|person)|promoter|independent director|company secretary|senior management|key managerial personnel|kmp)\b/i;
const MANAGEMENT_ACTION = /\b(?:appoint(?:s|ed|ment)?|reappoint(?:s|ed|ment)?|name[sd]?|resign(?:s|ed|ation)?|steps? down|quit(?:s|ting)?|retires?|retirement|remove[sd]?|sack(?:s|ed)?|oust(?:s|ed|er)?|succession|elevat(?:e|es|ed|ion)|joins?|exit(?:s|ed)?|change(?:s|d)?|transition|stake sale|pledge[sd]?|dilut(?:e|es|ed|ion))\b/i;
const EMPLOYEE = /\b(?:employees?|workforce|staff|workers?|labour|labor|layoffs?|laid off|retrenchment|factory accident|industrial accident|workplace (?:accident|safety|misconduct|harassment)|employee misconduct|employee fraud|wage dispute|trade union|workers? union|employee union|union action|union dispute|union members)\b|\b(?:workers?|employees?|labour|labor|union)\b[^.]{0,24}\bstrike\b|\bstrike\b[^.]{0,24}\b(?:by|of) (?:workers?|employees?|labour|labor|union)\b/i;
const CORRECTION = /\b(?:correction|corrigendum|clarification|withdrawn?|retraction|revised disclosure|erratum)\b/i;

function timeOf(x) {
  const t = Date.parse((x && (x.publishedAt || x.capturedAt || x.writtenAt)) || 0);
  return Number.isFinite(t) ? t : null;
}
function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function tokens(title) { return new Set(norm(title).split(' ').filter((x) => x.length > 2 && !STOP.has(x))); }
function overlap(a, b) {
  if (!a.size || !b.size) return 0;
  let n = 0; for (const x of a) if (b.has(x)) n++;
  return n / Math.max(a.size, b.size);
}
function sourceKey(item) {
  try { if (item.url) return new URL(item.url).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { void e; /* malformed URL stays named below */ }
  return String(item.source || item.sourceName || (item.tier === 'A1' ? 'nse-official' : 'unknown')).toLowerCase();
}
function categoriesOf(item, redFlag) {
  const text = `${item.title || ''} ${item.category || ''}`;
  const out = [];
  if (COURT.test(text) || (item.enforcement && item.enforcement.kind === 'OTHER_LEGAL')) out.push(CATEGORY.COURT_LEGAL);
  if (redFlag) out.push(CATEGORY.FRAUD_GOVERNANCE);
  if (MANAGEMENT_ROLE.test(text) && (MANAGEMENT_ACTION.test(text) || item.tier === 'A1' || item.kind === 'FILING')) out.push(CATEGORY.CEO_MANAGEMENT);
  if (EMPLOYEE.test(text)) out.push(CATEGORY.EMPLOYEE_LABOUR);
  return out.length ? [...new Set(out)] : [CATEGORY.GENERAL];
}
function statusOf(item, redFlag) {
  const e = item.enforcement || {};
  if ((redFlag && redFlag.closed) || e.status === 'CLOSED') return 'CLOSED';
  if (e.status === 'ORDERED') return 'ORDERED';
  if (e.status === 'CLAIMED' || e.status === 'APPEAL') return e.status;
  if (item.tier === 'A1' || item.kind === 'FILING') return 'OFFICIAL_DISCLOSURE';
  return 'MEDIA_REPORT';
}
function materialScore(item, cats, redFlag) {
  let n = Number.isFinite(Number(item.impactScore)) ? Math.min(75, Math.max(0, Number(item.impactScore) * 0.75)) : 0;
  if (item.tier === 'A1' || item.kind === 'FILING') n += 28;
  if (cats.includes(CATEGORY.COURT_LEGAL)) n += 30;
  if (cats.includes(CATEGORY.FRAUD_GOVERNANCE)) n += 25;
  if (cats.includes(CATEGORY.CEO_MANAGEMENT)) n += 18;
  if (cats.includes(CATEGORY.EMPLOYEE_LABOUR)) n += 18;
  if (item.enforcement) n += 12;
  if (redFlag) n += redFlag.severity === 'HIGH' ? 28 : redFlag.severity === 'MEDIUM' ? 18 : redFlag.severity === 'LOW' ? 8 : 0;
  if (statusOf(item, redFlag) === 'CLOSED') n = Math.min(n, 45);
  return Math.min(100, Math.round(n));
}
function sameStory(a, b) {
  if (a.correction || b.correction) return false;
  if (a.duplicateIds.has(b.id) || (b.duplicateOf && a.ids.has(b.duplicateOf))) return true;
  if (![...a.symbolSet].some((s) => b.symbols.includes(s))) return false;
  if (!a.official && !b.official && a.normalizedTitle && a.normalizedTitle === b.normalizedTitle) return true;
  if (Math.abs(a.atMs - b.atMs) > 36 * 3600e3) return false;
  return overlap(a.titleTokens, b.titleTokens) >= 0.6;
}
function mergeCluster(cluster, row) {
  cluster.items.push(row.item); cluster.ids.add(row.id); if (row.duplicateOf) cluster.duplicateIds.add(row.duplicateOf);
  for (const s of row.symbols) cluster.symbolSet.add(s);
  for (const c of row.categories) cluster.categorySet.add(c);
  cluster.sourceMap.set(row.source.key, row.source);
  if (row.atMs > cluster.atMs) { cluster.atMs = row.atMs; cluster.primary = row; cluster.titleTokens = row.titleTokens; }
  cluster.score = Math.max(cluster.score, row.score);
  cluster.official = cluster.official || row.official;
  if (row.redFlag && (!cluster.redFlag || ({ HIGH: 4, MEDIUM: 3, LOW: 2, CLOSED: 1 }[row.redFlag.severity] || 0) > ({ HIGH: 4, MEDIUM: 3, LOW: 2, CLOSED: 1 }[cluster.redFlag.severity] || 0))) cluster.redFlag = row.redFlag;
}

function build(items, { symbols = [], now = Date.now(), hours = 168, category = 'ALL', symbol = '', spread = 'ALL' } = {}) {
  const allowed = new Set((symbols || []).map((x) => String(x).toUpperCase()));
  const safeHours = Math.max(1, Math.min(168, Number(hours) || 168));
  const cut = now - safeHours * 3600e3;
  const prepared = [];
  for (const item of items || []) {
    const atMs = timeOf(item); if (atMs === null || atMs < cut || atMs > now + 60000) continue;
    const syms = [...new Set((item.symbols || item.stocks || []).map((x) => String(x).toUpperCase()).filter((x) => allowed.has(x)))];
    if (!syms.length || !item.title) continue;
    const redFlag = fraud.classify(item);
    const cats = categoriesOf(item, redFlag);
    const source = { key: sourceKey(item), name: item.sourceName || item.source || 'Unknown source', url: item.url || null,
      official: item.tier === 'A1' || item.kind === 'FILING' };
    prepared.push({ id: String(item.id || `${source.key}:${atMs}:${norm(item.title)}`), duplicateOf: item.duplicateOf || null,
      item, title: String(item.title), normalizedTitle: norm(item.title), titleTokens: tokens(item.title), atMs, symbols: syms, categories: cats,
      redFlag, official: source.official, correction: CORRECTION.test(`${item.title} ${item.category || ''}`), source,
      score: materialScore(item, cats, redFlag) });
  }
  prepared.sort((a, b) => b.atMs - a.atMs);
  const clusters = [];
  for (const row of prepared) {
    let c = clusters.find((x) => sameStory(x, row));
    if (!c) {
      c = { primary: row, atMs: row.atMs, titleTokens: row.titleTokens, normalizedTitle: row.normalizedTitle, correction: row.correction,
        items: [], ids: new Set(), duplicateIds: new Set(row.duplicateOf ? [row.duplicateOf] : []), symbolSet: new Set(),
        categorySet: new Set(), sourceMap: new Map(), score: 0, official: false, redFlag: null };
      clusters.push(c);
    }
    mergeCluster(c, row);
  }
  let rows = clusters.map((c) => {
    const p = c.primary; const sources = [...c.sourceMap.values()];
    const independentSources = sources.length;
    const material = c.score >= 60;
    return { id: p.id, at: new Date(c.atMs).toISOString(), title: p.title, symbols: [...c.symbolSet].sort(),
      categories: [...c.categorySet], status: statusOf(p.item, c.redFlag), official: c.official, correction: c.correction,
      score: c.score, material, spread: material && independentSources <= 1 ? 'LOW_SPREAD' : independentSources > 1 ? 'MULTI_SOURCE' : 'SINGLE_SOURCE',
      independentSources, sources, redFlag: c.redFlag, enforcement: p.item.enforcement || null,
      publishedAt: p.item.publishedAt || null, firstSeenAt: p.item.capturedAt || p.item.writtenAt || null,
      duplicateItems: Math.max(0, c.items.length - independentSources) };
  });
  const wantSymbol = String(symbol || '').toUpperCase();
  const wantCategory = String(category || 'ALL').toUpperCase();
  const wantSpread = String(spread || 'ALL').toUpperCase();
  if (wantSymbol) rows = rows.filter((r) => r.symbols.includes(wantSymbol));
  if (wantCategory !== 'ALL') rows = rows.filter((r) => r.categories.includes(wantCategory));
  if (wantSpread !== 'ALL') rows = rows.filter((r) => r.spread === wantSpread);
  rows.sort((a, b) => (b.spread === 'LOW_SPREAD') - (a.spread === 'LOW_SPREAD') || b.score - a.score || Date.parse(b.at) - Date.parse(a.at));
  const stockMap = new Map();
  for (const row of rows) for (const s of row.symbols) {
    let x = stockMap.get(s);
    if (!x) { x = { symbol: s, total: 0, official: 0, lowSpread: 0, courtLegal: 0, fraudGovernance: 0, management: 0, employee: 0, maxScore: 0, latestAt: null }; stockMap.set(s, x); }
    x.total++; x.official += row.official ? 1 : 0; x.lowSpread += row.spread === 'LOW_SPREAD' ? 1 : 0;
    x.courtLegal += row.categories.includes(CATEGORY.COURT_LEGAL) ? 1 : 0;
    x.fraudGovernance += row.categories.includes(CATEGORY.FRAUD_GOVERNANCE) ? 1 : 0;
    x.management += row.categories.includes(CATEGORY.CEO_MANAGEMENT) ? 1 : 0;
    x.employee += row.categories.includes(CATEGORY.EMPLOYEE_LABOUR) ? 1 : 0;
    x.maxScore = Math.max(x.maxScore, row.score || 0);
    if (!x.latestAt || Date.parse(row.at) > Date.parse(x.latestAt)) x.latestAt = row.at;
  }
  const stockSummaries = [...stockMap.values()].sort((a, b) => b.lowSpread - a.lowSpread || b.maxScore - a.maxScore || b.total - a.total || a.symbol.localeCompare(b.symbol));
  return { hours: safeHours, total: rows.length, stockCount: stockSummaries.length, stockSummaries, counts: {
    official: rows.filter((r) => r.official).length, lowSpread: rows.filter((r) => r.spread === 'LOW_SPREAD').length,
    courtLegal: rows.filter((r) => r.categories.includes(CATEGORY.COURT_LEGAL)).length,
    fraudGovernance: rows.filter((r) => r.categories.includes(CATEGORY.FRAUD_GOVERNANCE)).length,
    management: rows.filter((r) => r.categories.includes(CATEGORY.CEO_MANAGEMENT)).length,
    employee: rows.filter((r) => r.categories.includes(CATEGORY.EMPLOYEE_LABOUR)).length,
  }, rows };
}

module.exports = { build, categoriesOf, materialScore, sourceKey, CATEGORY, SPECIAL };
