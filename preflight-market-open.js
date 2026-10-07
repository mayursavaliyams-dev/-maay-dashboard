'use strict';
/**
 * preflight-market-open — the first-half-hour check. Run at ~09:20 IST:
 *
 *     node preflight-market-open.js            (npm run preflight:open)
 *
 * It answers, from the RUNNING bot and today's files, the questions that were
 * left UNKNOWN on 2026-09-14 (docs/142, docs/145, docs/147):
 *
 *   1. Is the process running the current code?        (/api/fo-monitor/sources exists)
 *   2. Has ANY option high/low been confirmed against an exchange candle today?
 *   3. Does Upstox serve TODAY's option candles during market hours?
 *   4. Are there inverted high/low legs today?
 *   5. Are there invented-chain events in today's candles?
 *   6. How many capture slots have been hit since the open?
 *   7. Which primary sources have answered in this process?
 *
 * Every line is one of PASS / FAIL / UNEVALUABLE with the number behind it.
 * UNEVALUABLE is never counted as PASS. Exit code 1 on any FAIL, 2 if the
 * process could not be reached at all.
 */
const fs = require('fs');
const path = require('path');
require('dotenv').config();

const PORT = process.env.PORT || 3000;
const BASE = `http://127.0.0.1:${PORT}`;
const istNow = new Date(Date.now() + 5.5 * 3600e3);
const today = istNow.toISOString().slice(0, 10);
const mins = istNow.getUTCHours() * 60 + istNow.getUTCMinutes();
const out = [];
let fails = 0;
const line = (status, what, detail) => { out.push(`${status.padEnd(12)} ${what}${detail ? ' — ' + detail : ''}`); if (status === 'FAIL') fails++; };

async function getJson(p, ms = 15000) {
  const r = await fetch(BASE + p, { signal: AbortSignal.timeout(ms) });
  const txt = await r.text();
  try { return { status: r.status, json: JSON.parse(txt) }; } catch (_) { return { status: r.status, json: null, html: txt.slice(0, 60) }; }
}

