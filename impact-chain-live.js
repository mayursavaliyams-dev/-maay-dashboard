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
const { writeFileAtomicSync, readJsonSync } = require('./safe-write.js');

const ROOT = __dirname;
const WORLD = path.join(ROOT, 'bt-data', 'world-daily');
const RESULT = path.join(ROOT, 'outputs', 'impact-chains', 'result.json');
const CFG = path.join(ROOT, 'config', 'impact-chains.json');
const STATE = path.join(ROOT, 'data', 'impact-chains', 'today.json');
const YAHOO = Object.freeze({ BZ_F: 'BZ=F', INR_X: 'INR=X', _TNX: '^TNX', DX_Y_NYB: 'DX-Y.NYB', HG_F: 'HG=F', ALI_F: 'ALI=F', _HSI: '^HSI',
  GC_F: 'GC=F', SI_F: 'SI=F', NG_F: 'NG=F', SB_F: 'SB=F', _IXIC: '^IXIC', _SOX: '^SOX', XPH: 'XPH',
  /* owner 29-11 (a): the global peer that must CONFIRM a chain, and the S&P 500 to net it against */
  XOM: 'XOM', DAL: 'DAL', SHW: 'SHW', FCX: 'FCX', AA: 'AA', NEM: 'NEM', PAAS: 'PAAS', MT: 'MT', SPX: '^GSPC',
  /* owner 29-11 (b): Indian ADRs */
  INFY_ADR: 'INFY', IBN_ADR: 'IBN', WIT_ADR: 'WIT', RDY_ADR: 'RDY', HDB_ADR: 'HDB' });
const GRAPH_RESULT = path.join(ROOT, 'outputs', 'chain-graph', 'result.json');
const WORLD_MAX = path.join(ROOT, 'bt-data', 'world-max');
/* (a) chain-to-chain confirmation: Indian group → the peer abroad that moves with it, and the way the peer moves
   when the TRACK moves up (Brent up → Delta DOWN). Valero is NOT used for OMCs: that path failed (40 %). */
const CONFIRM = Object.freeze({
  AVIATION: { peer: 'DAL', withTrack: -1 }, UPSTREAM_OIL: { peer: 'XOM', withTrack: 1 }, PAINTS: { peer: 'SHW', withTrack: -1 },
  COPPER: { peer: 'FCX', withTrack: 1 }, NONFERROUS: { peer: 'FCX', withTrack: 1 }, ALUMINIUM: { peer: 'AA', withTrack: 1 },
  GOLD_LOAN: { peer: 'NEM', withTrack: 1 }, SILVER_ZINC: { peer: 'PAAS', withTrack: 1 }, STEEL: { peer: 'MT', withTrack: 1 },
});
const TRACK_NAME = Object.freeze({ BZ_F: 'BRENT', HG_F: 'COPPER', ALI_F: 'ALUMINIUM', GC_F: 'GOLD', SI_F: 'SILVER', _HSI: 'HSI', DX_Y_NYB: 'DXY', INR_X: 'USDINR' });
/* (b) ADRs that held in every era of the 2001–26 backtest (z ≥ 2 → India next session) */
const ADRS = Object.freeze({ INFY_ADR: 'INFY', IBN_ADR: 'ICICIBANK', WIT_ADR: 'WIPRO', RDY_ADR: 'DRREDDY' });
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
  let all = {}; try { all = readJsonSync(f) || {}; } catch (_) { all = {}; }   // a first run starts the cache
  let added = 0; for (const [d, v] of Object.entries(recent)) { if (all[d] !== v) { if (all[d] === undefined) added++; all[d] = v; } }
  if (added || !fs.existsSync(f)) {
    writeFileAtomicSync(f, JSON.stringify(all));   // safe-write: mkdir + tmp + fsync + rename (perf-budget "all writes atomic")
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
/** (a) did the peer abroad confirm? → { peer, peerPct, confirmed, conf, div } (stats from the 2001–26 chain graph) */
function confirmFor(group, leg, series, graph) {
  const c = CONFIRM[group]; if (!c || !leg) return null;
  const p = series[c.peer], spx = series.SPX;
  const mv = (rows, d) => { if (!rows) return null; const i = rows.findIndex((r) => r[0] === d); return i > 0 ? rows[i][1] / rows[i - 1][1] - 1 : null; };
  const pm = mv(p, leg.date), sm = mv(spx, leg.date);
  const ex = pm == null || sm == null ? null : pm - sm;
  const want = Math.sign(leg.pct) * c.withTrack;
  const hop = graph && (graph.twoHop || []).find((h) => h.track === TRACK_NAME[leg.series] && h.peer === c.peer);
  return { peer: c.peer, peerPct: pm == null ? null : Math.round(pm * 10000) / 100, peerExPct: ex == null ? null : Math.round(ex * 10000) / 100,
    confirmed: ex == null ? null : Math.sign(ex) === want, conf: hop ? hop.confirmed : null, div: hop ? hop.diverged : null };
}

function evaluate({ cfg, result, series, lastSession, graph = null }) {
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
      targets: works.map((t) => ({ group: t.group, sign: t.sign, symbols: t.symbols, oosMean1: t.oos.mean1, oosHit1: t.oos.hit1, oosT1: t.oos.t1, afterOpen: t.oos.meanOC, oosN: t.oos.n, mean3: t.oos.mean3,
        confirm: confirmFor(t.group, legs[0], series, graph) })) };
    row.strength = row.targets.some((t) => t.confirm && t.confirm.confirmed === true) ? 'STRONG' : 'NORMAL';
    if (legs.every((l) => l.fired)) fired.push(row);
    else if (legs.every((l) => l.fired || l.near)) watch.push(row);
  }
  return { fired, watch, skipped };
}

