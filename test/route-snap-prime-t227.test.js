/**
 * route-snap-prime-t227 — T227: /api/event-filter + /api/regime answered 202 at 4.2 s on the FIRST read
 * of a process (measured 10-14 18:49: the 15:42 bot had never computed the regime snapshot, runs 1,
 * computeMs 12,678 → 3 × 202 at 4.2 s, then 200). The fix primes the regime snapshot and the default
 * (SENSEX) gamma-blast detect snapshot ONCE after boot, so the first page read is answered from a value.
 * Run: node test/route-snap-prime-t227.test.js
 *
 * @test:unit @test:regression @test:performance
 *
 *   §1  mechanism: a never-computed snapshot answers PENDING (202) after coldWaitMs; once refresh()
 *       has finished, the next read is FRESH at once (this is what the boot prime buys).
 *   §2  server.js wiring: one boot prime for _regimeSnap and _gbDetectSnaps SENSEX, a one-shot
 *       timer (unref'd, >= 60 s after boot), no silent catch (refresh() never rejects).
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { RouteSnapshot } = require('../route-snapshot.js');

let failures = 0, passed = 0;
const ok = (c, m) => { try { assert.ok(c, m); passed++; console.log('  ✓ ' + m); } catch (e) { failures++; console.log('  ✗ ' + m); } };

(async () => {
  console.log('§1 mechanism');
  const slow = () => new Promise((r) => setTimeout(() => r({ v: 1 }), 120));
  const cold = new RouteSnapshot({ name: 't227-cold', compute: slow, coldWaitMs: 20 });
  const r1 = await cold.read();
  ok(r1.state === 'PENDING', 'never computed: first read is PENDING (202) after coldWaitMs');

  const primed = new RouteSnapshot({ name: 't227-primed', compute: slow, coldWaitMs: 20 });
  await primed.refresh();
  const t0 = Date.now();
  const r2 = await primed.read();
  ok(r2.state === 'FRESH' && r2.value.v === 1, 'primed once: first read is FRESH with the value');
  ok(Date.now() - t0 < 50, 'primed read answers at once (< 50 ms)');

  console.log('§2 server.js wiring');
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const m = src.match(/\/\* T227[\s\S]*?\*\/[ \t]*\r?\n(setTimeout\(.*\);)[ \t]*\r?$/m);
  ok(!!m, 'a T227 boot-prime block exists');
  const block = m ? m[1] : '';
  ok(/_regimeSnap\.refresh\(\)/.test(block), 'it primes the regime snapshot (/api/regime + /api/event-filter)');
  ok(/_gbDetectSnaps\.get\('SENSEX'\)\.refresh\(\)/.test(block), 'it primes the default gamma-blast detect snapshot (SENSEX)');
  ok(/\.unref\?\.\(\)/.test(block), 'one-shot timer is unref\'d');
  const delay = Number(((block.match(/\},\s*([\d_]+(?:\s*\*\s*\d+)*)\s*\)/) || [])[1] || '0').replace(/_/g, '').split('*').reduce((a, b) => a * Number(b), 1));
  ok(delay >= 60000, `primed >= 60 s after boot (feeds up first): ${delay} ms`);
  ok(!/catch\s*\(/.test(block), 'no silent catch (refresh() never rejects)');
  ok(!/setInterval/.test(block), 'no new repeating timer (keep-warm stays the shared tick)');

  console.log(`\nroute-snap-prime-t227: ${passed} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
})();
