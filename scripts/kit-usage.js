#!/usr/bin/env node
/**
 * kit-usage.js — AUTO-START KIT usage-limit logic (docs/246-AUTO-START-KIT.md §14).
 *
 * Called by scripts/run-session.ps1 (and status-tasks.ps1); the pure functions are exported for
 * test/auto-start-kit.test.js.
 *
 *   node scripts/kit-usage.js decide --dir <logDir> --now <yyyy-MM-ddTHH:mm:ss> --never-skip 0|1 [--policy retry|skip]
 *        -> {action: run|skip|local, reason, until, shortRun, retry}   (retry policy: always run)
 *   node scripts/kit-usage.js detect --dir <logDir> --log <file> --exit <n> --now <..> --session S1 --prompt P --task T
 *        -> {limited, resetAt, resetSource, message}; writes <logDir>/usage-limit.json when limited
 *           (T258: an "organization has disabled Claude subscription access" run -> {limited:false, accessBlocked:true,
 *           message} + one row in <logDir>/access-blocked.jsonl; counted by stats and the local report)
 *   node scripts/kit-usage.js local  --dir <logDir> --job TOKEN|REPORT|PLAN --now <..> [--sim]
 *        -> writes a "usage-limited: local summary" WITHOUT calling Claude (bot status routes + files)
 *   node scripts/kit-usage.js stats  --dir <logDir> [--day yyyy-MM-dd] [--text]
 *        -> runs/day per session (today + 7 days) and the usage-limited count
 *
 * Times are PC-local (IST) strings 'yyyy-MM-ddTHH:mm:ss', the same as runs.jsonl.
 * Never reads .env or any credential file; from /api/broker/token-status only valid / hoursLeft /
 * expiresAtIST / connector are used. stdout is ASCII JSON (\u-escaped) so PowerShell 5.1 can parse it.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..');
const STATE_FILE = 'usage-limit.json';

/* ---------- time helpers (local time, no Z) ---------- */
const pad = (n) => String(n).padStart(2, '0');
function fmtLocal(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function parseLocal(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(s || ''));
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
}
const dayOf = (d) => fmtLocal(d).slice(0, 10);

/* ---------- detection ---------- */
// Claude Code CLI wording seen so far: "Claude AI usage limit reached|<epoch>",
// "Claude usage limit reached. Your limit will reset at 3pm (Asia/Calcutta).",
// "You've hit your limit · resets 4pm (Asia/Calcutta)", "5-hour limit reached ∙ resets 3am",
// "Opus weekly limit reached ∙ resets Oct 15, 3pm", "You've hit your session limit · resets 10:10pm (Asia/Kolkata)"
// (T242, 10-14). A bot/Dhan "daily limit" must NOT match.
const CLAUDE_LIMIT_RE = /(claude(?: ai)? usage limit reached|usage limit reached|hit your (?:usage |session |weekly |5-hour |opus |sonnet )?limit|\b(?:5-hour|five-hour|weekly|session|opus|sonnet)(?: weekly)? limit reached)/i;
const RATE_ERR_RE = /rate_limit_error/i;
// T258: 10-15 20:18 → 10-17 20:18, 35 runs ended in ~5 s with "Your organization has disabled Claude subscription
// access for Claude Code · Use an Anthropic API key instead, or ask your admin to enable access" and were counted as
// plain failures. Not a usage limit (no reset time): recorded apart in access-blocked.jsonl, never in usage-limit.json.
const CLAUDE_ACCESS_RE = /disabled Claude subscription access|ask your admin to enable access/i;
const ACCESS_FILE = 'access-blocked.jsonl';

