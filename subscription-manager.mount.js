'use strict';
/**
 * subscription-manager.mount.js — the live wiring of subscription-manager.js (docs/260).
 *
 *   GET /api/subscriptions/status            mode, per-connection count / 5,000, adds / drops / trims of the last hour,
 *                                            last resync, the last plan (budget report, missing required, protection)
 *   GET /api/subscriptions/plan              a PREVIEW plan now: adds + drop candidates (with why they are protected);
 *                                            read-only — the manager's last plan, ages and prices are not touched (T233)
 *   GET /api/subscriptions/report?day=       the day's dry-run / live log summarised: adds, drops, trims per hour
 *
 * Protection readers are loopback reads of the bot's own routes (no broker call): open paper positions
 * (/api/positions → inst/type/strike of every leg) and alerts of the last protectAlertMin minutes
 * (/api/alerts-engine/feed?since=). A reader that fails returns null → the manager drops NOTHING that tick.
 */
const fs = require('fs');
const path = require('path');
const { SubscriptionManager } = require('./subscription-manager');

let M = null;
let cache = { positions: null, positionsAt: 0, alerts: null, alertsAt: 0, prio: null, prioAt: 0 };

function loopback(p, ms = 4000) {
  const port = Number(process.env.PORT || 3000);
  return fetch(`http://127.0.0.1:${port}${p}`, { signal: AbortSignal.timeout(ms) }).then((r) => (r.ok ? r.json() : null));
}
/* refreshed in the background every 30 s; the manager reads the last good answer (≤ 90 s old) or null */
async function refreshProtection(m) {
  const t = Date.now();
  try {
    const j = await loopback('/api/positions');
    if (j && Array.isArray(j.positions)) {
      const s = new Set();
      for (const p of j.positions) for (const l of p.legs || []) if (p.inst && l.type && l.strike !== undefined) s.add(`${String(p.inst).toUpperCase()}|${l.type}|${Number(l.strike)}`);
      cache.positions = s; cache.positionsAt = t;
    }
  } catch (e) { m._err('positions read', e); }
  try {
    const c = m.cfg();
    const j = await loopback(`/api/alerts-engine/feed?since=${t - c.protectAlertMin * 60e3}&includeMuted=1`);
    if (j && Array.isArray(j.rows)) {
      const s = new Set();
      for (const a of j.rows) if (a.contract && a.contract.sym && a.contract.type) s.add(`${a.contract.sym}|${a.contract.type}|${Number(a.contract.strike)}`);
      cache.alerts = s; cache.alertsAt = t;
    }
  } catch (e) { m._err('alerts read', e); }
  /* kit STEP 4 T2 priority: held > alerted (30 min) > one-side RUNNING/STARTING → ranked above plain stocks when trimming */
  try {
    const [b, a] = await Promise.all([loopback('/api/continuous/board'), loopback('/api/continuous/alerts')]);
    if (b && Array.isArray(b.rows)) {
      const s = new Set(b.rows.filter((r) => r.state === 'RUNNING' || r.state === 'STARTING').map((r) => r.symbol));
      for (const x of ((a && a.rows) || [])) if (x.closeT && t - x.closeT <= 30 * 60e3) s.add(x.symbol);
      for (const k of cache.positions || []) s.add(k.split('|')[0]);
      cache.prio = s; cache.prioAt = t;
    }
  } catch (e) { m._err('priority read', e); }
}
const fresh = (set, at) => (set && Date.now() - at <= 90e3 ? set : null);

function mount(app, opts = {}) {
  M = new SubscriptionManager({
    positionsFn: () => fresh(cache.positions, cache.positionsAt),
    alertsFn: () => fresh(cache.alerts, cache.alertsAt),
    prioFn: () => fresh(cache.prio, cache.prioAt),
    ...opts,
  });
  if (opts.start !== false) {
    M.start();
    const tm = setInterval(() => { refreshProtection(M).catch((e) => M._err('protection', e)); }, 30e3); if (tm.unref) tm.unref();
    setTimeout(() => { refreshProtection(M).catch((e) => M._err('protection', e)); }, 15e3).unref?.();
  }
  app.get('/api/subscriptions/status', (req, res) => res.json(M.status()));
  app.get('/api/subscriptions/plan', (req, res) => {
    try {
      const P = M.plan(Date.now(), { preview: true });   // T233: a GET never changes the manager (no last / ages / lastLtp)
      res.json({ ok: true, preview: true, dryRun: M.status().mode.dryRun, summary: P.summary, adds: P.adds.slice(0, 500).map((a) => ({ sym: a.sym, type: a.type, strike: a.strike, expiry: a.expiry, key: a.key })),
        dropCandidates: P.dropCandidates.slice(0, 500), drops: P.drops.length, trims: P.trims });
    } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
  });
  app.get('/api/subscriptions/report', (req, res) => {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? req.query.day : new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
    const f = path.join(M.logDir, `${day}-plan.jsonl`);
    if (!fs.existsSync(f)) return res.json({ ok: true, day, rows: 0, why: 'no plan log for this day (the manager logs only during market hours)' });
    const byHour = {}; let adds = 0, drops = 0, trims = 0; const dropSyms = {};
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let r; try { r = JSON.parse(line); } catch (e) { continue; }
      const h = new Date(Date.parse(r.at) + 5.5 * 3600e3).toISOString().slice(11, 13);   // IST hour
      const b = byHour[h] || (byHour[h] = { adds: 0, drops: 0, trims: 0 });
      if (r.kind === 'add') { adds += r.n; b.adds += r.n; }
      if (r.kind === 'drop') { drops += r.n; b.drops += r.n; for (const x of r.rows || []) dropSyms[x.sym] = (dropSyms[x.sym] || 0) + 1; }
      if (r.kind === 'trim') { trims++; b.trims++; }
    }
    res.json({ ok: true, day, dryRun: M.status().mode.dryRun, totals: { adds, drops, trimEvents: trims }, byHourIST: byHour,
      topDropStocks: Object.entries(dropSyms).sort((a, b) => b[1] - a[1]).slice(0, 15) });
  });
  return M;
}

module.exports = { mount, peek: () => M };
