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
ok(F.stepsFrom('squeezeA').map((s) => s.id).join(',') === 'squeezeA,squeezeB,squeezeReport,nomockRun,nomockSqueezeA,nomockSqueezeB', '--from squeezeA → the rest only');
ok(F.STEPS[1].id === 'audit' && F.STEPS[1].cmd[0] === 'backtest-s3/audit-data.js', 'data audit runs right after eta');
{
  const ids = F.STEPS.map((s) => s.id), withEnv = F.STEPS.filter((s) => s.env);
  ok(withEnv.length === 3 && withEnv.every((s) => s.env.S3_DROP_MOCK === '1' && /^nomock/.test(s.id) && s.cmd.join(' ').includes('-nomock')), 'exactly the 3 nomock steps set S3_DROP_MOCK=1 and write *-nomock tags');
  ok(withEnv.every((s) => ids.indexOf(s.id) > ids.indexOf('squeezeReport')), 'sensitivity steps run after every primary step');
}
ok(F.stepsFrom('nope').length === 0, 'unknown --from → nothing');
ok(F.STEPS.every((s) => !/fetch|chain|dhan/i.test(s.cmd[0])), 'no step calls a Dhan fetcher (0 Dhan calls)');
console.log(`final.test: ${n} passed`);
