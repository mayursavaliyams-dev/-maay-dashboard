'use strict';
/**
 * source-links/robots.js — minimal robots.txt (RFC 9309) reader.
 * Group for our UA token or '*'; longest matching Allow/Disallow wins (Allow wins a tie); '*' and '$' supported.
 * Fetch policy (caller): 2xx → parse; 4xx → no restrictions (RFC 9309 §2.3.1.3); 5xx / network / timeout →
 * treat the site as DISALLOWED for now (§2.3.1.4: "unreachable" = complete disallow).
 */
const TOKEN = 'dp545-readonlyresearch';

function parse(text) {
  const groups = []; let cur = null, lastWasAgent = false;
  for (const raw of String(text || '').split(/\r?\n/).slice(0, 5000)) {
    const line = raw.replace(/#.*$/, '').trim(); if (!line) continue;
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2].trim();
    if (k === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [], crawlDelay: null }; groups.push(cur); }
      cur.agents.push(v.toLowerCase()); lastWasAgent = true; continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (k === 'allow' || k === 'disallow') cur.rules.push({ allow: k === 'allow', path: v });
    else if (k === 'crawl-delay') { const n = Number(v); if (Number.isFinite(n) && n >= 0) cur.crawlDelay = Math.min(n, 60); }
  }
  return groups;
}

function pickGroup(groups) {
  const mine = groups.filter((g) => g.agents.some((a) => a === TOKEN));
  if (mine.length) return merge(mine);
  const star = groups.filter((g) => g.agents.includes('*'));
  return star.length ? merge(star) : null;
}
const merge = (gs) => ({ rules: gs.flatMap((g) => g.rules), crawlDelay: gs.map((g) => g.crawlDelay).find((x) => x != null) ?? null });

function ruleMatches(rulePath, path) {
  if (rulePath === '') return false;                          // "Disallow:" (empty) = allow everything
  const anchored = rulePath.endsWith('$');
  const body = (anchored ? rulePath.slice(0, -1) : rulePath).split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
  return new RegExp('^' + body + (anchored ? '$' : '')).test(path);
}

/** { allowed:boolean, crawlDelay, rule } for a path+query */
function check(groups, pathAndQuery) {
  const g = pickGroup(groups);
  if (!g) return { allowed: true, crawlDelay: null, rule: null };
  let best = null;
  for (const r of g.rules) {
    if (!ruleMatches(r.path, pathAndQuery)) continue;
    const len = r.path.length;
    if (!best || len > best.len || (len === best.len && r.allow)) best = { len, allow: r.allow, path: r.path };
  }
  return { allowed: best ? best.allow : true, crawlDelay: g.crawlDelay, rule: best ? (best.allow ? 'Allow: ' : 'Disallow: ') + best.path : null };
}

module.exports = { parse, check, TOKEN };
