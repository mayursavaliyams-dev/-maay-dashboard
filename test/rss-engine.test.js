'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* v2 RSS engine (owner 26-11: Feeder-scale 5,000–15,000 feeds): scheduler budgets/adaptive interval/back-off/park,
   analysis (article key, story clusters, issuer specificity), import precedence + tiers, engine end-to-end with a fake
   fetch. 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { FeedScheduler, TIERS, Heap } = require('../rss-feeds/scheduler');
const A = require('../rss-feeds/analyze');
const IMPORT = require('../rss-feeds/import');
const { createEngine } = require('../rss-feeds/engine');

const MIN = 60e3;
function clockSched(o = {}) {
  let t = Date.parse('2026-11-27T10:00:00+05:30');
  const calls = []; const results = new Map();
  const S = new FeedScheduler({ now: () => t, concurrency: o.concurrency || 4, hostRules: o.hostRules || {}, hostDefault: o.hostDefault, parkAfter: o.parkAfter,
    fetchFeed: (f, cond) => { calls.push({ id: f.id, at: t, cond }); const r = results.get(f.id); return Promise.resolve(typeof r === 'function' ? r() : (r || { ok: true, newItems: 0 })); } });
  return { S, calls, results, step: (ms) => { t += ms; }, now: () => t };
}
const flush = () => new Promise((r) => setImmediate(r));

test('heap pops in due order', () => {
  const h = new Heap(); for (const x of [5, 1, 9, 3, 7, 2]) h.push({ at: x }); const out = []; while (h.size) out.push(h.pop().at);
  assert.deepStrictEqual(out, [1, 2, 3, 5, 7, 9]);
});

test('global concurrency and per-host limit + gap are enforced', async () => {
  const { S, calls, step } = clockSched({ concurrency: 3, hostDefault: { concurrency: 1, gapMs: 2000 } });
  for (let i = 0; i < 4; i++) S.upsert({ id: 'a' + i, url: `https://a.example/f${i}`, tier: 'T1' });
  for (let i = 0; i < 4; i++) S.upsert({ id: 'b' + i, url: `https://b.example/f${i}`, tier: 'T1' });
  S._stopped = false; S.pump(); await flush();
  assert.strictEqual(calls.length, 2, 'one per host (2 hosts) although 3 slots are free');
  step(500); S.pump(); await flush(); assert.strictEqual(calls.length, 2, 'host gap 2 s not yet over');
  step(2000); S.pump(); await flush(); assert.strictEqual(calls.length, 4);
});

test('adaptive interval: 304 slows a feed (×1.25 up to tier max); new items speed it up from the observed gap', async () => {
  const { S, results, step } = clockSched();
  const s = S.upsert({ id: 'x', url: 'https://x.example/f', tier: 'T1' }); S._stopped = false;
  results.set('x', { ok: true, notModified: true });
  S.pump(); await flush(); await flush();
  assert.ok(s.intervalMs > TIERS.T1.base, `304 → slower (${s.intervalMs})`);
  results.set('x', { ok: true, newItems: 1 }); step(s.intervalMs * 2); S.pump(); await flush(); await flush();
  step(4 * MIN); S._schedule(s, S.now ? 0 : 0); S.pump(); await flush(); await flush();
  assert.ok(s.intervalMs <= TIERS.T1.base, `new items every ~4 min → faster (${s.intervalMs})`);
  assert.ok(s.intervalMs >= TIERS.T1.min);
});

test('errors back off ×2, park after N failures with a 24 h re-check; one success un-parks', async () => {
  const { S, results, step, now } = clockSched({ parkAfter: 3 });
  const s = S.upsert({ id: 'e', url: 'https://e.example/f', tier: 'T0' }); S._stopped = false;
  results.set('e', { ok: false, kind: 'HTTP', error: 'HTTP 500', status: 500 });
  S.pump(); await flush(); await flush();
  const d1 = s.nextDueAt - now(); assert.ok(d1 >= 2 * TIERS.T0.base * 0.99, `first back-off ${d1}`);
  for (let k = 0; k < 2; k++) { step(s.nextDueAt - now()); S.pump(); await flush(); await flush(); }
  assert.strictEqual(s.parked, true); assert.ok(s.nextDueAt - now() >= 24 * 3600e3 - 1);
  results.set('e', { ok: true, newItems: 0 }); step(s.nextDueAt - now()); S.pump(); await flush(); await flush();
  assert.strictEqual(s.parked, false); assert.strictEqual(s.fails, 0);
});

