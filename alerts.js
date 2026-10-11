/* alerts.js — the main bot's one way of telling a human something: its own inbox.
 *
 * TELEGRAM WAS REMOVED ON 2026-09-14, AT THE OPERATOR'S REQUEST.
 *
 * It had never been configured — `TELEGRAM_BOT_TOKEN` was absent — so it had never
 * delivered a single message. This file had become an inbox with a dormant
 * transport attached, and every status payload still reported the dormant part's
 * off switch. What remains is the part that always worked: every alert is written
 * to the bot's inbox, `/api/alerts/inbox` serves it, and the F&O monitor page
 * shows it.
 *
 * THE RULE HERE: EVERY SEND RETURNS WHAT HAPPENED
 *
 *   { delivered: true,  channel: 'inbox', reason: null, id, at }
 *   { delivered: false, reason: 'NO_ID' | 'INBOX_FAILED', detail, id, at }
 *
 * `delivered: false` is never an error a caller must handle — it is a fact a
 * caller may record. What it may not do is look like `true`.
 */

'use strict';

const { dataPath } = require('./data-paths.js');
const { writeJsonSync, readJsonSync } = require('./safe-write');

/* THE IN-BOT INBOX. It cannot be disabled, needs no token, and fails only if the
   disk does — and when the disk does fail it says so rather than reporting the
   alert as delivered. */
const INBOX = dataPath('alerts-inbox.json', 'ALERTS_INBOX_FILE');

const DEFAULTS = Object.freeze({
  /* How long the same id counts as the same event. A monitoring task re-runs
     hourly and will re-detect the same catalyst; it must update one row, not
     append a new one every hour. */
  dedupeWindowMs: 14 * 3600 * 1000,
  /* Kept small: this is a notice board, not history. */
  keepRows: 500,
  /* After this an unread row is shown as STALE. Measured 2026-09-11: rows dated
     2023 sat in the same list as today's with nothing separating them. */
  staleAfterMs: 48 * 3600 * 1000,
});

class Alerts {
  /**
   * @param {object} [cfg]
   * @param {string} [cfg.inboxFile] omit for the default path; a test passes its own
   */
  constructor(cfg = {}) {
    this.opts = { ...DEFAULTS, ...(cfg.opts || {}) };
    this.now = cfg.now || (() => Date.now());
    this.log = cfg.log || console;
    this.inboxFile = cfg.inboxFile !== undefined ? cfg.inboxFile : INBOX;
    this._inboxError = null;
    this.stats = { attempted: 0, inboxed: 0, inboxFailed: 0 };
  }

  /**
   * Record one alert in the inbox.
   *
   * @param {object} a
   * @param {string} a.id     stable identity — the SAME event must produce the SAME id
   *                          across runs, or hourly monitoring will repeat itself.
   *                          Must not contain anything mutable (a score, a price).
   * @param {string} a.title
   * @param {string} a.body
   * @param {string} [a.kind] free label: 'catalyst', 'ops', 'trade'
   * @param {boolean} [a.soundMuted] alerts-engine: the owner switched this alert type's Sound OFF — the row is
   *                          shown like any other, carrying soundMuted:true (docs/202 §Per-type mute). Stored
   *                          only when it is a boolean, so every other caller's rows are unchanged.
   */
  async send({ id, title, body, kind = 'general', soundMuted } = {}) {
    const at = new Date(this.now()).toISOString();
    const key = String(id || '').trim();
    if (!key) {
      /* An alert with no id cannot be de-duplicated, and an hourly monitor without
         de-duplication is a machine for repeating itself. Refused, not guessed. */
      return { delivered: false, reason: 'NO_ID', id: '', at,
               detail: 'send() requires a stable id — the same event must produce the same id across runs' };
    }
    this.stats.attempted++;

    const stored = this._toInbox({ id: key, at, title: title || '', body: body || '', kind, ...(typeof soundMuted === 'boolean' ? { soundMuted } : {}) });
    if (stored.stored) {
      return { delivered: true, channel: 'inbox', inbox: stored, reason: null, id: key, at,
               detail: 'shown in the bot inbox' };
    }
    return { delivered: false, channel: 'inbox', inbox: stored, reason: 'INBOX_FAILED', id: key, at,
             detail: `the bot inbox could not be written (${stored.error}), so this alert is NOWHERE.` };
  }

  /* ── the two-argument shape ────────────────────────────────────────────────
   * Some callers have a title and a body and no natural id. The id is derived
   * from the TITLE and the hour, so "Data source DEGRADED" is at most one inbox
   * row an hour however often a watchdog fires. New code should call send()
   * with its own stable id. */
  sendAlert(title, body) {
    const hour = Math.floor(this.now() / 3600000);
    return this.send({ id: `legacy:${slug(title)}:${hour}`, title, body, kind: 'ops' });
  }

