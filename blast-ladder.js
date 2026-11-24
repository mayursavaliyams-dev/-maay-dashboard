'use strict';
/**
 * blast-ladder — the strike ladder that Blast Watch (and every reader of ema-cross's contracts) records,
 * re-centred on the last price before every session and moved to the next expiry by itself.
 *
 * WHY (measured 2026-10-09, docs/201 §6 and docs/203):
 *   config/ema-cross-watchlist.json was built ONCE, on the 10-01 close: 213 stocks × 7 strikes (ATM ±3) × CE+PE
 *   for the 27-10 expiry. It never moved. (1) A stock that drifted had its at-the-money contract outside the
 *   recorded ladder — the opening-drive forward test dropped 9 of 46 signals for exactly that, and the drop hits the
 *   biggest movers. Re-run on the recorded days: the 09:45 ATM was inside the fixed ladder for 199/213 stocks on 10-06
 *   and 187/213 on 10-08; inside a ladder re-centred on the previous recorded close for 210/213 and 195/213.
 *   (2) After 27-10 every recorded contract would be dead until someone rebuilt the list.
 *
 * THE RULE (one rule, every stock in the lists):
 *   session  the list is built FOR the next session: today before 15:30 on a trading day, else the next trading day.
 *            Built once per session and never during one: if the session has started and Blast Watch has already
 *            written a minute of it, the list in use is kept until the session is over (a key set never changes
 *            mid-session — readers rely on it).
 *   price    the stock's last price before that session: the newest of (a) the last minute Blast Watch recorded
 *            (data/blast-watch/min/<last day>.jsonl.gz, 'S:<SYM>') and (b) ema-cross's own live price, when given.
 *            No broker call. No price → the stock keeps its strikes (same expiry) or is reported (new expiry).
 *   expiry   the nearest listed expiry with at least minSessionsLeft sessions to go (default 0: the expiring month
 *            is KEPT THROUGH ITS EXPIRY DAY — Blast Watch exists to record the expiry week, and alerts-prob's stock
 *            buckets 0 and 1 are fed only by these minutes; docs/203 §3 explains why both months are not recorded
 *            side by side). The first session after an expiry gets the next month.
 *   strikes  ATM ±n (n = 3) on the stock's main strike step, from Dhan's contract master on disk (dhan-contracts.js —
 *            a public file, no token, no broker call): expiry-roll's pickStrikes(), the rule that reproduced the
 *            hand-built list 210/210. Only listed strikes, so every contract resolves.
 *   carry    a contract BTST picked for the session (data/btst/picks-<day>.json, exitDay = that session) stays in
 *            the list even if it left ATM ±3, so its next-morning outcome can still be priced.
 *   refused  more than maxSkipped stocks unplaced, more than maxContracts contracts, no contract master → nothing is
 *            written, the old list stays, the reason is returned (and shown on ema-cross's notes).
 *   expiry evening: from 15:30 to 21:00 of an expiry day the roll is left to expiry-roll.js (NSE bhavcopy, adds stocks
 *            newly put in F&O); this module re-centres right after it, and rolls by itself after 21:00 if it did not.
 *
 * WHAT IT WRITES: config/ema-cross-watchlist.json (same shape as before + a `ladder` block: for, at, n, sources), whole
 * (tmp + rename). Every list it builds is also kept in data/blast-watch/ladder/<session>.json with the price and
 * source of every stock, and the list it replaced the first time in data/blast-watch/ladder/original-*.json —
 * nothing is deleted. ema-cross reads the file at the start of each session (it calls ensure() first). No order code.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { dataPath } = require('./data-paths.js');
const ER = require('./expiry-roll');
const { writeFileAtomicSync, readJsonSync } = require('./safe-write');

const IST = 5.5 * 3600e3;
const ymd = (t) => new Date(t + IST).toISOString().slice(0, 10);
const minIST = (t) => { const d = new Date(t + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const hmOf = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const OPEN = 9 * 60 + 15, CLOSE = 15 * 60 + 30, ROLL_DEFER_UNTIL = 21 * 60;
const DEFAULTS = { n: 3, minSessionsLeft: 0, maxSkipped: 21, maxContracts: 3600 };

/* option-system (config/option-system.json, docs/206). The two universe keys that have a home here are
   declared HELD — read, reported in status(), not applied — because applying either changes what is
   recorded and what the feed carries, and the measured cost contradicts the premise they were approved on:
     stock_strikes_each_side 5 (ladder n 3): measured 2026-10-09 on the real list, ATM ±5 = 4,686 contracts
       (±3 = 2,982). That is over this module's 3,600-contract brake (every build would be refused and the
       old list kept), and with the ~610 ids other modules hold plus 213 stocks the Dhan feed would want
       ~5,500 ids of its 5,000 (data.ws_instrument_budget, 1 connection) — ~500 contracts pushed to REST quotes.
     include_next_expiry_if_days_left_le 2: the owner's rule ADDS the next expiry (both months side by side);
       the ladder records ONE month and keeps the expiring month through its expiry day (docs/203 §3).
       minSessionsLeft ROLLS (replaces) — a different rule, so it is not mapped onto it.
   Flipping an entry to 'wired' (with `opt`) makes create() take the value, below deps.options. */
