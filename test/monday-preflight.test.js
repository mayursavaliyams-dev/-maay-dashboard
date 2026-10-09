'use strict';
/**
 * tools/monday-preflight.js — the PURE checks on fixtures (2026-10-09 evening).
 *
 * @test:unit @test:regression @test:failure
 *
 * §1 token: hours left at the session close; WARN when the bot can mint, FAIL when it cannot
 * §2 contract master age at the open; 0 live NIFTY contracts = FAIL
 * §3 ladder: missing / wrong target / empty / good
 * §4 iv rows: 90% pass, 75% warn, below fail; null universe fail
 * §5 configs, alerts (emaCross ON = WARN), owner-stop flag, holiday, disk, healthz
 * §6 pending code: only server-side code after boot; public/ never WARNs on its own; tests/tools ignored
 * §7 overall + report (Gujarati, never contains a token-like string)
 * §8 read-only: the tool source has no write except the --write report, no mint/ensureValid call
 *
 * No disk, no network: gather() is not called.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const P = require('../tools/monday-preflight.js');

let n = 0;
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const DAY = '2026-10-12';
const NOW = Date.parse('2026-10-09T19:00:00+05:30');
const hoursToClose = (Date.parse(`${DAY}T15:30:00+05:30`) - NOW) / 3600e3; // 68.5
const auth = (o = {}) => ({ clientIdSet: true, pastedTokenSet: false, canMintWithoutBrowser: true, refreshBeforeHours: 3, stored: { hoursLeft: 18.7 }, ...o });
const base = (o = {}) => ({ day: DAY, nowMs: NOW, port: 3000, ...o });

console.log('§1 token');
eq(P.checkToken(base({ authStatus: auth({ stored: { hoursLeft: hoursToClose + 1 } }) })).status, 'PASS', 'token alive at close → PASS');
eq(P.checkToken(base({ authStatus: auth() })).status, 'WARN', 'expires before session, bot can mint → WARN');
eq(P.checkToken(base({ authStatus: auth({ canMintWithoutBrowser: false }) })).status, 'FAIL', 'expires and cannot mint → FAIL');
eq(P.checkToken(base({ authStatus: auth({ clientIdSet: false }) })).status, 'FAIL', 'no client id → FAIL');
eq(P.checkToken(base({ authStatus: null })).status, 'FAIL', 'status unreadable → FAIL');
eq(P.checkToken(base({ authStatus: auth({ stored: null, canMintWithoutBrowser: false }) })).status, 'FAIL', 'no stored token, cannot mint → FAIL');
ok(/-49\.8 h at/.test(P.checkToken(base({ authStatus: auth() })).detail), 'detail states hours at close (18.7 − 68.5 = −49.8)');

console.log('§2 contract master');
const age = (h) => ({ exists: true, builtAt: 'x', hours: h, fromToday: true, bytes: 1 });
const toOpen = (Date.parse(`${DAY}T09:15:00+05:30`) - NOW) / 3600e3; // 62.25
eq(P.checkContracts(base({ contractAge: age(1), niftyContracts: 100 })).status, 'WARN', '1 h now = 63 h at open → WARN (weekend)');
eq(P.checkContracts(base({ contractAge: age(1), niftyContracts: 100, nowMs: Date.parse(`${DAY}T08:00:00+05:30`) })).status, 'PASS', 'built this morning → PASS');
eq(P.checkContracts(base({ contractAge: age(40), niftyContracts: 100 })).status, 'FAIL', `40 h + ${toOpen} h > 96 h → FAIL`);
eq(P.checkContracts(base({ contractAge: { exists: false }, niftyContracts: null })).status, 'FAIL', 'missing → FAIL');
eq(P.checkContracts(base({ contractAge: age(1), niftyContracts: 0, nowMs: Date.parse(`${DAY}T08:00:00+05:30`) })).status, 'FAIL', '0 live NIFTY contracts → FAIL');

console.log('§3 ladder');
eq(P.checkLadder(base({ ladder: { exists: false } })).status, 'FAIL', 'missing → FAIL');
eq(P.checkLadder(base({ ladder: { exists: true, error: 'bad json' } })).status, 'FAIL', 'unreadable → FAIL');
eq(P.checkLadder(base({ ladder: { exists: true, target: '2026-10-09', contracts: 5 } })).status, 'FAIL', 'wrong target → FAIL');
eq(P.checkLadder(base({ ladder: { exists: true, target: DAY, contracts: 0 } })).status, 'FAIL', 'empty → FAIL');
eq(P.checkLadder(base({ ladder: { exists: true, target: DAY, contracts: 3006, stocks: 213, expiry: '2026-10-27', at: 'x' } })).status, 'PASS', 'good → PASS');

console.log('§4 iv rows');
const iv = (filled, uni = 200) => base({ iv: { prevDay: '2026-10-09', universe: uni, filled, gaps: Array.from({ length: uni - filled }, (_, i) => `S${i}`) } });
eq(P.checkIv(iv(180)).status, 'PASS', '90.0% → PASS (boundary)');
eq(P.checkIv(iv(179)).status, 'WARN', '89.5% → WARN');
eq(P.checkIv(iv(150)).status, 'WARN', '75.0% → WARN (boundary)');
eq(P.checkIv(iv(149)).status, 'FAIL', '74.5% → FAIL');
eq(P.checkIv(base({ iv: null })).status, 'FAIL', 'unreadable → FAIL');
ok(/\+12/.test(P.checkIv(iv(180)).detail), 'gap list truncated to 8 with a +N count');

console.log('§5 configs, alerts, flag, holiday, disk, health');
eq(P.checkConfig('a', 'A', { ok: true }).status, 'PASS', 'config ok → PASS');
eq(P.checkConfig('a', 'A', { ok: false, error: 'x: unknown key' }).status, 'FAIL', 'config error → FAIL');
eq(P.checkConfig('a', 'A', null).status, 'FAIL', 'config not checked → FAIL');
eq(P.checkAlerts(base({ alerts: { ok: true, errors: [], emaCrossOn: false } })).status, 'PASS', 'alerts valid, emaCross OFF → PASS');
eq(P.checkAlerts(base({ alerts: { ok: true, errors: [], emaCrossOn: true } })).status, 'WARN', 'emaCross ON contradicts Phase 7 → WARN');
eq(P.checkAlerts(base({ alerts: { ok: false, errors: ['dedupeMin must be a number'] } })).status, 'FAIL', 'alerts invalid → FAIL');
eq(P.checkOwnerStop(base({ ownerStopFlag: false })).status, 'PASS', 'flag absent → PASS');
eq(P.checkOwnerStop(base({ ownerStopFlag: true })).status, 'WARN', 'flag present → WARN');
eq(P.checkHoliday(base({ calendar: { tradingDay: true, yearCovered: true, prev: '2026-10-09' } })).status, 'PASS', 'trading day → PASS');
eq(P.checkHoliday(base({ calendar: { tradingDay: false, holiday: 'Diwali', yearCovered: true, next: '2026-10-13' } })).status, 'FAIL', 'holiday → FAIL');
eq(P.checkHoliday(base({ calendar: { tradingDay: true, yearCovered: false } })).status, 'WARN', 'year not covered → WARN');
eq(P.checkHoliday(base({ calendar: null })).status, 'FAIL', 'calendar unreadable → FAIL');
eq(P.checkDisk(base({ diskFreeGb: 50 })).status, 'PASS', '50 GB → PASS');
eq(P.checkDisk(base({ diskFreeGb: 5 })).status, 'WARN', '5 GB → WARN');
eq(P.checkDisk(base({ diskFreeGb: 1 })).status, 'FAIL', '1 GB → FAIL');
eq(P.checkDisk(base({ diskFreeGb: null })).status, 'WARN', 'unknown free space → WARN, never PASS');
eq(P.checkHealth(base({ health: { ok: false, error: 'ECONNREFUSED' } })).status, 'WARN', 'bot down → WARN');
eq(P.checkHealth(base({ health: { ok: true, bootId: NOW - 3600e3, uptimeSec: 3600 } })).status, 'PASS', 'bot up → PASS');

console.log('§6 pending code');
const BOOT = NOW - 3600e3;
const changed = [
  { path: 'server.js', mtimeMs: BOOT + 1 }, { path: 'reversal-engine.js', mtimeMs: BOOT + 5 },
  { path: 'old-change.js', mtimeMs: BOOT - 1 }, { path: 'test/x.test.js', mtimeMs: BOOT + 1 },
  { path: 'tools/monday-preflight.js', mtimeMs: BOOT + 1 }, { path: 'bt-reversal-wf.js', mtimeMs: BOOT + 1 },
  { path: 'config/alerts.json', mtimeMs: BOOT + 1 }, { path: 'data/x.json', mtimeMs: BOOT + 1 },
  { path: 'public/js/rail.js', mtimeMs: BOOT + 1 }, { path: 'docs/211.md', mtimeMs: BOOT + 1 },
];
eq(P.pendingCode(changed, BOOT), ['config/alerts.json', 'public/js/rail.js', 'reversal-engine.js', 'server.js'], 'after boot, served paths only, sorted');
eq(P.pendingCode(changed, null).includes('old-change.js'), true, 'bot down → every changed served file counts');
const up = { ok: true, bootId: BOOT, uptimeSec: 3600 };
eq(P.checkPending(base({ health: up, changed })).status, 'WARN', 'server-side code after boot → WARN');
eq(P.checkPending(base({ health: up, changed: [{ path: 'public/js/rail.js', mtimeMs: BOOT + 1 }] })).status, 'PASS', 'only public/ changed → PASS (served from disk)');
eq(P.checkPending(base({ health: up, changed: [] })).status, 'PASS', 'nothing changed → PASS');

console.log('§7 overall + report');
eq(P.overall([{ status: 'PASS' }, { status: 'WARN' }]), 'WARN', 'WARN wins over PASS');
eq(P.overall([{ status: 'WARN' }, { status: 'FAIL' }]), 'FAIL', 'FAIL wins over WARN');
eq(P.overall([{ status: 'PASS' }]), 'PASS', 'all PASS → PASS');
const facts = base({
  authStatus: auth(), contractAge: age(1), niftyContracts: 4113,
  ladder: { exists: true, target: DAY, contracts: 3006, stocks: 213, expiry: '2026-10-27', at: 'x' },
  iv: { prevDay: '2026-10-09', universe: 218, filled: 218, gaps: [] },
  emaCfg: { ok: true }, osCfg: { ok: true }, alerts: { ok: true, errors: [], emaCrossOn: false },
  ownerStopFlag: false, calendar: { tradingDay: true, yearCovered: true, prev: '2026-10-09' }, diskFreeGb: 189, health: up, changed,
});
const rows = P.runChecks(facts);
eq(rows.length, 12, '12 checks');
eq(rows.map((r) => r.id), ['token', 'contracts', 'ladder', 'iv', 'emaCfg', 'osCfg', 'alerts', 'ownerStop', 'holiday', 'disk', 'healthz', 'pending'], 'check order');
const md = P.report(facts, rows);
ok(md.includes('સોમવાર તૈયારી ચેક') && md.includes('| સ્થિતિ | ચેક | વિગત |'), 'report is Gujarati with the table');
ok(!/eyJ[A-Za-z0-9_-]{10,}/.test(md), 'report carries no JWT-like string');
ok(P.table(rows).split('\n').length === 12, 'console table has one line per check');

console.log('§8 read-only source');
const src = fs.readFileSync(path.join(__dirname, '..', 'tools', 'monday-preflight.js'), 'utf8');
const code = src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:'"`])\/\/[^\n]*/g, '$1');
ok(!/ensureValid|\.mint\(|\.current\(|\.refresh\(/.test(code), 'never calls ensureValid/mint/current/refresh');
eq((code.match(/writeFileSync/g) || []).length, 1, 'exactly one write (the --write report)');
ok(!/api\.dhan\.co|\.token\b(?!s)/.test(code.replace(/hoursLeft|tokens?\s/g, '')), 'no broker URL, never reads .token');

console.log(`\nmonday-preflight: ${n} assertions passed`);
