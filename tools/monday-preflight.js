'use strict';
/**
 * tools/monday-preflight.js — READ-ONLY readiness check for the next session (2026-10-09 evening).
 *
 *   node tools/monday-preflight.js [--day YYYY-MM-DD] [--write] [--json] [--port 3000]
 *
 * --day     session to check (default: the next trading day after today, IST)
 * --write   also write reports/monday-preflight-<day>.md (Gujarati summary + the table)
 *
 * WHAT IT NEVER DOES: no broker call, no token mint, no token printed, no file written except
 * the report with --write. The token is read through dhan-auth.status() (hours left only);
 * the contract master through dhan-contracts.age() (file stat); the bot through its local
 * /healthz (127.0.0.1, not the broker).
 *
 * Every check is a PURE function of a facts object (exported, tested in
 * test/monday-preflight.test.js); gather() is the only part that reads the disk / network.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const IST = 5.5 * 3600e3;
const istDay = (ms) => new Date(ms + IST).toISOString().slice(0, 10);

/* Thresholds of THIS tool (it is the only reader). Named, not scattered. */
const T = {
  session_open_ist: '09:15',
  session_close_ist: '15:30',
  contract_master_ok_hours: 24,      // built today / last evening
  contract_master_warn_hours: 96,    // a weekend old: the bot refreshes it on start
  iv_rows_pass_pct: 90,              // task: yesterday's row for >= 90% of the universe
  iv_rows_warn_pct: 75,
  disk_pass_gb: 10,
  disk_fail_gb: 2,
  healthz_timeout_ms: 3000,
};
/* Paths the running server does not load: a change there needs no restart. */
const NOT_SERVED = [/^test\//, /^tools\//, /^scripts\//, /^backups\//, /^docs\//, /^reports\//, /^bt-data\//, /^data\//, /^deprecated\//, /^research\//, /^bt-[^/]*\.js$/];
const CODE_EXT = /\.(js|mjs|cjs|html|css)$|^config\/.*\.json$/;

const at = (day, hhmm) => Date.parse(`${day}T${hhmm}:00+05:30`);
const row = (id, label, status, detail) => ({ id, label, status, detail });

/* ---------------------------------------------------------------- pure checks */

/** token: hours left AT THE SESSION CLOSE; a running bot mints a fresh one when inside its window */
function checkToken(f) {
  const s = f.authStatus;
  if (!s || !s.clientIdSet) return row('token', 'Dhan token', 'FAIL', 'no client id configured');
  if (s.pastedTokenSet) return row('token', 'Dhan token', 'WARN', 'DHAN_ACCESS_TOKEN is still set — it is IGNORED since 2026-10-11 (docs/240) and raises P5 tokenSourceMismatch at the bot start; remove it from .env');
  const st = s.stored;
  if (!st || st.hoursLeft == null) return row('token', 'Dhan token', s.canMintWithoutBrowser ? 'WARN' : 'FAIL', 'no stored token with a known expiry' + (s.canMintWithoutBrowser ? '; the bot can mint one (PIN+TOTP set)' : ' and the bot cannot mint one'));
  const hoursToClose = (at(f.day, T.session_close_ist) - f.nowMs) / 3600e3;
  const leftAtClose = Math.round((st.hoursLeft - hoursToClose) * 10) / 10;
  const base = `stored token ${st.hoursLeft} h left now, ${leftAtClose} h at ${f.day} ${T.session_close_ist}`;
  if (leftAtClose > 0) return row('token', 'Dhan token', 'PASS', base);
  if (s.canMintWithoutBrowser) return row('token', 'Dhan token', 'WARN', `${base} — expires before/inside the session; the bot mints a new one itself (PIN+TOTP set, refresh window ${s.refreshBeforeHours} h)`);
  return row('token', 'Dhan token', 'FAIL', `${base} — expires and the bot cannot mint (PIN/TOTP not set)`);
}

function checkContracts(f) {
  const a = f.contractAge;
  if (!a || !a.exists) return row('contracts', 'Contract master', 'FAIL', 'data file missing');
  const hoursAtOpen = Math.round((a.hours + (at(f.day, T.session_open_ist) - f.nowMs) / 3600e3) * 10) / 10;
  const d = `built ${a.builtAt}, ${a.hours} h old now, ${hoursAtOpen} h at open; ${f.niftyContracts == null ? '?' : f.niftyContracts} live NIFTY contracts`;
  if (f.niftyContracts === 0) return row('contracts', 'Contract master', 'FAIL', d + ' — no unexpired NIFTY contract');
  if (hoursAtOpen <= T.contract_master_ok_hours) return row('contracts', 'Contract master', 'PASS', d);
  if (hoursAtOpen <= T.contract_master_warn_hours) return row('contracts', 'Contract master', 'WARN', d + ' — older than a day at open (weekend); refresh Monday before 09:00 with `npm run preflight:registry` (public file, no token)');
  return row('contracts', 'Contract master', 'FAIL', d + ' — too old');
}

function checkLadder(f) {
  const L = f.ladder;
  if (!L || !L.exists) return row('ladder', 'Blast-watch ladder', 'FAIL', `data/blast-watch/ladder/${f.day}.json missing`);
  if (L.error) return row('ladder', 'Blast-watch ladder', 'FAIL', `unreadable: ${L.error}`);
  if (L.target !== f.day) return row('ladder', 'Blast-watch ladder', 'FAIL', `file target ${L.target} != ${f.day}`);
  if (!(L.contracts > 0)) return row('ladder', 'Blast-watch ladder', 'FAIL', 'no contracts in the ladder');
  return row('ladder', 'Blast-watch ladder', 'PASS', `${L.stocks} stocks, ${L.contracts} contracts, expiry ${L.expiry}, built ${L.at}`);
}

function checkIv(f) {
  const v = f.iv;
  if (!v || !v.universe) return row('iv', 'IV history (yesterday)', 'FAIL', 'iv_history unreadable or universe empty');
  const pct = Math.round((1000 * v.filled) / v.universe) / 10;
  const d = `${v.prevDay}: ${v.filled}/${v.universe} = ${pct}% with an IV row${v.gaps && v.gaps.length ? `; missing ${v.gaps.slice(0, 8).join(', ')}${v.gaps.length > 8 ? ` +${v.gaps.length - 8}` : ''}` : ''}`;
  if (pct >= T.iv_rows_pass_pct) return row('iv', 'IV history (yesterday)', 'PASS', d);
  if (pct >= T.iv_rows_warn_pct) return row('iv', 'IV history (yesterday)', 'WARN', d);
  return row('iv', 'IV history (yesterday)', 'FAIL', d);
}

function checkConfig(id, label, res) {
  if (!res) return row(id, label, 'FAIL', 'not checked');
  return res.ok ? row(id, label, 'PASS', res.detail || 'validates') : row(id, label, 'FAIL', res.error || 'invalid');
}

function checkAlerts(f) {
  const a = f.alerts;
  if (!a) return row('alerts', 'Alerts config', 'FAIL', 'not checked');
  if (!a.ok) return row('alerts', 'Alerts config', 'FAIL', (a.errors || []).join('; ') || 'invalid');
  if (a.emaCrossOn) return row('alerts', 'Alerts config', 'WARN', 'validates, but rules.emaCross is ON — Phase 7 verdict (PF 0.74) says OFF');
  return row('alerts', 'Alerts config', 'PASS', 'validates; rules.emaCross OFF (Phase 7 verdict, takes effect at the next restart)');
}

function checkOwnerStop(f) {
  return f.ownerStopFlag
    ? row('ownerStop', 'Owner-stop flag', 'WARN', 'data/bot-stopped-by-owner.flag present — the watchdog will not start the bot; START.bat clears it')
    : row('ownerStop', 'Owner-stop flag', 'PASS', 'absent');
}

function checkHoliday(f) {
  const c = f.calendar;
  if (!c) return row('holiday', 'Holiday calendar', 'FAIL', 'calendar unreadable');
  if (!c.yearCovered) return row('holiday', 'Holiday calendar', 'WARN', `${f.day.slice(0, 4)} holiday list missing — weekday assumed`);
  if (!c.tradingDay) return row('holiday', 'Holiday calendar', 'FAIL', `${f.day} is NOT a trading day${c.holiday ? ` (${c.holiday})` : c.weekend ? ' (weekend)' : ''}; next ${c.next}`);
  return row('holiday', 'Holiday calendar', 'PASS', `${f.day} is a trading day (prev ${c.prev})`);
}

function checkDisk(f) {
  const g = f.diskFreeGb;
  if (g == null) return row('disk', 'Disk space', 'WARN', 'could not read free space');
  const d = `${g} GB free on the project drive`;
  if (g >= T.disk_pass_gb) return row('disk', 'Disk space', 'PASS', d);
  if (g >= T.disk_fail_gb) return row('disk', 'Disk space', 'WARN', d);
  return row('disk', 'Disk space', 'FAIL', d);
}

function checkHealth(f) {
  const h = f.health;
  if (!h || !h.ok) return row('healthz', 'Bot /healthz', 'WARN', `bot not answering on :${f.port}${h && h.error ? ` (${h.error})` : ''} — start it before ${T.session_open_ist}`);
  return row('healthz', 'Bot /healthz', 'PASS', `running, booted ${new Date(h.bootId).toISOString()} (${Math.round(h.uptimeSec / 3600 * 10) / 10} h up)`);
}

/** code changed on disk after the running bot booted (or all changed code when the bot is down) */
function pendingCode(changed, bootMs) {
  return changed
    .filter((c) => CODE_EXT.test(c.path) && !NOT_SERVED.some((re) => re.test(c.path)))
    .filter((c) => bootMs == null || c.mtimeMs > bootMs)
    .map((c) => c.path).sort();
}
function checkPending(f) {
  const all = pendingCode(f.changed || [], f.health && f.health.ok ? f.health.bootId : null);
  /* public/ is served from disk (already live on reload); its new API calls still need the restart */
  const server = all.filter((p) => !/^public\//.test(p));
  const pub = all.filter((p) => /^public\//.test(p));
  if (!all.length) return row('pending', 'Code waiting for restart', 'PASS', 'nothing changed since boot');
  const when = f.health && f.health.ok ? 'changed after boot' : 'changed (bot down)';
  const d = `${server.length} server-side file(s) ${when} go live only at the owner's restart${server.length ? `: ${server.join(', ')}` : ''}` +
    (pub.length ? ` · ${pub.length} public file(s) already served from disk (their new APIs need the restart): ${pub.join(', ')}` : '');
  return row('pending', 'Code waiting for restart', server.length ? 'WARN' : 'PASS', d);
}

function runChecks(f) {
  return [
    checkToken(f), checkContracts(f), checkLadder(f), checkIv(f),
    checkConfig('emaCfg', 'EMA-scanner config', f.emaCfg), checkConfig('osCfg', 'Option-system config', f.osCfg),
    checkAlerts(f), checkOwnerStop(f), checkHoliday(f), checkDisk(f), checkHealth(f), checkPending(f),
  ];
}
function overall(rows) { return rows.some((r) => r.status === 'FAIL') ? 'FAIL' : rows.some((r) => r.status === 'WARN') ? 'WARN' : 'PASS'; }

/* ---------------------------------------------------------------- gather (I/O) */

function gitChanged() {
  try {
    const out = execFileSync('git', ['status', '--porcelain', '--', '*.js', '*.mjs', '*.cjs', '*.html', '*.css', 'config/*.json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 16e6 });
    return out.split(/\r?\n/).filter(Boolean).map((l) => {
      const p = l.slice(3).replace(/^"|"$/g, '');
      let mtimeMs = null; try { mtimeMs = fs.statSync(path.join(ROOT, p)).mtimeMs; } catch (_) { /* deleted */ }
      return { code: l.slice(0, 2).trim(), path: p, mtimeMs };
    }).filter((c) => c.mtimeMs != null);
  } catch (_) { return []; }
}

async function health(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(T.healthz_timeout_ms) });
    const j = await r.json();
    return { ok: r.ok && j && j.status === 'ok', bootId: Number(j.bootId), uptimeSec: j.uptimeSec };
  } catch (e) { return { ok: false, error: e.message }; }
}

async function gather({ day = null, port = 3000, nowMs = Date.now() } = {}) {
  /* dotenv only for the yes/no flags dhan-auth.status() reports. status() reads a file and
     never mints; the refresh window shown is whatever this process's env says (the bot's
     .env value when run plainly). */
  try { require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true }); } catch (_) { /* flags read as unset */ }
  const cal = require(path.join(ROOT, 'market-calendar.js'));
  const d = day || cal.nextTradingDay(istDay(nowMs));
  const f = { day: d, nowMs, port };

  try { const s = require(path.join(ROOT, 'dhan-auth.js')).status({ now: nowMs }); f.authStatus = { clientIdSet: s.clientIdSet, pastedTokenSet: s.pastedTokenSet, canMintWithoutBrowser: s.canMintWithoutBrowser, refreshBeforeHours: s.refreshBeforeHours, stored: s.stored ? { hoursLeft: s.stored.hoursLeft, expiresAt: s.stored.expiresAt } : null }; }
  catch (e) { f.authStatus = null; }

  try {
    const dc = require(path.join(ROOT, 'dhan-contracts.js'));
    f.contractAge = dc.age();
    f.niftyContracts = dc.contracts('NIFTY', { today: d }).length;
  } catch (_) { f.contractAge = null; f.niftyContracts = null; }

  const lf = path.join(ROOT, 'data', 'blast-watch', 'ladder', `${d}.json`);
  if (!fs.existsSync(lf)) f.ladder = { exists: false };
  else {
    try { const j = JSON.parse(fs.readFileSync(lf, 'utf8')); f.ladder = { exists: true, target: j.target, contracts: j.contracts, stocks: j.stocks, expiry: j.expiry, at: j.at }; }
    catch (e) { f.ladder = { exists: true, error: e.message }; }
  }

  try {
    const ivp = require(path.join(ROOT, 'iv-percentile.js'));
    const prevDay = cal.prevTradingDay(d);
    const uni = ivp.specUniverse();
    const series = ivp.seriesAll();
    const gaps = uni.filter((u) => !((series.get(u) || []).some((r) => r.date === prevDay && r.iv != null)));
    f.iv = { prevDay, universe: uni.length, filled: uni.length - gaps.length, gaps };
  } catch (e) { f.iv = null; }

  try { const E = require(path.join(ROOT, 'ema-scanner', 'config.js')); const c = E.load(); f.emaCfg = { ok: true, detail: `validates (${Object.keys(c).length} sections, option-system layer applied)` }; }
  catch (e) { f.emaCfg = { ok: false, error: e.message.slice(0, 200) }; }
  try { const O = require(path.join(ROOT, 'option-config.js')); const c = O.load(); f.osCfg = { ok: true, detail: `validates (${Object.keys(c).length} sections)` }; }
  catch (e) { f.osCfg = { ok: false, error: e.message.slice(0, 200) }; }
  try {
    const A = require(path.join(ROOT, 'alerts-engine.js'));
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'alerts.json'), 'utf8'));
    const v = A.validateConfig(raw);
    f.alerts = { ok: v.ok && !(v.errors || []).length, errors: v.errors, emaCrossOn: !!(v.config && v.config.rules && v.config.rules.emaCross && v.config.rules.emaCross.on) };
  } catch (e) { f.alerts = { ok: false, errors: [e.message.slice(0, 200)] }; }

  f.ownerStopFlag = fs.existsSync(path.join(ROOT, 'data', 'bot-stopped-by-owner.flag'));
  try { f.calendar = { tradingDay: cal.isTradingDay(d), holiday: cal.holidayName(d), weekend: cal.isWeekend(d), yearCovered: cal.yearCovered(d), next: cal.nextTradingDay(d), prev: cal.prevTradingDay(d) }; }
  catch (_) { f.calendar = null; }
  try { const s = fs.statfsSync(ROOT); f.diskFreeGb = Math.round((s.bavail * s.bsize) / 1e9 * 10) / 10; } catch (_) { f.diskFreeGb = null; }
  f.health = await health(port);
  f.changed = gitChanged();
  return f;
}

