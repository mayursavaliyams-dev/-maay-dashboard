'use strict';
/**
 * T44 — GET /api/paper/books (paper-books.mount.js + paper-books.js, docs/242).
 *
 * @test:unit @test:integration @test:regression @test:failure
 *
 * An express app on an ephemeral port over FIXTURE ledgers in a temp dir (never the real data/). Asserts: every
 * total equals an independent re-read of each book file; an unreadable book → null + reason and totals PARTIAL
 * (never 0 for unknown); a .bak recovery is flagged, not trusted; absent files are ABSENT (not a failure); books
 * that are not ₹ stay out of the ₹ totals; open / unrealized say PARTIAL when an engine does not persist them;
 * the endpoint writes nothing.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const express = require('express');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };

const PB = require('../paper-books.js');
const M = require('../paper-books.mount.js');

const IST = 330 * 60000;
const DAY = '2026-10-14';                                    // a Wednesday; week from Monday 2026-10-12
const NOW = Date.parse(DAY + 'T10:00:00Z') - IST;
const r2 = (v) => Math.round(v * 100) / 100;

function fixture(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const w = (f, v) => fs.writeFileSync(path.join(dir, f), typeof v === 'string' ? v : JSON.stringify(v));
  w('strangle-trades.json', [{ date: '2026-10-09', pnlAbs: -349.05 }, { date: '2026-10-13', pnlAbs: 1200.5 }, { date: DAY, pnlAbs: -100.25 }]);
  w('gamma-blast-trades.json', [{ date: '2026-10-08', pnl: 889.71 }, { date: DAY, pnl: -59.29 }]);
  w('gamma-blast-open.json', [{ inst: 'NIFTY', entry: 100, last: 110, qty: 1, lot: 65 }]);
  w('gamma-blast-v2-trades.json', [{ date: DAY, pnl: 127.41, control: false }]);
  w('gamma-blast-v2-open.json', [{ inst: 'SENSEX', entry: 50, mark: 40, lotsOpen: 1, lot: 20, parts: [{ pnl: 30 }], control: false }, { inst: 'NIFTY', entry: 10, mark: 12, lotsOpen: 1, lot: 65, parts: [], control: true }]);
  w('gamma-blast-v2-control.json', [{ date: DAY, pnl: 999 }]);
  w('buylow-trades.json', [{ closeDate: '2026-10-12', pnl: -7030.65 }, { exitAt: '2026-10-14T06:00:00.000Z', pnl: 500 }]);
  w('buylow-open.json', { open: [] });
  w('trend-ride-trades.json', [{ date: DAY, pnl: -89.72 }, { date: '2026-10-01', pnl: 40 }]);
  w('ai-agents-trades.json', [{ exitAt: '2026-10-14T09:45:37.036Z', pnl: -532.23 }, { exitAt: '2026-10-02T09:45:37.036Z', pnl: 1000 }]);
  w('ai-agents-open.json', { condors: [], directional: [] });
  w('signal-paper-positions.json', { positions: [], closed: [{ pnl: 1540.5, closedAt: NOW - 3600e3 }], allTime: { trades: 1, netPnl: 1540.5 } });
  w('pop-book.json', { book: [{ status: 'CLOSED', pnl: 1950, exitAt: '2026-10-11T10:00:00Z' }, { status: 'OPEN', premium: 20 }], idSeq: 3 });
  w('bounce-book.json', { date: DAY, open: [], closed: [{ pnlAbs: 250, pnl: 2.5 }, { pnl: -100 }] });
  w('low-signal-book.json', { day: DAY, open: [], closed: [{ pnlPctGross: 0.4 }] });
  w('equity-nifty.json', { capital: 99811, consecLosses: 0, updatedAt: '2026-10-09T07:23:32.720Z' });
  /* gb2-stocks, the scanner paper book, equity-nifty-afternoon and equity-sensex are ABSENT on purpose */
}
/* the INDEPENDENT re-read: plain JSON.parse of each ₹ book file, its own field per ledger (not the module's adapters) */
function independent(dir, day) {
  const J = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  const ws = '2026-10-12';
  const rows = [];
  for (const t of J('strangle-trades.json')) rows.push([t.date, t.pnlAbs]);
  for (const t of J('gamma-blast-trades.json')) rows.push([t.date, t.pnl]);
  for (const t of J('gamma-blast-v2-trades.json')) if (!t.control) rows.push([t.date, t.pnl]);
  for (const t of J('buylow-trades.json')) rows.push([t.closeDate || new Date(Date.parse(t.exitAt) + IST).toISOString().slice(0, 10), t.pnl]);
  for (const t of J('trend-ride-trades.json')) rows.push([t.date, t.pnl]);
  for (const t of J('ai-agents-trades.json')) rows.push([new Date(Date.parse(t.exitAt) + IST).toISOString().slice(0, 10), t.pnl]);
  for (const t of J('signal-paper-positions.json').closed) rows.push([new Date(t.closedAt + IST).toISOString().slice(0, 10), t.pnl]);
  for (const t of J('pop-book.json').book) if (t.status === 'CLOSED') rows.push([new Date(Date.parse(t.exitAt) + IST).toISOString().slice(0, 10), t.pnl]);
  const bb = J('bounce-book.json'); for (const t of bb.closed) rows.push([bb.date, t.pnlAbs ?? t.pnl]);
  const s = (f) => r2(rows.filter(f).reduce((a, [, p]) => a + p, 0));
  return { today: s(([d]) => d === day), week: s(([d]) => d >= ws && d <= day), total: s(() => true), n: rows.length };
}
const snapshotDir = (dir) => fs.readdirSync(dir).sort().map((f) => { const st = fs.statSync(path.join(dir, f)); return [f, st.size, st.mtimeMs, fs.readFileSync(path.join(dir, f), 'utf8')]; });

