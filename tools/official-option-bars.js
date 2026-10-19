'use strict';
/**
 * tools/official-option-bars.js — T132: OFFICIAL 1-minute option candles for the contracts the alert scorecard
 * and the 2X/5X capture census measure, so both can be re-run on exchange candles instead of sampled ones.
 *
 *   node tools/official-option-bars.js --days 2026-10-09,2026-10-12 --plan            what would be fetched (0 calls)
 *   node tools/official-option-bars.js --days 2026-10-09,2026-10-12 --fetch --max 1900
 *   node tools/official-option-bars.js --days 2026-10-13 --reuse-plan --fetch --order own,mirror,census --max 1000 --deadline 18:36
 *     (T199: --order = priority order for the fetch; --deadline IST HH:MM, morning or evening)
 *
 * WHY: the scorecard and the census priced every contract from SAMPLED minutes (index: data/opt-candles = REST
 * chain polls; stock: data/blast-watch/min = one LTP a minute). Phase 2 (10-12) measured sampled index-option OHLC
 * matching the official 1-min bars on only 0–0.6 % of minutes, so +40 % / SL / 2X hits may be wrong (T78 rule:
 * official 1-min for any measurement).
 *
 * WHICH CONTRACTS (the universe stays the SAMPLED one, so the method — ATM pick, mirror strike, strike ladder — is
 * identical; only the bars are swapped). In priority order, because the call budget is finite:
 *   1 census   every sampled contract whose best low → later high reached ≥ 1.5X (the 2X candidates)
 *   2 own      the contract every P1/P2 entry alert was priced on (scorecard own leg; picked with the sampled
 *              AND the official underlying, both kept, so an ATM that moves by one strike is still covered)
 *   3 mirror   the random-side contract of those alerts (same distance from spot, other type)
 * A contract that is needed on several days costs ONE call (one Dhan window ≤ 5 calendar days).
 *
 * SOURCE: Dhan POST /v2/charts/intraday, interval 1, through dhan-history.js (the governed module: dhan-rate lane
 * 'data', chart gap DHAN_CHART_MIN_GAP_MS forced ≥ 1500 ms here), NO Upstox / 5paisa fallback (official Dhan or
 * nothing). The contract comes from Dhan's own contract master (dhan-contracts.js) — an unlisted / expired contract
 * is recorded as missing with that reason, never approximated by a neighbour. The token is read ONCE and never
 * minted here (same pattern as tools/index-1min-extend.js). Read-only market data; nothing is placed.
 * Rows kept: 09:15–15:29 IST only (Dhan also returns closing-auction / evening prints).
 *
 * OUTPUT: bt-data/official-opt-1min/<day>.json.gz
 *   { day, bars:'official', source, legs: { 'SYM|TYPE|STRIKE|EXPIRY': { securityId, rows: [[ts,o,h,l,c,v,oi]] } },
 *     missing: { key: reason }, fetchedAt, calls }
 * Resumable: a key already in legs / missing for the day is not asked again. Saved every 20 calls.
 */
require('dotenv').config({ path: 'C:/Users/Admin/Downloads/Expiry-Friday-5x/.env', quiet: true });
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'bt-data', 'official-opt-1min');
const IST = 5.5 * 3600e3;
const INDICES = new Set(['NIFTY', 'BANKNIFTY', 'SENSEX', 'FINNIFTY', 'MIDCPNIFTY', 'BANKEX']);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const hmOf = (ms) => new Date(ms + IST).toISOString().slice(11, 16);
const ymd = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const keyOf = (sym, type, strike, expiry) => `${sym}|${type}|${Number(strike)}|${expiry || ''}`;

/* ─────────────── the store on disk ─────────────── */
const fileOf = (day, dir = OUT_DIR) => path.join(dir, `${day}.json.gz`);
function readDay(day, dir = OUT_DIR) {
  try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(fileOf(day, dir))).toString('utf8')); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}
function writeDay(d, dir = OUT_DIR) {
  fs.mkdirSync(dir, { recursive: true });
  const f = fileOf(d.day, dir), tmp = f + '.tmp';
  fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(d)));
  fs.renameSync(tmp, f);
  return f;
}
const emptyDay = (day) => ({ day, bars: 'official', source: 'Dhan /v2/charts/intraday 1-min via dhan-history.js (governed lane, no vendor fallback), 09:15-15:29 IST', legs: {}, missing: {}, calls: 0, fetchedAt: null });