test('429 cools the whole host; etag / last-modified are sent back as conditional headers', async () => {
  const { S, calls, results, step } = clockSched({ hostDefault: { concurrency: 1, gapMs: 0 } });
  S.upsert({ id: 'g1', url: 'https://g.example/1', tier: 'T1' }); S.upsert({ id: 'g2', url: 'https://g.example/2', tier: 'T1' }); S._stopped = false;
  results.set('g1', { ok: false, status: 429, kind: 'HTTP', error: 'HTTP 429', retryAfterMs: 10 * MIN });
  S.pump(); await flush(); await flush(); S.pump(); await flush();
  assert.strictEqual(calls.length, 1, 'g2 waits for the host cool-down');
  step(11 * MIN); S.pump(); await flush(); await flush();
  assert.ok(calls.some((c) => c.id === 'g2'));
  const s = S.feeds.get('g2'); results.set('g2', { ok: true, newItems: 1, headers: { etag: '"v1"', lastModified: 'Fri, 27 Nov 2026 04:30:00 GMT' } });
  step(s.nextDueAt); S._schedule(s, 0); S.pump(); await flush(); await flush();
  S._schedule(s, 0); step(1); S.pump(); await flush();
  assert.deepStrictEqual(calls[calls.length - 1].cond, { etag: '"v1"', lastModified: 'Fri, 27 Nov 2026 04:30:00 GMT' });
});

test('an over-subscribed host stretches every interval by one factor (fast tier stays faster); state round-trips', () => {
  const { S } = clockSched({ hostRules: { 'news.google.com': { concurrency: 1, gapMs: 5000 } } });
  for (let i = 0; i < 3000; i++) S.upsert({ id: 'q' + i, url: `https://news.google.com/rss/search?q=${i}`, tier: i < 900 ? 'T2' : 'T4' });
  const fast = S.effectiveInterval(S.feeds.get('q0')), slow = S.effectiveInterval(S.feeds.get('q2999'));
  const demandPerHour = 900 / (TIERS.T2.base / 3600e3) + 2100 / (TIERS.T4.base / 3600e3), capacityPerHour = 720 * 0.85;
  assert.ok(Math.abs(fast / TIERS.T2.base - demandPerHour / capacityPerHour) < 0.05, `factor ${fast / TIERS.T2.base}`);
  assert.ok(slow > fast);
  const j = S.toJSON(); const { S: S2 } = clockSched(); const r = S2.upsert({ id: 'q0', url: 'https://news.google.com/rss/search?q=0', tier: 'T2' }, { ...j.q0, fails: 2, etag: '"z"' });
  assert.strictEqual(r.fails, 2); assert.strictEqual(r.etag, '"z"');
});

