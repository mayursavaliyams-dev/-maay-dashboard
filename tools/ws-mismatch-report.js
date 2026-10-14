#!/usr/bin/env node
'use strict';
/**
 * tools/ws-mismatch-report.js — step A of the WS switch plan (docs/258): what the WS-vs-official mismatches really are.
 *
 *   node tools/ws-mismatch-report.js --day 2026-10-13            → reports/ws-mismatch-<day>.{json,md}
 *   node tools/ws-mismatch-report.js --day 2026-10-13 --line     → only the one-line summary (the 17:00 report uses it)
 *
 * Read-only. Reads data/ema-scanner/ws-bars/<day>-{reconcile.jsonl, late-ticks.jsonl, 1m.jsonl.gz}; no broker call.
 *
 * Every MISMATCH row of the reconcile log gets ONE class, first match wins:
 *   REAL_MISS        WS has no bar, the exchange has a minute WITH volume          (WS lost a real trade)
 *   ZERO_VOL_FILL    WS has no bar, the exchange minute has volume 0               (vendor carry-forward, not a trade)
 *   WS_EXTRA         WS has a bar, the exchange has no minute
 *   LATE_TICK        a tick for this contract+minute arrived after the seal (late-ticks log)
 *   CLOSE            close differs (the field every EMA / cross reads)
 *   OPEN_ONLY        only the open differs
 *   HIGH_LOW         high and/or low differ (open may too), close equal
 *   VOLUME_ONLY      only the volume differs
 * Rates are per timeframe against the WS FINAL bars of the contracts the log covers (a key with zero logged rows is not
 * counted — the reconcile log keeps MISMATCH rows only, so the compared-bar total is not on disk; the denominator says so).
 * Gate B (docs/258): close mismatch ≤ 0.5 % AND real miss ≤ 0.5 % on tf 1 options and tf 5 stocks.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');

const ROOT = path.join(__dirname, '..');
const DIR = process.env.WS_BARS_DIR || path.join(ROOT, 'data', 'ema-scanner', 'ws-bars');
const OUT = path.join(ROOT, 'reports');
const GATE_PCT = 0.5;
const CLASSES = ['REAL_MISS', 'ZERO_VOL_FILL', 'WS_EXTRA', 'LATE_TICK', 'CLOSE', 'OPEN_ONLY', 'HIGH_LOW', 'VOLUME_ONLY'];

const base = (k) => String(k).split('|').slice(0, 3).join('|');          // index keys in the log carry no expiry

function classify(r, late) {
  const f = r.fields || [];
  if (f.includes('traded')) {
    if (!r.ws && r.official) return Number(r.official.v) > 0 ? 'REAL_MISS' : 'ZERO_VOL_FILL';
    return 'WS_EXTRA';
  }
  if (r.kind === 'OPTION' && late && late.has(`${base(r.key)}@${r.t}`)) return 'LATE_TICK';
  if (f.includes('c')) return 'CLOSE';
  if (f.length === 1 && f[0] === 'o') return 'OPEN_ONLY';
  if (f.includes('h') || f.includes('l') || f.includes('o')) return 'HIGH_LOW';
  return 'VOLUME_ONLY';
}

async function lines(file, fn) {
  if (!fs.existsSync(file)) return false;
  const input = file.endsWith('.gz') ? fs.createReadStream(file).pipe(zlib.createGunzip()) : fs.createReadStream(file);
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const l of rl) { if (!l.trim()) continue; let j; try { j = JSON.parse(l); } catch (e) { continue; } fn(j); }
  return true;
}

/** late ticks → set of "SYM|TYPE|STRIKE@<minute start ms>" (tf 1) and the same at the 5-min slot (tf 5) */
async function lateSet(day) {
  const s = new Set();
  await lines(path.join(DIR, `${day}-late-ticks.jsonl`), (j) => {
    if (!j.key || !isFinite(j.exchTs)) return;
    const m1 = Math.floor(j.exchTs / 60e3) * 60e3, m5 = Math.floor(j.exchTs / 300e3) * 300e3;
    s.add(`${base(j.key)}@${m1}`); s.add(`${base(j.key)}@${m5}`);
  });
  return s;
}

/** WS FINAL option bars per base key: tf 1 = minutes, tf 5 = distinct 5-min slots with ≥ 1 traded minute */
async function wsBars(day) {
  const m1 = new Map(), m5 = new Map();
  const ok = await lines(path.join(DIR, `${day}-1m.jsonl.gz`), (j) => {
    const slot5 = Math.floor(j.t / 300e3) * 300e3;
    for (const k of Object.keys(j.bars || {})) {
      const b = base(k);
      m1.set(b, (m1.get(b) || 0) + 1);
      let s = m5.get(b); if (!s) { s = new Set(); m5.set(b, s); } s.add(slot5);
    }
  });
  return ok ? { m1, m5 } : null;
}

