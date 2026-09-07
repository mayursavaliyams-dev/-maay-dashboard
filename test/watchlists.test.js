/* watchlists.test.js
 *
 * The property that matters here is not "can it add a symbol". It is that user
 * data — the one kind of data in this repository that no process can rebuild —
 * is never destroyed by a recovery path.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const W = require('../watchlists.js');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.strictEqual(a, b, m); };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-'));
const file = (name) => path.join(TMP, name);

// ── @test:unit — a list needs a real name ────────────────────────────────────
{
  const s = { v: 1, lists: [] };
  eq(W.createList(s, '').ok, false, 'an empty name is refused');
  eq(W.createList(s, '   ').ok, false, 'and so is one that is only whitespace');
  ok(/needs a name/.test(W.createList(s, '  ').reason), 'with a reason a person can act on');
  eq(W.createList(s, 'x'.repeat(41)).ok, false, `a name past ${W.LIMITS.maxNameLength} characters is refused`);

  const made = W.createList(s, '  Bank   Nifty  ', 1000);
  eq(made.ok, true, 'a real name is accepted');
  eq(made.store.lists[0].name, 'Bank Nifty', 'and is trimmed with runs of whitespace collapsed');
  eq(made.store.lists[0].symbols.length, 0, 'a new list starts empty');
  eq(s.lists.length, 0, 'the original store is not mutated — the mutators are pure');
}

// ── @test:unit — two lists cannot share a name ───────────────────────────────
{
  const a = W.createList({ v: 1, lists: [] }, 'Banks', 1000).store;
  const dup = W.createList(a, 'banks', 2000);
  eq(dup.ok, false,
     'a second "banks" is refused — in a dropdown the two are indistinguishable and picking wrong is silent');
  ok(/already exists/.test(dup.reason), 'and says so plainly');

  const renamed = W.createList(a, 'IT', 2000).store;
  eq(W.renameList(renamed, renamed.lists[1].id, 'BANKS').ok, false,
     'renaming into an existing name is refused for the same reason');
  eq(W.renameList(renamed, renamed.lists[0].id, 'Banks ').ok, true,
     'but a list may keep its own name — it does not collide with itself');
}

// ── @test:unit — adding a symbol twice is not an error ───────────────────────
{
  let s = W.createList({ v: 1, lists: [] }, 'Banks', 1000).store;
  const id = s.lists[0].id;
  s = W.addSymbol(s, id, ' hdfcbank ').store;
  eq(s.lists[0].symbols[0], 'HDFCBANK', 'symbols are trimmed and upper-cased');

  const again = W.addSymbol(s, id, 'HDFCBANK');
  eq(again.ok, true, 'adding it a second time succeeds — it is already true, not an error');
  eq(again.store.lists[0].symbols.length, 1, 'and does not duplicate it');

  eq(W.addSymbol(s, 'wl_nope', 'TCS').ok, false, 'an unknown list id is refused');
  eq(W.removeSymbol(s, id, 'TCS').ok, false, 'removing a symbol that is not there is refused, not silently ignored');
  eq(W.removeSymbol(s, id, 'HDFCBANK').store.lists[0].symbols.length, 0, 'removing one that is there works');
}

// ── @test:unit — an unknown symbol is refused when a universe is supplied ────
{
  let s = W.createList({ v: 1, lists: [] }, 'Banks', 1000).store;
  const id = s.lists[0].id;
  const known = new Set(['HDFCBANK', 'ICICIBANK']);
  eq(W.addSymbol(s, id, 'HDFCBANK', { known }).ok, true, 'a known symbol goes in');
  const typo = W.addSymbol(s, id, 'HDFCBNK', { known });
  eq(typo.ok, false,
     'a typo is refused — stored silently it becomes a row that never resolves and reads as missing data forever');
  ok(/not in the stock universe/.test(typo.reason), 'and the reason names the cause');
  eq(W.addSymbol(s, id, 'ANYTHING').ok, true, 'with no universe supplied, nothing is checked');
}

// ── @test:integration — an absent file is empty; an unreadable one is not ────
{
  const missing = W.load(file('never-written.json'));
  eq(missing.ok, true, 'a store that was never created reads as an empty store — that is the correct first run');
  eq(missing.store.lists.length, 0, 'with no lists');

  const bad = file('corrupt.json');
  fs.writeFileSync(bad, '{"lists":[{"id":"wl_1","name":"Banks","symbols":["TCS"]}');   // truncated
  const read = W.load(bad);
  eq(read.ok, false, 'a truncated store does not read as empty');
  eq(read.corrupt, true, 'it is flagged corrupt');
  ok(/not valid JSON/.test(read.reason), 'and says what was wrong with it');
}

/* ── @test:regression — the recovery that destroys the data ───────────────────
 *
 * This is the whole reason the module exists in this shape. "Can't parse it,
 * start fresh" is the natural thing to write, and it silently deletes the only
 * copy of something no feed, archive or backtest can rebuild. */
{
  const bad = file('guard.json');
  const original = '{"lists":[{"id":"wl_1","name":"My picks","symbols":["TCS","INFY"]}';
  fs.writeFileSync(bad, original);

  const attempt = W.mutate((s) => W.createList(s, 'New list', 1000), bad);
  eq(attempt.ok, false, 'a write against a corrupt store is refused');
  eq(attempt.corrupt, true, 'and identified as corruption, not as a validation failure');
  ok(/refusing to write over it/.test(attempt.reason), 'the refusal says what it is protecting');
  eq(fs.readFileSync(bad, 'utf8'), original,
     'and the damaged file is left exactly as it was — the user\'s symbols are still in there to recover');
}

