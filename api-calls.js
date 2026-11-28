'use strict';
/**
 * api-calls.js — ONE shared, cross-process daily counter for every Dhan REST call (T158; docs/248-API-CALL-COUNTER.md).
 *
 * OWNER DECISION 2026-10-13 (data budget): total ≤ 90,000 Dhan calls per IST day (Dhan's own limit is 100,000), in three
 * SHARES — live bot 50,000 · S1 tools 20,000 · S3 20,000, and S3 fetches only 16:00–08:00 IST. A source belongs to a group:
 * 'bot' → bot; 's3' / 's3-*' → s3; every other source ('s1-tools', 'tool:<script>', 'phase4', …) → tools.
 * A non-bot source is refused when its group share, its own cap, the day limit or (S3) its time window would be passed.
 * WAS (2026-10-12): TEAM-PROTOCOL §5 gave the whole account ≤ 40,000 Dhan calls per IST day. Until now every process counted
 * only itself — the bot in memory (dhan-rate lane stats, lost on restart), Phase 4 in bt-data/phase4/calls/, S3 in
 * its own s3-* ledger lines — so nobody could see, let alone hold, the account total. This file is the one place.
 *
 * FILE: data/api-calls/<YYYY-MM-DD IST>.json (override dir: API_CALLS_DIR)
 *   { day, limit, reserveForBot, enforceBot, caps:{s3:20000}, shares:{bot,tools,s3}, windows:{s3:{from,to}}, total, bySource:{bot,s1-tools,s3,phase4,…},
 *     byEndpoint:{…}, refused:{total,bySource,byCode}, createdAt, createdBy, updatedAt, policyChanges:[] }
 *
 * RULE: reserve(source, n) is refused when total + n > limit − (source !== 'bot' ? reserveForBot : 0), or when
 * caps[source] would be passed. Counts are SPENT calls: there is no release (a refused or failed HTTP call that
 * was reserved stays counted — the conservative side).
 *
 * BOT = COUNT-ONLY BY DEFAULT (enforceBot:false). MEASURED 2026-10-13 from data/data-panel/*.jsonl (lane call
 * counters, restarts summed): the bot alone made ~44,300 (10-08), ~60,500 (10-09) and ~59,100 (10-12) lane calls
 * per day. Enforcing 40,000 on the bot would stop its chains/quotes/candles around midday. So the bot is always
 * counted, never refused, until enforceBot is set (config/api-calls.json or `node api-calls.js set enforceBot true`).
 * Every OTHER source is enforced, fail closed.
 *
 * LOCK: data/api-calls/.lock created with O_EXCL ('wx'), body {pid, host, at, nonce}. Wait ≤ 2 s (poll 3–6 ms),
 * then refuse (fail closed). Stale = holder pid dead on this host, or lock older than 10 s (a hold is ~ms); a
 * stale lock is renamed aside and re-read before it is deleted, so a fresh lock moved by mistake is put back
 * (link, never overwrite) and its owner refuses (LOCK_LOST) instead of writing over a newer count. The owner
 * re-checks its nonce just before the atomic write (safe-write rename) and before unlinking.
 *
 * DAY ROLL-OVER: the file is chosen by the IST day at the moment of the call; a new day starts a new file.
 * ensureToday() creates it (the bot: startDaily() at boot and 00:00:05 IST; also the bot's first REST call
 * of a day creates it, because source 'bot' never requires the file to exist). mustExist:true (S3's rule)
 * refuses when today's file is missing instead of creating it.
 *
 * PROCESS SOURCE: dhan-rate.js calls laneGate(lane) before every 'quote' / 'chain' / 'data' lane job — i.e.
 * before each Dhan REST request of the process. The source of those calls is the process's: 'bot' when the main
 * module is <repo>/server.js, otherwise 'tool:<script>' until the process calls setSource('s1-tools' | 'phase4'
 * | 's3' …). prepay:true on an explicit reserve() credits the NEXT lane call of this process (no double count).
 * NOT COUNTED (outside the lanes): token mint, /v2/fundlimit (dhan-auth.verify, connect), /v2/positions,
 * /v2/orders — account endpoints, not the data budget. The WebSocket feed is never touched.
 *
 * Paper only. This module never calls Dhan.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { dataDir, ROOT } = require('./data-paths.js');
const SW = require('./safe-write.js');

const IST = 330 * 60000;
const DEFAULTS = Object.freeze({ limit: 90000, reserveForBot: 0, enforceBot: false, caps: Object.freeze({ s3: 20000 }),
  shares: Object.freeze({ bot: 50000, tools: 20000, s3: 20000 }), windows: Object.freeze({ s3: Object.freeze({ from: '16:00', to: '08:00' }) }) });
const GROUPS = Object.freeze(['bot', 'tools', 's3']);
/** the owner's three shares: which group a source spends from */
const groupOf = (src) => (src === 'bot' ? 'bot' : src === 's3' || /^s3[-:_.]/.test(src) ? 's3' : 'tools');
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const hm = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
/** inside {from, to} (IST, may wrap midnight: 16:00 → 08:00) */
function inWindow(w, now) {
  if (!w || !HHMM.test(w.from || '') || !HHMM.test(w.to || '')) return true;
  const m = Math.floor(((now + IST) % 86400e3) / 60000), a = hm(w.from), b = hm(w.to);
  return a <= b ? m >= a && m < b : m >= a || m < b;
}
/** owner 2026-11-28: on a day with NO NSE F&O session (weekend or listed holiday) the S3 window is open all day.
 *  Source = market-calendar.js (config/market-holidays.json), the bot's own holiday list; a listed special session
 *  (Muhurat, Budget Saturday) IS a session day → normal window. A weekday in a year the calendar does not cover is
 *  treated as a trading day (fail closed = normal 16:00–08:00 window). */