// the agent's own output: the run log minus the kit header/end lines and CLI settings warnings
function outputLines(text) {
  return String(text || '').split(/\r?\n/)
    .filter((l) => l.trim() && !/^#/.test(l) && !/^Permission deny rule/.test(l));
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

// reset time from the limit message, or null. now = Date.
function parseResetAt(text, now) {
  const t = String(text || '');
  let m = /limit reached\s*\|\s*(\d{10})\b/i.exec(t);
  if (m) {
    const d = new Date(Number(m[1]) * 1000);
    if (d > now && d - now <= 8 * 864e5) return { at: d, source: 'epoch' };
  }
  m = /\breset(?:s)?\s+in\s+(\d{1,3})\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)\b/i.exec(t);
  if (m) {
    const n = Number(m[1]);
    const ms = /^h/i.test(m[2]) ? n * 36e5 : n * 6e4;
    return { at: new Date(now.getTime() + ms), source: 'relative' };
  }
  m = /\breset(?:s)?(?:\s+at|\s+on)?\s+(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?(?:\s*([ap])\.?m\.?)?(?![\d:])/i.exec(t);
  if (m) {
    let h = Number(m[3]);
    const mi = m[4] ? Number(m[4]) : 0;
    const ap = m[5] ? m[5].toLowerCase() : null;
    if (ap) { if (h < 1 || h > 12) return null; h = (h % 12) + (ap === 'p' ? 12 : 0); }
    if (h > 23 || mi > 59) return null;
    if (!ap && !m[4]) return null;   // a bare number ("resets 3") is too ambiguous
    let d;
    if (m[1] && MONTHS[m[1].toLowerCase()] !== undefined) {
      d = new Date(now.getFullYear(), MONTHS[m[1].toLowerCase()], Number(m[2]), h, mi, 0);
      if (d <= now) d.setFullYear(d.getFullYear() + 1);
    } else {
      d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, mi, 0);
      if (d <= now) d.setDate(d.getDate() + 1);
    }
    if (d - now > 8 * 864e5) return null;
    return { at: d, source: 'parsed' };
  }
  return null;
}

// no reset time in the message -> the next day 00:05
function defaultResetAt(now) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 5, 0);
}

// text = whole run log; exitCode = process exit (124 = killed); now = Date
function detectUsageLimit({ text, exitCode, now }) {
  const lines = outputLines(text);
  const tail = lines.slice(-30);
  const hitLine = tail.find((l) => CLAUDE_LIMIT_RE.test(l)) || null;
  const rateLine = tail.find((l) => RATE_ERR_RE.test(l)) || null;
  const failed = exitCode !== 0;
  const limited = Boolean((hitLine && (failed || lines.length <= 5)) || (rateLine && failed));
  if (!limited) {
    const accessLine = failed ? tail.find((l) => CLAUDE_ACCESS_RE.test(l)) : null;
    return accessLine ? { limited: false, accessBlocked: true, message: accessLine.trim().slice(0, 240) } : { limited: false };
  }
  const message = (hitLine || rateLine).trim().slice(0, 240);
  const r = parseResetAt(tail.join('\n'), now);
  const at = r ? r.at : defaultResetAt(now);
  return { limited: true, message, resetAt: fmtLocal(at), resetSource: r ? r.source : 'default-next-day-00:05' };
}

/* ---------- decision (pure) ---------- */
// state = parsed usage-limit.json or null; neverSkip = TOKEN / REPORT / PLAN rows;
// policy = 'retry' (default, owner 2026-10-13: unlimited usage, nothing is skipped - every scheduled slot
// tries Claude again; a run that hits the limit is recorded, and a never-skip row then also writes its
// local summary) | 'skip' (old plan: skip loops until the reset time, local summary for never-skip rows)
function decide({ now, state, neverSkip, policy = 'retry' }) {
  const resetAt = state && parseLocal(state.resetAt);
  if (!resetAt) return { action: 'run', limitActive: false, shortRun: false, policy };
  if (policy !== 'skip') {
    const active = now < resetAt;
    return { action: 'run', limitActive: active, retry: active, shortRun: false, policy, until: active ? state.resetAt : null, lastLimitAt: state.detectedAt || null };
  }
  if (now < resetAt) {
    if (neverSkip) return { action: 'local', limitActive: true, reason: 'usage-limit-local', until: state.resetAt };
    return { action: 'skip', limitActive: true, reason: 'usage-limit', until: state.resetAt };
  }
  const det = parseLocal(state.detectedAt);
  const recent = Boolean(det && now - det < 24 * 36e5);
  return { action: 'run', limitActive: false, shortRun: Boolean(neverSkip && recent), lastLimitAt: state.detectedAt };
}

/* ---------- run counts (pure) ---------- */
function readRuns(dir) {
  const f = path.join(dir, 'runs.jsonl');
  if (!fs.existsSync(f)) return [];
  const out = [];
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch (_) { /* a torn line is not a run */ }
  }
  return out;
}
function readAccessBlocked(dir) {
  const f = path.join(dir, ACCESS_FILE);
  if (!fs.existsSync(f)) return [];
  const out = [];
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch (_) { /* a torn line is not a run */ }
  }
  return out;
}
const stampOf = (r) => String(r.start || r.queued || r.end || '');
const reasonOf = (r) => r.skippedReason || r.skipReason || null;

