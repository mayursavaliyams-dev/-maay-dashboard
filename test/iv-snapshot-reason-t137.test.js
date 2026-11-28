'use strict';
/**
 * T137 step 1 — iv-snapshot.js index reason for FINNIFTY / MIDCPNIFTY must name the REAL cause.
 *
 * @test:regression @test:characterization
 *
 * Measured 2026-10-13 23:1x (one GET to the live bot, 0 Dhan calls by S1):
 *   GET /api/options/chain?instrument=FINNIFTY → ok:false "Unknown instrument", supported [SENSEX, NIFTY, BANKNIFTY, ALL].
 * warehouse-capture.js asks exactly that route, so adding FINNIFTY to CAPTURE_INSTRUMENTS would only log an error
 * every 300 s. The old reason ("warehouse-capture CAPTURE_INSTRUMENTS does not include it") pointed at the wrong fix.
 * Checks:
 *   1 no chain dir for FINNIFTY / MIDCPNIFTY → null row; reason keeps "no chain captured" (phase0 + T175 read it)
 *     and says the chain route serves NIFTY, BANKNIFTY and SENSEX only; it no longer blames CAPTURE_INSTRUMENTS.
 *   2 unchanged: a dir without the day's file → "no chain file …"; NIFTY with a 15:11 snapshot → ok values.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ivs-t137-'));
const day = '2026-10-13';
const ch = path.join(TMP, 'chain');
fs.mkdirSync(path.join(ch, 'NIFTY'), { recursive: true });
fs.mkdirSync(path.join(ch, 'BANKNIFTY'), { recursive: true });   // dir present, no file for the day
const ts = Date.parse(`${day}T15:11:00+05:30`);
fs.writeFileSync(path.join(ch, 'NIFTY', `${day}.jsonl`), JSON.stringify({ kind: 'chain', ts, atm: 25000, spot: 25010, expiry: '2026-10-20', source: 'dhan',
  strikes: [{ k: 25000, ce: { ltp: 100, iv: 14, ivSource: 'feed' }, pe: { ltp: 90, iv: 15, ivSource: 'feed' } }] }) + '\n');
process.env.IV_CHAIN_DIR = ch;
const ivs = require('../iv-snapshot.js');

try {
  console.log('\n1 FINNIFTY / MIDCPNIFTY reason');
  const by = Object.fromEntries(ivs.indexRows(day).map((r) => [r.underlying, r]));
  for (const inst of ['FINNIFTY', 'MIDCPNIFTY']) {
    const r = by[inst];
    ok(r.atmCeIv === null && r.atmPeIv === null && r.spot === null, `${inst}: null row (never 0)`);
    ok(/^no chain captured for /.test(r.reason), `${inst}: reason still starts "no chain captured for" (phase0 / T175 wording)`);
    ok(/\/api\/options\/chain/.test(r.reason) && /NIFTY, BANKNIFTY and SENSEX only/.test(r.reason), `${inst}: reason names the chain route that serves NIFTY, BANKNIFTY and SENSEX only`);
    ok(!/CAPTURE_INSTRUMENTS does not include/.test(r.reason), `${inst}: reason no longer blames CAPTURE_INSTRUMENTS`);
  }

  console.log('\n2 unchanged paths');
  ok(/^no chain file data|^no chain file /.test(by.BANKNIFTY.reason), 'BANKNIFTY: dir without the day file → "no chain file …" (unchanged)');
  ok(by.NIFTY.reason === null && by.NIFTY.atmCeIv === 14 && by.NIFTY.atmStraddle === 190 && by.NIFTY.snapIst === '15:11', 'NIFTY: 15:11 snapshot read as before');
  ok(by.SENSEX.atmCeIv === null && /^no chain captured for SENSEX \(warehouse-capture CAPTURE_INSTRUMENTS does not include it\)$/.test(by.SENSEX.reason), 'SENSEX (served by the route) without a dir: old CAPTURE_INSTRUMENTS reason kept — there it is the right fix');

  console.log('\n3 step 2: the 15:45 weekday bat upgrades the two rows the same evening');
  const bat = fs.readFileSync(path.join(__dirname, '..', 'tools', 'opening-drive-forward.bat'), 'utf8');
  const line = bat.split(/\r?\n/).find((l) => /^node tools\\iv-backfill-dhan\.js /.test(l)) || '';
  ok(/--only FINNIFTY,MIDCPNIFTY(\s|$)/.test(line) && /--days 1(\s|$)/.test(line) && /--max-calls 4(\s|$)/.test(line), 'bat line: only FINNIFTY,MIDCPNIFTY, 1 day, at most 4 Dhan calls');
  ok(/>> "bt-data\\logs\\iv-backfill-evening\.log" 2>&1$/.test(line), 'bat line: output to its own log, errors included');
  // 10-14: the 15:45 task ended 0xC000013A (Ctrl+C) at 191/213 of the forward fetch → the IV line after it never ran;
  // the 4-call IV line now runs first, so a killed long forward fetch cannot skip it (the forward job keeps its own order)
  ok(bat.indexOf(line) < bat.indexOf('opening-drive-forward.js --fetch'), 'bat line runs BEFORE the long forward fetch');
  ok(bat.indexOf('dhan-contracts') < bat.indexOf('opening-drive-forward.js --fetch'), 'contract master refresh still runs before the forward fetch');
  const tool = fs.readFileSync(path.join(__dirname, '..', 'tools', 'iv-backfill-dhan.js'), 'utf8').replace(/\r\n/g, '\n'); // CRLF-safe (core.autocrlf=true), 2026-11-29
  ok(/if \(marketWindow\(\)\) \{[^}]*NOT calling/.test(tool) && tool.indexOf('if (marketWindow())') < tool.indexOf('new DhanHistory();\n  h.noUpstoxFallback'), 'tool refuses 08:55-15:35 before any Dhan client exists');
} finally {
  fs.rmSync(TMP, { recursive: true, force: true });
}
console.log(`\niv-snapshot-reason-t137: ${n} checks passed`);
