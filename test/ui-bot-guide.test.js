'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createServer } = require('node:http');
const { createRequire } = require('node:module');

const root = path.join(__dirname, '..');
const repo = process.env.BOT_GUIDE_REPO || root;
const out = process.env.BOT_GUIDE_SCREENSHOTS;
const pub = path.join(root, 'public');
const preview = JSON.parse(fs.readFileSync(path.join(pub, 'bot-guide-preview.json'), 'utf8'));
const bin = [
  process.env.BOT_GUIDE_CHROME, process.env.CHROME_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium'
].find((p) => p && fs.existsSync(p));

const suite = async () => {
  const html = fs.readFileSync(path.join(pub, 'bot-guide.html'), 'utf8');
  const rail = fs.readFileSync(path.join(pub, 'js/rail.js'), 'utf8');
  assert.match(html, /data-ui="v2"/);
  for (const file of ['css/tokens.css', 'css/app.css', 'js/ui-kit.js', 'js/rail.js']) assert.ok(html.includes('/' + file), file);
  assert.match(rail, /h: '\/bot-guide\.html'.*t: 'Bot Guide'.*k: 'live'/);
  assert.equal(new Set(preview.seedQuestions.map((s) => s.question)).size, 20);
  for (const f of preview.sections.flatMap((s) => s.facts).concat(preview.timeline)) {
    const m = /^(.+):(\d+)$/.exec(f.source);
    assert.ok(m && fs.readFileSync(path.join(m[1].startsWith('public/') && fs.existsSync(path.join(root, m[1])) ? root : repo, m[1]), 'utf8').split(/\r?\n/)[+m[2] - 1], f.source);
  }
  assert.ok(bin, 'A local Chrome/Chromium path is required; set BOT_GUIDE_CHROME.');
  const puppeteer = createRequire(path.join(repo, 'package.json'))('puppeteer-core');
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.md': 'text/markdown', '.woff2': 'font/woff2' };
  let mode = 'preview', recordedQ;
  const markdown = ['# BOT GUIDE', '## Data', '- Exchange feed — server.js:42', '## Engines',
    '- Engine fact', '## Alerts / Paper / Reports', '- Paper only', '## Pages', '- Home', '## Timeline',
    '- 08:50 Launch — server.js:44', '## OFF', '- No live orders — TEAM-PROTOCOL.md:72'].join('\n');
  const realGuide = require(path.join(root, 'bot-guide', 'guide.js'));
  const realLoaded = realGuide.load();
  assert.ok(realLoaded, 'S1 bot-guide/guide.js load() must validate the preview file');
  const files = ['docs/BOT-GUIDE.md', 'data/bot-guide/sample-ask.json'].map((name) => path.join(repo, name));
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    function respond(status, data, type = '.json') {
      res.writeHead(status, { 'Content-Type': mime[type] + '; charset=utf-8' });
      res.end(type === '.json' ? JSON.stringify(data) : data);
    }
    // mode 'real' = S1 T306 contract: bot-guide/guide.js summary()/ask() answers, unchanged.
    if (mode === 'real' && url.pathname === '/api/bot-guide/summary') return respond(200, realGuide.summary(realLoaded));
    if (mode === 'real' && url.pathname === '/api/bot-guide/ask') return respond(200, realGuide.ask(realLoaded, url.searchParams.get('q')));
    if (url.pathname === '/api/bot-guide/summary') {
      return mode === 'api' ? respond(200, { ok: true, markdown, questions: preview.seedQuestions.map((s) => s.question) }) : respond(404, {});
    }
    if (url.pathname === '/api/bot-guide/ask') {
      recordedQ = [url.searchParams.get('lang'), url.searchParams.get('q')];
      if (mode !== 'api') return respond(404, {});
      if (recordedQ[1] === 'ERROR') return respond(503, {});
      if (recordedQ[1] === 'EMPTY') return respond(200, { ok: true, answer: '' });
      if (recordedQ[1] === 'UNKNOWN') return respond(200, { ok: true, mode: 'SEARCH', found: false });
      if (recordedQ[1] === 'NO SOURCE') return respond(200, { answer: 'Unsupported answer', mode: 'AI' });
      return respond(200, { ok: true, answer: '<img src=x onerror=alert(1)>', mode: 'AI', sources: [{ file: 'server.js', line: 42 }] });
    }
    if (url.pathname === '/docs/BOT-GUIDE.md') {
      return mode === 'markdown' ? respond(200, fs.existsSync(files[0]) ? fs.readFileSync(files[0]) : markdown, '.md') : respond(404, {});
    }
    if (url.pathname === '/bot-guide-preview.json' && mode === 'markdown' && fs.existsSync(files[1])) {
      const fixture = JSON.parse(fs.readFileSync(files[1], 'utf8'));
      const seedQuestions = Array.isArray(fixture) ? fixture : fixture.seedQuestions || fixture.questions || fixture.items || fixture.asks;
      if (Array.isArray(seedQuestions)) return respond(200, { ...preview, seedQuestions });
    }
    const relative = url.pathname.replace(/^\/+/, '');
    const safe = /^(?:[\w.-]+\/)*[\w.-]+$/.test(relative) && !relative.split('/').includes('..');
    const candidates = safe ? [path.join(pub, relative), path.join(repo, 'public', relative)] : [];
    const file = candidates.find((x) => fs.existsSync(x) && fs.statSync(x).isFile());
    if (!file) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await puppeteer.launch({ executablePath: bin, headless: true, args: ['--disable-background-networking'] });
    const page = await browser.newPage();
    const exceptions = [];
    page.on('pageerror', (e) => exceptions.push(e.message));
    await page.setRequestInterception(true);
    const origin = 'http://127.0.0.1:' + server.address().port;
    page.on('request', (r) => {
      if (r.url().startsWith(origin + '/') || /^(data|blob):/.test(r.url())) void r.continue();
      else void r.abort();
    });
    const open = () => page.goto(origin + '/bot-guide.html', { waitUntil: 'networkidle0' });
    const body = (sel) => page.$eval(sel, (x) => x.textContent);
    const count = (sel) => page.$$eval(sel, (xs) => xs.length);
    const ask = async (q, copy) => {
      await page.$eval('#guide-question', (el, value) => { el.value = value; }, q);
      await page.click('#guide-form button');
      await page.waitForFunction((phrase) => document.querySelector('#guide-answer').textContent.includes(phrase), {}, copy);
    };
    await page.setViewport({ width: 1440, height: 960 });
    await open();
    assert.equal(await count('#guide-sections section'), 4);
    assert.ok(await count('#guide-sections li .bg-source') >= 8);
    assert.match(await body('#guide-state'), /નમૂનો/);
    assert.equal(await count('#guide-seeds button'), 20);
    assert.ok(await page.$('a[href="/bot-guide.html"]'));
    assert.ok(await page.$('link[href="/css/tokens.css"]'));
    assert.match(await body('#guide-now'), /\d{2}:\d{2} IST/);
    assert.match(await body('#guide-off-list'), /AmiBroker/);
    assert.match(await body('#guide-off-list'), /Claude key expired/);
    assert.match(await body('#guide-off-list'), /live orders/);
    await page.click('#guide-seeds button');
    await page.waitForFunction(() => document.querySelector('#guide-mode').textContent === 'SEARCH');
    assert.match(await body('#guide-answer-sources'), /docs\/056-USER-MANUAL\.md:104/);
    assert.deepEqual(recordedQ, ['gu', preview.seedQuestions[0].question]);
    await page.click('.bg-node-engines rect');
    assert.equal(await page.evaluate(() => location.hash), '#guide-engines');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'guide-engines');
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: path.join(out, 'bot-guide-1440.png'), fullPage: true });
    }
    await ask('https://unrelated.invalid/no-such-topic', 'guide માં નથી');
    assert.equal(await body('#guide-mode'), 'SEARCH');
    assert.equal(await count('#guide-answer-sources li'), 0);
    await ask('', 'પહેલાં તમારો સવાલ');
    await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await open();
    const layout = await page.evaluate(() => {
      const q = (s) => document.querySelector(s);
      const r = (s) => q(s).getBoundingClientRect();
      return { ask: r('#guide-ask').top, flow: r('#guide-flow').top, boxA: r('.bg-node-data').top, boxB: r('.bg-node-engines').top,
        viewport: document.documentElement.clientWidth, total: document.documentElement.scrollWidth,
        inner: [...document.querySelectorAll('main *')].filter((x) => /^(scroll|auto)$/.test(getComputedStyle(x).overflowY) && x.scrollHeight > x.clientHeight + 1).length };
    });
    assert.ok(layout.ask < layout.flow && layout.boxB > layout.boxA);
    assert.equal(layout.viewport, 390);
    assert.equal(layout.total, layout.viewport);
    assert.equal(layout.inner, 0);
    if (out) await page.screenshot({ path: path.join(out, 'bot-guide-390.png'), fullPage: true });

    mode = 'markdown';
    await open();
    assert.match(await body('#guide-state'), /BOT-GUIDE\.md/);
    if (!fs.existsSync(files[0])) {
      assert.match(await body('#guide-data'), /server\.js:42/);
      assert.match(await body('#guide-engines'), /docs\/BOT-GUIDE\.md:5/);
    }
    mode = 'api';
    await open();
    assert.match(await body('#guide-state'), /Bot Guide API/);
    assert.match(await body('#guide-data'), /server\.js:42/);
    await ask('એન્જિન?', '<img src=x');
    assert.equal(await body('#guide-mode'), 'AI');
    assert.equal(await count('#guide-answer img'), 0);
    assert.match(await body('#guide-answer-sources'), /server\.js:42/);
    await ask('UNKNOWN', 'guide માં નથી');
    await ask('NO SOURCE', 'જવાબ મેળવી શક્યો નથી');
    await ask('ERROR', 'જવાબ મેળવી શક્યો નથી');
    await ask('EMPTY', 'જવાબ મળ્યો નથી');
    assert.equal(await count('#guide-answer-sources li'), 0);
    mode = 'real';
    await open();
    assert.match(await body('#guide-state'), /Bot Guide API/);
    assert.equal(await count('#guide-sections section'), 4);
    assert.equal(await count('#guide-seeds button'), 20);
    /* S1 27-11: guide.js now loads the LIVE-built data/bot-guide/guide.json first, so the real answer comes from it */
    await ask(realLoaded.data.seedQuestions[1].question, realLoaded.data.seedQuestions[1].answer.slice(0, 12));
    assert.equal(await body('#guide-mode'), 'SEARCH');
    assert.ok(await count('#guide-answer-sources li') >= 1);
    await ask('https://unrelated.invalid/no-such-topic', 'guide માં નથી');
    assert.equal(await count('#guide-answer-sources li'), 0);
    assert.deepEqual(exceptions, []);
    console.log('Bot Guide browser checks passed: API / Markdown / preview, ASK states and citations, rail, tokens, 1440px and 390px.');
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
};
suite().catch((e) => { console.error(e); process.exitCode = 1; });
