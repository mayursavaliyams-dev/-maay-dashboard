/* mcp-server.test.js
 *
 * The property under test is not "do the tools work". It is that this bridge
 * CANNOT write. A read-only intention is a comment; a read-only guarantee is
 * something a test can fail on.
 *
 * @test:unit @test:failure @test:regression
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const M = require('../mcp-server.js');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };

const SRC = fs.readFileSync(path.join(__dirname, '..', 'mcp-server.js'), 'utf8');

/* ── @test:failure — it cannot write, and not because it chooses not to ─────── */
{
  ok(!/method:\s*['"](POST|PUT|PATCH|DELETE)/i.test(SRC),
     'no fetch in this file names a mutating method — a language model must not be the thing '
     + 'that decides to change a watchlist, let alone place an order');

  for (const p of ['/api/watchlists', '/api/engine/halt-all', '/api/order', '/api/pop/close']) {
    if (p === '/api/watchlists') continue;   // readable, and read-only by verb
    ok(!M.ALLOWED.has(p), `${p} is not reachable from the bridge`);
  }

  await0(M.read('/api/engine/halt-all'), 'not on the read allowlist',
    'a path outside the allowlist is refused before any request is made');
  await0(M.read('/api/anything-new'), 'not on the read allowlist',
    'and so is a path someone adds later without updating the list');
}

/* Small helper: assert an async call rejects with a message containing `frag`.
 * Declared after use on purpose — hoisting makes the block above read in the
 * order the properties matter. */
function await0(promise, frag, msg) {
  n++;
  promise.then(
    () => { throw new Error(`expected a refusal: ${msg}`); },
    (e) => { assert.ok(e.message.includes(frag), `${msg} — got: ${e.message}`); },
  );
}

// ── @test:unit — every tool is declared, described and callable ──────────────
{
  const names = Object.keys(M.TOOLS);
  ok(names.length >= 5, `${names.length} tools exposed`);
  for (const [name, t] of Object.entries(M.TOOLS)) {
    ok(typeof t.run === 'function', `${name} is callable`);
    ok(typeof t.description === 'string' && t.description.length > 40,
       `${name} has a real description — the description is what decides whether the right tool gets used`);
    ok(t.schema && t.schema.type === 'object', `${name} declares an input schema`);
  }
}

/* ── @test:regression — the research tool must not drift from the docs ───────
 *
 * These numbers are conclusions from docs/095, 104, 105 and 106. If someone edits
 * one here without editing the page, the bridge starts quoting a study that does
 * not exist. */
{
  const r = M.TOOLS.bot_research;
  ok(/docs\/095/.test(r.description) === false, 'the description stays about content, not filenames');
  return0(r);
}
async function return0(r) {
  const out = await r.run();
  eq(out.expiryDayNifty.buying.tPerExpiry, -3.27, 'docs/104: buying t per expiry');
  eq(out.expiryDayNifty.sellingMonthly.tPerExpiry, -0.02, 'docs/104: the monthly series has no edge');
  eq(out.stopLoss.stop100.t, 3.68, 'docs/106: the 100% stop');
  eq(out.displayedProbabilities.brier, 0.2969, 'docs/105-adjacent: worse than a coin flip at 0.25');
  ok(/UNMEASURED/.test(out.stopLoss.caveat),
     'the slippage caveat travels with the stop result — the number is only true at a fill nobody has measured');
  ok(/CEILING/.test(out.buyTheLow.caveat),
     'and the buy-the-low base rate says it is a ceiling, so it cannot be read as an achievable return');
}

/* ── @test:integration — the protocol answers, and says when the bot is down ── */
(async () => {
  const drive = (env) => new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(__dirname, '..', 'mcp-server.js')],
      { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ...env } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope' } }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'bot_readiness', arguments: {} } }) + '\n');
    /* KILL, THEN CLOSE THE PIPES. `p.kill()` alone is not enough on Windows:
       the parent's read handle on p.stdout stays open, its 'data' listener keeps
       the event loop alive, and this process prints "37 assertions passed" and
       then never exits. Standalone it usually drains anyway; under the runner's
       spawnSync — which waits without bound — it hung the entire run. Three such
       runs were found alive at once on 2026-09-08, started hours apart.
       unref() so a child that outlives the kill cannot hold us either. */
    setTimeout(() => {
      p.kill();
      try { p.stdout.destroy(); p.stdin.destroy(); } catch (_) { /* already closed */ }
      try { p.unref(); } catch (_) { /* not spawnable-detached, fine */ }
      resolve(out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)));
    }, 6000);
  });

  const msgs = await drive({ BOT_BASE: 'http://127.0.0.1:59999', MCP_TIMEOUT_MS: '1500' });
  const byId = Object.fromEntries(msgs.map((m) => [m.id, m]));

  eq(byId[1].result.serverInfo.name, 'antigravity-bot', 'initialize answers');
  ok(byId[2].result.tools.length >= 5, 'tools/list answers with the tools');
  ok(byId[3].error && /unknown tool/.test(byId[3].error.message), 'an unknown tool is a protocol error');

  const down = byId[4].result;
  eq(down.isError, true, 'a call against a dead bot is flagged as an error');
  ok(/not answering/.test(down.content[0].text),
     'and it SAYS the bot is not running. An empty result would read as "nothing is happening", '
     + 'which is a different and far more dangerous claim than "I could not look".');

  console.log(`\n${n} assertions passed`);

  /* EXIT EXPLICITLY, as every other suite in this directory does — route-smoke,
     capture-wiring, greek-provenance and route-guard-install all end this way.

     This file did not. It relied on the event loop draining, and under `npm test`
     it sometimes did not: on 2026-09-08 three runs were found alive at once,
     hours apart, each stopped here after printing its results. They had been
     accumulating on the machine and the only symptom was "the suite seems slow".
     The runner now kills a hung suite at 300s and names it, which is how this was
     finally seen rather than guessed at.

     WHAT I DID NOT ESTABLISH: the precise race. A probe reproducing the spawn,
     the kill and the pipe teardown shows NO lingering handle in the parent and
     exits cleanly, so the leak is not something this file can point at. What is
     certain is that the drain is not reliable here, and that an explicit exit is
     both the convention in this directory and deterministic. The race is recorded
     as unexplained rather than described as understood. */
  process.exit(0);
})();
