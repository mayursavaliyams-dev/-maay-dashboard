'use strict';
/**
 * alert-timeliness — are the 2940 alerts on time? (docs/ALERT-2940-TIMING-RESEARCH-2026-11-26.md, step 4)
 *
 * report({ dir, day }) reads data/alerts-engine/alerts-<day>.jsonl (+ tick-milestones-<day>.jsonl, the shadow tick
 * events) and returns, per rule:
 *   n / sent / withContract · eventDelay {n,p50,p90,max} = alert at − the record's eventAt (fields added 26-11)
 *   tickDelay {n,p50,p90,max} (milestone) = alert at − the first TICK that reached k × the tick day-low (shadow)
 *   wsShare = share of contract alerts whose decision used WebSocket trades (bars 'ws-trades')
 * plus shadow.unalerted = tick events with no alert for that contract + level (moves the minute engine never sent).
 * Older days have no eventAt / no shadow file: those numbers are null with n 0 — never estimated.
 */
const fs = require('fs');
const path = require('path');
const TM = require('./tick-milestones');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function stats(xs) {
  const v = xs.filter(isNum).sort((a, b) => a - b);
  if (!v.length) return { n: 0, p50: null, p90: null, max: null };
  const q = (p) => v[Math.min(v.length - 1, Math.floor(v.length * p))];
  return { n: v.length, p50: Math.round(q(0.5)), p90: Math.round(q(0.9)), max: Math.round(v[v.length - 1]) };
}

function readAlerts(dir, day) {
  let text = '';
  try { text = fs.readFileSync(path.join(dir, `alerts-${day}.jsonl`), 'utf8'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
  const out = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    let a = null; try { a = JSON.parse(line); } catch (e) { a = null; }   // a torn line is skipped, counted below
    if (a && typeof a.rule === 'string' && isNum(a.at)) out.push(a);
  }
  return out;
}

const ckey = (c) => (c ? `${c.sym}|${c.type}|${Number(c.strike)}|${c.expiry}` : null);
const levelOf = (a) => (isNum(a.levelX) ? a.levelX : (() => { const m = /([\d.]+)X from day low/.exec(String(a.title || '')); return m ? Number(m[1]) : null; })());

function report({ dir, day, shadowDir = null }) {
  const alerts = readAlerts(dir, day);
  if (!alerts) return { ok: false, day, error: 'NO_ALERT_LOG', reason: `no alerts-${day}.jsonl` };
  const shadow = TM.readEvents(shadowDir || dir, day);
  const sh = new Map(shadow.map((e) => [`${e.key}|${e.level}`, e]));
  const matched = new Set();
  const by = new Map();
  for (const a of alerts) {
    let r = by.get(a.rule);
    if (!r) { r = { rule: a.rule, n: 0, sent: 0, withContract: 0, ws: 0, ev: [], tick: [] }; by.set(a.rule, r); }
    r.n++;
    if (Array.isArray(a.delivered) && a.delivered.length) r.sent++;
    if (a.contract) { r.withContract++; if (a.bars === 'ws-trades') r.ws++; }
    if (isNum(a.eventAt)) r.ev.push((a.at - a.eventAt) / 1000);
    if (a.rule === 'milestone' && a.contract) {
      const k = `${ckey(a.contract)}|${levelOf(a)}`, e = sh.get(k);
      if (e && e.tickAt <= a.at) { r.tick.push((a.at - e.tickAt) / 1000); matched.add(k); }
    }
  }
  const rules = [...by.values()].map((r) => ({ rule: r.rule, n: r.n, sent: r.sent, withContract: r.withContract,
    wsShare: r.withContract ? Math.round((r.ws / r.withContract) * 1000) / 10 : null, eventDelay: stats(r.ev), tickDelay: stats(r.tick) }))
    .sort((a, b) => b.n - a.n);
  return { ok: true, day, alerts: alerts.length, rules,
    shadow: { events: shadow.length, matchedToAlert: matched.size, unalerted: shadow.length - matched.size, partialDay: shadow.some((e) => e.partialDay) },
    note: 'delay = alert time − when the condition became true; tick = first tick at k × the tick day-low (shadow, sends nothing). INFO_ONLY.' };
}

module.exports = { report, stats, readAlerts };
