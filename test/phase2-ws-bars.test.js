'use strict';
/**
 * T78 — tools/phase2-verify-day.js --only ws-bars: reads the WebSocket-trade option 1-min file ws-bars writes and picks the
 * legs by the fixed rule (official 12:00 underlying, else CE ≈ PE parity). No broker call, writes only to a temp dir.
 *
 *   @test:unit @test:regression
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const V = require(path.join(ROOT, 'tools', 'phase2-verify-day.js'));
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log('  ✓ ' + m); };
const DAY = '2026-10-13';
const T = (h, m) => Date.parse(`${DAY}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'p2ws-'));
const file = path.join(tmp, `${DAY}-1m.jsonl.gz`);
/* the shape ws-bars.js _write appends: one gzip member per minute job */
const minute = (t, bars, extra = {}) => JSON.stringify({ t, m: new Date(t + 5.5 * 3600e3).toISOString().slice(11, 16), tf: 1, bars, untraded: 0, uncovered: 0, ...extra }) + '\n';
fs.writeFileSync(file, zlib.gzipSync(minute(T(9, 15), { 'SENSEX|CE|82000': [400, 410, 395, 405, 1200, 31], 'SENSEX|PE|82000': [390, 392, 380, 385, 900, 20] })));
fs.appendFileSync(file, zlib.gzipSync(minute(T(12, 0), { 'SENSEX|CE|82000': [300, 302, 299, 300, 100, 5], 'SENSEX|PE|82000': [301, 303, 300, 301, 80, 4],
  'SENSEX|CE|82100': [250, 251, 249, 250, 60, 3], 'SENSEX|PE|82100': [352, 353, 351, 352, 40, 2],
  'RELIANCE|CE|1400|2026-10-27': [10, 10.5, 9.9, 10.2, 5000, 40], 'RELIANCE|PE|1400|2026-10-27': [9, 9.2, 8.8, 9.1, 4000, 30] }, { untraded: 3, uncovered: 1 })));
fs.appendFileSync(file, Buffer.from('not gzip'.slice(0, 0)));                 // an empty append is harmless

console.log('§1 readWsBarsDay');
{
  const W = V.readWsBarsDay(file);
  ok(W && W.lines === 2 && W.byKey.size === 6 && W.untraded === 3 && W.uncovered === 1, `two gzip members → 2 minute lines, 6 contracts, untraded 3, uncovered 1 (got ${W && W.lines}/${W && W.byKey.size})`);
  const ce = W.byKey.get('SENSEX|CE|82000');
  ok(ce.length === 2 && ce[0].o === 400 && ce[0].h === 410 && ce[0].c === 405 && ce[0].v === 1200 && ce[0].ticks === 31, 'bar [o, h, l, c, v, ticks] read as {o, h, l, c, v, ticks}');
  ok(V.readWsBarsDay(path.join(tmp, 'none.jsonl.gz')) === null, 'no file → null (the tool reports NO_DATA, never an empty PASS)');
}

console.log('\n§2 pickWsLegs — the fixed leg rule');
{
  const W = V.readWsBarsDay(file);
  const off = V.pickWsLegs(W.byKey, (s) => (s === 'SENSEX' ? 82090 : s === 'RELIANCE' ? 1401 : null));
  const sx = off.legs.filter((l) => l.sym === 'SENSEX');
  ok(sx.length === 4 && sx.every((l) => l.basis === 'official 12:00 underlying'), 'official spot 82090 → SENSEX ATM ±1 (both listed strikes), CE + PE, basis named');
  const rel = off.legs.filter((l) => l.sym === 'RELIANCE');
  ok(rel.length === 2 && rel[0].expiry === '2026-10-27' && rel[0].strike === 1400, 'stock ladder leg: ATM CE / PE with the expiry from its key');
  ok(off.why.some((w) => /NIFTY: no ws bars/.test(w)), 'a missing underlying is named in legNotes, not silently skipped');
  const par = V.pickWsLegs(W.byKey, () => null);
  const atm = par.legs.filter((l) => l.sym === 'SENSEX');
  ok(atm.length === 4 && atm[0].basis.startsWith('parity'), 'no official underlying → ATM by parity (82000: CE 300 vs PE 301 at 12:00), basis says so');
}

console.log('\n§3 --dry on a day with no file: NO_DATA, 0 calls, nothing written');
{
  const before = fs.readdirSync(path.join(ROOT, 'reports')).length;
  const p = V.wsBarsVerify('2026-10-11', { dry: true });
  return p.then((out) => {
    ok(out.verdict === 'NO_DATA' && out.dhanCalls === 0 && out.bars === 'ws-trades', 'NO_DATA, dhanCalls 0, bars ws-trades');
    ok(fs.readdirSync(path.join(ROOT, 'reports')).length === before, 'no report written');
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(`\nphase2-ws-bars: ${n} checks passed`);
  });
}
