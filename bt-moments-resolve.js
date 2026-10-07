#!/usr/bin/env node
'use strict';
/**
 * bt-moments-resolve — price every recorded stock moment against what the
 * stock then did, so "MOMENT" and "UNEXPLAINED" become base rates instead of
 * labels.
 *
 *   node bt-moments-resolve.js            dry run: what would be resolved, and the summary so far
 *   node bt-moments-resolve.js --write    fill `resolution` on the rows (npm run moments:resolve)
 *   node bt-moments-resolve.js --day 2026-09-16
 *
 * For each unresolved row with a detection price:
 *   sessionClose  the close of the IST day the moment was seen       (Yahoo daily)
 *   sessionPct    (sessionClose / price − 1) × 100  — the rest of that session
 *   nextClose     the following session's close
 *   nextPct       (nextClose / sessionClose − 1) × 100
 *   continued     sign(sessionPct) === sign(changePct at detection), or null when either is 0/null
 *
 * A row seen today before the close stays PENDING. A symbol Yahoo cannot price
 * is UNRESOLVABLE with its reason — it is not skipped, because skipping flatters
 * the ledger by keeping failures out of the denominator.
 *
 * The summary compares explained vs unexplained moments on |sessionPct| and on
 * the continuation rate. Nothing here is a probability; n is printed beside
 * every number and the minimum for any claim is 30.
 */
const path = require('path');
const fs = require('fs');
const { MomentsLedger } = require('./moments-ledger');
const { writeFileAtomicSync } = require('./safe-write');

const args = process.argv.slice(2);
const WRITE = args.includes('--write');
const dayArg = args.includes('--day') ? args[args.indexOf('--day') + 1] : null;
const IST_MS = 330 * 60e3;
const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const RESOLVABLE = new Set(['MOMENT', 'WATCH', 'WATCH_UNCONFIRMED']);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function dailyCloses(yf, ysym, from, to) {
  const r = await yf.chart(ysym, { period1: new Date(from), period2: new Date(to), interval: '1d' });
  return (r.quotes || []).filter((q) => Number.isFinite(q.close)).map((q) => ({ d: istDate(new Date(q.date).getTime()), close: q.close }));
}

async function main() {
  const L = new MomentsLedger();
  const days = dayArg ? [dayArg] : L.days();
  if (!days.length) { console.log('UNEVALUABLE: no moments ledger on disk yet (data/stock-moments is empty) — the bot writes it on each completed sweep in market hours'); return; }
  const YahooFinance = require('yahoo-finance2').default;
  const yf = new YahooFinance({ suppressNotices: ['ripHistorical', 'yahooSurvey'] });
  const nowIst = istDate(Date.now());
  const nowMins = new Date(Date.now() + IST_MS).getUTCHours() * 60 + new Date(Date.now() + IST_MS).getUTCMinutes();
  const marketClosedToday = nowMins >= 15 * 60 + 35;

  let toResolve = 0, resolved = 0, pending = 0, unresolvable = 0;
  const all = [];
  for (const day of days) {
    const { rows, badLines } = L.read(day);
    if (badLines) console.warn(`[moments-resolve] ${day}: ${badLines} bad line(s) skipped`);
    const open = rows.filter((r) => RESOLVABLE.has(r.verdict) && r.resolution === null);
    toResolve += open.length;
    const bySym = new Map();
    for (const r of open) { if (!bySym.has(r.symbol)) bySym.set(r.symbol, []); bySym.get(r.symbol).push(r); }
    for (const [sym, rs] of bySym) {
      if (day === nowIst && !marketClosedToday) { pending += rs.length; continue; }
      let closes = null, err = null;
      try {
        closes = await dailyCloses(yf, `${sym}.NS`, Date.parse(day) - 5 * 86400e3, Date.parse(day) + 6 * 86400e3);
        await sleep(200);
      } catch (e) { err = e.message; }
      for (const r of rs) {
        const at = new Date().toISOString();
        if (err || !closes) { r.resolution = { status: 'UNRESOLVABLE', at, reason: `yahoo: ${err || 'no candles'}` }; unresolvable++; continue; }
        const i = closes.findIndex((c) => c.d === day);
        if (i < 0) { r.resolution = { status: 'UNRESOLVABLE', at, reason: `no daily close for ${day}` }; unresolvable++; continue; }
        if (r.price === null || !(r.price > 0)) { r.resolution = { status: 'UNRESOLVABLE', at, reason: 'no detection price on the row' }; unresolvable++; continue; }
        const sessionClose = closes[i].close;
        const next = closes[i + 1] || null;
        if (!next && istDate(Date.now()) <= day) { pending++; continue; }
        const sessionPct = +(((sessionClose / r.price) - 1) * 100).toFixed(2);
        const nextPct = next ? +(((next.close / sessionClose) - 1) * 100).toFixed(2) : null;
        const sgn = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);
        const continued = r.changePct === null || sgn(r.changePct) === 0 || sgn(sessionPct) === 0 ? null : sgn(sessionPct) === sgn(r.changePct);
        r.resolution = { status: next ? 'RESOLVED' : 'SESSION_ONLY', at, sessionClose, sessionPct, nextClose: next ? next.close : null, nextDate: next ? next.d : null, nextPct, continued, src: 'yahoo daily' };
        resolved++;
      }
    }
    if (WRITE && open.some((r) => r.resolution !== null)) {
      writeFileAtomicSync(L.file(day), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
    }
    all.push(...rows);
  }

  console.log(`moments-resolve: ${days.length} day(s) · ${toResolve} unresolved → ${resolved} resolved, ${pending} pending (session not closed), ${unresolvable} unresolvable${WRITE ? ' · WRITTEN' : ' · dry run, nothing written'}`);
  const done = all.filter((r) => r.resolution && (r.resolution.status === 'RESOLVED' || r.resolution.status === 'SESSION_ONLY'));
  const grp = (pred) => done.filter(pred);
  const mean = (xs) => (xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : null);
  const line = (label, rs) => {
    const cont = rs.filter((r) => r.resolution.continued !== null);
    const c = cont.filter((r) => r.resolution.continued).length;
    console.log(`  ${label.padEnd(28)} n=${String(rs.length).padStart(4)}  mean|rest-of-session| ${mean(rs.map((r) => Math.abs(r.resolution.sessionPct))) ?? 'n/a'}%  continued ${cont.length ? `${c}/${cont.length}` : 'n/a'}${rs.length < 30 ? '  [n<30: no claim]' : ''}`);
  };
  if (done.length) {
    console.log('by verdict × explained (rest-of-session move from the detection price):');
    for (const v of ['MOMENT', 'WATCH', 'WATCH_UNCONFIRMED']) {
      line(`${v} explained`, grp((r) => r.verdict === v && r.explained));
      line(`${v} unexplained`, grp((r) => r.verdict === v && !r.explained));
    }
  } else console.log('  no resolved rows yet');
}

main().catch((e) => { console.error(`moments-resolve failed: ${e.message}`); process.exit(1); });
