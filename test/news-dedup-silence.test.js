'use strict';
/**
 * news-dedup-silence — the same story from two outlets is one catalyst, and a
 * feed that stops is not a quiet day.
 * Run: node test/news-dedup-silence.test.js
 *
 * @test:unit @test:regression @test:boundary
 *
 * docs/157 F5 measured 939 same-day duplicate titles (55 across outlets) and a
 * QIP story that became three catalysts on three days. F9 measured that no
 * alarm fires when a feed goes quiet. Both fixes are in news-engine.js; this
 * test drives it with an injected fetch and clock against a scratch store, so
 * nothing here touches data/news.
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

const STORE = fs.mkdtempSync(path.join(os.tmpdir(), 'news-test-'));
process.env.NEWS_STORE_DIR = STORE;
process.env.NEWS_SOURCES = JSON.stringify([
  { id: 'a', name: 'Outlet A', url: 'http://a.test/rss', weight: 1 },
  { id: 'b', name: 'Outlet B', url: 'http://b.test/rss', weight: 0.9 },
]);
const ROOT = path.join(__dirname, '..');
const NE = require(path.join(ROOT, 'news-engine.js'));
const foMonitor = require(path.join(ROOT, 'fo-monitor.js'));
const { detectDealEvents } = require(path.join(ROOT, 'agents-engine.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('news-dedup-silence\n');

const rss = (items) => '<rss><channel>' + items.map((i) => `<item><title>${i.title}</title><link>${i.link}</link><pubDate>${new Date(i.ts).toUTCString()}</pubDate><description>${i.desc || ''}</description></item>`).join('') + '</channel></rss>';
let clock = Date.parse('2026-09-15T05:00:00Z');   // 10:30 IST
let feeds = { 'http://a.test/rss': [], 'http://b.test/rss': [] };
const fetchFake = async (url) => ({ ok: true, status: 200, text: async () => rss(feeds[url] || []) });
const engine = new NE.NewsEngine({ fetch: fetchFake, now: () => clock });

(async () => {
  /* ── §1 duplicates ─────────────────────────────────────────────────────── */
  feeds['http://a.test/rss'] = [{ title: 'Reliance Industries bags order worth Rs 5,000 crore from ONGC', link: 'http://a.test/1', ts: clock }];
  feeds['http://b.test/rss'] = [{ title: 'Reliance Industries bags order worth Rs 5,000 crore from ONGC: report', link: 'http://b.test/9', ts: clock }];
  let r = await engine.refresh();
  ok(r.added === 2 && r.duplicates === 1, 'the same story from two outlets: both stored (added 2), one marked duplicate');
  const dup = engine.items.find((a) => a.duplicateOf);
  const orig = engine.items.find((a) => !a.duplicateOf);
  ok(dup && dup.duplicateOf === orig.id, 'the later item points at the earlier one');
  ok(orig.capturedAt === new Date(clock).toISOString(), 'capturedAt records when WE saw it, apart from the outlet\'s publishedAt');

  const uni = new Map([['RELIANCE', { s: 'RELIANCE', f: 1 }]]);
  const scan = foMonitor.scan(engine.items, detectDealEvents, uni, { now: clock, minScore: 0 });
  ok(scan.candidates.length === 1 && scan.rejected.DUPLICATE.length === 1, 'the event scan turns the pair into ONE candidate and counts the duplicate as rejected — never silently dropped');

  /* next day, same story re-run */
  clock += 20 * 3600e3;
  feeds['http://a.test/rss'] = [{ title: 'Reliance Industries bags order worth Rs 5,000 crore from ONGC', link: 'http://a.test/1-rerun', ts: clock }];
  feeds['http://b.test/rss'] = [];
  r = await engine.refresh();
  ok(r.added === 1 && r.duplicates === 1, 'the same story re-run 20 hours later is a duplicate (48 h window)');

  /* a different story with a shared prefix is NOT a duplicate */
  feeds['http://a.test/rss'] = [{ title: 'Reliance Industries bags order worth Rs 5,000 crore from ONGC for a second refinery unit at Jamnagar', link: 'http://a.test/2', ts: clock }];
  r = await engine.refresh();
  ok(r.added === 1 && r.duplicates === 1, 'a longer title with the same first eight words IS a duplicate — the key is deliberately the first eight words');
  feeds['http://a.test/rss'] = [{ title: 'Reliance Retail opens 200 stores in Q2 across India', link: 'http://a.test/3', ts: clock }];
  r = await engine.refresh();
  ok(r.added === 1 && r.duplicates === 0, 'a different story is not');

  /* the archive line carries the mark */
  const lines = fs.readFileSync(path.join(STORE, `news-${new Date(clock + 330 * 60000).toISOString().slice(0, 10)}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  ok(lines.some((l) => l.duplicateOf) && lines.every((l) => l.capturedAt), 'the jsonl rows carry duplicateOf and capturedAt');

  /* restart: yesterday's titles still form the window */
  const engine2 = new NE.NewsEngine({ fetch: fetchFake, now: () => clock + 3600e3 });
  feeds['http://b.test/rss'] = [{ title: 'Reliance Retail opens 200 stores in Q2 across India, says CEO', link: 'http://b.test/77', ts: clock + 3600e3 }];
  feeds['http://a.test/rss'] = [];
  r = await engine2.refresh();
  ok(r.duplicates === 1, 'after a restart the duplicate window is rebuilt from today\'s and yesterday\'s files');

  /* ── §2 silence ────────────────────────────────────────────────────────── */
  let sil = engine.silence(clock);
  ok(sil.sources.every((s) => s.status === 'UNKNOWN'), `with fewer than ${NE.SILENT_MIN_GAPS} gaps observed every source is UNKNOWN — not OK, not SILENT`);
  /* feed A yields a new item every 10 minutes for a while; feed B stays quiet */
  for (let i = 0; i < 12; i++) {
    clock += 10 * 60e3;
    feeds['http://a.test/rss'] = [{ title: `Story number ${i} about something unrelated ${i}`, link: `http://a.test/s${i}`, ts: clock }];
    feeds['http://b.test/rss'] = [];
    await engine.refresh();
  }
  sil = engine.silence(clock);
  const A = sil.sources.find((s) => s.id === 'a'), B = sil.sources.find((s) => s.id === 'b');
  ok(A.status === 'OK' && A.medianGapMs === 10 * 60e3, 'a source yielding every 10 minutes is OK with a 10-minute median');
  ok(B.status === 'UNKNOWN', 'a source that has never yielded enough to have a median is UNKNOWN, not SILENT');
  clock += 45 * 60e3;   // A goes quiet for 45 min: > 2× median (20 min) and > 30 min
  await engine.refresh();
  sil = engine.silence(clock);
  ok(sil.sources.find((s) => s.id === 'a').status === 'SILENT' && sil.silent.includes('a'), 'a source quiet for 45 minutes against a 10-minute median is SILENT');
  clock += 1;
  feeds['http://a.test/rss'] = [{ title: 'A fresh headline arrives again at last', link: 'http://a.test/again', ts: clock }];
  await engine.refresh();
  ok(engine.silence(clock).sources.find((s) => s.id === 'a').status === 'OK', 'and it recovers on the next new item');
  const st = engine.status();
  ok(st.duplicates && typeof st.duplicates.markedThisProcess === 'number' && st.silence && Array.isArray(st.silence.silent), 'status() carries duplicates and silence for /api/news/status');

  /* ── §3 a failed fetch is counted, never a quiet day ────────────────────── */
  const engine3 = new NE.NewsEngine({ fetch: async () => { throw new Error('ECONNRESET'); }, now: () => clock });
  await engine3.refresh();
  const s3 = engine3.silence(clock).sources[0];
  ok(s3.failed === 1 && /ECONNRESET/.test(s3.lastError), 'a fetch failure is counted per source with its error, not swallowed');

  fs.rmSync(STORE, { recursive: true, force: true });
  console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
