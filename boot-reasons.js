'use strict';
/**
 * boot-reasons — one row per server start, so "who restarted the bot?" has an answer (T36, docs/228 "T36").
 *
 * Why: on 2026-10-11 the bot came back at 21:05 IST and nobody in the repo could say why. The answer was in
 * the Windows System event log (the owner powered the PC off/on from the Start menu six times 20:16-20:57; the
 * at-logon task ran start-bot.bat at 21:05:20), not in anything the bot wrote. This module makes the bot write it.
 *
 *   recordBoot()          at startup: appends { at, bootId, pid, ppid, parentName, grandparentName, startedBy,
 *                         startedByBasis, machineUptimeSec, launcherBanner, lastExitHint } to data/logs/boot-reasons.jsonl
 *   markCleanShutdown(s)  from server.js _gracefulShutdown: writes data/logs/last-shutdown.json (atomic, safe-write)
 *                         so the NEXT boot can say whether the previous run ended cleanly (and on which signal)
 *   mount(app)            GET /api/boot-reasons?limit=N  (read only, newest first, default 20, max 500)
 *
 * Honest by construction: a field nobody can know is null, never a guess dressed as a fact. `startedBy` comes
 * from an explicit env var when a launcher sets one (ANTIGRAVITY_STARTED_BY), otherwise it is an INFERENCE and
 * `startedByBasis` says what it was inferred from. A missing clean-shutdown marker means "the previous run did not
 * pass through the graceful handler" (taskkill /F, crash, power loss) — or this is the first boot with T36.
 *
 * No broker call, no order code. Parent-process names come from ONE PowerShell CIM query, run asynchronously
 * after start (5 s timeout) so boot is never slowed; the row is appended when it returns (names null on failure).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const sw = require('./safe-write.js');

const ROOT = __dirname;
const DEFAULTS = {
  logDir: path.join(ROOT, 'data', 'logs'),
};
const fileOf = (logDir) => path.join(logDir, 'boot-reasons.jsonl');
const markerOf = (logDir) => path.join(logDir, 'last-shutdown.json');

let _current = null;           // { bootId, at, pid } of THIS process
const _errors = [];            // last few failures, shown by the API (a failure is never silent)
function _note(where, e) {
  const msg = `${where}: ${String((e && e.message) || e).slice(0, 200)}`;
  _errors.push({ at: new Date().toISOString(), msg });
  if (_errors.length > 10) _errors.shift();
  console.warn('[boot-reasons]', msg);
}

/** the last LAUNCH banner of start-bot.ps1 (launcher.log), if it is within `withinMs` of now */
function _launcherBanner(logDir, nowMs, withinMs = 180e3) {
  const f = path.join(logDir, 'launcher.log');
  let text;
  try {
    const st = fs.statSync(f);
    const fd = fs.openSync(f, 'r');
    try {
      const len = Math.min(st.size, 4096);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, st.size - len);
      text = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
  } catch (e) { if (e.code !== 'ENOENT') _note('launcher.log read', e); return null; }
  const all = [...text.matchAll(/LAUNCH (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?: reason=([^\r\n]*))?/g)];
  if (!all.length) return null;
  const m = all[all.length - 1];
  // launcher.log times are local wall-clock (the PC runs IST); parse as IST explicitly
  const ms = Date.parse(`${m[1]}T${m[2]}+05:30`);
  if (!Number.isFinite(ms)) return null;
  /* reason = what start-bot.ps1 -Reason said (logon task / 08:50 task / watchdog / manual); null on an older banner */
  return { at: `${m[1]} ${m[2]} IST`, ageMs: nowMs - ms, recent: Math.abs(nowMs - ms) <= withinMs, reason: m[3] ? m[3].trim() : null };
}