function emptyCounts() { return { runs: 0, local: 0, skipped: 0, skippedUsageLimit: 0, skippedLock: 0, skippedOther: 0, usageLimited: 0, timedOut: 0, failed: 0 }; }
function addRow(c, r) {
  if (r.skipped) {
    c.skipped++;
    const why = reasonOf(r);
    if (why === 'usage-limit') c.skippedUsageLimit++; else if (why === 'lock') c.skippedLock++; else c.skippedOther++;
  } else if (r.mode === 'local') c.local++;
  else {
    c.runs++;
    if (r.timedOut) c.timedOut++;
    if (r.exitCode !== 0 && r.exitCode !== null && r.exitCode !== undefined) c.failed++;
  }
  if (r.usageLimited) c.usageLimited++;
}

// rows = runs.jsonl objects; day = 'yyyy-MM-dd' (reference day). Dry-run (whatIf) and simulated rows excluded.
function computeStats(rows, day, access = []) {
  const ref = parseLocal(day);
  const days = [];
  for (let k = 6; k >= 0; k--) days.push(dayOf(new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - k)));
  const real = rows.filter((r) => !r.whatIf && !r.sim);
  const sessions = {};
  for (const s of ['S1', 'S2', 'S3']) sessions[s] = { today: emptyCounts(), week: emptyCounts(), perDay: Object.fromEntries(days.map((d) => [d, 0])) };
  const total = { today: emptyCounts(), week: emptyCounts() };
  for (const r of real) {
    const d = stampOf(r).slice(0, 10);
    if (!days.includes(d) || !sessions[r.session]) continue;
    const s = sessions[r.session];
    addRow(s.week, r); addRow(total.week, r);
    if (!r.skipped && r.mode !== 'local') s.perDay[d]++;
    if (d === day) { addRow(s.today, r); addRow(total.today, r); }
  }
  const accessBlocked = { today: 0, week: 0, bySession: { S1: 0, S2: 0, S3: 0 } };
  for (const r of access) {
    const d = String(r.at || '').slice(0, 10);
    if (!days.includes(d)) continue;
    accessBlocked.week++;
    if (d === day) accessBlocked.today++;
    if (r.session in accessBlocked.bySession) accessBlocked.bySession[r.session]++;
  }
  return { day, from: days[0], to: day, sessions, total, accessBlocked, excludedDryRun: rows.length - real.length };
}

function formatStatsText(st, state, now) {
  const L = [];
  L.push(`Runs per session (claude runs; local = usage-limited local summary; skip = not started)  day ${st.day}, 7 days ${st.from}..${st.to}`);
  for (const s of ['S1', 'S2', 'S3']) {
    const x = st.sessions[s];
    const f = (c) => `runs ${String(c.runs).padStart(3)}  local ${c.local}  skip ${c.skipped} (limit ${c.skippedUsageLimit}, lock ${c.skippedLock}, other ${c.skippedOther})  usageLimited ${c.usageLimited}  timeout ${c.timedOut}  failed ${c.failed}`;
    L.push(`  ${s} today : ${f(x.today)}`);
    L.push(`  ${s} 7 days: ${f(x.week)}  avg ${(x.week.runs / 7).toFixed(1)}/day`);
    L.push(`  ${s} per day: ${Object.entries(x.perDay).map(([d, n]) => `${d.slice(5)} ${n}`).join(' | ')}`);
  }
  L.push(`  usage-limited: today ${st.total.today.usageLimited} run(s) hit/ran under the limit, ${st.total.today.skippedUsageLimit} loop start(s) skipped; 7 days ${st.total.week.usageLimited} / ${st.total.week.skippedUsageLimit}`);
  if (state && state.resetAt) {
    const active = now < parseLocal(state.resetAt);
    L.push(`  usage limit: ${active ? 'ACTIVE' : 'over'} - detected ${state.detectedAt} by ${state.session || '?'} ${state.prompt || ''}, reset ${state.resetAt} (${state.resetSource})`);
  } else L.push('  usage limit: never detected');
  if (st.accessBlocked) L.push(`  claude access blocked (organization setting): today ${st.accessBlocked.today} run(s), 7 days ${st.accessBlocked.week}`);
  if (st.excludedDryRun) L.push(`  (${st.excludedDryRun} dry-run / simulated rows excluded)`);
  return L.join('\n');
}

