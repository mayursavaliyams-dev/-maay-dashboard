#!/usr/bin/env node
/* RESEARCH-ONLY Investing.com PRO extractor.
   Reads browser-session COOKIES from data/investing-pro/cookies.json —
   the account PASSWORD is never stored, never read, never sent. Cookies
   expire (3-7 days typically); re-export from the browser when 401/403 starts.

   Cookie export (user does this in the browser):
     1) log in at investing.com with the PRO account
     2) F12 -> Application -> Cookies -> https://www.investing.com
        -> copy every cookie name/value into data/investing-pro/cookies.json:
           [ { "name": "X", "value": "Y" }, ... ]
     (any cookie-export extension works too — pick a JSON list of {name,value}
      pairs, or one flat {name: value} object; both are accepted here.)

   Subcommands:
     node tools/investing-pro.js probe                       # is the session valid?
     node tools/investing-pro.js calendar --from 2024-01-01 --to 2026-11-16 [--out file.jsonl]
     node tools/investing-pro.js list                        # which PRO endpoints we know work
*/
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const CK = path.join(ROOT, 'data/investing-pro/cookies.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (Chrome/120.0) Safari/537.36';

function loadCookies() {
  if (!fs.existsSync(CK)) {
    console.error('NO_COOKIES: create ' + path.relative(ROOT, CK) + ' (browser export, step 1-4 of the header comment). The password is never needed or stored.');
    process.exit(2);
  }
  let j;
  try { j = JSON.parse(fs.readFileSync(CK, 'utf8')); } catch (e) { console.error('BAD_JSON: ' + CK + ' — ' + e.message); process.exit(2); }
  let pairs;
  if (Array.isArray(j)) pairs = j;                       // [{name,value},...]
  else if (j && typeof j.cookies === 'object') {
    // template wrapper: { _how, _steps, cookies: {Name: Value} }
    pairs = Object.entries(j.cookies).map(([name, value]) => ({ name, value }));
  } else pairs = Object.entries(j).map(([name, value]) => ({ name, value }));
  pairs = pairs.filter((p) => p.name && p.value !== undefined
    && !String(p.name).startsWith('_')
    && !/EXAMPLE/i.test(String(p.name)));
  if (!pairs.length) {
    console.error('NO_USABLE_COOKIES in ' + path.relative(ROOT, CK) + ' — fill the "cookies" object from the browser export (template instructions inside the file), then re-run. The password is never needed.');
    process.exit(2);
  }
  return pairs.map((p) => p.name + '=' + p.value).join('; ');
}

async function get(url, extraHeaders) {
  const headers = {
    'User-Agent': UA,
    'Accept': 'application/json, text/plain, */*',
    'Referer': 'https://www.investing.com/',
    'Origin': 'https://www.investing.com',
    'Cookie': loadCookies(),
    ...(extraHeaders || {}),
  };
  const u = new URL(url);
  const https = require('https');
  return new Promise((res) => {
    const req = https.request({ hostname: u.hostname, path: u.pathname + u.search, method: 'GET', headers, timeout: 30000 }, (r) => {
      let chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => res({ code: r.statusCode, text: Buffer.concat(chunks).toString('utf8'), headers: r.headers }));
    });
    req.on('timeout', () => { req.destroy(); res({ code: 'TIMEOUT' }); });
    req.on('error', (e) => res({ code: 'ERR ' + e.code }));
    req.end();
  });
}

const argv = process.argv.slice(2);
const cmd = argv[0] || 'probe';

function isoToNse(d) { return d; } // keep ISO; the API wants ISO dates

async function main() {
  if (cmd === 'probe') {
    const r = await get('https://www.investing.com/economic-calendar/');
    const authed = r.code === 200 && r.text.length > 5000;
    console.log('HTTP ' + r.code + ', ' + r.text.length + ' bytes -> ' + (authed ? 'SESSION OK (PRO)' : r.code === 401 || r.code === 403 ? 'STALE/ANONYMOUS — re-export cookies' : 'UNKNOWN — check'));
    if (authed) {
      // quick capability sniff: does the page carry PRO markers?
      const m = r.text.match(/pro[A-Z]\w{0,20}|Pro Plan|premium/i);
      console.log('PRO markers in page: ' + (m ? m.slice(0, 3).join(', ') : 'none detected'));
    }
    return;
  }

  if (cmd === 'calendar') {
    const from = argOf('--from', new Date(Date.now() - 2 * 365 * 864e5).toISOString().slice(0, 10));
    const to = argOf('--to', new Date().toISOString().slice(0, 10));
    const outPath = argv.includes('--out') ? path.resolve(argv[argv.indexOf('--out') + 1]) : null;
    // investing.com economic calendar API (used by the web app):
    const url = `https://www.investing.com/economic-calendar/json/1/calendar?from=${from}&to=${to}`;
    const r = await get(url);
    if (r.code !== 200) {
      console.error('CALENDAR HTTP ' + r.code + ' — ' + (r.code === 401 || r.code === 403 ? 'cookie stale: re-export from the browser' : r.text.slice(0, 200)));
      process.exit(1);
    }
    let j;
    try { j = JSON.parse(r.text); } catch (e) { console.error('CALENDAR NOT_JSON (' + r.text.length + ' bytes) — endpoint shape may differ; first 200 chars: ' + r.text.slice(0, 200)); process.exit(1); }
    const rows = Array.isArray(j) ? j : (j && j.data ? j.data : Object.values(j || {}));
    console.log('calendar rows: ' + (Array.isArray(rows) ? rows.length : 'shape? ' + typeof rows));
    if (outPath) {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, JSON.stringify(rows, null, 1));
      console.log('saved ' + path.relative(ROOT, outPath));
    }
    return;
  }

  if (cmd === 'list') {
    console.log([
      'probe      — session validity + PRO markers',
      'calendar   — economic calendar (macro events; needs the endpoint shape confirmed on first live run)',
      '(no password is ever read or stored; only the cookie file data/investing-pro/cookies.json)',
    ].join('\n'));
    return;
  }

  console.log('unknown command: ' + cmd);
}

function argOf(flag, def) { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : def; }
main().catch((e) => { console.error('FATAL', e && e.message || e); process.exitCode = 1; });
