'use strict';
/**
 * alerts — the bot's own inbox, which is the delivery channel.
 * Run: node test/alerts-inbox.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary
 * @test:characterization @test:integration @test:security @test:rollback
 *
 * WHY THIS EXISTS
 *
 * Telegram was the ONLY transport. With no token every alert returned `DISABLED`
 * and the F&O panel read:
 *
 *     Telegram: disabled — every send returns DISABLED and is counted
 *     Nothing sent this run.
 *
 * The monitor had things to say. It had nowhere to SEND them, which is a
 * different sentence, and the panel said the first while meaning the second. The
 * bot has a screen; needing a third-party token to use it was the defect.
 *
 * So every alert is now written to the inbox FIRST, before any transport gate can
 * refuse it, and Telegram is an optional second copy. The assertions below are
 * about the three things that makes necessary:
 *
 *   1. the inbox cannot be switched off, and does not depend on a token
 *   2. its FAILURE is never shaped like success
 *   3. an unreadable inbox is not an empty one
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { Alerts } = require(path.join(ROOT, 'alerts.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'inbox-'));
let seq = 0;
const mk = (cfg = {}) => {
  seq++;
  return new Alerts({
    ledgerFile: path.join(TMP, `led-${seq}.json`),
    inboxFile: path.join(TMP, `box-${seq}.json`),
    ...cfg,
  });
};

console.log('alerts-inbox\n');

(async () => {

/* ── §1 — it cannot be switched off ────────────────────────────────────────*/
console.log('  §1 — no token, no switch, no excuse');

{
  const a = mk();                       // Telegram entirely unconfigured
  const r = await a.send({ id: 'x1', title: 'SEBI interim order', body: 'RELIANCE', kind: 'fo-catalyst' });
  ok(r.delivered === true && r.channel === 'inbox',
    'with Telegram off the alert is still DELIVERED — to the bot');
  ok(r.reason === 'INBOX_ONLY',
    'and the reason says which channel it reached, not merely that another one refused it');
  ok(/a setting, not a failure/.test(r.detail),
    'Telegram being off is described as a setting — it is, and the old wording read as a fault');

  const box = a.inbox();
  ok(box.ok && box.total === 1 && box.rows[0].title === 'SEBI interim order',
    'and the alert is readable back out of the inbox');
  ok(box.rows[0].read === false && box.unread === 1, 'arriving unread');
}

/* ── §2 — the same event does not pile up ──────────────────────────────────*/
console.log('\n  §2 — an inbox that repeats itself is one nobody reads');

{
  const a = mk();
  await a.send({ id: 'dup', title: 'first', body: 'b' });
  await a.send({ id: 'dup', title: 'second', body: 'b' });
  await a.send({ id: 'dup', title: 'third', body: 'b' });
  const box = a.inbox();
  ok(box.total === 1, 'the same id inside the dedupe window stays ONE row, not three');
  ok(box.rows[0].title === 'third' && box.rows[0].seenCount === 3,
    'updated in place, with a count — so a recurring catalyst is visible as recurring rather than '
    + 'as three separate events or as one stale one');

  const other = await a.send({ id: 'different', title: 'other', body: 'b' });
  ok(other.delivered && a.inbox().total === 2, 'while a different id is its own row');
}

/* ── §3 — a failure is never shaped like success ───────────────────────────*/
console.log('\n  §3 — when the disk refuses');

{
  /* A directory where a file should be: writes fail, reads fail. */
  const bad = path.join(TMP, 'not-a-file');
  fs.mkdirSync(bad, { recursive: true });
  const a = mk({ inboxFile: bad });

  const r = await a.send({ id: 'y1', title: 't', body: 'b' });
  ok(r.delivered === false,
    'an alert that could not be stored is NOT delivered — the inbox failing must not read as the '
    + 'inbox working, which is the whole reason it is checked rather than assumed');
  ok(r.reason === 'INBOX_FAILED' && /NOWHERE/.test(r.detail),
    'and the detail says the alert is nowhere, because with Telegram off that is exactly true');
  ok(a.status().stats.inboxFailed === 1,
    'the failure is COUNTED — a silently dropped alert is worse than no inbox at all');

  const box = a.inbox();
  ok(box.ok === false && /NOT an empty inbox/.test(box.note),
    'and reading it back reports UNREADABLE, saying explicitly that this is not an empty inbox — '
    + 'an empty panel and a broken one look identical otherwise');
  ok(Array.isArray(box.rows) && box.rows.length === 0,
    'the rows are empty, but `ok:false` travels with them so a caller cannot use one without the other');
}

