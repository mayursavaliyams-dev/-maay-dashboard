'use strict';
/**
 * master-task — ONE page with every open job of the bot: what is done, what is left, who does it, when
 * to check it, and which page shows it (owner, 04-10-2026: "make one main task ready").
 *
 * The list lives here (TASKS) so it is versioned with the code; the owner's ticks live in
 * data/master-task/state.json (done / not done, when, a note). The page runs each task's live CHECK
 * against the bot's own API (news report built? minutes recorded? feeds healthy?)
 * so "done" is shown from the data, not only from a tick. Read only; no order code.
 */
const fs = require('fs');
const path = require('path');

/* group: today = next trading session · expiry = expiry week 21–27 Oct · owner = only the owner can do it ·
   build = next things to build · done = finished (03-10 / 04-10) */
const TASKS = [
  { id: 'news-0600', group: 'today', title: '06:00 news report uses the News Panel (all NSE filings + full text)', by: 'bot', due: '2026-10-05', page: '/news-speed.html', check: 'newsReport', how: 'Section 6: "Sources used: News Panel …" line, and "Full text" under the headlines.' },
  { id: 'blast-rec', group: 'today', title: 'Blast Watch records every minute from 09:15', by: 'bot', due: '2026-10-05', page: '/blast-watch.html', check: 'blastRecording', how: 'After 09:30 "Minutes recorded today" must grow every minute.' },
  { id: 'feeds', group: 'today', title: 'Live feeds: Upstox first, Dhan for the rest, no 429 refusals, low REST share', by: 'bot', due: '2026-10-05', page: '/data-panel.html', check: 'feedsHealthy', how: 'Data Panel → no HIGH issue during market hours; "prices by source" mostly Upstox / Dhan feed.' },
  { id: 'oi-live', group: 'today', title: 'OI Panel Live tab fills during market hours', by: 'bot', due: '2026-10-05', page: '/oi-panel.html', check: 'oiLive', how: 'Live (today) tab shows build-up counts after 09:30.' },
  { id: 'btst-out', group: 'today', title: 'BTST picks of 01-10: how did they do on 05-10', by: 'me', due: '2026-10-05', page: '/orb-scanner.html', check: 'btstPicks', how: 'Compare each pick\'s next-day high / close with the score it had.' },
  { id: 'news-live', group: 'today', title: 'News Panel during market hours: every source OK, full text keeps coming', by: 'bot', due: '2026-10-05', page: '/news-panel.html', check: 'newsPanel', how: 'Source cards all OK; "full text" count grows.' },
  { id: 'exp-week', group: 'expiry', title: 'Expiry week 21–27 Oct: watch Blast Watch alerts (most 5x / 26x come these 5 sessions)', by: 'owner', due: '2026-10-21', page: '/blast-watch.html', check: 'blastExpiry', how: 'BLAST / 3x / 5x alerts on the page and in the inbox; the page lists every contract ×2 in 15 min.' },
  { id: 'hour-table', group: 'expiry', title: 'After 27-10: read "At which hour" — the hour the big moves come', by: 'me', due: '2026-10-27', page: '/blast-watch.html', check: 'blastHours', how: 'At least one expiry day recorded; then test the Blast score rule on the recorded minutes.' },
  { id: 'roll-nov', group: 'expiry', title: 'Expiry roll to November (bot does it on 27-10 from 17:30)', by: 'bot', due: '2026-10-27', page: '/opt-watch.html', check: 'expiryRoll', how: 'Watchlist 2940 shows expiry 2026-11-23 (24-11 is a holiday) after the roll.' },
  { id: 'req-pc', group: 'owner', title: 'Scheduled 06:00 report task: turn on "Require this computer"', by: 'owner', due: null, page: null, check: null, how: 'Claude desktop app → the scheduled task → settings.' },
  { id: 'kite-nov', group: 'owner', title: 'After 27-10: move Kite / Upstox watchlists to November contracts (not "Watchlist 1" / "F&O JZ")', by: 'owner', due: '2026-10-28', page: '/opt-watch.html', check: null, how: 'Use the new 2940 list the bot writes on 27-10.' },
  { id: 'big-day', group: 'build', title: 'Step 2: what showed the evening before a big-move day (Nifty gap, VIX, FII, world markets)', by: 'me', due: null, page: '/big-multiplier.html', check: null, how: '33.5 % of all 5x came on 5 % of the days — can those days be seen early?' },
  { id: 'scorecard', group: 'build', title: 'Weekly scorecard of every signal (BTST, Blast, News)', by: 'me', due: null, page: null, check: null, how: 'One table: signals given, came true, average move.' },
  { id: 'ucl', group: 'build', title: 'UCL / LCL once a day for the 2940', by: 'me', due: null, page: '/opt-watch.html', check: null, how: '' },
  { id: 'itc', group: 'build', title: 'ITC strikes check in the 2940 list', by: 'me', due: null, page: '/opt-watch.html', check: null, how: '' },
  { id: 'oi-ideas', group: 'build', title: 'OI ideas 2–8: index OI, FII participant OI, build-up streak, delivery %, S/R alerts, OI spike, rollover / max pain', by: 'me', due: null, page: '/oi-panel.html', check: null, how: '' },
  { id: 'd-dhan', group: 'done', title: 'Dhan calls cut (444 → 39 per minute) — candle cache, shared calls', by: 'me', doneAt: '2026-10-03', page: '/data-panel.html' },
  { id: 'd-upstox', group: 'done', title: 'Upstox feed first, Dhan for the rest', by: 'me', doneAt: '2026-10-03', page: '/data-panel.html' },
  { id: 'd-roll', group: 'done', title: 'Automatic expiry roll of the 2940 list', by: 'me', doneAt: '2026-10-03', page: '/opt-watch.html' },
  { id: 'd-news', group: 'done', title: 'News Panel: all sources 24×7, Refresh button, full text of every F&O item', by: 'me', doneAt: '2026-10-03', page: '/news-panel.html' },
  { id: 'd-5paisa', group: 'done', title: '5paisa cancelled and removed', by: 'me', doneAt: '2026-10-03', page: null },
  { id: 'd-oi', group: 'done', title: 'OI Panel + 20-session scorecard; BTST shows OI (score unchanged)', by: 'me', doneAt: '2026-10-03', page: '/oi-panel.html' },
  { id: 'd-sort', group: 'done', title: '▲ / ▼ sort on every table', by: 'me', doneAt: '2026-10-03', page: null },
  { id: 'd-rail', group: 'done', title: 'Left list cleaned: duplicates in "Old", clear names', by: 'me', doneAt: '2026-10-03', page: null },
  { id: 'd-report', group: 'done', title: '06:00 report reads the News Panel + SEBI PDFs + NSE XBRL', by: 'me', doneAt: '2026-10-03', page: '/news-speed.html' },
  { id: 'd-bigmult', group: 'done', title: 'Big Multiplier study: how often +400 % / +2500 %, and when', by: 'me', doneAt: '2026-10-03', page: '/big-multiplier.html' },
  { id: 'd-blast', group: 'done', title: 'Blast Watch: premium ×2 in 15 min alert + minute recorder', by: 'me', doneAt: '2026-10-03', page: '/blast-watch.html' },
  { id: 'd-master', group: 'done', title: 'This Master Task page', by: 'me', doneAt: '2026-10-04', page: '/master-task.html' },
  { id: 'fast-check', group: 'build', title: 'After 10 sessions: read the ⚡ Fast alert and EMA stock-alert scorecards (confirmed %, seconds early, +30m hit %) — keep or switch off', by: 'me', due: '2026-10-19', page: '/orb-scanner.html', check: null, how: 'Only a rule until measured; switch off with earlyAlert: false if confirmed % < 50.' },
  { id: 'd-btst-fix', group: 'done', title: 'BTST: rule 7 fixed (no event ≠ WAIT), 5+ sessions to expiry, ATM–3% OTM, sell-at-open line', by: 'me', doneAt: '2026-10-05', page: '/orb-scanner.html' },
  { id: 'd-213', group: 'done', title: '213 F&O stocks / 2982 contracts live; fresh Dhan master (357 contracts were unresolved since 24-09)', by: 'me', doneAt: '2026-10-05', page: '/opt-watch.html' },
  { id: 'd-fast', group: 'done', title: 'Alert speed: ORB evaluated 5 s after the close (was 20 s), signal sent before option/news, lag column; ⚡ Fast alerts (ORB + EMA)', by: 'me', doneAt: '2026-10-05', page: '/orb-scanner.html' },
  { id: 'd-ema-flood', group: 'done', title: 'EMA Cross: one alert per stock per side per 60 min, CALL + PUT, 09:30–15:00, score + scorecard (was 1,373 a day)', by: 'me', doneAt: '2026-10-05', page: '/orb-scanner.html' },
  { id: 'd-agents', group: 'done', title: 'AI Agents: real P&L −₹23,604 first; 39 fake rows (+₹4,09,195) left out with the reason', by: 'me', doneAt: '2026-10-05', page: '/agents.html' },
  { id: 'd-trap', group: 'done', title: 'TRAP deep research (6 months, 213 stocks): failed breakdown → CALL WATCH (big-up odds ~2×), failed breakout up = shakeout (no PUT), re-break → CALL WATCH; OI writer trap = watch only (no daily edge)', by: 'me', doneAt: '2026-10-05', page: '/orb-scanner.html' },
  { id: 'trap-check', group: 'build', title: 'After 10 sessions: compare the live trap watch list (≥1.5% up/down within 60 min) with the 6-month numbers', by: 'me', due: '2026-10-19', page: '/orb-scanner.html', check: null, how: 'Trap watch list card: measured ≥1.5% up vs down per kind.' },
  { id: 'd-stocks-only', group: 'done', title: 'Option ORB: stocks only (indices off); every signal ends with an outcome or NO DATA', by: 'me', doneAt: '2026-10-05', page: '/orb-scanner.html' },
];
const GROUPS = [['improve', 'Improvement tasks — from the Alert Report research (auto, daily 16:20)'], ['today', 'Next trading session (05-10)'], ['expiry', 'Expiry week 21–27 Oct'], ['owner', 'You do it'], ['build', 'Build next'], ['done', 'Done']];

