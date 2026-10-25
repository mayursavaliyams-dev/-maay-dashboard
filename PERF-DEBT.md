# PERF-DEBT — every raw write, unvalidated read and silent catch in the runtime code

Generated 2026-10-25 by `node tools/perf-debt-report.js` from `test/perf-scan.js` — the same scope and patterns as
`test/perf-budget.test.js`, so these numbers ARE the test's numbers. Do not edit by hand: fix a batch, lower
`test/perf-debt-baseline.json` (lower only), re-run the generator, commit the three together.

Scope: `server.js` + every file its static require graph reaches (tools/ scripts/ test/ deprecated/ vendor/ excluded) + `public/js/**`.

## Totals (Measured)

| kind | count now | baseline (ratchet) | hard limit (target) |
|---|---|---|---|
| raw write | **61** | 61 | 10 |
| unvalidated read | **77** | 78 | 13 |
| silent catch | **304** | 304 | 112 |
| all | **442** | | |

## By risk tier

| tier | what | raw write | unvalidated read | silent catch | total | of which server.js |
|---|---|---|---|---|---|---|
| 1 | order path | 0 | 0 | 0 | 0 | 0 |
| 2 | risk engine | 0 | 0 | 0 | 0 | 0 |
| 3 | alerts | 0 | 0 | 4 | 4 | 4 |
| 4 | data writers | 11 | 4 | 54 | 69 | 38 |
| 5 | everything else | 50 | 73 | 246 | 369 | 17 |

Tier of a file = its name. `server.js` holds every tier, so each server.js site is tiered by the code around it (the hit line and
the 40 lines above, nearest marker wins) — marked **(ctx)**: an Estimate, re-check it when the batch is opened.
Tier 1-2 files in scope with NO site (Verified, same scan): `afternoon-engine.js`, `amibroker-bridge.js`, `broker-connector.js`, `connector-select.js`, `dhan-connector.js`, `event-risk-filter.js`, `execution-config.js`, `execution-engine.js`, `flatten.js`, `limit-order-engine.js`, `live-permission.js`, `live-supervisor-wiring.js`, `live-supervisor.js`, `margin-calculator.js`, `margin-monitor.js`, `margin-optimiser.js`, `order-breaker.js`, `place-guarded.js`, `positions-book.js`, `risk-config.js`, `risk-guard.js`, `risk-manager.js`, `risk-module.js`, `risk-state.js`, `stop-loss.js`, `upstox-connector.js`.

## Fix plan

- **18 batches of ~25**, one per evening **after 16:00 IST** (market closed; no restart needed to fix code, the restart
  rule in WORKLOCK.md still applies). Order: tier, then file (a file is fixed and tested as one unit), then line.
- Tiers 1-3 hold **4** sites, so all of them are in batches 1 and 2.
- Per batch: fix → `node test/perf-budget.test.js` (it FAILS until the baseline is lowered to the new counts: that is the click of the
  ratchet) → lower `test/perf-debt-baseline.json` → `npm test` → regenerate this file → **one local commit** (never push).
- Fix per kind: raw write → safe-write writeFileAtomicSync / writeJsonSync (tmp + fsync + rename); unvalidated read → readJsonSync (or read → try JSON.parse, ENOENT vs corrupt told apart, fail closed); silent catch → name the failure: count + log it (server.js _noteCatch pattern), or rethrow; keep the fallback.
  A comment inside an empty catch does not count as a fix: the scan strips comments.
- `server.js`: S1's file (WORKLOCK: "catch/timer cleanup"). The July rule called it protected; the owner approving a batch list
  that contains server.js lines is the approval package. Backup first, as for every file.
- `public/js/*` sites (0, 0 of them in batches 1-2) are S2's files (WORKLOCK): S1 hands them to S2 in the WORKLOCK queue and does not edit them;
  the batch's baseline is lowered only by what was actually fixed.

### Batch 1 (25 sites) — `server.js` ×4, `dhan-history.js` ×1, `ema-scanner/candles.js` ×3, `ema-x-store.js` ×5, `forward-test-logger.js` ×1, `iv-snapshot.js` ×2, `opt-candles-archive.js` ×5, `redis-store.js` ×1, `safe-write.js` ×3

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 1 | 3 (ctx) | silent catch | `server.js:114` | `try { fsCrash.appendFileSync(crashLog, '[${ts}] ${kind}\n${msg}\n\n'); } catch {}` |
| 2 | 3 (ctx) | silent catch | `server.js:6941` | `} catch (_) {}` |
| 3 | 3 (ctx) | silent catch | `server.js:6958` | `try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } } catch (_) {}` |
| 4 | 3 (ctx) | silent catch | `server.js:7011` | `let atm = 0, step = 50; try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } ` |
| 5 | 4 | silent catch | `dhan-history.js:215` | `try { json = JSON.parse(text); } catch (_) { /* reported below with the status */ }` |
| 6 | 4 | silent catch | `ema-scanner/candles.js:498` | `if (this.onLate) { try { this.onLate({ kind: 'REST_REVISION', minute: b.t, old: old ? { o: old.o, h: old.h, l:` |
| 7 | 4 | silent catch | `ema-scanner/candles.js:571` | `if (this.onLate) { try { this.onLate({ kind: 'OUT_OF_ORDER_TICK', minute: t, ts: t0, lastTs: this._lastTickTs,` |
| 8 | 4 | silent catch | `ema-scanner/candles.js:577` | `if (this.onLate) { try { this.onLate({ kind: 'TICK_ON_FROZEN_MINUTE', minute: t, ts: t0, ltp: price }); } catc` |
| 9 | 4 | silent catch | `ema-x-store.js:44` | `try { this.db.exec('PRAGMA journal_mode = WAL'); } catch (_) {}` |
| 10 | 4 | silent catch | `ema-x-store.js:47` | `for (const [t, col] of [['signals', 'ema100 REAL'], ['ema_values', 'ema100 REAL'], ['signals', 'outcome TEXT']` |
| 11 | 4 | silent catch | `ema-x-store.js:66` | `catch (e) { try { this.db.exec('ROLLBACK'); } catch (_) {} throw e; }` |
| 12 | 4 | silent catch | `ema-x-store.js:158` | `try { if (this.kind === 'sqlite') this.db.prepare('INSERT INTO system_logs (at, level, what, detail) VALUES (?` |
| 13 | 4 | silent catch | `ema-x-store.js:164` | `close() { try { if (this.db) this.db.close(); } catch (_) {} }` |
| 14 | 4 | silent catch | `forward-test-logger.js:37` | `try { fs.mkdirSync(this.dataDir, { recursive: true }); } catch (_) {}` |
| 15 | 4 | silent catch | `iv-snapshot.js:70` | `for (const l of txt.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch (_) { /* to` |
| 16 | 4 | unvalidated read | `iv-snapshot.js:75` | `try { const j = JSON.parse(fs.readFileSync(P.universe(), 'utf8')); return (j.stocks \|\| []).filter((r) => r &` |
| 17 | 4 | unvalidated read | `opt-candles-archive.js:148` | `if (fs.existsSync(live)) return JSON.parse(fs.readFileSync(live, 'utf8'));` |
| 18 | 4 | unvalidated read | `opt-candles-archive.js:150` | `if (fs.existsSync(gz)) return JSON.parse(zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8'));` |
| 19 | 4 | silent catch | `opt-candles-archive.js:157` | `try { for (const f of fs.readdirSync(dir)) if (DATED.test(f)) s.add(f.slice(0, 10)); } catch (_) {}` |
| 20 | 4 | silent catch | `opt-candles-archive.js:158` | `try { for (const m of fs.readdirSync(to)) { if (!/^\d{4}-\d{2}$/.test(m)) continue; for (const f of fs.readdir` |
| 21 | 4 | raw write | `opt-candles-archive.js:170` | `fs.writeFileSync(target, zlib.gunzipSync(fs.readFileSync(path.join(to, day.slice(0, 7), '${day}.json.gz'))));` |
| 22 | 4 | silent catch | `redis-store.js:143` | `} catch (_) {}` |
| 23 | 4 | silent catch | `safe-write.js:89` | `try { fs.unlinkSync(p); } catch (_) { /* already gone */ }` |
| 24 | 4 | silent catch | `safe-write.js:102` | `finally { try { fs.closeSync(fd); } catch (_) {} }` |
| 25 | 4 | silent catch | `safe-write.js:131` | `catch (_) { /* new file */ }` |

### Batch 2 (25 sites) — `safe-write.js` ×3, `stock-news-store.js` ×2, `upstox-candles.js` ×5, `server.js` ×15

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 26 | 4 | silent catch | `safe-write.js:153` | `try { fs.chmodSync(tmp, mode); } catch (_) { /* e.g. Windows: no-op */ }` |
| 27 | 4 | silent catch | `safe-write.js:157` | `if (fd !== undefined) { try { fs.closeSync(fd); } catch (_) {} }` |
| 28 | 4 | silent catch | `safe-write.js:254` | `try { fs.unlinkSync(p); removed.push(p); } catch (_) {}` |
| 29 | 4 | silent catch | `stock-news-store.js:137` | `for (const l of lines) { try { this._seen.delete(JSON.parse(l).id); } catch (_) { /* the line we just built */` |
| 30 | 4 | silent catch | `stock-news-store.js:184` | `for (const d of all) { try { bytes += fs.statSync(this.file(d)).size; } catch (_) { /* a file removed under us` |
| 31 | 4 | silent catch | `upstox-candles.js:88` | `let j = null; try { j = JSON.parse(text); } catch (_) { /* reported below */ }` |
| 32 | 4 | silent catch | `upstox-candles.js:107` | `try { this._master = JSON.parse(fs.readFileSync(file, 'utf8')); this._masterDay = today; this.stats.masterRows` |
| 33 | 4 | unvalidated read | `upstox-candles.js:107` | `try { this._master = JSON.parse(fs.readFileSync(file, 'utf8')); this._masterDay = today; this.stats.masterRows` |
| 34 | 4 | silent catch | `upstox-candles.js:133` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 35 | 4 | raw write | `upstox-candles.js:133` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 36 | 4 (ctx) | raw write | `server.js:965` | `fs.writeFileSync(tmp, JSON.stringify(Object.assign({ savedAt: new Date().toISOString() }, next), null, 2));` |
| 37 | 4 (ctx) | raw write | `server.js:1363` | `fs2.writeFileSync(path2.join(_optHLDir, '${date}.json'), JSON.stringify(out));` |
| 38 | 4 (ctx) | raw write | `server.js:1429` | `fs2.writeFileSync(path2.join(_optCandDir, '${day}.json'), JSON.stringify({ date: day, savedAt: Date.now(), ser` |
| 39 | 4 (ctx) | silent catch | `server.js:1597` | `try { const j = require('./safe-write').readJsonSync(path2.join(_optCandDir, f), { fallback: null }); if (j &&` |
| 40 | 4 (ctx) | silent catch | `server.js:1632` | `} catch (_) {}` |
| 41 | 4 (ctx) | silent catch | `server.js:2387` | `} catch (_) { /* fall through */ }` |
| 42 | 4 (ctx) | silent catch | `server.js:2402` | `} catch (_) { /* use cached */ }` |
| 43 | 4 (ctx) | silent catch | `server.js:2419` | `} catch (_) { /* use cached */ }` |
| 44 | 4 (ctx) | raw write | `server.js:2540` | `_persistFs.writeFileSync(_persistPath, JSON.stringify({` |
| 45 | 4 (ctx) | silent catch | `server.js:2545` | `} catch (_) { /* best-effort */ }` |
| 46 | 4 (ctx) | silent catch | `server.js:3495` | `} catch (_) {}` |
| 47 | 4 (ctx) | silent catch | `server.js:5139` | `try { session = getMarketSession(); } catch (_) {}` |
| 48 | 4 (ctx) | silent catch | `server.js:5501` | `try { existing = require('./safe-write').readJsonSync(CONFIG_OVERRIDE_PATH, { fallback: null }) \|\| {}; } cat` |
| 49 | 4 (ctx) | raw write | `server.js:5504` | `fs.writeFileSync(CONFIG_OVERRIDE_PATH, JSON.stringify(merged, null, 2));` |
| 50 | 4 (ctx) | silent catch | `server.js:5517` | `} catch (_) {}` |

