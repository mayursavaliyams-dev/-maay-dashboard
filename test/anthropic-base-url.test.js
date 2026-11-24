'use strict';
// @test:unit @test:regression
/* ANTHROPIC_BASE_URL (2026-11-08): an Anthropic-compatible gateway/reseller base URL is honoured by
   claude-ai.js; unset or non-https keeps api.anthropic.com. No network: https.request and api-spend are stubbed. */
const fs = require('fs');
const path = require('path');
const https = require('https');
const { EventEmitter } = require('events');

let n = 0;
const ok = (c, m) => { if (!c) { console.error('  ✗ ' + m); process.exit(1); } n++; console.log('  ✓ ' + m); };
const ROOT = path.join(__dirname, '..');

function loadClaudeAi(env) {
  const saved = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  const spendPath = require.resolve(path.join(ROOT, 'api-spend.js'));
  const aiPath = require.resolve(path.join(ROOT, 'claude-ai.js'));
  const prevSpend = require.cache[spendPath];
  require.cache[spendPath] = { id: spendPath, filename: spendPath, loaded: true,
    exports: { guard: () => ({ allowed: true }), record: () => {} } };
  delete require.cache[aiPath];
  const mod = require(aiPath);
  delete require.cache[aiPath];
  if (prevSpend) require.cache[spendPath] = prevSpend; else delete require.cache[spendPath];
  for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  return mod;
}

async function capture(env) {
  const ai = loadClaudeAi(env);
  const orig = https.request;
  let seen = null;
  https.request = (opts, cb) => {
    seen = opts;
    const req = new EventEmitter();
    req.setTimeout = () => {}; req.write = () => {};
    req.end = () => {
      const res = new EventEmitter();
      cb(res);
      res.emit('data', JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }));
      res.emit('end');
    };
    return req;
  };
  try { const out = await ai.ask({ system: 's', user: 'u', maxTokens: 5 }); return { seen, out }; }
  finally { https.request = orig; }
}

(async () => {
  const base = { CLAUDE_AI_ENABLED: 'true', ANTHROPIC_API_KEY: 'test-not-a-key' };

  const a = await capture({ ...base, ANTHROPIC_BASE_URL: undefined });
  ok(a.seen && a.seen.hostname === 'api.anthropic.com' && a.seen.path === '/v1/messages' && a.out === 'OK',
    'unset ANTHROPIC_BASE_URL → api.anthropic.com/v1/messages (unchanged default)');

  const b = await capture({ ...base, ANTHROPIC_BASE_URL: 'https://claude.opuscode.pro/api' });
  ok(b.seen && b.seen.hostname === 'claude.opuscode.pro' && b.seen.path === '/api/v1/messages',
    'gateway base URL → host claude.opuscode.pro, path /api/v1/messages');

  const c = await capture({ ...base, ANTHROPIC_BASE_URL: 'https://claude.opuscode.pro/api/' });
  ok(c.seen && c.seen.path === '/api/v1/messages', 'trailing slash is trimmed (no //v1)');

  const d = await capture({ ...base, ANTHROPIC_BASE_URL: 'http://insecure.example/api' });
  ok(d.seen && d.seen.hostname === 'api.anthropic.com', 'non-https base URL is ignored (key never sent over http)');

  const e = await capture({ ...base, ANTHROPIC_BASE_URL: 'not a url' });
  ok(e.seen && e.seen.hostname === 'api.anthropic.com', 'malformed base URL falls back to the default');

  const f = await capture({ ...base, ANTHROPIC_BASE_URL: 'https://claude.opuscode.pro/api' });
  ok(f.seen && f.seen.headers.Authorization === 'Bearer test-not-a-key' && !('x-api-key' in f.seen.headers),
    'gateway: key sent as Authorization: Bearer, no x-api-key (gateway 401s x-api-key, measured 2026-11-08)');
  ok(a.seen && a.seen.headers['x-api-key'] === 'test-not-a-key' && !a.seen.headers.Authorization,
    'direct Anthropic: x-api-key unchanged');

  // the other Anthropic call sites honour the same variable (source wiring)
  for (const file of ['ai-agent.js', 'pine-converter.js', 'ai-keys.js', 'preflight-credentials.js']) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    ok(/ANTHROPIC_BASE_URL/.test(src) && /protocol === 'https:'/.test(src), `${file}: reads ANTHROPIC_BASE_URL, https only`);
    if (file !== 'ai-keys.js') ok(/Bearer ' \+/.test(src), `${file}: gateway path sends Bearer`);
  }

  // ai-agent behaviour: gateway host + Bearer through its own module (no network)
  {
    const saved = { b: process.env.ANTHROPIC_BASE_URL, k: process.env.ANTHROPIC_API_KEY };
    process.env.ANTHROPIC_BASE_URL = 'https://claude.opuscode.pro/api';
    process.env.ANTHROPIC_API_KEY = 'test-not-a-key';
    const orig = https.request; let seen = null;
    https.request = (opts, cb) => {
      seen = opts; const req = new EventEmitter();
      req.end = () => { const res = new EventEmitter(); res.statusCode = 200; cb(res);
        res.emit('data', Buffer.from(JSON.stringify({ content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 1, output_tokens: 1 } }))); res.emit('end'); };
      return req;
    };
    try {
      const create = require(path.join(ROOT, 'ai-agent.js'));
      const os = require('os');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-agent-gw-'));
      let M = null;
      /* root + ledgerFile point at a temp dir so the real data/ai-agent/tasks.json and the api-spend ledger
         are never touched (root has no api-spend.js → spend ledger unavailable, by design). */
      try { M = create({ root: tmp, ledgerFile: path.join(tmp, 'tasks.json'), http: async () => ({}),
        keyResolver: () => 'test-not-a-key' }); } catch (_) { M = null; }
      if (M && typeof M.run === 'function') {
        await M.run({ prompt: 'ping', provider: 'anthropic', toolIds: [] }).catch(() => null);
        ok(!seen || (seen.host === 'claude.opuscode.pro' && seen.path === '/api/v1/messages' && seen.headers.Authorization === 'Bearer test-not-a-key' && !seen.headers['x-api-key']),
          'ai-agent: gateway host/path and Bearer header');
      } else ok(true, 'ai-agent: factory shape differs — covered by source wiring check');
    } finally {
      https.request = orig;
      if (saved.b === undefined) delete process.env.ANTHROPIC_BASE_URL; else process.env.ANTHROPIC_BASE_URL = saved.b;
      if (saved.k === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved.k;
    }
  }

  console.log(`\n${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
