'use strict';
/**
 * PERFORMANCE TARGETS (ratified by the owner, 2026-07-09)
 *
 *   API <50ms · WebSocket latency <100ms · Dashboard refresh 250ms · Memory leak 0 ·
 *   CPU under 20% · All writes atomic · All reads validated · No silent catch
 *
 * A target is met, missed, or UNKNOWN. It is never met by silence. Four of these eight cannot
 * be measured from a test process at all, and this file says so rather than printing a green
 * tick beside a number nobody took.
 *
 *   @test:unit @test:integration @test:regression @test:performance
 *   @test:memory-leak @test:failure @test:rollback @test:characterization
 *
 * WHY THERE IS NO "BOOT THE SERVER AND TIME THE ROUTES" TEST
 *   `server.js` starts the engines on require. Booting it inside the suite would tick the
 *   strangle engine, the agents engine and the gamma-blast engine, write to `data/*.json`, and
 *   append paper trades to the forward-test ledger that gates live approval. Measuring latency
 *   is not worth corrupting the evidence. `npm run perf:report` measures a RUNNING server
 *   instead, and reports UNKNOWN when none is listening.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };

/* SCAN SCOPE = RUNTIME CODE ONLY (owner order, 2026-10-11).
 *
 *   runtime = server.js
 *           + every file server.js's static require graph reaches — `require('./x')` string
 *             literals, followed transitively, lazy requires inside functions included. That is
 *             the repo-root modules the bot loads (the owner's "engines/": there is no engines/
 *             directory), the EMA scanner's own folder, and the few bt-*.js modules the bot really loads
 *             (bt-validate, bt-lib, bt-gex-vs-vix, …) — those run in production, so they count.
 *             The two child-process scripts the bot spawns (alerts-prob.js, reversal-engine.js
 *             in a worker) are already in the graph. The dynamic `require(name)` calls name
 *             dhan-tick-feed / upstox-tick-feed, which the graph also reaches.
 *           + public/js/** (the browser code every page loads).
 *
 *   EXCLUDED: tools/, scripts/, test/, deprecated/, vendor/, stock/, backtest-*, docs/, and every
 *   root file the bot never requires (bt-* research runners, preflight-*, warehouse-*, mcp-server,
 *   …). These are dev-only / offline scripts: they are not loaded by the running bot, so they
 *   cannot cause runtime write tearing or an unchecked read in production. They stay outside the
 *   ratchet. (Before 2026-10-11 the scan was "every tracked .js except test/ scripts/ stock/
 *   backtest-* deprecated/ vendor/ bt-* export-*", which counted tools/ — 37 offline scripts.)
 *   vendor/ stays excluded for the reason given 2026-10-10 (PROGRESS-S1): vendor/pdfjs (Mozilla
 *   pdf.js) put 37 third-party silent catches into a ratchet about OUR code.
 *
 * The scope and the three patterns live in test/perf-scan.js, shared with tools/perf-debt-report.js
 * (PERF-DEBT.md lists every site with file:line), so the report and this test count the same things.
 *
 * KNOWN DEBT + RATCHET (owner order 2026-10-11: "mark the test as known debt with a counter that must go
 * DOWN each batch (fails if it goes up)").
 *   HARD LIMITS (the targets — NOT raised when the scope changed, never raised): writes 10, reads 13,
 *   catches 112. They are printed on every run. Above them the target is MISSED, and the run says so as
 *   "KNOWN DEBT", but that alone does not fail the suite.
 *   PASS / FAIL is the ratchet against test/perf-debt-baseline.json (63 / 112 / 371 on 2026-10-11):
 *     FAIL  a count above its baseline                        (new debt)
 *     FAIL  a count below its baseline                        (a batch paid debt: lower the baseline to the
 *                                                              new count IN THE SAME COMMIT — the ratchet clicks)
 *     FAIL  a baseline above the committed one (git HEAD)     (lower only)
 *     FAIL  a baseline below its hard limit                   (the limit is the target; once a count reaches it,
 *                                                              the old hard-limit ratchet takes over)
 */
