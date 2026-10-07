'use strict';
/**
 * news-finder — the agent that picks the news worth reading for a stock, and LEARNS
 * from what it is told. Pure: no I/O, no clock, no network.
 *
 * WHY IT IS NOT A LANGUAGE MODEL
 *
 *   The operator has no API key (CLAUDE_AI_ENABLED=false by design), and every lane
 *   that assumed a model returned "could not assess" (docs/168). So this agent is a
 *   classifier trained on THIS machine from THIS repository's own labels: features,
 *   counts and a Naive Bayes over the headline's words. Nothing is sent anywhere.
 *
 * WHAT IT ANSWERS
 *
 *   One question only: "is this headline a company EVENT worth putting under a stock,
 *   or is it market CHATTER?" It never says the stock will go up or down — docs/164
 *   measured that direction from an event class is unsupported (59.4% against a 53.1%
 *   null on 32 rows), and docs/160 measured that news does not predict moves (3 of 187).
 *
 * HOW IT LEARNS, AND THE GATE
 *
 *   `rules()` is the baseline: hand-written features, no training. `train()` fits a
 *   Naive Bayes on labelled headlines. `evaluate()` scores BOTH on a held-out split
 *   that training never saw. A trained model is used only when it beats the baseline
 *   on that split — `shouldUse()` says so, with the numbers. An untested model is
 *   never allowed to answer.
 *
 *   The split is by a hash of the item id, not by chance: the same item always lands
 *   in the same fold, so two runs are comparable and no random seed is needed.
 */

const EVENT = [
  'order', 'orders', 'contract', 'contracts', 'bags', 'wins', 'awarded', 'results', 'profit', 'loss',
  'revenue', 'ebitda', 'margin', 'merger', 'merge', 'acquisition', 'acquires', 'acquire', 'stake', 'buyback',
  'dividend', 'bonus', 'split', 'demerger', 'demerge', 'fundraise', 'qip', 'rights issue', 'capex', 'expansion',
  'plant', 'capacity', 'launch', 'launches', 'approval', 'approved', 'nod', 'resigns', 'resignation', 'appoints',
  'appointment', 'ceo', 'cfo', 'md', 'board meeting', 'penalty', 'fine', 'fined', 'probe', 'show cause',
  'downgrade', 'upgrade', 'guidance', 'outlook', 'default', 'insolvency', 'strike', 'shutdown', 'fire',
  'recall', 'tariff', 'ban', 'block deal', 'bulk deal', 'pledge', 'preferential', 'esop', 'allots', 'allotment',
];
/* Headlines that exist to fill a page: a rolling live blog, a wrap, a list. Each of
   these was taken from the archive, where they are the bulk of every stock's "news". */
const CHATTER = [
  /\blive updates?\b/i, /\bshare price live\b/i, /\bmarket wrap\b/i, /\bclosing bell\b/i, /\bopening bell\b/i,
  /\btop (?:gainers|losers)\b/i, /\bgainers and losers\b/i, /\bstocks? to (?:buy|watch)\b/i,
  /\b\d+ stocks?\b/i, /\bmultibagger\b/i, /\bdo you own\b/i, /\bshould you buy\b/i, /\bwhat should investors do\b/i,
  /\bhere'?s? (?:why|what|how)\b/i, /\bexperts? (?:say|recommend)\b/i, /\btechnical (?:view|picks?)\b/i,
  /\bmarket (?:today|outlook|mood)\b/i, /\bsensex (?:today|rises|falls|jumps|slips)\b/i, /\bnifty (?:today|rises|falls|jumps|slips)\b/i,
  /\bin focus (?:today|tomorrow)\b/i, /\bstocks in news\b/i, /\bahead of market\b/i, /\btrade setup\b/i,
];
const MONEY = /(?:rs\.?|₹|inr)\s?[\d,]+|\b\d+(?:\.\d+)?\s?(?:crore|cr|lakh|bn|billion|mn|million)\b|\b\d+(?:\.\d+)?%/i;

