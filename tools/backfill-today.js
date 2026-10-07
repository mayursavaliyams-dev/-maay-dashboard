#!/usr/bin/env node
/**
 * backfill-today.js — rebuild TODAY's index-option record after a session the bot missed.
 *
 * Owner, 2026-10-07: "AJE PC CLOSE HATU BOT NE LIVE DATA MALYO NAI TO AJNO DATA UPDATES
 * KARVO" — the PC was off all session, the bot came up at 18:58, so today has no
 * option candles and almost no high/low map.
 *
 *   node tools/backfill-today.js            report what would be done, write nothing
 *   node tools/backfill-today.js --write    do it
 *
 * WHAT IT REBUILDS, AND WHO WRITES EACH FILE
 *
 *   data/opt-candles/<today>.json   one-minute premium bars for every index-option leg
 *                                   that TRADED today. Written HERE. The running server
 *                                   cannot clobber it: _persistOptCandles writes only
 *                                   when its in-memory day holds bars, and a process
 *                                   started after the close holds none. A later restart
 *                                   today reads this file back (_restoreOptCandles).
 *
 *   data/opthl/<today>.json         the session high/low map. NOT written here. The
 *                                   server rewrites that file from memory every 60 s, so
 *                                   a file written from outside would be overwritten
 *                                   within a minute by the server's own nearly empty
 *                                   copy — measured: it held 2 legs at 19:41. Instead
 *                                   this asks the server's own /api/option-strike-history
 *                                   for each traded strike, which runs the server's
 *                                   _backfillOptHLFromBroker and lets the server persist
 *                                   the result. One writer, the same code as always.
 *
 * WHICH LEGS
 *
 *   The post-close option chain from the same connector the bot reads live, so the
 *   expiry is the one the bot would have recorded (nearest listed ≥ today), and a
 *   leg is included only if its volume today is above zero. A leg nobody traded has
 *   no candles and no high or low, and inventing either is what docs/143 was about.
 *   Bars are kept from 09:15 to 15:29 IST: Dhan returns option bars to 15:39, which
 *   the live recorder never saw.
 *
 * WHAT CANNOT BE REBUILT (said, not skipped silently)
 *
 *   option-chain SNAPSHOTS (IV, greeks, bid/ask, OI by the hour), raw ticks, and every
 *   score that was computed live — they exist only at the moment they were taken.
 */
'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const DhanConnector = require(path.join(ROOT, 'dhan-connector.js'));
const DhanHistory = require(path.join(ROOT, 'dhan-history.js'));
const safeWrite = require(path.join(ROOT, 'safe-write.js'));

const WRITE = process.argv.includes('--write');
const INSTS = (process.argv.find((a) => a.startsWith('--inst=')) || '--inst=NIFTY,BANKNIFTY,SENSEX').slice(7).split(',');
const PORT = Number(process.env.PORT || 3000);
const IST = 5.5 * 3600e3;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);
const istMin = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TODAY = istDay(Date.now());
const OPEN = 9 * 60 + 15, LAST = 15 * 60 + 29;

