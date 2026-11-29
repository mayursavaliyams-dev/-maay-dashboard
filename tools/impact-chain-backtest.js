#!/usr/bin/env node
'use strict';
/**
 * tools/impact-chain-backtest.js — do the cause → effect chains analysts use actually hold? (owner order 29-11-2026)
 *
 * DATA (all already on disk, 0 broker calls):
 *   triggers  bt-data/world-daily/<SERIES>.json   date → close (Brent, USDINR, US10Y, DXY, metals, gas, sugar, HSI, Nasdaq, SOX, XPH)
 *   stocks    data/events/events.db price_daily   NSE bhavcopy 2014-09 → today; return = close / prev_close − 1
 *             (NSE's prev_close is adjusted on an ex-date, so splits / bonuses do not fake a move)
 * METHOD
 *   · a trigger day D = the series moved past the threshold between its two latest closes. World markets close AFTER
 *     the Indian session, so the reaction is measured from the close of the last Indian session ≤ D to the close of
 *     the 1st / 3rd / 5th Indian session after D (no look-ahead: the Indian close on D is before the trigger).
 *   · group return = equal-weight mean of the group's stocks that traded; EXCESS = group − equal-weight market
 *     (every stock in the DB that day). A chain claims a SIGN; "hit" = the excess has that sign.
 *   · triggers closer than 5 sessions to the previous one are skipped (overlapping windows are not independent).
 *   · IN-SAMPLE 2015-11..2021-12, OUT-OF-SAMPLE 2022-01..today. Verdict per target:
 *       WORKS     right sign in both halves, OOS hit ≥ 55 % and |t| ≥ 2 on the 1-day excess
 *       WEAK      right sign in both halves, not significant
 *       REVERSED  OOS sign opposite to the claim with |t| ≥ 2
 *       NO EDGE   anything else (incl. fewer than 15 OOS events)
 * OUTPUT  outputs/impact-chains/result.json (+ .md), public/impact-chains.json (page snapshot)
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CFG = path.join(ROOT, 'config', 'impact-chains.json');
const WORLD = path.join(ROOT, 'bt-data', 'world-daily');
const OOS_FROM = '2022-01-01';
const HORIZONS = [1, 3, 5];
const GAP = 5;

function loadWorld(series) {
  const j = JSON.parse(fs.readFileSync(path.join(WORLD, series + '.json'), 'utf8'));
  return Object.keys(j).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Number(j[d])) && Number(j[d]) > 0).sort().map((d) => [d, Number(j[d])]);
}

function loadPrices() {
  const D = require(path.join(ROOT, 'event-db', 'db'));
  const db = D.open(undefined, { readOnly: true });
  const rows = db.prepare(`select s.nse_symbol sym, p.trade_date d, p.open o, p.close c, p.prev_close pc from price_daily p join symbol s using(symbol_id)
    where p.source='NSE_BHAV' and p.close > 0 and p.prev_close > 0 order by p.trade_date`).all();
  const days = [], byDay = new Map(), intraDay = new Map();
  for (const r of rows) {
    let m = byDay.get(r.d); if (!m) { m = new Map(); byDay.set(r.d, m); intraDay.set(r.d, new Map()); days.push(r.d); }
    const ret = r.c / r.pc - 1;
    if (Math.abs(ret) < 0.35) m.set(r.sym, ret);           // a >35 % one-day print is a data error / un-adjusted action, not a reaction
    /* open → close of the same session: the part a trader can still catch after the 09:15 gap */
    if (r.o > 0) { const oc = r.c / r.o - 1; if (Math.abs(oc) < 0.35) intraDay.get(r.d).set(r.sym, oc); }
  }
  const avg = (m) => { let s = 0; for (const v of m.values()) s += v; return m.size ? s / m.size : 0; };
  const mkt = days.map((d) => avg(byDay.get(d)));
  const mktOC = days.map((d) => avg(intraDay.get(d)));
  return { days, byDay, mkt, intraDay, mktOC };
}

const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
function tstat(a) {
  if (a.length < 3) return null;
  const m = mean(a), sd = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
  return sd > 0 ? m / (sd / Math.sqrt(a.length)) : null;
}

