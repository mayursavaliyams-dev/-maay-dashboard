'use strict';
/**
 * reels — short-video SCRIPTS from stored data (docs/225-REEL-SCRIPTS.md).
 * Fixture sources in a temp dir; the docs are read (read-only) from the repo because the honest facts quote them.
 * Nothing under data/ is written. A read-only smoke check runs on the real stored files when they exist.
 * Categories: @test:unit @test:integration @test:regression @test:failure @test:security
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'reels.js'));
const { StockHL } = require(path.join(ROOT, 'stock-hl.js'));
const { mount } = require(path.join(ROOT, 'reels.mount.js'));

let pass = 0;
const ok = (c, m) => { assert.ok(c, m); console.log('  ✓ ' + m); pass++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); console.log('  ✓ ' + m); pass++; };

console.log('reels');

/* ── fixtures ────────────────────────────────────────────────────────────────────────────────────── */
const DAY = '2026-10-09';                 // a Friday
const HOLIDAY = '2026-10-12';             // Monday made a holiday here → the next session is 2026-10-13
const NEXT = '2026-10-13';
const IST = 5.5 * 3600e3;
const T = (m) => Date.parse(DAY + 'T00:00:00Z') - IST + m * 60e3 + 5e3;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'reels-test-'));
const P = (...a) => path.join(TMP, ...a);
for (const d of ['min', 'news', 'oi', 'research', 'docs-empty']) fs.mkdirSync(P(d));
const HOL = P('hol.json');
fs.writeFileSync(HOL, JSON.stringify({ holidays: [{ date: HOLIDAY, name: 'test holiday' }] }));

/* Blast Watch minute recording: AAA (CE low→high 4→12 = 3×, PE high→low 7→3) and 360ONE (a symbol with digits) */
const K = ['S:AAA', 'AAA|CE|100|2026-10-27', 'AAA|PE|100|2026-10-27', 'S:360ONE', '360ONE|CE|1040|2026-10-27', '360ONE|PE|1040|2026-10-27'];
const row = (m, vals) => ({ m, t: T(m), p: vals.map((x) => x[0]), v: vals.map((x) => x[1]), oi: vals.map(() => null) });
const gz = (lines) => zlib.gzipSync(lines.map((x) => JSON.stringify(x)).join('\n') + '\n');
fs.writeFileSync(P('min', DAY + '.jsonl.gz'), gz([
  { keys: K, o: [100, null, null, 1040, null, null], at: T(555) },
  row(556, [[100, 1000], [5, 10], [6, 10], [1040, 100], [20, 5], [18, 5]]),
  row(557, [[99, 1100], [4, 20], [7, 20], [1035, 150], [19, 6], [20, 6]]),
  row(558, [[103, 1200], [9, 30], [4, 30], [1045, 200], [22, 7], [17, 7]]),
  row(559, [[104, 1300], [12, 40], [3, 40], [1048, 250], [24, 8], [16, 8]]),
]));

/* daily news report dated the next morning, its window covering the session; rows carry a CALL side that must never be said */
fs.writeFileSync(P('news', '2026-10-10.json'), JSON.stringify({
  day: '2026-10-10', window: { from: '2026-10-09T00:10:00.000Z', to: '2026-10-10T00:10:00.000Z' }, counts: { stocks: 3, call: 1, put: 0, wait: 2 },
  rows: [
    { symbol: 'AAA', score: 7, side: 'CALL', count: 5, first: { at: '06:10', source: 'NSE Reg-30 filings', stage: 'ORIGIN' } },
    { symbol: 'BBB', score: 4, side: 'WAIT', count: 2, first: { at: '07:49', source: 'Sure Shot Tips Daily', stage: 'MEDIA' } },
    { symbol: '360ONE', score: 4, side: 'WAIT', count: 1, first: { at: '08:01', source: 'NSE corporate actions (RSS)', stage: 'ORIGIN' } },
  ],
}));
fs.writeFileSync(P('news', '2026-10-12-live.json'), '{"ignored":true}');

