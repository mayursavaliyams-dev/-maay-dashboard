'use strict';
/**
 * expiry-roll — the 2940 watchlist moves to the next monthly expiry by itself (roadmap step 6, 03-10-2026).
 *
 * WHY: config/ema-cross-watchlist.json holds 210 stocks × 7 strikes × CE+PE for ONE expiry
 * (27-10-2026). The day after it, every contract is dead: ema-cross keeps only the stocks and
 * prints "rebuild the watchlist". Rebuilding was a manual job.
 *
 * THE RULE (the same rule as the hand-built list — checked: it rebuilds the 01-10 list 210/210):
 *   price   = UndrlygPric of each stock in the NSE F&O bhavcopy of the expiry day (its close);
 *   strikes = the listed strikes of the next expiry (same bhavcopy), on the stock's main strike
 *             step (the most common gap within ±15% of the price) — 7 strikes, ATM ±3;
 *   lists   = the same sector lists, the same stocks, in the same order — PLUS every stock NSE has newly
 *             put in F&O (in the bhavcopy, in no list yet) goes into list "17 NEW F&O" (owner, 04-10-2026:
 *             "213 F&O stocks now" — ANANDRATHI, ENRIN, UJJIVANSFB were missing from the 210).
 * Fallback when the bhavcopy is not out by 21:00: the bot's own last stock price + Dhan's
 * contract master strikes (said so in `basis`).
 *
 * WHEN: on the expiry day from 17:30 IST (bhavcopy time), every 15 min until it works; if the
 * bot was off that evening, on the next start (latest bhavcopy within 5 sessions).
 * SAFETY: the old file is copied to config/ema-cross-watchlist.<old expiry>.json first (nothing
 * deleted); the new file is written whole (tmp + rename). ema-cross re-reads the file at the
 * start of each day, so no restart is needed. Kite / Upstox watchlists are the owner's — only a
 * reminder is sent. No order code.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const IST = 5.5 * 3600e3;
const ymd = (t) => new Date(t + IST).toISOString().slice(0, 10);
const minIST = (t) => { const d = new Date(t + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const plusDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const BHAV_FROM_MIN = 17 * 60 + 30, FALLBACK_AT_MIN = 21 * 60, RETRY_MS = 15 * 60e3;

/** the first file of a .zip (NSE ships one CSV per zip), via the central directory */
function unzipFirst(buf) {
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a zip (no end record)');
  const cd = buf.readUInt32LE(e + 16);
  if (buf.readUInt32LE(cd) !== 0x02014b50) throw new Error('zip: bad central directory');
  const method = buf.readUInt16LE(cd + 10), csize = buf.readUInt32LE(cd + 20), lho = buf.readUInt32LE(cd + 42);
  if (buf.readUInt32LE(lho) !== 0x04034b50) throw new Error('zip: bad local header');
  const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
  const data = buf.subarray(start, start + csize);
  if (method === 0) return data.toString('utf8');
  if (method === 8) return zlib.inflateRawSync(data).toString('utf8');
  throw new Error(`zip: method ${method} not supported`);
}

/** NSE F&O UDiFF bhavcopy → { sym: { und, exp: { 'YYYY-MM-DD': Set(strikes) } } } for stock options */
function parseBhav(csv) {
  const lines = String(csv).trim().split(/\r?\n/); const H = lines[0].split(','); const ix = Object.fromEntries(H.map((h, i) => [h.trim(), i]));
  for (const k of ['FinInstrmTp', 'TckrSymb', 'XpryDt', 'StrkPric', 'UndrlygPric']) if (!(k in ix)) throw new Error(`bhavcopy: column ${k} missing`);
  const out = {};
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(','); if (c[ix.FinInstrmTp] !== 'STO') continue;
    const s = c[ix.TckrSymb], x = c[ix.XpryDt], k = Number(c[ix.StrkPric]), u = Number(c[ix.UndrlygPric]);
    const o = out[s] || (out[s] = { und: null, exp: {} });
    if (u > 0) o.und = u;
    if (Number.isFinite(k)) (o.exp[x] || (o.exp[x] = new Set())).add(k);
  }
  return out;
}

