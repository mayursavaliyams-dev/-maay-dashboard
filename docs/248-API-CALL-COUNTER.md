# 248 — Shared Dhan daily call counter (`api-calls.js`, T158)

Date: 2026-10-13 (S1). Paper only. The counter never calls Dhan.

## 1. Problem

TEAM-PROTOCOL §5 gives the whole Dhan account **≤ 40,000 calls per IST day** (≤ 5 req/s, chain ≤ 1 req / 3.1 s).
Before this change each process counted only itself:

| Who | Where it counted | Visible to others? |
|---|---|---|
| bot (server.js) | `dhan-rate` lane stats, in memory, lost on restart | no |
| Phase 4 tools | `bt-data/phase4/calls/<day>-<worker>.jsonl` | only Phase 4 |
| S3 | the same ledger, `s3-*` lines, per night | only S3 |
| S1 tools (`index-1min-extend`, `official-option-bars`) | nowhere | no |

Nobody could see the account total, so nobody could hold it. `prompts/S3-LOOP.md` already requires S3 to count in
`data/api-calls/<YYYY-MM-DD>.json` before every request and to make **0 calls** while that file does not exist.

## 2. Measured: the bot alone is over the budget (Evidence: Measured)

From `data/data-panel/<day>.jsonl` (5-minute snapshots of the `dhan-rate` lane counters; restarts summed; calls
between the last snapshot and a restart are missed, so these are LOWER bounds):

| Day | data | quote | chain | bot total |
|---|---|---|---|---|
| 2026-10-07 | 30,687 | 2,168 | 1,608 | ~34,500 |
| 2026-10-08 | 21,503 | 15,255 | 7,573 | ~44,300 |
| 2026-10-09 | 39,569 | 12,517 | 8,459 | ~60,500 |
| 2026-10-12 | 31,087 | 17,877 | 10,118 | ~59,100 |

Consequence: refusing the bot at 40,000 would stop its chains, quotes and candles around midday. So the bot is
**COUNT-ONLY** (`enforceBot: false`) until the owner decides. Every other source is **enforced, fail closed**.
Second consequence: on a market day the bot alone passes `limit − reserveForBot` = 36,000 by early afternoon, so
tools / Phase 4 / S3 are refused for the rest of that IST day — **only the 00:00–08:00 IST window of the next day
is usable for night fetches** until the owner either raises the budget or the bot's polling is cut (decision
needed → APPROVALS).

## 3. File shape (exact)

`data/api-calls/<YYYY-MM-DD IST>.json` (directory override: `API_CALLS_DIR`; the test runner redirects it):

```json
{
  "day": "2026-10-13",
  "limit": 40000,
  "reserveForBot": 4000,
  "enforceBot": false,
  "caps": { "s3": 15000 },
  "total": 1234,
  "bySource": { "bot": 1100, "s1-tools": 34, "phase4": 0, "s3": 100 },
  "byEndpoint": { "lane:data": 900, "lane:quote": 150, "lane:chain": 84, "/v2/charts/rollingoption": 100 },
  "refused": { "total": 0, "bySource": {}, "byCode": {} },
  "createdAt": "2026-10-12T18:30:05.012Z",
  "createdBy": "bot#1234",
  "updatedAt": "2026-10-13T03:45:10.551Z",
  "policyChanges": [ { "at": "…", "key": "enforceBot", "from": false, "to": true, "by": "tool:api-calls#77", "why": "…" } ]
}
```

- `total` = calls reserved (counted BEFORE sending). Spent calls; there is no release.
- `byEndpoint`: lane name (`lane:data|quote|chain`) for calls counted by `dhan-rate`; the endpoint path when the
  caller reserves explicitly.
- `refused.*` = calls refused (never added to `total`), by source and by code.
- Policy fields are copied from `config/api-calls.json` when the day file is created; a change for today is made
  with `node api-calls.js set <key> <value> <why>` and logged in `policyChanges`.

## 4. Rule

```
reserve(source, n = 1, { endpoint, mustExist, cap, prepay }) → { ok, counted, remaining, total, limit, code?, reason? }
refuse when  total + n > limit − (source !== 'bot' ? reserveForBot : 0)          → code DAY_LIMIT
        or   bySource[source] + n > min(caps[source], opts.cap)                    → code SOURCE_CAP
        or   mustExist and today's file is missing                                 → code NO_DAY_FILE
        or   the lock is not acquired within 2 s / the file is unreadable          → LOCK_TIMEOUT / LOCK_LOST / IO
```

