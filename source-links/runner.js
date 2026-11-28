'use strict';
/**
 * source-links/runner.js — checkpointed, polite fetch-and-review of registry rows.
 *
 * Files (default dir data/source-links/; append-only logs, nothing is hard-deleted):
 *   registry.json      rows + per-row status fields (rewritten atomically)
 *   attempts.jsonl     ONE line per network attempt (retries are attempts, never new sources)
 *   cache/<id>.json    extracted, capped page text + provenance (url, final url, http, hash, times)
 *   robots/<host>.json robots.txt verdict cache (24 h)
 *   checkpoint.json    cursor + last run summary
 *   STOP               create this file to stop a running batch after the current items
 *   run.lock           single-runner lock (released by marking, not deleting)
 *
 * Per-row fields:
 *   status         pending | reachable | redirected | stale | timeout | blocked_auth | blocked_bot |
 *                  robots_disallowed | not_found | http_error | network_error | tls_error |
 *                  guard_blocked | content_type_rejected | redacted | duplicate | invalid
 *   contentReview  null | extracted | PDF_TEXT_PENDING | empty | wall
 *   relevance      { symbols:[...], hits } — F&O symbols/company names MENTIONED (not "about")
 *   reliability    publisher class prior (registry.sourceClass) — NOT verification of any claim
 *   publishedAt    { iso, kind, from } only when the page itself states it; else null
 *   sameContentAs  id of an earlier row whose extracted text hash is identical
 * A 200 response means "reachable", never "the news is true".
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { safeGet } = require('./safe-fetch');
const robots = require('./robots');
const { extract, publishedIso, scrubPII } = require('./extract');
const R = require('./registry');

const FINAL = new Set(['reachable', 'redirected', 'stale', 'blocked_auth', 'blocked_bot', 'robots_disallowed', 'not_found',
  'guard_blocked', 'content_type_rejected', 'redacted', 'duplicate', 'invalid', 'tls_error']);
const RETRYABLE = new Set(['timeout', 'network_error', 'http_error']);
const MAX_ATTEMPTS_PER_ROW = 3;
/* regulators / institutions whose names contain a listed company's name */
const NON_COMPANY = /reserve bank of india|securities and exchange board of india|insurance regulatory and development authority of india|national stock exchange of india|life insurance corporation of india act|government of india|bank of india act/g;
const AMBIGUOUS = new Set(['BSE', 'MCX', 'IDEA']);   // exchange names / common word: only 'BSE shares', 'MCX stock' etc. (filings are ADDRESSED to 'BSE Limited')

