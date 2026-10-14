'use strict';
/**
 * T223 — the retired Dhan OAuth routes must not say the bot runs on Upstox.
 *
 * @test:regression @test:characterization
 *
 * Measured 2026-10-14 08:3x (read-only GETs to the live bot, 0 Dhan calls):
 *   GET /api/dhan/token-status → 410 "The Dhan account was closed on 2026-09-18. This bot runs on Upstox only."
 *   GET /api/health → connector "dhan", token source data/dhan-token.json, valid true.
 * The text dates from before the Dhan migration; today it is false and sends a reader to the wrong broker.
 * Checks (the handler is run from server.js with a fake app, so the real block is what is tested):
 *   1 the three paths still answer 410 Gone, ok:false (a bookmarked consent link stays dead — unchanged)
 *   2 the error no longer claims "Upstox only" / "account was closed"; it says the OAuth flow is retired and
 *     that the token is minted by TOTP into data/dhan-token.json
 *   3 it still points to the live status routes (/api/health field token, /api/broker/token-status)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const start = src.indexOf("app.get(['/api/dhan/login', '/api/dhan/oauth-callback', '/api/dhan/token-status']");
ok(start > 0, 'server.js still mounts the retired Dhan OAuth paths in one block');
const end = src.indexOf('\n});', start);
ok(end > start, 'the block ends');
const block = src.slice(start, end + 4);

let paths = null, handler = null;
new Function('app', block)({ get: (p, h) => { paths = p; handler = h; } });

let status = null, body = null;
handler({}, { status(c) { status = c; return this; }, json(b) { body = b; return this; } });

console.log('\n§1 still 410 Gone on all three paths');
ok(Array.isArray(paths) && paths.length === 3, 'login, oauth-callback and token-status');
ok(status === 410, 'status 410');
ok(body && body.ok === false, 'ok:false');

console.log('\n§2 the text matches the bot that runs today (Dhan, TOTP token)');
ok(!/upstox only/i.test(body.error), 'does not say "Upstox only"');
ok(!/account was closed/i.test(body.error), 'does not say the Dhan account was closed');
ok(/retired/i.test(body.error) && /TOTP/.test(body.error) && body.error.includes('data/dhan-token.json'),
  'says the OAuth flow is retired and the token is minted by TOTP into data/dhan-token.json');

console.log('\n§3 still points to the live status routes');
ok(String(body.tokenStatus).includes('/api/health') && String(body.tokenStatus).includes('/api/broker/token-status'),
  'tokenStatus → /api/health (token) or /api/broker/token-status');
ok(body.connectorStats === '/api/broker-stats', 'connectorStats → /api/broker-stats');

console.log(`\n${n} assertions passed`);