- `source === 'bot'` with `enforceBot: false`: never refused. Over the limit it is counted with `overLimit: true`
  (one console warning per day). If the counter itself is unavailable the call goes ahead with `counted: false`
  and the process's `uncounted` stat rises — the bot is never blocked by the counter.
- Every other source: any failure = refused (fail closed). `reserve()` never throws.

## 5. Concurrency and the lock

- One lock file `data/api-calls/.lock`, created with O_EXCL (`'wx'`), body `{pid, host, at, nonce}`.
- Wait ≤ **2 s** (poll every 3–6 ms), then refuse. Inside one process calls queue in memory first, so a process
  never polls against itself.
- Stale = the holder's pid is dead on this host, OR the lock is older than **10 s** (a hold is ~1 ms). An empty
  lock (holder died mid-write) is judged by its mtime.
- Breaking: rename the lock aside, re-read it, delete only if it is the same stale content. If a fresh lock was
  moved by mistake it is put back with `link` (never overwrites); its owner then sees LOCK_LOST and refuses.
- The owner re-checks its nonce just before the atomic write (`safe-write.writeJsonSync`, temp + rename) and before
  removing the lock.
- Measured in the test: two processes × 1,000 reserves → total exactly 2,000, ~2.8 s (≈ 1.4 ms per reserve).

## 6. Day roll-over

The day file is chosen by the IST date at the moment of the call (23:59:59.5 IST → day D, 00:00:00.5 → day D+1).
`ensureToday()` creates today's file. The bot calls `startDaily()` from the mount (boot + every 00:00:05 IST); in
addition the bot's first REST call of a day creates the file, because source `bot` never requires it to exist.

## 7. Wiring (ONE place per process)

| Process | How it is counted | Source |
|---|---|---|
| bot (`server.js`) | `dhan-rate.js` → `laneGate(lane)` before every `quote` / `chain` / `data` lane job | `bot` |
| `tools/phase4-dhan.js` (Phase 4 + `backtest-s3/*` through it) | `init()` → `setSource(sourceForWorker(worker))`; the lane counts | `phase4`, or `s3` for workers `s3-*` (with `mustExist`) |
| `tools/index-1min-extend.js`, `tools/official-option-bars.js` | `setSource('s1-tools')`; the lane counts | `s1-tools` |
| any other script | the lane counts it | `tool:<script name>` (enforced, never `bot`) |

A refused lane job is rejected with `code: 'DHAN_BUDGET'` (`err.budget` = the refusal); no HTTP request is made,
the lane clock is not advanced and the next job runs. `phase4-dhan.post()` turns it into `STOP`.
`official-option-bars` stops its loop on it; `index-1min-extend` exits 5 (FETCH FAILED).
Lanes other than quote/chain/data (tests, private lanes) are not counted.

NOT counted (outside the lanes; account endpoints, not market data): token mint, `/v2/fundlimit`
(`dhan-auth.verify`, `connect`), `/v2/positions`, `/v2/orders`. The WebSocket feed is never touched.

## 8. API, CLI

- `GET /api/api-calls/today[?day=YYYY-MM-DD]` — read-only: the file + `toolLimit`, `remainingForTools`,
  `remainingForBot`, `pctUsed`, `botMode` (`COUNT_ONLY` | `ENFORCED`), this process's counters. Missing day →
  `exists:false` + the S3 note.
- server.js line (S1, beside the other guarded mount blocks; it also starts the 00:00:05 file creation):

```js
try { require('./api-calls.js').mount(app); console.log('[api-calls] mounted — /api/api-calls/today (shared Dhan daily counter)'); } catch (e) { console.error('[api-calls] mount failed:', e.message); }
```

- CLI: `node api-calls.js status [YYYY-MM-DD]` · `node api-calls.js ensure` ·
  `node api-calls.js set <limit|reserveForBot|enforceBot|caps.<source>> <value> <why…>`

## 9. S3 integration snippet (`backtest-s3/dhan-s3.js`, owned by S3)

Already true without any S3 edit: S3's requests go through `tools/phase4-dhan.js` with workers `s3-*`, so from the
next S3 process start every request is counted as `s3` in the shared file before it is sent, refused while the
file is missing (0 calls), refused at the S3 cap (15,000/IST day) and at 36,000 total, and the refusal reaches S3
as `code: 'STOP'`.

