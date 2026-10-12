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
  **Removed by owner** (2026-09-14, re-confirmed A16 2026-10-12): `telegram-notify.js` now refuses every send; the `telegram` dep is ignored.
- The page is `/alerts.html` (already listed in `public/js/rail.js`, Live group).

## Rollback

Delete the four lines. Nothing else in `server.js` references the engine.

## Per-type mute (owner request, 2026-10-11; semantics fixed the same day) — DELIVERY ONLY

The owner can switch off the sound, or the listing, of one alert type at a time. Nothing about **what is
detected** changes: a muted type's rule still runs with the same thresholds, every alert it makes is still
written to `data/alerts-engine/alerts-<day>.jsonl`, is still counted in the 15:45 summary and still gets its
outcome measured (max multiple, time to 2X, SL). Probabilities are untouched.

| Switch | What the owner sees | Logged / summary / outcome |
|---|---|---|
| **Sound OFF** | alert still **shown** everywhere an un-muted alert is: Alert Center list (`/feed`), live `/stream`, toast, bot inbox (`/api/alerts/inbox`). No sound; the row carries `soundMuted: true` (the page draws a small 🔕). | unchanged |
| **Enabled OFF** | alert **hidden** from `/feed`, `/stream`, inbox and toasts. `/feed?includeMuted=1` (audit / stats) lists it with `held: "muted (owner)"`; the default `/feed` says how many it left out (`hiddenMuted`). Disabling needs `confirm: true` and writes a log entry. | unchanged |
| P3 types (5) | Enabled **locked ON** (409 LOCKED); Sound can be OFF. | unchanged |
| critical P5 alert | always delivered, even when its type is Enabled OFF; Sound CAN be OFF (`sound: "none"`, `soundMuted: true`, still delivered). | unchanged |

"/api/alerts" in this repo: there is no literal `/api/alerts` route. The Alert Center list is
`GET /api/alerts-engine/feed` (+ the `/stream` SSE); the older bot inbox list is `GET /api/alerts/inbox`
(server.js, `alerter.inbox()`), which receives every *delivered* engine alert. The rule above applies to both:
a sound-off alert is in both with `soundMuted: true`; an Enabled-OFF alert is in neither.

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
    `lockReason: "critical P5 alerts are always delivered"` — the type can be disabled, but a single alert with
    `critical: true` is always delivered; its sound follows the type's Sound switch (`critical`, or `none` +
    `soundMuted: true` when Sound is OFF).
  - all other types: `lockedEnabled: false`, `lockReason: null`.

`POST /api/alerts-engine/mute` body `{ "type": "<ruleId>", "sound"?: true|false, "enabled"?: true|false, "confirm"?: true }`

| Case | Status | Body |
|---|---|---|
| valid (one or both fields) | 200 | exactly the GET object above (after the change) |
| `type` missing or not a rule id | 400 | `{ ok:false, error:"UNKNOWN_TYPE", errors:[…] }` |
| neither `sound` nor `enabled`, a non-boolean value, body not an object | 400 | `{ ok:false, error:"BAD_REQUEST", errors:[…] }` |
| `enabled:false` on a P3 type (with or without `confirm`) | 409 | `{ ok:false, error:"LOCKED", type, lockReason:"P3 always on (owner rule)" }` |
| `enabled:false` without `confirm: true` (missing, or any non-`true` value) | 400 | `{ ok:false, error:"CONFIRM_REQUIRED", type, message:"Disabling … Send the same request with confirm:true to proceed." }` — nothing changes, nothing logged |

Check order: UNKNOWN_TYPE → BAD_REQUEST → LOCKED → CONFIRM_REQUIRED. Enabling (`enabled:true`) and any `sound`
change need no confirm. The same confirm step guards `POST /api/alerts-engine/settings`: a save whose `mute` map
newly disables a type is refused (400, `errors:["CONFIRM_REQUIRED: …"]`) unless the body has `confirm: true`;
re-saving an existing mute needs none.

`GET /api/alerts-engine/mute/changes?limit=50` (T58, 2026-10-12, read only, max 500) → `{ok, order:"newest first", file, total, badLines, changes:[{at, who, rule, field:"sound"|"enabled", old, new, reason, via, confirm}]}` — one row per changed field from `data/alerts-engine/mute-changes.jsonl` (old `was/now`, current `from/to` and settings `before/after` rows all mapped; who = `who` or "ip · origin"; reason null until a mute carries one); missing file → `changes: []`.

