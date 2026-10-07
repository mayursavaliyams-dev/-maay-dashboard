'use strict';
/**
 * news-finder + news-labels — the agent that picks a stock's real news, and learns (docs/176).
 * Run: node test/news-finder.test.js
 *
 * @test:unit @test:regression @test:failure @test:boundary @test:integration
 *
 * WHAT THIS GUARDS
 *
 *   1. No language model, no API key, nothing leaves the machine.
 *   2. A trained model may answer ONLY after it beats the hand-written rules on a
 *      held-out fold it never saw. Measured on the first run (2026-09-18) the model
 *      won 5 of 5 folds on structural labels alone — which is close to a tautology,
 *      because those labels were made by structure. So the product also requires the
 *      operator's own labels before the model is used.
 *   3. The agent never says what a price will do.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const F = require(path.join(ROOT, 'news-finder.js'));
const { NewsLabels } = require(path.join(ROOT, 'news-labels.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };

console.log('news-finder\n');

/* ── §1 the rule baseline ────────────────────────────────────────────────── */
console.log('  §1 — the rules, with a reason for every call');
{
  const ev = F.rules({ title: 'Tata Steel Q2 profit rises 18% to Rs 2,100 crore; board declares dividend', symbols: ['TATASTEEL'] });
  ok(ev.label === 'EVENT' && ev.score > 0.7 && ev.why.some((w) => /event words/.test(w)), 'a results headline naming a stock is an EVENT, and says which words decided');
  const ch = F.rules({ title: "Power Grid Share Price Live Updates: Power Grid's Performance Today", symbols: ['POWERGRID'] });
  ok(ch.label === 'CHATTER' && ch.why.some((w) => /live blog/.test(w)), 'a rolling live blog is CHATTER even though it names a stock');
  ok(F.rules({ title: '5 stocks to buy today: experts recommend these for short term', symbols: ['X'] }).label === 'CHATTER', 'a listicle is CHATTER');
  const fil = F.rules({ title: 'AAA Limited — Outcome of Board Meeting', kind: 'FILING', tier: 'A1', symbols: ['AAA'] });
  ok(fil.label === 'EVENT' && fil.why.some((w) => /said it itself/.test(w)), 'an exchange filing is an EVENT because the company said it itself');
  ok(F.rules({ title: 'Old article', symbols: ['AAA'], backdated: true }).why.some((w) => /dated it days before/.test(w)),
    'a backdated item is pushed down, and says so');
  ok(F.rules({ title: 'Gold rises as dollar slips' }).why.some((w) => /names no F&O stock/.test(w)), 'a headline naming no F&O stock says that');
  const all = JSON.stringify(F.rules({ title: 'Sebi fines company Rs 1 crore', symbols: ['AAA'] }));
  ok(!/\b(buy|sell|bullish|bearish|target|upside)\b/i.test(all), 'nothing in a reading says what a price will do');
}

/* ── §2 the same headline always lands in the same fold ──────────────────── */
console.log('\n  §2 — a split you can repeat');
{
  ok(F.fold('abc') === F.fold('abc') && F.fold('abc', 5) < 5, 'the fold of an id is fixed and inside the range');
  const ids = Array.from({ length: 500 }, (_, i) => `id-${i}`);
  const spread = new Set(ids.map((i) => F.fold(i, 5)));
  ok(spread.size === 5, 'ids spread across all five folds');
}

