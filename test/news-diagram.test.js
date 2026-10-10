'use strict';
/* @test:unit @test:integration @test:failure @test:rollback — the live news diagram (news-diagram.js, docs/220,
   owner's spec 7A §F). Everything runs in temp folders with a fixed clock; the real data/ is never touched. */
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const ND = require('../news-diagram.js');
const NDL = require('../public/js/news-diagram-logic.js');
const at = (d, hh, mm, ss = 0) => Date.parse(`${d}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}+05:30`);
const cfg = ND.loadConfig();

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nd-test-'));
const holidayFile = path.join(root, 'holidays.json');
fs.writeFileSync(holidayFile, JSON.stringify({ holidays: [{ date: '2026-10-20', name: 'Dussehra' }] }));
let clock = at('2026-10-12', 10, 0);
const STUB = {
  classify: (c) => (/order|result|outcome/i.test(String(c)) ? { verdict: 'MAPPED', type: 'ORDER / RESULT' } : /trading window/i.test(String(c)) ? { verdict: 'NOT_A_CATALYST' } : { verdict: 'UNMAPPED' }),
  sentiment: (t) => { const b = (String(t).match(/wins|surges|beats|rally/gi) || []).length, s = (String(t).match(/falls|loss|downgrade|probe/gi) || []).length; return b > s ? { score: 50, label: 'BULLISH' } : s > b ? { score: -50, label: 'BEARISH' } : { score: 0, label: 'NEUTRAL' }; },
  titleStocks: (t) => ['INFY', 'TCS', 'LT', 'HDFCBANK'].filter((s) => new RegExp(`\\b${s === 'INFY' ? 'Infosys' : s === 'LT' ? 'L&T|Larsen' : s === 'HDFCBANK' ? 'HDFC Bank' : s}\\b`, 'i').test(t)),
  foSymbols: () => ['INFY', 'TCS', 'LT', 'HDFCBANK'],
};
function world(name, extra = {}) {
  const dir = path.join(root, name, 'news-report'), panelDir = path.join(root, name, 'news-panel');
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(panelDir, { recursive: true });
  const mk = (o = {}) => ND.create({ dir, panelDir, holidayFile, now: () => clock, ...STUB, ...extra, ...o });
  const row = (o) => ({ src: 'nse-ann', srcName: 'NSE announcements (RSS)', kind: 'FILING', text: null, link: null, company: null, symbols: [], fo: true, category: null, score: 4, base: 4, sign: '±', side: 'WAIT', tone: 0, flags: [], ...o });
  const put = (o) => { const r = row(o); const day = new Date(r.seen + 5.5 * 3600e3).toISOString().slice(0, 10); const line = JSON.stringify(r) + '\n'; fs.appendFileSync(path.join(panelDir, `${day}.jsonl`), line); return Buffer.byteLength(line); };
  return { dir, panelDir, mk, put };
}
const live = (dir, D) => JSON.parse(fs.readFileSync(path.join(dir, `${D}-live.json`), 'utf8'));
const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch (_) { return []; } };

