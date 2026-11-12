'use strict';
// Standalone NEWS RADAR server (no dependencies). Run: node scripts/news-server.js  -> http://localhost:3100/news.html
const http = require('http');
const fs = require('fs');
const path = require('path');
const { createNewsEngine } = require('../engines/news');

const PORT = Number(process.env.NEWS_PORT || 3100);
const ROOT = path.join(__dirname, '..');
let watchlist = [];
try { watchlist = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'news', 'watchlist.json'), 'utf8')); } catch (_) { /* optional */ }

const engine = createNewsEngine({ watchlist });
engine.start();
console.log(`[news] ${engine.feeds.length} feeds loaded (tier A: ${engine.feeds.filter((f) => f.tier === 'A').length}). Window 08:30-23:30 IST.`);

function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
}

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const q = Object.fromEntries(u.searchParams);
  const sinceMs = Number(q.sinceH || 6) * 3.6e6;
  if (u.pathname === '/api/news/top') return send(res, 200, { label: 'estimate, INFO_ONLY', generatedAt: new Date().toISOString(), items: engine.store.top({ sinceMs, minScore: Number(q.minScore || 1) }).slice(0, 300) });
  if (u.pathname === '/api/news') return send(res, 200, { label: 'estimate, INFO_ONLY', items: engine.store.query({ symbol: q.symbol, minScore: Number(q.minScore || 0), side: q.side, sinceMs }).slice(0, 500) });
  if (u.pathname === '/api/news/health') {
    const h = engine.poller.health(); const c = (s) => h.filter((x) => x.status === s).length;
    return send(res, 200, { feeds: h.length, ok: c('ok'), blocked: c('blocked'), error: c('error'), pending: c('pending'), inWindow: engine.poller.inWindow(), detail: h });
  }
  if (u.pathname === '/' || u.pathname === '/news.html') return send(res, 200, fs.readFileSync(path.join(ROOT, 'public', 'news.html'), 'utf8'), 'text/html; charset=utf-8');
  send(res, 404, { error: 'not found' });
}).listen(PORT, '127.0.0.1', () => console.log(`[news] NEWS RADAR -> http://localhost:${PORT}/news.html`));