/* oi-panel end-of-day (NSE F&O bhavcopy): near-month future close vs previous close */
const EOD = { day: DAY, at: '2026-10-09T13:53:52.132Z', rows: [
  { symbol: 'AAA', price: 104.5, priceChg: 2.5, side: 'CALL' },
  { symbol: '360ONE', price: 1034, priceChg: -0.34, side: 'WAIT' },
  { symbol: 'BBB', price: 50, priceChg: 0, side: 'WAIT' },
  { symbol: 'CCC', price: 10.2, priceChg: 1.1, side: 'PUT' },
  { symbol: 'DDD', price: 77, priceChg: -2.05, side: 'PUT' },
] };
fs.writeFileSync(P('oi', `eod-${DAY}.json`), JSON.stringify(EOD));
/* T34 bar-race history: 2026-10-05 / 07 / 08 stored; 2026-10-06 has NO file (→ a null frame); AAA absent on 10-07,
   CCC has a null priceChg on 10-08 (→ null, never 0); a non-session Saturday file 10-03 must never be a frame */
fs.writeFileSync(P('oi', 'eod-2026-10-05.json'), JSON.stringify({ day: '2026-10-05', at: 'x', rows: [
  { symbol: 'AAA', priceChg: 1.25 }, { symbol: 'CCC', priceChg: -0.5 }, { symbol: 'DDD', priceChg: 3.1 }, { symbol: '360ONE', priceChg: 0 }] }));
fs.writeFileSync(P('oi', 'eod-2026-10-07.json'), JSON.stringify({ day: '2026-10-07', at: 'x', rows: [
  { symbol: 'CCC', priceChg: 2.75 }, { symbol: 'DDD', priceChg: -4.4 }, { symbol: '360ONE', priceChg: 0.9 }] }));
fs.writeFileSync(P('oi', 'eod-2026-10-08.json'), JSON.stringify({ day: '2026-10-08', at: 'x', rows: [
  { symbol: 'AAA', priceChg: -1.5 }, { symbol: 'CCC', priceChg: null }, { symbol: 'DDD', priceChg: 0.33 }, { symbol: '360ONE', priceChg: -2.2 }] }));
fs.writeFileSync(P('oi', 'eod-2026-10-03.json'), JSON.stringify({ day: '2026-10-03', at: 'x', rows: [{ symbol: 'AAA', priceChg: 99 }] }));

/* NSE board meetings: AAA + 360ONE results on NEXT (360ONE twice — a change notice), ZZZ not F&O, a non-results meeting */
const BOARD = [
  { sym: '360ONE', meetingDate: '2026-10-07', isResults: true },
  { sym: 'AAA', meetingDate: NEXT, isResults: true },
  { sym: '360ONE', meetingDate: NEXT, isResults: true, changeNotice: false },
  { sym: '360ONE', meetingDate: NEXT, isResults: true, changeNotice: true },
  { sym: 'ZZZ', meetingDate: NEXT, isResults: true },
  { sym: 'BBB', meetingDate: NEXT, isResults: false, purpose: 'Fund raising' },
];
fs.writeFileSync(P('board.json'), JSON.stringify(BOARD));
fs.writeFileSync(P('universe.json'), JSON.stringify({ stocks: [
  { s: 'AAA', e: 'NSE', f: 1 }, { s: '360ONE', e: 'NSE', f: 1 }, { s: 'BBB', e: 'NSE', f: 1 }, { s: 'ZZZ', e: 'NSE', f: 0 }, { s: 'AAA', e: 'BSE', f: 0 },
] }));
fs.writeFileSync(P('research', 'big-multiplier.json'), JSON.stringify({
  sessions: 554, entries: 5639583, range: ['2024-07-08', '2026-10-01'], rules: { plus400: 'HIGH from the entry to expiry ≥ 5 × entry' },
  all: { hit5xSure: 6.655, oneIn5x: 15, zeroAtExpiry: 64.447, ev5: -22.3 },
}));

const depsOf = (over = {}) => ({
  newsDir: P('news'), oiPanelDir: P('oi'), bigMultFile: P('research', 'big-multiplier.json'), universeFile: P('universe.json'),
  boardFile: P('board.json'), holidayFile: HOL, hlDeps: { minDir: P('min'), holidayFile: HOL },
  now: () => Date.parse('2026-10-09T16:00:00Z'), ...over,
});
const R = new M.Reels(depsOf());

