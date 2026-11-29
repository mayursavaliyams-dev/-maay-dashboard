'use strict';
/**
 * rss-feeds/engine.js — the v2 RSS engine, run as a SEPARATE child process by rss-feeds/mount.js (so 5,000–15,000
 * feeds never share the bot's event loop). INFO_ONLY: reads public feeds, writes files, never orders, never calls AI.
 * Feed text is UNTRUSTED data — only parsed, compared and stored.
 *
 *   in    data/rss-feeds/engine/feeds.json (rss-feeds/import.js; rebuilt when it or config/rss-feeds.json changes)
 *         config/rss-engine.json (concurrency, host rules, night factor)
 *   out   <newsDir>/<IST day>.jsonl          ONE-SIDE news archive rows (same contract as v1 + engine fields), only
 *                                            EXACT issuer matches (title names the issuer) and macro MARKET rows,
 *                                            one row per story-cluster per symbol
 *         data/rss-feeds/engine/items-<day>.jsonl   every NEW article (matched or not) for analysis / precision checks
 *         data/rss-feeds/engine/stats.json   every 10 s (scheduler + analysis + memory + event-loop delay)
 *         data/rss-feeds/engine/state.json   every 60 s (etag / last-modified / interval / fails per feed) → restart resumes
 *         data/rss-feeds/engine/seen.json    every 5 min (article keys, 14-day TTL)
 *   A feed's FIRST successful fetch is BACKLOG (backlog:true): it never tags an alert (ORDER-1725 #3 rule).
 */
const fs = require('fs');
const path = require('path');
const { monitorEventLoopDelay } = require('perf_hooks');
const C = require('./core');
const A = require('./analyze');
const { FeedScheduler } = require('./scheduler');
const IMPORT = require('./import');

const IST = 330 * 60e3;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const istMin = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

function readJson(f, fb) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return fb; } }
const mtime = (f) => { try { return fs.statSync(f).mtimeMs; } catch (_) { return 0; } };

