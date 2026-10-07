'use strict';
/**
 * feed-seen — remember which feed items have already been seen, so a rolling
 * window cannot silently drop an event.
 *
 * WHY (docs/139 §2b): SEBI's RSS is a rolling window of 30 items and RBI's of
 * 10. On a busy evening a batch read arrives after the window has rolled past
 * events it never saw, and reports success. The only defence is to poll often
 * and to know, per item, whether it is new. That needs a store that survives a
 * restart — an in-memory Set would re-announce every item after each boot.
 *
 * Rules: the file is bounded (oldest ids drop first); a write failure is
 * reported, never swallowed, because "could not remember" is the one failure
 * that turns into duplicate alerts; an unreadable file starts empty AND says so.
 */

const fs = require('fs');
const path = require('path');
const { dataPath } = require('./data-paths.js');

class SeenStore {
  constructor(opts = {}) {
    this.file = opts.file || dataPath('feed-seen.json', 'FEED_SEEN_FILE');
    this.cap = Number(opts.cap) || 5000;
    this._ids = new Map();          // id -> firstSeen ms
    this.loadError = null;
    this.lastWriteError = null;
    this._load();
  }

  _load() {
    try {
      if (!fs.existsSync(this.file)) return;
      /* safe-write's reader: a corrupt file with no backup THROWS rather than
         guessing, and that lands in the catch below as loadError. */
      const j = require('./safe-write').readJsonSync(this.file, {});
      for (const [id, at] of Object.entries(j.ids || {})) this._ids.set(id, Number(at) || 0);
    } catch (e) {
      /* Starting empty after an unreadable file means every item looks new
         once. That is the lesser harm, and it is recorded rather than hidden. */
      this.loadError = e.message;
    }
  }

  has(id) { return this._ids.has(String(id)); }

  /** Mark ids as seen. Returns the ones that were NEW. */
  mark(ids, now = Date.now()) {
    const fresh = [];
    for (const raw of ids || []) {
      const id = String(raw);
      if (!id || this._ids.has(id)) continue;
      this._ids.set(id, now);
      fresh.push(id);
    }
    if (fresh.length) {
      while (this._ids.size > this.cap) {
        const oldest = this._ids.keys().next().value;
        this._ids.delete(oldest);
      }
      this._save();
    }
    return fresh;
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const ids = {};
      for (const [id, at] of this._ids) ids[id] = at;
      /* safe-write, not a raw writeFileSync: a torn file here would re-announce
         every item once, and the repository's write ratchet counts raw writes. */
      require('./safe-write').writeJsonSync(this.file, { v: 1, savedAt: Date.now(), ids });
      this.lastWriteError = null;
    } catch (e) {
      this.lastWriteError = e.message;
      console.warn(`[feed-seen] could not persist seen ids: ${e.message} — after a restart these items will be announced again`);
    }
  }

  status() {
    return { file: this.file, size: this._ids.size, cap: this.cap,
             loadError: this.loadError, lastWriteError: this.lastWriteError };
  }
}

module.exports = { SeenStore };