const OC = require('./option-config.js');
const OS_LADDER = Object.freeze([
  { key: 'universe.stock_strikes_each_side', opt: 'n', status: 'held',
    note: 'stored 3 = ladder 3 since the owner work order of 2026-10-11 (STEP 1), so nothing differs; kept HELD so a later raise is not applied by itself: ±5 = 4,686 contracts (measured 2026-10-09) > the 3,600 brake, and option-config refuses any value over the 90% WebSocket rule (±4 and up)' },
  { key: 'universe.include_next_expiry_if_days_left_le', opt: null, status: 'held',
    note: 'owner rule adds the next month; the ladder records one month through its expiry day (docs/203 §3) — a different rule, not mapped' },
]);
OC.registerConsumer('blast-ladder', OS_LADDER.map((e) => ({ key: e.key, target: e.opt ? `blast-ladder option ${e.opt}` : 'blast-ladder (no matching option)', status: e.status, applies: 'restart', note: e.note })));
/** the ladder's view of option-system: what each mapped key says and whether it is applied */
function optionSystemView(sys) {
  const get = (k) => k.split('.').reduce((o, x) => (o == null ? undefined : o[x]), sys);
  return OS_LADDER.map((e) => ({ key: e.key, value: get(e.key), status: e.status, option: e.opt, note: e.note }));
}

/** the last price of every STOCK ('S:<SYM>') in one Blast Watch minute file (every gzip member, every keys header) */
function lastStockPrices(gzBuf) {
  const text = zlib.gunzipSync(gzBuf).toString('utf8');
  const out = new Map(); let idx = [];
  for (const line of text.split('\n')) {
    if (!line) continue; let x; try { x = JSON.parse(line); } catch (_) { continue; }
    if (Array.isArray(x.keys)) { idx = []; x.keys.forEach((k, i) => { if (typeof k === 'string' && k.startsWith('S:')) idx.push([i, k.slice(2)]); }); continue; }
    if (!Array.isArray(x.p)) continue;
    for (const [i, sym] of idx) { const p = x.p[i]; if (isNum(p) && p > 0) out.set(sym, { p, m: isNum(x.m) ? x.m : null, t: isNum(x.t) ? x.t : null }); }
  }
  return out;
}

/** sessions from `day` to `expiry` (expiry day itself = 0); null when the expiry is past or not reachable */
function sessionsLeft(day, expiry, cal) {
  if (!expiry || expiry < day) return null;
  let n = 0, d = day;
  for (let i = 0; i < 400 && d < expiry; i++) { d = cal ? cal.nextTradingDay(d) : plusDays(d, 1); n++; }
  return d === expiry ? n : (d > expiry ? n - 1 : null);
}

/** the expiry a stock's ladder uses for `target`: the nearest listed one with ≥ minLeft sessions to go */
function chooseExpiry(expiries, target, cal, minLeft = 0) {
  for (const e of [...new Set(expiries)].filter((x) => x && x >= target).sort()) {
    const left = sessionsLeft(target, e, cal);
    if (left !== null && left >= minLeft) return e;
  }
  return null;
}

/**
 * The next list, computed (pure — the tests call it directly).
 * @param {object} a
 * @param {object} a.cfg       the current watchlist file
 * @param {string} a.target    the session the list is for (YYYY-MM-DD)
 * @param {Map}    a.prices    sym → { p, src, at }
 * @param {Function} a.rowsOf  sym → contract-master rows { expiry, strike_price } (expiry ≥ target)
 * @param {Set}    [a.carry]   contract keys that must stay listed ('SYM|CE|K|EXP')
 */
