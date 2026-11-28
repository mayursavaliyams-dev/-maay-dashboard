#!/usr/bin/env node
'use strict';
/**
 * backtest-s3/lake/fetch-archives.js — DATA LAKE A1 raw layer: NSE public daily archives, stored AS PUBLISHED
 * (zip / csv / DAT bytes untouched) under data-s3/lake/raw/<kind>/<YYYY>/<file>. 0 Dhan calls. Polite: ONE request at a
 * time, ≥ PAUSE ms apart, back-off on 403/429/5xx, stop after 5 blocks in a row. Resume-safe: a stored file or a recorded
 * "absent" answer is never asked again. Nothing is filled: an absent day is a row in raw/<kind>/absent.json with the
 * HTTP status (404 = no session / no file that day).
 *
 * Kinds (URL patterns as measured 2026-10-15 for 2012-01-02, all HTTP 200):
 *   fo    F&O bhavcopy (futures + options, every strike)   legacy foDDMONYYYYbhav.csv.zip < 2024-07-08 ≤ UDiFF
 *   cm    cash bhavcopy                                    legacy cmDDMONYYYYbhav.csv.zip < 2024-07-08 ≤ UDiFF
 *   mto   security-wise delivery (MTO_DDMMYYYY.DAT)
 *   poi   participant-wise OI (fao_participant_oi_DDMMYYYY.csv)
 *   ban   F&O ban list (fo_secban_DDMMYYYY.csv)
 * Weekends: only `fo` is asked on a Saturday/Sunday (a real special session publishes an F&O file); the other kinds are
 * asked for a weekend date only when its `fo` file exists.
 *
 *   node backtest-s3/lake/fetch-archives.js --kinds fo,poi,ban --from 2012-01-01 --to 2026-10-14 [--pause 1200] [--stop-at HH:MM]
 *   node backtest-s3/lake/fetch-archives.js --kinds cm,mto --from 2012-01-01 --to 2014-08-31
 * --stop-at HH:MM (IST): ask nothing after the next HH:MM (a scheduled run fetches in FOREGROUND chunks that end
 * cleanly); a HH:MM more than 12 h ahead counts as already passed (09:05 with --stop-at 09:00 asks nothing).
 * --reask: ask the recorded ABSENT days of the range once more (a stored file is never asked again); a file now → stored
 * and its absent row removed, still absent → the row keeps the new status. Use with a one-day --from/--to.
 *   node backtest-s3/lake/fetch-archives.js --kinds fo --from 2021-03-30 --to 2021-03-30 --reask
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

const ROOT = path.join(__dirname, '..', '..');
const RAW = path.join(ROOT, 'data-s3', 'lake', 'raw');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const KINDS = String(opt('--kinds', 'fo,poi,ban')).split(',');
const FROM = opt('--from', '2012-01-01'), TO = opt('--to', new Date(Date.now() + 19800e3 - 86400e3).toISOString().slice(0, 10));
const PAUSE = Number(opt('--pause', 1200));
const STOP_AT = opt('--stop-at', null);
const REASK = args.includes('--reask');
const UDIFF_FROM = '2024-07-08';
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36', Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9', Referer: 'https://www.nseindia.com/' };
const pad = (n) => String(n).padStart(2, '0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function url(kind, d) {
  const [Y, M, D] = d.split('-'); const m = MON[Number(M) - 1]; const ymd = `${Y}${M}${D}`, dmy = `${D}${M}${Y}`;
  const ud = d >= UDIFF_FROM;
  switch (kind) {
    case 'fo': return ud ? `https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_${ymd}_F_0000.csv.zip` : `https://nsearchives.nseindia.com/content/historical/DERIVATIVES/${Y}/${m}/fo${D}${m}${Y}bhav.csv.zip`;
    case 'cm': return ud ? `https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_${ymd}_F_0000.csv.zip` : `https://nsearchives.nseindia.com/content/historical/EQUITIES/${Y}/${m}/cm${D}${m}${Y}bhav.csv.zip`;
    case 'mto': return `https://nsearchives.nseindia.com/archives/equities/mto/MTO_${dmy}.DAT`;
    case 'poi': return `https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_${dmy}.csv`;
    case 'ban': return `https://nsearchives.nseindia.com/archives/fo/sec_ban/fo_secban_${dmy}.csv`;
    default: throw new Error('unknown kind ' + kind);
  }
}
function get(u) {
  return new Promise((resolve) => {
    const req = https.get(u, { headers: H, timeout: 45000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) { res.resume(); resolve({ status: res.statusCode, redirect: res.headers.location }); return; }
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', (e) => resolve({ status: 0, error: e.message }));
  });
}
const absentFile = (kind) => path.join(RAW, kind, 'absent.json');
function loadAbsent(kind) { try { return JSON.parse(fs.readFileSync(absentFile(kind), 'utf8')); } catch (_) { return {}; } }
function saveAbsent(kind, a) { fs.mkdirSync(path.join(RAW, kind), { recursive: true }); fs.writeFileSync(absentFile(kind) + '.tmp', JSON.stringify(a, null, 0)); fs.renameSync(absentFile(kind) + '.tmp', absentFile(kind)); }
const fileOf = (kind, d) => path.join(RAW, kind, d.slice(0, 4), path.basename(new URL(url(kind, d)).pathname));

function days(from, to) { const out = []; for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 86400e3) out.push(new Date(t).toISOString().slice(0, 10)); return out; }
const weekend = (d) => { const w = new Date(d + 'T00:00:00Z').getUTCDay(); return w === 0 || w === 6; };
/** a stored file is never asked again; a recorded absent answer only with --reask */
const skip = (haveFile, absentVal, reask = false) => haveFile || (absentVal != null && !reask);