function create(deps = {}) {
  const dir = deps.dir || process.env.MASTER_TASK_DIR || path.join(__dirname, 'data', 'master-task');
  const file = path.join(dir, 'state.json'), now = deps.now || Date.now;
  const read = () => { try { return require('./safe-write').readJsonSync(file); } catch (_) { return {}; } };
  /* owner 29-11: "Master Task nu naam Improvement Task" — the research run (tools/improve-research.js) writes
     data/alert-report/improve.json; its tasks lead the list (group "improve"), ticks are kept like any other task. */
  function improveTasks() {
    let j = null; try { j = require('./safe-write').readJsonSync(deps.improveFile || path.join(__dirname, 'data', 'alert-report', 'improve.json')); } catch (_) { j = null; }
    if (!j || !Array.isArray(j.tasks)) return [];
    const at = Date.parse(j.builtAt), ist = Number.isFinite(at) ? new Date(at + 330 * 60e3).toISOString().slice(0, 16).replace('T', ' ') + ' IST' : '—';
    return j.tasks.map((t) => ({ id: String(t.id), group: 'improve', title: String(t.title), by: t.status === 'FIXED_WAITING' ? 'bot' : 'me', due: null, page: t.page || '/alert-report.html', check: null,
      how: t.how || '', p: t.p, rule: t.rule || null, ruleName: t.ruleName || null, verdict: t.verdict || null, evidence: t.evidence || null, status: t.status || 'OPEN',
      fix: t.fix || null, live: t.fix && t.fix.check ? fixCheck(t.fix.check) : null, researchAt: ist }));
  }
  /* live proof of a fix that is already in the code (read from disk, no API call) */
  function fixCheck(kind) {
    if (kind !== 'stEmaDayLog') return null;
    const dir = deps.stLogDir || path.join(__dirname, 'data', 'stock-paper-supertrend-log');
    let files = []; try { files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).sort(); } catch (_) { files = []; }
    if (!files.length) return { s: 'WAIT', t: 'no day log yet — the first one is written in the next session (alerts from 09:36)' };
    const last = files[files.length - 1]; let n = 0;
    try { n = fs.readFileSync(path.join(dir, last), 'utf8').split('\n').filter(Boolean).length; } catch (_) { n = 0; }
    return { s: n ? 'OK' : 'WAIT', t: files.length + ' day log(s) · ' + last.slice(0, 10) + ': ' + n + ' alerts written' };
  }
  function view() {
    const st = read();
    const ALL = improveTasks().concat(TASKS);
    const tasks = ALL.map((t) => { const s = st[t.id] || {}; const done = s.done != null ? !!s.done : t.group === 'done'; return { ...t, done, doneAt: s.doneAt || t.doneAt || null, note: s.note || null }; });
    return { ok: true, groups: GROUPS, tasks, counts: { open: tasks.filter((t) => !t.done).length, done: tasks.filter((t) => t.done).length } };
  }
  function set(id, { done, note } = {}) {
    if (!TASKS.some((t) => t.id === id) && !improveTasks().some((t) => t.id === id)) throw new Error('no such task');
    const st = read(); const s = st[id] || {};
    if (done != null) { s.done = !!done; s.doneAt = done ? new Date(now()).toISOString().slice(0, 10) : null; }
    if (note != null) s.note = String(note).slice(0, 300);
    st[id] = s; require('./safe-write').writeJsonSync(file, st, { pretty: 1 });   // atomic + mkdir (perf-budget writes)
    return s;
  }
  return { view, set, TASKS, GROUPS };
}

function mount(app, deps = {}) {
  const M = create(deps), local = deps.isLocalNet || deps.isLoopback || (() => true);
  if (app && typeof app.get === 'function') {
    app.get('/api/master-task', (_req, res) => { try { res.json(M.view()); } catch (e) { res.json({ ok: false, error: e.message }); } });
    const bodyOf = (req) => new Promise((resolve) => {
      if (req.body && typeof req.body === 'object' && Object.keys(req.body).length) return resolve(req.body);
      let raw = ''; req.on('data', (c) => { raw += c; if (raw.length > 5000) req.destroy(); }); req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch (_) { resolve({}); } }); req.on('error', () => resolve({}));
    });
    /* a tick from the page: this PC or a phone on the same Wi-Fi only */
    app.post('/api/master-task/set', async (req, res) => {
      if (!local(req)) return res.status(403).json({ ok: false, error: 'only from this PC or a phone on the same Wi-Fi' });
      try { const b = await bodyOf(req); res.json({ ok: true, state: M.set(String(b.id || ''), b) }); } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
    });
  }
  return M;
}

module.exports = mount;
module.exports.create = create;
module.exports.TASKS = TASKS;
module.exports.GROUPS = GROUPS;