function plan({ cfg, target, prices, rowsOf, carry = new Set(), n = DEFAULTS.n, minSessionsLeft = DEFAULTS.minSessionsLeft, cal = null }) {
  const stocks = (cfg.lists || []).flatMap((L) => (L.stocks || []).map((st) => String(st.symbol).toUpperCase()));
  const rows = new Map(), votes = {};
  for (const sym of stocks) {
    let r = []; try { r = rowsOf(sym) || []; } catch (e) { if (/master|ENOENT/i.test(e.message)) throw e; r = []; }
    rows.set(sym, r);
    const e = chooseExpiry(r.map((x) => x.expiry), target, cal, minSessionsLeft); if (e) votes[e] = (votes[e] || 0) + 1;
  }
  const best = Object.entries(votes).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  if (!best) return { ok: false, error: `no listed expiry on or after ${target} with ${minSessionsLeft}+ sessions left in the contract master` };
  const expiry = best[0];
  const skipped = [], changed = [], kept = [], carried = [], edge = []; let same = 0;
  const lists = (cfg.lists || []).map((L) => ({ list: L.list, stocks: (L.stocks || []).map((st) => {
    const sym = String(st.symbol).toUpperCase(), old = (st.strikes || []).map(Number);
    const listed = [...new Set((rows.get(sym) || []).filter((x) => x.expiry === expiry).map((x) => Number(x.strike_price)).filter(isNum))].sort((a, b) => a - b);
    const px = prices.get(sym);
    let ks;
    if (!listed.length) { skipped.push(`${sym}: no ${expiry} contracts in the master`); ks = []; }
    else if (px && px.p > 0) {
      ks = ER.pickStrikes(listed, px.p, n);
      if (ks.length < 2 * n + 1) edge.push(`${sym}: ${ks.length} strikes (price ${px.p} near the end of the listed strikes)`);
    } else if (cfg.expiry === expiry && old.length) { ks = old.filter((k) => listed.includes(k)); kept.push(`${sym}: no price — strikes kept`); }
    else { skipped.push(`${sym}: no price for a new ${expiry} ladder`); ks = []; }
    for (const key of carry) {
      const [s, type, kk, e] = String(key).split('|'); const k = Number(kk);
      if (s === sym && e === expiry && (type === 'CE' || type === 'PE') && listed.includes(k) && !ks.includes(k)) { ks.push(k); carried.push(key); }
    }
    ks = [...new Set(ks)].sort((a, b) => a - b);
    if (cfg.expiry === expiry && JSON.stringify(ks) === JSON.stringify(old)) same++;
    else changed.push({ symbol: sym, price: px ? px.p : null, from: old, to: ks });
    return { symbol: sym, strikes: ks };
  }) }));
  const contracts = lists.reduce((s, L) => s + L.stocks.reduce((a, st) => a + st.strikes.length * 2, 0), 0);
  return { ok: true, target, expiry, rolledFrom: cfg.expiry && cfg.expiry !== expiry ? cfg.expiry : null, lists, stocks: stocks.length, contracts,
    unchanged: same, changed, kept, skipped, carried, edge };
}