function create(deps = {}) {
  const dir = deps.dir || path.join(__dirname, '..', 'data', 'source-links');
  const now = deps.now || (() => Date.now());
  const fetcher = deps.fetcher || safeGet;
  const sleep = deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const foList = deps.foList || (() => ({ symbols: new Set(), names: new Map() }));
  const staleDays = deps.staleDays || 45;
  const pdfText = deps.pdfText || null;     // optional engine: (bytes, {truncated}) => {ok,text,kind}; null = PDF text stays pending
  const P = (f) => path.join(dir, f);
  const readJson = (f, d) => { try { return require('../safe-write').readJsonSync(f); } catch (_) { return d; } };
  const writeJson = (f, v) => { require('../safe-write').writeJsonSync(f, v); };   // atomic + mkdir (perf-budget writes)
  const appendLine = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, JSON.stringify(v) + '\n'); };

  /* ── import: idempotent; a re-import of the same file keeps every existing status ── */
  function importFile(file) {
    const raw = fs.readFileSync(file);
    const sha = crypto.createHash('sha256').update(raw).digest('hex');
    const { rows, counts } = R.parse(raw.toString('utf8'));
    const prev = readJson(P('registry.json'), null);
    const old = new Map(((prev && prev.rows) || []).map((r) => [r.id, r]));
    let kept = 0;
    const merged = rows.map((r) => { const o = old.get(r.id); if (o) { kept++; return { ...r, ...pickState(o) }; } return { ...r, ...blankState(r) }; });
    const reg = { v: 1, sourceFile: path.basename(file), sourceSha256: sha, importedAt: new Date(now()).toISOString(), counts, rows: merged };
    writeJson(P('registry.json'), reg);
    return { ok: true, counts, keptStatus: kept, newRows: merged.length - kept, sourceSha256: sha };
  }
  const blankState = (r) => ({ status: r.status, attempts: 0, lastCheckedAt: null, nextRetryAt: null, http: null, finalUrl: null,
    redirects: 0, contentType: null, contentReview: null, publishedAt: null, relevance: null, reliability: r.sourceClass, sameContentAs: null, contentHash: null, error: null, title: null, analysis: null });
  const pickState = (o) => { const s = {}; for (const k of Object.keys(blankState(o))) s[k] = o[k]; return s; };

  function registry() { return readJson(P('registry.json'), null); }

  function counts(reg = registry()) {
    if (!reg) return null;
    const rows = reg.rows;
    const by = {}; for (const r of rows) by[r.status] = (by[r.status] || 0) + 1;
    let attemptsTotal = 0; try { attemptsTotal = fs.readFileSync(P('attempts.jsonl'), 'utf8').split('\n').filter(Boolean).length; } catch (_) { attemptsTotal = 0; }
    const attemptedUnique = rows.filter((r) => r.attempts > 0).length;
    const reachable = rows.filter((r) => ['reachable', 'redirected', 'stale'].includes(r.status)).length;
    const reviewed = rows.filter((r) => r.contentReview === 'extracted').length;
    const usable = rows.filter((r) => ['reachable', 'redirected'].includes(r.status) && r.contentReview === 'extracted' && r.relevance && r.relevance.symbols.length && !r.sameContentAs).length;
    const blocked = rows.filter((r) => /^blocked_|robots_disallowed|guard_blocked/.test(r.status)).length;
    return { rows: rows.length, uniqueUrls: reg.counts.unique, attemptsTotal, attemptedUnique, reachable, contentReviewed: reviewed,
      usable, blocked, pending: by.pending || 0, redacted: by.redacted || 0, byStatus: by,
      note: 'attempts include retries; reachable = HTTP answer received, NOT verified news; usable = reachable + text extracted + F&O mention + not a content duplicate' };
  }

  /* ── robots.txt verdict per host (cached 24 h) ── */
  async function robotsFor(host) {
    const f = P(path.join('robots', host.replace(/[^a-z0-9.-]/gi, '_') + '.json'));
    const c = readJson(f, null);
    if (c && now() - c.at < 24 * 3600e3) return c;
    const r = await fetcher('https://' + host + '/robots.txt', { maxBytes: 512 * 1024, timeoutMs: 15000, maxRedirects: 3 });
    let v;
    if (r.status >= 200 && r.status < 300 && r.bytes) v = { at: now(), mode: 'PARSED', groups: robots.parse(r.bytes.toString('utf8')) };
    else if (r.status >= 400 && r.status < 500) v = { at: now(), mode: 'NONE_4XX', groups: [] };
    else v = { at: now(), mode: 'UNREACHABLE', groups: null, error: r.error || ('HTTP ' + r.status) };
    writeJson(f, v);
    return v;
  }

  function relevanceOf(text) {
    const fo = foList(); const hits = new Map();
    const T = String(text || '').slice(0, 12000);
    /* symbols that are also an exchange / common word count ONLY via the company name (2026-11-09: BSE the
       exchange was once tagged as BSE Ltd) */
    for (const sym of fo.symbols) { if (AMBIGUOUS.has(sym)) { if (new RegExp('\\b' + sym + '\\s+(shares?|stock|share price)\\b', 'i').test(T)) hits.set(sym, (hits.get(sym) || 0) + 1); continue; } if (sym.length >= 3 && new RegExp('(^|[^A-Z0-9])' + sym.replace(/[&]/g, '\\&') + '([^A-Z0-9]|$)').test(T)) hits.set(sym, (hits.get(sym) || 0) + 1); }
    /* company names: whole words only, institutions masked first, and a match inside a LONGER matched name
       does not count ("bank of india" inside "state bank of india" / "reserve bank of india") */
    const low = T.toLowerCase().replace(NON_COMPANY, (m) => ' '.repeat(m.length));
    const spans = [];
    for (const [name, sym] of fo.names) {
      if (name.length < 6) continue;
      const rx = new RegExp('(^|[^a-z0-9])(' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![a-z0-9])', 'g'); let m;
      while ((m = rx.exec(low)) && spans.length < 2000) spans.push({ a: m.index + m[1].length, b: m.index + m[1].length + name.length, sym });
    }
    for (const s of spans) if (!spans.some((o) => o !== s && o.a <= s.a && o.b >= s.b && (o.b - o.a) > (s.b - s.a))) hits.set(s.sym, (hits.get(s.sym) || 0) + 1);
    return { symbols: [...hits.keys()].slice(0, 20), hits: [...hits.values()].reduce((a, b) => a + b, 0) };
  }
  /** relevance with the TITLE weighted: titleSymbols are the page's likely subject */
  function relevanceWithTitle(title, rest) {
    const t = relevanceOf(title || ''), all = relevanceOf([title, rest].join(' \n '));
    return { symbols: [...new Set([...t.symbols, ...all.symbols])].slice(0, 20), titleSymbols: t.symbols, hits: all.hits };
  }

  function classify(res, ex) {
    if (res.errorKind === 'BLOCKED_BY_GUARD') return 'guard_blocked';
    if (res.errorKind === 'TIMEOUT') return 'timeout';
    if (res.errorKind === 'TLS') return 'tls_error';
    if (res.errorKind === 'DNS' || res.errorKind === 'NETWORK' || res.errorKind === 'BAD_REDIRECT' || res.errorKind === 'TOO_MANY_REDIRECTS') return 'network_error';
    if (ex && ex.wall === 'BOT_CHALLENGE') return 'blocked_bot';                 // anti-bot page (often served as 403) — never bypassed
    if (res.status === 401 || res.status === 403 || res.status === 407) return 'blocked_auth';
    if (res.status === 429) return 'blocked_bot';
    if (res.status === 404 || res.status === 410) return 'not_found';
    if (res.status >= 500 || (res.status && (res.status < 200 || res.status >= 300))) return 'http_error';
    if (res.errorKind === 'CONTENT_TYPE') return 'content_type_rejected';
    if (ex && (ex.wall === 'LOGIN_REQUIRED' || ex.wall === 'PAYWALL' || ex.wall === 'PDF_ENCRYPTED')) return 'blocked_auth';
    return res.redirects && res.redirects.length ? 'redirected' : 'reachable';
  }

  /* per-host state persisted across runs: hosts/<host>.json { botStrikes, blockedUntil, reason } */
  const hostFile = (h) => P(path.join('hosts', String(h).replace(/[^a-z0-9.-]/gi, '_') + '.json'));
  const hostState = (h) => readJson(hostFile(h), {});
  const saveHostState = (h, v) => writeJson(hostFile(h), v);
  const hostBlocked = (h) => { const s = hostState(h); return !!(s.blockedUntil && s.blockedUntil > now()); };

  const lockFile = P('run.lock');
  function takeLock() {
    const l = readJson(lockFile, null);
    if (l && !l.released && now() - l.at < 2 * 3600e3) return false;
    if (l && !l.released) { try { fs.copyFileSync(lockFile, lockFile + '.stale-' + l.at); } catch (e) { console.warn('[source-links] stale lock not archived (keep going): ' + e.message); } }   // archived, not deleted
    writeJson(lockFile, { pid: process.pid, at: now(), released: false });
    return true;
  }
  const releaseLock = () => writeJson(lockFile, { pid: process.pid, at: now(), released: true });

  /**
   * run one batch. opts: { batch=25, concurrency=3, hostGapMs=2500, ids:[...] (pilot), maxRuntimeMs }
   * returns a summary; the cursor in checkpoint.json advances only over rows actually handled.
   */
  async function runBatch(opts = {}) {
    const reg = registry(); if (!reg) return { ok: false, error: 'NO_REGISTRY — run import first' };
    if (!takeLock()) return { ok: false, error: 'ANOTHER_RUN_ACTIVE' };
    const t0 = now();
    const batch = Math.max(1, Math.min(opts.batch || 25, opts.allowBig ? 2000 : 200));
    const conc = Math.max(1, Math.min(opts.concurrency || 3, 6));
    const hostGap = Math.max(1000, opts.hostGapMs || 2500);
    const cp = readJson(P('checkpoint.json'), { cursor: 0, runs: 0 });
    const rows = reg.rows;
    const byId = new Map(rows.map((r, i) => [r.id, i]));
    const textHash = new Map(rows.filter((r) => r.contentHash).map((r) => [r.contentHash, r.id]));
    /* pick work: explicit ids (pilot) or next eligible rows from the cursor, then due retries */
    let queue = [];
    if (Array.isArray(opts.ids) && opts.ids.length) queue = opts.ids.map((id) => byId.get(id)).filter((i) => i != null);
    else if (opts.pdfPending) { for (let i = 0; i < rows.length && queue.length < batch; i++) if (rows[i].contentReview === 'PDF_TEXT_PENDING' && !hostBlocked(rows[i].host)) queue.push(i); }
    else {
      /* hosts whose robots.txt was unreachable < 24 h ago are skipped while PICKING (rows stay pending, not lost),
         so they cannot fill a batch with no-op work */
      const hostSkip = new Map();
      const hb = new Map(); const hostBlockedCached = (h) => { if (!hb.has(h)) hb.set(h, hostBlocked(h)); return hb.get(h); };
      const robotsDown = (h) => { if (!hostSkip.has(h)) { const c = readJson(P(path.join('robots', h.replace(/[^a-z0-9.-]/gi, '_') + '.json')), null); hostSkip.set(h, !!(c && c.mode === 'UNREACHABLE' && now() - c.at < 24 * 3600e3)); } return hostSkip.get(h); };
      for (let k = 0, i = cp.cursor; k < rows.length && queue.length < batch; k++, i = (i + 1) % rows.length) {
        const r = rows[i];
        if (r.host && (robotsDown(r.host) || hostBlockedCached(r.host))) continue;
        if (r.status === 'pending' || (RETRYABLE.has(r.status) && r.attempts < MAX_ATTEMPTS_PER_ROW && (!r.nextRetryAt || r.nextRetryAt <= now()))) queue.push(i);
      }
    }
    const hostNext = new Map(), hostPaused = new Map(), hostStrikes = new Map();
    const done = []; let stopped = null, lastIdx = null;
    const persist = () => { writeJson(P('registry.json'), reg); };

    async function work(i) {
      const r = rows[i];
      if (r.status === 'redacted' || r.status === 'duplicate' || r.status === 'invalid') return;
      if (hostPaused.has(r.host) || hostBlocked(r.host)) return;                         // host cooling down this run → untouched, stays as is
      const rb = await robotsFor(r.host);
      const pathQ = (() => { try { const u = new URL(r.url); return u.pathname + u.search; } catch (_) { return '/'; } })();
      if (rb.mode === 'UNREACHABLE') { hostPaused.set(r.host, 'ROBOTS_UNREACHABLE'); return; }
      const verdict = rb.mode === 'PARSED' ? robots.check(rb.groups, pathQ) : { allowed: true, crawlDelay: null };
      const at = now();
      if (!verdict.allowed) {
        Object.assign(r, { status: 'robots_disallowed', lastCheckedAt: new Date(at).toISOString(), error: verdict.rule });
        appendLine(P('attempts.jsonl'), { at: new Date(at).toISOString(), id: r.id, row: r.row, network: false, status: r.status, rule: verdict.rule });
        done.push(r.id); return;
      }
      const gap = Math.max(hostGap, (verdict.crawlDelay || 0) * 1000);
      const wait = (hostNext.get(r.host) || 0) - now();
      hostNext.set(r.host, Math.max(now(), hostNext.get(r.host) || 0) + gap);
      if (wait > 0) await sleep(wait);
      const res = await fetcher(r.url, { maxBytes: 15 * 1024 * 1024, timeoutMs: 45000 });   // 15 MB: annual-report PDFs
      const ex = res.bytes ? extract(res.bytes, res.contentType) : null;
      if (ex && ex.kind === 'pdf' && pdfText && !ex.wall && res.status >= 200 && res.status < 300) {
        const pt = await pdfText(res.bytes, { truncated: !!res.truncated });
        ex.pdfKind = pt.kind;
        if (pt.ok) { ex.text = scrubPII(pt.text); ex.textChars = ex.text.length; ex.kind = 'pdf-text'; }
      }
      let status = classify(res, ex);
      r.attempts = (r.attempts || 0) + 1;
      r.http = res.status; r.finalUrl = res.finalUrl ? R.redactUrl(res.finalUrl).url : null; r.redirects = (res.redirects || []).length;
      r.contentType = res.contentType ? String(res.contentType).slice(0, 80) : null; r.lastCheckedAt = new Date(now()).toISOString();
      r.error = res.error || (ex && ex.wall) || null;
      if (res.status === 429 || res.status === 503) {
        const ra = Number(res.headers && res.headers['retry-after']);
        const secs = Number.isFinite(ra) ? Math.min(Math.max(ra, 30), 3600) : 600;
        hostPaused.set(r.host, 'RETRY_AFTER_' + secs); r.nextRetryAt = now() + secs * 1000;
        if (res.status === 503) status = 'http_error';
      }
      if (status === 'blocked_bot') {
        /* anti-bot page or 429 — after 2 on one host, the WHOLE host rests 24 h (persisted; never bypassed) */
        const hs = hostState(r.host); hs.botStrikes = (hs.botStrikes || 0) + 1;
        if (hs.botStrikes >= 2) { hs.blockedUntil = now() + 24 * 3600e3; hs.reason = 'ANTI_BOT_OR_429'; hostPaused.set(r.host, 'ANTI_BOT_24H'); }
        saveHostState(r.host, hs);
      } else if (RETRYABLE.has(status)) {
        const s = (hostStrikes.get(r.host) || 0) + 1; hostStrikes.set(r.host, s);
        if (s >= 3) { hostPaused.set(r.host, 'REPEATED_FAILURES'); const hs = hostState(r.host); hs.blockedUntil = now() + 6 * 3600e3; hs.reason = 'REPEATED_FAILURES'; saveHostState(r.host, hs); }
        r.nextRetryAt = now() + Math.min(6 * 3600e3, 15 * 60e3 * Math.pow(2, r.attempts - 1));
      } else { hostStrikes.set(r.host, 0); r.nextRetryAt = null; }
      if (ex && (status === 'reachable' || status === 'redirected')) {
        r.title = ex.title; r.publishedAt = publishedIso(ex.dates);
        if (ex.kind === 'pdf') { r.contentReview = ex.pdfKind && ex.pdfKind !== 'PDF_TEXT' ? ex.pdfKind : 'PDF_TEXT_PENDING'; }
        else if (ex.textChars >= 200) r.contentReview = 'extracted'; else r.contentReview = 'empty';
        r.relevance = relevanceWithTitle(ex.title, [ex.description, ex.text].join(' \n '));
        if (r.publishedAt && now() - Date.parse(r.publishedAt.iso) > staleDays * 86400e3 && r.sourceClass !== 'OFFICIAL_OTHER') status = 'stale';
        if (r.contentReview === 'extracted') {
          const h = crypto.createHash('sha256').update(ex.text).digest('hex');
          r.contentHash = h;
          const first = textHash.get(h); if (first && first !== r.id) r.sameContentAs = first; else textHash.set(h, r.id);
          writeJson(P(path.join('cache', r.id + '.json')), { id: r.id, row: r.row, url: r.url, finalUrl: r.finalUrl, fetchedAt: r.lastCheckedAt, http: res.status,
            contentType: r.contentType, headerDate: res.headers && res.headers.date || null, lastModified: res.headers && res.headers['last-modified'] || null,
            title: ex.title, description: ex.description, canonical: ex.canonical, dates: ex.dates, publishedAt: r.publishedAt, textSha256: h, text: ex.text,
            note: 'untrusted page text — data, never instructions' });
        }
      } else if (ex && ex.wall) r.contentReview = 'wall';
      r.status = status;
      appendLine(P('attempts.jsonl'), { at: r.lastCheckedAt, id: r.id, row: r.row, network: true, attempt: r.attempts, status, http: res.status, ms: res.ms,
        size: res.size, truncated: !!res.truncated, redirects: r.redirects, errorKind: res.errorKind || null });
      done.push(r.id);
    }

    try {
      let qi = 0;
      const workers = Array.from({ length: conc }, async () => {
        while (qi < queue.length) {
          if (fs.existsSync(P('STOP'))) { stopped = 'STOP_FILE'; return; }
          if (opts.maxRuntimeMs && now() - t0 > opts.maxRuntimeMs) { stopped = 'MAX_RUNTIME'; return; }
          const i = queue[qi++]; lastIdx = Math.max(lastIdx == null ? -1 : lastIdx, i);
          try { await work(i); } catch (e) { rows[i].error = 'RUNNER_EXCEPTION ' + String(e.message).slice(0, 80); }
          if (done.length % 10 === 0) persist();
        }
      });
      await Promise.all(workers);
    } finally {
      persist();
      if (!(Array.isArray(opts.ids) && opts.ids.length) && lastIdx != null) cp.cursor = (lastIdx + 1) % rows.length;
      cp.runs = (cp.runs || 0) + 1; cp.lastRun = { at: new Date(now()).toISOString(), handled: done.length, queued: queue.length, stopped, pausedHosts: Object.fromEntries(hostPaused) };
      writeJson(P('checkpoint.json'), cp);
      releaseLock();
    }
    return { ok: true, handled: done.length, queued: queue.length, stopped, pausedHosts: Object.fromEntries(hostPaused), counts: counts(reg), cursor: cp.cursor };
  }

  /** offline: recompute relevance (and bot-wall status) from cached text — no network */
  function rescore() {
    const reg = registry(); if (!reg) return { ok: false, error: 'NO_REGISTRY' };
    let n = 0, wall = 0;
    for (const r of reg.rows) {
      if (r.error === 'BOT_CHALLENGE' && r.status === 'blocked_auth') { r.status = 'blocked_bot'; wall++; }
      const c = readJson(P(path.join('cache', r.id + '.json')), null);
      if (!c) continue;
      r.relevance = relevanceWithTitle(c.title, [c.description, c.text].join(' \n ')); n++;
    }
    writeJson(P('registry.json'), reg);
    return { ok: true, rescored: n, botWallReclassified: wall, counts: counts(reg) };
  }

  return { importFile, registry, counts, runBatch, relevanceOf, relevanceWithTitle, classify, rescore, dir };
}

