'use strict';
/**
 * ai-intraday — the AI (Gemini, owner's default key) runs ALL DAY (owner 28-11: "all day chalvi joie").
 *
 *   --hourly   Mon–Fri trading days, 09:20 … 15:20 every hour: last hour's ONE-SIDE / EARLY 9:15 / F&O news in
 *              short Gujarati (score 1–10, + / −, CALL / PUT / WAIT, trigger / confirmation / invalidation / no-chase)
 *   --close    Mon–Fri trading days 15:45: the whole day's research (config/daily-ai-research-prompt.md + boards)
 *   --weekend  Sat / Sun 10:00 (also exchange holidays): week summary + next week's events
 *
 * Every run = ONE call to the running bot's read-only research agent (POST /api/ai-agent/run, GET-only tools,
 * 0 Dhan calls, no orders, no settings). INFO_ONLY: the text is a reading aid, not a trade signal.
 *
 * Guards (fail-closed, one log line per run, the scheduled task never crash-loops):
 *   - daily cap 150 provider calls (data/ai-intraday/<day>.json) — Gemini free key has a per-day limit
 *   - wrong day for the mode → SKIP_* ; 429 / quota → RATE_LIMITED (no retry) ; bad key → KEY_INVALID
 *   - bot down → BOT_DOWN ; route missing → ROUTES_MISSING
 * Output: data/ai-intraday/log.jsonl (status only, never a key) + public/ai-intraday-latest.json (last text per
 * mode, static, read by the Home card) . Usage: node tools/ai-intraday.js --hourly|--close|--weekend [--force]
 */
const fs = require('fs');
const path = require('path');
const daily = require('./daily-ai-research');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'data', 'ai-intraday');
const LOG = path.join(DIR, 'log.jsonl');
const LATEST = path.join(ROOT, 'public', 'ai-intraday-latest.json');
const DAY_CAP = 150;
const PROVIDER = process.env.AI_INTRADAY_PROVIDER || 'gemini';
/* 28-11: Google answered HTTP 404 'gemini-2.5-flash is no longer available to new users — use gemini-3.8-flash' */
const MODEL = process.env.AI_INTRADAY_MODEL || 'gemini-flash-lite-latest';   // alias = Google keeps it current; full list: node tools/gemini-models.js

const RULES = 'નિયમ: ફક્ત જોડેલા tool ના ડેટા પરથી જ લખો, દરેક આંકડા પાસે tool id. ડેટા ન હોય ત્યાં "ડેટા મળ્યો નથી" — આંકડો કદી ન બનાવો. '
  + 'દરેક stock માટે: Score 1–10 (પુરાવાની તાકાત, ખાતરી નહીં) · + / − · CALL / PUT / WAIT · trigger / confirmation / invalidation / no-chase. '
  + 'આ INFO_ONLY છે — order નહીં, settings નહીં. સાદું ગુજરાતી, ટૂંકું, tables.';
const MODES = {
  hourly: {
    tools: ['one-side', 'early915', 'fno-news', 'stock-moments'],
    prompt: (now) => `છેલ્લા 1 કલાકનો સાર (${now} IST). 1) ONE-SIDE: હાલ RUNNING / STARTING ટોચના 5 stocks — table. `
      + '2) નવા ONE-SIDE / LATE alerts અને તેમનો NEWS tag. 3) EARLY 9:15 WATCH (હોય તો) હજી ચાલે છે કે અટક્યું. '
      + '4) F&O news જે ઉપરના stocks ને લાગુ પડે. 5) આગલા કલાક માટે 1 વાત જોવી. 12 lines સુધી. ' + RULES,
  },
  close: {
    tools: ['one-side', 'early915', 'master-trades', 'oi-change', 'fno-news', 'nse-events'],
    prompt: () => daily.loadPrompt() + '\n\nવધારામાં: આજના ONE-SIDE / EARLY 9:15 boards (one-side, early915 tools) માંથી શું ચાલ્યું અને શું નહીં. ' + RULES,
  },
  weekend: {
    tools: ['fii-dii', 'nse-events', 'fno-news', 'best-of-best'],
    prompt: () => 'અઠવાડિયાનો સાર અને આવતું અઠવાડિયું. 1) FII / DII / Client ની net position અને ગઈકાલ સામે ફેરફાર (fii-dii) — શું સંકેત. '
      + '2) Ban / near-ban stocks. 3) આવતા અઠવાડિયાની NSE board meetings / results (nse-events) — તારીખ અને symbol. '
      + '4) મોટા F&O news. 5) સોમવારે 09:15 પર જોવાના 5 stocks — કારણ સાથે. 15 lines સુધી. ' + RULES,
  },
};

const istNow = (ms) => new Date((ms || Date.now()) + 19800e3);
const istDay = (ms) => istNow(ms).toISOString().slice(0, 10);
const istHm = (ms) => istNow(ms).toISOString().slice(11, 16);