let _nonTradingOverride = null;
function nonTradingDay(day) {
  try {
    if (typeof _nonTradingOverride === 'function') return !!_nonTradingOverride(day);
    const ex = require('./market-calendar.js').isExchangeTradingDay(day, 'NSE_FNO');
    if (ex === false) return true;
    if (ex === null) { const w = new Date(day + 'T00:00:00Z').getUTCDay(); return w === 0 || w === 6; }   // special sessions are checked first inside
    return false;
  } catch (e) { S.ioErrors++; S.lastError = `calendar: ${String((e && e.message) || e).slice(0, 200)}`; return false; }
}
/** is group `grp` inside its time window at `now`? (s3: all day on a non-trading day) */
function windowOpen(grp, w, now) {
  if (grp === 's3' && w && nonTradingDay(new Date(now + IST).toISOString().slice(0, 10))) return true;
  return inWindow(w, now);
}
const LOCK_WAIT_MS = 2000;
const STALE_MS = 10000;
const SRC_RE = /^[a-z0-9][a-z0-9:_.-]{0,39}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DHAN_LANES = new Set(['quote', 'chain', 'data']);
const POLICY_KEYS = new Set(['limit', 'reserveForBot', 'enforceBot']);

const S = { reserved: 0, refused: 0, uncounted: 0, lockTimeouts: 0, lockLost: 0, staleBroken: 0, staleRestored: 0,
            prepaidUsed: 0, laneRefusals: 0, ioErrors: 0, lastError: null, lastRefusal: null, warnedOver: null };

const istDay = (ms = Date.now()) => new Date(ms + IST).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const noteErr = (where, e) => { S.ioErrors++; S.lastError = `${where}: ${String((e && e.message) || e).slice(0, 200)}`; };

/** the counter directory: API_CALLS_DIR, else data/api-calls — but never the owner's file from a test run standalone */
function dir() {
  if (!process.env.API_CALLS_DIR && /[\\/]test[\\/][^\\/]+\.test\.js$/.test(String(process.argv[1] || ''))) {
    return path.join(os.tmpdir(), `ag-api-calls-standalone-test-${process.pid}`);
  }
  return dataDir('api-calls', 'API_CALLS_DIR');
}
const fileFor = (day) => path.join(dir(), `${day}.json`);
const lockFile = () => path.join(dir(), '.lock');

