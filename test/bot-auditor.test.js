'use strict';
// @test:unit @test:regression
/* bot-auditor (2026-11-09): log grouping, validation of model items, offsets, fail-closed. No network. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const A = require(path.join(__dirname, '..', 'bot-auditor.js'));

let n = 0;
const ok = (c, m) => { if (!c) { console.error('  ✗ ' + m); process.exit(1); } n++; console.log('  ✓ ' + m); };

// grouping
const g = A.groupErrors([
  '[caught] oi-snap-tick: Dhan /v2/optionchain 429: Too many requests',
  '[caught] oi-snap-tick: Dhan /v2/optionchain 429: Too many requests',
  '[ema-vix-forward] mount failed: fs is not defined',
  '║ Mode: dhan · PAPER · orders refuses · blocked by connector and mode',
  '[hl] untraded leg refused: NIFTY 25000CE carries 1.5 on zero volume',
  'all good line',
]);
ok(g.length === 2 && g[0].count === 2 && /optionchain N/.test(g[0].signature), 'same error with different numbers = one signature, counted');
ok(!g.some((e) => /refuses|untraded/.test(e.signature)), 'by-design safety banners are not counted as faults');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
  const logDir = path.join(root, 'data', 'logs'); fs.mkdirSync(logDir, { recursive: true });
  fs.writeFileSync(path.join(logDir, 'server.log'), [
    'boot ok', '[ema-vix-forward] mount failed: fs is not defined', '[caught] x: Dhan /v2/optionchain 429: Too many requests',
    '[caught] x: Dhan /v2/optionchain 429: Too many requests', ''].join('\n'));
  fs.writeFileSync(path.join(logDir, 'boot-reasons.jsonl'), JSON.stringify({ at: new Date().toISOString(), startedBy: 'start-bot.ps1', lastExitHint: { clean: false } }) + '\n');
  let calls = 0, user = '';
  const ans = { items: [
    { level: 'RED', signature: '[ema-vix-forward] mount failed: fs is not defined', title_gu: 'module ચાલુ નથી થતું', detail_gu: 'x' },
    { level: 'AMBER', signature: A.signatureOf('[caught] x: Dhan /v2/optionchain 429: Too many requests'), title_gu: 'rate limit વધ્યો', detail_gu: 'y' },
    { level: 'RED', signature: 'invented signature not in evidence', title_gu: 'fake', detail_gu: 'z' },
    { level: 'PURPLE', signature: '', title_gu: 'bad level', detail_gu: '' },
    { level: 'GREEN', signature: '', title_gu: 'bot ચાલુ છે', detail_gu: '' },
  ], nextStep_gu: 'ema-vix-forward નો fs import ઠીક કરો' };
  const M = A.create({ root, now: () => Date.now(), getJson: async (p) => (p === '/healthz' ? { status: 'ok', bootId: 1, uptimeSec: 5 } : null),
    aiAvailable: () => ({ reason: null }), ask: async (o) => { calls++; user = o.user; return 'ok ' + JSON.stringify(ans); } });

  const r = await M.run();
  ok(r.status === 'DONE' && calls === 1, 'one AI call per audit');
  ok(!/Too many requests\\n.*Too many requests/.test(user) && /"count":2/.test(user), 'model gets grouped counts, not raw log');
  ok(r.ai.items.length === 3 && r.ai.dropped === 2, 'invented signature and bad level dropped');
  const amber = r.ai.items.find((x) => x.level === 'AMBER');
  ok(amber && amber.count === 2, 'count comes from our tally, not the model');
  ok(r.evidence.boots.count === 1 && r.evidence.health.status === 'ok', 'boots and health collected');

  const r2 = await M.run();
  ok(r2.evidence.errorLinesTotal === 0, 'second audit reads only NEW log lines (offset kept)');
  const day = JSON.parse(fs.readFileSync(path.join(M._outDir, r.day + '.json'), 'utf8'));
  ok(day.runs.length === 2, 'runs of the same day are appended, never overwritten');
  ok(M.latest().report.at === r2.at, 'latest returns the newest run');

  // AI off → evidence still saved
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-'));
  fs.mkdirSync(path.join(root2, 'data', 'logs'), { recursive: true });
  fs.writeFileSync(path.join(root2, 'data', 'logs', 'server.log'), '[x] failed hard\n');
  const N = A.create({ root: root2, aiAvailable: () => ({ reason: 'off' }), ask: async () => { throw new Error('must not call'); } });
  const rn = await N.run();
  ok(rn.status === 'AI_UNAVAILABLE' && rn.evidence.errors.length === 1, 'AI off → no call, evidence still recorded');
  const G = A.create({ root: root2, aiAvailable: () => ({ reason: null }), ask: async () => null });
  ok((await G.run()).status === 'AI_NO_ANSWER', 'gateway down → AI_NO_ANSWER, no crash');

  const src = fs.readFileSync(path.join(__dirname, '..', 'bot-auditor.js'), 'utf8');
  ok(!/placeOrder|unlinkSync|rmSync|child_process|Stop-Process/.test(src), 'auditor cannot order, delete or restart');
  ok(A.isGujarati({ items: [{ title_gu: 'IV snapshot માં ભૂલ', detail_gu: '4 નિષ્ફળ' }], nextStep_gu: 'restart કરો' })
    && !A.isGujarati({ items: [{ title_gu: 'IV snapshot failed', detail_gu: '4 failed' }] }), 'Gujarati-script check: all-English answer rejected');
  console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
