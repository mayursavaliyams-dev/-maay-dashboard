'use strict';
/* tools/e26-forward.js — INFO_ONLY forward test of S3 E26 H1 (owner 2026-11-29 "bane karo"; reports/s3/E26-PREREG.md / RESULT.md).
 * Rule (frozen, unchanged): r5 = index close 09:19 / open 09:15 − 1; UP if ≥ +0.10 %, DOWN if ≤ −0.10 %, else no signal.
 * Hypothetical trade: 09:20 open → 15:15 open on the index, cost 0.02 %. NO ORDERS. 5 indices × 1 Dhan intraday call per run.
 *   node tools/e26-forward.js signal    (run ≥ 09:21 IST on a trading day) → data/e26-forward/<day>.json + ledger row "signal"
 *   node tools/e26-forward.js outcome   (run ≥ 15:16 IST)                  → adds 15:15 result, ledger row "outcome"
 *   node tools/e26-forward.js report    → prints the running forward score (n, PF, win %) per index and pooled
 * Uses the bot's held Dhan token only (never mints). Non-trading day = no 09:15 bar → writes nothing. */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const auth = require(path.join(ROOT, 'dhan-auth'));
const DhanHistory = require(path.join(ROOT, 'dhan-history'));
try { require(path.join(ROOT, 'api-calls.js')).setSource('s1-tools'); } catch (_) { /* counter optional */ }
const DIR = path.join(ROOT, 'data', 'e26-forward'); fs.mkdirSync(DIR, { recursive: true });
const IDX = ['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'];
const COST = 0.02, TH = 0.10;
const today = () => process.env.E26_DAY || new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);   // E26_DAY=YYYY-MM-DD only for a dry test on a past day
const bar = (rows, hhmm) => rows.find((r) => r.time.slice(0, 5) === hhmm) || null;
const ledger = (o) => fs.appendFileSync(path.join(DIR, 'ledger.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...o }) + '\n');

async function fetchDay(h, sym, day) { try { return await h.intraday(sym, { interval: '1', from: day, to: day }); } catch (e) { return { error: e.message }; } }
async function tokenOnce() {
  const held = await auth.current();
  if (!held.ok || !held.token || held.source === 'freshly minted') throw new Error('Dhan token not held (no mint allowed): ' + (held.source || held.step));
  auth.ensureValid = async () => ({ ok: true, token: held.token, source: held.source });
}
async function signal() {
  await tokenOnce(); const day = today(); const h = new DhanHistory({}); h.noUpstoxFallback = true;
  const out = { day, rule: 'E26 H1 (frozen)', infoOnly: true, signals: {} };
  for (const sym of IDX) {
    const rows = await fetchDay(h, sym, day);
    if (!Array.isArray(rows)) { out.signals[sym] = { error: rows.error }; continue; }
    const a = bar(rows, '09:15'), b = bar(rows, '09:19'), e = bar(rows, '09:20');
    if (!a || !b) { out.signals[sym] = { error: 'no 09:15/09:19 bar (holiday or not yet)' }; continue; }
    const r5 = (b.close / a.open - 1) * 100;
    out.signals[sym] = { r5: +r5.toFixed(3), side: r5 >= TH ? 'UP' : r5 <= -TH ? 'DOWN' : 'NONE', entry0920: e ? e.open : null };
  }
  if (!Object.values(out.signals).some((s) => s.r5 !== undefined)) { console.log('no session data — nothing written', JSON.stringify(out.signals)); return; }
  fs.writeFileSync(path.join(DIR, `${day}.json`), JSON.stringify(out, null, 1)); ledger({ kind: 'signal', ...out });
  console.log(JSON.stringify(out.signals));
}
async function outcome() {
  const day = today(); const f = path.join(DIR, `${day}.json`);
  if (!fs.existsSync(f)) { console.log('no signal file for', day); return; }
  await tokenOnce(); const h = new DhanHistory({}); h.noUpstoxFallback = true; const s = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const sym of IDX) {
    const sg = s.signals[sym]; if (!sg || !sg.side || sg.side === 'NONE') continue;
    const rows = await fetchDay(h, sym, day); if (!Array.isArray(rows)) { sg.outcomeError = rows.error; continue; }
    const e = bar(rows, '09:20'), x = bar(rows, '15:15'); if (!e || !x) { sg.outcomeError = 'no 09:20/15:15 bar'; continue; }
    const net = (sg.side === 'UP' ? 1 : -1) * (x.open / e.open - 1) * 100 - COST;
    Object.assign(sg, { entry0920: e.open, exit1515: x.open, netPct: +net.toFixed(3) });
  }
  s.outcomeAt = new Date().toISOString(); fs.writeFileSync(f, JSON.stringify(s, null, 1)); ledger({ kind: 'outcome', day, signals: s.signals });
  console.log(JSON.stringify(s.signals));
}
function report() {
  const nets = {}; for (const f of fs.readdirSync(DIR).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x))) {
    const s = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    for (const [sym, v] of Object.entries(s.signals || {})) if (typeof v.netPct === 'number') (nets[sym] = nets[sym] || []).push(v.netPct);
  }
  const pf = (a) => { const w = a.filter((x) => x > 0).reduce((p, x) => p + x, 0), l = -a.filter((x) => x < 0).reduce((p, x) => p + x, 0); return l > 0 ? +(w / l).toFixed(2) : null; };
  const all = Object.values(nets).flat();
  console.log(JSON.stringify({ days: fs.readdirSync(DIR).filter((x) => /^\d{4}/.test(x)).length, pooled: { n: all.length, pf: pf(all), win: all.length ? +(100 * all.filter((x) => x > 0).length / all.length).toFixed(1) : null },
    perIndex: Object.fromEntries(Object.entries(nets).map(([k, a]) => [k, { n: a.length, pf: pf(a) }])) }, null, 1));
}
const cmd = process.argv[2] || 'report';
Promise.resolve().then(() => ({ signal, outcome, report }[cmd] || report)()).catch((e) => { console.error(e.message); process.exitCode = 1; });
