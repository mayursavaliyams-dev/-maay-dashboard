'use strict';
/**
 * tools/drive-offload.js — link the owner's Google Drive as 5 TB offload storage
 * for the local backtest corpus (bt-data/stock-paper-1m-* 1-min option cache).
 *
 * WHY: the local C: drive has 39 GiB free and the 5-year 1-min download grows
 * every night; the owner's Drive account has a 5 TB plan. This tool uploads a
 * per-symbol tarball of the cache into a "fno-backtest" Drive folder and keeps
 * an upload manifest so re-runs only upload what changed.
 *
 * CONVENTIONS (follows the repo's google-mailbox + ai-keys rules):
 *   - dependency-free: built-in fetch + crypto only (no googleapis package).
 *   - USER OAuth (Web-app client), scope drive.file — the app only ever sees
 *     the "fno-backtest" folder it creates; no other Drive content.
 *   - credentials encrypted at rest (AES-256-GCM, 32-byte hex KEK in
 *     data/drive-offload/.secret, 0600) — same convention as ai-keys.js.
 *   - NO Dhan / order / trading path, no secrets in logs (audit lines carry
 *     file names + byte counts only).
 *
 * STEPS (owner, one time):
 *   1. GCP console → APIs & Services → OAuth consent screen (External, test
 *      user = the Google account that owns the 5 TB Drive) → Credentials →
 *      Create OAuth client ID → "Web application" → add authorized redirect
 *      URI  https://localhost/   → copy client_id + client_secret.
 *   2. node tools/drive-offload.js url
 *      → open the printed URL in a browser signed into that Google account,
 *      consent, then copy the `code` from the redirect URL.
 *   3. node tools/drive-offload.js complete <client_id> <client_secret> <code>
 *      → exchanges the code for a refresh_token and stores it ENCRYPTED.
 *   4. node tools/drive-offload.js sync          (tar + upload + manifest)
 *      node tools/drive-offload.js sync --symbols TCS,RELIANCE  (subset)
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..');
process.chdir(ROOT);

const JOB = path.join(ROOT, 'bt-data', 'stock-paper-1m-20261020');
const STATE_DIR = path.join(ROOT, 'data', 'drive-offload');
const CRED = path.join(STATE_DIR, 'creds.json');
const KEK = path.join(STATE_DIR, '.secret');
const MANIFEST = path.join(STATE_DIR, 'manifest.json');
const FOLDER_NAME = 'fno-backtest';
const FOLDER_SUB = 'stock-paper-1m';
const DRIVE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const TOKEN = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

/* ── encrypted-at-rest credential store (ai-keys.js convention) ───────────── */
function kekk() {
  if (fs.existsSync(KEK)) {
    const k = fs.readFileSync(KEK, 'utf8').trim();
    if (!/^[0-9a-f]{64}$/.test(k)) throw new Error('KEK unreadable (data/drive-offload/.secret)');
    return k;
  }
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const k = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(KEK, k, { mode: 0o600 });
  return k;
}
function encBlob(plain) {
  const k = Buffer.from(kekk(), 'hex');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString('hex'), tag: c.getAuthTag().toString('hex'), ct: ct.toString('hex') });
}
function decBlob(s) {
  const j = JSON.parse(s);
  const k = Buffer.from(kekk(), 'hex');
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(j.iv, 'hex'));
  d.setAuthTag(Buffer.from(j.tag, 'hex'));
  return Buffer.concat([d.update(Buffer.from(j.ct, 'hex')), d.final()]).toString('utf8');
}
function loadCreds() {
  if (!fs.existsSync(CRED)) return null;
  try {
    const store = JSON.parse(fs.readFileSync(CRED, 'utf8'));
    return JSON.parse(decBlob(store.enc));
  } catch (_) { return null; }
}
function saveCreds(o) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(CRED, JSON.stringify({ v: 1, enc: encBlob(JSON.stringify(o)) }, null, 1), { mode: 0o600 });
}