/** trigger dates for a chain (world dates), with the move */
function triggers(seriesRows, t) {
  const out = [];
  for (let i = 1; i < seriesRows.length; i++) {
    const [d, v] = seriesRows[i], prev = seriesRows[i - 1][1];
    const pct = (v / prev - 1) * 100, abs = v - prev;
    const hit = (t.pctMin != null && pct >= t.pctMin) || (t.pctMax != null && pct <= t.pctMax) || (t.absMin != null && abs >= t.absMin) || (t.absMax != null && abs <= t.absMax);
    if (hit) out.push({ date: d, pct: Math.round(pct * 100) / 100, abs: Math.round(abs * 1000) / 1000 });
  }
  return out;
}

function groupExcess(P, idx, syms, k) {
  // compounded group excess over sessions idx+1 .. idx+k (equal weight, stocks that traded each day)
  let g = 1, m = 1, used = 0;
  for (let j = idx + 1; j <= idx + k; j++) {
    if (j >= P.days.length) return null;
    const day = P.byDay.get(P.days[j]);
    const rs = syms.map((s) => day.get(s)).filter((x) => x !== undefined);
    if (!rs.length) return null;
    used = Math.max(used, rs.length);
    g *= 1 + mean(rs); m *= 1 + P.mkt[j];
  }
  return { ex: g - m, n: used };
}

/** day-1 open → close excess (after the opening gap) */
function openToCloseExcess(P, idx, syms) {
  const j = idx + 1; if (j >= P.days.length || !P.intraDay) return null;
  const day = P.intraDay.get(P.days[j]); const rs = syms.map((s) => day.get(s)).filter((x) => x !== undefined);
  return rs.length ? mean(rs) - P.mktOC[j] : null;
}

function verdict(sign, ins, oos) {
  const s = (x) => (x == null ? 0 : Math.sign(x));
  if (!oos || oos.n < 15) return 'NO EDGE';
  if (s(oos.mean1) === -sign && oos.t1 != null && Math.abs(oos.t1) >= 2) return 'REVERSED';
  if (s(ins && ins.mean1) === sign && s(oos.mean1) === sign) {
    return oos.hit1 >= 55 && oos.t1 != null && Math.abs(oos.t1) >= 2 ? 'WORKS' : 'WEAK';
  }
  return 'NO EDGE';
}

function run({ cfg = JSON.parse(fs.readFileSync(CFG, 'utf8')), prices = null, world = loadWorld } = {}) {
  const P = prices || loadPrices();
  const dayIndex = new Map(P.days.map((d, i) => [d, i]));
  const lastIdxOnOrBefore = (d) => { let lo = 0, hi = P.days.length - 1, a = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (P.days[mid] <= d) { a = mid; lo = mid + 1; } else hi = mid - 1; } return a; };
  const results = [];
  for (const ch of cfg.chains) {
    let trig;
    try {
      if (Array.isArray(ch.trigger.all)) {
        /* a LINKED chain: every leg must fire on the same world date (e.g. crude up AND rupee weak) */
        const legs = ch.trigger.all.map((t) => new Map(triggers(world(t.series), t).map((x) => [x.date, x])));
        trig = [...legs[0].keys()].filter((d) => legs.every((m) => m.has(d))).sort().map((d) => ({ date: d, pct: legs[0].get(d).pct, abs: legs[0].get(d).abs, legs: legs.map((m) => m.get(d).pct) }));
      } else trig = triggers(world(ch.trigger.series), ch.trigger);
    } catch (e) { results.push({ id: ch.id, label: ch.label, error: 'series missing: ' + (ch.trigger.series || ch.trigger.all.map((t) => t.series).join('+')) }); continue; }
    const used = []; let lastIdx = -1e9;
    for (const tr of trig) {
      const i = lastIdxOnOrBefore(tr.date);
      if (i < 0 || i + 5 >= P.days.length) continue;
      if (i - lastIdx < GAP) continue;
      lastIdx = i; used.push({ ...tr, base: P.days[i], idx: i });
    }
    const targets = ch.targets.map(([g, sign]) => {
      const syms = cfg.groups[g] || [];
      const ev = [];
      for (const u of used) {
        const r = {}; let ok = true;
        for (const k of HORIZONS) { const x = groupExcess(P, u.idx, syms, k); if (!x) { ok = false; break; } r['ex' + k] = x.ex; r.n = x.n; }
        if (ok) { r.oc1 = openToCloseExcess(P, u.idx, syms); ev.push({ date: u.date, base: u.base, move: u.pct, ...r }); }
      }
      const half = (list) => {
        if (!list.length) return { n: 0 };
        const o = { n: list.length };
        for (const k of HORIZONS) {
          const a = list.map((e) => e['ex' + k]);
          o['mean' + k] = mean(a); o['t' + k] = tstat(a); o['hit' + k] = Math.round(100 * a.filter((x) => Math.sign(x) === sign).length / a.length);
        }
        const oc = list.map((e) => e.oc1).filter((x) => x != null);
        o.meanOC = mean(oc); o.tOC = tstat(oc); o.gap1 = o.mean1 != null && o.meanOC != null ? o.mean1 - o.meanOC : null;
        return o;
      };
      const ins = half(ev.filter((e) => e.base < OOS_FROM)), oos = half(ev.filter((e) => e.base >= OOS_FROM)), all = half(ev);
      return { group: g, sign, symbols: syms, ins, oos, all, verdict: verdict(sign, ins, oos), recent: ev.slice(-8).map((e) => ({ date: e.date, move: e.move, ex1: e.ex1, ex3: e.ex3 })) };
    });
    results.push({ id: ch.id, label: ch.label, why: ch.why, series: ch.trigger.series || ch.trigger.all.map((t) => t.series).join('+'), linked: Array.isArray(ch.trigger.all), triggers: trig.length, independent: used.length, first: used[0] ? used[0].date : null, last: used.length ? used[used.length - 1].date : null, targets });
  }
  let news = null; try { news = newsStudy(P, cfg); } catch (e) { news = { error: String(e.message || e).slice(0, 200) }; }
  return { news, generatedAt: new Date().toISOString(), oosFrom: OOS_FROM, horizons: HORIZONS, gapSessions: GAP,
    priceDays: { from: P.days[0], to: P.days[P.days.length - 1], n: P.days.length }, method: 'excess vs equal-weight market, next 1/3/5 Indian sessions after the world close', results };
}