The POST is registered exactly like `POST /api/alerts-engine/settings` — after `installRouteGuard`, so the
same route guard applies (loopback, or the control token from another device). Nothing is allowlisted.

### Feed / stream contract

`GET /api/alerts-engine/feed?…&includeMuted=1` — `includeMuted` accepts `1|true|yes`; anything else = off.
Response adds `includeMuted: boolean` and `hiddenMuted: <number of Enabled-OFF rows left out in this window>`
(always 0 with `includeMuted=1`). `GET /api/alerts-engine/stream?includeMuted=1` — same rule for the SSE stream.

Every alert row written since this change has `soundMuted: boolean` (true only when the owner's Sound OFF
silenced a delivered alert) and, when true, `soundMutedBy: "owner"`. Rows written before 2026-10-11's restart
may lack the field, or carry the old string `"owner"`. The inbox row (`/api/alerts/inbox`) of an engine alert
carries the same `soundMuted` boolean (`alerts.js send()` stores it only when the caller passes a boolean).

### Delivery semantics (alerts-engine.js `emit`)

| Type state | Alert | Result |
|---|---|---|
| `enabled:false` | any, except a P3 alert and a critical P5 alert | `held: "muted (owner)"`, `sound: "none"`, `soundMuted: false`, `delivered: []`, `stats.muted += 1` — logged to the jsonl, in the summary and outcome as before; **hidden** from `/feed` and `/stream` unless `includeMuted=1`; not sent to inbox/toast |
| `enabled:false` | P5 with `critical: true` | delivered (inbox, toast, feed, stream), `sound: "critical"` (or `"none"` + `soundMuted: true` if Sound is also OFF) |
| `sound:false` | any delivered alert, **including** a critical P5 and a P3 | delivered to inbox/toast and listed in feed/stream exactly like an un-muted alert, `sound: "none"`, `soundMuted: true`, `soundMutedBy: "owner"` |

Order of the hold checks: LOTTERY mute → owner mute → quiet mode → silent P4/P5 → log-only. The global
`channels.sound` switch still applies on top (it silences without setting `soundMuted`). Rows held for any other
reason (LOTTERY, quiet mode, silent P4/P5) stay in `/feed` as before — only `"muted (owner)"` is hidden.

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
`data/alerts-engine/mute-changes.jsonl` as `{at, via:"mute", type, from:{sound,enabled}, to:{sound,enabled},
confirm, ip, origin}` (`ip` = the caller's address, `origin` = its Origin or Referer header, `null` when absent);
a disable always has `confirm: true`. A mute change made through `POST /settings` is logged with
`via:"settings", before, after, confirm`. Lines written before the 2026-10-11 semantics fix use `was` / `now`
instead of `from` / `to` and have no `confirm` / `ip` / `origin`. There was no settings change log before this.

Tests: `test/alerts-engine.test.js` — GET shape, POST toggles, 400 CONFIRM_REQUIRED without `confirm:true` (and
200 with it), 409 lock for all 5 P3 types, 400 bad input, validator, Enabled-OFF hidden from `/feed` and `/stream`
but returned by `?includeMuted=1`, in the jsonl, summarised and outcome-measured, the owner's test (a sound-off
alert appears in `GET /api/alerts-engine/feed` and in `GET /api/alerts/inbox` with `soundMuted: true`), critical P5
delivered while its type is disabled, critical P5 with Sound OFF → `soundMuted: true` and still delivered, P3
silent-but-delivered, settings POST keeps the mute and needs confirm to disable, persistence across a new engine
instance, change log with from/to/confirm/ip.

Restart: the engine, the mount and `alerts.js` are loaded once at boot, so all of this goes live at the next bot
restart. `public/alerts.html` (S2) already reads `soundMuted` as a boolean, sends `confirm:true` and has the
"show disabled (audit)" box for `?includeMuted=1`.

## Daily P2 trade-alert cap (owner order 2026-10-11 21:4x) — DELIVERY ONLY

Owner: "Alert noise cap now (config, logged): max 30 P2 trade alerts/day; above that only score ≥ 9; keep all in
log for the scorecard."

### What counts as a "P2 trade alert"

A P2 alert of one of these rules that names a CALL / PUT side or a strike (`isP2Trade` in alerts-engine.js):

