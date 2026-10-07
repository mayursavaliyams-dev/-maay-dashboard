#!/usr/bin/env node
'use strict';
/**
 * bt-news-same-session — re-score the news → price ledger on the window the
 * ledger should have used: the SAME session as the headline, not the day after.
 *
 *   node bt-news-same-session.js            (npm run news:same-session)
 *   node bt-news-same-session.js --limit 200
 *
 * docs/157 F7: `/api/agents/impact-accuracy` says 52% direction accuracy over
 * 1,164 events, but its scorer takes base = the last close ON OR BEFORE the news
 * date and outcome = the next session's close. For a headline at 11:00 the base
 * is that same day's close, so the reaction day is excluded and the ledger
 * measures next-day drift.
 *
 * THIS scorer, per row:
 *   published inside a session  entry = open of the first intraday bar at/after the timestamp,
 *                               exit  = close of the last bar of that IST day
 *   published outside a session entry = open of the first bar of the NEXT session,
 *                               exit  = close of the last bar of that session
 *   hit = sign(exit/entry − 1) matches the predicted direction
 *
 * Bars: Yahoo 15-minute for the last ~59 days, 1-hour before that (Yahoo's own
 * limits; the interval used is recorded per row). Rows whose publication date
 * is more than two days before the row was analysed are EXCLUDED — the outlet's
 * pubDate was stale (43 such rows, 5 from 2024) and the row was never "news"
 * when it was scored.
 *
 * Also measured, per symbol, from the same bars: the median |open→close| session
 * move over the window, so the news-session move can be read against what the
 * stock does on an ordinary day. Nothing here is a probability; n is printed
 * beside every number and no claim is made under n = 30.
 *
 * Output: printed, and written to docs/reports/news-same-session.txt.
 */
const fs = require('fs');
const path = require('path');
const { readJsonSync, writeFileAtomicSync } = require('./safe-write');

const args = process.argv.slice(2);
const LIMIT = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : Infinity;
const IST_MS = 330 * 60e3;
const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istMins = (ms) => { const d = new Date(ms + IST_MS); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const istDow = (ms) => new Date(ms + IST_MS).getUTCDay();
const OPEN = 9 * 60 + 15, CLOSE = 15 * 60 + 30;
const inSession = (ms) => istDow(ms) >= 1 && istDow(ms) <= 5 && istMins(ms) >= OPEN && istMins(ms) < CLOSE;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CACHE_DIR = path.join(require('os').tmpdir(), 'antigravity-news-same-session');

async function bars(yf, ysym, interval, from, to) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const key = path.join(CACHE_DIR, `${ysym}-${interval}-${istDate(from)}-${istDate(to)}.json`);
  const cached = readJsonSync(key, { fallback: null });
  if (Array.isArray(cached)) return cached;
  const r = await yf.chart(ysym, { period1: new Date(from), period2: new Date(to), interval });
  const q = (r.quotes || []).filter((b) => Number.isFinite(b.open) && Number.isFinite(b.close)).map((b) => ({ t: new Date(b.date).getTime(), o: b.open, c: b.close }));
  writeFileAtomicSync(key, JSON.stringify(q));
  await sleep(250);
  return q;
}

