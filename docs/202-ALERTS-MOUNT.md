# 202 — Alerts engine: the server.js mount (for the owner's session to insert)

`server.js` was **not** edited (another session is changing it). Everything the alerts engine
needs is in `alerts-engine.mount.js`, which exports `mount(app, deps)`. Add the four lines below.

## Where

Immediately **before** this existing line near the end of `server.js`:

```js
app.listen(PORT, '0.0.0.0', async () => {
```

(i.e. after the `/* <<< ema-scanner mount <<< */` marker). Any later position also works, as long
as it is after the route guard install (`installRouteGuard`, ~line 341), after `const alerter = new Alerts();`
(~line 75) and after `function _stFetch` exists (it is a hoisted function declaration).

## The lines

```js
/* >>> alerts-engine mount (docs/200-ALERTS-ENGINE.md) — alert only, no order code >>> */
try { require('./alerts-engine.mount.js').mount(app, { fetch: (p) => _stFetch(p, 20000), inbox: alerter }); console.log('[alerts-engine] mounted — /alerts.html, /api/alerts-engine/*'); }
catch (e) { console.error('[alerts-engine] mount failed:', e.message); }
/* <<< alerts-engine mount <<< */
```

## What that does

- Registers `GET /api/alerts-engine/feed|stream|settings|summary|prob|status` and `POST /api/alerts-engine/settings`.
  The POST is registered after the route guard, so it is **gated like every other mutating route**
  (loopback, or the control token from another device). Nothing needs to be allowlisted.
- Starts a 60-second timer (20 s past each minute). It reads the bot's own APIs in-process through
  `_stFetch` and the files the recorders write (`data/blast-watch/min`, `data/opt-candles`,
  `data/ema-scanner/cards-*.jsonl`, `data/news-panel`, the paper ledgers). It never calls a broker
  directly; the index chain and candle reads go through the bot's existing endpoints.
- If `data/alerts-engine/prob-table.json` is missing or older than 20 h, it is rebuilt in a **child
  process** (`node alerts-prob.js --build`, ~2 s), never on the bot's event loop.
- Telegram: `telegram-notify.js` `shared()` — inert until the owner puts `TELEGRAM_BOT_TOKEN` and
  `TELEGRAM_CHAT_ID` in `.env` himself. The bot inbox (`alerter`) receives P1/P2/P3 and critical P5.
- The page is `/alerts.html` (already listed in `public/js/rail.js`, Live group).

## Rollback

Delete the four lines. Nothing else in `server.js` references the engine.