/** which mode may run now (pure). holidays = Set of YYYY-MM-DD */
function allowed(mode, ms, holidays) {
  const day = istDay(ms), wd = istNow(ms).getUTCDay(), weekend = wd === 0 || wd === 6, holiday = holidays.has(day);
  if (mode === 'weekend') return weekend || holiday ? null : 'SKIP_WEEKDAY';
  if (weekend) return 'SKIP_WEEKEND';
  if (holiday) return 'SKIP_HOLIDAY';
  if (mode === 'hourly') { const t = istHm(ms); if (t < '09:15' || t > '15:35') return 'SKIP_OUTSIDE_SESSION'; }
  return null;
}
function readJson(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return d; } }
function writeJson(f, j) { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + '.tmp'; fs.writeFileSync(t, JSON.stringify(j, null, 2)); fs.renameSync(t, f); }

async function run(opts = {}) {
  const mode = opts.mode, ms = opts.now || Date.now(), day = istDay(ms);
  const say = opts.log || ((row) => { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(LOG, JSON.stringify(row) + '\n'); });
  const base = { at: new Date(ms).toISOString(), day, mode };
  if (!MODES[mode]) { say({ ...base, status: 'BAD_MODE' }); return { status: 'BAD_MODE' }; }
  const skip = opts.force ? null : allowed(mode, ms, opts.holidays || daily.loadHolidays());
  if (skip) { say({ ...base, status: skip }); return { status: skip }; }

  const counterFile = opts.counterFile || path.join(DIR, day + '.json');
  const counter = readJson(counterFile, { day, calls: 0 });
  if (counter.calls >= DAY_CAP) { say({ ...base, status: 'DAY_CAP', calls: counter.calls }); return { status: 'DAY_CAP' }; }
  counter.calls += 1; (opts.writeJson || writeJson)(counterFile, counter);   // count BEFORE the call: a crash still counts

  const m = MODES[mode];
  const r = await (opts.http || daily.postRun)({ prompt: m.prompt(istHm(ms)), toolIds: m.tools, provider: PROVIDER, model: MODEL,
    taskId: 'ai-' + mode + '-' + day + '-' + istHm(ms).replace(':', '') });
  const j = r.json || {};
  let status;
  if (r.netError || r.httpStatus === null) status = 'BOT_DOWN';
  else if (r.httpStatus === 404) status = 'ROUTES_MISSING';
  else if (j.ok) status = 'DONE';
  else {
    const e = String((j.status || '') + ' ' + (j.error || '') + ' ' + (j.note || ''));
    status = /429|quota|RESOURCE_EXHAUSTED|rate.?limit/i.test(e) ? 'RATE_LIMITED' : /HTTP_404|not found for API|no longer available/i.test(e) ? 'MODEL_NOT_FOUND' : /NO_KEY|401|403|API key|authentication/i.test(e) ? 'KEY_INVALID' : /TIMEOUT/i.test(e) ? 'TIMEOUT' : 'FAILED';
  }
  const row = { ...base, status, taskId: j.taskId || null, provider: PROVIDER, model: MODEL, calls: counter.calls,
    tokensIn: j.usage ? j.usage.inputTokens : null, tokensOut: j.usage ? j.usage.outputTokens : null,
    note: status === 'DONE' ? null : String(r.netError || j.error || j.note || j.status || '').slice(0, 200) };
  say(row);
  const latest = readJson(opts.latestFile || LATEST, { infoOnly: true, modes: {} });
  latest.runs = (Array.isArray(latest.runs) ? latest.runs : []).concat([{ at: row.at, mode, status, note: row.note }]).slice(-20);   // page shows the last runs, failures included
  if (!(status === 'DONE' && j.output)) (opts.writeJson || writeJson)(opts.latestFile || LATEST, latest);
  if (status === 'DONE' && j.output) {
    latest.infoOnly = true; latest.updatedAt = new Date(ms).toISOString();
    latest.note = 'AI (' + PROVIDER + ') reading aid from the bot\'s own boards — INFO_ONLY, not a trade signal.';
    latest.modes = latest.modes || {};
    latest.modes[mode] = { at: new Date(ms).toISOString(), day, hm: istHm(ms), taskId: j.taskId, text: String(j.output).slice(0, 8000) };
    (opts.writeJson || writeJson)(opts.latestFile || LATEST, latest);
  }
  return { status, taskId: j.taskId };
}

if (require.main === module) {
  const a = process.argv.slice(2), mode = (a.find((x) => /^--(hourly|close|weekend)$/.test(x)) || '').slice(2);
  run({ mode, force: a.includes('--force') }).then((r) => console.log('[ai-intraday] ' + (mode || '?') + ' ' + r.status + (r.taskId ? ' (task ' + r.taskId + ')' : '')))
    .catch((e) => { try { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), mode, status: 'RUNNER_ERROR', note: String(e && e.message || e).slice(0, 200) }) + '\n'); } catch (_) { /* last resort */ } console.error('[ai-intraday] runner error'); });
}
module.exports = { run, allowed, MODES, DAY_CAP };