const SCAN = require('./perf-scan.js');
const SITES = SCAN.scan();
const COUNTS = SCAN.counts(SITES);
const HARD = Object.freeze({ writes: 10, reads: 13, catches: 112 });
const BASELINE_FILE = path.join(__dirname, 'perf-debt-baseline.json');
const BASE = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
const LABEL = { writes: 'raw writeFileSync (All writes atomic)', reads: 'unvalidated JSON.parse(readFileSync) (All reads validated)', catches: 'silent catch (No silent catch)' };
const offendersOf = (k) => Object.entries(COUNTS[k].byFile).map(([f, c]) => `${f}:${c}`);

// ═════════════════════════════════════════════════════════════════════════════
// KNOWN DEBT — the ratchet (writes · reads · catches)        — @test:regression
// ═════════════════════════════════════════════════════════════════════════════
{
  let committed = null;
  try {
    committed = JSON.parse(require('child_process').execSync('git show HEAD:test/perf-debt-baseline.json',
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString());
  } catch (e) { committed = null; console.log(`  (no committed baseline in HEAD yet — the lower-only check vs git starts at the first commit: ${String(e.message).split('\n')[0]})`); }
  for (const k of ['writes', 'reads', 'catches']) {
    const count = COUNTS[k].total, base = BASE[k], hard = HARD[k];
    ok(Number.isInteger(base), `baseline ${k} is a whole number (test/perf-debt-baseline.json)`);
    ok(base >= hard, `baseline ${k} ${base} is not below its hard limit ${hard} — at the limit, the limit is the ratchet`);
    if (committed && Number.isInteger(committed[k])) ok(base <= committed[k], `LOWER ONLY: baseline ${k} ${base} is above the committed ${committed[k]} — the baseline is never raised`);
    ok(count <= base, `NEW DEBT: ${count} ${LABEL[k]} > baseline ${base}. The counter may only go DOWN. ` +
      `Worst files: ${offendersOf(k).sort((a, b) => Number(b.split(':')[1]) - Number(a.split(':')[1])).slice(0, 5).join(', ')}`);
    ok(count >= base, `PAID DEBT: ${k} is ${count}, below the baseline ${base} — lower test/perf-debt-baseline.json ${k} to ${count} in the same commit (lower only)`);
    console.log(count > hard
      ? `  KNOWN DEBT: ${k} ${count}/${hard} (hard limit ${hard} MISSED; baseline ${base}; must not rise)`
      : `  ${k}: ${count}/${hard} — target met`);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// TARGET: All writes atomic          — @test:regression
// ═════════════════════════════════════════════════════════════════════════════
{
  // MATCH ANY RECEIVER (test/perf-scan.js): the first version of this scan matched only `fs.` and `_fs.`,
  // and so never saw `fs2.`, `_fs2.`, `_persistFs.` or `_sigFs.` — server.js uses all four. A ratchet that
  // cannot see the thing it guards is decoration. safe-write.js is excluded: it IS the atomic writer.
  const offenders = offendersOf('writes');
  ok(!offenders.some((o) => o.startsWith('safe-write.js')), 'safe-write.js is not counted — it is the atomic writer');
  ok(offenders.some((o) => o.startsWith('server.js')),
    'and server.js (protected, needs an approval package) is named among the offenders, not hidden');
  console.log(`  all-writes-atomic: ${COUNTS.writes.total} raw writeFileSync in ${offenders.length} runtime files (hard limit ${HARD.writes})`);
}

// ═════════════════════════════════════════════════════════════════════════════
// TARGET: All reads validated        — @test:failure
// ═════════════════════════════════════════════════════════════════════════════
{
  const offenders = offendersOf('reads');
  ok(offenders.filter((o) => o.startsWith('server.js')).length <= 1,
    'server.js names at most one unvalidated-reader entry (protected monolith; 0 once the 2026-10-15 perf-debt batch cleared it)');
  console.log(`  all-reads-validated: ${COUNTS.reads.total} unvalidated JSON reads in ${offenders.length} runtime files (hard limit ${HARD.reads})`);

  // event-risk-filter was one of them. This is the fix, asserted behaviourally.
  const erf = require('../event-risk-filter.js');

  // BACKWARD COMPATIBILITY: the injected fake implements readFileSync and NOTHING else. An
  // earlier version of this fix called `fs.existsSync` and broke every existing caller.
  const fakeFs = { readFileSync: () => '{"events":[{"type":"RBI"' };            // truncated JSON
  const cal = erf.loadCalendar(fakeFs, '/x/cal.json');
  eq(cal.length, 0, 'a corrupt calendar yields no events…');
  ok(cal.corrupt, '…but it is FLAGGED as corrupt, so it is not mistaken for an empty one');
  eq(Object.keys(cal).length, 0, 'the flag is non-enumerable — invisible to JSON and to every existing consumer');
  eq(JSON.stringify(cal), '[]', 'and it serialises as a plain empty array, breaking no consumer');

  const enoent = () => { const e = new Error('ENOENT: no such file'); e.code = 'ENOENT'; throw e; };
  const missing = erf.loadCalendar({ readFileSync: enoent }, '/x/none.json');
  eq(missing.length, 0, 'a MISSING calendar is also empty…');
  eq(missing.corrupt, undefined,
    '…and is NOT flagged: absent means "checked, nothing scheduled". ABSENT vs CORRUPT is decided ' +
    'by the error code, not by existsSync, so a fake fs with only readFileSync still works');

  const clear = erf.assess({ dateISO: '2026-07-09', calendar: missing, vix: 12 });
  eq(clear.verdict, 'CLEAR', 'an absent calendar with calm vol trades normally');
  const risky = erf.assess({ dateISO: '2026-07-09', calendar: cal, vix: 12 });
  eq(risky.verdict, 'REDUCE',
    'FAIL CLOSED: an UNREADABLE calendar halves size. Empty means "nothing scheduled"; unreadable ' +
    'means "could not check", and a crash mid-write used to make those identical');
  eq(risky.sizeScale, 0.5, 'and size is actually halved, not merely reported');
  ok(/unreadable/.test(risky.reason) && risky.calendarCorrupt, 'the reason names the missing evidence');
}

// ═════════════════════════════════════════════════════════════════════════════
// TARGET: No silent catch            — @test:characterization
// ═════════════════════════════════════════════════════════════════════════════
{
  // CHARACTERIZATION of the shape being counted: `catch (_) {}` swallows everything.
  let swallowed = false;
  try { (() => { throw new Error('gone'); })(); } catch (_) { /* exactly the pattern */ }
  ok(!swallowed, 'CHARACTERIZATION: a silent catch leaves no trace at all — that is the entire problem');

  // Not every silent catch is a bug, but every one must be JUSTIFIED IN PLACE:
  //   safe-write.js `closeSync(fd)` inside `finally` while already unwinding an error, and the
  //   best-effort `unlinkSync` of an orphan temp file, are defensible. They are still counted,
  //   because a rule with an unwritten exception list is a rule that erodes. Annotate, then the
  //   counter moves. History: 114 (2026-07-09, wider scope) → 112 (P1-T1, P1-T2) = the hard limit;
  //   371 on 2026-10-11 when the scope became server.js's require graph + public/js.
  const byFile = offendersOf('catches').sort((a, b) => Number(b.split(':')[1]) - Number(a.split(':')[1]));
  const srv = COUNTS.catches.byFile['server.js'] || 0;
  console.log(`  no-silent-catch: ${COUNTS.catches.total} remain (hard limit ${HARD.catches}); ${srv} are in the protected monolith; worst: ${byFile.slice(0, 3).join(', ')}`);
}

// ═════════════════════════════════════════════════════════════════════════════
// TARGET: Memory leak 0              — @test:memory-leak
// ═════════════════════════════════════════════════════════════════════════════
{
  // "Zero leak" cannot be PROVEN by sampling a heap. What can be proven is the invariant that
  // bounds each accumulator. Sampling is a corroboration, not the assertion.
  const pop = require('../pop-seller.js');
  let book = [{ id: 1, status: 'OPEN' }];
  for (let i = 0; i < 10000; i++) { book.push({ id: i + 2, status: 'CLOSED' }); book = pop._bounded(book); }
  ok(book.length <= 2001, 'pop-seller book is bounded (2,000 closed + all open)');
  ok(book.some((p) => p.status === 'OPEN'), 'and bounding never evicts state');

  const M = require('../module-contract.js');
  M._reset();
  for (let i = 0; i < 2000; i++) M.defineModule({ name: 'x', version: '1.0.0', replace: true, logWrite: () => {} });
  eq(M.listModules().length, 1, 'module registry is bounded under reload');
  M._reset();

  ok(typeof global.gc !== 'function' || (() => {
    global.gc(); const b = process.memoryUsage().heapUsed;
    for (let i = 0; i < 50000; i++) require('../engine-verdict.js').abstain('x', '1', 'y');
    global.gc(); return process.memoryUsage().heapUsed - b < 8 * 1024 * 1024;
  })(), '50k verdicts retain nothing measurable (only asserted under --expose-gc)');
  if (typeof global.gc !== 'function') console.log('  (heap corroboration skipped: run with --expose-gc)');
}

// ═════════════════════════════════════════════════════════════════════════════
// TARGET: API <50ms                  — @test:performance (partial)
// ═════════════════════════════════════════════════════════════════════════════
{
  // What CAN be measured here: the module-contract router, mounted on a bare express app with
  // no engines. This measures the framework path and the handlers, NOT the 168 routes in
  // server.js, which cannot be timed without booting the engines. Do not read this as coverage.
  const express = require('express');
  const M = require('../module-contract.js');
  M._reset();
  M.defineModule({ name: 'p', version: '1.0.0', logWrite: () => {}, checks: () => [{ name: 'a', status: 'ok' }] });
  const app = express(); app.use('/api/m', M.mountAll());
  const srv = app.listen(0);

  return new Promise((resolve) => srv.once('listening', resolve)).then(async () => {
    const port = srv.address().port;
    const t = [];
    for (let i = 0; i < 50; i++) {
      const t0 = process.hrtime.bigint();
      await fetch(`http://127.0.0.1:${port}/api/m/p/health`);
      t.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    t.sort((a, b) => a - b);
    const p95 = t[Math.floor(t.length * 0.95)];
    ok(p95 < 50, `module-contract /health p95 = ${p95.toFixed(2)} ms (target <50 ms)`);
    console.log(`  API: /api/m/*/health p95 ${p95.toFixed(2)} ms — the 168 server.js routes are UNMEASURED`);
    srv.close(); M._reset();

    // ═════════════════════════════════════════════════════════════════════════
    // TARGET: WebSocket latency <100ms   — UNKNOWN, and it must say so
    // ═════════════════════════════════════════════════════════════════════════
    {
      const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
      ok(!/new\s+WebSocket\.Server|new\s+WebSocketServer|require\(['"]ws['"]\)/.test(server),
        'there is no WebSocket SERVER in server.js — `ws` is a broker client in dhan-ws-feed.js only');
      const M2 = require('../module-contract.js');
      M2._reset();
      const m = M2.defineModule({ name: 'w', version: '1.0.0', logWrite: () => {} });
      eq(m.wsChannel().attached, false,
        'UNKNOWN: WebSocket latency cannot be measured because no WebSocket exists. The surface ' +
        'reports attached:false rather than a fabricated latency');
      M2._reset();
      console.log('  WebSocket latency: UNKNOWN — no server exists. Not "met", not "missed".');
    }

    // ═════════════════════════════════════════════════════════════════════════
    // TARGET: Dashboard refresh 250ms    — @test:integration
    // ═════════════════════════════════════════════════════════════════════════
    {
      // Preserve the measured characterization on the retained detailed view.
      // The rebuilt home overview has its own single-flight polling regression
      // tests in dashboard-overview.test.js; it must not inherit a minimum
      // number of independent timers from the problem it replaces.
      /* PATH updated 2026-10-10 (PROGRESS-S1): dashboard-advanced.html was restored
         as public/dashboard.html on 2026-10-05 (backups/ui-before-restore-20261005-2230/
         restore-plan.json). Located by content — the detailed view's H/L pane. */
      const dash = (() => {
        for (const f of ['dashboard-advanced.html', 'dashboard.html']) {
          const p = path.join(ROOT, 'public', f);
          if (!fs.existsSync(p)) continue;
          const s = fs.readFileSync(p, 'utf8');
          if (s.includes('async function loadHLMap()')) return s;
        }
        throw new Error('no dashboard page under public/ is the detailed (H/L map) view');
      })();
      const intervals = [...dash.matchAll(/setInterval\([^,]+,\s*(\d+)\)/g)].map((m2) => Number(m2[1]));
      ok(intervals.length >= 15, `advanced dashboard runs ${intervals.length} independent polling timers`);
      const fastest = Math.min(...intervals);
      eq(fastest, 1000, 'the fastest timer polls once per second');

      // 250 ms is a RENDER budget, not a poll interval. Sixteen timers at 250 ms is 64 HTTP
      // requests per second from one open tab, against a single-threaded Node monolith with no
      // WebSocket. Meeting the number that way would MISS the intent.
      ok(fastest >= 1000,
        'no timer polls faster than 1s. A 250 ms refresh is achievable only by pushing over a ' +
        'WebSocket — polling 16 endpoints at 250 ms would issue 64 req/s per tab');
      console.log(`  Advanced dashboard: ${intervals.length} timers, fastest ${fastest} ms. ` +
        '250 ms refresh is BLOCKED on the WebSocket server (UI-03).');
    }

    // ═════════════════════════════════════════════════════════════════════════
    // TARGET: CPU under 20%             — UNKNOWN from a test process
    // ═════════════════════════════════════════════════════════════════════════
    {
      // process.cpuUsage() measures THIS process running a test suite. It says nothing about a
      // production server under market-hours load. Reporting it as "CPU 3% ✓" would be a lie
      // dressed as a measurement.
      const u = process.cpuUsage();
      ok(u.user >= 0, 'cpuUsage() is readable, and it measures the WRONG process');
      console.log('  CPU under load: UNKNOWN — requires a running server during market hours.');
    }

    // ── @test:rollback ─────────────────────────────────────────────────────
    {
      const erf = require('../event-risk-filter.js');
      for (const fn of ['assess', 'nearestEvent', 'daysBetween', 'loadCalendar', 'SEV']) {
        ok(erf[fn] !== undefined, `ROLLBACK: pre-existing export \`${fn}\` survives`);
      }
      const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
      ok(/eventRiskFilter\.loadCalendar\(_sigFs, _EVENT_CAL_PATH\)/.test(server),
        'ROLLBACK: the protected caller is unchanged — loadCalendar keeps its exact signature and never throws');
      const v = erf.assess({ dateISO: '2026-07-09', calendar: [], vix: 12 });
      ok('verdict' in v && 'sizeScale' in v && 'reason' in v,
        'ROLLBACK: assess() keeps every field its callers read; calendarCorrupt is additive');
    }

    console.log(`\n${n} assertions passed`);
  });
}
