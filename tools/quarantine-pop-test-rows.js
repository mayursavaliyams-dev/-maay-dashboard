#!/usr/bin/env node
/**
 * tools/quarantine-pop-test-rows.js — move the ledger-safety TEST rows out of the live pop-seller book.
 *
 * Measured 2026-10-09 (docs/216): a standalone run of test/ledger-safety.test.js wrote its fixture
 * (NIFTY SELL_CE 24500 @ 40, closed @ 10, +1,950) into the real data/pop-book.json three times
 * (ids 902, 904, 905). The test is fixed; these rows are moved — never deleted — to
 * data/pop-book.quarantine-<day>.json. Run ONLY with the bot stopped (the server owns the book).
 *
 *   node tools/quarantine-pop-test-rows.js            dry run: shows what would move
 *   node tools/quarantine-pop-test-rows.js --apply    moves them (backup written first)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('../safe-write.js');

const FILE = path.join(__dirname, '..', 'data', 'pop-book.json');
const isTestRow = (p) => p && p.inst === 'NIFTY' && p.side === 'SELL_CE' && Number(p.strike) === 24500
  && Number(p.premium) === 40 && p.status === 'CLOSED' && Number(p.exitPremium ?? p.exit) === 10;

const day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const book = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const rows = book.book || [];
const moving = rows.filter(isTestRow);
console.log(`book rows ${rows.length}; test-fixture rows ${moving.length}: ${moving.map((p) => p.id).join(', ') || 'none'}`);
if (!process.argv.includes('--apply') || !moving.length) { console.log(moving.length ? 'dry run — add --apply' : 'nothing to do'); process.exit(0); }

const backup = path.join(__dirname, '..', 'backups', `owner-decisions_${day}`, 'pop-book.before-quarantine.json');
fs.mkdirSync(path.dirname(backup), { recursive: true });
fs.copyFileSync(FILE, backup);
const qFile = path.join(path.dirname(FILE), `pop-book.quarantine-${day}.json`);
const prev = fs.existsSync(qFile) ? JSON.parse(fs.readFileSync(qFile, 'utf8')) : { why: '', rows: [] };
prev.why = 'ledger-safety test fixture rows written into the live book by a standalone test run (docs/216); moved, not deleted';
prev.rows.push(...moving.map((p) => ({ ...p, quarantinedAt: new Date().toISOString() })));
S.writeJsonSync(qFile, prev);
book.book = rows.filter((p) => !isTestRow(p));
S.writeJsonSync(FILE, book);
console.log(`moved ${moving.length} rows to ${qFile}; backup ${backup}; book now ${book.book.length} rows`);
