# PERF-DEBT — every raw write, unvalidated read and silent catch in the runtime code

Generated 2026-10-11 by `node tools/perf-debt-report.js` from `test/perf-scan.js` — the same scope and patterns as
`test/perf-budget.test.js`, so these numbers ARE the test's numbers. Do not edit by hand: fix a batch, lower
`test/perf-debt-baseline.json` (lower only), re-run the generator, commit the three together.

Scope: `server.js` + every file its static require graph reaches (tools/ scripts/ test/ deprecated/ vendor/ excluded) + `public/js/**`.

## Totals (Measured)

| kind | count now | baseline (ratchet) | hard limit (target) |
|---|---|---|---|
| raw write | **63** | 63 | 10 |
| unvalidated read | **112** | 112 | 13 |
| silent catch | **371** | 371 | 112 |
| all | **546** | | |

## By risk tier

| tier | what | raw write | unvalidated read | silent catch | total | of which server.js |
|---|---|---|---|---|---|---|
| 1 | order path | 0 | 0 | 9 | 9 | 1 |
| 2 | risk engine | 0 | 2 | 7 | 9 | 8 |
| 3 | alerts | 0 | 8 | 19 | 27 | 4 |
| 4 | data writers | 12 | 21 | 59 | 92 | 48 |
| 5 | everything else | 51 | 81 | 277 | 409 | 17 |

Tier of a file = its name. `server.js` holds every tier, so each server.js site is tiered by the code around it (the hit line and
the 40 lines above, nearest marker wins) — marked **(ctx)**: an Estimate, re-check it when the batch is opened.
Tier 1-2 files in scope with NO site (Verified, same scan): `broker-connector.js`, `connector-select.js`, `execution-config.js`, `flatten.js`, `limit-order-engine.js`, `live-permission.js`, `live-supervisor-wiring.js`, `live-supervisor.js`, `margin-calculator.js`, `margin-monitor.js`, `margin-optimiser.js`, `order-breaker.js`, `place-guarded.js`, `positions-book.js`, `risk-config.js`, `risk-guard.js`, `risk-manager.js`, `risk-state.js`, `stop-loss.js`, `upstox-connector.js`.

## Fix plan

- **22 batches of ~25**, one per evening **after 16:00 IST** (market closed; no restart needed to fix code, the restart
  rule in WORKLOCK.md still applies). Order: tier, then file (a file is fixed and tested as one unit), then line.
- Tiers 1-3 hold **45** sites, so all of them are in batches 1 and 2.
- Per batch: fix → `node test/perf-budget.test.js` (it FAILS until the baseline is lowered to the new counts: that is the click of the
  ratchet) → lower `test/perf-debt-baseline.json` → `npm test` → regenerate this file → **one local commit** (never push).
- Fix per kind: raw write → safe-write writeFileAtomicSync / writeJsonSync (tmp + fsync + rename); unvalidated read → readJsonSync (or read → try JSON.parse, ENOENT vs corrupt told apart, fail closed); silent catch → name the failure: count + log it (server.js _noteCatch pattern), or rethrow; keep the fallback.
  A comment inside an empty catch does not count as a fix: the scan strips comments.
- `server.js`: S1's file (WORKLOCK: "catch/timer cleanup"). The July rule called it protected; the owner approving a batch list
  that contains server.js lines is the approval package. Backup first, as for every file.
- `public/js/*` sites (33, 5 of them in batches 1-2) are S2's files (WORKLOCK): S1 hands them to S2 in the WORKLOCK queue and does not edit them;
  the batch's baseline is lowered only by what was actually fixed.

### Batch 1 (25 sites) — `afternoon-engine.js` ×2, `amibroker-bridge.js` ×1, `dhan-connector.js` ×4, `execution-engine.js` ×1, `server.js` ×9, `event-risk-filter.js` ×1, `alerts-engine.js` ×7

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 1 | 1 | silent catch | `afternoon-engine.js:683` | `try { this.onTradeEvent('ENTRY', pos); } catch (_) {}` |
| 2 | 1 | silent catch | `afternoon-engine.js:917` | `try { this.onTradeEvent('EXIT', closed); } catch (_) {}` |
| 3 | 1 | silent catch | `amibroker-bridge.js:161` | `} catch (_) {` |
| 4 | 1 | silent catch | `dhan-connector.js:128` | `let json = null; try { json = JSON.parse(text); } catch (_) { /* surfaced by the caller */ }` |
| 5 | 1 | silent catch | `dhan-connector.js:148` | `let json = null; try { json = JSON.parse(text); } catch (_) { /* surfaced below */ }` |
| 6 | 1 | silent catch | `dhan-connector.js:218` | `let q = 0; try { q = rate.stats().data.queued \|\| 0; } catch (_) {}` |
| 7 | 1 | silent catch | `dhan-connector.js:596` | `} else if (upFeed) { try { upFeed.want(seg, ids); } catch (_) {} }` |
| 8 | 1 | silent catch | `execution-engine.js:484` | `} catch (_) { /* trend gate must never crash entries */ }` |
| 9 | 1 (ctx) | silent catch | `server.js:4328` | `} catch (_) {}` |
| 10 | 2 | unvalidated read | `event-risk-filter.js:152` | `try { j = JSON.parse(fs.readFileSync(path, 'utf8')); }   // injected fake: no .bak to recover from` |
| 11 | 2 (ctx) | silent catch | `server.js:7466` | `try { isExpiry = !!(gammaBlastEngine.status().detect \|\| {})[inst]?.isExpiryToday; } catch (_) {}` |
| 12 | 2 (ctx) | silent catch | `server.js:7486` | `} catch (_) {}` |
| 13 | 2 (ctx) | silent catch | `server.js:11083` | `} catch (_) {}` |
| 14 | 2 (ctx) | silent catch | `server.js:11087` | `} catch (_) {}` |
| 15 | 2 (ctx) | silent catch | `server.js:11090` | `let eventRisk = 0; try { eventRisk = Number((await eventEngine.eventRiskScore(5)).score) \|\| 0; } catch (_) {` |
| 16 | 2 (ctx) | silent catch | `server.js:11157` | `try { vrpMonitor.load(JSON.parse(_sigFs.readFileSync(_VRP_PATH, 'utf8'))); } catch (_) {}` |
| 17 | 2 (ctx) | unvalidated read | `server.js:11157` | `try { vrpMonitor.load(JSON.parse(_sigFs.readFileSync(_VRP_PATH, 'utf8'))); } catch (_) {}` |
| 18 | 2 (ctx) | silent catch | `server.js:11231` | `} catch (e) { /* skip this inst this tick */ }` |
| 19 | 3 | unvalidated read | `alerts-engine.js:521` | `const raw = JSON.parse(fs.readFileSync(this.configFile, 'utf8'));` |
| 20 | 3 | silent catch | `alerts-engine.js:649` | `try { if (fs.existsSync(path.join(this.dir, 'summary-${day}.json'))) this.done.summary = true; } catch (_) {}` |
| 21 | 3 | silent catch | `alerts-engine.js:744` | `if (!this.deps.probTable) { try { const t = JSON.parse(fs.readFileSync(f, 'utf8')); if (t && t.cells) this.tab` |
| 22 | 3 | unvalidated read | `alerts-engine.js:744` | `if (!this.deps.probTable) { try { const t = JSON.parse(fs.readFileSync(f, 'utf8')); if (t && t.cells) this.tab` |
| 23 | 3 | unvalidated read | `alerts-engine.js:751` | `ch.on('exit', (code) => { this._building = false; this._tableNote = code === 0 ? null : 'table build exited ${` |
| 24 | 3 | unvalidated read | `alerts-engine.js:806` | `let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { this._in('indexMinutes', false, { error` |
| 25 | 3 | unvalidated read | `alerts-engine.js:900` | `let a; try { a = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { continue; }` |

### Batch 2 (25 sites) — `alerts-engine.js` ×7, `alerts-engine.mount.js` ×3, `alerts-prob.js` ×1, `public/js/gb2-alert.js` ×4, `public/js/notify.js` ×1, `server.js` ×4, `blast-watch.js` ×5

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 26 | 3 | silent catch | `alerts-engine.js:921` | `let reg = null; try { reg = require('./instrument-registry'); } catch (_) {}` |
| 27 | 3 | silent catch | `alerts-engine.js:926` | `let exp = null; try { exp = prob.indexExpiry(inst, ctx.day, cal); } catch (_) {}` |
| 28 | 3 | silent catch | `alerts-engine.js:1320` | `let reg = null; try { reg = require('./instrument-registry'); } catch (_) {}` |
| 29 | 3 | silent catch | `alerts-engine.js:1534` | `let fo = null; try { fo = new Set((this.deps.foSymbols \|\| (() => require('./nse-sources').foSymbols()))()); ` |
| 30 | 3 | unvalidated read | `alerts-engine.js:1537` | `let rows = []; try { rows = JSON.parse(fs.readFileSync(this.dirs.boardMeetings, 'utf8')); this._in('boardMeeti` |
| 31 | 3 | silent catch | `alerts-engine.js:1555` | `try { const wl = JSON.parse(fs.readFileSync(path.join(__dirname, 'config', 'ema-cross-watchlist.json'), 'utf8'` |
| 32 | 3 | unvalidated read | `alerts-engine.js:1555` | `try { const wl = JSON.parse(fs.readFileSync(path.join(__dirname, 'config', 'ema-cross-watchlist.json'), 'utf8'` |
| 33 | 3 | silent catch | `alerts-engine.mount.js:48` | `const off = E.subscribe((a) => { if (!withMuted && isOwnerMuted(a)) return; try { res.write('data: ${JSON.stri` |
| 34 | 3 | silent catch | `alerts-engine.mount.js:49` | `const hb = setInterval(() => { try { res.write(': hb ${Date.now()}\n\n'); } catch (_) {} }, 25000);` |
| 35 | 3 | silent catch | `alerts-engine.mount.js:78` | `let saved = null; try { saved = JSON.parse(require('fs').readFileSync(require('path').join(E.dir, 'summary-${d` |
| 36 | 3 | unvalidated read | `alerts-prob.js:128` | `let j; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return skip(acc, 'unreadable index f` |
| 37 | 3 | silent catch | `public/js/gb2-alert.js:12` | `function set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }` |
| 38 | 3 | silent catch | `public/js/gb2-alert.js:25` | `} catch (_) {}` |
| 39 | 3 | silent catch | `public/js/gb2-alert.js:44` | `try { if ('Notification' in window && Notification.permission === 'granted') new Notification('⚡ ' + n + ' ' +` |
| 40 | 3 | silent catch | `public/js/gb2-alert.js:54` | `try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();` |
| 41 | 3 | silent catch | `public/js/notify.js:125` | `try { new Notification((x.symbols \|\| []).join(', ') + '  ' + x.score + '/10 ' + x.sign + ' ' + x.side, { bod` |
| 42 | 3 (ctx) | silent catch | `server.js:96` | `try { fsCrash.appendFileSync(crashLog, '[${ts}] ${kind}\n${msg}\n\n'); } catch {}` |
| 43 | 3 (ctx) | silent catch | `server.js:6719` | `} catch (_) {}` |
| 44 | 3 (ctx) | silent catch | `server.js:6736` | `try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } } catch (_) {}` |
| 45 | 3 (ctx) | silent catch | `server.js:6789` | `let atm = 0, step = 50; try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } ` |
| 46 | 4 | unvalidated read | `blast-watch.js:118` | `const expiryOf = () => { const it = items().find((x) => x.kind !== 'STOCK' && x.expiry); if (it) return it.exp` |
| 47 | 4 | unvalidated read | `blast-watch.js:125` | `const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));` |
| 48 | 4 | silent catch | `blast-watch.js:140` | `function send(text, key) { if (!notify \|\| S.alerted.has(key)) return false; S.alerted.add(key); try { notify` |
| 49 | 4 | raw write | `blast-watch.js:181` | `fs.mkdirSync(dayDir, { recursive: true }); fs.writeFileSync(path.join(dayDir, '${day}.json'), JSON.stringify(o` |
| 50 | 4 | unvalidated read | `blast-watch.js:188` | `let j; try { j = JSON.parse(fs.readFileSync(path.join(dayDir, '${d}.json'), 'utf8')); } catch (_) { continue; ` |

### Later batches

