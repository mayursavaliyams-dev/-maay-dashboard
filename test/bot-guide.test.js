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

test('mount: GET routes, status codes, cache', () => {
  const mount = require('../bot-guide/mount.js');
  const routes = {};
  const app = { get: (p, fn) => { routes[p] = fn; } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botguide-m-'));
  const file = path.join(dir, 'g.json'); fs.writeFileSync(file, JSON.stringify(SAMPLE));
  mount(app, { files: [file], root: dir });
  assert.deepEqual(Object.keys(routes).sort(), ['/api/bot-guide/ask', '/api/bot-guide/inventory', '/api/bot-guide/summary']);
  const call = (p, query) => { const r = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; } }; routes[p]({ query }, r); return r; };
  assert.equal(call('/api/bot-guide/summary', {}).code, 200);
  const a = call('/api/bot-guide/ask', { q: 'બોટ ક્યારે ચાલુ થાય છે?', lang: 'gu' });
  assert.equal(a.code, 200); assert.equal(a.body.data.match, 'EXACT');
  assert.equal(call('/api/bot-guide/ask', {}).code, 400);
  assert.equal(call('/api/bot-guide/ask', { q: ['a', 'b'] }).code, 400);
  const routes2 = {};
  mount({ get: (p, fn) => { routes2[p] = fn; } }, { files: [path.join(dir, 'none.json')] });
  const r = { code: 0, status(c) { this.code = c; return this; }, json() {} };
  routes2['/api/bot-guide/summary']({ query: {} }, r);
  assert.equal(r.code, 503);
});

test('held S2 preview file validates (contract match)', () => {
  const l = g.load([path.join(__dirname, '..', 'public', 'bot-guide-preview.json')]);
  assert.ok(l, 'preview must validate');
  assert.ok(l.data.sections.length >= 1);
  assert.ok(l.data.seedQuestions.length >= 1);
  const q = l.data.seedQuestions[0].question;
  assert.equal(g.ask(l, q).data.match, 'EXACT');
});

/* ── T306 v2 (owner order 27-11): the LIVE-built guide ── */
const BUILT = path.join(__dirname, '..', 'data', 'bot-guide', 'guide.json');
const INV = path.join(__dirname, '..', 'data', 'bot-guide', 'inventory.json');
const haveBuilt = fs.existsSync(BUILT) && fs.existsSync(INV);

test('20 seed questions → their own answer and source (live-built guide)', { skip: !haveBuilt && 'run node tools/bot-guide-build.js first' }, () => {
  const l = g.load([BUILT]); assert.ok(l, 'built guide validates');
  assert.equal(l.data.seedQuestions.length, 20);
  for (const s of l.data.seedQuestions) {
    const r = g.ask(l, s.question, { lang: 'gu' });
    assert.equal(r.answer, s.answer, s.question);
    assert.ok(r.sources.length >= 1 && r.sources.every((x) => x.file), 'source for ' + s.question);
  }
});

test('unknown question → "guide માં નથી" (gu) / "Not in the guide" (en)', { skip: !haveBuilt && 'not built' }, () => {
  const l = g.load([BUILT]);
  for (const q of ['મંગળ ગ્રહ પર હવામાન કેવું છે?', 'ક્રિકેટ મેચ કોણ જીત્યું?']) { const r = g.ask(l, q, { lang: 'gu' }); assert.equal(r.answer, 'guide માં નથી', q); assert.deepEqual(r.sources, []); }
  assert.equal(g.ask(l, 'weather on mars', { lang: 'en' }).answer, 'Not in the guide');
});

test('inventory + guide: secret scan clean, no source cites a prompt or work order', { skip: !haveBuilt && 'not built' }, () => {
  const B = require('../tools/bot-guide-build.js');
  for (const f of [INV, BUILT, path.join(__dirname, '..', 'docs', 'BOT-GUIDE.md'), path.join(__dirname, '..', 'docs', 'BOT-GUIDE-QA.md')]) {
    const t = fs.readFileSync(f, 'utf8');
    assert.deepEqual(B.secretScan(t), [], 'secret-looking text in ' + f);
    assert.ok(!/fingerprint|access-token|ANTHROPIC_API_KEY|.env/i.test(t.replace(/never .env|Never reads .env/gi, '')), 'credential words in ' + f);
  }
  const l = g.load([BUILT]);
  const all = [...l.data.sections.flatMap((s) => s.facts), ...l.data.timeline, ...l.data.off].flatMap((x) => x.sources).concat(l.data.seedQuestions.flatMap((s) => s.sources));
  assert.ok(all.length > 50);
  for (const s of all) assert.ok(!/work order|prompt|ORDER-d|Sd Work Order/i.test(s), 'source cites a prompt/work order: ' + s);
});

test('sources become {file,line,heading}; task/route sources keep line null', () => {
  const l = { data: { sections: [{ id: 'pages', facts: [{ text: 'x', sources: ['a'] }] }], timeline: [], off: [], seedQuestions: [
    { question: 'Option chain ક્યાં જોવી?', answer: 'Option Chains 210', sources: ['public/js/rail.js:113', 'task:Claude-Dhan-News', 'route:/api/health'] }] } };
  const r = g.ask(l, 'Option chain ક્યાં જોવી?');
  assert.deepEqual(r.sources, [{ file: 'public/js/rail.js', line: 113, heading: 'Option chain ક્યાં જોવી?' },
    { file: 'task:Claude-Dhan-News', line: null, heading: 'Option chain ક્યાં જોવી?' }, { file: 'route:/api/health', line: null, heading: 'Option chain ક્યાં જોવી?' }]);
});
