#!/usr/bin/env node
/* Read-only: pull event-DB rows (NSE filings + media) for a symbol list and
   print "move reasons" per stock. No writes, no network. */
const { DatabaseSync } = require('node:sqlite');
const DB = 'C:/Users/Admin/Downloads/Expiry-Friday-5x/data/events/events.db';
const list = (process.argv[2] || 'APLAPOLLO,SRF,PIIND,KPITTECH,DIVISLAB,PFC,HYUNDAI,CONCOR,ASTRAL,CAMS').split(',');
const SINCE = process.argv[3] || '2026-04-01';
const db = new DatabaseSync(DB, { readOnly: true });

const placeholders = list.map(() => '?').join(',');
// NOTE: occurred_at is NULL for all events in this DB (dates live in
// first_public_at / source_item.published_at). Filter on published_at.
const rows = db.prepare(`
SELECT s.nse_symbol AS sym, e.event_type, e.legal_stage, e.verification, e.confidence,
       e.headline, e.occurred_at, e.first_public_at, e.impact_score,
       si.title AS item_title, si.source_type, si.source_name, si.published_at
FROM event e
JOIN symbol s ON s.symbol_id = e.symbol_id
LEFT JOIN event_source es ON es.event_id = e.event_id AND es.role = 'ORIGINAL'
LEFT JOIN source_item si ON si.item_id = es.item_id
WHERE s.nse_symbol IN (${placeholders}) AND COALESCE(si.published_at, e.first_public_at, '0000') >= ?
ORDER BY s.nse_symbol, COALESCE(si.published_at, e.first_public_at) DESC
`).all(...list, SINCE);

console.log('events since ' + SINCE + ': ' + rows.length);
for (const sym of list) {
  const ev = rows.filter(r => r.sym === sym);
  console.log('\n=== ' + sym + ' (' + ev.length + ' events) ===');
  ev.slice(0, 15).forEach(r => {
    const src = r.source_type ? `[${r.source_type}${r.source_name ? ' ' + r.source_name : ''}]` : '';
    const date = r.published_at || r.first_public_at || r.occurred_at || 'date?';
    console.log('  ' + String(date).slice(0, 10)
      + ' [' + (r.verification || 'UNVERIFIED').slice(0, 4)
      + (r.impact_score ? ' imp=' + r.impact_score : '')
      + ' ' + r.event_type
      + (r.legal_stage && r.legal_stage !== 'NA' ? ' (' + r.legal_stage + ')' : '')
      + '] ' + src
      + ' — ' + String(r.headline || r.item_title || '').slice(0, 140));
  });
}
