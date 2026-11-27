'use strict';
// T306 (S1) Bot Guide backend core - INFO_ONLY, no AI call, no network, 0 Dhan.
// Pure functions: summary(data) and ask(data, q). The data shape is the same as
// public/bot-guide-preview.json (S2 contract): { sections:[{id,facts:[{text,source}]}],
// timeline, off, seedQuestions:[{question,answer,mode,sources}] }.
// NOT mounted in server.js yet (mount + restart is a separate step, outside the loop).

const path = require('path');
const { readJsonSync } = require('../safe-write');

const ROOT = path.join(__dirname, '..');
const DEFAULT_FILES = [
  path.join(ROOT, 'data', 'bot-guide', 'guide.json'),
  path.join(ROOT, 'public', 'bot-guide-preview.json'),
];

const arr = (v) => (Array.isArray(v) ? v : []);
const tidy = (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

function refs(v) {
  const list = Array.isArray(v) ? v : [v];
  return [...new Set(list.map(tidy).filter(Boolean))];
}

// Only facts that carry text AND at least one source survive (cited-only rule).
function cleanFact(f) {
  if (!f || typeof f !== 'object') return null;
  const text = tidy(f.textGu || f.text);
  const sources = refs(f.sources || f.source);
  if (!text || !sources.length) return null;
  const out = { text, sources };
  if (typeof f.time === 'string' && /^\d{2}:\d{2}$/.test(f.time)) out.time = f.time;
  return out;
}

function cleanSeed(s) {
  if (!s || typeof s !== 'object') return null;
  const question = tidy(s.questionGu || s.question);
  const answer = tidy(s.answerGu || s.answer);
  const sources = refs(s.sources || s.source);
  if (!question || !answer || !sources.length) return null;
  return { question, answer, sources };
}

function validate(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sections = arr(raw.sections).map((s) => {
    if (!s || typeof s !== 'object') return null;
    const id = tidy(s.id);
    const facts = arr(s.facts).map(cleanFact).filter(Boolean);
    return id && facts.length ? { id, facts } : null;
  }).filter(Boolean);
  if (!sections.length) return null;
  return {
    sections,
    timeline: arr(raw.timeline).map(cleanFact).filter(Boolean),
    off: arr(raw.off).map(cleanFact).filter(Boolean),
    seedQuestions: arr(raw.seedQuestions).map(cleanSeed).filter(Boolean),
  };
}

// Reads the first file that parses and validates; fail-closed -> null.
function load(files = DEFAULT_FILES) {
  for (const file of files) {
    let raw;
    try { raw = readJsonSync(file, { fallback: null }); } catch (_) { continue; }
    const data = validate(raw);
    if (data) return { data, file: path.relative(ROOT, file).split(path.sep).join('/') };
  }
  return null;
}

function summary(loaded, now = new Date()) {
  if (!loaded || !loaded.data) return { ok: false, code: 'NO_GUIDE_DATA', error: 'ડેટા મળ્યો નથી' };
  return { ok: true, infoOnly: true, data: { ...loaded.data, origin: loaded.file, generatedAt: now.toISOString() } };
}

const norm = (s) => tidy(s).toLowerCase().replace(/[?？!.,।]/g, '').trim();
const words = (s) => norm(s).split(' ').filter((w) => w.length >= 2);

// Exact seed question -> its answer; else best word overlap over seed questions and
// facts (min 2 shared words); else NOT_FOUND. Never invents text.
function ask(loaded, q) {
  const query = tidy(q);
  if (!query) return { ok: false, code: 'EMPTY_QUESTION', error: 'પહેલાં તમારો સવાલ લખો.' };
  if (query.length > 300) return { ok: false, code: 'QUESTION_TOO_LONG', error: 'સવાલ 300 અક્ષરથી ટૂંકો લખો.' };
  if (!loaded || !loaded.data) return { ok: false, code: 'NO_GUIDE_DATA', error: 'ડેટા મળ્યો નથી' };
  const d = loaded.data;
  const exact = d.seedQuestions.find((s) => norm(s.question) === norm(query));
  if (exact) return { ok: true, infoOnly: true, data: { answerGu: exact.answer, mode: 'SEARCH', sources: exact.sources, match: 'EXACT' } };
  const qw = new Set(words(query));
  let best = null;
  const consider = (text, answer, sources) => {
    const score = words(text).filter((w) => qw.has(w)).length;
    if (score >= 2 && (!best || score > best.score)) best = { score, answer, sources };
  };
  for (const s of d.seedQuestions) consider(s.question + ' ' + s.answer, s.answer, s.sources);
  for (const sec of d.sections) for (const f of sec.facts) consider(f.text, f.text, f.sources);
  if (!best) return { ok: true, infoOnly: true, data: { found: false, code: 'NOT_FOUND', mode: 'SEARCH', answerGu: '', sources: [] } };
  return { ok: true, infoOnly: true, data: { answerGu: best.answer, mode: 'SEARCH', sources: best.sources, match: 'WORDS', score: best.score } };
}

module.exports = { load, validate, summary, ask, DEFAULT_FILES };
