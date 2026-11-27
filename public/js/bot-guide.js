(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const UNKNOWN = 'આ સવાલનો જવાબ guide માં નથી.';
  const FILE = 'docs/BOT-GUIDE.md';
  const GROUPS = {
    data: 'ડેટા ક્યાંથી આવે છે',
    engines: 'બોટ કેવી રીતે તપાસ કરે છે',
    outputs: 'એલર્ટ, પેપર અને રિપોર્ટ',
    pages: 'કયું પાનું ક્યાં જોવું'
  };
  const tidy = (s) => typeof s === 'string' ? s.trim() : '';
  const arr = (v) => Array.isArray(v) ? v : [];
  const norm = (v) => tidy(v).normalize('NFKC').toLowerCase().replace(/[?!.।]+$/u, '').replace(/\s+/g, ' ').trim();
  const element = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  function source(v) {
    if (typeof v === 'string') return tidy(v);
    if (!v || typeof v !== 'object') return '';
    const file = tidy(v.file || v.path);
    const line = v.line ?? v.lineStart ?? v.startLine;
    return file && Number.isSafeInteger(Number(line)) && Number(line) > 0 ? file + ':' + line : tidy(v.ref);
  }
  function sources(v) {
    return [...new Set((Array.isArray(v) ? v : [v]).map(source).filter(Boolean))];
  }
  function fact(v) {
    if (!v || typeof v !== 'object') return null;
    const text = tidy(v.textGu || v.text || v.fact || v.value || v.title);
    const refs = sources(v.sources || v.source || v.citation || v);
    return text && refs.length ? { text, sources: refs } : null;
  }
  function group(s) {
    const x = tidy(s).toLowerCase();
    if (/^(data|inputs?)\b|ડેટા|સ્રોત/u.test(x)) return 'data';
    if (/^engines?\b|એન્જિન|તપાસ/u.test(x)) return 'engines';
    if (/^(outputs?|alerts|paper|reports)\b|પરિણામ|એલર્ટ/u.test(x)) return 'outputs';
    if (/^(pages?|navigation)\b|પાન/u.test(x)) return 'pages';
    if (/^(timeline|day|a day)\b|દિવસ|સમયપત્રક/u.test(x)) return 'timeline';
    if (/^off\b|શું બંધ/u.test(x)) return 'off';
    return '';
  }
  function cleanMd(line) {
    return line.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|\x60/g, '').trim();
  }
  function fromMarkdown(markdown) {
    const data = { sections: [], timeline: [], off: [] };
    let current = null;
    let inCode = false;
    markdown.split(/\r?\n/).forEach((raw, i) => {
      const line = raw.trim();
      if (/^(\x60{3}|~{3})/.test(line)) { inCode = !inCode; return; }
      if (inCode || !line || /^<!--|^\|?\s*[:|-]+\s*$/.test(line)) return;
      const head = /^#{2,6}\s+(.+)$/.exec(line);
      if (head) {
        const title = cleanMd(head[1]);
        current = { id: group(title), title, facts: [] };
        if (!['timeline', 'off'].includes(current.id)) data.sections.push(current);
        return;
      }
      if (!current || line.startsWith('#')) return;
      const ref = /(?:\s+[-–—]\s+|\s+)[[(]?(?:source:\s*)?\x60?([\w./-]+:\d+(?:-\d+)?)\x60?[)\]]?\s*$/i.exec(line);
      const text = cleanMd((ref ? line.slice(0, ref.index) : line).replace(/^(?:[-*+]\s+|\d+\.\s+|>\s+)/, '')).replace(/^\|\s*|\s*\|$/g, '').replace(/\s*\|\s*/g, ' · ');
      const f = { text, sources: [ref ? ref[1] : FILE + ':' + (i + 1)] };
      if (current.id === 'timeline') {
        const when = /^(\d{2}:\d{2})\s*[:·–—-]?\s*(.*)/.exec(text);
        if (when && when[2]) data.timeline.push({ ...f, time: when[1], text: when[2] });
      } else if (current.id === 'off') data.off.push(f);
      else if (text) current.facts.push(f);
    });
    return data;
  }
  function payload(v) {
    if (!v || typeof v !== 'object' || v.ok === false) return null;
    return v.data || v.summary || v.result || v;
  }
  function guide(v) {
    const p = typeof v === 'string' ? v : payload(v);
    if (!p) return null;
    const markdown = typeof p === 'string' ? p : p.markdown || p.markdownGu || p.md;
    const parsed = markdown ? fromMarkdown(markdown) : {};
    const rawSections = Array.isArray(p.sections) ? p.sections : parsed.sections;
    const sections = arr(rawSections).map((s) => s && ({
      id: group(s.id || s.key || s.titleGu || s.headingGu || s.title || s.heading),
      title: tidy(s.titleGu || s.headingGu || s.title || s.heading),
      facts: arr(s.facts || s.items || s.rows).map(fact).filter(Boolean)
    })).filter((s) => s && s.facts.length);
    if (!sections.length) return null;
    return { sections, timeline: arr(p.timeline || parsed.timeline), off: arr(p.off || p.offList || parsed.off),
      seeds: arr(p.seedQuestions || p.seed_questions || p.questions || p.seeds) };
  }
  async function read(url, format = 'json') {
    const r = await fetch(url, { headers: { Accept: format === 'json' ? 'application/json' : 'text/markdown' },
      credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(12000) });
    if (!r.ok) {
      const e = new Error('HTTP ' + r.status); e.status = r.status; throw e;
    }
    if (format === 'text') return r.text();
    if (!/json/i.test(r.headers.get('content-type') || '')) {
      const e = new Error('Expected JSON'); e.status = 502; throw e;
    }
    return r.json();
  }
  const notMounted = (e) => [404, 405, 501].includes(e.status);
  const warn = (where, e) => console.warn('[bot-guide] ' + where, e.message);
  let local;
  function fallback() {
    if (!local) local = read('/bot-guide-preview.json').then(payload).catch((e) => { warn('preview', e); return null; });
    return local;
  }
  function sourceList(refs) {
    return element('small', refs.join(' · '), 'bg-source bg-fact-source');
  }
  function list(items, id) {
    const parent = $(id);
    parent.replaceChildren();
    for (const f of items) {
      const li = element('li');
      if (f.time) {
        const time = element('time', f.time);
        time.dateTime = f.time;
        li.append(time);
      }
      li.append(document.createTextNode(f.text), sourceList(f.sources));
      parent.append(li);
    }
  }
  const minute = (t) => {
    const m = /^(\d{2}):(\d{2})$/.exec(t);
    return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : NaN;
  };
  const START = minute('08:50'), END = minute('19:30');
  function renderGuide(g) {
    const parent = $('guide-sections');
    parent.replaceChildren();
    Object.keys(GROUPS).forEach((key) => {
      const panel = element('section', '', 'bg-panel');
      panel.id = 'guide-' + key;
      panel.tabIndex = -1;
      const h = element('h2', GROUPS[key]);
      h.id = panel.id + '-heading';
      panel.setAttribute('aria-labelledby', h.id);
      panel.append(h);
      const facts = g ? g.sections.filter((s) => s.id === key).flatMap((s) => s.facts) : [];
      if (facts.length) {
        const ul = element('ul'); ul.id = panel.id + '-facts'; panel.append(ul); parent.append(panel);
        list(facts, ul.id);
      } else {
        panel.append(element('p', 'આ વિભાગની ચકાસેલી માહિતી મળી નથી.', 'bg-source'));
        parent.append(panel);
      }
    });
    if (g) g.sections.filter((s) => !s.id).forEach((s, i) => {
      const panel = element('section', '', 'bg-panel'), ul = element('ul');
      ul.id = 'guide-extra-' + i;
      panel.append(element('h2', s.title || 'વધારાની માહિતી'), ul);
      parent.append(panel);
      list(s.facts, ul.id);
    });
    const timeline = arr(g && g.timeline).map((row) => {
      const f = fact(row), time = tidy(row && (row.time || row.ist || row.at));
      const t = minute(time);
      return f && t >= START && t <= END ? { ...f, time } : null;
    }).filter(Boolean).sort((a, b) => minute(a.time) - minute(b.time));
    list(timeline, 'guide-timeline');
    $('guide-timeline').hidden = !timeline.length;
    const off = arr(g && g.off).map(fact).filter(Boolean);
    list(off.length ? off : [{ text: 'OFF યાદી માટે ચકાસેલો સ્રોત મળ્યો નથી.', sources: [] }], 'guide-off-list');
  }
  function question(item) {
    return typeof item === 'string' ? tidy(item) : tidy(item && (item.questionGu || item.question || item.q || item.text));
  }
  function seedData(data) {
    return arr(data && (data.seedQuestions || data.seed_questions || data.questions || data.seeds || data.items || data.asks));
  }
  function renderSeeds(items) {
    const box = $('guide-seeds');
    box.replaceChildren();
    const qs = [...new Set(arr(items).map(question).filter(Boolean))].slice(0, 20);
    $('guide-seed-count').textContent = '(' + qs.length + ')';
    for (const q of qs) {
      const b = element('button', q); b.type = 'button';
      b.addEventListener('click', () => { $('guide-question').value = q; void ask(q); });
      box.append(b);
    }
    if (!qs.length) box.append(element('p', 'તૈયાર સવાલો ઉપલબ્ધ નથી.', 'bg-source'));
  }
  function result(p, fallbackMode) {
    if (!p || typeof p !== 'object') return null;
    const answer = tidy(p.answerGu || p.answer || p.text);
    const mode = tidy(p.mode || fallbackMode).toUpperCase();
    const refs = sources(p.sources || p.source || p.citations);
    if (p.found === false || ['NOT_FOUND', 'UNKNOWN', 'NO_MATCH'].includes(String(p.code || p.status).toUpperCase()) ||
        /guide માં નથી|not (?:in|found in) (?:the )?guide/i.test(answer)) return { text: UNKNOWN, mode: 'SEARCH', refs: [] };
    return answer && refs.length && ['AI','SEARCH'].includes(mode) ? { text: answer, mode, refs } : null;
  }
  function show(text, mode = '', refs = []) {
    $('guide-answer').textContent = text;
    const chip = $('guide-mode'); chip.textContent = mode; chip.hidden = !mode;
    const list = $('guide-answer-sources');
    list.replaceChildren(...refs.map((s) => element('li', s, 'bg-source')));
    list.hidden = !refs.length;
  }
  let seq = 0;
  async function ask(input) {
    const id = ++seq, q = tidy(input);
    if (!q) { show('પહેલાં તમારો સવાલ લખો.'); return; }
    show('જવાબ શોધી રહ્યો છું…');
    let out;
    try {
      const p = await read('/api/bot-guide/ask?' + new URLSearchParams({ lang: 'gu', q }));
      out = result(payload(p) || p);
      if (!out && p.ok !== false && !tidy((payload(p) || p).answerGu || (payload(p) || p).answer)) {
        out = { text: 'જવાબ મળ્યો નથી. બીજો સવાલ લખો.', mode: '', refs: [] };
      }
    } catch (e) {
      if (notMounted(e)) {
        const data = await fallback();
        const match = seedData(data).find((x) => norm(question(x)) === norm(q));
        out = data ? (result(match, 'SEARCH') || { text: UNKNOWN, mode: 'SEARCH', refs: [] }) : null;
      } else warn('ask', e);
    }
    if (id !== seq) return;
    if (out) show(out.text, out.mode, out.refs);
    else show('જવાબ મેળવી શક્યો નથી. થોડી વાર પછી ફરી પૂછો.');
  }

  async function init() {
    const preview = fallback();
    let remote = null, label = 'માર્ગદર્શિકાનો ડેટા મળ્યો નથી.';
    try {
      remote = guide(await read('/api/bot-guide/summary'));
      if (remote) label = 'સ્રોત: Bot Guide API';
      else warn('summary', new Error('No cited sections'));
    } catch (e) {
      if (!notMounted(e)) warn('summary', e);
    }
    if (!remote) {
      try {
        remote = guide(await read('/docs/BOT-GUIDE.md', 'text'));
        if (remote) label = 'સ્રોત: BOT-GUIDE.md · API સારાંશ ઉપલબ્ધ નથી';
      } catch (e) {
        if (!notMounted(e)) warn('markdown', e);
      }
    }
    const data = await preview;
    const localGuide = guide(data);
    if (!remote && localGuide) label = 'ચકાસેલા લખાણનો નમૂનો · S1 API / મૂળ માર્ગદર્શિકા ઉપલબ્ધ નથી';
    renderGuide(remote || localGuide);
    renderSeeds(remote && remote.seeds.length ? remote.seeds : seedData(data));
    $('guide-state').textContent = label;
  }
  const small = window.matchMedia('(max-width:680px)');
  function diagram() {
    if (small.matches) { $('guide-flow').before($('guide-ask')); } else { $('guide-flow').after($('guide-ask')); }
    $('guide-ask').querySelector('details').open = !small.matches;
    $('guide-diagram').setAttribute('viewBox', small.matches ? '0 0 260 370' : '0 0 920 100');
  }
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function clock() {
    const time = formatter.format(Date.now());
    const now = minute(time);
    $('guide-now').textContent = 'હમણાં ' + time + ' IST' + (now < START || now > END ? ' · સમયપત્રકની બહાર' : '');
    $('guide-now-marker').style.left = (100 * (Math.min(END, Math.max(START, now)) - START) / (END - START)) + '%';
  }
  $('guide-form').addEventListener('submit', (e) => { e.preventDefault(); void ask($('guide-question').value); });
  $('guide-diagram').addEventListener('click', (e) => {
    const a = e.target.closest('a');
    const target = a && $(a.getAttribute('href').slice(1));
    if (target) target.focus({ preventScroll: true });
  });
  small.addEventListener('change', diagram);
  diagram(); clock(); setInterval(clock, 15000);
  void init();
}());