async function main() {
  const nowMin = istMin(Date.now());
  const dow = new Date(Date.now() + IST).getUTCDay();
  if (dow === 0 || dow === 6) throw new Error(`${TODAY} is a weekend — there is no session to rebuild`);
  if (nowMin < 15 * 60 + 35) throw new Error('run this after 15:35 IST: while the session is open the live recorder owns today');

  const candleFile = path.join(ROOT, 'data', 'opt-candles', `${TODAY}.json`);
  if (fs.existsSync(candleFile)) {
    const cur = JSON.parse(fs.readFileSync(candleFile, 'utf8'));
    const n = Object.keys(cur.series || {}).length;
    if (n > 0) throw new Error(`${candleFile} already holds ${n} legs — refusing to overwrite a recorded day`);
  }

  const conn = new (DhanConnector.DhanConnector || DhanConnector)({});
  const hist = new DhanHistory({});
  console.log(`\nBACKFILL ${TODAY} — ${WRITE ? 'WRITING' : 'dry run (add --write to do it)'}\n`);

  /* 1. which legs traded today — from the post-close chain */
  const legs = [];
  for (const [n, inst] of INSTS.entries()) {
    /* The running server reads chains on the SAME account (Dhan allows one every 3 s,
       per account, and this process cannot see the server's queue). Measured on the
       first dry run: the third chain in a row came back "805: Too many requests". So
       each chain waits, and a refusal is retried after a longer pause. */
    if (n > 0) await sleep(6000);
    let ch = null;
    for (let attempt = 0; attempt < 4 && !ch; attempt++) {
      try { ch = await conn.getIndexOptionChain(inst); }
      catch (e) {
        if (!/805|429|too many/i.test(String(e.message)) || attempt === 3) throw e;
        await sleep(8000 * (attempt + 1));
      }
    }
    const seg = inst === 'SENSEX' || inst === 'BANKEX' ? 'BSE_FNO' : 'NSE_FNO';
    let traded = 0, idle = 0;
    for (const row of ch.strikes || []) {
      for (const [type, leg] of [['CE', row.ce], ['PE', row.pe]]) {
        if (!leg || !leg.securityId) continue;
        if (!(Number(leg.volume) > 0)) { idle++; continue; }
        legs.push({ inst, strike: Number(row.strike), type, securityId: String(leg.securityId), segment: seg, volume: Number(leg.volume) });
        traded++;
      }
    }
    console.log(`  ${inst.padEnd(10)} expiry ${ch.expiry} · spot ${ch.spotPrice} · ${traded} legs traded today, ${idle} did not`);
  }
  console.log(`  total: ${legs.length} legs to fetch (one request each, ~1.1 s apart)\n`);
  if (!WRITE) return;

  /* 2. the candles */
  const series = {};
  let bars = 0, empty = 0, failed = 0, i = 0;
  const t0 = Date.now();
  for (const L of legs) {
    i++;
    const id = { securityId: L.securityId, segment: L.segment, instrument: 'OPTIDX', kind: 'option' };
    let rows = null;
    for (let attempt = 0; attempt < 3 && rows === null; attempt++) {
      try { rows = await hist.intraday(id, { interval: '1', from: TODAY, to: TODAY }); }
      catch (e) {
        if (/429|rate|too many|805/i.test(String(e.message)) && attempt < 2) { await sleep(4000 * (attempt + 1)); continue; }
        failed++; rows = [];
        console.log(`    ✗ ${L.inst} ${L.strike} ${L.type}: ${String(e.message).slice(0, 80)}`);
      }
    }
    const kept = rows
      .filter((r) => r.day === TODAY && istMin(r.ts) >= OPEN && istMin(r.ts) <= LAST)
      .filter((r) => [r.open, r.high, r.low, r.close].every((v) => Number.isFinite(v) && v > 0))
      .map((r) => [Math.floor(r.ts / 60000) * 60000, +r.open.toFixed(2), +r.high.toFixed(2), +r.low.toFixed(2), +r.close.toFixed(2)]);
    if (!kept.length) { empty++; continue; }
    series[`${L.inst}|${L.strike}|${L.type}`] = kept;
    bars += kept.length;
    if (i % 50 === 0) console.log(`    ${i}/${legs.length} · ${bars} bars · ${Math.round((Date.now() - t0) / 1000)} s`);
  }

  fs.mkdirSync(path.dirname(candleFile), { recursive: true });
  safeWrite.writeJsonSync(candleFile, {
    date: TODAY, savedAt: Date.now(), series,
    /* read by nobody that depends on it; there so a reader can tell this day apart */
    source: 'backfill: Dhan /v2/charts/intraday 1-minute exchange bars (tools/backfill-today.js)',
    backfilledAt: new Date().toISOString(),
    note: 'The bot was not running during this session. Bars are the broker\'s one-minute OHLC for legs that traded, 09:15-15:29 IST. The live recorder samples LTP, so a live day and a backfilled day are not the same measurement: these bars include every trade in the minute.',
  });
  const byInst = {};
  for (const k of Object.keys(series)) byInst[k.split('|')[0]] = (byInst[k.split('|')[0]] || 0) + 1;
  console.log(`\n  CANDLES  → ${path.relative(ROOT, candleFile)}`);
  console.log(`    ${Object.keys(series).length} legs, ${bars} one-minute bars · ${JSON.stringify(byInst)} · ${empty} legs returned no bars · ${failed} failed`);

  /* 3. the high/low map — through the server, so the server stays the only writer */
  const strikes = [...new Set(legs.map((L) => `${L.inst}|${L.strike}`))];
  console.log(`\n  HIGH/LOW → asking the running server to rebuild ${strikes.length} strikes (CE+PE each)`);
  let okH = 0, badH = 0;
  for (const [n, s] of strikes.entries()) {
    const [inst, strike] = s.split('|');
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/api/option-strike-history?inst=${inst}&strike=${strike}`, { signal: AbortSignal.timeout(60000) });
      if (r.ok) okH++; else badH++;
    } catch (_) { badH++; }
    if ((n + 1) % 50 === 0) console.log(`    ${n + 1}/${strikes.length} strikes asked`);
  }
  console.log(`    asked ${okH} ok, ${badH} failed — the server writes data/opthl/${TODAY}.json within 60 s`);
  /* CROSS-CHECK, AND ASK AGAIN FOR WHAT IS MISSING.
     The two files come from the same broker bars by two different paths, so every leg
     in the candle file must appear in the high/low map with exactly the candles' high
     and low. Measured on 2026-10-07: 611 of 612 on the first pass — the server's
     reconcile for NIFTY 20950 PE had got an empty reply from the broker ("No intraday
     candles yet") and was simply not retried. A second ask filled it. */
  const hlFile = path.join(ROOT, 'data', 'opthl', `${TODAY}.json`);
  const check = () => {
    const hl = JSON.parse(fs.readFileSync(hlFile, 'utf8')).strikes || {};
    const missing = [], differ = [];
    for (const [k, rows] of Object.entries(series)) {
      const [inst, strike, type] = k.split('|');
      const r = hl[inst] && hl[inst][`${strike}_${type}`];
      if (!r) { missing.push(k); continue; }
      let hi = -Infinity, lo = Infinity;
      for (const b of rows) { if (b[2] > hi) hi = b[2]; if (b[3] < lo) lo = b[3]; }
      if (Math.abs(hi - r.high) > 0.005 || Math.abs(lo - r.low) > 0.005) differ.push(`${k} candles ${lo}-${hi} vs map ${r.low}-${r.high}`);
    }
    return { missing, differ, counts: Object.fromEntries(Object.entries(hl).map(([k, v]) => [k, Object.keys(v).length])) };
  };
  const waitForSave = async () => {
    const before = fs.existsSync(hlFile) ? fs.statSync(hlFile).mtimeMs : 0;
    for (let w = 0; w < 30; w++) { await sleep(3000); if (fs.existsSync(hlFile) && fs.statSync(hlFile).mtimeMs > before) return; }
  };
  try {
    await waitForSave();
    let c = check();
    for (let round = 1; round <= 2 && c.missing.length; round++) {
      console.log(`    ${c.missing.length} leg(s) missing from the map — asking again (round ${round}): ${c.missing.slice(0, 5).join(', ')}${c.missing.length > 5 ? ' …' : ''}`);
      for (const s of [...new Set(c.missing.map((k) => k.split('|').slice(0, 2).join('|')))]) {
        const [inst, strike] = s.split('|');
        try { await fetch(`http://127.0.0.1:${PORT}/api/option-strike-history?inst=${inst}&strike=${strike}`, { signal: AbortSignal.timeout(60000) }); } catch (_) { /* counted below */ }
        await sleep(1500);
      }
      await waitForSave();
      c = check();
    }
    console.log(`    data/opthl/${TODAY}.json now: ${JSON.stringify(c.counts)}`);
    console.log(`    cross-check: ${Object.keys(series).length - c.missing.length - c.differ.length} of ${Object.keys(series).length} legs identical to the candles · ${c.missing.length} missing · ${c.differ.length} differ`);
    c.differ.slice(0, 5).forEach((d) => console.log(`      ≠ ${d}`));
  } catch (e) { console.log(`    could not read the high/low file back: ${e.message}`); }
}

main().then(() => process.exit(0)).catch((e) => { console.error('\n  REFUSED:', e.message, '\n'); process.exit(1); });
