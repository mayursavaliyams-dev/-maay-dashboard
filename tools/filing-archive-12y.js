#!/usr/bin/env node
/* RESEARCH-ONLY 12-year NSE board-meeting (filing) archive.
   Standalone: does NOT modify bt-board-meetings-history.js or any bot file.
   0 Dhan, writes only under outputs/filing-archive-12y/. Polite + resumable.

   WHY .in: probed 2026-11-16 from this machine — www.nseindia.com now 301s the
   live API away and the page warm-up 403s; www.nseindia.in/api/… answers 200
   with the real board-meeting JSON (cookieless). nsearchives (bhavcopy) still 200.

   Usage:
     node tools/filing-archive-12y.js                 # fetch all missing months, then build
     node tools/filing-archive-12y.js --dry           # report missing months, 0 requests
     node tools/filing-archive-12y.js --from 2015-01 --to 2026-10

   Output:
     outputs/filing-archive-12y/raw/YYYY-MM.json   one file per month (resume cache)
     outputs/filing-archive-12y/board-meetings.json   merged {sym,meetingDate,announcedAt,purpose,...}
     outputs/filing-archive-12y/status.json
*/
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'outputs/filing-archive-12y');
const RAW = path.join(OUT, 'raw');
const API = 'https://www.nseindia.in/api/corporate-board-meetings?index=equities';
const GAP_MS = 3500;                 // politeness floor (matches the shared downloader)
const TIMEOUT_MS = 45000;
const BACKOFFS = [6000, 12000, 24000, 48000];
const MAX_CONSEC = 5;

