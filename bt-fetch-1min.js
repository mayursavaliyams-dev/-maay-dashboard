// Fetch REAL 1-minute index history from DHAN and merge it into a JSON file,
// de-duplicated by timestamp. Read-only market-data calls; nothing is placed.
//
//   node bt-fetch-1min.js [SYMBOL] [outfile] [fromDate] [toDate]
//   default: NIFTY → bt-data/nifty-1min.json, the last 12 months
//
// WHY THIS NO LONGER CALLS UPSTOX
//   docs/181 §9 left the historical candle callers on Upstox after the live feed
//   moved to Dhan, on a token the operator is no longer renewing. dhan-history.js
//   answers in the same shape, and it knows two things this file used to get wrong:
//   Dhan's toDate is exclusive on the daily endpoint, and its intraday endpoint
//   refuses a range wider than about five days by reporting a RATE error — so a
//   month-sized chunk would fail for ever while looking like throttling. The module
//   cuts the range itself; this file just asks for what it wants.
//
//   The SYMBOL is a name now, not an instrument key. 'NSE_INDEX|Nifty 50' was an
//   Upstox identifier; Dhan wants a security id, and the module resolves it.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const DhanHistory = require('./dhan-history');

const SYMBOL = process.argv[2] || 'NIFTY';
const FILE = process.argv[3] || 'bt-data/nifty-1min.json';
const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const FROM = process.argv[4] || new Date(Date.parse(today) - 365 * 86400e3).toISOString().slice(0, 10);
const TO = process.argv[5] || today;

(async () => {
  const hist = new DhanHistory({});
  const id = hist.resolve(SYMBOL);
  if (!id) { console.error(`bt-fetch-1min: Dhan has no security id for "${SYMBOL}" — not guessing one`); process.exit(1); }
  console.log(`${SYMBOL} → ${id.segment} ${id.securityId} (${id.instrument}) · ${FROM} → ${TO}`);

  const existing = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : [];
  const byTs = new Map(existing.map((r) => [r[0], r]));
  console.log(`${FILE}: existing ${existing.length} bars`);

  /* One month at a time so a failure costs a month, not a year, and so progress is
     visible on a fetch that takes minutes. The module chunks each of these again into
     the five-day windows the endpoint actually accepts. */
  let added = 0, months = 0;
  for (let cur = FROM; cur <= TO; ) {
    const d = new Date(Date.parse(cur));
    const endMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0);
    let stop = new Date(endMs).toISOString().slice(0, 10);
    if (stop > TO) stop = TO;
    try {
      const rows = await hist.intraday(id, { interval: '1', from: cur, to: stop });
      let n = 0;
      for (const r of rows) {
        const iso = new Date(r.ts + 5.5 * 3600e3).toISOString().replace('Z', '+05:30');
        if (byTs.has(iso)) continue;
        byTs.set(iso, [iso, r.open, r.high, r.low, r.close, r.volume === null ? 0 : r.volume, r.oi === null ? 0 : r.oi]);
        n++; added++;
      }
      console.log(`  ${cur}..${stop}: ${rows.length} candles, +${n}`);
      months++;
    } catch (e) {
      console.log(`  ${cur}..${stop}: ERR ${String(e.message).slice(0, 120)}`);
    }
    cur = new Date(Date.parse(stop) + 86400e3).toISOString().slice(0, 10);
  }

  const merged = [...byTs.values()].sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]));
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(merged));
  const days = new Set(merged.map((r) => r[0].slice(0, 10)));
  console.log(`merged: ${merged.length} bars (+${added}) · ${merged.length ? merged[0][0].slice(0, 10) : '-'} → ${merged.length ? merged[merged.length - 1][0].slice(0, 10) : '-'} · ${days.size} trading days · ${months} months read`);
  console.log(`calls ${hist.status().calls} ok ${hist.status().ok} failed ${hist.status().failed}`);
})();
