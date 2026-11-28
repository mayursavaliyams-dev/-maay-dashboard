#!/usr/bin/env node
'use strict';
/**
 * bt-silent-filings — for every big move our news feeds saw nothing for, ask the
 * exchange directly: was there a filing?
 *
 *   node bt-silent-filings.js              (npm run bigmove:silent)
 *   node bt-silent-filings.js --all        every big move, not only the silent ones
 *   node bt-silent-filings.js --gap-ms 1500
 *
 * WHY THIS DECIDES A BUILD
 *
 * docs/160 measured that 76 of 187 sessions that moved >= 5% (40.6%) had NOTHING
 * in this repository's five RSS feeds naming the stock. docs/157 F3 argued the
 * fix is per-symbol polling of NSE corporate announcements, because the
 * market-wide endpoint returns only the latest ~20 rows against roughly 2,000
 * listed companies.
 *
 * That argument is untested. This tests it. For each silent move it fetches that
 * symbol's OWN filings for the window and asks whether one existed in the 24
 * hours before the close. Three outcomes, and they are not merged:
 *
 *   FILED_BEFORE_OPEN   a filing landed after the previous close and before this
 *                       session's open. Per-symbol polling would have had it in
 *                       hand before the move was tradeable.
 *   FILED_INTRADAY      a filing landed during the session. Partly catchable;
 *                       how much depends on when, so the time is recorded.
 *   NO_FILING           the exchange has nothing in the window. Per-symbol
 *                       polling would NOT have helped, and the cause lies
 *                       somewhere this repository does not look at all.
 *
 * A fetch that FAILS is UNREACHABLE and is counted apart from NO_FILING. Merging
 * them would turn our own rate limit into evidence about the exchange.
 *
 * THE ENDPOINT, AS PROBED 2026-09-16 [VERIFIED]
 *   corporate-announcements?index=equities&symbol=X              -> archive ending Oct-2025
 *   ...&symbol=X&from_date=DD-MM-YYYY&to_date=DD-MM-YYYY         -> the window asked for
 * The date range is REQUIRED. Without it the endpoint answers with stale rows
 * and looks like it is working.
 */
const fs = require('fs');
const path = require('path');
const { readJsonSync, writeFileAtomicSync } = require('./safe-write');

const args = process.argv.slice(2);
const argN = (f, d) => (args.includes(f) ? Number(args[args.indexOf(f) + 1]) : d);
const ALL = args.includes('--all');
const GAP_MS = argN('--gap-ms', 1200);
const IST_MS = 330 * 60e3;
const OPEN_MIN = 9 * 60 + 15, CLOSE_MIN = 15 * 60 + 30;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CACHE = path.join(require('os').tmpdir(), 'antigravity-silent-filings');

const H = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
};
const PAGE = 'https://www.nseindia.com/companies-listing/corporate-filings-announcements';
const API = 'https://www.nseindia.com/api/corporate-announcements?index=equities';
const nseDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

/* "11-Sep-2026 18:18:50" in IST -> epoch ms. Never guessed. */
const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
function parseAt(s) {
  const m = /^(\d{2})-([A-Za-z]{3})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return null;
  const mon = MON[m[2][0].toUpperCase() + m[2].slice(1, 3).toLowerCase()];
  if (mon === undefined) return null;
  return Date.UTC(+m[3], mon, +m[1], +m[4], +m[5], +m[6]) - IST_MS;
}

let cookie = '';
async function cookies() {
  const r = await fetch(PAGE, { headers: { ...H, Accept: 'text/html,application/xhtml+xml' }, signal: AbortSignal.timeout(25000) });
  const set = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
  cookie = set.map((c) => String(c).split(';')[0]).join('; ');
}

async function filingsFor(symbol, from, to) {
  fs.mkdirSync(CACHE, { recursive: true });
  const f = path.join(CACHE, `${symbol}-${from}-${to}.json`);
  const hit = readJsonSync(f, { fallback: null });
  if (hit) return hit;
  const url = `${API}&symbol=${encodeURIComponent(symbol)}&from_date=${nseDate(from)}&to_date=${nseDate(to)}`;
  const go = async () => fetch(url, { headers: { ...H, Referer: PAGE, ...(cookie ? { Cookie: cookie } : {}) }, signal: AbortSignal.timeout(30000) });
  try {
    if (!cookie) await cookies();
    let r = await go();
    if (r.status === 401 || r.status === 403) { cookie = ''; await cookies(); r = await go(); }
    if (!r.ok) { cookie = ''; return { ok: false, reason: `HTTP_${r.status}`, rows: [] }; }
    const txt = await r.text();
    let j; try { j = JSON.parse(txt); } catch (e) { cookie = ''; return { ok: false, reason: 'NOT_JSON', rows: [] }; }
    const raw = Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : null);
    if (!raw) return { ok: false, reason: 'UNEXPECTED_SHAPE', rows: [] };
    const rows = raw.map((a) => ({ at: parseAt(a.an_dt), atRaw: a.an_dt || null,
      category: String(a.desc || '').trim() || null, text: String(a.attchmntText || '').trim().slice(0, 240) || null }))
      .filter((x) => x.at !== null);
    const out = { ok: true, reason: null, rows };
    writeFileAtomicSync(f, JSON.stringify(out));
    return out;
  } catch (e) { cookie = ''; return { ok: false, reason: `UNREACHABLE: ${e.message.slice(0, 60)}`, rows: [] }; }
}