test('analysis: one article key across feeds (Google id, utm stripped); publisher suffix ignored; same story clusters', () => {
  assert.strictEqual(A.canonicalKey({ link: 'https://news.google.com/rss/articles/CBMiAAAABBBBCCCCDDDDEEEEFFFF?oc=5' }), 'gn:CBMiAAAABBBBCCCCDDDDEEEEFFFF');
  assert.strictEqual(A.canonicalKey({ link: 'http://www.Example.in/a/b/?utm_source=x&id=3' }), A.canonicalKey({ link: 'https://example.in/a/b?id=3' }));
  assert.strictEqual(A.normTitle('Infosys wins $2 bn deal - Moneycontrol'), A.normTitle('Infosys wins $2 bn deal – Mint'));
  const C = new A.StoryClusters(); const t = Date.now();
  const a = C.add({ title: 'Tata Motors Q2 profit jumps 40% on JLR demand - ET', source: 'et', t });
  const b = C.add({ title: 'Tata Motors Q2 profit jumps 40 per cent on strong JLR demand | Mint', source: 'mint', t: t + 600e3 });
  const c = C.add({ title: 'Infosys shares fall after guidance cut', source: 'bs', t });
  assert.strictEqual(b.clusterId, a.clusterId); assert.strictEqual(b.sources, 2); assert.notStrictEqual(c.clusterId, a.clusterId);
  const x1 = C.add({ title: 'Reliance shares rise 3% after quarterly results beat estimates', source: 'a', t, syms: ['RELIANCE'] });
  const x2 = C.add({ title: 'Infosys shares rise 3% after quarterly results beat estimates', source: 'b', t, syms: ['INFY'] });
  assert.notStrictEqual(x1.clusterId, x2.clusterId, 'same template headline, different issuers → different stories');
  const s = new A.Seen({ cap: 3 }); for (const k of ['a', 'b', 'c', 'd']) s.add(k, t); assert.strictEqual(s.size, 3); assert.ok(!s.has('a'));
});

test('issuer match: EXACT (title) / DESC / HINT (only the query names it) / ISIN; ambiguous BSE word not a symbol', () => {
  const M = new A.IssuerMatcher({ issuers: [{ symbol: 'ABB', issuer: 'ABB India Limited', isin: 'INE117A01022' }, { symbol: 'BSE', issuer: 'BSE Limited', isin: 'INE118H01025' }, { symbol: 'TATASTEEL', issuer: 'Tata Steel Limited', isin: 'INE081A01020' }] });
  assert.deepStrictEqual(M.match({ title: 'ABB India bags Rs 500 crore order - ET' }), { syms: ['ABB'], specificity: 'EXACT', why: null });
  assert.strictEqual(M.match({ title: 'Capital goods stocks rally', description: 'Tata Steel and others gained' }).specificity, 'DESC');
  assert.strictEqual(M.match({ title: 'Capital goods stocks rally', description: 'nothing named' }, { hintSym: 'ABB' }).specificity, 'HINT');
  assert.deepStrictEqual(M.match({ title: 'Filing INE081A01020 board meeting' }).syms, ['TATASTEEL']);
  assert.strictEqual(M.match({ title: 'BSE Sensex ends flat' }).specificity, 'NONE', '"BSE" in a market headline is the exchange, not the BSE Ltd issuer');
  assert.strictEqual(M.match({ title: 'Sector update', description: 'Tata Steel said' }, { lowSpecificity: true }).specificity, 'HINT', 'low-specificity source needs the title');
  assert.strictEqual(A.reliabilityOf({ host: 'news.google.com' }), 'C'); assert.strictEqual(A.reliabilityOf({ host: 'nsearchives.nseindia.com' }), 'A');
});

