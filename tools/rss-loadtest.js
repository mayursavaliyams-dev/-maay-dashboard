'use strict';
/**
 * tools/rss-loadtest.js — OFFLINE load test of the v2 RSS engine (rss-feeds/engine.js) at Feeder scale.
 *
 *   node tools/rss-loadtest.js [--feeds 15000] [--concurrency 32] [--hosts 150] [--items 20] [--new 2]
 *
 * A local HTTP server on 127.0.0.1 serves N synthetic feeds (mix: 200 with items, 304 when the ETag matches, slow
 * 1.5–3 s, HTTP 500, empty). The engine runs with an injected test-only fetch that sends every host name to that local
 * server (the real SSRF guard refuses loopback, as it should). Pass 1 = cold (every item new), pass 2 = warm (only
 * `--new` items per feed are new). Reports wall time, feeds/s, CPU ms per feed, peak RSS, the engine's event-loop
 * delay and rows written. Writes into a temp directory only; no network beyond 127.0.0.1.
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createEngine } = require('../rss-feeds/engine');
const C = require('../rss-feeds/core');

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? Number(process.argv[i + 1]) : d; };
const N = arg('feeds', 15000), CONC = arg('concurrency', 32), HOSTS = arg('hosts', 150), ITEMS = arg('items', 20), NEW = arg('new', 2);
const SYMS = ['RELIANCE', 'TCS', 'INFY', 'HDFCBANK', 'ICICIBANK', 'SBIN', 'TATAMOTORS', 'WIPRO', 'HCLTECH', 'LT', 'ITC', 'AXISBANK', 'MARUTI', 'SUNPHARMA', 'BHARTIARTL'];
const NAMES = ['Reliance Industries', 'Tata Consultancy Services', 'Infosys', 'HDFC Bank', 'ICICI Bank', 'State Bank of India', 'Tata Motors', 'Wipro', 'HCL Technologies', 'Larsen & Toubro', 'ITC', 'Axis Bank', 'Maruti Suzuki', 'Sun Pharma', 'Bharti Airtel'];

let pass = 1;
const VOCAB = 'rally slump order contract merger stake board dividend bonus split guidance outlook margin revenue profit loss demand export import tariff rating upgrade downgrade target court penalty probe fraud ceo resigns appoints plant capacity expansion acquisition divestment pledge block deal promoter fii dii buyback rights issue ipo listing debt bond loan npa recovery monsoon crude gold silver steel cement power solar wind ev battery chip software cloud ai telecom tariff spectrum pharma usfda approval recall warning letter fine sebi rbi gst tax subsidy policy budget infra railway defence order book metro airport port shipping logistics retail fmcg auto sales volume launch recall strike labour wage hike cut rate repo inflation gdp pmi iip trade deficit rupee dollar yield'.split(' ');
const pickW = (a, b) => { const o = []; let x = (a * 2654435761 + b * 40503) >>> 0; for (let j = 0; j < 8; j++) { x = (x * 1103515245 + 12345) >>> 0; o.push(VOCAB[x % VOCAB.length]); } return o.join(' '); };
function feedXml(i) {
  const items = [];
  const stable = i % 20 >= 3 && i % 20 <= 7;            // 304-capable feeds never change
  const gen = pass === 1 || stable ? 0 : 1;
  for (let k = 0; k < ITEMS; k++) {
    const fresh = gen && k < NEW;                       // pass 2: the first NEW items are new
    const id = fresh ? `p2-${i}-${k}` : `p1-${i}-${k}`;
    const n = (i + k) % NAMES.length;
    const title = k % 3 === 0 ? `${NAMES[n]} shares rise ${k % 7}% after quarterly results beat estimates ${id}` : `${pickW(i, k + (gen ? 1000 : 0))} ${id}`;
    items.push(`<item><title>${title}</title><link>https://pub${i % 40}.example.in/a/${id}</link><guid>${id}</guid><pubDate>${new Date(Date.now() - k * 60e3).toUTCString()}</pubDate><description>Report on ${NAMES[n]} and the wider market. ${'lorem ipsum '.repeat(20)}</description></item>`);
  }
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed ${i}</title>${items.join('')}</channel></rss>`;
}
const server = http.createServer((req, res) => {
  const i = Number((req.url.match(/\/f\/(\d+)/) || [])[1]);
  const kind = i % 20;                                  // 0 → 500, 1 → slow, 2 → empty, 3–7 → 304-capable, rest 200
  const etag = kind >= 3 && kind <= 7 ? `"e${i}"` : `"e${i}-${pass}"`;
  if (kind === 0) { res.writeHead(500); return res.end('err'); }
  const send = () => {
    if (kind >= 3 && kind <= 7 && req.headers['if-none-match'] === etag) { res.writeHead(304); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/rss+xml', ETag: etag });
    res.end(kind === 2 ? '<?xml version="1.0"?><rss version="2.0"><channel><title>empty</title></channel></rss>' : feedXml(i));
  };
  if (kind === 1) setTimeout(send, 1500 + (i % 15) * 100); else send();
});

/* test-only fetch: same request shape as core.safeGet, but every host resolves to the local server */
function makeLocalGet(port) {
  return (url, o = {}) => new Promise((resolve) => {
    const u = new URL(url); const t0 = Date.now();
    const headers = { 'User-Agent': 'loadtest' }; if (o.etag) headers['If-None-Match'] = o.etag;
    const req = http.request({ host: '127.0.0.1', port, path: u.pathname, headers, agent: false }, (res) => {
      const chunks = []; res.on('data', (d) => chunks.push(d));
      res.on('end', () => {
        const h = { etag: res.headers.etag || null, lastModified: null };
        if (res.statusCode === 304) return resolve({ ok: true, notModified: true, status: 304, headers: h, ms: Date.now() - t0 });
        if (res.statusCode !== 200) return resolve({ ok: false, kind: 'HTTP', error: `HTTP ${res.statusCode}`, status: res.statusCode, headers: h });
        resolve({ ok: true, notModified: false, status: 200, headers: h, text: Buffer.concat(chunks).toString('utf8'), ms: Date.now() - t0 });
      });
    });
    req.setTimeout(o.timeoutMs || 10000, () => { req.destroy(); resolve({ ok: false, kind: 'TIMEOUT', error: 'timeout' }); });
    req.on('error', (e) => resolve({ ok: false, kind: 'NETWORK', error: e.message }));
    req.end();
  });
}

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-load-'));
  const engineDir = path.join(tmp, 'engine'), newsDir = path.join(tmp, 'news'); fs.mkdirSync(engineDir, { recursive: true });
  const feeds = []; for (let i = 0; i < N; i++) feeds.push({ id: 'f' + i, url: `https://h${i % HOSTS}.loadtest.example/f/${i}`, name: `Feed ${i}`, host: `h${i % HOSTS}.loadtest.example`, tier: 'T3', enabled: true, origin: 'loadtest' });
  fs.writeFileSync(path.join(engineDir, 'feeds.json'), JSON.stringify(feeds));
  fs.writeFileSync(path.join(tmp, 'rss-engine.json'), JSON.stringify({ concurrency: CONC, hostRules: {} }));
  fs.writeFileSync(path.join(tmp, 'v1.json'), '[]');
  const E = createEngine({ root: path.join(__dirname, '..'), engineDir, newsDir, v1File: path.join(tmp, 'v1.json'), configFile: path.join(tmp, 'rss-engine.json'), safeGet: makeLocalGet(port), spreadMs: 0 });
  /* load-test hosts: 2 at a time, no gap (measure the engine, not politeness) */
  E.sched.hostDefault = { concurrency: 2, gapMs: 0 };
  let peakRss = 0; const memT = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 200);
  const result = {};
  for (pass = 1; pass <= 2; pass++) {
    const startedBefore = E.sched.stats.started;
    if (pass === 2) { for (const s of E.sched.feeds.values()) E.sched._schedule(s, Date.now()); }
    const cpu0 = process.cpuUsage(), t0 = Date.now(), rows0 = E.AS.rows, items0 = E.AS.newItems;
    if (pass === 1) E.start(); else E.sched.pump();
    await new Promise((r) => { const h = setInterval(() => { if (E.sched.stats.started - startedBefore >= N && E.sched.running === 0) { clearInterval(h); r(); } }, 100); });
    const cpu = process.cpuUsage(cpu0), wall = (Date.now() - t0) / 1000;
    const st = E.stats();
    result['pass' + pass] = { feeds: N, wallSec: +wall.toFixed(1), feedsPerSec: +(N / wall).toFixed(0), cpuMsPerFeed: +((cpu.user + cpu.system) / 1000 / N).toFixed(2),
      newItems: E.AS.newItems - items0, rowsWritten: E.AS.rows - rows0, eventLoopMs: st.eventLoopMs, heapMB: st.memoryMB.heapUsed };
    console.log(JSON.stringify(result['pass' + pass]));
  }
  result.peakRssMB = Math.round(peakRss / 1048576);
  result.analysis = { bySpec: E.AS.bySpec, dupArticles: E.AS.dupArticles, clusterRepeats: E.AS.clusterRepeats, seenKeys: E.stats().analysis.seenKeys, clusters: E.stats().analysis.clusters };
  result.scheduler = E.sched.status().totals;
  clearInterval(memT);
  await E.stop(); server.close();
  console.log(JSON.stringify({ summary: result, concurrency: CONC, hosts: HOSTS, itemsPerFeed: ITEMS, newPerFeedPass2: NEW, tmp }, null, 1));
  void C;
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
