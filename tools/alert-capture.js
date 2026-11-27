'use strict';
/* tools/alert-capture.js — "when did the BOT tell us, and what could we have made FROM THAT MOMENT?"
 * Owner 27-11-2026: the Stock High Low board shows hindsight (buy at the day low, sell at the high).
 * The owner wants the trade that was possible at the right time: the first live bot alert, the premium
 * at that minute, and the best price after it.
 *
 * Per F&O stock and direction (▲ → CE, ▼ → PE):
 *   alert   = first ENTRY signal of the day from the Scanner Scorecard first-seen ledger
 *             (/api/scorecard/first-seen; after-the-fact rules such as milestone / trailExit / ivCrush excluded)
 *   entry   = first traded print of the contract AT or AFTER the alert minute (Blast Watch minute snapshots,
 *             same print rule as stock-hl.js: day volume must rise)
 *   exitHi  = highest print AFTER the entry (hindsight exit — the best case, not a promise)
 *   x       = exitHi / entry ; lateMin = alert minute − contract's day-low minute
 * For the board's best contract AND for the best contract of that side from the alert.
 * Writes public/alert-capture.json (gitignored) for /stock-hl.html. READ ONLY: no broker call, no order.
 *
 *   node tools/alert-capture.js [YYYY-MM-DD]          one build
 *   node tools/alert-capture.js --loop                every 3 min, Mon-Fri 09:16-15:40 IST
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const http = require('http');

const ROOT = path.join(__dirname, '..');
const IST = 330 * 60e3;
const OUT = path.join(ROOT, 'public', 'alert-capture.json');
const NOT_ENTRY = /milestone|trailExit|ivCrush/i;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const ymd = (t) => new Date(t + IST).toISOString().slice(0, 10);
const hm = (m) => (isNum(m) ? String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') : null);
const minOf = (s) => { const x = /^(\d\d):(\d\d)/.exec(String(s || '')); return x ? +x[1] * 60 + +x[2] : null; };

/** contract print series from the Blast Watch minute file: key → [{m,t,p}] (prints only) + stock spot series */
function readSeries(file) {
  const text = zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');
  let keys = null; const prevV = new Map(); const ser = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue; let x; try { x = JSON.parse(line); } catch (_) { continue; }
    if (Array.isArray(x.keys)) { keys = x.keys; continue; }
    if (!keys || !Array.isArray(x.p) || !isNum(x.m)) continue;
    const V = Array.isArray(x.v) ? x.v : null;
    for (let j = 0; j < keys.length; j++) {
      const k = keys[j], p = x.p[j], v = V ? V[j] : null;
      if (!isNum(v)) continue;
      const pv = prevV.has(k) ? prevV.get(k) : null; prevV.set(k, v);
      if (!(isNum(p) && p > 0) || !(pv === null ? v > 0 : v > pv)) continue;
      let s = ser.get(k); if (!s) { s = []; ser.set(k, s); }
      const last = s[s.length - 1]; if (last && isNum(x.t) && x.t <= last.t) continue;
      s.push({ m: x.m, t: x.t, p });
    }
  }
  return ser;
}

/** from the alert minute: entry = first print at/after, exitHi = max print after entry */
function fromAlert(s, alertM) {
  if (!s || !s.length || !isNum(alertM)) return null;
  const i = s.findIndex((q) => q.m >= alertM); if (i < 0) return null;
  const e = s[i]; let hi = null;
  for (let j = i + 1; j < s.length; j++) if (!hi || s[j].p > hi.p) hi = s[j];
  let lo = s[0]; for (const q of s) if (q.p < lo.p) lo = q;
  const last = s[s.length - 1];
  return { entry: e.p, entryHm: hm(e.m), entryM: e.m, exitHi: hi ? hi.p : null, exitHm: hi ? hm(hi.m) : null,
    x: hi ? Math.round((hi.p / e.p) * 100) / 100 : null, ltp: last.p, ltpX: Math.round((last.p / e.p) * 100) / 100,
    dayLow: lo.p, dayLowHm: hm(lo.m), lateMin: alertM - lo.m, aboveLowPct: Math.round(((e.p - lo.p) / lo.p) * 1000) / 10 };
}

