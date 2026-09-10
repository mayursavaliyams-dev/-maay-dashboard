'use strict';
/**
 * fo-calibration resolver — the half that makes the number legitimate.
 * Run: node test/fo-resolver.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE DEFECT THIS WAS WRITTEN FOR — found 2026-09-09, in my own work
 *
 * `record()` was wired into the scan on 2026-09-08. `resolve()` was written the
 * same day and **nothing ever called it**.
 *
 * That is a defect in the ARGUMENT, not just the code. `docs/120` §0 claims the
 * likelihood is legitimate — as against the bare "direction probability" the
 * design forbids — precisely because it can be shown to be wrong. A forecast that
 * is never scored is never shown to be anything. Falsifiable in principle and
 * never falsified in practice is the same unfalsifiable number, one level up,
 * wearing a ledger.
 *
 * So the assertions below are about the resolver actually running, costing
 * nothing when there is nothing to score, and never quietly dropping the rows it
 * could not price.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const C = require(path.join(ROOT, 'fo-calibration.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fo-res-'));
const LED = path.join(TMP, 'cal.json');
const t0 = Date.UTC(2026, 8, 8, 4, 0, 0);
const DAY = 24 * 3600 * 1000;

console.log('fo-resolver\n');

/* ── §1 — it is actually called ─────────────────────────────────────────────*/
console.log('  §1 — a ledger nobody resolves stays UNCALIBRATED forever');

const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
const code = server.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

ok(/function _resolveForecasts\(\)/.test(code), 'server.js defines a resolver');
ok(/await _resolveForecasts\(\)/.test(code),
  'and the scan AWAITS it — this is the assertion the whole file exists for: record() was wired '
  + 'and resolve() was not, so nothing would ever have been scored');
ok(/foCalibration\.resolve\(/.test(code), 'it calls fo-calibration.resolve');
ok(/foCalibration\.record\(/.test(code), 'beside the record() call that was already there');
ok((code.match(/setInterval\(/g) || []).length === 16,
  'and it did NOT add a timer — 16 before, 16 after; the count is ratcheted');

/* ── §2 — it costs nothing when nothing is due ──────────────────────────────*/
console.log('\n  §2 — no quote is fetched for a forecast that is not due yet');

ok(/const due = st\.rows\.filter\(\(r\) => !r\.resolution && new Date\(r\.resolveAfter\)/.test(code),
  'due rows are selected BEFORE any price is fetched');
ok(/if \(!due\.length\)/.test(code) && /return;/.test(code),
  'and with none due it returns without calling the quote API — the scan runs every 60 seconds, '
  + 'and pricing every open forecast each tick would cost more than the readings being scored');
const dueIdx = code.indexOf('const due =');
const quoteIdx = code.indexOf('foStock.quotes(syms');
ok(dueIdx > 0 && quoteIdx > dueIdx,
  'the ordering is real, not incidental: the filter appears before the fetch in the source');

/* ── §3 — an unpriceable row is NOT left pending ────────────────────────────*/
console.log('\n  §3 — the failures stay in the denominator');

ok(/priceBySymbol\[sym\] = q \? q\.price : null;/.test(code),
  'a symbol with no quote is passed as an explicit null, not omitted');
ok(/leave it pending forever, which flatters the ledger/.test(server),
  'and the reason is written down: skipping it would keep the failures out of the denominator');

/* Proved against the real resolver rather than asserted about it. */
C.record({ id: 'p1', symbol: 'GOODCO', agentId: 'governance', likelihood: 70,
           scenario: 'falls 3%', direction: 'NEGATIVE', window: 'INTRADAY', anchorPrice: 100 },
         { file: LED, now: () => t0 });
C.record({ id: 'p2', symbol: 'DELISTED', agentId: 'flows', likelihood: 60,
           scenario: 'falls 3%', direction: 'NEGATIVE', window: 'INTRADAY', anchorPrice: 100 },
         { file: LED, now: () => t0 });

const early = C.resolve({ GOODCO: 90, DELISTED: null }, { file: LED, now: () => t0 + 1000 });
ok(early.resolved === 0 && early.pending === 2,
  'before the horizon, nothing resolves — a forecast judged early is judged on a move it did not claim');

const out = C.resolve({ GOODCO: 90, DELISTED: null }, { file: LED, now: () => t0 + DAY });
ok(out.hit === 1, 'a 10% fall against a 3% threshold is a HIT');
ok(out.unresolvable === 1,
  'and the symbol with no price becomes UNRESOLVABLE — it does NOT stay pending, which is what '
  + 'would have quietly removed it from the count');
ok(out.pending === 0, 'nothing is left pending after its horizon has passed');

const rep = C.report({ file: LED });
ok(rep.HIT === 1 && rep.UNRESOLVABLE === 1 && rep.PENDING === 0,
  'and the report shows all three, so a run of unpriceable symbols is visible rather than absorbed');
ok(rep.status === 'UNCALIBRATED' && rep.hitRate === null,
  `with ${rep.scored} scored it still publishes NO hit rate — one HIT is not a 100% hit rate`);

/* ── §4 — the lag is disclosed, not assumed away ────────────────────────────*/
console.log('\n  §4 — resolved when it was resolved');

const rows = C.load(LED).rows;
ok(rows.every((r) => !r.resolution || r.resolvedAt),
  'every resolved row records WHEN it was resolved');
ok(new Date(rows[0].resolvedAt).getTime() > new Date(rows[0].resolveAfter).getTime(),
  'and that moment is later than the horizon, because the scan only runs 08:00-17:00 IST — an '
  + 'INTRADAY forecast made at 15:00 is scored the next morning');
ok(/the lag is visible rather than assumed away/.test(server),
  'the API says so rather than implying the score was taken at the horizon');
ok(/lastResolve: _foResolveLast/.test(code),
  'and /api/fo-monitor/calibration carries the last resolve, so "never ran" is distinguishable '
  + 'from "nothing was due"');
ok(/pending: st\.rows\.filter\(\(r\) => !r\.resolution\)\.length/.test(code),
  'a run with nothing due still records the pending count — silence from the resolver is not '
  + 'evidence that the ledger is empty');

/* ── §5 — it cannot take the scan down ──────────────────────────────────────*/
console.log('\n  §5 — a failing resolver does not kill the monitor');

ok(/catch \(e\) \{[\s\S]{0,200}_foResolveLast = \{ \.\.\._foResolveLast/.test(code),
  'the resolver catches its own errors and records them');
ok(/ledger unreadable/.test(code),
  'and an unreadable ledger is reported rather than treated as an empty one — a write would '
  + 'otherwise overwrite scored outcomes that could not be read');

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} assertions passed`);
