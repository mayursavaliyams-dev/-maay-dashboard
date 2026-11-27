'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const g = require('../bot-guide/guide.js');

const SAMPLE = {
  sections: [
    { id: 'data', facts: [{ text: 'Chain & Quotes માં option chain દેખાય છે.', source: 'docs/a.md:1' }, { text: 'no source' }] },
    { id: 'empty', facts: [] },
  ],
  timeline: [{ time: '08:50', text: 'બોટ શરૂ', source: 'docs/a.md:2' }],
  off: [{ text: 'AmiBroker બંધ છે.', source: 'docs/b.md:3' }],
  seedQuestions: [
    { question: 'બોટ ક્યારે ચાલુ થાય છે?', answer: '08:50 IST.', sources: ['docs/a.md:4'] },
    { question: 'no answer', sources: ['x:1'] },
  ],
};

test('validate keeps only cited facts and non-empty sections', () => {
  const d = g.validate(SAMPLE);
  assert.equal(d.sections.length, 1);
  assert.equal(d.sections[0].facts.length, 1);
  assert.deepEqual(d.sections[0].facts[0].sources, ['docs/a.md:1']);
  assert.equal(d.seedQuestions.length, 1);
  assert.equal(d.timeline[0].time, '08:50');
  assert.equal(g.validate(null), null);
  assert.equal(g.validate({ sections: [] }), null);
});

test('load fails closed on bad files and falls through to the next file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botguide-'));
  const bad = path.join(dir, 'bad.json'); fs.writeFileSync(bad, '{oops');
  const good = path.join(dir, 'good.json'); fs.writeFileSync(good, JSON.stringify(SAMPLE));
  assert.equal(g.load([bad, path.join(dir, 'missing.json')]), null);
  const l = g.load([bad, good]);
  assert.ok(l && l.data.sections.length === 1);
});

test('summary shape and no-data error', () => {
  const s = g.summary({ data: g.validate(SAMPLE), file: 'x.json' }, new Date('2026-11-27T15:00:00Z'));
  assert.equal(s.ok, true); assert.equal(s.infoOnly, true);
  assert.equal(s.data.generatedAt, '2026-11-27T15:00:00.000Z');
  assert.equal(g.summary(null).code, 'NO_GUIDE_DATA');
});

test('ask: exact seed, word match, not found, bad input', () => {
  const l = { data: g.validate(SAMPLE), file: 'x.json' };
  const e = g.ask(l, '  બોટ ક્યારે ચાલુ થાય છે ');
  assert.equal(e.data.match, 'EXACT'); assert.equal(e.data.answerGu, '08:50 IST.');
  const w = g.ask(l, 'option chain ક્યાં?');
  assert.equal(w.data.match, 'WORDS'); assert.deepEqual(w.data.sources, ['docs/a.md:1']);
  const n = g.ask(l, 'zzz yyy');
  assert.equal(n.data.found, false); assert.equal(n.data.code, 'NOT_FOUND');
  assert.equal(g.ask(l, '').code, 'EMPTY_QUESTION');
  assert.equal(g.ask(l, 'x'.repeat(301)).code, 'QUESTION_TOO_LONG');
  assert.equal(g.ask(null, 'q').code, 'NO_GUIDE_DATA');
});

test('held S2 preview file validates (contract match)', () => {
  const l = g.load([path.join(__dirname, '..', 'public', 'bot-guide-preview.json')]);
  assert.ok(l, 'preview must validate');
  assert.ok(l.data.sections.length >= 1);
  assert.ok(l.data.seedQuestions.length >= 1);
  const q = l.data.seedQuestions[0].question;
  assert.equal(g.ask(l, q).data.match, 'EXACT');
});