const norm = (s) => String(s == null ? '' : s).replace(/[‘’′]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
const tokens = (s) => norm(s).toLowerCase().replace(/[^a-z0-9₹%. ]+/g, ' ').split(/\s+/)
  .filter((w) => w.length > 2 && w.length < 24);

/** Everything the agent can see about one headline, as named features. */
function features(item) {
  const t = norm(item && item.title);
  const low = t.toLowerCase();
  const syms = Array.isArray(item && item.symbols) ? item.symbols : [];
  const chatter = CHATTER.filter((re) => re.test(t)).map((re) => re.source);
  const events = EVENT.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(low));
  return {
    namesStock: syms.length > 0, stockCount: syms.length,
    isFiling: (item && (item.kind === 'FILING' || item.tier === 'A1')) === true,
    isEnforcement: !!(item && item.enforcement),
    backdated: !!(item && item.backdated),
    duplicate: !!(item && item.duplicateOf),
    hasMoney: MONEY.test(t),
    eventWords: events, chatterHits: chatter,
    words: t.split(' ').length,
  };
}

/** The baseline: no training, and it says which feature decided. */
function rules(item) {
  const f = features(item);
  const why = [];
  let score = 0.5;
  if (f.isFiling) { score += 0.35; why.push('an exchange filing — the company said it itself'); }
  if (f.isEnforcement) { score += 0.15; why.push('a government or regulator action'); }
  if (f.namesStock) { score += 0.1; why.push(`names ${f.stockCount} F&O stock(s)`); }
  else { score -= 0.2; why.push('names no F&O stock'); }
  if (f.eventWords.length) { score += Math.min(0.2, 0.08 * f.eventWords.length); why.push(`event words: ${f.eventWords.slice(0, 4).join(', ')}`); }
  if (f.hasMoney) { score += 0.05; why.push('carries a number or an amount'); }
  if (f.chatterHits.length) { score -= Math.min(0.5, 0.25 * f.chatterHits.length); why.push(`reads like a live blog, a wrap or a list (${f.chatterHits.length} pattern(s))`); }
  if (f.duplicate) { score -= 0.1; why.push('the same headline was already seen'); }
  if (f.backdated) { score -= 0.3; why.push('the outlet dated it days before we fetched it'); }
  score = Math.max(0, Math.min(1, score));
  return { label: score >= 0.5 ? 'EVENT' : 'CHATTER', score: Math.round(score * 100) / 100, why, features: f, by: 'rules' };
}

/* ── training ──────────────────────────────────────────────────────────────── */

/** Feature tokens ride alongside the words, so the model can weigh both. */
function bag(item) {
  const f = features(item);
  const out = tokens(item && item.title);
  if (f.isFiling) out.push('__filing');
  if (f.isEnforcement) out.push('__enforcement');
  if (f.namesStock) out.push('__stock');
  if (f.hasMoney) out.push('__money');
  if (f.duplicate) out.push('__dup');
  if (f.backdated) out.push('__backdated');
  for (const w of f.eventWords.slice(0, 6)) out.push(`__ev_${w.replace(/ /g, '_')}`);
  if (f.chatterHits.length) out.push('__chatter');
  if (item && item.source) out.push(`__src_${item.source}`);
  return out;
}

