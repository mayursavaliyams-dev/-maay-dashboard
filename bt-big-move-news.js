#!/usr/bin/env node
'use strict';
/**
 * bt-big-move-news — every big move an F&O stock actually made, and the news
 * behind it: was there one, was it ours, and did it arrive BEFORE the move.
 *
 *   node bt-big-move-news.js                  (npm run bigmove)
 *   node bt-big-move-news.js --pct 5          the "big" line (default 5%)
 *   node bt-big-move-news.js --symbols 40     fewer symbols, for a quick pass
 *
 * THE QUESTION, ASKED FROM THE OTHER END
 *
 * docs/157 and docs/159 asked "does our news predict a move?" and measured
 * 54.7% direction on a median move of 1.00× an ordinary day. This asks the
 * reverse, which is the question the owner actually wants answered: take the
 * moves that WERE big — 5%, 10%, 20% in one session — and look behind each one.
 *
 *   base rate      how many F&O sessions move ≥ N% at all
 *   attributed     how many of those had ANY item in our own archive naming the stock
 *   classified     …that our detector calls a lane event (M&A, order, regulatory, capital, results)
 *   leading        …published BEFORE the move could be entered:
 *                     overnight item  → before that session's open  (the gap is not catchable;
 *                                       the rest of the session is)
 *                     intraday item   → before 13:00 IST, so there is session left
 *   lagging        the headline's subject IS the move ("shares jump 11%") — not a cause
 *   silent         no item at all names the stock in the window. That is a statement about
 *                  OUR FEEDS, not about the world: a move with no news here may have been
 *                  filed on the exchange, reported in a paper we do not read, or driven by
 *                  flow. It is counted as SILENT, never as "no reason".
 *
 * Attribution uses the CURRENT alias table (news-engine.detectStocks, 207 of 210
 * symbols), not the `stocks[]` stored on the archived row, which came from the
 * 46-name table (docs/156).
 *
 * Prices: Yahoo daily bars, cached under the OS temp dir. gap = open/prevClose,
 * intraday = close/open, day = close/prevClose. The intraday number matters most:
 * the gap is not available to anyone who was not already positioned.
 *
 * NOTHING HERE IS A STRATEGY. It is a base rate with its denominator printed.
 */
const fs = require('fs');
const path = require('path');
const { readJsonSync, writeFileAtomicSync } = require('./safe-write');
const { detectStocks } = require('./news-engine');
const { EVENT_TYPES } = require('./agents-engine');
const foSpec = require('./fo-spec');

