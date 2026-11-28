'use strict';
/* tools/rss-verify-preview.js — OFFLINE preview of ORDER-1410: import the owner's OPML (all disabled), VERIFY every feed
   (max 4 parallel, 1 per host) and apply the enable rule, using rss-feeds/mount.js against a SCRATCH dir. The live
   config/rss-feeds.json is never touched; no server, no timer. Output: <out>/summary.json + <out>/rss-feeds.json.
   usage: node tools/rss-verify-preview.js <file.opml> <outDir> [--limit N] */
const fs = require('fs'); const path = require('path');
const [, , opmlFile, outDir, ...rest] = process.argv;
if (!opmlFile || !outDir) { console.error('usage: node tools/rss-verify-preview.js <file.opml> <outDir> [--limit N]'); process.exit(2); }
const li = rest.indexOf('--limit'); const limit = li >= 0 ? Number(rest[li + 1]) : 0;
fs.mkdirSync(outDir, { recursive: true });
const routes = {};
const app = { get: (p, ...h) => { routes['GET ' + p] = h[h.length - 1]; }, post: (p, ...h) => { routes['POST ' + p] = h[h.length - 1]; },
  patch: (p, ...h) => { routes['PATCH ' + p] = h[h.length - 1]; }, delete: (p, ...h) => { routes['DELETE ' + p] = h[h.length - 1]; } };
const root = path.resolve(__dirname, '..');
require('../rss-feeds/mount')(app, { configFile: path.join(outDir, 'rss-feeds.json'), newsDir: path.join(outDir, 'news'), stateDir: path.join(outDir, 'state'),
  aliasesFile: path.join(root, 'config', 'symbol-aliases.json'), noTimer: true, log: () => {} });
const call = (key, req) => new Promise((resolve) => { const res = { status(c) { this.code = c; return this; }, json(o) { resolve({ code: this.code || 200, body: o }); } }; routes[key](req, res); });
(async () => {
  let opml = fs.readFileSync(opmlFile, 'utf8');
  if (limit) { const m = opml.match(/<outline[^>]*xmlUrl=[^>]*>/gi) || []; const keep = new Set(m.slice(0, limit)); opml = opml.replace(/<outline[^>]*xmlUrl=[^>]*\/?>(<\/outline>)?/gi, (x) => (keep.has(x.replace(/<\/outline>$/i, '')) ? x : '')); }
  const add = await call('POST /api/rss/feeds', { body: opml });
  console.log('import', add.code, 'added', add.body.added, 'dup', add.body.duplicates, 'refused', (add.body.refused || []).length);
  await new Promise((r) => setTimeout(r, 500));
  const st = await call('POST /api/rss/verify-all', { body: { origin: 'opml', apply: true } });
  console.log('verify-all', JSON.stringify(st.body));
  for (;;) { await new Promise((r) => setTimeout(r, 3000)); const s = (await call('GET /api/rss/verify-all/status', {})).body; process.stdout.write(`\r${s.done}/${s.total}   `); if (!s.running) { console.log(); fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(s, null, 1)); console.log(JSON.stringify({ byStatus: s.byStatus, enabled: s.enabled, failedReasons: s.failedReasons }, null, 1)); break; } }
  process.exit(0);
})();
