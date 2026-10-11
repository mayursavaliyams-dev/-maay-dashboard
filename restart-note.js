'use strict';
/**
 * restart-note — "the PC restarted: resume the autopilot" (owner order 2026-10-11, STEP 1).
 *
 * The S1 / S2 Claude Code sessions (and their hourly schedules) live only while their VS Code windows are open. When
 * the PC restarts, the bot comes back by itself (at-logon task) but the sessions do not, and nothing told the owner.
 *
 *   startupCheck({ engine })   at the bot's start (alerts-engine.mount, like config-guard / token-sources): if the
 *                              previous run did NOT shut down cleanly, or the machine has been up < 15 min (a PC
 *                              restart), raise ONE P4 alert `pcRestart` through the alerts engine and append one line
 *                              to data/logs/restart-notes.jsonl (the DAILY-REPORT writer reads it).
 *   GET /api/restart-notes     the last notes (newest first) + this start's decision.
 *
 * "Clean" = boot-reasons.js's marker data/logs/last-shutdown.json exists and has not been consumed by an earlier boot.
 * This module only READS the marker (boot-reasons.recordBoot consumes it later in server.js). A missing marker means
 * the previous run did not pass through the graceful handler (power loss, taskkill /F, crash) — or no T36 marker yet.
 * No broker call, no order code.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const sw = require('./safe-write.js');

const RULE_ID = 'pcRestart';
const UPTIME_MIN = 15;
const DEFAULTS = { logDir: process.env.RESTART_NOTES_DIR || path.join(__dirname, 'data', 'logs') };
const notesFile = (logDir) => path.join(logDir, 'restart-notes.jsonl');
const IST = 330 * 60000;
const istText = (ms) => { const d = new Date(ms + IST); return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} IST`; };

/** read (never consume) the previous run's clean-shutdown marker → { clean, why, marker } */
function previousExit(logDir) {
  let m;
  try { m = sw.readJsonSync(path.join(logDir, 'last-shutdown.json'), { fallback: null }); }
  catch (e) { return { clean: false, why: `marker unreadable: ${String(e.message).slice(0, 120)}`, marker: null }; }
  if (!m) return { clean: false, why: 'no clean-shutdown marker (power loss, taskkill /F, crash — or the first start with boot-reasons)', marker: null };
  if (m.consumedBy) return { clean: false, why: `the last marker was already used by boot ${m.consumedBy}: the run after it did not shut down cleanly`, marker: m };
  return { clean: true, why: `clean shutdown (${m.signal || 'signal unknown'}) at ${m.at || '?'}`, marker: m };
}

/** the decision, pure: { raise, reasons[], machineBootAt, pcRestart, uncleanExit } */
function decide({ now, uptimeSec, exit }) {
  const pcRestart = Number.isFinite(uptimeSec) && uptimeSec < UPTIME_MIN * 60;
  const uncleanExit = !exit.clean;
  const reasons = [];
  if (pcRestart) reasons.push(`machine up ${Math.round(uptimeSec / 60)} min (< ${UPTIME_MIN}): the PC restarted`);
  if (uncleanExit) reasons.push(`previous bot run: ${exit.why}`);
  return { raise: pcRestart || uncleanExit, reasons, pcRestart, uncleanExit, machineBootAt: Number.isFinite(uptimeSec) ? new Date(now - uptimeSec * 1000).toISOString() : null };
}

function buildAlert(d, now) {
  const at = d.pcRestart && d.machineBootAt ? Date.parse(d.machineBootAt) : now;
  const what = d.pcRestart ? 'PC restarted' : 'Bot restarted after an unclean stop';
  return {
    rule: RULE_ID, priority: 'P4', tag: 'INDEX', subject: 'autopilot',
    title: `Resume autopilot: ${what} at ${istText(at)} — open the S1/S2 Claude Code sessions`,
    fields: { extra2: d.reasons, extra3: ['The bot restarts itself; the S1 / S2 sessions and their hourly schedules do not.'] },
    gu: `PC/બોટ ફરી શરૂ થયું (${istText(at)}) — S1 અને S2 Claude Code સેશન ફરી ખોલો, નહીં તો ઓટોપાયલટ બંધ રહેશે.`,
    onceKey: `pcRestart|${now}`,
  };
}

let LAST = null;
/**
 * @param {object} deps { engine, logDir, now, uptimeSec, log }
 * @returns {object} { at, raise, reasons, alert, noteWritten }
 */
function startupCheck(deps = {}) {
  const log = deps.log || console;
  const logDir = deps.logDir || DEFAULTS.logDir;
  const now = deps.now == null ? Date.now() : deps.now;
  const uptimeSec = deps.uptimeSec == null ? Math.round(os.uptime()) : deps.uptimeSec;
  const exit = previousExit(logDir);
  const d = decide({ now, uptimeSec, exit });
  const r = { at: new Date(now).toISOString(), ...d, uptimeSec, previousExit: exit.why, alert: null, noteWritten: false };
  if (d.raise) {
    const cand = buildAlert(d, now);
    let a = null;
    if (deps.engine && typeof deps.engine.emit === 'function') {
      try { a = deps.engine.emit(cand, now); }
      catch (e) { log.warn(`[restart-note] P4 alert NOT raised (${e.message})`); }
    }
    r.alert = a ? { id: a.id, title: a.title, held: a.held || null } : { title: cand.title, notEmitted: deps.engine ? 'engine.emit returned null (rule off or deduped)' : 'no alerts engine' };
    const line = { at: r.at, kind: d.pcRestart ? 'PC_RESTART' : 'UNCLEAN_EXIT', title: cand.title, reasons: d.reasons, machineBootAt: d.machineBootAt, uptimeSec, alertId: a ? a.id : null };
    try { fs.mkdirSync(logDir, { recursive: true }); fs.appendFileSync(notesFile(logDir), JSON.stringify(line) + '\n'); r.noteWritten = true; }
    catch (e) { log.warn(`[restart-note] restart-notes.jsonl NOT written: ${e.message}`); }
    log.warn(`[restart-note] ${cand.title} (${d.reasons.join('; ')})`);
  } else log.log(`[restart-note] clean restart, machine up ${Math.round(uptimeSec / 60)} min — no note`);
  LAST = r;
  return r;
}

/** newest-first notes; bad lines counted, never thrown */
function readNotes({ logDir = DEFAULTS.logDir, limit = 20 } = {}) {
  let text = '';
  try { text = fs.readFileSync(notesFile(logDir), 'utf8'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; return { rows: [], total: 0, invalidLines: 0 }; }
  const rows = []; let bad = 0;
  for (const l of text.split('\n')) { if (!l.trim()) continue; try { rows.push(JSON.parse(l)); } catch (e) { bad++; } }
  const lim = Math.max(1, Math.min(500, parseInt(limit, 10) || 20));
  return { rows: rows.slice(-lim).reverse(), total: rows.length, invalidLines: bad };
}

function mount(app, opts = {}) {
  const logDir = opts.logDir || DEFAULTS.logDir;
  app.get('/api/restart-notes', (req, res) => {
    try { res.json({ ok: true, file: 'data/logs/restart-notes.jsonl', startup: LAST, ...readNotes({ logDir, limit: req.query && req.query.limit }) }); }
    catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
}

module.exports = { startupCheck, decide, previousExit, buildAlert, readNotes, mount, RULE_ID, UPTIME_MIN, last: () => LAST };
