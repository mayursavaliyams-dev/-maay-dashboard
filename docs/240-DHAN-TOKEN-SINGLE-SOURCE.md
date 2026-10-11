# 240 — Dhan token: one TokenManager, one store, a startup check

Date: 2026-10-11 (S1, owner order P0). Status: code + tests done, **bot NOT restarted**, nothing committed.

## 0. The contradiction (19:01 IST)

`GET /api/health` returned

```
token: { connector:'dhan', tokenEnv:'DHAN_ACCESS_TOKEN', valid:false, reason:'no token or malformed JWT', serverValid:true }
```

Two readers, two sources:

| Field | Read by | Source |
|---|---|---|
| `valid:false` | `broker-token.js statusForConnector()` (called by `server.js _tokenStatus()`) | `process.env.DHAN_ACCESS_TOKEN` — empty in the running server (`/api/dhan/token` → `pastedTokenSet:false`) |
| `serverValid:true` | `live.connected` — the Dhan connector | `dhan-auth.ensureValid()` → `data/dhan-token.json` (minted 2026-10-11 10:27 IST, expires 2026-10-12 10:27 IST) |

The connector was fine. The health panel was reading a variable nobody used. (Verified: the variable is absent in the
Windows Process/User/Machine environment, and no launcher `.bat`/`.ps1`/`.vbs` sets it.)

## 1. Inventory — every place that read a Dhan token (before this change)

Grep by identifier only (`DHAN_ACCESS_TOKEN`, `access-token`, `accessToken`, `dhan-auth`, `readStored`, `tokenProvider`,
`ensureValid`, `current(`, `redis`) — never by value. "Process" = which OS process runs the code.

### 1a. The shared TokenManager (already existed — no `token-manager.js`; `dhan-auth.js` owns load/mint/refresh)

| File:line (before) | What | Source |
|---|---|---|
| dhan-auth.js:84 `FILE()` | the store | `data/dhan-token.json` (honours `DATA_DIR`) |
| dhan-auth.js:97 `readStored()` / :104 `writeStored()` | read / write the store | store |
| dhan-auth.js:166 `current()` | token to use now | **`process.env.DHAN_ACCESS_TOKEN` first ("pasted always wins")**, then store, then mint |
| dhan-auth.js:233 `ensureValid()` | current() + verify via `/v2/fundlimit` + mint once if refused | via current() |
| dhan-auth.js:272 `status()` | `pastedTokenSet` flag | env presence |

### 1b. Readers that already went through the TokenManager (unchanged; fixed by fixing `current()`)

| File:line | Call | Process(es) |
|---|---|---|
| dhan-connector.js:111,129,330 | `tokenProvider = auth.ensureValid` | server.js (the live connector) |
| dhan-connector.js:578 → dhan-tick-feed.js:170 | connector's tokenProvider | server.js |
| dhan-chain.js:60,101 | `auth.ensureValid` | server.js |
| dhan-history.js:202 | `auth.ensureValid` | server.js, tools/opening-drive-forward.js (Task "opening-drive-forward" 15:45), tools/iv-backfill-dhan.js, tools/backfill-today.js, tools/backfill-btst-oi.js, tools/resolve-news-flags.js, tools/ema-scanner-verify.js / -backtest.js, bt-fetch-*.js |
| server.js:9621 `_dhanTokenCheck` | `ensureValid` (boot + every 30 min) | server.js |
| tools/phase4-dhan.js:85, tools/index-1min-extend.js:41, tools/dhan-connect-test.js:49 | `auth.current()` | manual tools |
| tools/dhan-vs-upstox-chain.js:54, tools/ema-scan/server.js:62 | `auth.ensureValid()` | manual tools |
| preflight-credentials.js:199 | `auth.readStored()` | server.js (route) + `npm run preflight:creds` |
| tools/monday-preflight.js:192 | `auth.status()` (hours only) | manual |

### 1c. Readers that bypassed the TokenManager (read `process.env.DHAN_ACCESS_TOKEN` directly) — ALL CHANGED

