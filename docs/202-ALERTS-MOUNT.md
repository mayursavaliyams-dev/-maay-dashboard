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

## Per-type mute (owner request, 2026-10-11) — DELIVERY ONLY

The owner can switch off the delivery (or only the sound) of one alert type at a time. Nothing about
**what is detected** changes: a muted type's rule still runs with the same thresholds, every alert it makes
is still written to `data/alerts-engine/alerts-<day>.jsonl`, still appears in `/feed` and `/stream` (marked
`held`), is still counted in the 15:45 summary and still gets its outcome measured (max multiple, time to 2X,
SL). Probabilities are untouched. The mute only skips the inbox / toast / sound step — the same way the
LOTTERY mute (`muteLottery`) has always worked.

No `server.js` change: both routes come from `alerts-engine.mount.js`, which is already mounted. They go live
at the next bot restart.

### Contract

`GET /api/alerts-engine/mute` →

```json
{ "ok": true,
  "types": [ { "type": "cand2x", "name": "2X candidate", "priority": "P1",
               "sound": true, "enabled": true, "lockedEnabled": false, "lockReason": null }, … ],
  "updatedAt": null }
```

- `types` lists **every** rule the engine knows (`RULES`, 34 today), in registry order. `type` is the rule id —
  the same value as the `rule` field of every feed row.
- Defaults: `sound: true`, `enabled: true`. `updatedAt` = ISO time of the last mute change, `null` if never.
- Locks:
  - every **P3** type (`posPremium`, `trailExit`, `ivCrush`, `eodReminder`, `dayStop`):
    `lockedEnabled: true`, `lockReason: "P3 always on (owner rule)"` — it can be made silent, never disabled.
  - every **P5** type (`dataHealth`, `rateLimit`, `newsDiagramHealth`, `buzzHealth`): `lockedEnabled: false`,
    `lockReason: "critical P5 alerts are always delivered"` — the type can be muted, but a single alert with
    `critical: true` is always delivered with its `critical` sound, whatever the type's mute says.
  - all other types: `lockedEnabled: false`, `lockReason: null`.

`POST /api/alerts-engine/mute` body `{ "type": "<ruleId>", "sound"?: true|false, "enabled"?: true|false }`

| Case | Status | Body |
|---|---|---|
| valid (one or both fields) | 200 | exactly the GET object above (after the change) |
| `type` missing or not a rule id | 400 | `{ ok:false, error:"UNKNOWN_TYPE", errors:[…] }` |
| neither `sound` nor `enabled`, a non-boolean value, body not an object | 400 | `{ ok:false, error:"BAD_REQUEST", errors:[…] }` |
| `enabled:false` on a P3 type | 409 | `{ ok:false, error:"LOCKED", type, lockReason:"P3 always on (owner rule)" }` |

The POST is registered exactly like `POST /api/alerts-engine/settings` — after `installRouteGuard`, so the
same route guard applies (loopback, or the control token from another device). Nothing is allowlisted.

### Delivery semantics (alerts-engine.js `emit`)

| Type state | Alert | Result |
|---|---|---|
| `enabled:false` | any, except a P3 alert and a critical P5 alert | `held: "muted (owner)"`, `sound: "none"`, `delivered: []`, `stats.muted += 1` — logged, in feed/stream (held), summary and outcome as before |
| `enabled:false` | P5 with `critical: true` | delivered, `sound: "critical"` |
| `sound:false` | delivered alert (not critical P5) | delivered to inbox/toast, `sound: "none"`, `soundMuted: "owner"` |
| `sound:false` | P5 critical | `sound: "critical"` |

Order of the hold checks: LOTTERY mute → owner mute → quiet mode → silent P4/P5 → log-only. The global
`channels.sound` switch still applies on top.

### Persistence

Stored in `config/alerts.json` (the settings file, validated by `validateConfig`, written atomically with
`safe-write.writeFileAtomicSync`) as:

```json
"mute": { "ivSpike": { "sound": true, "enabled": false }, "oiWallShift": { "sound": false, "enabled": true } },
"muteUpdatedAt": "2026-10-11T10:00:00.000Z"
```

Only types that differ from all-on are stored; unmuting removes the entry. The validator refuses an unknown
rule id, a non-boolean `sound` / `enabled`, and `enabled:false` on a P3 type (a hand-edited file with any of
these is refused as a whole, like every other invalid setting). A `POST /settings` that does not name `mute`
keeps the current mute (it is not reset to all-on). Every change is appended to
`data/alerts-engine/mute-changes.jsonl` (`{at, via, type, was, now}`; a mute change made through
`POST /settings` is logged with `via:"settings", before, after`). There was no settings change log before this.

Tests: `test/alerts-engine.test.js` — GET shape, POST toggles, 409 lock, 400 bad input, validator, muted type
held but logged + summarised + outcome-measured, `sound:false` delivered silent, critical P5 delivered while
muted, P3 silent-but-delivered, settings POST keeps the mute, persistence across a new engine instance, change log.
