'use strict';
/**
 * One-shot quarantine for Sat 2026-10-10 (docs/207 §12). The broker chain served moving OI / LTP with the
 * spot frozen at Friday's close on a day market-calendar lists as a weekend (no special session); alerts-engine
 * and writing-flow had only a clock check, so they built snapshots, candles, a writing board and market alerts
 * from it. Nothing is deleted: every bad row is MOVED to a *.quarantine-2026-10-10.* file with the reason.
 * Backups of every touched file: backups/s1-wf-daily_2026-10-10/data/.
 *
 *   node tools/quarantine-nontrading-2026-10-10.js          dry run (counts only)
 *   node tools/quarantine-nontrading-2026-10-10.js --apply  move the rows
 *
 * Idempotent: a second --apply finds nothing left to move and appends nothing twice.
 * oi-mismatch's live baseline is NOT handled here: the running bot rewrites it every 15 min from memory, so
 * oi-mismatch._loadBaseline quarantines non-trading-day samples itself at the next start.
 */
const fs = require('fs');
const path = require('path');
const { writeJsonSync, writeFileAtomicSync } = require('../safe-write');

const ROOT = path.join(__dirname, '..');
const DAY = '2026-10-10', Q = 'quarantine-2026-10-10';
const APPLY = process.argv.includes('--apply');
const REASON = `${DAY} is not a trading day (market-calendar: Saturday, no special session in config/market-holidays.json). `
  + 'The broker chain moved OI / LTP with the spot frozen at the Friday close (a non-session feed); these rows were built from it. Root cause + fix: docs/207 §12.';
/* the alerts-engine rules whose inputs are the live market block (chains, positions priced from it, index candles) */
const MARKET_RULES = new Set(['lottery', 'posPremium', 'ivCrush', 'volBurst', 'ivSpike', 'oiWallShift', 'squeezeBreakout', 'eodReminder', 'heavyWriting', 'writersCovering', 'oiWallSqueeze', 'oiMismatch', 'candidates', 'milestones', 'indexTrend', 'dayStop', 'emaCross']);

const out = { apply: APPLY, files: [] };
const readLines = (f) => fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
function appendQ(qf, lines, header) {
  const exists = fs.existsSync(qf);
  const have = exists ? new Set(readLines(qf)) : new Set();
  const add = lines.filter((l) => !have.has(l));
  if (APPLY && (add.length || !exists)) fs.appendFileSync(qf, (exists ? '' : JSON.stringify(header) + '\n') + add.map((l) => l + '\n').join(''));
  return add.length;
}

/* 1. writing-flow: every row of the day file (snapshots + candles) */
{
  const f = path.join(ROOT, 'data', 'writing-flow', `${DAY}.jsonl`), qf = path.join(ROOT, 'data', 'writing-flow', `${DAY}.${Q}.jsonl`);
  if (fs.existsSync(f)) {
    const lines = readLines(f);
    const kinds = {}; for (const l of lines) { try { const k = JSON.parse(l).k; kinds[k] = (kinds[k] || 0) + 1; } catch (_) { kinds.unparsed = (kinds.unparsed || 0) + 1; } }
    const moved = appendQ(qf, lines, { k: 'quarantine', reason: REASON, from: `data/writing-flow/${DAY}.jsonl`, at: new Date().toISOString(), rows: lines.length });
    if (APPLY) fs.unlinkSync(f);                       // every line is now in the quarantine file
    out.files.push({ file: `data/writing-flow/${DAY}.jsonl`, rows: lines.length, kinds, moved, to: path.relative(ROOT, qf) });
  } else out.files.push({ file: `data/writing-flow/${DAY}.jsonl`, rows: 0, note: 'absent (already moved?)' });
}

