// @test:unit
// S2: help.html markdown renderer must always finish (a stray "|" line froze the page, 2026-11-27).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'help.html'), 'utf8');
const start = html.indexOf('function render(md)');
const ret = html.indexOf("return out.join('\\n');", start);
const end = html.indexOf('}', ret);
assert.ok(start > 0 && ret > start && end > ret, 'render() found in help.html');
const render = new Function(html.slice(start, end + 1) + '\nreturn render;')();

test('help render: stray pipe line, CRLF table and normal markdown all finish', () => {
  const stray = render('Intro\n| not | a table |\nafter');
  assert.match(stray, /<p>\| not \| a table \|<\/p>/);
  assert.match(stray, /<p>after<\/p>/);

  const crlf = render('| A | B |\r\n|---|---|\r\n| 1 | 2 |\r\n');
  assert.match(crlf, /<table><thead><tr><th>A<\/th><th>B<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/);

  const normal = render('# T\n\n- a\n- b\n\n> q\n\n---\n\ntext **b**');
  assert.match(normal, /<h1>T<\/h1>/);
  assert.match(normal, /<ul><li>a<\/li><li>b<\/li><\/ul>/);
  assert.match(normal, /<strong>b<\/strong>/);
  assert.ok(!/<script/i.test(render('<script>x</script>')), 'html escaped');
});

test('help render: every docs file the page names renders', () => {
  for (const f of ['056-USER-MANUAL.md', '057-STRATEGY-GUIDE.md', '058-STOCK-VIEW-AND-INSTRUMENT-GUARD.md', '064-WHAT-IS-IN-THE-BOT.md', '065-SESSION-WORK-RECORD.md']) {
    const p = path.join(__dirname, '..', 'docs', f);
    if (!fs.existsSync(p)) continue;
    const out = render(fs.readFileSync(p, 'utf8'));
    assert.ok(out.length > 0, f);
  }
});
