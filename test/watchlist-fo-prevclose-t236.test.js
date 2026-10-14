'use strict';
/**
 * T236 — fo-live prevClose after an AFTER-CLOSE subscription (S2 MAILBOX 10-14 19:0x (2)).
 *
 * @test:regression @test:characterization
 *
 * Measured 10-14 23:1x (GET /api/watchlist/fo-live + NSE bhav 10-13/10-14): ltp was RIGHT (360ONE 1063 = bhav 10-14
 * close) but prevClose was today's close (1063, true 1077.5 = bhav 10-13 close) → chgPct 0 on 213/213. The bot booted
 * 15:42, after the close; the Dhan code-6 PREV_CLOSE packet it got on subscribing carried today's close (Estimated:
 * Dhan has already rolled the session). Checks:
 *   1 unchanged: a feed prevClose with no stamp, or stamped inside the session, is used as before
 *   2 stamped at/after 15:30 IST of the same day → the bhav close of the PREVIOUS trading session (market-calendar)
 *   3 same, but that bhav file is not held → prevClose null and chgPct null (never 0, never today's close)
 *   4 refs(day) re-reads the bhav dir when a newer file lands (no longer stuck on the file list of the first build)
 *   5 dhan-tick-feed stamps prevCloseAt on the code-6 packet
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const CN = require('../contract-name.js');
const { WatchlistFo } = require('../watchlist-fo.js');
const MC = require('../market-calendar.js');

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wfo-t236-'));
const BH = path.join(TMP, 'bhav'); fs.mkdirSync(BH);
const A = CN.foStocks()[0];
const DAY = '2026-10-14';
const PREV = MC.prevTradingDay(DAY);
const at = (hm) => Date.parse(`${DAY}T${hm}:00+05:30`);
const HEADER = 'date,sym,open,high,low,close,prevClose,vol,turnover,trades,delivQty,delivPct,futOi,futChgOi,futVol,futNearClose,futNearExp';
const bhav = (iso, close) => fs.writeFileSync(path.join(BH, `eq-${iso.replace(/-/g, '')}.csv.gz`),
  zlib.gzipSync([HEADER, `${iso},${A.symbol},1,1,1,${close},1,1000000,0,0,0,0,0,0,0,0,x`].join('\n')));
bhav('2026-10-12', 1068.7);                     // two sessions back: must never be used as the previous close

const mkW = (q, t) => new WatchlistFo({ now: () => t, feedFn: () => ({ want() {}, last: new Map([[`NSE_EQ:${Number(A.eqSecurityId)}`, q]]) }),
  scannerFn: () => null, runningFn: () => null, banFn: async () => null, bhavDir: BH, watchDir: path.join(TMP, 'none'), log: { warn() {} } });
const quote = (prevCloseAt) => ({ last_price: 1063, prevClose: 1063, prevCloseAt, ohlc: { open: 1077.5, high: 1080.9, low: 1060, close: 1063 }, volume: 500000 });
const rowAt = (q, t) => { const W = mkW(q, t); W.build(t); return W.rows.get(A.symbol); };

try {
  ok(PREV === '2026-10-13', `market-calendar: previous trading day of ${DAY} = ${PREV}`);

  console.log('\n1 unchanged inside the session');
  let r = rowAt({ ...quote(undefined), prevClose: 1077.5, ohlc: { open: 1077.5, high: 1080.9, low: 1060, close: 1077.5 } }, at('11:00'));
  ok(r.prevClose === 1077.5 && r.chgPct === -1.35, 'no stamp → the feed prevClose as before (chgPct −1.35)');
  r = rowAt({ ...quote(at('09:08')), prevClose: 1077.5 }, at('11:00'));
  ok(r.prevClose === 1077.5, 'stamped 09:08 (pre-open subscription) → the feed prevClose');

  console.log('\n2 after-close stamp + previous-session bhav held');
  bhav(PREV, 1077.5);
  r = rowAt(quote(at('15:42')), at('23:10'));
  ok(r.ltp === 1063, 'ltp stays the session\'s last price');
  ok(r.prevClose === 1077.5 && r.chgPct === -1.35, 'prevClose = bhav close of the previous session (1077.5), chgPct −1.35 — not today\'s close / 0');

  console.log('\n3 after-close stamp, previous-session bhav NOT held');
  fs.unlinkSync(path.join(BH, `eq-${PREV.replace(/-/g, '')}.csv.gz`));
  r = rowAt(quote(at('15:42')), at('23:10'));
  ok(r.prevClose === null && r.chgPct === null, 'prevClose null, chgPct null (the 10-12 file is two sessions back — never used, never 0)');

  console.log('\n4 refs re-read when a newer bhav lands');
  const W = mkW(quote(at('15:42')), at('23:10'));
  W.build(at('23:10'));
  ok(W.rows.get(A.symbol).prevClose === null, 'first build: no previous-session file → null');
  bhav(PREV, 1077.5);
  W.ref.checkedAt = 0;                            // the dir is re-listed at most every few minutes; force it here
  W.build(at('23:10'));
  ok(W.rows.get(A.symbol).prevClose === 1077.5 && /eq-20261013/.test(W.ref.files[W.ref.files.length - 1]), 'later build: the newly landed previous-session file is used');

  console.log('\n5 tick feed');
  const src = fs.readFileSync(path.join(__dirname, '..', 'dhan-tick-feed.js'), 'utf8');
  ok(/code === 6 && len >= 12\) \{ q\.prevClose = f32\(b, 8\); q\.prevCloseAt = this\.now\(\);/.test(src), 'code-6 packet stamps prevCloseAt with the feed clock');
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\nwatchlist-fo-prevclose-t236: ${n} checks passed`);
