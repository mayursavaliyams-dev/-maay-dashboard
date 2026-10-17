'use strict';
/**
 * stock-news-store — every item that names an F&O stock, kept (docs/175).
 * Run: node test/stock-news-store.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary @test:integration
 *
 * THE THING THIS GUARDS
 *
 * NSE filings were never written to disk. The filings RSS is a DAY feed held in one
 * object in memory: a restart emptied it and the feed itself rolls forward, so a
 * filing seen at 15:19 was unrecoverable by the next morning. Measured 2026-09-17:
 * 145 attributed F&O filings in memory, 0 on disk. The stock link, the source check
 * and the enforcement reading had the same fate — recomputed on every page load and
 * never kept, so no question about the past could be answered.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const S = require(path.join(ROOT, 'stock-news-store.js'));
const N = require(path.join(ROOT, 'stock-news.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const T0 = Date.parse('2026-09-17T09:00:00Z');          // 14:30 IST
const media = (id, extra = {}) => ({ id, title: `Item ${id}`, url: 'https://www.livemint.com/x', source: 'livemint',
  sourceName: 'Mint Markets', publishedAt: '2026-09-17T08:00:00.000Z', capturedAt: '2026-09-17T08:20:00.000Z',
  stocks: ['AAA'], sectors: ['IT'], ...extra });

console.log('stock-news-store\n');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sns-'));
let clock = T0;
const store = new S.StockNewsStore({ dir: tmp, now: () => clock });

/* ── §1 what is written ──────────────────────────────────────────────────── */
console.log('  §1 — written once, on the day we first saw it');
{
  const items = N.collect({ media: [media('a', { impactScore: 88 }), media('b', { stocks: [] })],
    filings: [{ company: 'AAA Limited', symbols: ['AAA'], category: 'Outcome of Board Meeting', text: 'results',
                attachment: 'https://nsearchives.nseindia.com/corporate/AAA.pdf', at: Date.parse('2026-09-17T07:40:00Z') }] });
  const r = store.record(items);
  ok(r.written === 2 && r.error === null, 'the item naming a stock and the NSE filing are written; the item naming none is not');
  ok(store.stats.skippedNoStock === 1, 'and the skipped one is counted, not silently dropped');
  const again = store.record(items);
  ok(again.written === 0 && again.skipped === 2, 'the same items offered again write nothing — the id is the key');
  const day = store.read('2026-09-17');
  ok(day.rows.length === 2 && day.badLines === 0, 'two rows on disk for 17 September');
  const filing = day.rows.find((x) => x.kind === 'FILING');
  ok(filing.tier === 'A1' && filing.verification.level === 'OFFICIAL' && filing.verification.linkMatches === true
     && filing.publishedAt === '2026-09-17T07:40:00.000Z' && filing.symbols.join() === 'AAA',
    'the filing keeps its exchange time, its stock, and the fact that its link really is an NSE one');
  ok(filing.writtenAt === new Date(T0).toISOString() && filing.day === '2026-09-17', 'and when we wrote it');
  const m = day.rows.find((x) => x.kind === 'MEDIA');
  ok(m.lagMin === 20 && m.sourceName === 'Mint Markets' && m.sectors.join() === 'IT' && m.impactScore === 88,
    'the media row keeps how late we saw it, the outlet, sector and material-impact score');
}

/* ── §2 a government action is kept even with no F&O stock ───────────────── */
console.log('\n  §2 — a regulator action is kept even when no F&O stock is named');
{
  clock = T0 + 60000;
  const items = N.collect({ media: [media('c', { stocks: [], title: 'Sebi imposes Rs 1 crore penalty on CDSL over 2022 malware attack' })] });
  ok(items[0].enforcement && items[0].enforcement.status === 'ORDERED', 'the item is read as an order');
  const r = store.record(items);
  ok(r.written === 1, 'and it is written although it names no F&O stock — market-wide news is not "nothing happened"');
  const row = store.read('2026-09-17').rows.find((x) => x.id === items[0].id);
  ok(row.enforcement.status === 'ORDERED' && row.enforcement.stage === 'FINAL_ORDER' && row.enforcement.authorities.join() === 'SEBI'
     && row.enforcement.penalty === 'Rs 1 crore' && row.enforcement.penaltyCrore === 1,
    'the reading is saved as it stood: stage, authority and the amount named');
}