async function build(day) {
  const recFile = path.join(DIR, `${day}-reconcile.jsonl`);
  if (!fs.existsSync(recFile)) return { ok: false, day, why: `no reconcile log ${path.relative(ROOT, recFile)}` };
  const late = await lateSet(day);
  const ws = await wsBars(day);
  const groups = {};                                            // "OPTION tf1" → { rows, classes, keys:Set, src }
  await lines(recFile, (r) => {
    if (r.status !== 'MISMATCH') return;
    const g = `${r.kind} tf${r.tf}`;
    const G = groups[g] || (groups[g] = { rows: 0, closeRows: 0, classes: Object.fromEntries(CLASSES.map((c) => [c, 0])), keys: new Set(), bySrc: {} });
    const c = classify(r, late);
    G.rows++; G.classes[c]++; if ((r.fields || []).includes('c')) G.closeRows++; G.keys.add(r.kind === 'OPTION' ? base(r.key) : r.key);
    if (r.src) { const s = G.bySrc[r.src] || (G.bySrc[r.src] = Object.fromEntries(CLASSES.map((x) => [x, 0]))); s[c]++; }
  });
  const out = { ok: true, day, generatedAt: new Date().toISOString(), gatePct: GATE_PCT, lateTickKeys: late.size, groups: {} };
  for (const [g, G] of Object.entries(groups)) {
    let denom = null, denomWhy;
    if (g.startsWith('OPTION') && ws) {
      const tf5 = g.endsWith('tf5');
      denom = 0; for (const k of G.keys) denom += tf5 ? (ws.m5.get(k)?.size || 0) : (ws.m1.get(k) || 0);
      denomWhy = `WS FINAL ${tf5 ? '5-min slots' : '1-min bars'} of the ${G.keys.size} contracts with ≥ 1 logged row`;
    } else if (g.startsWith('STOCK') || g.startsWith('INDEX')) {
      denom = G.keys.size * 75; denomWhy = `${G.keys.size} symbols × 75 five-minute slots (09:15–15:30)`;
    }
    const pct = (n) => (denom ? +((n / denom) * 100).toFixed(2) : null);
    out.groups[g] = {
      mismatchRows: G.rows, closeRows: G.closeRows, contracts: G.keys.size, denominator: denom, denominatorIs: denomWhy,
      classes: G.classes, pct: Object.fromEntries(CLASSES.map((c) => [c, pct(G.classes[c])])), bySrc: G.bySrc,
    };
  }
  const gate = (g) => {
    const x = out.groups[g]; if (!x || x.denominator === null) return { group: g, verdict: 'UNKNOWN' };
    // close: every row whose close differs (a LATE_TICK row counts only when its close differs); miss: share of the
    // minutes that really traded (WS FINAL + REAL_MISS)
    const close = (x.closeRows / x.denominator) * 100;
    const miss = +((x.classes.REAL_MISS / (x.denominator + x.classes.REAL_MISS)) * 100).toFixed(2);
    return { group: g, closeMismatchPct: +close.toFixed(2), realMissPct: miss, closeMatchPct: +(100 - close).toFixed(2),
      verdict: close <= GATE_PCT && miss <= GATE_PCT ? 'PASS' : 'FAIL' };
  };
  out.gateB = [gate('OPTION tf1'), gate('STOCK tf5')];
  out.gateBVerdict = out.gateB.every((x) => x.verdict === 'PASS') ? 'PASS' : out.gateB.some((x) => x.verdict === 'UNKNOWN') ? 'UNKNOWN' : 'FAIL';
  out.line = `WS vs official ${day}: gate B ${out.gateBVerdict} — ` + out.gateB.map((x) => x.verdict === 'UNKNOWN' ? `${x.group} n/a`
    : `${x.group} close-miss ${x.closeMismatchPct}% real-miss ${x.realMissPct}%`).join(' · ') + ` (limit ${GATE_PCT}% each)`;
  return out;
}

function markdown(r) {
  const L = [`# WS vs official bars — ${r.day}`, '', `Generated ${r.generatedAt} by tools/ws-mismatch-report.js (read-only).`, '', `**${r.line}**`, ''];
  for (const [g, x] of Object.entries(r.groups)) {
    L.push(`## ${g}`, '', `Mismatch rows ${x.mismatchRows} · contracts ${x.contracts} · denominator ${x.denominator ?? '—'} (${x.denominatorIs || 'unknown'})`, '',
      '| Class | Rows | % of denominator |', '|---|---:|---:|');
    for (const c of CLASSES) L.push(`| ${c} | ${x.classes[c]} | ${x.pct[c] ?? '—'} |`);
    L.push('');
  }
  L.push('Classes: REAL_MISS = WS lost a minute that traded; ZERO_VOL_FILL = vendor minute with volume 0 (not a trade);',
    'LATE_TICK = tick arrived after the seal; CLOSE = close differs; OPEN_ONLY / HIGH_LOW / VOLUME_ONLY = the close is equal.', '');
  return L.join('\n');
}

async function main() {
  const a = process.argv.slice(2);
  const i = a.indexOf('--day');
  const day = i >= 0 ? a[i + 1] : new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) { console.error('usage: --day YYYY-MM-DD'); process.exit(2); }
  const r = await build(day);
  if (!r.ok) { console.log(`WS vs official ${day}: n/a — ${r.why}`); process.exit(3); }
  if (a.includes('--line')) { console.log(r.line); return; }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `ws-mismatch-${day}.json`), JSON.stringify(r, null, 2));
  fs.writeFileSync(path.join(OUT, `ws-mismatch-${day}.md`), markdown(r));
  console.log(markdown(r));
}

if (require.main === module) main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
module.exports = { classify, build, CLASSES };
