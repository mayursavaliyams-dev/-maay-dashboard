'use strict';
// Run by the OWNER (S1's settings deny .env.* edits): node tools\one-time\blank-env-example-2026-10-11.js
// Owner A5 (2026-10-11), one-time: blank the values of exactly three keys in .env.example.
// Never prints, logs or returns a value — only key names, "blanked", and yes/no pattern answers.
const fs = require('fs');
const crypto = require('crypto');
const FILE = 'C:/Users/Admin/Downloads/Expiry-Friday-5x/.env.example';
const KEYS = ['AMIBROKER_API_KEY', 'AUTH_ADMIN_USER', 'AUTH_USERS'];
const PLACEHOLDER_LOGINS = new Set(['admin', 'administrator', 'user', 'test', 'demo', 'changeme', 'change-me', 'example', 'root', 'owner', '[]', '{}', '""', "''"]);
const KNOWN_DEFAULT_AMI = 'antigravity';                        // the repo's documented default bridge key

const BACKUP = 'C:/Users/Admin/Downloads/Expiry-Friday-5x/backups/env-example_2026-10-11.bak';
if (!fs.existsSync(BACKUP)) { fs.mkdirSync(require('path').dirname(BACKUP), { recursive: true }); fs.copyFileSync(FILE, BACKUP); console.log('backup: backups/env-example_2026-10-11.bak'); }
else console.log('backup already exists: backups/env-example_2026-10-11.bak (not overwritten)');
const raw = fs.readFileSync(FILE, 'utf8');
const eol = raw.includes('\r\n') ? '\r\n' : '\n';
const lines = raw.split(/\r?\n/);
const verdict = {};
const out = lines.map((line) => {
  const m = line.match(/^(\s*(?:export\s+)?)([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)(.*)$/);
  if (!m || !KEYS.includes(m[2])) return line;
  const val = m[4].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '');
  if (m[2] === 'AUTH_ADMIN_USER' || m[2] === 'AUTH_USERS') {
    let looksReal;
    if (!val || PLACEHOLDER_LOGINS.has(val.toLowerCase())) looksReal = false;
    else if (m[2] === 'AUTH_USERS') {
      // a JSON list of users: real if any entry carries a non-empty password/hash
      try { const j = JSON.parse(val); looksReal = Array.isArray(j) && j.some((u) => u && (u.pass || u.password || u.hash)); }
      catch (e) { looksReal = true; }                         // unparseable but non-empty: assume real (safe side)
    } else looksReal = true;
    verdict[m[2]] = looksReal ? 'yes' : 'no';
  }
  if (m[2] === 'AMIBROKER_API_KEY') verdict.AMIBROKER_API_KEY_is_repo_default = (val === KNOWN_DEFAULT_AMI) ? 'yes' : 'no';
  verdict['blanked:' + m[2]] = true;
  return m[1] + m[2] + m[3].replace(/\s+$/, '');               // "KEY=" — everything after "=" removed
});
fs.writeFileSync(FILE, out.join(eol));
const blanked = Object.keys(verdict).filter((k) => k.startsWith('blanked:')).map((k) => k.slice(8));
console.log('blanked:', blanked.join(', ') || 'none');
console.log('looks like a real login — AUTH_ADMIN_USER:', verdict.AUTH_ADMIN_USER || 'n/a', '| AUTH_USERS:', verdict.AUTH_USERS || 'n/a');
console.log('AMIBROKER_API_KEY was the repo default key:', verdict.AMIBROKER_API_KEY_is_repo_default || 'n/a');
console.log('lines before/after:', lines.length, out.length);