/* ── the independent verifier ───────────────────────────────────────────────────────────────────── */
function loadSrc(src, minDir) {
  if (src.startsWith('api:/api/stock-hl')) {
    const day = /day=(\d{4}-\d{2}-\d{2})/.exec(src)[1];
    return new StockHL({ minDir, holidayFile: HOL }).build(day, { view: 'stocks' });
  }
  const abs = path.isAbsolute(src) ? src : path.join(ROOT, src);
  const txt = fs.readFileSync(abs, 'utf8');
  return src.endsWith('.md') ? txt : JSON.parse(txt);
}
function nextSessionIndep(day, hol) {
  const d = new Date(day + 'T00:00:00Z');
  do d.setUTCDate(d.getUTCDate() + 1); while ([0, 6].includes(d.getUTCDay()) || hol.includes(d.toISOString().slice(0, 10)));
  return d.toISOString().slice(0, 10);
}
const allTokens = (f) => (f.quote !== undefined ? M.numTokens(f.quote) : M.numTokens(typeof f.value === 'object' ? JSON.stringify(f.value) : f.value));
const BANNED_PROBE = /\b(buy now|sell now|target|guaranteed?|multibagger|sure[- ]?shot|jackpot|tips?)\b/i;
/** T34: every bar-race value is a dataRef field that re-resolves from its frame's file; every null is a real gap. */
let visualValues = 0;
function verifyVisual(s, label, fields, cache, minDir) {
  const v = s.visual, L = `${label}/${s.id}/visual`;
  assert.ok(v.kind === 'barRace' && v.unit === '%' && typeof v.title === 'string' && v.title.length > 0 && typeof v.source === 'string', L + ': kind barRace, unit %, title, source');
  assert.ok(M.screen(v.title).length === 0 && !/\b(CALL|PUT|BUY|SELL)\b/.test(v.title), L + ': title has no banned phrase or CALL/PUT');
  assert.ok(Array.isArray(v.frames) && v.frames.length === M.RACE_SESSIONS, L + `: ${M.RACE_SESSIONS} frames`);
  const labels = v.frames.map((f) => f.label);
  assert.deepStrictEqual(labels, [...labels].sort(), L + ': frames in date order');
  assert.ok(labels.every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && ![0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay())), L + ': every frame is a weekday session');
  const syms = v.frames[0].items.map((i) => i.label);
  assert.ok(syms.length > 0 && syms.length <= M.RACE_N, L + ': 1..RACE_N symbols');
  for (const fr of v.frames) {
    assert.deepStrictEqual(fr.items.map((i) => i.label), syms, `${L}/${fr.label}: same symbols in the same order in every frame`);
    let obj = null;
    if (fr.src) { obj = cache.get(fr.src) || loadSrc(fr.src, minDir); cache.set(fr.src, obj); assert.strictEqual(obj.day, fr.label, `${L}/${fr.label}: the frame's file is that session's file`); }
    else assert.ok(fr.stored === false && fr.items.every((i) => i.value === null), `${L}/${fr.label}: no stored file → every value null`);
    for (const it of fr.items) {
      const truth = obj ? M.resolveField(obj, { path: `rows[symbol=${it.label}].priceChg` }) : undefined;
      if (it.value === null) { assert.ok(!(typeof truth === 'number' && Number.isFinite(truth)), `${L}/${fr.label}/${it.label}: null only when the file has no number`); continue; }
      assert.strictEqual(it.value, truth, `${L}/${fr.label}/${it.label}: value = the file's priceChg`);
      const f = fields.find((x) => x.role === 'visual' && x.frame === fr.label && x.src === fr.src && x.path === `rows[symbol=${it.label}].priceChg`);
      assert.ok(f && f.value === it.value, `${L}/${fr.label}/${it.label}: traced in dataRef.fields`);
      visualValues++;
    }
  }
  /* the last frame is the recap day, and its values are the scene's own numbers */
  assert.strictEqual(labels[labels.length - 1], s.dataRef.fields.find((f) => f.role !== 'visual').src.match(/eod-(\d{4}-\d{2}-\d{2})/)[1], L + ': last frame = the recap day');
}
/** Every check a script must pass. Returns the number of numeric tokens verified. */
function verify(r, label, minDir = P('min')) {
  assert.ok(r.ok, label + ': ok — ' + r.error);
  assert.ok(Array.isArray(r.scenes) && r.scenes.length >= 2, label + ': has scenes');
  const last = r.scenes[r.scenes.length - 1];
  assert.strictEqual(last.onScreenText, M.DISCLAIMER, label + ': ends with the disclaimer on screen');
  assert.strictEqual(last.voiceover, M.DISCLAIMER, label + ': ends with the disclaimer spoken');
  assert.ok(r.durationSec <= 60, `${label}: at most 60 s (got ${r.durationSec})`);
  assert.ok(r.durationSec >= 30 || (r.short === true && /too little stored data/.test(r.warning)), `${label}: at least 30 s, or flagged short (got ${r.durationSec})`);
  assert.strictEqual(r.short, r.durationSec < 30, `${label}: short flag matches the length`);
  let t = 0, nums = 0;
  const cache = new Map();
  for (const s of r.scenes) {
    assert.strictEqual(s.t, t, `${label}/${s.id}: t is contiguous`);
    t += s.dur;
    const text = s.onScreenText + ' ' + s.voiceover;
    assert.ok(!BANNED_PROBE.test(text) && M.screen(text).length === 0, `${label}/${s.id}: no banned phrase`);
    assert.ok(!/\b(CALL|PUT|BUY|SELL)\b/.test(text), `${label}/${s.id}: no CALL/PUT/BUY/SELL label reaches the text`);
    const fields = s.dataRef.fields;
    for (const f of fields) {
      assert.ok(!/buzz/i.test(f.src), `${label}/${s.id}: no buzz source`);
      if (f.quote !== undefined) {
        const doc = cache.get(f.src) || loadSrc(f.src, minDir); cache.set(f.src, doc);
        assert.ok(doc.includes(f.quote), `${label}/${s.id}: quote is verbatim in ${f.src}: ${f.quote}`);
      } else if (f.calc === 'nextSession') {
        const hol = JSON.parse(fs.readFileSync(path.isAbsolute(f.src) ? f.src : path.join(ROOT, f.src), 'utf8')).holidays.map((h) => h.date || h);
        assert.strictEqual(f.value, nextSessionIndep(f.from, hol), `${label}/${s.id}: next session recomputed`);
      } else {
        const obj = cache.get(f.src) || loadSrc(f.src, minDir); cache.set(f.src, obj);
        assert.deepStrictEqual(M.resolveField(obj, f), f.value, `${label}/${s.id}: ${f.src} ${f.path} = ${JSON.stringify(f.value)}`);
      }
    }
    const allowed = new Set(fields.flatMap(allTokens));
    for (const n of M.numTokens(text)) {
      assert.ok(allowed.has(n), `${label}/${s.id}: the number ${n} is in a dataRef field — "${text}"`);
      nums++;
    }
    if (s.visual) verifyVisual(s, label, fields, cache, minDir);
    if (s.dataRef.kind === 'probability') {
      const nf = fields.filter((f) => f.role === 'n');
      const textNums = new Set(M.numTokens(text));
      assert.ok(nf.length && nf.some((f) => allTokens(f).some((x) => x >= 30 && textNums.has(x))), `${label}/${s.id}: a probability states its n`);
    }
  }
  assert.strictEqual(t, r.durationSec, label + ': durations add up');
  return nums;
}