/* NEWS: company events (events.db). Anchor: published before 15:30 IST on a session → that session is day 1
   (base = previous close); published after the close / on a holiday → the next session is day 1 (base = last close). */
function newsStudy(P, cfg) {
  const D = require(path.join(ROOT, 'event-db', 'db'));
  const db = D.open(undefined, { readOnly: true });
  const ev = db.prepare(`select e.event_id id, s.nse_symbol sym, e.event_type type, e.verification ver, e.headline h, coalesce(e.first_public_at, e.bot_first_seen_at) at
    from event e join symbol s using(symbol_id) where e.novelty != 'OLD'`).all();
  const idxOf = new Map(P.days.map((d, i) => [d, i]));
  const lastBefore = (d) => { let lo = 0, hi = P.days.length - 1, a = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (P.days[m] < d) { a = m; lo = m + 1; } else hi = m - 1; } return a; };
  const rules = (cfg.news && cfg.news.rules) || [];
  const seen = new Set(), rows = [];
  for (const e of ev) {
    const t = String(e.at || ''); const day = t.slice(0, 10), hm = Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    let base;
    if (idxOf.has(day) && hm < 15 * 60 + 30) base = idxOf.get(day) - 1; else base = idxOf.has(day) ? idxOf.get(day) : lastBefore(day);
    if (base < 0 || base + 5 >= P.days.length) continue;
    const key = e.sym + '|' + base + '|' + e.type; if (seen.has(key)) continue; seen.add(key);   // one row per stock/type/session
    const r = {}; let ok = true;
    for (const k of HORIZONS) { const x = groupExcess(P, base, [e.sym], k); if (!x) { ok = false; break; } r['ex' + k] = x.ex; }
    if (!ok) continue;
    let sign = 0; const H = String(e.h || '').toLowerCase();
    for (const ru of rules) if (ru.type === e.type && (!ru.match || new RegExp(ru.match, 'i').test(H))) { sign = ru.sign; if (ru.match) break; }
    rows.push({ type: e.type, ver: e.ver, sign, ...r });
  }
  // the yardstick for "news is big": an ordinary stock-day |excess move| over the last 260 sessions
  let s = 0, n = 0; for (let i = Math.max(0, P.days.length - 260); i < P.days.length; i++) { for (const v of P.byDay.get(P.days[i]).values()) { s += Math.abs(v - P.mkt[i]); n++; } }
  const normalAbs1 = n ? s / n : null;
  const by = new Map();
  for (const r of rows) { if (!by.has(r.type)) by.set(r.type, []); by.get(r.type).push(r); }
  const types = [...by.entries()].map(([type, list]) => {
    const abs1 = mean(list.map((r) => Math.abs(r.ex1)));
    const signed = list.filter((r) => r.sign !== 0);
    const dir = signed.length ? { n: signed.length, mean1: mean(signed.map((r) => r.ex1 * r.sign)), t1: tstat(signed.map((r) => r.ex1 * r.sign)),
      mean3: mean(signed.map((r) => r.ex3 * r.sign)), mean5: mean(signed.map((r) => r.ex5 * r.sign)), hit1: Math.round(100 * signed.filter((r) => r.ex1 * r.sign > 0).length / signed.length) } : null;
    return { type, n: list.length, primary: list.filter((r) => r.ver === 'PRIMARY_VERIFIED').length, abs1, sizeVsNormal: normalAbs1 ? abs1 / normalAbs1 : null, directional: dir };
  }).sort((a, b) => (b.sizeVsNormal || 0) - (a.sizeVsNormal || 0));
  const days = ev.map((e) => String(e.at).slice(0, 10)).filter((d) => /^\d{4}/.test(d)).sort();
  return { events: rows.length, span: days.length ? { from: days[0], to: days[days.length - 1] } : null, normalAbs1, types };
}

