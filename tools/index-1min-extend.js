'use strict';
/**
 * tools/index-1min-extend.js — APPEND-ONLY extension of bt-data/<index>-1min.json.
 *
 *   node tools/index-1min-extend.js NIFTY [toDay] [fromDayForNewFile]
 *
 * Format of every file: [[isoTime(+05:30), o, h, l, c, v, oi], ...] oldest first, one line.
 * Existing rows are never changed: the new file is (old rows, byte-identical) + rows with
 * a timestamp strictly after the last old one. A file that does not exist yet is created
 * from `fromDayForNewFile` (default 2025-09-01, the start of the other three).
 *
 * Calls: index 1-min via dhan-history (5-day windows, weekend/holiday windows skipped by
 * the module). No Upstox / 5paisa fallback (noUpstoxFallback). The token is read ONCE
 * through dhan-auth.current() and never minted here: ensureValid() would verify through
 * /v2/fundlimit on every call and could mint on a refusal, so it is replaced for this
 * process by the held token. Chart gap: DHAN_CHART_MIN_GAP_MS (set >= 1500 by the caller).
 * Read-only market data; nothing is placed.
 */
require('dotenv').config({ path: 'C:/Users/Admin/Downloads/Expiry-Friday-5x/.env', quiet: true });
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const auth = require(path.join(ROOT, 'dhan-auth'));
const DhanHistory = require(path.join(ROOT, 'dhan-history'));
/* T158 (docs/248): every chart call of this tool is counted in data/api-calls/<IST day>.json as 's1-tools'
   (dhan-rate reserves before sending; a refusal = code DHAN_BUDGET → FETCH FAILED, exit 5, fail closed). */
require(path.join(ROOT, 'api-calls.js')).setSource('s1-tools');

const FILES = { NIFTY: 'nifty-1min.json', BANKNIFTY: 'banknifty-1min.json', SENSEX: 'sensex-1min.json', FINNIFTY: 'finnifty-1min.json', MIDCPNIFTY: 'midcpnifty-1min.json' };
const IST = 5.5 * 3600e3;
const iso = (ms) => new Date(ms + IST).toISOString().replace('.000Z', '+05:30').replace('Z', '+05:30');
let REUSE = null;
const plus = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);

(async () => {
  const sym = String(process.argv[2] || '').toUpperCase();
  const to = process.argv[3] || '2026-10-09';
  const newFrom = process.argv[4] || '2025-09-01';
  REUSE = process.env.INDEX_EXTEND_REUSE || null;
  if (!FILES[sym]) { console.error('unknown index', sym); process.exit(2); }
  const file = path.join(ROOT, 'bt-data', FILES[sym]);

  /* token once, no mint */
  const held = await auth.current();
  if (!held.ok || !held.token || held.source === 'freshly minted') { console.error('token not held (no mint allowed):', held.source || held.step); process.exit(3); }
  if (typeof held.hoursLeft === 'number' && held.hoursLeft < 1) { console.error('token hoursLeft < 1, stop'); process.exit(3); }
  auth.ensureValid = async () => ({ ok: true, token: held.token, source: held.source });

  const oldText = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const old = oldText ? JSON.parse(oldText) : [];
  const lastIso = old.length ? old[old.length - 1][0] : null;
  const lastMs = lastIso ? Date.parse(lastIso) : -Infinity;
  const from = lastIso ? plus(lastIso.slice(0, 10), 1) : newFrom;
  console.log(`${sym}: ${old.length} old rows, last ${lastIso || '-'}; fetching ${from}..${to}`);

  const h = new DhanHistory({});
  h.noUpstoxFallback = true;
  const id = h.resolve(sym);
  if (!id) { console.error('no securityId'); process.exit(4); }
  let rows;
  if (REUSE) {
    /* rows already fetched by an earlier run of this tool (no new calls) */
    rows = JSON.parse(fs.readFileSync(REUSE, 'utf8')).map((r) => ({ ts: Date.parse(r[0]), open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5], oi: r[6] }));
  } else {
    try { rows = await h.intraday(id, { interval: '1', from, to }); }
    catch (e) { console.error('FETCH FAILED', e.code || '', String(e.message).slice(0, 200), JSON.stringify(h.status().calls)); process.exit(5); }
  }

  /* SESSION ONLY: Dhan also returns 15:30-15:38 closing-auction prints and an evening
     snapshot bar (measured 2026-10-09: 32 such rows for NIFTY 06-20..10-09). The old
     rows are 09:15-15:29 only, so the appended ones are too. */
  const inSession = (ms) => { const t = iso(ms).slice(11, 16); return t >= '09:15' && t <= '15:29'; };
  const kept = rows.filter((r) => r.ts > lastMs && inSession(r.ts));
  const droppedOutOfSession = rows.filter((r) => r.ts > lastMs && !inSession(r.ts)).length;
  /* VOLUME: the old rows carry 0 (= index has no volume; reversal-engine reads 0 as null).
     Dhan now sends a non-zero index "volume" (an aggregate, not a tradable quantity).
     Mixing it in would switch volume signals ON for the new months only, so the main file
     keeps 0 and Dhan's number is kept in a sidecar, nothing lost. */
  const add = kept.map((r) => [iso(r.ts), r.open, r.high, r.low, r.close, 0, r.oi === null ? 0 : r.oi]);
  const vol = kept.map((r) => [iso(r.ts), r.volume]);
  add.sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]));
  vol.sort((a, b) => Date.parse(a[0]) - Date.parse(b[0]));
  const seen = new Set(); for (const r of add) { if (seen.has(r[0])) throw new Error('duplicate ' + r[0]); seen.add(r[0]); }
  /* old rows byte-identical: splice the new rows into the old text before its final ']' */
  let out;
  if (!oldText) out = JSON.stringify(add);
  else if (!add.length) out = oldText;
  else {
    const t = oldText.replace(/\s+$/, '');
    if (!t.endsWith(']')) throw new Error('old file does not end with ]');
    const body = JSON.stringify(add).slice(1, -1);
    out = t.slice(0, -1) + (old.length ? ',' : '') + body + ']';
  }
  /* parse back and check the prefix is unchanged */
  const back = JSON.parse(out);
  for (let i = 0; i < old.length; i++) if (JSON.stringify(back[i]) !== JSON.stringify(old[i])) throw new Error('prefix changed at ' + i);
  fs.writeFileSync(file, out);
  if (vol.length) {
    const vf = path.join(ROOT, 'bt-data', 'index-1min-volume', `${sym.toLowerCase()}-${vol[0][0].slice(0, 10)}_${vol[vol.length - 1][0].slice(0, 10)}.json.gz`);
    fs.mkdirSync(path.dirname(vf), { recursive: true });
    fs.writeFileSync(vf, require('zlib').gzipSync(JSON.stringify({ sym, note: 'Dhan index 1-min volume as served; NOT in the main file (kept 0 there)', rows: vol })));
  }
  const st = h.status();
  console.log(JSON.stringify({ sym, droppedOutOfSession, added: add.length, total: back.length, first: back[0] && back[0][0], last: back[back.length - 1] && back[back.length - 1][0], calls: st.calls, ok: st.ok, failed: st.failed, closedSkipped: st.closedSkipped || 0 }));
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
