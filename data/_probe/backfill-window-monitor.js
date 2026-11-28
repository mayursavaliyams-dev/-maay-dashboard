// One-shot monitor: waits until the stock-paper backfill cursor advances past 81
// (i.e. the 16:00 IST window opened and downloading started), then prints status.
const fs = require('fs');
const path = 'C:/Users/Admin/Downloads/Expiry-Friday-5x/bt-data/stock-paper-1m-20261020/status.json';
const base = 81;
const startedAt = Date.now();
const maxWaitMs = 5 * 60 * 60 * 1000; // 5h cap
const check = () => {
  let st;
  try { st = JSON.parse(fs.readFileSync(path, 'utf8')); } catch (e) { return null; }
  return st;
};
const t0 = Date.now();
(function tick() {
  const st = check();
  if (st && st.cursor > base) {
    console.log(`WINDOW_OPEN: cursor=${st.cursor} bars=${st.bars} failed=${st.failed} attempts=${st.requestAttempts} next=${st.nextTask} at=${st.at}`);
    process.exit(0);
  }
  if (Date.now() - t0 > maxWaitMs) {
    console.log(`TIMEOUT_AFTER_5H: last status = ${JSON.stringify(st || 'unreadable')}`);
    process.exit(1);
  }
  setTimeout(tick, 120000); // 2 min
})();