/** 7 strikes, ATM ±3, on the stock's main strike step (reproduces the hand-built 01-10 list 210/210) */
const NEW_LIST = '17 NEW F&O';
function pickStrikes(listed, price, n = 3) {
  const ks = [...listed].map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!ks.length || !(price > 0)) return [];
  const near = ks.filter((k) => Math.abs(k - price) / price < 0.15);
  const gaps = {}; for (let j = 1; j < near.length; j++) { const g = +(near[j] - near[j - 1]).toFixed(4); gaps[g] = (gaps[g] || 0) + 1; }
  const best = Object.entries(gaps).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0];
  const step = best ? Number(best[0]) : null;
  const grid = step ? ks.filter((k) => Math.abs(k / step - Math.round(k / step)) < 1e-6) : ks;
  const g = grid.length >= 2 * n + 1 ? grid : ks;
  let i = 0; for (let j = 1; j < g.length; j++) if (Math.abs(g[j] - price) < Math.abs(g[i] - price)) i = j;
  return g.slice(Math.max(0, i - n), i + n + 1);
}

function create(deps = {}) {
  const now = deps.now || Date.now;
  const cfgFile = deps.cfgFile || path.join(__dirname, 'config', 'ema-cross-watchlist.json');
  const dir = deps.dir || process.env.EXPIRY_ROLL_DIR || path.join(__dirname, 'data', 'expiry-roll');
  const fetchFn = deps.fetch || ((u, o) => fetch(u, o));
  const cal = (() => { try { return deps.calendar || require('./market-calendar'); } catch (_) { return null; } })();
  const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6; };
  const prevTrading = (d) => { let x = plusDays(d, -1); for (let i = 0; i < 15 && !isTrading(x); i++) x = plusDays(x, -1); return x; };
  const notify = deps.notify || null;
  const S = { lastTryAt: 0, lastError: null, lastRoll: null, tries: 0 };

  const readCfg = () => require('./safe-write').readJsonSync(cfgFile);
  async function bhavcopy(day) {
    if (deps.bhav) return deps.bhav(day);
    const u = `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${day.replace(/-/g, '')}_F_0000.csv.zip`;
    const r = await fetchFn(u, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw Object.assign(new Error(`bhavcopy ${day}: HTTP ${r.status}`), { code: 'NO_BHAV' });
    return parseBhav(unzipFirst(Buffer.from(await r.arrayBuffer())));
  }
  /* the bot's own fallback: last stock price (ema-cross) + Dhan's listed strikes */
  function fallbackSource(cfg) {
    const EX = deps.EX, hist = deps.hist ? deps.hist() : null; if (!EX || !hist) return null;
    const out = {};
    for (const L of cfg.lists || []) for (const st of L.stocks || []) {
      const it = EX.S && EX.S.items ? EX.S.items.get('S:' + st.symbol) : null; const exps = {};
      try { for (const x of hist.expiries(st.symbol)) exps[x] = new Set(hist.strikes(st.symbol, x)); } catch (_) {}
      out[st.symbol] = { und: it && it.ltp > 0 ? it.ltp : null, exp: exps };
    }
    return out;
  }

  /** the next list — computed, not written */
  function plan(cfg, src, basis) {
    const old = cfg.expiry, votes = {};
    for (const L of cfg.lists) for (const st of L.stocks) { const o = src[st.symbol]; if (!o) continue; const nx = Object.keys(o.exp).filter((x) => x > old).sort()[0]; if (nx) votes[nx] = (votes[nx] || 0) + 1; }
    const next = Object.entries(votes).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    if (!next) return { ok: false, error: `no expiry after ${old} in the source` };
    const newExp = next[0], skipped = [], moved = [];
    const lists = cfg.lists.map((L) => ({ list: L.list, stocks: L.stocks.map((st) => {
      const o = src[st.symbol]; const ks = o && o.exp[newExp] ? pickStrikes(o.exp[newExp], o.und) : [];
      if (ks.length !== 7) skipped.push(`${st.symbol}: ${!o ? 'not in the source' : !o.und ? 'no price' : !o.exp[newExp] ? `no ${newExp} contracts` : `only ${ks.length} strikes`}`);
      else moved.push({ symbol: st.symbol, price: o.und, from: st.strikes, to: ks });
      return { symbol: st.symbol, strikes: ks };
    }) }));
    /* stocks NSE added to F&O: only from a bhavcopy (it lists every F&O stock; the fallback knows only our own) */
    const added = [];
    if (/bhavcopy/i.test(String(basis || ''))) {
      const known = new Set(cfg.lists.flatMap((L) => L.stocks.map((st) => st.symbol)));
      const fresh = [];
      for (const sym of Object.keys(src).filter((x) => !known.has(x)).sort()) {
        const o = src[sym]; const ks = o && o.exp[newExp] ? pickStrikes(o.exp[newExp], o.und) : [];
        if (ks.length === 7) { fresh.push({ symbol: sym, strikes: ks }); added.push(sym); moved.push({ symbol: sym, price: o.und, from: null, to: ks }); }
        else skipped.push(`${sym} (new in F&O): ${!o.und ? 'no price' : !o.exp[newExp] ? `no ${newExp} contracts` : `only ${ks.length} strikes`}`);
      }
      if (fresh.length) { const L = lists.find((x) => x.list === NEW_LIST); if (L) L.stocks.push(...fresh); else lists.push({ list: NEW_LIST, stocks: fresh }); }
    }
    const contracts = lists.reduce((s, L) => s + L.stocks.reduce((a, st) => a + st.strikes.length * 2, 0), 0);
    return { ok: true, oldExpiry: old, newExpiry: newExp, basis, lists, stocks: moved.length, contracts, skipped, added, sample: moved.slice(0, 5) };
  }

  function write(cfg, p, day) {
    const backup = cfgFile.replace(/\.json$/, `.${cfg.expiry}.json`);
    if (!fs.existsSync(backup)) fs.copyFileSync(cfgFile, backup);
    const next = { about: `2940 watchlist rolled automatically by expiry-roll.js on ${day}: ${p.stocks} F&O stocks x 7 strikes (ATM +/-3 on the stock's main strike step, listed strikes only) x CE+PE for the ${p.newExpiry} expiry. Same lists as before${p.added && p.added.length ? ` + ${p.added.length} new F&O stock(s) in "${NEW_LIST}": ${p.added.join(', ')}` : ''}. Previous file: ${path.basename(backup)}.`,
      expiry: p.newExpiry, builtAt: day, basis: p.basis, rolledFrom: cfg.expiry, lists: p.lists };
    const tmp = cfgFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(next, null, 1)); fs.renameSync(tmp, cfgFile);
    return backup;
  }

  /** build (and with write:true, apply) the roll from the bhavcopy of `day` or the latest one before it */
  async function roll({ day = ymd(now()), write: doWrite = true, allowFallback = false } = {}) {
    const cfg = readCfg(); let src = null, basis = null, d = day, err = null;
    /* a real roll prices on the expiry day's close or later — never on an older bhavcopy;
       a preview (write:false) may use the latest one out */
    for (let i = 0; i < 5 && !src && (!doWrite || d >= cfg.expiry); i++) {
      try { src = await bhavcopy(d); basis = `NSE F&O bhavcopy ${d}, UndrlygPric`; }
      catch (e) { err = e; d = prevTrading(d); }
    }
    if (!src && allowFallback) { src = fallbackSource(cfg); if (src) basis = `bot last prices ${day} + Dhan contract master (bhavcopy not out: ${err && err.message})`; }
    if (!src) return { ok: false, error: err ? err.message : 'no source' };
    const p = plan(cfg, src, basis); if (!p.ok) return p;
    if (p.skipped.length > 21) return { ...p, ok: false, error: `${p.skipped.length} stocks could not be placed — not written (kept ${cfg.expiry}); see skipped` };
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, doWrite ? `roll-${day}.json` : 'preview.json'), JSON.stringify({ at: new Date(now()).toISOString(), ...p, lists: undefined }, null, 1)); } catch (_) {}
    if (!doWrite) return { ...p, written: false };
    const backup = write(cfg, p, day);
    S.lastRoll = { at: new Date(now()).toISOString(), from: p.oldExpiry, to: p.newExpiry, stocks: p.stocks, contracts: p.contracts, skipped: p.skipped.length, basis };
    if (notify) { try { notify(`2940 watchlist rolled: ${p.oldExpiry} → ${p.newExpiry}\n${p.stocks} stocks · ${p.contracts} contracts · ${basis}${p.added && p.added.length ? `\nnew in F&O, added: ${p.added.join(', ')}` : ''}${p.skipped.length ? `\nnot placed: ${p.skipped.slice(0, 8).join('; ')}` : ''}\nThe bot uses it from the next session. Kite OPT01–OPT16 / Upstox lists are yours to update (ask Claude).\nNo orders.`); } catch (_) {} }
    return { ...p, written: true, backup: path.basename(backup) };
  }

  /** due when the listed expiry is today (after 17:30) or already past */
  function due(t = now()) {
    let cfg; try { cfg = readCfg(); } catch (e) { return { due: false, why: e.message }; }
    const day = ymd(t), m = minIST(t);
    if (!cfg.expiry) return { due: false, why: 'no expiry in the file' };
    if (cfg.expiry > day) return { due: false, expiry: cfg.expiry };
    if (cfg.expiry === day && m < BHAV_FROM_MIN) return { due: false, expiry: cfg.expiry, why: 'expiry day — rolls from 17:30 when the bhavcopy is out' };
    return { due: true, expiry: cfg.expiry, fallback: cfg.expiry < day || m >= FALLBACK_AT_MIN };
  }
  async function tick() {
    const t = now(), d = due(t); if (!d.due) return null;
    if (t - S.lastTryAt < RETRY_MS) return null;
    S.lastTryAt = t; S.tries++;
    try { const r = await roll({ day: ymd(t), allowFallback: d.fallback }); if (!r.ok) S.lastError = r.error; else S.lastError = null; return r; }
    catch (e) { S.lastError = e.message; return null; }
  }
  function status() {
    let cfg = null; try { cfg = readCfg(); } catch (_) {}
    const day = ymd(now()); let left = null;
    if (cfg && cfg.expiry && cfg.expiry >= day) { left = 0; for (let x = day; x < cfg.expiry; x = plusDays(x, 1)) if (isTrading(x)) left++; }
    let preview = null; try { preview = require('./safe-write').readJsonSync(path.join(dir, 'preview.json')); } catch (_) {}
    return { ok: true, expiry: cfg && cfg.expiry, builtAt: cfg && cfg.builtAt, basis: cfg && cfg.basis, sessionsLeft: left, due: due(), lastRoll: S.lastRoll, lastError: S.lastError, tries: S.tries, preview };
  }
  return { roll, tick, due, status, plan, S };
}

function mount(app, deps = {}) {
  const R = create(deps);
  const local = deps.isLoopback || (() => false);
  if (app) {
    app.get('/api/expiry-roll', (_req, res) => res.json(R.status()));
    /* a dry run on the latest bhavcopy: shows what the next list would be, writes nothing to config */
    app.post('/api/expiry-roll/preview', async (req, res) => {
      if (!local(req)) return res.status(403).json({ ok: false, error: 'local only' });
      try { res.json(await R.roll({ write: false })); } catch (e) { res.json({ ok: false, error: e.message }); }
    });
  }
  if (!deps.noTimer) { setInterval(() => { R.tick(); }, 5 * 60e3).unref?.(); setTimeout(() => { R.tick(); }, 90e3).unref?.(); }
  return R;
}

module.exports = mount;
module.exports.create = create;
module.exports.pickStrikes = pickStrikes;
module.exports.parseBhav = parseBhav;
module.exports.unzipFirst = unzipFirst;
module.exports.NEW_LIST = NEW_LIST;