/* ---------------------------------------------------------------- output */

function table(rows) {
  const w = Math.max(...rows.map((r) => r.label.length));
  return rows.map((r) => `${r.status.padEnd(4)}  ${r.label.padEnd(w)}  ${r.detail}`).join('\n');
}
const GU = {
  token: 'ડ્હાન ટોકન', contracts: 'કોન્ટ્રાક્ટ લિસ્ટ', ladder: 'બ્લાસ્ટ-વોચ સ્ટ્રાઇક યાદી', iv: 'ગઈકાલની IV નોંધ',
  emaCfg: 'EMA સ્કેનર સેટિંગ', osCfg: 'ઓપ્શન-સિસ્ટમ સેટિંગ', alerts: 'એલર્ટ સેટિંગ', ownerStop: 'માલિકનો STOP ફ્લેગ',
  holiday: 'રજા કેલેન્ડર', disk: 'ડિસ્ક જગ્યા', healthz: 'બોટ ચાલુ છે?', pending: 'રીસ્ટાર્ટ પછી ચાલુ થનાર કોડ',
};
const GU_STATUS = { PASS: 'બરાબર', WARN: 'ધ્યાન આપો', FAIL: 'તૂટેલું — સત્ર પહેલાં સુધારો' };
function report(f, rows) {
  const ov = overall(rows);
  const lines = [
    `# સોમવાર તૈયારી ચેક — ${f.day}`, '',
    `ચલાવ્યું: ${new Date(f.nowMs + IST).toISOString().slice(0, 16).replace('T', ' ')} IST · સાધન: \`node tools/monday-preflight.js --day ${f.day}\` · ફક્ત વાંચે છે, બ્રોકરને કોઈ કૉલ નથી, ટોકન છાપતું નથી.`, '',
    `## ટૂંકમાં`, '',
    `કુલ પરિણામ: **${ov}** (${GU_STATUS[ov]}). PASS ${rows.filter((r) => r.status === 'PASS').length} · WARN ${rows.filter((r) => r.status === 'WARN').length} · FAIL ${rows.filter((r) => r.status === 'FAIL').length}.`, '',
    ...rows.filter((r) => r.status !== 'PASS').map((r) => `- **${GU[r.id] || r.label}** — ${GU_STATUS[r.status]}: ${r.detail}`),
    ...(rows.every((r) => r.status === 'PASS') ? ['- બધું બરાબર છે.'] : []), '',
    `## કોષ્ટક`, '', '| સ્થિતિ | ચેક | વિગત |', '|---|---|---|',
    ...rows.map((r) => `| ${r.status} | ${GU[r.id] || r.label} (${r.label}) | ${String(r.detail).replace(/\|/g, '/')} |`), '',
    `## શું કરવું`, '',
    `- WARN "ડ્હાન ટોકન": ચાલુ બોટ ટોકન પૂરો થવા આવે ત્યારે પોતે નવો બનાવે છે (PIN+TOTP સેટ હોય તો). સોમવારે 09:00 પહેલાં ડેશબોર્ડ પર ટોકન જુઓ.`,
    `- WARN "કોન્ટ્રાક્ટ લિસ્ટ": સોમવારે 09:00 પહેલાં \`npm run preflight:registry\` ચલાવો (જાહેર ફાઇલ, ટોકન નથી જોઈતો) — લિસ્ટ નવું થશે.`,
    `- WARN "રીસ્ટાર્ટ પછી ચાલુ થનાર કોડ": આ ફાઇલો ચાલુ બોટમાં હજુ નથી; માલિક રીસ્ટાર્ટ કરે ત્યારે જ ચાલુ થશે (કમિટ પણ બાકી).`,
    `- ફરી ચલાવો: સોમવારે 08:45 આસપાસ એ જ કમાન્ડ.`, '',
  ];
  return lines.join('\n');
}

module.exports = { T, checkToken, checkContracts, checkLadder, checkIv, checkConfig, checkAlerts, checkOwnerStop, checkHoliday, checkDisk, checkHealth, checkPending, pendingCode, runChecks, overall, table, report, gather };

if (require.main === module) {
  const a = process.argv.slice(2);
  const opt = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : null; };
  (async () => {
    const f = await gather({ day: opt('--day'), port: Number(opt('--port') || 3000) });
    const rows = runChecks(f);
    if (a.includes('--json')) console.log(JSON.stringify({ day: f.day, overall: overall(rows), rows }, null, 2));
    else console.log(`monday-preflight ${f.day} — overall ${overall(rows)}\n${table(rows)}`);
    if (a.includes('--write')) {
      const out = path.join(ROOT, 'reports', `monday-preflight-${f.day}.md`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, report(f, rows));
      console.log(`wrote ${path.relative(ROOT, out)}`);
    }
    process.exitCode = overall(rows) === 'FAIL' ? 1 : 0;
  })().catch((e) => { console.error('monday-preflight:', e.message); process.exitCode = 2; });
}
