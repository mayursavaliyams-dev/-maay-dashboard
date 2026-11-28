'use strict';
/* tools/scorecard.js — build / print the Scanner Scorecard from held files (0 broker calls).
     node tools/scorecard.js build [--all | --day YYYY-MM-DD]   writes data/scorecard/<day>.json
     node tools/scorecard.js summary [--days N] [--h 15|30|60|close]   prints ✅/❌/➖ % per scanner */
const fs = require('fs');
const path = require('path');
const L = require('../signal-ledger/ledger');
const S = require('../signal-ledger/sources');

const ROOT = path.join(__dirname, '..');
const dataDir = path.join(ROOT, 'data');
const outDir = path.join(dataDir, 'scorecard');
const cfg = L.loadCfg(path.join(ROOT, 'config', 'scanner-scorecard.json'));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const cmd = process.argv[2] || 'summary';
const days = S.heldDays(dataDir);

if (cmd === 'build') {
  const list = process.argv.includes('--all') ? days : [arg('--day', days[days.length - 1])];
  fs.mkdirSync(outDir, { recursive: true });
  for (const d of list) {
    const o = L.buildDay(dataDir, d, cfg);
    require('../safe-write').writeJsonSync(path.join(outDir, `${d}.json`), o);
    console.log(d, 'signals', o.rows.length);
  }
} else {
  const n = Number(arg('--days', days.length));
  const h = arg('--h', 'close');
  const list = days.map((d) => require('../safe-write').readJsonSync(path.join(outDir, `${d}.json`), { fallback: null }) || L.buildDay(dataDir, d, cfg)).filter((x) => x.rows.length).slice(-n);
  console.log(`days ${list.length} (${list[0] && list[0].day} .. ${list.length && list[list.length - 1].day}) · horizon ${h}`);
  for (const s of L.mergeSummaries(list, cfg)) {
    const c = s.h[h];
    console.log(`${s.source.padEnd(26)} n ${String(s.n).padStart(6)}  scored ${String(c.scored).padStart(6)}  ✅ ${c.CORRECT} ❌ ${c.WRONG} ➖ ${c.BREAKEVEN}  ${c.pct ? `${c.pct.correct}% / ${c.pct.wrong}% / ${c.pct.breakeven}%` : '—'}  no-data ${c.NO_DATA} na ${c.NA} info ${c.INFO}`);
  }
}
