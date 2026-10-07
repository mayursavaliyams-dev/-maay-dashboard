#!/usr/bin/env node
'use strict';
/**
 * train-news-finder — teach the news agent from this machine's own archive and from
 * the operator's own labels, then MEASURE whether it learned anything (docs/176).
 *
 *   node tools/train-news-finder.js                  # train, measure, report
 *   node tools/train-news-finder.js --write          # also save the model, if it earned it
 *   node tools/train-news-finder.js --seed-weak      # write the structural labels first
 *
 * THE GATE
 *
 *   The model is written only when it beats the rule baseline on a held-out fold it
 *   never saw. If it does not, the file is left alone and the product keeps using the
 *   rules. A model that cannot show it is better does not get to answer.
 *
 * THE BIAS, STATED
 *
 *   The bootstrap labels are structural, not judgements: a story carried by two
 *   different outlets on one day is taken as an EVENT, and a headline repeated three
 *   or more times by ONE outlet as CHATTER (a rolling live blog). Measured over the
 *   65-day archive that is 251 and 537 items. The EVENT side is mostly IPO coverage,
 *   so a model trained on it leans that way. The operator's own labels are the cure,
 *   and they always win over a weak label for the same headline.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const F = require(path.join(ROOT, 'news-finder.js'));
const N = require(path.join(ROOT, 'stock-news.js'));
const { NewsLabels } = require(path.join(ROOT, 'news-labels.js'));

const WRITE = process.argv.includes('--write');
const SEED = process.argv.includes('--seed-weak');
const MODEL_FILE = path.join(ROOT, 'data', 'news-finder-model.json');
const NEWS_DIR = path.join(ROOT, 'data', 'news');
const key = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 6).join(' ');

/* ── 1. read the archive, one day at a time ──────────────────────────────── */
const items = new Map();                 // id → stock-news item
const weak = new Map();                  // id → { label, by, title }
for (const f of fs.readdirSync(NEWS_DIR).filter((x) => /^news-\d{4}-\d{2}-\d{2}\.jsonl$/.test(x)).sort()) {
  const raw = [];
  for (const line of fs.readFileSync(path.join(NEWS_DIR, f), 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { raw.push(JSON.parse(line)); } catch (_) { /* a torn line */ }
  }
  const perSource = new Map(), outlets = new Map();
  for (const o of raw) {
    const k = key(o.title);
    perSource.set(`${k}|${o.source}`, (perSource.get(`${k}|${o.source}`) || 0) + 1);
    if (!outlets.has(k)) outlets.set(k, new Set());
    outlets.get(k).add(o.source);
  }
  for (const it of N.collect({ media: raw })) {
    items.set(it.id, it);
    const k = key(it.title);
    if (outlets.get(k) && outlets.get(k).size >= 2) weak.set(it.id, { label: 'EVENT', by: 'weak-cross-source', title: it.title });
    else if (perSource.get(`${k}|${it.source}`) >= 3) weak.set(it.id, { label: 'CHATTER', by: 'weak-repeat', title: it.title });
  }
}
console.log(`archive: ${items.size} items`);

/* ── 2. labels: the operator's win over the weak ones ────────────────────── */
const store = new NewsLabels();
if (SEED) {
  let n = 0;
  const have = store.latest();
  for (const [id, w] of weak) { if (have.has(id)) continue; const r = store.add({ id, ...w }); if (r.ok) n++; else { console.error(`  label rejected: ${r.error}`); break; } }
  console.log(`seeded ${n} structural labels`);
}
const latest = store.latest();
const labelled = [];
let fromOperator = 0, fromWeak = 0, unknownItem = 0;
for (const [id, row] of latest) {
  const item = items.get(id);
  if (!item) { unknownItem++; continue; }
  labelled.push({ item, label: row.label });
  if (row.by === 'operator') fromOperator++; else fromWeak++;
}
console.log(`labels: ${labelled.length} usable (${fromOperator} from you, ${fromWeak} structural)${unknownItem ? `, ${unknownItem} for headlines no longer in the archive` : ''}`);
const counts = labelled.reduce((m, r) => { m[r.label] = (m[r.label] || 0) + 1; return m; }, {});
console.log(`           EVENT ${counts.EVENT || 0} · CHATTER ${counts.CHATTER || 0}`);

/* ── 3. train and measure on a fold the training never saw ───────────────── */
const report = F.evaluate(labelled, { testFold: 0, folds: 5 });
const show = (n, m) => console.log(`  ${n.padEnd(10)} precision ${String(m.precision ?? '—').padEnd(6)} recall ${String(m.recall ?? '—').padEnd(6)} F1 ${String(m.f1 ?? '—').padEnd(6)} accuracy ${m.accuracy ?? '—'}  (tp ${m.tp} fp ${m.fp} tn ${m.tn} fn ${m.fn})`);
console.log(`\ntrained on ${report.trainedOn}, held out ${report.heldOut} (fold ${report.testFold} of ${report.folds}, by id — the same headline always lands in the same fold)`);
show('rules', report.baseline);
show('model', report.modelScore);
console.log(`\nverdict: ${report.why}`);

/* every fold, so one lucky split cannot decide it */
const folds = [];
for (let i = 0; i < 5; i++) { const r = F.evaluate(labelled, { testFold: i, folds: 5 }); folds.push({ fold: i, model: r.modelScore.f1, rules: r.baseline.f1, beats: r.beatsBaseline }); }
console.log('all folds  ' + folds.map((f) => `${f.fold}: model ${f.model ?? '—'} vs rules ${f.rules ?? '—'}${f.beats ? ' ✓' : ''}`).join(' | '));
const won = folds.filter((f) => f.beats).length;
console.log(`the model beats the rules on ${won} of 5 folds`);

if (!WRITE) { console.log('\n(dry run — pass --write to save the model if it earned it)'); process.exit(0); }
/* THE REAL GATE. Beating the rules at reproducing the STRUCTURAL labels is close to a
   tautology: those labels were made by structure, and the rules were written for a
   different question. Measured on the first run, 2026-09-18: the model won 5 of 5 folds
   (F1 0.73-0.86 against 0.31-0.41) with ZERO operator labels — which proves it learned
   the label-making process, not the operator question. So the model is not allowed into
   the product until the operator has labelled enough headlines themselves. */
const OPERATOR_MIN = Math.max(1, Number(process.env.NEWS_FINDER_OPERATOR_MIN || 50));
if (fromOperator < OPERATOR_MIN) {
  console.log(`
NOT SAVED: only ${fromOperator} of the required ${OPERATOR_MIN} labels are yours. Beating the rules on structural`);
  console.log("labels alone proves the model learned how those labels were made, not what you find useful.");
  console.log("Press useful / not useful on the news panel; then run this again.");
  process.exit(0);
}
if (!F.shouldUse(report) || won < 3) {
  console.log(`\nNOT SAVED: ${won < 3 ? `it wins on only ${won} of 5 folds — 3 are required` : report.why}. The rules stay in charge.`);
  process.exit(0);
}
fs.mkdirSync(path.dirname(MODEL_FILE), { recursive: true });
fs.writeFileSync(MODEL_FILE, JSON.stringify({ savedAt: new Date().toISOString(), report: { ...report, model: undefined },
  foldsWon: won, model: report.model }, null, 1));
console.log(`\nsaved ${MODEL_FILE} — trained on ${report.trainedOn} headlines, ${report.model.vocabSize} words`);