/* ── §4 — read state ───────────────────────────────────────────────────────*/
console.log('\n  §4 — marking read');

{
  const a = mk();
  await a.send({ id: 'r1', title: 'one', body: 'b' });
  await a.send({ id: 'r2', title: 'two', body: 'b' });
  ok(a.inbox().unread === 2, 'two unread');
  ok(a.markRead(['r1']).marked === 1, 'marking one marks one');
  ok(a.inbox().unread === 1, 'and the count follows');
  ok(a.markRead(['r1']).marked === 0, 'marking it again marks nothing — no double count');
  ok(a.markRead(['nope']).marked === 0 && a.markRead(['nope']).ok === true,
    'and an id that is not there is silently nothing, not an error — there is nothing to correct');
  ok(a.inbox({ unreadOnly: true }).total === 1, 'unreadOnly filters');
}

/* ── §5 — status leads with the channel that works ─────────────────────────*/
console.log('\n  §5 — what the panel is told');

{
  const a = mk();
  await a.send({ id: 's1', title: 't', body: 'b' });
  const st = a.status();
  ok(st.inbox && st.inbox.works === true && st.inbox.total === 1,
    'status carries the inbox');
  ok(/This is where the bot shows you things/.test(st.inbox.note),
    'and names it as the place alerts appear');
  ok(st.telegram && st.telegram.willDeliver === false
    && /still reach the bot inbox/.test(st.telegram.optional),
    'while Telegram is reported as an OPTIONAL second copy, with the fact that alerts arrive anyway');

  /* Scoped to status(). The first version searched the whole file, and adding a
     per-channel `telegram: {}` to send() — which sits earlier — broke it while
     the ordering it checks was untouched. The assertion is about the STATUS
     payload, so it reads only that, and then checks the delivered object too. */
  const src = fs.readFileSync(path.join(ROOT, 'alerts.js'), 'utf8');
  const body = src.slice(src.indexOf('  status() {'));
  ok(body.indexOf('inbox: {') < body.indexOf('telegram: {'),
    'and the inbox comes FIRST in the status payload — leading with an optional transport\'s off '
    + 'switch is what made the panel read as though the monitor had nothing to say');
  ok(Object.keys(st).indexOf('inbox') < Object.keys(st).indexOf('telegram'),
    'and first in the object a caller actually receives, not only in the source');
}

/* ── §6 — the panel, and the model line that used to lie ───────────────────*/
console.log('\n  §6 — the page');

{
  const page = fs.readFileSync(path.join(ROOT, 'public', 'fo-monitor.html'), 'utf8');
  ok(/Alerts — in this bot/.test(page), 'the panel is titled for the bot, not for Telegram');
  ok(/api\/alerts\/inbox/.test(page), 'and reads the inbox');
  ok(/not <b>empty inbox|not<\/b> an empty inbox|is <b>not<\/b> an empty inbox/.test(page)
    || /not.{0,20}an empty inbox/.test(page),
    'an unreadable inbox renders as unreadable, not as no alerts');
  ok(/an empty inbox is not a quiet market/.test(page),
    'and an EMPTY inbox says why it may be empty — six of ten lanes cannot look, so silence is '
    + 'not evidence');
  ok(/Telegram \(optional second copy\)/.test(page),
    'Telegram is labelled optional on the page too');

  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/function _modelHealth\(\)/.test(server) && /model: _modelHealth\(\)/.test(server),
    'the model line is fed by a PROBE, not by aiAvailable() — a key that is set and dead reported '
    + '"Model: on" for a day while every call returned HTTP 401');
  ok(/probed: false, state: 'NOT_PROBED'/.test(server),
    'and before a probe completes it says NOT_PROBED rather than claiming to work');
  ok(/Present is not working/.test(page),
    'which the page spells out');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
