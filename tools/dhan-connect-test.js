#!/usr/bin/env node
'use strict';
/**
 * dhan-connect-test — can this machine reach Dhan, and what does the account allow?
 *
 *   node tools/dhan-connect-test.js
 *
 * It mints a token if needed, then asks the broker four questions that cost nothing
 * and change nothing: who am I, what funds are there, one live quote, one option
 * chain. Every answer is reported as the broker gave it.
 *
 * NOTHING SECRET IS PRINTED. Not the token, not the PIN, not the TOTP code. A
 * failure prints the broker's own message, which is what an operator needs.
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
require(path.join(ROOT, 'node_modules', 'dotenv')).config({ path: path.join(ROOT, '.env') });
const A = require(path.join(ROOT, 'dhan-auth.js'));

const BASE = String(process.env.DHAN_BASE_URL || 'https://api.dhan.co').replace(/\/+$/, '');
const CLIENT = String(process.env.DHAN_CLIENT_CODE || process.env.DHAN_CLIENT_ID || '').trim();
const TIMEOUT = Number(process.env.DHAN_TIMEOUT_MS || 8000);

const short = (s, n = 180) => String(s == null ? '' : s).replace(/\s+/g, ' ').slice(0, n);

async function call(name, method, url, token, body) {
  const t0 = Date.now();
  try {
    const r = await fetch(url, {
      method,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'access-token': token, 'client-id': CLIENT },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const txt = await r.text();
    let j = null; try { j = JSON.parse(txt); } catch (_) { /* reported as text */ }
    return { name, ok: r.status >= 200 && r.status < 300, status: r.status, ms: Date.now() - t0, json: j, text: txt };
  } catch (e) { return { name, ok: false, status: null, ms: Date.now() - t0, error: e.message }; }
}

(async () => {
  console.log('Dhan connection test\n');
  const st = A.status();
  console.log(`credentials: client ${st.clientIdSet ? 'set' : 'MISSING'} · pin ${st.pinSet ? 'set' : 'MISSING'} · totp secret ${st.totpSecretSet ? 'set' : 'MISSING'} · pasted token ${st.pastedTokenSet ? 'set' : 'none'}`);
  console.log(`headless minting possible: ${st.canMintWithoutBrowser ? 'yes' : 'no'}`);
  if (st.stored) console.log(`stored token: saved ${st.stored.savedAt} · expires ${st.stored.expiresAt || 'unknown'} · ${st.stored.hoursLeft ?? '?'} h left`);

  console.log('\n1) asking Dhan for a token…');
  const cur = await A.current();
  if (!cur.ok) {
    console.log(`   FAILED at "${cur.step}": ${cur.message}${cur.status ? ` (HTTP ${cur.status})` : ''}`);
    console.log('\n   nothing else can be tried without a token.');
    if (cur.step === 'broker-refused') {
      console.log('   what that usually means: TOTP not enabled on the account, a wrong PIN,');
      console.log('   a TOTP secret copied with characters missing, or the machine clock being off.');
      console.log(`   this machine's clock: ${new Date().toISOString()} — compare it with a phone.`);
    }
    process.exit(1);
  }
  console.log(`   OK · source: ${cur.source} · expires ${cur.expiresAt || 'unknown'}${cur.hoursLeft !== undefined && cur.hoursLeft !== null ? ` (${cur.hoursLeft} h left)` : ''}`);
  const token = cur.token;

  const results = [];
  console.log('\n2) asking the account four harmless questions…');
  results.push(await call('funds', 'GET', `${BASE}/v2/fundlimit`, token));
  results.push(await call('positions', 'GET', `${BASE}/v2/positions`, token));
  /* RELIANCE on NSE: Dhan's own security id, from its scrip master. 2885 is the long-standing id. */
  results.push(await call('quote (RELIANCE)', 'POST', `${BASE}/v2/marketfeed/ltp`, token, { NSE_EQ: [2885] }));
  results.push(await call('option chain expiries (NIFTY)', 'POST', `${BASE}/v2/optionchain/expirylist`, token, { UnderlyingScrip: 13, UnderlyingSeg: 'IDX_I' }));

  for (const r of results) {
    if (r.error) { console.log(`   ${r.name.padEnd(30)} ERROR after ${r.ms} ms: ${r.error}`); continue; }
    const msg = r.json && (r.json.errorMessage || r.json.message || r.json.error);
    const shape = r.json ? (Array.isArray(r.json) ? `array of ${r.json.length}` : Object.keys(r.json).slice(0, 6).join(',')) : short(r.text, 60);
    console.log(`   ${r.name.padEnd(30)} HTTP ${String(r.status).padEnd(4)} ${r.ms.toString().padStart(5)} ms  ${r.ok ? shape : short(msg || r.text, 120)}`);
  }

  const good = results.filter((r) => r.ok).length;
  console.log(`\n${good} of ${results.length} calls answered. A refusal here is the ACCOUNT's answer, not a bug:`);
  console.log('  "DH-901"/"Invalid Authentication" → the token is not accepted for that endpoint');
  console.log('  a data endpoint refusing while funds works → the Data API subscription is not active');
  console.log('\nno order was placed and none can be: TRADE_MODE=' + (process.env.TRADE_MODE || 'unset') +
              ', DHAN_ORDERS_ENABLED=' + (process.env.DHAN_ORDERS_ENABLED || 'unset'));
})();