| Rule id | Why it counts |
|---|---|
| `emaCross` | side CALL / PUT (strike when the card has a pick) |
| `volBurst` | a contract (strike), side CALL / PUT |
| `squeezeBreakout` | side CALL / PUT |
| `heavyWriting` | a strike (`fields.writing.strike`) |
| `lottery` | a contract (strike); muted by default, so it uses the budget only if unmuted |
| `newsDiagramScore` | only when its side is CALL / PUT (WAIT does not count); the raw-filing variant is P1 and never counts |
| `newsDiagramFlip` | only when the new side is CALL / PUT |

Never counted (no side, no strike): `oiPriceMismatch`, `ivSpike`, `oiWallShift` (a wall location, not a leg),
`buzzConfirmed` (side always WAIT). P1, P3, P4, P5 are untouched; a critical P5 is always delivered.

### Rule

Per IST day (`a.day`): once `cap.p2TradePerDay` P2 trade alerts were **delivered**, a further one is delivered only
if its score ≥ `cap.p2OverflowMinScore` (score = `fields.writing.strength`, else the last `x/10` in `fields.score`).
Otherwise: `held: "capped (daily P2 limit 30; score < 9)"`, `sound: "none"`, `delivered: []` — no inbox, toast or
telegram; still written to `alerts-<day>.jsonl`, listed in `/feed` and `/stream` as a held row (alerts.html does
not toast held rows), in the summary and outcome-measured exactly like a delivered alert. An alert with no 1-10
score (`volBurst`, `squeezeBreakout`) cannot pass the overflow gate. The check runs last: an alert held for any
other reason (LOTTERY mute, owner mute, quiet mode, log-only) never uses the budget. Every P2 trade row carries
`p2Trade: true` and `capScore`; a delivered overflow row carries `p2Overflow: true`. The counter is rebuilt from
the day's log at start and at the day change, so a restart neither resets nor double-counts it.

### Config (config/alerts.json, validated)

```json
"cap": { "p2TradePerDay": 30, "p2OverflowMinScore": 9 }
```

`p2TradePerDay` whole number 0…1000 (0 = no cap, the code default); `p2OverflowMinScore` 1…10. Set 2026-10-11 through
the engine's settings path (`saveConfig`), logged in `data/alerts-engine/config-changes.jsonl` as two `op:"add"` rows
with `who: "owner order 2026-10-11"` and the reason. Since this change a settings row's `old` is what the FILE held
(a key the file did not have is `op:"add"` with no `old`), and `POST /settings` writes `body.who` / `body.reason`
and the caller's `ip` on every row. config-guard dry-run on the real file: 0 findings, 2 rows replayed. A hand
edit of `cap.*` is UNLOGGED → P5 `configUnlogged`.

### Exposed

`GET /api/alerts-engine/status` → `p2TradeCap: {limit, overflowMinScore, on, day, deliveredP2Trade (includes
overflow), cappedP2Trade, overflowDelivered, rules, neverCounted}`. `GET /api/alerts-engine/summary` →
`p2TradeCap: {limit, overflowMinScore, day, deliveredP2Trade, cappedP2Trade, overflowDelivered, cappedWithOutcome}`,
and each row has `held`, `p2Trade`, `capped`.

### Replay of 2026-10-09 (data/alerts-engine/alerts-2026-10-09.jsonl, Measured)

470 P2 trade alerts were delivered that day (heavyWriting 294, volBurst 135, emaCross 35, squeezeBreakout 6;
69 LOTTERY rows were already muted). With the cap: the 30th was delivered at 10:39; after it, **287 more pass the
score ≥ 9 gate** (heavyWriting 285 — 273 of them strength 10 — emaCross 2) and **153 are capped** (volBurst 135,
heavyWriting 9, emaCross 6, squeezeBreakout 3). Delivered 470 → 317 (−33 %). The cap barely touches heavy
writing because its strength saturates at 10; quieting it further would need a per-rule overflow rule or a higher
writing threshold — an owner decision, not made here.

Tests: `test/alerts-engine.test.js` §2b (30 delivered → 31st score 8 held + logged + listed + outcome-measured;
score 9 delivered; heavy writing 9 vs 7; no-score burst capped; non-trade P2, P1, P3, critical P5 unaffected;
restart keeps the count; IST day roll-over resets; quiet-held alerts do not use the budget; validation; logged
save with who/reason). `test/config-guard.test.js` §7 (logged add rows → guard silent; hand edit → UNLOGGED).

Restart: needed — the running bot's engine was built from the old code (its validator drops `cap`). Until the
restart, a mute or settings save from /alerts.html would rewrite config/alerts.json without `cap`.
