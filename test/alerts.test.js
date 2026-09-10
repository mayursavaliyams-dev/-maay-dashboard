'use strict';
/**
 * alerts — delivery, and the four different ways it can NOT happen.
 * Run: node test/alerts.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHY THIS MATTERS MORE THAN IT LOOKS
 *
 * `server.js` had `const telegram = null` with the comment "every guarded
 * `telegram?.enabled` call site safely no-ops". Ten call sites went quiet with
 * it — the Dhan token expiry warning, the data-source watchdog's
 * HEALTHY→DEGRADED→DOWN transition, every trade event. The watchdog detects its
 * own failure correctly and then had no channel, and the server runs
 * `-WindowStyle Minimized` so the console is not one either.
 *
 * The phrase "safely no-ops" is the defect. It is the same shape as every finding
 * in `docs/113`: an absence that returns something a caller cannot tell apart from
 * success. `stock/telegram.js` has it too — "every method is a safe no-op when
 * disabled, so callers never need to guard".
 *
 * So the contract under test is mostly about the failures:
 *
 *   DISABLED         TELEGRAM_ENABLED is not true
 *   NOT_CONFIGURED   enabled, but no token or no chat id
 *   DUPLICATE        already delivered inside the window
 *   RATE_LIMITED     the hourly cap is reached
 *   TRANSPORT_ERROR  it was attempted and the network or Telegram refused
 *   NO_ID            the caller gave nothing to de-duplicate on
 *
 * Six outcomes, all distinct, none of them shaped like `delivered: true`.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

/* Redirect the ledger BEFORE requiring — it resolves its path at load. */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-alerts-'));
process.env.ALERTS_LEDGER_FILE = path.join(TMP, 'alerts-sent.json');
process.on('exit', () => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} });

const { Alerts, LEDGER, esc, slug } = require(path.join(__dirname, '..', 'alerts.js'));

assert.notStrictEqual(path.resolve(LEDGER), path.resolve(path.join(__dirname, '..', 'data', 'alerts-sent.json')),
  'REFUSING TO RUN: the ledger is pointed at the real one');

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const quiet = { log() {}, warn() {}, error() {} };

const TOKEN = '1234567890:AAH-SECRET-TOKEN-VALUE-DO-NOT-LEAK';
const CHAT = '-1009999999';

let n = 0;
const mk = (over = {}) => new Alerts({
  enabled: true, botToken: TOKEN, chatId: CHAT, log: quiet,
  ledgerFile: path.join(TMP, `l${n++}.json`),
  post: async () => ({ ok: true }),
  ...over,
});

