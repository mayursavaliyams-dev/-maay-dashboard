'use strict';
// Read-only build identity for /api/health (git HEAD + dirty flag). Computed once, cached.
const { execFileSync } = require('child_process');
let cache = null;
function readBuild(cwd = __dirname, run = execFileSync) {
  if (cache && cwd === __dirname) return cache;
  let out;
  try {
    const opt = { cwd, timeout: 3000, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] };
    const head = String(run('git', ['rev-parse', '--short', 'HEAD'], opt)).trim();
    const st = String(run('git', ['status', '--porcelain', '--untracked-files=no'], opt));
    out = { gitHead: head || null, dirty: st.trim().length > 0, dirtyFiles: st.split('\n').filter(Boolean).length, measuredAt: new Date().toISOString() };
  } catch (_) {
    out = { gitHead: null, dirty: null, dirtyFiles: null, measuredAt: new Date().toISOString() };
  }
  if (cwd === __dirname) cache = out;
  return out;
}
module.exports = { readBuild };