### Later batches

| batch | tiers | files |
|---|---|---|
| 3 | 4, 5 | `server.js` ×23, `agents-engine.js` ×2 |
| 4 | 5 | `ami-feed.js` ×4, `ami-signals.js` ×7, `auth.js` ×1, `autochart.js` ×1, `blast-ladder.js` ×9, `bounce-engine.js` ×2, `bt-big-multiplier.js` ×1 |
| 5 | 5 | `bt-big-multiplier.js` ×3, `bt-board-meetings-history.js` ×5, `bt-buylow-trail.js` ×1, `bt-gex-vs-vix.js` ×3, `bt-paper-audit.js` ×1, `bt-signal-accuracy.js` ×2, `bt-validate.js` ×1, `btst.js` ×7, `buylow-engine.js` ×2 |
| 6 | 5 | `buzz-lane.js` ×5, `buzz-lane.mount.js` ×1, `consolidate-ami-signals.js` ×1, `data-explorer-mount.js` ×2, `data-panel.js` ×3, `dhan-auth.js` ×3, `dhan-contracts.js` ×1, `dhan-rate.js` ×1, `dhan-tick-feed.js` ×2, `ema-cross.js` ×6 |
| 7 | 5 | `ema-cross.js` ×16, `ema-scanner/index.js` ×9 |
| 8 | 5 | `ema-scanner/index.js` ×1, `ema-scanner/ivoi.js` ×4, `ema-scanner/upstox-history.js` ×4, `ema-x.js` ×14, `event-engine.js` ×2 |
| 9 | 5 | `event-engine.js` ×2, `expiry-roll.js` ×10, `fast-news.js` ×6, `fivepaisa.js` ×7 |
| 10 | 5 | `fivepaisa.js` ×8, `fno-2x.js` ×3, `fo-watch.js` ×1, `fraud-radar.js` ×2, `gamma-blast-engine.js` ×2, `gamma-blast-v2.js` ×8, `global-market.js` ×1 |
| 11 | 5 | `iv-oi-ema.js` ×3, `iv-oi-ema.mount.js` ×3, `market-calendar.js` ×3, `master-task.js` ×2, `news-details.js` ×1, `news-diagram.js` ×13 |
| 12 | 5 | `news-diagram.mount.js` ×9, `news-engine.js` ×2, `news-panel.js` ×7, `news-speed.js` ×7 |
| 13 | 5 | `news-speed.js` ×1, `nse-sources.js` ×4, `oi-mismatch.js` ×9, `oi-panel.js` ×11 |
| 14 | 5 | `oi-panel.js` ×4, `opt-watch.js` ×3, `option-atl.js` ×4, `option-config.js` ×1, `option-orb.js` ×9, `option-strategy.js` ×4 |
| 15 | 5 | `option-strategy.js` ×9, `option-watchlist.js` ×2, `orb-scanner.js` ×14 |
| 16 | 5 | `orb-scanner.js` ×11, `origin-feeds.js` ×5, `pine-converter.js` ×1, `reels.js` ×2, `reversal-engine.js` ×6 |
| 17 | 5 | `reversal-engine.js` ×2, `scanner-health.js` ×1, `signal-health.js` ×2, `stock-hl.js` ×1, `strangle-engine.js` ×5, `two-side.js` ×3, `upstox-tick-feed.js` ×5, `writing-flow.js` ×6 |
| 18 | 5 | `server.js` ×17 |

## Every site

### Tier 1 — order path (0)

_none_

### Tier 2 — risk engine (0)

_none_

### Tier 3 — alerts (4)

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 1 | 3 (ctx) | silent catch | `server.js:114` | `try { fsCrash.appendFileSync(crashLog, '[${ts}] ${kind}\n${msg}\n\n'); } catch {}` |
| 2 | 3 (ctx) | silent catch | `server.js:6941` | `} catch (_) {}` |
| 3 | 3 (ctx) | silent catch | `server.js:6958` | `try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } } catch (_) {}` |
| 4 | 3 (ctx) | silent catch | `server.js:7011` | `let atm = 0, step = 50; try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } ` |

