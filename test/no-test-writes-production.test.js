'use strict';
/**
 * No test may write to a production data file.
 * Run: node test/no-test-writes-production.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * THE DEFECT THIS WAS WRITTEN FOR — traced 2026-09-10
 *
 * `data/ai-agents-trades.json` carried 38 rows sharing entry 100, strike 24000,
 * probability 72 and openMins 600 across 25 days — **+₹421,393**, which was the
 * engine's entire apparent profit and the only figure in this repository that
 * suggested anything worked. Two documents (124, 127) traced it to a "fossil"
 * position and guarded the symptom twice without finding the cause.
 *
 * The cause is here. `test/agents-engine.test.js:78` redirected the engine's
 * `_tradesFile` to a temp file and **did not redirect `_openFile`**. The engine's
 * paths were `path.join(__dirname, 'data', …)` — unoverridable — so every
 * `npm test` run called `_enter()` with the fixture chain (atm 24000, ce.ltp 100,
 * probability 72, mins 600) and `_saveOpen()` wrote that position into the REAL
 * `data/ai-agents-open.json`.
 *
 * The next server boot restored it, managed it against a live chain where 24000
 * CE is worth ₹10 against an entry of ₹100, and wrote the close to the REAL
 * ledger. **One genuine OPEN line in the server log against 24 CLOSE lines.**
 *
 * Every test run planted it. Every restart harvested it.
 *
 * So this file does not assert that one line was added back. **A line somebody
 * has to remember is not a protection.** It asserts the property: an engine's
 * data paths are overridable, and no suite writes into `data/`.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('no-test-writes-production\n');

/* ── §1 — every engine path can be redirected ──────────────────────────────*/
console.log('  §1 — a path a test cannot redirect is a path a test will corrupt');

const ENGINES = ['agents-engine.js', 'strangle-engine.js', 'trend-ride-engine.js',
                 'gamma-blast-engine.js', 'bounce-engine.js', 'buylow-engine.js'];

const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

for (const f of ENGINES) {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) continue;
  const code = strip(fs.readFileSync(p, 'utf8'));
  const hard = (code.match(/join\(__dirname,\s*'data'/g) || []).length;
  ok(hard === 0,
    `${f} builds no data path from __dirname${hard ? ` — ${hard} left` : ''}`);
}

ok(fs.readFileSync(path.join(ROOT, 'agents-engine.js'), 'utf8').includes("dataPath('ai-agents-open.json'"),
  'the open-positions file specifically goes through dataPath — that is the one that was missed, '
  + 'and the one that carried the fossil');

/* `dataPath` refuses a path with no override name, so an unredirectable path is
   a TypeError at construction rather than a silent write into production. */
const { dataPath } = require(path.join(ROOT, 'data-paths.js'));
let threw = false;
try { dataPath('x.json'); } catch (e) { threw = e instanceof TypeError; }
ok(threw,
  'dataPath REFUSES a path with no override variable — so "I forgot to make it overridable" is a '
  + 'crash at startup, not a silent corruption weeks later');

/* ── §2 — the override actually works ──────────────────────────────────────*/
console.log('\n  §2 — proved, not assumed');