function score(row, b15, b1h) {
  const ts = row.ts;
  let entryTs, day;
  if (inSession(ts)) { entryTs = ts; day = istDate(ts); }
  else {
    /* next session's open */
    let d = ts;
    if (istMins(ts) >= CLOSE || istDow(ts) === 0 || istDow(ts) === 6) d = Date.parse(istDate(ts) + 'T00:00:00Z') - IST_MS + 86400e3 + OPEN * 60e3;
    else d = Date.parse(istDate(ts) + 'T00:00:00Z') - IST_MS + OPEN * 60e3;   // before the open, same day
    while (istDow(d) === 0 || istDow(d) === 6) d += 86400e3;
    entryTs = d; day = istDate(d);
  }
  const pick = (bs) => bs.filter((b) => istDate(b.t) === day);
  let dayBars = pick(b15), interval = '15m';
  if (!dayBars.length) { dayBars = pick(b1h); interval = '1h'; }
  if (!dayBars.length) return { status: 'UNRESOLVABLE', reason: `no intraday bars for ${day}` };
  const entry = dayBars.find((b) => b.t >= entryTs - 1) || null;
  if (!entry) return { status: 'UNRESOLVABLE', reason: `published ${new Date(ts).toISOString()} after the last bar of ${day}` };
  const exit = dayBars[dayBars.length - 1];
  if (exit.t <= entry.t) return { status: 'UNRESOLVABLE', reason: 'entry bar is the last bar of the session' };
  const pct = +(((exit.c / entry.o) - 1) * 100).toFixed(2);
  const hit = row.direction === 'UP' ? pct > 0 : row.direction === 'DOWN' ? pct < 0 : null;
  return { status: 'SCORED', day, interval, entry: entry.o, exit: exit.c, pct, hit, entryAt: new Date(entry.t).toISOString(), overnight: !inSession(ts) };
}

function sessionBaseline(b1h) {
  const byDay = new Map();
  for (const b of b1h) { const d = istDate(b.t); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(b); }
  const moves = [];
  for (const bs of byDay.values()) if (bs.length >= 3) moves.push(Math.abs((bs[bs.length - 1].c / bs[0].o - 1) * 100));
  moves.sort((a, b) => a - b);
  return moves.length ? { medianAbs: +moves[Math.floor(moves.length / 2)].toFixed(2), sessions: moves.length } : null;
}