### Tier 4 — data writers (69)

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 5 | 4 | silent catch | `dhan-history.js:215` | `try { json = JSON.parse(text); } catch (_) { /* reported below with the status */ }` |
| 6 | 4 | silent catch | `ema-scanner/candles.js:498` | `if (this.onLate) { try { this.onLate({ kind: 'REST_REVISION', minute: b.t, old: old ? { o: old.o, h: old.h, l:` |
| 7 | 4 | silent catch | `ema-scanner/candles.js:571` | `if (this.onLate) { try { this.onLate({ kind: 'OUT_OF_ORDER_TICK', minute: t, ts: t0, lastTs: this._lastTickTs,` |
| 8 | 4 | silent catch | `ema-scanner/candles.js:577` | `if (this.onLate) { try { this.onLate({ kind: 'TICK_ON_FROZEN_MINUTE', minute: t, ts: t0, ltp: price }); } catc` |
| 9 | 4 | silent catch | `ema-x-store.js:44` | `try { this.db.exec('PRAGMA journal_mode = WAL'); } catch (_) {}` |
| 10 | 4 | silent catch | `ema-x-store.js:47` | `for (const [t, col] of [['signals', 'ema100 REAL'], ['ema_values', 'ema100 REAL'], ['signals', 'outcome TEXT']` |
| 11 | 4 | silent catch | `ema-x-store.js:66` | `catch (e) { try { this.db.exec('ROLLBACK'); } catch (_) {} throw e; }` |
| 12 | 4 | silent catch | `ema-x-store.js:158` | `try { if (this.kind === 'sqlite') this.db.prepare('INSERT INTO system_logs (at, level, what, detail) VALUES (?` |
| 13 | 4 | silent catch | `ema-x-store.js:164` | `close() { try { if (this.db) this.db.close(); } catch (_) {} }` |
| 14 | 4 | silent catch | `forward-test-logger.js:37` | `try { fs.mkdirSync(this.dataDir, { recursive: true }); } catch (_) {}` |
| 15 | 4 | silent catch | `iv-snapshot.js:70` | `for (const l of txt.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch (_) { /* to` |
| 16 | 4 | unvalidated read | `iv-snapshot.js:75` | `try { const j = JSON.parse(fs.readFileSync(P.universe(), 'utf8')); return (j.stocks \|\| []).filter((r) => r &` |
| 17 | 4 | unvalidated read | `opt-candles-archive.js:148` | `if (fs.existsSync(live)) return JSON.parse(fs.readFileSync(live, 'utf8'));` |
| 18 | 4 | unvalidated read | `opt-candles-archive.js:150` | `if (fs.existsSync(gz)) return JSON.parse(zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8'));` |
| 19 | 4 | silent catch | `opt-candles-archive.js:157` | `try { for (const f of fs.readdirSync(dir)) if (DATED.test(f)) s.add(f.slice(0, 10)); } catch (_) {}` |
| 20 | 4 | silent catch | `opt-candles-archive.js:158` | `try { for (const m of fs.readdirSync(to)) { if (!/^\d{4}-\d{2}$/.test(m)) continue; for (const f of fs.readdir` |
| 21 | 4 | raw write | `opt-candles-archive.js:170` | `fs.writeFileSync(target, zlib.gunzipSync(fs.readFileSync(path.join(to, day.slice(0, 7), '${day}.json.gz'))));` |
| 22 | 4 | silent catch | `redis-store.js:143` | `} catch (_) {}` |
| 23 | 4 | silent catch | `safe-write.js:89` | `try { fs.unlinkSync(p); } catch (_) { /* already gone */ }` |
| 24 | 4 | silent catch | `safe-write.js:102` | `finally { try { fs.closeSync(fd); } catch (_) {} }` |
| 25 | 4 | silent catch | `safe-write.js:131` | `catch (_) { /* new file */ }` |
| 26 | 4 | silent catch | `safe-write.js:153` | `try { fs.chmodSync(tmp, mode); } catch (_) { /* e.g. Windows: no-op */ }` |
| 27 | 4 | silent catch | `safe-write.js:157` | `if (fd !== undefined) { try { fs.closeSync(fd); } catch (_) {} }` |
| 28 | 4 | silent catch | `safe-write.js:254` | `try { fs.unlinkSync(p); removed.push(p); } catch (_) {}` |
| 29 | 4 | silent catch | `stock-news-store.js:137` | `for (const l of lines) { try { this._seen.delete(JSON.parse(l).id); } catch (_) { /* the line we just built */` |
| 30 | 4 | silent catch | `stock-news-store.js:184` | `for (const d of all) { try { bytes += fs.statSync(this.file(d)).size; } catch (_) { /* a file removed under us` |
| 31 | 4 | silent catch | `upstox-candles.js:88` | `let j = null; try { j = JSON.parse(text); } catch (_) { /* reported below */ }` |
| 32 | 4 | silent catch | `upstox-candles.js:107` | `try { this._master = JSON.parse(fs.readFileSync(file, 'utf8')); this._masterDay = today; this.stats.masterRows` |
| 33 | 4 | unvalidated read | `upstox-candles.js:107` | `try { this._master = JSON.parse(fs.readFileSync(file, 'utf8')); this._masterDay = today; this.stats.masterRows` |
| 34 | 4 | silent catch | `upstox-candles.js:133` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 35 | 4 | raw write | `upstox-candles.js:133` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 36 | 4 (ctx) | raw write | `server.js:965` | `fs.writeFileSync(tmp, JSON.stringify(Object.assign({ savedAt: new Date().toISOString() }, next), null, 2));` |
| 37 | 4 (ctx) | raw write | `server.js:1363` | `fs2.writeFileSync(path2.join(_optHLDir, '${date}.json'), JSON.stringify(out));` |
| 38 | 4 (ctx) | raw write | `server.js:1429` | `fs2.writeFileSync(path2.join(_optCandDir, '${day}.json'), JSON.stringify({ date: day, savedAt: Date.now(), ser` |
| 39 | 4 (ctx) | silent catch | `server.js:1597` | `try { const j = require('./safe-write').readJsonSync(path2.join(_optCandDir, f), { fallback: null }); if (j &&` |
| 40 | 4 (ctx) | silent catch | `server.js:1632` | `} catch (_) {}` |
| 41 | 4 (ctx) | silent catch | `server.js:2387` | `} catch (_) { /* fall through */ }` |
| 42 | 4 (ctx) | silent catch | `server.js:2402` | `} catch (_) { /* use cached */ }` |
| 43 | 4 (ctx) | silent catch | `server.js:2419` | `} catch (_) { /* use cached */ }` |
| 44 | 4 (ctx) | raw write | `server.js:2540` | `_persistFs.writeFileSync(_persistPath, JSON.stringify({` |
| 45 | 4 (ctx) | silent catch | `server.js:2545` | `} catch (_) { /* best-effort */ }` |
| 46 | 4 (ctx) | silent catch | `server.js:3495` | `} catch (_) {}` |
| 47 | 4 (ctx) | silent catch | `server.js:5139` | `try { session = getMarketSession(); } catch (_) {}` |
| 48 | 4 (ctx) | silent catch | `server.js:5501` | `try { existing = require('./safe-write').readJsonSync(CONFIG_OVERRIDE_PATH, { fallback: null }) \|\| {}; } cat` |
| 49 | 4 (ctx) | raw write | `server.js:5504` | `fs.writeFileSync(CONFIG_OVERRIDE_PATH, JSON.stringify(merged, null, 2));` |
| 50 | 4 (ctx) | silent catch | `server.js:5517` | `} catch (_) {}` |
| 51 | 4 (ctx) | raw write | `server.js:6165` | `_fs2.writeFileSync(_path.resolve('./data/eod-${dayStr}.json'), JSON.stringify(s, null, 2));` |
| 52 | 4 (ctx) | silent catch | `server.js:6208` | `} catch (_) { /* never crash */ }` |
| 53 | 4 (ctx) | silent catch | `server.js:11274` | `try { S = strangleEngine.status(); } catch (_) {}` |
| 54 | 4 (ctx) | silent catch | `server.js:11275` | `try { G = gammaBlastEngine.status(); } catch (_) {}` |
| 55 | 4 (ctx) | silent catch | `server.js:11586` | `try { for (const o of _signalTracker.outcomes) metaLabel.recordOutcome(_metaCalibrator, o.rawP, o.won); } catc` |
| 56 | 4 (ctx) | silent catch | `server.js:11619` | `try { _sigFs.writeFileSync(_VRP_PATH, JSON.stringify(vrpMonitor.toJSON(), null, 2)); } catch (_) {}` |
| 57 | 4 (ctx) | raw write | `server.js:11619` | `try { _sigFs.writeFileSync(_VRP_PATH, JSON.stringify(vrpMonitor.toJSON(), null, 2)); } catch (_) {}` |
| 58 | 4 (ctx) | silent catch | `server.js:11637` | `try { signalPaperEngine.load(require('./safe-write').readJsonSync(_SIG_PAPER_PATH, { fallback: null })); } cat` |
| 59 | 4 (ctx) | silent catch | `server.js:11639` | `try { if (_strangleCfg && typeof _strangleCfg.SIGNAL_PAPER_ENABLED === 'boolean') signalPaperEngine.enabled = ` |
| 60 | 4 (ctx) | silent catch | `server.js:11640` | `function _persistSignalPaper() { try { _sigFs.writeFileSync(_SIG_PAPER_PATH, JSON.stringify(signalPaperEngine.` |
| 61 | 4 (ctx) | raw write | `server.js:11640` | `function _persistSignalPaper() { try { _sigFs.writeFileSync(_SIG_PAPER_PATH, JSON.stringify(signalPaperEngine.` |
| 62 | 4 (ctx) | silent catch | `server.js:11711` | `try { const exp = (gammaBlastEngine.status().detect \|\| {})[inst]?.expiry; if (exp) dte = Math.max(0.5, (Date` |
| 63 | 4 (ctx) | silent catch | `server.js:11730` | `try { master = await gatherMasterSignal(inst, { track: false }); } catch (_) {}` |
| 64 | 4 (ctx) | silent catch | `server.js:11870` | `try { reg.register((live && live.constructor && live.constructor.name) \|\| 'active', live, { activate: true }` |
| 65 | 4 (ctx) | silent catch | `server.js:12130` | `try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey']); } catch (_) {}` |
| 66 | 4 (ctx) | silent catch | `server.js:12161` | `try { deps.eventRisk = (await eventEngine.eventRiskScore(5)).score; } catch (_) {}` |
| 67 | 4 (ctx) | silent catch | `server.js:12167` | `} catch (_) {}` |
| 68 | 4 (ctx) | silent catch | `server.js:12172` | `try { deps.regimes[inst] = (await _computeRegime(inst)).verdict; } catch (_) {}` |
| 69 | 4 (ctx) | silent catch | `server.js:12175` | `try { const det = gammaBlastEngine.status().detect \|\| {}; for (const i of agentsEngine.instruments) deps.exp` |
| 70 | 4 (ctx) | silent catch | `server.js:12185` | `} catch (_) {}` |
| 71 | 4 (ctx) | silent catch | `server.js:12885` | `try { availableDates = fs2.readdirSync(_optHLDir).filter(f => f.endsWith('.json')).map(f => f.replace('.json',` |
| 72 | 4 (ctx) | raw write | `server.js:15040` | `require('fs').writeFileSync(file, b.body);` |
| 73 | 4 (ctx) | silent catch | `server.js:15598` | `} catch (_) {}` |

