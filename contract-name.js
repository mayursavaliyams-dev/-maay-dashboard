'use strict';
/**
 * contract-name — ONE name for an option / future contract in every owner-facing output.
 *
 * OWNER RULE (2026-10-13): match Dhan / TradingView symbol search exactly:
 *
 *     "<UNDERLYING> <DD> <MON> <YYYY> <CE|PE> <STRIKE with 2 decimals>"
 *     "AMBUJACEM 27 OCT 2026 CE 280.00"   "NIFTY 14 OCT 2026 PE 24850.00"
 *     futures: "<UNDERLYING> <DD> <MON> <YYYY> FUT"
 *
 * THE EXPIRY IS NEVER COMPUTED. It is taken ONLY from
 *   1. the Dhan instrument master (data/dhan/api-scrip-master-detailed.csv, SM_EXPIRY_DATE) —
 *      by securityId, or by checking that the row's own expiry is one the master lists for that
 *      underlying, or
 *   2. a Dhan /v2/optionchain/expirylist answer the connectors recorded (noteExpiryList), or a
 *      master expiry seen on an earlier day (both kept in data/contract-names/expiries.json, so a
 *      contract that has expired since is still named).
 * A row whose expiry is in neither is NOT guessed: its date part is "—" ("NIFTY — PE 24850.00"),
 * expiryDate is null and `contractNameWhy` says why. A row without an underlying, a CE/PE/FUT type
 * or (for an option) a strike gets contractName "—".
 *
 * API rows get six fields (enrich / the /api JSON hook in contract-name.mount.js):
 *   underlying, expiryDate (ISO yyyy-mm-dd | null), optionType (CE|PE|FUT), strike (number),
 *   contractName, securityId — plus contractNameSource / contractNameWhy.
 *
 * docs/252-CONTRACT-NAMES.md
 */
const fs = require('fs');
const path = require('path');
const sw = require('./safe-write');

const ROOT = __dirname;
let _files = { master: null, store: null };   // test override (_useFiles)
const MASTER = () => _files.master || path.join(ROOT, 'data', 'dhan', 'api-scrip-master-detailed.csv');
const STORE = () => _files.store || path.join(ROOT, 'data', 'contract-names', 'expiries.json');
// The store is WRITTEN only after enablePersistence() (the server mount). Tests, tools and S3 that
// load this module keep newly recorded expiries in memory and never write data/.
let _persist = false;
const DASH = '—';
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DERIV = new Set(['OPTIDX', 'OPTSTK', 'FUTIDX', 'FUTSTK']);
const BSE_FIRST = new Set(['SENSEX', 'BANKEX', 'SENSEX50']);
const MASTER_CHECK_MS = 60e3;

/* index names as other modules spell them -> the master's UNDERLYING_SYMBOL */
const ALIAS = {
  'NIFTY 50': 'NIFTY', NIFTY50: 'NIFTY', 'NIFTY BANK': 'BANKNIFTY', 'BANK NIFTY': 'BANKNIFTY', NIFTYBANK: 'BANKNIFTY',
  'NIFTY FIN SERVICE': 'FINNIFTY', 'NIFTY FINANCIAL SERVICES': 'FINNIFTY', 'NIFTY MID SELECT': 'MIDCPNIFTY',
  'NIFTY MIDCAP SELECT': 'MIDCPNIFTY', 'NIFTY NEXT 50': 'NIFTYNXT50', 'BSE SENSEX': 'SENSEX', 'S&P BSE SENSEX': 'SENSEX',
  'BSE BANKEX': 'BANKEX',
};

let _warned = new Set();
function warnOnce(key, msg) { if (_warned.has(key)) return; _warned.add(key); console.warn(`[contract-name] ${msg}`); }

/* ---------------- pure formatting ---------------- */

const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };

function normType(v) {
  const s = String(v == null ? '' : v).trim().toUpperCase();
  if (s === 'CE' || s === 'CALL' || s === 'C') return 'CE';
  if (s === 'PE' || s === 'PUT' || s === 'P') return 'PE';
  if (s === 'FUT' || s === 'FUTURE' || s === 'FUTURES' || s === 'FUTIDX' || s === 'FUTSTK') return 'FUT';
  return null;
}