/* ---------- local summaries (no Claude call) ---------- */
function getJson(url, ms = 4000) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: ms }, (res) => {
      let s = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { s += d; });
      res.on('end', () => { try { resolve({ ok: res.statusCode === 200, json: JSON.parse(s) }); } catch (e) { resolve({ ok: false, error: 'bad json' }); } });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
    req.on('error', (e) => resolve({ ok: false, error: e.code || e.message }));
  });
}
// whitelist: never any token / key / fingerprint field
function tokenFields(j) {
  if (!j || typeof j !== 'object') return null;
  return { connector: j.connector ?? null, valid: j.valid ?? null, hoursLeft: j.hoursLeft ?? null, expiresAtIST: j.expiresAtIST ?? null };
}
const MARK = 'usage-limited: local summary';
const yesNo = (v) => (v === true ? 'હા' : v === false ? 'ના' : '—');

function buildTokenSummary({ now, token, health, state }) {
  const hm = fmtLocal(now).slice(11, 16);
  const t = token;
  const head = `- ${hm} Token check ${dayOf(now)} (${MARK}, Claude not called; limit until ${state && state.resetAt || '?'}): `;
  if (!t) return { line: `${head}bot not answering (${health && health.ok ? 'healthz ok, token route failed' : 'healthz failed'})`, attention: true };
  const attention = t.valid !== true || (typeof t.hoursLeft === 'number' && t.hoursLeft <= 2);
  return { line: `${head}valid=${t.valid}, ${t.hoursLeft} h left, expires ${t.expiresAtIST}, connector ${t.connector}${attention ? ' — NEEDS ATTENTION' : ''}`, attention };
}

/** the owner's budget line (2026-10-13): "Bot calls today" from GET /api/api-calls/today byGroup; null → "—" (never 0) */
function budgetLine(calls) {
  const g = calls && calls.byGroup;
  if (!g || !g.bot) return '- Bot calls today (Dhan): — (counter not readable)';
  const f = (x) => (x && x.used != null ? x.used.toLocaleString('en-IN') : '—');
  const s = (x) => (x && x.share != null ? x.share.toLocaleString('en-IN') : '—');
  return `- Bot calls today (Dhan): ${f(g.bot)} / ${s(g.bot)}${g.bot.over ? ' ⚠ ભાગ કરતાં વધુ' : ''} · S1 tools ${f(g.tools)} / ${s(g.tools)} · S3 ${f(g.s3)} / ${s(g.s3)} · કુલ ${calls.total != null ? calls.total.toLocaleString('en-IN') : '—'} / ${calls.limit != null ? calls.limit.toLocaleString('en-IN') : '—'}`;
}
function buildReportSummary({ now, stats, state, token, health, parts, commits, calls = null }) {
  const d = dayOf(now);
  const s = stats.sessions;
  const L = [];
  L.push('');
  L.push(`## ${d} ${fmtLocal(now).slice(11, 16)} — ${MARK} (Claude ચલાવ્યું નથી)`);
  L.push('');
  L.push(`Claude ની usage limit ચાલુ છે (ફરી ખૂલશે: ${state && state.resetAt || '?'}). એટલે આ ટૂંકો આપમેળે બનેલો સાર છે; પૂરો 8 ભાગનો રિપોર્ટ limit ખૂલ્યા પછી.`);
  L.push('');
  L.push(`- Bot: ${health && health.ok ? `ચાલુ (uptime ${Math.round((health.json.uptimeSec || 0) / 60)} મિનિટ)` : 'જવાબ નથી આપતું'}`);
  L.push(`- Token: valid ${yesNo(token && token.valid)}, બાકી ${token && token.hoursLeft != null ? token.hoursLeft : '—'} કલાક`);
  L.push(budgetLine(calls));
  L.push(`- ઓટો-રન આજે (Claude runs): S1 ${s.S1.today.runs}, S2 ${s.S2.today.runs}, S3 ${s.S3.today.runs} · 7 દિવસ: S1 ${s.S1.week.runs}, S2 ${s.S2.week.runs}, S3 ${s.S3.week.runs}`);
  L.push(`- Usage limit: આજે ${stats.total.today.usageLimited} run limit માં, ${stats.total.today.skippedUsageLimit} loop skip · 7 દિવસ: ${stats.total.week.usageLimited} / ${stats.total.week.skippedUsageLimit}`);
  L.push(`- Timeout આજે: ${stats.total.today.timedOut} · ભૂલ (exit ≠ 0) આજે: ${stats.total.today.failed}`);
  if (stats.accessBlocked) L.push(`- Claude access બંધ (organization setting, usage limit નહીં): આજે ${stats.accessBlocked.today} run, 7 દિવસ ${stats.accessBlocked.week}`);
  L.push(`- આજના local commits: ${commits == null ? '—' : commits}`);
  L.push('- S2 / S3 નો 16:50 ભાગ (MAILBOX, જેમ છે તેમ):');
  if (parts.length) for (const p of parts) L.push(`  - ${p.slice(0, 400)}`);
  else L.push('  - S2/S3 નો ભાગ મળ્યો નથી');
  L.push('');
  return L.join('\n');
}