/**
 * loader for the scorecard / census: day → { ok, bars:'official', get(sym, type, strike, expiry) → bars | null,
 *   missingWhy(sym, type, strike, expiry) → reason | null, contracts } — bars [{ t, o, h, l, c, v }] sorted, session only.
 * Index contracts are looked up without an expiry when none is given (one fetched expiry per index per day).
 */
function loader(day, dir = OUT_DIR) {
  const d = readDay(day, dir);
  if (!d) return { ok: false, day, bars: 'official', contracts: 0, why: `no official option file for ${day} (run tools/official-option-bars.js --fetch)`, get: () => null, missingWhy: () => `no official option file for ${day}` };
  const by = new Map(), loose = new Map();
  for (const [k, leg] of Object.entries(d.legs || {})) {
    const bars = (leg.rows || []).filter((r) => isNum(r[0]) && r[1] > 0 && r[2] > 0 && r[3] > 0 && r[4] > 0).map((r) => ({ t: Math.floor(r[0] / 60e3) * 60e3, o: r[1], h: r[2], l: r[3], c: r[4], v: isNum(r[5]) ? r[5] : null })).sort((a, b) => a.t - b.t);
    by.set(k, bars);
    const [sym, type, strike] = k.split('|'); const lk = `${sym}|${type}|${Number(strike)}`;
    if (!loose.has(lk)) loose.set(lk, bars);
  }
  const find = (sym, type, strike, expiry) => {
    const exact = expiry ? by.get(keyOf(sym, type, strike, expiry)) : undefined;
    if (exact) return exact;
    if (!expiry || INDICES.has(sym)) return loose.get(`${sym}|${type}|${Number(strike)}`) || null;
    return null;
  };
  const missingWhy = (sym, type, strike, expiry) => {
    const m = d.missing || {};
    if (expiry && m[keyOf(sym, type, strike, expiry)]) return m[keyOf(sym, type, strike, expiry)];
    for (const [k, why] of Object.entries(m)) { const [s, t, st] = k.split('|'); if (s === sym && t === type && Number(st) === Number(strike)) return why; }
    return 'official 1-min not fetched (outside the fetch budget / priority list)';
  };
  return { ok: true, day, bars: 'official', contracts: by.size, missingCount: Object.keys(d.missing || {}).length, calls: d.calls, fetchedAt: d.fetchedAt, get: find, missingWhy };
}