/* ── policy (config/api-calls.json; defaults are the owner's numbers) ───────────────────────── */
let _pol = null, _polAt = 0;
function policy() {
  if (_pol && Date.now() - _polAt < 60e3) return _pol;
  const file = process.env.API_CALLS_CONFIG || path.join(ROOT, 'config', 'api-calls.json');
  let c = {};
  try { c = SW.readJsonSync(file, { fallback: {} }) || {}; }
  catch (e) { noteErr('config', e); c = {}; }           // unreadable config → the owner's defaults (the strict numbers)
  const num = (v, d) => (Number.isInteger(v) && v >= 0 ? v : d);
  const caps = { ...DEFAULTS.caps };
  if (c.caps && typeof c.caps === 'object') for (const [k, v] of Object.entries(c.caps)) if (SRC_RE.test(k) && Number.isInteger(v) && v >= 0) caps[k] = v;
  const shares = { ...DEFAULTS.shares };
  if (c.shares && typeof c.shares === 'object') for (const g of GROUPS) if (Number.isInteger(c.shares[g]) && c.shares[g] >= 0) shares[g] = c.shares[g];
  const windows = { ...DEFAULTS.windows };
  if (c.windows && typeof c.windows === 'object') for (const g of GROUPS) { const w = c.windows[g]; if (w === null) delete windows[g]; else if (w && HHMM.test(w.from || '') && HHMM.test(w.to || '')) windows[g] = { from: w.from, to: w.to }; }
  _pol = { limit: num(c.limit, DEFAULTS.limit), reserveForBot: num(c.reserveForBot, DEFAULTS.reserveForBot),
           enforceBot: c.enforceBot === true, caps, shares, windows };
  _polAt = Date.now();
  return _pol;
}

function fresh(day, now) {
  const p = policy();
  const at = new Date(now).toISOString();
  return { day, limit: p.limit, reserveForBot: p.reserveForBot, enforceBot: p.enforceBot, caps: { ...p.caps }, shares: { ...p.shares }, windows: JSON.parse(JSON.stringify(p.windows)),
           total: 0, bySource: {}, byEndpoint: {}, refused: { total: 0, bySource: {}, byCode: {} },
           createdAt: at, createdBy: `${procSource()}#${process.pid}`, updatedAt: at, policyChanges: [] };
}

