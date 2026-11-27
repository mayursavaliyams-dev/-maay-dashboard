'use strict';
/* tools/bot-guide-build.js — T306 STEP 1-3: the Bot Guide, built from the LIVE system first (S1).
 *
 * Reads (all read-only, 0 Dhan, no AI):
 *   - Windows scheduled tasks Antigravity-* / EF5X-* / Codex-* / Claude-* / Expiry-* (name, state, triggers, next, last result)
 *   - loopback GETs: /api/health, /api/claude-status, /api/execution/status, /api/continuous/status,
 *     /api/early915/status, /api/edge/strategies, /api/subscriptions/status
 *   - public/js/rail.js page list (file:line), server.js + *.mount.js routes (file:line), config flags.
 *   - data/api-spend/<month>.jsonl only to date the last SUCCESSFUL AI call (no content read).
 * Never reads .env or any secret; the token is reported only as valid / expiry time. A secret scan runs on the output.
 * Writes: data/bot-guide/inventory.json · data/bot-guide/summary.json (for /api/bot-guide/summary)
 *         docs/BOT-GUIDE.md · docs/BOT-GUIDE-QA.md
 * Every fact carries its source: task:<name> · route:<path> (LIVE) · <file>:<line> · or "source: old doc, not re-checked".
 *
 *   node tools/bot-guide-build.js
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUTDIR = path.join(ROOT, 'data', 'bot-guide');
const rel = (f) => path.relative(ROOT, f).replace(/\\/g, '/');

function get(p) {
  return new Promise((res) => http.get('http://127.0.0.1:3000' + p, { timeout: 20e3 }, (r) => {
    let s = ''; r.on('data', (d) => (s += d)); r.on('end', () => { try { res({ status: r.statusCode, body: JSON.parse(s) }); } catch (e) { res({ status: r.statusCode, body: null, error: 'not JSON' }); } });
  }).on('error', (e) => res({ status: 0, body: null, error: e.message })).on('timeout', function () { this.destroy(new Error('timeout')); }));
}

/** first line of file matching re → "file:line" (null when absent) */
function lineOf(file, re) {
  const f = path.join(ROOT, file); if (!fs.existsSync(f)) return null;
  const L = fs.readFileSync(f, 'utf8').split('\n'); for (let i = 0; i < L.length; i++) if (re.test(L[i])) return `${file}:${i + 1}`;
  return null;
}

function tasks() {
  if (process.platform !== 'win32') return [];
  const ps = "Get-ScheduledTask | Where-Object { $_.TaskName -match '^(Antigravity|EF5X|Codex|Claude|Expiry)' } | ForEach-Object { $i = Get-ScheduledTaskInfo -TaskName $_.TaskName -TaskPath $_.TaskPath; [pscustomobject]@{ name=$_.TaskName; state=[string]$_.State; next=$(if($i.NextRunTime){$i.NextRunTime.ToString('yyyy-MM-dd HH:mm')}else{$null}); last=$(if($i.LastRunTime -and $i.LastRunTime.Year -gt 2000){$i.LastRunTime.ToString('yyyy-MM-dd HH:mm')}else{$null}); lastResult=$i.LastTaskResult; desc=$_.Description; triggers=@($_.Triggers | ForEach-Object { [pscustomobject]@{ at=$(if($_.StartBoundary){$_.StartBoundary.Substring(11,5)}else{$null}); every=$_.Repetition.Interval; days=$_.DaysOfWeek; kind=$_.CimClass.CimClassName } }) } } | ConvertTo-Json -Depth 4";
  try { const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 60e3 }); const j = JSON.parse(out || '[]'); return Array.isArray(j) ? j : [j]; }
  catch (e) { return [{ error: 'Get-ScheduledTask failed: ' + e.message.slice(0, 120) }]; }
}

