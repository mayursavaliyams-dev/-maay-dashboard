#!/usr/bin/env node
'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   secret-scan — finds secret VALUES in git-tracked content. Never prints a value.

   A finding is { where, line, kind, key, length, fingerprint } — the value itself
   never leaves this process; `fingerprint` is the first 8 hex of its sha256 so two
   findings can be compared without showing either.

   Modes:
     node tools/secret-scan.js --tree              tracked files of the working tree (index paths)
     node tools/secret-scan.js --history           every commit's added lines, all refs
     node tools/secret-scan.js --range A..B        added lines in commits A..B (pre-push hook)
     add --json for machine output. Exit code 1 when anything is found.

   What counts as a secret:
     1. KEY=VALUE / "KEY": "VALUE" where KEY looks secret (TOKEN, SECRET, PASSWORD, PASSWD,
        API_KEY, APIKEY, PRIVATE_KEY, PIN, TOTP, OTP_SEED, CLIENT_SECRET, ACCESS_KEY, BEARER,
        WEBHOOK, CREDENTIAL, AUTH) and VALUE is non-empty and not a placeholder.
     2. Known token shapes anywhere: JWT (eyJ…·…·…), GitHub (ghp_/gho_/ghs_/github_pat_),
        OpenAI/Anthropic (sk-…), AWS (AKIA…), Slack (xox…-), PEM private-key headers.
   Placeholders that are fine: empty, <…>, your_…, xxx…, ***, changeme, example, dummy,
   placeholder, ${…}, process.env…, true/false/numbers-only.
   ═══════════════════════════════════════════════════════════════════════════ */
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '..');
const SECRET_KEY = /(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|(^|_)PIN($|_)|TOTP|OTP_?SEED|CLIENT_?SECRET|ACCESS_?KEY|BEARER|WEBHOOK|CREDENTIAL|(^|_)AUTH($|_))/i;
const ASSIGN = /^\s*(?:export\s+)?["']?([A-Za-z_][A-Za-z0-9_.-]*)["']?\s*[:=]\s*(.*?)\s*,?\s*$/;
const SHAPES = [
  ['jwt', /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g],
  ['github-token', /\b(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/g],
  ['sk-key', /\bsk-(?:ant-|proj-)?(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{24,}\b/g],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/g],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g],
];
const SKIP_PATH = /(^|\/)(node_modules|backups|deprecated|vendor)\/|\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|7z|xlsx?|parquet|woff2?|ttf|exe|dll)$/i;

const fp = (v) => crypto.createHash('sha256').update(String(v)).digest('hex').slice(0, 8);