const argv = process.argv.slice(2);
const argOf = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const DRY = argv.includes('--dry');
const FROM = argOf('--from', '2014-09');
const TO = argOf('--to', '2026-10');
const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (Chrome/120.0) Safari/537.36', Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9', Referer: 'https://www.nseindia.in/companies-listing/corporate-filings-board-meetings' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nseDate = (iso) => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;
function monthsBetween(from, to) {
  const out = [];
  let [y, m] = from.split('-').map(Number);
  const [ey, em] = to.split('-').map(Number);
  for (;;) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; y++; }
    if (y > ey || (y === ey && m > em)) break;
  }
  return out;
}
function monthBounds(ym) {
  const [y, m] = ym.split('-').map(Number);
  const from = `${String(y)}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const to = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { from, to };
}

async function fetchWindow(from, to) {
  const url = `${API}&from_date=${nseDate(from)}&to_date=${nseDate(to)}`;
  const ctl = { signal: AbortSignal.timeout(TIMEOUT_MS) };
  const r = await fetch(url, { headers: UA, ...ctl });
  const txt = await r.text();
  if (!r.ok) return { ok: false, status: r.status, reason: 'HTTP_' + r.status };
  let j;
  try { j = JSON.parse(txt); } catch (e) { return { ok: false, status: r.status, reason: 'NOT_JSON(' + txt.length + ')' }; }
  const rows = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : null);
  if (!rows) return { ok: false, status: r.status, reason: 'UNEXPECTED_SHAPE' };
  return { ok: true, status: r.status, rows };
}

function normRows(rows) {
  // keep the exchange fields; announcedAt approximated from bm fields when present
  return rows.map((r) => ({
    sym: r.bm_symbol,
    isin: r.sm_isin || r.isin || null,
    meetingDate: r.bm_date || null,
    purpose: r.bm_purpose || null,
    desc: r.bm_desc || null,
    announcedAt: r.bm_time ? `${r.bm_date} ${r.bm_time}` : null,   // receipt time when NSE supplies it
    cancelled: !!(r.bm_cancelled || r.cancelled),
    _raw: { bm_time: r.bm_time ?? null, status: r.status ?? null },
  })).filter((r) => r.sym && r.meetingDate);
}

async function main() {
  fs.mkdirSync(RAW, { recursive: true });
  const months = monthsBetween(FROM, TO);
  const cacheFile = (ym) => path.join(RAW, `${ym}.json`);
  const isFinal = (c) => !!(c && Array.isArray(c.rows) && c.rows.length > 0 && c.fetchedAt && c.fetchedAt.slice(0, 10) > c.to);

  const plan = months.map((ym) => ({ ym, ...monthBounds(ym), cached: isFinal(readJSON(cacheFile(ym))) }));
  const missing = plan.filter((m) => !m.cached);
  console.log(`${FROM}..${TO} = ${months.length} months; cached-final=${months.length - missing.length}, to-fetch=${missing.length}${DRY ? ' (DRY: no requests)' : ''}`);
  if (DRY) { missing.forEach((m) => console.log('  ', m.ym)); return; }

  let consecFail = 0;
  let requests = 0;
  for (const m of missing) {
    let ok = false, attempt = 0;
    while (!ok && attempt <= BACKOFFS.length) {
      try {
        const res = await fetchWindow(m.from, m.to);
        requests++;
        if (res.ok) {
          const rows = normRows(res.rows);
          writeAtomic(cacheFile(m.ym), JSON.stringify({ month: m.ym, from: m.from, to: m.to, fetchedAt: new Date().toISOString(), status: res.status, rowCount: rows.length, rows }));
          ok = true;
          if (rows.length) console.log(`  ${m.ym} ok (${rows.length} rows)`);
        } else {
          console.log(`  ${m.ym} FAILED ${res.reason} (consec ${consecFail + 1})`);
        }
      } catch (e) {
        requests++;
        console.log(`  ${m.ym} FAILED UNREACHABLE ${e.message} (consec ${consecFail + 1})`);
      }
      if (ok) { consecFail = 0; break; }
      consecFail++;
      if (consecFail >= MAX_CONSEC) { console.log('STOP: ' + consecFail + ' consecutive failures — NSE likely blocked from this IP. Cached months are kept; re-run later to resume.'); break; }
      if (attempt < BACKOFFS.length) await sleep(BACKOFFS[attempt]);
      attempt++;
    }
    if (!ok) break;
    await sleep(GAP_MS);
  }

  // build merged output from ALL cached months (months[] are "YYYY-MM" strings)
  const built = [];
  for (const m of months) {
    const c = readJSON(cacheFile(m));
    if (c && Array.isArray(c.rows)) built.push(...c.rows.map((r) => ({ ...r, _month: m, _final: isFinal(c) })));
  }
  const status = {
    generatedAt: new Date().toISOString(), host: 'www.nseindia.in', range: [FROM, TO],
    months, requestsThisRun: requests,
    cachedFinal: months.filter((m) => isFinal(readJSON(cacheFile(m)))).length,
    missing: months.filter((m) => !isFinal(readJSON(cacheFile(m)))),
    rows: built.length,
    note: 'RESEARCH-ONLY filing archive. Rows use NSE CURRENT symbol (not the day\'s symbol). announcedAt present only when NSE supplies bm_time; else null. A null announcedAt is a coverage gap, not a finding.',
  };
  writeAtomic(path.join(OUT, 'board-meetings.json'), '[\n' + built.map((r) => JSON.stringify(r)).join(',\n') + '\n]\n');
  writeAtomic(path.join(OUT, 'status.json'), JSON.stringify(status, null, 1));
  console.log(`\nbuilt ${built.length} rows -> ${path.relative(ROOT, path.join(OUT, 'board-meetings.json'))}; missing months=${status.missing.length}`);
  if (status.missing.length) console.log('not final (resume next run): ' + status.missing.join(', '));
}

function readJSON(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }
function writeAtomic(f, s) { const t = f + '.tmp'; fs.writeFileSync(t, s); fs.renameSync(t, f); }

if (require.main === module) main().catch((e) => { console.error('FATAL', e && e.stack || e); process.exitCode = 1; });
