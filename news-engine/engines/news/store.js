'use strict';
// Dedupe + 48h memory + daily JSONL append
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KEEP_MS = 48 * 3.6e6;

function norm(t) {
  return String(t || '').toLowerCase().replace(/\s+-\s+[^-]{2,60}$/, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}
function tokens(t) { return new Set(norm(t).split(' ').filter((w) => w.length > 2)); }
function similarity(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return 0;
  let inter = 0; for (const w of A) if (B.has(w)) inter++;
  return inter / Math.min(A.size, B.size);
}
function dayStr(d = new Date()) {
  const ist = new Date(d.getTime() + 5.5 * 3.6e6);
  return ist.toISOString().slice(0, 10).replace(/-/g, '');
}

class NewsStore {
  constructor({ dataDir }) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    this.items = [];          // newest first
    this.byKey = new Map();
    this.loadToday();
  }
  key(item) { return crypto.createHash('sha1').update(norm(item.title)).digest('hex').slice(0, 16); }

  loadToday() {
    for (const d of [new Date(Date.now() - 864e5), new Date()]) {
      const f = path.join(this.dataDir, `news-${dayStr(d)}.jsonl`);
      if (!fs.existsSync(f)) continue;
      for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try { const it = JSON.parse(line); if (!this.byKey.has(it.key)) { this.byKey.set(it.key, it); this.items.unshift(it); } } catch (_) { /* skip bad line */ }
      }
    }
    this.items.sort((a, b) => Date.parse(b.firstSeenAt) - Date.parse(a.firstSeenAt));
  }

  // returns {item, isNew}
  upsert(raw, sourceName) {
    const key = this.key(raw);
    let it = this.byKey.get(key);
    if (!it) {
      // fuzzy: same symbol + similar title within 6h
      const cutoff = Date.now() - 6 * 3.6e6;
      for (const x of this.items) {
        if (Date.parse(x.firstSeenAt) < cutoff) break;
        const shared = (raw.symbols || []).some((s) => (x.symbols || []).includes(s));
        if (shared && similarity(x.title, raw.title) >= 0.8) { it = x; break; }
      }
    }
    if (it) {
      if (sourceName && !it.sources.includes(sourceName)) it.sources.push(sourceName);
      for (const s of raw.symbols || []) if (!it.symbols.includes(s)) it.symbols.push(s);
      return { item: it, isNew: false };
    }
    it = { key, ...raw, sources: sourceName ? [sourceName] : [] };
    this.byKey.set(key, it);
    this.items.unshift(it);
    fs.appendFileSync(path.join(this.dataDir, `news-${dayStr()}.jsonl`), JSON.stringify(it) + '\n');
    this.prune();
    return { item: it, isNew: true };
  }

  prune() {
    const cut = Date.now() - KEEP_MS;
    while (this.items.length && Date.parse(this.items[this.items.length - 1].firstSeenAt) < cut) {
      this.byKey.delete(this.items.pop().key);
    }
  }

  query({ symbol, minScore = 0, sinceMs = 6 * 3.6e6, side } = {}) {
    const cut = Date.now() - sinceMs;
    return this.items.filter((x) => Date.parse(x.firstSeenAt) >= cut
      && x.score >= minScore
      && (!symbol || (x.symbols || []).includes(symbol.toUpperCase()))
      && (!side || x.side === side));
  }

  top({ sinceMs = 6 * 3.6e6, minScore = 1 } = {}) {
    const best = new Map();
    for (const x of this.query({ sinceMs, minScore })) {
      for (const s of x.symbols.length ? x.symbols : ['MARKET']) {
        const b = best.get(s);
        if (!b || x.score > b.score) best.set(s, x);
      }
    }
    return [...best.entries()].map(([symbol, x]) => ({ symbol, ...x })).sort((a, b) => b.score - a.score || Date.parse(b.firstSeenAt) - Date.parse(a.firstSeenAt));
  }
}

module.exports = { NewsStore, similarity, norm };
