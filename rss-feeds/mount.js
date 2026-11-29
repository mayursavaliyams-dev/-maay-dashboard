'use strict';
/**
 * rss-feeds/mount.js — owner RSS / Atom / RDF feeds (Feeder-like). INFO_ONLY, no AI call, no order code.
 *
 *   POST   /api/rss/feeds              {url} | {opml: "<opml…>"} | raw OPML/XML body → add (+ verify each)
 *   GET    /api/rss/feeds              list (archived hidden; ?archived=1 shows them)
 *   POST   /api/rss/feeds/:id/verify   verify now
 *   PATCH  /api/rss/feeds/:id          {enabled: true|false}
 *   DELETE /api/rss/feeds/:id          archive (kept in the file with archived:true — no hard delete)
 *   GET    /api/rss/items?symbol=&since=   matched items written by the poller (news archive)
 *   GET    /api/rss/status
 * Store: config/rss-feeds.json [{id, url, name, addedAt, enabled, status, lastCheck, lastItemAt, itemsMatched24h, …}]
 * Poll: every 2 min 08:30–23:00 IST, else 15 min; If-None-Match / If-Modified-Since; on error back off ×2 (max 60 min);
 *       5 failures in a row → status FAILED + one P4 inbox alert. Verify again every 6 h.
 * Matched items → data/oneside-store/news/<IST date of t>.jsonl (the ONE-SIDE NEWS tag archive) with published AND
 *       received time; lateFeed when received − published > 15 min. Dedupe guid → link → sha1(title|date).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('./core');

const IST = 330 * 60e3;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const istMin = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

function mountRss(app, deps = {}) {
  const now = deps.now || (() => Date.now());
  const log = deps.log || ((m) => console.log(m));
  const sw = require('../safe-write');
  const cfgFile = deps.configFile;
  const newsDir = deps.newsDir;
  const stateDir = deps.stateDir;
  const get = deps.safeGet || C.safeGet;
  fs.mkdirSync(stateDir, { recursive: true });
  const seenFile = path.join(stateDir, 'seen.json');

  let feeds = (() => { const j = sw.readJsonSync(cfgFile, { fallback: [] }); return Array.isArray(j) ? j : []; })();
  const seen = new Map(Object.entries(sw.readJsonSync(seenFile, { fallback: {} }) || {}));   // key → first seen ms
  const rt = new Map();   // id → { nextAt, fails, etag, lastModified, busy }
  let matcher = deps.matcher || null;
  const match = (it) => {
    if (!matcher) {
      const aliases = sw.readJsonSync(deps.aliasesFile, { fallback: {} }) || {};
      delete aliases._doc;
      matcher = require('../news-engine/engines/news/match').buildMatcher({ extraAliases: aliases });
    }
    if (matcher.isNameOnly && matcher.isNameOnly(it)) return [];
    return matcher.match(it);
  };
  const save = () => sw.writeFileAtomicSync(cfgFile, JSON.stringify(feeds, null, 1) + '\n');
  const saveSeen = () => {
    const cut = now() - 14 * 864e5;
    for (const [k, t] of seen) if (t < cut) seen.delete(k);
    sw.writeFileAtomicSync(seenFile, JSON.stringify(Object.fromEntries(seen)));
  };
  const VA = { running: false, total: 0, done: 0, origin: null };
  const S = { polls: 0, written: 0, errors: 0, lastError: null, lastPollAt: null };

  async function verify(f) {
    const r = await get(f.url, { timeoutMs: 10000, maxBytes: 2 * 1024 * 1024, maxRedirects: 3 });
    const v = C.verifyFrom(r, { now: now(), matcher: match, isHoliday: deps.isHoliday });
    f.status = v.status; f.verify = v; f.lastVerify = v.checkedAt; f.lastCheck = v.checkedAt;
    if (!f.name || f.name === f.url) f.name = v.title || f.name || f.url;
    if (v.status !== 'FAILED') { const x = rt.get(f.id) || {}; x.fails = 0; rt.set(f.id, x); }
    save();
    return v;
  }

  function add(url, name, opts) {
    opts = opts || {};
    const c = C.checkUrl(url);
    if (!c.ok) return { ok: false, url, error: c.reason };
    const u = c.url.toString();
    const ex = feeds.find((f) => f.url === u && !f.archived);
    if (ex) return { ok: true, duplicate: true, feed: ex };
    const id = crypto.createHash('sha1').update(u).digest('hex').slice(0, 10);
    const f = { id, url: u, name: name || u, addedAt: new Date(now()).toISOString(), enabled: opts.enabled !== false, category: opts.category || null, origin: opts.origin || null, status: 'PENDING', lastCheck: null, lastItemAt: null, itemsMatched24h: 0, archived: false };
    const old = feeds.find((x) => x.id === id);
    if (old) Object.assign(old, f); else feeds.push(f);
    save();
    return { ok: true, feed: old || f };
  }

  async function poll(f) {
    const x = rt.get(f.id) || { fails: 0 };
    rt.set(f.id, x);
    x.busy = true;
    const t = now();
    try {
      const r = await get(f.url, { etag: x.etag, lastModified: x.lastModified, timeoutMs: 10000, maxBytes: 2 * 1024 * 1024, maxRedirects: 3 });
      f.lastCheck = new Date(t).toISOString();
      if (!r.ok) throw new Error(`${r.kind}: ${r.error}`);
      x.fails = 0; x.etag = r.headers.etag || x.etag; x.lastModified = r.headers.lastModified || x.lastModified;
      if (f.status === 'FAILED') f.status = 'WARN';
      if (r.notModified) return;
      const p = C.parseFeed(r.text);
      if (!p.ok) throw new Error(`PARSE: ${p.error}`);
      const byDay = new Map();
      let fresh = 0;
      for (const it of p.items) {
        if (!it.title) continue;
        const k = C.itemKey(it);
        if (seen.has(k)) continue;
        seen.set(k, t);
        fresh++;
        if (C.parseDate && it.t && (!f.lastItemAt || it.t > Date.parse(f.lastItemAt))) f.lastItemAt = new Date(it.t).toISOString();
        const syms = f.macro ? ['MARKET'] : match(it);   /* ORDER-1410: macro feeds write sym MARKET, no stock match */
        if (!syms.length) continue;
        for (const row of C.toNews(it, syms, { feedName: f.name, receivedAt: t })) {
          const d = istDay(row.t); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push({ ...row, feedId: f.id });
        }
      }
      for (const [d, rows] of byDay) { fs.mkdirSync(newsDir, { recursive: true }); fs.appendFileSync(path.join(newsDir, `${d}.jsonl`), rows.map((y) => JSON.stringify(y)).join('\n') + '\n'); S.written += rows.length; }
      f.itemsMatched24h = countMatched24h(f.id);
      if (fresh) saveSeen();
    } catch (e) {
      x.fails = (x.fails || 0) + 1; S.errors++; S.lastError = `${f.name}: ${e.message}`.slice(0, 200);
      f.lastError = e.message.slice(0, 200);
      if (x.fails >= 5 && f.status !== 'FAILED') {
        f.status = 'FAILED';
        if (deps.inbox && typeof deps.inbox.send === 'function') {
          deps.inbox.send({ id: `rss-failed:${f.id}:${istDay(t)}`, kind: 'rss-feed', priority: 'P4', title: `P4 · RSS feed FAILED: ${String(f.name).slice(0, 60)}`,
            body: `5 polls in a row failed (${e.message.slice(0, 120)}). The feed is kept and retried with back-off; check /api/rss/feeds. INFO_ONLY.` }).catch((err) => log(`[rss] alert failed: ${err.message}`));
        }
      }
    } finally {
      const base = (istMin(t) >= 8 * 60 + 30 && istMin(t) < 23 * 60 ? 2 : 15) * 60e3;
      x.nextAt = t + Math.min(60 * 60e3, base * Math.pow(2, Math.min(5, x.fails || 0)));
      x.busy = false;
      S.polls++; S.lastPollAt = new Date(t).toISOString();
      save();
    }
  }

  function countMatched24h(feedId) {
    const t = now(); let n = 0;
    for (const d of [istDay(t), istDay(t - 864e5)]) for (const r of readDay(d)) if (r.feedId === feedId && r.receivedAt >= t - 864e5) n++;
    return n;
  }
  function readDay(d) {
    let txt; try { txt = fs.readFileSync(path.join(newsDir, `${d}.jsonl`), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    const out = []; for (const l of txt.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch (_) { S.badLines = (S.badLines || 0) + 1; } }
    return out;
  }

  let busy = false;
  async function tick() {
    if (busy) return; busy = true;
    try {
      const t = now();
      const due = feeds.filter((f) => f.enabled && !f.archived).filter((f) => { const x = rt.get(f.id); return !x || (!x.busy && (x.nextAt || 0) <= t); });
      for (const f of due.slice(0, 5)) await poll(f);
      for (const f of feeds.filter((y) => y.enabled && !y.archived && (!y.lastVerify || t - Date.parse(y.lastVerify) > 6 * 3600e3)).slice(0, 2)) await verify(f);
    } catch (e) { S.errors++; S.lastError = e.message; } finally { busy = false; }
  }
  /* v2 engine (owner 26-11: Feeder-scale, 5,000–15,000 feeds): when config/rss-engine.json says enabled, a separate child
     process (rss-feeds/engine.js) polls every feed and the v1 30-s poller below stays OFF (no double polling). The child
     gets a minimal environment (no broker / AI credentials) and is restarted with back-off if it exits. */
  /* the real engine config is used only by the live mount (its v1 list is the real config/rss-feeds.json); tests that mount
     with a temporary list never start a child unless they pass engineConfigFile themselves */
  const liveMount = path.resolve(String(cfgFile || '')) === path.resolve(path.join(__dirname, '..', 'config', 'rss-feeds.json'));
  const engineCfgFile = deps.engineConfigFile || (liveMount ? path.join(__dirname, '..', 'config', 'rss-engine.json') : null);
  const engineDir = deps.engineDir || path.join(__dirname, '..', 'data', 'rss-feeds', 'engine');
  const engCfg = (() => { if (!engineCfgFile) return {}; try { return require('../safe-write').readJsonSync(engineCfgFile, { fallback: {} }) || {}; } catch (_) { return {}; } })();
  const ENG = { enabled: !!engCfg.enabled && !deps.noEngine, child: null, starts: 0, lastExit: null, stopping: false, backoffMs: 5000 };
  function startEngine() {
    if (!ENG.enabled || ENG.stopping) return;
    const env = {};
    for (const k of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOME', 'NODE_EXTRA_CA_CERTS']) if (process.env[k]) env[k] = process.env[k];
    env.RSS_ENGINE_OPTS = JSON.stringify({ newsDir, v1File: cfgFile, aliasesFile: deps.aliasesFile, engineDir });
    const cp = require('child_process').fork(path.join(__dirname, 'engine.js'), [], { env, execArgv: ['--max-old-space-size=1024'], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    ENG.child = cp; ENG.starts++; ENG.startedAt = new Date(now()).toISOString();
    const pipe = (s) => s && s.on('data', (b) => { for (const l of String(b).split('\n')) if (l.trim()) log(`[rss-engine] ${l.slice(0, 300)}`); });
    pipe(cp.stdout); pipe(cp.stderr);
    cp.on('exit', (code, sig) => {
      ENG.child = null; ENG.lastExit = { at: new Date(now()).toISOString(), code, sig };
      if (ENG.stopping) return;
      const wait = ENG.backoffMs; ENG.backoffMs = Math.min(5 * 60e3, ENG.backoffMs * 2);
      log(`[rss-engine] exited (code ${code}, ${sig || 'no signal'}) — restart in ${Math.round(wait / 1000)} s`);
      const h = setTimeout(startEngine, wait); if (h.unref) h.unref();
    });
    const rs = setTimeout(() => { if (ENG.child === cp) ENG.backoffMs = 5000; }, 10 * 60e3); if (rs.unref) rs.unref();   // ran 10 min → reset back-off
  }
  if (ENG.enabled) startEngine();

  let timer = null;
  if (!deps.noTimer && !ENG.enabled) { timer = setInterval(() => { tick(); }, 30e3); if (timer.unref) timer.unref(); }

  if (app) {
    const express = require('express');
    const pub = (f) => ({ category: f.category || null, origin: f.origin || null, id: f.id, url: f.url, name: f.name, addedAt: f.addedAt, enabled: f.enabled, status: f.status, lastCheck: f.lastCheck, lastItemAt: f.lastItemAt,
      itemsMatched24h: f.itemsMatched24h, macro: !!f.macro, enableWhy: f.enableWhy || null, archived: !!f.archived, lastError: f.lastError || null, verify: f.verify || null });
    app.post('/api/rss/feeds', express.text({ type: ['text/*', 'application/xml', 'text/x-opml', 'application/octet-stream'], limit: '2mb' }), async (req, res) => {
      const b = req.body;
      const opml = typeof b === 'string' ? b : b && typeof b.opml === 'string' ? b.opml : null;
      const list = opml ? require('../news-engine/engines/news/feeds').parseOpml(opml, 'owner').map((x) => ({ url: x.url, name: x.title, category: x.folder || null }))
        : b && b.url ? [{ url: String(b.url), name: b.name ? String(b.name).slice(0, 120) : null }] : [];
      if (!list.length) return res.status(400).json({ ok: false, error: 'send {url} or an OPML file' });
      if (list.length > 500) return res.status(400).json({ ok: false, error: 'at most 500 feeds per OPML' });
      /* OPML imports always start disabled (ORDER-1410): enable only after VERIFY + the F&O-match rule */
      const results = list.map((x) => add(x.url, x.name, opml ? { enabled: false, category: x.category, origin: 'opml' } : {}));
      const toVerify = results.filter((r) => r.ok && !r.duplicate).map((r) => r.feed);
      if (toVerify.length === 1) await verify(toVerify[0]);
      else (async () => { for (const f of toVerify) { try { await verify(f); } catch (e) { S.lastError = e.message; } } })();
      res.json({ ok: true, added: results.filter((r) => r.ok && !r.duplicate).length, duplicates: results.filter((r) => r.duplicate).length,
        refused: results.filter((r) => !r.ok).map((r) => ({ url: r.url, error: r.error })), feeds: results.filter((r) => r.ok).map((r) => pub(r.feed)),
        note: toVerify.length > 1 ? 'verifying in the background, one at a time' : undefined });
    });
    /* ORDER-1410/1235: verify many feeds (max 4 parallel, 1 per host) and apply the enable rule. body {origin?:'opml'|'news-radar', apply?:true} */
    app.post('/api/rss/verify-all', express.json(), (req, res) => {
      const origin = (req.body && req.body.origin) || 'opml';
      const apply = !(req.body && req.body.apply === false);
      const todo = feeds.filter((f) => !f.archived && f.origin === origin);
      if (VA.running) return res.status(409).json({ ok: false, error: 'verify-all already running', progress: VA });
      Object.assign(VA, { running: true, total: todo.length, done: 0, startedAt: new Date(now()).toISOString(), finishedAt: null, origin });
      res.json({ ok: true, started: todo.length, note: 'GET /api/rss/verify-all/status' });
      (async () => {
        const queue = todo.slice(); const hostBusy = new Set();
        const worker = async () => {
          while (queue.length) {
            const i = queue.findIndex((f) => !hostBusy.has(C.hostOf(f.url)));
            if (i < 0) { await new Promise((r) => setTimeout(r, 200)); continue; }
            const f = queue.splice(i, 1)[0]; const h = C.hostOf(f.url); hostBusy.add(h);
            try { const v = await verify(f); if (apply && origin === 'opml') { const d = C.decideEnable(f, v); f.enabled = d.enabled; f.macro = d.macro; f.enableWhy = d.why; if (d.macro) f.category = 'macro'; } }
            catch (e) { S.lastError = e.message; }
            finally { hostBusy.delete(h); VA.done++; }
          }
        };
        await Promise.all([worker(), worker(), worker(), worker()]);
        save(); Object.assign(VA, { running: false, finishedAt: new Date(now()).toISOString() });
      })().catch((e) => { VA.running = false; S.lastError = e.message; });
    });
    app.get('/api/rss/verify-all/status', (_req, res) => {
      const l = feeds.filter((f) => !f.archived && f.origin === VA.origin);
      const by = (k) => l.reduce((m, f) => { m[f[k]] = (m[f[k]] || 0) + 1; return m; }, {});
      res.json({ ok: true, ...VA, byStatus: by('status'), enabled: l.filter((f) => f.enabled).length,
        failedReasons: l.filter((f) => f.status === 'FAILED').slice(0, 10).map((f) => ({ name: f.name, reason: ((f.verify && f.verify.reasons) || [])[0] || f.lastError })) });
    });
    app.get('/api/rss/feeds', (req, res) => res.json({ ok: true, feeds: feeds.filter((f) => req.query.archived === '1' || !f.archived).map(pub) }));
    app.post('/api/rss/feeds/:id/verify', async (req, res) => {
      const f = feeds.find((x) => x.id === req.params.id && !x.archived);
      if (!f) return res.status(404).json({ ok: false, error: 'no such feed' });
      res.json({ ok: true, feed: pub(f), verify: await verify(f) });
    });
    app.patch('/api/rss/feeds/:id', (req, res) => {
      const f = feeds.find((x) => x.id === req.params.id && !x.archived);
      if (!f) return res.status(404).json({ ok: false, error: 'no such feed' });
      if (typeof (req.body || {}).enabled !== 'boolean') return res.status(400).json({ ok: false, error: '{enabled: true|false}' });
      f.enabled = req.body.enabled; save();
      res.json({ ok: true, feed: pub(f) });
    });
    app.delete('/api/rss/feeds/:id', (req, res) => {
      const f = feeds.find((x) => x.id === req.params.id && !x.archived);
      if (!f) return res.status(404).json({ ok: false, error: 'no such feed' });
      f.archived = true; f.enabled = false; f.archivedAt = new Date(now()).toISOString(); save();
      res.json({ ok: true, archived: pub(f) });
    });
    app.get('/api/rss/items', (req, res) => {
      const sym = String(req.query.symbol || '').toUpperCase();
      const since = Number(req.query.since) || Date.parse(String(req.query.since || '')) || now() - 864e5;
      const days = []; for (let d = Date.parse(istDay(since) + 'T00:00:00Z'); d <= Date.parse(istDay(now()) + 'T00:00:00Z') && days.length < 31; d += 864e5) days.push(new Date(d).toISOString().slice(0, 10));
      const rows = days.flatMap(readDay).filter((r) => r.feedId && r.t >= since && (!sym || r.sym === sym)).sort((a, b) => b.t - a.t).slice(0, 500);
      res.json({ ok: true, symbol: sym || null, since: new Date(since).toISOString(), count: rows.length, rows });
    });
    app.get('/api/rss/status', (_req, res) => {
      const engineStats = ENG.enabled ? sw.readJsonSync(path.join(engineDir, 'stats.json'), { fallback: null }) : null;
      const statsAt = engineStats && Date.parse(engineStats.at);
      const engineStatsAgeSec = Number.isFinite(statsAt) ? Math.round((now() - statsAt) / 1000) : null;
      const fresh = engineStatsAgeSec != null && engineStatsAgeSec >= 0 && engineStatsAgeSec <= 60;
      const totalsStarted = engineStats && engineStats.scheduler && engineStats.scheduler.totals && engineStats.scheduler.totals.started;
      const polls = Number.isSafeInteger(engineStats && engineStats.polls) ? engineStats.polls
        : Number.isSafeInteger(totalsStarted) ? totalsStarted : 0;
      const lastPollAt = engineStats && typeof engineStats.lastPollAt === 'string' && Number.isFinite(Date.parse(engineStats.lastPollAt))
        ? engineStats.lastPollAt : null;
      const activePoller = ENG.enabled
        ? { polls: fresh ? polls : 0, lastPollAt: fresh ? lastPollAt : null, poller: 'v2', engineStatsAgeSec }
        : { ...S, poller: 'v1' };
      res.json({ ok: true, infoOnly: true, feeds: feeds.filter((f) => !f.archived).length, enabled: feeds.filter((f) => f.enabled && !f.archived).length,
        byStatus: feeds.filter((f) => !f.archived).reduce((m, f) => { m[f.status] = (m[f.status] || 0) + 1; return m; }, {}), ...S, ...activePoller });
    });
  }
  if (app) mountEngineRoutes(app, { ENG, engineDir, now });
  return { tick, poll, verify, add, feeds: () => feeds, engine: ENG,
    stop: () => { if (timer) clearInterval(timer); ENG.stopping = true; if (ENG.child) ENG.child.kill(); } };
}
/* v2 engine routes: status (stats.json written by the child every 10 s), feed list by tier / folder, owner on/off
   (writes feeds.json with ownerSet so a re-import keeps the choice; the child reloads it within 60 s), research doc. */
function mountEngineRoutes(app, { ENG, engineDir, now }) {
  const express = require('express');
  const sw = require('../safe-write');
  const feedsFile = path.join(engineDir, 'feeds.json');
  const readFeeds = () => { try { return sw.readJsonSync(feedsFile, { fallback: [] }); } catch (_) { return []; } };
  app.get('/api/rss/engine/status', (_req, res) => {
    let s = null; try { s = sw.readJsonSync(path.join(engineDir, 'stats.json'), { fallback: null }); } catch (_) { s = null; }
    const age = s && s.at ? Math.round((now() - Date.parse(s.at)) / 1000) : null;
    let rep = null; try { rep = sw.readJsonSync(path.join(engineDir, 'import-report.json'), { fallback: null }); } catch (_) { rep = null; }
    res.json({ ok: true, infoOnly: true, enabled: ENG.enabled, running: !!ENG.child, pid: ENG.child ? ENG.child.pid : null, starts: ENG.starts, startedAt: ENG.startedAt || null,
      lastExit: ENG.lastExit, statsAgeSec: age, stale: age == null || age > 60, stats: s, import: rep });
  });
  app.get('/api/rss/engine/feeds', (req, res) => {
    const q = String(req.query.q || '').toLowerCase(), tier = String(req.query.tier || ''), folder = String(req.query.folder || '');
    let st = {}; try { st = sw.readJsonSync(path.join(engineDir, 'state.json'), { fallback: {} }) || {}; } catch (_) { st = {}; }
    const all = readFeeds();
    const rows = all.filter((f) => (!tier || f.tier === tier) && (!folder || f.category === folder) && (!q || `${f.name} ${f.url} ${f.category || ''} ${f.hintSym || ''}`.toLowerCase().includes(q)));
    const folders = {}; for (const f of all) if (f.origin === 'opml-v3') { const x = folders[f.category] || (folders[f.category] = { feeds: 0, enabled: 0 }); x.feeds++; if (f.enabled) x.enabled++; }
    res.json({ ok: true, total: all.length, count: rows.length, folders, rows: rows.slice(0, Math.min(500, Number(req.query.limit) || 200)).map((f) => ({ ...f, state: st[f.id] || null })) });
  });
  app.post('/api/rss/engine/enable', express.json(), (req, res) => {
    const b = req.body || {}; if (typeof b.enabled !== 'boolean' || (!b.id && !b.folder)) return res.status(400).json({ ok: false, error: '{id | folder, enabled: true|false}' });
    const all = readFeeds(); let n = 0;
    for (const f of all) if ((b.id && f.id === b.id) || (b.folder && f.category === b.folder)) { f.enabled = b.enabled; f.ownerSet = true; n++; }
    if (!n) return res.status(404).json({ ok: false, error: 'no such feed / folder' });
    sw.writeFileAtomicSync(feedsFile, JSON.stringify(all));
    res.json({ ok: true, changed: n, note: 'the engine reloads within 60 s' });
  });
  app.get('/api/rss/engine/research', (_req, res) => {
    const f = path.join(__dirname, '..', 'docs', 'RSS-SCALE-RESEARCH-2026-11-26.md');
    fs.readFile(f, 'utf8', (e, t) => (e ? res.status(404).json({ ok: false, error: 'research doc missing' }) : res.type('text/markdown; charset=utf-8').send(t)));
  });
}
module.exports = mountRss;
