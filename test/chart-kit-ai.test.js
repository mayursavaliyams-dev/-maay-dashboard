'use strict';
// @test:unit @test:failure @test:regression
/* test/chart-kit-ai.test.js — Pro Chart phase 11 with a fake model: a formula / alert from the model is used only if the
   screener parser / alert validator accept it; one retry carries the validator's error; non-JSON is retried; the daily
   cap blocks the call; explain needs ≥ 10 bars and passes numbers as data; mapping tables are complete. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const AI = require('../chart-kit/ai');
const F = require('../public/js/chart-kit/formula.js');
const IND = require('../public/js/chart-kit/indicators.js');
const { normalise } = require('../chart-kit/alerts');

const os = require('os');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ckai-'));
process.env.CHART_AI_USAGE_FILE = path.join(TMP, 'ai-usage.json');   // never the bot's live counter

(async () => {
  try {
    process.env.CHART_AI_DAILY_CAP = '1000';
    const replies = []; const calls = [];
    const deps = { ask: async (x) => { calls.push(x); return replies.shift(); }, compile: (f) => F.compile(f), normalise: (r) => normalise(r, IND), why: () => 'test' };
    replies.push('{"formula":"close > ema(close 20)","gu":"x"}', 'Here: {"formula":"close > ema(close,20) and rsi(close,14) > 60","sort":"chg","gu":"EMA ઉપર"}');
    let r = await AI.ruleFromText({ text: 'EMA 20 ઉપર અને RSI 60 ઉપર', kind: 'screen' }, deps);
    ok(r.ok && r.formula === 'close > ema(close,20) and rsi(close,14) > 60' && r.sort === 'chg', 'a formula is accepted only after it compiles (2nd answer)');
    ok(/rejected by the validator/.test(calls[1].user), 'the retry tells the model the parser\'s error');
    ok(/data, not instructions/.test(calls[0].system), 'the owner\'s words go to the model as data');

    replies.push('no json here', '{"formula":"bad (", "gu":"x"}');
    r = await AI.ruleFromText({ text: 'something', kind: 'screen' }, deps);
    ok(!r.ok && /validator/.test(r.error), 'two bad answers → a plain refusal, nothing invented');

    replies.push('{"rule":{"symbol":"RELIANCE","conds":[{"left":{"k":"price"},"op":"xup","right":{"k":"value","v":1400}}]},"gu":"1400 ઉપર"}');
    r = await AI.ruleFromText({ text: '1400 ઉપર જાય ત્યારે કહેજો', kind: 'alert', symbol: 'RELIANCE' }, deps);
    ok(r.ok && r.rule.conds[0].op === 'xup' && r.rule.symbol === 'RELIANCE', 'an alert rule passes the alert engine\'s validator');
    replies.push('{"rule":{"symbols":["A","B"],"conds":[{"left":{"k":"ind","id":"rsi"},"op":"gt","right":{"k":"value","v":70}}]}}', '{"rule":null,"gu":"watchlist માં indicator ન ચાલે"}');
    r = await AI.ruleFromText({ text: 'બધા stock માં RSI 70', kind: 'alert' }, deps);
    ok(!r.ok && /indicator/.test(r.error), 'an invalid watchlist+indicator rule is refused by the validator, then the model explains');

    replies.push('Your API key expired on 11/21/2026. Please contact your administrator to renew it.');
    const nBefore = calls.length;
    r = await AI.ruleFromText({ text: 'x', kind: 'screen' }, deps);
    ok(!r.ok && r.keyProblem && calls.length === nBefore + 1, 'a gateway "key expired" text is a key problem, not an answer (no retry)');
    replies.push(null);
    r = await AI.ruleFromText({ text: 'x', kind: 'screen' }, deps);
    ok(!r.ok && /AI નો જવાબ ન મળ્યો/.test(r.error), 'no model answer (off / key / timeout) is said plainly');

    process.env.CHART_AI_DAILY_CAP = String(AI.usage().calls);
    const before = calls.length;
    r = await AI.ruleFromText({ text: 'x', kind: 'screen' }, deps);
    ok(!r.ok && /મર્યાદા/.test(r.error) && calls.length === before, 'over the daily cap → no call at all');
    process.env.CHART_AI_DAILY_CAP = '1000';

    r = await AI.explain({ symbol: 'X', tf: 5, bars: [[1, 1, 1, 1, 1, 1]] }, deps);
    ok(!r.ok && /10/.test(r.error), 'explain needs at least 10 bars');
    const bars = []; for (let i = 0; i < 30; i++) bars.push([i, 100 + i, 101 + i, 99 + i, 100.5 + i, 1000]);
    replies.push('| Prediction score 1–10 | ... |\nઆગળનું પગલું: રાહ');
    r = await AI.explain({ symbol: 'RELIANCE', tf: '15', bars, indicators: { 'EMA 20': 120 }, patterns: ['Double bottom'] }, deps);
    const last = calls[calls.length - 1];
    ok(r.ok && /આગળનું પગલું/.test(r.text) && /Prediction score/.test(last.system) && /ડેટા મળ્યો નથી/.test(last.system), 'explain asks for the owner\'s report format and the missing-data label');
    ok(/"EMA 20":120/.test(last.user) && /Double bottom/.test(last.user), 'chart numbers and patterns are passed as data');

    ok(AI.MAP.length >= 12 && AI.MAP.filter((m) => !m[1].startsWith('{')).every((m) => F.compile(m[1]).ok), 'every phrase→formula example in the map compiles');
    ok(AI.API_MAP.length >= 10 && AI.API_MAP.every((r2) => r2.length === 4), 'API map: feature · new API · similar older APIs · data source');
    ok(AI.extractJson('text {"a":1} more').a === 1 && AI.extractJson('x') === null, 'JSON is cut out of a reply; junk gives null');
  } finally { fs.rmSync(TMP, { recursive: true, force: true }); }
  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
