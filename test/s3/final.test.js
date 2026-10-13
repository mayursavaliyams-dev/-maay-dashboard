'use strict';
/** test/s3/final.test.js — backtest-s3/final.js sequencer: deadline check and resume step list (pure, offline). */
const assert = require('assert');
const F = require('../../backtest-s3/final.js');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); console.log(`  ✓ ${m}`); };

const at = (hhmm) => Date.parse(`2026-10-14T${hhmm}:00+05:30`);
ok(F.beforeDeadline(at('08:30'), '09:05') === true, 'deadline: 08:30 is before 09:05 IST');
ok(F.beforeDeadline(at('09:05'), '09:05') === false, 'deadline: 09:05 is not before 09:05');
ok(F.beforeDeadline(at('23:59'), null) === true, 'no deadline → always go');
ok(F.stepsFrom(null).length === F.STEPS.length && F.stepsFrom(null)[0].id === 'eta', 'no --from → all steps from eta');
ok(F.stepsFrom('squeezeA').map((s) => s.id).join(',') === 'squeezeA,squeezeB,squeezeReport,nomockRun,nomockSqueezeA,nomockSqueezeB,adjcaRun', '--from squeezeA → the rest only');
ok(F.STEPS[1].id === 'audit' && F.STEPS[1].cmd[0] === 'backtest-s3/audit-data.js', 'data audit runs right after eta');
{
  const a = F.STEPS[1].cmd, c = F.STEPS[2].cmd, out = a[a.indexOf('--out') + 1];
  ok(F.STEPS[2].id === 'corpActions' && c[0] === 'backtest-s3/corp-actions.js' && c[c.indexOf('--in') + 1] === out.replace(/\.md$/, '.json'), 'corp-action check reads the JSON the audit step just wrote');
  ok(F.STEPS[3].id === 'priceBasis' && F.STEPS[3].cmd.join(' ') === 'backtest-s3/price-basis.js --all --every 20', 'price basis of every fetched stock measured before the runs');
  ok(F.STEPS[4].id === 'rebaseCheck' && F.STEPS[4].cmd.join(' ') === 'backtest-s3/rebase-check.js' && F.STEPS[5].id === 'run', 'rebase check of the stock levels runs before the first backtest');
}
{
  const ids = F.STEPS.map((s) => s.id), withEnv = F.STEPS.filter((s) => s.env);
  const mock = withEnv.filter((s) => s.env.S3_DROP_MOCK), adj = withEnv.filter((s) => s.env.S3_ADJUST_CA);
  ok(mock.length === 3 && mock.every((s) => s.env.S3_DROP_MOCK === '1' && /^nomock/.test(s.id) && s.cmd.join(' ').includes('-nomock')), 'exactly the 3 nomock steps set S3_DROP_MOCK=1 and write *-nomock tags');
  ok(adj.length === 1 && adj[0].id === 'adjcaRun' && adj[0].env.S3_ADJUST_CA === '1' && adj[0].cmd.join(' ').includes('-adjca') && withEnv.length === 4, 'one adjca step sets S3_ADJUST_CA=1 and writes an *-adjca tag');
  ok(withEnv.every((s) => ids.indexOf(s.id) > ids.indexOf('squeezeReport')), 'sensitivity steps run after every primary step');
}
ok(F.stepsFrom('nope').length === 0, 'unknown --from → nothing');
ok(F.STEPS.every((s) => !/fetch|chain|dhan/i.test(s.cmd[0])), 'no step calls a Dhan fetcher (0 Dhan calls)');
console.log(`final.test: ${n} passed`);