### Tier 5 — everything else (369)

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 74 | 5 | silent catch | `agents-engine.js:852` | `try { this.onLearn({ inst, decision: pos.side === 'CE' ? 'BUY' : 'SELL', result: pnl > 0 ? 'WIN' : 'LOSS', fac` |
| 75 | 5 | silent catch | `agents-engine.js:956` | `try { split = require('./bt-paper-audit').splitPlausible(raw); } catch (_) { /* audit unavailable → raw, said ` |
| 76 | 5 | silent catch | `ami-feed.js:96` | `try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); for (const L of j.lists \|\| []) for (const s of` |
| 77 | 5 | unvalidated read | `ami-feed.js:96` | `try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); for (const L of j.lists \|\| []) for (const s of` |
| 78 | 5 | silent catch | `ami-feed.js:102` | `try { if (cal && !cal.isTradingDay(d)) return cal.prevTradingDay(d); } catch (_) {}` |
| 79 | 5 | silent catch | `ami-feed.js:162` | `if (notify) { try { notify('AmiBroker + bot agree: ${r.symbol} ${r.side} ${r.score}/10 (${r.sign})\n${a.ami}\n` |
| 80 | 5 | silent catch | `ami-signals.js:74` | `try { mtime = fs.statSync(file).mtimeMs; } catch (_) {}` |
| 81 | 5 | silent catch | `ami-signals.js:76` | `} catch (_) { /* half-written file — try the next one */ }` |
| 82 | 5 | silent catch | `ami-signals.js:279` | `try { fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), deadList.join('\n') + '\n'); wrot` |
| 83 | 5 | raw write | `ami-signals.js:279` | `try { fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), deadList.join('\n') + '\n'); wrot` |
| 84 | 5 | silent catch | `ami-signals.js:291` | `} catch (_) { /* fall through to the pre-v4 method */ }` |
| 85 | 5 | raw write | `ami-signals.js:313` | `fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), dead.join('\n') + '\n');` |
| 86 | 5 | silent catch | `ami-signals.js:315` | `} catch (_) {}` |
| 87 | 5 | silent catch | `auth.js:73` | `} catch (_) {}` |
| 88 | 5 | unvalidated read | `autochart.js:45` | `try { c = JSON.parse(fs.readFileSync(f, 'utf8')); }` |
| 89 | 5 | silent catch | `blast-ladder.js:178` | `const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T` |
| 90 | 5 | silent catch | `blast-ladder.js:196` | `let l = null; try { l = live(sym); } catch (_) {}` |
| 91 | 5 | unvalidated read | `blast-ladder.js:207` | `const j = JSON.parse(fs.readFileSync(path.join(btstDir, f), 'utf8'));` |
| 92 | 5 | silent catch | `blast-ladder.js:210` | `} catch (_) {}` |
| 93 | 5 | unvalidated read | `blast-ladder.js:220` | `let cfg; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (e) { S.lastError = 'watchlist file` |
| 94 | 5 | silent catch | `blast-ladder.js:235` | `let age = null; try { const a = master().age && master().age(); age = a && a.exists ? '${a.hours} h old' : nul` |
| 95 | 5 | silent catch | `blast-ladder.js:252` | `try { writeFileAtomicSync(path.join(logDir, '${target}.json'), JSON.stringify({ at: new Date(t).toISOString(),` |
| 96 | 5 | silent catch | `blast-ladder.js:257` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 97 | 5 | unvalidated read | `blast-ladder.js:257` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 98 | 5 | silent catch | `bounce-engine.js:154` | `if (this.onTrade) try { this.onTrade('BUY', { ...st.pos, key }); } catch (_) {}` |
| 99 | 5 | silent catch | `bounce-engine.js:192` | `if (this.onTrade) try { this.onTrade('SELL', { ...closed, key }); } catch (_) {}` |
| 100 | 5 | raw write | `bt-big-multiplier.js:274` | `if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); unzipFirst(b); fs.writeFileSync(f, b); log('${ymd} o` |
| 101 | 5 | raw write | `bt-big-multiplier.js:274` | `if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); unzipFirst(b); fs.writeFileSync(f, b); log('${ymd} o` |
| 102 | 5 | raw write | `bt-big-multiplier.js:286` | `fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(R, null, 1));` |
| 103 | 5 | unvalidated read | `bt-big-multiplier.js:294` | `try { res.json({ ok: true, ...JSON.parse(fs.readFileSync(file, 'utf8')) }); }` |
| 104 | 5 | raw write | `bt-board-meetings-history.js:213` | `const writeAtomic = (f, s) => { fs.writeFileSync(f + '.tmp', s); fs.renameSync(f + '.tmp', f); };` |
| 105 | 5 | unvalidated read | `bt-board-meetings-history.js:264` | `try { return JSON.parse(fs.readFileSync(cacheFile(ym), 'utf8')); } catch (_) { return null; }` |
| 106 | 5 | silent catch | `bt-board-meetings-history.js:623` | `try { files = fs.readdirSync(STK_DIR).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort(); } catch (_) { /* a` |
| 107 | 5 | silent catch | `bt-board-meetings-history.js:996` | `try { probeRes = JSON.parse(fs.readFileSync(PROBE_OUT, 'utf8')); } catch (_) { /* not probed */ }` |
| 108 | 5 | unvalidated read | `bt-board-meetings-history.js:996` | `try { probeRes = JSON.parse(fs.readFileSync(PROBE_OUT, 'utf8')); } catch (_) { /* not probed */ }` |
| 109 | 5 | unvalidated read | `bt-buylow-trail.js:187` | `try { day = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { continue; }` |
| 110 | 5 | unvalidated read | `bt-gex-vs-vix.js:75` | `try { const j = JSON.parse(fs.readFileSync(path, 'utf8')); return Array.isArray(j) ? j : (Array.isArray(j.rows` |
| 111 | 5 | silent catch | `bt-gex-vs-vix.js:83` | `try { fs.writeFileSync(path, JSON.stringify(rows, null, 2)); } catch (_) {}` |
| 112 | 5 | raw write | `bt-gex-vs-vix.js:83` | `try { fs.writeFileSync(path, JSON.stringify(rows, null, 2)); } catch (_) {}` |
| 113 | 5 | unvalidated read | `bt-paper-audit.js:82` | `const j = JSON.parse(fs.readFileSync(f, 'utf8'));` |
| 114 | 5 | unvalidated read | `bt-signal-accuracy.js:44` | `cache.set(day, fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')).series \|\| {}) : null);` |
| 115 | 5 | unvalidated read | `bt-signal-accuracy.js:81` | `const doc = JSON.parse(fs.readFileSync(OUTCOMES, 'utf8'));` |
| 116 | 5 | raw write | `bt-validate.js:253` | `require('fs').writeFileSync('bt-data/result-validate.json', JSON.stringify({` |
| 117 | 5 | unvalidated read | `btst.js:61` | `function readJson(f, dflt) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return dflt; }` |
| 118 | 5 | silent catch | `btst.js:63` | `try { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.write` |
| 119 | 5 | raw write | `btst.js:63` | `try { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.write` |
| 120 | 5 | silent catch | `btst.js:149` | `try { const D = require('./dhan-tick-feed').peek(); if (D) out.push(['dhan', D]); } catch (_) {}` |
| 121 | 5 | silent catch | `btst.js:150` | `try { const U = require('./upstox-tick-feed').peek(); if (U && (!U.enabled \|\| U.enabled())) out.push(['upsto` |
| 122 | 5 | silent catch | `btst.js:165` | `try { const r = F.take(seg, rest, { noDepth: true }); for (const [id, q] of Object.entries(r.out \|\| {})) out` |
| 123 | 5 | silent catch | `btst.js:328` | `try { notify('BTST ${day} 15:05 — ${hot.length} contract(s) 7/7:\n' + hot.slice(0, 10).map((p) => '${p.side} $` |
| 124 | 5 | silent catch | `buylow-engine.js:286` | `if (typeof this.onTrade === 'function') { try { this.onTrade('OPEN', pos); } catch (_) { /* a hook must not lo` |
| 125 | 5 | silent catch | `buylow-engine.js:328` | `if (typeof this.onTrade === 'function') { try { this.onTrade('CLOSE', trade); } catch (_) { /* a hook must not` |
| 126 | 5 | unvalidated read | `buzz-lane.js:62` | `const c = JSON.parse(fs.readFileSync(file, 'utf8'));` |
| 127 | 5 | silent catch | `buzz-lane.js:137` | `const foSymbols = deps.foSymbols \|\| (() => { try { const x = require('./nse-sources').foSymbols(); if (x.len` |
| 128 | 5 | silent catch | `buzz-lane.js:276` | `for (const x of readTail(path.join(panelDir, '${d}.jsonl'), 'panel\|${d}')) { try { ingestPanelRow(x); } catch` |
| 129 | 5 | silent catch | `buzz-lane.js:277` | `for (const r of readTail(path.join(filingsDir, '${d}.jsonl'), 'filings\|${d}')) { try { ingestLoggerRow(r); } ` |
| 130 | 5 | silent catch | `buzz-lane.js:657` | `let files = 0; try { for (const n of fs.readdirSync(dir)) { const m = /^(posts\|changes\|events)-(\d{4}-\d{2}-` |
| 131 | 5 | silent catch | `buzz-lane.mount.js:31` | `let raw = ''; req.on('data', (c) => { raw += c; if (raw.length > 4000) req.destroy(); }); req.on('end', () => ` |
| 132 | 5 | raw write | `consolidate-ami-signals.js:42` | `fs.writeFileSync(OUT, JSON.stringify(out, null, 1));` |
| 133 | 5 | unvalidated read | `data-explorer-mount.js:68` | `try { j = JSON.parse(fs.readFileSync(file, 'utf8')); }` |
| 134 | 5 | unvalidated read | `data-explorer-mount.js:104` | `try { j = JSON.parse(fs.readFileSync(file, 'utf8')); }` |
| 135 | 5 | silent catch | `data-panel.js:66` | `const isMarket = deps.isMarket \|\| ((t) => { const m = minIST(t), w = new Date(t + IST).getUTCDay(); let hol ` |
| 136 | 5 | silent catch | `data-panel.js:147` | `function lines(day) { const out = []; try { for (const l of fs.readFileSync(path.join(dir, '${day}.jsonl'), 'u` |
| 137 | 5 | silent catch | `data-panel.js:147` | `function lines(day) { const out = []; try { for (const l of fs.readFileSync(path.join(dir, '${day}.jsonl'), 'u` |
| 138 | 5 | raw write | `dhan-auth.js:111` | `fs.writeFileSync(FILE(), JSON.stringify(row, null, 1), { mode: 0o600 });` |
| 139 | 5 | silent catch | `dhan-auth.js:217` | `let j = null; try { j = JSON.parse(body); } catch (_) { /* a non-JSON body is reported as text below */ }` |
| 140 | 5 | silent catch | `dhan-auth.js:287` | `let j = null; try { j = JSON.parse(body); } catch (_) { /* text is reported below */ }` |
| 141 | 5 | silent catch | `dhan-contracts.js:143` | `}).on('error', (e) => { try { fs.unlinkSync(tmp); } catch (_) {} reject(e); });` |
| 142 | 5 | silent catch | `dhan-rate.js:73` | `try { const c = callerOf(); const b = L.byCaller.get(c) \|\| { calls: 0, last: null }; b.calls++; b.last = Dat` |
| 143 | 5 | silent catch | `dhan-tick-feed.js:185` | `if (this.ws) { try { this.ws.close(1000, 'stop'); } catch (_) {} }` |
| 144 | 5 | silent catch | `dhan-tick-feed.js:255` | `try { ws.ping(); } catch (_) {}` |
| 145 | 5 | unvalidated read | `ema-cross.js:166` | `try { S.cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); }` |
| 146 | 5 | silent catch | `ema-cross.js:220` | `try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 147 | 5 | unvalidated read | `ema-cross.js:220` | `try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 148 | 5 | silent catch | `ema-cross.js:237` | `fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: yesterday, rows: rows.map((r) => [r.ts, r.open, r.high, ` |
| 149 | 5 | raw write | `ema-cross.js:237` | `fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: yesterday, rows: rows.map((r) => [r.ts, r.open, r.high, ` |
| 150 | 5 | unvalidated read | `ema-cross.js:257` | `const c = JSON.parse(fs.readFileSync(cacheFile(it), 'utf8'));` |
| 151 | 5 | silent catch | `ema-cross.js:271` | `try { const st = U.status(); if (st.used30m >= 0.6 * st.budget30m) { W.upPause = Date.now() + 60e3; return; } ` |
| 152 | 5 | silent catch | `ema-cross.js:283` | `try { const st = U.status(); if (st.used30m >= 0.6 * st.budget30m) { W.queue.unshift(q); W.qmap.set(q.key, q);` |
| 153 | 5 | silent catch | `ema-cross.js:357` | `} catch (_) {}` |
| 154 | 5 | silent catch | `ema-cross.js:358` | `try { const D = feed('dhan'); if (D) { anyLive = anyLive \|\| D.live(); D.want(seg, rest); const r = D.take(se` |
| 155 | 5 | silent catch | `ema-cross.js:362` | `try { const F = rest.length ? feed('5paisa') : null; if (F) { F.want(seg, rest); const r = F.take(seg, rest, {` |
| 156 | 5 | silent catch | `ema-cross.js:751` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 157 | 5 | unvalidated read | `ema-cross.js:751` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 158 | 5 | raw write | `ema-cross.js:759` | `fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: day, src: lane, rows: rows.map((r) => [r.ts, r.open, r.h` |
| 159 | 5 | silent catch | `ema-cross.js:796` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 160 | 5 | unvalidated read | `ema-cross.js:796` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 161 | 5 | raw write | `ema-cross.js:952` | `fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('ema-cross-${S.day}.json'), JSON.stringify({ day` |
| 162 | 5 | raw write | `ema-cross.js:959` | `fs.writeFileSync(tmp, JSON.stringify({ day: S.day, savedAt: Date.now(), lastClosed: S.closed.size ? Math.max(.` |
| 163 | 5 | unvalidated read | `ema-cross.js:963` | `try { const j = JSON.parse(fs.readFileSync(file('ema-cross-${day}.json'), 'utf8')); for (const a of j.alerts \` |
| 164 | 5 | silent catch | `ema-cross.js:967` | `S.notes.push('restored ${S.alerts.length} alerts (${S.stockAlerts.length} stock alerts, ${S.early.length} fast` |
| 165 | 5 | unvalidated read | `ema-cross.js:969` | `const j = JSON.parse(fs.readFileSync(file('ema-cross-candles-${day}.json'), 'utf8')); let n = 0;` |
| 166 | 5 | silent catch | `ema-cross.js:981` | `} catch (_) {}` |
| 167 | 5 | raw write | `ema-scanner/index.js:79` | `try { fs.writeFileSync(f, body, { flag: 'wx' }); HELD.add(f); return { ok: true, file: f }; }` |
| 168 | 5 | silent catch | `ema-scanner/index.js:82` | `try { j = require('../safe-write').readJsonSync(f, { fallback: null }); age = Date.now() - fs.statSync(f).mtim` |
| 169 | 5 | raw write | `ema-scanner/index.js:84` | `try { fs.writeFileSync(f, body); HELD.add(f); return { ok: true, file: f, tookOver: j ? j.pid : null }; } catc` |
| 170 | 5 | silent catch | `ema-scanner/index.js:256` | `} catch (_) { /* a cache that cannot be tidied is still a cache */ }` |
| 171 | 5 | silent catch | `ema-scanner/index.js:1046` | `} catch (_) { /* a torn last line is skipped */ }` |
| 172 | 5 | silent catch | `ema-scanner/index.js:1251` | `if (lock.file && writer && (!st.lockTouchAt \|\| Date.now() - st.lockTouchAt > 30e3)) { st.lockTouchAt = Date.` |
| 173 | 5 | silent catch | `ema-scanner/index.js:1416` | `const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (_) { /* closed */ } }, cfg.live.sseHeartb` |
| 174 | 5 | silent catch | `ema-scanner/index.js:1515` | `return { tick, warmup, refreshBoard, report, writeReport, statusView, book, state: st, ivoi: ivs, ws, stop: ()` |
| 175 | 5 | silent catch | `ema-scanner/index.js:1516` | `if (lock.file && writer && HELD.has(lock.file)) { HELD.delete(lock.file); try { const j = require('../safe-wri` |
| 176 | 5 | silent catch | `ema-scanner/index.js:1516` | `if (lock.file && writer && HELD.has(lock.file)) { HELD.delete(lock.file); try { const j = require('../safe-wri` |
| 177 | 5 | silent catch | `ema-scanner/ivoi.js:185` | `if (this.dir && this.writer) { try { fs.mkdirSync(this.dir, { recursive: true }); } catch (_) { /* reported on` |
| 178 | 5 | silent catch | `ema-scanner/ivoi.js:292` | `} catch (_) { /* unreadable day: no closes from it */ }` |
| 179 | 5 | silent catch | `ema-scanner/ivoi.js:293` | `if (this.writer) { try { fs.writeFileSync(cf, JSON.stringify(c)); } catch (_) { /* cache only */ } }` |
| 180 | 5 | raw write | `ema-scanner/ivoi.js:293` | `if (this.writer) { try { fs.writeFileSync(cf, JSON.stringify(c)); } catch (_) { /* cache only */ } }` |
| 181 | 5 | silent catch | `ema-scanner/upstox-history.js:92` | `let j = null; try { j = JSON.parse(text); } catch (_) { /* reported below */ }` |
| 182 | 5 | silent catch | `ema-scanner/upstox-history.js:111` | `try { this._master = require('../safe-write').readJsonSync(file, { fallback: null }); this._masterDay = today;` |
| 183 | 5 | silent catch | `ema-scanner/upstox-history.js:137` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 184 | 5 | raw write | `ema-scanner/upstox-history.js:137` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 185 | 5 | silent catch | `ema-x.js:84` | `let c = {}; try { c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 186 | 5 | unvalidated read | `ema-x.js:84` | `let c = {}; try { c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 187 | 5 | unvalidated read | `ema-x.js:153` | `const c = JSON.parse(fs.readFileSync(path.join(pastDir, '${it.securityId}.json'), 'utf8'));` |
| 188 | 5 | silent catch | `ema-x.js:155` | `} catch (_) {}` |
| 189 | 5 | silent catch | `ema-x.js:167` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 190 | 5 | unvalidated read | `ema-x.js:167` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 191 | 5 | raw write | `ema-x.js:175` | `const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ from: from0, lastDay: yday, rows: rows.map((r) ` |
| 192 | 5 | raw write | `ema-x.js:223` | `fs.writeFileSync(path.join(d, name + '.svg'), svg);` |
| 193 | 5 | silent catch | `ema-x.js:343` | `try { fs.writeFileSync(f, renderSvg(bars.slice(0, i + 1), Es, i, { title: contractName(it), dir: s.direction, ` |
| 194 | 5 | raw write | `ema-x.js:343` | `try { fs.writeFileSync(f, renderSvg(bars.slice(0, i + 1), Es, i, { title: contractName(it), dir: s.direction, ` |
| 195 | 5 | silent catch | `ema-x.js:391` | `let lanes = null; try { lanes = require('./dhan-rate').stats(); } catch (_) {}` |
| 196 | 5 | silent catch | `ema-x.js:515` | `const rs = fs.createReadStream(p); rs.on('error', () => { try { res.status(404).end(); } catch (_) {} }); rs.p` |
| 197 | 5 | raw write | `ema-x.js:530` | `fs.writeFileSync(p, buf); store.log('info', 'png saved', name); res.json({ ok: true, bytes: buf.length });` |
| 198 | 5 | silent catch | `ema-x.js:531` | `} catch (e) { try { res.status(500).json({ ok: false, error: e.message }); } catch (_) {} }` |
| 199 | 5 | silent catch | `event-engine.js:57` | `try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey', 'ripHistorical']); } catch (_) {}` |
| 200 | 5 | silent catch | `event-engine.js:62` | `} catch (_) {}` |
| 201 | 5 | silent catch | `event-engine.js:73` | `try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey']); } catch (_) {}` |
| 202 | 5 | silent catch | `event-engine.js:78` | `} catch (_) {}` |
| 203 | 5 | silent catch | `expiry-roll.js:88` | `const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T` |
| 204 | 5 | unvalidated read | `expiry-roll.js:93` | `const readCfg = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));` |
| 205 | 5 | silent catch | `expiry-roll.js:107` | `try { for (const x of hist.expiries(st.symbol)) exps[x] = new Set(hist.strikes(st.symbol, x)); } catch (_) {}` |
| 206 | 5 | raw write | `expiry-roll.js:147` | `const tmp = cfgFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(next, null, 1)); fs.renameSync(tmp, cfgFile` |
| 207 | 5 | silent catch | `expiry-roll.js:164` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, doWrite ? 'roll-${day}.json' : '` |
| 208 | 5 | raw write | `expiry-roll.js:164` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, doWrite ? 'roll-${day}.json' : '` |
| 209 | 5 | silent catch | `expiry-roll.js:168` | `if (notify) { try { notify('2940 watchlist rolled: ${p.oldExpiry} → ${p.newExpiry}\n${p.stocks} stocks · ${p.c` |
| 210 | 5 | silent catch | `expiry-roll.js:189` | `let cfg = null; try { cfg = readCfg(); } catch (_) {}` |
| 211 | 5 | silent catch | `expiry-roll.js:192` | `let preview = null; try { preview = JSON.parse(fs.readFileSync(path.join(dir, 'preview.json'), 'utf8')); } cat` |
| 212 | 5 | unvalidated read | `expiry-roll.js:192` | `let preview = null; try { preview = JSON.parse(fs.readFileSync(path.join(dir, 'preview.json'), 'utf8')); } cat` |
| 213 | 5 | silent catch | `fast-news.js:74` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 214 | 5 | silent catch | `fast-news.js:74` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 215 | 5 | silent catch | `fast-news.js:75` | `try { for (const l of fs.readFileSync(fileOf(ymd(Date.parse(day + 'T12:00:00+05:30') - 86400e3)), 'utf8').spli` |
| 216 | 5 | silent catch | `fast-news.js:75` | `try { for (const l of fs.readFileSync(fileOf(ymd(Date.parse(day + 'T12:00:00+05:30') - 86400e3)), 'utf8').spli` |
| 217 | 5 | silent catch | `fast-news.js:114` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 218 | 5 | silent catch | `fast-news.js:114` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 219 | 5 | silent catch | `fivepaisa.js:58` | `try { rs = JSON.parse(Buffer.from(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64')` |
| 220 | 5 | silent catch | `fivepaisa.js:99` | `try { const t = JSON.parse(fs.readFileSync(this._tokenFile(), 'utf8')); if (t && t.day === day && t.token) { t` |
| 221 | 5 | unvalidated read | `fivepaisa.js:99` | `try { const t = JSON.parse(fs.readFileSync(this._tokenFile(), 'utf8')); if (t && t.day === day && t.token) { t` |
| 222 | 5 | silent catch | `fivepaisa.js:113` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this._tokenFile(), JSON.stringify(this._to` |
| 223 | 5 | raw write | `fivepaisa.js:113` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this._tokenFile(), JSON.stringify(this._to` |
| 224 | 5 | silent catch | `fivepaisa.js:122` | `try { const m = JSON.parse(fs.readFileSync(file, 'utf8')); this._master = m; this._masterDay = day; return m; ` |
| 225 | 5 | unvalidated read | `fivepaisa.js:122` | `try { const m = JSON.parse(fs.readFileSync(file, 'utf8')); this._master = m; this._masterDay = day; return m; ` |
| 226 | 5 | silent catch | `fivepaisa.js:136` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(m)); } catch (_) {}` |
| 227 | 5 | raw write | `fivepaisa.js:136` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(m)); } catch (_) {}` |
| 228 | 5 | unvalidated read | `fivepaisa.js:155` | `try { const mp = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'dhan', 'instrument-map.json'), 'utf8` |
| 229 | 5 | silent catch | `fivepaisa.js:156` | `for (const [sym, row] of Object.entries(mp)) if (row && row.equity && row.equity.securityId) this._rev.set('NS` |
| 230 | 5 | silent catch | `fivepaisa.js:158` | `for (const sym of C.symbols()) for (const r of C.contracts(sym)) if (r.securityId && r.exchange === 'NSE') thi` |
| 231 | 5 | silent catch | `fivepaisa.js:179` | `if (r.status === 401) { this._tok = null; try { fs.unlinkSync(this._tokenFile()); } catch (_) {} }` |
| 232 | 5 | silent catch | `fivepaisa.js:225` | `const ping = setInterval(() => { if (this.ws !== ws \|\| !this.open) { clearInterval(ping); return; } try { ws` |
| 233 | 5 | silent catch | `fivepaisa.js:255` | `stop() { clearTimeout(this.retryTimer); this.retryTimer = null; this.wanted.clear(); if (this.ws) { try { this` |
| 234 | 5 | silent catch | `fno-2x.js:141` | `try { ban = await sources.banList(); } catch (_) {}` |
| 235 | 5 | silent catch | `fno-2x.js:142` | `try { research = await sources.research(); } catch (_) {}` |
| 236 | 5 | silent catch | `fno-2x.js:143` | `try { dealsAll = await sources.deals(); } catch (_) {}` |
| 237 | 5 | silent catch | `fo-watch.js:481` | `try { const o = JSON.parse(line); const t = Date.parse(o.capturedAt \|\| o.publishedAt \|\| ''); if (Number.is` |
| 238 | 5 | silent catch | `fraud-radar.js:182` | `try { const o = JSON.parse(line); if (o && o.key) this._seen.add(o.key); } catch (parseErr) { /* counted on re` |
| 239 | 5 | silent catch | `fraud-radar.js:220` | `for (const l of lines) { try { this._seen.delete(JSON.parse(l).key); } catch (_) { /* the line we just built *` |
| 240 | 5 | silent catch | `gamma-blast-engine.js:217` | `if (this.onTrade) try { this.onTrade('open', position); } catch (_) {}` |
| 241 | 5 | silent catch | `gamma-blast-engine.js:287` | `if (this.onTrade) try { this.onTrade('close', rec); } catch (_) {}` |
| 242 | 5 | silent catch | `gamma-blast-v2.js:49` | `try { spreadVerdict = require('./spread-verdict.js'); } catch (_) {}` |
| 243 | 5 | silent catch | `gamma-blast-v2.js:133` | `if (this.weightsFile) { try { const w = JSON.parse(fs.readFileSync(this.weightsFile, 'utf8')); if (w && w.weig` |
| 244 | 5 | unvalidated read | `gamma-blast-v2.js:133` | `if (this.weightsFile) { try { const w = JSON.parse(fs.readFileSync(this.weightsFile, 'utf8')); if (w && w.weig` |
| 245 | 5 | silent catch | `gamma-blast-v2.js:162` | `resetWeights() { this.W = Object.assign({}, W); if (this.weightsFile) { try { fs.unlinkSync(this.weightsFile);` |
| 246 | 5 | silent catch | `gamma-blast-v2.js:478` | `try { files = fs.readdirSync(this.logDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-40` |
| 247 | 5 | silent catch | `gamma-blast-v2.js:482` | `for (const line of txt.split('\n')) { if (!line) continue; try { const r = JSON.parse(line); if (r.mfe30 != nu` |
| 248 | 5 | silent catch | `gamma-blast-v2.js:601` | `if (this.onTrade) try { this.onTrade('open', p); } catch (_) {}` |
| 249 | 5 | silent catch | `gamma-blast-v2.js:654` | `if (this.onTrade) try { this.onTrade('close', rec); } catch (_) {}` |
| 250 | 5 | silent catch | `global-market.js:260` | `} catch (_) {}` |
| 251 | 5 | unvalidated read | `iv-oi-ema.js:411` | `function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }` |
| 252 | 5 | silent catch | `iv-oi-ema.js:421` | `const rows = []; for (const l of txt.slice(0, cut).split('\n')) { if (!l) continue; try { rows.push(JSON.parse` |
| 253 | 5 | silent catch | `iv-oi-ema.js:690` | `try { const j = await this.fetch('/api/ema-scanner/symbol/${encodeURIComponent(s)}'); if (j && j.ok) last.set(` |
| 254 | 5 | silent catch | `iv-oi-ema.mount.js:125` | `const hb = setInterval(() => { try { res.write(': hb ${Date.now()}\n\n'); } catch (_) { /* closed */ } }, 2500` |
| 255 | 5 | silent catch | `iv-oi-ema.mount.js:145` | `} catch (_) { /* a failed tick waits for the next candle */ }` |
| 256 | 5 | silent catch | `iv-oi-ema.mount.js:150` | `return { engine: E, push, rebuildAndPush, stop: () => { if (timer) clearInterval(timer); for (const r of clien` |
| 257 | 5 | silent catch | `market-calendar.js:20` | `let mtime = 0; try { mtime = fs.statSync(file).mtimeMs; } catch (_) {}` |
| 258 | 5 | unvalidated read | `market-calendar.js:24` | `const j = JSON.parse(fs.readFileSync(file, 'utf8'));` |
| 259 | 5 | silent catch | `market-calendar.js:27` | `} catch (_) {}` |
| 260 | 5 | unvalidated read | `master-task.js:62` | `const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return {}; } };` |
| 261 | 5 | raw write | `master-task.js:73` | `st[id] = s; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(st, null, 1` |
| 262 | 5 | silent catch | `news-details.js:79` | `} finally { try { await doc.destroy(); } catch (_) {} }` |
| 263 | 5 | unvalidated read | `news-diagram.js:65` | `const c = JSON.parse(fs.readFileSync(file, 'utf8'));` |
| 264 | 5 | silent catch | `news-diagram.js:77` | `let m = 0; try { m = fs.statSync(file).mtimeMs; } catch (_) {}` |
| 265 | 5 | silent catch | `news-diagram.js:78` | `if (m !== cache.mtime) { const set = new Set(); try { for (const h of JSON.parse(fs.readFileSync(file, 'utf8')` |
| 266 | 5 | unvalidated read | `news-diagram.js:78` | `if (m !== cache.mtime) { const set = new Set(); try { for (const h of JSON.parse(fs.readFileSync(file, 'utf8')` |
| 267 | 5 | silent catch | `news-diagram.js:99` | `const foSymbols = deps.foSymbols \|\| (() => { try { const s = require('./nse-sources').foSymbols(); if (s.len` |
| 268 | 5 | unvalidated read | `news-diagram.js:99` | `const foSymbols = deps.foSymbols \|\| (() => { try { const s = require('./nse-sources').foSymbols(); if (s.len` |
| 269 | 5 | silent catch | `news-diagram.js:148` | `if (!doc) { try { doc = readJsonSync(finalFile(D), { fallback: null }); } catch (_) {} }` |
| 270 | 5 | silent catch | `news-diagram.js:159` | `let names = []; try { names = fs.readdirSync(dir); } catch (_) {}` |
| 271 | 5 | silent catch | `news-diagram.js:268` | `} catch (_) {}` |
| 272 | 5 | silent catch | `news-diagram.js:270` | `let DT = null; try { const ds = []; for (let d = ymd(Date.parse(w.doc.window.from)); d <= ymd(Math.min(t, Date` |
| 273 | 5 | silent catch | `news-diagram.js:354` | `for (const fn of listeners) { try { fn(msg); } catch (_) {} }` |
| 274 | 5 | silent catch | `news-diagram.js:359` | `try { append(runsFile(windowDayOf(t0)), [{ source: 'builder', mode, start: new Date(start).toISOString(), end:` |
| 275 | 5 | silent catch | `news-diagram.js:372` | `for (const fn of listeners) { try { fn({ type: 'final', channel: 'news-diagram', day: D, changedSymbols: [], n` |
| 276 | 5 | silent catch | `news-diagram.mount.js:80` | `if (server.listenerCount('upgrade') === 1) { try { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r` |
| 277 | 5 | silent catch | `news-diagram.mount.js:83` | `if (wss.clients.size >= c.maxClients) { try { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: cl` |
| 278 | 5 | silent catch | `news-diagram.mount.js:89` | `const send = (m) => { if (ws.readyState === 1) { try { ws.send(frame(m)); } catch (_) {} } };` |
| 279 | 5 | silent catch | `news-diagram.mount.js:95` | `if (!alive) { try { ws.terminate(); } catch (_) {} return; }` |
| 280 | 5 | silent catch | `news-diagram.mount.js:96` | `alive = false; try { ws.ping(); } catch (_) {}` |
| 281 | 5 | silent catch | `news-diagram.mount.js:108` | `close: () => { server.removeListener('upgrade', onUpgrade); for (const ws of wss.clients) { try { ws.terminate` |
| 282 | 5 | silent catch | `news-diagram.mount.js:108` | `close: () => { server.removeListener('upgrade', onUpgrade); for (const ws of wss.clients) { try { ws.terminate` |
| 283 | 5 | silent catch | `news-diagram.mount.js:134` | `const off = E.subscribe((m) => { try { res.write('data: ${JSON.stringify(m)}\n\n'); } catch (_) {} });` |
| 284 | 5 | silent catch | `news-diagram.mount.js:135` | `const hb = setInterval(() => { try { res.write(': hb ${Date.now()}\n\n'); } catch (_) {} }, 25000);` |
| 285 | 5 | silent catch | `news-engine.js:72` | `function sources() { try { const c = JSON.parse(process.env.NEWS_SOURCES \|\| '[]'); if (Array.isArray(c) && c` |
| 286 | 5 | silent catch | `news-engine.js:403` | `_persist(a) { try { fs.mkdirSync(STORE_DIR, { recursive: true }); fs.appendFileSync(this._file(), JSON.stringi` |
| 287 | 5 | unvalidated read | `news-panel.js:72` | `const universe = deps.universe \|\| (() => { try { return (JSON.parse(fs.readFileSync(path.join(__dirname, 'da` |
| 288 | 5 | silent catch | `news-panel.js:81` | `let RSS = null; try { RSS = require('./nse-filings-rss'); } catch (_) {}` |
| 289 | 5 | silent catch | `news-panel.js:82` | `let PF = null; try { PF = require('./primary-feeds'); } catch (_) {}` |
| 290 | 5 | silent catch | `news-panel.js:121` | `try { for (const l of fs.readFileSync(fileOf(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSON` |
| 291 | 5 | silent catch | `news-panel.js:121` | `try { for (const l of fs.readFileSync(fileOf(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSON` |
| 292 | 5 | silent catch | `news-panel.js:221` | `try { for (const l of fs.readFileSync(detFile(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSO` |
| 293 | 5 | silent catch | `news-panel.js:221` | `try { for (const l of fs.readFileSync(detFile(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSO` |
| 294 | 5 | silent catch | `news-speed.js:38` | `const { LAW_FIRM, LIST_STORY } = (() => { try { const P = require('./news-panel'); if (P.LAW_FIRM && P.LIST_ST` |
| 295 | 5 | silent catch | `news-speed.js:60` | `function readJsonl(f) { const out = []; try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (l)` |
| 296 | 5 | silent catch | `news-speed.js:60` | `function readJsonl(f) { const out = []; try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (l)` |
| 297 | 5 | raw write | `news-speed.js:280` | `fs.writeFileSync(path.join(reportDir, '${day}.json'), JSON.stringify(rep, null, 1));` |
| 298 | 5 | raw write | `news-speed.js:281` | `fs.writeFileSync(path.join(reportDir, '${day}.html'), reportHtml(rep));` |
| 299 | 5 | unvalidated read | `news-speed.js:297` | `function reportOf(day) { try { return JSON.parse(fs.readFileSync(path.join(reportDir, '${day}.json'), 'utf8'))` |
| 300 | 5 | silent catch | `news-speed.js:302` | `async function tick() { try { if (origin) await origin.tick(); } catch (_) {} try { if (fast) await fast.tick(` |
| 301 | 5 | silent catch | `news-speed.js:302` | `async function tick() { try { if (origin) await origin.tick(); } catch (_) {} try { if (fast) await fast.tick(` |
| 302 | 5 | silent catch | `nse-sources.js:185` | `let data = null; try { data = JSON.parse(m[1]); } catch (_) {}` |
| 303 | 5 | silent catch | `nse-sources.js:226` | `if (!line) continue; try { _seen.add(keyOf(JSON.parse(line))); } catch (_) {}` |
| 304 | 5 | silent catch | `nse-sources.js:228` | `} catch (_) {}` |
| 305 | 5 | silent catch | `nse-sources.js:261` | `} catch (_) {}` |
| 306 | 5 | unvalidated read | `oi-mismatch.js:305` | `let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { continue; }` |
| 307 | 5 | silent catch | `oi-mismatch.js:336` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.keys) q = j; } catch (_) {}` |
| 308 | 5 | unvalidated read | `oi-mismatch.js:336` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.keys) q = j; } catch (_) {}` |
| 309 | 5 | raw write | `oi-mismatch.js:351` | `try { fs.mkdirSync(this.dir, { recursive: true }); const tmp = this.baseFile() + '.tmp'; fs.writeFileSync(tmp,` |
| 310 | 5 | silent catch | `oi-mismatch.js:538` | `let files = []; try { files = fs.readdirSync(this.dir).filter((f) => /^mismatch-outcomes-\d{4}-\d{2}-\d{2}\.js` |
| 311 | 5 | silent catch | `oi-mismatch.js:576` | `const out = []; for (const l of txt.split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch (_` |
| 312 | 5 | silent catch | `oi-mismatch.js:586` | `let f = []; try { f = fs.readdirSync(sweepDir).filter((x) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(x) && x.slice(0` |
| 313 | 5 | raw write | `oi-mismatch.js:601` | `fs.writeFileSync(path.join(tmp, 'mismatch-baseline-seed.json'), JSON.stringify(seed));` |
| 314 | 5 | raw write | `oi-mismatch.js:620` | `fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out + '.tmp', JSON.stringify(s)); fs.re` |
| 315 | 5 | silent catch | `oi-panel.js:133` | `const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T` |
| 316 | 5 | silent catch | `oi-panel.js:154` | `try { const j = JSON.parse(fs.readFileSync(eodFile(d), 'utf8')); S.eod = j.rows; S.eodDay = d; S.eodAt = j.at;` |
| 317 | 5 | unvalidated read | `oi-panel.js:154` | `try { const j = JSON.parse(fs.readFileSync(eodFile(d), 'utf8')); S.eod = j.rows; S.eodDay = d; S.eodAt = j.at;` |
| 318 | 5 | silent catch | `oi-panel.js:158` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: S.eodA` |
| 319 | 5 | raw write | `oi-panel.js:158` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: S.eodA` |
| 320 | 5 | unvalidated read | `oi-panel.js:167` | `try { const files = fs.readdirSync(btstDir).filter((x) => /^oi-\d{4}-\d{2}-\d{2}\.json$/.test(x) && x.slice(3,` |
| 321 | 5 | silent catch | `oi-panel.js:205` | `try { return JSON.parse(fs.readFileSync(eodFile(d), 'utf8')).rows; } catch (_) {}` |
| 322 | 5 | unvalidated read | `oi-panel.js:205` | `try { return JSON.parse(fs.readFileSync(eodFile(d), 'utf8')).rows; } catch (_) {}` |
| 323 | 5 | silent catch | `oi-panel.js:207` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: new Da` |
| 324 | 5 | raw write | `oi-panel.js:207` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: new Da` |
| 325 | 5 | silent catch | `oi-panel.js:221` | `for (const day of days) { try { have.push({ day, rows: await ensureDay(day) }); } catch (_) { /* no bhavcopy t` |
| 326 | 5 | silent catch | `oi-panel.js:225` | `try { fs.writeFileSync(path.join(dir, 'scorecard.json'), JSON.stringify(S.scorecard)); } catch (_) {}` |
| 327 | 5 | raw write | `oi-panel.js:225` | `try { fs.writeFileSync(path.join(dir, 'scorecard.json'), JSON.stringify(S.scorecard)); } catch (_) {}` |
| 328 | 5 | silent catch | `oi-panel.js:229` | `try { S.scorecard = JSON.parse(fs.readFileSync(path.join(dir, 'scorecard.json'), 'utf8')); } catch (_) {}` |
| 329 | 5 | unvalidated read | `oi-panel.js:229` | `try { S.scorecard = JSON.parse(fs.readFileSync(path.join(dir, 'scorecard.json'), 'utf8')); } catch (_) {}` |
| 330 | 5 | silent catch | `opt-watch.js:46` | `try { const j = JSON.parse(fs.readFileSync(w52File, 'utf8')); S.w52 = j.map; S.w52Day = j.day; } catch (_) {}` |
| 331 | 5 | unvalidated read | `opt-watch.js:46` | `try { const j = JSON.parse(fs.readFileSync(w52File, 'utf8')); S.w52 = j.map; S.w52Day = j.day; } catch (_) {}` |
| 332 | 5 | silent catch | `opt-watch.js:106` | `if (!deps.noTimer) { setInterval(() => { try { save(); } catch (_) {} refreshW52().catch(() => {}); }, 120e3);` |
| 333 | 5 | silent catch | `option-atl.js:89` | `try { fs.mkdirSync(this.dir, { recursive: true }); } catch (_) { /* reported on first write */ }` |
| 334 | 5 | unvalidated read | `option-atl.js:121` | `const rec = JSON.parse(fs.readFileSync(this._file(securityId), 'utf8'));` |
| 335 | 5 | raw write | `option-atl.js:178` | `fs.writeFileSync(tmp, JSON.stringify(rec));` |
| 336 | 5 | silent catch | `option-atl.js:196` | `if (next) { try { await this.refresh(next); } catch (_) { /* counted in stats; backed off; move on */ } }` |
| 337 | 5 | unvalidated read | `option-config.js:462` | `try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); }` |
| 338 | 5 | silent catch | `option-orb.js:60` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('option-orb-settings.json'), 'utf8'))); } catch (_) {` |
| 339 | 5 | unvalidated read | `option-orb.js:60` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('option-orb-settings.json'), 'utf8'))); } catch (_) {` |
| 340 | 5 | silent catch | `option-orb.js:133` | `try { const D = require('./dhan-tick-feed').peek(); if (D) { anyLive = anyLive \|\| D.live(); D.want(seg, rest` |
| 341 | 5 | silent catch | `option-orb.js:134` | `try { const U = require('./upstox-tick-feed').peek(); if (U && U.enabled()) { anyLive = anyLive \|\| U.live();` |
| 342 | 5 | raw write | `option-orb.js:387` | `fs.writeFileSync(file('option-orb-${S.day}.json'), JSON.stringify({ day: S.day, savedAt: new Date().toISOStrin` |
| 343 | 5 | unvalidated read | `option-orb.js:392` | `const j = JSON.parse(fs.readFileSync(file('option-orb-${day}.json'), 'utf8'));` |
| 344 | 5 | silent catch | `option-orb.js:408` | `} catch (_) {}` |
| 345 | 5 | unvalidated read | `option-orb.js:435` | `try { const j = JSON.parse(fs.readFileSync(file('option-orb-${day}.json'), 'utf8')); return res.json({ ok: tru` |
| 346 | 5 | raw write | `option-orb.js:449` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('option-orb-settings.json'), JSON.stringif` |
| 347 | 5 | silent catch | `option-strategy.js:121` | `try { const j = JSON.parse(fs.readFileSync(setFile(), 'utf8')); Object.assign(SET, j, { use: { ...DEFAULTS.use` |
| 348 | 5 | unvalidated read | `option-strategy.js:121` | `try { const j = JSON.parse(fs.readFileSync(setFile(), 'utf8')); Object.assign(SET, j, { use: { ...DEFAULTS.use` |
| 349 | 5 | silent catch | `option-strategy.js:139` | `let roomy = true; try { const st = u && u.status ? u.status() : null; roomy = !st \|\| st.used30m < 0.5 * st.b` |
| 350 | 5 | silent catch | `option-strategy.js:148` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 351 | 5 | unvalidated read | `option-strategy.js:148` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 352 | 5 | silent catch | `option-strategy.js:159` | `try { fs.mkdirSync(warmDir, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, lastDay: yesterda` |
| 353 | 5 | raw write | `option-strategy.js:159` | `try { fs.mkdirSync(warmDir, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, lastDay: yesterda` |
| 354 | 5 | raw write | `option-strategy.js:216` | `try { const tmp = sigFile(S.day) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ day: S.day, savedAt: new Dat` |
| 355 | 5 | unvalidated read | `option-strategy.js:222` | `const j = JSON.parse(fs.readFileSync(sigFile(day), 'utf8'));` |
| 356 | 5 | silent catch | `option-strategy.js:224` | `} catch (_) {}` |
| 357 | 5 | silent catch | `option-strategy.js:258` | `if (notify && g.valid) { try { notify('🟢 ${g.symbol} ${g.strike} ${g.type} BUY ${g.time} \| Entry ${g.entry} ` |
| 358 | 5 | unvalidated read | `option-strategy.js:331` | `if (V.tf !== SET.tf) { try { const c = JSON.parse(fs.readFileSync(cacheFile('opt', l.securityId), 'utf8')); pa` |
| 359 | 5 | raw write | `option-strategy.js:410` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(setFile(), JSON.stringify(SET, null, 2)); } cat` |
| 360 | 5 | unvalidated read | `option-watchlist.js:22` | `try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return { lists:` |
| 361 | 5 | raw write | `option-watchlist.js:27` | `fs.writeFileSync(tmp, JSON.stringify(s, null, 2));` |
| 362 | 5 | raw write | `orb-scanner.js:220` | `fs.writeFileSync(f + '.tmp', JSON.stringify(out)); fs.renameSync(f + '.tmp', f);` |
| 363 | 5 | silent catch | `orb-scanner.js:229` | `try { const c = await candles1m(probeKey, ds); if (c.length) return ds; } catch (_) {}` |
| 364 | 5 | unvalidated read | `orb-scanner.js:237` | `const j = JSON.parse(fs.readFileSync(cache, 'utf8'));` |
| 365 | 5 | silent catch | `orb-scanner.js:241` | `} catch (_) {}` |
| 366 | 5 | silent catch | `orb-scanner.js:253` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cache, JSON.stringify({ prevDay: S.prevDay, can` |
| 367 | 5 | raw write | `orb-scanner.js:253` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cache, JSON.stringify({ prevDay: S.prevDay, can` |
| 368 | 5 | silent catch | `orb-scanner.js:354` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('settings.json'), 'utf8'))); } catch (_) {}` |
| 369 | 5 | unvalidated read | `orb-scanner.js:354` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('settings.json'), 'utf8'))); } catch (_) {}` |
| 370 | 5 | silent catch | `orb-scanner.js:412` | `} catch (_) {}` |
| 371 | 5 | silent catch | `orb-scanner.js:559` | `} catch (_) {}` |
| 372 | 5 | silent catch | `orb-scanner.js:973` | `for (const f of ['${d}.json', '${d}.replay.json']) { try { const j = JSON.parse(fs.readFileSync(file(f), 'utf8` |
| 373 | 5 | unvalidated read | `orb-scanner.js:973` | `for (const f of ['${d}.json', '${d}.replay.json']) { try { const j = JSON.parse(fs.readFileSync(file(f), 'utf8` |
| 374 | 5 | raw write | `orb-scanner.js:989` | `SET = n; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('settings.json'), JSON.stringify(` |
| 375 | 5 | silent catch | `orb-scanner.js:1013` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (Object.keys(j).length >= (universe() \|\| []).leng` |
| 376 | 5 | unvalidated read | `orb-scanner.js:1013` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (Object.keys(j).length >= (universe() \|\| []).leng` |
| 377 | 5 | silent catch | `orb-scanner.js:1017` | `try { out[s] = to3m(await candles1m(k, day)).map((c) => [c.t, c.o, c.h, c.l, c.c, c.v]); } catch (_) {}` |
| 378 | 5 | silent catch | `orb-scanner.js:1020` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(out)); } catch (_) {}` |
| 379 | 5 | raw write | `orb-scanner.js:1020` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(out)); } catch (_) {}` |
| 380 | 5 | silent catch | `orb-scanner.js:1130` | `try { fs.writeFileSync(file('study-${ymd(istNow())}.json'), JSON.stringify(ST.result)); } catch (_) {}` |
| 381 | 5 | raw write | `orb-scanner.js:1130` | `try { fs.writeFileSync(file('study-${ymd(istNow())}.json'), JSON.stringify(ST.result)); } catch (_) {}` |
| 382 | 5 | silent catch | `orb-scanner.js:1143` | `try { const f = fs.readdirSync(dir).filter((x) => /^study-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop(); if ` |
| 383 | 5 | unvalidated read | `orb-scanner.js:1143` | `try { const f = fs.readdirSync(dir).filter((x) => /^study-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop(); if ` |
| 384 | 5 | silent catch | `orb-scanner.js:1209` | `const foSyms = () => { try { const s = require('./nse-sources').foSymbols(); if (s.length) return s; } catch (` |
| 385 | 5 | unvalidated read | `orb-scanner.js:1209` | `const foSyms = () => { try { const s = require('./nse-sources').foSymbols(); if (s.length) return s; } catch (` |
| 386 | 5 | silent catch | `orb-scanner.js:1226` | `if (!deps.noTimer) setInterval(() => { try { HL.check(); } catch (_) {} }, 60e3);` |
| 387 | 5 | unvalidated read | `origin-feeds.js:100` | `function watch() { try { return { ...DEFAULT_WATCH, ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')) }; } catch` |
| 388 | 5 | silent catch | `origin-feeds.js:104` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 389 | 5 | silent catch | `origin-feeds.js:104` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 390 | 5 | silent catch | `origin-feeds.js:150` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 391 | 5 | silent catch | `origin-feeds.js:150` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 392 | 5 | silent catch | `pine-converter.js:133` | `try { detail = (await res.json())?.error?.message \|\| ''; } catch (_) {}` |
| 393 | 5 | unvalidated read | `reels.js:133` | `try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return new Set((j.holidays \|\| []).map((h) => (typ` |
| 394 | 5 | unvalidated read | `reels.js:204` | `try { const obj = JSON.parse(fs.readFileSync(abs, 'utf8')); this._json.set(abs, { key, obj }); return obj; }` |
| 395 | 5 | unvalidated read | `reversal-engine.js:232` | `try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { rows = []; }` |
| 396 | 5 | unvalidated read | `reversal-engine.js:610` | `let d; try { d = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()); } catch (_) { continue; }` |
| 397 | 5 | unvalidated read | `reversal-engine.js:623` | `const rows = JSON.parse(fs.readFileSync(f, 'utf8'));` |
| 398 | 5 | silent catch | `reversal-engine.js:704` | `for (const dir of STOCK_DIRS) { try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.json.gz')) names.a` |
| 399 | 5 | silent catch | `reversal-engine.js:767` | `try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l) { try { seen.add(JSON.parse(l).id); } cat` |
| 400 | 5 | silent catch | `reversal-engine.js:767` | `try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l) { try { seen.add(JSON.parse(l).id); } cat` |
| 401 | 5 | unvalidated read | `reversal-engine.js:780` | `try { bt = JSON.parse(fs.readFileSync(opts.resultFile \|\| RESULT_FILE, 'utf8')); } catch (e) { btWhy = 'no ba` |
| 402 | 5 | silent catch | `reversal-engine.js:784` | `for (const f of files) for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) { if (!l) conti` |
| 403 | 5 | silent catch | `scanner-health.js:30` | `let F = null; try { const f = require('./dhan-tick-feed').peek(); F = f ? f.status() : null; } catch (_) {}` |
| 404 | 5 | raw write | `signal-health.js:119` | `else fs.writeFileSync(path, JSON.stringify(payload, null, 2));   // injected fake: no atomicity to give` |
| 405 | 5 | unvalidated read | `signal-health.js:151` | `try { raw = JSON.parse(fs.readFileSync(path, 'utf8')); } catch (_) { raw = null; }` |
| 406 | 5 | unvalidated read | `stock-hl.js:56` | `try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return new Set((j.holidays \|\| []).map((h) => h.da` |
| 407 | 5 | silent catch | `strangle-engine.js:299` | `} catch (_) { /* logging must never break a trade close */ }` |
| 408 | 5 | silent catch | `strangle-engine.js:389` | `if (this.onTrade) try { this.onTrade('SELL_OPEN', { ...entry }); } catch (_) {}` |
| 409 | 5 | silent catch | `strangle-engine.js:420` | `suggestion: '${tested} side tested — roll the untested ${untested.toUpperCase()} closer to re-center delta & a` |
| 410 | 5 | silent catch | `strangle-engine.js:474` | `try { this._ftLogger.logTrade(tradeWithDate); } catch (_) {}` |
| 411 | 5 | silent catch | `strangle-engine.js:477` | `if (this.onTrade) try { this.onTrade('SELL_CLOSE', { ...closed }); } catch (_) {}` |
| 412 | 5 | silent catch | `two-side.js:89` | `try { ban = await sources.banList(); } catch (_) {}` |
| 413 | 5 | silent catch | `two-side.js:90` | `try { dealsAll = await sources.deals(); } catch (_) {}` |
| 414 | 5 | silent catch | `two-side.js:91` | `try { research = await sources.research(); } catch (_) {}` |
| 415 | 5 | silent catch | `upstox-tick-feed.js:138` | `} catch (_) {}` |
| 416 | 5 | silent catch | `upstox-tick-feed.js:143` | `} catch (_) {}` |
| 417 | 5 | silent catch | `upstox-tick-feed.js:241` | `for (const c of this.conns) if (c) { clearTimeout(c.retryTimer); c.retryTimer = null; c.closing = true; if (c.` |
| 418 | 5 | silent catch | `upstox-tick-feed.js:259` | `const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (_) {}` |
| 419 | 5 | silent catch | `upstox-tick-feed.js:296` | `const ping = setInterval(() => { if (c.ws !== ws \|\| !c.open) { clearInterval(ping); return; } try { ws.ping(` |
| 420 | 5 | silent catch | `writing-flow.js:343` | `if (X.src === 'INDEX') { try { const s = require('./instrument-registry').step(X.sym); if (s > 0) return s; } ` |
| 421 | 5 | silent catch | `writing-flow.js:661` | `let files = []; try { files = fs.readdirSync(this.dir).filter((f) => /^outcomes-\d{4}-\d{2}-\d{2}\.jsonl$/.tes` |
| 422 | 5 | silent catch | `writing-flow.js:680` | `try { const dc = require('./dhan-contracts'); const r = dc.contracts(sym, { today: expiry \|\| undefined }).fi` |
| 423 | 5 | silent catch | `writing-flow.js:681` | `try { const v = require('./nse-sources').lotOf(sym); if (v > 0) return v; } catch (_) {}` |
| 424 | 5 | silent catch | `writing-flow.js:686` | `const out = []; for (const l of txt.split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch (_` |
| 425 | 5 | silent catch | `writing-flow.js:699` | `} catch (_) { /* option-config missing or a key not in its schema: loadConfig() falls back to the spec default` |
| 426 | 5 (ctx) | silent catch | `server.js:1051` | `} catch (_) { /* use cached */ }` |
| 427 | 5 (ctx) | silent catch | `server.js:1063` | `} catch (_) { /* use cached */ }` |
| 428 | 5 (ctx) | silent catch | `server.js:3295` | `} catch (_) { /* never crash on monitor */ }` |
| 429 | 5 (ctx) | silent catch | `server.js:5557` | `} catch (_) {}` |
| 430 | 5 (ctx) | silent catch | `server.js:5590` | `} catch (_) {}` |
| 431 | 5 (ctx) | silent catch | `server.js:5893` | `} catch (_) { /* try previous day */ }` |
| 432 | 5 (ctx) | silent catch | `server.js:7097` | `let cndl = null; try { cndl = await _orbCandlesForDate(inst, ds); } catch (_) {}` |
| 433 | 5 (ctx) | silent catch | `server.js:7152` | `let cndl = null; try { cndl = await _orbCandlesForDate(inst, ds); } catch (_) {}` |
| 434 | 5 (ctx) | silent catch | `server.js:7667` | `} catch (_) {}` |
| 435 | 5 (ctx) | silent catch | `server.js:7901` | `} catch (_) { /* context is best-effort; a missing anchor yields UNKNOWN, never a pass */ }` |
| 436 | 5 (ctx) | silent catch | `server.js:7937` | `if (!spot) { try { spot = await meta.priceGetter(); } catch (_) {} }` |
| 437 | 5 (ctx) | silent catch | `server.js:10738` | `try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey']); } catch (_) {}` |
| 438 | 5 (ctx) | silent catch | `server.js:12407` | `} catch (_) { /* file missing → skip */ }` |
| 439 | 5 (ctx) | silent catch | `server.js:12488` | `} catch (_) {}` |
| 440 | 5 (ctx) | silent catch | `server.js:14032` | `try { const exp = (gammaBlastEngine.status().detect \|\| {})[inst]?.expiry; if (exp) dte = Math.max(0.5, (Date` |
| 441 | 5 (ctx) | silent catch | `server.js:15078` | `try { prev = fs2.readFileSync(file, 'utf8'); } catch (_) {}` |
| 442 | 5 (ctx) | raw write | `server.js:15086` | `fs2.writeFileSync(file, b.body);` |
