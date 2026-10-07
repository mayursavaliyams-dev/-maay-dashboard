'use strict';
/**
 * nse-announcements — the first PRIMARY source any lane has ever had.
 * Run: node test/nse-announcements.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHAT WAS MEASURED — 2026-09-11
 *
 * All ten F&O lanes read only Tier-B media: 21,820 items over 60 days from five
 * outlets, no primary source anywhere. Lane 1 already said what that costs —
 * "a large order reported nowhere in the media is invisible."
 *
 * The exchange endpoint was probed live and answered HTTP 200 with 20 filings
 * across 11 symbols, one of them literally
 * `3IINFOLTD — Bagging/Receiving of orders/contracts`.
 *
 * The assertions below are about the three ways a fetcher like this quietly
 * lies:
 *
 *   1. it reports a failure as an empty day
 *   2. it invents a timestamp it could not parse
 *   3. it hammers a public exchange because two callers asked at once
 *
 * Every network case here uses an INJECTED fetch. A test that needs the exchange
 * to be up is a test that fails for reasons that are not about this code.
 */

const assert = require('assert');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { NseAnnouncements, parseAt } = require(path.join(ROOT, 'nse-announcements.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

/* A fetch that answers the cookie page, then whatever the case needs. */
const mkFetch = (apiReply) => {
  let calls = 0;
  const f = async (url) => {
    if (String(url).includes('/api/')) { calls++; return apiReply(calls); }
    return { ok: true, status: 200, headers: { getSetCookie: () => ['sid=abc; Path=/'] }, text: async () => '<html>' };
  };
  f.apiCalls = () => calls;
  return f;
};
const jsonReply = (body) => ({
  ok: true, status: 200, headers: { getSetCookie: () => [] },
  text: async () => JSON.stringify(body),
});

const ROW = {
  symbol: 'RELIANCE', sm_name: 'Reliance Industries Limited', sm_isin: 'INE002A01018',
  smIndustry: 'Refineries', desc: 'Bagging/Receiving of orders/contracts',
  attchmntText: 'Order worth Rs 4,500 crore', attchmntFile: 'https://nsearchives/x.pdf',
  an_dt: '11-Sep-2026 01:30:12', seq_id: 12345,
};

console.log('nse-announcements\n');

(async () => {

/* ── §1 — a failure is never an empty day ──────────────────────────────────*/
console.log('  §1 — "could not look" and "nothing to see" are different answers');

{
  const n = new NseAnnouncements({ fetch: mkFetch(() => ({ ok: false, status: 503, headers: { getSetCookie: () => [] }, text: async () => '' })) });
  const r = await n.fetch();
  ok(r.ok === false && r.reason === 'HTTP_503',
    'a refused request returns ok:false with the status in the reason — a monitor that renders '
    + 'this as "no filings today" is the exact defect this whole feature exists to avoid');
  ok(Array.isArray(r.rows) && r.rows.length === 0,
    'rows is empty, but ok:false travels WITH it, so a caller cannot read one without the other');
  ok(n.status().works === false && /503/.test(n.status().lastError),
    'and the panel is told it does not work, with the reason');
}

{
  const n = new NseAnnouncements({ fetch: mkFetch(() => jsonReply([])) });
  const r = await n.fetch();
  ok(r.ok === true && r.rows.length === 0 && r.reason === null,
    'while a genuinely empty exchange response is ok:TRUE with zero rows — we looked, and there '
    + 'was nothing. That is a real answer and it must not look like a failure either');
}

{
  const n = new NseAnnouncements({ fetch: mkFetch(() => ({ ok: true, status: 200, headers: { getSetCookie: () => [] }, text: async () => '<html>Access Denied</html>' })) });
  const r = await n.fetch();
  ok(r.ok === false && r.reason === 'NOT_JSON' && /interstitial/.test(r.detail),
    'HTTP 200 carrying HTML is NOT_JSON, not an empty day — an interstitial page is the most '
    + 'likely way this endpoint fails, and it arrives with a 200');
}

{
  const n = new NseAnnouncements({ fetch: mkFetch(() => jsonReply({ msg: 'ok' })) });
  const r = await n.fetch();
  ok(r.ok === false && r.reason === 'UNEXPECTED_SHAPE',
    'and an object where an array belongs is refused rather than iterated into nothing');
}

{
  const n = new NseAnnouncements({ fetch: async () => { throw new Error('getaddrinfo ENOTFOUND'); } });
  const r = await n.fetch();
  ok(r.ok === false && r.reason === 'UNREACHABLE' && /ENOTFOUND/.test(r.detail),
    'a network failure is UNREACHABLE and carries the underlying message');
}

/* ── §2 — a timestamp is never guessed ─────────────────────────────────────*/
console.log('\n  §2 — the time a filing carries decides whether it is news');

ok(parseAt('11-Sep-2026 01:30:12') === Date.UTC(2026, 8, 11, 1, 30, 12) - (5.5 * 3600 * 1000),
  'the exchange stamps IST with no zone, so 5h30m is subtracted — reading it as UTC would make '
  + 'this morning\'s filing look like last night\'s, and freshness is the whole point');

for (const bad of ['', null, '2026-09-11', '11/09/2026 01:30', 'yesterday', '11-Xyz-2026 01:30:12']) {
  ok(parseAt(bad) === null, `"${bad}" parses to null, not to a plausible-looking time`);
}

{
  const n = new NseAnnouncements({ fetch: mkFetch(() => jsonReply([{ ...ROW, an_dt: 'not a date' }])) });
  const r = await n.fetch();
  ok(r.ok && r.rows.length === 1 && r.rows[0].at === null && r.rows[0].atRaw === 'not a date',
    'a row whose time cannot be read is KEPT with at:null and the raw string preserved — dropping '
    + 'it would hide a real filing, and dating it would misrepresent one');
}

/* ── §3 — the exchange is a public service ─────────────────────────────────*/
console.log('\n  §3 — one caller, one call');

{
  const f = mkFetch(() => jsonReply([ROW]));
  const n = new NseAnnouncements({ fetch: f });
  const [a, b, c] = await Promise.all([n.fetch(), n.fetch(), n.fetch()]);
  ok(f.apiCalls() === 1,
    'three simultaneous callers produce ONE request — two lanes asking at the same moment must '
    + 'not become two hits on a public exchange endpoint');
  ok(a.ok && b.ok && c.ok, 'and all three get the answer');
  ok(n.status().stats.coalesced === 2, 'the coalescing is counted, not silent');
}

{
  const f = mkFetch(() => jsonReply([ROW]));
  const n = new NseAnnouncements({ fetch: f, minGapMs: 60000 });
  await n.fetch();
  const again = await n.fetch();
  ok(f.apiCalls() === 1 && again.cached === true,
    'a second call inside the minimum gap is served from cache and SAYS it was cached');
  await n.fetch({ force: true });
  ok(f.apiCalls() === 2, 'and force bypasses the gap, for the case where someone is waiting');
}

/* ── §4 — what a row carries ───────────────────────────────────────────────*/
console.log('\n  §4 — the exchange\'s words, not ours');

{
  const n = new NseAnnouncements({ fetch: mkFetch(() => jsonReply([ROW, { ...ROW, symbol: '' }])) });
  const r = await n.fetch();
  ok(r.rows.length === 1, 'a row with no symbol is dropped — it cannot be attached to anything');
  const x = r.rows[0];
  ok(x.category === 'Bagging/Receiving of orders/contracts',
    'the category is the EXCHANGE\'s own label, carried through unchanged. This is the field that '
    + 'makes a filing an order win rather than a general update, and it is not ours to reword');
  ok(x.symbol === 'RELIANCE' && x.isin === 'INE002A01018' && x.text === 'Order worth Rs 4,500 crore',
    'symbol, ISIN and the filing text survive normalisation');
}

{
  const n = new NseAnnouncements({ fetch: mkFetch(() => jsonReply([ROW])) });
  ok(/never called in this process/.test(n.status().note),
    'before any call the status says NOT CALLED rather than reporting a working source — present '
    + 'is not working, the same rule the model probe had to learn');
  await n.fetch();
  ok(n.status().works === true && n.status().tier === 'PRIMARY' && n.status().note === null,
    'and after a successful call it reports as a working PRIMARY source — the first one any lane '
    + 'in this system has had');
}

/* ── §5 — a hang must not poison every later call ─────────────────────────*/
console.log('\n  §5 — the stale session that hangs instead of refusing');

{
  /* Measured 2026-09-14: after a restart the live instance failed 3 of 5 calls
     on timeout while a fresh process got 20 rows in 528 ms. NSE can HANG on a
     stale session rather than return 401, and the cookie was only refreshed on
     401/403 — so one hang kept the stale cookie and every later call hung too. */
  let pageCalls = 0, apiCalls = 0;
  const f = async (url) => {
    if (String(url).includes('/api/')) {
      apiCalls++;
      if (apiCalls === 1) throw new Error('The operation was aborted due to timeout');
      return jsonReply([ROW]);
    }
    pageCalls++;
    return { ok: true, status: 200, headers: { getSetCookie: () => [`sid=s${pageCalls}; Path=/`] }, text: async () => '<html>' };
  };
  const n = new NseAnnouncements({ fetch: f, minGapMs: 0 });
  const first = await n.fetch({ force: true });
  ok(first.ok === false && first.reason === 'UNREACHABLE', 'the hang is reported as UNREACHABLE');
  ok(n._cookie === '',
    'and the session cookie is DROPPED — keeping it is what made a hang permanent, because only '
    + '401/403 used to trigger a refresh');
  const second = await n.fetch({ force: true });
  ok(second.ok === true && second.rows.length === 1,
    'so the next call recovers with a fresh session instead of reusing the one that hung');
  ok(pageCalls === 2, 'which cost exactly one extra page request — the price of not going silent');
}

console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