function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rssimp-'));
  const imp = path.join(root, 'data', 'rss-feeds', 'imports'); fs.mkdirSync(path.join(imp, 'audit-20261126'), { recursive: true }); fs.mkdirSync(path.join(imp, 'opml-v3'), { recursive: true });
  fs.mkdirSync(path.join(root, 'config'), { recursive: true });
  fs.writeFileSync(path.join(root, 'config', 'rss-feeds.json'), JSON.stringify([
    { id: 'v1a', url: 'https://www.livemint.com/rss/markets', name: 'Mint markets', enabled: false, category: 'ભારત: કંપની અને ક્ષેત્ર સમાચાર' },
    { id: 'v1b', url: 'https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml', name: 'NSE', enabled: true, category: 'ભારત: એક્સચેન્જ જાહેરાતો' }]));
  fs.writeFileSync(path.join(imp, 'audit-20261126', '01_feed_master.csv'), '﻿source_id,source,url,category,kind,priority,publication_status,india_impact\n'
    + 'S1,Mint markets,http://livemint.com/rss/markets/,વ્યાપારી સમાચાર અને વિશ્લેષણ,feed candidate,core,dated item in last 90 days,x\n'
    + 'S2,ECB press,https://www.ecb.europa.eu/rss/press.html,કેન્દ્રીય બેન્ક અને મેક્રો,feed candidate,secondary,dated item in last 90 days,x\n'
    + 'S3,Old blog,https://old.example.com/feed,અન્ય અને પરોક્ષ સ્રોત,feed candidate,nice,last observed item older than 90 days; check expected schedule,x\n'
    + 'S4,SEBI page,https://www.sebi.gov.in/page.html,નિયમન અને અદાલત,feed candidate,minimum,dated item in last 90 days,x\n');
  fs.writeFileSync(path.join(imp, 'audit-20261126', 'all_verified.opml'), '<opml><body><outline text="x" xmlUrl="https://livemint.com/rss/markets"/><outline text="e" xmlUrl="https://www.ecb.europa.eu/rss/press.html"/></body></opml>');
  fs.writeFileSync(path.join(imp, 'audit-20261126', '02_direct_links_NO_IMPORT.csv'), 'source,url\nSEBI,https://www.sebi.gov.in/page.html\n');
  fs.writeFileSync(path.join(imp, 'opml-v3', 'p1.opml'), '<opml><body><outline text="V3 — P01 plain name" title="V3 — P01 plain name">\n<outline type="rss" text="ABB — plain name" title="ABB — plain name" xmlUrl="https://news.google.com/rss/search?q=%22ABB%20India%22&amp;hl=en-IN"/>\n</outline>\n'
    + '<outline text="V3 — P21 legal" title="V3 — P21 legal">\n<outline type="rss" text="ABB — legal" title="ABB — legal" xmlUrl="https://news.google.com/rss/search?q=ABB%20court"/>\n</outline></body></opml>');
  return root;
}

test('import: v1 kept, audit-verified duplicate switched on, NO_IMPORT skipped, tiers, Google fast folder on / others off', () => {
  const { feeds, report } = IMPORT.build({ root: fixtureRoot() });
  const by = (u) => feeds.find((f) => f.url.includes(u));
  assert.strictEqual(by('livemint').origin, 'v1'); assert.strictEqual(by('livemint').enabled, true); assert.strictEqual(by('livemint').enableWhy, 'audit 26-11 verified');
  assert.strictEqual(by('livemint').tier, 'T1'); assert.strictEqual(by('nseindia').tier, 'T0');
  assert.strictEqual(by('ecb.europa').enabled, true); assert.strictEqual(by('old.example').enabled, false); assert.strictEqual(by('old.example').tier, 'T5');
  assert.ok(!by('sebi.gov.in/page'), 'NO_IMPORT direct link not added'); assert.strictEqual(report.skipped.noImport, 1);
  const g1 = feeds.find((f) => /ABB%20India/.test(f.url)), g2 = feeds.find((f) => /court/.test(f.url));
  assert.deepStrictEqual([g1.enabled, g1.tier, g1.hintSym], [true, 'T2', 'ABB']); assert.deepStrictEqual([g2.enabled, g2.tier], [false, 'T4']);
});