/** epoch ms of the next HH:MM IST at/after `now`; more than 12 h ahead → `now` (the stop time has passed); null → Infinity */
function deadlineOf(hhmm, now = Date.now()) {
  if (!hhmm) return Infinity;
  const [h, m] = String(hhmm).split(':').map(Number);
  const istMid = Math.floor((now + 19800e3) / 86400e3) * 86400e3 - 19800e3;
  let t = istMid + (h * 60 + (m || 0)) * 60e3;
  if (t < now) t += 86400e3;
  return t - now > 12 * 3600e3 ? now : t;
}

async function main() {
  const absent = Object.fromEntries(KINDS.concat('fo', 'cm', 'mto').map((k) => [k, loadAbsent(k)]));
  const st = { asked: 0, stored: 0, absent: 0, skipped: 0, blocks: 0 };
  const deadline = deadlineOf(STOP_AT);
  let blocksInRow = 0;
  /* fo first for every date (weekend sessions are discovered from it), then the other kinds of that date */
  for (const d of days(FROM, TO)) {
    const order = KINDS.includes('fo') ? ['fo', ...KINDS.filter((k) => k !== 'fo')] : KINDS;
    for (const kind of order) {
      if (weekend(d) && kind !== 'fo') { const foHave = fs.existsSync(fileOf('fo', d)); if (!foHave) continue; }
      if (weekend(d) && kind === 'fo' && !KINDS.includes('fo')) continue;
      const f = fileOf(kind, d);
      if (skip(fs.existsSync(f), absent[kind][d], REASK)) { st.skipped++; continue; }
      if (absent[kind][d] != null) console.log(`${d} ${kind} re-ask (was absent ${absent[kind][d]})`);
      if (Date.now() >= deadline) { console.log(`STOP-AT ${STOP_AT} IST reached at ${d} ${kind} — resume later`, JSON.stringify(st)); return; }
      st.asked++;
      let r = await get(url(kind, d));
      if (r.status === 0 || r.status === 429 || r.status === 403 || r.status >= 500) {
        st.blocks++; blocksInRow++; console.log(`${d} ${kind} blocked/failed ${r.status} ${r.error || ''} → back off 60 s (${blocksInRow} in a row)`);
        if (blocksInRow >= 5) { console.log('STOP: 5 blocks in a row — resume later', JSON.stringify(st)); return; }
        await sleep(60000); r = await get(url(kind, d));
        if (r.status === 0 || r.status === 429 || r.status === 403 || r.status >= 500) { await sleep(PAUSE); continue; }   // not recorded → asked again next run
      }
      blocksInRow = 0;
      if (r.status === 200 && r.body && r.body.length > 0) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', r.body); fs.renameSync(f + '.tmp', f); st.stored++;
        if (absent[kind][d] != null) { delete absent[kind][d]; saveAbsent(kind, absent[kind]); console.log(`${d} ${kind} re-ask → stored, absent row removed`); } }
      else { absent[kind][d] = r.status === 200 ? 'empty-200' : r.status; st.absent++; saveAbsent(kind, absent[kind]); }
      if (st.asked % 200 === 0) console.log(new Date().toISOString(), d, JSON.stringify(st));
      await sleep(PAUSE);
    }
  }
  console.log('FINAL', JSON.stringify(st));
}
if (require.main === module) main().catch((e) => { console.error(e); process.exitCode = 1; });
module.exports = { deadlineOf, url, weekend, skip };
