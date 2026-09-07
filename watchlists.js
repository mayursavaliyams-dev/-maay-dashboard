/* watchlists.js — named stock watchlists, several of them.
 *
 * This is user-authored data. Nothing else in this repository is: every other
 * file under data/ can be regenerated from the feed, from the archive, or from a
 * backtest. A watchlist someone typed cannot be. That single difference drives
 * every decision below.
 *
 *   - A corrupt store is NEVER overwritten with an empty one. The tempting
 *     recovery — "can't parse it, start fresh" — silently destroys the only copy
 *     of something no process can rebuild. It refuses to save instead, and says
 *     what it found.
 *   - An ABSENT file is different from an UNREADABLE one. Absent is the correct
 *     state on first run and yields an empty store. Unreadable is unknown, and
 *     unknown is not empty.
 *   - Writes are atomic: a temp file, then a rename. A crash halfway through a
 *     write leaves the previous list intact rather than a truncated one.
 *
 * Every mutator is pure — it takes a store and returns a new one, or returns a
 * refusal with a reason. Persistence happens in exactly one place.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { writeJsonSync } = require('./safe-write');

const FILE = path.join(__dirname, 'data', 'stock-watchlists.json');

/* Bounds, so a runaway client cannot grow the file without limit. They are
 * generous on purpose: a limit a real user hits is a bug, not a safeguard. */
const LIMITS = Object.freeze({
  maxLists: 50,
  maxSymbolsPerList: 250,
  maxNameLength: 40,
});

const EMPTY = Object.freeze({ v: 1, lists: [] });

/* ── shape helpers ──────────────────────────────────────────────────────────── */

const normSymbol = (s) => String(s ?? '').trim().toUpperCase();
const normName = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');

/** A refusal carries a reason a person can act on, never a bare false. */
const refuse = (reason) => ({ ok: false, reason });
const accept = (store) => ({ ok: true, store });

function findList(store, id) {
  return (store.lists || []).find((l) => l.id === id) || null;
}

/* ── reading ────────────────────────────────────────────────────────────────── */

/**
 * Read the store.
 * @returns {{ ok:true, store }} or {{ ok:false, reason, corrupt:true }}
 *
 * `corrupt` is the flag save() checks. It exists so that a parse failure can
 * never be laundered into "there were no watchlists".
 */
function load(file = FILE) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return accept({ ...EMPTY, lists: [] });   // first run
    return { ...refuse(`watchlist store unreadable: ${e.code || e.message}`), corrupt: true };
  }
  let j;
  try { j = JSON.parse(raw); }
  catch (e) { return { ...refuse(`watchlist store is not valid JSON: ${e.message}`), corrupt: true }; }
  if (!j || !Array.isArray(j.lists)) {
    return { ...refuse('watchlist store has no lists array'), corrupt: true };
  }
  return accept({ v: j.v || 1, lists: j.lists });
}

/* ── writing ────────────────────────────────────────────────────────────────── */

/**
 * Persist the store.
 *
 * Writing straight to the destination means a crash mid-write leaves a truncated
 * JSON file — and the next load() would call that corrupt, which is exactly the
 * state that is hardest to recover from. safe-write.js already solves this
 * properly: temp file, fsync, rename, fsync of the directory, and a backup of
 * what was there before. A hand-rolled tmp+rename here would be a worse copy of
 * a module that already exists, so this defers to it.
 */
function save(store, file = FILE) {
  if (!store || !Array.isArray(store.lists)) return refuse('refusing to save a store with no lists array');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeJsonSync(file, store, { pretty: 2 });
    return { ok: true };
  } catch (e) {
    return refuse(`could not write watchlist store: ${e.code || e.message}`);
  }
}

/* ── mutators, all pure ─────────────────────────────────────────────────────── */

/**
 * @param {object} store
 * @param {string} name
 * @param {number} now  epoch ms, passed in so tests are not at the mercy of the clock
 */