/* ── @test:unit ─────────────────────────────────────────────────────────────────────────────────── */
console.log('\nbanned-phrase filter');
for (const s of ['Buy now before it flies', 'target 2500', 'Guaranteed returns', 'a multibagger', 'sure-shot trade', 'Sure Shot', 'jackpot option',
  'free tips', 'risk-free', 'it will go up', 'હમણાં ખરીદો', 'ટાર્ગેટ 500', 'ગેરંટી', 'પાક્કો નફો', 'ચોક્કસ નફો', 'kharido abhi', '100% profit']) {
  ok(M.screen(s).length > 0, `caught: "${s}"`);
}
for (const s of ['TIPSMUSIC closed higher', 'PAKKA results on 2026-10-31', 'the 5,639,583 entries', 'ઓપ્શન ખરીદવાથી સરેરાશ નુકસાન', 'targeted? no: "targeting" is a different word',
  M.DISCLAIMER]) {
  if (s.startsWith('targeted')) { ok(M.screen('targeting a range').length === 0, 'not caught: "targeting a range" (word boundary)'); continue; }
  ok(M.screen(s).length === 0, `not caught: "${s}"`);
}

console.log('\npath resolver and number tokens');
{
  const o = { a: { b: [1, 2] }, rows: [{ s: 'X', v: 3, e: 'NSE' }, { s: 'Y', v: -1, e: 'NSE' }, { s: 'X', v: 9, e: 'BSE' }, { s: 'Z', v: 0 }] };
  eq(M.resolveField(o, { path: 'a.b[1]' }), 2, 'a.b[1] = 2');
  eq(M.resolveField(o, { path: 'rows[s=X,e=BSE].v' }), 9, 'first match on two conditions');
  eq(M.resolveField(o, { path: 'rows[*].v', agg: 'countPos' }), 2, 'countPos ignores 0 and negatives');
  eq(M.resolveField(o, { path: 'rows[*].v', agg: 'countNeg' }), 1, 'countNeg');
  eq(M.resolveField(o, { path: 'rows[?s=X].v', agg: 'count' }), 2, 'filter then count');
  eq(M.resolveField(o, { path: 'rows[*].s', agg: 'countUnique' }), 3, 'countUnique');
  eq(M.resolveField(o, { path: 'rows[s=Q].v' }), undefined, 'no match → undefined (never 0)');
  eq(M.numTokens('5,639,583 and −22.3% at 09:26 on 2026-10-09'), [5639583, 22.3, 9, 26, 2026, 10, 9], 'tokens: commas joined, sign dropped');
  eq(M.nextSession(DAY, new Set([HOLIDAY])), NEXT, 'Friday + Monday holiday → Tuesday');
  eq(M.nextSession('2026-10-07', new Set()), '2026-10-08', 'mid-week → next day');
}