| File:line (before) | What it did | Process | Now |
|---|---|---|---|
| broker-token.js:33 + :91 `statusForConnector('dhan')` | `/api/health` token, `/api/broker/token-status`, 08:30 banner, `_decodeTokenExp` | server.js | `dhan-auth.view()` |
| server.js:12092 (risk dashboard) | `process.env[tokenEnv]` → token expiry days/hours | server.js | `statusForConnector().payload.exp` (= TokenManager) |
| server.js:9615 `_dhanTokenCheck` guard | "no credentials" if cannot mint AND env empty | server.js | cannot mint AND store empty (`peek()`) |
| execution-engine.js:376 `_isTokenExpired` | live-entry gate (fail closed) | server.js (SENSEX/NIFTY engines) | `dhan-auth.expiredSync()` |
| afternoon-engine.js:481 `_isTokenExpired` | same | server.js | `expiredSync()` |
| stock/stock-engine.js:280 `_isTokenExpired` | same | stock/server.js (separate bot, not running) | `expiredSync()` |
| orb-scanner.js:1206 `tokenHoursLeft` | scanner-health hours left (env first) | server.js | `view().hoursLeft` |
| connector-select.js:87 | a pasted token counted as a Dhan credential | server.js boot | PIN + TOTP required |
| preflight-credentials.js:200 | env fallback when the store is empty | server.js / CLI | store only |
| dhan-connector.js:739 `refreshAuth({accessToken})` | WROTE the env var | server.js | ignores the argument, reconnects |
| live-connector.js:58,103 (read) :118 (WROTE env) | legacy order-capable connector (not loaded by server.js) | — | store fallback, no env write |
| dhan-client.js:50, dhan-ws-feed.js:33 | legacy constructors' fallback | stock/equity-connector, live-connector | `storedToken()` |
| stock/token-monitor.js:20 | `/api/token-status` of the stock bot | stock/server.js | TokenManager (+ fingerprint) |
| stock/equity-connector.js:65 | paper-mode market-data token | stock/server.js | `storedToken()` |
| stock/stock-backtest/data-source.js:57 | backtest data client | stock backtest CLI | `storedToken()` |
| backtest-real/dhan-client.js:17 | real-data backtest client | CLI | `storedToken()` |

### 1d. Not a Dhan-bot source (listed so the answer is "checked")

| Item | Finding |
|---|---|
| Redis | `redis-store.js`, `hl-resolve.js`, `warehouse-derive.js` use Redis; **none stores a token** |
| Cache files | only `data/dhan-token.json` (no other token-named file under `data/` or `stock/data/`) |
| Detached processes `option-warehouse.js`, `warehouse-derive.js`, `warehouse-api.js`, `warehouse-capture.js` | **read no token** (capture calls `http://localhost:3000`) — no restart needed for this change |
| `mcp-server.js` | no token |
| Scheduled `results-watch.js`, `outlook.js` | no Dhan module |
| `STOCK_DHAN_ACCESS_TOKEN` (stock/arming.js, live-supervisor.js) | a SEPARATE account credential for the stock bot's live arming, deliberately not shared; not used; out of scope |
| `UPSTOX_ACCESS_TOKEN` | Upstox, not Dhan |