const pct = (x) => (x == null ? '—' : (x * 100).toFixed(2) + '%');
function markdown(R) {
  const L = ['# Impact chains — backtest', '', `Generated ${R.generatedAt}. Prices ${R.priceDays.from} → ${R.priceDays.to} (${R.priceDays.n} sessions). Out-of-sample from ${R.oosFrom}.`, '',
    '| Chain | Target | Claim | Events IS/OOS | OOS 1d excess | OOS hit | OOS t | of which after 09:15 open | OOS 3d | OOS 5d | Verdict |', '|---|---|---|---|---|---|---|---|---|---|---|'];
  for (const c of R.results) {
    if (c.error) { L.push(`| ${c.label} | — | — | — | — | — | — | — | — | — | ${c.error} |`); continue; }
    for (const t of c.targets) {
      L.push(`| ${c.label} | ${t.group} | ${t.sign > 0 ? '▲' : '▼'} | ${t.ins.n}/${t.oos.n} | ${pct(t.oos.mean1)} | ${t.oos.hit1 ?? '—'}% | ${t.oos.t1 == null ? '—' : t.oos.t1.toFixed(1)} | ${pct(t.oos.meanOC)} (t ${t.oos.tOC == null ? '—' : t.oos.tOC.toFixed(1)}) | ${pct(t.oos.mean3)} | ${pct(t.oos.mean5)} | **${t.verdict}** |`);
    }
  }
  if (R.news && R.news.types) {
    L.push('', `## News (company events ${R.news.span ? R.news.span.from + ' → ' + R.news.span.to : ''}, ${R.news.events} stock-events)`, '',
      `Ordinary stock-day |excess move| (last 260 sessions): ${pct(R.news.normalAbs1)}`, '',
      '| Event type | n | 1-day size vs normal | with direction: n | mean in claimed direction 1d | hit | t | 3d | 5d |', '|---|---|---|---|---|---|---|---|---|');
    for (const t of R.news.types) {
      const d = t.directional;
      L.push(`| ${t.type} | ${t.n} | ${t.sizeVsNormal == null ? '—' : t.sizeVsNormal.toFixed(2) + '×'} | ${d ? d.n : '—'} | ${d ? pct(d.mean1) : '—'} | ${d ? d.hit1 + '%' : '—'} | ${d && d.t1 != null ? d.t1.toFixed(1) : '—'} | ${d ? pct(d.mean3) : '—'} | ${d ? pct(d.mean5) : '—'} |`);
    }
  } else if (R.news && R.news.error) L.push('', '## News', '', 'news study failed: ' + R.news.error);
  return L.join('\n') + '\n';
}

if (require.main === module) {
  const t0 = Date.now();
  const R = run();
  const out = path.join(ROOT, 'outputs', 'impact-chains');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(R, null, 1));
  fs.writeFileSync(path.join(out, 'result.md'), markdown(R));
  fs.writeFileSync(path.join(ROOT, 'public', 'impact-chains.json'), JSON.stringify(R));
  const tally = {}; for (const c of R.results) for (const t of c.targets || []) tally[t.verdict] = (tally[t.verdict] || 0) + 1;
  console.log(`impact chains: ${R.results.length} chains, verdicts ${JSON.stringify(tally)}, ${Date.now() - t0} ms`);
  console.log(markdown(R));
}

module.exports = { newsStudy, run, triggers, groupExcess, verdict, tstat, markdown };
