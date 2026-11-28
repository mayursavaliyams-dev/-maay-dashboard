'use strict';
// NEWS ENGINE — RSS (Google News + NSE + ET/Moneycontrol) -> match symbol -> score. INFO_ONLY.
// Usage inside server.js:
//   const news = require('./engines/news').createNewsEngine({ watchlist, getPrice, alert });
//   news.start(); app.use(news.router(express));
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadFeeds } = require('./feeds');
const { buildMatcher } = require('./match');
const { scoreItem } = require('./score');
const { NewsStore } = require('./store');
const { Poller } = require('./poller');

const ROOT = path.join(__dirname, '..', '..');

function createNewsEngine(opts = {}) {
  const {
    configDir = path.join(ROOT, 'config', 'news'),
    dataDir = path.join(ROOT, 'data', 'news'),
    watchlist = [],
    getPrice = () => null,             // (symbol) -> number|null from EXISTING quote cache, no new Dhan calls
    alert = (msg, item) => console.log('[NEWS ALERT]', msg),
    alertMinScore = 8,
    alertMaxAgeMin = 30,
    log = console.log,
    pollerOpts = {},
  } = opts;

  const feeds = loadFeeds({ dir: configDir, watchlist });
  const matcher = buildMatcher({ dir: configDir });
  const store = new NewsStore({ dataDir });
  const scoreLog = path.join(dataDir, 'score-log.jsonl');

  function ingest(raw, { feedSymbol = null, sourceName = null, ownFeed = false } = {}) {
    if (matcher.isNameOnly(raw)) return { item: null, isNew: false, skipped: 'NAME_ONLY' };
    if (matcher.isJobAd(raw)) return { item: null, isNew: false, skipped: 'JOB_AD' };
    const firstSeenAt = new Date().toISOString();
    const symbols = matcher.match(raw, feedSymbol);
    // A company's OWN official feed rarely names the company in the headline: the feed's symbol is the subject
    if (ownFeed && feedSymbol && !symbols.includes(feedSymbol)) symbols.unshift(feedSymbol);
    const base = {
      title: raw.title, link: raw.link || null, description: (raw.description || '').slice(0, 500),
      publisher: raw.source || null, publishedAt: raw.publishedAt || null,
      firstSeenAt, confirmedAtTime: firstSeenAt, symbols,
    };
    const sc = scoreItem(base);
    const { item, isNew } = store.upsert({ ...base, ...sc }, sourceName);
    if (!isNew) return { item, isNew };
    if (item.score >= 6 && symbols.length) {
      const prices = Object.fromEntries(symbols.map((s) => { let p = null; try { p = getPrice(s); } catch (_) { p = null; } return [s, p ?? null]; }));
      fs.appendFileSync(scoreLog, JSON.stringify({ key: item.key, firstSeenAt, symbols, score: item.score, direction: item.direction, side: item.side, priceAtSeen: prices, title: item.title }) + '\n');
    }
    const fresh = item.freshnessMin !== null && item.freshnessMin <= alertMaxAgeMin;
    if (item.score >= alertMinScore && fresh && symbols.length) {
      try { alert(`INFO_ONLY NEWS | ${symbols.join(',')} | ${item.score}/10 ${item.direction || ''} ${item.side} | ${item.title}`, item); } catch (e) { log('[news] alert failed', e.message); }
    }
    return { item, isNew };
  }

  const poller = new Poller({
    feeds, log, ...pollerOpts,
    onItems: async (feed, items) => {
      for (const raw of items) ingest(raw, { feedSymbol: feed.symbol, sourceName: feed.title, ownFeed: String(feed.folder || '').startsWith('5 Company Official') });
    },
  });

  function router(express, opts = {}) {
    const base = opts.prefix || '/api/news';
    const r = express.Router();
    r.get(base + '', (req, res) => {
      const sinceH = Number(req.query.sinceH || 6);
      res.json({ label: 'estimate, INFO_ONLY', items: store.query({ symbol: req.query.symbol, minScore: Number(req.query.minScore || 0), side: req.query.side, sinceMs: sinceH * 3.6e6 }).slice(0, 500) });
    });
    r.get(base + '/top', (req, res) => {
      const sinceH = Number(req.query.sinceH || 6);
      res.json({ label: 'estimate, INFO_ONLY', generatedAt: new Date().toISOString(), items: store.top({ sinceMs: sinceH * 3.6e6, minScore: Number(req.query.minScore || 1) }).slice(0, 300) });
    });
    r.get(base + '/health', (req, res) => {
      const h = poller.health();
      const count = (s) => h.filter((x) => x.status === s).length;
      res.json({ feeds: h.length, ok: count('ok'), blocked: count('blocked'), error: count('error'), pending: count('pending'), inWindow: poller.inWindow(), detail: h });
    });
    // Feeder webhook (disabled unless env FEEDER_WEBHOOK_SECRET is set)
    r.post(base + '/feeder', express.json({ limit: '1mb' }), (req, res) => {
      const secret = process.env.FEEDER_WEBHOOK_SECRET;
      if (!secret) return res.status(404).json({ error: 'feeder webhook disabled' });
      const got = String(req.get('x-feeder-secret') || req.query.secret || '');
      const ok = got.length === secret.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(secret));
      if (!ok) return res.status(401).json({ error: 'bad secret' });
      const b = req.body || {};
      const list = Array.isArray(b.items) ? b.items : [b.item || b];
      let added = 0;
      for (const x of list) {
        const raw = { title: x.title, link: x.url || x.link, description: x.description || x.content || '', publishedAt: x.published || x.publishedAt || x.date || null, source: x.feed_title || x.feed?.title || 'Feeder' };
        if (!raw.title) continue;
        if (raw.publishedAt && !Number.isFinite(Date.parse(raw.publishedAt))) raw.publishedAt = null;
        else if (raw.publishedAt) raw.publishedAt = new Date(raw.publishedAt).toISOString();
        if (ingest(raw, { sourceName: 'Feeder: ' + raw.source }).isNew) added++;
      }
      res.json({ ok: true, added });
    });
    return r;
  }

  return { start: () => poller.start(), stop: () => poller.stop(), ingest, store, poller, router, feeds };
}

module.exports = { createNewsEngine };