| batch | tiers | files |
|---|---|---|
| 3 | 4 | `blast-watch.js` ×1, `daily-candles.js` ×6, `dhan-history.js` ×2, `ema-scanner/candles.js` ×3, `ema-x-store.js` ×5, `forward-test-logger.js` ×1, `iv-snapshot.js` ×2, `opt-candles-archive.js` ×5 |
| 4 | 4 | `redis-store.js` ×1, `safe-write.js` ×6, `stock-news-store.js` ×2, `upstox-candles.js` ×5, `server.js` ×11 |
| 5 | 4 | `server.js` ×25 |
| 6 | 4, 5 | `server.js` ×12, `agents-engine.js` ×2, `ami-feed.js` ×4, `ami-signals.js` ×7 |
| 7 | 5 | `auth.js` ×1, `autochart.js` ×1, `blast-ladder.js` ×9, `bounce-engine.js` ×2, `bt-big-multiplier.js` ×4, `bt-board-meetings-history.js` ×5, `bt-buylow-trail.js` ×1, `bt-gex-vs-vix.js` ×2 |
| 8 | 5 | `bt-gex-vs-vix.js` ×1, `bt-paper-audit.js` ×1, `bt-signal-accuracy.js` ×2, `bt-validate.js` ×1, `btst.js` ×7, `buylow-engine.js` ×2, `buzz-lane.js` ×5, `buzz-lane.mount.js` ×1, `consolidate-ami-signals.js` ×1, `data-panel.js` ×3, `dhan-auth.js` ×1 |
| 9 | 5 | `dhan-auth.js` ×3, `dhan-chain.js` ×1, `dhan-contracts.js` ×1, `dhan-rate.js` ×1, `dhan-tick-feed.js` ×2, `ema-cross.js` ×17 |
| 10 | 5 | `ema-cross.js` ×8, `ema-scanner/config.js` ×1, `ema-scanner/index.js` ×13, `ema-scanner/ivoi.js` ×3 |
| 11 | 5 | `ema-scanner/ivoi.js` ×2, `ema-scanner/upstox-history.js` ×5, `ema-x.js` ×14, `event-engine.js` ×4 |
| 12 | 5 | `expiry-roll.js` ×10, `fast-news.js` ×8, `fivepaisa.js` ×7 |
| 13 | 5 | `fivepaisa.js` ×8, `fno-2x.js` ×3, `fo-watch.js` ×1, `fraud-radar.js` ×2, `gamma-blast-engine.js` ×2, `gamma-blast-v2.js` ×8, `global-market.js` ×1 |
| 14 | 5 | `iv-oi-ema.js` ×3, `iv-oi-ema.mount.js` ×3, `market-calendar.js` ×3, `master-task.js` ×2, `move-watch.js` ×1, `news-details.js` ×1, `news-diagram.js` ×12 |
| 15 | 5 | `news-diagram.js` ×1, `news-diagram.mount.js` ×9, `news-engine.js` ×2, `news-panel.js` ×7, `news-speed.js` ×6 |
| 16 | 5 | `news-speed.js` ×2, `nse-sources.js` ×4, `oi-mismatch.js` ×9, `oi-panel.js` ×10 |
| 17 | 5 | `oi-panel.js` ×5, `opt-watch.js` ×3, `option-atl.js` ×4, `option-config.js` ×1, `option-orb.js` ×9, `option-strategy.js` ×3 |
| 18 | 5 | `option-strategy.js` ×10, `option-watchlist.js` ×2, `orb-scanner.js` ×13 |
| 19 | 5 | `orb-scanner.js` ×12, `origin-feeds.js` ×5, `pine-converter.js` ×1, `public/js/agchart.js` ×3, `public/js/export.js` ×2, `public/js/iv-oi-ema-view.js` ×2 |
| 20 | 5 | `public/js/iv-oi-ema-view.js` ×4, `public/js/links.js` ×1, `public/js/market-day.js` ×2, `public/js/rail.js` ×1, `public/js/table-sort.js` ×1, `public/js/theme.js` ×1, `public/js/ticker.js` ×1, `public/js/ui-chart.js` ×8, `public/js/ui-help.js` ×1, `public/js/ui-kit.js` ×1, `reels.js` ×2, `reversal-engine.js` ×2 |
| 21 | 5 | `reversal-engine.js` ×6, `scanner-health.js` ×1, `signal-health.js` ×2, `stock-hl.js` ×1, `strangle-engine.js` ×5, `two-side.js` ×3, `upstox-tick-feed.js` ×5, `writing-flow.js` ×2 |
| 22 | 5 | `writing-flow.js` ×4, `server.js` ×17 |

## Every site

### Tier 1 — order path (9)

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 1 | 1 | silent catch | `afternoon-engine.js:683` | `try { this.onTradeEvent('ENTRY', pos); } catch (_) {}` |
| 2 | 1 | silent catch | `afternoon-engine.js:917` | `try { this.onTradeEvent('EXIT', closed); } catch (_) {}` |
| 3 | 1 | silent catch | `amibroker-bridge.js:161` | `} catch (_) {` |
| 4 | 1 | silent catch | `dhan-connector.js:128` | `let json = null; try { json = JSON.parse(text); } catch (_) { /* surfaced by the caller */ }` |
| 5 | 1 | silent catch | `dhan-connector.js:148` | `let json = null; try { json = JSON.parse(text); } catch (_) { /* surfaced below */ }` |
| 6 | 1 | silent catch | `dhan-connector.js:218` | `let q = 0; try { q = rate.stats().data.queued \|\| 0; } catch (_) {}` |
| 7 | 1 | silent catch | `dhan-connector.js:596` | `} else if (upFeed) { try { upFeed.want(seg, ids); } catch (_) {} }` |
| 8 | 1 | silent catch | `execution-engine.js:484` | `} catch (_) { /* trend gate must never crash entries */ }` |
| 9 | 1 (ctx) | silent catch | `server.js:4328` | `} catch (_) {}` |

### Tier 2 — risk engine (9)

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 10 | 2 | unvalidated read | `event-risk-filter.js:152` | `try { j = JSON.parse(fs.readFileSync(path, 'utf8')); }   // injected fake: no .bak to recover from` |
| 11 | 2 (ctx) | silent catch | `server.js:7466` | `try { isExpiry = !!(gammaBlastEngine.status().detect \|\| {})[inst]?.isExpiryToday; } catch (_) {}` |
| 12 | 2 (ctx) | silent catch | `server.js:7486` | `} catch (_) {}` |
| 13 | 2 (ctx) | silent catch | `server.js:11083` | `} catch (_) {}` |
| 14 | 2 (ctx) | silent catch | `server.js:11087` | `} catch (_) {}` |
| 15 | 2 (ctx) | silent catch | `server.js:11090` | `let eventRisk = 0; try { eventRisk = Number((await eventEngine.eventRiskScore(5)).score) \|\| 0; } catch (_) {` |
| 16 | 2 (ctx) | silent catch | `server.js:11157` | `try { vrpMonitor.load(JSON.parse(_sigFs.readFileSync(_VRP_PATH, 'utf8'))); } catch (_) {}` |
| 17 | 2 (ctx) | unvalidated read | `server.js:11157` | `try { vrpMonitor.load(JSON.parse(_sigFs.readFileSync(_VRP_PATH, 'utf8'))); } catch (_) {}` |
| 18 | 2 (ctx) | silent catch | `server.js:11231` | `} catch (e) { /* skip this inst this tick */ }` |

### Tier 3 — alerts (27)

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 19 | 3 | unvalidated read | `alerts-engine.js:521` | `const raw = JSON.parse(fs.readFileSync(this.configFile, 'utf8'));` |
| 20 | 3 | silent catch | `alerts-engine.js:649` | `try { if (fs.existsSync(path.join(this.dir, 'summary-${day}.json'))) this.done.summary = true; } catch (_) {}` |
| 21 | 3 | silent catch | `alerts-engine.js:744` | `if (!this.deps.probTable) { try { const t = JSON.parse(fs.readFileSync(f, 'utf8')); if (t && t.cells) this.tab` |
| 22 | 3 | unvalidated read | `alerts-engine.js:744` | `if (!this.deps.probTable) { try { const t = JSON.parse(fs.readFileSync(f, 'utf8')); if (t && t.cells) this.tab` |
| 23 | 3 | unvalidated read | `alerts-engine.js:751` | `ch.on('exit', (code) => { this._building = false; this._tableNote = code === 0 ? null : 'table build exited ${` |
| 24 | 3 | unvalidated read | `alerts-engine.js:806` | `let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { this._in('indexMinutes', false, { error` |
| 25 | 3 | unvalidated read | `alerts-engine.js:900` | `let a; try { a = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { continue; }` |
| 26 | 3 | silent catch | `alerts-engine.js:921` | `let reg = null; try { reg = require('./instrument-registry'); } catch (_) {}` |
| 27 | 3 | silent catch | `alerts-engine.js:926` | `let exp = null; try { exp = prob.indexExpiry(inst, ctx.day, cal); } catch (_) {}` |
| 28 | 3 | silent catch | `alerts-engine.js:1320` | `let reg = null; try { reg = require('./instrument-registry'); } catch (_) {}` |
| 29 | 3 | silent catch | `alerts-engine.js:1534` | `let fo = null; try { fo = new Set((this.deps.foSymbols \|\| (() => require('./nse-sources').foSymbols()))()); ` |
| 30 | 3 | unvalidated read | `alerts-engine.js:1537` | `let rows = []; try { rows = JSON.parse(fs.readFileSync(this.dirs.boardMeetings, 'utf8')); this._in('boardMeeti` |
| 31 | 3 | silent catch | `alerts-engine.js:1555` | `try { const wl = JSON.parse(fs.readFileSync(path.join(__dirname, 'config', 'ema-cross-watchlist.json'), 'utf8'` |
| 32 | 3 | unvalidated read | `alerts-engine.js:1555` | `try { const wl = JSON.parse(fs.readFileSync(path.join(__dirname, 'config', 'ema-cross-watchlist.json'), 'utf8'` |
| 33 | 3 | silent catch | `alerts-engine.mount.js:48` | `const off = E.subscribe((a) => { if (!withMuted && isOwnerMuted(a)) return; try { res.write('data: ${JSON.stri` |
| 34 | 3 | silent catch | `alerts-engine.mount.js:49` | `const hb = setInterval(() => { try { res.write(': hb ${Date.now()}\n\n'); } catch (_) {} }, 25000);` |
| 35 | 3 | silent catch | `alerts-engine.mount.js:78` | `let saved = null; try { saved = JSON.parse(require('fs').readFileSync(require('path').join(E.dir, 'summary-${d` |
| 36 | 3 | unvalidated read | `alerts-prob.js:128` | `let j; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return skip(acc, 'unreadable index f` |
| 37 | 3 | silent catch | `public/js/gb2-alert.js:12` | `function set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }` |
| 38 | 3 | silent catch | `public/js/gb2-alert.js:25` | `} catch (_) {}` |
| 39 | 3 | silent catch | `public/js/gb2-alert.js:44` | `try { if ('Notification' in window && Notification.permission === 'granted') new Notification('⚡ ' + n + ' ' +` |
| 40 | 3 | silent catch | `public/js/gb2-alert.js:54` | `try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();` |
| 41 | 3 | silent catch | `public/js/notify.js:125` | `try { new Notification((x.symbols \|\| []).join(', ') + '  ' + x.score + '/10 ' + x.sign + ' ' + x.side, { bod` |
| 42 | 3 (ctx) | silent catch | `server.js:96` | `try { fsCrash.appendFileSync(crashLog, '[${ts}] ${kind}\n${msg}\n\n'); } catch {}` |
| 43 | 3 (ctx) | silent catch | `server.js:6719` | `} catch (_) {}` |
| 44 | 3 (ctx) | silent catch | `server.js:6736` | `try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } } catch (_) {}` |
| 45 | 3 (ctx) | silent catch | `server.js:6789` | `let atm = 0, step = 50; try { const a = await _psFetchAnalytics(inst); if (a) { atm = a.atm; step = a.step; } ` |