/** read and consume the previous run's clean-shutdown marker */
function _lastExitHint(logDir, bootId) {
  const f = markerOf(logDir);
  let m;
  try { m = sw.readJsonSync(f, { fallback: null }); }
  catch (e) { _note('last-shutdown.json read', e); return { clean: null, hint: `marker unreadable: ${e.message}` }; }
  if (!m || m.consumedBy) {
    return { clean: false, hint: 'no fresh clean-shutdown marker: the previous run did not pass through the graceful handler (taskkill /F, crash, power loss) or this is the first boot with T36' };
  }
  try { sw.writeJsonSync(f, { ...m, consumedBy: bootId, consumedAt: new Date().toISOString() }); }
  catch (e) { _note('last-shutdown.json consume', e); }
  return { clean: true, signal: m.signal || null, at: m.at || null, pid: m.pid || null, bootId: m.bootId || null, uptimeSec: m.uptimeSec == null ? null : m.uptimeSec };
}

/** parent + grandparent process names via one CIM query (Windows); cb(err, {parentName, grandparentName}) */
function _parentNames(ppid, cb, { timeoutMs = 5000, exec = execFile, platform = process.platform } = {}) {
  if (platform !== 'win32' || !Number.isInteger(ppid) || ppid <= 0) return cb(null, { parentName: null, grandparentName: null });
  const ps = `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${ppid}";` +
    `$g=$null; if($p){$g=Get-CimInstance Win32_Process -Filter ("ProcessId="+$p.ParentProcessId)};` +
    `@{parentName=$(if($p){$p.Name}else{$null}); parentCmd=$(if($p){$p.CommandLine}else{$null}); grandparentName=$(if($g){$g.Name}else{$null}); grandparentPid=$(if($p){$p.ParentProcessId}else{$null})} | ConvertTo-Json -Compress`;
  exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
    if (err) return cb(err, { parentName: null, grandparentName: null });
    try {
      const o = JSON.parse(String(stdout).trim() || '{}');
      cb(null, { parentName: o.parentName || null, parentCmd: o.parentCmd ? String(o.parentCmd).slice(0, 200) : null,
        grandparentName: o.grandparentName || null, grandparentPid: o.grandparentPid || null });
    } catch (e) { cb(e, { parentName: null, grandparentName: null }); }
  });
}

/** best-effort "who started me" — explicit env first, otherwise an inference that names its basis */
function inferStartedBy({ env = process.env, parentName, grandparentName, parentCmd, machineUptimeSec, launcherBanner }) {
  if (env.ANTIGRAVITY_STARTED_BY) return { startedBy: String(env.ANTIGRAVITY_STARTED_BY).slice(0, 80), startedByBasis: 'env ANTIGRAVITY_STARTED_BY' };
  if (env.pm_id !== undefined || env.PM2_HOME) return { startedBy: 'pm2', startedByBasis: 'pm2 env vars present' };
  const gp = String(grandparentName || '').toLowerCase();
  const pc = String(parentCmd || '').toLowerCase();
  const viaLauncher = gp === 'wmiprvse.exe' || (launcherBanner && launcherBanner.recent);
  if (viaLauncher) {
    const fresh = Number.isFinite(machineUptimeSec) && machineUptimeSec < 600;
    return {
      startedBy: fresh ? 'start-bot.ps1 after a machine boot (at-logon task AntigravityBot-Server, Estimated)' : 'start-bot.ps1 launcher (task, watchdog or manual start-bot.bat / restart: Estimated)',
      startedByBasis: [gp === 'wmiprvse.exe' ? 'grandparent WmiPrvSE.exe = start-bot.ps1 detached start' : null,
        launcherBanner && launcherBanner.recent ? `launcher.log LAUNCH ${launcherBanner.at}` : null,
        `machine uptime ${machineUptimeSec}s`].filter(Boolean).join('; '),
    };
  }
  if (pc.includes('start.bat')) return { startedBy: 'START.bat (manual, attached window)', startedByBasis: 'parent command line' };
  if (gp === 'explorer.exe' || gp.endsWith('code.exe') || gp === 'windowsterminal.exe') return { startedBy: `manual from a shell (${grandparentName})`, startedByBasis: 'grandparent process name' };
  return { startedBy: null, startedByBasis: parentName ? `unrecognised parent ${parentName}/${grandparentName || '?'}` : 'parent unknown' };
}

function _append(logDir, row) {
  try { fs.mkdirSync(logDir, { recursive: true }); fs.appendFileSync(fileOf(logDir), JSON.stringify(row) + '\n'); return true; }
  catch (e) { _note('boot-reasons.jsonl append', e); return false; }
}

