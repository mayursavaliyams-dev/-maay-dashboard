'use strict';
// @test:unit @test:regression
/* ai-agent tool evidence (2026-11-09): evidence used to be String(object) = "[object Object]" for every tool.
   compactEvidence must send real JSON, stay within the cap, keep key numbers, and mark every cut. No network. */
const path = require('path');
const { compactEvidence } = require(path.join(__dirname, '..', 'ai-agent.js'));

let n = 0;
const ok = (c, m) => { if (!c) { console.error('  ✗ ' + m); process.exit(1); } n++; console.log('  ✓ ' + m); };

// small object → exact JSON
const small = { ok: true, totals: { realizedRs: -1234.5, closedN: 7 } };
const s1 = compactEvidence(small, 5000);
ok(s1 === JSON.stringify(small), 'small object is sent as exact JSON');
ok(!/\[object Object\]/.test(s1), 'never "[object Object]" (the old bug)');

// strings / null pass through
ok(compactEvidence('hello', 10) === 'hello', 'short string unchanged');
ok(/…\[truncated\]$/.test(compactEvidence('x'.repeat(50), 10)), 'long string truncated with a visible marker');
ok(compactEvidence(null, 100) === null && compactEvidence(undefined, 100) === null, 'null/undefined → null (not "null" text)');

// paper-books-like big payload (~15k chars): totals + 10 books with long text + file sources
const books = Array.from({ length: 10 }, (_, i) => ({
  id: 'engine-' + i, name: 'Engine ' + i, status: i % 3 ? 'OK' : 'ABSENT',
  reason: i % 3 ? null : 'no ledger file — ' + 'long explanation '.repeat(30),
  today: { realizedRs: i * 111.25, closedN: i, unrealizedRs: null },
  total: { realizedRs: i * 1000.5, tradesN: i * 3 },
  sources: [{ file: 'data/engine-' + i + '/state.json', present: true, mtime: 1794208409403, size: 12345 }],
}));
const big = { ok: true, day: '2026-11-09', mode: 'paper', totals: { status: 'COMPLETE', realizedRs: 4567.89, statusRule: 'r'.repeat(900) },
  books, postLimits: { days: 5, note: 'p'.repeat(1400) } };
const raw = JSON.stringify(big);
ok(raw.length > 6000, `fixture is big (${raw.length} chars)`);
const out = compactEvidence(big, 6000);
ok(out.length <= 6000 + 20, `compacted within the cap (${out.length} ≤ 6000)`);
let parsed = null; try { parsed = JSON.parse(out); } catch (_) { parsed = null; }
ok(parsed && typeof parsed === 'object', 'compacted output is still valid JSON (shrunk, not hard-cut)');
ok(parsed.totals.realizedRs === 4567.89, 'headline total ₹ kept exactly (no rounding)');
ok(parsed.books.length === 10 && parsed.books[9].total.realizedRs === 9004.5, 'every book and its ₹ total kept exactly');
ok(parsed.books.every((b) => !('sources' in b)), 'file-provenance "sources" dropped first');
ok(/…$/.test(parsed.totals.statusRule) && parsed.totals.statusRule.length < 300, 'long text cut and marked with …');

// long arrays are cut with a count marker
const arr = compactEvidence({ rows: Array.from({ length: 500 }, (_, i) => ({ i, v: 'row ' + i })) }, 3000);
const pa = JSON.parse(arr);
ok(typeof pa.rows[pa.rows.length - 1] === 'string' && /more items cut/.test(pa.rows[pa.rows.length - 1]), 'long array cut with "N more items cut"');

// pathological: still bounded
const huge = compactEvidence({ a: Array.from({ length: 50 }, () => ({ b: Array.from({ length: 50 }, () => 'z'.repeat(60)) })) }, 3000);
ok(huge.length <= 3000 + 20, 'pathological nesting still bounded');

console.log(`\n${n} passed`);
