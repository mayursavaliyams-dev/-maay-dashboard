/**
 * option-watchlist.js — a watchlist of option CONTRACTS (stock + strike + CE/PE +
 * expiry), not just stock symbols. Each entry keeps what it looked like when it
 * was added (price, score, note) and is re-priced from the stock-option sweep,
 * so the list shows what happened to it since. Nothing here places an order.
 *
 *   GET    /api/option-watchlist            all lists with live prices
 *   POST   /api/option-watchlist            { list, items:[{symbol,strike,type,expiry,addedLtp,score,note}] }
 *   DELETE /api/option-watchlist/:list/:id  remove one
 */
'use strict';

const fs = require('fs');
const path = require('path');

module.exports = function mountOptionWatchlist(app, deps) {
  const file = deps.file;
  const latest = deps.latest;                 // symbol -> latest sweep record
  const lotOf = deps.lotOf || (() => null);

  function load() {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return { lists: {} }; throw e; }
  }
  function save(s) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
    fs.renameSync(tmp, file);
  }
  function legOf(rec, strike, type) {
    if (!rec || !Array.isArray(rec.strikes)) return null;
    const side = type === 'CE' ? 'ce' : 'pe';
    for (const x of rec.strikes) {
      if (Array.isArray(x)) {
        const cols = rec.strikeCols || [];
        const o = Object.fromEntries(cols.map((c, i) => [c, x[i]]));
        if (Number(o.k) === strike) return { ltp: o[side + 'Ltp'], bid: o[side + 'Bid'], ask: o[side + 'Ask'], oi: o[side + 'Oi'], vol: o[side + 'Vol'] };
      } else if (x && Number(x.k) === strike) {
        const L = x[side] || {};
        return { ltp: L.ltp, bid: L.bid, ask: L.ask, oi: L.oi, vol: L.vol };
      }
    }
    return null;
  }
  const iv = (rec, k) => (rec && rec.ind && rec.ind[k] ? rec.ind[k].v : null);

  app.get('/api/option-watchlist', (_req, res) => {
    let s; try { s = load(); } catch (e) { return res.status(500).json({ ok: false, error: 'watchlist file unreadable: ' + e.message }); }
    const out = {};
    for (const [name, items] of Object.entries(s.lists || {})) {
      out[name] = items.map((it) => {
        const rec = latest(it.symbol);
        const L = legOf(rec, Number(it.strike), it.type);
        const recExp = iv(rec, 'expiry');
        const live = L && Number(L.ltp) > 0 ? Number(L.ltp) : null;
        const lot = lotOf(it.symbol);
        return Object.assign({}, it, {
          lot, spot: iv(rec, 'spot'), readAt: rec && rec.at ? new Date(rec.at + 5.5 * 3600e3).toISOString().slice(11, 16) : null,
          ltp: live, bid: L ? L.bid : null, ask: L ? L.ask : null, oi: L ? L.oi : null,
          volContracts: L && lot ? Math.round((Number(L.vol) || 0) / lot) : null,
          chgPct: live != null && it.addedLtp > 0 ? Math.round((live - it.addedLtp) / it.addedLtp * 1000) / 10 : null,
          pnl1Lot: live != null && it.addedLtp > 0 && lot ? Math.round((live - it.addedLtp) * lot) : null,
          expiryMatches: recExp ? recExp === it.expiry : null,
          stale: !L ? (rec ? 'strike not in latest read' : 'no read for this stock') : null,
        });
      });
    }
    res.json({ ok: true, lists: out, note: 'prices are the latest stock-option sweep read (~every 14 min); P&L is on LTP, before spread and charges' });
  });

  app.post('/api/option-watchlist', require('express').json(), (req, res) => {
    const b = req.body || {};
    const list = String(b.list || 'Today').slice(0, 60);
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) return res.status(400).json({ ok: false, error: 'no items' });
    let s; try { s = load(); } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
    s.lists = s.lists || {}; s.lists[list] = s.lists[list] || [];
    const added = [], skipped = [];
    for (const x of items) {
      const it = { symbol: String(x.symbol || '').toUpperCase(), strike: Number(x.strike), type: String(x.type || '').toUpperCase(),
        expiry: String(x.expiry || ''), addedLtp: Number(x.addedLtp) || null, score: x.score != null ? Number(x.score) : null,
        side: x.side || null, note: x.note ? String(x.note).slice(0, 200) : null, addedAt: new Date().toISOString() };
      if (!it.symbol || !(it.strike > 0) || !['CE', 'PE'].includes(it.type) || !/^\d{4}-\d{2}-\d{2}$/.test(it.expiry)) { skipped.push({ item: x, why: 'symbol/strike/type/expiry missing or wrong' }); continue; }
      it.id = `${it.symbol}-${it.strike}-${it.type}-${it.expiry}`;
      if (s.lists[list].some((y) => y.id === it.id)) { skipped.push({ id: it.id, why: 'already in list' }); continue; }
      s.lists[list].push(it); added.push(it.id);
    }
    try { save(s); } catch (e) { return res.status(500).json({ ok: false, error: 'could not save: ' + e.message }); }
    res.json({ ok: true, list, added, skipped, count: s.lists[list].length });
  });

  app.delete('/api/option-watchlist/:list/:id', (req, res) => {
    let s; try { s = load(); } catch (e) { return res.status(500).json({ ok: false, error: e.message }); }
    const L = (s.lists || {})[req.params.list];
    if (!L) return res.status(404).json({ ok: false, error: 'no such list' });
    const n = L.length; s.lists[req.params.list] = L.filter((y) => y.id !== req.params.id);
    if (!s.lists[req.params.list].length) delete s.lists[req.params.list];
    save(s);
    res.json({ ok: true, removed: n - (s.lists[req.params.list] || []).length });
  });

  console.log('[option-watchlist] mounted');
};