/**
 * record this boot. Returns the bootId synchronously; the row is appended once the parent lookup returns.
 * opts (tests): logDir, now, pid, ppid, env, platform, exec, machineUptimeSec, onWritten(row)
 */
function recordBoot(opts = {}) {
  const logDir = opts.logDir || DEFAULTS.logDir;
  const nowMs = opts.now == null ? Date.now() : opts.now;
  const bootId = crypto.randomBytes(6).toString('hex');
  const pid = opts.pid == null ? process.pid : opts.pid;
  const ppid = opts.ppid == null ? process.ppid : opts.ppid;
  const machineUptimeSec = opts.machineUptimeSec == null ? Math.round(os.uptime()) : opts.machineUptimeSec;
  _current = { bootId, at: new Date(nowMs).toISOString(), pid };
  const lastExitHint = _lastExitHint(logDir, bootId);
  const launcherBanner = _launcherBanner(logDir, nowMs);
  _parentNames(ppid, (err, names) => {
    if (err) _note('parent lookup', err);
    const who = inferStartedBy({ env: opts.env || process.env, ...names, machineUptimeSec, launcherBanner });
    const row = { at: new Date(nowMs).toISOString(), bootId, pid, ppid,
      parentName: names.parentName || null, grandparentName: names.grandparentName || null,
      startedBy: who.startedBy, startedByBasis: who.startedByBasis,
      machineUptimeSec, machineBootAt: new Date(nowMs - machineUptimeSec * 1000).toISOString(),
      launcherBanner, lastExitHint, parentLookupError: err ? String(err.message || err).slice(0, 120) : null };
    _append(logDir, row);
    if (typeof opts.onWritten === 'function') opts.onWritten(row);
  }, { exec: opts.exec, platform: opts.platform });
  return bootId;
}

/** called from the graceful-shutdown handler — synchronous, atomic; never throws */
function markCleanShutdown(signal, opts = {}) {
  const logDir = opts.logDir || DEFAULTS.logDir;
  try {
    fs.mkdirSync(logDir, { recursive: true });
    sw.writeJsonSync(markerOf(logDir), { at: new Date().toISOString(), signal: String(signal || 'unknown'),
      pid: process.pid, bootId: _current ? _current.bootId : null, uptimeSec: Math.round(process.uptime()) });
    return true;
  } catch (e) { _note('last-shutdown.json write', e); return false; }
}

/** newest-first rows; invalid lines counted, never thrown or hidden */
function readBoots({ logDir = DEFAULTS.logDir, limit = 20 } = {}) {
  const lim = Math.max(1, Math.min(500, parseInt(limit, 10) || 20));
  let text = '';
  try { text = fs.readFileSync(fileOf(logDir), 'utf8'); }
  catch (e) { if (e.code !== 'ENOENT') throw e; return { rows: [], total: 0, invalidLines: 0, exists: false }; }
  const rows = []; let invalid = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let o = null;
    try { o = JSON.parse(line); } catch (e) { invalid++; continue; }
    if (o && typeof o === 'object' && o.bootId) rows.push(o); else invalid++;
  }
  return { rows: rows.slice(-lim).reverse(), total: rows.length, invalidLines: invalid, exists: true };
}

function mount(app, opts = {}) {
  const logDir = opts.logDir || DEFAULTS.logDir;
  app.get('/api/boot-reasons', (req, res) => {
    try {
      const r = readBoots({ logDir, limit: req.query && req.query.limit });
      res.json({ ok: true, file: 'data/logs/boot-reasons.jsonl', current: _current, ...r, errors: _errors.slice(),
        note: 'startedBy is an inference unless startedByBasis says env; lastExitHint.clean=false means the previous run did not exit through the graceful handler' });
    } catch (e) { res.status(500).json({ ok: false, error: String(e.message || e).slice(0, 200) }); }
  });
}

module.exports = { recordBoot, markCleanShutdown, readBoots, mount, inferStartedBy, _parentNames, _launcherBanner, current: () => _current };