### Tier 4 — data writers (92)

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 46 | 4 | unvalidated read | `blast-watch.js:118` | `const expiryOf = () => { const it = items().find((x) => x.kind !== 'STOCK' && x.expiry); if (it) return it.exp` |
| 47 | 4 | unvalidated read | `blast-watch.js:125` | `const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));` |
| 48 | 4 | silent catch | `blast-watch.js:140` | `function send(text, key) { if (!notify \|\| S.alerted.has(key)) return false; S.alerted.add(key); try { notify` |
| 49 | 4 | raw write | `blast-watch.js:181` | `fs.mkdirSync(dayDir, { recursive: true }); fs.writeFileSync(path.join(dayDir, '${day}.json'), JSON.stringify(o` |
| 50 | 4 | unvalidated read | `blast-watch.js:188` | `let j; try { j = JSON.parse(fs.readFileSync(path.join(dayDir, '${d}.json'), 'utf8')); } catch (_) { continue; ` |
| 51 | 4 | silent catch | `blast-watch.js:209` | `if (!deps.noTimer) { const go = () => { try { B.tick(); } catch (_) {} }; setTimeout(() => { go(); setInterval` |
| 52 | 4 | unvalidated read | `daily-candles.js:140` | `let a = []; try { a = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return out; }` |
| 53 | 4 | unvalidated read | `daily-candles.js:148` | `let a = []; try { a = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return out; }` |
| 54 | 4 | silent catch | `daily-candles.js:167` | `let C = null; try { C = JSON.parse(fs.readFileSync(cf, 'utf8')); } catch (_) {}` |
| 55 | 4 | unvalidated read | `daily-candles.js:167` | `let C = null; try { C = JSON.parse(fs.readFileSync(cf, 'utf8')); } catch (_) {}` |
| 56 | 4 | silent catch | `daily-candles.js:199` | `let C = null; try { C = JSON.parse(fs.readFileSync(this._dhanFile(sym), 'utf8')); } catch (_) {}` |
| 57 | 4 | unvalidated read | `daily-candles.js:199` | `let C = null; try { C = JSON.parse(fs.readFileSync(this._dhanFile(sym), 'utf8')); } catch (_) {}` |
| 58 | 4 | unvalidated read | `dhan-history.js:113` | `try { this._map = JSON.parse(fs.readFileSync(MAP_FILE(), 'utf8')).map \|\| {}; }` |
| 59 | 4 | silent catch | `dhan-history.js:215` | `try { json = JSON.parse(text); } catch (_) { /* reported below with the status */ }` |
| 60 | 4 | silent catch | `ema-scanner/candles.js:235` | `if (this.onLate) { try { this.onLate({ kind: 'REST_REVISION', minute: b.t, old: old ? { o: old.o, h: old.h, l:` |
| 61 | 4 | silent catch | `ema-scanner/candles.js:308` | `if (this.onLate) { try { this.onLate({ kind: 'OUT_OF_ORDER_TICK', minute: t, ts: t0, lastTs: this._lastTickTs,` |
| 62 | 4 | silent catch | `ema-scanner/candles.js:314` | `if (this.onLate) { try { this.onLate({ kind: 'TICK_ON_FROZEN_MINUTE', minute: t, ts: t0, ltp: price }); } catc` |
| 63 | 4 | silent catch | `ema-x-store.js:44` | `try { this.db.exec('PRAGMA journal_mode = WAL'); } catch (_) {}` |
| 64 | 4 | silent catch | `ema-x-store.js:47` | `for (const [t, col] of [['signals', 'ema100 REAL'], ['ema_values', 'ema100 REAL'], ['signals', 'outcome TEXT']` |
| 65 | 4 | silent catch | `ema-x-store.js:66` | `catch (e) { try { this.db.exec('ROLLBACK'); } catch (_) {} throw e; }` |
| 66 | 4 | silent catch | `ema-x-store.js:158` | `try { if (this.kind === 'sqlite') this.db.prepare('INSERT INTO system_logs (at, level, what, detail) VALUES (?` |
| 67 | 4 | silent catch | `ema-x-store.js:164` | `close() { try { if (this.db) this.db.close(); } catch (_) {} }` |
| 68 | 4 | silent catch | `forward-test-logger.js:37` | `try { fs.mkdirSync(this.dataDir, { recursive: true }); } catch (_) {}` |
| 69 | 4 | silent catch | `iv-snapshot.js:65` | `for (const l of txt.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch (_) { /* to` |
| 70 | 4 | unvalidated read | `iv-snapshot.js:70` | `try { const j = JSON.parse(fs.readFileSync(P.universe(), 'utf8')); return (j.stocks \|\| []).filter((r) => r &` |
| 71 | 4 | unvalidated read | `opt-candles-archive.js:148` | `if (fs.existsSync(live)) return JSON.parse(fs.readFileSync(live, 'utf8'));` |
| 72 | 4 | unvalidated read | `opt-candles-archive.js:150` | `if (fs.existsSync(gz)) return JSON.parse(zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8'));` |
| 73 | 4 | silent catch | `opt-candles-archive.js:157` | `try { for (const f of fs.readdirSync(dir)) if (DATED.test(f)) s.add(f.slice(0, 10)); } catch (_) {}` |
| 74 | 4 | silent catch | `opt-candles-archive.js:158` | `try { for (const m of fs.readdirSync(to)) { if (!/^\d{4}-\d{2}$/.test(m)) continue; for (const f of fs.readdir` |
| 75 | 4 | raw write | `opt-candles-archive.js:170` | `fs.writeFileSync(target, zlib.gunzipSync(fs.readFileSync(path.join(to, day.slice(0, 7), '${day}.json.gz'))));` |
| 76 | 4 | silent catch | `redis-store.js:143` | `} catch (_) {}` |
| 77 | 4 | silent catch | `safe-write.js:89` | `try { fs.unlinkSync(p); } catch (_) { /* already gone */ }` |
| 78 | 4 | silent catch | `safe-write.js:102` | `finally { try { fs.closeSync(fd); } catch (_) {} }` |
| 79 | 4 | silent catch | `safe-write.js:131` | `catch (_) { /* new file */ }` |
| 80 | 4 | silent catch | `safe-write.js:153` | `try { fs.chmodSync(tmp, mode); } catch (_) { /* e.g. Windows: no-op */ }` |
| 81 | 4 | silent catch | `safe-write.js:157` | `if (fd !== undefined) { try { fs.closeSync(fd); } catch (_) {} }` |
| 82 | 4 | silent catch | `safe-write.js:254` | `try { fs.unlinkSync(p); removed.push(p); } catch (_) {}` |
| 83 | 4 | silent catch | `stock-news-store.js:136` | `for (const l of lines) { try { this._seen.delete(JSON.parse(l).id); } catch (_) { /* the line we just built */` |
| 84 | 4 | silent catch | `stock-news-store.js:183` | `for (const d of all) { try { bytes += fs.statSync(this.file(d)).size; } catch (_) { /* a file removed under us` |
| 85 | 4 | silent catch | `upstox-candles.js:88` | `let j = null; try { j = JSON.parse(text); } catch (_) { /* reported below */ }` |
| 86 | 4 | silent catch | `upstox-candles.js:107` | `try { this._master = JSON.parse(fs.readFileSync(file, 'utf8')); this._masterDay = today; this.stats.masterRows` |
| 87 | 4 | unvalidated read | `upstox-candles.js:107` | `try { this._master = JSON.parse(fs.readFileSync(file, 'utf8')); this._masterDay = today; this.stats.masterRows` |
| 88 | 4 | silent catch | `upstox-candles.js:133` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 89 | 4 | raw write | `upstox-candles.js:133` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 90 | 4 (ctx) | raw write | `server.js:943` | `fs.writeFileSync(tmp, JSON.stringify(Object.assign({ savedAt: new Date().toISOString() }, next), null, 2));` |
| 91 | 4 (ctx) | raw write | `server.js:1341` | `fs2.writeFileSync(path2.join(_optHLDir, '${date}.json'), JSON.stringify(out));` |
| 92 | 4 (ctx) | raw write | `server.js:1397` | `fs2.writeFileSync(path2.join(_optCandDir, '${day}.json'), JSON.stringify({ date: day, savedAt: Date.now(), ser` |
| 93 | 4 (ctx) | silent catch | `server.js:1564` | `try { const j = JSON.parse(fs2.readFileSync(path2.join(_optCandDir, f), 'utf8')); if (j.series && j.series[key` |
| 94 | 4 (ctx) | unvalidated read | `server.js:1564` | `try { const j = JSON.parse(fs2.readFileSync(path2.join(_optCandDir, f), 'utf8')); if (j.series && j.series[key` |
| 95 | 4 (ctx) | silent catch | `server.js:1599` | `} catch (_) {}` |
| 96 | 4 (ctx) | silent catch | `server.js:2341` | `} catch (_) { /* fall through */ }` |
| 97 | 4 (ctx) | silent catch | `server.js:2356` | `} catch (_) { /* use cached */ }` |
| 98 | 4 (ctx) | silent catch | `server.js:2373` | `} catch (_) { /* use cached */ }` |
| 99 | 4 (ctx) | raw write | `server.js:2494` | `_persistFs.writeFileSync(_persistPath, JSON.stringify({` |
| 100 | 4 (ctx) | silent catch | `server.js:2499` | `} catch (_) { /* best-effort */ }` |
| 101 | 4 (ctx) | unvalidated read | `server.js:2509` | `const s = JSON.parse(_persistFs.readFileSync(_persistPath, 'utf8'));` |
| 102 | 4 (ctx) | silent catch | `server.js:3415` | `} catch (_) {}` |
| 103 | 4 (ctx) | silent catch | `server.js:4984` | `try { session = getMarketSession(); } catch (_) {}` |
| 104 | 4 (ctx) | unvalidated read | `server.js:5277` | `const data = JSON.parse(fs.readFileSync(CONFIG_OVERRIDE_PATH, 'utf8'));` |
| 105 | 4 (ctx) | silent catch | `server.js:5346` | `try { existing = JSON.parse(fs.readFileSync(CONFIG_OVERRIDE_PATH, 'utf8')); } catch(_) {}` |
| 106 | 4 (ctx) | unvalidated read | `server.js:5346` | `try { existing = JSON.parse(fs.readFileSync(CONFIG_OVERRIDE_PATH, 'utf8')); } catch(_) {}` |
| 107 | 4 (ctx) | raw write | `server.js:5349` | `fs.writeFileSync(CONFIG_OVERRIDE_PATH, JSON.stringify(merged, null, 2));` |
| 108 | 4 (ctx) | silent catch | `server.js:5362` | `} catch (_) {}` |
| 109 | 4 (ctx) | raw write | `server.js:6010` | `_fs2.writeFileSync(_path.resolve('./data/eod-${dayStr}.json'), JSON.stringify(s, null, 2));` |
| 110 | 4 (ctx) | silent catch | `server.js:6053` | `} catch (_) { /* never crash */ }` |
| 111 | 4 (ctx) | unvalidated read | `server.js:6975` | `const trades = JSON.parse(_btFs.readFileSync(_btResultFile, 'utf8')) \|\| [];` |
| 112 | 4 (ctx) | unvalidated read | `server.js:7034` | `const data = JSON.parse(_btFs.readFileSync(_btStratFile, 'utf8')) \|\| {};` |
| 113 | 4 (ctx) | silent catch | `server.js:10881` | `try { S = strangleEngine.status(); } catch (_) {}` |
| 114 | 4 (ctx) | silent catch | `server.js:10882` | `try { G = gammaBlastEngine.status(); } catch (_) {}` |
| 115 | 4 (ctx) | silent catch | `server.js:11138` | `try { for (const o of _signalTracker.outcomes) metaLabel.recordOutcome(_metaCalibrator, o.rawP, o.won); } catc` |
| 116 | 4 (ctx) | silent catch | `server.js:11166` | `try { _sigFs.writeFileSync(_VRP_PATH, JSON.stringify(vrpMonitor.toJSON(), null, 2)); } catch (_) {}` |
| 117 | 4 (ctx) | raw write | `server.js:11166` | `try { _sigFs.writeFileSync(_VRP_PATH, JSON.stringify(vrpMonitor.toJSON(), null, 2)); } catch (_) {}` |
| 118 | 4 (ctx) | silent catch | `server.js:11184` | `try { signalPaperEngine.load(JSON.parse(_sigFs.readFileSync(_SIG_PAPER_PATH, 'utf8'))); } catch (_) {}` |
| 119 | 4 (ctx) | unvalidated read | `server.js:11184` | `try { signalPaperEngine.load(JSON.parse(_sigFs.readFileSync(_SIG_PAPER_PATH, 'utf8'))); } catch (_) {}` |
| 120 | 4 (ctx) | silent catch | `server.js:11186` | `try { if (_strangleCfg && typeof _strangleCfg.SIGNAL_PAPER_ENABLED === 'boolean') signalPaperEngine.enabled = ` |
| 121 | 4 (ctx) | silent catch | `server.js:11187` | `function _persistSignalPaper() { try { _sigFs.writeFileSync(_SIG_PAPER_PATH, JSON.stringify(signalPaperEngine.` |
| 122 | 4 (ctx) | raw write | `server.js:11187` | `function _persistSignalPaper() { try { _sigFs.writeFileSync(_SIG_PAPER_PATH, JSON.stringify(signalPaperEngine.` |
| 123 | 4 (ctx) | silent catch | `server.js:11258` | `try { const exp = (gammaBlastEngine.status().detect \|\| {})[inst]?.expiry; if (exp) dte = Math.max(0.5, (Date` |
| 124 | 4 (ctx) | silent catch | `server.js:11277` | `try { master = await gatherMasterSignal(inst, { track: false }); } catch (_) {}` |
| 125 | 4 (ctx) | silent catch | `server.js:11416` | `try { reg.register((live && live.constructor && live.constructor.name) \|\| 'active', live, { activate: true }` |
| 126 | 4 (ctx) | silent catch | `server.js:11676` | `try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey']); } catch (_) {}` |
| 127 | 4 (ctx) | silent catch | `server.js:11707` | `try { deps.eventRisk = (await eventEngine.eventRiskScore(5)).score; } catch (_) {}` |
| 128 | 4 (ctx) | silent catch | `server.js:11713` | `} catch (_) {}` |
| 129 | 4 (ctx) | silent catch | `server.js:11718` | `try { deps.regimes[inst] = (await _computeRegime(inst)).verdict; } catch (_) {}` |
| 130 | 4 (ctx) | silent catch | `server.js:11721` | `try { const det = gammaBlastEngine.status().detect \|\| {}; for (const i of agentsEngine.instruments) deps.exp` |
| 131 | 4 (ctx) | silent catch | `server.js:11731` | `} catch (_) {}` |
| 132 | 4 (ctx) | silent catch | `server.js:12023` | `} catch (_) {}` |
| 133 | 4 (ctx) | silent catch | `server.js:12399` | `try { availableDates = fs2.readdirSync(_optHLDir).filter(f => f.endsWith('.json')).map(f => f.replace('.json',` |
| 134 | 4 (ctx) | unvalidated read | `server.js:12402` | `const data = JSON.parse(fs2.readFileSync(file, 'utf8'));` |
| 135 | 4 (ctx) | unvalidated read | `server.js:13178` | `const series = JSON.parse(fs2.readFileSync(file, 'utf8')).series \|\| {};` |
| 136 | 4 (ctx) | raw write | `server.js:14465` | `require('fs').writeFileSync(file, b.body);` |
| 137 | 4 (ctx) | silent catch | `server.js:14899` | `} catch (_) {}` |