/* ── §3 training, and the gate ───────────────────────────────────────────── */
console.log('\n  §3 — a model must earn the right to answer');
{
  /* a learnable toy set: "wins order" is an event, "live updates" is chatter */
  const rows = [];
  for (let i = 0; i < 150; i++) {
    rows.push({ item: { id: `e${i}`, title: `Company ${i} wins order worth Rs ${i} crore from railways`, symbols: ['AAA'] }, label: 'EVENT' });
    rows.push({ item: { id: `c${i}`, title: `Company ${i} Share Price Live Updates: today's moves`, symbols: ['AAA'] }, label: 'CHATTER' });
  }
  const rep = F.evaluate(rows);
  ok(rep.trainedOn > 200 && rep.heldOut > 40, 'the split trains on four folds and tests on one');
  ok(rep.modelScore.f1 !== null && rep.modelScore.f1 > 0.9, `the model learns the toy set (F1 ${rep.modelScore.f1})`);
  ok(F.shouldUse(rep) === (rep.modelScore.f1 > rep.baseline.f1), 'shouldUse follows the held-out comparison, nothing else');

  const few = rows.slice(0, 20);
  const small = F.evaluate(few);
  ok(small.beatsBaseline === false && /not enough labels/.test(small.why), 'with too few labels no claim is allowed at all');
  ok(F.predict(null, { title: 'x' }) === null && F.predict({ counts: {} }, { title: 'x' }) === null, 'an empty model answers null, never a guess');

  const a = F.assess({ title: 'Company wins order worth Rs 50 crore', symbols: ['AAA'] }, { model: rep.model, report: small });
  ok(a.modelUsed === false && a.by === 'rules', 'when the model has not earned it, the rules answer and the reading says so');
  /* A TIE IS NOT A WIN. On this toy set the rules are already perfect, so the model only
     matches them — and the rules stay in charge. Nothing is swapped for being new. */
  ok(rep.baseline.f1 === 1 && rep.modelScore.f1 === 1 && F.shouldUse(rep) === false,
    'when the model only MATCHES the rules, the rules keep answering — a tie is not a win');

  /* now a set the rules genuinely get wrong: "profit booking" is trader chatter, but it
     carries the event word "profit", so the rules call it an event */
  const hard = [];
  for (let i = 0; i < 150; i++) {
    hard.push({ item: { id: `h${i}`, title: `Company ${i} receives approval for its new plant`, symbols: ['AAA'] }, label: 'EVENT' });
    hard.push({ item: { id: `p${i}`, title: `Company ${i} sees profit booking as traders eye support levels`, symbols: ['AAA'] }, label: 'CHATTER' });
  }
  const hrep = F.evaluate(hard);
  ok(hrep.baseline.f1 < 0.9 && hrep.modelScore.f1 > hrep.baseline.f1 && F.shouldUse(hrep),
    `on headlines the rules misread, the model wins and is allowed in (model ${hrep.modelScore.f1} against rules ${hrep.baseline.f1})`);
  const b = F.assess({ item: null, title: 'Company sees profit booking as traders eye support levels', symbols: ['AAA'] }, { model: hrep.model, report: hrep });
  ok(b.modelUsed === true && b.by === 'model' && b.ruleScore !== undefined && b.label === 'CHATTER',
    'the model then answers, the rule score is kept beside it, and it corrects the rules\' mistake');
}

/* ── §4 labels ───────────────────────────────────────────────────────────── */
console.log('\n  §4 — labels are append-only, and yours win');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-'));
  let clock = Date.parse('2026-09-18T10:00:00Z');
  const L = new NewsLabels({ dir: tmp, file: path.join(tmp, 'labels.jsonl'), now: () => clock });
  ok(L.add({ id: 'a', label: 'EVENT', by: 'weak-cross-source' }).ok, 'a structural label is accepted');
  clock += 1000;
  ok(L.add({ id: 'a', label: 'CHATTER', by: 'operator' }).ok, 'and the operator can disagree with it');
  ok(L.latest().get('a').by === 'operator' && L.latest().get('a').label === 'CHATTER', 'the operator label wins for that headline');
  clock += 1000;
  L.add({ id: 'a', label: 'EVENT', by: 'weak-repeat' });
  ok(L.latest().get('a').by === 'operator', 'and a later weak label does not overturn it');
  ok(L.add({ id: 'b', label: 'MAYBE', by: 'operator' }).ok === false && L.add({ id: '', label: 'EVENT', by: 'operator' }).ok === false,
    'a label that is not EVENT or CHATTER, or has no id, is refused with a reason');
  ok(L.all().rows.length === 3 && L.status().operatorLabels === 1, 'every row is kept — a correction is a new row, never an overwrite');
  fs.rmSync(tmp, { recursive: true, force: true });
}

/* ── §5 wired, and honest about what it is ───────────────────────────────── */
console.log('\n  §5 — wired');
{
  const server = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  ok(/app\.post\('\/api\/news-finder\/label'/.test(server) && /app\.get\('\/api\/news-finder\/status'/.test(server), 'the label and status routes exist');
  ok(/_finder\.assess\(it, \{ model: _finderModel, report: _finderReport \}\)/.test(server), 'every feed item carries the agent\'s reading');
  ok(/no language model and no API key is involved/i.test(server), 'and the status says plainly that no API key is involved');
  const tool = fs.readFileSync(path.join(ROOT, 'tools', 'train-news-finder.js'), 'utf8');
  ok(/OPERATOR_MIN/.test(tool) && /not the operator question/.test(tool),
    'the training tool refuses to save a model trained only on structural labels');
  const page = fs.readFileSync(path.join(ROOT, 'public', 'option-chains.html'), 'utf8');
  ok(/news-finder\/label/.test(page) && /👍/.test(page) && /કામનું/.test(page), 'the page can teach it, in Gujarati too');
  const finder = fs.readFileSync(path.join(ROOT, 'news-finder.js'), 'utf8');
  ok(!/fetch\(|http|anthropic|openai/i.test(finder.replace(/^.*docs\/.*$/gm, '')), 'the agent itself makes no network call of any kind');
}

console.log(`\n${pass} assertions passed`);
