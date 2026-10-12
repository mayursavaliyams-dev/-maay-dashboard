'use strict';
/* @test:regression @test:failure — Telegram stays REMOVED (owner 2026-09-14; re-confirmed APPROVALS A16 = "ના", 2026-10-12).
 *
 * S1's half (backend + config). S2's half (pages) is test/ui-no-telegram.test.js.
 * This suite FAILS when:
 *   1. any runtime code file (outside public/, test/, docs/, data/, backups/, deprecated/ …) names the Telegram Bot API
 *      host, a Telegram web link, or reads a TELEGRAM_* environment variable;
 *   2. the telegram-notify module can send (it must refuse every message and load no network module);
 *   3. fast-news can fetch anything, or its channel list can be set (must refuse: TELEGRAM_REMOVED, 410);
 *   4. a config/*.json switches Telegram back on (a telegram key that is true, a non-empty list, an object that is
 *      not { removed: true }, or enabled: true), or a validator accepts it (alerts-engine, option-config, buzz-lane).
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('  ✓ ' + m); };
const ROOT = path.join(__dirname, '..');
const W = 'tele' + 'gram';                                   // built, so a scan of test/ never trips on this file
const ENDPOINT = new RegExp(`api\\.${W}\\.org|(^|[^a-z0-9.])t\\.me/|${W}\\.me/`, 'i');
const ENV = new RegExp(`process\\.env\\.${W}_|env\\[['"\`]${W}_`, 'i');

/* ── 1. static scan of runtime code ── */
const SKIP = new Set(['node_modules', '.git', '.claude', 'public', 'docs', 'data', 'bt-data', 'backups', 'deprecated', 'test', 'tests', 'logs',
  'reports', 'SCREEENSHOTS', 'artifacts', '__pycache__', 'design-candidates', 'terminal-candidates', 'exports', 'New folder', 'market-data']);
const CODE = /\.(js|cjs|mjs|ts|py|ps1|bat|cmd|sh|afl|pine)$/i;
function walk(dir, out) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return out; }
  for (const e of ents) {
    if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(path.join(dir, e.name), out); }
    else if (CODE.test(e.name)) out.push(path.join(dir, e.name));
  }
  return out;
}
console.log(`${W} removed (owner 2026-09-14, A16 2026-10-12)\n`);
const files = walk(ROOT, []);
const hits = [];
for (const f of files) {
  let text; try { text = fs.readFileSync(f, 'utf8'); } catch (_) { continue; }
  if (!/t\.me|telegram/i.test(text)) continue;
  text.split('\n').forEach((line, i) => { if (ENDPOINT.test(line) || ENV.test(line)) hits.push(`${path.relative(ROOT, f)}:${i + 1}: ${line.trim().slice(0, 120)}`); });
}
ok(files.length > 100, `scanned ${files.length} runtime code files`);
ok(hits.length === 0, `no runtime code names the ${W} Bot API host, a ${W} web link or a ${W.toUpperCase()}_* variable${hits.length ? ':\n      ' + hits.join('\n      ') : ''}`);

