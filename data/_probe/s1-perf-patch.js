const fs = require('fs');
function patch(p, pairs) {
  let s = fs.readFileSync(p, 'utf8'); const crlf = s.includes('\r\n'); s = s.replace(/\r\n/g, '\n');
  for (const [a, b] of pairs) { if (!s.includes(a)) throw new Error(p + ' missing ' + a.slice(0, 50)); s = s.replace(a, () => b); }
  fs.writeFileSync(p, crlf ? s.replace(/\n/g, '\r\n') : s);
}
patch('ema-fast/state.js', [
  ["const { Ema } = require('../vendor/oneside-kit/lib/ema');", "const { Ema } = require('../vendor/oneside-kit/lib/ema');\nconst { writeJsonSync, readJsonSync } = require('../safe-write');"],
  ["  const f = file(date, dir), tmp = `${f}.tmp`;\n  fs.writeFileSync(tmp, JSON.stringify(doc));\n  fs.renameSync(tmp, f);                           // atomic; never leaves a half file\n", "  const f = file(date, dir);\n  writeJsonSync(f, doc);                           // atomic (safe-write); never leaves a half file\n"],
  ["const d = JSON.parse(fs.readFileSync(path.join(dir, names[i]), 'utf8'));", "const d = readJsonSync(path.join(dir, names[i]), { fallback: null });"],
]);
patch('ema-fast/report-job.js', [
  ["    fs.writeFileSync(file + '.tmp', JSON.stringify({ day: d, infoOnly: true, ...sm }, null, 1));\n    fs.renameSync(file + '.tmp', file);\n", "    require('../safe-write').writeJsonSync(file, { day: d, infoOnly: true, ...sm }, { pretty: 1 });\n"],
]);
