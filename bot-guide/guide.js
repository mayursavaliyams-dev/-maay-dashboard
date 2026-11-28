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
    builtAt: typeof raw.builtAt === 'string' ? raw.builtAt : null,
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
/* 27-11: Gujarati/English function words never count as a match ('છે', 'પર', 'કેવું' made any question match) */
const STOP = new Set('છે શું કેવું કેવી કેવો પર માં નો ની નું ના ને થી તો એ આ અને કે કયું કયો કઈ કોણ ક્યાં ક્યારે કેમ થાય થયું હોય શકે જોવું જોવી the a an is are what where when how does do to of in on for it'.split(' '));
const words = (s) => norm(s).split(' ').filter((w) => w.length >= 2 && !STOP.has(w));

// Exact seed question -> its answer; else best word overlap over seed questions and
// facts (min 2 shared words); else NOT_FOUND. Never invents text.
/* T306 v2 (27-11, live-built guide): each answer also carries the flat fields the owner's order names —
   { q, lang, answer, mode, sources:[{file,line,heading}], builtAt } — next to the S2 contract's data{} (unchanged). */
const NOT_FOUND_TEXT = { gu: 'guide માં નથી', en: 'Not in the guide' };
function srcObj(s, heading) { const m = /^(.+?):(\d+)$/.exec(String(s)); return m && !/^(task|route):/.test(s) ? { file: m[1], line: Number(m[2]), heading } : { file: String(s), line: null, heading }; }
function flat(out, q, opts, heading) {
  const lang = opts.lang === 'en' ? 'en' : 'gu', d = out.data || {};
  if (!out.ok) return out;
  const found = d.found !== false;
  return { ...out, q: tidy(q), lang, answer: found ? d.answerGu : NOT_FOUND_TEXT[lang], mode: d.mode || 'SEARCH', sources: found ? (d.sources || []).map((s) => srcObj(s, heading)) : [], builtAt: opts.builtAt || null };
}
function ask(loaded, q, opts = {}) { const r = askCore(loaded, q); return flat(r.out, q, { builtAt: loaded && loaded.data && loaded.data.builtAt, ...opts }, r.heading); }
function askCore(loaded, q) {
  const query = tidy(q);
  if (!query) return { out: { ok: false, code: 'EMPTY_QUESTION', error: 'પહેલાં તમારો સવાલ લખો.' } };
  if (query.length > 300) return { out: { ok: false, code: 'QUESTION_TOO_LONG', error: 'સવાલ 300 અક્ષરથી ટૂંકો લખો.' } };
  if (!loaded || !loaded.data) return { out: { ok: false, code: 'NO_GUIDE_DATA', error: 'ડેટા મળ્યો નથી' } };
  const d = loaded.data;
  const exact = d.seedQuestions.find((s) => norm(s.question) === norm(query));
  if (exact) return { out: { ok: true, infoOnly: true, data: { answerGu: exact.answer, mode: 'SEARCH', sources: exact.sources, match: 'EXACT' } }, heading: exact.question };
  const qw = new Set(words(query));
  let best = null;
  const consider = (text, answer, sources, heading) => {
    const score = words(text).filter((w) => qw.has(w)).length;
    if (score >= 2 && (!best || score > best.score)) best = { score, answer, sources, heading };
  };
  for (const s of d.seedQuestions) consider(s.question + ' ' + s.answer, s.answer, s.sources, s.question);
  for (const sec of d.sections) for (const f of sec.facts) consider(f.text, f.text, f.sources, sec.id);
  if (!best) return { out: { ok: true, infoOnly: true, data: { found: false, code: 'NOT_FOUND', mode: 'SEARCH', answerGu: '', sources: [] } }, heading: null };
  return { out: { ok: true, infoOnly: true, data: { answerGu: best.answer, mode: 'SEARCH', sources: best.sources, match: 'WORDS', score: best.score } }, heading: best.heading };
}

module.exports = { load, validate, summary, ask, DEFAULT_FILES };
