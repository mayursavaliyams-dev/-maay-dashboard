'use strict';
// read-only: compare tick-archive day opens with the NSE daily file for a past day (uses a temp cache dir)
const os = require('os'), fs = require('fs'), path = require('path');
const C = require('../../tools/one-side-coverage');
const day = process.argv[2];
const el = Object.keys(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fo-eligibility', day + '.json'), 'utf8')).symbols);
const opens = C.loadDayOpens(day, el, { oneSideDir: fs.mkdtempSync(path.join(os.tmpdir(), 'osopen-')) });
const bhav = C.readBhav(path.join(__dirname, '..', '..', 'bt-data', 'bhav-equity'), day);
let have = 0, match = 0, within = 0; const bad = [];
for (const s of el) { const o = opens[s], n = bhav && bhav.rows.get(s); if (!o) continue; have++; if (!n || n.open == null) continue;
  const d = Math.abs(o.open - n.open); if (d <= 0.0501) match++; if (d / n.open <= 0.001) within++; else bad.push(s + ' tick ' + o.open + ' nse ' + n.open + ' at ' + o.at.slice(11, 19)); }
console.log(day, 'stocks', el.length, 'opens from ticks', have, 'equal within 1 tick', match, 'within 0.1%', within, '\nworst:', bad.slice(0, 8).join(' | '));