/* ── §3 a day boundary, and reading back ─────────────────────────────────── */
console.log('\n  §3 — days, history and what is missing');
{
  clock = Date.parse('2026-09-18T05:00:00Z');           // next IST day
  store.record(N.collect({ media: [media('d', { publishedAt: '2026-09-18T04:00:00.000Z', capturedAt: '2026-09-18T04:05:00.000Z' })] }));
  ok(store.days().join() === '2026-09-17,2026-09-18', 'a new IST day opens a new file; nothing is rewritten');
  const h = store.history('AAA', { days: 2, now: clock });
  ok(h.rows.length === 3 && h.rows[0].id === 'm:d', 'one stock\'s history reads across days, newest first');
  ok(h.rows.every((x) => x.symbols.includes('AAA')), 'and only rows that named that stock');
  const far = store.history('AAA', { days: 10, now: clock });
  ok(far.missingDays.length === 8 && /not "no news"/.test(far.note),
    'days with no file are named as missing — an empty history is "nothing was saved", not "nothing happened"');
  ok(store.history('ZZZ', { days: 2, now: clock }).rows.length === 0, 'a stock with nothing saved reads empty, not an error');
  /* an unreadable line is counted, and the rest still read */
  fs.appendFileSync(store.file('2026-09-18'), '{not json\n');
  ok(store.read('2026-09-18').badLines === 1 && store.read('2026-09-18').rows.length === 1, 'a torn line is counted and the good rows still read');
}

/* ── §4 a failed write loses nothing ─────────────────────────────────────── */
console.log('\n  §4 — a write that fails is not a write that happened');
{
  const s2 = new S.StockNewsStore({ dir: path.join(tmp, 'gone'), now: () => clock });
  const items = N.collect({ media: [media('e')] });
  const real = fs.appendFileSync;
  fs.appendFileSync = () => { throw new Error('disk full'); };
  let r;
  try { r = s2.record(items); } finally { fs.appendFileSync = real; }
  ok(r.written === 0 && r.error === 'disk full' && s2.stats.writeErrors === 1, 'the failure is reported, with its reason');
  ok(s2.stats.written === 0, 'and nothing is counted as written');
  const r2 = s2.record(items);
  ok(r2.written === 1, 'the id was forgotten again, so the next attempt writes it — a failed write does not lose the item');
}

/* ── §5 status tells the truth about itself ──────────────────────────────── */
console.log('\n  §5 — status');
{
  const st = store.status();
  ok(st.days === 2 && st.firstDay === '2026-09-17' && st.bytes > 0 && st.schema === 1, 'status names the days it holds and its size');
  ok(/append-only/i.test(st.rule) && /never an overwrite/i.test(st.rule), 'and states that a correction is a new row, never an overwrite');
  ok(new S.StockNewsStore({ dir: path.join(tmp, 'empty'), now: () => clock }).status().days === 0, 'an empty store says 0 days rather than throwing');
}

/* ── §6 wired ────────────────────────────────────────────────────────────── */
console.log('\n  §6 — wired');
{
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/_stockNewsStore\.record\(live, now\)/.test(server), 'the server saves every rebuild of the news list');
  ok(/app\.get\('\/api\/stock-news\/history'/.test(server) && /app\.get\('\/api\/stock-news\/status'/.test(server), 'and exposes the history and the status');
  ok(/_loadSavedNews\(\)/.test(server) && /restored \$\{_loadSavedNews\(\)\} saved rows/.test(server),
    'saved rows are read back at boot, so a restart no longer empties the panel');
  const page = fs.readFileSync(path.join(ROOT, 'public', 'option-chains.html'), 'utf8');
  ok(/\/api\/stock-news\/history/.test(page) && /id="hist"/.test(page), 'the stock detail asks for the saved history');
  ok(/histMissing/.test(page) && /"સમાચાર નહોતા" એવો નથી/.test(page),
    'and a day with no file is shown as "nothing was saved", not as "no news"');
  const tool = fs.readFileSync(path.join(ROOT, 'tools', 'backfill-stock-news.js'), 'utf8');
  ok(/never invents one/.test(tool) && /cannot be recovered/.test(tool),
    'the backfill tool states that filings from before the store existed cannot be recovered');
  ok(/the day used whenever the item carries no time of its own/.test(tool),
    'and that a backfilled row is dated by the archive file, not by its headline date');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${pass} assertions passed`);