const args = process.argv.slice(2);
const argN = (flag, dflt) => (args.includes(flag) ? Number(args[args.indexOf(flag) + 1]) : dflt);
const BIG = argN('--pct', 5);
const MAX_SYMBOLS = argN('--symbols', Infinity);
const IST_MS = 330 * 60e3;
const istDate = (ms) => new Date(ms + IST_MS).toISOString().slice(0, 10);
const istMins = (ms) => { const d = new Date(ms + IST_MS); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const OPEN_MIN = 9 * 60 + 15;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CACHE = path.join(require('os').tmpdir(), 'antigravity-bigmove');
const r2 = (v) => Math.round(v * 100) / 100;

async function daily(yf, sym, from, to) {
  fs.mkdirSync(CACHE, { recursive: true });
  const f = path.join(CACHE, `${sym}-1d-${istDate(from)}-${istDate(to)}.json`);
  const hit = readJsonSync(f, { fallback: null });
  if (Array.isArray(hit)) return hit;
  const r = await yf.chart(`${sym}.NS`, { period1: new Date(from), period2: new Date(to), interval: '1d' });
  const q = (r.quotes || []).filter((b) => Number.isFinite(b.open) && Number.isFinite(b.close) && b.close > 0)
    .map((b) => ({ d: istDate(new Date(b.date).getTime()), o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume || null }));
  writeFileAtomicSync(f, JSON.stringify(q));
  await sleep(220);
  return q;
}

/* Round-up phrasings, observed in this archive. Matched on the TITLE only. */
const LIST_RE = /leads (gainers|losers)|top (gainers|losers)|gainers? (and|&) losers?|stocks to (buy|watch)|\d+\s+(stocks|midcap|smallcap|largecap|shares)|among \d+ companies|results today|f&o ban|market (wrap|close|live|today)|(sensex|nifty).{0,20}(today|close|live|rally|falls|gains)|buzzing stocks|stocks in (focus|news)|share market (live|today)/i;

/** Every archived item, re-attributed with the current alias table. */
function loadNews() {
  const dir = process.env.NEWS_STORE_DIR || path.join(__dirname, 'data', 'news');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^news-\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort() : [];
  const bySym = new Map();
  let items = 0;
  for (const f of files) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
      if (!line) continue;
      let a; try { a = JSON.parse(line); } catch (parseErr) { continue; }
      if (!a || !a.ts) continue;
      items++;
      const text = `${a.title}. ${a.summary || ''}`;
      const { stocks } = detectStocks(text);
      if (!stocks.length) continue;
      const t = text.toLowerCase();
      const ev = EVENT_TYPES.find((e) => e.kws.some((k) => t.includes(k))) || null;
      /* A LIST ARTICLE IS NOT A CATALYST.
         Caught by reading the first run's own output: KPITTECH's -17% session was
         attributed to "Genus Power Infrastructures Ltd leads losers in 'A' group",
         and KAYNES's +12.7% to "Paradeep Phosphates Ltd leads gainers in 'A' group".
         Both are market round-ups that happen to name the stock in a list. They
         inflate "there was news" without being a reason for anything. An item is
         BROAD when it names four or more F&O symbols, or reads like a round-up.
         Broad items are kept and counted separately — never as a catalyst. */
      const broad = stocks.length >= 4 || LIST_RE.test(a.title);
      const row = { ts: a.ts, title: a.title, source: a.sourceName || a.source, url: a.url,
                    type: ev ? ev.type : null, w: ev ? ev.w : null, nSyms: stocks.length, broad,
                    lagging: foSpec.laggingHeadline(a.title), impactScore: a.impactScore || 0 };
      for (const s of stocks) { if (!bySym.has(s)) bySym.set(s, []); bySym.get(s).push(row); }
    }
  }
  for (const list of bySym.values()) list.sort((x, y) => x.ts - y.ts);
  return { bySym, items, days: files.length, first: files[0] && files[0].slice(5, 15), last: files[files.length - 1] && files[files.length - 1].slice(5, 15) };
}