/** read + validate one day file. Missing → null. Anything unreadable or malformed → throws (callers fail closed). */
function readDay(day) {
  let raw;
  try { raw = fs.readFileSync(fileFor(day), 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  let d;
  try { d = JSON.parse(raw); } catch (e) { throw new Error(`api-calls ${day}.json is not JSON (${e.message})`); }
  const okNum = (v) => Number.isInteger(v) && v >= 0;
  if (!d || typeof d !== 'object' || d.day !== day || !okNum(d.total) || !okNum(d.limit) || !okNum(d.reserveForBot)
      || !d.bySource || typeof d.bySource !== 'object' || !d.byEndpoint || typeof d.byEndpoint !== 'object') {
    throw new Error(`api-calls ${day}.json has the wrong shape — refusing to guess a count`);
  }
  if (!d.refused || typeof d.refused !== 'object') d.refused = { total: 0, bySource: {}, byCode: {} };
  if (!d.caps || typeof d.caps !== 'object') d.caps = {};
  /* a day file written before the 2026-10-13 shares decision has none: today's policy fills them (not written back) */
  if (!d.shares || typeof d.shares !== 'object') d.shares = { ...policy().shares };
  if (!d.windows || typeof d.windows !== 'object') d.windows = JSON.parse(JSON.stringify(policy().windows));
  if (!Array.isArray(d.policyChanges)) d.policyChanges = [];
  return d;
}

/* ── the cross-process lock ─────────────────────────────────────────────────────────────────── */
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
function unlinkQuiet(p) {
  try { fs.unlinkSync(p); } catch (e) { if (e.code !== 'ENOENT') noteErr('unlink', e); }
}
function readLock(lock) {
  try { return fs.readFileSync(lock, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? null : undefined; }
}

/** break the lock only if it is stale; returns true when a stale lock was removed */
function breakIfStale(lock) {
  const raw = readLock(lock);
  if (raw === null || raw === undefined) return false;
  let mtime = Date.now();
  try { mtime = fs.statSync(lock).mtimeMs; } catch (e) { return false; }
  let h = null;
  try { h = JSON.parse(raw); } catch (e) { h = null; }                      // empty = a holder mid-write (or dead mid-write)
  const at = h && Number.isFinite(Number(h.at)) ? Number(h.at) : mtime;
  const dead = !!(h && h.host === os.hostname() && Number(h.pid) !== process.pid && !alive(Number(h.pid)));
  if (!dead && Date.now() - at <= STALE_MS) return false;
  const aside = `${lock}.stale-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  try { fs.renameSync(lock, aside); } catch (e) { return false; }            // someone else got there first
  const moved = readLock(aside);
  if (moved === raw) { unlinkQuiet(aside); S.staleBroken++; return true; }
  /* we moved a FRESH lock (it was replaced between our read and our rename): put it back without overwriting */
  try { fs.linkSync(aside, lock); S.staleRestored++; } catch (e) { noteErr('restore-lock', e); }
  unlinkQuiet(aside);
  return false;
}

/** acquire → nonce, or null after waitMs (the caller refuses) */
async function acquire(waitMs) {
  const lock = lockFile();
  const nonce = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const body = JSON.stringify({ pid: process.pid, host: os.hostname(), at: Date.now(), nonce });
  const deadline = Date.now() + waitMs;
  for (;;) {
    let busy = false;
    try {
      const fd = fs.openSync(lock, 'wx');
      try { fs.writeSync(fd, body); } finally { fs.closeSync(fd); }
      return nonce;
    } catch (e) {
      if (e.code === 'ENOENT') { fs.mkdirSync(path.dirname(lock), { recursive: true }); continue; }
      if (e.code === 'EEXIST') busy = true;
      else if (e.code !== 'EPERM' && e.code !== 'EACCES' && e.code !== 'EBUSY') throw e;
    }
    if (busy && breakIfStale(lock)) continue;
    if (Date.now() >= deadline) return null;
    await sleep(3 + Math.floor(Math.random() * 4));
  }
}
function stillMine(nonce) {
  const raw = readLock(lockFile());
  if (!raw) return false;
  try { return JSON.parse(raw).nonce === nonce; } catch (e) { return false; }
}
function release(nonce) {
  if (stillMine(nonce)) unlinkQuiet(lockFile());
  else S.lockLost++;
}

/** run fn(doc-or-null) under the lock; fn returns { write: doc|null, result }. Throws { code } on lock trouble. */
async function withDayLock(waitMs, fn) {
  const nonce = await acquire(waitMs);
  if (!nonce) { S.lockTimeouts++; throw Object.assign(new Error(`counter lock busy for more than ${waitMs} ms`), { code: 'LOCK_TIMEOUT' }); }
  try {
    const out = fn();
    if (out && out.write) {
      if (!stillMine(nonce)) { S.lockLost++; throw Object.assign(new Error('counter lock was taken over before the write'), { code: 'LOCK_LOST' }); }
      SW.writeJsonSync(fileFor(out.write.day), out.write, { fsync: false, pretty: 1 });
    }
    return out ? out.result : undefined;
  } finally { release(nonce); }
}

/* one in-process queue in front of the file lock (calls from one process never poll against each other) */
let _q = Promise.resolve();
function serial(fn) {
  const p = _q.then(fn, fn);
  _q = p.then(() => null, () => null);
  return p;
}

/* ── the process's own source (dhan-rate lanes) ─────────────────────────────────────────────── */
let _proc = null;
let _prepaid = 0;
function defaultSource() {
  const main = require.main && require.main.filename ? path.resolve(require.main.filename) : '';
  if (main && main.toLowerCase() === path.join(ROOT, 'server.js').toLowerCase()) return 'bot';
  const base = path.basename(main || 'unknown', '.js').toLowerCase().replace(/[^a-z0-9_.-]/g, '-').slice(0, 30) || 'unknown';
  return `tool:${base}`;
}
function procSource() { return (_proc && _proc.source) || defaultSource(); }

/** declare who this process is ('s1-tools', 'phase4', 's3', …); opts.mustExist / opts.cap apply to its lane calls */
function setSource(source, opts = {}) {
  const s = String(source || '').toLowerCase();
  if (!SRC_RE.test(s)) throw new TypeError(`api-calls: bad source name "${source}"`);
  _proc = { source: s, mustExist: opts.mustExist === true, cap: Number.isInteger(opts.cap) && opts.cap >= 0 ? opts.cap : null };
  return _proc;
}

/**
 * Count n calls for `source` BEFORE they are sent. Never throws.
 * @returns {Promise<{ok, counted, remaining, total, limit, source, day, code?, reason?, overLimit?}>}
 */
function reserve(source, n = 1, opts = {}) {
  return serial(() => _reserve(source, n, opts));
}
async function _reserve(source, n, opts) {
  const src = String(source || '').toLowerCase();
  const now = typeof opts.now === 'number' ? opts.now : Date.now();
  const day = istDay(now);
  const refuse = (code, reason, extra = {}) => { S.refused++; S.lastRefusal = { at: new Date(now).toISOString(), source: src, code, reason }; return { ok: false, counted: false, source: src, day, code, reason, ...extra }; };
  if (!SRC_RE.test(src)) return refuse('BAD_SOURCE', `bad source name "${source}"`);
  if (!Number.isInteger(n) || n < 1 || n > 10000) return refuse('BAD_N', `n must be an integer 1..10000 (got ${n})`);
  const endpoint = String(opts.endpoint || 'unspecified').replace(/[^\w:/.-]/g, '_').slice(0, 60);
  const isBot = src === 'bot';
  const waitMs = Number.isFinite(opts.waitMs) ? opts.waitMs : LOCK_WAIT_MS;
  let r;
  try {
    r = await withDayLock(waitMs, () => {
      let d = readDay(day);
      if (!d) {
        if (opts.mustExist) return { write: null, result: { ok: false, code: 'NO_DAY_FILE', reason: `${day}.json does not exist yet (the bot creates it at boot and 00:00:05 IST) — 0 calls` } };
        d = fresh(day, now);
      }
      const enforce = !isBot || d.enforceBot === true;
      const eff = isBot ? d.limit : Math.max(0, d.limit - d.reserveForBot);
      const capFile = Number.isInteger(d.caps[src]) ? d.caps[src] : null;
      const capOpt = Number.isInteger(opts.cap) ? opts.cap : null;
      const cap = capFile === null ? capOpt : capOpt === null ? capFile : Math.min(capFile, capOpt);
      const used = d.bySource[src] || 0;
      let code = null, reason = null;
      const grp = groupOf(src);
      const share = Number.isInteger(d.shares[grp]) ? d.shares[grp] : null;
      const grpUsed = share === null ? 0 : Object.entries(d.bySource).reduce((a, [k, v]) => a + (groupOf(k) === grp ? v : 0), 0);
      if (d.total + n > eff) { code = 'DAY_LIMIT'; reason = `${d.total} + ${n} > ${eff} (limit ${d.limit}${isBot ? '' : ` − ${d.reserveForBot} kept for the bot`})`; }
      else if (cap !== null && used + n > cap) { code = 'SOURCE_CAP'; reason = `${src} ${used} + ${n} > its cap ${cap}`; }
      else if (share !== null && grpUsed + n > share) { code = 'SHARE'; reason = `${grp} share: ${grpUsed} + ${n} > ${share} (owner 2026-10-13: bot ${d.shares.bot} · tools ${d.shares.tools} · s3 ${d.shares.s3})`; }
      else if (!isBot && d.windows[grp] && !windowOpen(grp, d.windows[grp], now)) { code = 'OUTSIDE_WINDOW'; reason = `${grp} may call Dhan only ${d.windows[grp].from}–${d.windows[grp].to} IST${grp === 's3' ? ' on a trading day (all day on weekends / NSE holidays)' : ''}`; }
      const at = new Date(now).toISOString();
      if (code && enforce) {
        d.refused.total = (d.refused.total || 0) + n;
        d.refused.bySource = d.refused.bySource || {}; d.refused.bySource[src] = (d.refused.bySource[src] || 0) + n;
        d.refused.byCode = d.refused.byCode || {}; d.refused.byCode[code] = (d.refused.byCode[code] || 0) + n;
        d.updatedAt = at;
        return { write: d, result: { ok: false, code, reason, total: d.total, limit: d.limit, remaining: Math.max(0, eff - d.total) } };
      }
      d.total += n;
      d.bySource[src] = used + n;
      d.byEndpoint[endpoint] = (d.byEndpoint[endpoint] || 0) + n;
      d.updatedAt = at;
      return { write: d, result: { ok: true, counted: true, total: d.total, limit: d.limit, remaining: Math.max(0, eff - d.total), ...(code ? { overLimit: true, code, reason } : {}) } };
    });
  } catch (e) {
    noteErr('reserve', e);
    if (isBot && !policy().enforceBot) { S.uncounted++; return { ok: true, counted: false, source: src, day, code: e.code || 'IO', reason: `NOT COUNTED (bot is count-only): ${e.message}` }; }
    return refuse(e.code || 'IO', `counter unavailable — fail closed: ${e.message}`);
  }
  if (!r.ok) return refuse(r.code, r.reason, { total: r.total, limit: r.limit, remaining: r.remaining });
  S.reserved += n;
  if (opts.prepay) _prepaid += n;
  if (r.overLimit && S.warnedOver !== day) { S.warnedOver = day; console.warn(`[api-calls] ${day}: the bot passed the daily budget (${r.reason}) — counted, not refused (enforceBot false)`); }
  return { source: src, day, ...r };
}

/**
 * dhan-rate.js asks this before each lane job. Returns null (go) or an Error with code 'DHAN_BUDGET' (fail closed).
 * Lanes other than quote / chain / data (tests, private lanes) are not Dhan calls and are not counted.
 */
async function laneGate(lane) {
  if (!DHAN_LANES.has(lane)) return null;
  if (_prepaid > 0) { _prepaid--; S.prepaidUsed++; return null; }
  const src = procSource();
  let r;
  try { r = await reserve(src, 1, { endpoint: `lane:${lane}`, mustExist: !!(_proc && _proc.mustExist), cap: _proc && _proc.cap !== null ? _proc.cap : undefined }); }
  catch (e) { r = { ok: src === 'bot' && !policy().enforceBot, code: 'IO', reason: e.message }; }
  if (r.ok) return null;
  S.laneRefusals++;
  return Object.assign(new Error(`Dhan call budget refused (${src}, ${r.code}): ${r.reason}`), { code: 'DHAN_BUDGET', budget: r });
}

/** create today's file if missing (under the lock). Never throws. */
function ensureToday(opts = {}) {
  return serial(async () => {
    const now = typeof opts.now === 'number' ? opts.now : Date.now();
    const day = istDay(now);
    try {
      return await withDayLock(LOCK_WAIT_MS, () => {
        const d = readDay(day);
        if (d) return { write: null, result: { ok: true, created: false, day, file: fileFor(day) } };
        return { write: fresh(day, now), result: { ok: true, created: true, day, file: fileFor(day) } };
      });
    } catch (e) { noteErr('ensure', e); return { ok: false, created: false, day, error: e.message, code: e.code || 'IO' }; }
  });
}

/** change today's policy (limit / reserveForBot / enforceBot / caps.<source> / shares.<bot|tools|s3>) under the lock, logged in the file */
function setPolicy(key, value, opts = {}) {
  return serial(async () => {
    const now = typeof opts.now === 'number' ? opts.now : Date.now();
    const day = istDay(now);
    const capKey = /^caps\.([a-z0-9][a-z0-9:_.-]{0,39})$/.exec(String(key));
    const shareKey = /^shares\.(bot|tools|s3)$/.exec(String(key));
    if (!POLICY_KEYS.has(key) && !capKey && !shareKey) return { ok: false, error: `unknown key ${key} (limit | reserveForBot | enforceBot | caps.<source> | shares.<bot|tools|s3>)` };
    const v = key === 'enforceBot' ? (value === true || value === 'true') : Number(value);
    if (key !== 'enforceBot' && !(Number.isInteger(v) && v >= 0)) return { ok: false, error: `${key} must be an integer ≥ 0` };
    try {
      return await withDayLock(LOCK_WAIT_MS, () => {
        const d = readDay(day) || fresh(day, now);
        const from = capKey ? (d.caps[capKey[1]] ?? null) : shareKey ? (d.shares[shareKey[1]] ?? null) : d[key];
        if (capKey) d.caps[capKey[1]] = v; else if (shareKey) d.shares[shareKey[1]] = v; else d[key] = v;
        d.policyChanges.push({ at: new Date(now).toISOString(), key, from, to: v, by: `${procSource()}#${process.pid}`, why: String(opts.why || '').slice(0, 200) || null });
        d.updatedAt = new Date(now).toISOString();
        return { write: d, result: { ok: true, day, key, from, to: v } };
      });
    } catch (e) { noteErr('set', e); return { ok: false, error: e.message, code: e.code || 'IO' }; }
  });
}

