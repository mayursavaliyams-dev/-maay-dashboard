'use strict';
/** RESULT NEWS table (ORDER-20261126-1455): held NSE filings (data/nse-filings/<day>.jsonl) -> board-meeting / financial-result rows. INFO_ONLY, Side WAIT. */
const fs = require('fs');
const path = require('path');
const RX = /board meeting|financial results?|quarterly results?|results for the (quarter|period)|outcome of board/i;
function rows(dir, days = 3, universe = null, limit = 200) {
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort().slice(-days).reverse(); } catch (_) { return []; }
  const seen = new Set(); const out = [];
  for (const f of files) {
    let txt = ''; try { txt = fs.readFileSync(path.join(dir, f), 'utf8'); } catch (_) { continue; }
    for (const ln of txt.split('\n').reverse()) {
      if (!ln) continue; let r; try { r = JSON.parse(ln); } catch (_) { continue; }
      const sym = String(r.symbol || '').toUpperCase();
      if (!sym || (universe && !universe.has(sym))) continue;
      const text = `${r.subject || ''} ${r.detail || ''}`;
      if (!RX.test(text)) continue;
      const key = sym + '|' + (r.file || r.sortTime);
      if (seen.has(key)) continue; seen.add(key);
      out.push({ symbol: sym, date: r.sortTime || r.time || null, purpose: String(r.subject || '').slice(0, 80), detail: String(r.detail || '').slice(0, 200), source: r.file || null, side: 'WAIT' });
      if (out.length >= limit) return out;
    }
  }
  return out;
}
module.exports = { rows, RX };
