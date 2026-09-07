#!/usr/bin/env node
/* bt-signal-accuracy.js — resolve every recorded Buy-Low signal against the
 * 1-minute option candles, independently of the live tracker.
 *
 * WHY THIS EXISTS
 *   data/opt-low-outcomes.json keys each record on
 *   `day|inst|strike|type|lowAt|SIGNAL`, and the signal is a field that CHANGES:
 *   as a leg rises off its low it stops being START and becomes WATCH, then
 *   AVOID. A new id is minted and the old record is never touched again.
 *
 *   Measured 2026-09-07 on 1,000 recorded signals: 55 contracts had their record
 *   split across signals, and the pattern is always the same —
 *
 *       23800PE  →  AVOID:TARGET1  |  START:PENDING
 *
 *   The tracker therefore resolves the setups that sit still and abandons the
 *   ones that move. START 0/15 resolved, WATCH 0/67, AVOID 376/917. Any accuracy
 *   read off that ledger is measuring survivorship, not skill.
 *
 * WHAT THIS DOES INSTEAD
 *   Takes the signal's own entry, stop and targets as they were recorded, then
 *   walks that contract's 1-minute bars FORWARD FROM THE SIGNAL and asks what
 *   the market did. The candles are written by a different path from the
 *   outcome tracker, so this is a second source, not a re-reading of the first.
 *
 * THE RULE WHEN A BAR CONTAINS BOTH
 *   A one-minute bar that touches the stop AND a target does not say which came
 *   first. This assumes the STOP — the losing outcome. Never the profitable one.
 *   Reported separately as `ambiguous` so the cost of that assumption is visible.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const OUTCOMES = path.join(__dirname, 'data', 'opt-low-outcomes.json');
const CANDLES = path.join(__dirname, 'data', 'opt-candles');

/** [ms, o, h, l, c] bars for one contract on one day, or null. */
function bars(day, inst, strike, type, cache) {
  if (!cache.has(day)) {
    const f = path.join(CANDLES, `${day}.json`);
    cache.set(day, fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')).series || {}) : null);
  }
  const s = cache.get(day);
  if (!s) return null;
  return s[`${inst}|${strike}|${type}`] || null;
}

/**
 * Resolve one recorded signal against the bars that came after it.
 * @returns {{outcome:string, at:number|null, ambiguous:boolean}|null} null = unverifiable
 */
function resolve(sig, cache) {
  const b = bars(sig.day, sig.inst, sig.strike, sig.type, cache);
  if (!Array.isArray(b) || !b.length) return null;
  const sp = sig.sellPlan || {};
  const stop = Number(sp.stop), t1 = Number(sp.target1), t2 = Number(sp.target2), tf = Number(sp.finalTarget);
  if (!Number.isFinite(stop) || !Number.isFinite(t1)) return null;

  const from = Number(sig.openedAt) || 0;
  const after = b.filter((x) => x[0] >= from);
  if (!after.length) return null;                 // signal fired after the last bar we hold

  let best = 'NONE';
  for (const [t, , hi, lo] of after) {
    const hitStop = lo <= stop;
    const hitT1 = hi >= t1;
    /* Both inside one minute: the loser is assumed. Lower-timeframe data would
       settle it and none exists here. */
    if (hitStop) return { outcome: 'STOP', at: t, ambiguous: hitT1 };
    if (Number.isFinite(tf) && hi >= tf) return { outcome: 'FINAL_TARGET', at: t, ambiguous: false };
    if (Number.isFinite(t2) && hi >= t2) { best = 'TARGET2'; continue; }
    if (hitT1 && best === 'NONE') best = 'TARGET1';
  }
  return { outcome: best, at: null, ambiguous: false };
}

function run() {
  const doc = JSON.parse(fs.readFileSync(OUTCOMES, 'utf8'));
  const rows = doc.rows || [];
  const cache = new Map();
  const by = {};
  for (const sig of rows) {
    const k = sig.signal || 'UNKNOWN';
    const acc = (by[k] = by[k] || { n: 0, unverifiable: 0, STOP: 0, TARGET1: 0, TARGET2: 0, FINAL_TARGET: 0, NONE: 0, ambiguous: 0, trackerResolved: 0 });
    acc.n++;
    if (sig.status && sig.status !== 'PENDING') acc.trackerResolved++;
    const r = resolve(sig, cache);
    if (!r) { acc.unverifiable++; continue; }
    acc[r.outcome]++;
    if (r.ambiguous) acc.ambiguous++;
  }
  return by;
}

if (require.main === module) {
  const by = run();
  console.log('\n  Buy-Low signals resolved against the 1-minute option candles');
  console.log('  (independent of the live tracker; a bar holding both stop and target counts as STOP)\n');
  console.log(`  ${'signal'.padEnd(13)}${'n'.padStart(5)}${'verified'.padStart(9)}${'STOP'.padStart(6)}${'T1'.padStart(5)}${'T2'.padStart(5)}${'FINAL'.padStart(6)}${'none'.padStart(6)}${'hit%'.padStart(7)}${'tracker'.padStart(9)}`);
  for (const [k, a] of Object.entries(by).sort((x, y) => y[1].n - x[1].n)) {
    const ver = a.n - a.unverifiable;
    const hit = a.TARGET1 + a.TARGET2 + a.FINAL_TARGET;
    const decided = hit + a.STOP;
    console.log(`  ${k.padEnd(13)}${String(a.n).padStart(5)}${String(ver).padStart(9)}` +
      `${String(a.STOP).padStart(6)}${String(a.TARGET1).padStart(5)}${String(a.TARGET2).padStart(5)}` +
      `${String(a.FINAL_TARGET).padStart(6)}${String(a.NONE).padStart(6)}` +
      `${(decided ? (hit / decided * 100).toFixed(0) + '%' : '—').padStart(7)}` +
      `${String(a.trackerResolved).padStart(9)}`);
  }
  const amb = Object.values(by).reduce((s, a) => s + a.ambiguous, 0);
  console.log(`\n  ambiguous bars charged as losses: ${amb}`);
  console.log('  "tracker" is how many the live ledger resolved — the gap is the bias this file exists to bypass.\n');
}

module.exports = { run, resolve, bars };
