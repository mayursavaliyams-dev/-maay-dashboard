'use strict';
/**
 * tools/rss-discover.js — find RSS/Atom feeds for the hosts in the owner's source-link file. READ ONLY.
 * Usage: node tools/rss-discover.js "<links.txt>" [outDir]
 * For each unique host: robots.txt check -> homepage -> <link rel="alternate" type="application/(rss|atom)+xml">
 * autodiscovery; if none, probe a few common paths. A candidate counts only if the body really parses as a feed
 * (<rss / <feed / <rdf:RDF with at least one item). Uses source-links/safe-fetch (public addresses only, no cookies,
 * honest User-Agent). No AI call, no Dhan call, no login, no CAPTCHA bypass.
 */
const fs = require('fs');
const path = require('path');
const { safeGet, UA } = require('../source-links/safe-fetch');
const robots = require('../source-links/robots');

const file = process.argv[2];
const outDir = process.argv[3] || path.join(__dirname, '..', 'data', 'source-links', 'rss-discover');
if (!file) { console.error('usage: node tools/rss-discover.js <links.txt> [outDir]'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });

const PROBES = ['/rss', '/feed', '/rss.xml', '/feed.xml', '/atom.xml', '/feeds', '/rss/'];
const hosts = new Map(); // host -> { n, scheme }
for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
  let u; try { u = new URL(line.trim()); } catch (_) { continue; }
  if (!/^https?:$/.test(u.protocol)) continue;
  const h = hosts.get(u.host) || { n: 0, scheme: u.protocol };
  h.n++; hosts.set(u.host, h);
}

const get = (url, maxBytes) => safeGet(url, { timeoutMs: 12000, maxBytes }).catch((e) => ({ ok: false, error: e.message }));

function feedInfo(buf) {
  const s = buf ? buf.toString('utf8', 0, Math.min(buf.length, 400000)) : '';
  const head = s.slice(0, 3000);
  const kind = /<rss[\s>]/i.test(head) ? 'rss' : /<feed[\s>]/i.test(head) ? 'atom' : /<rdf:RDF[\s>]/i.test(head) ? 'rdf' : null;
  if (!kind) return null;
  const items = (s.match(kind === 'atom' ? /<entry[\s>]/gi : /<item[\s>]/gi) || []).length;
  const t = /<title[^>]*>\s*(?:<!\[CDATA\[)?([^<\]]{1,120})/i.exec(s);
  const d = /<(?:pubDate|updated|dc:date|lastBuildDate)[^>]*>([^<]{4,60})</i.exec(s);
  return { kind, items, title: t ? t[1].trim() : null, latest: d ? d[1].trim() : null };
}

function discover(html, base) {
  const out = [];
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel\s*=\s*["']?[^"'>]*alternate/i.test(tag)) continue;
    if (!/type\s*=\s*["']?application\/(rss|atom)\+xml/i.test(tag)) continue;
    const h = /href\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!h) continue;
    try { out.push(new URL(h[1].replace(/&amp;/g, '&'), base).href); } catch (_) { /* bad href */ }
  }
  return [...new Set(out)].slice(0, 6);
}

async function one(host, meta) {
  const origin = `${meta.scheme}//${host}`;
  const row = { host, links: meta.n, status: null, feeds: [], note: null };
  let groups = null;
  const rb = await get(origin + '/robots.txt', 300000);
  if (rb.ok && rb.status === 200 && rb.bytes) { try { groups = robots.parse(rb.bytes.toString('utf8')); } catch (_) { groups = null; } }
  const allowed = (p) => { if (!groups) return true; try { const r = robots.check(groups, p); return r === true || (r && r.allowed !== false); } catch (_) { return true; } };
  if (!allowed('/')) { row.status = 'robots_disallowed'; return row; }

  const home = await get(origin + '/', 1500000);
  if (!home.ok || !home.bytes) { row.status = home.status ? 'http_' + home.status : 'unreachable'; row.note = home.errorKind || home.error || null; }
  let cands = [];
  if (home.ok && home.bytes) {
    const direct = feedInfo(home.bytes);
    if (direct && direct.items) { row.feeds.push({ url: home.finalUrl || origin + '/', via: 'homepage', ...direct }); }
    cands = discover(home.bytes.toString('utf8', 0, Math.min(home.bytes.length, 1500000)), home.finalUrl || origin + '/');
  }
  const via = cands.length ? 'autodiscovery' : 'probe';
  if (!cands.length && row.status !== 'unreachable') cands = PROBES.map((p) => origin + p);
  for (const c of cands) {
    let p; try { p = new URL(c); } catch (_) { continue; }
    if (p.host === host && !allowed(p.pathname + p.search)) continue;
    const r = await get(c, 600000);
    if (!r.ok || !r.bytes) continue;
    const info = feedInfo(r.bytes);
    if (info && info.items > 0 && !row.feeds.some((f) => f.url === (r.finalUrl || c))) row.feeds.push({ url: r.finalUrl || c, via, ...info });
    if (via === 'probe' && row.feeds.length) break;
  }
  if (row.feeds.length) row.status = 'feed_found';
  else if (!row.status) row.status = 'no_feed';
  return row;
}

(async () => {
  const list = [...hosts.entries()].sort((a, b) => b[1].n - a[1].n);
  const rows = []; let i = 0;
  const worker = async () => {
    while (i < list.length) {
      const [host, meta] = list[i++];
      let row; try { row = await one(host, meta); } catch (e) { row = { host, links: meta.n, status: 'error', feeds: [], note: e.message }; }
      rows.push(row);
      if (rows.length % 25 === 0) console.error(`${rows.length}/${list.length}`);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  rows.sort((a, b) => b.links - a.links);
  const count = {}; for (const r of rows) count[r.status] = (count[r.status] || 0) + 1;
  const feeds = rows.flatMap((r) => r.feeds.map((f) => ({ host: r.host, links: r.links, ...f })));
  fs.writeFileSync(path.join(outDir, 'rss-discover.json'), JSON.stringify({ at: new Date().toISOString(), ua: UA, hosts: rows.length, count, rows }, null, 1));
  const csv = ['host,links_in_file,feed_url,via,kind,items,latest,title']
    .concat(feeds.map((f) => [f.host, f.links, f.url, f.via, f.kind, f.items, f.latest || '', (f.title || '').replace(/"/g, "'")].map((v) => `"${v}"`).join(',')));
  fs.writeFileSync(path.join(outDir, 'rss-feeds.csv'), csv.join('\n') + '\n');
  console.log(JSON.stringify({ hosts: rows.length, count, feeds: feeds.length }));
})();
