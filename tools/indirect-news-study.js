'use strict';
/* tools/indirect-news-study.js — does an INDIRECT driver really move the linked F&O stocks? (owner 27-11-2026)
 *
 * For every link in config/indirect-links.json:
 *   driver big-move day = |driver daily return| >= 1.5 × its median absolute daily return
 *   India day           = lag 'next': first NSE session AFTER the driver's date (driver closed before India opened)
 *                         lag 'same': the same date (driver trades during the India session — context, not a lead)
 *   stock reaction      = excess return vs the equal-weight average of all held F&O stocks that day
 *                         c2c = prev close → close (includes the opening gap) ; o2c = open → close (after the open,
 *                         i.e. what is still left once India opens)
 *   hit                 = excess has the expected sign (dir × driver sign)
 * Split: LEARN 2016-2022, TEST 2023 → latest. A link is USABLE only when BOTH periods agree (hit ≥ 55 %, n ≥ 25,
 * mean excess c2c in the expected direction). Prices: data/events/events.db (NSE bhavcopy, raw closes — corporate-
 * action gaps not adjusted, so |stock move| > 20 % days are dropped). Driver history: Yahoo public daily chart
 * (cached in bt-data/world-daily). Research only: no broker call, no order.
 *
 *   node tools/indirect-news-study.js [--refresh]
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..');
const CFG = path.join(ROOT, 'config', 'indirect-links.json');
const CACHE = path.join(ROOT, 'bt-data', 'world-daily');
const OUT = path.join(ROOT, 'data', 'indirect', 'links-stats.json');

function get(url) {
  return new Promise((res, rej) => https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' }, timeout: 30e3 }, (r) => {
    let s = ''; r.on('data', (d) => (s += d)); r.on('end', () => (r.statusCode === 200 ? res(s) : rej(new Error('HTTP ' + r.statusCode))));
  }).on('error', rej).on('timeout', function () { this.destroy(new Error('timeout')); }));
}

/** daily closes {date: close} for a Yahoo symbol, dated in the exchange's own time zone */
async function driverSeries(sym, refresh) {
  fs.mkdirSync(CACHE, { recursive: true });
  const f = path.join(CACHE, sym.replace(/[^A-Za-z0-9]/g, '_') + '.json');
  if (!refresh && fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  const j = JSON.parse(await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=11y&interval=1d`));
  const r = j.chart.result[0]; const off = (r.meta.gmtoffset || 0) * 1000; const c = r.indicators.quote[0].close;
  const out = {}; r.timestamp.forEach((t, i) => { if (typeof c[i] === 'number') out[new Date(t * 1000 + off).toISOString().slice(0, 10)] = c[i]; });
  fs.writeFileSync(f, JSON.stringify(out));
  return out;
}

function median(a) { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; }

function loadIndia(symbols) {
  const { DatabaseSync } = (() => { const o = process.emitWarning; process.emitWarning = () => {}; try { return require('node:sqlite'); } finally { process.emitWarning = o; } })();
  const db = new DatabaseSync(path.join(ROOT, 'data', 'events', 'events.db'), { readOnly: true });
  const rows = db.prepare(`SELECT s.nse_symbol AS sym, p.trade_date AS d, p.open AS o, p.close AS c, p.prev_close AS pc
    FROM price_daily p JOIN symbol s ON s.symbol_id = p.symbol_id WHERE p.trade_date >= '2016-01-01'`).all();
  db.close();
  const by = {}; const days = new Set(); const mkt = {};
  for (const r of rows) {
    if (!(r.pc > 0) || !(r.c > 0)) continue;
    const c2c = r.c / r.pc - 1, o2c = r.o > 0 ? r.c / r.o - 1 : null;
    if (Math.abs(c2c) > 0.2) continue;                                   // raw prices: split / bonus gap
    days.add(r.d);
    const m = mkt[r.d] || (mkt[r.d] = { c: 0, o: 0, n: 0, no: 0 }); m.c += c2c; m.n++; if (o2c !== null) { m.o += o2c; m.no++; }
    if (symbols.has(r.sym)) (by[r.sym] || (by[r.sym] = {}))[r.d] = { c2c, o2c };
  }
  const days2 = [...days].sort();
  for (const d of Object.keys(mkt)) { const m = mkt[d]; m.c /= m.n; m.o = m.no ? m.o / m.no : null; }
  return { by, days: days2, mkt };
}

function nextSession(days, d, same) { let lo = 0, hi = days.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (same ? days[mid] < d : days[mid] <= d) lo = mid + 1; else hi = mid; } return days[lo] || null; }

function statsOf(xs) {
  const n = xs.length; if (!n) return { n: 0 };
  const hit = xs.filter((x) => x.e > 0).length / n;
  const mc = xs.reduce((s, x) => s + x.e, 0) / n; const sd = Math.sqrt(xs.reduce((s, x) => s + (x.e - mc) ** 2, 0) / Math.max(1, n - 1));
  const oo = xs.filter((x) => x.eo !== null); const mo = oo.length ? oo.reduce((s, x) => s + x.eo, 0) / oo.length : null;
  const ho = oo.length ? oo.filter((x) => x.eo > 0).length / oo.length : null;
  const r = (v, k = 2) => (v === null ? null : Math.round(v * 10 ** k) / 10 ** k);
  return { n, hit: r(hit * 100, 1), meanC2C: r(mc * 100, 3), t: r(sd > 0 ? mc / (sd / Math.sqrt(n)) : 0, 2), hitO2C: ho === null ? null : r(ho * 100, 1), meanO2C: mo === null ? null : r(mo * 100, 3) };
}

async function main() {
  const refresh = process.argv.includes('--refresh');
  const cfg = JSON.parse(fs.readFileSync(CFG, 'utf8'));
  const syms = new Set(cfg.links.flatMap((l) => l.stocks));
  const india = loadIndia(syms);
  const drivers = {};
  for (const d of cfg.drivers) {
    try {
      const s = await driverSeries(d.sym, refresh); const dates = Object.keys(s).sort(); const ret = {};
      for (let i = 1; i < dates.length; i++) ret[dates[i]] = s[dates[i]] / s[dates[i - 1]] - 1;
      const th = 1.5 * median(Object.values(ret).map(Math.abs));
      drivers[d.id] = { ...d, ret, th, days: dates.length };
    } catch (e) { drivers[d.id] = { ...d, error: e.message }; }
  }
  const out = [];
  for (const l of cfg.links) {
    const D = drivers[l.driver]; if (!D || D.error) { out.push({ ...l, status: 'NO_DRIVER_DATA', error: D && D.error }); continue; }
    for (const sym of l.stocks) {
      const S = india.by[sym]; if (!S) { out.push({ driver: l.driver, sym, dir: l.dir, why: l.why, status: 'NO_STOCK_DATA' }); continue; }
      const learn = [], test = [];
      for (const [d, r] of Object.entries(D.ret)) {
        if (Math.abs(r) < D.th) continue;
        const day = nextSession(india.days, d, D.lag === 'same'); if (!day || (D.lag === 'same' && day !== d)) continue;
        const x = S[day], m = india.mkt[day]; if (!x || !m) continue;
        const want = l.dir * Math.sign(r);
        const e = want * (x.c2c - m.c), eo = x.o2c !== null && m.o !== null ? want * (x.o2c - m.o) : null;
        (day < '2023-01-01' ? learn : test).push({ e, eo });
      }
      const L = statsOf(learn), T = statsOf(test);
      const ok = (s) => s.n >= 25 && s.hit >= 55 && s.meanC2C > 0;
      out.push({ driver: l.driver, driverName: D.name, lag: D.lag, thresholdPct: Math.round(D.th * 1e4) / 100, sym, dir: l.dir, why: l.why,
        learn: L, test: T, status: ok(L) && ok(T) ? 'USABLE' : (ok(L) || ok(T)) ? 'WEAK' : 'REJECTED' });
    }
  }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const res = { builtAt: new Date().toISOString(), method: 'see header of tools/indirect-news-study.js', drivers: Object.values(drivers).map((d) => ({ id: d.id, sym: d.sym, lag: d.lag, days: d.days || 0, thresholdPct: d.th ? Math.round(d.th * 1e4) / 100 : null, error: d.error || null })), links: out };
  fs.writeFileSync(OUT, JSON.stringify(res, null, 1));
  const c = out.reduce((m, x) => ((m[x.status] = (m[x.status] || 0) + 1), m), {});
  console.log(JSON.stringify(c));
  return res;
}

module.exports = { statsOf, nextSession, median };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
