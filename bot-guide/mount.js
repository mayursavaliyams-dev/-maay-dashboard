'use strict';
// T306 part 2 (S1): GET-only routes for the S2 Bot Guide page. INFO_ONLY, 0 Dhan.
// v2 (27-11, owner order): + /api/bot-guide/inventory, ?lang=gu|en, flat answer fields; the guide data is the
// LIVE-built data/bot-guide/guide.json (tools/bot-guide-build.js, rebuilt in the 19:30 daily job).
// AI: only when the AI is actually answering (a successful call in data/api-spend within 6 h) — mode 'AI', and the
// model sees ONLY the found guide text. Otherwise mode 'SEARCH' (the default today: the AI key is not answering).
const fs = require('fs');
const path = require('path');
const guide = require('./guide');
const { readJsonSync } = require('../safe-write');

const ROOT = path.join(__dirname, '..');

function aiWorking(root = ROOT, now = Date.now()) {
  const dir = path.join(root, 'data', 'api-spend'); let files;
  try { files = fs.readdirSync(dir).filter((x) => /\.jsonl$/.test(x)).sort(); } catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  const f = files.pop(); if (!f) return false;
  const L = fs.readFileSync(path.join(dir, f), 'utf8').trim().split('\n').slice(-300);
  return L.some((l) => { let r = null; try { r = JSON.parse(l); } catch (e) { r = null; } return !!(r && r.outputTokens > 0 && now - Date.parse(r.at) < 6 * 3600e3); });
}

function mountBotGuide(app, opts = {}) {
  const files = opts.files || guide.DEFAULT_FILES;
  const ttlMs = opts.ttlMs ?? 60000;
  const now = opts.now || (() => new Date());
  const root = opts.root || ROOT;
  let cache = null, at = 0;
  const loaded = () => {
    const t = now().getTime();
    if (!cache || t - at > ttlMs) { cache = guide.load(files); at = t; }
    return cache;
  };
  app.get('/api/bot-guide/summary', (req, res) => {
    const out = guide.summary(loaded(), now());
    res.status(out.ok ? 200 : 503).json(out);
  });
  app.get('/api/bot-guide/inventory', (req, res) => {
    const inv = readJsonSync(path.join(root, 'data', 'bot-guide', 'inventory.json'), { fallback: null });
    if (!inv) return res.status(503).json({ ok: false, code: 'NO_INVENTORY', error: 'ડેટા મળ્યો નથી — node tools/bot-guide-build.js' });
    res.json({ ok: true, infoOnly: true, ...inv });
  });
  app.get('/api/bot-guide/ask', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const lang = req.query.lang === 'en' ? 'en' : 'gu';
    const out = guide.ask(loaded(), q, { lang });
    const status = out.ok ? 200 : (out.code === 'NO_GUIDE_DATA' ? 503 : 400);
    const ai = opts.aiAsk || (out.ok && out.sources && out.sources.length && aiWorking(root) ? (o) => require('../claude-ai').ask({ ...o, maxTokens: 300, priority: 'P3', purpose: 'bot-guide-ask' }) : null);
    if (ai && out.ok && out.sources.length) {
      try {
        const text = await ai({ system: `Answer ONLY from the given bot-guide text, in ${lang === 'gu' ? 'Gujarati' : 'English'}, at most 3 sentences. If it does not answer the question reply exactly: ${lang === 'gu' ? 'guide માં નથી' : 'Not in the guide'}`,
          user: `Question: ${q}\n\nGuide text:\n${out.answer}` });
        if (text && String(text).trim()) return res.json({ ...out, answer: String(text).trim().slice(0, 800), mode: 'AI', data: { ...out.data, mode: 'AI' } });
      } catch (e) { out.aiError = String(e.message || e).slice(0, 120); }   // SEARCH answer stands; the reason is returned
    }
    res.status(status).json(out);
  });
}

module.exports = mountBotGuide;
module.exports.aiWorking = aiWorking;