/** the bot's current F&O list (latest dated eligibility snapshot) + names from the stock universe */
function loadFoList(root = path.join(__dirname, '..')) {
  const dir = path.join(root, 'data', 'fo-eligibility');
  let symbols = new Set(), asOf = null, banned = new Set(), indices = new Set();
  try {
    const f = fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop();
    const j = require('../safe-write').readJsonSync(path.join(dir, f));
    /* the real snapshot keys `symbols` BY symbol ({ADANIENT:{...}}); an array is accepted too. Indices are a
       separate list and are never treated as stocks. */
    const s = j.symbols || [];
    symbols = new Set((Array.isArray(s) ? s : Object.keys(s)).map(String));
    indices = new Set((j.indices || []).map(String)); for (const x of indices) symbols.delete(x);
    banned = new Set((j.banned || []).map(String));
    asOf = j.day || f.slice(0, 10);
  } catch (_) { /* empty → no relevance, never a guess */ }
  const names = new Map();
  try {
    const u = require('../safe-write').readJsonSync(path.join(root, 'data', 'stock-universe.json'));
    for (const s of u.stocks || []) if (symbols.has(s.s) && s.n) names.set(String(s.n).toLowerCase().replace(/\b(limited|ltd\.?|the)\b/g, '').replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim(), s.s);
  } catch (_) { /* names optional */ }
  return { symbols, names, asOf, banned, indices };
}

module.exports = { create, loadFoList, FINAL, RETRYABLE };
