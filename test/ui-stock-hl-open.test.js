/**
 * ui-stock-hl-open — stock-hl.html Stocks view tags a low/high that came from the 09:15 open (T198, docs/233 §T198).
 * Run: node test/ui-stock-hl-open.test.js
 *
 * @test:unit
 *
 * S1 T18 (173bd29b, MAILBOX 2026-10-13 21:2x): /api/stock-hl stocks[].spot.low/high now include the recorded open
 * when the one-a-minute snapshots missed it; new fields spot.lowFrom / spot.highFrom = 'open' | 'snapshots'.
 * The page shows the value as sent and adds "(open)" only for 'open'; 'snapshots', null or absent → no tag.
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
console.log('ui-stock-hl-open (low/high from the 09:15 open)');

const page = fs.readFileSync(path.join(__dirname, '..', 'public', 'stock-hl.html'), 'utf8');

const line = page.split('\n').find((l) => l.startsWith('const fromTag = '));
ok(!!line, 'stock-hl.html defines fromTag');
// eslint-disable-next-line no-new-func
const fromTag = new Function(line.replace(/^const fromTag = /, 'return ').replace(/;\s*$/, ''))();

ok(/\(open\)/.test(fromTag('open')), "'open' → \"(open)\" tag");
ok(/title="[^"]*09:15[^"]*"/.test(fromTag('open')), 'the tag explains itself (09:15 open, snapshots missed it)');
ok(fromTag('snapshots') === '', "'snapshots' → no tag");
ok(fromTag(null) === '' && fromTag(undefined) === '' && fromTag('') === '', 'null / absent → no tag (old bot answers unchanged)');
ok(fromTag('OPEN') === '' && fromTag('candles') === '', 'only the exact backend word is tagged — nothing guessed');

ok(page.includes('${px(sp.low)}${tm(sp.lowHm)}${fromTag(sp.lowFrom)}'), 'Stocks view Low cell: value + time as sent, then the tag');
ok(page.includes('${px(sp.high)}${tm(sp.highHm)}${fromTag(sp.highFrom)}'), 'Stocks view High cell: value + time as sent, then the tag');
ok(!/lowFrom\s*===\s*'open'\s*\?\s*sp\.open/.test(page), 'the page never swaps in its own value — low/high stay the server\'s numbers');

console.log(`\n${pass} passed`);