  /* Write to the inbox. Returns whether it landed, never a bare boolean-shaped
     success: a caller that cannot tell "stored" from "the disk refused" will
     eventually report the second as the first. */
  _toInbox(row) {
    try {
      const rows = readJsonSync(this.inboxFile, { fallback: [] });
      const list = Array.isArray(rows) ? rows : [];
      /* Same id inside the dedupe window is the same event, so it is UPDATED in
         place rather than appended — an inbox that repeats itself hourly is one
         nobody reads. */
      const i = list.findIndex((r) => r.id === row.id
        && (Date.parse(row.at) - Date.parse(r.at)) < this.opts.dedupeWindowMs);
      if (i >= 0) { list[i] = { ...list[i], ...row, seenCount: (list[i].seenCount || 1) + 1 }; }
      else list.push({ ...row, seenCount: 1, read: false });
      /* The cap drops the oldest READ rows first. An unread row is never dropped
         by retention: dropping something the operator has not seen is the
         failure the inbox exists to prevent. Only if the unread rows alone
         exceed the cap does the oldest unread go — and that is logged. */
      let kept = list;
      if (list.length > this.opts.keepRows) {
        const unread = list.filter((r) => !r.read), read = list.filter((r) => r.read);
        const room = Math.max(0, this.opts.keepRows - unread.length);
        /* `read.slice(-0)` is `read.slice(0)` — every read row. Found in review
           2026-09-15: with room 0 the read rows survived and the time sort then
           dropped the OLDEST rows, which were unread. */
        kept = [...(room > 0 ? read.slice(-room) : []), ...unread].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
        if (kept.length > this.opts.keepRows) {
          this.log.warn(`[alerts] inbox has ${unread.length} unread rows over a cap of ${this.opts.keepRows}; the oldest unread are being dropped`);
          kept = kept.slice(-this.opts.keepRows);
        }
      }
      writeJsonSync(this.inboxFile, kept, { backup: true });
      this.stats.inboxed++;
      this._inboxError = null;
      return { stored: true, updated: i >= 0 };
    } catch (e) {
      /* Counted, not swallowed. An inbox that silently drops is worse than no
         inbox: the panel would show nothing and mean nothing. */
      this.stats.inboxFailed++;
      this._inboxError = e.message;
      this.log.error(`[alerts] inbox write failed: ${e.message}`);
      return { stored: false, error: e.message };
    }
  }

  /** What is in the inbox right now, newest first. */
  inbox({ limit = 50, unreadOnly = false } = {}) {
    let rows;
    try { rows = readJsonSync(this.inboxFile, { fallback: [] }); }
    catch (e) {
      /* Unreadable is not empty. Returning [] here would render an empty panel
         that reads as "no alerts". */
      return { ok: false, rows: [], error: e.message,
               note: 'the inbox could not be read. That is NOT an empty inbox.' };
    }
    const list = (Array.isArray(rows) ? rows : []).filter((r) => !unreadOnly || !r.read);
    const now = Date.now();
    const aged = list.slice(-limit).reverse().map((r) => {
      const t = Date.parse(r.at);
      const ageMs = Number.isFinite(t) ? Math.max(0, now - t) : null;
      return { ...r, ageMs, stale: ageMs !== null && ageMs > this.opts.staleAfterMs };
    });
    return { ok: true, total: list.length,
             staleAfterMs: this.opts.staleAfterMs,
             stale: list.filter((r) => { const t = Date.parse(r.at); return Number.isFinite(t) && now - t > this.opts.staleAfterMs; }).length,
             rows: aged,
             unread: list.filter((r) => !r.read).length,
             error: this._inboxError || null };
  }

  /** Mark ids read. Silent on ids that are not there — nothing to correct. */
  markRead(ids) {
    const want = new Set([].concat(ids || []));
    try {
      const rows = readJsonSync(this.inboxFile, { fallback: [] });
      const list = Array.isArray(rows) ? rows : [];
      let n = 0;
      for (const r of list) if (want.has(r.id) && !r.read) { r.read = true; n++; }
      if (n) writeJsonSync(this.inboxFile, list, { backup: true });
      return { ok: true, marked: n };
    } catch (e) { return { ok: false, marked: 0, error: e.message }; }
  }

  /** What a status page should show. */
  status() {
    const box = this.inbox({ limit: 1 });
    return {
      inbox: {
        works: box.ok,
        total: box.ok ? box.total : null,
        unread: box.ok ? box.unread : null,
        error: box.ok ? null : box.error,
        note: box.ok
          ? 'every alert is written here, with no token and nothing to enable. This is where '
            + 'the bot shows you things.'
          : 'the inbox could not be READ. That is not an empty inbox, and alerts may be going nowhere.',
      },
      channel: 'inbox',
      stats: { ...this.stats },
    };
  }
}

/* A short, stable key from a title. Not a hash: a reader looking at the inbox
   should be able to tell which alert a row is without decoding anything. */
const slug = (s) => String(s == null ? '' : s).toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'untitled';

module.exports = { Alerts, DEFAULTS, INBOX, slug };
