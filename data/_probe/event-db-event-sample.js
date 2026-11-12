'use strict';
// read-only: sample events of a database file (default = the real one). usage: node ... [dbFile]
const path = require('path');
const dbm = require(path.join(__dirname, '..', '..', 'event-db', 'db'));
const db = dbm.open(process.argv[2] || undefined, { readOnly: true });
const q = (s, ...a) => db.prepare(s).all(...a);
console.log('byVerification', q('SELECT verification, COUNT(*) n FROM event GROUP BY 1').map((r) => r.verification + ':' + r.n).join(' '));
console.log('byMonth', q('SELECT substr(first_public_at,1,7) m, COUNT(*) n FROM event GROUP BY 1').map((r) => r.m + ':' + r.n).join(' '));
console.log('inFno', q('SELECT in_fno_at_event f, COUNT(*) n FROM event GROUP BY 1').map((r) => r.f + ':' + r.n).join(' '));
console.log('symbols with events', q('SELECT COUNT(DISTINCT symbol_id) n FROM event')[0].n, 'max per symbol', JSON.stringify(q('SELECT s.nse_symbol s, COUNT(*) n FROM event e JOIN symbol s ON s.symbol_id=e.symbol_id GROUP BY 1 ORDER BY n DESC LIMIT 6')));
for (const t of q('SELECT DISTINCT event_type t FROM event ORDER BY 1').map((r) => r.t)) {
  console.log('\n' + t);
  for (const r of q(`SELECT s.nse_symbol s, e.first_public_at t, e.verification v, e.impact_score i, e.legal_stage g, e.headline h,
      (SELECT COUNT(*) FROM event_source x WHERE x.event_id = e.event_id) src
      FROM event e JOIN symbol s ON s.symbol_id = e.symbol_id WHERE e.event_type = ? ORDER BY (e.event_id * 7919) % 1009 LIMIT 4`, t)) {
    console.log('  ', r.s, (r.t || '').slice(0, 16), r.v === 'PRIMARY_VERIFIED' ? 'P' : 'S', 'score', r.i, r.g, 'src' + r.src, '|', String(r.h).slice(0, 110));
  }
}
db.close();
