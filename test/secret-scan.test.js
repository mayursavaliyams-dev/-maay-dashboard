'use strict';
// @test:unit @test:integration
// secret-scan: finds secret VALUES in tracked content and never prints them (tools/secret-scan.js).
// Category: unit + integration (the real tracked tree must be clean of real secrets).
const assert = require('assert');
const path = require('path');
const { execFileSync } = require('child_process');
const S = require('../tools/secret-scan.js');

let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
console.log('secret-scan\n');

const FAKE = 'Zq9' + 'kLm2' + 'Pw7xTt4Rr8Yy1Uu5Ii3Oo6';             // synthetic, split so this file never holds it whole
const env = `# comment\nDHAN_CLIENT_ID=\nDHAN_ACCESS_TOKEN=${FAKE}\nAUTH_SECRET=<your secret>\nAPI_KEY=your_key_here\nX_TOKEN=\nPORT=3000\n`;
const f1 = S.scanText(env, '.env.example');
ok(f1.length === 1 && f1[0].key === 'DHAN_ACCESS_TOKEN' && f1[0].line === 3 && f1[0].length === FAKE.length, 'an env file: only the non-empty, non-placeholder secret is found (key, line, length)');
ok(!JSON.stringify(f1).includes(FAKE) && !JSON.stringify(f1).includes(FAKE.slice(4, 16)), 'a finding never carries the value or a piece of it — only a fingerprint');
ok(/^[0-9a-f]{8}$/.test(f1[0].fingerprint), 'fingerprint = first 8 hex of sha256');

ok(S.scanText("  token: req.body.token,\n  tokenStatus: '/api/health (field: token)',\n  auth: 'login / token refused by the feed',\n  secretEnv: 'REDDIT_CLIENT_SECRET',\n  token: `RA-${x}`,", 'server.js').length === 0,
  'code is not a secret: identifiers, routes, prose, env-var NAMES and templates are ignored');
ok(S.scanText(`  apiKey: '${FAKE}',`, 'lib.js').length === 1, 'a quoted literal secret in code IS found');
/* fixtures are assembled at run time so this file never holds a whole token shape (the tree scan reads this file too) */
const JWT = ['eyJhbG' + 'ciOiJIUzI1NiJ9', 'eyJzdWIi' + 'OiIxMjM0NTY3ODkwIn0', 'c2lnbm' + 'F0dXJlLXZhbHVl'].join('.');
const PEM = '-----BEGIN ' + 'RSA PRIVATE KEY' + '-----';
ok(S.scanText(`const t = "${JWT}";`, 'x.js').some((f) => f.kind === 'jwt'), 'a JWT shape anywhere is found');
ok(S.scanText(PEM, 'k.pem').some((f) => f.kind === 'private-key'), 'a PEM private-key header is found');
ok(S.scanText('https://example.com/sk-international-export-limited-company', 'a.csv').length === 0, 'an "sk-" slug without digits/capitals is not a key');

const patch = ['commit 1234567890abcdef', '+++ b/.env.example', `+DHAN_ACCESS_TOKEN=${FAKE}`, '-OLD_TOKEN=whatever', ' CONTEXT_TOKEN=ctx'].join('\n');
const fp = S.scanPatch(patch);
ok(fp.length === 1 && fp[0].commit === '12345678' && fp[0].file === '.env.example', 'a patch: only ADDED lines are scanned, tagged with commit + file');

const allowed = S.applyAllow(f1, [{ file: '.env.example', fingerprint: f1[0].fingerprint }]);
ok(allowed.length === 0, 'the allow list removes a finding by file + fingerprint');
ok(S.applyAllow(f1, [{ file: '.env.example', fingerprint: '00000000' }]).length === 1, '…and a different value (fingerprint) is flagged again');

/* the real repo: the tracked tree must hold no real secret except the known .env.example placeholders the owner is blanking */
let res;
try { res = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, '..', 'tools', 'secret-scan.js'), '--tree', '--json'], { encoding: 'utf8', cwd: path.join(__dirname, '..') })); }
catch (e) { res = JSON.parse(e.stdout); }
const real = res.findings.filter((f) => f.where !== '.env.example');
ok(real.length === 0, `tracked tree: no secret outside .env.example (${real.map((f) => f.where + ' ' + (f.key || f.kind)).join(', ') || 'none'})`);
const ex = res.findings.filter((f) => f.where === '.env.example');
console.log(`  · .env.example still has ${ex.length} non-empty secret-named value(s): ${ex.map((f) => f.key).join(', ') || 'none'} — the pre-push hook blocks until they are blank`);


console.log(`\n${n} passed`);
