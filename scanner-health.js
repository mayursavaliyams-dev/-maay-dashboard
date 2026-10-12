'use strict';
const MC_ = (() => { try { return require('./market-calendar'); } catch (_) { return null; } })(); const isHol_ = (day) => !!(MC_ && MC_.isHoliday(day));   /* NSE holidays (config/market-holidays.json), 02-10-2026 */
/**
 * scanner-health — watches the live data the scanners depend on and tells the owner
 * (the page; its Telegram copy was removed by the owner 2026-09-14, A16 2026-10-12) the moment something is wrong during market hours:
 *   - Dhan WebSocket feed down for more than 30 s
 *   - option prices older than 60 s (the 2-s poll stopped)
 *   - Dhan token close to expiry (hours left, computed from the token's own date; the token
 *     itself is never read out or shown)
 *   - a burst of broker 429 refusals
 * "Bot down" cannot be reported by the bot itself — tools/scanner-watchdog.js does that from
 * outside (Task Scheduler every 2 minutes).
 */
const IST = 5.5 * 3600e3;
const minIST = (ms) => { const d = new Date(ms + IST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };

module.exports = function scannerHealth({ notify, optionOrb, now = () => Date.now(), tokenHoursLeft = null, rateStats = null }) {
  const H = { feedDownSince: null, checks: 0, alerts: [], last429: null };
  const say = (key, text) => { H.alerts.push({ at: new Date(now()).toISOString(), key, text }); if (H.alerts.length > 50) H.alerts.shift(); if (notify) notify(text, { key }); };
  function check() {
    const t = now(), m = minIST(t), wd = new Date(t + IST).getUTCDay();
    H.checks++;
    const market = wd !== 0 && wd !== 6 && !isHol_(new Date(t + IST).toISOString().slice(0, 10)) && m >= 9 * 60 + 15 && m < 15 * 60 + 30;
    /* token: once a day from 08:00, and again if under 2 hours during the session */
    if (tokenHoursLeft) {
      const h = tokenHoursLeft();
      if (h !== null && h < 12 && m >= 8 * 60) say(`token-${new Date(t + IST).toISOString().slice(0, 10)}${h < 2 ? '-2h' : ''}`, `⚠️ Dhan token ${h < 0 ? 'EXPIRED' : `expires in ${h.toFixed(1)} h`} — please log in again (the bot will not do it for you).`);
    }
    if (!market) { H.feedDownSince = null; return H; }
    let F = null; try { const f = require('./dhan-tick-feed').peek(); F = f ? f.status() : null; } catch (_) {}
    if (F && F.enabled && !F.live) {
      H.feedDownSince = H.feedDownSince || t;
      if (t - H.feedDownSince > 30e3) say('feed-down', `🔴 Dhan live feed down for ${Math.round((t - H.feedDownSince) / 1000)} s — scanners fell back to 10-s REST quotes.${F.lastDisconnect ? ` Dhan said: ${F.lastDisconnect.code} ${F.lastDisconnect.why}` : ''}`);
    } else H.feedDownSince = null;
    if (optionOrb && optionOrb.S.lastPollAt && m >= 9 * 60 + 16) {
      const age = (t - Date.parse(optionOrb.S.lastPollAt)) / 1000;
      if (age > 60) say('stale-prices', `🟠 Option prices ${Math.round(age)} s old — the 2-s poll has stopped (${optionOrb.S.lastError || 'no error recorded'}).`);
    }
    if (rateStats) {
      const r = rateStats(); const n = r && r.quote ? r.quote.refusals + (r.data ? r.data.refusals : 0) : null;
      if (n !== null) { if (H.last429 !== null && n - H.last429 >= 5) say('429-burst', `🟠 Dhan refused ${n - H.last429} calls with "Too many requests" in the last minute.`); H.last429 = n; }
    }
    return H;
  }
  return { check, H };
};
