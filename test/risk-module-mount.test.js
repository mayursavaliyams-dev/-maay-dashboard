'use strict';
/**
 * T129 — risk-module.mount: GET /api/risk-module/status + /can-enter, READ ONLY.
 *
 * @test:integration @test:regression @test:failure
 *
 * An express app on an ephemeral port over FIXTURE ledgers in a temp dir (never the real data/). Asserts:
 * §1 status 200 with the S2 11:22 fields (rules × 5 with limit/current/wouldBlock, anyWouldBlock, unreadable, perSource)
 * §2 can-enter answers allow/reasons and a GET NEVER records (own dir stays empty; ledgers byte-identical)
 * §3 unreadable ledger → named in `unreadable`, anyWouldBlock true, can-enter denies (fail-closed), never a silent 0
 * §4 bad input: scope paper → 400 use /api/paper/gate; unknown scope / missing underlying → 400
 * §5 status cache: second call inside the TTL is served cached; a different scope is not
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const M = require('../risk-module.mount.js');

const DAY = '2026-10-09';
const AT = Date.parse(`${DAY}T15:20:00+05:30`);
const at = (hhmm) => Date.parse(`${DAY}T${hhmm}:00+05:30`);
const CFG = { risk: { max_daily_loss_rs: 10000, max_open_trades: 3, max_trades_per_day: 6, stop_after_consecutive_losses: 2, one_position_per_underlying: true } };
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`); console.log(`  ✓ ${m}`); };
const sha1 = (b) => crypto.createHash('sha1').update(b).digest('hex');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'risk-module-mount-'));
function fixture(dir, o = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const w = (f, v) => fs.writeFileSync(path.join(dir, f), typeof v === 'string' ? v : JSON.stringify(v));
  w('strangle-trades.json', [{ date: DAY, inst: 'SENSEX', pnlAbs: -663.58, closedAt: at('10:12') }]);
  w('gamma-blast-trades.json', [{ date: DAY, inst: 'NIFTY', pnl: 500, closeMins: 900 }]);
  w('gamma-blast-open.json', o.gbOpen || [{ inst: 'BANKNIFTY' }]);
  w('buylow-trades.json', o.buylow || [{ inst: 'NIFTY', closeDate: DAY, exitAt: new Date(at('14:18')).toISOString(), pnl: -700 }]);
  w('buylow-open.json', { open: [] });
  return dir;
}
const files = (dir) => { const out = {}; const walk = (d) => { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else out[path.relative(dir, p)] = sha1(fs.readFileSync(p)); } }; walk(dir); return out; };

function serve(deps) { const app = express(); M.mount(app, deps); return new Promise((res) => { const s = app.listen(0, '127.0.0.1', () => res(s)); }); }
const get = (port, p) => new Promise((res, rej) => {
  http.get({ host: '127.0.0.1', port, path: p }, (r) => { let b = ''; r.on('data', (d) => { b += d; }); r.on('end', () => { try { res({ status: r.statusCode, body: JSON.parse(b) }); } catch (e) { rej(e); } }); }).on('error', rej);
});

(async () => {
  const servers = [];
  try {
    const dir = fixture(path.join(TMP, 'd1'));
    const ownDir = path.join(TMP, 'own1');
    const before = files(dir);
    const s = await serve({ dataDir: dir, ownDir, config: CFG, now: () => AT }); servers.push(s);
    const port = s.address().port;

    console.log('\n§1 status');
    const st = await get(port, '/api/risk-module/status');
    eq(st.status, 200, 'status 200');
    eq([st.body.ok, st.body.day, st.body.scope, st.body.enforced, st.body.readOnly], [true, DAY, 'account', false, true], 'ok, day, default scope account, not enforced, readOnly');
    eq(Object.keys(st.body.rules).sort(), ['max_daily_loss_rs', 'max_open_trades', 'max_trades_per_day', 'one_position_per_underlying', 'stop_after_consecutive_losses'], 'all 5 rules present');
    for (const k of ['max_daily_loss_rs', 'max_open_trades', 'max_trades_per_day', 'stop_after_consecutive_losses']) {
      const r = st.body.rules[k];
      ok(r && 'limit' in r && 'current' in r && typeof r.wouldBlock === 'boolean', `${k}: limit/current/wouldBlock`);
    }
    eq(st.body.rules.max_daily_loss_rs.limit, 10000, 'limit comes from config');
    ok(Array.isArray(st.body.unreadable) && st.body.unreadable.length === 0, 'unreadable [] on clean fixture');
    ok(Array.isArray(st.body.perSource) && st.body.perSource.some((p) => p.id === 'gamma-blast-engine'), 'perSource lists the engines');
    eq(typeof st.body.anyWouldBlock, 'boolean', 'anyWouldBlock boolean');
    const own = await get(port, '/api/risk-module/status?scope=own');
    eq([own.status, own.body.scope], [200, 'own'], 'scope=own answers with scope own');

    console.log('\n§2 can-enter never records');
    const ce = await get(port, '/api/risk-module/can-enter?underlying=banknifty');
    eq(ce.status, 200, 'can-enter 200');
    eq([ce.body.underlying, ce.body.scope, ce.body.recorded, ce.body.readOnly], ['BANKNIFTY', 'own', false, true], 'underlying upper-cased, default scope own, recorded false');
    ok(typeof ce.body.allow === 'boolean' && Array.isArray(ce.body.reasons), 'allow + reasons[]');
    const ceA = await get(port, '/api/risk-module/can-enter?underlying=BANKNIFTY&scope=account');
    eq(ceA.body.allow, false, 'account scope: BANKNIFTY already open → deny');
    ok(ceA.body.reasons.some((r) => /BANKNIFTY already has/.test(r)), 'deny reason names the open position');
    for (let i = 0; i < 3; i++) await get(port, '/api/risk-module/can-enter?underlying=NIFTY&scope=account');
    ok(!fs.existsSync(ownDir) || fs.readdirSync(ownDir).length === 0, 'own counters dir untouched after 5 GETs (no decision recorded)');
    eq(files(dir), before, 'ledgers byte-identical after every GET');

    console.log('\n§3 unreadable ledger');
    const bad = fixture(path.join(TMP, 'd2'));
    fs.writeFileSync(path.join(bad, 'gamma-blast-open.json'), '{ torn');
    const s2 = await serve({ dataDir: bad, ownDir: path.join(TMP, 'own2'), config: CFG, now: () => AT }); servers.push(s2);
    const st2 = await get(s2.address().port, '/api/risk-module/status');
    ok(st2.body.unreadable.some((u) => /gamma-blast-open\.json/.test(u)), 'torn file named in unreadable');
    eq(st2.body.anyWouldBlock, true, 'unreadable → anyWouldBlock true');
    const ce2 = await get(s2.address().port, '/api/risk-module/can-enter?underlying=NIFTY&scope=account');
    eq(ce2.body.allow, false, 'unreadable → can-enter denies (fail-closed)');
    ok(ce2.body.reasons.some((r) => /unreadable/.test(r)), 'reason says ledger unreadable');

    console.log('\n§4 bad input');
    const p = await get(port, '/api/risk-module/status?scope=paper');
    eq([p.status, p.body.use], [400, '/api/paper/gate'], 'scope paper → 400 use /api/paper/gate');
    eq((await get(port, '/api/risk-module/can-enter?underlying=NIFTY&scope=paper')).status, 400, 'can-enter scope paper → 400');
    eq((await get(port, '/api/risk-module/status?scope=xyz')).status, 400, 'unknown scope → 400');
    eq((await get(port, '/api/risk-module/can-enter')).status, 400, 'missing underlying → 400');
    eq((await get(port, '/api/risk-module/can-enter?underlying=a%20b')).status, 400, 'bad underlying → 400');

    console.log('\n§5 cache');
    let t = AT;
    let calls = 0;
    const fake = { status: ({ scope }) => { calls++; return { ok: true, scope, rules: {}, anyWouldBlock: false, unreadable: [], perSource: [] }; }, canEnter: () => ({ allow: true, reasons: [] }) };
    const s3 = await serve({ rm: fake, now: () => t, ttlMs: 3000 }); servers.push(s3);
    const p3 = s3.address().port;
    await get(p3, '/api/risk-module/status');
    const c2 = await get(p3, '/api/risk-module/status');
    eq([calls, c2.body.cached], [1, true], 'second call inside 3 s served from cache');
    await get(p3, '/api/risk-module/status?scope=own');
    eq(calls, 2, 'other scope has its own cache entry');
    t += 3001;
    await get(p3, '/api/risk-module/status');
    eq(calls, 3, 'after the TTL the status is recomputed');

    console.log(`\nrisk-module-mount: ${n} passed`);
  } catch (e) {
    console.error('FAIL', e.message);
    process.exitCode = 1;
  } finally {
    for (const s of servers) s.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  }
})();
