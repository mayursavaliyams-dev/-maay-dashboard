#!/usr/bin/env node
/**
 * preflight-registry.js — verify the Instrument Registry against the LIVE broker
 * instrument master. Run:  npm run preflight:registry
 *
 * Migration C1c-6, requirement 15. This is the network edge; all comparison logic lives
 * in registry-drift.js, which is pure and unit-tested with fixtures.
 *
 * Unlike preflight.js this does NOT need the bot server running — only a broker token.
 * Exit codes:  0 = registry agrees   1 = DRIFT (do not trade)   2 = could not check
 */
'use strict';
require('dotenv').config();

const registry = require('./instrument-registry.js');
const { checkDrift, formatReport } = require('./registry-drift.js');
const master = require('./dhan-contracts.js');

/* THE BROKER THIS BOT ACTUALLY TRADES THROUGH.
 *
 * Until 2026-09-25 this file verified the registry against UPSTOX, months after the
 * feed moved to Dhan (docs/181 §9). A registry that agrees with a broker the bot does
 * not use is not a verified registry; it is a green light for the wrong exchange.
 *
 * Dhan publishes its whole contract master as a public CSV, so this check needs no
 * token at all — which also removes the old failure where a missing token exited 2
 * and nobody noticed the registry had gone unverified for the day. */
const MAX_AGE_H = Number(process.env.PREFLIGHT_MASTER_MAX_AGE_H || 30);
const c = (n, s) => `\x1b[${n}m${s}\x1b[0m`;


/* The registry names an instrument the way the exchange does — NIFTY, BANKEX — and so
   does Dhan's UNDERLYING_SYMBOL column, so no translation table is needed and none is
   invented. An instrument the master does not carry returns no rows, which checkDrift
   reports as "broker returned no contracts" rather than as agreement. */
const fetchContracts = async (inst) => master.contracts(inst);

(async () => {
  console.log(`\n${c(36, 'Instrument Registry — broker drift check')}`);
  console.log(`  source     : Dhan contract master (${master.URL})`);
  console.log(`  registry   : verified ${registry.PROVENANCE.verifiedAt}`);
  console.log(`  instruments: ${registry.allInstruments().join(', ')}`);

  /* A STALE MASTER IS NOT A CHECK.
     Lot sizes change on expiry weekends. Comparing today's registry against last
     week's master would agree for the wrong reason, so the file is refreshed when it
     is older than the allowance and the run is abandoned if it cannot be. */
  let a = master.age();
  if (!a.exists || a.hours === null || a.hours > MAX_AGE_H) {
    console.log(`  master     : ${a.exists ? a.hours + 'h old' : 'absent'} — downloading a fresh one`);
    try { a = await master.refresh(); }
    catch (e) {
      console.log(c(33, `\n  ⚠ could not download the contract master: ${e.message}`));
      console.log(c(33, '    The registry could NOT be verified. This is not a pass.\n'));
      process.exit(2);
    }
  }
  console.log(`  master     : ${a.builtAt} (${a.hours}h old, ${(a.bytes / 1e6).toFixed(1)} MB)\n`);

  let report;
  try {
    report = await checkDrift({ fetchContracts });
  } catch (e) {
    console.log(c(31, `  ✗ drift check crashed: ${e.message}\n`));
    process.exit(2);
  }

  console.log(formatReport(report));

  if (report.ok) {
    console.log(`\n  ${c(32, '✓ REGISTRY VERIFIED')} — safe to trade.\n`);
    process.exit(0);
  }
  if (report.drifted > 0) {
    console.log(`\n  ${c(31, '✗ REGISTRY DRIFT DETECTED')} — do NOT trade.`);
    console.log('    Re-query the contract master and update instrument-registry.js,');
    console.log('    then bump PROVENANCE.verifiedAt. Never "fix" this with an env override.\n');
    process.exit(1);
  }
  console.log(`\n  ${c(33, '⚠ COULD NOT VERIFY')} — ${report.errored} instrument(s) unreachable. Treat as unverified.\n`);
  process.exit(2);
})();
