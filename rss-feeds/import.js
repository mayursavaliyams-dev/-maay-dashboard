'use strict';
/**
 * rss-feeds/import.js — build the v2 engine feed list from (1) the live v1 list config/rss-feeds.json, (2) the owner's
 * audit (data/rss-feeds/imports/audit-20261126/: 01_feed_master.csv, all_verified.opml, 02_direct_links_NO_IMPORT.csv,
 * 07_Five_Feeder_errors.csv) and (3) the owner's Google News per-stock OPML (data/rss-feeds/imports/opml-v3/*.opml).
 *
 *   node rss-feeds/import.js [--dry-run]      → data/rss-feeds/engine/feeds.json (+ import-report.json)
 *
 * Precedence: v1 (keeps id, enabled, macro) > audit > v3. Dedupe on a normalised URL (scheme / www / trailing slash
 * ignored, query kept). NO_IMPORT direct links are never added. Feeder "error" rows are flagged, not dropped
 * (the audit found all five answering 200 with items).
 * Tiers (scheduler.js): T0 exchange/regulator/filings · T1 major Indian business news · T2 fast Google News folders ·
 * T3 general · T4 other Google News folders · T5 NAV / dormant / >90-day-old / retired.
 * Default enable: v1 flag as is; audit rows in all_verified.opml (the audit's 445 verified) ON; other audit rows OFF;
 * Google News folders P01 plain name, P11 filing-summary, P14/P15 movers, P16 corporate action ON (1,090 feeds — what one
 * polite news.google.com budget can serve ~hourly); the other 26 folders OFF until the 429 rate is measured.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const IMP = path.join(ROOT, 'data', 'rss-feeds', 'imports');
const ENGINE = path.join(ROOT, 'data', 'rss-feeds', 'engine');

function parseCsv(text) {
  const t = String(text).replace(/^﻿/, ''); const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const h = rows.shift() || [];
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i] ?? ''])));
}
const dec = (s) => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'");
/** OPML → [{url, title, folder}] (one folder level, as Feeder / the owner's files write it) */
function parseOpml(xml) {
  const out = []; let folder = null;
  for (const m of String(xml).matchAll(/<outline\b([^>]*?)(\/?)>|<\/outline>/g)) {
    if (m[0] === '</outline>') { continue; }
    const attrs = {}; for (const a of m[1].matchAll(/(\w+)="([^"]*)"/g)) attrs[a[1]] = dec(a[2]);
    if (attrs.xmlUrl) out.push({ url: attrs.xmlUrl.trim(), title: attrs.title || attrs.text || attrs.xmlUrl, folder });
    else if (m[2] !== '/') folder = attrs.title || attrs.text || folder;
  }
  return out;
}
function normUrl(u) {
  try { const x = new URL(String(u).trim()); return `${x.hostname.toLowerCase().replace(/^www\./, '')}${x.pathname.replace(/\/+$/, '')}${x.search}`; } catch (_) { return null; }
}
const idOf = (u) => crypto.createHash('sha1').update(String(u)).digest('hex').slice(0, 10);
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch (_) { return ''; } };

const MAJOR_IN = /(^|\.)(economictimes\.indiatimes\.com|business-standard\.com|livemint\.com|moneycontrol\.com|cnbctv18\.com|financialexpress\.com|thehindubusinessline\.com|ndtvprofit\.com|businesstoday\.in|zeebiz\.com|reuters\.com)$/i;
const OFFICIAL_IN = /(^|\.)(nseindia\.com|nseindia\.in|bseindia\.com|sebi\.gov\.in|rbi\.org\.in|mcxindia\.com|pib\.gov\.in|cci\.gov\.in|nsdl\.co\.in|cdslindia\.com)$/i;
const GN_FAST = /^V3 — (P01|P11|P14|P15|P16)\b/;