function create(deps = {}) {
  /* a broken config/option-system.json stops the ladder here, with that file's error (ema-cross logs it) */
  const osView = optionSystemView((deps.optionSystem || OC).load());
  const fromSystem = {};
  for (const v of osView) if (v.status === 'wired' && v.option) fromSystem[v.option] = v.value;
  const O = { ...DEFAULTS, ...fromSystem, ...(deps.options || {}) };
  const now = deps.now || Date.now;
  const cfgFile = deps.cfgFile || path.join(__dirname, 'config', 'ema-cross-watchlist.json');
  const bwDir = deps.blastDir || dataPath('blast-watch', 'BLAST_WATCH_DIR');
  const minDir = deps.minDir || path.join(bwDir, 'min');
  const logDir = deps.logDir || path.join(bwDir, 'ladder');
  /* 2026-10-09 (docs/206 §6): was dataPath('btst') — data-paths.js REQUIRES an override name and throws
     without one, so create() threw for every caller that did not pass btstDir: ema-cross caught it and ran
     with no ladder at all. The tests always passed btstDir, which is how it shipped. */
  const btstDir = deps.btstDir === undefined ? dataPath('btst', 'BTST_DIR') : deps.btstDir;
  const cal = deps.calendar || (() => { try { return require('./market-calendar'); } catch (_) { return null; } })();
  const master = deps.master || (() => require('./dhan-contracts'));
  /* NSE rows only: the master also lists BSE stock options (other expiry dates — 29-10 against NSE's 27-10 — and
     strikes); found by the dry run of 09-10, where BSE's 29-10 would otherwise have won the expiry vote */
  const rowsOf = (target) => (sym) => { const all = master().contracts(sym, { today: target }) || []; const nse = all.filter((r) => !r.exchange || r.exchange === 'NSE'); return nse.length ? nse : all; };
  const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6; };
  const nextTrading = (d) => { let x = plusDays(d, 1); for (let i = 0; i < 15 && !isTrading(x); i++) x = plusDays(x, 1); return x; };
  const S = { last: null, lastError: null, builds: 0 };

  /** the session the list is for, at time t */
  function targetOf(t = now()) { const day = ymd(t); return isTrading(day) && minIST(t) < CLOSE ? day : nextTrading(day); }

  /** each stock's last price before `target`: the newest of Blast Watch's record and the live price */
  function pricesBefore(target, stocks, live) {
    const out = new Map(); let fileDay = null;
    try {
      const f = fs.readdirSync(minDir).filter((x) => /^\d{4}-\d{2}-\d{2}\.jsonl\.gz$/.test(x) && x.slice(0, 10) < target).sort().pop();
      if (f) {
        fileDay = f.slice(0, 10);
        for (const [sym, r] of lastStockPrices(fs.readFileSync(path.join(minDir, f)))) out.set(sym, { p: r.p, at: r.t, src: `blast-watch ${fileDay}${r.m !== null ? ' ' + hmOf(r.m) : ''}` });
      }
    } catch (e) { S.lastError = `record: ${e.message}`; }
    if (typeof live === 'function') for (const sym of stocks) {
      let l = null; try { l = live(sym); } catch (e) { S.lastError = `live ${sym}: ${e.message}`; }
      if (!l || !(l.p > 0) || !isNum(l.at) || ymd(l.at) >= target) continue;      // a price of the target session itself is not "before" it
      const r = out.get(sym); if (!r || !isNum(r.at) || l.at > r.at) out.set(sym, { p: l.p, at: l.at, src: `ema-cross live ${ymd(l.at)}` });
    }
    return { prices: out, fileDay };
  }
  /** contracts BTST picked for the target session (their outcome is read in it) */
  function carryFor(target) {
    const keys = new Set(); if (!btstDir) return keys;
    try {
      for (const f of fs.readdirSync(btstDir).filter((x) => /^picks-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().slice(-3)) {
        const j = readJsonSync(path.join(btstDir, f));
        if (j && j.exitDay === target) for (const p of j.picks || []) if (p && p.key) keys.add(p.key);
      }
    } catch (e) { S.lastError = `btst carry: ${e.message}`; }
    return keys;
  }

  /**
   * Build the list for the next session when it is not built yet. Safe to call often: it returns at once when the
   * file is already built for that session. → { ok, built, deferred?, target, why?, error?, ...summary }
   */
  function ensure({ live = null, force = false } = {}) {
    const t = now(), day = ymd(t), m = minIST(t), target = targetOf(t);
    let cfg; try { cfg = readJsonSync(cfgFile); } catch (e) { S.lastError = `watchlist file: ${e.message}`; return { ok: false, target, error: S.lastError }; }
    if (!force && cfg.ladder && cfg.ladder.for === target) return { ok: true, built: false, target, why: `already built for ${target}` };
    if (target === day && m >= OPEN && fs.existsSync(path.join(minDir, `${day}.jsonl.gz`)))
      return { ok: true, built: false, target, why: `session ${day} is already being recorded — the list in use is kept until it is over (keys never change mid-session)` };
    if (!force && cfg.expiry === day && m >= CLOSE && m < ROLL_DEFER_UNTIL && isTrading(day))
      return { ok: true, built: false, deferred: true, target, why: `expiry evening: expiry-roll.js rolls from the NSE bhavcopy (17:30–21:00, adds new F&O stocks); re-centred after it` };
    const stocks = (cfg.lists || []).flatMap((L) => (L.stocks || []).map((st) => String(st.symbol).toUpperCase()));
    const { prices, fileDay } = pricesBefore(target, stocks, live);
    const carry = carryFor(target);
    let p;
    try { p = plan({ cfg, target, prices, rowsOf: rowsOf(target), carry, n: O.n, minSessionsLeft: O.minSessionsLeft, cal }); }
    catch (e) { S.lastError = `contract master: ${e.message}`; return { ok: false, target, error: S.lastError }; }
    if (!p.ok) { S.lastError = p.error; return { ok: false, target, error: p.error }; }
    if (p.skipped.length > O.maxSkipped) { S.lastError = `${p.skipped.length} stocks could not be placed — not written (kept the ${cfg.expiry} list)`; return { ok: false, target, error: S.lastError, skipped: p.skipped }; }
    if (p.contracts > O.maxContracts) { S.lastError = `${p.contracts} contracts is over the ${O.maxContracts} limit — not written`; return { ok: false, target, error: S.lastError }; }
    let age = null; try { const a = master().age && master().age(); age = a && a.exists ? `${a.hours} h old` : null; } catch (_) {}
    const srcCount = {}; for (const v of prices.values()) { const k = v.src.split(' ')[0] + ' ' + (v.src.split(' ')[1] || ''); srcCount[k.trim()] = (srcCount[k.trim()] || 0) + 1; }
    const basis = `ATM +/-${O.n} on each stock's last price before ${target} (${Object.entries(srcCount).map(([k, v]) => `${v} from ${k}`).join(', ') || 'no prices'}); strikes listed in Dhan's contract master${age ? ` (${age})` : ''}`;
    const next = {
      about: `Re-centred automatically by blast-ladder.js for the ${target} session: ${p.stocks} F&O stocks x ATM +/-${O.n} (main strike step, listed strikes only) x CE+PE, ${p.expiry} expiry, ${p.contracts} contracts. Same lists, same stocks, same order. Rebuilt before every session (never during one); the list it replaced is in data/blast-watch/ladder/. Used by ema-cross.js (and through it Blast Watch, ema-x, btst, opt-watch).`,
      expiry: p.expiry, builtAt: day, basis,
      ladder: { for: target, at: new Date(t).toISOString(), n: O.n, minSessionsLeft: O.minSessionsLeft, priceFile: fileDay, unchanged: p.unchanged, changed: p.changed.length, carried: p.carried.length, rolledFrom: p.rolledFrom },
      ...(cfg.rolledFrom && !p.rolledFrom ? { rolledFrom: cfg.rolledFrom } : {}),
      ...(p.rolledFrom ? { rolledFrom: p.rolledFrom } : {}),
      lists: p.lists,
    };
    try {
      fs.mkdirSync(logDir, { recursive: true });
      if (!cfg.ladder) { const orig = path.join(logDir, `original-${cfg.builtAt || 'unknown'}-${cfg.expiry || 'none'}.json`); if (!fs.existsSync(orig)) writeFileAtomicSync(orig, JSON.stringify(cfg, null, 1)); }
      writeFileAtomicSync(cfgFile, JSON.stringify(next, null, 1));
    } catch (e) { S.lastError = `write: ${e.message}`; return { ok: false, target, error: S.lastError }; }
    const summary = { target, expiry: p.expiry, rolledFrom: p.rolledFrom, stocks: p.stocks, contracts: p.contracts, unchanged: p.unchanged, changed: p.changed.length, kept: p.kept, skipped: p.skipped, carried: p.carried, edge: p.edge, priceFile: fileDay, basis };
    try { writeFileAtomicSync(path.join(logDir, `${target}.json`), JSON.stringify({ at: new Date(t).toISOString(), ...summary, changes: p.changed, prices: Object.fromEntries([...prices].map(([k, v]) => [k, { p: v.p, src: v.src }])), lists: p.lists })); } catch (_) {}
    S.builds++; S.last = { at: new Date(t).toISOString(), ...summary }; S.lastError = null;
    return { ok: true, built: true, ...summary };
  }
  function status() {
    let cfg = null, cfgError = null; try { cfg = readJsonSync(cfgFile); } catch (e) { cfgError = e.message; }
    return { cfgError, for: cfg && cfg.ladder ? cfg.ladder.for : null, builtAt: cfg ? cfg.builtAt : null, expiry: cfg ? cfg.expiry : null, n: O.n, nextTarget: targetOf(), last: S.last, lastError: S.lastError,
      optionSystem: osView.map((v) => ({ ...v, using: v.option ? O[v.option] : null })) };
  }
  return { ensure, status, targetOf, pricesBefore, carryFor, S, options: O, optionSystem: osView };
}

module.exports = { create, plan, lastStockPrices, sessionsLeft, chooseExpiry, DEFAULTS, OS_LADDER, optionSystemView };
