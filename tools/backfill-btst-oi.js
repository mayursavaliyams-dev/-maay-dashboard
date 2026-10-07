#!/usr/bin/env node
/**
 * backfill-btst-oi.js — today's closing OI snapshot for BTST, when the bot missed the close.
 *
 * WHY THIS ONE MATTERS MORE THAN IT LOOKS
 *
 *   btst.js measures each stock option's OI change against "the previous session's
 *   15:25 snapshot kept on disk" (data/btst/oi-<day>.json), and oi-panel.js picks the
 *   LATEST such file dated before today. With no file for a missed day, tomorrow's
 *   OI change is silently measured against the day BEFORE the missed one — a two-day
 *   change labelled as one. Nothing fails; every number is just wrong.
 *
 * WHAT IT WRITES
 *
 *   data/btst/oi-<today>.json with the same shape btst.js writes — { at, oi: { key: OI } },
 *   key = SYMBOL|TYPE|STRIKE|EXPIRY — for the contracts in the previous snapshot that are
 *   still listed, with OI from a post-close quote. After the close the exchange's OI is
 *   the day's final figure, which is what the 15:25-15:30 snapshot approximates.
 *   `at` is the real time of the quote, not a pretended 15:25, and the file says how it
 *   was made.
 *
 *   node tools/backfill-btst-oi.js            dry run
 *   node tools/backfill-btst-oi.js --write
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
const IST = 5.5 * 3600e3;
const TODAY = new Date(Date.now() + IST).toISOString().slice(0, 10);
const DIR = path.join(ROOT, 'data', 'btst');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const m = new Date(Date.now() + IST); const mins = m.getUTCHours() * 60 + m.getUTCMinutes();
  if (mins < 15 * 60 + 35) throw new Error('run after 15:35 IST — before that the live BTST owns the snapshot');
  const out = path.join(DIR, `oi-${TODAY}.json`);
  if (fs.existsSync(out)) throw new Error(`${path.relative(ROOT, out)} already exists — the live snapshot was taken; not overwriting it`);

  const prevFile = fs.readdirSync(DIR).filter((x) => /^oi-\d{4}-\d{2}-\d{2}\.json$/.test(x) && x.slice(3, 13) < TODAY).sort().pop();
  if (!prevFile) throw new Error('no earlier snapshot to take the contract list from');
  const prev = JSON.parse(fs.readFileSync(path.join(DIR, prevFile), 'utf8')).oi || {};

  const hist = new DhanHistory({});
  const conn = new (DhanConnector.DhanConnector || DhanConnector)({});
  const bySeg = new Map(), keyOf = new Map();
  let expired = 0, unlisted = 0;
  for (const key of Object.keys(prev)) {
    const [sym, type, strike, expiry] = key.split('|');
    if (!expiry || expiry < TODAY) { expired++; continue; }
    const t = hist.resolveOption(sym, { expiry, strike: Number(strike), type });
    if (!t) { unlisted++; continue; }
    if (!bySeg.has(t.segment)) bySeg.set(t.segment, []);
    bySeg.get(t.segment).push(t.securityId);
    keyOf.set(String(t.securityId), key);
  }
  const want = [...bySeg.values()].reduce((a, v) => a + v.length, 0);
  console.log(`\nBTST OI for ${TODAY} — contract list from ${prevFile}: ${Object.keys(prev).length} contracts`);
  console.log(`  still listed: ${want} · expired since: ${expired} · not in today's master: ${unlisted}`);
  if (!WRITE) { console.log('  dry run — add --write\n'); process.exit(0); }

  const oi = {};
  let calls = 0;
  for (const [seg, ids] of bySeg) {
    for (let i = 0; i < ids.length; i += 900) {
      let raw = null;
      for (let a = 0; a < 4 && raw === null; a++) {
        try { calls++; raw = await conn.quoteBatch(seg, ids.slice(i, i + 900)); }
        catch (e) { if (!/429|805|too many|rate/i.test(String(e.message)) || a === 3) throw e; await sleep(3000 * (a + 1)); }
        await sleep(1200);
      }
      for (const [id, q] of Object.entries(raw || {})) {
        const k = keyOf.get(String(id));
        const v = q && Number.isFinite(Number(q.oi)) ? Number(q.oi) : null;
        if (k && v !== null) oi[k] = v;
      }
    }
  }
  const got = Object.keys(oi).length;
  if (got < 50) throw new Error(`only ${got} contracts came back with OI — not writing a snapshot that small (btst.js itself requires more than 50)`);
  safeWrite.writeJsonSync(out, {
    at: new Date().toISOString(), oi,
    source: 'backfill: post-close Dhan quotes (tools/backfill-btst-oi.js) — the bot was not running at 15:25',
    note: `Contract list taken from ${prevFile}; OI is the exchange's figure after the close.`,
  });
  console.log(`  wrote ${path.relative(ROOT, out)}: ${got} contracts with OI, in ${calls} quote request(s)\n`);
  process.exit(0);
})().catch((e) => { console.error('\n  REFUSED:', e.message, '\n'); process.exit(1); });
