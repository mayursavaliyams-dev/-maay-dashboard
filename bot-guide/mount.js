'use strict';
// T306 part 2 (S1): GET-only routes for the S2 Bot Guide page. INFO_ONLY, no AI, no network, 0 Dhan.
const guide = require('./guide');

function mountBotGuide(app, opts = {}) {
  const files = opts.files || guide.DEFAULT_FILES;
  const ttlMs = opts.ttlMs ?? 60000;
  const now = opts.now || (() => new Date());
  let cache = null, at = 0;
  const loaded = () => {
    const t = now().getTime();
    if (!cache || t - at > ttlMs) { cache = guide.load(files); at = t; }
    return cache;
  };
  app.get('/api/bot-guide/summary', (req, res) => {
    const out = guide.summary(loaded(), now());
    res.status(out.ok ? 200 : 503).json(out);
  });
  app.get('/api/bot-guide/ask', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const out = guide.ask(loaded(), q);
    const status = out.ok ? 200 : (out.code === 'NO_GUIDE_DATA' ? 503 : 400);
    res.status(status).json(out);
  });
}

module.exports = mountBotGuide;
