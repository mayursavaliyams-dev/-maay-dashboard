'use strict';
// Load OPML feed lists -> [{id, folder, title, url, tier, symbol}]
const fs = require('fs');
const path = require('path');

const CFG = path.join(__dirname, '..', '..', 'config', 'news');

function decode(s) {
  return String(s || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

function attr(tag, name) {
  const m = tag.match(new RegExp('\\s' + name + '\\s*=\\s*"([^"]*)"', 'i'));
  return m ? decode(m[1]) : null;
}

function parseOpml(xml, fileName) {
  const out = [];
  let folder = null;
  const re = /<outline\b[^>]*?(\/?)>|<\/outline>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const tag = m[0];
    if (tag.startsWith('</')) { folder = null; continue; }
    const url = attr(tag, 'xmlUrl');
    if (!url) { folder = attr(tag, 'text'); continue; }
    const title = attr(tag, 'text') || url;
    const sm = title.match(/^([A-Z0-9&\-]+) - /);
    out.push({ id: `${fileName}#${out.length}`, folder, title, url, symbol: sm ? sm[1] : null, tier: 'B' });
  }
  return out;
}

function loadFeeds({ dir = CFG, watchlist = [] } = {}) {
  const wl = new Set(watchlist.map((s) => s.toUpperCase()));
  const feeds = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.opml'))) {
    feeds.push(...parseOpml(fs.readFileSync(path.join(dir, f), 'utf8'), f));
  }
  for (const fd of feeds) {
    // Tier A = official/keyword/global feeds + watchlist stocks
    if (!fd.symbol || wl.has(fd.symbol)) fd.tier = 'A';
  }
  return feeds;
}

module.exports = { loadFeeds, parseOpml, decode };
