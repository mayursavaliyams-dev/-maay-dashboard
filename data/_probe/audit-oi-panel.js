const fs = require('fs');
const dir = 'data/oi-panel/';
for (const f of fs.readdirSync(dir).filter(x => x.startsWith('eod-')).sort()) {
  const j = JSON.parse(fs.readFileSync(dir + f, 'utf8'));
  const rows = j.rows || [];
  const syms = new Set(rows.map(r => r.symbol));
  console.log(f, 'rows:', rows.length, 'symbols:', syms.size, 'at:', j.at);
}
// sample symbol list
const j = JSON.parse(fs.readFileSync('data/oi-panel/eod-2026-11-06.json', 'utf8'));
console.log('SYMS:', [...new Set(j.rows.map(r => r.symbol))].join(','));
const pc = j.rows.filter(r => r.pcr !== undefined && r.pcr !== null).length;
console.log('rows with pcr:', pc, '/', j.rows.length);