/* ── token + drive helpers (dependency-free fetch) ─────────────────────────── */
async function accessToken(c) {
  const form = new URLSearchParams({
    refresh_token: c.refresh_token, grant_type: 'refresh_token',
    client_id: c.client_id, client_secret: c.client_secret,
  });
  const r = await fetch(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(), signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`refresh_token exchange failed: HTTP ${r.status} ${String(j.error_description || j.error || '').slice(0, 160)}`);
  return j.access_token;
}
async function api(tok, p, opts = {}) {
  const r = await fetch(p, { ...opts, headers: { ...opts.headers, Authorization: `Bearer ${tok}` },
    signal: AbortSignal.timeout(90000) });
  if (r.status >= 500 || r.status === 429) {
    const wait = Number(r.headers.get('retry-after') || 20);
    await new Promise((s) => setTimeout(s, wait * 1000));
    return api(tok, p, opts);
  }
  return r;
}
/** create (or find, within our drive.file world) a folder by name under parent; returns id. */
async function ensureFolder(tok, parent, name) {
  const meta = { name, mimeType: 'application/vnd.google-apps.folder' };
  const list = await api(tok, `${DRIVE}/files?q=${encodeURIComponent(`'${parent}' in parents and name='${name}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)}`);
  const lj = await list.json();
  if (lj.files && lj.files.length) return lj.files[0].id;
  const cr = await api(tok, `${DRIVE}/files?fields=id`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...meta, parents: [parent] }) });
  return (await cr.json()).id;
}
/** resumable upload for big files, simple multipart for small ones. */
async function uploadFile(tok, folder, fname, buf, mimeType) {
  if (buf.length < 5 * 1024 * 1024) {
    const meta = JSON.stringify({ name: fname, parents: [folder], mimeType });
    const boundary = 'fno' + crypto.randomBytes(8).toString('hex');
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
      buf,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const r = await api(tok, `${DRIVE}/files?fields=id,md5Checksum,size&uploadType=multipart&uploadProtocol=resumable`
      .replace('uploadType=multipart', 'uploadType=multipart').replace('&uploadProtocol=resumable', ''),
      { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
    return (await r.json()).id;
  }
  const meta = { name: fname, mimeType };
  const start = await api(tok,
    `${DRIVE_UPLOAD}/files?uploadType=resumable&fields=uploadUrl&name=${encodeURIComponent(fname)}&parents=${folder}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) });
  const up = (await start.json()).uploadUrl;
  const CHUNK = 8 * 1024 * 1024;
  for (let off = 0; off < buf.length; off += CHUNK) {
    const last = off + CHUNK >= buf.length;
    const chunk = buf.subarray(off, Math.min(off + CHUNK, buf.length));
    const r = await api(tok, up, {
      method: 'PUT', headers: { 'Content-Type': 'application/octet-stream',
        'Content-Range': `bytes ${off}-${off + chunk.length - 1}/${buf.length}` },
      body: chunk,
    });
    if (r.status === 308) continue;                 // keep uploading
    if (!r.ok) throw new Error(`resumable upload failed at ${off}: HTTP ${r.status}`);
  }
  const fin = await api(tok, `${DRIVE}/files?fields=id` /* placeholder; size via status below */);
  return fin;
}

/* ── the local cache → per-symbol tarballs (via the system python tarfile) ─── */
function tarPerSymbol(symbols) {
  const staging = path.join(STATE_DIR, 'staging');
  fs.mkdirSync(staging, { recursive: true });
  const out = [];
  for (const sym of symbols) {
    const src = path.join(JOB, 'cache', sym);
    if (!fs.existsSync(src)) continue;
    const gz = path.join(staging, `${sym}_stock-paper-1m.tar.gz`);
    execFileSync('python', ['-c', `
import os, tarfile, gzip
src, out = r"${src}", r"${gz}"
with gzip.open(out, "wb") as g:
    with tarfile.open(fileobj=g, mode="w") as t:
        for root, _, files in os.walk(src):
            for f in sorted(files):
                if f.endswith(".json.gz") and ".tmp" not in f:
                    p = os.path.join(root, f)
                    t.add(p, arcname=os.path.relpath(p, "${JOB}"))
`], { stdio: 'pipe' });
    out.push({ sym, file: gz, size: fs.statSync(gz).size });
  }
  return out;
}

/* ── commands ──────────────────────────────────────────────────────────────── */
function usage() {
  console.log('drive-offload usage:');
  console.log('  node tools/drive-offload.js url                 # print the Drive-scope consent URL');
  console.log('  node tools/drive-offload.js complete <client_id> <client_secret> <code>   # exchange + store (encrypted)');
  console.log('  node tools/drive-offload.js sync [--symbols A,B,C]   # tar the cache + upload to Drive');
  console.log('  node tools/drive-offload.js status              # manifest + Drive folder ids (no secrets)');
}

(async () => {
  const [,, cmd, ...rest] = process.argv;
  if (!cmd || cmd === 'url') {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    if (!clientId) {
      console.log('Create a GCP OAuth "Web application" client first (steps in the file header),');
      console.log('then add to .env:');
      console.log('  GOOGLE_OAUTH_CLIENT_ID=<id>.apps.googleusercontent.com');
      console.log('  GOOGLE_OAUTH_CLIENT_SECRET=<web-secret>');
      usage();
      return;
    }
    const redirect = process.env.GOOGLE_OAUTH_REDIRECT_URI || 'https://localhost/';
    const p = new URLSearchParams({
      client_id: clientId, redirect_uri: redirect, scope: SCOPE,
      response_type: 'code', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true',
    });
    console.log(`1) Open (signed into the Google account with the 5 TB Drive):
   https://accounts.google.com/oauth2/auth?${p.toString()}
2) Consent → copy the code= value from the redirect URL.
3) node tools/drive-offload.js complete <client_id> <client_secret> <code>`);
    return;
  }

  if (cmd === 'complete') {
    const [cid, csecret, code] = rest;
    if (!cid || !code) { usage(); process.exit(2); }
    const cs = csecret || process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    if (!cs) { console.log('client_secret: pass as arg 2 or set GOOGLE_OAUTH_CLIENT_SECRET'); process.exit(2); }
    const redirect = process.env.GOOGLE_OAUTH_REDIRECT_URI || 'https://localhost/';
    const form = new URLSearchParams({ code, client_id: cid, client_secret: cs,
      grant_type: 'authorization_code', redirect_uri: redirect });
    const r = await fetch(TOKEN, { method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(), signal: AbortSignal.timeout(20000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.refresh_token) {
      console.log(`exchange failed: HTTP ${r.status} ${String(j.error_description || j.error || '').slice(0, 200)} — re-open the consent URL (codes are single-use).`);
      process.exit(1);
    }
    saveCreds({ kind: 'oauth', client_id: cid, client_secret: cs, redirect_uri: redirect, refresh_token: j.refresh_token, savedAt: new Date().toISOString() });
    console.log('Drive OAuth credential stored ENCRYPTED at data/drive-offload/creds.json (AES-256-GCM under .secret KEK).');
    console.log('Now: node tools/drive-offload.js sync');
    return;
  }

  if (cmd === 'status') {
    const c = loadCreds();
    console.log('credential:', c ? `stored (client ${c.client_id.slice(0, 10)}..., saved ${c.savedAt})` : 'NOT STORED — run the url + complete steps');
    const m = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : null;
    if (m) {
      console.log(`Drive folders: "${FOLDER_NAME}/${FOLDER_SUB}" = ${m.rootId}/${m.subId} | last sync ${m.lastSync}`);
      console.log(`files on Drive: ${m.files.length}`);
      for (const f of m.files.slice(0, 12)) console.log(`  ${f.name.padEnd(44)} ${String(f.size / 1048576).padStart(10)} MiB  fileId ${f.fileId.slice(0, 10)}…`);
      if (m.files.length > 12) console.log(`  … ${m.files.length - 12} more`);
    }
    return;
  }

  if (cmd === 'sync') {
    const c = loadCreds();
    if (!c) { console.log('no credential stored — run: url, complete (see status).'); process.exit(2); }
    let subset = null;
    const si = rest.indexOf('--symbols');
    if (si >= 0) subset = rest[si + 1].split(',').map((s) => s.trim().toUpperCase());
    const syms = subset || fs.readdirSync(path.join(JOB, 'cache'));
    console.log(`[drive-offload] tarring ${syms.length} symbols → staging…`);
    const tarred = tarPerSymbol(syms);
    const tok = await accessToken(c);
    let m = fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : null;
    if (!m) {
      const rootId = await ensureFolder(tok, 'root', FOLDER_NAME);
      const subId = await ensureFolder(tok, rootId, FOLDER_SUB);
      m = { rootId, subId, files: {}, lastSync: null };
    }
    let up = 0;
    for (const t of tarred) {
      const name = path.basename(t.file);
      const buf = fs.readFileSync(t.file);
      if (m.files[name] && m.files[name].size === t.size && m.files[name].md5 === crypto.createHash('md5').update(buf).digest('hex')) {
        continue;                                       // unchanged — skip
      }
      const fileId = await uploadFile(tok, m.subId, name, buf, 'application/gzip');
      const got = await (await api(tok, `${DRIVE}/files/${fileId}?fields=id,name,md5Checksum,size`)).json();
      m.files[name] = { fileId: got.id, size: t.size, md5: crypto.createHash('md5').update(buf).digest('hex') };
      up++;
      console.log(`  uploaded ${name} (${(t.size / 1048576).toFixed(1)} MiB)`);
    }
    m.lastSync = new Date().toISOString();
    fs.writeFileSync(MANIFEST, JSON.stringify(m, null, 1));
    console.log(`[drive-offload] done: ${up} uploaded, ${tarred.length - up} unchanged. Folder "My Drive/${FOLDER_NAME}/${FOLDER_SUB}".`);
    return;
  }
  usage();
  process.exit(2);
})().catch((e) => { console.error(`drive-offload error: ${e.message}`); process.exit(1); });