async function main() {
  const uni = require('./data/stock-universe.json').stocks.filter((r) => r.f === 1).map((r) => String(r.s).toUpperCase());
  const news = loadNews();
  if (!news.days) { console.log('UNEVALUABLE: no news archive on disk'); return; }
  const from = Date.parse(news.first + 'T00:00:00Z') - IST_MS;
  const to = Date.parse(news.last + 'T00:00:00Z') - IST_MS + 86400e3;
  const YahooFinance = require('yahoo-finance2').default;
  const yf = new YahooFinance({ suppressNotices: ['ripHistorical', 'yahooSurvey'] });
  const syms = uni.slice(0, MAX_SYMBOLS);
  console.log(`window ${news.first} → ${news.last} (${news.days} news days, ${news.items} items) · ${syms.length} F&O symbols · big = |move| ≥ ${BIG}%`);

  const moves = [];            // every session of every symbol
  const noPrice = [];
  let done = 0;
  for (const s of syms) {
    let bars;
    try { bars = await daily(yf, s, from - 5 * 86400e3, to); }
    catch (e) { noPrice.push(`${s}: ${e.message.slice(0, 40)}`); continue; }
    for (let i = 1; i < bars.length; i++) {
      const p = bars[i - 1], b = bars[i];
      if (!(p.c > 0) || !(b.o > 0)) continue;
      moves.push({ s, d: b.d,
        gapPct: r2((b.o / p.c - 1) * 100),
        intraPct: r2((b.c / b.o - 1) * 100),
        dayPct: r2((b.c / p.c - 1) * 100),
        rangePct: r2(((b.h - b.l) / p.c) * 100),
        open: b.o, close: b.c, prevClose: p.c });
    }
    if (++done % 25 === 0) process.stdout.write(`  ${done}/${syms.length} symbols\n`);
  }

  /* SESSIONS OUTSIDE THE NEWS WINDOW CANNOT HAVE NEWS.
     The first run counted sessions from five days before the archive's first day
     (the bars are fetched early only to supply a prevClose), so those moves were
     recorded as SILENT when the truth is that nothing was being collected yet.
     Clipped here; the count of what was dropped is printed. */
  const beforeClip = moves.length;
  const clipped = moves.filter((m) => m.d >= news.first && m.d <= news.last);
  moves.length = 0; moves.push(...clipped);
  const droppedOutOfWindow = beforeClip - moves.length;
  const sessions = moves.length;
  const bigs = moves.filter((m) => Math.abs(m.dayPct) >= BIG);
  const band = (lo, hi) => moves.filter((m) => Math.abs(m.dayPct) >= lo && (hi === null || Math.abs(m.dayPct) < hi));

  /* the news behind each big move */
  const OPEN_H = 9.25;
  for (const m of bigs) {
    const sessOpen = Date.parse(m.d + 'T00:00:00Z') - IST_MS + OPEN_MIN * 60e3;
    const prevCut = sessOpen - 24 * 3600e3;     // the 24 hours before this session's open, plus the session itself
    const sessClose = sessOpen + (15 * 60 + 30 - OPEN_MIN) * 60e3;
    const list = (news.bySym.get(m.s) || []).filter((n) => n.ts >= prevCut && n.ts <= sessClose);
    m.news = list;
    const narrow = list.filter((n) => !n.broad);
    m.any = narrow.length > 0;
    m.broadOnly = list.length > 0 && narrow.length === 0;
    const evs = narrow.filter((n) => n.type && !n.lagging);
    m.classified = evs.length > 0;
    m.leading = evs.filter((n) => n.ts < sessOpen || istMins(n.ts) < 13 * 60);
    m.lead = m.leading.length > 0;
    m.laggingOnly = narrow.length > 0 && evs.length === 0 && narrow.some((n) => n.lagging);
  }

  const pct = (n, d) => (d ? `${(100 * n / d).toFixed(1)}%` : 'n/a');
  const lines = [];
  const L = (s) => { lines.push(s); console.log(s); };
  L('');
  L(`bt-big-move-news · ${new Date().toISOString()}`);
  L(`sessions measured ${sessions} (${syms.length - noPrice.length} symbols priced, ${noPrice.length} not) · ${droppedOutOfWindow} symbol-sessions dropped as outside the news window`);
  L('');
  L('BASE RATE — how often an F&O stock moves this much in one session (close-to-close)');
  for (const [lo, hi] of [[3, 5], [5, 10], [10, 20], [20, null]]) {
    const b = band(lo, hi);
    const label = hi === null ? `≥ ${lo}%` : `${lo}–${hi}%`;
    const perSession = b.length / Math.max(1, new Set(moves.map((m) => m.d)).size);
    L(`  ${label.padEnd(8)} n=${String(b.length).padStart(5)}  ${pct(b.length, sessions).padStart(7)} of all symbol-sessions  · ${perSession.toFixed(1)} per trading day across the whole F&O universe`);
  }
  const perDay = new Map();
  for (const m of bigs) perDay.set(m.d, (perDay.get(m.d) || 0) + 1);
  const counts = [...perDay.values()].sort((a, b) => a - b);
  L(`  ≥ ${BIG}% happened on ${perDay.size} of ${new Set(moves.map((m) => m.d)).size} sessions · per day min ${counts[0] || 0}, median ${counts[Math.floor(counts.length / 2)] || 0}, max ${counts[counts.length - 1] || 0}`);
  L('');
  L(`THE NEWS BEHIND THE ${bigs.length} MOVES OF ≥ ${BIG}%  (window: 24 h before the open, through the close)`);
  const broadN = bigs.filter((m) => m.broadOnly).length;
  const anyN = bigs.filter((m) => m.any).length;
  const clsN = bigs.filter((m) => m.classified).length;
  const leadN = bigs.filter((m) => m.lead).length;
  const lagN = bigs.filter((m) => m.laggingOnly).length;
  const silent = bigs.length - anyN;   // includes the round-up-only rows, split out on the next lines
  L(`  any item naming the stock      ${String(anyN).padStart(5)}  ${pct(anyN, bigs.length).padStart(7)}`);
  L(`    …a classified lane event     ${String(clsN).padStart(5)}  ${pct(clsN, bigs.length).padStart(7)}`);
  L(`    …and it LED the move         ${String(leadN).padStart(5)}  ${pct(leadN, bigs.length).padStart(7)}   ← the only catchable set`);
  L(`    …only a report of the move   ${String(lagN).padStart(5)}  ${pct(lagN, bigs.length).padStart(7)}`);
  L(`  only a market round-up          ${String(broadN).padStart(5)}  ${pct(broadN, bigs.length).padStart(7)}   (names 4+ stocks or reads as a list — not a cause)`);
  L(`  SILENT — nothing in our feeds  ${String(silent - broadN).padStart(5)}  ${pct(silent - broadN, bigs.length).padStart(7)}   (a statement about our feeds, not about the world)`);
  L('');
  L('OF THE LEADING ONES — how much of the move was still available after the news');
  const lead = bigs.filter((m) => m.lead);
  const overnight = lead.filter((m) => m.leading.every((n) => n.ts < Date.parse(m.d + 'T00:00:00Z') - IST_MS + OPEN_MIN * 60e3));
  const intraday = lead.filter((m) => !overnight.includes(m));
  const mean = (xs) => (xs.length ? r2(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
  L(`  news before the open   n=${String(overnight.length).padStart(4)}  mean gap ${mean(overnight.map((m) => Math.abs(m.gapPct)))}%  mean REST-of-session ${mean(overnight.map((m) => Math.abs(m.intraPct)))}%  (the gap is gone before anyone can act)`);
  L(`  news during the day    n=${String(intraday.length).padStart(4)}  mean day ${mean(intraday.map((m) => Math.abs(m.dayPct)))}%  mean open→close ${mean(intraday.map((m) => Math.abs(m.intraPct)))}%`);
  const byType = {};
  for (const m of lead) for (const n of m.leading) byType[n.type] = (byType[n.type] || 0) + 1;
  L(`  event classes among them: ${JSON.stringify(byType)}`);
  L('');
  L(`DIRECTION — of the ${lead.length} leading cases, did the move go the way the class implies?`);
  const POS = /RESULT|ORDER|DEAL|CAPITAL|M&A/i;
  const dir = lead.map((m) => ({ up: m.dayPct > 0, expUp: m.leading.some((n) => POS.test(n.type)) }));
  const agree = dir.filter((x) => x.up === x.expUp).length;
  L(`  matched ${agree}/${dir.length} = ${pct(agree, dir.length)} — the class→direction rule is the detector's own, and it is crude${dir.length < 30 ? '  [n<30: no claim]' : ''}`);
  L('');
  L(`THE TWENTY LARGEST MOVES IN THE WINDOW, each with what our archive had`);
  for (const m of bigs.slice().sort((a, b) => Math.abs(b.dayPct) - Math.abs(a.dayPct)).slice(0, 20)) {
    const tag = m.lead ? 'LED' : m.classified ? 'late' : m.laggingOnly ? 'report-only' : m.any ? 'unclassified' : m.broadOnly ? 'round-up' : 'SILENT';
    /* THE ITEM THAT EARNED THE TAG, not the first one in the window.
       The first version of this printed news[0], so a row tagged LED could
       display an unrelated headline that happened to arrive earlier in the same
       24 hours — which made the output impossible to audit. */
    const show = (m.leading && m.leading[0]) || m.news.filter((n) => !n.broad && n.type)[0] || m.news.filter((n) => !n.broad)[0] || m.news[0] || null;
    const head = show ? `${show.title.slice(0, 66)}${show.lagging ? '  [reports the move]' : ''}${show.broad ? '  [round-up]' : ''}` : '—';
    L(`  ${m.d}  ${m.s.padEnd(12)} ${String(m.dayPct).padStart(7)}%  (gap ${String(m.gapPct).padStart(6)}%, open→close ${String(m.intraPct).padStart(6)}%)  ${tag.padEnd(12)} ${head}`);
  }
  L('');
  L('WHAT A MOVE LIKE THIS DOES TO AN OPTION [ESTIMATED — no historical stock-option premium archive exists here]');
  L('  An ATM option on a monthly expiry costs roughly 3–4% of spot for a typical F&O stock and has delta ≈ 0.5.');
  L(`  So a ${BIG}% spot move ≈ ${BIG} × 0.5 / 3.5 ≈ ${(BIG * 0.5 / 3.5 * 100).toFixed(0)}% on the premium, BEFORE the IV crush that follows a resolved event,`);
  L('  and before spread and brokerage. The repository has NO archive of single-stock option prices, so this is');
  L('  arithmetic on assumptions, not a measurement. It is ALSO too generous on three counts measured');
  L('  2026-09-16: the 3-4% cost holds near 30 days to expiry, and the sample median is 17 (cost 2.58%,');
  L('  so the same move returns +127%); the movers are the high-IV tail, not the universe median; and');
  L('  part of the 5% is the overnight gap, which no buyer holds at the prior close.');
  L('  data/stock-options/ DOES NOT EXIST and has never been written — the sweep only runs inside the');
  L('  live process and the bot has not been restarted since it was wired. Until it does, every option');
  L('  number here is arithmetic, and no completion date for a measured version can be claimed.');
  L('');
  L(`grade: MEASURED on Yahoo daily bars and this repository's own news archive. The SILENT share is bounded by our feeds only.`);
  if (noPrice.length) L(`  symbols with no price: ${noPrice.slice(0, 8).join(', ')}${noPrice.length > 8 ? ` +${noPrice.length - 8}` : ''}`);

  const rep = path.join(__dirname, 'docs', 'reports', `big-move-news-${BIG}pct.txt`);
  fs.mkdirSync(path.dirname(rep), { recursive: true });
  writeFileAtomicSync(rep, lines.join('\n') + '\n');
  const jsonOut = path.join(__dirname, 'docs', 'reports', `big-move-news-${BIG}pct.json`);
  writeFileAtomicSync(jsonOut, JSON.stringify(bigs.map((m) => ({ d: m.d, s: m.s, dayPct: m.dayPct, gapPct: m.gapPct, intraPct: m.intraPct,
    tag: m.lead ? 'LED' : m.classified ? 'LATE' : m.laggingOnly ? 'REPORT_ONLY' : m.any ? 'UNCLASSIFIED' : m.broadOnly ? 'ROUND_UP' : 'SILENT',
    lead: (m.leading && m.leading[0])
      ? { at: new Date(m.leading[0].ts).toISOString(), type: m.leading[0].type, title: m.leading[0].title, source: m.leading[0].source, nSyms: m.leading[0].nSyms }
      : null,
    news: m.news.slice(0, 3).map((n) => ({ at: new Date(n.ts).toISOString(), type: n.type, lagging: n.lagging, broad: n.broad, nSyms: n.nSyms, title: n.title, source: n.source })) })), null, 1));
  console.log(`\nwritten ${path.relative(__dirname, rep)} and ${path.relative(__dirname, jsonOut)}`);
}

main().catch((e) => { console.error(`bt-big-move-news failed: ${e.message}`); process.exit(1); });
