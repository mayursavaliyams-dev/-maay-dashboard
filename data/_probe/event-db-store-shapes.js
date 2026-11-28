'use strict';
// read-only: show the size and record shape of each held news store
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const dirs = ['news-engine/data/news', 'data/news', 'data/stock-news', 'data/nse-filings', 'data/nse-official', 'data/results-watch'];
const clip = (o) => { const r = {}; for (const [k, v] of Object.entries(o || {})) r[k] = typeof v === 'string' ? v.slice(0, 90) : (v && typeof v === 'object' ? JSON.stringify(v).slice(0, 120) : v); return r; };
for (const d of dirs) {
  const full = path.join(ROOT, d);
  if (!fs.existsSync(full)) { console.log('\n##', d, 'MISSING'); continue; }
  const files = fs.readdirSync(full).sort();
  const bytes = files.reduce((s, f) => { try { return s + fs.statSync(path.join(full, f)).size; } catch (_) { return s; } }, 0);
  console.log('\n##', d, 'files', files.length, 'MB', (bytes / 1e6).toFixed(1), 'first', files[0], 'last', files[files.length - 1]);
  const jl = files.filter((f) => f.endsWith('.jsonl'));
  let lines = 0; for (const f of jl) lines += fs.readFileSync(path.join(full, f), 'utf8').split('\n').filter(Boolean).length;
  console.log('   jsonl files', jl.length, 'lines', lines, 'other', files.filter((f) => !f.endsWith('.jsonl')).slice(0, 12).join(', '));
  for (const f of [jl[0], jl[jl.length - 1]].filter(Boolean)) {
    const ls = fs.readFileSync(path.join(full, f), 'utf8').split('\n').filter(Boolean);
    try { console.log('   sample', f, JSON.stringify(clip(JSON.parse(ls[Math.floor(ls.length / 2)])))); } catch (e) { console.log('   sample unreadable', f); }
  }
}
