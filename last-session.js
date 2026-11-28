'use strict';
/**
 * last-session.js — "છેલ્લા session નો data" when the market is closed (owner 28-11-2026, feature list #1).
 *
 * Problem: on a weekend / holiday / before 09:15 several live pages are blank ("—", "not read yet") because their
 * API answers from the bot's memory, which only fills while the market is open.
 *
 * What this does (read-only for trading; it never changes what an API answers):
 *   installHook(app)  BEFORE the routes: for the GET paths listed in config/last-session.json, while the NSE F&O
 *                     session is open (trading day 09:15–15:30 IST, market-calendar.js), keeps the latest NON-EMPTY
 *                     200 answer on disk: data/last-session/<key>.json = { savedAt, path, query, body }.
 *                     At most one write per key per `minGapSec`; at most `maxKeysPerPath` query variants per path.
 *   mount(app)        GET /api/last-session/status  → { open, day, paths[], saved:[{path,query,savedAt}] }
 *                     GET /api/last-session/get?u=/api/fno-table[?query] → { ok, savedAt, body } | 404
 * The page side is public/js/last-session.js: when the market is closed it shows the saved answer with a clear
 * "📼 છેલ્લું session" banner and a "Live જુઓ" switch. 0 Dhan calls, 0 AI calls, no order path.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { readJsonSync } = require('./safe-write.js');

const ROOT = __dirname;
const DIR = process.env.LAST_SESSION_DIR || path.join(ROOT, 'data', 'last-session');   // env: tests only
const CFG = path.join(ROOT, 'config', 'last-session.json');
const IST = 330 * 60000;
const DEFAULT = { paths: ['/api/fno-table', '/api/fno-table/chain', '/api/stock-options/table', '/api/early915/board', '/api/continuous/board'],
  minGapSec: 60, maxKeysPerPath: 300, maxBytes: 5e6 };

const S = { saved: 0, skippedEmpty: 0, skippedBig: 0, errors: 0, lastError: null };
const lastWrite = new Map();     // key → ms
const keysOf = new Map();        // path → Set(key)

function config() {
  try {
    const c = readJsonSync(CFG, { fallback: null });
    if (!c || typeof c !== 'object') return DEFAULT;
    return { ...DEFAULT, ...c, paths: Array.isArray(c.paths) ? c.paths.filter((p) => /^\/api\/[\w/-]+$/.test(p)) : DEFAULT.paths };
  } catch (e) { S.errors++; S.lastError = 'config: ' + e.message; return DEFAULT; }
}
let _cfg = null, _cfgAt = 0;
const cfg = () => { if (!_cfg || Date.now() - _cfgAt > 60e3) { _cfg = config(); _cfgAt = Date.now(); } return _cfg; };

const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
/** the NSE F&O regular session is open: a trading day (special sessions excluded — their hours differ) and 09:15–15:30 IST */
function sessionOpen(ms = Date.now()) {
  const d = new Date(ms + IST), min = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (min < 9 * 60 + 15 || min > 15 * 60 + 30) return false;
  try { return require('./market-calendar.js').isExchangeTradingDay(istDay(ms), 'NSE_FNO') === true; }
  catch (e) { S.errors++; S.lastError = 'calendar: ' + e.message; return false; }
}

function queryKey(q) {
  const keys = Object.keys(q || {}).sort();
  return keys.map((k) => `${k}=${String(q[k])}`).join('&').slice(0, 300);
}
const fileFor = (p, qk) => path.join(DIR, crypto.createHash('sha1').update(p + '?' + qk).digest('hex').slice(0, 20) + '.json');

/** an answer worth keeping: not an error, not tiny, and any top-level rows / list array has content */
function useful(body, text) {
  if (!body || typeof body !== 'object' || body.ok === false || body.error) return false;
  if (text.length < 200) return false;
  for (const k of ['rows', 'list', 'stocks', 'items']) if (Array.isArray(body[k]) && body[k].length === 0) return false;
  return true;
}

