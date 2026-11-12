'use strict';
/**
 * event-db/ingest.js — idempotent writes of source items and events, and the append-only revision trail.
 *  - the same item / the same event offered again inserts nothing (unique keys), on any day
 *  - four times are kept apart: occurred, first public, source updated, bot first seen (IST or NULL + reason)
 *  - an event is never edited in place without an event_revision row holding the old value
 * No network here: callers hand in what they already fetched.
 */
const { tx, nowIst, toIst, istDay, sha1 } = require('./db');
const { symbolId, inFnoOn } = require('./universe');

const SOURCE_TYPES = new Set(['NSE_FILING', 'BSE_FILING', 'COMPANY_IR', 'COURT', 'REGULATOR', 'MEDIA', 'AGGREGATOR', 'OTHER']);
const PRIMARY_TYPES = new Set(['NSE_FILING', 'BSE_FILING', 'COMPANY_IR', 'COURT', 'REGULATOR']);
const ROLES = new Set(['ORIGINAL', 'SUPPORTING', 'CORRECTION', 'DISCOVERY']);
const LOCKED = new Set(['event_id', 'symbol_id', 'dedup_key', 'bot_first_seen_at', 'created_at']);
const EDITABLE = new Set(['event_type', 'legal_stage', 'headline', 'summary_gu', 'amount_value', 'amount_unit', 'occurred_at',
  'first_public_at', 'source_updated_at', 'time_unknown_reason', 'novelty', 'parent_event_id', 'verification', 'confidence',
  'impact_score', 'impact_reason', 'in_fno_at_event']);
const TIME_FIELDS = new Set(['occurred_at', 'first_public_at', 'source_updated_at']);

const normTitle = (t) => String(t || '').toLowerCase().replace(/\s+-\s+[^-]{2,60}$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
function normUrl(u) {
  try { const x = new URL(u); x.hash = ''; for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(k)) x.searchParams.delete(k); return x.href; } catch (_) { return null; }
}

function itemKey(it) {
  if (it.sourceDocId) return `${it.sourceType}:doc:${String(it.sourceDocId).trim()}`;
  const u = normUrl(it.url);
  if (u) return `${it.sourceType}:url:${sha1(u)}`;
  return `${it.sourceType}:title:${sha1(normTitle(it.title) + '|' + (istDay(it.publishedAt) || 'nodate'))}`;
}