/* ── @test:integration — every type, both languages ─────────────────────────────────────────────── */
console.log('\nevery type × both languages (fixtures)');
const CASES = [
  { type: 'day-recap', day: DAY },
  { type: 'honest-fact', fact: 'buy-at-low' },
  { type: 'honest-fact', fact: 'phase4' },
  { type: 'honest-fact', fact: 'big-multiplier' },
  { type: 'honest-fact', fact: 'results-move' },
  { type: 'stock-spotlight', sym: 'AAA', day: DAY },
  { type: 'stock-spotlight', sym: '360ONE', day: DAY },
  { type: 'results-tomorrow', day: DAY },
];
for (const c of CASES) {
  for (const lang of ['gu', 'en']) {
    const r = R.script({ ...c, lang });
    const n = verify(r, `${c.type}${c.fact ? '/' + c.fact : ''}${c.sym ? '/' + c.sym : ''}/${lang}`);
    ok(r.lang === lang && n > 0, `${c.type}${c.fact ? ' ' + c.fact : ''}${c.sym ? ' ' + c.sym : ''} [${lang}]: ${r.scenes.length} scenes, ${r.durationSec} s, ${n} numbers all traced to their source`);
  }
}
{
  const gu = R.script({ type: 'honest-fact', fact: 'phase4', lang: 'gu' });
  ok(gu.scenes.some((s) => /[઀-૿]/.test(s.voiceover) && s.id !== 'disclaimer'), 'gu: the voiceover is in Gujarati script');
  const en = R.script({ type: 'honest-fact', fact: 'phase4', lang: 'en' });
  ok(en.scenes.filter((s) => s.id !== 'disclaimer').every((s) => !/[઀-૿]/.test(s.voiceover)), 'en: no Gujarati outside the disclaimer');
  const both = R.script({ type: 'day-recap', day: DAY, lang: 'both' });
  verify(both.variants.gu, 'both/gu'); verify(both.variants.en, 'both/en');
  ok(both.ok && both.lang === 'both', 'lang=both returns a gu and an en variant, both verified');
  const def = R.script({ type: 'honest-fact' });
  ok(def.ok && def.lang === 'gu' && def.fact === 'buy-at-low', 'defaults: lang gu, fact buy-at-low');
}

