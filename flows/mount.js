'use strict';
/**
 * flows/mount.js — the owner's own page chains ("Bot Builder", owner 29-11: "badhi tabs ek sathe dekhay, aa ne aa
 * sathe connection, world mate best chain, Indian market mate best chain").
 *
 * A flow = an ordered list of bot pages (A → B → C) opened as tabs with Next ▶ (/hub.html?flow=<id>), optionally
 * with a LINKED STOCK: one symbol box, every page of the chain opens with ?q=<SYMBOL> (the link-group idea of
 * thinkorswim / TradeStation / IB TWS: change the symbol once, every linked window follows).
 *
 *   GET  /api/flows            { ok, flows:[{id,name,icon,pages:[href],linked,note,createdAt,updatedAt}] }
 *   POST /api/flows            { flow } → create (no id) or update (id) · max 40 flows · 2..14 pages each
 *   POST /api/flows/delete     { id } → moved to data/flows/trash.jsonl (never hard-deleted)
 *
 * Stored on the bot (data/flows/flows.json, atomic write) so a chain built on the PC also shows on the phone.
 * UI preference only: no trading setting, no order, no Dhan call.
 */
const fs = require('fs');
const path = require('path');
const { writeFileAtomicSync, readJsonSync } = require('../safe-write');

const MAX_FLOWS = 40, MAX_PAGES = 14;
const HREF = /^\/[a-z0-9][a-z0-9-]{0,60}\.html$/;

module.exports = function mountFlows(app, deps = {}) {
  const dir = deps.dir || path.join(__dirname, '..', 'data', 'flows');
  const file = path.join(dir, 'flows.json');
  const now = deps.now || Date.now;

  // Missing file = no chains yet. A corrupt file THROWS (fail closed: a later save must never overwrite it with []).
  function load() { const j = readJsonSync(file, { fallback: { flows: [] } }); return j && Array.isArray(j.flows) ? j.flows : []; }
  function save(list) {
    writeFileAtomicSync(file, JSON.stringify({ v: 1, savedAt: new Date(now()).toISOString(), flows: list }, null, 2));
  }
  const clean = (s, n) => String(s == null ? '' : s).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);

  function validate(f) {
    if (!f || typeof f !== 'object') return 'flow object required';
    const name = clean(f.name, 40); if (!name) return 'name required';
    const pages = Array.isArray(f.pages) ? f.pages.map((x) => String(x || '').trim()) : [];
    if (pages.length < 2 || pages.length > MAX_PAGES) return 'a chain needs 2 to ' + MAX_PAGES + ' pages';
    const bad = pages.find((h) => !HREF.test(h) || h === '/hub.html'); if (bad) return 'not a bot page: ' + clean(bad, 60);
    return { name, icon: clean(f.icon, 4) || '🔗', pages, linked: f.linked === true, note: clean(f.note, 200) };
  }
  function upsert(body) {
    const v = validate(body && body.flow); if (typeof v === 'string') return { code: 400, body: { ok: false, error: v } };
    const list = load(), t = new Date(now()).toISOString(), id = body.flow.id ? clean(body.flow.id, 24) : null;
    if (id) {
      const i = list.findIndex((x) => x.id === id); if (i < 0) return { code: 404, body: { ok: false, error: 'no flow ' + id } };
      list[i] = Object.assign({}, list[i], v, { updatedAt: t });
      save(list); return { code: 200, body: { ok: true, flow: list[i] } };
    }
    if (list.length >= MAX_FLOWS) return { code: 400, body: { ok: false, error: 'at most ' + MAX_FLOWS + ' chains — delete one first' } };
    const f = Object.assign({ id: 'f' + now().toString(36) + Math.random().toString(36).slice(2, 5) }, v, { createdAt: t, updatedAt: t });
    list.push(f); save(list); return { code: 200, body: { ok: true, flow: f } };
  }
  function remove(body) {
    const id = clean(body && body.id, 24), list = load(), i = list.findIndex((x) => x.id === id);
    if (i < 0) return { code: 404, body: { ok: false, error: 'no flow ' + id } };
    const [gone] = list.splice(i, 1);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'trash.jsonl'), JSON.stringify({ at: new Date(now()).toISOString(), flow: gone }) + '\n');
    save(list); return { code: 200, body: { ok: true, removed: id } };
  }

  if (app) {
    app.get('/api/flows', (_req, res) => { try { res.json({ ok: true, flows: load(), max: { flows: MAX_FLOWS, pages: MAX_PAGES } }); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
    app.post('/api/flows', (req, res) => { try { const r = upsert(req.body); res.status(r.code).json(r.body); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
    app.post('/api/flows/delete', (req, res) => { try { const r = remove(req.body); res.status(r.code).json(r.body); } catch (e) { res.status(500).json({ ok: false, error: e.message.slice(0, 120) }); } });
  }
  return { load, upsert, remove, validate };
};
