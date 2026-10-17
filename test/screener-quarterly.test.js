'use strict';
/** @test:unit @test:integration @test:failure @test:security @test:performance */
const assert = require('assert');
const { parseQuarterlyHtml, fetchQuarterly } = require('../screener-quarterly');

let n = 0;
const ok = (condition, message) => { n++; assert.ok(condition, message); console.log('  ✓ ' + message); };
const dates = Array.from({ length: 13 }, (_, i) => {
  const y = 2023 + Math.floor(i / 4), m = String((i % 4 + 1) * 3).padStart(2, '0');
  return `${y}-${m}-30`;
});
const cells = values => values.map(v => `<td>${v}</td>`).join('');
const html = `<section id="quarters"><table><thead><tr><th></th>${dates.map(d => `<th data-date-key="${d}">${d}</th>`).join('')}</tr></thead><tbody>
  <tr><td><button>Sales&nbsp;<span>+</span></button></td>${cells(dates.map((_,i)=>`1,${String(i).padStart(3,'0')}`))}</tr>
  <tr><td><button>Net Profit&nbsp;<span>+</span></button></td>${cells(dates.map((_,i)=>i===12?'-25':100+i))}</tr>
  <tr><td>EPS in Rs</td>${cells(dates.map((_,i)=>(2+i/10).toFixed(2)))}</tr>
  </tbody></table></section>`;

console.log('screener-quarterly');
const rows = parseQuarterlyHtml(html);
ok(rows.length === 12, 'keeps the latest 12 of 13 reported quarters');
ok(rows[0].date === dates[1] && rows[11].date === dates[12], 'preserves chronological source order');
ok(rows[0].totalRevenue === 1001 * 1e7 && rows[11].netIncome === -25 * 1e7, 'converts ₹ crore to absolute rupees and keeps a real loss negative');
ok(rows[11].dilutedEPS === 3.2, 'parses EPS without applying the crore conversion');
ok(parseQuarterlyHtml('<html>no quarters</html>').length === 0, 'missing table returns no invented rows');

(async () => {
  let called = 0;
  const fetched = await fetchQuarterly('TCS', { fetchImpl: async () => { called++; return { ok: true, text: async () => html }; } });
  ok(fetched.ok && fetched.rows.length === 12 && called === 1, 'fetch wrapper returns parsed rows from one bounded request');
  const bad = await fetchQuarterly('../bad', { fetchImpl: async () => { throw new Error('must not call'); } });
  ok(!bad.ok && bad.url === null, 'rejects an unsafe symbol before building a URL');
  console.log(`\n${n} checks passed\n`);
})().catch(error => { console.error(error); process.exitCode = 1; });