/** read-only view of one day (default today) + this process's own counters */
function status(day = istDay()) {
  const base = { ok: true, day, file: path.relative(ROOT, fileFor(day)).replace(/\\/g, '/'), process: { pid: process.pid, source: procSource(), prepaid: _prepaid, ...S }, policyDefaults: policy() };
  let d;
  try { d = readDay(day); } catch (e) { return { ...base, ok: false, exists: true, error: e.message }; }
  if (!d) return { ...base, exists: false, note: 'no counter file for this day — S3 rule: make 0 Dhan calls; the bot creates it at boot and 00:00:05 IST (or: node api-calls.js ensure)' };
  const toolLimit = Math.max(0, d.limit - d.reserveForBot);
  const byGroup = {};
  for (const g of GROUPS) {
    const used = Object.entries(d.bySource).reduce((a, [k, v]) => a + (groupOf(k) === g ? v : 0), 0);
    const share = Number.isInteger(d.shares[g]) ? d.shares[g] : null;
    byGroup[g] = { used, share, remaining: share === null ? null : Math.max(0, share - used), pct: share ? Math.round((used / share) * 1000) / 10 : null, over: share !== null && used > share,
                   window: d.windows[g] || null, ...(g === 's3' && d.windows[g] ? { windowAllDay: nonTradingDay(day) } : {}), enforced: g !== 'bot' || d.enforceBot === true };
  }
  return { ...base, exists: true, ...d, byGroup, toolLimit, remainingForTools: Math.max(0, toolLimit - d.total), remainingForBot: Math.max(0, d.limit - d.total),
           pctUsed: d.limit ? Math.round((d.total / d.limit) * 1000) / 10 : null, botMode: d.enforceBot ? 'ENFORCED' : 'COUNT_ONLY' };
}

