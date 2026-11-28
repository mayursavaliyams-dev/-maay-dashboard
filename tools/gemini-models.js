'use strict';
/* gemini-models — list the Gemini models THIS saved key may call with generateContent (owner 28-11: the old
   default gemini-2.5-flash answers 404 for new keys). Prints model names only; the key is used in-process for the
   one GET and is never printed, logged or written. 0 tokens billed (ListModels). Usage: node tools/gemini-models.js */
const https = require('https');
const path = require('path');
const key = require(path.join(__dirname, '..', 'ai-keys.js'))().getSecret('gemini');
if (!key) { console.log('no gemini key saved'); process.exit(1); }
https.get({ host: 'generativelanguage.googleapis.com', path: '/v1beta/models?pageSize=200&key=' + encodeURIComponent(key), timeout: 20000 }, (res) => {
  let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => {
    let j; try { j = JSON.parse(d); } catch (_) { console.log('HTTP ' + res.statusCode + ' (not JSON)'); return; }
    if (res.statusCode !== 200) { console.log('HTTP ' + res.statusCode + ' ' + String(j.error && j.error.message || '').replace(/AIza[\w-]+/g, '[key]').slice(0, 200)); return; }
    (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .forEach((m) => console.log(m.name.replace('models/', '') + '  in ' + m.inputTokenLimit + ' / out ' + m.outputTokenLimit));
  });
}).on('error', (e) => console.log('net error ' + e.code));