function createList(store, name, now = Date.now()) {
  const n = normName(name);
  if (!n) return refuse('a watchlist needs a name');
  if (n.length > LIMITS.maxNameLength) return refuse(`name is longer than ${LIMITS.maxNameLength} characters`);
  if (store.lists.length >= LIMITS.maxLists) return refuse(`already at the limit of ${LIMITS.maxLists} watchlists`);
  /* Case-insensitive, because two lists called "Banks" and "banks" are the same
   * list to the person reading a dropdown, and picking the wrong one is silent. */
  if (store.lists.some((l) => normName(l.name).toLowerCase() === n.toLowerCase())) {
    return refuse(`a watchlist named "${n}" already exists`);
  }
  const id = `wl_${now.toString(36)}_${store.lists.length}`;
  return accept({ ...store, lists: [...store.lists, { id, name: n, symbols: [], createdAt: now, updatedAt: now }] });
}

function renameList(store, id, name, now = Date.now()) {
  const list = findList(store, id);
  if (!list) return refuse(`no watchlist with id ${id}`);
  const n = normName(name);
  if (!n) return refuse('a watchlist needs a name');
  if (n.length > LIMITS.maxNameLength) return refuse(`name is longer than ${LIMITS.maxNameLength} characters`);
  if (store.lists.some((l) => l.id !== id && normName(l.name).toLowerCase() === n.toLowerCase())) {
    return refuse(`a watchlist named "${n}" already exists`);
  }
  return accept({ ...store, lists: store.lists.map((l) => l.id === id ? { ...l, name: n, updatedAt: now } : l) });
}

function deleteList(store, id) {
  if (!findList(store, id)) return refuse(`no watchlist with id ${id}`);
  return accept({ ...store, lists: store.lists.filter((l) => l.id !== id) });
}

/**
 * Add a symbol.
 * @param {Set<string>|null} known  optional universe of valid symbols. When given,
 *   an unknown symbol is refused — a typo silently stored is a row that never
 *   resolves and looks like missing data forever.
 */
function addSymbol(store, id, symbol, { now = Date.now(), known = null } = {}) {
  const list = findList(store, id);
  if (!list) return refuse(`no watchlist with id ${id}`);
  const s = normSymbol(symbol);
  if (!s) return refuse('a symbol is required');
  if (known && !known.has(s)) return refuse(`${s} is not in the stock universe`);
  /* Adding a symbol twice is what a person does when they forget it is already
   * there. That is not an error worth a red banner — it is already true. */
  if (list.symbols.includes(s)) return accept(store);
  if (list.symbols.length >= LIMITS.maxSymbolsPerList) {
    return refuse(`"${list.name}" already holds ${LIMITS.maxSymbolsPerList} symbols`);
  }
  return accept({ ...store, lists: store.lists.map((l) =>
    l.id === id ? { ...l, symbols: [...l.symbols, s], updatedAt: now } : l) });
}

function removeSymbol(store, id, symbol, now = Date.now()) {
  const list = findList(store, id);
  if (!list) return refuse(`no watchlist with id ${id}`);
  const s = normSymbol(symbol);
  if (!list.symbols.includes(s)) return refuse(`${s} is not in "${list.name}"`);
  return accept({ ...store, lists: store.lists.map((l) =>
    l.id === id ? { ...l, symbols: l.symbols.filter((x) => x !== s), updatedAt: now } : l) });
}

/* ── read-modify-write, the only place the two halves meet ──────────────────── */

/**
 * Apply a mutator and persist the result.
 *
 * The corrupt check is the point of this function. Every route goes through here,
 * so there is exactly one place where a damaged store can be written over, and
 * it refuses.
 */
function mutate(fn, file = FILE) {
  const read = load(file);
  if (!read.ok) {
    return { ...refuse(`${read.reason} — refusing to write over it; move or repair the file first`), corrupt: true };
  }
  const result = fn(read.store);
  if (!result.ok) return result;
  const written = save(result.store, file);
  if (!written.ok) return written;
  return accept(result.store);
}

module.exports = {
  FILE, LIMITS, EMPTY,
  load, save, mutate,
  createList, renameList, deleteList, addSymbol, removeSymbol,
  normSymbol, normName, findList,
};