async function main() {
  const big = readJsonSync(path.join(__dirname, 'docs', 'reports', 'big-move-news-5pct.json'), { fallback: null });
  if (!Array.isArray(big) || !big.length) { console.log('UNEVALUABLE: run bt-big-move-news.js first'); return; }
  const target = ALL ? big : big.filter((b) => b.tag === 'SILENT');
  const syms = [...new Set(target.map((b) => b.s))];
  const from = target.map((b) => b.d).sort()[0];
  const to = target.map((b) => b.d).sort().slice(-1)[0];
  console.log(`${target.length} ${ALL ? 'big moves' : 'SILENT big moves'} across ${syms.length} symbols · window ${from}..${to} · ${GAP_MS}ms between calls`);

  const bySym = new Map();
  let done = 0, failed = 0;
  for (const s of syms) {
    const r = await filingsFor(s, from, to);
    bySym.set(s, r);
    if (!r.ok) failed++;
    if (++done % 10 === 0) process.stdout.write(`  ${done}/${syms.length} symbols (${failed} failed)\n`);
    await sleep(GAP_MS);
  }

  const out = [];
  for (const b of target) {
    const got = bySym.get(b.s);
    const open = Date.parse(b.d + 'T00:00:00Z') - IST_MS + OPEN_MIN * 60e3;
    const close = Date.parse(b.d + 'T00:00:00Z') - IST_MS + CLOSE_MIN * 60e3;
    const prevClose = open - 24 * 3600e3;          /* the 24h before the open, which spans the previous evening */
    if (!got || !got.ok) { out.push({ ...b, verdict: 'UNREACHABLE', why: got ? got.reason : 'not fetched', filings: [] }); continue; }
    const win = got.rows.filter((x) => x.at > prevClose && x.at <= close);
    if (!win.length) { out.push({ ...b, verdict: 'NO_FILING', why: `the exchange has nothing for ${b.s} in the 24h before the close`, filings: [] }); continue; }
    const before = win.filter((x) => x.at < open);
    out.push({
      ...b,
      verdict: before.length ? 'FILED_BEFORE_OPEN' : 'FILED_INTRADAY',
      why: before.length ? `${before.length} filing(s) landed before the open` : `${win.length} filing(s) landed during the session`,
      filings: win.sort((x, y) => x.at - y.at).slice(0, 4).map((x) => ({ at: new Date(x.at).toISOString(), category: x.category, text: (x.text || '').slice(0, 120) })),
    });
  }

  const tally = {};
  for (const o of out) tally[o.verdict] = (tally[o.verdict] || 0) + 1;
  const pct = (n) => `${(100 * n / out.length).toFixed(1)}%`;
  const lines = [];
  const L = (s) => { lines.push(s); console.log(s); };
  L('');
  L(`bt-silent-filings · ${target.length} ${ALL ? 'big moves' : 'SILENT big moves'} · ${syms.length} symbols`);
  L('');
  L('WOULD PER-SYMBOL EXCHANGE POLLING HAVE CAUGHT THESE?');
  for (const k of ['FILED_BEFORE_OPEN', 'FILED_INTRADAY', 'NO_FILING', 'UNREACHABLE']) {
    L(`  ${k.padEnd(19)} ${String(tally[k] || 0).padStart(4)}  ${pct(tally[k] || 0).padStart(6)}`);
  }
  L('');
  L('  FILED_BEFORE_OPEN is the only set per-symbol polling turns into a usable warning.');
  L('  NO_FILING means the exchange had nothing: the cause is somewhere this repository');
  L('  does not look, and a per-symbol poller would not have found it either.');
  L('  UNREACHABLE is our own failure and is never counted as NO_FILING.');
  const cats = {};
  for (const o of out) for (const f of o.filings) cats[f.category || '(none)'] = (cats[f.category || '(none)'] || 0) + 1;
  L('');
  L('  filing categories seen in the window, most common first:');
  for (const [k, v] of Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 12)) L(`    ${String(v).padStart(3)}  ${k}`);
  L('');
  L('  the ones a poller would have warned about:');
  for (const o of out.filter((x) => x.verdict === 'FILED_BEFORE_OPEN').sort((a, b) => Math.abs(b.dayPct) - Math.abs(a.dayPct)).slice(0, 20)) {
    L(`    ${o.d}  ${o.s.padEnd(12)}${String(o.dayPct).padStart(7)}%  ${o.filings[0] ? o.filings[0].category : ''} @ ${o.filings[0] ? o.filings[0].at.slice(11, 16) : ''}Z`);
  }
  L('');
  L('grade: MEASURED against NSE\'s own per-symbol announcements endpoint, date-ranged.');

  const rep = path.join(__dirname, 'docs', 'reports', ALL ? 'silent-filings-all.txt' : 'silent-filings.txt');
  fs.mkdirSync(path.dirname(rep), { recursive: true });
  writeFileAtomicSync(rep, lines.join('\n') + '\n');
  writeFileAtomicSync(rep.replace(/\.txt$/, '.json'), JSON.stringify(out, null, 1));
  console.log(`\nwritten ${path.relative(__dirname, rep)}`);
}

main().catch((e) => { console.error(`bt-silent-filings failed: ${e.message}`); process.exit(1); });