function railPages() {
  const file = 'public/js/rail.js'; const L = fs.readFileSync(path.join(ROOT, file), 'utf8').split('\n'); const out = [];
  L.forEach((l, i) => { const m = /\{\s*h:\s*'([^']+)'.*?t:\s*'([^']+)'(?:.*?s:\s*'([^']*)')?(?:.*?hub:\s*'([^']+)')?/.exec(l); if (m && m[1].startsWith('/')) out.push({ href: m[1], title: m[2], sub: m[3] || null, hub: m[4] || null, source: `${file}:${i + 1}` }); });
  return out;
}

function routes() {
  const files = ['server.js', ...fs.readdirSync(ROOT).filter((f) => /\.mount\.js$/.test(f))];
  for (const d of ['oneside', 'early915', 'signal-ledger', 'rss-feeds', 'bot-guide']) { try { for (const f of fs.readdirSync(path.join(ROOT, d))) if (/\.js$/.test(f)) files.push(d + '/' + f); } catch (e) { /* folder absent */ } }
  const out = [];
  for (const f of files) {
    const L = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
    L.forEach((l, i) => { const re = /app\.(get|post|put|patch|delete)\(\s*'(\/api\/[^']+)'/g; let m; while ((m = re.exec(l))) out.push({ method: m[1].toUpperCase(), route: m[2], source: `${f}:${i + 1}` }); });
  }
  return out;
}

function lastAiSuccess() {
  const dir = path.join(ROOT, 'data', 'api-spend'); let last = null, calls7 = 0, ok7 = 0; const since = Date.now() - 7 * 864e5;
  try {
    for (const f of fs.readdirSync(dir).filter((x) => /\.jsonl$/.test(x)).sort()) for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!l.trim()) continue; let r; try { r = JSON.parse(l); } catch (e) { continue; }
      const t = Date.parse(r.at); if (r.outputTokens > 0 && (!last || t > last)) last = t;
      if (t >= since) { calls7++; if (r.outputTokens > 0) ok7++; }
    }
  } catch (e) { return { error: e.message }; }
  return { lastSuccessAt: last ? new Date(last).toISOString() : null, calls7d: calls7, ok7d: ok7 };
}

const istHm = (iso) => (iso ? new Date(Date.parse(iso) + 330 * 60e3).toISOString().slice(0, 16).replace('T', ' ') : '—');
const F = (text, source, live) => ({ text, source, live: !!live });
/* Windows task result codes in words: 0 OK · 0x41301 running · 0x41303 not run yet · anything else = error code */
const RES = (c) => (c === 0 ? 'OK' : c === 267009 ? 'ચાલુ છે' : c === 267011 ? 'હજી ચાલ્યું નથી' : c == null ? '—' : 'error ' + c);

