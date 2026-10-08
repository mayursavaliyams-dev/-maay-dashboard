#!/usr/bin/env node
/**
 * tools/move-watch-board.js — "which stock options may MOVE next session, and what does AmiBroker say".
 *
 *   node tools/move-watch-board.js [session=YYYY-MM-DD] [--json]
 *   (default session: today on a weekday until 15:30 IST, otherwise the next weekday)
 *
 * Owner, 2026-10-09: "news thi kya stock option ma move aavse, AmiBroker ma eno su signal che,
 * next saro bani shake eva option suggest karo". A thin CLI over ../move-watch.js, which joins
 * what docs/193 MEASURED, nothing else:
 *   - results board meeting: the session AFTER the meeting moves >=5% 11.5x more often than other
 *     stock-days (docs/193 S4, 12 years); the meeting day itself 2.9x.
 *   - ATM IV level: the single best ranker of tomorrow's movers (IV-only top-5 = 4.9x) — and the
 *     reason buying is expensive. Stale quotes (ATM spread > 5%) give fake IV and are excluded.
 *   - option OI change % and volume surge add ~2x beyond IV.
 *   - news: docs/160-161 found news does NOT lead moves (3 of 187); shown as context only.
 * Direction is NOT predicted by any of these. The AmiBroker side (BUY/SELL from the owner's AFL)
 * is shown as-is, with its age, because it is the only direction column and it is unmeasured.
 * The same board is served at /api/move-watch and drawn on /move-watch.html.
 *
 * Read-only: bt-data/board-meetings.json, data/stock-options/<day>.jsonl, data/news-panel/,
 * GET /api/ami-signals on the running bot. Writes nothing.
 */
'use strict';
const path = require('path');
const mw = require(path.join(__dirname, '..', 'move-watch.js'));
const ROOT = path.join(__dirname, '..');

(async () => {
  const arg = process.argv.slice(2).find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
  const amiFetch = async () => {
    const r = await fetch('http://127.0.0.1:3000/api/ami-signals', { signal: AbortSignal.timeout(20000) });
    return r.json();
  };
  const out = await mw.build({ root: ROOT, session: arg || undefined, amiFetch, limit: 25 });
  if (!out.ok) { console.error(out.error); process.exit(1); }
  if (process.argv.includes('--json')) { console.log(JSON.stringify(out, null, 1)); return; }
  const m = out.meta;
  const amiUpdated = m.ami.ok ? m.ami.updated : 'UNAVAILABLE: ' + m.ami.error;
  const upcoming = out.upcoming.filter((u) => u.meetingDate >= out.session);
  console.log(`UPCOMING RESULTS (announced) ${out.session}..${out.horizon}: ` + upcoming.map((u) => `${u.sym} ${u.meetingDate.slice(5)}->${u.reaction.slice(5)}`).join(', '));
  console.log(`MOVE WATCH for ${out.session} · option snapshot ${m.optionSnapshotDay} · AmiBroker export ${amiUpdated} · results-linked F&O stocks ${m.meetings}`);
  for (const r of out.rows) {
    const t = r.newsTop[0] ? String(r.newsTop[0].title).slice(0, 70) : '';
    console.log(`${String(r.score).padStart(2)} ${r.sym.padEnd(12)} spot ${r.spot} ATM ${r.atm} CE ${r.ce} PE ${r.pe} spr ${r.spreadCe}/${r.spreadPe}% | ${r.why.join('; ')} | ami ${r.ami ? r.ami.side + ' ' + r.ami.tf + ' ' + r.ami.at : '-'} | news ${r.news} ${t}`);
  }
})();
