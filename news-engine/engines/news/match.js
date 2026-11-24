'use strict';
// Map a news item to F&O symbols using company names + aliases
const fs = require('fs');
const path = require('path');

const CFG = path.join(__dirname, '..', '..', 'config', 'news');
const GENERIC = /^(india|indian|bank|power|finance|financial|services|industries|energy|motors|steel|the|and|of|ltd|limited|corporation|company|enterprises|technologies|international)$/i;

function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function readCsv(file) {
  const rows = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1);
  return rows.map((r) => {
    const m = r.match(/^([^,]+),"?(.*?)"?$/);
    return m ? { symbol: m[1].trim(), name: m[2].trim() } : null;
  }).filter(Boolean);
}

function buildMatcher({ dir = CFG, extraAliases = null } = {}) {   // extraAliases {SYM: [names]} (rss-feeds: config/symbol-aliases.json)
  const list = readCsv(path.join(dir, 'fno-symbol-names.csv'));
  let aliases = {};
  aliases = require('../../../safe-write').readJsonSync(path.join(dir, 'aliases.json'), { fallback: aliases });   // optional
  const known = new Set(list.map((x) => x.symbol));
  const pats = [];
  const add = (symbol, phrase, weight) => {
    phrase = phrase.trim();
    if (!phrase || GENERIC.test(phrase)) return;
    const shortCaps = phrase.length <= 5 && phrase === phrase.toUpperCase();
    const flags = shortCaps ? 'g' : 'gi'; // "ITC", "BEL", "HAL" must be upper-case
    pats.push({ symbol, weight, re: new RegExp('(^|[^A-Za-z0-9&])' + esc(phrase) + '(?![A-Za-z0-9])', flags) });
  };
  for (const { symbol, name } of list) {
    add(symbol, name, 3);
    // shorter form: drop trailing generic words ("Tata Steel" stays, "Bharat Forge" stays)
    const short = name.replace(/\b(India|Of India|Industries|Corporation|Company|Limited|Ltd)\b\.?/gi, ' ').replace(/\s+/g, ' ').trim();
    if (short !== name && short.split(' ').length >= 2) add(symbol, short, 2);
    if (symbol.length >= 4 && /^[A-Z]+$/.test(symbol)) add(symbol, symbol, 2);
  }
  let negatives = {};
  negatives = require('../../../safe-write').readJsonSync(path.join(dir, 'negative-aliases.json'), { fallback: negatives });   // optional
  const negRe = {};
  for (const [sym, arr] of Object.entries(negatives)) negRe[sym] = arr.map((a) => new RegExp('(^|[^A-Za-z0-9&])' + esc(a) + '(?![A-Za-z0-9])', 'i'));
  // "order from Power Grid" / "contract awarded by NTPC": the named company is the CUSTOMER, not the news subject
  const CUSTOMER_BEFORE = /\b(order|orders|contract|contracts|work|project|loa|letter of award|award|awarded|bags|wins|secures)\w*(\s+\w+){0,2}\s+(from|by)\s+(the\s+)?$/i;
  if (extraAliases && typeof extraAliases === 'object') for (const [sym, arr] of Object.entries(extraAliases)) if (Array.isArray(arr)) aliases[sym] = [...new Set([...(aliases[sym] || []), ...arr.map(String)])];
  for (const [sym, arr] of Object.entries(aliases)) {
    if (!known.has(sym)) continue;
    for (const a of arr) add(sym, a, 2);
  }
  // longer phrases first so "Tata Steel" wins over "Tata"
  pats.sort((a, b) => b.re.source.length - a.re.source.length);

  function match(item, feedSymbol = null) {
    const title = (item.title || '').replace(/\s+-\s+[^-]{2,60}$/, ''); // drop " - Source" suffix
    const desc = item.description || '';
    const score = {};
    for (const p of pats) {
      p.re.lastIndex = 0;
      const tm = p.re.exec(title);
      if (tm) {
        const at = tm.index + tm[1].length;
        const customer = CUSTOMER_BEFORE.test(title.slice(Math.max(0, at - 40), at));
        score[p.symbol] = (score[p.symbol] || 0) + (customer ? p.weight * 0.5 : p.weight * 2);
      }
      p.re.lastIndex = 0;
      if (p.re.test(desc)) score[p.symbol] = (score[p.symbol] || 0) + p.weight;
    }
    for (const sym of Object.keys(score)) if (negRe[sym] && negRe[sym].some((r) => r.test(title) || r.test(desc))) delete score[sym];
    if (feedSymbol && score[feedSymbol]) score[feedSymbol] += 3;
    const syms = Object.entries(score).filter(([, v]) => v >= 4).sort((a, b) => b[1] - a[1]).map(([s]) => s);
    return syms.slice(0, 5);
  }
  // Google News sometimes returns only the company name as the title ("Aurobindo Pharma Limited"): no event, not news
  const norm = (t) => String(t || '').toLowerCase().replace(/\s+-\s+[^-]{2,60}$/, '').replace(/[^a-z0-9& ]+/g, ' ')
    .replace(/\b(limited|ltd|corporation|corp|company|co|india|of)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const nameSet = new Set(list.map((x) => norm(x.name)).filter(Boolean));
  function isNameOnly(item) {
    if (String((item && item.description) || '').replace(/<[^>]*>/g, ' ').trim().length > 80) return false;
    const t = norm(item && item.title);
    return t.length > 0 && nameSet.has(t);
  }
  // job advertisements ("Indian Bank recruitment 2026", "walk-in", "vacancy") are not company news
  const JOB_AD = /\b(recruitment|vacanc(y|ies)|hiring|walk-?\s?in|jobs?|apply online|admit card|sarkari)\b/i;
  function isJobAd(item) { return JOB_AD.test(String((item && item.title) || '')); }
  return { match, isNameOnly, isJobAd, symbols: list };
}

module.exports = { buildMatcher, readCsv };
