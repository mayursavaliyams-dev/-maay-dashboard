'use strict';
// STEP 3b job runner (INFO_ONLY, pure): one tick() runs the jobs that are due via injected handlers.
// No timers/network here; server.js (later, at a permitted restart) calls tick() once a minute.
// A failing handler is recorded and retried on the next tick (max `maxTries`), never thrown to the caller.
const { dueJobs, key } = require('./jobs');

function createRunner({ handlers = {}, isTradingDay, now = () => Date.now(), maxTries = 3, done = new Set() } = {}) {
  const tries = new Map();
  const last = {};
  async function tick() {
    const nowMs = now();
    const ran = [];
    for (const name of dueJobs({ nowMs, isTradingDay, done })) {
      const fn = handlers[name];
      if (typeof fn !== 'function') continue;                 // no handler wired -> not marked done, not an error
      const k = key(nowMs, name);
      const n = (tries.get(k) || 0) + 1;
      if (n > maxTries) { done.add(k); last[name] = { ok: false, error: 'MAX_TRIES', at: nowMs }; continue; }
      tries.set(k, n);
      try {
        const result = await fn();
        done.add(k);
        last[name] = { ok: true, at: nowMs, result: result === undefined ? null : result };
      } catch (e) {
        last[name] = { ok: false, error: String((e && e.message) || e), try: n, at: nowMs };
      }
      ran.push(name);
    }
    return ran;
  }
  return { tick, status: () => ({ done: [...done], last: { ...last } }) };
}
module.exports = { createRunner };