/** Deterministic fold for one id — the same item always lands in the same fold. */
function fold(id, folds = 5) {
  let h = 2166136261;
  for (const ch of String(id || '')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return Math.abs(h) % folds;
}

/**
 * Naive Bayes over the bag above.
 * @param {Array<{item:object,label:'EVENT'|'CHATTER'}>} labelled
 */
function train(labelled) {
  const counts = { EVENT: new Map(), CHATTER: new Map() };
  const docs = { EVENT: 0, CHATTER: 0 };
  const vocab = new Set();
  for (const row of labelled || []) {
    const lab = row && row.label;
    if (lab !== 'EVENT' && lab !== 'CHATTER') continue;
    docs[lab]++;
    for (const w of bag(row.item)) {
      vocab.add(w);
      counts[lab].set(w, (counts[lab].get(w) || 0) + 1);
    }
  }
  const total = { EVENT: [...counts.EVENT.values()].reduce((a, b) => a + b, 0),
                  CHATTER: [...counts.CHATTER.values()].reduce((a, b) => a + b, 0) };
  return { kind: 'naive-bayes', trainedOn: docs.EVENT + docs.CHATTER, docs, vocabSize: vocab.size,
           counts: { EVENT: Object.fromEntries(counts.EVENT), CHATTER: Object.fromEntries(counts.CHATTER) }, total };
}

/** Score one item with a trained model. Returns null when the model cannot answer. */
function predict(model, item) {
  if (!model || !model.counts || !model.trainedOn) return null;
  const V = model.vocabSize || 1;
  const prior = { EVENT: Math.log((model.docs.EVENT + 1) / (model.trainedOn + 2)),
                  CHATTER: Math.log((model.docs.CHATTER + 1) / (model.trainedOn + 2)) };
  const lp = { EVENT: prior.EVENT, CHATTER: prior.CHATTER };
  const seen = [];
  for (const w of bag(item)) {
    let known = false;
    for (const lab of ['EVENT', 'CHATTER']) {
      const c = model.counts[lab][w] || 0;
      if (c) known = true;
      lp[lab] += Math.log((c + 1) / (model.total[lab] + V));
    }
    if (known) seen.push(w);
  }
  const m = Math.max(lp.EVENT, lp.CHATTER);
  const pE = Math.exp(lp.EVENT - m), pC = Math.exp(lp.CHATTER - m);
  const score = pE / (pE + pC);
  return { label: score >= 0.5 ? 'EVENT' : 'CHATTER', score: Math.round(score * 1000) / 1000,
           known: seen.length, by: 'model' };
}

const zero = () => ({ tp: 0, fp: 0, tn: 0, fn: 0 });
function metrics(c) {
  const prec = c.tp + c.fp ? c.tp / (c.tp + c.fp) : null;
  const rec = c.tp + c.fn ? c.tp / (c.tp + c.fn) : null;
  const acc = c.tp + c.fp + c.tn + c.fn ? (c.tp + c.tn) / (c.tp + c.fp + c.tn + c.fn) : null;
  const r3 = (x) => (x === null ? null : Math.round(x * 1000) / 1000);
  return { ...c, precision: r3(prec), recall: r3(rec), accuracy: r3(acc),
           f1: r3(prec !== null && rec !== null && prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : null) };
}

/**
 * Fit on the training folds, score the held-out fold, and compare with the baseline.
 * @returns {{model, model_:object, baseline:object, heldOut:number, trainedOn:number, beatsBaseline:boolean, why:string}}
 */
function evaluate(labelled, { testFold = 0, folds = 5 } = {}) {
  const rows = (labelled || []).filter((r) => r && r.item && (r.label === 'EVENT' || r.label === 'CHATTER'));
  const train_ = rows.filter((r) => fold(r.item.id, folds) !== testFold);
  const test = rows.filter((r) => fold(r.item.id, folds) === testFold);
  const model = train(train_);
  const mC = zero(), bC = zero();
  for (const r of test) {
    const p = predict(model, r.item), b = rules(r.item);
    for (const [pred, c] of [[p && p.label, mC], [b.label, bC]]) {
      if (pred === 'EVENT' && r.label === 'EVENT') c.tp++;
      else if (pred === 'EVENT') c.fp++;
      else if (r.label === 'EVENT') c.fn++;
      else c.tn++;
    }
  }
  const m = metrics(mC), b = metrics(bC);
  const enough = test.length >= 40 && train_.length >= 100;
  const beats = enough && m.f1 !== null && b.f1 !== null && m.f1 > b.f1;
  return {
    model, trainedOn: train_.length, heldOut: test.length, testFold, folds,
    modelScore: m, baseline: b, beatsBaseline: !!beats,
    why: !enough ? `not enough labels yet — ${train_.length} to train on and ${test.length} held out; at least 100 and 40 are needed before a claim is allowed`
      : beats ? `the model's F1 on unseen headlines is ${m.f1} against the rule baseline's ${b.f1}`
        : `the model does NOT beat the rules on unseen headlines (F1 ${m.f1} against ${b.f1}) — the rules stay in charge`,
  };
}

/** The one question the caller should ask before using a model in the product. */
function shouldUse(report) { return !!(report && report.beatsBaseline); }

/** The answer the product uses: the model when it has earned it, the rules otherwise. */
function assess(item, { model = null, report = null } = {}) {
  const base = rules(item);
  if (!shouldUse(report)) return { ...base, modelUsed: false, modelWhy: report ? report.why : 'no model has been measured yet' };
  const p = predict(model, item);
  if (!p) return { ...base, modelUsed: false, modelWhy: 'the model could not answer this headline' };
  return { ...p, why: base.why, features: base.features, ruleScore: base.score, modelUsed: true,
           modelWhy: report.why };
}

module.exports = { features, rules, bag, fold, train, predict, evaluate, shouldUse, assess, metrics, EVENT, CHATTER, tokens };