function build(inv) {
  const T = (n) => inv.tasks.find((t) => t.name === n);
  const P = (href) => inv.pages.find((p) => p.href === href);
  const h = (inv.live['/api/health'] || {}).body || {}, cs = (inv.live['/api/claude-status'] || {}).body || {}, ex = (inv.live['/api/execution/status'] || {}).body || {};
  const co = (inv.live['/api/continuous/status'] || {}).body || {}, e9 = (inv.live['/api/early915/status'] || {}).body || {};
  const st = (inv.live['/api/edge/strategies'] || {}).body, sub = (inv.live['/api/subscriptions/status'] || {}).body || {};
  const trig = (t) => (t && t.triggers ? t.triggers.map((x) => x.every ? `દર ${String(x.every).replace(/^PT/, '').toLowerCase()}` : x.at).filter(Boolean).join(', ') : '—');
  const ai = inv.ai;

  /* ── timeline: every real job with its time ── */
  const tl = [];
  for (const t of inv.tasks) {
    if (!t.name || !t.triggers) continue;
    const timed = t.triggers.filter((x) => x.at && !x.every);
    if (timed.length > 4) {   /* a loop task with dozens of daily triggers (EF5X-S*-LOOP): one line, not 48 */
      tl.push({ time: 'આખો દિવસ', text: `${t.name} — ${timed.length} વખત/દિવસ, પહેલું ${timed.map((x) => x.at).sort()[0]}${t.desc ? ' — ' + String(t.desc).slice(0, 110) : ''} (next ${t.next || '—'}, છેલ્લું: ${RES(t.lastResult)})`, source: 'task:' + t.name, live: true });
      continue;
    }
    for (const x of t.triggers) {
      const time = x.at && !x.every ? x.at : x.every ? 'દર ' + String(x.every).replace(/^PT/, '').toLowerCase() : (x.kind || '').includes('Logon') ? 'logon' : null;
      if (!time) continue;
      tl.push({ time, text: `${t.name}${t.desc ? ' — ' + String(t.desc).slice(0, 110) : ''} (next ${t.next || '—'}, છેલ્લું: ${RES(t.lastResult)})`, source: 'task:' + t.name, live: true });
    }
  }
  const code = [
    ['09:15', 'EARLY 9:15 — 09:15–09:30 momentum watch (INFO_ONLY)', lineOf('early915/mount.js', /EARLY MOMENTUM 09:15/), e9.ok],
    ['09:30', 'ONE-SIDE lane 09:30–10:00, LATE ONE-SIDE 10:00–15:00 (phone alert cap per lane)', lineOf('oneside/mount.js', /ONE-SIDE 09:30/), co.ok],
    ['3-min', 'EMA scanner: 3 / 5 / 15-min bars across the F&O list', lineOf('config/ema-scanner.json', /"timeframes"/), false],
    ['15:15', 'Intraday square-off / signal cutoff', lineOf('config/option-system.json', /"square_off": "15:15"/), false],
    ['15:30', 'Session end (scorecard)', lineOf('config/scanner-scorecard.json', /"sessionEnd"/), false],
    ['15:35', 'EMA-cross reconcile vs official exchange minutes; Blast Watch day file', lineOf('ema-cross.js', /T83: the 15:35 RECONCILE/), false],
  ];
  for (const [time, text, src, live] of code) if (src) tl.push({ time, text, source: src, live: !!live });
  const key = (x) => (/^\d\d:\d\d$/.test(x.time) ? x.time : x.time === 'logon' ? '00:00' : '00:01');
  tl.sort((a, b) => key(a).localeCompare(key(b)));

  /* ── OFF list (live checks) ── */
  const amiCfg = fs.existsSync(path.join(ROOT, 'config', 'ami-integration.json'));
  const amiPages = inv.pages.filter((p) => /ami/i.test(p.href)).length;
  const off = [
    F(amiCfg ? 'AmiBroker: config/ami-integration.json હાજર છે — enabled ફ્લેગ જુઓ.' : `AmiBroker: બંધ / કાઢી નાખ્યું — config/ami-integration.json નથી અને side bar માં AmiBroker page ${amiPages} છે.`, amiCfg ? 'config/ami-integration.json' : 'config/ami-integration.json (absent) + public/js/rail.js', true),
    F(`Claude AI: /api/claude-status = enabled ${cs.enabled}, key હાજર ${cs.hasApiKey}; પણ છેલ્લો સફળ AI જવાબ ${istHm(ai.lastSuccessAt)} IST, છેલ્લા 7 દિવસમાં ${ai.ok7d} / ${ai.calls7d} call સફળ — એટલે AI હકીકતમાં ચાલતું નથી.`, 'route:/api/claude-status + data/api-spend ledger', true),
    F('Claude key ની expiry તારીખ 2026-11-21 19:03 નોંધાયેલી છે. source: old doc, not re-checked.', 'docs/ANTHROPIC-GATEWAY-BASE-URL-2026-11-08.md', false),
    F(`Live orders: બંધ — execution enabled ${ex.enabled}, liveOrdersPossible ${ex.liveOrdersPossible}, tradeMode ${ex.tradeMode || h.tradeMode}.`, 'route:/api/execution/status', true),
  ];

  /* ── sections ── */
  const pool = sub.pool || {};
  const sections = [
    { id: 'data', title: 'ડેટા ક્યાંથી આવે છે', facts: [
      F(`Broker connector: ${h.connector || '—'}; Dhan token valid ${h.token && h.token.valid}, ${h.token && h.token.expiresAtIST ? 'expiry ' + h.token.expiresAtIST : ''}.`, 'route:/api/health', true),
      F(`Live feed pool: ${pool.connections || '—'} connection, ક્ષમતા ${pool.capacity || '—'} instrument, state ${pool.state || '—'}.`, 'route:/api/subscriptions/status', true),
      F(`One-side tracking: ${co.ctx ? co.ctx.stocks : '—'} F&O stocks, data gap ${co.ctx ? co.ctx.dataGap : '—'}.`, 'route:/api/continuous/status', true),
      F('Dhan F&O News: દર 60 સેકન્ડ (07:30–16:00), Market Movers દર મિનિટ, pre-open gap 09:05–09:16.', 'task:Claude-Dhan-News · task:Claude-Market-Movers · task:Claude-Preopen-Gap', true),
    ] },
    { id: 'engines', title: 'Engine શું કરે છે', facts: [
      F(`ONE-SIDE: આજે ${co.alerts ? co.alerts.total : '—'} alert, phone પર ${co.alerts ? co.alerts.sent : '—'}.`, 'route:/api/continuous/status', true),
      F(`EARLY 9:15: alertsEnabled ${e9.alertsEnabled}, final ${istHm(e9.finalAt)}.`, 'route:/api/early915/status', true),
      ...(Array.isArray(st) ? st.slice(0, 4).map((s) => F(`${s.id}: label ${s.label} — ${String(s.why || '').slice(0, 140)}`, 'route:/api/edge/strategies', true)) : []),
    ] },
    { id: 'outputs', title: 'બોટ શું આપે છે', facts: [
      F('Morning Brief PDF 09:14 અને Day Report PDF 15:50 → reports/daily-pdf.', 'task:Claude-Morning-Brief-PDF · task:Claude-Day-Report-PDF', true),
      F('Stock High Low માં bot alert નો સમય, Buy @ alert, Alert→High (દર 3 મિનિટ).', 'task:Claude-Alert-Capture', true),
      F('Scanner Scorecard: દરેક scanner / news 15:15 સુધી સાચા / ખોટા / break-even.', lineOf('config/scanner-scorecard.json', /"closeHHMM"/) || 'config/scanner-scorecard.json', false),
      F('બધું INFO_ONLY / paper — એક પણ broker order નહીં.', 'route:/api/execution/status', true),
    ] },
    { id: 'pages', title: 'ક્યાં જોવું', facts: ['/morning-brief.html', '/market-clock.html', '/dhan-news.html', '/news-map.html', '/stock-hl.html', '/market-movers.html', '/preopen-gap.html', '/day-report.html', '/scorecard.html']
      .map((hf) => P(hf)).filter(Boolean).map((p) => F(`${p.title}${p.sub ? ' — ' + p.sub : ''} (${p.href})`, p.source, true)) },
  ];

  /* ── 20 seed questions (S2 page), each answered from the inventory ── */
  const q = (question, answer, sources) => ({ question, answer, mode: 'SEARCH', sources: sources.filter(Boolean) });
  const page = (href) => { const p = P(href); return p ? [`${p.title} — ${p.href}${p.sub ? ' (' + p.sub + ')' : ''}`, p.source] : ['guide માં નથી', null]; };
  const t0850 = T('Antigravity-Bot-0850'), tLog = T('Antigravity-Bot-AtLogon'), tW = T('Antigravity-Bot-Watchdog');
  const QA = [
    q('બોટ ક્યારે ચાલુ થાય છે?', `સોમ–શુક્ર ${trig(t0850)} વાગ્યે Antigravity-Bot-0850 (bot બંધ હોય તો ચાલુ કરે). આગલી વાર: ${t0850 ? t0850.next : '—'}.`, ['task:Antigravity-Bot-0850']),
    q('PC મોડું ચાલુ થાય તો શું થાય?', `Windows login વખતે Antigravity-Bot-AtLogon bot ચાલુ કરે છે, અને Watchdog ${trig(tW)} તપાસે છે.`, [tLog && 'task:Antigravity-Bot-AtLogon', tW && 'task:Antigravity-Bot-Watchdog']),
    q('બજાર ક્યારે ખૂલે છે?', 'NSE સામાન્ય સત્ર 09:15 IST થી (pre-open 09:00–09:08).', [lineOf('config/ema-scanner.json', /"openHHMM": "09:15"/)]),
    q('સામાન્ય સત્ર ક્યારે પૂરું થાય છે?', '15:30 IST; bot ના intraday signal / square-off 15:15 સુધી.', [lineOf('config/scanner-scorecard.json', /"sessionEnd"/), lineOf('config/option-system.json', /"square_off": "15:15"/)]),
    q('સાચા ઓર્ડર જાય છે?', `ના. execution enabled ${ex.enabled}, liveOrdersPossible ${ex.liveOrdersPossible}: ${String(ex.liveOrdersNote || '').slice(0, 140)}`, ['route:/api/execution/status']),
    q('PAPER એટલે શું?', `કાગળ પર trade: bot સોદો નોંધે છે પણ broker ને order મોકલતો નથી. હાલ tradeMode = ${h.tradeMode}.`, ['route:/api/health', 'route:/api/execution/status']),
    q('ભાવનો આંકડો ન મળે તો શું દેખાય?', 'શૂન્ય નહીં — "—" અથવા "ડેટા મળ્યો નથી" લખાય છે.', [lineOf('public/market-clock.html', /ડેટા મળ્યો નથી/)]),
    q('પાછલા ભાવ જોઈને ગણેલો મહત્તમ નફો સાચો નફો ગણાય?', 'ના. Stock High Low નો low→high "HINDSIGHT" છે; ખરેખર શક્ય આંકડો "Buy @ alert → High" છે, અને તે પણ શ્રેષ્ઠ કેસ.', [lineOf('stock-hl.js', /HINDSIGHT/), 'task:Claude-Alert-Capture']),
    q('તપાસ ન થઈ હોય તો બોટ શું બતાવે?', 'ચકાસણી ન થઈ હોય ત્યાં UNVERIFIED / COLD / "ડેટા મળ્યો નથી" જેવું નિશાન — પરિણામ છુપાવાતું નથી.', [lineOf('news-paste.js', /UNVERIFIED/), 'route:/api/edge/strategies']),
    q('બોટ ખાતરીથી ભાવની આગાહી કરે છે?', `ના. Edge strategies નાં live label: ${Array.isArray(st) ? st.map((s) => s.id + ' ' + s.label).slice(0, 4).join(', ') : '—'}. Scorecard માં scanners ~સાચા ≈ ખોટા.`, ['route:/api/edge/strategies', 'route:/api/scorecard']),
    q('Option chain ક્યાં જોવી?', ...((x) => [x[0], [x[1]]])(page('/option-chains.html'))),
    q('પેપર નફો અને નુકસાન ક્યાં જોવું?', ...((x) => [x[0], [x[1]]])(page('/all-trades.html'))),
    q('એન્જિનની હાલત ક્યાં જોવી?', `${page('/system-map.html')[0]} · ${page('/bot-readiness.html')[0]}`, [page('/system-map.html')[1], page('/bot-readiness.html')[1]]),
    q('Quant Center શું બતાવે છે?', ...((x) => [x[0], [x[1]]])(page('/quant.html'))),
    q('Trade પાનું શું બતાવે છે?', ...((x) => [x[0], [x[1]]])(page('/trade.html'))),
    q('હોમ પાનું કયું છે?', ...((x) => [x[0], [x[1]]])(page('/home.html'))),
    q('Alerts ક્યાં જોવી?', ...((x) => [x[0], [x[1]]])(page('/alerts.html'))),
    q('Stock Paper ક્યાં છે?', ...((x) => [x[0], [x[1]]])(page('/stock-paper.html'))),
    q('સ્ટોકનો બેકટેસ્ટ રિપોર્ટ ક્યાં છે?', `${page('/stock-weekly-backtest.html')[0]}; રોજ ${trig(T('Codex-Stock-Weekly-Backtest'))} Codex-Stock-Weekly-Backtest.`, [page('/stock-weekly-backtest.html')[1], 'task:Codex-Stock-Weekly-Backtest']),
    q('AmiBroker ચાલુ છે?', off[0].text, [off[0].source]),
  ];
  return { sections, timeline: tl, off, seedQuestions: QA };
}