/* ─────────────── the plan (0 calls) ─────────────── */
function plan(days) {
  const S = require(path.join(ROOT, 'alert-scorecard.js'));
  const CC = require(path.join(ROOT, 'tools', 'capture-census.js'));
  const DATA = require(path.join(ROOT, 'bt-phase4-data.js'));
  const archive = require(path.join(ROOT, 'opt-candles-archive.js'));
  const dirs = { optCandles: path.join(ROOT, 'data', 'opt-candles'), optArchive: path.join(ROOT, 'market-data', 'opt-candles-archive'), blastMin: path.join(ROOT, 'data', 'blast-watch', 'min'), writing: path.join(ROOT, 'data', 'writing-flow') };
  const need = new Map();   // contractKey → { sym, type, strike, expiry, days:Set, prio, why:Set }
  const add = (sym, type, strike, expiry, day, prio, why) => {
    if (!sym || (type !== 'CE' && type !== 'PE') || !isNum(Number(strike))) return;
    const k = keyOf(sym, type, strike, expiry);
    let n = need.get(k); if (!n) { n = { key: k, sym, type, strike: Number(strike), expiry, days: new Set(), prio, why: new Set() }; need.set(k, n); }
    n.days.add(day); n.prio = Math.min(n.prio, prio); n.why.add(why);
  };
  const perDay = [];
  for (const day of days) {
    const idxExp = {};
    const expIdx = (sym) => { if (!(sym in idxExp)) idxExp[sym] = (DATA.expiryOn(sym, day) || {}).expiry || null; return idxExp[sym]; };
    /* stock keys carry their expiry: sym|type|strike → the expiry the scorecard store would pick (the first one stored) */
    const stockExp = new Map();
    /* 1 census: sampled best move ≥ 1.5X */
    let c15 = 0, uIdx = 0, uStk = 0;
    const idx = archive.readDay(day, { dir: dirs.optCandles, to: dirs.optArchive });
    if (idx && idx.series) for (const [k, candles] of Object.entries(idx.series)) {
      const [sym, st, type] = k.split('|'); uIdx++;
      const mv = CC.bestMove(CC.indexBars(day, candles, idx.savedAt));
      if (mv && mv.multiple >= 1.5) { add(sym, type, Number(st), expIdx(sym), day, 1, 'census ≥1.5X sampled'); c15++; }
    }
    const lots = CC.loadLots(day, { writing: dirs.writing }).lots;
    const f =path.join(dirs.blastMin, `${day}.jsonl.gz`);
    if (fs.existsSync(f)) {
      const text = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8');
      const series = new Map(); let keys = null;
      for (const line of text.split('\n')) {
        if (!line.trim()) continue; let r; try { r = JSON.parse(line); } catch (e) { continue; }
        if (r.keys) { keys = r.keys; for (const kk of keys) if (!kk.startsWith('S:')) { const [s, t, st, ex] = kk.split('|'); const sk = `${s}|${t}|${Number(st)}`; if (!stockExp.has(sk)) stockExp.set(sk, ex || null); } continue; }
        if (!keys || !Array.isArray(r.p) || r.p.length !== keys.length) continue;
        for (let i = 0; i < keys.length; i++) { const kk = keys[i]; if (kk.startsWith('S:')) continue; let s = series.get(kk); if (!s) { s = []; series.set(kk, s); } s.push({ t: r.t, m: r.m, p: r.p[i], v: r.v ? r.v[i] : null }); }
      }
      for (const [kk, snaps] of series) {
        uStk++;
        const [sym, type, st, ex] = kk.split('|'); const lot = lots.get(sym) || null;
        const mv = CC.bestMove(CC.stockBars(snaps, CC.DEF.N_LOTS * (lot || 1)));
        if (mv && mv.multiple >= 1.5) { add(sym, type, Number(st), ex || null, day, 1, 'census ≥1.5X sampled'); c15++; }
      }
    }
    /* 2 + 3 scorecard own / mirror: picked with the sampled AND the official underlying */
    let own = 0, mir = 0;
    for (const spotSource of ['sampled', 'official']) {
      const res = S.build({ from: day, to: day, iter: 1, spotSource });
      for (const r of res.rows) {
        if (r.priority !== 'P1' && r.priority !== 'P2') continue;
        const expOf = (sym, type, strike) => (INDICES.has(sym) ? expIdx(sym) : stockExp.get(`${sym}|${type}|${Number(strike)}`) || (DATA.expiryOn(sym, day) || {}).expiry || null);
        const o = r.own && r.own.type ? r.own : null;
        if (o) { add(r.sym, o.type, o.strike, expOf(r.sym, o.type, o.strike), day, 2, 'scorecard own'); own++; }
        else if (r.leg && r.leg.kind === 'side' && isNum(r.leg.atm)) { /* ATM picked but not priced */ }
        const q = r.rnd && r.rnd.type ? r.rnd : null;
        if (q) { add(r.sym, q.type, q.strike, expOf(r.sym, q.type, q.strike), day, 3, 'scorecard mirror'); mir++; }
      }
    }
    /* contracts named on the alert but absent from the sampled ladder */
    let named = 0;
    const af = path.join(ROOT, 'data', 'alerts-engine', `alerts-${day}.jsonl`);
    if (fs.existsSync(af)) for (const line of fs.readFileSync(af, 'utf8').split('\n')) {
      if (!line.trim()) continue; let a; try { a = JSON.parse(line); } catch (e) { continue; }
      if (!a || (a.priority !== 'P1' && a.priority !== 'P2')) continue;
      const leg = S.legOf(a);
      if (leg.kind !== 'contract') continue;
      const sym = S.symOf(a);
      add(sym, leg.type, leg.strike, INDICES.has(sym) ? expIdx(sym) : (leg.expiry || stockExp.get(`${sym}|${leg.type}|${Number(leg.strike)}`) || (DATA.expiryOn(sym, day) || {}).expiry || null), day, 2, 'alerted contract'); named++;
    }
    perDay.push({ day, universeIndex: uIdx, universeStock: uStk, census15: c15, scorecardOwnRows: own, scorecardMirrorRows: mir, namedContracts: named, indexExpiry: idxExp });
  }
  /* within a priority the order is a SEEDED shuffle (not alphabetical), so a budget cut-off drops a random subset of
     that priority instead of every symbol after some letter */
  const rnd = require(path.join(ROOT, 'bt-phase4-sim.js')).mulberry32(132);
  const tag = new Map([...need.values()].map((n) => [n.key, rnd()]));
  const list = [...need.values()].sort((a, b) => a.prio - b.prio || tag.get(a.key) - tag.get(b.key));
  return { perDay, list, byPrio: { census: list.filter((x) => x.prio === 1).length, own: list.filter((x) => x.prio === 2).length, mirror: list.filter((x) => x.prio === 3).length } };
}