async function main() {
  const file = path.join(__dirname, 'data', 'ai-agents-impact-history.json');
  const raw = readJsonSync(file, { fallback: null });
  const rows = Array.isArray(raw) ? raw : (raw && (raw.rows || raw.history)) || [];
  if (!rows.length) { console.log('UNEVALUABLE: no impact-history rows'); return; }
  const YahooFinance = require('yahoo-finance2').default;
  const yf = new YahooFinance({ suppressNotices: ['ripHistorical', 'yahooSurvey'] });

  const usable = [], excluded = { stalePubDate: 0, noDirection: 0, noSymbol: 0 };
  for (const r of rows) {
    if (!['UP', 'DOWN'].includes(r.direction)) { excluded.noDirection++; continue; }
    const sym = r.yahooSymbol || (r.stocks && r.stocks[0] ? `${r.stocks[0]}.NS` : null);
    if (!sym) { excluded.noSymbol++; continue; }
    const lagD = (Date.parse((r.analysedAt || '').slice(0, 10)) - Date.parse(r.date)) / 86400e3;
    if (!(lagD <= 2)) { excluded.stalePubDate++; continue; }
    usable.push({ ...r, ysym: sym });
  }
  const take = usable.slice(0, LIMIT);
  const bySym = new Map();
  for (const r of take) { if (!bySym.has(r.ysym)) bySym.set(r.ysym, []); bySym.get(r.ysym).push(r); }
  console.log(`rows ${rows.length} · usable ${usable.length} (excluded: stale pubDate ${excluded.stalePubDate}, no direction ${excluded.noDirection}, no symbol ${excluded.noSymbol}) · symbols ${bySym.size}`);

  const now = Date.now();
  const cut15 = now - 58 * 86400e3;
  const out = [], baselines = new Map(); let fetchErr = 0;
  let i = 0;
  for (const [ysym, rs] of bySym) {
    i++;
    const from = Math.min(...rs.map((r) => r.ts)) - 2 * 86400e3;
    let b15 = [], b1h = [];
    try {
      b1h = await bars(yf, ysym, '1h', Math.max(from, now - 395 * 86400e3), now);
      if (rs.some((r) => r.ts >= cut15)) b15 = await bars(yf, ysym, '15m', Math.max(from, cut15), now);
    } catch (e) { fetchErr++; for (const r of rs) out.push({ ...r, res: { status: 'UNRESOLVABLE', reason: `yahoo: ${e.message.slice(0, 80)}` } }); continue; }
    baselines.set(ysym, sessionBaseline(b1h));
    for (const r of rs) out.push({ ...r, res: score(r, b15, b1h) });
    if (i % 10 === 0) process.stdout.write(`  ${i}/${bySym.size} symbols\n`);
  }

  const scored = out.filter((o) => o.res.status === 'SCORED');
  const unres = out.filter((o) => o.res.status !== 'SCORED');
  const pct = (h, n) => (n ? (100 * h / n).toFixed(1) + '%' : 'n/a');
  const mean = (xs) => (xs.length ? +(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(2) : null);
  const lines = [];
  const L = (s) => { lines.push(s); console.log(s); };
  L(`\nnews-same-session · ${new Date().toISOString()}`);
  L(`scored ${scored.length} · unresolvable ${unres.length} (fetch errors ${fetchErr}) · window: same session as the headline (entry = first bar at/after publish, exit = session close)`);
  const slice = (label, xs) => {
    const n = xs.length, h = xs.filter((x) => x.res.hit).length;
    L(`  ${label.padEnd(22)} n=${String(n).padStart(4)}  direction right ${pct(h, n).padStart(6)}  mean|move| ${mean(xs.map((x) => Math.abs(x.res.pct))) ?? 'n/a'}%  mean(expected−actual) ${mean(xs.map((x) => Math.abs((x.expectedMovePct || 0) - Math.abs(x.res.pct)))) ?? 'n/a'} pp${n < 30 ? '  [n<30: no claim]' : ''}`);
  };
  slice('ALL (same session)', scored);
  slice('  intraday news', scored.filter((x) => !x.res.overnight));
  slice('  overnight news', scored.filter((x) => x.res.overnight));
  for (const d of ['UP', 'DOWN']) slice(`  ${d}`, scored.filter((x) => x.direction === d));
  for (const t of [...new Set(scored.map((x) => x.type))]) slice(`  ${t}`, scored.filter((x) => x.type === t));
  /* the ledger's own next-day figure on the same rows, for a like-for-like comparison */
  const withLedger = scored.filter((x) => x.hit !== null && x.hit !== undefined);
  L(`  ledger next-day figure on the SAME ${withLedger.length} rows: direction right ${pct(withLedger.filter((x) => x.hit).length, withLedger.length)}`);
  /* against the stock's ordinary session */
  const ratio = scored.map((x) => { const b = baselines.get(x.ysym); return b && b.medianAbs > 0 ? Math.abs(x.res.pct) / b.medianAbs : null; }).filter((v) => v !== null);
  ratio.sort((a, b) => a - b);
  if (ratio.length) L(`  |news-session move| / symbol's median |session move|: median ${ratio[Math.floor(ratio.length / 2)].toFixed(2)}×, p75 ${ratio[Math.floor(ratio.length * 0.75)].toFixed(2)}× (n=${ratio.length}) — 1.0× means a news day moved like any other day`);
  const byInt = {}; for (const x of scored) byInt[x.res.interval] = (byInt[x.res.interval] || 0) + 1;
  L(`  bars used: ${JSON.stringify(byInt)} · unresolvable reasons: ${JSON.stringify(unres.reduce((a, x) => { const k = x.res.reason.replace(/\d{4}-\d{2}-\d{2}/g, 'DATE').slice(0, 40); a[k] = (a[k] || 0) + 1; return a; }, {}))}`);
  L('  grade: MEASURED on Yahoo intraday bars; direction accuracy near 50% is what a coin does; no probability is claimed');
  const rep = path.join(__dirname, 'docs', 'reports', 'news-same-session.txt');
  fs.mkdirSync(path.dirname(rep), { recursive: true });
  writeFileAtomicSync(rep, lines.join('\n') + '\n');
  console.log(`\nwritten ${path.relative(__dirname, rep)}`);
}

main().catch((e) => { console.error(`news-same-session failed: ${e.message}`); process.exit(1); });