(async () => {
  console.log(`\n  market-open preflight — ${today} ${String(istNow.getUTCHours()).padStart(2, '0')}:${String(istNow.getUTCMinutes()).padStart(2, '0')} IST\n`);
  const inSession = mins >= 9 * 60 + 15 && mins < 15 * 60 + 30;
  if (!inSession) line('UNEVALUABLE', 'market session', 'outside 09:15–15:30 IST; candle and reconcile checks cannot be judged now');

  /* 1. process + code */
  let src = null;
  try {
    src = await getJson('/api/fo-monitor/sources');
    if (src.status === 200 && src.json && src.json.sources) line('PASS', 'process runs current code', '/api/fo-monitor/sources answers');
    else { line('FAIL', 'process runs current code', `/api/fo-monitor/sources → HTTP ${src.status}${src.html ? ' (HTML)' : ''}: the bot has not been restarted since the route was added`); src = null; }
  } catch (e) { console.log(`  could not reach ${BASE}: ${e.message}\n`); process.exit(2); }

  /* 2. reconcile */
  if (src) {
    const h = src.json.hlReconcile || {};
    if (!inSession) line('UNEVALUABLE', 'exchange-candle reconcile today', `ok ${h.ok || 0} / failed ${h.failed || 0} — before the open nothing can have reconciled`);
    else if ((h.ok || 0) > 0) line('PASS', 'exchange-candle reconcile today', `ok ${h.ok}, failed ${h.failed}, first at ${h.firstOkAt}`);
    /* "No attempt yet" is not "failing". The reconcile runs per strike on demand,
       and the counter lives in memory: at 11:21 a second restart reset it to 0/0
       and this line called that a FAIL. Only ok 0 WITH failures is a failure. */
    else if ((h.failed || 0) > 0) line('FAIL', 'exchange-candle reconcile today', `ok 0, failed ${h.failed} — 10,220 attempts had 0 successes before 2026-09-14; the shim fix is either not running or wrong`);
    else line('UNEVALUABLE', 'exchange-candle reconcile today', 'no reconcile attempted in this process yet — open one strike (/api/option-strike-history) to trigger it');
  }

  /* 3. today's candles from Upstox, one leg */
  try {
    const m = require('./upstox-connector.js'); const U = m.UpstoxConnector || m;
    const c = new U({});
    if (!(await c.connect())) line('UNEVALUABLE', "today's option candles", 'Upstox not connected');
    else {
      const ch = await c.getNiftyOptionChain(null);
      const leg = ch.strikes.find((x) => x.ce && x.ce.securityId && x.ce.oi > 0) || ch.strikes[0];
      const r = await c.client._post('/v2/charts/intraday', { securityId: leg.ce.securityId, exchangeSegment: 'NSE_FNO', instrument: 'OPTIDX', interval: '1', fromDate: `${today} 09:14:00`, toDate: `${today} 15:30:00` });
      const n = r.timestamp.length;
      if (!inSession) line('UNEVALUABLE', "today's option candles", `${n} for ${leg.ce.securityId} — outside the session`);
      else if (n > 0) line('PASS', "today's option candles", `${n} one-minute candles for ${leg.ce.securityId}`);
      else line('FAIL', "today's option candles", `0 for ${leg.ce.securityId} inside the session — the intraday endpoint does not serve options today; past days are verified, today is not`);
    }
  } catch (e) { line('UNEVALUABLE', "today's option candles", e.message); }

  /* 4. inversions today */
  try {
    const f = path.join(__dirname, 'data', 'opthl', `${today}.json`);
    if (!fs.existsSync(f)) line('UNEVALUABLE', 'inverted high/low today', 'no opthl file yet');
    else {
      const j = require('./safe-write').readJsonSync(f, {}); let n = 0, legs = 0;
      for (const inst of Object.values(j.strikes || {})) for (const r of Object.values(inst)) { legs++; if (r.high != null && r.low != null && r.high < r.low) n++; }
      line(n ? 'FAIL' : 'PASS', 'inverted high/low today', `${n} of ${legs} legs`);
    }
  } catch (e) { line('UNEVALUABLE', 'inverted high/low today', e.message); }

  /* 5. invented-chain events today */
  try {
    const f = path.join(__dirname, 'data', 'opt-candles', `${today}.json`);
    if (!fs.existsSync(f)) line('UNEVALUABLE', 'invented-chain events today', 'no candle file yet');
    else {
      const { feedSpikes } = require('./spike-filter');
      const s = require('./safe-write').readJsonSync(f, {}).series || {};
      const feed = feedSpikes(s);
      const minutes = new Set([...feed].map((k) => k.split('|')[3]));
      line(minutes.size ? 'FAIL' : 'PASS', 'invented-chain events today', `${minutes.size} event minute(s), ${feed.size} bars`);
    }
  } catch (e) { line('UNEVALUABLE', 'invented-chain events today', e.message); }

  /* 6. capture since the open */
  try {
    const f = path.join(__dirname, 'data', 'capture-coverage', `${today}.json`);
    if (!fs.existsSync(f)) line(inSession ? 'FAIL' : 'UNEVALUABLE', 'capture since the open', 'no coverage file for today');
    else {
      const j = require('./safe-write').readJsonSync(f, {}); const m = j.minutes || {};
      /* 'unchanged' is an ATTENDED slot: the recorder looked and nothing had moved.
         Measured 2026-09-15 11:05: 38 unchanged, 3 captured, 1 error — reading only
         'captured' called a healthy morning "3 of 42". */
      const vals = Object.values(m);
      const slots = vals.length, cap = vals.filter((x) => x.outcome === 'captured').length,
            unch = vals.filter((x) => x.outcome === 'unchanged').length, hit = cap + unch;
      const expected = inSession ? Math.max(1, Math.floor((mins - (9 * 60 + 15)) / 5)) : null;
      /* Outside the session the recorder still attempts slots (35 by 02:55 on
         2026-09-15, 1 captured) and that says nothing about the open. */
      if (!inSession) line('UNEVALUABLE', 'capture since the open', `${hit} captured of ${slots} attempted, outside the session`);
      else line(hit > 0 ? 'PASS' : 'FAIL', 'capture since the open', `${hit} attended of ${slots} attempted (${cap} captured, ${unch} unchanged, ${slots - hit} error), ~${expected} five-minute slots have elapsed`);
    }
  } catch (e) { line('UNEVALUABLE', 'capture since the open', e.message); }

  /* 7. sources */
  if (src) {
    const s = src.json.sources || {};
    const w = Object.entries(s).filter(([, v]) => v && v.works).map(([k]) => k);
    const nc = Object.entries(s).filter(([, v]) => v && v.note && /never called/.test(v.note)).map(([k]) => k);
    line(w.length ? 'PASS' : 'UNEVALUABLE', 'primary sources answered in this process', `${w.length} working: ${w.join(', ') || '-'}${nc.length ? `; never called: ${nc.join(', ')}` : ''}`);
  }

  console.log(out.map((l) => '  ' + l).join('\n'));
  console.log(`\n  ${fails} FAIL · ${out.filter((l) => l.startsWith('UNEVALUABLE')).length} UNEVALUABLE (not counted as pass)\n`);
  process.exit(fails ? 1 : 0);
})();