function createEngine(o = {}) {
  const root = o.root || path.join(__dirname, '..');
  const dir = o.engineDir || path.join(root, 'data', 'rss-feeds', 'engine');
  const newsDir = o.newsDir || path.join(root, 'data', 'oneside-store', 'news');
  const v1File = o.v1File || path.join(root, 'config', 'rss-feeds.json');
  const cfgFile = o.configFile || path.join(root, 'config', 'rss-engine.json');
  const issuersFile = o.issuersFile || path.join(root, 'data', 'rss-feeds', 'imports', 'audit-20261126', '05_NSE_FO_issuers_218.csv');
  const aliasesFile = o.aliasesFile || path.join(root, 'config', 'symbol-aliases.json');
  const now = o.now || (() => Date.now());
  const get = o.safeGet || C.safeGet;
  const sw = require('../safe-write');
  fs.mkdirSync(dir, { recursive: true });
  const cfg = { concurrency: 32, nightFactor: 2, hostRules: {}, ...readJson(cfgFile, {}) };

  /* analysis */
  const issuers = (() => { try { return IMPORT.parseCsv(fs.readFileSync(issuersFile, 'utf8')).map((r) => ({ symbol: r.nse_symbol, issuer: r.issuer, isin: r.isin })); } catch (_) { return []; } })();
  let aliasMatcher = o.aliasMatcher || null;
  if (!aliasMatcher) {
    try { const al = readJson(aliasesFile, {}); delete al._doc; aliasMatcher = require('../news-engine/engines/news/match').buildMatcher({ extraAliases: al }); } catch (_) { aliasMatcher = null; }
  }
  const matcher = new A.IssuerMatcher({ issuers, aliasMatcher });
  const seen = A.Seen.from(readJson(path.join(dir, 'seen.json'), {}), { cap: 300000 });
  const clusters = new A.StoryClusters();
  const written = new Map();   // `${clusterId}|${sym}` → t   (one archive row per story per symbol)
  const AS = { items: 0, newItems: 0, dupArticles: 0, clusterRepeats: 0, rows: 0, backlogRows: 0, bySpec: { EXACT: 0, DESC: 0, HINT: 0, NONE: 0 }, parseErrors: 0 };

  const appendLines = (file, rows) => { if (!rows.length) return; fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n'); };

  let feedsById = new Map();
  const sched = new FeedScheduler({
    now, concurrency: cfg.concurrency, hostRules: cfg.hostRules,
    timeFactor: (t, s) => (['T0', 'T1', 'T2'].includes(s.tier) && (istMin(t) < 7 * 60 + 30 || istMin(t) >= 23 * 60 + 30) ? cfg.nightFactor : 1),
    fetchFeed: async (feed, cond) => {
      const st = sched.feeds.get(feed.id); const firstEver = !st || !st.lastOkAt;
      const r = await get(feed.url, { etag: cond.etag, lastModified: cond.lastModified, timeoutMs: 10000, maxBytes: 2 * 1024 * 1024, maxRedirects: 3 });
      if (!r.ok) return { ok: false, status: r.status, kind: r.kind, error: r.error };
      if (r.notModified) return { ok: true, notModified: true, headers: r.headers };
      const p = C.parseFeed(r.text);
      if (!p.ok) { AS.parseErrors++; return { ok: false, kind: 'PARSE', error: p.error }; }
      const t = now(); let fresh = 0; const itemRows = [], newsRows = new Map();
      const rel = A.reliabilityOf(feed), low = A.isLowSpecificity(feed);
      for (const it of p.items) {
        if (!it.title) continue; AS.items++;
        const key = A.canonicalKey(it);
        if (!seen.add(key, t)) { AS.dupArticles++; continue; }
        fresh++; AS.newItems++;
        const tPub = typeof it.t === 'number' && it.t <= t + 10 * 60e3 ? it.t : null;
        const m = feed.macro ? { syms: ['MARKET'], specificity: 'EXACT' } : matcher.match(it, { hintSym: feed.hintSym || null, lowSpecificity: low });
        const cl = clusters.add({ title: it.title, source: feed.host || feed.id, t: tPub ?? t, syms: m.syms });
        if (fresh % 25 === 0) await new Promise((r) => setImmediate(r));   // big cold feeds: let timers / other fetches breathe
        AS.bySpec[m.specificity] = (AS.bySpec[m.specificity] || 0) + 1;
        itemRows.push({ t: tPub, receivedAt: t, feedId: feed.id, host: feed.host, title: String(it.title).slice(0, 300), url: it.link || null, key, clusterId: cl.clusterId, sources: cl.sources,
          syms: m.syms, specificity: m.specificity, hintSym: feed.hintSym || null, rel, backlog: firstEver || undefined });
        /* only EXACT (the title names the issuer) reaches the ONE-SIDE news archive: on held news 24–26 Nov, EXACT was
           79 / 80 right, DESC (named only in the description) 10 / 16 — DESC / HINT stay in the items log for review */
        if (!m.syms.length || m.specificity !== 'EXACT') continue;
        for (const row of C.toNews(it, m.syms, { feedName: feed.name || feed.host, receivedAt: t })) {
          const wk = `${cl.clusterId}|${row.sym}`;
          if (written.has(wk)) { AS.clusterRepeats++; continue; }
          written.set(wk, t);
          const out = { ...row, key, feedId: feed.id, engine: 'v2', clusterId: cl.clusterId, sources: cl.sources, reliability: rel, specificity: m.specificity, ...(firstEver ? { backlog: true } : {}) };
          if (firstEver) AS.backlogRows++;
          const d = istDay(out.t); if (!newsRows.has(d)) newsRows.set(d, []); newsRows.get(d).push(out);
        }
      }
      appendLines(path.join(dir, `items-${istDay(t)}.jsonl`), itemRows);
      for (const [d, rows] of newsRows) { appendLines(path.join(newsDir, `${d}.jsonl`), rows); AS.rows += rows.length; }
      return { ok: true, newItems: fresh, headers: r.headers };
    },
  });

  function loadFeeds() {
    let feeds = readJson(path.join(dir, 'feeds.json'), null);
    if (!Array.isArray(feeds)) { IMPORT.write({ root }); feeds = readJson(path.join(dir, 'feeds.json'), []); }
    const saved = readJson(path.join(dir, 'state.json'), {});
    const ids = new Set();
    for (const f of feeds) {
      if (!f || !f.id || !f.url || !C.checkUrl(f.url).ok) continue;
      ids.add(f.id); feedsById.set(f.id, f);
      sched.upsert(f, saved[f.id]);
    }
    for (const id of [...sched.feeds.keys()]) if (!ids.has(id)) { sched.remove(id); feedsById.delete(id); }
    return feeds.length;
  }

  const elDelay = monitorEventLoopDelay({ resolution: 20 }); elDelay.enable();
  function stats() {
    const m = process.memoryUsage();
    let lastPollMs = 0;
    for (const feed of sched.feeds.values()) {
      if (Number.isFinite(feed.lastTryAt)) lastPollMs = Math.max(lastPollMs, feed.lastTryAt);
    }
    return { ok: true, engine: 'v2', pid: process.pid, at: new Date(now()).toISOString(), uptimeSec: Math.round(process.uptime()), scheduler: sched.status(),
      polls: sched.stats.started, lastPollAt: lastPollMs ? new Date(lastPollMs).toISOString() : null,
      analysis: { ...AS, seenKeys: seen.size, clusters: clusters.size },
      memoryMB: { rss: Math.round(m.rss / 1048576), heapUsed: Math.round(m.heapUsed / 1048576) },
      eventLoopMs: { p50: +(elDelay.percentile(50) / 1e6).toFixed(1), p99: +(elDelay.percentile(99) / 1e6).toFixed(1), max: +(elDelay.max / 1e6).toFixed(1) } };
  }
  function saveState() { sw.writeFileAtomicSync(path.join(dir, 'state.json'), JSON.stringify(sched.toJSON())); }
  function saveSeen() { seen.prune(now()); sw.writeFileAtomicSync(path.join(dir, 'seen.json'), JSON.stringify(seen.toJSON())); }
  function prune() { const t = now(); clusters.prune(t); for (const [k, x] of written) if (t - x > 36 * 3600e3) written.delete(k); }

  const timers = [];
  let watch = { feeds: 0, v1: 0 };
  function maybeReload() {
    const v1m = mtime(v1File);
    if (v1m !== watch.v1) { watch.v1 = v1m; try { IMPORT.write({ root }); } catch (e) { AS.lastImportError = e.message; } }   // owner added/changed a feed on the page
    const fm = mtime(path.join(dir, 'feeds.json'));
    if (fm !== watch.feeds) { watch.feeds = fm; loadFeeds(); }
  }
  function start() {
    watch.v1 = mtime(v1File);
    const n = loadFeeds(); watch.feeds = mtime(path.join(dir, 'feeds.json'));
    sched.spreadOverdue(o.spreadMs != null ? o.spreadMs : 5 * 60e3);
    sched.start(250);
    const every = (ms, fn) => { const h = setInterval(() => { try { fn(); } catch (e) { AS.lastError = e.message; } }, ms); if (h.unref) h.unref(); timers.push(h); };
    every(10e3, () => sw.writeFileAtomicSync(path.join(dir, 'stats.json'), JSON.stringify(stats())));
    every(60e3, saveState);
    every(5 * 60e3, saveSeen);
    every(10 * 60e3, prune);
    every(60e3, maybeReload);
    return n;
  }
  async function stop() { for (const h of timers) clearInterval(h); await sched.stop(); try { saveState(); saveSeen(); sw.writeFileAtomicSync(path.join(dir, 'stats.json'), JSON.stringify({ ...stats(), stopped: true })); } catch (_) { /* best effort on shutdown */ } }
  return { start, stop, stats, sched, loadFeeds, AS };
}

if (require.main === module) {
  const opts = (() => { try { return JSON.parse(process.env.RSS_ENGINE_OPTS || '{}'); } catch (_) { return {}; } })();
  const E = createEngine(opts);
  const n = E.start();
  console.log(`[rss-engine] pid ${process.pid} started with ${n} feeds`);
  const bye = () => { E.stop().finally(() => process.exit(0)); };
  process.on('SIGTERM', bye); process.on('SIGINT', bye);
  process.on('disconnect', bye);   // the bot went away → do not keep polling on our own
}
module.exports = { createEngine };