function normUnderlying(v) {
  const s = String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, ' ');
  if (!s) return null;
  return ALIAS[s] || s;
}

/** 'yyyy-mm-dd' from 'yyyy-mm-dd', 'yyyy-mm-ddTHH:mm..', 'yyyy-mm-dd HH:mm..', 'DD-Mon-YYYY' / 'DD Mon YYYY'; else null. Parsing only. */
function isoDay(v) {
  const s = String(v == null ? '' : v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(s);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{4})$/.exec(s);
  if (m) {
    const k = MON.indexOf(m[2].toUpperCase());
    if (k >= 0) return `${m[3]}-${String(k + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

function fmtDate(iso) {
  const d = isoDay(iso);
  if (!d) return null;
  const mon = MON[Number(d.slice(5, 7)) - 1];
  return mon ? `${d.slice(8, 10)} ${mon} ${d.slice(0, 4)}` : null;
}

function fmtStrike(v) { const n = num(v); return n !== null && n > 0 ? n.toFixed(2) : null; }

/**
 * The owner's format. Pure: it trusts the expiryDate it is given — callers that hold an
 * unverified date use resolveContract(), which only passes a master / expiry-list date.
 */
function formatContract({ underlying, expiryDate, optionType, strike } = {}) {
  const u = normUnderlying(underlying);
  const t = normType(optionType);
  if (!u || !t) return DASH;
  const d = fmtDate(expiryDate) || DASH;
  if (t === 'FUT') return `${u} ${d} FUT`;
  const k = fmtStrike(strike);
  if (!k) return DASH;
  return `${u} ${d} ${t} ${k}`;
}

/* ---------------- the Dhan master (lazy, reloaded when the file changes) ---------------- */

let _m = null;          // { mtimeMs, bySid, byKey, expiries: Map<u, Set>, underlyings: Set, rows, loadMs }
let _mCheckedAt = 0;
let _mError = null;

const keyOf = (u, exp) => `${u}|${exp}`;   // byKey holds every contract of one underlying + expiry (a few hundred rows)

function _loadMaster(force = false) {
  const now = Date.now();
  if (_m && !force && now - _mCheckedAt < MASTER_CHECK_MS) return _m;
  _mCheckedAt = now;
  let st;
  try { st = fs.statSync(MASTER()); } catch (e) { _mError = `Dhan master missing (${e.code || e.message})`; warnOnce('master-missing', _mError); return _m; }
  if (_m && _m.mtimeMs === st.mtimeMs) return _m;
  const t0 = Date.now();
  const text = fs.readFileSync(MASTER(), 'utf8');
  const nl = text.indexOf('\n');
  const header = text.slice(0, nl).replace(/\r$/, '').split(',');
  const col = (name) => header.indexOf(name);
  const C = { exch: col('EXCH_ID'), seg: col('SEGMENT'), sid: col('SECURITY_ID'), inst: col('INSTRUMENT'), u: col('UNDERLYING_SYMBOL'), exp: col('SM_EXPIRY_DATE'), strike: col('STRIKE_PRICE'), t: col('OPTION_TYPE'), lot: col('LOT_SIZE'), usid: col('UNDERLYING_SECURITY_ID') };
  if (Object.values(C).some((i) => i < 0)) {
    _mError = `Dhan master header changed: ${JSON.stringify(C)}`;
    warnOnce('master-header', _mError);
    return _m;
  }
  const bySid = new Map();
  const byKey = new Map();
  const expiries = new Map();
  const stockUnder = new Map();          // NSE OPTSTK underlying → its NSE_EQ security id
  let rows = 0;
  let pos = nl + 1;
  while (pos < text.length) {
    let end = text.indexOf('\n', pos);
    if (end < 0) end = text.length;
    const line = text.slice(pos, end);
    pos = end + 1;
    if (!line) continue;
    const c = line.split(',');
    const inst = c[C.inst];
    if (!DERIV.has(inst)) continue;
    const u = c[C.u];
    const exp = isoDay(c[C.exp]);
    if (!u || !exp) continue;
    const t = inst.startsWith('FUT') ? 'FUT' : normType(c[C.t]);
    if (!t) continue;
    const r = { sid: c[C.sid], exch: c[C.exch], u, exp, t, strike: t === 'FUT' ? null : num(c[C.strike]), lot: num(c[C.lot]) };
    /* NSE stock options: the F&O stock universe + each stock's own NSE_EQ security id (watchlist-fo) */
    if (inst === 'OPTSTK' && r.exch === 'NSE' && !stockUnder.has(u)) { const us = c[C.usid]; if (us && /^\d+$/.test(us)) stockUnder.set(u, us); }
    rows++;
    const a = bySid.get(r.sid);
    if (a) a.push(r); else bySid.set(r.sid, [r]);
    const k = keyOf(u, exp);
    const b = byKey.get(k);
    if (b) b.push(r); else byKey.set(k, [r]);
    let e = expiries.get(u);
    if (!e) { e = new Set(); expiries.set(u, e); }
    e.add(exp);
  }
  _m = { mtimeMs: st.mtimeMs, builtAt: new Date(st.mtimeMs).toISOString(), bySid, byKey, expiries, underlyings: new Set(expiries.keys()), stockUnder, rows, loadMs: Date.now() - t0 };
  _mError = null;
  _rememberMasterExpiries(expiries);
  return _m;
}

/* ---------------- recorded expiries (Dhan expiry lists + master expiries of earlier days) ---------------- */

let _store = null;      // { lists: {U: {date: source}}, updatedAt }
let _storeDirty = false;
let _storeWrittenAt = 0;
const STORE_WRITE_MS = 5 * 60e3;

function _loadStore() {
  if (_store) return _store;
  try {
    const j = sw.readJsonSync(STORE(), { fallback: null });
    _store = j && typeof j === 'object' && j.lists && typeof j.lists === 'object' ? j : { lists: {}, updatedAt: null };
  } catch (e) {
    warnOnce('store-read', `expiry store unreadable (${e.message}) — starting empty in memory, file left as is`);
    _store = { lists: {}, updatedAt: null, readError: e.message };
  }
  return _store;
}

function _flushStore(force = false) {
  if (!_persist || !_storeDirty || !_store || _store.readError) return false;
  if (!force && Date.now() - _storeWrittenAt < STORE_WRITE_MS) return false;
  try {
    fs.mkdirSync(path.dirname(STORE()), { recursive: true });
    _store.updatedAt = new Date().toISOString();
    sw.writeJsonSync(STORE(), _store, { pretty: 1 });
    _storeDirty = false;
    _storeWrittenAt = Date.now();
    return true;
  } catch (e) {
    warnOnce('store-write', `expiry store not written (${e.message}) — kept in memory`);
    return false;
  }
}

function _add(u, date, source) {
  const s = _loadStore();
  const l = s.lists[u] || (s.lists[u] = {});
  if (l[date]) return false;
  l[date] = source;
  _storeDirty = true;
  return true;
}

function _rememberMasterExpiries(expiries) {
  let added = 0;
  for (const [u, set] of expiries) for (const d of set) if (_add(u, d, 'dhan-master')) added++;
  if (added) _flushStore(true);
}

/**
 * Connectors call this with a Dhan /v2/optionchain/expirylist answer. Never throws.
 * @returns {number} dates newly recorded
 */
function noteExpiryList(underlying, list, source = 'dhan-expirylist') {
  const u = normUnderlying(underlying);
  if (!u || !Array.isArray(list)) return 0;
  let added = 0;
  for (const x of list) { const d = isoDay(x); if (d && _add(u, d, source)) added++; }
  if (added) _flushStore(true);
  return added;
}

/** Where this expiry date for this underlying comes from, or null if neither the master nor an expiry list has it. */
function expirySource(u, date) {
  if (!u || !date) return null;
  const m = _loadMaster();
  if (m && m.expiries.has(u) && m.expiries.get(u).has(date)) return 'dhan-master';
  const l = _loadStore().lists[u];
  return l && l[date] ? l[date] : null;
}

function knownUnderlying(u) {
  if (!u) return false;
  const m = _loadMaster();
  if (m && m.underlyings.has(u)) return true;
  return Boolean(_loadStore().lists[u]);
}

/* ---------------- resolve one row ---------------- */

const pick = (o, keys) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k]; return undefined; };
// first key whose value normalizes (a row may carry optionType:'keep-me' AND type:'CE')
const pickType = (o) => { for (const k of T_KEYS) { const t = o ? normType(o[k]) : null; if (t) return t; } return null; };
const pickUnderlying = (o) => { for (const k of U_KEYS) { const u = o && o[k] != null ? normUnderlying(o[k]) : null; if (u && knownUnderlying(u)) return u; } return null; };
const SID_KEYS = ['securityId', 'secId', 'security_id', 'sid', 'SECURITY_ID'];
const U_KEYS = ['underlying', 'sym', 'symbol', 'inst', 'instrument', 'index', 'stock', 'name'];
const T_KEYS = ['optionType', 'optType', 'option_type', 'type', 'cp', 'right', 'side', 'opt'];
const K_KEYS = ['strike', 'strikePrice', 'strike_price', 'k'];
const E_KEYS = ['expiryDate', 'expiry', 'exp', 'expiry_date', 'expiryDay'];
const X_KEYS = ['exchange', 'exch', 'exchangeSegment'];

function _bestRow(rows, u) {
  if (!rows || !rows.length) return null;
  let r = u ? rows.filter((x) => x.u === u) : rows;
  if (!r.length) return null;
  if (r.length > 1) {
    const prefer = BSE_FIRST.has(r[0].u) ? 'BSE' : 'NSE';
    const p = r.filter((x) => x.exch === prefer);
    if (p.length) r = p;
  }
  return r.length === 1 || r.every((x) => x.u === r[0].u && x.exp === r[0].exp && x.t === r[0].t && x.strike === r[0].strike) ? r[0] : null;
}

/**
 * @param {object} o    a row in any module's shape (securityId / sym / type / strike / expiry ... see the *_KEYS)
 * @param {object} ctx  values inherited from a parent object: {underlying, optionType, strike, expiry, exchange}
 * @returns {{underlying, expiryDate, optionType, strike, contractName, securityId, contractNameSource, contractNameWhy}}
 */
function resolveContract(o = {}, ctx = {}) {
  const m = _loadMaster();
  let u = pickUnderlying(o);
  if (!u && ctx.underlying) u = normUnderlying(ctx.underlying);
  let t = pickType(o);
  if (!t && ctx.optionType) t = normType(ctx.optionType);
  let strike = num(pick(o, K_KEYS));
  if (strike === null && ctx.strike !== undefined) strike = num(ctx.strike);
  const expRaw = pick(o, E_KEYS) !== undefined ? pick(o, E_KEYS) : ctx.expiry;
  const sidRaw = pick(o, SID_KEYS);
  const sid = sidRaw === undefined ? null : String(sidRaw);
  const exch = String(pick(o, X_KEYS) || ctx.exchange || '').toUpperCase();

  // 1. securityId in the master = every field from the broker
  if (sid && m) {
    let rows = m.bySid.get(sid);
    if (rows && exch) { const f = rows.filter((x) => exch.startsWith(x.exch)); if (f.length) rows = f; }
    const r = _bestRow(rows, u);
    if (r && (!t || t === r.t) && (r.t === 'FUT' || strike === null || Math.abs(strike - r.strike) < 1e-6)) {
      return { underlying: r.u, expiryDate: r.exp, optionType: r.t, strike: r.strike, securityId: r.sid,
        contractName: formatContract({ underlying: r.u, expiryDate: r.exp, optionType: r.t, strike: r.strike }), contractNameSource: 'dhan-master', contractNameWhy: null };
    }
  }

  // 2. underlying + type (+ strike) from the row; the expiry only if the master / an expiry list has it
  const out = { underlying: u || null, expiryDate: null, optionType: t || null, strike: t === 'FUT' ? null : strike, securityId: sid, contractNameSource: null, contractNameWhy: null };
  if (!u || !t || (t !== 'FUT' && !(strike > 0))) {
    out.contractName = DASH;
    out.contractNameWhy = !u ? 'no known underlying' : !t ? 'no CE/PE/FUT type' : 'no strike';
    return out;
  }
  const d = isoDay(expRaw);
  const src = d ? expirySource(u, d) : null;
  if (src) {
    out.expiryDate = d;
    out.contractNameSource = src;
    if (!sid && m) { const r = _bestRow((m.byKey.get(keyOf(u, d)) || []).filter((x) => x.t === t && (t === 'FUT' || Math.abs(x.strike - strike) < 1e-6)), u); if (r) out.securityId = r.sid; }
  } else {
    out.contractNameWhy = d ? `expiry ${d} is not in the Dhan master or a Dhan expiry list for ${u} — not used` : 'no expiry on the row — not guessed';
  }
  out.contractName = formatContract(out);
  return out;
}

/** The name only (alert text, report lines). */
function nameOf(o, ctx) { return resolveContract(o, ctx).contractName; }

/** the F&O stock universe = every NSE OPTSTK underlying in the Dhan master: [{ symbol, eqSecurityId }] sorted (never a hardcoded count) */
function foStocks() {
  const m = _loadMaster();
  return m && m.stockUnder ? [...m.stockUnder.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([symbol, eqSecurityId]) => ({ symbol, eqSecurityId })) : [];
}
/** the nearest NSE future (FUTSTK / FUTIDX) of an underlying expiring on or after `day`: { securityId, expiry } or null */
function futureOf(underlying, day) {
  const m = _loadMaster(); const u = normUnderlying(underlying); const d = isoDay(day);
  if (!m || !u || !d) return null;
  let best = null;
  for (const e of [...(m.expiries.get(u) || [])].sort()) {
    if (e < d) continue;
    const r = (m.byKey.get(keyOf(u, e)) || []).find((x) => x.t === 'FUT' && x.exch === 'NSE');
    if (r) { best = { securityId: r.sid, expiry: e }; break; }
  }
  return best;
}

/** the near-month NSE FUTURE rows (FUTSTK / FUTIDX) of an underlying, as the Dhan master lists them
    (the exchange lists at most three contracts per underlying): [{ securityId, exchange, expiry }] */
function futuresOf(underlying, day) {
  const m = _loadMaster(); const u = normUnderlying(underlying); const d = isoDay(day);
  if (!m || !u || !d) return [];
  const out = new Map();
  for (const e of m.expiries.get(u) || []) if (e >= d) for (const r of m.byKey.get(keyOf(u, e)) || []) if (r.t === 'FUT' && r.exch === 'NSE' && !out.has(e)) out.set(e, { securityId: r.sid, exchange: r.exch, expiry: e });
  return [...out.values()].sort((x, y) => (x.expiry < y.expiry ? -1 : 1)).slice(0, 3);
}

/** the expiries the Dhan master lists for one underlying (options and futures), ascending. [] when unknown. */
function expiriesOf(underlying) {
  const m = _loadMaster(); const u = normUnderlying(underlying);
  return m && u && m.expiries.has(u) ? [...m.expiries.get(u)].sort() : [];
}

/** every listed option of one underlying + expiry in the Dhan master: [{ securityId, exchange, optionType, strike }] sorted
    by strike (NSE preferred over BSE for the same contract; SENSEX/BANKEX the other way). [] when unknown. */
function contractsOf(underlying, expiry) {
  const m = _loadMaster(); const u = normUnderlying(underlying); const d = isoDay(expiry);
  if (!m || !u || !d) return [];
  const prefer = BSE_FIRST.has(u) ? 'BSE' : 'NSE';
  const by = new Map();
  for (const r of m.byKey.get(keyOf(u, d)) || []) {
    if (r.t === 'FUT') continue;
    const k = r.t + '|' + r.strike; const have = by.get(k);
    if (!have || (have.exch !== prefer && r.exch === prefer)) by.set(k, r);
  }
  return [...by.values()].sort((a, b) => a.strike - b.strike || (a.t < b.t ? -1 : 1)).map((r) => ({ securityId: r.sid, exchange: r.exch, optionType: r.t, strike: r.strike }));
}

/* ---------------- enrich API bodies ---------------- */

const stats = { responses: 0, enrichedResponses: 0, rows: 0, withExpiry: 0, noExpiry: 0, truncated: 0, maxMs: 0, totalMs: 0, lastTruncatedPath: null };
// per route: contract rows and how many had no usable expiry = the to-do list of modules that must put the
// Dhan expiry on their rows (bounded to 300 routes; the overflow is counted, not dropped silently)
const byPath = new Map();
let byPathOverflow = 0;
function _countPath(p, withExp, noExp) {
  if (!p) return;
  let e = byPath.get(p);
  if (!e) { if (byPath.size >= 300) { byPathOverflow++; return; } e = { responses: 0, rows: 0, noExpiry: 0 }; byPath.set(p, e); }
  e.responses++; e.rows += withExp + noExp; e.noExpiry += noExp;
}
const CTX_TYPE_KEYS = { ce: 'CE', pe: 'PE', call: 'CE', put: 'PE', CE: 'CE', PE: 'PE', calls: 'CE', puts: 'PE', fut: 'FUT', future: 'FUT' };

function _looksLikeContract(o, ctx, m) {
  const t = pickType(o) || ctx.optionType;
  const hasStrike = num(pick(o, K_KEYS)) !== null || ctx.strike !== undefined;
  if (t && (hasStrike || t === 'FUT') && (pick(o, U_KEYS) !== undefined || ctx.underlying)) return true;
  const sid = pick(o, SID_KEYS);
  return Boolean(sid !== undefined && m && m.bySid.has(String(sid)) && (t || hasStrike || ctx.underlying));
}

/**
 * Adds the six fields to every contract-like object in `body`. Bounded: at most
 * `maxNodes` objects are visited; a cut walk is COUNTED (stats.truncated), never silent.
 *   copy:false (default) — writes into `body` itself (tools / reports that own their object).
 *   copy:true  — copy-on-write (T174): `body` and everything under it is never changed; only a
 *                tagged row and its parents are shallow-copied, the answer is `result.body`
 *                (=== body when nothing was tagged). The /api hook uses this: route bodies are
 *                often LIVE module objects (gamma-blast recent, agents trades) that _saveTrades
 *                would otherwise persist with the added fields.
 */
function enrich(body, { maxNodes = 60000, path: reqPath = null, copy = false } = {}) {
  const t0 = Date.now();
  const m = _loadMaster();
  let nodes = 0;
  let rows = 0;
  let withExp = 0;
  let noExp = 0;
  let cut = false;
  const walk = (node, ctx, parentKey) => {
    if (cut || node === null || typeof node !== 'object') return node;
    if (++nodes > maxNodes) { cut = true; return node; }
    if (Array.isArray(node)) {
      if (!node.length || node[0] === null || typeof node[0] !== 'object' || Array.isArray(node[0])) return node;
      let outArr = node;
      for (let i = 0; i < node.length; i++) {
        const x = node[i];
        const y = walk(x, ctx, parentKey);
        if (y !== x) { if (outArr === node) outArr = node.slice(); outArr[i] = y; }
      }
      return outArr;
    }
    // copy mode: an object with its own serialisation (Date, class with toJSON) is sent as it is
    if (copy && typeof node.toJSON === 'function') return node;
    let out = node;
    const own = () => { if (copy && out === node) out = { ...node }; return out; };
    const c = { ...ctx };
    const kt = CTX_TYPE_KEYS[parentKey];
    if (kt) c.optionType = kt;
    const u = pickUnderlying(node);
    if (u) c.underlying = u;
    const e = pick(node, E_KEYS);
    if (e !== undefined && isoDay(e)) c.expiry = e;
    const k = num(pick(node, K_KEYS));
    if (k !== null) c.strike = k;
    if (!('contractName' in node) && _looksLikeContract(node, c, m)) {
      const r = resolveContract(node, c);
      if (r.underlying && r.optionType) {
        const o = own();
        o.contractName = r.contractName;
        o.expiryDate = r.expiryDate;
        if (o.underlying === undefined) o.underlying = r.underlying;
        if (o.optionType === undefined) o.optionType = r.optionType;
        if (o.strike === undefined || typeof o.strike === 'string') o.strike = r.strike;
        if (o.securityId === undefined) o.securityId = r.securityId;
        o.contractNameSource = r.contractNameSource;
        if (r.contractNameWhy) o.contractNameWhy = r.contractNameWhy;
        rows++;
        if (r.expiryDate) { stats.withExpiry++; withExp++; } else { stats.noExpiry++; noExp++; }
      }
    }
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (v && typeof v === 'object') {
        const w = walk(v, c, key);
        if (w !== v) own()[key] = w;
      }
    }
    return out;
  };
  const outBody = walk(body, {}, null);
  const ms = Date.now() - t0;
  stats.responses++;
  if (rows) { stats.enrichedResponses++; stats.rows += rows; _countPath(reqPath, withExp, noExp); }
  if (cut) { stats.truncated++; stats.lastTruncatedPath = reqPath; }
  stats.totalMs += ms;
  if (ms > stats.maxMs) stats.maxMs = ms;
  return { rows, nodes, truncated: cut, ms, body: outBody };
}

function status() {
  const m = _m;
  const s = _loadStore();
  return {
    ok: Boolean(m),
    format: '<UNDERLYING> <DD> <MON> <YYYY> <CE|PE> <STRIKE 2 decimals> · futures <UNDERLYING> <DD> <MON> <YYYY> FUT',
    master: m ? { file: path.relative(ROOT, MASTER()), builtAt: m.builtAt, rows: m.rows, underlyings: m.underlyings.size, loadMs: m.loadMs } : { error: _mError || 'not loaded yet' },
    recordedExpiries: { underlyings: Object.keys(s.lists).length, dates: Object.values(s.lists).reduce((a, l) => a + Object.keys(l).length, 0), updatedAt: s.updatedAt || null, readError: s.readError || null },
    api: { ...stats, avgMs: stats.responses ? +(stats.totalMs / stats.responses).toFixed(2) : null },
    routesWithoutExpiry: [...byPath.entries()].filter(([, e]) => e.noExpiry > 0).sort((a, b) => b[1].noExpiry - a[1].noExpiry)
      .map(([p, e]) => ({ path: p, ...e, noExpiryPct: +((100 * e.noExpiry) / e.rows).toFixed(1) })),
    routesOverflow: byPathOverflow,
  };
}

function enablePersistence() { _persist = true; return _flushStore(true); }

/** tests: read a fixture master / a temp store instead of data/ (and reset every cache). */
function _useFiles({ master = null, store = null } = {}) { _resetForTests(); _files = { master, store }; }

function _resetForTests() { _persist = false; _m = null; _mCheckedAt = 0; _mError = null; _store = null; _storeDirty = false; _storeWrittenAt = 0; _warned = new Set(); byPath.clear(); byPathOverflow = 0; for (const k of Object.keys(stats)) stats[k] = k === 'lastTruncatedPath' ? null : 0; }

module.exports = {
  formatContract, resolveContract, nameOf, contractsOf, expiriesOf, foStocks, futureOf, futuresOf, enrich, noteExpiryList, expirySource, status, enablePersistence,
  normType, normUnderlying, isoDay, fmtDate, fmtStrike, DASH,
  _paths: { MASTER, STORE }, _resetForTests, _useFiles, _flushStore,
};

/* CLI: node contract-name.js NIFTY 2026-10-14 PE 24850   |   node contract-name.js --sid 35008 */
if (require.main === module) {
  const a = process.argv.slice(2);
  const r = a[0] === '--sid' ? resolveContract({ securityId: a[1] }) : resolveContract({ underlying: a[0], expiry: a[1], optionType: a[2], strike: a[3] });
  console.log(JSON.stringify(r, null, 1));
}