/* 2. alerts-engine day log: the market-block rules only (news, buzz, ban list, digest, health stay) */
const movedIds = new Set();
{
  const f = path.join(ROOT, 'data', 'alerts-engine', `alerts-${DAY}.jsonl`), qf = path.join(ROOT, 'data', 'alerts-engine', `alerts-${DAY}.${Q}.jsonl`);
  const lines = fs.existsSync(f) ? readLines(f) : [];
  const keep = [], bad = [], byRule = {};
  for (const l of lines) {
    let j = null; try { j = JSON.parse(l); } catch (_) {}
    if (j && j.day === DAY && MARKET_RULES.has(j.rule)) { bad.push(l); movedIds.add(j.id); byRule[j.rule] = (byRule[j.rule] || 0) + 1; } else keep.push(l);
  }
  /* rows quarantined by an earlier --apply: their ids still identify inbox rows */
  if (fs.existsSync(qf)) for (const l of readLines(qf)) { try { const j = JSON.parse(l); if (j.id) movedIds.add(j.id); } catch (_) {} }
  const moved = appendQ(qf, bad, { k: 'quarantine', reason: REASON, from: `data/alerts-engine/alerts-${DAY}.jsonl`, rules: [...MARKET_RULES], at: new Date().toISOString() });
  if (APPLY && bad.length) writeFileAtomicSync(f, keep.map((l) => l + '\n').join(''));
  out.files.push({ file: `data/alerts-engine/alerts-${DAY}.jsonl`, rows: lines.length, kept: keep.length, quarantined: bad.length, moved, byRule, to: path.relative(ROOT, qf) });
}

/* 3. the day's summary + unmeasured buckets were computed from those alerts: moved whole (the engine rebuilds a summary from what is left) */
for (const name of [`summary-${DAY}.json`, `unmeasured-${DAY}.json`]) {
  const f = path.join(ROOT, 'data', 'alerts-engine', name);
  /* the running bot rewrites unmeasured-<day>.json from memory every 5 min until it restarts: a second run keeps both copies */
  let qf = path.join(ROOT, 'data', 'alerts-engine', name.replace(/\.json$/, `.${Q}.json`));
  for (let i = 2; fs.existsSync(qf) && i < 50; i++) qf = path.join(ROOT, 'data', 'alerts-engine', name.replace(/\.json$/, `.${Q}.${i}.json`));
  if (!fs.existsSync(f)) { out.files.push({ file: `data/alerts-engine/${name}`, note: 'absent (already moved?)' }); continue; }
  if (APPLY) { const body = JSON.parse(fs.readFileSync(f, 'utf8')); writeJsonSync(qf, ({ quarantine: { reason: REASON, from: `data/alerts-engine/${name}`, at: new Date().toISOString() }, body }, null, 1)); fs.unlinkSync(f); }
  out.files.push({ file: `data/alerts-engine/${name}`, moved: 'whole file', to: path.relative(ROOT, qf) });
}

/* 4. the inbox rows of those alerts (id 'ae:' + alert id) */
{
  const f = path.join(ROOT, 'data', 'alerts-inbox.json'), qf = path.join(ROOT, 'data', `alerts-inbox.${Q}.json`);
  const list = JSON.parse(fs.readFileSync(f, 'utf8'));
  const keep = [], bad = [];
  for (const r of list) (r && typeof r.id === 'string' && r.id.startsWith('ae:') && movedIds.has(r.id.slice(3)) ? bad : keep).push(r);
  if (APPLY && bad.length) {
    let q = { reason: REASON, from: 'data/alerts-inbox.json', rows: [] }; try { q = JSON.parse(fs.readFileSync(qf, 'utf8')); } catch (_) {}
    const have = new Set(q.rows.map((r) => r.id)); q.rows.push(...bad.filter((r) => !have.has(r.id))); q.updatedAt = new Date().toISOString();
    writeJsonSync(qf, q, { pretty: 1 });
    writeJsonSync(f, keep);   // the inbox's own compact format, atomically (alerts.js writes it the same way)
  }
  out.files.push({ file: 'data/alerts-inbox.json', rows: list.length, kept: keep.length, quarantined: bad.length, to: path.relative(ROOT, qf) });
}

console.log(JSON.stringify(out, null, 1));