### Tier 5 — everything else (409)

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 138 | 5 | silent catch | `agents-engine.js:782` | `try { this.onLearn({ inst, decision: pos.side === 'CE' ? 'BUY' : 'SELL', result: pnl > 0 ? 'WIN' : 'LOSS', fac` |
| 139 | 5 | silent catch | `agents-engine.js:880` | `try { split = require('./bt-paper-audit').splitPlausible(raw); } catch (_) { /* audit unavailable → raw, said ` |
| 140 | 5 | silent catch | `ami-feed.js:96` | `try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); for (const L of j.lists \|\| []) for (const s of` |
| 141 | 5 | unvalidated read | `ami-feed.js:96` | `try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); for (const L of j.lists \|\| []) for (const s of` |
| 142 | 5 | silent catch | `ami-feed.js:102` | `try { if (cal && !cal.isTradingDay(d)) return cal.prevTradingDay(d); } catch (_) {}` |
| 143 | 5 | silent catch | `ami-feed.js:162` | `if (notify) { try { notify('AmiBroker + bot agree: ${r.symbol} ${r.side} ${r.score}/10 (${r.sign})\n${a.ami}\n` |
| 144 | 5 | silent catch | `ami-signals.js:74` | `try { mtime = fs.statSync(file).mtimeMs; } catch (_) {}` |
| 145 | 5 | silent catch | `ami-signals.js:76` | `} catch (_) { /* half-written file — try the next one */ }` |
| 146 | 5 | silent catch | `ami-signals.js:279` | `try { fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), deadList.join('\n') + '\n'); wrot` |
| 147 | 5 | raw write | `ami-signals.js:279` | `try { fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), deadList.join('\n') + '\n'); wrot` |
| 148 | 5 | silent catch | `ami-signals.js:291` | `} catch (_) { /* fall through to the pre-v4 method */ }` |
| 149 | 5 | raw write | `ami-signals.js:313` | `fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), dead.join('\n') + '\n');` |
| 150 | 5 | silent catch | `ami-signals.js:315` | `} catch (_) {}` |
| 151 | 5 | silent catch | `auth.js:73` | `} catch (_) {}` |
| 152 | 5 | unvalidated read | `autochart.js:45` | `try { c = JSON.parse(fs.readFileSync(f, 'utf8')); }` |
| 153 | 5 | silent catch | `blast-ladder.js:178` | `const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T` |
| 154 | 5 | silent catch | `blast-ladder.js:196` | `let l = null; try { l = live(sym); } catch (_) {}` |
| 155 | 5 | unvalidated read | `blast-ladder.js:207` | `const j = JSON.parse(fs.readFileSync(path.join(btstDir, f), 'utf8'));` |
| 156 | 5 | silent catch | `blast-ladder.js:210` | `} catch (_) {}` |
| 157 | 5 | unvalidated read | `blast-ladder.js:220` | `let cfg; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (e) { S.lastError = 'watchlist file` |
| 158 | 5 | silent catch | `blast-ladder.js:235` | `let age = null; try { const a = master().age && master().age(); age = a && a.exists ? '${a.hours} h old' : nul` |
| 159 | 5 | silent catch | `blast-ladder.js:252` | `try { writeFileAtomicSync(path.join(logDir, '${target}.json'), JSON.stringify({ at: new Date(t).toISOString(),` |
| 160 | 5 | silent catch | `blast-ladder.js:257` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 161 | 5 | unvalidated read | `blast-ladder.js:257` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 162 | 5 | silent catch | `bounce-engine.js:145` | `if (this.onTrade) try { this.onTrade('BUY', { ...st.pos, key }); } catch (_) {}` |
| 163 | 5 | silent catch | `bounce-engine.js:182` | `if (this.onTrade) try { this.onTrade('SELL', { ...closed, key }); } catch (_) {}` |
| 164 | 5 | raw write | `bt-big-multiplier.js:274` | `if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); unzipFirst(b); fs.writeFileSync(f, b); log('${ymd} o` |
| 165 | 5 | raw write | `bt-big-multiplier.js:274` | `if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); unzipFirst(b); fs.writeFileSync(f, b); log('${ymd} o` |
| 166 | 5 | raw write | `bt-big-multiplier.js:286` | `fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(R, null, 1));` |
| 167 | 5 | unvalidated read | `bt-big-multiplier.js:294` | `try { res.json({ ok: true, ...JSON.parse(fs.readFileSync(file, 'utf8')) }); }` |
| 168 | 5 | raw write | `bt-board-meetings-history.js:213` | `const writeAtomic = (f, s) => { fs.writeFileSync(f + '.tmp', s); fs.renameSync(f + '.tmp', f); };` |
| 169 | 5 | unvalidated read | `bt-board-meetings-history.js:264` | `try { return JSON.parse(fs.readFileSync(cacheFile(ym), 'utf8')); } catch (_) { return null; }` |
| 170 | 5 | silent catch | `bt-board-meetings-history.js:623` | `try { files = fs.readdirSync(STK_DIR).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort(); } catch (_) { /* a` |
| 171 | 5 | silent catch | `bt-board-meetings-history.js:996` | `try { probeRes = JSON.parse(fs.readFileSync(PROBE_OUT, 'utf8')); } catch (_) { /* not probed */ }` |
| 172 | 5 | unvalidated read | `bt-board-meetings-history.js:996` | `try { probeRes = JSON.parse(fs.readFileSync(PROBE_OUT, 'utf8')); } catch (_) { /* not probed */ }` |
| 173 | 5 | unvalidated read | `bt-buylow-trail.js:187` | `try { day = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { continue; }` |
| 174 | 5 | unvalidated read | `bt-gex-vs-vix.js:75` | `try { const j = JSON.parse(fs.readFileSync(path, 'utf8')); return Array.isArray(j) ? j : (Array.isArray(j.rows` |
| 175 | 5 | silent catch | `bt-gex-vs-vix.js:83` | `try { fs.writeFileSync(path, JSON.stringify(rows, null, 2)); } catch (_) {}` |
| 176 | 5 | raw write | `bt-gex-vs-vix.js:83` | `try { fs.writeFileSync(path, JSON.stringify(rows, null, 2)); } catch (_) {}` |
| 177 | 5 | unvalidated read | `bt-paper-audit.js:82` | `const j = JSON.parse(fs.readFileSync(f, 'utf8'));` |
| 178 | 5 | unvalidated read | `bt-signal-accuracy.js:44` | `cache.set(day, fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')).series \|\| {}) : null);` |
| 179 | 5 | unvalidated read | `bt-signal-accuracy.js:81` | `const doc = JSON.parse(fs.readFileSync(OUTCOMES, 'utf8'));` |
| 180 | 5 | raw write | `bt-validate.js:253` | `require('fs').writeFileSync('bt-data/result-validate.json', JSON.stringify({` |
| 181 | 5 | unvalidated read | `btst.js:61` | `function readJson(f, dflt) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return dflt; }` |
| 182 | 5 | silent catch | `btst.js:63` | `try { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.write` |
| 183 | 5 | raw write | `btst.js:63` | `try { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.write` |
| 184 | 5 | silent catch | `btst.js:149` | `try { const D = require('./dhan-tick-feed').peek(); if (D) out.push(['dhan', D]); } catch (_) {}` |
| 185 | 5 | silent catch | `btst.js:150` | `try { const U = require('./upstox-tick-feed').peek(); if (U && (!U.enabled \|\| U.enabled())) out.push(['upsto` |
| 186 | 5 | silent catch | `btst.js:165` | `try { const r = F.take(seg, rest, { noDepth: true }); for (const [id, q] of Object.entries(r.out \|\| {})) out` |
| 187 | 5 | silent catch | `btst.js:328` | `try { notify('BTST ${day} 15:05 — ${hot.length} contract(s) 7/7:\n' + hot.slice(0, 10).map((p) => '${p.side} $` |
| 188 | 5 | silent catch | `buylow-engine.js:280` | `if (typeof this.onTrade === 'function') { try { this.onTrade('OPEN', pos); } catch (_) { /* a hook must not lo` |
| 189 | 5 | silent catch | `buylow-engine.js:321` | `if (typeof this.onTrade === 'function') { try { this.onTrade('CLOSE', trade); } catch (_) { /* a hook must not` |
| 190 | 5 | unvalidated read | `buzz-lane.js:62` | `const c = JSON.parse(fs.readFileSync(file, 'utf8'));` |
| 191 | 5 | silent catch | `buzz-lane.js:135` | `const foSymbols = deps.foSymbols \|\| (() => { try { const x = require('./nse-sources').foSymbols(); if (x.len` |
| 192 | 5 | silent catch | `buzz-lane.js:274` | `for (const x of readTail(path.join(panelDir, '${d}.jsonl'), 'panel\|${d}')) { try { ingestPanelRow(x); } catch` |
| 193 | 5 | silent catch | `buzz-lane.js:275` | `for (const r of readTail(path.join(filingsDir, '${d}.jsonl'), 'filings\|${d}')) { try { ingestLoggerRow(r); } ` |
| 194 | 5 | silent catch | `buzz-lane.js:651` | `let files = 0; try { for (const n of fs.readdirSync(dir)) { const m = /^(posts\|changes\|events)-(\d{4}-\d{2}-` |
| 195 | 5 | silent catch | `buzz-lane.mount.js:31` | `let raw = ''; req.on('data', (c) => { raw += c; if (raw.length > 4000) req.destroy(); }); req.on('end', () => ` |
| 196 | 5 | raw write | `consolidate-ami-signals.js:42` | `fs.writeFileSync(OUT, JSON.stringify(out, null, 1));` |
| 197 | 5 | silent catch | `data-panel.js:66` | `const isMarket = deps.isMarket \|\| ((t) => { const m = minIST(t), w = new Date(t + IST).getUTCDay(); let hol ` |
| 198 | 5 | silent catch | `data-panel.js:147` | `function lines(day) { const out = []; try { for (const l of fs.readFileSync(path.join(dir, '${day}.jsonl'), 'u` |
| 199 | 5 | silent catch | `data-panel.js:147` | `function lines(day) { const out = []; try { for (const l of fs.readFileSync(path.join(dir, '${day}.jsonl'), 'u` |
| 200 | 5 | unvalidated read | `dhan-auth.js:99` | `const j = JSON.parse(fs.readFileSync(FILE(), 'utf8'));` |
| 201 | 5 | raw write | `dhan-auth.js:111` | `fs.writeFileSync(FILE(), JSON.stringify(row, null, 1), { mode: 0o600 });` |
| 202 | 5 | silent catch | `dhan-auth.js:149` | `let j = null; try { j = JSON.parse(body); } catch (_) { /* a non-JSON body is reported as text below */ }` |
| 203 | 5 | silent catch | `dhan-auth.js:216` | `let j = null; try { j = JSON.parse(body); } catch (_) { /* text is reported below */ }` |
| 204 | 5 | unvalidated read | `dhan-chain.js:73` | `const j = JSON.parse(fs.readFileSync(this.mapPath, 'utf8'));` |
| 205 | 5 | silent catch | `dhan-contracts.js:143` | `}).on('error', (e) => { try { fs.unlinkSync(tmp); } catch (_) {} reject(e); });` |
| 206 | 5 | silent catch | `dhan-rate.js:71` | `try { const c = callerOf(); const b = L.byCaller.get(c) \|\| { calls: 0, last: null }; b.calls++; b.last = Dat` |
| 207 | 5 | silent catch | `dhan-tick-feed.js:143` | `if (this.ws) { try { this.ws.close(1000, 'stop'); } catch (_) {} }` |
| 208 | 5 | silent catch | `dhan-tick-feed.js:204` | `try { ws.ping(); } catch (_) {}` |
| 209 | 5 | unvalidated read | `ema-cross.js:137` | `try { S.cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); }` |
| 210 | 5 | silent catch | `ema-cross.js:191` | `try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 211 | 5 | unvalidated read | `ema-cross.js:191` | `try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 212 | 5 | silent catch | `ema-cross.js:208` | `fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: yesterday, rows: rows.map((r) => [r.ts, r.open, r.high, ` |
| 213 | 5 | raw write | `ema-cross.js:208` | `fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: yesterday, rows: rows.map((r) => [r.ts, r.open, r.high, ` |
| 214 | 5 | unvalidated read | `ema-cross.js:224` | `const c = JSON.parse(fs.readFileSync(cacheFile(it), 'utf8'));` |
| 215 | 5 | silent catch | `ema-cross.js:238` | `try { const st = U.status(); if (st.used30m >= 0.6 * st.budget30m) { W.upPause = Date.now() + 60e3; return; } ` |
| 216 | 5 | silent catch | `ema-cross.js:250` | `try { const st = U.status(); if (st.used30m >= 0.6 * st.budget30m) { W.queue.unshift(q); W.qmap.set(q.key, q);` |
| 217 | 5 | silent catch | `ema-cross.js:324` | `} catch (_) {}` |
| 218 | 5 | silent catch | `ema-cross.js:325` | `try { const D = feed('dhan'); if (D) { anyLive = anyLive \|\| D.live(); D.want(seg, rest); const r = D.take(se` |
| 219 | 5 | silent catch | `ema-cross.js:329` | `try { const F = rest.length ? feed('5paisa') : null; if (F) { F.want(seg, rest); const r = F.take(seg, rest, {` |
| 220 | 5 | silent catch | `ema-cross.js:429` | `if (notify) { e.telegram = 'sent'; try { notify('⚡ ${it.sym} ${lean} — NOT CONFIRMED · EMA 9/21/50 trigger ₹${` |
| 221 | 5 | silent catch | `ema-cross.js:436` | `if (notify && e.telegram === 'sent') { try { notify('${e.status === 'CONFIRMED' ? '✅ CONFIRMED' : '❌ CANCELLED` |
| 222 | 5 | silent catch | `ema-cross.js:497` | `try { notify('EMA 9/21/50 ${lean === 'CALL' ? '▲ bullish' : '▼ bearish'} — ${it.sym} ${sa.time}\nscore ${score` |
| 223 | 5 | silent catch | `ema-cross.js:593` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 224 | 5 | unvalidated read | `ema-cross.js:593` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 225 | 5 | raw write | `ema-cross.js:601` | `fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: day, src: lane, rows: rows.map((r) => [r.ts, r.open, r.h` |
| 226 | 5 | silent catch | `ema-cross.js:636` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 227 | 5 | unvalidated read | `ema-cross.js:636` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 228 | 5 | raw write | `ema-cross.js:712` | `fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('ema-cross-${S.day}.json'), JSON.stringify({ day` |
| 229 | 5 | raw write | `ema-cross.js:717` | `fs.writeFileSync(tmp, JSON.stringify({ day: S.day, savedAt: Date.now(), lastClosed: S.closed.size ? Math.max(.` |
| 230 | 5 | unvalidated read | `ema-cross.js:721` | `try { const j = JSON.parse(fs.readFileSync(file('ema-cross-${day}.json'), 'utf8')); for (const a of j.alerts \` |
| 231 | 5 | silent catch | `ema-cross.js:725` | `S.notes.push('restored ${S.alerts.length} alerts (${S.stockAlerts.length} stock alerts, ${S.early.length} fast` |
| 232 | 5 | unvalidated read | `ema-cross.js:727` | `const j = JSON.parse(fs.readFileSync(file('ema-cross-candles-${day}.json'), 'utf8')); let n = 0;` |
| 233 | 5 | silent catch | `ema-cross.js:738` | `} catch (_) {}` |
| 234 | 5 | unvalidated read | `ema-scanner/config.js:303` | `try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); }` |
| 235 | 5 | raw write | `ema-scanner/index.js:78` | `try { fs.writeFileSync(f, body, { flag: 'wx' }); HELD.add(f); return { ok: true, file: f }; }` |
| 236 | 5 | silent catch | `ema-scanner/index.js:81` | `try { j = JSON.parse(fs.readFileSync(f, 'utf8')); age = Date.now() - fs.statSync(f).mtimeMs; } catch (_) { /* ` |
| 237 | 5 | unvalidated read | `ema-scanner/index.js:81` | `try { j = JSON.parse(fs.readFileSync(f, 'utf8')); age = Date.now() - fs.statSync(f).mtimeMs; } catch (_) { /* ` |
| 238 | 5 | raw write | `ema-scanner/index.js:83` | `try { fs.writeFileSync(f, body); HELD.add(f); return { ok: true, file: f, tookOver: j ? j.pid : null }; } catc` |
| 239 | 5 | silent catch | `ema-scanner/index.js:247` | `} catch (_) { /* a cache that cannot be tidied is still a cache */ }` |
| 240 | 5 | unvalidated read | `ema-scanner/index.js:250` | `const readJson = (f) => { try { return f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; ` |
| 241 | 5 | silent catch | `ema-scanner/index.js:1037` | `} catch (_) { /* a torn last line is skipped */ }` |
| 242 | 5 | silent catch | `ema-scanner/index.js:1242` | `if (lock.file && writer && (!st.lockTouchAt \|\| Date.now() - st.lockTouchAt > 30e3)) { st.lockTouchAt = Date.` |
| 243 | 5 | silent catch | `ema-scanner/index.js:1397` | `const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (_) { /* closed */ } }, cfg.live.sseHeartb` |
| 244 | 5 | silent catch | `ema-scanner/index.js:1474` | `return { tick, warmup, refreshBoard, report, writeReport, statusView, book, state: st, ivoi: ivs, stop: () => ` |
| 245 | 5 | silent catch | `ema-scanner/index.js:1475` | `if (lock.file && writer && HELD.has(lock.file)) { HELD.delete(lock.file); try { const j = JSON.parse(fs.readFi` |
| 246 | 5 | silent catch | `ema-scanner/index.js:1475` | `if (lock.file && writer && HELD.has(lock.file)) { HELD.delete(lock.file); try { const j = JSON.parse(fs.readFi` |
| 247 | 5 | unvalidated read | `ema-scanner/index.js:1475` | `if (lock.file && writer && HELD.has(lock.file)) { HELD.delete(lock.file); try { const j = JSON.parse(fs.readFi` |
| 248 | 5 | silent catch | `ema-scanner/ivoi.js:184` | `if (this.dir && this.writer) { try { fs.mkdirSync(this.dir, { recursive: true }); } catch (_) { /* reported on` |
| 249 | 5 | unvalidated read | `ema-scanner/ivoi.js:283` | `try { c = fs.existsSync(cf) ? JSON.parse(fs.readFileSync(cf, 'utf8')) : null; } catch (_) { c = null; }` |
| 250 | 5 | silent catch | `ema-scanner/ivoi.js:291` | `} catch (_) { /* unreadable day: no closes from it */ }` |
| 251 | 5 | silent catch | `ema-scanner/ivoi.js:292` | `if (this.writer) { try { fs.writeFileSync(cf, JSON.stringify(c)); } catch (_) { /* cache only */ } }` |
| 252 | 5 | raw write | `ema-scanner/ivoi.js:292` | `if (this.writer) { try { fs.writeFileSync(cf, JSON.stringify(c)); } catch (_) { /* cache only */ } }` |
| 253 | 5 | silent catch | `ema-scanner/upstox-history.js:92` | `let j = null; try { j = JSON.parse(text); } catch (_) { /* reported below */ }` |
| 254 | 5 | silent catch | `ema-scanner/upstox-history.js:111` | `try { this._master = JSON.parse(fs.readFileSync(file, 'utf8')); this._masterDay = today; this.stats.masterRows` |
| 255 | 5 | unvalidated read | `ema-scanner/upstox-history.js:111` | `try { this._master = JSON.parse(fs.readFileSync(file, 'utf8')); this._masterDay = today; this.stats.masterRows` |
| 256 | 5 | silent catch | `ema-scanner/upstox-history.js:137` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 257 | 5 | raw write | `ema-scanner/upstox-history.js:137` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 258 | 5 | silent catch | `ema-x.js:86` | `let c = {}; try { c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 259 | 5 | unvalidated read | `ema-x.js:86` | `let c = {}; try { c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 260 | 5 | unvalidated read | `ema-x.js:154` | `const c = JSON.parse(fs.readFileSync(path.join(pastDir, '${it.securityId}.json'), 'utf8'));` |
| 261 | 5 | silent catch | `ema-x.js:156` | `} catch (_) {}` |
| 262 | 5 | silent catch | `ema-x.js:168` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 263 | 5 | unvalidated read | `ema-x.js:168` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 264 | 5 | raw write | `ema-x.js:176` | `const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ from: from0, lastDay: yday, rows: rows.map((r) ` |
| 265 | 5 | raw write | `ema-x.js:224` | `fs.writeFileSync(path.join(d, name + '.svg'), svg);` |
| 266 | 5 | silent catch | `ema-x.js:349` | `try { fs.writeFileSync(f, renderSvg(bars.slice(0, i + 1), Es, i, { title: contractName(it), dir: s.direction, ` |
| 267 | 5 | raw write | `ema-x.js:349` | `try { fs.writeFileSync(f, renderSvg(bars.slice(0, i + 1), Es, i, { title: contractName(it), dir: s.direction, ` |
| 268 | 5 | silent catch | `ema-x.js:397` | `let lanes = null; try { lanes = require('./dhan-rate').stats(); } catch (_) {}` |
| 269 | 5 | silent catch | `ema-x.js:521` | `const rs = fs.createReadStream(p); rs.on('error', () => { try { res.status(404).end(); } catch (_) {} }); rs.p` |
| 270 | 5 | raw write | `ema-x.js:536` | `fs.writeFileSync(p, buf); store.log('info', 'png saved', name); res.json({ ok: true, bytes: buf.length });` |
| 271 | 5 | silent catch | `ema-x.js:537` | `} catch (e) { try { res.status(500).json({ ok: false, error: e.message }); } catch (_) {} }` |
| 272 | 5 | silent catch | `event-engine.js:57` | `try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey', 'ripHistorical']); } catch (_) {}` |
| 273 | 5 | silent catch | `event-engine.js:62` | `} catch (_) {}` |
| 274 | 5 | silent catch | `event-engine.js:73` | `try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey']); } catch (_) {}` |
| 275 | 5 | silent catch | `event-engine.js:78` | `} catch (_) {}` |
| 276 | 5 | silent catch | `expiry-roll.js:88` | `const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T` |
| 277 | 5 | unvalidated read | `expiry-roll.js:93` | `const readCfg = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));` |
| 278 | 5 | silent catch | `expiry-roll.js:107` | `try { for (const x of hist.expiries(st.symbol)) exps[x] = new Set(hist.strikes(st.symbol, x)); } catch (_) {}` |
| 279 | 5 | raw write | `expiry-roll.js:147` | `const tmp = cfgFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(next, null, 1)); fs.renameSync(tmp, cfgFile` |
| 280 | 5 | silent catch | `expiry-roll.js:164` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, doWrite ? 'roll-${day}.json' : '` |
| 281 | 5 | raw write | `expiry-roll.js:164` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, doWrite ? 'roll-${day}.json' : '` |
| 282 | 5 | silent catch | `expiry-roll.js:168` | `if (notify) { try { notify('2940 watchlist rolled: ${p.oldExpiry} → ${p.newExpiry}\n${p.stocks} stocks · ${p.c` |
| 283 | 5 | silent catch | `expiry-roll.js:189` | `let cfg = null; try { cfg = readCfg(); } catch (_) {}` |
| 284 | 5 | silent catch | `expiry-roll.js:192` | `let preview = null; try { preview = JSON.parse(fs.readFileSync(path.join(dir, 'preview.json'), 'utf8')); } cat` |
| 285 | 5 | unvalidated read | `expiry-roll.js:192` | `let preview = null; try { preview = JSON.parse(fs.readFileSync(path.join(dir, 'preview.json'), 'utf8')); } cat` |
| 286 | 5 | unvalidated read | `fast-news.js:87` | `function cfg() { try { const c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); return { telegram: [], ...c }; ` |
| 287 | 5 | raw write | `fast-news.js:94` | `fs.mkdirSync(path.dirname(cfgFile), { recursive: true }); fs.writeFileSync(cfgFile, JSON.stringify(c, null, 2)` |
| 288 | 5 | silent catch | `fast-news.js:109` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 289 | 5 | silent catch | `fast-news.js:109` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 290 | 5 | silent catch | `fast-news.js:110` | `try { for (const l of fs.readFileSync(fileOf(ymd(Date.parse(day + 'T12:00:00+05:30') - 86400e3)), 'utf8').spli` |
| 291 | 5 | silent catch | `fast-news.js:110` | `try { for (const l of fs.readFileSync(fileOf(ymd(Date.parse(day + 'T12:00:00+05:30') - 86400e3)), 'utf8').spli` |
| 292 | 5 | silent catch | `fast-news.js:171` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 293 | 5 | silent catch | `fast-news.js:171` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 294 | 5 | silent catch | `fivepaisa.js:58` | `try { rs = JSON.parse(Buffer.from(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64')` |
| 295 | 5 | silent catch | `fivepaisa.js:99` | `try { const t = JSON.parse(fs.readFileSync(this._tokenFile(), 'utf8')); if (t && t.day === day && t.token) { t` |
| 296 | 5 | unvalidated read | `fivepaisa.js:99` | `try { const t = JSON.parse(fs.readFileSync(this._tokenFile(), 'utf8')); if (t && t.day === day && t.token) { t` |
| 297 | 5 | silent catch | `fivepaisa.js:113` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this._tokenFile(), JSON.stringify(this._to` |
| 298 | 5 | raw write | `fivepaisa.js:113` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this._tokenFile(), JSON.stringify(this._to` |
| 299 | 5 | silent catch | `fivepaisa.js:122` | `try { const m = JSON.parse(fs.readFileSync(file, 'utf8')); this._master = m; this._masterDay = day; return m; ` |
| 300 | 5 | unvalidated read | `fivepaisa.js:122` | `try { const m = JSON.parse(fs.readFileSync(file, 'utf8')); this._master = m; this._masterDay = day; return m; ` |
| 301 | 5 | silent catch | `fivepaisa.js:136` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(m)); } catch (_) {}` |
| 302 | 5 | raw write | `fivepaisa.js:136` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(m)); } catch (_) {}` |
| 303 | 5 | unvalidated read | `fivepaisa.js:155` | `try { const mp = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'dhan', 'instrument-map.json'), 'utf8` |
| 304 | 5 | silent catch | `fivepaisa.js:156` | `for (const [sym, row] of Object.entries(mp)) if (row && row.equity && row.equity.securityId) this._rev.set('NS` |
| 305 | 5 | silent catch | `fivepaisa.js:158` | `for (const sym of C.symbols()) for (const r of C.contracts(sym)) if (r.securityId && r.exchange === 'NSE') thi` |
| 306 | 5 | silent catch | `fivepaisa.js:179` | `if (r.status === 401) { this._tok = null; try { fs.unlinkSync(this._tokenFile()); } catch (_) {} }` |
| 307 | 5 | silent catch | `fivepaisa.js:225` | `const ping = setInterval(() => { if (this.ws !== ws \|\| !this.open) { clearInterval(ping); return; } try { ws` |
| 308 | 5 | silent catch | `fivepaisa.js:255` | `stop() { clearTimeout(this.retryTimer); this.retryTimer = null; this.wanted.clear(); if (this.ws) { try { this` |
| 309 | 5 | silent catch | `fno-2x.js:141` | `try { ban = await sources.banList(); } catch (_) {}` |
| 310 | 5 | silent catch | `fno-2x.js:142` | `try { research = await sources.research(); } catch (_) {}` |
| 311 | 5 | silent catch | `fno-2x.js:143` | `try { dealsAll = await sources.deals(); } catch (_) {}` |
| 312 | 5 | silent catch | `fo-watch.js:481` | `try { const o = JSON.parse(line); const t = Date.parse(o.capturedAt \|\| o.publishedAt \|\| ''); if (Number.is` |
| 313 | 5 | silent catch | `fraud-radar.js:182` | `try { const o = JSON.parse(line); if (o && o.key) this._seen.add(o.key); } catch (parseErr) { /* counted on re` |
| 314 | 5 | silent catch | `fraud-radar.js:220` | `for (const l of lines) { try { this._seen.delete(JSON.parse(l).key); } catch (_) { /* the line we just built *` |
| 315 | 5 | silent catch | `gamma-blast-engine.js:211` | `if (this.onTrade) try { this.onTrade('open', position); } catch (_) {}` |
| 316 | 5 | silent catch | `gamma-blast-engine.js:280` | `if (this.onTrade) try { this.onTrade('close', rec); } catch (_) {}` |
| 317 | 5 | silent catch | `gamma-blast-v2.js:49` | `try { spreadVerdict = require('./spread-verdict.js'); } catch (_) {}` |
| 318 | 5 | silent catch | `gamma-blast-v2.js:133` | `if (this.weightsFile) { try { const w = JSON.parse(fs.readFileSync(this.weightsFile, 'utf8')); if (w && w.weig` |
| 319 | 5 | unvalidated read | `gamma-blast-v2.js:133` | `if (this.weightsFile) { try { const w = JSON.parse(fs.readFileSync(this.weightsFile, 'utf8')); if (w && w.weig` |
| 320 | 5 | silent catch | `gamma-blast-v2.js:162` | `resetWeights() { this.W = Object.assign({}, W); if (this.weightsFile) { try { fs.unlinkSync(this.weightsFile);` |
| 321 | 5 | silent catch | `gamma-blast-v2.js:478` | `try { files = fs.readdirSync(this.logDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-40` |
| 322 | 5 | silent catch | `gamma-blast-v2.js:482` | `for (const line of txt.split('\n')) { if (!line) continue; try { const r = JSON.parse(line); if (r.mfe30 != nu` |
| 323 | 5 | silent catch | `gamma-blast-v2.js:591` | `if (this.onTrade) try { this.onTrade('open', p); } catch (_) {}` |
| 324 | 5 | silent catch | `gamma-blast-v2.js:643` | `if (this.onTrade) try { this.onTrade('close', rec); } catch (_) {}` |
| 325 | 5 | silent catch | `global-market.js:260` | `} catch (_) {}` |
| 326 | 5 | unvalidated read | `iv-oi-ema.js:411` | `function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }` |
| 327 | 5 | silent catch | `iv-oi-ema.js:421` | `const rows = []; for (const l of txt.slice(0, cut).split('\n')) { if (!l) continue; try { rows.push(JSON.parse` |
| 328 | 5 | silent catch | `iv-oi-ema.js:690` | `try { const j = await this.fetch('/api/ema-scanner/symbol/${encodeURIComponent(s)}'); if (j && j.ok) last.set(` |
| 329 | 5 | silent catch | `iv-oi-ema.mount.js:102` | `const hb = setInterval(() => { try { res.write(': hb ${Date.now()}\n\n'); } catch (_) { /* closed */ } }, 2500` |
| 330 | 5 | silent catch | `iv-oi-ema.mount.js:122` | `} catch (_) { /* a failed tick waits for the next candle */ }` |
| 331 | 5 | silent catch | `iv-oi-ema.mount.js:127` | `return { engine: E, push, rebuildAndPush, stop: () => { if (timer) clearInterval(timer); for (const r of clien` |
| 332 | 5 | silent catch | `market-calendar.js:20` | `let mtime = 0; try { mtime = fs.statSync(file).mtimeMs; } catch (_) {}` |
| 333 | 5 | unvalidated read | `market-calendar.js:24` | `const j = JSON.parse(fs.readFileSync(file, 'utf8'));` |
| 334 | 5 | silent catch | `market-calendar.js:27` | `} catch (_) {}` |
| 335 | 5 | unvalidated read | `master-task.js:65` | `const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return {}; } };` |
| 336 | 5 | raw write | `master-task.js:76` | `st[id] = s; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(st, null, 1` |
| 337 | 5 | unvalidated read | `move-watch.js:208` | `function readJson(f) { return JSON.parse(fs.readFileSync(f, 'utf8')); }` |
| 338 | 5 | silent catch | `news-details.js:79` | `} finally { try { await doc.destroy(); } catch (_) {} }` |
| 339 | 5 | unvalidated read | `news-diagram.js:65` | `const c = JSON.parse(fs.readFileSync(file, 'utf8'));` |
| 340 | 5 | silent catch | `news-diagram.js:77` | `let m = 0; try { m = fs.statSync(file).mtimeMs; } catch (_) {}` |
| 341 | 5 | silent catch | `news-diagram.js:78` | `if (m !== cache.mtime) { const set = new Set(); try { for (const h of JSON.parse(fs.readFileSync(file, 'utf8')` |
| 342 | 5 | unvalidated read | `news-diagram.js:78` | `if (m !== cache.mtime) { const set = new Set(); try { for (const h of JSON.parse(fs.readFileSync(file, 'utf8')` |
| 343 | 5 | silent catch | `news-diagram.js:99` | `const foSymbols = deps.foSymbols \|\| (() => { try { const s = require('./nse-sources').foSymbols(); if (s.len` |
| 344 | 5 | unvalidated read | `news-diagram.js:99` | `const foSymbols = deps.foSymbols \|\| (() => { try { const s = require('./nse-sources').foSymbols(); if (s.len` |
| 345 | 5 | silent catch | `news-diagram.js:148` | `if (!doc) { try { doc = readJsonSync(finalFile(D), { fallback: null }); } catch (_) {} }` |
| 346 | 5 | silent catch | `news-diagram.js:159` | `let names = []; try { names = fs.readdirSync(dir); } catch (_) {}` |
| 347 | 5 | silent catch | `news-diagram.js:268` | `} catch (_) {}` |
| 348 | 5 | silent catch | `news-diagram.js:270` | `let DT = null; try { const ds = []; for (let d = ymd(Date.parse(w.doc.window.from)); d <= ymd(Math.min(t, Date` |
| 349 | 5 | silent catch | `news-diagram.js:354` | `for (const fn of listeners) { try { fn(msg); } catch (_) {} }` |
| 350 | 5 | silent catch | `news-diagram.js:359` | `try { append(runsFile(windowDayOf(t0)), [{ source: 'builder', mode, start: new Date(start).toISOString(), end:` |
| 351 | 5 | silent catch | `news-diagram.js:372` | `for (const fn of listeners) { try { fn({ type: 'final', channel: 'news-diagram', day: D, changedSymbols: [], n` |
| 352 | 5 | silent catch | `news-diagram.mount.js:80` | `if (server.listenerCount('upgrade') === 1) { try { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r` |
| 353 | 5 | silent catch | `news-diagram.mount.js:83` | `if (wss.clients.size >= c.maxClients) { try { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: cl` |
| 354 | 5 | silent catch | `news-diagram.mount.js:89` | `const send = (m) => { if (ws.readyState === 1) { try { ws.send(frame(m)); } catch (_) {} } };` |
| 355 | 5 | silent catch | `news-diagram.mount.js:95` | `if (!alive) { try { ws.terminate(); } catch (_) {} return; }` |
| 356 | 5 | silent catch | `news-diagram.mount.js:96` | `alive = false; try { ws.ping(); } catch (_) {}` |
| 357 | 5 | silent catch | `news-diagram.mount.js:108` | `close: () => { server.removeListener('upgrade', onUpgrade); for (const ws of wss.clients) { try { ws.terminate` |
| 358 | 5 | silent catch | `news-diagram.mount.js:108` | `close: () => { server.removeListener('upgrade', onUpgrade); for (const ws of wss.clients) { try { ws.terminate` |
| 359 | 5 | silent catch | `news-diagram.mount.js:134` | `const off = E.subscribe((m) => { try { res.write('data: ${JSON.stringify(m)}\n\n'); } catch (_) {} });` |
| 360 | 5 | silent catch | `news-diagram.mount.js:135` | `const hb = setInterval(() => { try { res.write(': hb ${Date.now()}\n\n'); } catch (_) {} }, 25000);` |
| 361 | 5 | silent catch | `news-engine.js:72` | `function sources() { try { const c = JSON.parse(process.env.NEWS_SOURCES \|\| '[]'); if (Array.isArray(c) && c` |
| 362 | 5 | silent catch | `news-engine.js:403` | `_persist(a) { try { fs.mkdirSync(STORE_DIR, { recursive: true }); fs.appendFileSync(this._file(), JSON.stringi` |
| 363 | 5 | unvalidated read | `news-panel.js:72` | `const universe = deps.universe \|\| (() => { try { return (JSON.parse(fs.readFileSync(path.join(__dirname, 'da` |
| 364 | 5 | silent catch | `news-panel.js:81` | `let RSS = null; try { RSS = require('./nse-filings-rss'); } catch (_) {}` |
| 365 | 5 | silent catch | `news-panel.js:82` | `let PF = null; try { PF = require('./primary-feeds'); } catch (_) {}` |
| 366 | 5 | silent catch | `news-panel.js:121` | `try { for (const l of fs.readFileSync(fileOf(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSON` |
| 367 | 5 | silent catch | `news-panel.js:121` | `try { for (const l of fs.readFileSync(fileOf(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSON` |
| 368 | 5 | silent catch | `news-panel.js:221` | `try { for (const l of fs.readFileSync(detFile(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSO` |
| 369 | 5 | silent catch | `news-panel.js:221` | `try { for (const l of fs.readFileSync(detFile(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSO` |
| 370 | 5 | silent catch | `news-speed.js:39` | `const { LAW_FIRM, LIST_STORY } = (() => { try { const P = require('./news-panel'); if (P.LAW_FIRM && P.LIST_ST` |
| 371 | 5 | silent catch | `news-speed.js:60` | `function readJsonl(f) { const out = []; try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (l)` |
| 372 | 5 | silent catch | `news-speed.js:60` | `function readJsonl(f) { const out = []; try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (l)` |
| 373 | 5 | raw write | `news-speed.js:280` | `fs.writeFileSync(path.join(reportDir, '${day}.json'), JSON.stringify(rep, null, 1));` |
| 374 | 5 | raw write | `news-speed.js:281` | `fs.writeFileSync(path.join(reportDir, '${day}.html'), reportHtml(rep));` |
| 375 | 5 | unvalidated read | `news-speed.js:297` | `function reportOf(day) { try { return JSON.parse(fs.readFileSync(path.join(reportDir, '${day}.json'), 'utf8'))` |
| 376 | 5 | silent catch | `news-speed.js:302` | `async function tick() { try { if (origin) await origin.tick(); } catch (_) {} try { if (fast) await fast.tick(` |
| 377 | 5 | silent catch | `news-speed.js:302` | `async function tick() { try { if (origin) await origin.tick(); } catch (_) {} try { if (fast) await fast.tick(` |
| 378 | 5 | silent catch | `nse-sources.js:185` | `let data = null; try { data = JSON.parse(m[1]); } catch (_) {}` |
| 379 | 5 | silent catch | `nse-sources.js:226` | `if (!line) continue; try { _seen.add(keyOf(JSON.parse(line))); } catch (_) {}` |
| 380 | 5 | silent catch | `nse-sources.js:228` | `} catch (_) {}` |
| 381 | 5 | silent catch | `nse-sources.js:261` | `} catch (_) {}` |
| 382 | 5 | unvalidated read | `oi-mismatch.js:305` | `let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { continue; }` |
| 383 | 5 | silent catch | `oi-mismatch.js:336` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.keys) q = j; } catch (_) {}` |
| 384 | 5 | unvalidated read | `oi-mismatch.js:336` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.keys) q = j; } catch (_) {}` |
| 385 | 5 | raw write | `oi-mismatch.js:351` | `try { fs.mkdirSync(this.dir, { recursive: true }); const tmp = this.baseFile() + '.tmp'; fs.writeFileSync(tmp,` |
| 386 | 5 | silent catch | `oi-mismatch.js:538` | `let files = []; try { files = fs.readdirSync(this.dir).filter((f) => /^mismatch-outcomes-\d{4}-\d{2}-\d{2}\.js` |
| 387 | 5 | silent catch | `oi-mismatch.js:576` | `const out = []; for (const l of txt.split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch (_` |
| 388 | 5 | silent catch | `oi-mismatch.js:586` | `let f = []; try { f = fs.readdirSync(sweepDir).filter((x) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(x) && x.slice(0` |
| 389 | 5 | raw write | `oi-mismatch.js:601` | `fs.writeFileSync(path.join(tmp, 'mismatch-baseline-seed.json'), JSON.stringify(seed));` |
| 390 | 5 | raw write | `oi-mismatch.js:620` | `fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out + '.tmp', JSON.stringify(s)); fs.re` |
| 391 | 5 | silent catch | `oi-panel.js:133` | `const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T` |
| 392 | 5 | silent catch | `oi-panel.js:154` | `try { const j = JSON.parse(fs.readFileSync(eodFile(d), 'utf8')); S.eod = j.rows; S.eodDay = d; S.eodAt = j.at;` |
| 393 | 5 | unvalidated read | `oi-panel.js:154` | `try { const j = JSON.parse(fs.readFileSync(eodFile(d), 'utf8')); S.eod = j.rows; S.eodDay = d; S.eodAt = j.at;` |
| 394 | 5 | silent catch | `oi-panel.js:158` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: S.eodA` |
| 395 | 5 | raw write | `oi-panel.js:158` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: S.eodA` |
| 396 | 5 | unvalidated read | `oi-panel.js:167` | `try { const files = fs.readdirSync(btstDir).filter((x) => /^oi-\d{4}-\d{2}-\d{2}\.json$/.test(x) && x.slice(3,` |
| 397 | 5 | silent catch | `oi-panel.js:205` | `try { return JSON.parse(fs.readFileSync(eodFile(d), 'utf8')).rows; } catch (_) {}` |
| 398 | 5 | unvalidated read | `oi-panel.js:205` | `try { return JSON.parse(fs.readFileSync(eodFile(d), 'utf8')).rows; } catch (_) {}` |
| 399 | 5 | silent catch | `oi-panel.js:207` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: new Da` |
| 400 | 5 | raw write | `oi-panel.js:207` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: new Da` |
| 401 | 5 | silent catch | `oi-panel.js:221` | `for (const day of days) { try { have.push({ day, rows: await ensureDay(day) }); } catch (_) { /* no bhavcopy t` |
| 402 | 5 | silent catch | `oi-panel.js:225` | `try { fs.writeFileSync(path.join(dir, 'scorecard.json'), JSON.stringify(S.scorecard)); } catch (_) {}` |
| 403 | 5 | raw write | `oi-panel.js:225` | `try { fs.writeFileSync(path.join(dir, 'scorecard.json'), JSON.stringify(S.scorecard)); } catch (_) {}` |
| 404 | 5 | silent catch | `oi-panel.js:229` | `try { S.scorecard = JSON.parse(fs.readFileSync(path.join(dir, 'scorecard.json'), 'utf8')); } catch (_) {}` |
| 405 | 5 | unvalidated read | `oi-panel.js:229` | `try { S.scorecard = JSON.parse(fs.readFileSync(path.join(dir, 'scorecard.json'), 'utf8')); } catch (_) {}` |
| 406 | 5 | silent catch | `opt-watch.js:46` | `try { const j = JSON.parse(fs.readFileSync(w52File, 'utf8')); S.w52 = j.map; S.w52Day = j.day; } catch (_) {}` |
| 407 | 5 | unvalidated read | `opt-watch.js:46` | `try { const j = JSON.parse(fs.readFileSync(w52File, 'utf8')); S.w52 = j.map; S.w52Day = j.day; } catch (_) {}` |
| 408 | 5 | silent catch | `opt-watch.js:106` | `if (!deps.noTimer) { setInterval(() => { try { save(); } catch (_) {} refreshW52().catch(() => {}); }, 120e3);` |
| 409 | 5 | silent catch | `option-atl.js:89` | `try { fs.mkdirSync(this.dir, { recursive: true }); } catch (_) { /* reported on first write */ }` |
| 410 | 5 | unvalidated read | `option-atl.js:121` | `const rec = JSON.parse(fs.readFileSync(this._file(securityId), 'utf8'));` |
| 411 | 5 | raw write | `option-atl.js:178` | `fs.writeFileSync(tmp, JSON.stringify(rec));` |
| 412 | 5 | silent catch | `option-atl.js:196` | `if (next) { try { await this.refresh(next); } catch (_) { /* counted in stats; backed off; move on */ } }` |
| 413 | 5 | unvalidated read | `option-config.js:337` | `try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); }` |
| 414 | 5 | silent catch | `option-orb.js:60` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('option-orb-settings.json'), 'utf8'))); } catch (_) {` |
| 415 | 5 | unvalidated read | `option-orb.js:60` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('option-orb-settings.json'), 'utf8'))); } catch (_) {` |
| 416 | 5 | silent catch | `option-orb.js:133` | `try { const D = require('./dhan-tick-feed').peek(); if (D) { anyLive = anyLive \|\| D.live(); D.want(seg, rest` |
| 417 | 5 | silent catch | `option-orb.js:134` | `try { const U = require('./upstox-tick-feed').peek(); if (U && U.enabled()) { anyLive = anyLive \|\| U.live();` |
| 418 | 5 | raw write | `option-orb.js:387` | `fs.writeFileSync(file('option-orb-${S.day}.json'), JSON.stringify({ day: S.day, savedAt: new Date().toISOStrin` |
| 419 | 5 | unvalidated read | `option-orb.js:392` | `const j = JSON.parse(fs.readFileSync(file('option-orb-${day}.json'), 'utf8'));` |
| 420 | 5 | silent catch | `option-orb.js:408` | `} catch (_) {}` |
| 421 | 5 | unvalidated read | `option-orb.js:435` | `try { const j = JSON.parse(fs.readFileSync(file('option-orb-${day}.json'), 'utf8')); return res.json({ ok: tru` |
| 422 | 5 | raw write | `option-orb.js:449` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('option-orb-settings.json'), JSON.stringif` |
| 423 | 5 | silent catch | `option-strategy.js:121` | `try { const j = JSON.parse(fs.readFileSync(setFile(), 'utf8')); Object.assign(SET, j, { use: { ...DEFAULTS.use` |
| 424 | 5 | unvalidated read | `option-strategy.js:121` | `try { const j = JSON.parse(fs.readFileSync(setFile(), 'utf8')); Object.assign(SET, j, { use: { ...DEFAULTS.use` |
| 425 | 5 | silent catch | `option-strategy.js:139` | `let roomy = true; try { const st = u && u.status ? u.status() : null; roomy = !st \|\| st.used30m < 0.5 * st.b` |
| 426 | 5 | silent catch | `option-strategy.js:148` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 427 | 5 | unvalidated read | `option-strategy.js:148` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 428 | 5 | silent catch | `option-strategy.js:159` | `try { fs.mkdirSync(warmDir, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, lastDay: yesterda` |
| 429 | 5 | raw write | `option-strategy.js:159` | `try { fs.mkdirSync(warmDir, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, lastDay: yesterda` |
| 430 | 5 | raw write | `option-strategy.js:216` | `try { const tmp = sigFile(S.day) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ day: S.day, savedAt: new Dat` |
| 431 | 5 | unvalidated read | `option-strategy.js:222` | `const j = JSON.parse(fs.readFileSync(sigFile(day), 'utf8'));` |
| 432 | 5 | silent catch | `option-strategy.js:224` | `} catch (_) {}` |
| 433 | 5 | silent catch | `option-strategy.js:258` | `if (notify && g.valid) { try { notify('🟢 ${g.symbol} ${g.strike} ${g.type} BUY ${g.time} \| Entry ${g.entry} ` |
| 434 | 5 | unvalidated read | `option-strategy.js:331` | `if (V.tf !== SET.tf) { try { const c = JSON.parse(fs.readFileSync(cacheFile('opt', l.securityId), 'utf8')); pa` |
| 435 | 5 | raw write | `option-strategy.js:410` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(setFile(), JSON.stringify(SET, null, 2)); } cat` |
| 436 | 5 | unvalidated read | `option-watchlist.js:22` | `try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return { lists:` |
| 437 | 5 | raw write | `option-watchlist.js:27` | `fs.writeFileSync(tmp, JSON.stringify(s, null, 2));` |
| 438 | 5 | raw write | `orb-scanner.js:205` | `fs.writeFileSync(f + '.tmp', JSON.stringify(out)); fs.renameSync(f + '.tmp', f);` |
| 439 | 5 | silent catch | `orb-scanner.js:214` | `try { const c = await candles1m(probeKey, ds); if (c.length) return ds; } catch (_) {}` |
| 440 | 5 | unvalidated read | `orb-scanner.js:222` | `const j = JSON.parse(fs.readFileSync(cache, 'utf8'));` |
| 441 | 5 | silent catch | `orb-scanner.js:226` | `} catch (_) {}` |
| 442 | 5 | silent catch | `orb-scanner.js:238` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cache, JSON.stringify({ prevDay: S.prevDay, can` |
| 443 | 5 | raw write | `orb-scanner.js:238` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cache, JSON.stringify({ prevDay: S.prevDay, can` |
| 444 | 5 | silent catch | `orb-scanner.js:339` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('settings.json'), 'utf8'))); } catch (_) {}` |
| 445 | 5 | unvalidated read | `orb-scanner.js:339` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('settings.json'), 'utf8'))); } catch (_) {}` |
| 446 | 5 | silent catch | `orb-scanner.js:397` | `} catch (_) {}` |
| 447 | 5 | silent catch | `orb-scanner.js:543` | `} catch (_) {}` |
| 448 | 5 | silent catch | `orb-scanner.js:957` | `for (const f of ['${d}.json', '${d}.replay.json']) { try { const j = JSON.parse(fs.readFileSync(file(f), 'utf8` |
| 449 | 5 | unvalidated read | `orb-scanner.js:957` | `for (const f of ['${d}.json', '${d}.replay.json']) { try { const j = JSON.parse(fs.readFileSync(file(f), 'utf8` |
| 450 | 5 | raw write | `orb-scanner.js:973` | `SET = n; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('settings.json'), JSON.stringify(` |
| 451 | 5 | silent catch | `orb-scanner.js:997` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (Object.keys(j).length >= (universe() \|\| []).leng` |
| 452 | 5 | unvalidated read | `orb-scanner.js:997` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (Object.keys(j).length >= (universe() \|\| []).leng` |
| 453 | 5 | silent catch | `orb-scanner.js:1001` | `try { out[s] = to3m(await candles1m(k, day)).map((c) => [c.t, c.o, c.h, c.l, c.c, c.v]); } catch (_) {}` |
| 454 | 5 | silent catch | `orb-scanner.js:1004` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(out)); } catch (_) {}` |
| 455 | 5 | raw write | `orb-scanner.js:1004` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(out)); } catch (_) {}` |
| 456 | 5 | silent catch | `orb-scanner.js:1114` | `try { fs.writeFileSync(file('study-${ymd(istNow())}.json'), JSON.stringify(ST.result)); } catch (_) {}` |
| 457 | 5 | raw write | `orb-scanner.js:1114` | `try { fs.writeFileSync(file('study-${ymd(istNow())}.json'), JSON.stringify(ST.result)); } catch (_) {}` |
| 458 | 5 | silent catch | `orb-scanner.js:1127` | `try { const f = fs.readdirSync(dir).filter((x) => /^study-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop(); if ` |
| 459 | 5 | unvalidated read | `orb-scanner.js:1127` | `try { const f = fs.readdirSync(dir).filter((x) => /^study-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop(); if ` |
| 460 | 5 | silent catch | `orb-scanner.js:1193` | `const foSyms = () => { try { const s = require('./nse-sources').foSymbols(); if (s.length) return s; } catch (` |
| 461 | 5 | unvalidated read | `orb-scanner.js:1193` | `const foSyms = () => { try { const s = require('./nse-sources').foSymbols(); if (s.length) return s; } catch (` |
| 462 | 5 | silent catch | `orb-scanner.js:1212` | `if (!deps.noTimer) setInterval(() => { try { HL.check(); } catch (_) {} }, 60e3);` |
| 463 | 5 | unvalidated read | `origin-feeds.js:100` | `function watch() { try { return { ...DEFAULT_WATCH, ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')) }; } catch` |
| 464 | 5 | silent catch | `origin-feeds.js:104` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 465 | 5 | silent catch | `origin-feeds.js:104` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 466 | 5 | silent catch | `origin-feeds.js:150` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 467 | 5 | silent catch | `origin-feeds.js:150` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 468 | 5 | silent catch | `pine-converter.js:127` | `try { detail = (await res.json())?.error?.message \|\| ''; } catch (_) {}` |
| 469 | 5 | silent catch | `public/js/agchart.js:152` | `if (chart) { try { chart.remove(); } catch (_) {} chart = null; }` |
| 470 | 5 | silent catch | `public/js/agchart.js:234` | `if (chart) { try { chart.remove(); } catch (_) {} chart = null; }` |
| 471 | 5 | silent catch | `public/js/agchart.js:257` | `destroy() { if (chart) { try { chart.remove(); } catch (_) {} chart = null; } root.innerHTML = ''; },` |
| 472 | 5 | silent catch | `public/js/export.js:100` | `} catch (_) {}` |
| 473 | 5 | silent catch | `public/js/export.js:121` | `} catch (_) { /* never break the page's own fetch */ }` |
| 474 | 5 | silent catch | `public/js/iv-oi-ema-view.js:280` | `function destroy() { try { if (CH.main) CH.main.remove(); if (CH.prem) CH.prem.remove(); } catch (e) { /* gone` |
| 475 | 5 | silent catch | `public/js/iv-oi-ema-view.js:363` | `try { CH.main.timeScale().subscribeVisibleTimeRangeChange(function (r) { if (r && CH.prem) try { CH.prem.timeS` |
| 476 | 5 | silent catch | `public/js/iv-oi-ema-view.js:363` | `try { CH.main.timeScale().subscribeVisibleTimeRangeChange(function (r) { if (r && CH.prem) try { CH.prem.timeS` |
| 477 | 5 | silent catch | `public/js/iv-oi-ema-view.js:397` | `window.addEventListener('resize', function () { if (CH.main) { try { CH.main.applyOptions({ width: $('chMain')` |
| 478 | 5 | silent catch | `public/js/iv-oi-ema-view.js:409` | `} catch (e) { /* a bad frame is skipped */ }` |
| 479 | 5 | silent catch | `public/js/iv-oi-ema-view.js:411` | `} catch (e) { /* no SSE: the 60-s refresh below still runs */ }` |
| 480 | 5 | silent catch | `public/js/links.js:132` | `} catch (e) { /* a broken deep link must never break the page it opens */ }` |
| 481 | 5 | silent catch | `public/js/market-day.js:17` | `try { document.dispatchEvent(new Event('agmarket')); } catch (_) {}` |
| 482 | 5 | silent catch | `public/js/market-day.js:19` | `} catch (_) {}` |
| 483 | 5 | silent catch | `public/js/rail.js:405` | `} catch (e) {` |
| 484 | 5 | silent catch | `public/js/table-sort.js:15` | `const store = { get(k) { try { return JSON.parse(localStorage.getItem(k) \|\| 'null'); } catch (_) { return nu` |
| 485 | 5 | silent catch | `public/js/theme.js:4` | `try { const saved = localStorage.getItem('ag-interface-theme'); if (saved === 'light' \|\| saved === 'dark') t` |
| 486 | 5 | silent catch | `public/js/ticker.js:224` | `if (!window.AGMarket) { try { var sc = document.createElement('script'); sc.src = '/js/market-day.js'; documen` |
| 487 | 5 | silent catch | `public/js/ui-chart.js:98` | `var j = null; try { j = JSON.parse(t); } catch (e) { /* not JSON */ }` |
| 488 | 5 | silent catch | `public/js/ui-chart.js:202` | `try { history.replaceState(history.state, '', location.pathname + location.search + '#chart=' + q.replace(/^sy` |
| 489 | 5 | silent catch | `public/js/ui-chart.js:233` | `try { if (/^#chart=/.test(location.hash)) history.replaceState(history.state, '', location.pathname + location` |
| 490 | 5 | silent catch | `public/js/ui-chart.js:235` | `if (typeof ST.opts.onClose === 'function') try { ST.opts.onClose(); } catch (e) { /* page hook */ }` |
| 491 | 5 | silent catch | `public/js/ui-chart.js:368` | `try { if (CH.main) CH.main.remove(); } catch (e) { /* gone */ }` |
| 492 | 5 | silent catch | `public/js/ui-chart.js:369` | `try { if (CH.prem) CH.prem.remove(); } catch (e) { /* gone */ }` |
| 493 | 5 | silent catch | `public/js/ui-chart.js:578` | `CH.main.timeScale().subscribeVisibleTimeRangeChange(function (r) { if (r && CH.prem) try { CH.prem.timeScale()` |
| 494 | 5 | silent catch | `public/js/ui-chart.js:580` | `} catch (e) { /* older lib */ }` |
| 495 | 5 | silent catch | `public/js/ui-help.js:245` | `try { el.scrollIntoView({ block: 'nearest' }); } catch (e) { /* old browser */ }` |
| 496 | 5 | silent catch | `public/js/ui-kit.js:317` | `function run() { if (stopped) return; clearTimeout(t); if (!document.hidden) { try { fn(); } catch (e) { /* th` |
| 497 | 5 | unvalidated read | `reels.js:127` | `try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return new Set((j.holidays \|\| []).map((h) => (typ` |
| 498 | 5 | unvalidated read | `reels.js:198` | `try { const obj = JSON.parse(fs.readFileSync(abs, 'utf8')); this._json.set(abs, { key, obj }); return obj; }` |
| 499 | 5 | unvalidated read | `reversal-engine.js:228` | `try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { rows = []; }` |
| 500 | 5 | unvalidated read | `reversal-engine.js:604` | `let d; try { d = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()); } catch (_) { continue; }` |
| 501 | 5 | unvalidated read | `reversal-engine.js:617` | `const rows = JSON.parse(fs.readFileSync(f, 'utf8'));` |
| 502 | 5 | silent catch | `reversal-engine.js:698` | `for (const dir of STOCK_DIRS) { try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.json.gz')) names.a` |
| 503 | 5 | silent catch | `reversal-engine.js:761` | `try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l) { try { seen.add(JSON.parse(l).id); } cat` |
| 504 | 5 | silent catch | `reversal-engine.js:761` | `try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l) { try { seen.add(JSON.parse(l).id); } cat` |
| 505 | 5 | unvalidated read | `reversal-engine.js:774` | `try { bt = JSON.parse(fs.readFileSync(opts.resultFile \|\| RESULT_FILE, 'utf8')); } catch (e) { btWhy = 'no ba` |
| 506 | 5 | silent catch | `reversal-engine.js:778` | `for (const f of files) for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) { if (!l) conti` |
| 507 | 5 | silent catch | `scanner-health.js:30` | `let F = null; try { const f = require('./dhan-tick-feed').peek(); F = f ? f.status() : null; } catch (_) {}` |
| 508 | 5 | raw write | `signal-health.js:119` | `else fs.writeFileSync(path, JSON.stringify(payload, null, 2));   // injected fake: no atomicity to give` |
| 509 | 5 | unvalidated read | `signal-health.js:151` | `try { raw = JSON.parse(fs.readFileSync(path, 'utf8')); } catch (_) { raw = null; }` |
| 510 | 5 | unvalidated read | `stock-hl.js:56` | `try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return new Set((j.holidays \|\| []).map((h) => h.da` |
| 511 | 5 | silent catch | `strangle-engine.js:299` | `} catch (_) { /* logging must never break a trade close */ }` |
| 512 | 5 | silent catch | `strangle-engine.js:383` | `if (this.onTrade) try { this.onTrade('SELL_OPEN', { ...entry }); } catch (_) {}` |
| 513 | 5 | silent catch | `strangle-engine.js:414` | `suggestion: '${tested} side tested — roll the untested ${untested.toUpperCase()} closer to re-center delta & a` |
| 514 | 5 | silent catch | `strangle-engine.js:468` | `try { this._ftLogger.logTrade(tradeWithDate); } catch (_) {}` |
| 515 | 5 | silent catch | `strangle-engine.js:470` | `if (this.onTrade) try { this.onTrade('SELL_CLOSE', { ...closed }); } catch (_) {}` |
| 516 | 5 | silent catch | `two-side.js:89` | `try { ban = await sources.banList(); } catch (_) {}` |
| 517 | 5 | silent catch | `two-side.js:90` | `try { dealsAll = await sources.deals(); } catch (_) {}` |
| 518 | 5 | silent catch | `two-side.js:91` | `try { research = await sources.research(); } catch (_) {}` |
| 519 | 5 | silent catch | `upstox-tick-feed.js:138` | `} catch (_) {}` |
| 520 | 5 | silent catch | `upstox-tick-feed.js:143` | `} catch (_) {}` |
| 521 | 5 | silent catch | `upstox-tick-feed.js:241` | `for (const c of this.conns) if (c) { clearTimeout(c.retryTimer); c.retryTimer = null; c.closing = true; if (c.` |
| 522 | 5 | silent catch | `upstox-tick-feed.js:259` | `const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (_) {}` |
| 523 | 5 | silent catch | `upstox-tick-feed.js:296` | `const ping = setInterval(() => { if (c.ws !== ws \|\| !c.open) { clearInterval(ping); return; } try { ws.ping(` |
| 524 | 5 | silent catch | `writing-flow.js:343` | `if (X.src === 'INDEX') { try { const s = require('./instrument-registry').step(X.sym); if (s > 0) return s; } ` |
| 525 | 5 | silent catch | `writing-flow.js:661` | `let files = []; try { files = fs.readdirSync(this.dir).filter((f) => /^outcomes-\d{4}-\d{2}-\d{2}\.jsonl$/.tes` |
| 526 | 5 | silent catch | `writing-flow.js:680` | `try { const dc = require('./dhan-contracts'); const r = dc.contracts(sym, { today: expiry \|\| undefined }).fi` |
| 527 | 5 | silent catch | `writing-flow.js:681` | `try { const v = require('./nse-sources').lotOf(sym); if (v > 0) return v; } catch (_) {}` |
| 528 | 5 | silent catch | `writing-flow.js:686` | `const out = []; for (const l of txt.split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch (_` |
| 529 | 5 | silent catch | `writing-flow.js:699` | `} catch (_) { /* option-config missing or a key not in its schema: loadConfig() falls back to the spec default` |
| 530 | 5 (ctx) | silent catch | `server.js:1029` | `} catch (_) { /* use cached */ }` |
| 531 | 5 (ctx) | silent catch | `server.js:1041` | `} catch (_) { /* use cached */ }` |
| 532 | 5 (ctx) | silent catch | `server.js:3224` | `} catch (_) { /* never crash on monitor */ }` |
| 533 | 5 (ctx) | silent catch | `server.js:4152` | `} catch (_) { /* use last known */ }` |
| 534 | 5 (ctx) | silent catch | `server.js:5402` | `} catch (_) {}` |
| 535 | 5 (ctx) | silent catch | `server.js:5435` | `} catch (_) {}` |
| 536 | 5 (ctx) | silent catch | `server.js:5738` | `} catch (_) { /* try previous day */ }` |
| 537 | 5 (ctx) | silent catch | `server.js:6874` | `let cndl = null; try { cndl = await _orbCandlesForDate(inst, ds); } catch (_) {}` |
| 538 | 5 (ctx) | silent catch | `server.js:6929` | `let cndl = null; try { cndl = await _orbCandlesForDate(inst, ds); } catch (_) {}` |
| 539 | 5 (ctx) | silent catch | `server.js:7439` | `} catch (_) {}` |
| 540 | 5 (ctx) | silent catch | `server.js:7661` | `} catch (_) { /* context is best-effort; a missing anchor yields UNKNOWN, never a pass */ }` |
| 541 | 5 (ctx) | silent catch | `server.js:7694` | `if (!spot) { try { spot = await meta.priceGetter(); } catch (_) {} }` |
| 542 | 5 (ctx) | silent catch | `server.js:10345` | `try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey']); } catch (_) {}` |
| 543 | 5 (ctx) | silent catch | `server.js:11943` | `} catch (_) { /* file missing → skip */ }` |
| 544 | 5 (ctx) | silent catch | `server.js:13482` | `try { const exp = (gammaBlastEngine.status().detect \|\| {})[inst]?.expiry; if (exp) dte = Math.max(0.5, (Date` |
| 545 | 5 (ctx) | silent catch | `server.js:14502` | `try { prev = fs2.readFileSync(file, 'utf8'); } catch (_) {}` |
| 546 | 5 (ctx) | raw write | `server.js:14510` | `fs2.writeFileSync(file, b.body);` |
