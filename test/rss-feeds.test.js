'use strict';
// @test:unit  (S1 new-module contract suite; Testing Rule marker added 2026-11-27)
/* rss-feeds: unsafe URLs refused, RSS 2.0 / Atom / RDF parse, dates → epoch (IST when zoneless), dedupe, alias match,
   STALE warn, OPML import (Feeder export), poll → news archive with published + received time. 0 network. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('../rss-feeds/core');
const mountRss = require('../rss-feeds/mount');

const NOW = Date.parse('2026-11-25T11:00:00+05:30');
const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>Market Wire</title>
 <item><title>Titan Company Q2 profit jumps 20%</title><link>https://ex.com/a</link><guid>g-a</guid><pubDate>Tue, 25 Nov 2026 04:30:00 GMT</pubDate></item>
 <item><title><![CDATA[State Bank of India raises &amp; cuts]]></title><link>https://ex.com/b</link><pubDate>Tue, 25 Nov 2026 09:40:00 +0530</pubDate></item>
 <item><title>Monsoon update for farmers</title><link>https://ex.com/c</link><pubDate>Tue, 25 Nov 2026 09:00:00 +0530</pubDate></item>
</channel></rss>`;
const ATOM = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Atom Desk</title>
 <entry><title>Larsen &amp; Toubro wins order</title><link href="https://ex.com/lt"/><id>tag:lt</id><updated>2026-11-25T10:05:00+05:30</updated></entry>
 <entry><title>No date here</title><link href="https://ex.com/nd"/><id>tag:nd</id></entry></feed>`;
const RDF = `<?xml version="1.0"?><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
 <channel rdf:about="https://ex.com/"><title>RDF Feed</title></channel>
 <item rdf:about="https://ex.com/r1"><title>Infosys signs deal</title><link>https://ex.com/r1</link><dc:date>2026-11-25T10:30:00</dc:date></item></rdf:RDF>`;
const OPML = `<?xml version="1.0" encoding="UTF-8"?><opml version="1.0"><head><title>Feeder export</title></head><body>
 <outline text="Markets" title="Markets"><outline type="rss" text="Market Wire" title="Market Wire" xmlUrl="https://ex.com/rss" htmlUrl="https://ex.com"/>
 <outline type="rss" text="Atom Desk" xmlUrl="https://ex.com/atom"/></outline>
 <outline type="rss" text="Bad" xmlUrl="http://127.0.0.1/feed"/></body></opml>`;

test('URL safety: private / loopback / file / odd ports / userinfo refused; public https allowed', async () => {
  for (const u of ['http://localhost/x', 'http://127.0.0.1/x', 'http://10.1.2.3/x', 'http://172.20.0.1/x', 'http://192.168.1.5/x', 'http://[::1]/x', 'file:///c:/x.xml',
    'https://ex.com:8443/x', 'ftp://ex.com/x', 'https://user:pw@ex.com/x', 'http://169.254.169.254/latest', 'http://intranet/x', 'http://0.0.0.0/x'])
    assert.strictEqual(C.checkUrl(u).ok, false, u);
  assert.strictEqual(C.checkUrl('https://news.example.com/rss.xml').ok, true);
  assert.strictEqual(C.checkUrl('http://news.example.com/rss').ok, true);
  const r = await C.safeGet('https://evil.example.com/rss', { lookupAll: async () => [{ address: '10.0.0.7', family: 4 }] });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.error, 'PRIVATE_ADDRESS', 'DNS answer re-checked');
});

test('redirects: each hop re-checked, at most 3; 304 → notModified', async () => {
  const hops = { 'https://a.example.com/': { status: 302, headers: { location: 'http://127.0.0.1/' } } };
  const mk = (map) => ({ https: { request: (o, cb) => fake(o, cb, map) }, http: { request: (o, cb) => fake(o, cb, map) } });
  function fake(o, cb, map) {
    const url = `${o.protocol}//${o.hostname}${o.path}`;
    const m = map[url] || { status: 200, headers: { 'content-type': 'application/rss+xml', etag: 'e1' }, body: RSS };
    const { EventEmitter } = require('events');
    const req = new EventEmitter(); req.setTimeout = () => {}; req.destroy = () => {};
    req.end = () => setImmediate(() => { const res = new EventEmitter(); res.statusCode = m.status; res.headers = m.headers; res.resume = () => {}; res.destroy = () => {}; cb(res); if (m.body) res.emit('data', Buffer.from(m.body)); res.emit('close'); });
    return req;
  }
  const look = async () => [{ address: '93.184.216.34', family: 4 }];
  const r1 = await C.safeGet('https://a.example.com/', { lookupAll: look, transport: mk(hops) });
  assert.strictEqual(r1.ok, false); assert.strictEqual(r1.error, 'PRIVATE_ADDRESS');
  const loop = {}; for (let i = 0; i < 5; i++) loop[`https://r${i}.example.com/`] = { status: 301, headers: { location: `https://r${i + 1}.example.com/` } };
  const r2 = await C.safeGet('https://r0.example.com/', { lookupAll: look, transport: mk(loop) });
  assert.strictEqual(r2.ok, false); assert.match(r2.error, /more than 3 redirects/);
  const r3 = await C.safeGet('https://ok.example.com/feed', { lookupAll: look, transport: mk({ 'https://ok.example.com/feed': { status: 304, headers: {} } }), etag: 'e1' });
  assert.strictEqual(r3.ok, true); assert.strictEqual(r3.notModified, true);
  const r4 = await C.safeGet('https://ok.example.com/x', { lookupAll: look, transport: mk({}) });
  assert.strictEqual(r4.ok, true); assert.strictEqual(r4.headers.etag, 'e1'); assert.match(r4.text, /Titan/);
});

test('parse RSS 2.0 / Atom / RDF; dates to epoch, zoneless read as IST; ENTITY refused', () => {
  const a = C.parseFeed(RSS);
  assert.strictEqual(a.kind, 'RSS'); assert.strictEqual(a.title, 'Market Wire'); assert.strictEqual(a.items.length, 3);
  assert.strictEqual(a.items[0].t, Date.parse('2026-11-25T10:00:00+05:30'));
  assert.strictEqual(a.items[1].title, 'State Bank of India raises & cuts');
  const b = C.parseFeed(ATOM);
  assert.strictEqual(b.kind, 'ATOM'); assert.strictEqual(b.items[0].link, 'https://ex.com/lt'); assert.strictEqual(b.items[0].guid, 'tag:lt'); assert.strictEqual(b.items[1].t, null);
  const c = C.parseFeed(RDF);
  assert.strictEqual(c.kind, 'RDF'); assert.strictEqual(c.items[0].t, Date.parse('2026-11-25T10:30:00+05:30'), 'zoneless ISO = IST');
  assert.strictEqual(C.parseFeed('<!DOCTYPE x [<!ENTITY a "b">]><rss></rss>').ok, false);
  assert.strictEqual(C.parseFeed('<html><body>hi</body></html>').ok, false);
});

test('verify: VERIFIED / WARN (no date, stale, duplicates, no F&O) / FAILED', () => {
  const m = (it) => (/Titan/.test(it.title) ? ['TITAN'] : /State Bank/.test(it.title) ? ['SBIN'] : /Larsen/.test(it.title) ? ['LT'] : []);
  const ok = (text) => ({ ok: true, status: 200, ms: 120, text, headers: { etag: 'x', lastModified: null }, redirects: [] });
  const v1 = C.verifyFrom(ok(RSS), { now: NOW, matcher: m });
  assert.strictEqual(v1.status, 'VERIFIED', JSON.stringify(v1.reasons)); assert.strictEqual(v1.fnoMatched, 2); assert.strictEqual(v1.fnoExamples.length, 2); assert.strictEqual(v1.etag, true);
  const v2 = C.verifyFrom(ok(ATOM), { now: NOW, matcher: m });
  assert.strictEqual(v2.status, 'WARN'); assert.ok(v2.reasons.some((r) => /^NO_DATE/.test(r)));
  const v3 = C.verifyFrom(ok(RSS), { now: NOW + 3 * 864e5, matcher: m });
  assert.ok(v3.reasons.some((r) => /^STALE/.test(r)), 'newest 3 days old across trading days → STALE');
  const fri = RSS.replace(/25 Nov 2026/g, '27 Nov 2026');   // newest Friday 27-11 10:00, read Sunday 29-11 20:00
  assert.ok(!C.verifyFrom(ok(fri), { now: Date.parse('2026-11-29T20:00:00+05:30'), matcher: m }).reasons.some((r) => /^STALE/.test(r)), 'weekend gap is not STALE');
  const dup = RSS.replace('https://ex.com/b', 'https://ex.com/a').replace('https://ex.com/c', 'https://ex.com/a').replace('<guid>g-a</guid>', '');
  assert.ok(C.verifyFrom(ok(dup), { now: NOW, matcher: m }).reasons.some((r) => /^DUPLICATES/.test(r)));
  assert.ok(C.verifyFrom(ok(RSS), { now: NOW, matcher: () => [] }).reasons.some((r) => /^NO_FNO_MATCH/.test(r)));
  assert.strictEqual(C.verifyFrom({ ok: false, kind: 'HTTP', error: 'HTTP 404', status: 404 }, { now: NOW }).status, 'FAILED');
  assert.strictEqual(C.verifyFrom(ok('<rss><channel></channel></rss>'), { now: NOW }).status, 'FAILED');
});

test('stale rule counts trading days only: Friday news read on Sunday is not STALE', () => {
  const fri = Date.parse('2026-11-27T10:00:00+05:30'), sun = Date.parse('2026-11-29T20:00:00+05:30');
  assert.strictEqual(C.tradingBetween(fri + 864e5, sun, () => false), false);
  assert.strictEqual(C.tradingBetween(fri + 864e5, Date.parse('2026-11-30T12:00:00+05:30'), () => false), true);
});

test('itemKey dedupe: guid → link → hash; toNews keeps published + received, lateFeed > 15 min', () => {
  assert.strictEqual(C.itemKey({ guid: 'g1', link: 'l' }), 'g:g1');
  assert.strictEqual(C.itemKey({ link: 'l' }), 'l:l');
  assert.match(C.itemKey({ title: 'x', t: 1 }), /^h:[0-9a-f]{40}$/);
  const rows = C.toNews({ title: 'T', link: 'u', t: NOW - 20 * 60e3 }, ['TITAN', 'SBIN'], { feedName: 'F', receivedAt: NOW });
  assert.strictEqual(rows.length, 2); assert.strictEqual(rows[0].t, NOW - 20 * 60e3); assert.strictEqual(rows[0].receivedAt, NOW); assert.strictEqual(rows[0].lateFeed, true); assert.strictEqual(rows[0].tSource, 'published');
  const nd = C.toNews({ title: 'T', link: 'u', t: null }, ['TITAN'], { feedName: 'F', receivedAt: NOW });
  assert.strictEqual(nd[0].t, NOW); assert.strictEqual(nd[0].tSource, 'received'); assert.strictEqual(nd[0].lateFeed, false);
});

test('alias match with the real matcher + seeded config/symbol-aliases.json (whole word, generic words ignored)', () => {
  const aliases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'symbol-aliases.json'), 'utf8')); delete aliases._doc;
  const M = require('../news-engine/engines/news/match').buildMatcher({ extraAliases: aliases });
  assert.ok(M.match({ title: 'Titan Company shares rise after Q2 results' }).includes('TITAN'));
  assert.ok(M.match({ title: 'State Bank of India cuts lending rate' }).includes('SBIN'));
  assert.deepStrictEqual(M.match({ title: 'India power demand hits record' }), [], 'generic words match nothing');
  assert.deepStrictEqual(M.match({ title: 'Titanic movie re-release' }), [], 'whole word only');
});

test('mount: OPML import (Feeder export) + poll → archive rows, dedupe on re-poll, 304, 5 fails → FAILED + P4, archive not delete', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-'));
  const routes = {}; const app = { get: (p, ...h) => { routes['GET ' + p] = h.pop(); }, post: (p, ...h) => { routes['POST ' + p] = h.pop(); }, patch: (p, ...h) => { routes['PATCH ' + p] = h.pop(); }, delete: (p, ...h) => { routes['DELETE ' + p] = h.pop(); } };
  let clock = NOW, mode = 'ok'; const sent = [];
  const safeGet = async (url, o) => {
    if (mode === 'fail') return { ok: false, kind: 'NETWORK', error: 'ECONNRESET', redirects: [], headers: {} };
    if (o && o.etag === 'e1' && mode === '304') return { ok: true, notModified: true, status: 304, headers: {}, redirects: [] };
    return { ok: true, status: 200, ms: 50, redirects: [], headers: { etag: 'e1', lastModified: null }, text: /atom/.test(url) ? ATOM : RSS };
  };
  const matcher = { match: (it) => (/Titan/.test(it.title) ? ['TITAN'] : /Larsen/.test(it.title) ? ['LT'] : []), isNameOnly: () => false };
  const R = mountRss(app, { now: () => clock, configFile: path.join(tmp, 'rss-feeds.json'), newsDir: path.join(tmp, 'news'), stateDir: path.join(tmp, 'state'), safeGet, matcher, noTimer: true,
    inbox: { send: async (x) => { sent.push(x); return { delivered: true }; } } });
  const call = async (k, req) => { const o = { code: 200 }; const res = { status: (c) => { o.code = c; return res; }, json: (b) => { o.body = b; } }; await routes[k]({ query: {}, params: {}, body: {}, ...req }, res); return o; };
  const add = await call('POST /api/rss/feeds', { body: OPML });
  assert.strictEqual(add.body.added, 2); assert.strictEqual(add.body.refused.length, 1); assert.strictEqual(add.body.refused[0].error, 'PRIVATE_ADDRESS');
  await new Promise((r) => setTimeout(r, 20));
  const list = (await call('GET /api/rss/feeds')).body.feeds;
  assert.strictEqual(list.length, 2); assert.ok(list.every((f) => ['VERIFIED', 'WARN'].includes(f.status)), JSON.stringify(list.map((f) => f.status)));
  assert.ok(list.every((f) => f.enabled === false && f.origin === 'opml'), 'OPML import starts disabled (ORDER-1410)');
  assert.ok(list.some((f) => f.category === 'Markets'), 'OPML folder kept as category');
  await R.tick(); assert.ok(!fs.existsSync(path.join(tmp, 'news', '2026-11-25.jsonl')), 'disabled feeds are not polled');
  for (const f of list) await call('PATCH /api/rss/feeds/:id', { params: { id: f.id }, body: { enabled: true } });
  await R.tick();
  const day = fs.readFileSync(path.join(tmp, 'news', '2026-11-25.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepStrictEqual(day.map((r) => r.sym).sort(), ['LT', 'TITAN']);
  const ti = day.find((r) => r.sym === 'TITAN');
  assert.strictEqual(ti.t, Date.parse('2026-11-25T10:00:00+05:30')); assert.strictEqual(ti.receivedAt, NOW); assert.strictEqual(ti.lateFeed, true); assert.strictEqual(ti.source, 'Market Wire');
  clock += 3 * 60e3; await R.tick();
  assert.strictEqual(fs.readFileSync(path.join(tmp, 'news', '2026-11-25.jsonl'), 'utf8').trim().split('\n').length, 2, 'dedupe: nothing new written on re-poll');
  const items = await call('GET /api/rss/items', { query: { symbol: 'titan', since: String(NOW - 864e5) } });
  assert.strictEqual(items.body.count, 1);
  mode = '304'; clock += 3 * 60e3; await R.tick();
  mode = 'fail'; const f0 = R.feeds()[0];
  for (let i = 0; i < 5; i++) { await R.poll(f0); }
  assert.strictEqual(f0.status, 'FAILED'); assert.strictEqual(sent.filter((x) => x.priority === 'P4').length, 1);
  const del = await call('DELETE /api/rss/feeds/:id', { params: { id: f0.id } });
  assert.strictEqual(del.body.archived.archived, true);
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'rss-feeds.json'), 'utf8'));
  assert.strictEqual(saved.length, 2, 'archived feed kept in the file'); assert.strictEqual((await call('GET /api/rss/feeds')).body.feeds.length, 1);
  const bad = await call('POST /api/rss/feeds', { body: { url: 'http://192.168.0.1/rss' } });
  assert.strictEqual(bad.body.refused[0].error, 'PRIVATE_ADDRESS');
});

test('ONE-SIDE news tag uses the published time and flags a late feed', () => {
  const SC = require('../oneside/scanner');
  const alertT = NOW, prevClose = NOW - 20 * 3600e3;
  const rows = C.toNews({ title: 'Titan Company Q2 profit jumps', link: 'u', t: NOW - 30 * 60e3 }, ['TITAN'], { feedName: 'Market Wire', receivedAt: NOW - 5 * 60e3 });
  const tag = SC.newsTag(rows, 'TITAN', alertT, prevClose).tag;
  assert.strictEqual(tag, 'NEWS 30m: Titan Company Q2 profit jumps (Market Wire · late feed)');
});

test('decideEnable (ORDER-1410): NSE always on, AMFI off without match, macro on, F&O match rule, FAILED off', () => {
  const V = (status, reasons, m) => ({ status, reasons: reasons || [], fnoMatched: m });
  const d = (url, cat, v) => C.decideEnable({ url, category: cat }, v);
  assert.strictEqual(d('https://www.nseindia.com/x.xml', 'ભારત: એક્સચેન્જ જાહેરાતો', V('WARN', ['NO_FNO_MATCH: x'], 0)).enabled, true);
  assert.strictEqual(d('https://www.nseindia.com/x.xml', 'ભારત: એક્સચેન્જ જાહેરાતો', V('FAILED', ['HTTP'], 0)).enabled, false);
  assert.strictEqual(d('https://portal.amfiindia.com/a', 'AMFI', V('VERIFIED', [], 0)).enabled, false);
  assert.strictEqual(d('https://portal.amfiindia.com/a', 'AMFI', V('VERIFIED', [], 2)).enabled, true);
  const m = d('https://www.federalreserve.gov/feeds/x.xml', 'x', V('WARN', ['NO_FNO_MATCH: none'], 0));
  assert.deepStrictEqual([m.enabled, m.macro], [true, true]);
  assert.strictEqual(d('https://ex.com/r', 'c', V('WARN', ['STALE: 30 h'], 3)).enabled, true);
  assert.strictEqual(d('https://ex.com/r', 'c', V('WARN', ['DUPLICATES: 40 %'], 3)).enabled, false);
  assert.strictEqual(d('https://ex.com/r', 'c', V('VERIFIED', [], 0)).enabled, false);
  // ORDER-1635 #2: non-Indian feed needs >= 2 distinct F&O symbols; Indian feed >= 1
  assert.strictEqual(d('https://ex.com/r', 'c', { ...V('VERIFIED', [], 5), fnoSymbols: 1 }).enabled, false);
  assert.strictEqual(d('https://ex.com/r', 'c', { ...V('VERIFIED', [], 5), fnoSymbols: 2 }).enabled, true);
  assert.strictEqual(d('https://www.moneycontrol.in/r', 'c', { ...V('VERIFIED', [], 1), fnoSymbols: 1 }).enabled, true);
  assert.strictEqual(d('https://ex.com/r', 'ભારત: સમાચાર', { ...V('VERIFIED', [], 1), fnoSymbols: 1 }).enabled, true);
});

test('mount: verify-all (4 parallel, 1/host) applies the enable rule to origin opml; macro feed polls as sym MARKET', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rssva-'));
  const routes = {}; const app = { get: (p, ...h) => { routes['GET ' + p] = h.pop(); }, post: (p, ...h) => { routes['POST ' + p] = h.pop(); }, patch() {}, delete() {} };
  const safeGet = async () => ({ ok: true, status: 200, ms: 5, redirects: [], headers: {}, text: RSS });
  const matcher = { match: (it) => (/Titan/.test(it.title) ? ['TITAN'] : []), isNameOnly: () => false };
  const R = mountRss(app, { now: () => NOW, configFile: path.join(tmp, 'f.json'), newsDir: path.join(tmp, 'news'), stateDir: path.join(tmp, 'state'), safeGet, matcher, noTimer: true });
  const call = async (k, req) => { const o = { code: 200 }; const res = { status: (c) => { o.code = c; return res; }, json: (b) => { o.body = b; } }; await routes[k]({ query: {}, params: {}, body: {}, ...req }, res); return o; };
  await call('POST /api/rss/feeds', { body: '<opml><body><outline text="Markets"><outline type="rss" text="A" xmlUrl="https://ex.com/a"/></outline><outline text="Macro"><outline type="rss" text="Fed" xmlUrl="https://www.federalreserve.gov/f.xml"/></outline></body></opml>' });
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(R.feeds().every((f) => f.enabled === false && f.origin === 'opml'));
  assert.strictEqual((await call('POST /api/rss/verify-all', { body: { origin: 'opml' } })).body.started, 2);
  for (let i = 0; i < 50 && (await call('GET /api/rss/verify-all/status')).body.running; i++) await new Promise((r) => setTimeout(r, 20));
  const st = (await call('GET /api/rss/verify-all/status')).body;
  assert.strictEqual(st.done, 2); assert.strictEqual(st.enabled, 1); // ORDER-1635 #2: ex.com (non-Indian) matches only 1 symbol (TITAN) -> off; macro Fed on
  assert.strictEqual(R.feeds().find((f) => /ex\.com/.test(f.url)).enabled, false);
  const fed = R.feeds().find((f) => /federal/.test(f.url)); assert.strictEqual(fed.macro, true); assert.strictEqual(fed.category, 'macro');
  await R.poll(fed);
  const rows = fs.readFileSync(path.join(tmp, 'news', '2026-11-25.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(rows.length >= 3 && rows.every((r) => r.sym === 'MARKET'));
});

test('mount status reports fresh v2 poll counts instead of idle v1 counters', () => {
  const { EventEmitter } = require('events');
  const childProcess = require('child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rssstatus-'));
  const engineDir = path.join(tmp, 'engine'), statsFile = path.join(engineDir, 'stats.json');
  fs.mkdirSync(engineDir, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'engine-config.json'), JSON.stringify({ enabled: true }));
  const lastPollAt = new Date(NOW - 30e3).toISOString();
  fs.writeFileSync(statsFile, JSON.stringify({ at: new Date(NOW).toISOString(), polls: 12, lastPollAt }));
  const routes = {};
  const app = {
    get: (route, ...handlers) => { routes['GET ' + route] = handlers.pop(); },
    post: (route, ...handlers) => { routes['POST ' + route] = handlers.pop(); },
    patch: (route, ...handlers) => { routes['PATCH ' + route] = handlers.pop(); },
    delete: (route, ...handlers) => { routes['DELETE ' + route] = handlers.pop(); },
  };
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 12345; child.kill = () => {};
  const originalFork = childProcess.fork;
  childProcess.fork = () => child;
  let R;
  try {
    R = mountRss(app, { now: () => NOW, configFile: path.join(tmp, 'rss-feeds.json'), engineConfigFile: path.join(tmp, 'engine-config.json'),
      engineDir, newsDir: path.join(tmp, 'news'), stateDir: path.join(tmp, 'state'), noTimer: true });
  } finally {
    childProcess.fork = originalFork;
  }
  try {
    const res = { json(body) { this.body = body; } };
    routes['GET /api/rss/status']({ query: {} }, res);
    assert.strictEqual(R.engine.enabled, true);
    assert.strictEqual(res.body.poller, 'v2');
    assert.strictEqual(res.body.polls, 12);
    assert.strictEqual(res.body.lastPollAt, lastPollAt);
    assert.strictEqual(res.body.engineStatsAgeSec, 0);
  } finally {
    if (R) R.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