function countTasks(tasksText) {
  const by = {};
  for (const line of String(tasksText || '').split(/\r?\n/)) {
    const c = line.split('|').map((x) => x.trim());
    if (c.length < 7 || !/^T\d+$/.test(c[1]) || !/^S[123]$/.test(c[2])) continue;
    const st = c[5] || '?';
    by[c[2]] = by[c[2]] || {};
    by[c[2]][st] = (by[c[2]][st] || 0) + 1;
  }
  return by;
}

function buildPlanSummary({ now, state, taskCounts }) {
  const d = dayOf(now);
  const L = [];
  L.push('');
  L.push(`Nightly plan ${d} ${fmtLocal(now).slice(11, 16)} (${MARK}, Claude not called; limit until ${state && state.resetAt || '?'}): no new TASKS rows tonight; sessions continue their existing TODO rows by priority.`);
  for (const s of ['S1', 'S2', 'S3']) {
    const c = taskCounts[s] || {};
    const keys = ['TODO', 'DOING', 'BLOCKED', 'WAITING-OWNER', 'WAITING-MARKET', 'REVIEW'];
    L.push(`- ${s}: ${keys.map((k) => `${k} ${c[k] || 0}`).join(', ')}`);
  }
  L.push('');
  return L.join('\n');
}

function mailboxParts(text, day) {
  return String(text || '').split(/\r?\n/).filter((l) => l.startsWith(day) && /\|\s*S[23]\s*→\s*S1\s*\|\s*daily report part/i.test(l));
}

function commitsToday(day) {
  try {
    const r = spawnSync('git', ['log', `--since=${day} 00:00`, '--oneline'], { cwd: REPO, encoding: 'utf8', timeout: 15000 });
    if (r.status !== 0) return null;
    return r.stdout.split(/\r?\n/).filter(Boolean).length;
  } catch (_) { return null; }
}

function readState(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, STATE_FILE), 'utf8')); } catch (_) { return null; }
}

async function runLocal({ dir, job, now, sim }) {
  const state = readState(dir);
  const d = dayOf(now);
  const localDir = path.join(dir, 'local');
  fs.mkdirSync(localDir, { recursive: true });
  const file = path.join(localDir, `${d}-${job}.md`);
  const wrote = [];
  const team = (rel, text) => {   // team files only in real runs; a simulation never touches them
    if (sim) return;
    fs.appendFileSync(path.join(REPO, rel), text, 'utf8');
    wrote.push(rel);
  };
  const health = await getJson('http://localhost:3000/healthz');
  const tokRes = await getJson('http://localhost:3000/api/broker/token-status');
  const token = tokRes.ok ? tokenFields(tokRes.json) : null;
  const hm = fmtLocal(now).slice(11, 16);
  let body;
  if (job === 'TOKEN') {
    const t = buildTokenSummary({ now, token, health, state });
    body = `${t.line}\n`;
    team('PROGRESS-S1.md', body);
    if (t.attention) team('MAILBOX.md', `${d} ${hm} | S1 → S1, S2 | token | ${MARK}: token ને ધ્યાન જોઈએ (${token ? `valid=${token.valid}, ${token.hoursLeft} h` : 'bot જવાબ નથી આપતું'}); bot પોતે token બદલે છે — credential ને હાથ નથી લગાડ્યો\n`);
  } else if (job === 'REPORT') {
    const stats = computeStats(readRuns(dir), d, readAccessBlocked(dir));
    let mb = '';
    try { mb = fs.readFileSync(path.join(REPO, 'MAILBOX.md'), 'utf8'); } catch (_) { /* none */ }
    const callsRes = await getJson('http://localhost:3000/api/api-calls/today');
    body = buildReportSummary({ now, stats, state, token, health, parts: mailboxParts(mb, d), commits: commitsToday(d), calls: callsRes.ok ? callsRes.json : null });
    team('DAILY-REPORT.md', body);
  } else if (job === 'PLAN') {
    let tasks = '';
    try { tasks = fs.readFileSync(path.join(REPO, 'TASKS.md'), 'utf8'); } catch (_) { /* none */ }
    body = buildPlanSummary({ now, state, taskCounts: countTasks(tasks) });
    team('PROGRESS-S1.md', body);
    team('MAILBOX.md', `${d} ${hm} | S1 → S2, S3 | nightly plan | ${MARK} — Claude not called (limit until ${state && state.resetAt || '?'}); no new rows; continue existing TODO rows\n`);
  } else {
    throw new Error(`unknown job ${job}`);
  }
  fs.appendFileSync(file, body, 'utf8');
  return { ok: true, job, file: path.relative(REPO, file), wrote, sim: Boolean(sim), tokenOk: Boolean(token), botOk: Boolean(health.ok) };
}