/** returns { itemId, isNew }. A missing publish time stays NULL with a note; it is never replaced by fetch time. */
function addSourceItem(db, it) {
  if (!it || !it.title || !SOURCE_TYPES.has(it.sourceType)) throw new Error('source item needs title + a known sourceType');
  const key = itemKey(it);
  const had = db.prepare('SELECT item_id FROM source_item WHERE item_key = ?').get(key);
  if (had) return { itemId: had.item_id, isNew: false };
  const published = toIst(it.publishedAt);
  const note = published ? (it.timeNote || null) : (it.timeNote || 'publish time not given by the source');
  const id = Number(db.prepare(`INSERT INTO source_item
    (source_type, source_name, url, item_key, title, source_doc_id, doc_sha256, published_at, source_updated_at, first_seen_at, time_note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(it.sourceType, it.sourceName || null, it.url || null, key, String(it.title).slice(0, 500), it.sourceDocId || null,
      it.docSha256 || null, published, toIst(it.sourceUpdatedAt), toIst(it.firstSeenAt) || nowIst(), note, nowIst()).lastInsertRowid);
  return { itemId: id, isNew: true };
}

function dedupKey(ev) {
  const sym = String(ev.symbol).toUpperCase();
  if (ev.sourceDocId) return `${sym}|${ev.eventType}|doc:${String(ev.sourceDocId).trim()}`;
  const day = istDay(ev.firstPublicAt) || istDay(ev.occurredAt) || 'nodate';
  return `${sym}|${ev.eventType}|${day}|${sha1(normTitle(ev.headline)).slice(0, 16)}`;
}

function linkSource(db, eventId, itemId, role) {
  if (!ROLES.has(role)) throw new Error('unknown source role ' + role);
  const had = db.prepare('SELECT role FROM event_source WHERE event_id = ? AND item_id = ?').get(eventId, itemId);
  if (had) return false;
  db.prepare('INSERT INTO event_source (event_id, item_id, role, linked_at) VALUES (?, ?, ?, ?)').run(eventId, itemId, role, nowIst());
  return true;
}

/**
 * ev: { symbol, companyName?, eventType, headline, legalStage?, summaryGu?, amountValue?, amountUnit?, occurredAt?,
 *       firstPublicAt?, sourceUpdatedAt?, botFirstSeenAt?, timeUnknownReason?, novelty?, parentEventId?, impactScore?,
 *       impactReason?, sourceDocId? }
 * sources: [{ ...source item fields, role }]
 * returns { eventId, isNew, linked }
 */
function addEvent(db, ev, sources = []) {
  if (!ev || !ev.symbol || !ev.eventType || !ev.headline) throw new Error('event needs symbol, eventType, headline');
  if (ev.impactScore != null && !(Number.isInteger(ev.impactScore) && ev.impactScore >= 1 && ev.impactScore <= 10)) throw new Error('impactScore must be an integer 1-10');
  return tx(db, () => {
    const items = sources.map((s) => ({ ...addSourceItem(db, s), role: s.role || 'SUPPORTING', type: s.sourceType }));
    const key = dedupKey(ev);
    const had = db.prepare('SELECT event_id FROM event WHERE dedup_key = ?').get(key);
    if (had) {
      let linked = 0;
      for (const i of items) if (linkSource(db, had.event_id, i.itemId, i.role)) linked++;
      return { eventId: had.event_id, isNew: false, linked };
    }
    const firstPublic = toIst(ev.firstPublicAt);
    const occurred = toIst(ev.occurredAt);
    const reason = firstPublic ? (ev.timeUnknownReason || null) : (ev.timeUnknownReason || 'first public time not established');
    /* verification is derived from the evidence handed in, never claimed by the caller */
    const hasPrimaryOriginal = items.some((i) => i.role === 'ORIGINAL' && PRIMARY_TYPES.has(i.type));
    const verification = hasPrimaryOriginal ? 'PRIMARY_VERIFIED' : items.length ? 'SECONDARY_ONLY' : 'UNVERIFIED';
    const confidence = hasPrimaryOriginal ? (firstPublic ? 'HIGH' : 'MEDIUM') : 'LOW';
    const sid = symbolId(db, ev.symbol, ev.companyName || null);
    const id = Number(db.prepare(`INSERT INTO event
      (symbol_id, event_type, legal_stage, headline, summary_gu, amount_value, amount_unit, occurred_at, first_public_at,
       source_updated_at, bot_first_seen_at, time_unknown_reason, novelty, parent_event_id, verification, confidence,
       impact_score, impact_reason, in_fno_at_event, dedup_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(sid, ev.eventType, ev.legalStage || 'NA', String(ev.headline).slice(0, 500), ev.summaryGu || null,
        ev.amountValue == null ? null : Number(ev.amountValue), ev.amountUnit || null, occurred, firstPublic,
        toIst(ev.sourceUpdatedAt), toIst(ev.botFirstSeenAt) || nowIst(), reason, ev.novelty || (ev.parentEventId ? 'NEW_DEVELOPMENT' : 'NEW'),
        ev.parentEventId || null, verification, confidence, ev.impactScore == null ? null : ev.impactScore, ev.impactReason || null,
        inFnoOn(db, ev.symbol, istDay(firstPublic || occurred)), key, nowIst()).lastInsertRowid);
    let linked = 0;
    for (const i of items) if (linkSource(db, id, i.itemId, i.role)) linked++;
    return { eventId: id, isNew: true, linked };
  });
}

/** change fields with a reason; every change leaves the old value in event_revision. Returns number of changed fields. */
function reviseEvent(db, eventId, changes, { by, reason } = {}) {
  if (!by || !reason) throw new Error('a revision needs who (by) and why (reason)');
  return tx(db, () => {
    const cur = db.prepare('SELECT * FROM event WHERE event_id = ?').get(eventId);
    if (!cur) throw new Error('no such event ' + eventId);
    let n = 0;
    for (const [field, raw] of Object.entries(changes || {})) {
      if (LOCKED.has(field) || !EDITABLE.has(field)) throw new Error('field cannot be revised: ' + field);
      const val = TIME_FIELDS.has(field) ? toIst(raw) : (raw === undefined ? null : raw);
      const old = cur[field];
      if ((old == null ? null : String(old)) === (val == null ? null : String(val))) continue;
      db.prepare('INSERT INTO event_revision (event_id, changed_at, changed_by, field, old_value, new_value, reason) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(eventId, nowIst(), String(by), field, old == null ? null : String(old), val == null ? null : String(val), String(reason));
      db.prepare(`UPDATE event SET ${field} = ? WHERE event_id = ?`).run(val, eventId);
      n++;
    }
    return n;
  });
}

/** attach a correction / later document to an existing event (the earlier evidence stays linked) */
function addEvidence(db, eventId, source, { by = 'rule', reason = 'additional evidence' } = {}) {
  return tx(db, () => {
    const it = addSourceItem(db, source);
    const linked = linkSource(db, eventId, it.itemId, source.role || 'SUPPORTING');
    if (linked) {
      db.prepare('INSERT INTO event_revision (event_id, changed_at, changed_by, field, old_value, new_value, reason) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(eventId, nowIst(), String(by), 'source', null, `item ${it.itemId} as ${source.role || 'SUPPORTING'}`, String(reason));
    }
    return { itemId: it.itemId, linked };
  });
}

module.exports = { addSourceItem, addEvent, reviseEvent, addEvidence, dedupKey, itemKey, normTitle, PRIMARY_TYPES };
