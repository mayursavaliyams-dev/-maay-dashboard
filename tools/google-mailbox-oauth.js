'use strict';
/**
 * tools/google-mailbox-oauth.js — alternative credential path for the Google Doc mailbox.
 *
 * For owners who prefer a USER OAuth app (no GCP service account needed): this produces
 * the client_id/client_secret/refresh_token triple that google-mailbox.js `setup` stores
 * (encrypted). The 2-leg dance (auth code → token) is done by a plain browser tab the
 * owner opens; nothing here opens a browser or listens on a port.
 *
 * STEPS (owner runs once per refresh-token rotation):
 *   1. GCP → APIs & Services → OAuth consent screen (External, test users = your Google
 *      account). Create an OAuth client ID of type "Web application". Copy client_id +
 *      client_secret.
 *   2. node tools/google-mailbox-oauth.js
 *      → prints an authorization URL + instructions.
 *   3. Open that URL in your browser (you are signed in to the Google account that owns
 *      the private doc), consent, then copy the ?code= value Google redirects to.
 *   4. node tools/google-mailbox-oauth.js complete <client_id> <client_secret> <code>
 *      → exchanges the code for a refresh_token, stores it ENCRYPTED via
 *      google-mailbox.js setup (kind 'oauth'). Prints the stored shape (no secrets).
 *
 * The refresh token is long-lived; each token exchange happens in-process only,
 * and the stored file is AES-256-GCM under the mailbox KEK. Nothing else.
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
process.chdir(ROOT); /* dotenv/.env + data-paths resolve from the project root */
require('dotenv').config();
const GM = require(path.join(ROOT, 'google-mailbox.js'));

const [,, step, a, b, c] = process.argv;

function usage() {
  console.log('usage:');
  console.log('  node tools/google-mailbox-oauth.js                # print the auth-code URL + instructions');
  console.log('  node tools/google-mailbox-oauth.js complete <client_id> <client_secret> <auth_code>  # exchange + store');
}

(async () => {
  if (!step || step === 'url') {
    const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
    const redirect = process.env.GOOGLE_OAUTH_REDIRECT_URI || 'https://localhost/';
    if (!clientId) {
      console.log('No GOOGLE_OAUTH_CLIENT_ID set in .env. After creating a Web-app OAuth client in GCP, add:');
      console.log(`  GOOGLE_OAUTH_CLIENT_ID=<your-client-id.apps.googleusercontent.com>`);
      console.log(`  GOOGLE_OAUTH_CLIENT_SECRET=<web-secret>            # used by the exchange step, or paste it on the command line`);
      console.log(`  GOOGLE_OAUTH_REDIRECT_URI=${redirect}            # must match the redirect URIs allowed in GCP`);
      console.log(`  GOOGLE_MAILBOX_DOC_URL=<doc URL>                    # the private mailbox doc`);
      usage();
      return;
    }
    const scope = 'https://www.googleapis.com/auth/documents';
    const p = new URLSearchParams({
      client_id: clientId, redirect_uri: redirect, scope,
      response_type: 'code', access_type: 'offline', prompt: 'consent',
      include_granted_scopes: 'true',
    });
    console.log('1) Open this URL in a browser signed into the Google account that OWNS the mailbox doc:');
    console.log(`   https://accounts.google.com/oauth2/auth?${p.toString()}`);
    console.log('2) Consent → Google redirects (to the redirect URI); copy the `code` parameter from the URL you land on.');
    console.log('3) Run: node tools/google-mailbox-oauth.js complete <client_id> <client_secret> <code>');
    console.log('   (client_secret can also come from .env GOOGLE_OAUTH_CLIENT_SECRET.)');
    return;
  }

  if (step === 'complete') {
    if (!a || !b || !c) { usage(); process.exit(2); }
    const clientId = a;
    const clientSecret = b || process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    const code = c;
    if (!clientSecret) { console.log('client_secret missing: pass it as arg 2 or set GOOGLE_OAUTH_CLIENT_SECRET in .env.'); process.exit(2); }
    const redirect = process.env.GOOGLE_OAUTH_REDIRECT_URI || 'https://localhost/';
    const form = new URLSearchParams({
      code, client_id: clientId, client_secret: clientSecret,
      grant_type: 'authorization_code', redirect_uri: redirect,
    });
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(), signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.refresh_token) {
      console.log(`token exchange failed: HTTP ${r.status} ${String(j.error_description || j.error || '').slice(0, 200)}`);
      console.log('Note: if the code is a one-time use and already consumed, re-do the browser consent (a code is single-use).');
      process.exit(1);
    }
    const M = GM({});
    const stored = M.setup({ kind: 'oauth', json: JSON.stringify({ client_id: clientId, client_secret: clientSecret, refresh_token: j.refresh_token }) });
    console.log(JSON.stringify(stored, null, 2));
    if (stored.ok) {
      const doc = process.env.GOOGLE_MAILBOX_DOC_URL || process.env.GOOGLE_MAILBOX_DOC_ID;
      if (doc) console.log('\nOAuth credential stored.');
      else console.log('\nOAuth credential stored. No GOOGLE_MAILBOX_DOC_URL yet — set it in .env, then verify.');
      console.log('Verify with: node google-mailbox.js test');
    }
    process.exit(stored.ok ? 0 : 2);
  }

  usage();
  process.exit(2);
})().catch((e) => { console.error('oauth-mailbox error:', e.message); process.exit(1); });