/* ---------- CLI ---------- */
function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : '1';
      o[k] = v;
    }
  }
  return o;
}
const ascii = (o) => JSON.stringify(o).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const a = args(rest);
  const dir = path.resolve(REPO, a.dir || 'logs/sessions');
  const now = a.now ? parseLocal(a.now) : new Date();
  if (cmd === 'decide') {
    process.stdout.write(ascii(decide({ now, state: readState(dir), neverSkip: a['never-skip'] === '1', policy: a.policy === 'skip' ? 'skip' : 'retry' })) + '\n');
  } else if (cmd === 'detect') {
    let text = '';
    try { text = fs.readFileSync(a.log, 'utf8'); } catch (_) { /* no log = no detection */ }
    const r = detectUsageLimit({ text, exitCode: Number(a.exit), now });
    if (r.limited) {
      fs.mkdirSync(dir, { recursive: true });
      const st = { limited: true, detectedAt: fmtLocal(now), session: a.session || null, prompt: a.prompt || null, task: a.task || null, log: a.log ? path.basename(a.log) : null, message: r.message, resetAt: r.resetAt, resetSource: r.resetSource };
      fs.writeFileSync(path.join(dir, STATE_FILE), JSON.stringify(st, null, 2) + '\n', 'utf8');
    } else if (r.accessBlocked) {
      fs.mkdirSync(dir, { recursive: true });
      const row = { at: fmtLocal(now), session: a.session || null, prompt: a.prompt || null, task: a.task || null, log: a.log ? path.basename(a.log) : null, message: r.message };
      fs.appendFileSync(path.join(dir, ACCESS_FILE), JSON.stringify(row) + '\n', 'utf8');
    }
    process.stdout.write(ascii(r) + '\n');
  } else if (cmd === 'local') {
    process.stdout.write(ascii(await runLocal({ dir, job: String(a.job || '').toUpperCase(), now, sim: a.sim === '1' })) + '\n');
  } else if (cmd === 'stats') {
    const day = a.day || dayOf(now);
    const st = computeStats(readRuns(dir), day, readAccessBlocked(dir));
    if (a.text) process.stdout.write(formatStatsText(st, readState(dir), now).replace(/[^\x00-\x7e]/g, '?') + '\n');
    else process.stdout.write(ascii(st) + '\n');
  } else {
    process.stdout.write(ascii({ ok: false, error: 'usage: decide | detect | local | stats' }) + '\n');
    process.exitCode = 2;
  }
}

if (require.main === module) {
  main().catch((e) => { process.stdout.write(ascii({ ok: false, error: String(e && e.message || e) }) + '\n'); process.exitCode = 1; });
}

module.exports = {
  CLAUDE_LIMIT_RE, CLAUDE_ACCESS_RE, readAccessBlocked, budgetLine, outputLines, parseResetAt, defaultResetAt, detectUsageLimit, decide,
  computeStats, formatStatsText, buildTokenSummary, buildReportSummary, buildPlanSummary,
  countTasks, mailboxParts, tokenFields, fmtLocal, parseLocal, MARK,
};