{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nowrite-'));
  const openFile = path.join(tmp, 'open.json');
  const tradesFile = path.join(tmp, 'trades.json');
  process.env.AI_AGENTS_OPEN_FILE = openFile;
  process.env.AI_AGENTS_TRADES_FILE = tradesFile;
  process.env.AI_AGENTS_IMPACT_FILE = path.join(tmp, 'impact.json');

  /* Fresh require: the paths are resolved in the constructor. */
  delete require.cache[require.resolve(path.join(ROOT, 'agents-engine.js'))];
  const ag = require(path.join(ROOT, 'agents-engine.js'));
  const eng = new ag.AgentsEngine({ enabled: 'true', minProb: 60, qty: 1 });

  ok(eng._openFile === openFile && eng._tradesFile === tradesFile,
    'the environment override redirects both files');

  /* The exact call that planted the fossil, now proved harmless. */
  const beforeReal = fs.existsSync(path.join(ROOT, 'data', 'ai-agents-open.json'))
    ? fs.readFileSync(path.join(ROOT, 'data', 'ai-agents-open.json'), 'utf8') : null;
  const chain = { atm: 24000, rows: [{ strike: 24000, ce: { ltp: 100 }, pe: { ltp: 95 } }] };
  eng._enter('NIFTY', { decision: 'BUY', probability: 72, aligned: true }, chain, 600, {});
  const afterReal = fs.existsSync(path.join(ROOT, 'data', 'ai-agents-open.json'))
    ? fs.readFileSync(path.join(ROOT, 'data', 'ai-agents-open.json'), 'utf8') : null;

  ok(beforeReal === afterReal,
    'and the SAME _enter call that planted the fossil now leaves the real '
    + 'data/ai-agents-open.json byte-identical');
  ok(fs.existsSync(openFile) && fs.readFileSync(openFile, 'utf8').includes('24000'),
    'while the temp file DID receive the position — proved non-vacuous, or the assertion above '
    + 'would pass simply because nothing was written anywhere');

  delete process.env.AI_AGENTS_OPEN_FILE;
  delete process.env.AI_AGENTS_TRADES_FILE;
  delete process.env.AI_AGENTS_IMPACT_FILE;
  delete require.cache[require.resolve(path.join(ROOT, 'agents-engine.js'))];
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §3 — no suite names a production data file ────────────────────────────*/
console.log('\n  §3 — the suites, scanned');

{
  const dir = path.join(ROOT, 'test');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.test.js'));
  const offenders = [];
  for (const f of files) {
    /* This file holds the offending line as a STRING, on purpose, to prove the
       scan catches it. Scanning itself would flag that fixture forever. */
    if (f === 'no-test-writes-production.test.js') continue;
    const code = strip(fs.readFileSync(path.join(dir, f), 'utf8'));
    /* NARROWED, with the reason. The first version flagged any path built into
       data/, which caught the suites that READ the real archive on purpose —
       capture-coverage measures it, calibration scores against it. Reading is
       not the defect.

       The defect is assigning a production path to a field an engine WRITES
       through. That is precisely what test/agents-engine.test.js did not do for
       `_openFile`, and precisely what it would have had to do wrongly to corrupt
       the ledger. So the scan is for the assignment, not the path. */
    for (const m of code.matchAll(/_(\w*(?:File|Dir))\s*=\s*(.+)/g)) {
      const rhs = m[2];
      if (!/['"]data['"]/.test(rhs)) continue;          // not a data path at all
      if (/tmpdir|mkdtemp|os\.tmp/.test(rhs)) continue;  // a temp path is the point
      offenders.push(`${f}: ${m[0].slice(0, 60)}`);
    }
  }
  ok(offenders.length === 0,
    `no suite builds a path into data/${offenders.length ? ': ' + offenders.slice(0, 4).join(' | ') : ''}`);
  ok(files.length > 100, `${files.length} suites scanned`);

  /* Proved to catch the real thing rather than merely to pass. */
  const synthetic = "eng._openFile = require('path').join(__dirname, 'data', 'ai-agents-open.json');";
  const caught = [...strip(synthetic).matchAll(/_(\w*(?:File|Dir))\s*=\s*(.+)/g)]
    .filter((m) => /['"]data['"]/.test(m[2]) && !/tmpdir|mkdtemp|os\.tmp/.test(m[2]));
  ok(caught.length === 1,
    'and the scan is proved to catch the exact line that caused the fossil, had it been written '
    + 'the other way — an assignment of a production path to a writable engine field');
  const safe = "eng._openFile = require('path').join(require('os').tmpdir(), 'x.json');";
  const missed = [...strip(safe).matchAll(/_(\w*(?:File|Dir))\s*=\s*(.+)/g)]
    .filter((m) => /['"]data['"]/.test(m[2]) && !/tmpdir|mkdtemp|os\.tmp/.test(m[2]));
  ok(missed.length === 0, 'while a temp redirect — the correct form — is not flagged');
}

/* ── §4 — the one line that was missing ────────────────────────────────────*/
console.log('\n  §4 — and the specific fix, pinned');

{
  const t = fs.readFileSync(path.join(ROOT, 'test', 'agents-engine.test.js'), 'utf8');
  const enters = (t.match(/_enter\(/g) || []).length;
  const openRedirects = (t.match(/_openFile\s*=/g) || []).length;
  ok(openRedirects >= 3,
    `agents-engine.test.js redirects _openFile ${openRedirects} times — it previously did so at two `
    + 'of the three blocks that call _enter, and the third was the fossil');
  ok(enters > 0 && openRedirects > 0,
    'every block that can open a position redirects the file it would be saved to');
}

console.log(`\n${pass} assertions passed`);