/** first entry alert per symbol and direction from scorecard first-seen rows */
function firstAlerts(rows) {
  const out = new Map();
  for (const r of rows || []) {
    if (!r || !r.symbol || !(r.dir === 1 || r.dir === -1) || NOT_ENTRY.test(String(r.source))) continue;
    const m = minOf(r.hm); if (m === null) continue;
    const k = r.symbol + '|' + r.dir; const o = out.get(k);
    if (!o || m < o.m) out.set(k, { m, hm: hm(m), source: r.source, key: r.key || null });
  }
  return out;
}

function build({ day, firstSeen, series, stockHl }) {
  const alerts = firstAlerts(firstSeen);
  const byStock = new Map();
  for (const [k, s] of series) {
    const [sym, type, strike, expiry] = k.split('|'); if (!type || (type !== 'CE' && type !== 'PE')) continue;
    let l = byStock.get(sym); if (!l) { l = []; byStock.set(sym, l); } l.push({ key: k, type, strike: Number(strike), expiry, s });
  }
  const bestOf = new Map(); for (const st of (stockHl && stockHl.stocks) || []) if (st.best) bestOf.set(st.sym, st.best);
  const rows = [];
  for (const [sym, legs] of byStock) {
    const out = { sym };
    for (const dir of [1, -1]) {
      const a = alerts.get(sym + '|' + dir); const side = dir === 1 ? 'CE' : 'PE'; const tag = side;
      if (!a) { out[tag] = null; continue; }
      let top = null;
      for (const l of legs) { if (l.type !== side) continue; const f = fromAlert(l.s, a.m); if (f && f.x !== null && f.entry >= 1 && (!top || f.x > top.x)) top = { strike: l.strike, expiry: l.expiry, ...f }; }
      const b = bestOf.get(sym); let board = null;
      if (b && b.type === side) { const l = legs.find((q) => q.type === side && q.strike === b.strike); if (l) { const f = fromAlert(l.s, a.m); if (f) board = { strike: b.strike, ...f }; } }
      out[tag] = { alertHm: a.hm, source: a.source, board, top };
    }
    rows.push(out);
  }
  rows.sort((x, y) => x.sym.localeCompare(y.sym));
  return { ok: true, day, builtAt: new Date().toISOString(), infoOnly: true,
    label: 'ALERT → HIGH · entry = first print at/after the first bot alert · exit = best later print (hindsight best case)',
    notExcluded: 'milestone / trailExit / ivCrush are not entry alerts', rows };
}

function getJson(url) {
  return new Promise((res, rej) => { http.get(url, { timeout: 60e3 }, (r) => { let s = ''; r.on('data', (d) => (s += d)); r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } }); }).on('error', rej).on('timeout', function () { this.destroy(new Error('timeout')); }); });
}

async function run(day) {
  day = day || ymd(Date.now());
  const { dataPath } = require(path.join(ROOT, 'data-paths.js'));
  const file = path.join(dataPath('blast-watch', 'BLAST_WATCH_DIR'), 'min', day + '.jsonl.gz');
  const fsj = await getJson('http://127.0.0.1:3000/api/scorecard/first-seen?day=' + day);
  const hl = await getJson('http://127.0.0.1:3000/api/stock-hl?view=stocks&day=' + day).catch(() => null);
  const snap = build({ day, firstSeen: fsj.rows, series: readSeries(file), stockHl: hl });
  const tmp = OUT + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(snap)); fs.renameSync(tmp, OUT);
  return { day, rows: snap.rows.length, withAlert: snap.rows.filter((r) => r.CE || r.PE).length };
}

module.exports = { readSeries, fromAlert, firstAlerts, build, minOf };

if (require.main === module) {
  const a = process.argv[2];
  if (a === '--loop') {
    (async () => {
      for (;;) {
        const t = Date.now(); const m = Math.floor(((t + IST) % 864e5) / 6e4); const wd = new Date(t + IST).getUTCDay();
        if (wd >= 1 && wd <= 5 && m >= 9 * 60 + 16 && m <= 15 * 60 + 40) { try { console.log(new Date().toISOString(), JSON.stringify(await run())); } catch (e) { console.log('error', e.message); } }
        else if (m > 15 * 60 + 40) break;
        await new Promise((r) => setTimeout(r, 180e3));
      }
    })();
  } else run(a).then((s) => console.log(JSON.stringify(s))).catch((e) => { console.error(e.message); process.exit(1); });
}