console.log('\ncontent of the day recap');
{
  const r = R.script({ type: 'day-recap', day: DAY, lang: 'en' });
  const by = Object.fromEntries(r.scenes.map((s) => [s.id, s]));
  ok(by.breadth && /2 up · 2 down — of 5 F&O stocks/.test(by.breadth.onScreenText), 'breadth from the end-of-day file: 2 up, 2 down (0 is neither), of 5');
  ok(by['movers-up'] && /AAA \+2\.5%, CCC \+1\.1%/.test(by['movers-up'].voiceover), 'biggest rises in order: AAA +2.5%, CCC +1.1%');
  ok(by['movers-down'] && /DDD -2\.05%, 360ONE -0\.34%/.test(by['movers-down'].voiceover), 'biggest falls in order: DDD, then 360ONE');
  const res = by.results || (r.omitted.find((o) => o.id === 'results') && null);
  ok(!res || (new RegExp(NEXT).test(res.voiceover) && /3 companies/.test(res.voiceover) && /360ONE, AAA/.test(res.voiceover) && !/ZZZ/.test(res.voiceover)),
    'results: next session skips the holiday, 3 unique companies (360ONE counted once, non-results BBB not counted), ZZZ is not F&O so not named');
  const all = r.scenes.map((s) => s.voiceover).join(' ');
  ok(!/Sure Shot/i.test(all), 'a banned-looking news source name never reaches the recap');

  /* T34 bar race */
  const up = by['movers-up'].visual, dn = by['movers-down'].visual;
  eq(up.frames.map((f) => f.label), ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', DAY], 'bar race: the last 5 NSE sessions ending at the recap day (Saturday file 10-03 never a frame)');
  eq(up.frames[0].items.map((i) => i.label), ['AAA', 'CCC'], 'movers-up race: the day\'s risers in order (only 2 rose)');
  eq(dn.frames[0].items.map((i) => i.label), ['DDD', '360ONE'], 'movers-down race: the day\'s fallers in order');
  eq(up.frames.map((f) => f.items.map((i) => i.value)), [[1.25, -0.5], [null, null], [null, 2.75], [-1.5, null], [2.5, 1.1]],
    'values: missing file 10-06 → null, AAA absent on 10-07 → null, CCC null priceChg on 10-08 → null (never 0), recap day = scene numbers');
  eq(dn.frames.map((f) => f.items.map((i) => i.value)), [[3.1, 0], [null, null], [-4.4, 0.9], [0.33, -2.2], [-2.05, -0.34]], 'movers-down values, a stored 0 stays 0');
  ok(up.frames[1].stored === false && up.frames[1].src === null && up.frames[0].stored === true && /eod-2026-10-05\.json$/.test(up.frames[0].src), 'each frame names its file; a session with no file says stored:false');
  ok(up.asOf === EOD.at && up.unit === '%' && /oi-panel/.test(up.source) && /risers on 2026-10-09/.test(up.title), 'asOf = the recap file\'s time, source names oi-panel priceChg, title in English');
  const gu = R.script({ type: 'day-recap', day: DAY, lang: 'gu' }).scenes.find((s) => s.id === 'movers-up').visual;
  ok(/[઀-૿]/.test(gu.title) && JSON.stringify(gu.frames) === JSON.stringify(up.frames), 'gu: Gujarati title, the same frames');
  const big = new M.Reels(depsOf());
  ok(big.barRace(DAY, [{ symbol: 'NOPE' }], 'x', 'x').visual.frames.every((f) => f.items[0].value === null), 'a symbol in no file → null in every frame');
  ok(visualValues > 0, `${visualValues} bar-race values re-resolved from their files so far`);
}

/* ── @test:failure — missing data → omitted, never invented ─────────────────────────────────────── */
console.log('\nmissing data');
{
  const noEod = new M.Reels(depsOf({ oiPanelDir: P('nope') }));
  const r = noEod.script({ type: 'day-recap', day: DAY, lang: 'en' });
  verify(r, 'no-eod');
  ok(!r.scenes.some((s) => ['breadth', 'movers-up', 'movers-down'].includes(s.id)), 'no end-of-day file → no breadth / movers scene');
  ok(['breadth', 'movers-up', 'movers-down'].every((id) => r.omitted.some((o) => o.id === id)), 'and each is listed in omitted[] with a reason');

  const empty = new M.Reels(depsOf({ oiPanelDir: P('nope'), newsDir: P('nope'), hlDeps: { minDir: P('nope'), holidayFile: HOL } }));
  const e = empty.script({ type: 'day-recap', day: DAY });
  ok(!e.ok && /nothing stored/.test(e.error), 'nothing stored for the day → ok:false, no script');
  ok(!R.script({ type: 'stock-spotlight', sym: 'QQQ', day: DAY }).ok, 'unknown symbol → ok:false');
  ok(!new M.Reels(depsOf({ bigMultFile: P('nope.json') })).script({ type: 'honest-fact', fact: 'big-multiplier' }).ok, 'big-multiplier result missing → ok:false');

  const noDocs = new M.Reels(depsOf({ docsRoot: P('docs-empty') }));
  const p4 = noDocs.script({ type: 'honest-fact', fact: 'phase4' });
  ok(!p4.ok && p4.omitted.length >= 4, 'docs missing → every quoted scene omitted, the fact is not produced');
  const dr = noDocs.script({ type: 'day-recap', day: DAY, lang: 'en' });
  verify(dr, 'no-docs day recap');
  ok(!dr.scenes.some((s) => s.id === 'ladder') && dr.omitted.some((o) => o.id === 'ladder' && /quote/.test(o.reason)), 'docs missing → the ladder scene (needs the docs/217 quote) is omitted');

  const noBoard = new M.Reels(depsOf({ boardFile: P('nope.json') }));
  ok(!noBoard.script({ type: 'results-tomorrow', day: DAY }).ok, 'results calendar missing → results-tomorrow ok:false');
  const none = R.script({ type: 'results-tomorrow', day: '2026-10-14', lang: 'en' });
  verify(none, 'results-none');
  ok(/no results board meeting/.test(none.scenes.find((s) => s.id === 'results').voiceover) && !none.scenes.some((s) => s.id === 'lift'),
    'no meeting filed → says so, and the results-lift facts are not added');
  const sp = R.script({ type: 'stock-spotlight', sym: 'BBB', day: DAY, lang: 'en' });
  verify(sp, 'spotlight-BBB');
  ok(sp.omitted.some((o) => o.id === 'news' && /banned phrase/.test(o.reason)), 'a source name with a banned phrase drops that scene (listed), never rewords it');
  ok(sp.short === true && sp.durationSec < 30 && sp.scenes.every((s) => s.dur <= 12), `thin data → flagged short (${sp.durationSec} s), no scene stretched past 12 s`);
  for (const c of CASES) ok(R.script({ ...c, lang: 'en' }).short === false, `${c.type}${c.fact ? ' ' + c.fact : ''}${c.sym ? ' ' + c.sym : ''}: full fixtures are not short`);
}

/* ── @test:security — buzz never a source; a probability without n is dropped ─────────────────── */
console.log('\nguards');
{
  assert.throws(() => R.F({ src: 'data/buzz/2026-10-09.json', obj: {} }, 'x'), /buzz/);
  ok(true, 'a source naming buzz throws (unverified buzz is never a fact)');
  const raw = [
    M.Reels.scene('p', 'probability', [{ src: 'x', path: 'a', value: 20.7 }], { on: '20.7% of days', vo: 'On 20.7% of days it closed at its low.' }, { on: '20.7%', vo: '20.7%' }),
    M.Reels.scene('b', 'context', [], { on: 'Buy now', vo: 'Buy now.' }, { on: 'x', vo: 'x' }),
    R.disclaimerScene(),
  ];
  const out = R.render(raw, 'en');
  ok(out.omitted.some((o) => o.id === 'p' && /sample size/.test(o.reason)), 'probability with no n → scene dropped');
  ok(out.omitted.some((o) => o.id === 'b' && /banned/.test(o.reason)), 'banned phrase → scene dropped');
  ok(out.disclaimerOk && out.scenes.length === 1, 'the disclaimer survives alone');
  ok(!R.script({ type: 'nope' }).ok && !R.script({ type: 'day-recap', day: '9-10-2026' }).ok && !R.script({ type: 'honest-fact', lang: 'hi' }).ok
    && !R.script({ type: 'stock-spotlight', sym: 'a b' }).ok, 'bad type / day / lang / symbol are refused');
}

/* ── @test:integration — the HTTP mount ─────────────────────────────────────────────────────────── */
console.log('\nmount');
{
  const routes = new Map();
  mount({ get: (p, h) => routes.set(p, h) }, { engine: R, ttlMs: 0 });
  ok(routes.has('/api/reels/types') && routes.has('/api/reels/script'), 'GET /api/reels/types and /api/reels/script are mounted');
  const call = (p, query) => { let code = 200, body = null; routes.get(p)({ query }, { status(c) { code = c; return this; }, json(b) { body = b; } }); return { code, body }; };
  const ty = call('/api/reels/types', {});
  ok(ty.body.ok && ty.body.types.length === 4 && ty.body.facts.length === 4 && ty.body.disclaimer === M.DISCLAIMER, 'types: 4 types, 4 facts, the disclaimer');
  const sc = call('/api/reels/script', { type: 'honest-fact', fact: 'results-move', lang: 'en' });
  verify(sc.body, 'mount/results-move');
  ok(sc.code === 200, 'script: 200 with a verified script');
  ok(call('/api/reels/script', { type: 'x' }).code === 400 && call('/api/reels/script', { type: 'day-recap', day: 'bad' }).code === 400, 'bad query → 400');
  const miss = call('/api/reels/script', { type: 'stock-spotlight', sym: 'QQQ', day: DAY });
  ok(miss.code === 200 && miss.body.ok === false, 'missing data → 200 { ok:false } (not an error)');
}

/* ── @test:regression — read-only smoke on the real stored files, when present ─────────────────── */
console.log('\nreal stored data (read-only, skipped when absent)');
{
  const real = new M.Reels({});
  for (const fact of Object.keys(M.FACTS)) {
    const r = real.script({ type: 'honest-fact', fact, lang: 'en' });
    if (!r.ok) { console.log(`  - honest-fact ${fact}: skipped (${r.error})`); continue; }
    const n = verify(r, 'real/' + fact, path.join(ROOT, 'data', 'blast-watch', 'min'));
    ok(true, `real honest-fact ${fact}: ${n} numbers traced to ${[...new Set(r.scenes.flatMap((s) => s.dataRef.sources))].join(', ')}`);
  }
  /* the data-driven types on the real files, with explicit repo paths (env overrides ignored): read only */
  const realMin = path.join(ROOT, 'data', 'blast-watch', 'min');
  const realHol = path.join(ROOT, 'config', 'market-holidays.json');
  const rd = new M.Reels({ newsDir: path.join(ROOT, 'data', 'news-report'), oiPanelDir: path.join(ROOT, 'data', 'oi-panel'),
    universeFile: path.join(ROOT, 'data', 'stock-universe.json'), bigMultFile: path.join(ROOT, 'data', 'research', 'big-multiplier.json'),
    hlDeps: { minDir: realMin, holidayFile: realHol } });
  const realVerify = (r, label) => verify(r, label, realMin);   // nextSession is re-checked against the file the field names
  for (const q of [{ type: 'day-recap' }, { type: 'results-tomorrow', day: rd.eodDays()[0] || '' }]) {
    if (q.day === '') { console.log(`  - ${q.type}: skipped (no end-of-day file)`); continue; }
    const r = rd.script({ ...q, lang: 'en' });
    if (!r.ok) { console.log(`  - ${q.type}: skipped (${r.error})`); continue; }
    const n = realVerify(r, 'real/' + q.type);
    ok(true, `real ${q.type} ${r.day}: ${r.scenes.length} scenes, ${r.durationSec} s, ${n} numbers traced`);
    const top = r.scenes.find((s) => s.id === 'movers-up');
    if (top) ok(true, `real movers-up: "${top.onScreenText}"`);
  }
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} passed`);
