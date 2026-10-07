'use strict';
/**
 * news-labels — what the agent has been TOLD about a headline, kept append-only.
 *
 * Two kinds of label live here, and they are never mixed up:
 *
 *   operator          the owner pressed "useful" or "not useful" on the page. This is
 *                     the only label that carries an opinion, and it wins over any
 *                     other label for the same id.
 *   weak-cross-source the same story appeared from two different outlets on the same
 *                     day — a structural fact, not a judgement. Used as a bootstrap
 *                     EVENT label.
 *   weak-repeat       the same headline came three or more times from ONE outlet in a
 *                     day: a rolling live blog. A bootstrap CHATTER label.
 *
 * A correction is a NEW row, never an overwrite. `latest()` keeps the last row per id,
 * preferring an operator label over a weak one whatever the order on disk.
 */
const fs = require('fs');
const path = require('path');
const { dataDir } = require('./data-paths');

const KINDS = new Set(['operator', 'weak-cross-source', 'weak-repeat']);
const LABELS = new Set(['EVENT', 'CHATTER']);

class NewsLabels {
  constructor(opts = {}) {
    this.dir = opts.dir || dataDir('.', 'DATA_DIR');
    this.file = opts.file || path.join(this.dir, 'news-labels.jsonl');
    this._now = opts.now || (() => Date.now());
    this.stats = { written: 0, rejected: 0, writeErrors: 0, lastWriteError: null };
  }

  /**
   * @param {{id:string,label:string,by:string,title?:string,note?:string}} row
   * @returns {{ok:boolean, error:string|null}}
   */
  add(row) {
    if (!row || !row.id || !LABELS.has(row.label) || !KINDS.has(row.by)) {
      this.stats.rejected++;
      return { ok: false, error: `a label needs an id, a label of ${[...LABELS].join('/')} and a by of ${[...KINDS].join('/')}` };
    }
    const line = JSON.stringify({ v: 1, at: new Date(this._now()).toISOString(), id: row.id, label: row.label,
                                  by: row.by, title: row.title || null, note: row.note || null });
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.appendFileSync(this.file, line + '\n');
      this.stats.written++;
      return { ok: true, error: null };
    } catch (e) {
      this.stats.writeErrors++; this.stats.lastWriteError = e.message;
      return { ok: false, error: e.message };
    }
  }

  /** Every row, oldest first. */
  all() {
    if (!fs.existsSync(this.file)) return { rows: [], badLines: 0, exists: false };
    const rows = []; let bad = 0;
    for (const line of fs.readFileSync(this.file, 'utf8').split(/\r?\n/)) {
      if (!line) continue;
      try { rows.push(JSON.parse(line)); } catch (parseErr) { bad++; }
    }
    return { rows, badLines: bad, exists: true };
  }

  /** id → the label that counts: an operator label if there is one, else the newest. */
  latest() {
    const m = new Map();
    for (const r of this.all().rows) {
      if (!r || !r.id || !LABELS.has(r.label)) continue;
      const cur = m.get(r.id);
      if (!cur || (r.by === 'operator' && cur.by !== 'operator') || (r.by === cur.by && Date.parse(r.at) >= Date.parse(cur.at))) m.set(r.id, r);
    }
    return m;
  }

  status() {
    const { rows, badLines } = this.all();
    const by = {}; const lab = {};
    for (const r of rows) { by[r.by] = (by[r.by] || 0) + 1; lab[r.label] = (lab[r.label] || 0) + 1; }
    const latest = this.latest();
    let operator = 0;
    for (const r of latest.values()) if (r.by === 'operator') operator++;
    return { file: this.file, rows: rows.length, badLines, distinctIds: latest.size, operatorLabels: operator,
             byKind: by, byLabel: lab, ...this.stats,
             rule: 'append-only; an operator label always beats a weak one for the same id' };
  }
}

module.exports = { NewsLabels, KINDS, LABELS };
