'use strict';
/**
 * scanner-watchdog — "bot down" check from OUTSIDE the bot (the bot cannot report its own death).
 * Run by Windows Task Scheduler every 2 minutes (see docs/SCANNER-AUTOSTART.md). Weekdays
 * 08:00–15:35 IST only. Two failed health checks in a row → DOWN is recorded (state file + console);
 * one more line when it is back. Exit code 0 always (a scheduler must not retry-storm).
 * Its Telegram message was REMOVED by the owner (Telegram out of the program 2026-09-14, re-confirmed
 * A16 2026-10-12): the state file data/scanner-watchdog.json is the record.
 */
const path = require('path'); const fs = require('fs'); const http = require('http');
const MC_ = (() => { try { return require('../market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */
const STATE = path.join(__dirname, '..', 'data', 'scanner-watchdog.json');
const IST = 5.5 * 3600e3, t = Date.now(), d = new Date(t + IST), m = d.getUTCHours() * 60 + d.getUTCMinutes(), wd = d.getUTCDay();
if (wd === 0 || wd === 6 || isHol_(d.toISOString().slice(0, 10)) || m < 8 * 60 || m > 15 * 60 + 35) process.exit(0);
const get = () => new Promise((res) => { const r = http.get('http://127.0.0.1:3000/api/ops/health', { timeout: 10000 }, (x) => { x.resume(); res(x.statusCode === 200); }); r.on('timeout', () => { r.destroy(); res(false); }); r.on('error', () => res(false)); });
(async () => {
  let st = { fails: 0, alerted: false }; try { st = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (_) {}
  const up = await get();
  let said = null;
  if (up) { if (st.alerted) said = 'Bot is back (localhost:3000 answers).'; st = { fails: 0, alerted: false }; }
  else { st.fails++; if (st.fails >= 2 && !st.alerted) { said = 'BOT DOWN — localhost:3000 did not answer twice (4 min). Check the PC / power / start-bot.bat.'; st.alerted = true; } }
  try { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify({ ...st, ...(said ? { lastMessage: said } : {}), at: new Date(t).toISOString() })); } catch (_) {}
  console.log(`[watchdog] ${new Date(t).toISOString()} up=${up} fails=${st.fails}${said ? ' — ' + said : ''}`);
  process.exit(0);
})();