To make the check explicit in S3's own door (and get `S3_STOP` with the counter's reason), add before `D.post`:

```js
const AC = require(path.join(ROOT, 'api-calls.js'));

async function post(endpoint, body, meta = {}) {
  if (!inWindow()) throw Object.assign(new Error('S3 window is 16:00–08:00 IST'), { code: 'S3_STOP' });
  const now = Date.now();
  if (_used === null || now - _checkedAt > 60e3) { _used = nightCount(now); _checkedAt = now; }
  if (_used >= NIGHT_BUDGET - STOP_MARGIN) throw Object.assign(new Error(`S3 night budget reached (${_used} of ${NIGHT_BUDGET})`), { code: 'S3_STOP' });
  /* shared daily counter (docs/248): count BEFORE the request; the file must exist; fail closed.
     prepay:true = this reservation covers the lane call D.post makes next, so it is not counted twice. */
  const g = await AC.reserve('s3', 1, { endpoint, mustExist: true, prepay: true });
  if (!g.ok) throw Object.assign(new Error(`shared Dhan counter refused (${g.code}): ${g.reason}`), { code: 'S3_STOP', budget: g });
  _used++;
  return D.post(endpoint, body, meta);
}
```

Rules for the snippet: always `prepay: true` (without it the lane counts the same request again); one reserve per
request; never retry a refusal in a loop — stop the job and resume from checkpoints. If `D.post` throws STOP before
reaching the lane (market window, Phase 4 day stop) the prepaid credit stays unused: the count is then one too high,
the safe side.

## 10. Tests

`test/api-calls.test.js` (39): file-missing (mustExist → 0 calls, nothing created), shape, limit + reserveForBot,
batch refusal, refusal bookkeeping, bot count-only vs enforceBot, caps, roll-over at IST midnight, 00:00:05 timer,
stale lock (dead pid, old timestamp, empty lock), 2-s timeout refusal, live lock never broken, corrupt file fail
closed, two processes × 1,000 = 2,000 exact, dhan-rate wiring (counted once, prepay no double count, refusal never
runs the request, lane not stalled, s3 mustExist), phase4 source mapping, read-only route.
`test/run.js` redirects `API_CALLS_DIR`; a test file run standalone without it uses a temp directory.

## 11. Open

- OWNER: the bot uses ~44k–60k calls/day against a 40k budget (§2). Options: raise the budget, or cut bot polling
  (data lane is the largest), then set `enforceBot true`.
- Today's (2026-10-13) file starts when it is first created; the bot's calls before its next restart are not in it.
- `tools/ema-scan/server.js` (separate process) is counted as `tool:server`, enforced.

## 12. Owner decision 2026-10-13: 90,000 a day in three shares

The owner raised the budget: **total ≤ 90,000 Dhan calls per IST day** (Dhan's own limit is 100,000), split into three shares.

| Group | Sources | Share | Enforced |
|---|---|---|---|
| bot | `bot` (server.js) | 50,000 | counted + warned (`overLimit: SHARE`); refused only when `enforceBot` is true |
| tools | `s1-tools`, `tool:<script>`, `phase4`, any other | 20,000 | yes, fail closed (`SHARE`) |
| s3 | `s3`, `s3-*` | 20,000 (also `caps.s3`) | yes; also `OUTSIDE_WINDOW` outside 16:00–08:00 IST |

**Config:** `config/api-calls.json` sets `limit` to 90000 and `reserveForBot` to 0. The shares already protect the bot, so no separate reserve is kept. The file also holds `shares` and `windows`.

**Where the rules live:** `api-calls.js` (`groupOf`, `inWindow`, `status().byGroup`). The CLI command `node api-calls.js set shares.<bot|tools|s3> <n> <why>` changes today's share and logs the change.

**Day files:** a day file written before this change gets its shares from the policy when it is read. 2026-10-13's file was set with the CLI at 17:5x, and the change is logged in its `policyChanges`.

**The window crosses midnight:** an S3 fetch at 00:18 starts a NEW IST day and therefore a new 20,000 share.

**Tests:** `test/api-calls.test.js`, 48 checks, including §2b (shares, window, bot count-only, byGroup, setPolicy shares).
