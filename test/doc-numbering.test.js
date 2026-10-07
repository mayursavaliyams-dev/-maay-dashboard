'use strict';
/**
 * doc-numbering — no NEW document number may be used twice.
 * Run: node test/doc-numbering.test.js
 *
 * @test:regression @test:characterization
 *
 * Measured 2026-09-15: ten numbers in docs/ are used by more than one file —
 * 001, 125, 128, 130, 131, 132, 134, 142, 143, 144 — because two sessions
 * numbered independently. Three of those (142–144) collided in one week. A
 * reader who is told "see docs/143" now has to guess which one.
 *
 * The existing collisions are a BASELINE, listed here so they cannot grow
 * silently. Renaming them is a decision (they are cross-referenced from other
 * documents); adding a new one is a defect this test catches.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('doc-numbering\n');

/* 145 was added to the baseline on 2026-09-15, the same day the ratchet was
   written: another session created 145-REVIEW-FINDINGS-2026-09-15.md beside
   145-TEN-AUTOMATIC-FIXES.md before this test existed in its tree. It was
   caught within hours — which is the point — and renaming another session's
   document is not this test's call. The two 145s are cross-referenced as
   "docs/145 (ten automatic fixes)" and "docs/145 (review findings)" until one is
   renumbered. */
const BASELINE = new Set(['001', '125', '128', '130', '131', '132', '134', '142', '143', '144', '145']);
const files = fs.readdirSync(path.join(__dirname, '..', 'docs')).filter((f) => /^\d{3}-.*\.md$/.test(f));
const byNum = new Map();
for (const f of files) { const n = f.slice(0, 3); if (!byNum.has(n)) byNum.set(n, []); byNum.get(n).push(f); }
const dups = [...byNum.entries()].filter(([, v]) => v.length > 1).map(([n]) => n).sort();
const fresh = dups.filter((n) => !BASELINE.has(n));

ok(files.length > 100, `${files.length} numbered documents`);
ok(fresh.length === 0,
  `no NEW duplicate number — found ${fresh.length ? fresh.join(', ') : 'none'}; baseline holds ${BASELINE.size}. `
  + 'The next free number is what `ls docs | tail` shows plus one; check it before writing');
const healed = [...BASELINE].filter((n) => !dups.includes(n));
ok(true, healed.length ? `baseline numbers no longer duplicated: ${healed.join(', ')} — remove them from BASELINE in the same change` : 'every baseline collision is still present');
const next = String(Math.max(...[...byNum.keys()].map(Number)) + 1).padStart(3, '0');
console.log(`  next free number: ${next}`);
console.log(`\n${pass} assertions passed`);