/* ── 2. the notifier refuses ── */
const tgSrc = fs.readFileSync(path.join(ROOT, `${W}-notify.js`), 'utf8');
ok(!/require\(\s*['"](node:)?(https?|net|tls|http2|dgram|undici|axios|node-fetch)['"]\s*\)/.test(tgSrc) && !/\bfetch\s*\(/.test(tgSrc), `${W}-notify loads no network module and calls no fetch`);
const envBefore = { ...process.env };
process.env[`${W.toUpperCase()}_BOT_TOKEN`] = '123456:ABCdef'; process.env[`${W.toUpperCase()}_CHAT_ID`] = '999';
delete require.cache[require.resolve(`../${W}-notify.js`)];
const TN = require(`../${W}-notify.js`);
const posted = [];
const t = new TN.TelegramNotify({ post: async (...a) => { posted.push(a); } });
const r = t.send('x', { key: 'k' }), rs = TN.shared().send('y');
ok(!t.enabled() && r.queued === false && r.code === 'TELEGRAM_REMOVED' && rs.queued === false && posted.length === 0 && t.status().state === 'REMOVED',
  'every send refused with TELEGRAM_REMOVED, even with token + chat in the environment and a post function handed in');
for (const k of Object.keys(process.env)) if (!(k in envBefore)) delete process.env[k];

/* ── 3. fast-news reads nothing; the channel list refuses ── */
(async () => {
  const FN = require('../fast-news.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-removed-'));
  const cfgFile = path.join(tmp, 'fast-news.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ [W]: [{ name: 'somechannel' }] }));
  const fetched = [];
  const F = FN.create({ dir: path.join(tmp, 'fast-news'), cfgFile, fetch: async (u) => { fetched.push(u); return { ok: true, status: 200, text: async () => '' }; } });
  await F.tick(); await F.tick();
  let refused = null; try { F.setChannels(['somechannel']); } catch (e) { refused = e; }
  ok(fetched.length === 0 && F.status().length === 0 && refused && refused.code === 'TELEGRAM_REMOVED' && refused.status === 410,
    'fast-news: no fetch even with a channel list on disk; setChannels refuses (TELEGRAM_REMOVED, 410)');
  const routes = {}; require('../news-speed.js').mount({ get() {}, post: (p, fn) => { routes[p] = fn; } }, { fast: F, dataDir: tmp, reportDir: path.join(tmp, 'rep'), noTimer: true, isLocalNet: () => true });
  let code = null, body = null;
  await routes['/api/fast-news/channels']({ body: { channels: ['somechannel'] }, socket: { remoteAddress: '127.0.0.1' } }, { status(s) { code = s; return this; }, json(b) { body = b; return this; } });
  ok(code === 410 && body.error === 'TELEGRAM_REMOVED', 'POST /api/fast-news/channels → 410 TELEGRAM_REMOVED');

  /* ── 4. configs and validators ── */
  const bad = [];
  const isOn = (v) => v === true || (Array.isArray(v) && v.length > 0) || (v && typeof v === 'object' && !Array.isArray(v) && (v.removed !== true || v.enabled === true))
    || (typeof v === 'string' && v !== 'REMOVED');
  const scan = (o, p, file) => {
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      const q = p ? `${p}.${k}` : k;
      if (new RegExp(W, 'i').test(k) && isOn(v)) bad.push(`${file}: ${q} = ${JSON.stringify(v).slice(0, 80)}`);
      if (v && typeof v === 'object' && !Array.isArray(v)) scan(v, q, file);
    }
  };
  const cfgDir = path.join(ROOT, 'config');
  for (const f of fs.readdirSync(cfgDir).filter((x) => x.endsWith('.json'))) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(cfgDir, f), 'utf8')); } catch (_) { continue; }
    scan(j, '', `config/${f}`);
  }
  ok(bad.length === 0, `no config/*.json switches ${W} on (only false, "REMOVED", { removed: true } or no key)${bad.length ? ':\n      ' + bad.join('\n      ') : ''}`);

  const AE = require('../alerts-engine.js');
  const d = AE.defaultConfig();
  const vOn = AE.validateConfig({ channels: { [W]: true } }), vDig = AE.validateConfig({ channels: { [W + 'Digest']: true } });
  ok(!Object.keys(d.channels).some((k) => new RegExp(W, 'i').test(k)) && !vOn.ok && /TELEGRAM_REMOVED/.test(vOn.errors.join()) && !vDig.ok,
    `alerts-engine: no ${W} channel in the defaults; channels.${W} / ${W}Digest true refused (TELEGRAM_REMOVED)`);
  const live = JSON.parse(fs.readFileSync(path.join(cfgDir, 'alerts.json'), 'utf8'));
  ok(AE.validateConfig(live).ok && !Object.keys(live.channels || {}).some((k) => new RegExp(W, 'i').test(k)), `config/alerts.json validates and carries no ${W} key`);

  const OC = require('../option-config.js');
  const sys = JSON.parse(fs.readFileSync(path.join(cfgDir, 'option-system.json'), 'utf8'));
  const on = JSON.parse(JSON.stringify(sys)); on.alerts[W] = true;
  let ocErr = null; try { OC.validate(on, 'test', { ws: false }); } catch (e) { ocErr = e; }
  ok(sys.alerts[W] === false && ocErr && new RegExp(`alerts\\.${W}`).test(ocErr.message), `option-system: alerts.${W} is false and true is refused`);

  const B = require('../buzz-lane.js');
  const bz = JSON.parse(fs.readFileSync(path.join(cfgDir, 'buzz-sources.json'), 'utf8'));
  const bzOn = JSON.parse(JSON.stringify(bz)); bzOn[W] = { label: 'S6', enabled: true, channels: ['x'] };
  const bzFile = path.join(tmp, 'buzz-on.json'); fs.writeFileSync(bzFile, JSON.stringify(bzOn));
  let bzErr = null; try { B.loadConfig(bzFile); } catch (e) { bzErr = e; }
  ok(B.loadConfig().telegram.removed === true && bzErr && /TELEGRAM_REMOVED/.test(bzErr.message), `buzz lane: the S6 ${W} lane is { removed: true }; re-enabling it stops the lane loudly`);

  /* ── 5. no API answer carries a telegram-named key, task id or row (T82, S2's T119 list) ── */
  const BAD_KEY = new RegExp(`${W}|(^|[^a-z0-9])tg-|^tg$`, 'i');
  const badKeys = (v, p = '$', out = []) => {
    if (Array.isArray(v)) v.forEach((x, i) => badKeys(x, `${p}[${i}]`, out));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (BAD_KEY.test(k)) out.push(`${p}.${k}`); badKeys(x, `${p}.${k}`, out); }
    return out;
  };
  const resOf = () => { const r = { code: 200, body: null, status(s) { r.code = s; return r; }, json(b) { r.body = JSON.parse(JSON.stringify(b)); return r; } }; return r; };
  const fakeApp = () => { const gets = {}; return { gets, get: (p, ...f) => { if (f.length) gets[p] = f[f.length - 1]; }, post() {}, put() {}, delete() {}, use() {} }; };

  /* 5a. /api/news-speed: an old channel-reader row on disk is never served; no channel list, no telegram key */
  const fnDir = path.join(tmp, 'fast-news-5');
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  fs.mkdirSync(fnDir, { recursive: true });
  fs.writeFileSync(path.join(fnDir, `${today}.jsonl`), [
    { uid: `${W}|old|1`, kind: W, source: '@oldchannel', text: 'HAL order win 2000 crore', postedAt: Date.now() - 60e3, seenAt: Date.now() - 50e3, stocks: ['HAL'] },
    { uid: 'tip|1', kind: 'tip', source: 'WhatsApp', text: 'HAL order win 2000 crore', postedAt: Date.now() - 40e3, seenAt: Date.now() - 40e3, stocks: ['HAL'] },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  const F5 = FN.create({ dir: fnDir });
  const nsApp = fakeApp();
  require('../news-speed.js').mount(nsApp, { fast: F5, dataDir: tmp, reportDir: path.join(tmp, 'rep5'), noTimer: true, isLocalNet: () => true });
  const ns = resOf(); nsApp.gets['/api/news-speed']({ query: {} }, ns);
  const nb = ns.body, nsBad = badKeys(nb);
  ok(nb.ok === true && nb.fast && nsBad.length === 0 && !('channels' in nb.fast) && !('telegramPosts' in nb.fast.leads),
    `GET /api/news-speed: no ${W}-named key anywhere (no fast.${W}, fast.channels, leads.${W}Posts)${nsBad.length ? ': ' + nsBad.join(', ') : ''}`);
  ok(nb.fast.latest.length === 1 && nb.fast.latest.every((r) => r.kind === 'tip') && !JSON.stringify(nb.fast.leads.rows).includes(`"kind":"${W}"`)
    && !nb.fast.from.some((x) => BAD_KEY.test(x)) && !nb.chain.some((c) => BAD_KEY.test(String(c.key)) || BAD_KEY.test(c.name)),
    `GET /api/news-speed: an old ${W} row on disk is not served; the paste list and the chain name no ${W} source`);

  /* 5b. /api/master-task: no task id or text about telegram */
  const mtApp = fakeApp();
  require('../master-task.js')(mtApp, { dir: path.join(tmp, 'mt') });
  const mt = resOf(); mtApp.gets['/api/master-task']({}, mt);
  const mtBad = mt.body.tasks.filter((t) => BAD_KEY.test(t.id) || new RegExp(W, 'i').test(`${t.title} ${t.how || ''}`)).map((t) => t.id);
  ok(mt.body.ok && mt.body.tasks.length > 10 && mtBad.length === 0 && badKeys(mt.body).length === 0,
    `GET /api/master-task: no task id ${W} / tg-* and no ${W} phrase in any task${mtBad.length ? ': ' + mtBad.join(', ') : ''}`);

  /* 5c. /api/orb-scanner/health and the EMA-cross rows (stockAlerts / writerTraps / early) through the real mount */
  const orbRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-removed-orb-'));
  const envSrc = process.env.ORB_SOURCE; process.env.ORB_SOURCE = 'upstox';
  const orbApp = fakeApp();
  const ORB = require('../orb-scanner.js')(orbApp, { dir: path.join(orbRoot, 'orb-scanner'), archiveDir: path.join(orbRoot, 'archive'), universe: () => ['HAL'],
    keyOf: (s) => 'NSE_EQ|' + s, lotOf: () => 1, sources: {}, quoteBatch: async () => ({}), noTimer: true });
  if (envSrc === undefined) delete process.env.ORB_SOURCE; else process.env.ORB_SOURCE = envSrc;
  const hr = resOf(); orbApp.gets['/api/orb-scanner/health']({}, hr);
  const hBad = badKeys(hr.body);
  ok(hr.body.ok === true && hBad.length === 0, `GET /api/orb-scanner/health: no ${W} block${hBad.length ? ': ' + hBad.join(', ') : ''}`);
  const EX = ORB.emaCross;
  ok(EX && typeof orbApp.gets['/api/orb-scanner/ema-cross'] === 'function', 'the EMA-cross route is mounted through the scanner');
  const T0 = Date.now();
  EX.S.stockAlerts.push({ id: 'HAL|CALL|t', symbol: 'HAL', lean: 'CALL', side: 'CALL', sign: '+', score: 8, at: T0, time: '10:00', close: 100, m15: null, m30: null, m60: null, [W]: 'not sent — TELEGRAM_REMOVED' });
  EX.S.writerTraps.push({ id: 'HAL|PUT|w', symbol: 'HAL', lean: 'PUT', side: 'WAIT', score: 6, at: T0, close: 100, m15: null, m30: null, m60: null, [W]: 'page only (no measured edge yet)' });
  EX.S.early.push({ id: 'HAL|CALL|e', symbol: 'HAL', lean: 'CALL', triggerAt: T0, trigger: 100, price: 100.1, status: 'NOT CONFIRMED', [W]: 'not sent' });
  const er = resOf(); orbApp.gets['/api/orb-scanner/ema-cross']({}, er);
  const eBad = badKeys(er.body);
  ok(er.body.ok === true && er.body.stockAlerts.length === 1 && er.body.writerTraps.length === 1 && er.body.early.length === 1 && eBad.length === 0,
    `GET /api/orb-scanner/ema-cross: stockAlerts[] / writerTraps[] / early[] carry no ${W} key${eBad.length ? ': ' + eBad.join(', ') : ''}`);
  ok(EX.S.stockAlerts[0][W] && EX.S.writerTraps[0][W] && EX.S.early[0][W], 'the scanner\'s own state is not touched (only the answer leaves the key out)');

  console.log(`\n${n} assertions passed`);
})().catch((e) => { console.error(e); process.exit(1); });
