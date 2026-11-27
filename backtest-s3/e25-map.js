#!/usr/bin/env node
'use strict';
/* E25 step 1 (PREREG reports/s3/E25-PREREG.md): contract -> tick key map per day from data/subscriptions/<day>-plan.jsonl, and
   coverage of the 2940 alerts (milestone / cand2x / cand5x) — how many alerts can be measured. Coverage only, NO outcome metric.
   Offline, 0 Dhan.  node backtest-s3/e25-map.js [--out data-s3/e25/coverage.json] */
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), RULES = new Set(['milestone', 'cand2x', 'cand5x']);
const ckey = (c) => c && [c.sym, c.type, Number(c.strike), c.expiry].join('|');

// lines: array of plan JSON strings -> Map(contractKey -> tickKey | 'CONFLICT')
function buildMap(lines) {
  const m = new Map();
  for (const l of lines) {
    let j; try { j = JSON.parse(l); } catch (e) { continue; }
    for (const r of (j && Array.isArray(j.rows) ? j.rows : [])) {
      if (!r || !r.key || !r.sym) continue; const k = ckey(r), prev = m.get(k);
      if (prev === undefined) m.set(k, r.key); else if (prev !== r.key) m.set(k, 'CONFLICT');
    }
  }
  return m;
}
const ruleOf = (a) => (a.rule === 'milestone' ? 'milestone-' + ((String(a.title || '').match(/^([\d.]+)X/) || [])[1] || '?') : a.rule);
// alerts: parsed alert objects of one day; map from buildMap (or null when no plan); hasTicks: tick folder exists
function coverDay(alerts, map, hasTicks) {
  const out = {};
  for (const a of alerts) {
    if (!a || !RULES.has(a.rule)) continue; const r = ruleOf(a), o = (out[r] = out[r] || { n: 0, mappable: 0, noTicks: 0, noPlan: 0, unmapped: 0, conflict: 0, noPrice: 0 });
    o.n++; const p = typeof a.price === 'number' ? a.price : a.fields && a.fields.premium;
    if (!(typeof p === 'number' && p > 0)) { o.noPrice++; continue; }
    if (!hasTicks) { o.noTicks++; continue; }
    if (!map) { o.noPlan++; continue; }
    const k = map.get(ckey(a.contract)); if (k === undefined) o.unmapped++; else if (k === 'CONFLICT') o.conflict++; else o.mappable++;
  }
  return out;
}
function main() {
  const a = process.argv.slice(2), i = a.indexOf('--out'), outF = path.resolve(ROOT, i >= 0 ? a[i + 1] : 'data-s3/e25/coverage.json');
  const AD = path.join(ROOT, 'data', 'alerts-engine'), tot = {}, byDay = {};
  for (const f of fs.readdirSync(AD).filter((x) => /^alerts-\d{4}-\d\d-\d\d\.jsonl$/.test(x)).sort()) {
    const day = f.slice(7, 17), alerts = fs.readFileSync(path.join(AD, f), 'utf8').split('\n').map((l) => { try { return JSON.parse(l); } catch (e) { return null; } });
    const pf = path.join(ROOT, 'data', 'subscriptions', day + '-plan.jsonl'), map = fs.existsSync(pf) ? buildMap(fs.readFileSync(pf, 'utf8').split('\n')) : null;
    const c = coverDay(alerts, map, fs.existsSync(path.join(ROOT, 'data', 'ticks', day))); byDay[day] = c;
    for (const [r, o] of Object.entries(c)) { const t = (tot[r] = tot[r] || {}); for (const [k, v] of Object.entries(o)) t[k] = (t[k] || 0) + v; }
  }
  fs.mkdirSync(path.dirname(outF), { recursive: true }); fs.writeFileSync(outF, JSON.stringify({ generatedAt: new Date().toISOString(), note: 'coverage only, no outcome', total: tot, byDay }, null, 1));
  for (const [r, o] of Object.entries(tot).sort()) console.log(r, JSON.stringify(o));
}
if (require.main === module) { try { main(); } catch (e) { console.error(e.stack); process.exitCode = 1; } }
module.exports = { buildMap, coverDay, ruleOf, ckey };
