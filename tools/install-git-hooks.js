#!/usr/bin/env node
'use strict';
/* Copies tools/git-hooks/* into .git/hooks/ (LF line endings, executable). Re-run after a fresh clone. */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(__dirname, 'git-hooks');
const DST = path.join(ROOT, '.git', 'hooks');
if (!fs.existsSync(DST)) { console.error('install-git-hooks: no .git/hooks here'); process.exit(1); }
for (const name of fs.readdirSync(SRC)) {
  const body = fs.readFileSync(path.join(SRC, name), 'utf8').replace(/\r\n/g, '\n');
  const to = path.join(DST, name);
  fs.writeFileSync(to, body, { mode: 0o755 });
  console.log('installed', path.relative(ROOT, to));
}