/* T199: `--order own,mirror,census` re-sorts the plan by priority (named first, the rest in default order); inside a
   priority the plan's seeded shuffle order is kept, so a cap still drops a random subset. No --order = 1 → 2 → 3. */
const PRIO = { census: 1, own: 2, mirror: 3 };
function orderList(list, order) {
  const names = order ? String(order).split(',').map((s) => s.trim()).filter(Boolean) : [];
  for (const k of names) if (!PRIO[k]) throw new Error(`--order: unknown priority "${k}" (census | own | mirror)`);
  const rank = new Map(names.map((k, i) => [PRIO[k], i]));
  const r = (p) => (rank.has(p) ? rank.get(p) : names.length + p);
  return list.map((x, i) => [x, i]).sort((a, b) => r(a[0].prio) - r(b[0].prio) || a[1] - b[1]).map((a) => a[0]);
}

/* deadline as IST HH:MM. Morning (< 15:30): a run started in the evening goes on through the night and stops at it.
   Evening (≥ 15:30): stops at/after it, or once past midnight (T199: the old test could never reach an evening one). */
function deadlineReached(nowHm, deadlineIst) {
  if (deadlineIst < '15:30') return nowHm >= deadlineIst && nowHm < '15:30';
  return nowHm >= deadlineIst || nowHm < '15:30';
}

/* ─────────────── fetch (governed Dhan) ─────────────── */
async function fetchAll(P, days, { max = 1900, gapMs = 1600, deadlineIst = '08:30' } = {}) {
  process.env.DHAN_CHART_MIN_GAP_MS = String(Math.max(1500, gapMs));
  const auth = require(path.join(ROOT, 'dhan-auth'));
  const H = require(path.join(ROOT, 'dhan-history'));
  /* T158 (docs/248): counted as 's1-tools' in data/api-calls/<IST day>.json before each request (dhan-rate lane) */
  require(path.join(ROOT, 'api-calls.js')).setSource('s1-tools');
  const st = auth.status();
  if (!st.stored || !(st.stored.hoursLeft > 0.5)) throw new Error(`token not held or < 0.5 h left (${st.stored ? st.stored.hoursLeft : 'none'}) — no mint allowed here`);
  const held = auth.readStored();
  if (!held || !held.token) throw new Error('no stored token');
  auth.ensureValid = async () => ({ ok: true, token: held.token, source: 'stored (held once, no mint)' });
  const hist = new H({}); hist.noUpstoxFallback = true;
  const store = new Map(days.map((d) => [d, readDay(d) || emptyDay(d)]));
  /* reuse reports/phase2-official-opt-<day>.json (same source, fetched 10-12 16:27) */
  for (const d of days) {
    const p2 = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'reports', `phase2-official-opt-${d}.json`), 'utf8')); } catch (_) { return null; } })();
    if (!p2 || !p2.legs) continue;
    const day = store.get(d);
    for (const [k, leg] of Object.entries(p2.legs)) {
      const [sym, strike, type] = k.split('|');
      const key = keyOf(sym, type, strike, leg.expiry);
      if (!day.legs[key] && Array.isArray(leg.rows)) { day.legs[key] = { securityId: leg.securityId, expiry: leg.expiry, from: `reports/phase2-official-opt-${d}.json`, rows: leg.rows.filter((r) => { const h = hmOf(r[0]); return h >= '09:15' && h <= '15:29'; }).map((r) => [r[0], r[1], r[2], r[3], r[4], r[5], null]) }; }
    }
  }
  const done = (n, d) => { const s = store.get(d); return !!(s.legs[n.key] || s.missing[n.key]); };
  let calls = 0, okN = 0, missN = 0, errN = 0, rateInRow = 0; const errors = [];
  const save = () => { for (const s of store.values()) { s.fetchedAt = new Date().toISOString(); writeDay(s); } };
  const deadline = () => deadlineReached(hmOf(Date.now()), deadlineIst);
  for (const n of P.list) {
    const todo = [...n.days].filter((d) => !done(n, d)).sort();
    if (!todo.length) continue;
    if (calls >= max) { errors.push(`call cap ${max} reached`); break; }
    if (deadline()) { errors.push(`deadline ${deadlineIst} IST reached`); break; }
    const id = hist.resolveOption(n.sym, { expiry: n.expiry || null, strike: n.strike, type: n.type });
    if (!id) { for (const d of todo) store.get(d).missing[n.key] = `not in the Dhan contract master (expiry ${n.expiry || '?'}; unlisted or expired) — no neighbour substituted`; missN++; continue; }
    calls++;
    for (const d of todo) store.get(d).calls = (store.get(d).calls || 0) + 1 / todo.length;
    try {
      const rows = await hist.intraday(id, { interval: '1', from: todo[0], to: todo[todo.length - 1] });
      rateInRow = 0;
      for (const d of todo) {
        const mine = rows.filter((r) => r.day === d && r.time.slice(0, 5) >= '09:15' && r.time.slice(0, 5) <= '15:29');
        if (mine.length) store.get(d).legs[n.key] = { securityId: id.securityId, expiry: id.expiry, rows: mine.map((r) => [r.ts, r.open, r.high, r.low, r.close, r.volume, r.oi]) };
        else store.get(d).missing[n.key] = 'Dhan returned no 1-min bar for this contract on this day (untraded)';
      }
      okN++;
    } catch (e) {
      errN++; errors.push(`${n.key}: ${String(e.code || '')} ${String(e.message || e).slice(0, 140)}`);
      if (e.code === 'DHAN_BUDGET') { errors.push('shared daily Dhan budget refused (data/api-calls) — stopped'); break; }
      if (e.code === 'DHAN_RATE') { rateInRow++; if (rateInRow >= 3) { errors.push('3 rate refusals in a row — stopped'); break; } await new Promise((r) => setTimeout(r, 60000)); }
    }
    if (calls % 20 === 0) { save(); console.log(`  ${calls} calls, ok ${okN}, missing ${missN}, err ${errN}, ${hmOf(Date.now())} IST`); }
  }
  save();
  return { calls, ok: okN, missing: missN, errors: errors.slice(0, 40), errorCount: errN, dhanStats: hist.status() };
}

