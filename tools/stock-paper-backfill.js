'use strict';
// Owner-authorized stock-only backtest download. No server, order or token-mint path.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { readJsonSync, writeJsonSync, writeFileAtomicSync } = require('../safe-write');
const ROOT = path.resolve(__dirname, '..'), IST = 19800000, DAY = 86400000;
const JOB = path.join(ROOT, 'bt-data', 'stock-paper-1m-20261020');
const OFFSETS = [0, -1, 1, -2, 2, -3, 3];
const INDEX = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50', 'SENSEX', 'BANKEX']);
const dayOf = t => new Date(t + IST).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const label = k => k === 0 ? 'ATM' : k < 0 ? `ATM${k}` : `ATM+${k}`;
const number = n => n === null || n === undefined || n === '' || typeof n === 'boolean' ? null : Number.isFinite(Number(n)) ? Number(n) : null;
function allowed(t = Date.now()) { const d = new Date(t + IST), m = d.getUTCHours() * 60 + d.getUTCMinutes(); return m >= 960 || m < 480; }
function windows(from, to) {
  const out = [];
  for (let end = to; end >= from;) {
    const start = addDays(end, -13) < from ? from : addDays(end, -13);
    out.push({ from: start, to: end }); end = addDays(start, -1);
  }
  return out;
}
function validatePlan(p) {
  if (p?.version !== 1 || p.interval !== 1 || p.from !== '2021-10-20' || p.to !== '2026-10-19' ||
      !Array.isArray(p.symbols) || !p.symbols.length || p.symbols.length > 500 ||
      new Set(p.symbols.map(s => s.symbol)).size !== p.symbols.length ||
      p.symbols.some(s => !/^[A-Z0-9&._-]{1,40}$/.test(s.symbol) || INDEX.has(s.symbol) || !/^\d+$/.test(s.securityId))) throw Error('INVALID_MANIFEST');
  return p;
}
function totalTasks(p) { return windows(p.from, p.to).length * p.symbols.length * 15; }
function taskAt(p, index) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= totalTasks(p)) throw Error('INVALID_TASK_INDEX');
  const w = windows(p.from, p.to)[Math.floor(index / (p.symbols.length * 15))];
  const stock = p.symbols[Math.floor(index / 15) % p.symbols.length], v = index % 15;
  const type = v ? (v % 2 ? 'CE' : 'PE') : null, offset = v ? OFFSETS[Math.floor((v - 1) / 2)] : null;
  const kind = v ? 'rolling-option' : 'stock';
  const id = `${stock.symbol}_${v ? type + '_' + label(offset) : 'EQ'}_${w.from}_${w.to}`;
  return { id, kind, ...stock, type, offset, ...w, interval: 1 };
}
const taskFile = (dir, t) => path.join(dir, 'cache', t.symbol, t.from.slice(0, 4), t.id + '.json.gz');
function body(t) {
  const common = { securityId: t.securityId, interval: '1', fromDate: t.from, toDate: addDays(t.to, 1) };
  // Request next date for documented exclusive end; trim any empirically inclusive extra bars.
  return t.kind === 'stock' ? { ...common, exchangeSegment: 'NSE_EQ', instrument: 'EQUITY', oi: false } :
    { ...common, exchangeSegment: 'NSE_FNO', instrument: 'OPTSTK', expiryFlag: 'MONTH', expiryCode: 1,
      strike: label(t.offset), drvOptionType: t.type === 'CE' ? 'CALL' : 'PUT',
      requiredData: ['open', 'high', 'low', 'close', 'volume', 'oi', 'iv', 'spot', 'strike'] };
}
function normalize(json, t, at = Date.now()) {
  const d = t.kind === 'stock' ? (json?.data || json) : json?.data?.[t.type === 'CE' ? 'ce' : 'pe'];
  if (!d || !Array.isArray(d.timestamp)) throw Error('INVALID_RESPONSE_SHAPE');
  const fields = { open: 'o', high: 'h', low: 'l', close: 'c', volume: 'v', oi: 'oi', iv: 'iv', spot: 'spot', strike: 'strike' };
  for (const key of ['open', 'high', 'low', 'close']) if (!Array.isArray(d[key]) || d[key].length !== d.timestamp.length) throw Error('INVALID_OHLC_ARRAYS');
  for (const key of Object.keys(fields)) if (d[key] !== undefined && d[key] !== null && (!Array.isArray(d[key]) || d[key].length !== d.timestamp.length)) throw Error('MISALIGNED_ARRAYS');
  const out = { version: 1, taskId: t.id, request: t, status: 'DATA', fetchedAt: new Date(at).toISOString(),
    source: 'Dhan Data API', interval: 1, timestampUnit: 'seconds', ivUnit: 'percent', expiryIdentity: t.kind === 'stock' ? null : 'ROLLING_MONTH_NEAREST_NOT_EXACT_EXPIRY',
    t: [], o: [], h: [], l: [], c: [], v: [], oi: [], iv: [], spot: [], strike: [], droppedOutsideWindow: 0 };
  let prev = -Infinity;
  for (let i = 0; i < d.timestamp.length; i++) {
    const raw = number(d.timestamp[i]), sec = raw > 1e12 ? raw / 1000 : raw;
    if (!Number.isSafeInteger(sec) || sec % 60 !== 0 || sec <= prev) throw Error('INVALID_MINUTE_TIMESTAMPS');
    prev = sec;
    const day = dayOf(sec * 1000);
    if (day < t.from || day > t.to) { out.droppedOutsideWindow++; continue; }
    const values = Object.fromEntries(Object.entries(fields).map(([key, dest]) => [dest, number(d[key]?.[i])]));
    if (![values.o, values.h, values.l, values.c].every(x => x !== null && x > 0) ||
        values.h < Math.max(values.o, values.c, values.l) || values.l > Math.min(values.o, values.c)) throw Error('INVALID_OHLC');
    if (['v', 'oi', 'iv'].some(k => values[k] !== null && values[k] < 0) ||
        (t.kind !== 'stock' && (values.strike === null || values.strike <= 0))) throw Error('INVALID_OPTION_FIELDS');
    out.t.push(sec); for (const k of Object.values(fields)) out[k].push(values[k]);
  }
  out.bars = out.t.length; out.status = out.bars ? 'DATA' : 'EMPTY';
  out.coverage = { first: out.t[0] ?? null, last: out.t.at(-1) ?? null,
    missingOI: out.oi.filter(x => x === null).length, missingIV: out.iv.filter(x => x === null).length,
    note: 'No filled candles. EMPTY does not prove the instrument was not listed. Historical F&O membership and exact expiry still require validation.' };
  return out;
}
function loadCache(file, id) {
  if (!fs.existsSync(file)) return null;
  const r = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)));
  if (r.version !== 1 || r.taskId !== id || !['DATA', 'EMPTY', 'LOCAL_REFERENCE'].includes(r.status)) throw Error('CACHE_INVALID');
  if (r.status !== 'LOCAL_REFERENCE' && (!Array.isArray(r.t) || r.bars !== r.t.length ||
      ['o', 'h', 'l', 'c', 'v', 'oi', 'iv', 'spot', 'strike'].some(k => !Array.isArray(r[k]) || r[k].length !== r.t.length))) throw Error('CACHE_INVALID');
  return r;
}
const saveCache = (file, value) => writeFileAtomicSync(file, zlib.gzipSync(JSON.stringify(value)));
function materialize(r) {
  if (r.status !== 'LOCAL_REFERENCE') return r;
  const s = r.source, st = fs.statSync(s.file);
  if (st.size !== s.bytes || st.mtimeMs !== s.mtimeMs) throw Error('LOCAL_SOURCE_CHANGED');
  const old = JSON.parse(zlib.gunzipSync(fs.readFileSync(s.file)));
  let json;
  if (s.schema === 'stock-1min-bars') {
    json = {};
    for (const [dest, src] of Object.entries({ timestamp: 'ts', open: 'open', high: 'high', low: 'low', close: 'close', volume: 'volume' })) json[dest] = old.bars.map(b => b[src]);
  } else if (s.schema === 'phase4-parallel-arrays') {
    json = { timestamp: old.t, open: old.o, high: old.h, low: old.l, close: old.c, volume: old.v };
  } else throw Error('CACHE_INVALID');
  return { ...normalize(json, r.request), source: `LOCAL_REFERENCE:${s.file}` };
}
function reference(t, sources) {
  if (t.kind !== 'stock') return null;
  const s = (sources?.[t.symbol] || []).find(x => x.from <= t.from && x.to >= t.to);
  if (!s) return null;
  const st = fs.statSync(s.file);
  if (st.size !== s.bytes || st.mtimeMs !== s.mtimeMs) throw Error('LOCAL_SOURCE_CHANGED');
  return { version: 1, taskId: t.id, request: t, status: 'LOCAL_REFERENCE', interval: 1, source: s,
    note: 'Existing one-minute stock candles: read source file and clip to request dates; no new API request. Gaps remain missing.' };
}
async function fetchTask(t, o) {
  const file = taskFile(o.dir, t), cached = loadCache(file, t.id);
  if (cached) return cached;
  const ref = reference(t, o.sources);
  if (ref) { saveCache(file, ref); return ref; }
  if (!o.allowed()) throw Object.assign(Error('DOWNLOAD_WINDOW'), { code: 'WAIT' });
  // Dhan (since 2026-10-28, measured 2026-10-29): rollingoption serves at most ONE trading day per
  // request. Fetching a multi-day window first wastes one 400 "probe" per internal split node, so for
  // any options task spanning more than one day, go straight to single-day pieces (no probe requests).
  if (t.kind !== 'stock' && t.from !== t.to) {
    const parts = [];
    for (let d = t.from;; d = addDays(d, 1)) {
      const child = { ...t, from: d, to: d, id: `${t.symbol}_${t.type + '_' + label(t.offset)}_${d}_${d}` };
      parts.push(materialize(await fetchTask(child, o)));
      if (d === t.to) break;
    }
    const merged = { ...parts[0], taskId: t.id, request: t, splitRequests: true, fetchedAt: new Date(Date.now()).toISOString() };
    for (const k of ['t', 'o', 'h', 'l', 'c', 'v', 'oi', 'iv', 'spot', 'strike']) merged[k] = parts.flatMap(p => p[k]);
    merged.bars = merged.t.length; merged.status = merged.bars ? 'DATA' : 'EMPTY';
    merged.coverage = { first: merged.t[0] ?? null, last: merged.t.at(-1) ?? null, missingOI: merged.oi.filter(x => x === null).length, missingIV: merged.iv.filter(x => x === null).length, note: parts[0].coverage?.note };
    saveCache(file, merged); return merged;
  }
  const r = await o.post(t.kind === 'stock' ? '/v2/charts/intraday' : '/v2/charts/rollingoption', body(t), { key: t.id, sym: t.symbol });
  if (!r.ok) {
    // Dhan since 2026-10-28: rollingoption serves at most ~1 trading day per request; wider windows
    // fail with 400 DH-905 ("Missing required fields, bad values for parameters etc."). Measured
    // 2026-10-29: 14-day and 3-day options windows -> 400, single-day windows -> 200. So a 400 on an
    // options request is a "window too wide" signal, not a dead window: split it like the 504 path.
    const wide = t.kind !== 'stock' && r.status === 400;
    const slow = r.status === 504 || /timeout|aborted/i.test(r.error || '') || wide;
    if (slow && t.from !== t.to) {
      const mid = addDays(t.from, Math.floor((Date.parse(t.to) - Date.parse(t.from)) / DAY / 2));
      const child = (from, to) => ({ ...t, from, to, id: `${t.symbol}_${t.kind === 'stock' ? 'EQ' : t.type + '_' + label(t.offset)}_${from}_${to}` });
      const a = materialize(await fetchTask(child(t.from, mid), o)), b = materialize(await fetchTask(child(addDays(mid, 1), t.to), o));
      const merged = { ...a, taskId: t.id, request: t, splitRequests: true, fetchedAt: new Date().toISOString() };
      for (const k of ['t', 'o', 'h', 'l', 'c', 'v', 'oi', 'iv', 'spot', 'strike']) merged[k] = [...a[k], ...b[k]];
      merged.bars = merged.t.length; merged.status = merged.bars ? 'DATA' : 'EMPTY';
      merged.coverage = { first: merged.t[0] ?? null, last: merged.t.at(-1) ?? null, missingOI: merged.oi.filter(x => x === null).length, missingIV: merged.iv.filter(x => x === null).length, note: a.coverage.note };
      saveCache(file, merged); return merged;
    }
    throw Object.assign(Error(r.rate ? 'RATE_LIMIT' : `HTTP_${r.status || 'UNKNOWN'}`), { code: r.rate ? 'WAIT' : 'FETCH_FAILED' });
  }
  const value = normalize(r.json, t); saveCache(file, value); return value;
}
function makePlan(root = ROOT) {
  const symbols = require(path.join(root, 'stock-paper-market')).create().universe();
  if (!symbols.ok) throw Error('UNIVERSE_UNAVAILABLE');
  const map = readJsonSync(path.join(root, 'data/dhan/instrument-map.json')).map;
  const p = validatePlan({ version: 1, createdAt: new Date().toISOString(), from: '2021-10-20', to: '2026-10-19', interval: 1,
    symbols: symbols.symbols.map(symbol => ({ symbol, securityId: String(map[symbol]?.equity?.securityId || '') })),
    scope: 'Current F&O stock universe, survivorship-biased; stock + monthly nearest rolling CE/PE ATM +/-3. No indices.',
    master: require(path.join(root, 'dhan-contracts')).age(), windowCalendarDays: 14 });
  p.tasks = totalTasks(p); return p;
}
function indexLocalStocks(root, symbols) {
  const sources = {}, allowedSymbols = new Set(symbols.map(s => s.symbol));
  for (const symbol of allowedSymbols) {
    const legacy = path.join(root, 'bt-data/stock-1min', symbol + '.json.gz');
    const extra = path.join(root, 'bt-data/phase4/cache/spot1m', symbol);
    const files = [legacy, ...(fs.existsSync(extra) ? fs.readdirSync(extra).filter(f => f.endsWith('.json.gz') && !f.includes('.failed.')).map(f => path.join(extra, f)) : [])];
    sources[symbol] = [];
    for (const file of files) {
      if (!fs.existsSync(file)) continue;
      const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)));
      const raw = Array.isArray(data.bars) ? data.bars.map(b => b.ts / 1000) : data.interval === 1 ? data.t : null;
      if (!raw?.length || raw.some((v, i) => !Number.isSafeInteger(v) || v % 60 || (i > 0 && v <= raw[i - 1]))) continue;
      const actualFrom = dayOf(raw[0] * 1000), actualTo = dayOf(raw.at(-1) * 1000), st = fs.statSync(file);
      const from = typeof data.from === 'string' && data.from > actualFrom ? data.from : actualFrom;
      const to = typeof data.to === 'string' && data.to < actualTo ? data.to : actualTo;
      sources[symbol].push({ file, from, to, interval: 1, bars: raw.length, bytes: st.size, mtimeMs: st.mtimeMs,
        schema: Array.isArray(data.bars) ? 'stock-1min-bars' : 'phase4-parallel-arrays' });
    }
  }
  return sources;
}
function prepare(dir = JOB) {
  fs.mkdirSync(dir, { recursive: true });
  const planFile = path.join(dir, 'manifest.json');
  const p = fs.existsSync(planFile) ? validatePlan(readJsonSync(planFile)) : makePlan();
  if (!fs.existsSync(planFile)) writeJsonSync(planFile, p);
  const sourceFile = path.join(dir, 'local-sources.json');
  if (!fs.existsSync(sourceFile)) writeJsonSync(sourceFile, indexLocalStocks(ROOT, p.symbols));
  const sources = readJsonSync(sourceFile);
  let reusable = 0;
  for (let i = 0; i < totalTasks(p); i += 15) { const t = taskAt(p, i); if ((sources[t.symbol] || []).some(s => s.from <= t.from && s.to >= t.to)) reusable++; }
  const summary = { symbols: p.symbols.length, from: p.from, to: p.to, tasks: totalTasks(p), localStockWindows: reusable, uncachedRequestWindows: totalTasks(p) - reusable, source: '1-minute', notBeforeIST: '16:00', dailyToolsShare: 20000 };
  writeJsonSync(path.join(dir, 'plan-summary.json'), summary); return summary;
}
function acquire(dir) {
  const file = path.join(dir, 'worker.lock');
  try {
    const old = readJsonSync(file, { fallback: null });
    if (old) {
      let alive = true;
      try { process.kill(old.pid, 0); } catch (e) { if (e.code === 'ESRCH') alive = false; else throw e; }
      if (alive) throw Error('WORKER_ALREADY_RUNNING');
      fs.renameSync(file, file + `.stale-${Date.now()}`);
    }
    const fd = fs.openSync(file, 'wx'); fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() })); fs.closeSync(fd);
    return () => { const lock = readJsonSync(file, { fallback: null }); if (lock?.pid === process.pid) fs.unlinkSync(file); };
  } catch (e) { throw Error(e.message === 'WORKER_ALREADY_RUNNING' ? e.message : 'WORKER_LOCK_FAILED'); }
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function run(dir = JOB) {
  const plan = validatePlan(readJsonSync(path.join(dir, 'manifest.json'))), total = totalTasks(plan);
  const release = acquire(dir), stateFile = path.join(dir, 'status.json'), sources = readJsonSync(path.join(dir, 'local-sources.json'));
  const hash = crypto.createHash('sha256').update(JSON.stringify(plan)).digest('hex');
  const previous = readJsonSync(stateFile, { fallback: null });
  if (previous && (previous.manifestHash !== hash || !Number.isSafeInteger(previous.cursor) || previous.cursor < 0 || previous.cursor > total)) { release(); throw Error('CHECKPOINT_INVALID'); }
  const state = previous || { version: 1, manifestHash: hash, cursor: 0, total, data: 0, empty: 0, reused: 0, failed: 0, bars: 0, requestAttempts: 0 };
  let stop = false, gate = null, streak = 0;
  const onStop = () => { stop = true; };
  process.on('SIGINT', onStop); process.on('SIGTERM', onStop);
  const update = (status, detail = null) => { Object.assign(state, { status, detail, pid: process.pid, at: new Date().toISOString(), nextTask: state.cursor < total ? taskAt(plan, state.cursor).id : null }); writeJsonSync(stateFile, state);
    // Live board mirror: the bot serves public/ statically, so copy the (small, no-credentials)
    // checkpoint there each update and the /backfill-board.html page can poll it with 0 Dhan calls.
    try { const pub = path.join(ROOT, 'public', 'stock-paper-backfill-status.json');
      let budget = null;
      try { const ist = new Date(Date.now() + IST).toISOString().slice(0, 10);
        const c = readJsonSync(path.join(ROOT, 'data', 'api-calls', ist + '.json'), { fallback: null });
        if (c) budget = { day: c.day, limit: c.limit, total: c.total, refused: c.refused?.total ?? 0, bySource: c.bySource || {} }; } catch (_) {}
      fs.writeFileSync(pub, JSON.stringify({ ...state, budget, scope: `${plan.symbols.length} F&O stocks · ${plan.from}..${plan.to} · 1m stock + rolling CE/PE ATM±3 · Dhan 1-day/request (since 2026-10-28)`,
        pct: +((state.cursor / total) * 100).toFixed(4), generatedAt: state.at }, 1) + '\n'); } catch (_) { /* mirror is convenience only; the job never fails because it is missing */ } };
  try {
    while (state.cursor < total && !stop) {
      if (fs.existsSync(path.join(dir, 'STOP'))) { update('PAUSED_BY_STOP_FILE'); break; }
      if (!allowed()) { update('WAITING_WINDOW', '16:00–08:00 IST; no requests sent outside window'); await sleep(30000); continue; }
      const space = fs.statfsSync(dir);
      if (Number(space.bavail) * Number(space.bsize) < 20 * 1024 ** 3) { update('WAITING_DISK', '20 GiB free reserve'); await sleep(30000); continue; }
      const budget = require('../api-calls').status();
      if (!budget.ok || !budget.exists || !(budget.byGroup?.tools?.remaining > 10) || !(budget.remainingForTools > 10)) { update('WAITING_BUDGET'); await sleep(30000); continue; }
      if (!gate) { gate = require('./phase4-dhan'); gate.init({ worker: 'codex-stock-paper-1m', gapMs: 2500, timeoutMs: 60000 }); }
      const t = taskAt(plan, state.cursor);
      update('DOWNLOADING');
      try {
        const result = await fetchTask(t, { dir, sources,
          allowed: () => !stop && !fs.existsSync(path.join(dir, 'STOP')) && allowed(),
          post: async (...args) => { state.requestAttempts++; return gate.post(...args); } });
        state[result.status === 'LOCAL_REFERENCE' ? 'reused' : result.status === 'EMPTY' ? 'empty' : 'data']++;
        state.bars += result.bars || 0; state.cursor++; streak = 0;
        update('DOWNLOADING');
      } catch (e) {
        // Do not persist provider messages/headers: these statuses contain no credentials.
        if (['STOP', 'WAIT'].includes(e.code)) { update('WAITING_GATE', e.code === 'STOP' ? 'Budget/window/auth gate; retry in 60 seconds' : e.message); await sleep(60000); continue; }
        if (['CACHE_INVALID', 'LOCAL_SOURCE_CHANGED'].includes(e.message) || e.code === 'ENOSPC') { update('BLOCKED_STORAGE', e.message); break; }
        streak++;
        if (streak < 3) { update('RETRYING', e.code || 'INVALID_RESPONSE'); await sleep(10000); continue; }
        writeJsonSync(taskFile(dir, t) + '.failure.json', { task: t, status: 'FAILED', code: e.code || 'INVALID_RESPONSE', at: new Date().toISOString() });
        state.failed++; state.cursor++; streak = 0; update('DOWNLOADING_WITH_GAPS');
      }
    }
    if (state.cursor >= total) update(state.failed || state.empty ? 'COMPLETED_WITH_GAPS' : 'COMPLETE');
    else if (stop) update('STOPPED_RESUMABLE');
  } finally { release(); process.removeListener('SIGINT', onStop); process.removeListener('SIGTERM', onStop); }
}
async function main() {
  const cmd = process.argv[2] || 'plan';
  if (cmd === 'plan') { const p = makePlan(); console.log(JSON.stringify({ symbols: p.symbols.length, from: p.from, to: p.to, tasks: p.tasks, sendsRequests: false })); }
  else if (cmd === 'prepare') console.log(JSON.stringify(prepare()));
  else if (cmd === 'status') console.log(JSON.stringify(readJsonSync(path.join(JOB, 'status.json'), { fallback: { status: 'NOT_STARTED' } })));
  else if (cmd === 'run' && process.argv.includes('--yes-call-dhan')) await run();
  else throw Error('Use plan | prepare | status | run --yes-call-dhan');
}
module.exports = { allowed, windows, validatePlan, totalTasks, taskAt, body, normalize, reference, materialize, fetchTask, loadCache, saveCache, makePlan, prepare, acquire, JOB };
if (require.main === module) main().catch(e => { console.error(`stock-paper-backfill: ${e.code || e.message}`); process.exitCode = 1; });
