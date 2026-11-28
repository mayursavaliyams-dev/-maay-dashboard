# perf-budget sites 2026-11-24 (ORDER-1905 item 4)
Full list = generated PERF-DEBT.md (59 writes / 72 reads / 273 catches vs baseline 59/72/247). perf-budget red on catches is a KNOWN failure; baseline NOT changed. server.js sites other than the two read sites stay owner review.

# PERF-DEBT — every raw write, unvalidated read and silent catch in the runtime code

Generated 2026-11-24 by `node tools/perf-debt-report.js` from `test/perf-scan.js` — the same scope and patterns as
`test/perf-budget.test.js`, so these numbers ARE the test's numbers. Do not edit by hand: fix a batch, lower
`test/perf-debt-baseline.json` (lower only), re-run the generator, commit the three together.

Scope: `server.js` + every file its static require graph reaches (tools/ scripts/ test/ deprecated/ vendor/ excluded) + `public/js/**`.

## Totals (Measured)

| kind | count now | baseline (ratchet) | hard limit (target) |
|---|---|---|---|
| raw write | **59** | 59 | 10 |
| unvalidated read | **72** | 72 | 13 |
| silent catch | **273** | 247 | 112 |
| all | **404** | | |

## By risk tier

| tier | what | raw write | unvalidated read | silent catch | total | of which server.js |
|---|---|---|---|---|---|---|
| 1 | order path | 0 | 0 | 0 | 0 | 0 |
| 2 | risk engine | 0 | 0 | 0 | 0 | 0 |
| 3 | alerts | 0 | 0 | 0 | 0 | 0 |
| 4 | data writers | 9 | 2 | 5 | 16 | 16 |
| 5 | everything else | 50 | 70 | 268 | 388 | 15 |

Tier of a file = its name. `server.js` holds every tier, so each server.js site is tiered by the code around it (the hit line and
the 40 lines above, nearest marker wins) — marked **(ctx)**: an Estimate, re-check it when the batch is opened.
Tier 1-2 files in scope with NO site (Verified, same scan): `afternoon-engine.js`, `amibroker-bridge.js`, `broker-connector.js`, `connector-select.js`, `dhan-connector.js`, `event-risk-filter.js`, `execution-config.js`, `execution-engine.js`, `flatten.js`, `limit-order-engine.js`, `live-permission.js`, `live-supervisor-wiring.js`, `live-supervisor.js`, `margin-calculator.js`, `margin-monitor.js`, `margin-optimiser.js`, `order-breaker.js`, `place-guarded.js`, `positions-book.js`, `risk-config.js`, `risk-guard.js`, `risk-manager.js`, `risk-module.js`, `risk-state.js`, `stop-loss.js`, `upstox-connector.js`.

## Fix plan

- **17 batches of ~25**, one per evening **after 16:00 IST** (market closed; no restart needed to fix code, the restart
  rule in WORKLOCK.md still applies). Order: tier, then file (a file is fixed and tested as one unit), then line.
- Tiers 1-3 hold **0** sites, so all of them are in batches 1 and 2.
- Per batch: fix → `node test/perf-budget.test.js` (it FAILS until the baseline is lowered to the new counts: that is the click of the
  ratchet) → lower `test/perf-debt-baseline.json` → `npm test` → regenerate this file → **one local commit** (never push).
- Fix per kind: raw write → safe-write writeFileAtomicSync / writeJsonSync (tmp + fsync + rename); unvalidated read → readJsonSync (or read → try JSON.parse, ENOENT vs corrupt told apart, fail closed); silent catch → name the failure: count + log it (server.js _noteCatch pattern), or rethrow; keep the fallback.
  A comment inside an empty catch does not count as a fix: the scan strips comments.
- `server.js`: S1's file (WORKLOCK: "catch/timer cleanup"). The July rule called it protected; the owner approving a batch list
  that contains server.js lines is the approval package. Backup first, as for every file.
- `public/js/*` sites (7, 0 of them in batches 1-2) are S2's files (WORKLOCK): S1 hands them to S2 in the WORKLOCK queue and does not edit them;
  the batch's baseline is lowered only by what was actually fixed.

### Batch 1 (25 sites) — `server.js` ×16, `agents-engine.js` ×2, `ai-agent.js` ×1, `ai-keys.js` ×2, `ami-feed.js` ×4

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 1 | 4 (ctx) | raw write | `server.js:949` | `fs.writeFileSync(tmp, JSON.stringify(Object.assign({ savedAt: new Date().toISOString() }, next), null, 2));` |
| 2 | 4 (ctx) | raw write | `server.js:1347` | `fs2.writeFileSync(path2.join(_optHLDir, '${date}.json'), JSON.stringify(out));` |
| 3 | 4 (ctx) | raw write | `server.js:1413` | `fs2.writeFileSync(path2.join(_optCandDir, '${day}.json'), JSON.stringify({ date: day, savedAt: Date.now(), ser` |
| 4 | 4 (ctx) | silent catch | `server.js:2388` | `} catch (_) { /* use cached */ }` |
| 5 | 4 (ctx) | raw write | `server.js:2526` | `_persistFs.writeFileSync(_persistPath, JSON.stringify({` |
| 6 | 4 (ctx) | raw write | `server.js:5491` | `fs.writeFileSync(CONFIG_OVERRIDE_PATH, JSON.stringify(merged, null, 2));` |
| 7 | 4 (ctx) | silent catch | `server.js:5504` | `} catch (_) {}` |
| 8 | 4 (ctx) | raw write | `server.js:6152` | `_fs2.writeFileSync(_path.resolve('./data/eod-${dayStr}.json'), JSON.stringify(s, null, 2));` |
| 9 | 4 (ctx) | raw write | `server.js:11645` | `try { _sigFs.writeFileSync(_VRP_PATH, JSON.stringify(vrpMonitor.toJSON(), null, 2)); } catch (e) { _noteCatch(` |
| 10 | 4 (ctx) | raw write | `server.js:11666` | `function _persistSignalPaper() { try { _sigFs.writeFileSync(_SIG_PAPER_PATH, JSON.stringify(signalPaperEngine.` |
| 11 | 4 (ctx) | raw write | `server.js:15067` | `require('fs').writeFileSync(file, b.body);` |
| 12 | 4 (ctx) | unvalidated read | `server.js:15671` | `const snap = days.length ? JSON.parse(_naFs.readFileSync(_naPath.join(dir, days[days.length - 1]), 'utf8')) : ` |
| 13 | 4 (ctx) | silent catch | `server.js:15673` | `try { for (const s of JSON.parse(_naFs.readFileSync(require('./data-paths.js').dataPath('stock-universe.json',` |
| 14 | 4 (ctx) | unvalidated read | `server.js:15673` | `try { for (const s of JSON.parse(_naFs.readFileSync(require('./data-paths.js').dataPath('stock-universe.json',` |
| 15 | 4 (ctx) | silent catch | `server.js:15831` | `try { _readonlyPoolIPC?.stop(); } catch (_) {}` |
| 16 | 4 (ctx) | silent catch | `server.js:15846` | `} catch (_) {}` |
| 17 | 5 | silent catch | `agents-engine.js:852` | `try { this.onLearn({ inst, decision: pos.side === 'CE' ? 'BUY' : 'SELL', result: pnl > 0 ? 'WIN' : 'LOSS', fac` |
| 18 | 5 | silent catch | `agents-engine.js:956` | `try { split = require('./bt-paper-audit').splitPlausible(raw); } catch (_) { /* audit unavailable → raw, said ` |
| 19 | 5 | silent catch | `ai-agent.js:148` | `} catch (_) { /* keep default */ }` |
| 20 | 5 | silent catch | `ai-keys.js:86` | `catch (_) { /* on Windows the 0600 mode is advisory; the write above already applied it best-effort */ }` |
| 21 | 5 | silent catch | `ai-keys.js:212` | `try { const b = (process.env.ANTHROPIC_BASE_URL \|\| '').trim(); if (b) { const u = new URL(b); if (u.protocol` |
| 22 | 5 | silent catch | `ami-feed.js:96` | `try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); for (const L of j.lists \|\| []) for (const s of` |
| 23 | 5 | unvalidated read | `ami-feed.js:96` | `try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); for (const L of j.lists \|\| []) for (const s of` |
| 24 | 5 | silent catch | `ami-feed.js:102` | `try { if (cal && !cal.isTradingDay(d)) return cal.prevTradingDay(d); } catch (_) {}` |
| 25 | 5 | silent catch | `ami-feed.js:162` | `if (notify) { try { notify('AmiBroker + bot agree: ${r.symbol} ${r.side} ${r.score}/10 (${r.sign})\n${a.ami}\n` |