function tierForAudit(r, host) {
  const ps = String(r.publication_status || ''), cat = String(r.category || ''), kind = String(r.kind || '');
  if (/retired|historical/i.test(ps) || /older than 90 days/i.test(ps) || /valuation or reference/i.test(ps) || /fund data/i.test(kind) || /AMFI/.test(cat)) return 'T5';
  if (/aggregated news search/i.test(kind) || /news\.google\.com/.test(host)) return 'T4';
  if (OFFICIAL_IN.test(host) || /એક્સચેન્જ અને ફાઇલિંગ|નિયમન અને અદાલત/.test(cat)) return 'T0';
  if (MAJOR_IN.test(host)) return 'T1';
  return 'T3';
}
function tierForV1(f, host) {
  if (/AMFI/.test(f.category || '')) return 'T5';
  if (/news\.google\.com/.test(host)) return 'T4';
  if (OFFICIAL_IN.test(host) || /એક્સચેન્જ|કોર્ટ, કેસ અને નિયમન/.test(f.category || '')) return 'T0';
  if (MAJOR_IN.test(host)) return 'T1';
  return 'T3';
}

function build({ root = ROOT } = {}) {
  const imp = path.join(root, 'data', 'rss-feeds', 'imports');
  const report = { at: new Date().toISOString(), sources: {}, skipped: { noImport: 0, badUrl: 0, duplicate: 0 }, byTier: {}, byOrigin: {} };
  const byKey = new Map();
  const put = (feed) => {
    const k = normUrl(feed.url); if (!k) { report.skipped.badUrl++; return; }
    if (byKey.has(k)) {
      report.skipped.duplicate++; const ex = byKey.get(k); ex.alsoIn = [...new Set([...(ex.alsoIn || []), feed.origin])];
      for (const f of ['priority', 'kind', 'impact', 'publication', 'auditId']) if (!ex[f] && feed[f]) ex[f] = feed[f];
      /* the 26-11 audit verified it (HTTP 200, parsed, dated items ≤ 90 days): on, even if the older v1 F&O-match rule left it off */
      if (feed.origin === 'audit' && feed.enabled && !ex.enabled) { ex.enabled = true; ex.enableWhy = 'audit 26-11 verified'; }
      if (feed.origin === 'audit' && feed.tier && ex.origin === 'v1' && feed.tier < ex.tier) ex.tier = feed.tier;
      return;
    }
    byKey.set(k, feed);
  };
  const noImport = new Set();
  try { for (const r of parseCsv(fs.readFileSync(path.join(imp, 'audit-20261126', '02_direct_links_NO_IMPORT.csv'), 'utf8'))) { const k = normUrl(r.url); if (k) noImport.add(k); } } catch (_) { report.sources.noImport = 'missing'; }
  const feederErr = new Set();
  try { for (const r of parseCsv(fs.readFileSync(path.join(imp, 'audit-20261126', '07_Five_Feeder_errors.csv'), 'utf8'))) { const k = normUrl(r.url); if (k) feederErr.add(k); } } catch (_) { /* optional */ }

  /* 1 — v1 live list */
  let v1 = []; try { v1 = JSON.parse(fs.readFileSync(path.join(root, 'config', 'rss-feeds.json'), 'utf8')); } catch (_) { v1 = []; }
  for (const f of v1.filter((x) => !x.archived)) {
    const host = hostOf(f.url);
    put({ id: f.id, url: f.url, name: f.name, host, origin: 'v1', category: f.category || null, enabled: !!f.enabled, macro: !!f.macro, tier: tierForV1(f, host), priority: null, kind: null });
  }
  report.sources.v1 = v1.length;

  /* 2 — audit master (+ which are in all_verified.opml) */
  const verified = new Set();
  try { for (const o of parseOpml(fs.readFileSync(path.join(imp, 'audit-20261126', 'all_verified.opml'), 'utf8'))) { const k = normUrl(o.url); if (k) verified.add(k); } } catch (_) { report.sources.verifiedOpml = 'missing'; }
  let master = [];
  try { master = parseCsv(fs.readFileSync(path.join(imp, 'audit-20261126', '01_feed_master.csv'), 'utf8')); } catch (_) { report.sources.master = 'missing'; }
  for (const r of master) {
    const url = String(r.url || '').trim(); const k = normUrl(url);
    if (!url || !k) { report.skipped.badUrl++; continue; }
    if (noImport.has(k)) { report.skipped.noImport++; continue; }
    const host = hostOf(url);
    put({ id: idOf(url), url, name: r.source || url, host, origin: 'audit', auditId: r.source_id, category: r.category || null, priority: r.priority || null, kind: r.kind || null,
      impact: r.india_impact || null, publication: r.publication_status || null, rawStatus: r.raw_status || null, enabled: verified.has(k), tier: tierForAudit(r, host),
      feederError: feederErr.has(k) || undefined });
  }
  report.sources.audit = master.length; report.sources.auditVerified = verified.size;

  /* 3 — Google News per-stock OPML v3 */
  let v3n = 0;
  let files = []; try { files = fs.readdirSync(path.join(imp, 'opml-v3')).filter((f) => f.endsWith('.opml')).sort(); } catch (_) { report.sources.v3 = 'missing'; }
  for (const f of files) {
    for (const o of parseOpml(fs.readFileSync(path.join(imp, 'opml-v3', f), 'utf8'))) {
      v3n++;
      const m = String(o.title).match(/^([A-Z0-9&-]+)\s+—\s+/);
      const folder = o.folder || '';
      const perStock = /^V3 — P\d+/.test(folder);
      put({ id: idOf(o.url), url: o.url, name: o.title, host: hostOf(o.url), origin: 'opml-v3', category: folder, kind: 'aggregated news search', priority: 'aggregator',
        hintSym: perStock && m ? m[1] : null, enabled: GN_FAST.test(folder), tier: GN_FAST.test(folder) ? 'T2' : 'T4' });
    }
  }
  report.sources.v3 = v3n;

  const feeds = [...byKey.values()];
  for (const f of feeds) {
    const t = report.byTier[f.tier] || (report.byTier[f.tier] = { feeds: 0, enabled: 0 }); t.feeds++; if (f.enabled) t.enabled++;
    const o = report.byOrigin[f.origin] || (report.byOrigin[f.origin] = { feeds: 0, enabled: 0 }); o.feeds++; if (f.enabled) o.enabled++;
  }
  report.total = feeds.length; report.enabled = feeds.filter((f) => f.enabled).length;
  report.hosts = new Set(feeds.map((f) => f.host)).size;
  return { feeds, report };
}