function save(p, q, body, now) {
  const c = cfg(), qk = queryKey(q), key = p + '?' + qk;
  if (now - (lastWrite.get(key) || 0) < c.minGapSec * 1000) return;
  const set = keysOf.get(p) || new Set(); keysOf.set(p, set);
  if (!set.has(key) && set.size >= c.maxKeysPerPath) return;
  let text; try { text = JSON.stringify(body); } catch (e) { S.errors++; S.lastError = 'stringify: ' + e.message; return; }
  if (!useful(body, text)) { S.skippedEmpty++; return; }
  if (text.length > c.maxBytes) { S.skippedBig++; return; }
  lastWrite.set(key, now); set.add(key);
  const file = fileFor(p, qk), tmp = file + '.tmp-' + process.pid;
  const out = `{"savedAt":${JSON.stringify(new Date(now).toISOString())},"path":${JSON.stringify(p)},"query":${JSON.stringify(qk)},"body":${text}}`;
  fs.promises.mkdir(DIR, { recursive: true })
    .then(() => fs.promises.writeFile(tmp, out))
    .then(() => fs.promises.rename(tmp, file))
    .then(() => { S.saved++; })
    .catch((e) => { S.errors++; S.lastError = 'write: ' + e.message; });
}

function installHook(app, opts = {}) {
  const now = opts.now || Date.now;
  app.use('/api', (req, res, next) => {
    if (req.method !== 'GET') return next();
    const p = '/api' + req.path;
    if (!cfg().paths.includes(p)) return next();
    const t = now();
    if (!sessionOpen(t)) return next();
    const send = res.json.bind(res);
    res.json = (body) => {
      try { if ((res.statusCode || 200) === 200) save(p, req.query, body, t); }
      catch (e) { S.errors++; S.lastError = 'hook: ' + e.message; }
      return send(body);
    };
    next();
  });
}

function readSaved(p, qk) {
  try { const j = readJsonSync(fileFor(p, qk), { fallback: null }); return j && typeof j === 'object' && j.body !== undefined ? j : null; }
  catch (e) { S.errors++; S.lastError = 'read: ' + e.message; return null; }
}

function mount(app, opts = {}) {
  const now = opts.now || Date.now;
  app.get('/api/last-session/status', (req, res) => {
    const t = now(), c = cfg();
    let saved = [];
    try {
      saved = fs.readdirSync(DIR).filter((f) => /^[0-9a-f]{20}\.json$/.test(f)).slice(0, 2000).map((f) => {
        try { const j = readJsonSync(path.join(DIR, f), { fallback: null }); return j && typeof j.path === 'string' ? { path: j.path, query: j.query, savedAt: j.savedAt } : null; }
        catch (e) { S.errors++; return null; }
      }).filter((x) => x && !x.query).sort((a, b) => (a.path < b.path ? -1 : 1));
    } catch (e) { if (e.code !== 'ENOENT') { S.errors++; S.lastError = 'list: ' + e.message; } }
    res.json({ ok: true, open: sessionOpen(t), day: istDay(t), paths: c.paths, saved, stats: { ...S } });
  });
  app.get('/api/last-session/get', (req, res) => {
    const u = String(req.query.u || '');
    let url; try { url = new URL(u, 'http://x'); } catch (e) { return res.status(400).json({ ok: false, error: 'bad u' }); }
    if (!cfg().paths.includes(url.pathname)) return res.status(400).json({ ok: false, error: 'path not in config/last-session.json' });
    const q = {}; url.searchParams.forEach((v, k) => { q[k] = v; });
    const j = readSaved(url.pathname, queryKey(q));
    if (!j) return res.status(404).json({ ok: false, error: 'nothing saved yet for this path (it is saved during the next market session)' });
    res.json({ ok: true, savedAt: j.savedAt, path: j.path, query: j.query, body: j.body });
  });
}

module.exports = { installHook, mount, sessionOpen, useful, queryKey, fileFor, config, stats: () => ({ ...S }), DIR, DEFAULT };
