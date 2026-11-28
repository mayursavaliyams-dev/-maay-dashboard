#!/usr/bin/env node
'use strict';
/**
 * tools/subs-replay.js — OFFLINE replay of one recorded day through subscription-manager.js (kit MASTER STEP 4
 * SUBSCRIPTION TIERS check, Claude chat 24-11). 0 broker calls, nothing is subscribed: fake feed / ws-bars.
 *
 *   node tools/subs-replay.js --day 2026-11-23 [--other 876] [--json out.json]
 *
 * Prices: stocks from data/oneside-store bars1m (minute closes), indices from the tick archive (IDX_I) of the day.
 * T0 = the ids other modules already stream (spot, futures, index ladders): --other fake keys (default = the live
 *      /api/subscriptions/status otherIds measured 24-11: 876) — never dropped by the manager.
 * T1 = ATM±1 CE+PE of every priced stock and index must be subscribed at the end of every minute.
 * Check: peak ids on the one connection ≤ 4,800 (budget 90 % = 4,500) and T0/T1 always present.
 * Contracts come from the CURRENT Dhan master (contract-name.js); expired series of the day may be missing there.
 */
const fs = require('fs');
const path = require('path');
const { SubscriptionManager } = require('../subscription-manager');
const { Store } = require('../oneside/store');

const ROOT = path.join(__dirname, '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const day = arg('--day');
if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) { console.error('--day YYYY-MM-DD required'); process.exit(2); }
const OTHER = Number(arg('--other', 876));
const istMs = (m) => Date.parse(`${day}T00:00:00+05:30`) + m * 60e3;

async function main() {
  const cn = require('../contract-name');
  const INDEX = require('../dhan-connector').INDEX;
  const cfg = { ...require('../safe-write').readJsonSync(path.join(ROOT, 'config', 'subscriptions.json'), { fallback: null }), dryRun: false, killSwitch: false, enabled: true };
  if (arg('--recenter') !== undefined) cfg.recenterMin = Number(arg('--recenter'));   // 0 = old immediate re-centre, default 5 min
  const store = new Store(path.join(ROOT, 'data', 'oneside-store'));
  /* stock minute closes */
  const px = new Map();   // ltpKey → Map(minute → close)
  for (const s of cn.foStocks()) {
    const b = store.readDay(s.symbol, day) || [];
    const m = new Map(); for (const x of b) m.set(Math.round((x.t - istMs(0)) / 60e3), x.c);
    px.set(`NSE_EQ:${Number(s.eqSecurityId)}`, m);
  }
  /* index ticks → minute last */
  const idIdx = new Map(Object.entries(INDEX).map(([k, v]) => [Number(v.id), k]));
  try {
    const TA = require('../tick-archive');
    for await (const x of TA.readTicks(day, { seg: 'IDX_I', by: 't' }, { dir: path.join(ROOT, 'data', 'ticks') })) {
      if (!idIdx.has(Number(x.id)) || !(x.ltp > 0)) continue;
      const k = `IDX_I:${Number(x.id)}`; if (!px.has(k)) px.set(k, new Map());
      px.get(k).set(Math.floor((x.t - istMs(0)) / 60e3), x.ltp);
    }
  } catch (e) { console.error(`index ticks unavailable: ${e.message}`); }

  const last = new Map();
  const wanted = new Map(), sent = new Set();
  const T0 = []; for (let i = 0; i < OTHER; i++) { const k = `T0:${i}`; T0.push(k); wanted.set(k, {}); sent.add(k); }
  const feed = { last, wanted, sent, unwant(seg, ids) { for (const id of ids) { wanted.delete(`${seg}:${id}`); sent.delete(`${seg}:${id}`); } } };
  const opts = new Map();
  const W = { opts, index: { expiry: {} },
    registerOptions(list) { let a = 0; for (const x of list) { if (opts.has(x.key)) continue; opts.set(x.key, { key: x.key, seg: x.seg, id: x.id, meta: { sym: x.sym, type: x.type, strike: x.strike, expiry: x.expiry } }); wanted.set(`${x.seg}:${x.id}`, {}); sent.add(`${x.seg}:${x.id}`); a++; } return a; },
    unregisterOptions(keys) { const out = []; for (const k of keys) { const x = opts.get(k); if (!x) continue; opts.delete(k); out.push({ seg: x.seg, id: x.id }); } return out; } };
  let clock = istMs(9 * 60 + 15);
  const M = new SubscriptionManager({ now: () => clock, cfgFn: () => cfg, cn, indexMeta: INDEX, feedFn: () => feed, wsBarsFn: () => W,
    resultsFn: () => new Set(), positionsFn: () => new Set(), alertsFn: () => new Set(), runningFn: () => new Set(), prioFn: () => new Set(),
    emitFn: () => null, logDir: path.join(ROOT, 'data', '_probe', 'subs-replay'), log: { warn() {}, log() {} } });
  const out = { day, otherT0: OTHER, minutes: 0, peakIds: 0, peakAt: null, maxRequired: 0, trimsSeen: {}, t0Missing: 0, t1MissingMinutes: 0, t1MissingSample: [], adds: 0, drops: 0, overMinutes: 0, noPriceMax: 0 };
  for (let m = 9 * 60 + 15; m <= 15 * 60 + 29; m++) {
    clock = istMs(m) + 30e3;
    for (const [k, mm] of px) { let v = null; for (let j = m; j >= 9 * 60 && v === null; j--) if (mm.has(j)) v = mm.get(j); if (v !== null) last.set(k, { last_price: v }); }
    const P = M.tick(clock, 'interval') || M.last && { summary: M.last, adds: [], drops: [] };
    let guard = 0; while (M.queue.length && guard++ < 200) M.flush();
    out.minutes++;
    const s = M.last || (P && P.summary) || {};
    out.maxRequired = Math.max(out.maxRequired, s.required || 0);
    if ((s.noPrice || []).length >= out.noPriceMax) { out.noPriceMax = (s.noPrice || []).length; out.noPriceList = (s.noPrice || []).slice(0, 10); }
    if (s.budget && s.budget.over) out.overMinutes++;
    for (const t of s.trims || []) { const k = `${t.tier}→±${t.to}`; out.trimsSeen[k] = (out.trimsSeen[k] || 0) + 1; }
    if (P && P.adds) out.adds += P.adds.length; if (P && P.drops) out.drops += P.drops.length;
    if (wanted.size > out.peakIds) { out.peakIds = wanted.size; out.peakAt = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
    out.t0Missing = Math.max(out.t0Missing, T0.filter((k) => !sent.has(k)).length);
    /* T1: ATM±1 of every priced underlying subscribed */
    let miss = 0;
    for (const u of M.underlyings()) {
      const ltp = M.ltpOf(feed, u); if (ltp === null) continue;
      const b = M.band(u, ltp, 1, s.day || day);
      for (const k of b.set.keys()) if (!sent.has(k)) { miss++; if (out.t1MissingSample.length < 5) out.t1MissingSample.push(`${u.symbol} ${k} @${m}`); }
    }
    if (miss) out.t1MissingMinutes++;
  }
  out.ok = out.t0Missing === 0 && out.t1MissingMinutes === 0 && out.peakIds <= 4800;
  out.verdict = out.ok ? 'PASS: T0 + T1 always subscribed, peak ≤ 4,800 on one connection' : 'FAIL → keep dryRun true (rollback)';
  if (arg('--json')) fs.writeFileSync(arg('--json'), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
  process.exit(out.ok ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(2); });