function write({ root = ROOT, dryRun = false } = {}) {
  const { feeds, report } = build({ root });
  if (!dryRun) {
    const dir = path.join(root, 'data', 'rss-feeds', 'engine'); fs.mkdirSync(dir, { recursive: true });
    const sw = require('../safe-write');
    /* keep owner changes made in the v2 list (enabled flips) for feeds that already exist */
    let prev = []; try { prev = JSON.parse(fs.readFileSync(path.join(dir, 'feeds.json'), 'utf8')); } catch (_) { prev = []; }
    const prevById = new Map(prev.map((f) => [f.id, f]));
    for (const f of feeds) { const p = prevById.get(f.id); if (p && p.ownerSet) { f.enabled = p.enabled; f.ownerSet = true; } }
    sw.writeFileAtomicSync(path.join(dir, 'feeds.json'), JSON.stringify(feeds));
    sw.writeFileAtomicSync(path.join(dir, 'import-report.json'), JSON.stringify(report, null, 1));
  }
  return report;
}

if (require.main === module) {
  const r = write({ dryRun: process.argv.includes('--dry-run') });
  console.log(JSON.stringify(r, null, 1));
}
module.exports = { build, write, parseCsv, parseOpml, normUrl, tierForAudit, GN_FAST, ENGINE, IMP };
