const fs = require('fs');
function patch(p, pairs) {
  let s = fs.readFileSync(p, 'utf8'); const crlf = s.includes('\r\n'); s = s.replace(/\r\n/g, '\n');
  for (const [a, b] of pairs) { if (!s.includes(a)) throw new Error(p + ' missing ' + a.slice(0, 50)); s = s.replace(a, () => b); }
  fs.writeFileSync(p, crlf ? s.replace(/\n/g, '\r\n') : s);
}
patch('master-trades.js', [
  ["    try { raw = JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { continue; }\n", "    raw = require('./safe-write').readJsonSync(p, { fallback: null }); if (raw === null) continue;\n"],
  ["for (const p of candidates) { let r; try { r = JSON.parse(fs.readFileSync(p, 'utf8')); raw = r; break; } catch (_) { continue; } }", "for (const p of candidates) { const r = require('./safe-write').readJsonSync(p, { fallback: null }); if (r !== null) { raw = r; break; } }"],
]);
patch('news-engine/engines/news/match.js', [
  ["try { aliases = JSON.parse(fs.readFileSync(path.join(dir, 'aliases.json'), 'utf8')); } catch (_) { /* optional */ }", "aliases = require('../../../safe-write').readJsonSync(path.join(dir, 'aliases.json'), { fallback: aliases });   // optional"],
  ["try { negatives = JSON.parse(fs.readFileSync(path.join(dir, 'negative-aliases.json'), 'utf8')); } catch (_) { /* optional */ }", "negatives = require('../../../safe-write').readJsonSync(path.join(dir, 'negative-aliases.json'), { fallback: negatives });   // optional"],
]);
