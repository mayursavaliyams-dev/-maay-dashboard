'use strict';
// Minimal RSS/Atom parser (no dependencies)
const { decode } = require('./feeds');

function strip(s) {
  return decode(String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function pick(block, tag) {
  const m = block.match(new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)</' + tag + '>', 'i'));
  return m ? m[1] : null;
}

function parseRss(xml) {
  const items = [];
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi) || [];
  for (const b of blocks) {
    let link = pick(b, 'link');
    if (!link || !link.trim()) {
      const lm = b.match(/<link\b[^>]*href="([^"]+)"/i);
      link = lm ? lm[1] : null;
    }
    const pub = pick(b, 'pubDate') || pick(b, 'published') || pick(b, 'updated') || pick(b, 'dc:date');
    const t = pub ? Date.parse(strip(pub)) : NaN;
    items.push({
      title: strip(pick(b, 'title')),
      link: link ? strip(link) : null,
      description: strip(pick(b, 'description') || pick(b, 'summary') || ''),
      source: strip(pick(b, 'source') || '') || null,
      publishedAt: Number.isFinite(t) ? new Date(t).toISOString() : null,
    });
  }
  return items.filter((i) => i.title);
}

module.exports = { parseRss, strip };