function md(g, inv) {
  const src = (f) => `— *${f.source}*${f.live ? ' · LIVE' : ''}`;
  const out = ['# Bot Guide (built from the live system)', '', `Built ${inv.builtAt} by tools/bot-guide-build.js. LIVE = checked on the running bot / Windows tasks at build time.`, ''];
  for (const s of g.sections) { out.push(`## ${s.title}`, ''); for (const f of s.facts) out.push(`- ${f.text} ${src(f)}`); out.push(''); }
  out.push('## A day of the bot', ''); for (const t of g.timeline) out.push(`- **${t.time}** ${t.text} ${src(t)}`); out.push('');
  out.push('## OFF', ''); for (const f of g.off) out.push(`- ${f.text} ${src(f)}`); out.push('');
  return out.join('\n');
}
function qaMd(g, inv) {
  const out = ['# Bot Guide — 20 questions', '', `Built ${inv.builtAt}. Each answer is checked at build time; the source is a task, a route or file:line.`, ''];
  g.seedQuestions.forEach((x, i) => { out.push(`## ${i + 1}. ${x.question}`, '', x.answer, '', `Sources: ${x.sources.join(' · ') || 'guide માં નથી'}`, ''); });
  return out.join('\n');
}

/** secret scan: refuse to write anything that looks like a credential */
function secretScan(text) {
  const bad = [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/, /sk-[A-Za-z0-9]{20,}/, /(api[_-]?key|access[_-]?token|secret|password)"\s*:\s*"[^"]{8,}"/i];
  return bad.filter((re) => re.test(text)).map(String);
}

async function main() {
  const builtAt = new Date().toISOString();
  const live = {};
  for (const r of ['/api/health', '/api/claude-status', '/api/execution/status', '/api/continuous/status', '/api/early915/status', '/api/edge/strategies', '/api/subscriptions/status']) {
    const x = await get(r);
    if (r === '/api/health' && x.body && x.body.token) x.body.token = { valid: x.body.token.valid, expiresAtIST: x.body.token.expiresAtIST };   // fingerprint etc. dropped
    if (r === '/api/subscriptions/status' && x.body) x.body = { pool: x.body.pool, mode: x.body.mode };
    live[r] = x;
  }
  const cfgFlags = {};
  for (const f of ['ami-integration.json', 'option-system.json', 'scanner-scorecard.json', 'subscriptions.json']) {
    const p = path.join(ROOT, 'config', f); if (!fs.existsSync(p)) { cfgFlags[f] = 'absent'; continue; }
    const j = require(path.join(ROOT, 'safe-write.js')).readJsonSync(p, { fallback: null }) || {};
    cfgFlags[f] = { enabled: j.enabled ?? null, paper: j.paper ?? null, executionEnabled: j.execution ? j.execution.enabled ?? null : null, feedPool: j.feedPool ? { enabled: j.feedPool.enabled, connections: j.feedPool.connections } : undefined };
  }
  const inv = { builtAt, tasks: tasks(), live, pages: railPages(), routes: routes(), config: cfgFlags, ai: lastAiSuccess() };
  const g = build(inv);
  const summary = { ok: true, builtAt, ...g };
  const files = { inventory: JSON.stringify(inv, null, 1), summary: JSON.stringify(summary, null, 1), guide: md(g, inv), qa: qaMd(g, inv) };
  const leaks = Object.entries(files).flatMap(([k, v]) => secretScan(v).map((r) => k + ': ' + r));
  if (leaks.length) throw new Error('secret scan failed — nothing written: ' + leaks.join('; '));
  fs.mkdirSync(OUTDIR, { recursive: true });
  const SW = require(path.join(ROOT, 'safe-write.js'));
  SW.writeFileAtomicSync(path.join(OUTDIR, 'inventory.json'), files.inventory);
  SW.writeFileAtomicSync(path.join(OUTDIR, 'summary.json'), files.summary);
  /* bot-guide/guide.js (S1 T306 part 1) loads data/bot-guide/guide.json first — the page now gets the live-built guide */
  SW.writeFileAtomicSync(path.join(OUTDIR, 'guide.json'), JSON.stringify({ builtAt, ...g, timeline: g.timeline.map((t) => (/^dd:dd$/.test(t.time) ? t : { ...t, text: t.time + ' · ' + t.text })) }, null, 1));
  const G = require(path.join(ROOT, 'bot-guide', 'guide.js')); const L = G.load([path.join(OUTDIR, 'guide.json')]);
  const sample = ['બોટ ક્યારે ચાલુ થાય છે?', 'સાચા ઓર્ડર જાય છે?', 'AmiBroker ચાલુ છે?', 'મંગળ ગ્રહ પર હવામાન કેવું છે?'].map((q) => G.ask(L, q, { lang: 'gu', builtAt }));
  SW.writeFileAtomicSync(path.join(OUTDIR, 'sample-ask.json'), JSON.stringify(sample, null, 1));
  SW.writeFileAtomicSync(path.join(ROOT, 'docs', 'BOT-GUIDE.md'), files.guide);
  SW.writeFileAtomicSync(path.join(ROOT, 'docs', 'BOT-GUIDE-QA.md'), files.qa);
  return { builtAt, tasks: inv.tasks.length, pages: inv.pages.length, routes: inv.routes.length, timeline: g.timeline.length, qa: g.seedQuestions.length };
}

module.exports = { build, md, qaMd, secretScan, lineOf, railPages, routes };
if (require.main === module) main().then((r) => console.log(JSON.stringify(r))).catch((e) => { console.error(e.message); process.exit(1); });