function main(argv) {
  const arg = (k, d = null) => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const days = String(arg('days', '')).split(',').filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  if (!days.length) { console.error('--days YYYY-MM-DD[,YYYY-MM-DD] required'); process.exit(2); }
  const span = (Date.parse(days[days.length - 1]) - Date.parse(days[0])) / 86400e3;
  if (span > 4) { console.error('days must fit one Dhan intraday window (≤ 5 calendar days)'); process.exit(2); }
  const planFile = path.join(OUT_DIR, `plan-${days.join('_')}.json`);
  let P = null;
  if (argv.includes('--reuse-plan')) { try { const j = JSON.parse(fs.readFileSync(planFile, 'utf8')); P = { ...j, list: j.list.map((n) => ({ ...n, days: new Set(n.days), why: new Set(n.why) })) }; } catch (_) { P = null; } }
  if (!P) {
    P = plan(days);
    fs.mkdirSync(OUT_DIR, { recursive: true });
    fs.writeFileSync(planFile, JSON.stringify({ builtAt: new Date().toISOString(), perDay: P.perDay, byPrio: P.byPrio, list: P.list.map((n) => ({ ...n, days: [...n.days], why: [...n.why] })) }));
  }
  console.log(JSON.stringify({ perDay: P.perDay, contracts: P.list.length, byPrio: P.byPrio }, null, 1));
  if (!argv.includes('--fetch')) return Promise.resolve(P);
  P = { ...P, list: orderList(P.list, arg('order', null)) };
  return fetchAll(P, days, { max: Number(arg('max', 1900)), gapMs: Number(arg('gap', 1600)), deadlineIst: arg('deadline', '08:30') }).then((r) => {
    const st = r.dhanStats || {};
    console.log(JSON.stringify({ calls: r.calls, ok: r.ok, missing: r.missing, errorCount: r.errorCount, errors: r.errors, dhan: { calls: st.calls, ok: st.ok, failed: st.failed, bars: st.bars, upstoxFallback: st.upstoxFallback || 0 } }, null, 1));
    return r;
  });
}

module.exports = { loader, readDay, writeDay, plan, keyOf, OUT_DIR, fileOf, orderList, deadlineReached };

if (require.main === module) Promise.resolve(main(process.argv.slice(2))).catch((e) => { console.error('ERR', e && e.stack || e); process.exit(1); });