const fmtPct = (x) => (x == null ? '—' : (x > 0 ? '+' : '') + (x * 100).toFixed(2) + '%');
function alertText(f) {
  const legs = f.legs.map((l) => `${l.series} ${l.pct > 0 ? '+' : ''}${l.pct}%${/TNX/.test(l.series) ? ' (' + (l.abs > 0 ? '+' : '') + Math.round(l.abs * 100) + ' bp)' : ''} (${l.date})`).join(' + ');
  const title = `${f.strength === 'STRONG' ? '💪 STRONG ' : ''}🔗 Impact chain: ${f.label}`;
  const lines = [`Trigger: ${legs}`];
  for (const t of f.targets) {
    lines.push(`${t.sign > 0 ? '▲' : '▼'} ${t.group} (${t.symbols.join(', ')}): 2022–26 next day ${fmtPct(t.oosMean1)} vs market, ${t.oosHit1}% right (n ${t.oosN}); after 09:15 open ${fmtPct(t.afterOpen)}; 3 days ${fmtPct(t.mean3)}`);
    const c = t.confirm;
    if (c) lines.push(`   peer ${c.peer} ${c.peerPct == null ? 'no close' : (c.peerPct > 0 ? '+' : '') + c.peerPct + '% (vs S&P ' + (c.peerExPct > 0 ? '+' : '') + c.peerExPct + '%)'} → ${c.confirmed == null ? 'unknown' : c.confirmed ? 'CONFIRMS' : 'does NOT confirm'}${c.conf ? ` · 2001–26: confirmed ${c.conf.hit}% (${c.conf.mean > 0 ? '+' : ''}${c.conf.mean}%), not confirmed ${c.div.hit}% (${c.div.mean > 0 ? '+' : ''}${c.div.mean}%)` : ''}`);
  }
  lines.push('INFO_ONLY: measured tendency, not a trade. Costs not deducted. Watch the 09:15 gap — about half the move is often already in it.');
  return { title, body: lines.join('\n') };
}