function isPlaceholder(raw) {
  let v = String(raw).trim().replace(/^["'`]|["'`]$/g, '').trim();
  v = v.replace(/\s+#.*$/, '').trim();                      // trailing comment
  if (!v) return true;
  if (/^(<.*>|\$\{.*\}|\*+|x{3,}|X{3,}|\.\.\.|null|undefined|none|true|false|-?\d+(\.\d+)?)$/i.test(v)) return true;
  if (/^(your[_-]|changeme|change[_-]me|example|dummy|placeholder|replace|todo|set[_-]me|<)/i.test(v)) return true;
  if (/process\.env|require\(|=>|\bfunction\b/.test(v)) return true;  // code, not a value
  if (/^[\w.]+\(/.test(v)) return true;                    // a call
  if (/\s/.test(v)) return true;                           // prose / a sentence: keys and tokens have no spaces
  if (/^\//.test(v)) return true;                          // a route or path
  if (/^[A-Z][A-Z0-9_]{2,}$/.test(v)) return true;         // the NAME of an env var, not its value
  if (/\$\{/.test(v)) return true;                         // a template built at runtime
  return false;
}

/** scan one text blob → findings (values never kept) */
const ENV_LIKE = /(^|[\/:])\.env[^\/]*$|\.(ini|cfg|conf|properties|ya?ml|toml)$/i;
/* in code and JSON only a QUOTED literal can be a stored secret (`token: req.body.token` is code) */
const quoted = (raw) => /^\s*(["'`]).*\1\s*,?\s*$/.test(String(raw));
function scanText(text, where) {
  const out = [];
  const envLike = ENV_LIKE.test(String(where).split(':').pop());
  const lines = String(text).split(/\r?\n/);
  lines.forEach((line, i) => {
    const m = line.match(ASSIGN);
    if (m && SECRET_KEY.test(m[1]) && !isPlaceholder(m[2]) && (envLike || quoted(m[2]))) {
      const val = m[2].trim().replace(/^["'`]|["'`],?$/g, '');
      out.push({ where, line: i + 1, kind: 'secret-assignment', key: m[1], length: val.length, fingerprint: fp(val) });
    }
    for (const [kind, re] of SHAPES) {
      re.lastIndex = 0; let s;
      while ((s = re.exec(line))) out.push({ where, line: i + 1, kind, key: null, length: s[0].length, fingerprint: fp(s[0]) });
    }
  });
  return out;
}

const git = (args, opts = {}) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 30, ...opts });

function scanTree() {
  const files = git(['ls-files', '-z']).split('\0').filter((f) => f && !SKIP_PATH.test(f));
  const out = [];
  for (const f of files) {
    let text; try { text = fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { continue; }
    if (text.length > 5e6) continue;                         // data dumps: too big to be a config
    out.push(...scanText(text, f));
  }
  return out;
}

/** a line-by-line diff reader: added lines → findings tagged with commit + file */
function scanPatchLines() {
  const out = [];
  let commit = null, file = null;
  return {
    out,
    push(line) {
      if (line.startsWith('commit ')) { commit = line.slice(7, 15); return; }
      if (line.startsWith('+++ ')) { file = line.slice(4).replace(/^b\//, ''); return; }
      if (!line.startsWith('+') || line.startsWith('+++') || !file || SKIP_PATH.test(file) || line.length > 20000) return;
      for (const f of scanText(line.slice(1), `${commit}:${file}`)) out.push({ ...f, line: null, commit, file });
    },
  };
}
function scanPatch(patch) { const r = scanPatchLines(); for (const line of String(patch).split('\n')) r.push(line); return r.out; }

/* history can be gigabytes (data files were committed): stream git's output, never hold it whole */
function streamLog(args) {
  return new Promise((resolve, reject) => {
    const { spawn } = require('child_process');
    const rl = require('readline');
    const r = scanPatchLines();
    const p = spawn('git', ['log', '-p', '--no-color', '--format=commit %H', ...args], { cwd: ROOT });
    rl.createInterface({ input: p.stdout, crlfDelay: Infinity }).on('line', (l) => r.push(l));
    let err = ''; p.stderr.on('data', (d) => { err += d; });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(r.out) : reject(new Error(`git log exited ${code}: ${err.slice(0, 300)}`))));
  });
}
/* the pre-push hook passes a NEW branch as one string "<sha> --not --remotes": split it into git arguments
   (before 28-11 git got it as one revision and failed with "ambiguous argument", blocking every new-branch push) */
function scanRange(range) { return streamLog(String(range).trim().split(/\s+/).filter(Boolean)); }
function scanHistory() { return streamLog(['--all']); }

/* tools/secret-scan-allow.json: synthetic test values, pinned by file + fingerprint (a changed value re-flags) */
const ALLOW_FILE = path.join(__dirname, 'secret-scan-allow.json');
function loadAllow() {
  try { const j = JSON.parse(fs.readFileSync(ALLOW_FILE, 'utf8')); return Array.isArray(j.allow) ? j.allow : []; }
  catch (e) { if (e.code !== 'ENOENT') console.error('secret-scan: allow list unreadable — nothing is allowed:', e.message); return []; }
}
function applyAllow(found, allow = loadAllow()) {
  const ok = new Set(allow.map((x) => `${x.file}|${x.fingerprint}`));
  const fileOf = (f) => f.file || String(f.where).split(':').slice(-1)[0];
  return found.filter((f) => !ok.has(`${fileOf(f)}|${f.fingerprint}`));
}

async function main() {
  const a = process.argv.slice(2);
  const json = a.includes('--json');
  let mode = 'tree', found;
  if (a.includes('--history')) { mode = 'history'; found = await scanHistory(); }
  else if (a.includes('--range')) { mode = 'range ' + a[a.indexOf('--range') + 1]; found = await scanRange(a[a.indexOf('--range') + 1]); }
  else found = scanTree();
  if (!a.includes('--no-allow')) found = applyAllow(found);
  if (json) process.stdout.write(JSON.stringify({ mode, count: found.length, findings: found }, null, 2) + '\n');
  else {
    console.log(`secret-scan (${mode}): ${found.length} finding(s) — values are never shown`);
    for (const f of found) console.log(`  ${f.where}${f.line ? ':' + f.line : ''}  ${f.kind}${f.key ? ' ' + f.key : ''}  len ${f.length}  fp ${f.fingerprint}`);
  }
  process.exit(found.length ? 1 : 0);
}

module.exports = { scanText, scanPatch, scanPatchLines, isPlaceholder, applyAllow, SECRET_KEY };
if (require.main === module) main().catch((e) => { console.error('secret-scan failed:', e.message); process.exit(2); });
