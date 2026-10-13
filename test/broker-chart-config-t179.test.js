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

console.log('T179 §2 — fixed (2026-10-13 18:0x): brokerChart is a known section, links are checked');
ok(CFG.brokerChart && CFG.brokerChart.broker === 'Angel One' && CFG.brokerChart.baseUrl === 'https://www.angelone.in/trade/tradeone/chart' && CFG.brokerChart.symbolUrlTemplate === ''
   && CFG.brokerChart.openMode === 'hash-ef5x' && CFG.brokerChart.tabName === 'angelone-chart',
  'owner 2026-10-14: the file sets Angel One explicitly — broker (= the owner\'s "name"), baseUrl, openMode hash-ef5x, tabName angelone-chart');
const bc = (o) => ({ ...CFG, brokerChart: { broker: 'Dhan', baseUrl: 'https://tv.dhan.co/', symbolUrlTemplate: '', openMode: 'new-tab', tabName: '', ...o } });
const valid = (o) => { try { OC.validate(bc(o), 't', { ws: false }); return true; } catch (_) { return false; } };
ok(valid({}), 'a clean brokerChart section validates (owner value Dhan / https://tv.dhan.co)');
ok(valid({ broker: 'Angel One', baseUrl: 'https://www.angelone.in/trade/tradeone/chart', symbolUrlTemplate: 'https://www.angelone.in/trade/tradeone/chart#ef5x={SYMBOL}' }), 'the Angel One values (S1 14:3x) validate: {SYMBOL} in the #fragment');
ok(valid({ symbolUrlTemplate: 'https://tv.dhan.co/?id={TOKEN}' }), 'a template with {TOKEN} in the query validates');
const refused = (o, re) => throwsWith(() => OC.validate(bc(o), 't', { ws: false }), re);
ok(refused({ baseUrl: 'https://tv.dhan.co/?access_token=x' }, /brokerChart\.baseUrl: must not carry a login\/session\/token/), 'access_token query key refused, naming the key');
for (const k of ['login', 'SESSION', 'auth', 'token', 'jwt', 'apikey', 'api_key', 'Password', 'secret']) {
  ok(refused({ baseUrl: `https://tv.dhan.co/?${k}=1` }, /brokerChart\.baseUrl: must not carry/), `query key ${k} refused (any case)`);
}
ok(refused({ symbolUrlTemplate: 'https://x.in/c#token=abc&s={SYMBOL}' }, /symbolUrlTemplate: must not carry/), 'a token key in the #fragment is refused too');
ok(refused({ baseUrl: 'https://user:pass@tv.dhan.co/' }, /baseUrl: must not carry a user name or password/), 'user:pass@ refused');
ok(refused({ baseUrl: 'http://tv.dhan.co/' }, /baseUrl: must start with https:\/\//), 'http (not https) refused');
ok(refused({ baseUrl: 'javascript:alert(1)' }, /baseUrl: must start with https:\/\//), 'javascript: refused');
ok(refused({ symbolUrlTemplate: 'https://tv.dhan.co/' }, /symbolUrlTemplate: a template must contain \{TOKEN\} or \{SYMBOL\}/), 'a template without a placeholder refused');
ok(refused({ symbolUrlTemplate: 'https://tv.dhan.co/{EXPIRY}' }, /only the placeholders/), 'an unknown placeholder refused');
ok(refused({ baseUrl: 'https://tv.dhan.co/{SYMBOL}' }, /baseUrl: a page link has no placeholders/), 'a placeholder in the page link refused');
ok(refused({ baseUrl: 'https://tv.dhan.co/a b' }, /baseUrl: must not contain spaces/), 'spaces refused');
ok(refused({ broker: 'x'.repeat(41) }, /brokerChart\.broker: must be at most 40 characters/), 'broker name > 40 characters refused');
ok(refused({ broker: 5 }, /brokerChart\.broker: must be text/), 'broker name must be text');
ok(refused({ openMode: 'popup' }, /brokerChart\.openMode/), "openMode is 'new-tab' or 'hash-ef5x' only");
ok(valid({ openMode: 'hash-ef5x', tabName: 'angelone-chart' }) && refused({ tabName: 'x'.repeat(41) }, /brokerChart\.tabName/), 'tabName ≤ 40 characters');
ok(!throwsWith(() => OC.validate(bc({ baseUrl: 'https://tv.dhan.co/?access_token=SECRETVALUE' }), 't', { ws: false }), /SECRETVALUE/), 'the refusal never echoes the value (it may hold a secret)');
const { brokerChart: _gone, ...noBroker } = CFG;
ok(throwsWith(() => OC.validate(noBroker, 't', { ws: false }), /brokerChart\.broker: missing/), 'a file without brokerChart is refused (every key required, no hidden default)');
const d = OC.describe();
const dk = d.keys.filter((k) => k.section === 'brokerChart').map((k) => `${k.key}:${k.type}`);
ok(JSON.stringify(dk) === JSON.stringify(['brokerChart.broker:text', 'brokerChart.baseUrl:url', 'brokerChart.symbolUrlTemplate:url', 'brokerChart.openMode:enum', 'brokerChart.tabName:text']), 'GET /api/option-system (describe) lists the 5 keys (text/url + openMode enum + tabName text)');
ok(d.values && d.values.brokerChart && d.values.brokerChart.baseUrl === 'https://www.angelone.in/trade/tradeone/chart' && d.values.brokerChart.openMode === 'hash-ef5x', 'GET /api/option-system values carry brokerChart (Angel One, hash-ef5x)');

console.log(`\nT179 characterization: ${n} checks passed`);
