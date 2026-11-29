'use strict';
/** Read-only health extras (ORDER-20261125-1125 S1). Pure: no network, no I/O except the optional git HEAD reader.
 *  Missing inputs stay null. INFO_ONLY. */
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
function pct(arr, q) {
  const a = (arr || []).filter(isNum).sort((x, y) => x - y);
  if (!a.length) return null;
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil(q * a.length) - 1))];
}
function build({ now, lastTickIso, lastWriteMs, delays, alerts, gitHead, sockets, barCoverage } = {}) {
  const t = isNum(now) ? now : Date.now();
  const lt = lastTickIso ? Date.parse(lastTickIso) : NaN;
  const lastTickAgeSec = isNum(lt) ? Math.max(0, Math.round((t - lt) / 1000)) : null;
  const barLagSec = isNum(lastWriteMs) ? Math.max(0, Math.round((t - lastWriteMs) / 1000)) : null;
  const d = (delays && delays.length) ? delays : (alerts || []).map((a) => a && a.delayMs);
  return { ok: true, infoOnly: true, asOf: new Date(t).toISOString(), lastTickAgeSec, barLagSec,
    alertDelayMs: { n: d.filter(isNum).length, p50: pct(d, 0.5), p90: pct(d, 0.9) },
    gitHead: gitHead || null, wsSockets: isNum(sockets) ? sockets : null, barCoverage: barCoverage || null };
}
function readGitHead(root) {
  try {
    const cp = require('child_process');
    return cp.execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', timeout: 3000 }).trim() || null;
  } catch (_) { return null; }
}
module.exports = { build, pct, readGitHead };