/* ── the bot: create the file at boot and every day at 00:00:05 IST ─────────────────────────── */
let _timer = null;
function msToNext000005(now = Date.now()) {
  const t = now + IST;
  let next = Math.floor(t / 86400e3) * 86400e3 + 5000;          // today's 00:00:05 IST
  if (next <= t) next += 86400e3;                                // already past → tomorrow's
  return next - t;
}
function startDaily(log = (m) => console.log(m)) {
  if (_timer) return false;
  const tick = () => {
    ensureToday().then((r) => { if (!r.ok) log(`[api-calls] ensureToday failed: ${r.error}`); else if (r.created) log(`[api-calls] created ${r.day}.json`); });
    _timer = setTimeout(tick, msToNext000005());
    if (_timer.unref) _timer.unref();
  };
  tick();
  return true;
}
function stopDaily() { if (_timer) clearTimeout(_timer); _timer = null; }

/** GET /api/api-calls/today[?day=YYYY-MM-DD] (read-only) + the daily file creation */
function mount(app, deps = {}) {
  app.get('/api/api-calls/today', (req, res) => {
    try {
      const q = String((req.query && req.query.day) || '');
      if (q && !DAY_RE.test(q)) return res.status(400).json({ ok: false, error: 'bad day (YYYY-MM-DD)' });
      res.json(status(q || istDay()));
    } catch (e) { res.status(500).json({ ok: false, error: String(e.message).slice(0, 300) }); }
  });
  if (deps.daily !== false) startDaily(deps.log);
}