Counts: 1 store, 1 TokenManager module; 14 call sites already via the TokenManager; **17 sites bypassed it** (9 in
server.js's process, 8 in stock-bot/backtest/legacy code); 0 Redis; 0 other cache files; 0 detached processes.

## 2. Design (after)

- **TokenManager = `dhan-auth.js`**, store = `data/dhan-token.json`. API:
  - `getToken()` (= `current()`) / `ensureValid()` — async, the token to send. **`DHAN_ACCESS_TOKEN` is never read.**
  - `peek()`, `storedToken()`, `expiredSync()` — synchronous, for constructors and the fail-closed live-entry gate.
  - `view()` — `{source, present, fingerprint, valid, reason, expiresAt, expiresAtIST, hoursLeft, exp, savedAt, mintedBy, served, sameAsServed, legacyEnvSet}`. Never the token.
  - `fingerprint(t)` = first 8 hex of sha256. `served()` = fingerprint of the last token this process handed out.
- **Legacy env policy: dropped.** Only its *presence* is read (`status().pastedTokenSet`, `view().legacyEnvSet`,
  token-sources) so it can be flagged. A static ratchet in `test/token-sources.test.js` fails if any runtime `.js`
  reads `env.DHAN_ACCESS_TOKEN` again.
- **/api/health `token`** (and `/api/broker/token-status`) now = `broker-token.statusForConnector('dhan')` =
  `{connector, tokenEnv:null, source, fingerprint, valid, reason, expiresAt, expiresAtIST, hoursLeft, servedFingerprint,
  sameAsServed, legacyEnvSet, payload:{exp}}` + `serverValid` (unchanged: `live.connected`). The JWT payload is no
  longer exposed (it carried the client id).
- **`token-sources.js`** (new): `check()` fingerprints every source — `tokenManager` (store), `served` (in-process),
  `env` (legacy), `redis` (not used). `agree:false` when two present sources have different fingerprints
  (`MISMATCH`) or the env var is set at all (`LEGACY_ENV_SET`). `NO_STORE_TOKEN` is reported but not an alert.
  `startupCheck()` runs once at the bot start (from `alerts-engine.mount.js`, next to config-guard): `console.warn`
  with source names + fingerprints, and a **P5 critical alert `tokenSourceMismatch`** (rule 36 in
  `alerts-engine.js`, `config/alerts.json` default `{on:true}`; critical → delivered even when muted).
  **`GET /api/token/sources`** = a fresh check + the startup result.
- config-guard: the new `rules.tokenSourceMismatch.on: true` key is the engine default, so config-guard explains it
  ("default value filled in") — no `configUnlogged` alert at restart (checked).

## 3. Restart + proof procedure (coordinator, after the owner confirms `.env` is cleaned)

Do not read `.env`. Do not print any token.

1. Restart once (Task Scheduler `AntigravityBot-Server`, the usual S1 rule: ≤ 1/hour, announce in MAILBOX).
2. Wait ~60 s (boot token check runs at +2.5 s; the connector asks the TokenManager on its first call).
3. Startup log line (bt-data / console): expect
   `[token-sources] agree: tokenManager=<fp>` — and **no** `[token-sources] MISMATCH` / `LEGACY_ENV_SET` warn.
4. `curl -s localhost:3000/api/health` → `token` must show:
   `source:"data/dhan-token.json"`, `fingerprint:"<fp>"`, `valid:true`, `serverValid:true`,
   `servedFingerprint:"<fp>"` (same), `sameAsServed:true`, `legacyEnvSet:false`, `expiresAtIST`, `hoursLeft`.
5. `curl -s localhost:3000/api/token/sources` → `agree:true`; sources `tokenManager` and `served` present with the
   **same** fingerprint; `env` and `redis` `present:false`; `problems:[]`; `startup.agree:true`.
6. `curl -s localhost:3000/api/dhan/token` → `credentials.pastedTokenSet:false`, `stored.expiresAt` = step 4's expiry.
7. "Agree" = steps 4-6 name ONE fingerprint and ONE expiry, and `valid` and `serverValid` are both true.
   At 2026-10-11 ~19:45 IST (computed in code from the store, not printed): fingerprint `7beaa27f`,
   expires `2026-10-12 10:27:09 IST`. After a daily mint the fingerprint changes; both checks change together.

If step 3/5 shows `LEGACY_ENV_SET`: the variable is still in `.env` (or another environment) — the owner removes it,
restart again. If `MISMATCH` between `tokenManager` and `served`: another process (a tool) minted and wrote the store
after the server last asked; the next connector call re-syncs `served` — re-check after a minute; persistent =
investigate.

## 4. Tests

`test/token-sources.test.js` (34): fingerprint; `current()` ignores the env; `view()`; the 19:01 regression
(env empty → valid from the store); single source → agree; store≠served / store≠env → MISMATCH + alert object;
env == store → still `LEGACY_ENV_SET`; real AlertsEngine: rule 36, delivered while muted, inbox body has
fingerprints; `GET /api/token/sources`; the three `_isTokenExpired` gates (characterized before the edit: valid→false,
expired/missing/malformed→true — unchanged; env-only → true); connector-select refuses a pasted-only Dhan config;
ratchet (no runtime env read); **no fake token or 12+ char piece of one in any result, log line, route body or
console output**. Updated: dhan-auth (pasted → ignored; broker-token reads the TokenManager), connector-select
(PIN+TOTP instead of a pasted token), alerts-engine (36 rules, 6 P5, rule-36 fixture), estate-boundary (its
census — presence only — measured that the shared `.env` no longer holds a `DHAN_ACCESS_TOKEN` value; the assertion
that it DID hold one is inverted to the owner's policy).

`npm test` 2026-10-11 ~19:50: 270/273 suites; the 3 failures are not regressions of this change —
`estate-boundary` (fixed as above, now 95 pass), `repo-integrity` (`token-sources.js` is untracked until it is
committed — resolves at commit), `fo-analyst` (`public/news-diagram.html`, S2's uncommitted page, lacks the hidden
guard). Run individually and green: dhan-auth 33, connector-select 31, dhan-feed 44, dhan-tick-feed 22,
dhan-history-upstox-fallback 17, dhan-rate-backoff 5, dhan-index-quotes, order-path-characterization 74,
order-path-chokepoint 55, catch-triage PASS, perf-budget 47 (ratchet not raised), preflight-credentials 32,
monday-preflight 57, alerts-engine 142, config-guard 41, execution-layer 103, engine-broker-wiring, broker-connector 19.

## 5. Owner actions besides removing the variable

- `.env.example` (if it lists `DHAN_ACCESS_TOKEN`) — not opened by the agent (.env.* rule); the owner may delete the line.
- Task `Expiry5x-AutoStart` points at `D:\BACKUP\Expiry-Friday-5x\START.bat` (an old copy outside this repo). Checked:
  the task is **Disabled** and the file does not exist — no second bot/token. Listed only so nobody re-enables it.
- No detached warehouse process reads the token; nothing else needs a restart.