### Batch 2 (25 sites) — `ami-signals.js` ×7, `auth.js` ×1, `autochart.js` ×1, `blast-ladder.js` ×9, `bounce-engine.js` ×2, `bt-big-multiplier.js` ×4, `bt-board-meetings-history.js` ×1

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 26 | 5 | silent catch | `ami-signals.js:75` | `try { mtime = fs.statSync(file).mtimeMs; } catch (_) {}` |
| 27 | 5 | silent catch | `ami-signals.js:77` | `} catch (_) { /* half-written file — try the next one */ }` |
| 28 | 5 | silent catch | `ami-signals.js:281` | `try { fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), deadList.join('\n') + '\n'); wrot` |
| 29 | 5 | raw write | `ami-signals.js:281` | `try { fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), deadList.join('\n') + '\n'); wrot` |
| 30 | 5 | silent catch | `ami-signals.js:293` | `} catch (_) { /* fall through to the pre-v4 method */ }` |
| 31 | 5 | raw write | `ami-signals.js:315` | `fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), dead.join('\n') + '\n');` |
| 32 | 5 | silent catch | `ami-signals.js:317` | `} catch (_) {}` |
| 33 | 5 | silent catch | `auth.js:73` | `} catch (_) {}` |
| 34 | 5 | unvalidated read | `autochart.js:45` | `try { c = JSON.parse(fs.readFileSync(f, 'utf8')); }` |
| 35 | 5 | silent catch | `blast-ladder.js:178` | `const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T` |
| 36 | 5 | silent catch | `blast-ladder.js:196` | `let l = null; try { l = live(sym); } catch (_) {}` |
| 37 | 5 | unvalidated read | `blast-ladder.js:207` | `const j = JSON.parse(fs.readFileSync(path.join(btstDir, f), 'utf8'));` |
| 38 | 5 | silent catch | `blast-ladder.js:210` | `} catch (_) {}` |
| 39 | 5 | unvalidated read | `blast-ladder.js:220` | `let cfg; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (e) { S.lastError = 'watchlist file` |
| 40 | 5 | silent catch | `blast-ladder.js:235` | `let age = null; try { const a = master().age && master().age(); age = a && a.exists ? '${a.hours} h old' : nul` |
| 41 | 5 | silent catch | `blast-ladder.js:252` | `try { writeFileAtomicSync(path.join(logDir, '${target}.json'), JSON.stringify({ at: new Date(t).toISOString(),` |
| 42 | 5 | silent catch | `blast-ladder.js:257` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 43 | 5 | unvalidated read | `blast-ladder.js:257` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 44 | 5 | silent catch | `bounce-engine.js:154` | `if (this.onTrade) try { this.onTrade('BUY', { ...st.pos, key }); } catch (_) {}` |
| 45 | 5 | silent catch | `bounce-engine.js:192` | `if (this.onTrade) try { this.onTrade('SELL', { ...closed, key }); } catch (_) {}` |
| 46 | 5 | raw write | `bt-big-multiplier.js:274` | `if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); unzipFirst(b); fs.writeFileSync(f, b); log('${ymd} o` |
| 47 | 5 | raw write | `bt-big-multiplier.js:274` | `if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); unzipFirst(b); fs.writeFileSync(f, b); log('${ymd} o` |
| 48 | 5 | raw write | `bt-big-multiplier.js:286` | `fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(R, null, 1));` |
| 49 | 5 | unvalidated read | `bt-big-multiplier.js:294` | `try { res.json({ ok: true, ...JSON.parse(fs.readFileSync(file, 'utf8')) }); }` |
| 50 | 5 | raw write | `bt-board-meetings-history.js:213` | `const writeAtomic = (f, s) => { fs.writeFileSync(f + '.tmp', s); fs.renameSync(f + '.tmp', f); };` |

### Later batches

| batch | tiers | files |
|---|---|---|
| 3 | 5 | `bt-board-meetings-history.js` ×4, `bt-buylow-trail.js` ×1, `bt-gex-vs-vix.js` ×3, `bt-paper-audit.js` ×1, `bt-signal-accuracy.js` ×2, `bt-validate.js` ×1, `btst.js` ×7, `buylow-engine.js` ×2, `buzz-lane.js` ×4 |
| 4 | 5 | `buzz-lane.js` ×1, `buzz-lane.mount.js` ×1, `claude-ai.js` ×1, `consolidate-ami-signals.js` ×1, `data-explorer-mount.js` ×2, `data-panel.js` ×3, `dhan-auth.js` ×3, `dhan-contracts.js` ×1, `dhan-rate.js` ×1, `dhan-tick-feed.js` ×2, `early915/mount.js` ×1, `ema-cross.js` ×8 |
| 5 | 5 | `ema-cross.js` ×14, `ema-fast/state.js` ×1, `ema-scanner/index.js` ×10 |
| 6 | 5 | `ema-scanner/ivoi.js` ×4, `ema-scanner/upstox-history.js` ×4, `ema-x.js` ×14, `event-engine.js` ×3 |
| 7 | 5 | `event-engine.js` ×1, `expiry-roll.js` ×10, `fast-news.js` ×6, `fivepaisa.js` ×8 |
| 8 | 5 | `fivepaisa.js` ×7, `fno-2x.js` ×3, `fo-watch.js` ×1, `fraud-radar.js` ×2, `gamma-blast-engine.js` ×2, `gamma-blast-v2.js` ×8, `global-market.js` ×1, `google-mailbox.js` ×1 |
| 9 | 5 | `google-mailbox.js` ×3, `iv-oi-ema.js` ×3, `iv-oi-ema.mount.js` ×3, `market-calendar.js` ×2, `master-task.js` ×2, `news-details.js` ×1, `news-diagram.js` ×11 |
| 10 | 5 | `news-diagram.js` ×2, `news-diagram.mount.js` ×9, `news-engine.js` ×2, `news-engine/engines/news/store.js` ×1, `news-panel.js` ×7, `news-speed.js` ×4 |
| 11 | 5 | `news-speed.js` ×4, `nse-sources.js` ×4, `oi-mismatch.js` ×9, `oi-panel.js` ×8 |
| 12 | 5 | `oi-panel.js` ×7, `oneside/mount.js` ×1, `oneside/tracker.js` ×1, `opt-watch.js` ×3, `option-atl.js` ×4, `option-config.js` ×1, `option-orb.js` ×8 |
| 13 | 5 | `option-orb.js` ×1, `option-strategy.js` ×13, `option-watchlist.js` ×2, `orb-scanner.js` ×9 |
| 14 | 5 | `orb-scanner.js` ×16, `origin-feeds.js` ×5, `pine-converter.js` ×2, `preflight-credentials.js` ×1, `public/js/all-trades.js` ×1 |
| 15 | 5 | `public/js/ami-export-panel.js` ×1, `public/js/dhan-live-options.js` ×4, `public/js/index-diagram.js` ×1, `reels.js` ×2, `reversal-engine.js` ×8, `scanner-health.js` ×1, `signal-health.js` ×2, `stock-hl.js` ×1, `strangle-engine.js` ×5 |
| 16 | 5 | `two-side.js` ×3, `upstox-tick-feed.js` ×5, `writing-flow.js` ×6, `server.js` ×11 |
| 17 | 5 | `server.js` ×4 |

## Every site

### Tier 1 — order path (0)

_none_

### Tier 2 — risk engine (0)

_none_

### Tier 3 — alerts (0)

_none_

### Tier 4 — data writers (16)

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 1 | 4 (ctx) | raw write | `server.js:949` | `fs.writeFileSync(tmp, JSON.stringify(Object.assign({ savedAt: new Date().toISOString() }, next), null, 2));` |
| 2 | 4 (ctx) | raw write | `server.js:1347` | `fs2.writeFileSync(path2.join(_optHLDir, '${date}.json'), JSON.stringify(out));` |
| 3 | 4 (ctx) | raw write | `server.js:1413` | `fs2.writeFileSync(path2.join(_optCandDir, '${day}.json'), JSON.stringify({ date: day, savedAt: Date.now(), ser` |
| 4 | 4 (ctx) | silent catch | `server.js:2388` | `} catch (_) { /* use cached */ }` |
| 5 | 4 (ctx) | raw write | `server.js:2526` | `_persistFs.writeFileSync(_persistPath, JSON.stringify({` |
| 6 | 4 (ctx) | raw write | `server.js:5491` | `fs.writeFileSync(CONFIG_OVERRIDE_PATH, JSON.stringify(merged, null, 2));` |
| 7 | 4 (ctx) | silent catch | `server.js:5504` | `} catch (_) {}` |
| 8 | 4 (ctx) | raw write | `server.js:6152` | `_fs2.writeFileSync(_path.resolve('./data/eod-${dayStr}.json'), JSON.stringify(s, null, 2));` |
| 9 | 4 (ctx) | raw write | `server.js:11645` | `try { _sigFs.writeFileSync(_VRP_PATH, JSON.stringify(vrpMonitor.toJSON(), null, 2)); } catch (e) { _noteCatch(` |
| 10 | 4 (ctx) | raw write | `server.js:11666` | `function _persistSignalPaper() { try { _sigFs.writeFileSync(_SIG_PAPER_PATH, JSON.stringify(signalPaperEngine.` |
| 11 | 4 (ctx) | raw write | `server.js:15067` | `require('fs').writeFileSync(file, b.body);` |
| 12 | 4 (ctx) | unvalidated read | `server.js:15671` | `const snap = days.length ? JSON.parse(_naFs.readFileSync(_naPath.join(dir, days[days.length - 1]), 'utf8')) : ` |
| 13 | 4 (ctx) | silent catch | `server.js:15673` | `try { for (const s of JSON.parse(_naFs.readFileSync(require('./data-paths.js').dataPath('stock-universe.json',` |
| 14 | 4 (ctx) | unvalidated read | `server.js:15673` | `try { for (const s of JSON.parse(_naFs.readFileSync(require('./data-paths.js').dataPath('stock-universe.json',` |
| 15 | 4 (ctx) | silent catch | `server.js:15831` | `try { _readonlyPoolIPC?.stop(); } catch (_) {}` |
| 16 | 4 (ctx) | silent catch | `server.js:15846` | `} catch (_) {}` |

### Tier 5 — everything else (388)