function serve(deps) { const app = express(); M.mount(app, deps); return new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); }); }
const get = (port, p) => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port, path: p }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => { try { res({ status: r.statusCode, body: JSON.parse(b) }); } catch (e) { rej(e); } }); }).on('error', rej);
});

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'paper-books-'));
(async () => {
  try {
    console.log('\nall books readable');
    const A = path.join(TMP, 'a'); fixture(A);
    const before = snapshotDir(A);
    const s = await serve({ dataDir: A, now: () => NOW, ttlMs: 0 });
    const { body: b, status } = await get(s.address().port, '/api/paper/books');
    const I = independent(A, DAY);
    {
      eq([status, b.ok, b.mode, b.readOnly, b.brokerCalls, b.day], [200, true, 'paper', true, 0, DAY], '200, paper, read-only, 0 broker calls, day = today (IST)');
      ok(b.books.every((x) => x.mode === 'paper') && b.stateBooks.every((x) => x.mode === 'paper'), 'every book says mode paper');
      eq(b.totals.status, 'COMPLETE', 'every ₹ book readable → totals COMPLETE');
      eq(b.totals.todayRealizedRs.value, I.today, `today realized ₹ = an independent re-read of every book file (${I.today})`);
      eq(b.totals.weekRealizedRs.value, I.week, `week realized ₹ (Mon 2026-10-12 → today) = independent re-read (${I.week})`);
      eq(b.totals.totalRealizedRs.value, I.total, `total realized ₹ = independent re-read (${I.total})`);
      eq(b.totals.tradesN.value, I.n, `trades n = independent re-read (${I.n})`);
      const gb = b.books.find((x) => x.id === 'gamma-blast');
      eq([gb.open, gb.today.unrealizedRs], [1, 650], 'gamma-blast: 1 open, unrealized (110 − 100) × 1 × 65 = ₹650 from the saved mark');
      const g2 = b.books.find((x) => x.id === 'gamma-blast-v2');
      eq([g2.open, g2.today.unrealizedRs], [1, -170], 'gamma-blast-v2: control position excluded; (40 − 50) × 1 × 20 + booked part 30 = ₹−170');
      const ctl = b.books.find((x) => x.id === 'gamma-blast-v2-control');
      ok(ctl.inTotal === false && ctl.total.realizedRs === 999 && b.totals.notInTotal.some((x) => x.id === 'gamma-blast-v2-control'), 'the random-entry CONTROL twin is listed but kept out of the totals');
      const ls = b.books.find((x) => x.id === 'low-signal-book');
      ok(ls.inTotal === false && ls.total.realizedRs === null && ls.total.tradesN === 1, 'low-signal book (index %) → ₹ null, out of the totals, its n still shown');
      const st = b.books.find((x) => x.id === 'strangle-engine');
      ok(st.open === null && /memory only/.test(st.openNote), 'strangle: open = null (not persisted), never 0');
      eq(b.totals.openPositions.status, 'PARTIAL', 'open positions total PARTIAL (strangle / trend-ride do not persist open)');
      ok(b.totals.openPositions.missing.some((x) => x.id === 'strangle-engine') && b.totals.openPositions.missing.some((x) => x.id === 'trend-ride'), '…naming both books');
      ok(b.totals.todayUnrealizedRs.status === 'PARTIAL' && b.totals.todayUnrealizedRs.missing.some((x) => x.id === 'pop-seller'), 'unrealized PARTIAL: pop-seller has an open position with no saved mark');
      ok(b.totals.absent.includes('gb2-stocks') && b.books.find((x) => x.id === 'gb2-stocks').total === null, 'an absent ledger → ABSENT, numbers null, listed — not a read failure');
      const ex = b.stateBooks.find((x) => x.id === 'execution-engine NIFTY');
      ok(ex.status === 'OK' && ex.capitalRs === 99811 && ex.inTotal === false, 'execution engine: capital state listed, never summed');
      ok(b.books.every((x) => x.status !== 'OK' || (x.lastUpdated && x.lastUpdated.iso && x.sources.length)), 'every readable book has lastUpdated and its source files');
      eq(snapshotDir(A), before, 'the endpoint wrote nothing (names, sizes, mtimes, contents unchanged)');
      ok((await get(s.address().port, '/api/paper/books?day=2026-10-13')).body.totals.todayRealizedRs.value === r2(1200.5), '?day= moves "today" (2026-10-13: strangle ₹1,200.50)');
      ok((await get(s.address().port, '/api/paper/books?day=13-10-2026')).status === 400, 'a malformed day → 400');
    }
    s.close();

    console.log('\nPARTIAL: one book cannot be read');
    {
      const C = path.join(TMP, 'c'); fixture(C);
      fs.writeFileSync(path.join(C, 'gamma-blast-trades.json'), '[{"date":"2026-10-14","pnl":');      // torn write, no .bak
      const r = PB.create({ dataDir: C, now: () => NOW }).books();
      const gb = r.books.find((x) => x.id === 'gamma-blast');
      ok(gb.status === 'UNREADABLE' && gb.today === null && gb.total === null && gb.open === null && /corrupt/.test(gb.reason), 'the torn book → UNREADABLE, every number null, reason names the corruption');
      eq(r.totals.status, 'PARTIAL', 'totals.status PARTIAL');
      ok(r.totals.unreadable.some((x) => x.id === 'gamma-blast'), 'totals.unreadable names the book');
      const I2 = independent(A, DAY);
      eq([r.totals.todayRealizedRs.value, r.totals.todayRealizedRs.status], [r2(I2.today - (-59.29)), 'PARTIAL'], 'today realized = the readable books only, marked PARTIAL');
      ok(r.totals.totalRealizedRs.missing.some((x) => x.id === 'gamma-blast' && /UNREADABLE/.test(x.reason)), 'the total names what it is missing');

      const D = path.join(TMP, 'd'); fixture(D);
      fs.writeFileSync(path.join(D, 'buylow-trades.json'), '{oops');
      fs.writeFileSync(path.join(D, 'buylow-trades.json.bak'), JSON.stringify([{ closeDate: DAY, pnl: 123 }]));
      const rd = PB.create({ dataDir: D, now: () => NOW }).books();
      const bl = rd.books.find((x) => x.id === 'buylow');
      ok(bl.status === 'RECOVERED_FROM_BAK' && bl.total === null && rd.totals.status === 'PARTIAL', 'corrupt primary + good .bak → RECOVERED_FROM_BAK: flagged, not trusted, totals PARTIAL');

      const E = path.join(TMP, 'e'); fixture(E);
      fs.writeFileSync(path.join(E, 'pop-book.json'), JSON.stringify({ notBook: true }));
      const re = PB.create({ dataDir: E, now: () => NOW }).books();
      ok(re.books.find((x) => x.id === 'pop-seller').status === 'BAD_SHAPE' && re.totals.status === 'PARTIAL', 'a wrong shape → BAD_SHAPE, totals PARTIAL');

      const F = path.join(TMP, 'f'); fixture(F);
      fs.writeFileSync(path.join(F, 'trend-ride-trades.json'), JSON.stringify([{ date: DAY, pnl: 'n/a' }, { date: DAY, pnl: 10 }]));
      const rf = PB.create({ dataDir: F, now: () => NOW }).books();
      const tr = rf.books.find((x) => x.id === 'trend-ride');
      ok(tr.today.pnlMissingN === 1 && tr.today.realizedRs === 10 && rf.totals.todayRealizedRs.status === 'PARTIAL' && rf.totals.status === 'PARTIAL', 'a trade without a ₹ P&L is counted (pnlMissingN 1) and makes realized PARTIAL');

      const G = path.join(TMP, 'g'); fs.mkdirSync(G);
      for (const d of PB.BOOKS) for (const f of d.files) if (!f.includes('/')) fs.writeFileSync(path.join(G, f), '{');
      const rg = PB.create({ dataDir: G, now: () => NOW }).books();
      ok(rg.totals.todayRealizedRs.value === null && rg.totals.totalRealizedRs.value === null && rg.totals.status === 'PARTIAL', 'every book unreadable → totals null (never ₹0), PARTIAL');

      const s2 = await serve({ dataDir: C, now: () => NOW });
      const hr = await get(s2.address().port, '/api/paper/books');
      ok(hr.status === 200 && hr.body.totals.status === 'PARTIAL', 'over HTTP: 200 with totals PARTIAL (a broken book does not take the endpoint down)');
      s2.close();
    }
  } finally { fs.rmSync(TMP, { recursive: true, force: true }); }
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exitCode = 1; });