test('engine end-to-end (fake fetch): first fetch = backlog rows, later new item = live row with cluster + reliability; HINT never written', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rsseng-'));
  const engineDir = path.join(root, 'engine'), newsDir = path.join(root, 'news'); fs.mkdirSync(engineDir, { recursive: true });
  fs.writeFileSync(path.join(engineDir, 'feeds.json'), JSON.stringify([
    { id: 'n1', url: 'https://pub.example.in/rss', name: 'Pub', host: 'pub.example.in', tier: 'T1', enabled: true, priority: 'core' },
    { id: 'g1', url: 'https://news.google.com/rss/search?q=ABB', name: 'ABB — plain name', host: 'news.google.com', tier: 'T2', enabled: true, hintSym: 'ABB', kind: 'aggregated news search' }]));
  fs.writeFileSync(path.join(root, 'v1.json'), '[]'); fs.writeFileSync(path.join(root, 'cfg.json'), '{"concurrency":4}');
  const issuers = path.join(root, 'iss.csv'); fs.writeFileSync(issuers, 'nse_symbol,issuer,isin\nABB,ABB India Limited,INE117A01022\nTATASTEEL,Tata Steel Limited,INE081A01020\n');
  let gen = 1; const now = Date.now();
  const xml = (items) => `<rss version="2.0"><channel><title>x</title>${items.map((i) => `<item><title>${i[0]}</title><link>${i[1]}</link><pubDate>${new Date(now - 60e3).toUTCString()}</pubDate><description>${i[2] || ''}</description></item>`).join('')}</channel></rss>`;
  const get = async (url) => {
    if (url.includes('pub.example')) return { ok: true, status: 200, headers: {}, text: xml(gen === 1 ? [['Tata Steel Q2 profit rises 20% on strong demand', 'https://pub.example.in/a1']] : [['Tata Steel Q2 profit rises 20% on strong demand', 'https://pub.example.in/a1'], ['ABB India bags big metro order', 'https://pub.example.in/a2']]) };
    return { ok: true, status: 200, headers: {}, text: xml([['Capital goods index gains in trade - ET', 'https://news.google.com/rss/articles/CBMiXXXXXXXXXXXXXXXXXXXXXXXX', 'sector wrap']]) };
  };
  const E = createEngine({ root: path.join(__dirname, '..'), engineDir, newsDir, v1File: path.join(root, 'v1.json'), configFile: path.join(root, 'cfg.json'), issuersFile: issuers, aliasMatcher: null, safeGet: get, spreadMs: 0 });
  const bootAt = Date.now();
  E.start();
  const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i++) await new Promise((r) => setTimeout(r, 20)); };
  await until(() => E.sched.stats.started >= 2 && E.sched.running === 0);
  const bootStatus = E.stats(), lastPollMs = Date.parse(bootStatus.lastPollAt);
  assert.ok(bootStatus.polls >= 2, 'engine starts polling enabled feeds during boot');
  assert.ok(Number.isFinite(lastPollMs) && lastPollMs >= bootAt - 1000 && lastPollMs <= Date.now() + 1000, 'lastPollAt is a real poll start');
  assert.ok(Date.now() - lastPollMs <= 5 * MIN, 'lastPollAt updates within five minutes of boot');
  gen = 2; const s = E.sched.feeds.get('n1'); E.sched._schedule(s, 0); E.sched.pump();
  await until(() => E.sched.stats.started >= 3 && E.sched.running === 0);
  await E.stop();
  const day = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
  const rows = fs.readFileSync(path.join(newsDir, fs.readdirSync(newsDir)[0]), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const ts = rows.find((r) => r.sym === 'TATASTEEL'), abb = rows.find((r) => r.sym === 'ABB');
  assert.strictEqual(ts.backlog, true, 'first fetch of a feed = backlog');
  assert.ok(abb && !abb.backlog && abb.engine === 'v2' && abb.specificity === 'EXACT' && abb.reliability === 'A' && abb.clusterId, JSON.stringify(abb));
  assert.ok(!rows.some((r) => r.feedId === 'g1'), 'Google result that never names ABB (HINT) is not written');
  const items = fs.readFileSync(path.join(engineDir, `items-${day}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(items.some((i) => i.feedId === 'g1' && i.specificity === 'HINT'));
  assert.strictEqual(E.AS.dupArticles, 1, 'the re-served article is a duplicate, not a new row');
  assert.ok(fs.existsSync(path.join(engineDir, 'state.json')) && fs.existsSync(path.join(engineDir, 'stats.json')));
});

test('mount: a temporary v1 list never starts the engine child; v1 poller unchanged', () => {
  const mountRss = require('../rss-feeds/mount');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rssm-'));
  const m = mountRss(null, { configFile: path.join(tmp, 'f.json'), aliasesFile: path.join(tmp, 'a.json'), newsDir: path.join(tmp, 'n'), stateDir: path.join(tmp, 's'), noTimer: true });
  assert.strictEqual(m.engine.enabled, false); assert.strictEqual(m.engine.child, null); m.stop();
});