| # | tier | kind | file:line | code (trimmed) |
|---|---|---|---|---|
| 17 | 5 | silent catch | `agents-engine.js:852` | `try { this.onLearn({ inst, decision: pos.side === 'CE' ? 'BUY' : 'SELL', result: pnl > 0 ? 'WIN' : 'LOSS', fac` |
| 18 | 5 | silent catch | `agents-engine.js:956` | `try { split = require('./bt-paper-audit').splitPlausible(raw); } catch (_) { /* audit unavailable → raw, said ` |
| 19 | 5 | silent catch | `ai-agent.js:148` | `} catch (_) { /* keep default */ }` |
| 20 | 5 | silent catch | `ai-keys.js:86` | `catch (_) { /* on Windows the 0600 mode is advisory; the write above already applied it best-effort */ }` |
| 21 | 5 | silent catch | `ai-keys.js:212` | `try { const b = (process.env.ANTHROPIC_BASE_URL \|\| '').trim(); if (b) { const u = new URL(b); if (u.protocol` |
| 22 | 5 | silent catch | `ami-feed.js:96` | `try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); for (const L of j.lists \|\| []) for (const s of` |
| 23 | 5 | unvalidated read | `ami-feed.js:96` | `try { const j = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); for (const L of j.lists \|\| []) for (const s of` |
| 24 | 5 | silent catch | `ami-feed.js:102` | `try { if (cal && !cal.isTradingDay(d)) return cal.prevTradingDay(d); } catch (_) {}` |
| 25 | 5 | silent catch | `ami-feed.js:162` | `if (notify) { try { notify('AmiBroker + bot agree: ${r.symbol} ${r.side} ${r.score}/10 (${r.sign})\n${a.ami}\n` |
| 26 | 5 | silent catch | `ami-signals.js:75` | `try { mtime = fs.statSync(file).mtimeMs; } catch (_) {}` |
| 27 | 5 | silent catch | `ami-signals.js:77` | `} catch (_) { /* half-written file — try the next one */ }` |
| 28 | 5 | silent catch | `ami-signals.js:281` | `try { fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), deadList.join('\n') + '\n'); wrot` |
| 29 | 5 | raw write | `ami-signals.js:281` | `try { fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), deadList.join('\n') + '\n'); wrot` |
| 30 | 5 | silent catch | `ami-signals.js:293` | `} catch (_) { /* fall through to the pre-v4 method */ }` |
| 31 | 5 | raw write | `ami-signals.js:315` | `fs.writeFileSync(path.join(EXPORT_DIR, 'options', 'dead_symbols.txt'), dead.join('\n') + '\n');` |
| 32 | 5 | silent catch | `ami-signals.js:317` | `} catch (_) {}` |
| 33 | 5 | silent catch | `auth.js:73` | `} catch (_) {}` |
| 34 | 5 | unvalidated read | `autochart.js:45` | `try { c = JSON.parse(fs.readFileSync(f, 'utf8')); }` |
| 35 | 5 | silent catch | `blast-ladder.js:178` | `const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T` |
| 36 | 5 | silent catch | `blast-ladder.js:196` | `let l = null; try { l = live(sym); } catch (_) {}` |
| 37 | 5 | unvalidated read | `blast-ladder.js:207` | `const j = JSON.parse(fs.readFileSync(path.join(btstDir, f), 'utf8'));` |
| 38 | 5 | silent catch | `blast-ladder.js:210` | `} catch (_) {}` |
| 39 | 5 | unvalidated read | `blast-ladder.js:220` | `let cfg; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (e) { S.lastError = 'watchlist file` |
| 40 | 5 | silent catch | `blast-ladder.js:235` | `let age = null; try { const a = master().age && master().age(); age = a && a.exists ? '${a.hours} h old' : nul` |
| 41 | 5 | silent catch | `blast-ladder.js:252` | `try { writeFileAtomicSync(path.join(logDir, '${target}.json'), JSON.stringify({ at: new Date(t).toISOString(),` |
| 42 | 5 | silent catch | `blast-ladder.js:257` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 43 | 5 | unvalidated read | `blast-ladder.js:257` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 44 | 5 | silent catch | `bounce-engine.js:154` | `if (this.onTrade) try { this.onTrade('BUY', { ...st.pos, key }); } catch (_) {}` |
| 45 | 5 | silent catch | `bounce-engine.js:192` | `if (this.onTrade) try { this.onTrade('SELL', { ...closed, key }); } catch (_) {}` |
| 46 | 5 | raw write | `bt-big-multiplier.js:274` | `if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); unzipFirst(b); fs.writeFileSync(f, b); log('${ymd} o` |
| 47 | 5 | raw write | `bt-big-multiplier.js:274` | `if (r.ok) { const b = Buffer.from(await r.arrayBuffer()); unzipFirst(b); fs.writeFileSync(f, b); log('${ymd} o` |
| 48 | 5 | raw write | `bt-big-multiplier.js:286` | `fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(R, null, 1));` |
| 49 | 5 | unvalidated read | `bt-big-multiplier.js:294` | `try { res.json({ ok: true, ...JSON.parse(fs.readFileSync(file, 'utf8')) }); }` |
| 50 | 5 | raw write | `bt-board-meetings-history.js:213` | `const writeAtomic = (f, s) => { fs.writeFileSync(f + '.tmp', s); fs.renameSync(f + '.tmp', f); };` |
| 51 | 5 | unvalidated read | `bt-board-meetings-history.js:264` | `try { return JSON.parse(fs.readFileSync(cacheFile(ym), 'utf8')); } catch (_) { return null; }` |
| 52 | 5 | silent catch | `bt-board-meetings-history.js:623` | `try { files = fs.readdirSync(STK_DIR).filter((f) => /^stk-\d{8}\.csv\.gz$/.test(f)).sort(); } catch (_) { /* a` |
| 53 | 5 | silent catch | `bt-board-meetings-history.js:996` | `try { probeRes = JSON.parse(fs.readFileSync(PROBE_OUT, 'utf8')); } catch (_) { /* not probed */ }` |
| 54 | 5 | unvalidated read | `bt-board-meetings-history.js:996` | `try { probeRes = JSON.parse(fs.readFileSync(PROBE_OUT, 'utf8')); } catch (_) { /* not probed */ }` |
| 55 | 5 | unvalidated read | `bt-buylow-trail.js:187` | `try { day = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { continue; }` |
| 56 | 5 | unvalidated read | `bt-gex-vs-vix.js:75` | `try { const j = JSON.parse(fs.readFileSync(path, 'utf8')); return Array.isArray(j) ? j : (Array.isArray(j.rows` |
| 57 | 5 | silent catch | `bt-gex-vs-vix.js:83` | `try { fs.writeFileSync(path, JSON.stringify(rows, null, 2)); } catch (_) {}` |
| 58 | 5 | raw write | `bt-gex-vs-vix.js:83` | `try { fs.writeFileSync(path, JSON.stringify(rows, null, 2)); } catch (_) {}` |
| 59 | 5 | unvalidated read | `bt-paper-audit.js:82` | `const j = JSON.parse(fs.readFileSync(f, 'utf8'));` |
| 60 | 5 | unvalidated read | `bt-signal-accuracy.js:44` | `cache.set(day, fs.existsSync(f) ? (JSON.parse(fs.readFileSync(f, 'utf8')).series \|\| {}) : null);` |
| 61 | 5 | unvalidated read | `bt-signal-accuracy.js:81` | `const doc = JSON.parse(fs.readFileSync(OUTCOMES, 'utf8'));` |
| 62 | 5 | raw write | `bt-validate.js:253` | `require('fs').writeFileSync('bt-data/result-validate.json', JSON.stringify({` |
| 63 | 5 | unvalidated read | `btst.js:61` | `function readJson(f, dflt) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return dflt; }` |
| 64 | 5 | silent catch | `btst.js:63` | `try { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.write` |
| 65 | 5 | raw write | `btst.js:63` | `try { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.write` |
| 66 | 5 | silent catch | `btst.js:149` | `try { const D = require('./dhan-tick-feed').peek(); if (D) out.push(['dhan', D]); } catch (_) {}` |
| 67 | 5 | silent catch | `btst.js:150` | `try { const U = require('./upstox-tick-feed').peek(); if (U && (!U.enabled \|\| U.enabled())) out.push(['upsto` |
| 68 | 5 | silent catch | `btst.js:165` | `try { const r = F.take(seg, rest, { noDepth: true }); for (const [id, q] of Object.entries(r.out \|\| {})) out` |
| 69 | 5 | silent catch | `btst.js:328` | `try { notify('BTST ${day} 15:05 — ${hot.length} contract(s) 7/7:\n' + hot.slice(0, 10).map((p) => '${p.side} $` |
| 70 | 5 | silent catch | `buylow-engine.js:286` | `if (typeof this.onTrade === 'function') { try { this.onTrade('OPEN', pos); } catch (_) { /* a hook must not lo` |
| 71 | 5 | silent catch | `buylow-engine.js:328` | `if (typeof this.onTrade === 'function') { try { this.onTrade('CLOSE', trade); } catch (_) { /* a hook must not` |
| 72 | 5 | unvalidated read | `buzz-lane.js:62` | `const c = JSON.parse(fs.readFileSync(file, 'utf8'));` |
| 73 | 5 | silent catch | `buzz-lane.js:137` | `const foSymbols = deps.foSymbols \|\| (() => { try { const x = require('./nse-sources').foSymbols(); if (x.len` |
| 74 | 5 | silent catch | `buzz-lane.js:276` | `for (const x of readTail(path.join(panelDir, '${d}.jsonl'), 'panel\|${d}')) { try { ingestPanelRow(x); } catch` |
| 75 | 5 | silent catch | `buzz-lane.js:277` | `for (const r of readTail(path.join(filingsDir, '${d}.jsonl'), 'filings\|${d}')) { try { ingestLoggerRow(r); } ` |
| 76 | 5 | silent catch | `buzz-lane.js:657` | `let files = 0; try { for (const n of fs.readdirSync(dir)) { const m = /^(posts\|changes\|events)-(\d{4}-\d{2}-` |
| 77 | 5 | silent catch | `buzz-lane.mount.js:31` | `let raw = ''; req.on('data', (c) => { raw += c; if (raw.length > 4000) req.destroy(); }); req.on('end', () => ` |
| 78 | 5 | silent catch | `claude-ai.js:30` | `} catch (_) { /* invalid URL: keep the default */ }` |
| 79 | 5 | raw write | `consolidate-ami-signals.js:42` | `fs.writeFileSync(OUT, JSON.stringify(out, null, 1));` |
| 80 | 5 | silent catch | `data-explorer-mount.js:257` | `} catch (_) { /* Missing move-watch evidence remains unavailable; never invent option facts. */ }` |
| 81 | 5 | silent catch | `data-explorer-mount.js:325` | `} catch (_) { /* Missing/unreadable ban evidence cannot fire a confirmed ban cell. */ }` |
| 82 | 5 | silent catch | `data-panel.js:66` | `const isMarket = deps.isMarket \|\| ((t) => { const m = minIST(t), w = new Date(t + IST).getUTCDay(); let hol ` |
| 83 | 5 | silent catch | `data-panel.js:147` | `function lines(day) { const out = []; try { for (const l of fs.readFileSync(path.join(dir, '${day}.jsonl'), 'u` |
| 84 | 5 | silent catch | `data-panel.js:147` | `function lines(day) { const out = []; try { for (const l of fs.readFileSync(path.join(dir, '${day}.jsonl'), 'u` |
| 85 | 5 | raw write | `dhan-auth.js:125` | `fs.writeFileSync(FILE(), JSON.stringify(row, null, 1), { mode: 0o600 });` |
| 86 | 5 | silent catch | `dhan-auth.js:231` | `let j = null; try { j = JSON.parse(body); } catch (_) { /* a non-JSON body is reported as text below */ }` |
| 87 | 5 | silent catch | `dhan-auth.js:301` | `let j = null; try { j = JSON.parse(body); } catch (_) { /* text is reported below */ }` |
| 88 | 5 | silent catch | `dhan-contracts.js:143` | `}).on('error', (e) => { try { fs.unlinkSync(tmp); } catch (_) {} reject(e); });` |
| 89 | 5 | silent catch | `dhan-rate.js:73` | `try { const c = callerOf(); const b = L.byCaller.get(c) \|\| { calls: 0, last: null }; b.calls++; b.last = Dat` |
| 90 | 5 | silent catch | `dhan-tick-feed.js:185` | `if (this.ws) { try { this.ws.close(1000, 'stop'); } catch (_) {} }` |
| 91 | 5 | silent catch | `dhan-tick-feed.js:255` | `try { ws.ping(); } catch (_) {}` |
| 92 | 5 | silent catch | `early915/mount.js:326` | `try { const b = sw.readJsonSync(boardFile(day), { fallback: null }); if (b) return res.json({ ok: true, live: ` |
| 93 | 5 | unvalidated read | `ema-cross.js:167` | `try { S.cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); }` |
| 94 | 5 | silent catch | `ema-cross.js:221` | `try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 95 | 5 | unvalidated read | `ema-cross.js:221` | `try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 96 | 5 | silent catch | `ema-cross.js:238` | `fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: yesterday, rows: rows.map((r) => [r.ts, r.open, r.high, ` |
| 97 | 5 | raw write | `ema-cross.js:238` | `fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: yesterday, rows: rows.map((r) => [r.ts, r.open, r.high, ` |
| 98 | 5 | unvalidated read | `ema-cross.js:258` | `const c = JSON.parse(fs.readFileSync(cacheFile(it), 'utf8'));` |
| 99 | 5 | silent catch | `ema-cross.js:272` | `try { const st = U.status(); if (st.used30m >= 0.6 * st.budget30m) { W.upPause = Date.now() + 60e3; return; } ` |
| 100 | 5 | silent catch | `ema-cross.js:284` | `try { const st = U.status(); if (st.used30m >= 0.6 * st.budget30m) { W.queue.unshift(q); W.qmap.set(q.key, q);` |
| 101 | 5 | silent catch | `ema-cross.js:358` | `} catch (_) {}` |
| 102 | 5 | silent catch | `ema-cross.js:359` | `try { const D = feed('dhan'); if (D) { anyLive = anyLive \|\| D.live(); D.want(seg, rest); const r = D.take(se` |
| 103 | 5 | silent catch | `ema-cross.js:363` | `try { const F = rest.length ? feed('5paisa') : null; if (F) { F.want(seg, rest); const r = F.take(seg, rest, {` |
| 104 | 5 | silent catch | `ema-cross.js:753` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 105 | 5 | unvalidated read | `ema-cross.js:753` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 106 | 5 | raw write | `ema-cross.js:761` | `fs.writeFileSync(tmp, JSON.stringify({ v: 1, lastDay: day, src: lane, rows: rows.map((r) => [r.ts, r.open, r.h` |
| 107 | 5 | silent catch | `ema-cross.js:798` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 108 | 5 | unvalidated read | `ema-cross.js:798` | `let cfg = null; try { cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 109 | 5 | raw write | `ema-cross.js:964` | `fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('ema-cross-${S.day}.json'), JSON.stringify({ day` |
| 110 | 5 | raw write | `ema-cross.js:971` | `fs.writeFileSync(tmp, JSON.stringify({ day: S.day, savedAt: Date.now(), lastClosed: S.closed.size ? Math.max(.` |
| 111 | 5 | unvalidated read | `ema-cross.js:975` | `try { const j = JSON.parse(fs.readFileSync(file('ema-cross-${day}.json'), 'utf8')); for (const a of j.alerts \` |
| 112 | 5 | silent catch | `ema-cross.js:979` | `S.notes.push('restored ${S.alerts.length} alerts (${S.stockAlerts.length} stock alerts, ${S.early.length} fast` |
| 113 | 5 | unvalidated read | `ema-cross.js:981` | `const j = JSON.parse(fs.readFileSync(file('ema-cross-candles-${day}.json'), 'utf8')); let n = 0;` |
| 114 | 5 | silent catch | `ema-cross.js:993` | `} catch (_) {}` |
| 115 | 5 | silent catch | `ema-fast/state.js:41` | `} catch (_) { /* corrupt file: try the previous one */ }` |
| 116 | 5 | raw write | `ema-scanner/index.js:80` | `try { fs.writeFileSync(f, body, { flag: 'wx' }); HELD.add(f); return { ok: true, file: f }; }` |
| 117 | 5 | silent catch | `ema-scanner/index.js:83` | `try { j = require('../safe-write').readJsonSync(f, { fallback: null }); age = Date.now() - fs.statSync(f).mtim` |
| 118 | 5 | raw write | `ema-scanner/index.js:85` | `try { fs.writeFileSync(f, body); HELD.add(f); return { ok: true, file: f, tookOver: j ? j.pid : null }; } catc` |
| 119 | 5 | silent catch | `ema-scanner/index.js:258` | `} catch (_) { /* a cache that cannot be tidied is still a cache */ }` |
| 120 | 5 | silent catch | `ema-scanner/index.js:1062` | `} catch (_) { /* a torn last line is skipped */ }` |
| 121 | 5 | silent catch | `ema-scanner/index.js:1275` | `if (lock.file && writer && (!st.lockTouchAt \|\| Date.now() - st.lockTouchAt > 30e3)) { st.lockTouchAt = Date.` |
| 122 | 5 | silent catch | `ema-scanner/index.js:1444` | `const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (_) { /* closed */ } }, cfg.live.sseHeartb` |
| 123 | 5 | silent catch | `ema-scanner/index.js:1551` | `return { tick, warmup, refreshBoard, report, writeReport, statusView, book, state: st, ivoi: ivs, ws, stop: ()` |
| 124 | 5 | silent catch | `ema-scanner/index.js:1552` | `if (lock.file && writer && HELD.has(lock.file)) { HELD.delete(lock.file); try { const j = require('../safe-wri` |
| 125 | 5 | silent catch | `ema-scanner/index.js:1552` | `if (lock.file && writer && HELD.has(lock.file)) { HELD.delete(lock.file); try { const j = require('../safe-wri` |
| 126 | 5 | silent catch | `ema-scanner/ivoi.js:185` | `if (this.dir && this.writer) { try { fs.mkdirSync(this.dir, { recursive: true }); } catch (_) { /* reported on` |
| 127 | 5 | silent catch | `ema-scanner/ivoi.js:292` | `} catch (_) { /* unreadable day: no closes from it */ }` |
| 128 | 5 | silent catch | `ema-scanner/ivoi.js:293` | `if (this.writer) { try { fs.writeFileSync(cf, JSON.stringify(c)); } catch (_) { /* cache only */ } }` |
| 129 | 5 | raw write | `ema-scanner/ivoi.js:293` | `if (this.writer) { try { fs.writeFileSync(cf, JSON.stringify(c)); } catch (_) { /* cache only */ } }` |
| 130 | 5 | silent catch | `ema-scanner/upstox-history.js:92` | `let j = null; try { j = JSON.parse(text); } catch (_) { /* reported below */ }` |
| 131 | 5 | silent catch | `ema-scanner/upstox-history.js:111` | `try { this._master = require('../safe-write').readJsonSync(file, { fallback: null }); this._masterDay = today;` |
| 132 | 5 | silent catch | `ema-scanner/upstox-history.js:137` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 133 | 5 | raw write | `ema-scanner/upstox-history.js:137` | `if (file) { try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(this._mas` |
| 134 | 5 | silent catch | `ema-x.js:84` | `let c = {}; try { c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 135 | 5 | unvalidated read | `ema-x.js:84` | `let c = {}; try { c = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); } catch (_) {}` |
| 136 | 5 | unvalidated read | `ema-x.js:153` | `const c = JSON.parse(fs.readFileSync(path.join(pastDir, '${it.securityId}.json'), 'utf8'));` |
| 137 | 5 | silent catch | `ema-x.js:155` | `} catch (_) {}` |
| 138 | 5 | silent catch | `ema-x.js:167` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 139 | 5 | unvalidated read | `ema-x.js:167` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 140 | 5 | raw write | `ema-x.js:175` | `const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ from: from0, lastDay: yday, rows: rows.map((r) ` |
| 141 | 5 | raw write | `ema-x.js:223` | `fs.writeFileSync(path.join(d, name + '.svg'), svg);` |
| 142 | 5 | silent catch | `ema-x.js:343` | `try { fs.writeFileSync(f, renderSvg(bars.slice(0, i + 1), Es, i, { title: contractName(it), dir: s.direction, ` |
| 143 | 5 | raw write | `ema-x.js:343` | `try { fs.writeFileSync(f, renderSvg(bars.slice(0, i + 1), Es, i, { title: contractName(it), dir: s.direction, ` |
| 144 | 5 | silent catch | `ema-x.js:391` | `let lanes = null; try { lanes = require('./dhan-rate').stats(); } catch (_) {}` |
| 145 | 5 | silent catch | `ema-x.js:515` | `const rs = fs.createReadStream(p); rs.on('error', () => { try { res.status(404).end(); } catch (_) {} }); rs.p` |
| 146 | 5 | raw write | `ema-x.js:530` | `fs.writeFileSync(p, buf); store.log('info', 'png saved', name); res.json({ ok: true, bytes: buf.length });` |
| 147 | 5 | silent catch | `ema-x.js:531` | `} catch (e) { try { res.status(500).json({ ok: false, error: e.message }); } catch (_) {} }` |
| 148 | 5 | silent catch | `event-engine.js:57` | `try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey', 'ripHistorical']); } catch (_) {}` |
| 149 | 5 | silent catch | `event-engine.js:62` | `} catch (_) {}` |
| 150 | 5 | silent catch | `event-engine.js:73` | `try { yf.suppressNotices && yf.suppressNotices(['yahooSurvey']); } catch (_) {}` |
| 151 | 5 | silent catch | `event-engine.js:78` | `} catch (_) {}` |
| 152 | 5 | silent catch | `expiry-roll.js:88` | `const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T` |
| 153 | 5 | unvalidated read | `expiry-roll.js:93` | `const readCfg = () => JSON.parse(fs.readFileSync(cfgFile, 'utf8'));` |
| 154 | 5 | silent catch | `expiry-roll.js:107` | `try { for (const x of hist.expiries(st.symbol)) exps[x] = new Set(hist.strikes(st.symbol, x)); } catch (_) {}` |
| 155 | 5 | raw write | `expiry-roll.js:147` | `const tmp = cfgFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(next, null, 1)); fs.renameSync(tmp, cfgFile` |
| 156 | 5 | silent catch | `expiry-roll.js:164` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, doWrite ? 'roll-${day}.json' : '` |
| 157 | 5 | raw write | `expiry-roll.js:164` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, doWrite ? 'roll-${day}.json' : '` |
| 158 | 5 | silent catch | `expiry-roll.js:168` | `if (notify) { try { notify('2940 watchlist rolled: ${p.oldExpiry} → ${p.newExpiry}\n${p.stocks} stocks · ${p.c` |
| 159 | 5 | silent catch | `expiry-roll.js:189` | `let cfg = null; try { cfg = readCfg(); } catch (_) {}` |
| 160 | 5 | silent catch | `expiry-roll.js:192` | `let preview = null; try { preview = JSON.parse(fs.readFileSync(path.join(dir, 'preview.json'), 'utf8')); } cat` |
| 161 | 5 | unvalidated read | `expiry-roll.js:192` | `let preview = null; try { preview = JSON.parse(fs.readFileSync(path.join(dir, 'preview.json'), 'utf8')); } cat` |
| 162 | 5 | silent catch | `fast-news.js:74` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 163 | 5 | silent catch | `fast-news.js:74` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 164 | 5 | silent catch | `fast-news.js:75` | `try { for (const l of fs.readFileSync(fileOf(ymd(Date.parse(day + 'T12:00:00+05:30') - 86400e3)), 'utf8').spli` |
| 165 | 5 | silent catch | `fast-news.js:75` | `try { for (const l of fs.readFileSync(fileOf(ymd(Date.parse(day + 'T12:00:00+05:30') - 86400e3)), 'utf8').spli` |
| 166 | 5 | silent catch | `fast-news.js:114` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 167 | 5 | silent catch | `fast-news.js:114` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 168 | 5 | silent catch | `fivepaisa.js:58` | `try { rs = JSON.parse(Buffer.from(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64')` |
| 169 | 5 | silent catch | `fivepaisa.js:99` | `try { const t = JSON.parse(fs.readFileSync(this._tokenFile(), 'utf8')); if (t && t.day === day && t.token) { t` |
| 170 | 5 | unvalidated read | `fivepaisa.js:99` | `try { const t = JSON.parse(fs.readFileSync(this._tokenFile(), 'utf8')); if (t && t.day === day && t.token) { t` |
| 171 | 5 | silent catch | `fivepaisa.js:113` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this._tokenFile(), JSON.stringify(this._to` |
| 172 | 5 | raw write | `fivepaisa.js:113` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this._tokenFile(), JSON.stringify(this._to` |
| 173 | 5 | silent catch | `fivepaisa.js:122` | `try { const m = JSON.parse(fs.readFileSync(file, 'utf8')); this._master = m; this._masterDay = day; return m; ` |
| 174 | 5 | unvalidated read | `fivepaisa.js:122` | `try { const m = JSON.parse(fs.readFileSync(file, 'utf8')); this._master = m; this._masterDay = day; return m; ` |
| 175 | 5 | silent catch | `fivepaisa.js:136` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(m)); } catch (_) {}` |
| 176 | 5 | raw write | `fivepaisa.js:136` | `try { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(m)); } catch (_) {}` |
| 177 | 5 | unvalidated read | `fivepaisa.js:155` | `try { const mp = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'dhan', 'instrument-map.json'), 'utf8` |
| 178 | 5 | silent catch | `fivepaisa.js:156` | `for (const [sym, row] of Object.entries(mp)) if (row && row.equity && row.equity.securityId) this._rev.set('NS` |
| 179 | 5 | silent catch | `fivepaisa.js:158` | `for (const sym of C.symbols()) for (const r of C.contracts(sym)) if (r.securityId && r.exchange === 'NSE') thi` |
| 180 | 5 | silent catch | `fivepaisa.js:179` | `if (r.status === 401) { this._tok = null; try { fs.unlinkSync(this._tokenFile()); } catch (_) {} }` |
| 181 | 5 | silent catch | `fivepaisa.js:225` | `const ping = setInterval(() => { if (this.ws !== ws \|\| !this.open) { clearInterval(ping); return; } try { ws` |
| 182 | 5 | silent catch | `fivepaisa.js:255` | `stop() { clearTimeout(this.retryTimer); this.retryTimer = null; this.wanted.clear(); if (this.ws) { try { this` |
| 183 | 5 | silent catch | `fno-2x.js:141` | `try { ban = await sources.banList(); } catch (_) {}` |
| 184 | 5 | silent catch | `fno-2x.js:142` | `try { research = await sources.research(); } catch (_) {}` |
| 185 | 5 | silent catch | `fno-2x.js:143` | `try { dealsAll = await sources.deals(); } catch (_) {}` |
| 186 | 5 | silent catch | `fo-watch.js:481` | `try { const o = JSON.parse(line); const t = Date.parse(o.capturedAt \|\| o.publishedAt \|\| ''); if (Number.is` |
| 187 | 5 | silent catch | `fraud-radar.js:182` | `try { const o = JSON.parse(line); if (o && o.key) this._seen.add(o.key); } catch (parseErr) { /* counted on re` |
| 188 | 5 | silent catch | `fraud-radar.js:220` | `for (const l of lines) { try { this._seen.delete(JSON.parse(l).key); } catch (_) { /* the line we just built *` |
| 189 | 5 | silent catch | `gamma-blast-engine.js:217` | `if (this.onTrade) try { this.onTrade('open', position); } catch (_) {}` |
| 190 | 5 | silent catch | `gamma-blast-engine.js:287` | `if (this.onTrade) try { this.onTrade('close', rec); } catch (_) {}` |
| 191 | 5 | silent catch | `gamma-blast-v2.js:49` | `try { spreadVerdict = require('./spread-verdict.js'); } catch (_) {}` |
| 192 | 5 | silent catch | `gamma-blast-v2.js:133` | `if (this.weightsFile) { try { const w = JSON.parse(fs.readFileSync(this.weightsFile, 'utf8')); if (w && w.weig` |
| 193 | 5 | unvalidated read | `gamma-blast-v2.js:133` | `if (this.weightsFile) { try { const w = JSON.parse(fs.readFileSync(this.weightsFile, 'utf8')); if (w && w.weig` |
| 194 | 5 | silent catch | `gamma-blast-v2.js:162` | `resetWeights() { this.W = Object.assign({}, W); if (this.weightsFile) { try { fs.unlinkSync(this.weightsFile);` |
| 195 | 5 | silent catch | `gamma-blast-v2.js:478` | `try { files = fs.readdirSync(this.logDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-40` |
| 196 | 5 | silent catch | `gamma-blast-v2.js:482` | `for (const line of txt.split('\n')) { if (!line) continue; try { const r = JSON.parse(line); if (r.mfe30 != nu` |
| 197 | 5 | silent catch | `gamma-blast-v2.js:601` | `if (this.onTrade) try { this.onTrade('open', p); } catch (_) {}` |
| 198 | 5 | silent catch | `gamma-blast-v2.js:654` | `if (this.onTrade) try { this.onTrade('close', rec); } catch (_) {}` |
| 199 | 5 | silent catch | `global-market.js:260` | `} catch (_) {}` |
| 200 | 5 | silent catch | `google-mailbox.js:61` | `if (require.main === module) { try { require('dotenv').config(); } catch (_) { /* env may already be set */ } ` |
| 201 | 5 | silent catch | `google-mailbox.js:158` | `try { fs.chmodSync(secretFile, 0o600); } catch (_) { /* Windows: advisory */ }` |
| 202 | 5 | silent catch | `google-mailbox.js:169` | `} catch (_) { /* audit is best-effort; the action still happens */ }` |
| 203 | 5 | silent catch | `google-mailbox.js:319` | `try { tail = fs.readFileSync(auditFile, 'utf8').trim().split('\n').slice(-5).map((l) => { try { return JSON.pa` |
| 204 | 5 | unvalidated read | `iv-oi-ema.js:411` | `function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; } }` |
| 205 | 5 | silent catch | `iv-oi-ema.js:421` | `const rows = []; for (const l of txt.slice(0, cut).split('\n')) { if (!l) continue; try { rows.push(JSON.parse` |
| 206 | 5 | silent catch | `iv-oi-ema.js:690` | `try { const j = await this.fetch('/api/ema-scanner/symbol/${encodeURIComponent(s)}'); if (j && j.ok) last.set(` |
| 207 | 5 | silent catch | `iv-oi-ema.mount.js:125` | `const hb = setInterval(() => { try { res.write(': hb ${Date.now()}\n\n'); } catch (_) { /* closed */ } }, 2500` |
| 208 | 5 | silent catch | `iv-oi-ema.mount.js:145` | `} catch (_) { /* a failed tick waits for the next candle */ }` |
| 209 | 5 | silent catch | `iv-oi-ema.mount.js:150` | `return { engine: E, push, rebuildAndPush, stop: () => { if (timer) clearInterval(timer); for (const r of clien` |
| 210 | 5 | silent catch | `market-calendar.js:33` | `let mtime = 0; try { mtime = fs.statSync(file).mtimeMs; } catch (_) {}` |
| 211 | 5 | silent catch | `market-calendar.js:35` | `let config = {}; try { config = require('./safe-write').readJsonSync(file, { fallback: {} }); } catch (_) { /*` |
| 212 | 5 | unvalidated read | `master-task.js:62` | `const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return {}; } };` |
| 213 | 5 | raw write | `master-task.js:73` | `st[id] = s; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file + '.tmp', JSON.stringify(st, null, 1` |
| 214 | 5 | silent catch | `news-details.js:79` | `} finally { try { await doc.destroy(); } catch (_) {} }` |
| 215 | 5 | unvalidated read | `news-diagram.js:65` | `const c = JSON.parse(fs.readFileSync(file, 'utf8'));` |
| 216 | 5 | silent catch | `news-diagram.js:77` | `let m = 0; try { m = fs.statSync(file).mtimeMs; } catch (_) {}` |
| 217 | 5 | silent catch | `news-diagram.js:78` | `if (m !== cache.mtime) { const set = new Set(); try { for (const h of JSON.parse(fs.readFileSync(file, 'utf8')` |
| 218 | 5 | unvalidated read | `news-diagram.js:78` | `if (m !== cache.mtime) { const set = new Set(); try { for (const h of JSON.parse(fs.readFileSync(file, 'utf8')` |
| 219 | 5 | silent catch | `news-diagram.js:99` | `const foSymbols = deps.foSymbols \|\| (() => { try { const s = require('./nse-sources').foSymbols(); if (s.len` |
| 220 | 5 | unvalidated read | `news-diagram.js:99` | `const foSymbols = deps.foSymbols \|\| (() => { try { const s = require('./nse-sources').foSymbols(); if (s.len` |
| 221 | 5 | silent catch | `news-diagram.js:148` | `if (!doc) { try { doc = readJsonSync(finalFile(D), { fallback: null }); } catch (_) {} }` |
| 222 | 5 | silent catch | `news-diagram.js:159` | `let names = []; try { names = fs.readdirSync(dir); } catch (_) {}` |
| 223 | 5 | silent catch | `news-diagram.js:268` | `} catch (_) {}` |
| 224 | 5 | silent catch | `news-diagram.js:270` | `let DT = null; try { const ds = []; for (let d = ymd(Date.parse(w.doc.window.from)); d <= ymd(Math.min(t, Date` |
| 225 | 5 | silent catch | `news-diagram.js:354` | `for (const fn of listeners) { try { fn(msg); } catch (_) {} }` |
| 226 | 5 | silent catch | `news-diagram.js:359` | `try { append(runsFile(windowDayOf(t0)), [{ source: 'builder', mode, start: new Date(start).toISOString(), end:` |
| 227 | 5 | silent catch | `news-diagram.js:372` | `for (const fn of listeners) { try { fn({ type: 'final', channel: 'news-diagram', day: D, changedSymbols: [], n` |
| 228 | 5 | silent catch | `news-diagram.mount.js:80` | `if (server.listenerCount('upgrade') === 1) { try { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r` |
| 229 | 5 | silent catch | `news-diagram.mount.js:83` | `if (wss.clients.size >= c.maxClients) { try { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: cl` |
| 230 | 5 | silent catch | `news-diagram.mount.js:89` | `const send = (m) => { if (ws.readyState === 1) { try { ws.send(frame(m)); } catch (_) {} } };` |
| 231 | 5 | silent catch | `news-diagram.mount.js:95` | `if (!alive) { try { ws.terminate(); } catch (_) {} return; }` |
| 232 | 5 | silent catch | `news-diagram.mount.js:96` | `alive = false; try { ws.ping(); } catch (_) {}` |
| 233 | 5 | silent catch | `news-diagram.mount.js:108` | `close: () => { server.removeListener('upgrade', onUpgrade); for (const ws of wss.clients) { try { ws.terminate` |
| 234 | 5 | silent catch | `news-diagram.mount.js:108` | `close: () => { server.removeListener('upgrade', onUpgrade); for (const ws of wss.clients) { try { ws.terminate` |
| 235 | 5 | silent catch | `news-diagram.mount.js:134` | `const off = E.subscribe((m) => { try { res.write('data: ${JSON.stringify(m)}\n\n'); } catch (_) {} });` |
| 236 | 5 | silent catch | `news-diagram.mount.js:135` | `const hb = setInterval(() => { try { res.write(': hb ${Date.now()}\n\n'); } catch (_) {} }, 25000);` |
| 237 | 5 | silent catch | `news-engine.js:72` | `function sources() { try { const c = JSON.parse(process.env.NEWS_SOURCES \|\| '[]'); if (Array.isArray(c) && c` |
| 238 | 5 | silent catch | `news-engine.js:403` | `_persist(a) { try { fs.mkdirSync(STORE_DIR, { recursive: true }); fs.appendFileSync(this._file(), JSON.stringi` |
| 239 | 5 | silent catch | `news-engine/engines/news/store.js:40` | `try { const it = JSON.parse(line); if (!this.byKey.has(it.key)) { this.byKey.set(it.key, it); this.items.unshi` |
| 240 | 5 | unvalidated read | `news-panel.js:72` | `const universe = deps.universe \|\| (() => { try { return (JSON.parse(fs.readFileSync(path.join(__dirname, 'da` |
| 241 | 5 | silent catch | `news-panel.js:81` | `let RSS = null; try { RSS = require('./nse-filings-rss'); } catch (_) {}` |
| 242 | 5 | silent catch | `news-panel.js:82` | `let PF = null; try { PF = require('./primary-feeds'); } catch (_) {}` |
| 243 | 5 | silent catch | `news-panel.js:121` | `try { for (const l of fs.readFileSync(fileOf(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSON` |
| 244 | 5 | silent catch | `news-panel.js:121` | `try { for (const l of fs.readFileSync(fileOf(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSON` |
| 245 | 5 | silent catch | `news-panel.js:221` | `try { for (const l of fs.readFileSync(detFile(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSO` |
| 246 | 5 | silent catch | `news-panel.js:221` | `try { for (const l of fs.readFileSync(detFile(d), 'utf8').split('\n')) { if (!l) continue; try { const x = JSO` |
| 247 | 5 | silent catch | `news-speed.js:38` | `const { LAW_FIRM, LIST_STORY } = (() => { try { const P = require('./news-panel'); if (P.LAW_FIRM && P.LIST_ST` |
| 248 | 5 | silent catch | `news-speed.js:60` | `function readJsonl(f) { const out = []; try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (l)` |
| 249 | 5 | silent catch | `news-speed.js:60` | `function readJsonl(f) { const out = []; try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (l)` |
| 250 | 5 | raw write | `news-speed.js:280` | `fs.writeFileSync(path.join(reportDir, '${day}.json'), JSON.stringify(rep, null, 1));` |
| 251 | 5 | raw write | `news-speed.js:281` | `fs.writeFileSync(path.join(reportDir, '${day}.html'), reportHtml(rep));` |
| 252 | 5 | unvalidated read | `news-speed.js:297` | `function reportOf(day) { try { return JSON.parse(fs.readFileSync(path.join(reportDir, '${day}.json'), 'utf8'))` |
| 253 | 5 | silent catch | `news-speed.js:302` | `async function tick() { try { if (origin) await origin.tick(); } catch (_) {} try { if (fast) await fast.tick(` |
| 254 | 5 | silent catch | `news-speed.js:302` | `async function tick() { try { if (origin) await origin.tick(); } catch (_) {} try { if (fast) await fast.tick(` |
| 255 | 5 | silent catch | `nse-sources.js:185` | `let data = null; try { data = JSON.parse(m[1]); } catch (_) {}` |
| 256 | 5 | silent catch | `nse-sources.js:226` | `if (!line) continue; try { _seen.add(keyOf(JSON.parse(line))); } catch (_) {}` |
| 257 | 5 | silent catch | `nse-sources.js:228` | `} catch (_) {}` |
| 258 | 5 | silent catch | `nse-sources.js:261` | `} catch (_) {}` |
| 259 | 5 | unvalidated read | `oi-mismatch.js:305` | `let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { continue; }` |
| 260 | 5 | silent catch | `oi-mismatch.js:336` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.keys) q = j; } catch (_) {}` |
| 261 | 5 | unvalidated read | `oi-mismatch.js:336` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && j.keys) q = j; } catch (_) {}` |
| 262 | 5 | raw write | `oi-mismatch.js:351` | `try { fs.mkdirSync(this.dir, { recursive: true }); const tmp = this.baseFile() + '.tmp'; fs.writeFileSync(tmp,` |
| 263 | 5 | silent catch | `oi-mismatch.js:538` | `let files = []; try { files = fs.readdirSync(this.dir).filter((f) => /^mismatch-outcomes-\d{4}-\d{2}-\d{2}\.js` |
| 264 | 5 | silent catch | `oi-mismatch.js:576` | `const out = []; for (const l of txt.split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch (_` |
| 265 | 5 | silent catch | `oi-mismatch.js:586` | `let f = []; try { f = fs.readdirSync(sweepDir).filter((x) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(x) && x.slice(0` |
| 266 | 5 | raw write | `oi-mismatch.js:601` | `fs.writeFileSync(path.join(tmp, 'mismatch-baseline-seed.json'), JSON.stringify(seed));` |
| 267 | 5 | raw write | `oi-mismatch.js:620` | `fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out + '.tmp', JSON.stringify(s)); fs.re` |
| 268 | 5 | silent catch | `oi-panel.js:133` | `const isTrading = (d) => { try { if (cal) return cal.isTradingDay(d); } catch (_) {} const w = new Date(d + 'T` |
| 269 | 5 | silent catch | `oi-panel.js:154` | `try { const j = JSON.parse(fs.readFileSync(eodFile(d), 'utf8')); S.eod = j.rows; S.eodDay = d; S.eodAt = j.at;` |
| 270 | 5 | unvalidated read | `oi-panel.js:154` | `try { const j = JSON.parse(fs.readFileSync(eodFile(d), 'utf8')); S.eod = j.rows; S.eodDay = d; S.eodAt = j.at;` |
| 271 | 5 | silent catch | `oi-panel.js:158` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: S.eodA` |
| 272 | 5 | raw write | `oi-panel.js:158` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: S.eodA` |
| 273 | 5 | unvalidated read | `oi-panel.js:167` | `try { const files = fs.readdirSync(btstDir).filter((x) => /^oi-\d{4}-\d{2}-\d{2}\.json$/.test(x) && x.slice(3,` |
| 274 | 5 | silent catch | `oi-panel.js:205` | `try { return JSON.parse(fs.readFileSync(eodFile(d), 'utf8')).rows; } catch (_) {}` |
| 275 | 5 | unvalidated read | `oi-panel.js:205` | `try { return JSON.parse(fs.readFileSync(eodFile(d), 'utf8')).rows; } catch (_) {}` |
| 276 | 5 | silent catch | `oi-panel.js:207` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: new Da` |
| 277 | 5 | raw write | `oi-panel.js:207` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(eodFile(d), JSON.stringify({ day: d, at: new Da` |
| 278 | 5 | silent catch | `oi-panel.js:221` | `for (const day of days) { try { have.push({ day, rows: await ensureDay(day) }); } catch (_) { /* no bhavcopy t` |
| 279 | 5 | silent catch | `oi-panel.js:225` | `try { fs.writeFileSync(path.join(dir, 'scorecard.json'), JSON.stringify(S.scorecard)); } catch (_) {}` |
| 280 | 5 | raw write | `oi-panel.js:225` | `try { fs.writeFileSync(path.join(dir, 'scorecard.json'), JSON.stringify(S.scorecard)); } catch (_) {}` |
| 281 | 5 | silent catch | `oi-panel.js:229` | `try { S.scorecard = JSON.parse(fs.readFileSync(path.join(dir, 'scorecard.json'), 'utf8')); } catch (_) {}` |
| 282 | 5 | unvalidated read | `oi-panel.js:229` | `try { S.scorecard = JSON.parse(fs.readFileSync(path.join(dir, 'scorecard.json'), 'utf8')); } catch (_) {}` |
| 283 | 5 | silent catch | `oneside/mount.js:318` | `} catch (_) { /* keep scanner list */ }` |
| 284 | 5 | silent catch | `oneside/tracker.js:39` | `for (const l of txt.split('\n')) { if (!l.trim()) continue; try { out.push(JSON.parse(l)); } catch (_) { /* a ` |
| 285 | 5 | silent catch | `opt-watch.js:46` | `try { const j = JSON.parse(fs.readFileSync(w52File, 'utf8')); S.w52 = j.map; S.w52Day = j.day; } catch (_) {}` |
| 286 | 5 | unvalidated read | `opt-watch.js:46` | `try { const j = JSON.parse(fs.readFileSync(w52File, 'utf8')); S.w52 = j.map; S.w52Day = j.day; } catch (_) {}` |
| 287 | 5 | silent catch | `opt-watch.js:106` | `if (!deps.noTimer) { setInterval(() => { try { save(); } catch (_) {} refreshW52().catch(() => {}); }, 120e3);` |
| 288 | 5 | silent catch | `option-atl.js:89` | `try { fs.mkdirSync(this.dir, { recursive: true }); } catch (_) { /* reported on first write */ }` |
| 289 | 5 | unvalidated read | `option-atl.js:121` | `const rec = JSON.parse(fs.readFileSync(this._file(securityId), 'utf8'));` |
| 290 | 5 | raw write | `option-atl.js:178` | `fs.writeFileSync(tmp, JSON.stringify(rec));` |
| 291 | 5 | silent catch | `option-atl.js:196` | `if (next) { try { await this.refresh(next); } catch (_) { /* counted in stats; backed off; move on */ } }` |
| 292 | 5 | unvalidated read | `option-config.js:462` | `try { raw = JSON.parse(fs.readFileSync(f, 'utf8')); }` |
| 293 | 5 | silent catch | `option-orb.js:60` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('option-orb-settings.json'), 'utf8'))); } catch (_) {` |
| 294 | 5 | unvalidated read | `option-orb.js:60` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('option-orb-settings.json'), 'utf8'))); } catch (_) {` |
| 295 | 5 | silent catch | `option-orb.js:133` | `try { const D = require('./dhan-tick-feed').peek(); if (D) { anyLive = anyLive \|\| D.live(); D.want(seg, rest` |
| 296 | 5 | silent catch | `option-orb.js:134` | `try { const U = require('./upstox-tick-feed').peek(); if (U && U.enabled()) { anyLive = anyLive \|\| U.live();` |
| 297 | 5 | raw write | `option-orb.js:387` | `fs.writeFileSync(file('option-orb-${S.day}.json'), JSON.stringify({ day: S.day, savedAt: new Date().toISOStrin` |
| 298 | 5 | unvalidated read | `option-orb.js:392` | `const j = JSON.parse(fs.readFileSync(file('option-orb-${day}.json'), 'utf8'));` |
| 299 | 5 | silent catch | `option-orb.js:408` | `} catch (_) {}` |
| 300 | 5 | unvalidated read | `option-orb.js:435` | `try { const j = JSON.parse(fs.readFileSync(file('option-orb-${day}.json'), 'utf8')); return res.json({ ok: tru` |
| 301 | 5 | raw write | `option-orb.js:449` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('option-orb-settings.json'), JSON.stringif` |
| 302 | 5 | silent catch | `option-strategy.js:121` | `try { const j = JSON.parse(fs.readFileSync(setFile(), 'utf8')); Object.assign(SET, j, { use: { ...DEFAULTS.use` |
| 303 | 5 | unvalidated read | `option-strategy.js:121` | `try { const j = JSON.parse(fs.readFileSync(setFile(), 'utf8')); Object.assign(SET, j, { use: { ...DEFAULTS.use` |
| 304 | 5 | silent catch | `option-strategy.js:139` | `let roomy = true; try { const st = u && u.status ? u.status() : null; roomy = !st \|\| st.used30m < 0.5 * st.b` |
| 305 | 5 | silent catch | `option-strategy.js:148` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 306 | 5 | unvalidated read | `option-strategy.js:148` | `let c = null; try { c = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}` |
| 307 | 5 | silent catch | `option-strategy.js:159` | `try { fs.mkdirSync(warmDir, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, lastDay: yesterda` |
| 308 | 5 | raw write | `option-strategy.js:159` | `try { fs.mkdirSync(warmDir, { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, lastDay: yesterda` |
| 309 | 5 | raw write | `option-strategy.js:216` | `try { const tmp = sigFile(S.day) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ day: S.day, savedAt: new Dat` |
| 310 | 5 | unvalidated read | `option-strategy.js:222` | `const j = JSON.parse(fs.readFileSync(sigFile(day), 'utf8'));` |
| 311 | 5 | silent catch | `option-strategy.js:224` | `} catch (_) {}` |
| 312 | 5 | silent catch | `option-strategy.js:258` | `if (notify && g.valid) { try { notify('🟢 ${g.symbol} ${g.strike} ${g.type} BUY ${g.time} \| Entry ${g.entry} ` |
| 313 | 5 | unvalidated read | `option-strategy.js:331` | `if (V.tf !== SET.tf) { try { const c = JSON.parse(fs.readFileSync(cacheFile('opt', l.securityId), 'utf8')); pa` |
| 314 | 5 | raw write | `option-strategy.js:410` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(setFile(), JSON.stringify(SET, null, 2)); } cat` |
| 315 | 5 | unvalidated read | `option-watchlist.js:22` | `try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return { lists:` |
| 316 | 5 | raw write | `option-watchlist.js:27` | `fs.writeFileSync(tmp, JSON.stringify(s, null, 2));` |
| 317 | 5 | raw write | `orb-scanner.js:220` | `fs.writeFileSync(f + '.tmp', JSON.stringify(out)); fs.renameSync(f + '.tmp', f);` |
| 318 | 5 | silent catch | `orb-scanner.js:229` | `try { const c = await candles1m(probeKey, ds); if (c.length) return ds; } catch (_) {}` |
| 319 | 5 | unvalidated read | `orb-scanner.js:237` | `const j = JSON.parse(fs.readFileSync(cache, 'utf8'));` |
| 320 | 5 | silent catch | `orb-scanner.js:241` | `} catch (_) {}` |
| 321 | 5 | silent catch | `orb-scanner.js:253` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cache, JSON.stringify({ prevDay: S.prevDay, can` |
| 322 | 5 | raw write | `orb-scanner.js:253` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(cache, JSON.stringify({ prevDay: S.prevDay, can` |
| 323 | 5 | silent catch | `orb-scanner.js:354` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('settings.json'), 'utf8'))); } catch (_) {}` |
| 324 | 5 | unvalidated read | `orb-scanner.js:354` | `try { Object.assign(SET, JSON.parse(fs.readFileSync(file('settings.json'), 'utf8'))); } catch (_) {}` |
| 325 | 5 | silent catch | `orb-scanner.js:412` | `} catch (_) {}` |
| 326 | 5 | silent catch | `orb-scanner.js:559` | `} catch (_) {}` |
| 327 | 5 | silent catch | `orb-scanner.js:973` | `for (const f of ['${d}.json', '${d}.replay.json']) { try { const j = JSON.parse(fs.readFileSync(file(f), 'utf8` |
| 328 | 5 | unvalidated read | `orb-scanner.js:973` | `for (const f of ['${d}.json', '${d}.replay.json']) { try { const j = JSON.parse(fs.readFileSync(file(f), 'utf8` |
| 329 | 5 | raw write | `orb-scanner.js:989` | `SET = n; try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file('settings.json'), JSON.stringify(` |
| 330 | 5 | silent catch | `orb-scanner.js:1013` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (Object.keys(j).length >= (universe() \|\| []).leng` |
| 331 | 5 | unvalidated read | `orb-scanner.js:1013` | `try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (Object.keys(j).length >= (universe() \|\| []).leng` |
| 332 | 5 | silent catch | `orb-scanner.js:1017` | `try { out[s] = to3m(await candles1m(k, day)).map((c) => [c.t, c.o, c.h, c.l, c.c, c.v]); } catch (_) {}` |
| 333 | 5 | silent catch | `orb-scanner.js:1020` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(out)); } catch (_) {}` |
| 334 | 5 | raw write | `orb-scanner.js:1020` | `try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(out)); } catch (_) {}` |
| 335 | 5 | silent catch | `orb-scanner.js:1130` | `try { fs.writeFileSync(file('study-${ymd(istNow())}.json'), JSON.stringify(ST.result)); } catch (_) {}` |
| 336 | 5 | raw write | `orb-scanner.js:1130` | `try { fs.writeFileSync(file('study-${ymd(istNow())}.json'), JSON.stringify(ST.result)); } catch (_) {}` |
| 337 | 5 | silent catch | `orb-scanner.js:1143` | `try { const f = fs.readdirSync(dir).filter((x) => /^study-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop(); if ` |
| 338 | 5 | unvalidated read | `orb-scanner.js:1143` | `try { const f = fs.readdirSync(dir).filter((x) => /^study-\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop(); if ` |
| 339 | 5 | silent catch | `orb-scanner.js:1209` | `const foSyms = () => { try { const s = require('./nse-sources').foSymbols(); if (s.length) return s; } catch (` |
| 340 | 5 | unvalidated read | `orb-scanner.js:1209` | `const foSyms = () => { try { const s = require('./nse-sources').foSymbols(); if (s.length) return s; } catch (` |
| 341 | 5 | silent catch | `orb-scanner.js:1226` | `if (!deps.noTimer) setInterval(() => { try { HL.check(); } catch (_) {} }, 60e3);` |
| 342 | 5 | unvalidated read | `origin-feeds.js:100` | `function watch() { try { return { ...DEFAULT_WATCH, ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')) }; } catch` |
| 343 | 5 | silent catch | `origin-feeds.js:104` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 344 | 5 | silent catch | `origin-feeds.js:104` | `try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (!l) continue; try { const r = JS` |
| 345 | 5 | silent catch | `origin-feeds.js:150` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 346 | 5 | silent catch | `origin-feeds.js:150` | `const out = []; try { for (const l of fs.readFileSync(fileOf(day), 'utf8').split('\n')) { if (l) try { out.pus` |
| 347 | 5 | silent catch | `pine-converter.js:28` | `} catch (_) { /* keep default */ }` |
| 348 | 5 | silent catch | `pine-converter.js:143` | `try { detail = (await res.json())?.error?.message \|\| ''; } catch (_) {}` |
| 349 | 5 | silent catch | `preflight-credentials.js:113` | `} catch (_) { /* invalid URL: keep the default */ }` |
| 350 | 5 | silent catch | `public/js/all-trades.js:46` | `try { body = await res.json(); } catch (_) { /* non-JSON → the read failed; last good state stays */ }` |
| 351 | 5 | silent catch | `public/js/ami-export-panel.js:61` | `try { chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, d.bars.length - 120), to: d.bars.length + 2` |
| 352 | 5 | silent catch | `public/js/dhan-live-options.js:208` | `try { chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, candles.length - 60), to: candles.length + ` |
| 353 | 5 | silent catch | `public/js/dhan-live-options.js:371` | `overlaySeries.forEach(function (s) { try { chart.removeSeries(s); } catch (e) {} });` |
| 354 | 5 | silent catch | `public/js/dhan-live-options.js:437` | `try { candleSeries.setData([]); } catch (e) {}` |
| 355 | 5 | silent catch | `public/js/dhan-live-options.js:438` | `EMA_PERIODS.forEach(function (p) { try { emaSeries[p].setData([]); } catch (e) {} });` |
| 356 | 5 | silent catch | `public/js/index-diagram.js:130` | `} catch (e) {}` |
| 357 | 5 | unvalidated read | `reels.js:133` | `try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return new Set((j.holidays \|\| []).map((h) => (typ` |
| 358 | 5 | unvalidated read | `reels.js:204` | `try { const obj = JSON.parse(fs.readFileSync(abs, 'utf8')); this._json.set(abs, { key, obj }); return obj; }` |
| 359 | 5 | unvalidated read | `reversal-engine.js:232` | `try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { rows = []; }` |
| 360 | 5 | unvalidated read | `reversal-engine.js:610` | `let d; try { d = JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString()); } catch (_) { continue; }` |
| 361 | 5 | unvalidated read | `reversal-engine.js:623` | `const rows = JSON.parse(fs.readFileSync(f, 'utf8'));` |
| 362 | 5 | silent catch | `reversal-engine.js:704` | `for (const dir of STOCK_DIRS) { try { for (const f of fs.readdirSync(dir)) if (f.endsWith('.json.gz')) names.a` |
| 363 | 5 | silent catch | `reversal-engine.js:767` | `try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l) { try { seen.add(JSON.parse(l).id); } cat` |
| 364 | 5 | silent catch | `reversal-engine.js:767` | `try { for (const l of fs.readFileSync(f, 'utf8').split('\n')) if (l) { try { seen.add(JSON.parse(l).id); } cat` |
| 365 | 5 | unvalidated read | `reversal-engine.js:780` | `try { bt = JSON.parse(fs.readFileSync(opts.resultFile \|\| RESULT_FILE, 'utf8')); } catch (e) { btWhy = 'no ba` |
| 366 | 5 | silent catch | `reversal-engine.js:784` | `for (const f of files) for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) { if (!l) conti` |
| 367 | 5 | silent catch | `scanner-health.js:30` | `let F = null; try { const f = require('./dhan-tick-feed').peek(); F = f ? f.status() : null; } catch (_) {}` |
| 368 | 5 | raw write | `signal-health.js:119` | `else fs.writeFileSync(path, JSON.stringify(payload, null, 2));   // injected fake: no atomicity to give` |
| 369 | 5 | unvalidated read | `signal-health.js:151` | `try { raw = JSON.parse(fs.readFileSync(path, 'utf8')); } catch (_) { raw = null; }` |
| 370 | 5 | unvalidated read | `stock-hl.js:56` | `try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return new Set((j.holidays \|\| []).map((h) => h.da` |
| 371 | 5 | silent catch | `strangle-engine.js:299` | `} catch (_) { /* logging must never break a trade close */ }` |
| 372 | 5 | silent catch | `strangle-engine.js:389` | `if (this.onTrade) try { this.onTrade('SELL_OPEN', { ...entry }); } catch (_) {}` |
| 373 | 5 | silent catch | `strangle-engine.js:420` | `suggestion: '${tested} side tested — roll the untested ${untested.toUpperCase()} closer to re-center delta & a` |
| 374 | 5 | silent catch | `strangle-engine.js:474` | `try { this._ftLogger.logTrade(tradeWithDate); } catch (_) {}` |
| 375 | 5 | silent catch | `strangle-engine.js:477` | `if (this.onTrade) try { this.onTrade('SELL_CLOSE', { ...closed }); } catch (_) {}` |
| 376 | 5 | silent catch | `two-side.js:89` | `try { ban = await sources.banList(); } catch (_) {}` |
| 377 | 5 | silent catch | `two-side.js:90` | `try { dealsAll = await sources.deals(); } catch (_) {}` |
| 378 | 5 | silent catch | `two-side.js:91` | `try { research = await sources.research(); } catch (_) {}` |
| 379 | 5 | silent catch | `upstox-tick-feed.js:138` | `} catch (_) {}` |
| 380 | 5 | silent catch | `upstox-tick-feed.js:143` | `} catch (_) {}` |
| 381 | 5 | silent catch | `upstox-tick-feed.js:241` | `for (const c of this.conns) if (c) { clearTimeout(c.retryTimer); c.retryTimer = null; c.closing = true; if (c.` |
| 382 | 5 | silent catch | `upstox-tick-feed.js:259` | `const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (_) {}` |
| 383 | 5 | silent catch | `upstox-tick-feed.js:296` | `const ping = setInterval(() => { if (c.ws !== ws \|\| !c.open) { clearInterval(ping); return; } try { ws.ping(` |
| 384 | 5 | silent catch | `writing-flow.js:343` | `if (X.src === 'INDEX') { try { const s = require('./instrument-registry').step(X.sym); if (s > 0) return s; } ` |
| 385 | 5 | silent catch | `writing-flow.js:661` | `let files = []; try { files = fs.readdirSync(this.dir).filter((f) => /^outcomes-\d{4}-\d{2}-\d{2}\.jsonl$/.tes` |
| 386 | 5 | silent catch | `writing-flow.js:680` | `try { const dc = require('./dhan-contracts'); const r = dc.contracts(sym, { today: expiry \|\| undefined }).fi` |
| 387 | 5 | silent catch | `writing-flow.js:681` | `try { const v = require('./nse-sources').lotOf(sym); if (v > 0) return v; } catch (_) {}` |
| 388 | 5 | silent catch | `writing-flow.js:686` | `const out = []; for (const l of txt.split('\n')) { if (!l) continue; try { out.push(JSON.parse(l)); } catch (_` |
| 389 | 5 | silent catch | `writing-flow.js:699` | `} catch (_) { /* option-config missing or a key not in its schema: loadConfig() falls back to the spec default` |
| 390 | 5 (ctx) | silent catch | `server.js:1035` | `} catch (_) { /* use cached */ }` |
| 391 | 5 (ctx) | silent catch | `server.js:1047` | `} catch (_) { /* use cached */ }` |
| 392 | 5 (ctx) | silent catch | `server.js:3281` | `} catch (_) { /* never crash on monitor */ }` |
| 393 | 5 (ctx) | silent catch | `server.js:5544` | `} catch (_) {}` |
| 394 | 5 (ctx) | silent catch | `server.js:5577` | `} catch (_) {}` |
| 395 | 5 (ctx) | silent catch | `server.js:5880` | `} catch (_) { /* try previous day */ }` |
| 396 | 5 (ctx) | silent catch | `server.js:7084` | `let cndl = null; try { cndl = await _orbCandlesForDate(inst, ds); } catch (_) {}` |
| 397 | 5 (ctx) | silent catch | `server.js:7139` | `let cndl = null; try { cndl = await _orbCandlesForDate(inst, ds); } catch (_) {}` |
| 398 | 5 (ctx) | silent catch | `server.js:7655` | `} catch (_) {}` |
| 399 | 5 (ctx) | silent catch | `server.js:7889` | `} catch (_) { /* context is best-effort; a missing anchor yields UNKNOWN, never a pass */ }` |
| 400 | 5 (ctx) | silent catch | `server.js:7925` | `if (!spot) { try { spot = await meta.priceGetter(); } catch (_) {} }` |
| 401 | 5 (ctx) | silent catch | `server.js:12434` | `} catch (_) { /* file missing → skip */ }` |
| 402 | 5 (ctx) | silent catch | `server.js:12515` | `} catch (_) {}` |
| 403 | 5 (ctx) | silent catch | `server.js:15105` | `try { prev = fs2.readFileSync(file, 'utf8'); } catch (_) {}` |
| 404 | 5 (ctx) | raw write | `server.js:15113` | `fs2.writeFileSync(file, b.body);` |
