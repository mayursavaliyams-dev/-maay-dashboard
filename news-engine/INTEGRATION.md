# Wire into Expiry-Friday-5x server.js (S1)

1. Copy `engines/news/`, `config/news/`, `public/news.html`, `test/news.test.js` into the repo (same paths). `data/news/` is created automatically.
2. In server.js (Express):

```js
const { createNewsEngine } = require('./engines/news');
const news = createNewsEngine({
  watchlist: require('./config/news/watchlist.json'),
  getPrice: (sym) => quoteCache.get(sym)?.ltp ?? null, // EXISTING cache only, no new Dhan calls
  alert: (msg, item) => sendInfoAlert(msg),           // existing alert channel, tag INFO_ONLY
});
news.start();
app.use(news.router(express));
```

3. Routes: `GET /api/news?symbol=&minScore=&side=&sinceH=` · `GET /api/news/top?sinceH=&minScore=` · `GET /api/news/health` · `POST /api/news/feeder` (only if env `FEEDER_WEBHOOK_SECRET` set; header `x-feeder-secret`).
4. Rules: INFO_ONLY, paper only, no orders. Missing publish time = null. Not Dhan calls (Dhan counter untouched).
5. Polling: tier A (NSE + keyword feeds + watchlist) every 2 min, tier B every 10 min, max 30 req/min, 08:30–23:30 IST, backoff on 403/429.
6. Score log for S3 accuracy check: `data/news/score-log.jsonl` (score ≥ 6 with price at first seen).
7. Feeder webhook needs a public tunnel → APPROVALS.md row "Feeder webhook tunnel", owner decision.