(async () => {

console.log('alerts\n');

/* ── §1 — the happy path, and it says so plainly ─────────────────────────────*/
console.log('  §1 — delivery');
{
  const sent = [];
  const a = mk({ post: async (t) => { sent.push(t); return { ok: true }; } });
  const r = await a.send({ id: 'e1', title: 'Order win', body: 'ABC wins 500cr order' });
  ok(r.delivered === true && r.id === 'e1', 'a configured alerter delivers and returns the id');
  ok(sent.length === 1 && /Order win/.test(sent[0]), 'the title reaches the transport');
  ok(/IST/.test(sent[0]), 'and the message carries an IST timestamp — the operator reads in IST');
  ok(a.stats.delivered === 1, 'and it is counted');
}

/* ── §2 — the six ways it does not happen, each distinct ─────────────────────*/
console.log('\n  §2 — every failure is named');
{
  const off = mk({ enabled: false });
  const r = await off.send({ id: 'x', title: 't', body: 'b' });
  /* CORRECTED 2026-09-10, and the proof is this assertion's own message.
     ────────────────────────────────────────────────────────────────────────
     This read `r.delivered === false && r.reason === 'DISABLED'`. The defect it
     guards, in its own words, is a SILENT NO-OP — an alert that vanishes with no
     outcome. That guard is intact and asserted below.
     What changed is the premise underneath it: Telegram is no longer the only
     channel. Every alert is now written to the bot's own inbox FIRST, so with
     Telegram off the alert has still reached the user. Asserting `delivered ===
     false` there would assert that a delivered alert was not delivered.
     `telegram.sent` is the field that still carries the old meaning exactly, and
     it is checked here so the Telegram half is not quietly dropped. */
  ok(r.telegram && r.telegram.sent === false && r.telegram.reason === 'DISABLED',
    'not enabled → Telegram DISABLED, named per channel');
  ok(r.reason === 'INBOX_ONLY' && r.channel === 'inbox' && r.delivered === true,
    'and the alert still REACHED the user, in the bot — Telegram being off is a fact about '
    + 'Telegram, not about whether the bot had something to say');
  ok(typeof r.detail === 'string' && r.detail.length > 10, 'and it says why in words a human can act on');
  /* The original defect, still caught: an outcome must never be silent. */
  ok(r.reason && r.id === 'x' && r.at,
    'every send returns a NAMED outcome with the id and the time — the silent no-op this assertion '
    + 'was written for cannot return');

  const noKey = mk({ botToken: '', chatId: '' });
  ok((await noKey.send({ id: 'x', title: 't', body: 'b' })).reason === 'NOT_CONFIGURED',
    'enabled but no credential → NOT_CONFIGURED — a different problem from being switched off');

  const noId = mk();
  const r2 = await noId.send({ title: 't', body: 'b' });
  ok(r2.reason === 'NO_ID',
    'no id → refused. An hourly monitor without de-duplication is a machine for repeating itself');

  const broken = mk({ post: async () => ({ ok: false, detail: 'HTTP 400: chat not found' }) });
  const r3 = await broken.send({ id: 'x', title: 't', body: 'b' });
  ok(r3.reason === 'TRANSPORT_ERROR' && /chat not found/.test(r3.detail),
    'a refusal from Telegram is TRANSPORT_ERROR and carries the description');
  ok(broken.stats.failed === 1 && broken.stats.delivered === 0, 'and is counted as failed, not delivered');
}

/* ── §3 — de-duplication, because the monitor runs hourly ────────────────────*/
console.log('\n  §3 — the same event does not arrive twice');
{
  let t = 1_700_000_000_000;
  const a = mk({ now: () => t });
  ok((await a.send({ id: 'catalyst:ABC:2026-09-08', title: 'x', body: 'y' })).delivered === true, 'first send delivers');
  ok((await a.send({ id: 'catalyst:ABC:2026-09-08', title: 'x', body: 'y' })).reason === 'DUPLICATE',
    'the same id inside the window is refused — an hourly re-detection must not re-alert');
  ok((await a.send({ id: 'catalyst:XYZ:2026-09-08', title: 'x', body: 'y' })).delivered === true,
    'a different id still delivers');

  t += 15 * 3600 * 1000;          // past the 14h window
  ok((await a.send({ id: 'catalyst:ABC:2026-09-08', title: 'x', body: 'y' })).delivered === true,
    'and after the window it delivers again — tomorrow\'s genuine repeat is not suppressed forever');
}

/* ── §4 — the rate cap, and it announces itself once ─────────────────────────*/
console.log('\n  §4 — a loop cannot flood the phone');
{
  const warned = [];
  const a = mk({ opts: { maxPerHour: 3 }, log: { ...quiet, warn: (m) => warned.push(m) } });
  for (let i = 0; i < 3; i++) await a.send({ id: `r${i}`, title: 't', body: 'b' });
  ok(a.stats.delivered === 3, 'three delivered under a cap of three');

  const r = await a.send({ id: 'r4', title: 't', body: 'b' });
  ok(r.reason === 'RATE_LIMITED' && /cap 3/.test(r.detail), 'the fourth is refused and says what the cap is');
  ok(a.stats.rateLimited === 1, 'and it is counted rather than dropped');

  for (let i = 5; i < 12; i++) await a.send({ id: `r${i}`, title: 't', body: 'b' });
  ok(a.stats.rateLimited === 8, 'every suppressed alert is still counted');
  ok(warned.length === 1,
    'but the cap warns exactly ONCE — a cap that announces itself on every suppressed message '
    + 'is a second flood wearing a different hat');
}

/* ── §5 — the ten legacy call sites keep working ─────────────────────────────*/
console.log('\n  §5 — the sendAlert(title, body) shim');
{
  let t = 1_700_000_000_000;
  const a = mk({ now: () => t });
  ok((await a.sendAlert('Data source DEGRADED', 'feed slow at 14:02')).delivered === true,
    'a two-argument legacy call delivers');
  ok((await a.sendAlert('Data source DEGRADED', 'feed slow at 14:07')).reason === 'DUPLICATE',
    'and the SAME title inside the hour is de-duplicated even though the body changed — '
    + 'a watchdog flapping every 60s produces one message an hour, not sixty');
  ok((await a.sendAlert('Dhan token expiring', '2 days left')).delivered === true,
    'a different title is a different alert');

  t += 3600 * 1000 + 1000;
  ok((await a.sendAlert('Data source DEGRADED', 'still slow')).delivered === true,
    'and the next hour it may speak again — an ops condition that persists is worth repeating daily, not never');
}

/* ── §6 — SECURITY: the token never appears anywhere a human or log can see ──*/
console.log('\n  §6 — the credential');
{
  const a = mk();
  await a.send({ id: 'x', title: 't', body: 'b' });
  const st = JSON.stringify(a.status());
  ok(!st.includes(TOKEN), 'status() does not contain the bot token');
  ok(!st.includes(CHAT), 'nor the chat id — neither belongs on a status page');
  ok(/configured/.test(st) && /willDeliver/.test(st),
    'it reports WHETHER it is configured, which is the part a reader needs');

  const rec = JSON.stringify(a.recent(50));
  ok(!rec.includes(TOKEN) && !rec.includes(CHAT), 'the ledger holds neither');

  const disk = fs.readFileSync(a.ledgerFile, 'utf8');
  ok(!disk.includes(TOKEN) && !disk.includes(CHAT), 'and neither is written to disk');

  /* The token lives in the URL path, which is why nothing may log a URL. */
  const errored = mk({ post: async () => ({ ok: false, detail: `HTTP 401: Unauthorized` }) });
  const r = await errored.send({ id: 'y', title: 't', body: 'b' });
  ok(!String(r.detail).includes(TOKEN),
    'and a transport error reports the status and description only — never the raw body, which can echo the request');
}

/* ── §7 — an unreadable ledger does not become an empty one ──────────────────*/
console.log('\n  §7 — the ledger fails safe');
{
  const f = path.join(TMP, 'corrupt.json');
  fs.writeFileSync(f, '{ this is not json');
  try { fs.unlinkSync(f + '.bak'); } catch (_) {}
  const errs = [];
  const a = new Alerts({ enabled: true, botToken: TOKEN, chatId: CHAT, ledgerFile: f,
    post: async () => ({ ok: true }), log: { ...quiet, error: (m) => errs.push(m) } });

  ok(a.status().dedupe.startsWith('OFF'),
    'an unreadable ledger turns de-duplication OFF and SAYS so — it does not pretend to be empty. '
    + 'Treating it as empty would re-send a whole day of alerts to the operator\'s phone');
  ok(errs.some((m) => /unreadable/.test(m)), 'and it is logged as an error, not a warning');
  ok((await a.send({ id: 'z', title: 't', body: 'b' })).delivered === true,
    'and sending still works — a broken ledger degrades de-duplication, it does not stop delivery');
}

/* ── §8 — escaping, because a company name will contain an ampersand ─────────*/
console.log('\n  §8 — formatting');
{
  ok(esc('Larsen & Toubro') === 'Larsen &amp; Toubro',
    'an ampersand is escaped — Telegram HTML mode silently DROPS a message with a bare one');
  ok(esc('<script>') === '&lt;script&gt;', 'and angle brackets, which arrive from headlines');
  ok(esc(null) === '' && esc(undefined) === '', 'null and undefined become empty, not the string "null"');
  ok(slug('Data source DEGRADED') === 'data-source-degraded',
    'the legacy id is a readable slug, not a hash — a ledger row should say which alert it was');
  ok(slug('') === 'untitled', 'and an empty title still yields a usable key');
}

/* ── §9 — it is wired, and wired safely ──────────────────────────────────────*/
console.log('\n  §9 — the wiring');
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

  ok(!/const telegram = null/.test(code), 'server.js no longer sets telegram to null');
  ok(/const telegram = new Alerts\(\)/.test(code), 'it constructs the alerter instead');
  ok(/\/api\/alerts\/status/.test(code), 'and exposes a status route, so "would anything arrive?" is answerable');
  ok(/\/api\/alerts\/test/.test(code), 'and a test route, so it can be proven without waiting for a real event');

  /* The ten legacy sites must still be reachable — they are the whole point. */
  const legacy = (code.match(/telegram\.sendAlert\(/g) || []).length;
  ok(legacy >= 5, `the legacy sendAlert call sites are still present (${legacy}) and now reach a real transport`);

  /* And nothing may have crossed the deployable boundary to get here. */
  ok(!/require\(['"]\.\/stock\//.test(code),
    'and server.js still does not require anything from the stock/ deployable — '
    + 'test/estate-boundary.test.js exists because those two once leaked into each other');
}

console.log(`\n${pass} assertions passed`);

})().catch((e) => { console.error(e && e.stack ? e.stack : e); process.exit(1); });