function _setNonTradingForTests(fn) { _nonTradingOverride = typeof fn === 'function' ? fn : null; }
function _resetForTests() { _nonTradingOverride = null; _proc = null; _prepaid = 0; _pol = null; _polAt = 0; for (const k of Object.keys(S)) S[k] = typeof S[k] === 'number' ? 0 : null; stopDaily(); }

module.exports = { reserve, laneGate, setSource, ensureToday, setPolicy, status, mount, startDaily, stopDaily, istDay, fileFor, dir,
                   msToNext000005, procSource, DEFAULTS, GROUPS, groupOf, inWindow, nonTradingDay, windowOpen, _setNonTradingForTests, LOCK_WAIT_MS, STALE_MS, DHAN_LANES, stats: () => ({ ...S, prepaid: _prepaid }), _resetForTests };

/* CLI: node api-calls.js status [YYYY-MM-DD] | ensure | set <key> <value> [why…] */
if (require.main === module) {
  const [cmd = 'status', a, b, ...rest] = process.argv.slice(2);
  (async () => {
    if (cmd === 'status') { console.log(JSON.stringify(status(a && DAY_RE.test(a) ? a : istDay()), null, 2)); return 0; }
    if (cmd === 'ensure') { const r = await ensureToday(); console.log(JSON.stringify(r)); return r.ok ? 0 : 1; }
    if (cmd === 'set') { const r = await setPolicy(a, b, { why: rest.join(' ') }); console.log(JSON.stringify(r)); return r.ok ? 0 : 1; }
    console.error('usage: node api-calls.js status [YYYY-MM-DD] | ensure | set <limit|reserveForBot|enforceBot|caps.<source>|shares.<bot|tools|s3>> <value> [why]');
    return 2;
  })().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
}
