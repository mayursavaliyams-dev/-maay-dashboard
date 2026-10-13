'use strict';
/**
 * T179 — characterization FIRST (2026-10-13, market hours, no live code changed).
 * Run: node test/broker-chart-config-t179.test.js
 *
 * @test:characterization @test:regression @test:unit
 *
 * S2 13:55 (T176, owner order "↗ Broker" button): wants a brokerChart section in config/option-system.json
 * { broker, baseUrl, symbolUrlTemplate } through the validator + /api/config/change, the validator REJECTING any
 * URL/template with login/session/auth/access_token/jwt/key/password query keys or user:pass@.
 * §1 must survive the fix (the real config validates; an unknown section is refused, never ignored).
 * §2 pins today's state: the validator has no string/url kind and no brokerChart branch, so a brokerChart
 * section is refused as "unknown key" and GET has no brokerChart — the fix flips §2 (schema + file defaults
 * land together in one commit, because every SCHEMA key is required: a schema key without the file value
 * would make the bot's config load throw "missing").
 * validate() only — no file written, no network.
 */
const assert = require('assert');
const OC = require('../option-config.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const throwsWith = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

const CFG = JSON.parse(JSON.stringify(OC.get()));       // the real config, read only (deep copy of the frozen one)

console.log('T179 §1 — must survive the fix');
ok(OC.validate(CFG, 'real', { ws: false }) && true, 'the real config/option-system.json validates');
ok(throwsWith(() => OC.validate({ ...CFG, notASection: { a: 1 } }, 't', { ws: false }), /notASection: unknown key/), 'an unknown section is refused by name (never ignored)');

console.log('T179 §2 — today (the fix flips these)');
ok(!('brokerChart' in CFG), 'GET config has no brokerChart section');
const withBroker = { ...CFG, brokerChart: { broker: 'Dhan', baseUrl: 'https://tv.dhan.co/', symbolUrlTemplate: '' } };
ok(throwsWith(() => OC.validate(withBroker, 't', { ws: false }), /brokerChart: unknown key/), 'a clean brokerChart section is refused as "unknown key"');
const withSecret = { ...CFG, brokerChart: { broker: 'Dhan', baseUrl: 'https://tv.dhan.co/?access_token=x', symbolUrlTemplate: '' } };
ok(throwsWith(() => OC.validate(withSecret, 't', { ws: false }), /brokerChart: unknown key/), 'a token-bearing URL is refused too, but only as "unknown key" (no URL rule exists yet)');

console.log(`\nT179 characterization: ${n} checks passed`);
