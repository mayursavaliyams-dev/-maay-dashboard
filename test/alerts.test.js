'use strict';
/**
 * alerts — the bot's inbox, the only delivery channel, and Telegram's removal.
 * Run: node test/alerts.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * HISTORY, BRIEFLY
 *
 * `server.js` once had `const telegram = null` and ten call sites that "safely
 * no-op'd". alerts.js replaced that with an inbox-first alerter and an optional
 * Telegram transport. The transport was never configured, so it never delivered.
 *
 * On 2026-09-14 the operator asked for Telegram to be removed from the program. It
 * was: the transport, its configuration, its status fields, the stock bot's copy,
 * the credential preflight row, and every call site guarded by `telegram?.enabled`
 * — which, because the transport was never on, had never run.
 *
 * The contract under test is what remains:
 *
 *   delivered      the alert is in the inbox
 *   NO_ID          the caller gave nothing to de-duplicate on — refused
 *   INBOX_FAILED   the disk refused — the alert is NOWHERE, and says so
 *
 * plus a regression pin that Telegram does not come back by accident.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-alerts-'));
/* Redirect the inbox BEFORE requiring — it resolves its path at load. */
process.env.ALERTS_INBOX_FILE = path.join(TMP, 'default-inbox.json');
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} });

const { Alerts, INBOX, slug } = require(path.join(ROOT, 'alerts.js'));

assert.notStrictEqual(path.resolve(INBOX), path.resolve(path.join(ROOT, 'data', 'alerts-inbox.json')),
  'REFUSING TO RUN: the inbox is pointed at the real one');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const quiet = { log() {}, warn() {}, error() {} };

let n = 0;
const mk = (over = {}) => new Alerts({ log: quiet, inboxFile: path.join(TMP, `box${n++}.json`), ...over });

(async () => {

console.log('alerts\n');

/* ── §1 — delivery is the inbox ─────────────────────────────────────────────*/
console.log('  §1 — delivery is the inbox');
{
  const a = mk();
  const r = await a.send({ id: 'e1', title: 'Order win', body: 'ABC wins 500cr order' });
  ok(r.delivered === true && r.channel === 'inbox' && r.id === 'e1',
    'a send lands in the inbox and returns the id');
  ok(r.reason === null, 'with no failure reason attached');
  const box = a.inbox();
  ok(box.ok && box.total === 1 && box.rows[0].title === 'Order win', 'and it reads back out');
  ok(a.stats.inboxed === 1 && a.stats.attempted === 1, 'and it is counted');
}

/* ── §2 — the ways it does not happen are named ─────────────────────────────*/
console.log('\n  §2 — every failure is named');
{
  const a = mk();
  const r = await a.send({ title: 't', body: 'b' });
  ok(r.delivered === false && r.reason === 'NO_ID',
    'no id → refused. An hourly monitor without de-duplication is a machine for repeating itself');

  const bad = path.join(TMP, 'dir-not-file');
  fs.mkdirSync(bad, { recursive: true });
  const b = mk({ inboxFile: bad });
  const r2 = await b.send({ id: 'x', title: 't', body: 'b' });
  ok(r2.delivered === false && r2.reason === 'INBOX_FAILED' && /NOWHERE/.test(r2.detail),
    'a disk that refuses the write is INBOX_FAILED, and says the alert is nowhere');
  ok(b.stats.inboxFailed === 1, 'and the failure is counted, never swallowed');
}

/* ── §3 — the two-argument shape ────────────────────────────────────────────*/
console.log('\n  §3 — the sendAlert(title, body) shim');
{
  let t = 1_700_000_000_000;
  const a = mk({ now: () => t });
  await a.sendAlert('Data source DEGRADED', 'feed slow at 14:02');
  await a.sendAlert('Data source DEGRADED', 'feed slow at 14:07');
  const box = a.inbox();
  ok(box.total === 1 && box.rows[0].seenCount === 2,
    'the same title inside the hour is ONE inbox row, updated — a watchdog flapping every 60s is one row, not sixty');
  ok(box.rows[0].body === 'feed slow at 14:07', 'carrying the latest body');

  await a.sendAlert('Dhan token expiring', '2 days left');
  ok(a.inbox().total === 2, 'a different title is a different alert');

  t += 3600 * 1000 + 1000;
  await a.sendAlert('Data source DEGRADED', 'still slow');
  ok(a.inbox().total === 3, 'and the next hour the same title is a new row — a persisting condition is shown again');
}

/* ── §4 — status ────────────────────────────────────────────────────────────*/
console.log('\n  §4 — status');
{
  const a = mk();
  await a.send({ id: 's1', title: 't', body: 'b' });
  const st = a.status();
  ok(st.inbox && st.inbox.works === true && st.inbox.total === 1, 'status reports the inbox');
  ok(st.channel === 'inbox', 'and names it as the channel');
  for (const k of ['telegram', 'enabled', 'configured', 'willDeliver', 'cap', 'dedupe']) {
    ok(!(k in st), `status has no \`${k}\` — that field described the removed transport`);
  }
}

/* ── §5 — formatting ────────────────────────────────────────────────────────*/
console.log('\n  §5 — formatting');
{
  ok(slug('Data source DEGRADED') === 'data-source-degraded',
    'the legacy id is a readable slug, not a hash — an inbox row should say which alert it was');
  ok(slug('') === 'untitled', 'and an empty title still yields a usable key');
}

/* ── §6 — Telegram is gone, and stays gone ──────────────────────────────────*/
console.log('\n  §6 — Telegram was removed on 2026-09-14');
{
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

  const alertsSrc = fs.readFileSync(path.join(ROOT, 'alerts.js'), 'utf8');
  ok(!/telegram/i.test(strip(alertsSrc)), 'alerts.js code has no Telegram in it');
  ok(!/require\(['"]https['"]\)/.test(alertsSrc), 'and makes no outbound network call at all');

  const server = strip(fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'));
  ok(!/telegram/i.test(server), 'server.js code has no Telegram in it');
  ok(/const alerter = new Alerts\(\)/.test(server), 'it constructs the inbox alerter');
  ok(/\/api\/alerts\/status/.test(server) && /\/api\/alerts\/inbox/.test(server) && /\/api\/alerts\/test/.test(server),
    'and keeps the status, inbox and test routes');
  ok(!/require\(['"]\.\/stock\//.test(server),
    'and still requires nothing from the stock/ deployable — test/estate-boundary.test.js exists because '
    + 'those two once leaked into each other');

  ok(!fs.existsSync(path.join(ROOT, 'stock', 'telegram.js')), "the stock bot's Telegram alerter is deleted");
  const stockServer = strip(fs.readFileSync(path.join(ROOT, 'stock', 'server.js'), 'utf8'));
  ok(!/telegram/i.test(stockServer), 'and stock/server.js has no Telegram in it');

  const pre = strip(fs.readFileSync(path.join(ROOT, 'preflight-credentials.js'), 'utf8'));
  ok(!/api\.telegram\.org/.test(pre) && !/function telegram/.test(pre),
    'the credential preflight no longer checks Telegram');
}

console.log(`\n${pass} assertions passed`);

})().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