(async () => {
  console.log('news-diagram\n');

  /* ── config and calendar ── */
  ok(cfg.slots.length === 4 && cfg.rollAt === '15:30' && cfg.finalAt === '21:00' && cfg.blockedRunsToBackoff === 3 && cfg.backoffMin === 15 && cfg.pollSec === 60,
    'config/news-diagram.json carries the schedule and every threshold (no number lives only in code)');
  assert.throws(() => ND.loadConfig(holidayFile)); n++; console.log('  ✓ a config file missing its keys stops the builder loudly (never a silent default)');
  {
    const E = world('cal').mk();
    ok(E.windowDayOf(at('2026-10-09', 14, 0)) === '2026-10-09' && E.windowDayOf(at('2026-10-09', 15, 31)) === '2026-10-12' && E.windowDayOf(at('2026-10-10', 11, 0)) === '2026-10-12',
      'window rule: Friday 14:00 → Friday; Friday 15:31 and Saturday → Monday');
    ok(E.windowDayOf(at('2026-10-19', 16, 0)) === '2026-10-21' && E.windowOf('2026-10-21').from === at('2026-10-19', 15, 30) && E.windowOf('2026-10-21').to === at('2026-10-21', 15, 30),
      'a holiday (20-10, from the holiday file) is skipped: Monday 16:00 belongs to Wednesday, whose window starts Monday 15:30');
  }

  /* ── schedules skip holidays and Sundays; slots pick the right groups ── */
  {
    const w = world('sched'); const E = w.mk();
    clock = at('2026-10-11', 10, 0); ok((await E.tick()).why === 'Sunday', 'Sunday: the builder does not run');
    clock = at('2026-10-20', 10, 0); ok((await E.tick()).why === 'exchange holiday', 'an exchange holiday (config/market-holidays.json): the builder does not run');
    clock = at('2026-10-12', 7, 30); ok((await E.tick()).why === 'outside the builder schedule', '07:30: outside the schedule (05:40 is the existing news-speed build)');
    clock = at('2026-10-10', 10, 0); ok((await E.tick()).kind === 'catch-up', 'Saturday is a builder day: the first tick is the catch-up run');
    clock = at('2026-10-12', 10, 0); await E.run(ND.GROUPS, 'scheduled', clock);
    clock = at('2026-10-12', 10, 2, 5); ok(E.dueGroups(clock).sort().join() === 'nse,other,results', 'market hours, 2 min later: NSE feeds + regulators due, newspapers not');
    clock = at('2026-10-12', 10, 10, 5); ok(E.dueGroups(clock).includes('media'), 'market hours, 10 min later: newspapers due');
    clock = at('2026-10-13', 8, 30); ok(E.dueGroups(clock).sort().join() === 'media,nse,other,results', 'pre-open 08:00–09:15: every group every 5 min');
    await E.run(ND.GROUPS, 'scheduled', at('2026-10-12', 16, 0)); clock = at('2026-10-12', 16, 10, 5);
    ok(E.dueGroups(clock).sort().join() === 'media,results', 'evening 15:30–21:00: results + newspapers only');
    ok(E.nextRunAt(at('2026-10-11', 12, 0)) === at('2026-10-12', 8, 0), 'next run after a Sunday noon: Monday 08:00');
  }

  /* ── incremental merge: never duplicates, never deletes; re-score only changed stocks ── */
  {
    const w = world('merge'); const E = w.mk(); const D = '2026-10-12';
    clock = at(D, 10, 0);
    w.put({ id: 'a1', at: at(D, 9, 50), seen: at(D, 9, 51), title: 'Infosys Limited — Bagging/Receiving of orders', text: 'Infosys wins a large order', category: 'Bagging/Receiving of orders', symbols: ['INFY'], link: 'https://nse/a1.pdf' });
    w.put({ id: 'd1', src: 'nse-deals', srcName: 'NSE bulk / block deals', kind: 'DEAL', at: at(D, 9, 55), seen: at(D, 9, 56), title: 'BLOCK deal: Fund SELL 1,00,000 TCS @ 3900', symbols: ['TCS'], sign: '−' });
    w.put({ id: 'x1', at: at(D, 9, 57), seen: at(D, 9, 58), title: 'Infosys Limited — Trading Window', category: 'Trading Window', symbols: ['INFY'] });
    w.put({ id: 'law', src: 'et-markets', srcName: 'ET Markets', kind: 'MEDIA', at: at(D, 9, 58), seen: at(D, 9, 59), title: 'Shareholder alert: investors who lost money in HDFC Bank', symbols: ['HDFCBANK'] });
    const r1 = await E.run(ND.GROUPS, 'scheduled', clock);
    let doc = live(w.dir, D); const infy = () => doc.rows.find((r) => r.symbol === 'INFY'), tcs = () => doc.rows.find((r) => r.symbol === 'TCS');
    ok(doc.rows.length === 2 && infy().count === 1 && tcs().count === 1 && !doc.rows.find((r) => r.symbol === 'HDFCBANK'), 'first run: INFY order filing and TCS block deal in; the trading-window filing and the law-firm ad are left out (news-speed\'s rule)');
    ok(infy().side === 'CALL' && infy().score >= 6 && tcs().sign === '−' && r1.changedSymbols.sort().join() === 'INFY,TCS', `scored by news-speed's scoreOf: INFY ${infy().score}/10 ${infy().side}, TCS sign ${tcs().sign}`);
    const before = JSON.stringify(infy().items), tcsHist = tcs().history.length, tcsChanged = tcs().changedAt;
    /* the same item again (same id), the same story from a second feed (same headline key), a copy flagged by the panel */
    clock = at(D, 10, 2, 10);
    w.put({ id: 'a1', at: at(D, 9, 50), seen: at(D, 10, 1), title: 'Infosys Limited — Bagging/Receiving of orders', text: 'Infosys wins a large order', category: 'Bagging/Receiving of orders', symbols: ['INFY'], link: 'https://nse/a1.pdf' });
    w.put({ id: 'a1-copy', at: at(D, 9, 50), seen: at(D, 10, 1), title: 'Infosys Limited — Bagging/Receiving of orders', text: 'Infosys wins a large order', category: 'Bagging/Receiving of orders', symbols: ['INFY'], link: 'https://nse/a1.pdf' });
    w.put({ id: 'dup', src: 'mint-markets', srcName: 'Mint Markets', kind: 'MEDIA', at: at(D, 10, 0), seen: at(D, 10, 1), title: 'Infosys wins order, shares rally', symbols: ['INFY'], duplicateOf: 'zz' });
    const r2 = await E.run(ND.GROUPS, 'scheduled', clock); doc = live(w.dir, D);
    ok(infy().count === 1 && JSON.stringify(infy().items) === before && r2.changedSymbols.length === 0, 'the same item (same id, same PDF / headline, or a flagged copy) is never added twice; nothing changed, nothing re-scored');
    /* a new newspaper story about INFY only */
    clock = at(D, 10, 12, 10);
    w.put({ id: 'm1', src: 'et-markets', srcName: 'ET Markets', kind: 'MEDIA', at: at(D, 10, 5), seen: at(D, 10, 6), title: 'Infosys surges after big deal win', symbols: ['INFY'], link: 'https://et/m1' });
    const r3 = await E.run(['media'], 'scheduled', clock); doc = live(w.dir, D);
    ok(infy().count === 2 && infy().items[0].id === 'a1' && JSON.stringify(infy().items[0]) === JSON.stringify(JSON.parse(before)[0]), 'a new item is appended; the earlier item is still there, byte for byte (never deleted or rewritten)');
    ok(r3.changedSymbols.join() === 'INFY' && infy().history.length === 2 && tcs().history.length === tcsHist && tcs().changedAt === tcsChanged,
      'only INFY (the stock with a new item) is re-scored: its history[] gains {at, score, sign, side, reason}; TCS is untouched');
    ok(['at', 'score', 'sign', 'side', 'reason'].every((k) => k in infy().history[1]) && /\+1 new: Infosys surges/.test(infy().history[1].reason), 'history row carries the reason (the new item and its source)');
    /* the run log */
    const runs = lines(path.join(w.dir, `${D}-runs.jsonl`));
    ok(runs.length && runs.every((x) => x.source && x.start && x.end && Number.isInteger(x.newItems) && ['OK', 'EMPTY', 'BLOCKED', 'ERROR'].includes(x.status)), `every run line is {source, start, end, newItems, status OK/EMPTY/BLOCKED/ERROR} (${runs.length} lines)`);
    ok(runs.every((x) => x.collector === null && /health unavailable/.test(x.note)), 'no collector health given: the line says so (null, never a fake 0 or OK)');
    /* the score event for the alerts engine: P1 when the filing is not yet in a newspaper */
    const ev = lines(path.join(w.dir, `diagram-events-${D}.jsonl`));
    const s1 = ev.find((e) => e.type === 'score' && e.symbol === 'INFY' && e.itemId === 'a1'), s2 = ev.find((e) => e.type === 'score' && e.itemId === 'm1');
    ok(s1 && s1.rawFiling === true && s2 && s2.rawFiling === false, 'score events: the raw NSE filing (no newspaper yet) is marked rawFiling → P1; the newspaper story is not');
    /* a side flip */
    clock = at(D, 10, 22, 10);
    w.put({ id: 'm2', src: 'et-markets', srcName: 'ET Markets', kind: 'MEDIA', at: at(D, 10, 15), seen: at(D, 10, 16), title: 'Infosys falls on probe, loss widens, downgrade', symbols: ['INFY'], link: 'https://et/m2' });
    w.put({ id: 'm3', src: 'bl-markets', srcName: 'BusinessLine Markets', kind: 'MEDIA', at: at(D, 10, 16), seen: at(D, 10, 17), title: 'Infosys falls further as probe widens, downgrade', symbols: ['INFY'], link: 'https://bl/m3' });
    w.put({ id: 'm4', src: 'mint-markets', srcName: 'Mint Markets', kind: 'MEDIA', at: at(D, 10, 17), seen: at(D, 10, 18), title: 'Infosys loss: brokerages downgrade, stock falls', symbols: ['INFY'], link: 'https://mint/m4' });
    await E.run(['media'], 'scheduled', clock); doc = live(w.dir, D);
    const flip = doc.changes.find((c) => c.symbol === 'INFY');
    ok(flip && flip.from === 'CALL' && flip.to === 'PUT' && /→/.test(flip.score) && flip.link, `side flip recorded in the Changes feed: ${flip && `${flip.from} → ${flip.to} (${flip.score})`}, with reason and link`);
    ok(lines(path.join(w.dir, `diagram-events-${D}.jsonl`)).some((e) => e.type === 'flip' && e.symbol === 'INFY' && e.to === 'PUT'), 'the flip is an event for alerts-engine rule 28');

    /* view: full, delta, unchanged (the 60 s fallback poll) */
    const full = E.view(D); const u = full.updatedAt;
    ok(full.ok && full.status === 'LIVE' && full.rows.length === 2 && full.ranks.length === 2 && /Context, not a signal/.test(full.note), 'GET …/diagram: full payload, LIVE, ranks, and the "context, not a signal" note');
    ok(E.view(D, { since: u }).unchanged === true, '?since=<updatedAt> with nothing new → { unchanged: true } (cheap poll)');
    clock = at(D, 10, 32, 10);
    w.put({ id: 'd2', src: 'nse-deals', srcName: 'NSE bulk / block deals', kind: 'DEAL', at: at(D, 10, 30), seen: at(D, 10, 31), title: 'BULK deal: Fund BUY 2,00,000 TCS @ 3910', symbols: ['TCS'], sign: '+' });
    await E.run(['nse'], 'scheduled', clock);
    const dl = E.view(D, { since: u });
    ok(dl.delta === true && dl.rows.length === 1 && dl.rows[0].symbol === 'TCS' && dl.ranks.length === 2, 'after one new TCS item the delta carries only the TCS row (plus every rank for the re-sort)');
  }

  /* ── safe-write: a kill mid-write never leaves a broken live file ── */
  {
    const w = world('kill'); const E = w.mk(); const D = '2026-10-12';
    clock = at(D, 11, 0);
    w.put({ id: 'k1', at: at(D, 10, 50), seen: at(D, 10, 51), title: 'Larsen & Toubro — Bagging/Receiving of orders', category: 'Bagging/Receiving of orders', text: 'L&T wins order', symbols: ['LT'] });
    await E.run(ND.GROUPS, 'scheduled', clock);
    const good = fs.readFileSync(path.join(w.dir, `${D}-live.json`), 'utf8');
    /* 1. a writer killed after writing half a temp file: the temp is an orphan, the live file is untouched */
    fs.writeFileSync(path.join(w.dir, `.${D}-live.json.tmp-99999-abc-0`), good.slice(0, 40));
    /* 2. the rename fails (disk error) during the next run */
    w.put({ id: 'k2', at: at(D, 10, 55), seen: at(D, 10, 56), title: 'Larsen & Toubro — Outcome of Board Meeting', category: 'Outcome of Board Meeting', text: 'L&T board approves', symbols: ['LT'] });
    const real = fs.renameSync; fs.renameSync = () => { const e = new Error('EIO: simulated crash'); e.code = 'EIO'; throw e; };
    let r; try { clock = at(D, 11, 2, 10); r = await E.run(ND.GROUPS, 'scheduled', clock); } finally { fs.renameSync = real; }
    const after = fs.readFileSync(path.join(w.dir, `${D}-live.json`), 'utf8');
    ok(r === null && after === good && JSON.parse(after).rows[0].count === 1, 'a failed write mid-run leaves the previous live file byte-identical and readable (temp + rename)');
    ok(lines(path.join(w.dir, `diagram-events-${D}.jsonl`)).some((e) => e.type === 'builder' && /simulated crash/.test(e.error)) && lines(path.join(w.dir, `${D}-runs.jsonl`)).some((x) => x.source === 'builder' && x.status === 'ERROR'),
      'the builder error is logged (run line ERROR) and written as an event for alerts-engine rule 29 (P5)');
    clock = at(D, 11, 4, 10); await E.run(ND.GROUPS, 'scheduled', clock);
    ok(live(w.dir, D).rows[0].count === 2, 'the next run writes the item the failed run had merged (nothing lost)');
    const removed = require('../safe-write').cleanupTemp(w.dir);
    ok(removed.length === 1 && /tmp-99999/.test(removed[0]), 'the orphan temp file of the killed writer is found and removed by safe-write.cleanupTemp');
    /* a restart after the crash re-reads from the last persisted offset: no duplicates */
    const E2 = w.mk(); clock = at(D, 11, 10); await E2.tick();
    ok(live(w.dir, D).rows[0].count === 2 && live(w.dir, D).rows[0].items.length === 2, 'a restart re-reads from the persisted offset and the ids keep it duplicate-free');
  }

  /* ── roll-over at 15:30, freeze at 21:00 ── */
  {
    const w = world('roll'); const E = w.mk(); const D = '2026-10-12', N = '2026-10-13';
    clock = at(D, 15, 40);
    w.put({ id: 'r1', at: at(D, 15, 29), seen: at(D, 15, 35), title: 'Infosys Limited — Financial Result Updates', category: 'Financial Result Updates', text: 'Infosys beats estimates', symbols: ['INFY'], kind: 'RESULT', src: 'nse-results', srcName: 'NSE financial results (RSS)' });
    w.put({ id: 'r2', at: at(D, 15, 31), seen: at(D, 15, 36), title: 'TCS Limited — Financial Result Updates', category: 'Financial Result Updates', text: 'TCS beats estimates', symbols: ['TCS'], kind: 'RESULT', src: 'nse-results', srcName: 'NSE financial results (RSS)' });
    await E.run(ND.GROUPS, 'scheduled', clock);
    ok(live(w.dir, D).rows.map((r) => r.symbol).join() === 'INFY' && live(w.dir, N).rows.map((r) => r.symbol).join() === 'TCS', 'roll-over: a result published 15:29 stays in Monday\'s window; 15:31 opens Tuesday\'s');
    clock = at(D, 21, 0, 5);
    const t = await E.tick();
    ok(t.kind === 'final' && t.frozen.includes(D) && fs.existsSync(path.join(w.dir, `${D}-final.json`)) && live(w.dir, D).status === 'FINAL' && live(w.dir, N).status === 'LIVE',
      '21:00: one final run of every group, then Monday is frozen to <day>-final.json; Tuesday stays LIVE');
    const frozen = fs.readFileSync(path.join(w.dir, `${D}-final.json`), 'utf8');
    clock = at(D, 21, 30);
    w.put({ id: 'late', at: at(D, 15, 0), seen: at(D, 21, 25), title: 'Infosys Limited — Bagging/Receiving of orders', category: 'Bagging/Receiving of orders', text: 'late filing', symbols: ['INFY'], link: 'https://nse/late.pdf' });
    await E.run(ND.GROUPS, 'scheduled', clock);
    ok(fs.readFileSync(path.join(w.dir, `${D}-final.json`), 'utf8') === frozen && live(w.dir, N).late === 1, 'an item for a frozen day is counted as late on the open window, never written into the final file');
    ok(E.days().map((d) => `${d.day}:${d.status}`).join() === `${N}:LIVE,${D}:FINAL`, 'the day picker lists LIVE / FINAL');
    const html = fs.readFileSync(path.join(w.dir, `${D}.html`), 'utf8');
    ok(/name="generator" content="news-diagram"/.test(html) && /\(final\)<\/h2>/.test(html) && /Context, not a signal/.test(html), 'the standalone <day>.html is regenerated as the FINAL copy with the honesty note');
  }

  /* ── cloud copy: at most once per htmlEveryMin, the 05:40 copy kept ── */
  {
    const w = world('html'); const E = w.mk(); const D = '2026-10-12';
    fs.writeFileSync(path.join(w.dir, `${D}.html`), '<!doctype html><meta charset="utf-8"><title>News Report</title><h2>F&amp;O News Report — 05:40 build</h2>');
    clock = at(D, 12, 0); w.put({ id: 'h1', at: at(D, 11, 58), seen: at(D, 11, 59), title: 'Infosys Limited — Bagging/Receiving of orders', category: 'Bagging/Receiving of orders', text: 'Infosys wins', symbols: ['INFY'] });
    await E.run(ND.GROUPS, 'scheduled', clock);
    const first = E._state().lastHtmlAt[D];
    ok(/05:40 build/.test(fs.readFileSync(path.join(w.dir, `${D}-0540.html`), 'utf8')) && /generator" content="news-diagram/.test(fs.readFileSync(path.join(w.dir, `${D}.html`), 'utf8')), 'the 05:40 HTML is kept once as <day>-0540.html, then <day>.html becomes the live copy');
    clock = at(D, 12, 4); w.put({ id: 'h2', at: at(D, 12, 2), seen: at(D, 12, 3), title: 'TCS Limited — Bagging/Receiving of orders', category: 'Bagging/Receiving of orders', text: 'TCS wins', symbols: ['TCS'] });
    await E.run(ND.GROUPS, 'scheduled', clock);
    ok(E._state().lastHtmlAt[D] === first, 'a second change 4 min later does not rewrite the HTML (max once per 10 min)');
    clock = at(D, 12, 11); w.put({ id: 'h3', at: at(D, 12, 9), seen: at(D, 12, 10), title: 'Larsen & Toubro — Bagging/Receiving of orders', category: 'Bagging/Receiving of orders', text: 'L&T wins', symbols: ['LT'] });
    await E.run(ND.GROUPS, 'scheduled', clock);
    ok(E._state().lastHtmlAt[D] === clock && /TCS/.test(fs.readFileSync(path.join(w.dir, `${D}.html`), 'utf8')), '11 min later it is rewritten, with everything since');
  }

  /* ── BLOCKED 3 runs in a row → back off to 15 min + P5 event ── */
  {
    let hstate = 'FAIL';
    const w = world('block'); const E = w.mk({ health: async () => [{ key: 'nse-ann', name: 'NSE announcements (RSS)', kind: 'FILING', everySec: 60, state: hstate, lastOkAt: null, lastNewAt: null, error: hstate === 'FAIL' ? 'HTTP 403: Access Denied' : null }] });
    const D = '2026-10-12';
    for (let i = 0; i < 3; i++) { clock = at(D, 11, i * 2); await E.run(['nse'], 'scheduled', clock); }
    const runs = lines(path.join(w.dir, `${D}-runs.jsonl`)).filter((x) => x.source === 'nse-ann');
    ok(runs.length === 3 && runs.every((x) => x.status === 'BLOCKED' && x.collector && x.collector.state === 'FAIL'), 'a collector failing with HTTP 403 is BLOCKED in the run log');
    ok(lines(path.join(w.dir, `diagram-events-${D}.jsonl`)).filter((e) => e.type === 'feed').length === 1, 'the third BLOCKED in a row writes ONE feed event (alerts-engine rule 29, P5)');
    w.put({ id: 'b1', at: at(D, 11, 5), seen: at(D, 11, 5), title: 'Infosys Limited — Bagging/Receiving of orders', category: 'Bagging/Receiving of orders', text: 'Infosys wins', symbols: ['INFY'] });
    clock = at(D, 11, 6); await E.run(['nse'], 'scheduled', clock);
    ok(E._pending().length === 1 && !fs.existsSync(path.join(w.dir, `${D}-live.json`)) || (live(w.dir, D).rows.length === 0 && E._pending().length === 1), 'backed off: inside 15 min the source is not read; its row waits (nothing is lost)');
    clock = at(D, 11, 20); hstate = 'OK'; await E.run(['nse'], 'scheduled', clock);
    ok(live(w.dir, D).rows.length === 1 && E._state().blockedRuns['nse-ann'] === 0, 'after 15 min it is read again; OK resets the BLOCKED count');
  }

  /* ── catch-up after a PC restart: ONE incremental run, not a rebuild ── */
  {
    const w = world('restart'); const D = '2026-10-12';
    const E1 = w.mk(); clock = at(D, 9, 0);
    for (let i = 0; i < 20; i++) w.put({ id: 'c' + i, at: at(D, 8, 10 + i), seen: at(D, 8, 11 + i), title: `Infosys Limited — Bagging/Receiving of orders ${i}`, category: 'Bagging/Receiving of orders', text: `Infosys order ${i}`, symbols: ['INFY'], link: `https://nse/c${i}.pdf` });
    await E1.tick(); const rows1 = live(w.dir, D).rows;
    /* the PC is off 09:00 → 11:00; two new items arrive in the panel file meanwhile */
    const bytes = w.put({ id: 'n1', at: at(D, 10, 0), seen: at(D, 10, 1), title: 'TCS Limited — Bagging/Receiving of orders', category: 'Bagging/Receiving of orders', text: 'TCS order', symbols: ['TCS'] })
      + w.put({ id: 'n2', src: 'et-markets', srcName: 'ET Markets', kind: 'MEDIA', at: at(D, 10, 30), seen: at(D, 10, 31), title: 'TCS wins big deal', symbols: ['TCS'], link: 'https://et/n2' });
    const E2 = w.mk(); clock = at(D, 11, 0);
    const c = await E2.tick();
    const runLines = lines(path.join(w.dir, `${D}-runs.jsonl`)).filter((x) => x.mode === 'catch-up');
    ok(c.kind === 'catch-up' && E2.S.runs === 1 && E2.S.bytesRead === bytes, `restart at 11:00: one catch-up run that read only the ${bytes} new bytes (not the whole file again)`);
    const doc = live(w.dir, D);
    ok(doc.rows.find((r) => r.symbol === 'INFY').count === rows1.find((r) => r.symbol === 'INFY').count && doc.rows.find((r) => r.symbol === 'TCS').count === 2, 'nothing rebuilt: INFY keeps its items, TCS gets the two new ones');
    ok(runLines.length >= 2 && runLines.every((x) => x.mode === 'catch-up'), 'the catch-up is logged as such');
    clock = at(D, 11, 0, 20); ok((await E2.tick()).kind === 'idle', 'the next tick 20 s later: nothing due (no second catch-up)');
  }

  /* ── push: in place / polling fallback / Pause-Live (the page's logic) ── */
  {
    const st = NDL.createStore(); const s = st.s;
    const full = { ok: true, day: '2026-10-12', status: 'LIVE', updatedAt: 100, lastRunAt: 100, rows: [{ symbol: 'INFY', score: 6, side: 'CALL', count: 1, items: [] }, { symbol: 'TCS', score: 5, side: 'WAIT', count: 1, items: [] }], ranks: [['INFY', 1, null], ['TCS', 2, null]], changes: [] };
    st.apply(full); s.view.drawer = 'INFY'; s.view.zoom = '2h'; s.view.side = 'CALL';
    const obj = s.rows.get('INFY');
    const r = st.apply({ ok: true, day: '2026-10-12', delta: true, updatedAt: 200, rows: [{ symbol: 'INFY', score: 8, side: 'CALL', count: 2, items: [] }], ranks: [['INFY', 1, 1], ['TCS', 2, 2]] });
    ok(s.rows.get('INFY') === obj && obj.score === 8 && r.changed.join() === 'INFY' && s.rows.size === 2, 'a delta updates the row object IN PLACE (same object) and keeps the other rows');
    ok(s.view.drawer === 'INFY' && s.view.zoom === '2h' && s.view.side === 'CALL', 'the open drawer, the zoom and the filters survive the update');
    ok(st.apply({ ok: true, day: '2026-10-12', unchanged: true, lastRunAt: 300 }).unchanged && s.lastRunAt === 300 && s.updatedAt === 200, 'an unchanged poll moves only the clock');
    ok(st.onPush({ day: '2026-10-12', newItems: [{ id: 'x' }], changedSymbols: ['TCS'], lastRunAt: 400 }) === 'fetch', 'Live: a push with new items → fetch the delta');
    ok(st.onPush({ day: '2026-10-12', newItems: [], changedSymbols: [], lastRunAt: 500 }) === 'ignore' && s.lastRunAt === 500, 'an empty run push only moves the "last update" clock');
    st.setPaused(true);
    st.onPush({ day: '2026-10-12', newItems: [{ id: 'a' }, { id: 'b' }], changedSymbols: ['TCS'] }); st.onPush({ day: '2026-10-12', newItems: [{ id: 'c' }], changedSymbols: ['LT'] });
    ok(s.pendingNew === 3 && s.queued, 'Pause keeps collecting: the badge counts "3 new" and nothing is applied');
    ok(st.setPaused(false) === 'fetch' && s.pendingNew === 0 && !s.queued, 'Live again: one fetch applies everything queued');
    const T = NDL.createTransport(cfg.pollSec);
    ok(T.shouldPoll(1e7) === true && T.t.mode === 'connecting', 'before the stream opens the page polls once');
    T.onOpen(); ok(T.shouldPoll(2e7) === false, 'stream open: no polling');
    T.onError(); ok(T.shouldPoll(3e7) === true && T.shouldPoll(3e7 + 30e3) === false && T.shouldPoll(3e7 + 60e3) === true, `stream down: poll every ${cfg.pollSec} s`);
    const lay = NDL.sankeyLayout([{ symbol: 'INFY', side: 'CALL', items: [{ source: 'NSE', seen: 1 }, { source: 'ET', seen: 2 }] }, { symbol: 'TCS', side: 'PUT', items: [{ source: 'NSE', seen: 1 }] }], 300, 200);
    ok(lay.nodes.length === 2 + 2 + 2 && lay.links.length === 3 + 2, 'D1 layout: sources → stocks → sides, one band per pair');
    const ll = NDL.leadLines({ items: [{ stage: 'ORIGIN', src: 'nse-ann', at: 100 }, { stage: 'MEDIA', at: 50 }, { stage: 'MEDIA', at: 100 + 25 * 60e3 }] });
    ok(ll.length === 1 && ll[0].leadMin === 25, 'D2 lead line: NSE filing → the first newspaper story at or after it (25 min)');
  }

  /* ── stale thresholds ── */
  {
    const ui = { staleOrangeMin: cfg.staleOrangeMin, staleRedMin: cfg.staleRedMin };
    ok(NDL.staleLevel(14 * 60e3, true, ui) === 'ok' && NDL.staleLevel(16 * 60e3, true, ui) === 'stale' && NDL.staleLevel(31 * 60e3, true, ui) === 'red', 'market hours: 14 min ok, 16 min orange STALE, 31 min red');
    ok(NDL.staleLevel(5 * 3600e3, false, ui) === 'ok' && NDL.staleLevel(null, true, ui) === 'unknown', 'outside market hours an old update is normal; no update at all is "unknown", not ok');
  }

  /* ── HTTP surface + push channel ── */
  {
    const express = require('express'); const http = require('http');
    const w = world('http'); const E = w.mk(); const D = '2026-10-12';
    clock = at(D, 12, 0); w.put({ id: 'w1', at: at(D, 11, 58), seen: at(D, 11, 59), title: 'Infosys Limited — Bagging/Receiving of orders', category: 'Bagging/Receiving of orders', text: 'Infosys wins', symbols: ['INFY'] });
    const app = express(); require('../news-diagram.mount.js').mount(app, { engine: E, noTimer: true });
    const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${srv.address().port}`;
    const got = []; const ac = new AbortController();
    const sse = fetch(base + '/api/news-diagram/stream', { signal: ac.signal }).then(async (res) => { const rd = res.body.getReader(); let buf = ''; for (;;) { const { value, done } = await rd.read(); if (done) break; buf += Buffer.from(value).toString('utf8'); for (const m of buf.matchAll(/^data: (.+)$/gm)) { try { const j = JSON.parse(m[1]); if (j.type === 'update') got.push(j); } catch (_) {} } buf = ''; } }).catch(() => {});
    await new Promise((r) => setTimeout(r, 150));
    await E.run(ND.GROUPS, 'scheduled', clock);
    await new Promise((r) => setTimeout(r, 200));
    ok(got.length === 1 && got[0].channel === 'news-diagram' && got[0].day === D && got[0].changedSymbols.join() === 'INFY' && got[0].newItems.length === 1 && got[0].counts && got[0].updatedAt,
      'the "news-diagram" SSE channel pushes {day, changedSymbols[], newItems[], counts, updatedAt} after a run');
    ac.abort(); await sse;
    const j = (u) => fetch(base + u).then((r) => r.json().then((b) => ({ s: r.status, b })));
    const v = await j(`/api/news-report/${D}/diagram`); const u2 = await j(`/api/news-report/${D}/diagram?since=${v.b.updatedAt}`);
    ok(v.s === 200 && v.b.rows.length === 1 && u2.b.unchanged === true, 'GET /api/news-report/:day/diagram full, then ?since= → unchanged');
    ok((await j('/api/news-report/bad/diagram')).s === 400 && (await j(`/api/news-report/${D}/runs`)).b.runs.length > 0 && (await j('/api/news-diagram/days')).b.days[0].day === D && (await j('/api/news-diagram/status')).b.notCollected.length >= 3,
      'bad day → 400; runs, days and status (with the not-collected list) answer');
    srv.close();
  }

  /* ── OPTIONAL WebSocket form of the channel (news-diagram.mount.js WebSocket section, S1 2026-10-10, docs/220 §3.3) ── */
  {
    const express = require('express'); const http = require('http'); const WS = require('ws');
    const NDM = require('../news-diagram.mount.js'); const NDWS = NDM.ws;
    const D = '2026-10-12';
    const SSE_KEYS = ['type', 'channel', 'day', 'changedSymbols', 'newItems', 'counts', 'updatedAt', 'lastRunAt', 'nextRunAt'];
    const listen = async (app) => { const srv = http.createServer(app); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); return srv; };
    const wsOpen = (port, p, got) => new Promise((res, rej) => { const c = new WS(`ws://127.0.0.1:${port}${p}`); c.on('message', (b) => got.push(JSON.parse(String(b)))); c.on('open', () => res(c)); c.on('error', rej); c.on('unexpected-response', (_q, r) => rej(new Error(`HTTP ${r.statusCode}`))); });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));

    ok(cfg.ws && cfg.ws.path === '/ws/news-diagram' && cfg.ws.heartbeatSec > 0 && cfg.ws.maxClients > 0, 'config/news-diagram.json carries the WebSocket path, heartbeat and client cap');

    // 1. no server passed (today's server.js) → not attached, says why; SSE + polling untouched
    {
      const w = world('ws-none'); const E = w.mk();
      const app = express(); NDM.mount(app, { engine: E, noTimer: true }); const srv = await listen(app);
      const st = await fetch(`http://127.0.0.1:${srv.address().port}/api/news-diagram/status`).then((r) => r.json());
      ok(st.push && st.push.ws.attached === false && /deps\.server/.test(st.push.ws.reason) && st.push.sse === '/api/news-diagram/stream' && /since=/.test(st.push.poll),
        'no http server passed → WebSocket NOT attached, status.push.ws says why; SSE + poll paths listed (the page keeps using them)');
      const r = await new Promise((res) => { const c = new WS(`ws://127.0.0.1:${srv.address().port}${cfg.ws.path}`); c.on('error', (e) => res(e)); c.on('open', () => { c.close(); res(null); }); });
      ok(r instanceof Error, 'without the attach a WebSocket upgrade is not served (fallback is SSE/poll, not a half channel)');
      // 1b. attachWs after listen() — the server.js line in docs/220 §3.3
      const a1 = NDM.attachWs(srv); const a2 = NDM.attachWs(srv);
      ok(a1.attached === true && a1.path === cfg.ws.path && a2.reason === 'already attached', 'attachWs(httpServer) after mount attaches once; a second call is a no-op');
      const got = []; const c = await wsOpen(srv.address().port, cfg.ws.path, got);
      await wait(50);
      ok(got[0] && got[0].type === 'hello' && got[0].channel === 'news-diagram' && got[0].transport === 'ws', 'a client gets a hello on the "news-diagram" channel');
      c.close(); await wait(50); srv.close();
    }

    // 2. server passed into the mount → update + final arrive with the SSE message shape
    {
      const w = world('ws-on'); const E = w.mk();
      clock = at(D, 12, 0); w.put({ id: 'ws1', at: at(D, 11, 58), seen: at(D, 11, 59), title: 'Infosys Limited — Bagging/Receiving of orders', category: 'Bagging/Receiving of orders', text: 'Infosys wins', symbols: ['INFY'] });
      const app = express(); const srv = http.createServer(app);
      NDM.mount(app, { engine: E, noTimer: true, server: srv });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const port = srv.address().port;
      const got = []; const c = await wsOpen(port, cfg.ws.path, got);
      const sseGot = []; const ac = new AbortController();
      const sse = fetch(`http://127.0.0.1:${port}/api/news-diagram/stream`, { signal: ac.signal }).then(async (res) => { const rd = res.body.getReader(); for (;;) { const { value, done } = await rd.read(); if (done) break; for (const m of Buffer.from(value).toString('utf8').matchAll(/^data: (.+)$/gm)) { try { const j = JSON.parse(m[1]); if (j.type === 'update') sseGot.push(j); } catch (_) {} } } }).catch(() => {});
      await wait(100);
      const st = await fetch(`http://127.0.0.1:${port}/api/news-diagram/status`).then((r) => r.json());
      ok(st.push.ws.attached === true && st.push.ws.path === cfg.ws.path && st.push.ws.clients === 1, 'deps.server passed → attached; status counts 1 WebSocket client');
      await E.run(ND.GROUPS, 'scheduled', clock); await wait(150);
      const up = got.find((m) => m.type === 'update');
      ok(up && SSE_KEYS.every((k) => k in up) && up.channel === 'news-diagram' && up.day === D && up.changedSymbols.join() === 'INFY' && up.newItems.length === 1 && up.newItems[0].symbol === 'INFY',
        'WebSocket update message = { type, channel, day, changedSymbols[], newItems[], counts, updatedAt, lastRunAt, nextRunAt }');
      const s0 = sseGot[0]; const strip = (m) => { const o = { ...m }; return JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]])); };
      ok(s0 && strip(s0) === strip(up), 'the SSE stream received the IDENTICAL message at the same time (one channel, two transports)');
      ok(E.freeze(D) === true, 'freeze the window'); await wait(100);
      const fin = got.find((m) => m.type === 'final');
      ok(fin && fin.day === D && SSE_KEYS.every((k) => k in fin), 'freeze → a "final" message with the same shape');
      const v = await fetch(`http://127.0.0.1:${port}/api/news-report/${D}/diagram?since=1`).then((r) => r.json());
      ok(v.status === 'FINAL' && Array.isArray(v.rows), 'polling fallback still answers next to the WebSocket');
      c.send('ignored'); await wait(30);
      ok(c.readyState === WS.OPEN, 'a message from the client is ignored (server → client only), connection stays open');
      // a different upgrade path on the same server is refused, not left hanging
      const r404 = await new Promise((res) => { const x = new WS(`ws://127.0.0.1:${port}/ws/other`); x.on('unexpected-response', (_q, r) => res(r.statusCode)); x.on('error', () => res('error')); x.on('open', () => { x.close(); res('open'); }); });
      ok(r404 === 404, 'an upgrade on another path → 404 (only ws.path is served)');
      c.close(); await wait(80);
      ok((await fetch(`http://127.0.0.1:${port}/api/news-diagram/status`).then((r) => r.json())).push.ws.clients === 0 && E.status().listeners === 1, 'on close the WebSocket unsubscribes (only the SSE listener is left)');
      ac.abort(); await sse; srv.close();
    }

    // 3. fail-soft: no ws package / no config / client cap
    {
      const E = world('ws-fail').mk(); const srv = http.createServer();
      const noPkg = NDWS.attach(srv, E, { WebSocketServer: undefined, cfg: { ws: undefined } });
      ok(noPkg.attached === false && /no "ws" block/.test(noPkg.reason), 'config without a ws block → not attached, reason named (no silent default path)');
      const Boom = function () { throw new Error('ws missing'); };
      const broken = NDWS.attach(srv, E, { WebSocketServer: Boom });
      ok(broken.attached === false && /could not start: ws missing/.test(broken.reason) && srv.listenerCount('upgrade') === 0, 'a broken WebSocketServer → not attached, reason named, server untouched (the mount and SSE keep working)');
      ok(NDWS.attach(null, E).attached === false && NDWS.attach(srv, null).attached === false, 'no server / no engine → not attached');
      const capped = NDWS.attach(srv, E, { cfg: { ws: { path: '/ws/news-diagram', heartbeatSec: 25, maxClients: 1 } } });
      await new Promise((r) => srv.listen(0, '127.0.0.1', r));
      const g1 = []; const c1 = await wsOpen(srv.address().port, '/ws/news-diagram', g1);
      const second = await wsOpen(srv.address().port, '/ws/news-diagram', []).then(() => 'open', (e) => e.message);
      ok(second === 'HTTP 503', 'client cap (config ws.maxClients) → 503 for the next client');
      c1.close(); capped.close(); await wait(30); srv.close();
      ok(NDWS.frame({ type: 'update', channel: 'x', day: D }).includes('"channel":"news-diagram"'), 'every frame carries channel "news-diagram"');
    }
  }

  /* ── score history: capped by config, items never trimmed, survives a restart (S1 2026-10-10 gap check) ── */
  {
    const w = world('hist'); const D = '2026-10-12';
    const mkC = () => w.mk({ config: { ...cfg, maxHistoryPerRow: 3 } });
    const E = mkC();
    const words = ['alpha', 'bravo', 'charlie', 'delta', 'echo'];
    for (let i = 0; i < words.length; i++) {
      clock = at(D, 12, 0) + i * 5 * 60e3;
      w.put({ id: `h${i}`, at: clock - 60e3, seen: clock - 30e3, title: `Infosys Limited — Bagging/Receiving of orders ${words[i]} contract`, category: 'Bagging/Receiving of orders', text: `Infosys wins ${words[i]} contract`, link: `https://x/${words[i]}.pdf`, symbols: ['INFY'] });
      await E.run(ND.GROUPS, 'scheduled', clock);
    }
    const row = live(w.dir, D).rows.find((r) => r.symbol === 'INFY');
    ok(row.items.length === 5 && row.history.length === 3 && row.history[2].at === at(D, 12, 20) && /echo/.test(row.history[2].reason),
      'score history is capped at config maxHistoryPerRow (oldest dropped, newest kept with its reason); the 5 items are never trimmed');
    const again = mkC().view(D).rows.find((r) => r.symbol === 'INFY');
    ok(again.history.length === 3 && JSON.stringify(again.history) === JSON.stringify(row.history), 'after a restart (new instance, same dir) the score history reads back identical');
  }

  /* ── read only ── */
  for (const f of ['news-diagram.js', 'news-diagram.mount.js', 'public/js/news-diagram-logic.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    assert.ok(!/placeOrder|place-guarded|order-router|dhan-orders|require\(['"]\.\/broker/.test(src), f); n++;
  }
  console.log('  ✓ no order code in the builder, the mount or the page logic');
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
