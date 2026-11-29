'use strict';
/**
 * impact-chain-live.js — the PROVEN impact chains as a morning alert (owner 29-11-2026: "1 live alert banavo").
 *
 * Every trading day 08:35–09:10 IST (and once on demand from the CLI) it:
 *   1. reads the latest daily closes of the world series the proven chains use (Yahoo chart API, public, no key)
 *      and merges them into bt-data/world-daily (the same cache the backtest reads);
 *   2. checks, for every chain that has at least one WORKS target in outputs/impact-chains/result.json, whether its
 *      trigger fired on the world close AFTER the last Indian session (the same convention the backtest used);
 *   3. writes one INFO_ONLY alert per fired chain to the bot inbox (kind 'impact-chain', id chain + world date, so a
 *      re-run never repeats it), naming only the WORKS targets with their measured 2022–26 numbers.
 * It also lists chains that are close (≥ 70 % of a threshold) as "watch" — shown on the page, never alerted.
 * GET /api/impact-chains/today → the last evaluation. Read only: no broker call, no order, no paper entry.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = __dirname;
const WORLD = path.join(ROOT, 'bt-data', 'world-daily');
const RESULT = path.join(ROOT, 'outputs', 'impact-chains', 'result.json');
const CFG = path.join(ROOT, 'config', 'impact-chains.json');
const STATE = path.join(ROOT, 'data', 'impact-chains', 'today.json');
const YAHOO = Object.freeze({ BZ_F: 'BZ=F', INR_X: 'INR=X', _TNX: '^TNX', DX_Y_NYB: 'DX-Y.NYB', HG_F: 'HG=F', ALI_F: 'ALI=F', _HSI: '^HSI',
  GC_F: 'GC=F', SI_F: 'SI=F', NG_F: 'NG=F', SB_F: 'SB=F', _IXIC: '^IXIC', _SOX: '^SOX', XPH: 'XPH' });
const IST = 5.5 * 3600e3;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const istMin = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

function getJson(url) {
  return new Promise((res, rej) => https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, timeout: 20e3 }, (r) => {
    let s = ''; r.on('data', (d) => (s += d));
    r.on('end', () => { if (r.statusCode !== 200) return rej(new Error('HTTP ' + r.statusCode)); try { res(JSON.parse(s)); } catch (e) { rej(e); } });
  }).on('error', rej).on('timeout', function () { this.destroy(new Error('timeout')); }));
}

/** latest daily closes {date: close} for one series, dated in the exchange's own time zone (as the cache is) */
async function fetchRecent(key, get = getJson) {
  const sym = YAHOO[key]; if (!sym) throw new Error('no Yahoo symbol for ' + key);
  const j = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1mo&interval=1d`);
  const r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r || !Array.isArray(r.timestamp)) throw new Error('no chart for ' + sym);
  const off = (r.meta && r.meta.gmtoffset || 0) * 1000, c = r.indicators.quote[0].close, out = {};
  /* the last bar of a market still open is a moving price, not a close: drop it while its session runs */
  const live = r.meta && r.meta.currentTradingPeriod && r.meta.currentTradingPeriod.regular;
  const nowS = Date.now() / 1000;
  r.timestamp.forEach((t, i) => {
    if (typeof c[i] !== 'number' || !(c[i] > 0)) return;
    if (live && i === r.timestamp.length - 1 && nowS >= live.start && nowS < live.end) return;
    out[new Date(t * 1000 + off).toISOString().slice(0, 10)] = c[i];
  });
  return out;
}

function mergeCache(key, recent, dir = WORLD) {
  const f = path.join(dir, key + '.json');
  let all = {}; try { all = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { all = {}; }   // a first run starts the cache
  let added = 0; for (const [d, v] of Object.entries(recent)) { if (all[d] !== v) { if (all[d] === undefined) added++; all[d] = v; } }
  if (added || !fs.existsSync(f)) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(all)); fs.renameSync(tmp, f);
  }
  return { rows: Object.keys(all).sort().map((d) => [d, all[d]]), added };
}

/** move between the last two closes, and whether it fired / is near */
function legState(rows, t) {
  if (!rows || rows.length < 2) return null;
  const [d, v] = rows[rows.length - 1], prev = rows[rows.length - 2][1];
  const pct = (v / prev - 1) * 100, abs = v - prev;
  const tests = [];
  if (t.pctMin != null) tests.push([pct, t.pctMin, pct >= t.pctMin]);
  if (t.pctMax != null) tests.push([pct, t.pctMax, pct <= t.pctMax]);
  if (t.absMin != null) tests.push([abs, t.absMin, abs >= t.absMin]);
  if (t.absMax != null) tests.push([abs, t.absMax, abs <= t.absMax]);
  const fired = tests.some((x) => x[2]);
  const near = !fired && tests.some(([val, thr]) => thr !== 0 && Math.sign(val) === Math.sign(thr) && Math.abs(val) >= 0.7 * Math.abs(thr));
  return { date: d, prevDate: rows[rows.length - 2][0], close: v, pct: Math.round(pct * 100) / 100, abs: Math.round(abs * 1000) / 1000, fired, near };
}

/**
 * evaluate({ lastSession, series }) — pure: chains × latest legs → fired / watch.
 * lastSession = the last Indian session that has CLOSED; a world close dated before it is old news.
 */
function evaluate({ cfg, result, series, lastSession }) {
  const proven = new Map();
  for (const c of (result && result.results) || []) {
    const works = (c.targets || []).filter((t) => t.verdict === 'WORKS');
    if (works.length) proven.set(c.id, works);
  }
  const fired = [], watch = [], skipped = [];
  for (const ch of cfg.chains || []) {
    const works = proven.get(ch.id); if (!works) continue;
    const legsDef = Array.isArray(ch.trigger.all) ? ch.trigger.all : [ch.trigger];
    const legs = legsDef.map((t) => ({ series: t.series, ...(legState(series[t.series], t) || { missing: true }) }));
    if (legs.some((l) => l.missing)) { skipped.push({ id: ch.id, reason: 'series missing' }); continue; }
    if (legs.some((l) => l.date < lastSession)) { skipped.push({ id: ch.id, reason: 'no world close after the last Indian session (' + lastSession + ')', legs }); continue; }
    if (Array.isArray(ch.trigger.all) && new Set(legs.map((l) => l.date)).size > 1) { skipped.push({ id: ch.id, reason: 'linked legs are on different dates', legs }); continue; }
    const row = { id: ch.id, label: ch.label, why: ch.why, worldDate: legs[0].date, legs,
      targets: works.map((t) => ({ group: t.group, sign: t.sign, symbols: t.symbols, oosMean1: t.oos.mean1, oosHit1: t.oos.hit1, oosT1: t.oos.t1, afterOpen: t.oos.meanOC, oosN: t.oos.n, mean3: t.oos.mean3 })) };
    if (legs.every((l) => l.fired)) fired.push(row);
    else if (legs.every((l) => l.fired || l.near)) watch.push(row);
  }
  return { fired, watch, skipped };
}

const fmtPct = (x) => (x == null ? '—' : (x > 0 ? '+' : '') + (x * 100).toFixed(2) + '%');
function alertText(f) {
  const legs = f.legs.map((l) => `${l.series} ${l.pct > 0 ? '+' : ''}${l.pct}%${/TNX/.test(l.series) ? ' (' + (l.abs > 0 ? '+' : '') + Math.round(l.abs * 100) + ' bp)' : ''} (${l.date})`).join(' + ');
  const title = `🔗 Impact chain: ${f.label}`;
  const lines = [`Trigger: ${legs}`];
  for (const t of f.targets) {
    lines.push(`${t.sign > 0 ? '▲' : '▼'} ${t.group} (${t.symbols.join(', ')}): 2022–26 next day ${fmtPct(t.oosMean1)} vs market, ${t.oosHit1}% right (n ${t.oosN}); after 09:15 open ${fmtPct(t.afterOpen)}; 3 days ${fmtPct(t.mean3)}`);
  }
  lines.push('INFO_ONLY: measured tendency, not a trade. Costs not deducted. Watch the 09:15 gap — about half the move is often already in it.');
  return { title, body: lines.join('\n') };
}

function lastClosedSession(now, isTradingDay) {
  let d = istDay(now);
  if (!(isTradingDay(d) && istMin(now) >= 15 * 60 + 30)) d = new Date(Date.parse(d + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10);
  for (let i = 0; i < 15 && !isTradingDay(d); i++) d = new Date(Date.parse(d + 'T00:00:00Z') - 86400e3).toISOString().slice(0, 10);
  return d;
}

class ImpactChainLive {
  constructor({ now = Date.now, get = getJson, alerts = null, dir = WORLD, stateFile = STATE, isTradingDay = null } = {}) {
    this.now = now; this.get = get; this.dir = dir; this.stateFile = stateFile;
    this.alerts = alerts;
    this.isTradingDay = isTradingDay || ((d) => { try { return require('./market-calendar').isExchangeTradingDay(d, 'NSE_FNO') === true; } catch (_) { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w > 0 && w < 6; } });
    this.last = null; this.lastRunDay = null; this.running = false;
    try { this.last = JSON.parse(fs.readFileSync(stateFile, 'utf8')); this.lastRunDay = this.last && this.last.mode === 'LIVE' ? this.last.runDay : null; } catch (_) { this.last = null; }   // first run: no state yet
  }
  async run({ deliver = true } = {}) {
    if (this.running) return this.last;
    this.running = true;
    try {
      const cfg = JSON.parse(fs.readFileSync(CFG, 'utf8'));
      let result = null; try { result = JSON.parse(fs.readFileSync(RESULT, 'utf8')); } catch (e) { result = null; }
      if (!result) throw new Error('no backtest result yet: run node tools/impact-chain-backtest.js');
      const needed = new Set();
      for (const c of result.results || []) if ((c.targets || []).some((t) => t.verdict === 'WORKS')) {
        const ch = (cfg.chains || []).find((x) => x.id === c.id); if (!ch) continue;
        (Array.isArray(ch.trigger.all) ? ch.trigger.all : [ch.trigger]).forEach((t) => needed.add(t.series));
      }
      const series = {}, fetch = {};
      for (const key of needed) {
        try { const rec = await fetchRecent(key, this.get); const m = mergeCache(key, rec, this.dir); series[key] = m.rows; fetch[key] = { ok: true, added: m.added, last: m.rows.length ? m.rows[m.rows.length - 1][0] : null }; }
        catch (e) {
          fetch[key] = { ok: false, error: String(e.message || e).slice(0, 120) };
          try { const all = JSON.parse(fs.readFileSync(path.join(this.dir, key + '.json'), 'utf8')); series[key] = Object.keys(all).sort().map((d) => [d, all[d]]); } catch (_) { series[key] = null; }   // stale cache: evaluate() refuses it by date
        }
      }
      const now = this.now(), lastSession = lastClosedSession(now, this.isTradingDay);
      const ev = evaluate({ cfg, result, series, lastSession });
      const delivered = [];
      if (deliver && this.alerts) {
        for (const f of ev.fired) {
          const { title, body } = alertText(f);
          const r = await this.alerts.send({ id: `impact-chain:${f.id}:${f.worldDate}`, title, body, kind: 'impact-chain' });
          delivered.push({ id: f.id, delivered: !!(r && r.delivered), reason: r && r.reason || null });
        }
      }
      this.last = { ok: true, at: new Date(now).toISOString(), runDay: istDay(now), lastSession, provenChains: [...new Set((result.results || []).filter((c) => (c.targets || []).some((t) => t.verdict === 'WORKS')).map((c) => c.id))].length,
        backtestAt: result.generatedAt, fetch, fired: ev.fired, watch: ev.watch, skipped: ev.skipped, delivered,
        note: 'INFO_ONLY. A fired chain names only targets that held out-of-sample (2022–26). Not advice, no order.' };
      this.last.mode = deliver ? 'LIVE' : 'PREVIEW';
      if (deliver) this.lastRunDay = this.last.runDay;        // a PREVIEW never blocks the morning live run
      try { fs.mkdirSync(path.dirname(this.stateFile), { recursive: true }); const tmp = this.stateFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(this.last, null, 1)); fs.renameSync(tmp, this.stateFile); }
      catch (e) { this.last.stateError = e.message; }
      return this.last;
    } catch (e) {
      this.last = { ok: false, at: new Date(this.now()).toISOString(), error: String(e.message || e).slice(0, 200) };
      return this.last;
    } finally { this.running = false; }
  }
  /** once per trading day, 08:35–09:10 IST */
  tick() {
    const now = this.now(), d = istDay(now), m = istMin(now);
    if (m < 8 * 60 + 35 || m > 9 * 60 + 10 || this.lastRunDay === d || this.running || !this.isTradingDay(d)) return false;
    this.run().catch(() => { /* recorded in this.last */ });
    return true;
  }
}

function mount(app, opts = {}) {
  let alerts = opts.alerts || null;
  if (!alerts) { try { const { Alerts } = require('./alerts.js'); alerts = new Alerts(); } catch (_) { alerts = null; } }
  const L = new ImpactChainLive({ alerts });
  const t = setInterval(() => L.tick(), 60e3); if (t.unref) t.unref();
  /* outside the morning window, a PREVIEW (no inbox write) fills the page once after a start */
  if (!L.last && opts.preview !== false) { const p = setTimeout(() => { if (!L.running && !L.last) L.run({ deliver: false }).catch(() => { /* recorded */ }); }, 30e3); if (p.unref) p.unref(); }
  app.get('/api/impact-chains/today', (_req, res) => res.json(L.last || { ok: false, note: 'not run yet — runs 08:35–09:10 IST on trading days' }));
  return L;
}

module.exports = { mount, ImpactChainLive, evaluate, legState, alertText, lastClosedSession, fetchRecent, mergeCache, YAHOO };

if (require.main === module) {
  /* CLI: node impact-chain-live.js [--deliver]   (default: evaluate and print, no inbox write) */
  const deliver = process.argv.includes('--deliver');
  let alerts = null; if (deliver) { const { Alerts } = require('./alerts.js'); alerts = new Alerts(); }
  new ImpactChainLive({ alerts, stateFile: deliver ? STATE : path.join(ROOT, 'data', 'impact-chains', 'cli-dry.json') }).run({ deliver }).then((r) => {
    console.log(JSON.stringify({ ok: r.ok, lastSession: r.lastSession, fired: (r.fired || []).map((f) => f.label), watch: (r.watch || []).map((f) => f.label + ' ' + f.legs.map((l) => l.series + ' ' + l.pct + '%').join(' ')), fetch: r.fetch, error: r.error }, null, 1));
  });
}