/** (b) ADR big moves: z = last move / σ of the previous 250 moves (ADR closes), dated after the last Indian session */
function adrSignals({ adrSeries, lastSession, graph }) {
  const out = [];
  for (const [key, stock] of Object.entries(ADRS)) {
    const rows = adrSeries[key]; if (!rows || rows.length < 120) continue;
    const mv = []; for (let i = 1; i < rows.length; i++) mv.push([rows[i][0], rows[i][1] / rows[i - 1][1] - 1]);
    const last = mv[mv.length - 1], hist = mv.slice(-251, -1).map((x) => x[1]);
    if (!last || last[0] < lastSession || hist.length < 60) continue;
    const m = hist.reduce((a, b) => a + b, 0) / hist.length, sd = Math.sqrt(hist.reduce((a, b) => a + (b - m) ** 2, 0) / hist.length);
    const z = sd > 0 ? (last[1] - m) / sd : 0;
    const e = graph && (graph.edges || []).find((x) => x.kind === 'adr-india' && x.from === key);
    const row = { key, adr: YAHOO[key], stock, date: last[0], pct: Math.round(last[1] * 10000) / 100, z: Math.round(z * 100) / 100,
      hit: e && e.z2 ? e.z2.hit : null, mean: e && e.z2 ? e.z2.mean : null, n: e && e.z2 ? e.z2.n : null, afterOpen: e && e.z2AfterOpen ? e.z2AfterOpen : null, stable: e ? e.stable : null };
    if (Math.abs(z) >= 2) out.push({ ...row, fired: true }); else if (Math.abs(z) >= 1.5) out.push({ ...row, fired: false });
  }
  return out;
}
function adrText(a) {
  return { title: `🇺🇸 ADR ${a.adr} ${a.pct > 0 ? '+' : ''}${a.pct}% (z ${a.z}) → ${a.stock} ${a.pct > 0 ? '▲' : '▼'}`,
    body: [`${a.adr} closed ${a.pct > 0 ? '+' : ''}${a.pct}% on ${a.date} (US) — a ${Math.abs(a.z)}σ move.`,
      `2001–26 backtest: after a 2σ ADR move, ${a.stock} moved the same way vs the F&O market on India's next session ${a.hit}% of the time (avg ${a.mean > 0 ? '+' : ''}${a.mean}%, n ${a.n})${a.afterOpen ? `; after the 09:15 open ${a.afterOpen.hit}% (${a.afterOpen.mean > 0 ? '+' : ''}${a.afterOpen.mean}%)` : ''}.`,
      'INFO_ONLY: measured tendency, not a trade. Costs not deducted. Part of the move is usually in the 09:15 gap.'].join('\n') };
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
    try { this.last = readJsonSync(stateFile); this.lastRunDay = this.last && this.last.mode === 'LIVE' ? this.last.runDay : null; } catch (_) { this.last = null; }   // first run: no state yet
  }
  async run({ deliver = true } = {}) {
    if (this.running) return this.last;
    this.running = true;
    try {
      const cfg = readJsonSync(CFG);
      let result = null; try { result = readJsonSync(RESULT); } catch (e) { result = null; }
      if (!result) throw new Error('no backtest result yet: run node tools/impact-chain-backtest.js');
      const needed = new Set();
      for (const c of result.results || []) if ((c.targets || []).some((t) => t.verdict === 'WORKS')) {
        const ch = (cfg.chains || []).find((x) => x.id === c.id); if (!ch) continue;
        (Array.isArray(ch.trigger.all) ? ch.trigger.all : [ch.trigger]).forEach((t) => needed.add(t.series));
      }
      for (const g of Object.keys(CONFIRM)) needed.add(CONFIRM[g].peer);
      needed.add('SPX');
      let graph = null; try { graph = readJsonSync(GRAPH_RESULT); } catch (_) { graph = null; }   // no chain-graph run yet: confirmation stats shown as missing
      const series = {}, fetch = {};
      for (const key of needed) {
        try { const rec = await fetchRecent(key, this.get); const m = mergeCache(key, rec, this.dir); series[key] = m.rows; fetch[key] = { ok: true, added: m.added, last: m.rows.length ? m.rows[m.rows.length - 1][0] : null }; }
        catch (e) {
          fetch[key] = { ok: false, error: String(e.message || e).slice(0, 120) };
          try { const all = readJsonSync(path.join(this.dir, key + '.json')); series[key] = Object.keys(all).sort().map((d) => [d, all[d]]); } catch (_) { series[key] = null; }   // stale cache: evaluate() refuses it by date
        }
      }
      const now = this.now(), lastSession = lastClosedSession(now, this.isTradingDay);
      const ev = evaluate({ cfg, result, series, lastSession, graph });
      /* (b) ADRs: 250-day history from bt-data/world-max + the latest closes */
      const adrSeries = {};
      for (const key of Object.keys(ADRS)) {
        const m = new Map();
        let history = 'ok';   // no history file: the recent month alone is too short -> adrSignals skips it; named in fetch[key].history
        try { for (const r of (readJsonSync(path.join(WORLD_MAX, key + '.json')).rows || [])) if (r[4] > 0) m.set(r[0], r[4]); } catch (e) { history = 'missing: ' + String(e.message || e).slice(0, 80); }
        try { const rec = await fetchRecent(key, this.get); for (const [d, v] of Object.entries(rec)) m.set(d, v); fetch[key] = { ok: true, last: Object.keys(rec).sort().pop() || null, history }; }
        catch (e) { fetch[key] = { ok: false, error: String(e.message || e).slice(0, 120), history }; }
        adrSeries[key] = [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      }
      const adr = adrSignals({ adrSeries, lastSession, graph });
      const delivered = [];
      if (deliver && this.alerts) {
        for (const f of ev.fired) {
          const { title, body } = alertText(f);
          const r = await this.alerts.send({ id: `impact-chain:${f.id}:${f.worldDate}`, title, body, kind: 'impact-chain' });
          delivered.push({ id: f.id, delivered: !!(r && r.delivered), reason: r && r.reason || null });
        }
        for (const a of adr.filter((x) => x.fired)) {
          const { title, body } = adrText(a);
          const r = await this.alerts.send({ id: `adr:${a.key}:${a.date}`, title, body, kind: 'impact-chain' });
          delivered.push({ id: 'adr:' + a.key, delivered: !!(r && r.delivered), reason: r && r.reason || null });
        }
      }
      this.last = { ok: true, at: new Date(now).toISOString(), runDay: istDay(now), lastSession, provenChains: [...new Set((result.results || []).filter((c) => (c.targets || []).some((t) => t.verdict === 'WORKS')).map((c) => c.id))].length,
        backtestAt: result.generatedAt, chainGraphAt: graph ? graph.generatedAt : null, fetch, fired: ev.fired, watch: ev.watch, skipped: ev.skipped,
        adr: adr.filter((x) => x.fired), adrWatch: adr.filter((x) => !x.fired), delivered,
        note: 'INFO_ONLY. A fired chain names only targets that held out-of-sample (2022–26). Not advice, no order.' };
      this.last.mode = deliver ? 'LIVE' : 'PREVIEW';
      if (deliver) this.lastRunDay = this.last.runDay;        // a PREVIEW never blocks the morning live run
      try { writeFileAtomicSync(this.stateFile, JSON.stringify(this.last, null, 1)); }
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
  if ((!L.last || L.last.mode !== 'LIVE') && opts.preview !== false) { const p = setTimeout(() => { if (!L.running && (!L.last || L.last.mode !== 'LIVE')) L.run({ deliver: false }).catch(() => { /* recorded */ }); }, 30e3); if (p.unref) p.unref(); }
  app.get('/api/impact-chains/today', (_req, res) => res.json(L.last || { ok: false, note: 'not run yet — runs 08:35–09:10 IST on trading days' }));
  return L;
}

module.exports = { confirmFor, adrSignals, adrText, CONFIRM, ADRS, mount, ImpactChainLive, evaluate, legState, alertText, lastClosedSession, fetchRecent, mergeCache, YAHOO };

if (require.main === module) {
  /* CLI: node impact-chain-live.js [--deliver]   (default: evaluate and print, no inbox write) */
  const deliver = process.argv.includes('--deliver');
  let alerts = null; if (deliver) { const { Alerts } = require('./alerts.js'); alerts = new Alerts(); }
  new ImpactChainLive({ alerts, stateFile: deliver ? STATE : path.join(ROOT, 'data', 'impact-chains', 'cli-dry.json') }).run({ deliver }).then((r) => {
    console.log(JSON.stringify({ ok: r.ok, lastSession: r.lastSession, fired: (r.fired || []).map((f) => f.label), watch: (r.watch || []).map((f) => f.label + ' ' + f.legs.map((l) => l.series + ' ' + l.pct + '%').join(' ')), fetch: r.fetch, error: r.error }, null, 1));
  });
}