// ── @test:integration — a write survives a crash, because it is atomic ───────
{
  const f = file('atomic.json');
  const first = W.mutate((s) => W.createList(s, 'Banks', 1000), f);
  eq(first.ok, true, 'the first write creates the file');
  const second = W.mutate((s) => W.addSymbol(s, s.lists[0].id, 'TCS', { now: 2000 }), f);
  eq(second.ok, true, 'the second write updates it');

  const back = W.load(f);
  eq(back.store.lists.length, 1, 'one list round-trips');
  eq(back.store.lists[0].symbols[0], 'TCS', 'with its symbol');
  eq(back.store.lists[0].name, 'Banks', 'and its name');
  ok(!fs.existsSync(`${f}.tmp`), 'no temp file is left behind');
}

// ── @test:unit — several lists, which is the point of the feature ────────────
{
  let s = { v: 1, lists: [] };
  for (const name of ['Banks', 'IT', 'Pharma']) s = W.createList(s, name, 1000).store;
  eq(s.lists.length, 3, 'three named lists coexist');
  ok(new Set(s.lists.map((l) => l.id)).size === 3, 'each with a distinct id, so a rename never breaks a reference');
  s = W.deleteList(s, s.lists[1].id).store;
  eq(s.lists.map((l) => l.name).join(','), 'Banks,Pharma', 'deleting one leaves the others untouched and in order');
}

/* ── @test:regression — the module is actually reachable ─────────────────────
 *
 * A store nobody serves is the defect it fixes. These assert the producer, not
 * this file's fixtures: the routes exist, and — the part worth pinning — none of
 * them was quietly put on the route-guard allowlist. An allowlist entry would
 * make watchlist writes reachable without a credential, which is a security
 * decision, not a convenience one. */
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  for (const [method, route] of [
    ['get', "'/api/watchlists'"],
    ['post', "'/api/watchlists'"],
    ['patch', "'/api/watchlists/:id'"],
    ['delete', "'/api/watchlists/:id'"],
    ['post', "'/api/watchlists/:id/symbols'"],
    ['delete', "'/api/watchlists/:id/symbols/:symbol'"],
  ]) {
    ok(src.includes(`app.${method}(${route}`), `server.js registers ${method.toUpperCase()} ${route}`);
  }
  const allowlist = src.slice(src.indexOf('installRouteGuard'), src.indexOf('installRouteGuard') + 4000);
  ok(!/\/api\/watchlists/.test(allowlist),
     'no watchlist route is on the route-guard allowlist — the guard gates them by shape, ' +
     'so a write still needs a credential');
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
console.log(`\n${n} assertions passed`);
